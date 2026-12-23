import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudUpload,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Sparkles,
  Square,
  Upload,
  User,
  X,
} from 'lucide-react';
import { DEFAULT_PRESS_SOURCES } from '../constants/kelimat';
import {
  enrichWordWithAI,
  fetchAIQuota,
  getApiBaseUrl,
  getAutoEnrichPref,
  getSavedGeminiKey,
  saveApiBaseUrl,
  saveGeminiKey,
  setAutoEnrichPref,
  testGeminiConnection,
  type AIQuotaInfo,
} from '../services/aiPressService';
import { downloadCloudMediaBlob } from '../services/cloudSyncService';
import { getSupabaseClient } from '../services/supabaseClient';
import type { PressContext, PressSource, WordEntry } from '../types/kelimat';
import { generateId, getTodayDateKey, stripHarakat } from '../utils/arabic';
import { base64ToBlob, blobToBase64 } from '../utils/db';
import { normalizeImportedEntry } from '../utils/normalizeEntry';
import { getSavedDailyNewLimit, normalizeSRS } from '../utils/srs';
import { LanguageSwitcher, useI18n } from '../i18n/I18nContext';

interface SettingsModalProps {
  userEmail?: string;
  userName?: string;
  legacyLocalCount?: number;
  onMigrateLegacyLocal?: () => Promise<void>;
  syncing?: boolean;
  lastSyncedAt?: number | null;
  onSyncNow?: () => Promise<void>;
  onChangeDailyNewLimit?: (limit: number) => void;
  onSignOut?: () => Promise<void>;
  entries: WordEntry[];
  pressSources: PressSource[];
  onUpdateEntry: (entry: WordEntry) => Promise<void>;
  onUpdateCustomSources: (customSources: PressSource[]) => Promise<void>;
  onImportEntries: (entries: WordEntry[]) => Promise<void>;
  onClose: () => void;
  showToast: (msg: string) => void;
}

interface SerializedEntry extends Omit<WordEntry, 'audioBlob' | 'imageBlob'> {
  audioBlob?: Blob;
  imageBlob?: Blob;
  audioBase64?: string;
  imageBase64?: string;
}

