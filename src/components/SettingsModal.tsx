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
  Sparkles,
  Square,
  Upload,
  User,
  X,
} from 'lucide-react';
import { DEFAULT_PRESS_SOURCES } from '../constants/kelimat';
import {
  GEMINI_MODEL_OPTIONS,
  enrichWordWithAI,
  fetchAIQuota,
  getApiBaseUrl,
  getAutoEnrichPref,
  getSavedGeminiKey,
  getSavedGeminiModel,
  saveApiBaseUrl,
  saveGeminiKey,
  saveGeminiModel,
  setAutoEnrichPref,
  testGeminiConnection,
  type AIQuotaInfo,
} from '../services/aiPressService';
import type { PressContext, PressSource, WordEntry } from '../types/kelimat';
import { generateId, getTodayDateKey, stripHarakat } from '../utils/arabic';
import { base64ToBlob, blobToBase64 } from '../utils/db';
import { normalizeImportedEntry } from '../utils/normalizeEntry';

interface SettingsModalProps {
  userEmail?: string;
  userName?: string;
  legacyLocalCount?: number;
  onMigrateLegacyLocal?: () => Promise<void>;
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
  onSignOut,
  entries,
  pressSources,
  onUpdateEntry,
  onUpdateCustomSources,
  onImportEntries,
  onClose,
  showToast,
}: SettingsModalProps) {
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [busy, setBusy] = useState(false);

  // AI & Free Tier Settings
  const [geminiKey, setGeminiKey] = useState(() => getSavedGeminiKey());
  const [showKey, setShowKey] = useState(false);
  const [geminiModel, setGeminiModel] = useState(() => getSavedGeminiModel());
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

  const handleSaveAISettings = (e: React.FormEvent) => {
    e.preventDefault();
    saveGeminiKey(geminiKey);
    saveGeminiModel(geminiModel);
    saveApiBaseUrl(apiBaseUrl);
    setAutoEnrichPref(autoEnrich);
    setTestResult(null);
    showToast(
      geminiKey.trim()
        ? 'Gemini API anahtarı ve model tercihi kaydedildi.'
        : 'API anahtarı temizlendi (Ücretsiz yerel + canlı basın modu).'
    );
  };

  const handleTestConnection = async () => {
    if (testing) return;
    // Save key & model before testing so immediate usage works right away
    saveGeminiKey(geminiKey);
    saveGeminiModel(geminiModel);
    saveApiBaseUrl(apiBaseUrl);
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testGeminiConnection(geminiKey, geminiModel);
      if (res.ok) {
        setTestResult({
          ok: true,
          text: `Bağlantı başarılı — ${res.model || geminiModel} aktif.`,
        });
        showToast('Gemini API bağlantısı doğrulandı.');
      } else {
        setTestResult({
          ok: false,
          text: res.error || 'Bağlantı başarısız.',
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleBatchEnrich = async (limitCount: number) => {
    if (batchRunning || missingContextEntries.length === 0) return;
    // Ensure latest key & model are saved
    saveGeminiKey(geminiKey);
    saveGeminiModel(geminiModel);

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
          showToast('Günlük 100 kelimelik YZ kotasına ulaşıldı, toplu işlem durduruldu.');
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
    showToast(`Toplu zenginleştirme tamamlandı (${totalAdded} yeni basın cümlesi eklendi).`);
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
    try {
      const serialized = await Promise.all(
        entries.map(async (entry) => {
          const copy: SerializedEntry = { ...entry };
          if (entry.audioBlob) {
            copy.audioBase64 = await blobToBase64(entry.audioBlob);
            delete copy.audioBlob;
          }
          if (entry.imageBlob) {
            copy.imageBase64 = await blobToBase64(entry.imageBlob);
            delete copy.imageBlob;
          }
          return copy;
        })
      );

      const blob = new Blob([JSON.stringify(serialized, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `kelimat-yedek-${getTodayDateKey()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('JSON yedeği indirildi.');
    } finally {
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
      if (!rawArray) throw new Error('Geçersiz JSON formatı.');

      const restored: WordEntry[] = await Promise.all(
        rawArray.map(async (item: SerializedEntry, idx: number) => {
          const copy: SerializedEntry = { ...item };
          if (item.audioBase64) {
            copy.audioBlob = await base64ToBlob(item.audioBase64);
            delete copy.audioBase64;
          }
          if (item.imageBase64) {
            copy.imageBlob = await base64ToBlob(item.imageBase64);
            delete copy.imageBase64;
          }
          return normalizeImportedEntry(copy, idx);
        })
      );

      await onImportEntries(restored);
      onClose();
    } catch {
      showToast('Yedek dosyası okunamadı.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-elevated)] border border-[var(--border-strong)] max-w-lg w-full max-h-[92dvh] flex flex-col"
      >
        <div className="px-5 py-4 border-b-2 border-[var(--border-strong)] flex items-center justify-between">
          <span className="font-mono-swiss text-xs font-semibold uppercase tracking-widest flex items-center gap-2">
            <span className="inline-flex h-3">
              <span className="w-1.5 bg-[var(--accent)]" />
              <span className="w-1.5 bg-[var(--signal-red)]" />
            </span>
            YZ, YEDEKLEME & BASIN KAYNAKLARI
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            aria-label="Ayarları kapat"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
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
                    <div className="font-mono-swiss text-[11px] text-[var(--text-secondary)] truncate">
                      {userEmail}
                    </div>
                  </div>
                </div>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="px-3 h-8 border border-[var(--border-strong)] hover:border-[var(--signal-red)] hover:text-[var(--signal-red)] text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Çıkış Yap
                  </button>
                )}
              </div>

              {legacyLocalCount > 0 && onMigrateLegacyLocal && (
                <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-[var(--text-secondary)]">
                    Bu cihazda önceki oturumdan <strong>{legacyLocalCount}</strong> yerel kayıt bulundu.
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
                    Hesabıma Aktar
                  </button>
                </div>
              )}
            </div>
          )}

          {/* AI & Free Tier Gemini Setup */}
          <form
            onSubmit={handleSaveAISettings}
            className="space-y-3 pb-5 border-b border-[var(--border-subtle)]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                YAPAY ZEKA & CANLI BASIN MOTORU
              </div>
              <span
                className={`font-mono-swiss text-[10px] uppercase px-1.5 py-0.5 font-semibold ${
                  geminiKey.trim()
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {geminiKey.trim() ? 'GEMINI AKTİF' : 'YEREL + CANLI GÖVDE'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
              <span>Ücretsiz Gemini API anahtarı ile çalışır (kart gerekmez).</span>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono-swiss text-[11px] text-[var(--accent-text)] hover:underline inline-flex items-center gap-1 font-semibold"
              >
                Ücretsiz Anahtar Al
                <ExternalLink className="w-3 h-3" aria-hidden="true" />
              </a>
            </div>

            {quota && (
              <div className="px-3 py-2 border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between text-xs font-mono-swiss">
                <span className="text-[var(--text-secondary)]">
                  GÜNLÜK YZ KOTASI ({quota.date})
                </span>
                <span
                  className={`font-semibold ${
                    quota.limitReached ? 'text-[var(--signal-red)]' : 'text-[var(--accent-text)]'
                  }`}
                >
                  {quota.used} / {quota.dailyLimit} (KALAN: {quota.remaining})
                </span>
              </div>
            )}

            <div className="flex gap-1.5">
              <div className="relative flex-1">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder="Gemini API Anahtarı (AIza... veya AQ....)"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pl-3 pr-9 py-2 text-xs font-mono-swiss bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  title={showKey ? 'Anahtarı gizle' : 'Anahtarı göster'}
                  aria-label={showKey ? 'API anahtarını gizle' : 'API anahtarını göster'}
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
                Test Et
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 text-xs font-mono-swiss font-semibold uppercase tracking-wider bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shrink-0 transition-colors"
              >
                Kaydet
              </button>
            </div>

            {testResult && (
              <div
                className={`px-3 py-2 text-xs border-l-[3px] ${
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
                GEMINI MODELİ (KOTA / 429 DURUMUNDA OTOMATİK YEDEĞE GEÇER)
              </label>
              <select
                value={geminiModel}
                onChange={(e) => {
                  setGeminiModel(e.target.value);
                  saveGeminiModel(e.target.value);
                }}
                className="w-full px-3 py-2 text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
              >
                {GEMINI_MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                MOBİL SUNUCU ADRESİ (OPSİYONEL — APK / PWA İÇİN)
              </label>
              <input
                type="url"
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder="Boş bırakılırsa mobilde doğrudan Gemini API kullanılır"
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
              <span>Yeni kelime kaydederken otomatik mazi/kök analizi ve basından örnek çek</span>
            </label>
          </form>

          {/* Batch Enrich Missing Press Contexts (Free-Tier Rate-Limit Safe) */}
          <div className="space-y-3 pb-5 border-b border-[var(--border-subtle)]">
            <div className="flex items-center justify-between gap-2">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-primary)] font-semibold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                EKSİK BAĞLAMLARI TOPLU DOLDUR
              </div>
              <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                BAĞLAMSIZ: {missingContextEntries.length} KART
              </span>
            </div>

            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Ücretsiz API dakikalık sınırına (RPM) takılmamak için kartlar arasında 7 saniye bekleyerek haber gövdelerinden bağlam, kök ve harf-i cer çeker. Mevcut ünite etiketleriniz korunur.
            </p>

            {batchRunning ? (
              <div className="p-3 border border-[var(--accent)] bg-[var(--bg-surface)] space-y-2">
                <div className="flex items-center justify-between text-xs font-mono-swiss">
                  <span className="inline-flex items-center gap-1.5 text-[var(--accent-text)] font-semibold">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    İŞLENİYOR: {batchProgress.done} / {batchProgress.total}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      cancelBatchRef.current = true;
                    }}
                    className="px-2 py-1 bg-[var(--signal-red)] text-white text-[10px] uppercase font-semibold inline-flex items-center gap-1"
                  >
                    <Square className="w-3 h-3" />
                    Durdur
                  </button>
                </div>
                {batchProgress.currentWord && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--text-secondary)]">
                      Eklenen cümle: {batchProgress.addedContexts}
                    </span>
                    <span className="font-arabic text-base font-bold text-[var(--text-primary)]">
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
                  10 Kartı Doldur (~1 dk)
                </button>
                <button
                  type="button"
                  disabled={missingContextEntries.length === 0}
                  onClick={() => handleBatchEnrich(25)}
                  className="py-2 px-3 text-xs font-mono-swiss font-semibold uppercase tracking-wider border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] disabled:opacity-50 transition-colors"
                >
                  25 Kartı Doldur (~3 dk)
                </button>
              </div>
            )}
          </div>

          {/* JSON Backup */}
          <div className="space-y-3">
            <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-secondary)]">
              VERİTABANI YEDEKLEME (MEDYA DAHİL)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleExportJSON}
                className="flex items-center justify-center gap-2 py-2.5 px-3 border border-[var(--border-strong)] bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:opacity-85 text-xs font-semibold uppercase tracking-wider"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                JSON Dışa Aktar
              </button>
              <label className="flex items-center justify-center gap-2 py-2.5 px-3 border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] text-xs font-semibold uppercase tracking-wider cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                JSON İçe Aktar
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
              ÖZEL GAZETE / DERGİ KAYNAĞI EKLE
            </div>
            <form onSubmit={handleAddSource} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ad (örn: El-Gad)"
                className="flex-1 px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
              <input
                type="text"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="Domain (örn: alghad.com)"
                className="flex-1 px-2.5 py-1.5 text-xs font-mono-swiss border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-semibold uppercase bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:bg-[var(--accent)] hover:text-white transition-colors"
              >
                Ekle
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
                      <span className="font-mono-swiss text-[var(--text-secondary)] ml-2">
                        ({s.domain})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveSource(s.id)}
                      className="text-[var(--signal-red)] hover:underline font-mono-swiss text-[11px]"
                    >
                      Sil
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
