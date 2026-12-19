import React, { useEffect, useState } from 'react';
import { Download, KeyRound, Upload, X } from 'lucide-react';
import { DEFAULT_PRESS_SOURCES } from '../constants/kelimat';
import {
  fetchAIQuota,
  getApiBaseUrl,
  getAutoEnrichPref,
  getSavedGeminiKey,
  saveApiBaseUrl,
  saveGeminiKey,
  setAutoEnrichPref,
  type AIQuotaInfo,
} from '../services/aiPressService';
import type { PressSource, WordEntry } from '../types/kelimat';
import { generateId, getTodayDateKey } from '../utils/arabic';
import { base64ToBlob, blobToBase64 } from '../utils/db';

interface SettingsModalProps {
  entries: WordEntry[];
  pressSources: PressSource[];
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
  entries,
  pressSources,
  onUpdateCustomSources,
  onImportEntries,
  onClose,
  showToast,
}: SettingsModalProps) {
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [busy, setBusy] = useState(false);
  const [geminiKey, setGeminiKey] = useState(() => getSavedGeminiKey());
  const [apiBaseUrl, setApiBaseUrl] = useState(() => getApiBaseUrl());
  const [autoEnrich, setAutoEnrich] = useState(() => getAutoEnrichPref());
  const [quota, setQuota] = useState<AIQuotaInfo | null>(null);

  useEffect(() => {
    fetchAIQuota().then((q) => {
      if (q) setQuota(q);
    });
  }, []);

  const handleSaveAISettings = (e: React.FormEvent) => {
    e.preventDefault();
    saveGeminiKey(geminiKey);
    saveApiBaseUrl(apiBaseUrl);
    setAutoEnrichPref(autoEnrich);
    showToast(
      geminiKey.trim()
        ? 'YZ ve mobil sunucu ayarları kaydedildi.'
        : 'Ayarlar güncellendi (Ücretsiz yerel + canlı basın modu).'
    );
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
      if (!Array.isArray(parsed)) throw new Error('Geçersiz JSON formatı.');

      const restored: WordEntry[] = await Promise.all(
        parsed.map(async (item: SerializedEntry) => {
          const copy: SerializedEntry = { ...item };
          if (item.audioBase64) {
            copy.audioBlob = await base64ToBlob(item.audioBase64);
            delete copy.audioBase64;
          }
          if (item.imageBase64) {
            copy.imageBlob = await base64ToBlob(item.imageBase64);
            delete copy.imageBase64;
          }
          return copy as WordEntry;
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
        className="bg-[var(--bg-elevated)] border border-[var(--border-strong)] max-w-lg w-full max-h-[90vh] flex flex-col"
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

            <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
              Gemini API anahtarı eklerseniz, Kelimat mazi dönüşümü, kök, harf-i cer anlamları ve haber gövdesi analizini tam doğrulukla yapar. Günlük 100 kelimelik kota dolduğunda maliyet çıkmaması için otomatik durur.
            </p>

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
                  {quota.used} / {quota.dailyLimit} KELİME (KALAN: {quota.remaining})
                </span>
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="Gemini API Anahtarı (AIza...)"
                className="flex-1 px-3 py-2 text-xs font-mono-swiss bg-[var(--bg-app)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-mono-swiss font-semibold uppercase tracking-wider bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white shrink-0 transition-colors"
              >
                Kaydet
              </button>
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