export default function SettingsModal({
  userEmail,
  userName,
  legacyLocalCount = 0,
  onMigrateLegacyLocal,
  syncing = false,
  lastSyncedAt = null,
  onSyncNow,
  onChangeDailyNewLimit,
  onSignOut,
  entries,
  pressSources,
  onUpdateEntry,
  onUpdateCustomSources,
  onImportEntries,
  onClose,
  showToast,
}: SettingsModalProps) {
  const { t, lang } = useI18n();
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Change Password inline state
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [nextPass, setNextPass] = useState('');
  const [nextPassConfirm, setNextPassConfirm] = useState('');
  const [showNextPass, setShowNextPass] = useState(false);
  const [passBusy, setPassBusy] = useState(false);
  const [passErr, setPassErr] = useState('');

  // AI & Free Tier Settings
  const [geminiKey, setGeminiKey] = useState(() => getSavedGeminiKey());
  const [showKey, setShowKey] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState(() => getApiBaseUrl());
  const [autoEnrich, setAutoEnrich] = useState(() => getAutoEnrichPref());
  const [quota, setQuota] = useState<AIQuotaInfo | null>(null);

  // Connection Test State
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Rate-limit-safe Batch Enrich State
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0, currentWord: '', addedContexts: 0 });
  const cancelBatchRef = useRef(false);

  const missingContextEntries = useMemo(
    () => entries.filter((e) => !e.contexts || e.contexts.length === 0),
    [entries]
  );

  useEffect(() => {
    fetchAIQuota().then((q) => {
      if (q) setQuota(q);
    });
    return () => {
      cancelBatchRef.current = true;
    };
  }, []);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassErr('');
    if (nextPass.length < 6) {
      setPassErr(t('authErrPasswordMin'));
      return;
    }
    if (nextPass !== nextPassConfirm) {
      setPassErr(t('authErrPasswordMismatch'));
      return;
    }
    const sb = getSupabaseClient();
    if (!sb) {
      setPassErr(t('authErrGeneric'));
      return;
    }
    setPassBusy(true);
    try {
      const { error } = await sb.auth.updateUser({ password: nextPass });
      if (error) {
        setPassErr(error.message || t('authErrGeneric'));
        return;
      }
      setNextPass('');
      setNextPassConfirm('');
      setShowChangePassword(false);
      showToast(t('authPasswordUpdatedToast'));
    } finally {
      setPassBusy(false);
    }
  };

  const handleSaveAISettings = (e: React.FormEvent) => {
    e.preventDefault();
    saveGeminiKey(geminiKey);
    saveApiBaseUrl(apiBaseUrl);
    setAutoEnrichPref(autoEnrich);
    setTestResult(null);
    showToast(geminiKey.trim() ? t('settingsToastKeySaved') : t('settingsToastKeyCleared'));
  };

  const handleTestConnection = async () => {
    if (testing) return;
    saveGeminiKey(geminiKey);
    saveApiBaseUrl(apiBaseUrl);
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testGeminiConnection(geminiKey);
      if (res.ok) {
        setTestResult({
          ok: true,
          text: t('settingsConnOkText', { model: res.model || 'Gemini' }),
        });
        showToast(t('settingsToastConnOk'));
      } else {
        setTestResult({
          ok: false,
          text: res.error || t('settingsConnFailText'),
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleBatchEnrich = async (limitCount: number) => {
    if (batchRunning || missingContextEntries.length === 0) return;
    saveGeminiKey(geminiKey);

    const targets = missingContextEntries.slice(0, limitCount);
    cancelBatchRef.current = false;
    setBatchRunning(true);
    setBatchProgress({ done: 0, total: targets.length, currentWord: '', addedContexts: 0 });

    let totalAdded = 0;
    const domains = pressSources.map((s) => s.domain);

    for (let i = 0; i < targets.length; i++) {
      if (cancelBatchRef.current) break;
      const item = targets[i];
      setBatchProgress({
        done: i,
        total: targets.length,
        currentWord: item.word,
        addedContexts: totalAdded,
      });

      try {
        const res = await enrichWordWithAI({
          word: item.word,
          meaning: item.meaning,
          forms: item.morphology?.forms || '',
          typeTags: item.typeTags || [],
          domains,
          onlyContexts: false,
          uiLang: lang,
        });

        if (res.quota) setQuota(res.quota);

        const freshContexts: PressContext[] = (res.data.contexts || []).map((c) => ({
          id: generateId(),
          sentence: c.sentence,
          source: c.source || 'Arap Basını',
          category: c.category || 'Basın',
          date: c.date || '',
          url: c.url || '',
          note: c.note || '',
        }));

        totalAdded += freshContexts.length;

        const nextWord = res.data.canonicalWord || item.word;
        const updated: WordEntry = {
          ...item,
          word: nextWord,
          wordPlain: stripHarakat(nextWord),
          nuance: item.nuance || res.data.nuance || '',
          typeTags:
            item.typeTags && item.typeTags.length > 0
              ? item.typeTags
              : Array.isArray(res.data.typeTags)
              ? res.data.typeTags
              : [],
          domainTags: [],
          morphology: {
            root: item.morphology?.root || res.data.morphology?.root || '',
            forms: item.morphology?.forms || res.data.morphology?.forms || '',
            preposition: item.morphology?.preposition || res.data.morphology?.preposition || '',
          },
          prepositionUsages:
            res.data.prepositionUsages && res.data.prepositionUsages.length > 0
              ? res.data.prepositionUsages
              : item.prepositionUsages || [],
          synonyms:
            item.synonyms && item.synonyms.length > 0
              ? item.synonyms
              : res.data.synonyms || [],
          antonyms:
            item.antonyms && item.antonyms.length > 0
              ? item.antonyms
              : res.data.antonyms || [],
          contexts: [...freshContexts, ...(item.contexts || [])],
        };

        await onUpdateEntry(updated);

        if (res.quota?.limitReached) {
          showToast(t('settingsBatchQuotaHit'));
          break;
        }
      } catch {
        // Continue cleanly to next card on individual network error
      }

      setBatchProgress({
        done: i + 1,
        total: targets.length,
        currentWord: item.word,
        addedContexts: totalAdded,
      });

      // Respect Free Tier RPM (~10 req/min) by pacing 7 seconds between cards
      if (i < targets.length - 1 && !cancelBatchRef.current) {
        await new Promise((r) => setTimeout(r, 7000));
      }
    }

    setBatchRunning(false);
    showToast(t('settingsBatchDone', { count: totalAdded }));
  };

  const customSources = pressSources.filter(
    (s) => !DEFAULT_PRESS_SOURCES.some((d) => d.id === s.id)
  );

  const handleAddSource = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newDomain.trim()) return;
    const cleanDomain = newDomain.trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
    const updated: PressSource[] = [
      ...customSources,
      { id: generateId(), name: newName.trim(), domain: cleanDomain, type: 'google' },
    ];
    onUpdateCustomSources(updated);
    setNewName('');
    setNewDomain('');
  };

  const handleRemoveSource = (id: string) => {
    onUpdateCustomSources(customSources.filter((s) => s.id !== id));
  };

  const handleExportJSON = async () => {
    setBusy(true);
    setExporting(true);
    try {
      let embeddedMediaCount = 0;
      const serialized: SerializedEntry[] = [];
      const CHUNK_SIZE = 6;

      for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
        const chunk = entries.slice(i, i + CHUNK_SIZE);
        const chunkResults = await Promise.all(
          chunk.map(async (entry) => {
            const copy: SerializedEntry = {
              ...entry,
              srs: normalizeSRS(entry.srs),
            };

            // Audio: embed local blob OR download uploaded private cloud audio
            let audioSourceBlob: Blob | null = entry.audioBlob || null;
            if (!audioSourceBlob && entry.audioPath) {
              audioSourceBlob = await downloadCloudMediaBlob(entry.audioPath, entry.audioUrl);
            }
            if (audioSourceBlob) {
              copy.audioBase64 = await blobToBase64(audioSourceBlob);
              embeddedMediaCount++;
            }
            delete copy.audioBlob;
            if (entry.audioPath) {
              delete copy.audioUrl;
              delete copy.audioPath;
            }

            // Image: embed local blob OR download uploaded private cloud image (keep external open-license URLs intact)
            let imageSourceBlob: Blob | null = entry.imageBlob || null;
            if (!imageSourceBlob && entry.imagePath) {
              imageSourceBlob = await downloadCloudMediaBlob(entry.imagePath, entry.imageUrl);
            }
            if (imageSourceBlob) {
              copy.imageBase64 = await blobToBase64(imageSourceBlob);
              embeddedMediaCount++;
            }
            delete copy.imageBlob;
            if (entry.imagePath) {
              delete copy.imageUrl;
              delete copy.imagePath;
            }

            return copy;
          })
        );
        serialized.push(...chunkResults);
      }

      const payload = {
        version: 2,
        exportedAt: new Date().toISOString(),
        preferences: {
          dailyNewLimit: getSavedDailyNewLimit(),
        },
        entries: serialized,
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kelimat-yedek-${getTodayDateKey()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast(t('settingsExportOk', { media: embeddedMediaCount }));
    } catch {
      showToast(t('settingsExportErr'));
    } finally {
      setExporting(false);
      setBusy(false);
    }
  };

  const handleImportJSON = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const rawArray = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.entries)
        ? parsed.entries
        : null;
      if (!rawArray) throw new Error(t('settingsImportInvalid'));

      const restored: WordEntry[] = await Promise.all(
        rawArray.map(async (item: SerializedEntry, idx: number) => {
          const copy: SerializedEntry = { ...item };
          if (item.audioBase64) {
            copy.audioBlob = await base64ToBlob(item.audioBase64);
            delete copy.audioBase64;
            delete copy.audioPath;
            delete copy.audioUrl;
          }
          if (item.imageBase64) {
            copy.imageBlob = await base64ToBlob(item.imageBase64);
            delete copy.imageBase64;
            delete copy.imagePath;
            delete copy.imageUrl;
          } else if (
            typeof copy.imageUrl === 'string' &&
            copy.imageUrl.includes('/storage/v1/object/sign/')
          ) {
            // Strip expired temporary signed URLs from legacy backups
            delete copy.imageUrl;
          }
          return normalizeImportedEntry(copy, idx);
        })
      );

      if (
        parsed &&
        !Array.isArray(parsed) &&
        typeof parsed.preferences?.dailyNewLimit === 'number' &&
        Number.isFinite(parsed.preferences.dailyNewLimit)
      ) {
        onChangeDailyNewLimit?.(parsed.preferences.dailyNewLimit);
      }

      await onImportEntries(restored);
      onClose();
    } catch {
      showToast(t('settingsImportErr'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center sm:p-4 [@media(max-height:520px)]:p-0"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-elevated)] border-t sm:border [@media(max-height:520px)]:border-x-0 border-[var(--border-strong)] max-w-lg w-full max-h-[92dvh] [@media(max-height:520px)]:max-h-[100dvh] flex flex-col px-safe"
      >
        <div className="px-4 sm:px-5 py-3 [@media(max-height:520px)]:py-2 border-b-2 border-[var(--border-strong)] flex items-center justify-between shrink-0">
          <span className="font-mono-swiss text-xs font-semibold uppercase tracking-widest flex items-center gap-2">
            <span className="inline-flex h-3">
              <span className="w-1.5 bg-[var(--accent)]" />
              <span className="w-1.5 bg-[var(--signal-red)]" />
            </span>
            {t('settingsModalTitle')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            aria-label={t('settingsCloseAria')}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 sm:p-5 pb-[calc(1.25rem+var(--safe-bottom))] overflow-y-auto overscroll-contain space-y-6">
          {/* Account & Cloud Sync Section */}
          {userEmail && (
            <div className="p-4 border border-[var(--border-subtle)] bg-[var(--bg-app)] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-8 w-8 bg-[var(--accent)] text-white flex items-center justify-center shrink-0">
                    <User className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    {userName && (
                      <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                        {userName}
                      </div>
                    )}
                    <div
                      dir="ltr"
                      className="font-mono-swiss text-[11px] text-[var(--text-secondary)] truncate"
                    >
                      {userEmail}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onSyncNow && (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => onSyncNow()}
                      className="px-2.5 h-8 border border-[var(--border-subtle)] hover:border-[var(--accent)] text-[var(--accent-text)] text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-60 transition-colors"
                      title={t('syncTitle')}
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                      <span className="hidden sm:inline">{syncing ? t('syncing') : t('syncNow')}</span>
                    </button>
                  )}
                  {onSignOut && (
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="px-3 h-8 border border-[var(--border-strong)] hover:border-[var(--signal-red)] hover:text-[var(--signal-red)] text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      {t('signOut')}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {lastSyncedAt ? (
                  <div className="font-mono-swiss text-[10px] text-[var(--text-muted)]">
                    {t('syncLastAt', {
                      time: new Date(lastSyncedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      }),
                    })}
                  </div>
                ) : (
                  <span />
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowChangePassword((v) => !v);
                    setPassErr('');
                  }}
                  className="text-[11px] font-medium text-[var(--accent-text)] hover:underline inline-flex items-center gap-1"
                >
                  <KeyRound className="w-3 h-3" aria-hidden="true" />
                  {t('authChangePasswordBtn')}
                </button>
              </div>

              {showChangePassword && (
                <form
                  onSubmit={handleUpdatePassword}
                  className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5"
                >
                  {passErr && (
                    <div className="p-2 border-s-2 border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-[11px] text-[var(--text-primary)]">
                      {passErr}
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="relative">
                      <input
                        type={showNextPass ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={nextPass}
                        onChange={(e) => setNextPass(e.target.value)}
                        placeholder={t('authNewPasswordLabel')}
                        className="w-full ps-2.5 pe-8 h-9 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNextPass((v) => !v)}
                        className="absolute end-1.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        aria-label={showNextPass ? t('authHidePassword') : t('authShowPassword')}
                      >
                        {showNextPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    <input
                      type={showNextPass ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={nextPassConfirm}
                      onChange={(e) => setNextPassConfirm(e.target.value)}
                      placeholder={t('authNewPasswordConfirmLabel')}
                      className="w-full px-2.5 h-9 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowChangePassword(false);
                        setPassErr('');
                      }}
                      className="px-3 h-8 text-[11px] border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                    >
                      {t('cancelShort')}
                    </button>
                    <button
                      type="submit"
                      disabled={passBusy}
                      className="px-3.5 h-8 text-[11px] font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white disabled:opacity-60 inline-flex items-center gap-1.5"
                    >
                      {passBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                      {t('authUpdatePasswordBtn')}
                    </button>
                  </div>
                </form>
              )}

              {legacyLocalCount > 0 && onMigrateLegacyLocal && (
                <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[var(--text-secondary)]">
                    {t('settingsLegacyFound', { count: legacyLocalCount })}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await onMigrateLegacyLocal();
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="px-3 h-8 bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    {t('settingsMigrateBtn')}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Interface Language Selector (TR / EN / AR) */}
          <div className="pb-5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
            <span className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)] font-semibold">
              {t('settingsLangSection')}
            </span>
            <LanguageSwitcher />
          </div>

          {/* AI & Free Tier Gemini Setup */}
          <form
            onSubmit={handleSaveAISettings}
            className="space-y-3 pb-5 border-b border-[var(--border-subtle)]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                {t('settingsAiHeading')}
              </div>
              <span
                className={`font-mono-swiss text-[10px] uppercase px-1.5 py-0.5 font-semibold ${
                  geminiKey.trim()
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {geminiKey.trim() ? t('settingsGeminiActive') : t('settingsLocalMode')}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
              <span>{t('settingsFreeKeyNote')}</span>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-swiss text-[11px] text-[var(--accent-text)] hover:underline inline-flex items-center gap-1 font-semibold"
              >
                {t('settingsGetFreeKey')}
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>

            {quota && (
              <div className="px-3 py-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between text-xs font-mono-swiss">
                <span className="text-[var(--text-secondary)]">
                  {t('settingsDailyQuota', { date: quota.date })}
                </span>
                <span
                  className={`font-semibold ${
                    quota.limitReached ? 'text-[var(--signal-red)]' : 'text-[var(--accent-text)]'
                  }`}
                >
                  {quota.used} / {quota.dailyLimit} (
                  {t('settingsQuotaRemaining', { count: quota.remaining })})
                </span>
              </div>
            )}

            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  dir="ltr"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder={t('settingsKeyPlaceholder')}
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full ps-3 pe-9 py-2 text-xs font-mono-swiss bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  title={showKey ? t('settingsHideKey') : t('settingsShowKey')}
                  aria-label={showKey ? t('settingsHideKey') : t('settingsShowKey')}
                >
                  {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <button
                type="button"
                disabled={testing || !geminiKey.trim()}
                onClick={handleTestConnection}
                className="px-3 py-2 text-xs font-mono-swiss font-semibold uppercase tracking-wider border border-[var(--border-strong)] bg-[var(--bg-app)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] disabled:opacity-50 shrink-0 inline-flex items-center gap-1 transition-colors"
              >
                {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                {t('settingsTestBtn')}
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-mono-swiss font-semibold uppercase tracking-wider bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shrink-0 transition-colors"
              >
                {t('settingsSaveBtn')}
              </button>
            </div>

            {testResult && (
              <div
                className={`px-3 py-2 text-xs border-s-[3px] ${
                  testResult.ok
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-[var(--text-primary)]'
                }`}
              >
                {testResult.text}
              </div>
            )}

            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('settingsMobileServerLabel')}
              </label>
              <input
                type="url"
                dir="ltr"
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder={t('settingsMobileServerPlaceholder')}
                className="w-full px-3 py-2 text-xs font-mono-swiss bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-[var(--text-primary)] cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={autoEnrich}
                onChange={(e) => {
                  setAutoEnrich(e.target.checked);
                  setAutoEnrichPref(e.target.checked);
                }}
                className="w-4 h-4 accent-[var(--accent)]"
              />
              <span>{t('settingsAutoEnrichLabel')}</span>
            </label>
          </form>

          {/* Batch Enrich Missing Press Contexts (Free-Tier Rate-Limit Safe) */}
          <div className="space-y-3 pb-5 border-b border-[var(--border-subtle)]">
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-primary)] font-semibold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                {t('settingsBatchHeading')}
              </div>
              <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                {t('settingsBatchMissing', { count: missingContextEntries.length })}
              </span>
            </div>

            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              {t('settingsBatchDesc')}
            </p>

            {batchRunning ? (
              <div className="p-3 border border-[var(--accent)] bg-[var(--bg-surface)] space-y-2">
                <div className="flex items-center justify-between text-xs font-mono-swiss">
                  <span className="inline-flex items-center gap-1.5 text-[var(--accent-text)] font-semibold">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    {t('settingsBatchProcessing', {
                      done: batchProgress.done,
                      total: batchProgress.total,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      cancelBatchRef.current = true;
                    }}
                    className="px-2 py-1 bg-[var(--signal-red)] text-white text-[10px] uppercase font-semibold inline-flex items-center gap-1"
                  >
                    <Square className="w-3 h-3" />
                    {t('settingsBatchStop')}
                  </button>
                </div>
                {batchProgress.currentWord && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-secondary)]">
                      {t('settingsBatchAdded', { count: batchProgress.addedContexts })}
                    </span>
                    <span dir="rtl" className="font-arabic text-base font-bold text-[var(--text-primary)]">
                      {batchProgress.currentWord}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={missingContextEntries.length === 0}
                  onClick={() => handleBatchEnrich(10)}
                  className="py-2 px-3 text-xs font-mono-swiss font-semibold uppercase tracking-wider bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white transition-colors"
                >
                  {t('settingsBatch10')}
                </button>
                <button
                  type="button"
                  disabled={missingContextEntries.length === 0}
                  onClick={() => handleBatchEnrich(25)}
                  className="py-2 px-3 text-xs font-mono-swiss font-semibold uppercase tracking-wider border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] disabled:opacity-50 transition-colors"
                >
                  {t('settingsBatch25')}
                </button>
              </div>
            )}
          </div>

          {/* JSON Backup */}
          <div className="space-y-3">
            <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)]">
              {t('settingsBackupHeading')}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleExportJSON}
                className="flex items-center justify-center gap-2 py-2.5 px-3 border border-[var(--border-strong)] bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:opacity-85 disabled:opacity-60 text-xs font-semibold uppercase tracking-wider"
              >
                {exporting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {exporting ? t('settingsExporting') : t('settingsExportJson')}
              </button>
              <label className="flex items-center justify-center gap-2 py-2.5 px-3 border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-xs font-semibold uppercase tracking-wider cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                {t('settingsImportJson')}
                <input
                  type="file"
                  accept="application/json"
                  onChange={handleImportJSON}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Custom Press Domains */}
          <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
            <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)]">
              {t('settingsPressHeading')}
            </div>
            <form onSubmit={handleAddSource} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t('settingsPressNamePlaceholder')}
                className="flex-1 px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
              <input
                type="text"
                dir="ltr"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder={t('settingsPressDomainPlaceholder')}
                className="flex-1 px-2.5 py-1.5 text-xs font-mono-swiss border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-semibold uppercase bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:bg-[var(--accent)] hover:text-white transition-colors"
              >
                {t('settingsAddBtn')}
              </button>
            </form>

            {customSources.length > 0 && (
              <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)]">
                {customSources.map((s) => (
                  <div
                    key={s.id}
                    className="px-3 py-2 flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-medium">{s.name}</span>
                      <span
                        dir="ltr"
                        className="font-mono-swiss text-[var(--text-secondary)] ms-2"
                      >
                        ({s.domain})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveSource(s.id)}
                      className="text-[var(--signal-red)] hover:underline font-mono-swiss text-[11px]"
                    >
                      {t('delete')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
