import React, { useEffect, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  Loader2,
  Mic,
  Newspaper,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { DEFAULT_PRESS_SOURCES, DOMAIN_TAGS, TYPE_TAGS } from '../constants/kelimat';
import {
  enrichWordWithAI,
  fetchAIQuota,
  getAutoEnrichPref,
  getSavedGeminiKey,
  type AIQuotaInfo,
  type EnrichedPressContext,
} from '../services/aiPressService';
import type { PrepositionUsage, PressContext, PressSource, WordEntry } from '../types/kelimat';
import { generateId, getTodayDateKey, stripHarakat } from '../utils/arabic';
import { compressImageToBlob } from '../utils/db';
import { createInitialSRS } from '../utils/srs';
import { AudioPlayer, BlobImage } from './MediaWidgets';

interface EntryFormModalProps {
  initialEntry: WordEntry | null;
  pressSources?: PressSource[];
  onClose: () => void;
  onSave: (entry: WordEntry) => Promise<void> | void;
  showToast?: (msg: string) => void;
}

export default function EntryFormModal({
  initialEntry,
  pressSources = DEFAULT_PRESS_SOURCES,
  onClose,
  onSave,
  showToast,
}: EntryFormModalProps) {
  const [word, setWord] = useState(initialEntry?.word || '');
  const [meaning, setMeaning] = useState(initialEntry?.meaning || '');
  const [nuance, setNuance] = useState(initialEntry?.nuance || '');
  const [dateKey, setDateKey] = useState(initialEntry?.dateKey || getTodayDateKey());
  const [typeTags, setTypeTags] = useState<string[]>(initialEntry?.typeTags || []);
  const [domainTags, setDomainTags] = useState<string[]>(initialEntry?.domainTags || []);
  const [root, setRoot] = useState(initialEntry?.morphology?.root || '');
  const [forms, setForms] = useState(initialEntry?.morphology?.forms || '');
  const [preposition, setPreposition] = useState(initialEntry?.morphology?.preposition || '');
  const [prepositionUsages, setPrepositionUsages] = useState<PrepositionUsage[]>(
    initialEntry?.prepositionUsages || []
  );
  const [synonymsInput, setSynonymsInput] = useState((initialEntry?.synonyms || []).join('، '));
  const [antonymsInput, setAntonymsInput] = useState((initialEntry?.antonyms || []).join('، '));
  const [contexts, setContexts] = useState<PressContext[]>(initialEntry?.contexts || []);

  // AI Auto-Tag & Live Press State
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNotice, setAiNotice] = useState('');
  const [aiMode, setAiMode] = useState('');
  const [aiQuota, setAiQuota] = useState<AIQuotaInfo | null>(null);

  // Media State (Manual for now; YouTube AI clips planned for next phase)
  const [audioBlob, setAudioBlob] = useState<Blob | null>(initialEntry?.audioBlob || null);
  const [imageBlob, setImageBlob] = useState<Blob | null>(initialEntry?.imageBlob || null);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [mediaError, setMediaError] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    fetchAIQuota().then((q) => {
      if (q) setAiQuota(q);
    });
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const startRecording = async () => {
    setMediaError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setAudioBlob(blob);
        stream.getTracks().forEach((t) => t.stop());
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      setRecSeconds(0);
      timerRef.current = setInterval(() => setRecSeconds((s) => s + 1), 1000);
    } catch {
      setMediaError('Mikrofon izni alınamadı veya cihazda mikrofon bulunamadı.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    if (timerRef.current) clearInterval(timerRef.current);
    setIsRecording(false);
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) setAudioBlob(file);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMediaError('');
    try {
      const compressed = await compressImageToBlob(file, 1200, 0.82);
      setImageBlob(compressed);
    } catch {
      setMediaError('Fotoğraf işlenirken hata oluştu.');
    }
  };

  const toggleItem = (
    list: string[],
    setList: React.Dispatch<React.SetStateAction<string[]>>,
    value: string
  ) => {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  };

  const parseList = (str: string) =>
    str
      .split(/[,،\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const mergeContexts = (
    existingList: PressContext[],
    incomingList?: EnrichedPressContext[]
  ): PressContext[] => {
    const seen = new Set(existingList.map((c) => stripHarakat(c.sentence).slice(0, 36)));
    const additions: PressContext[] = (incomingList || [])
      .filter((c) => c?.sentence && !seen.has(stripHarakat(c.sentence).slice(0, 36)))
      .map((c) => ({
        id: generateId(),
        sentence: c.sentence,
        source: c.source || 'Arap Basını',
        category: c.category || 'Basın',
        date: c.date || '',
        url: c.url || '',
        note: c.note || '',
      }));
    return [...additions, ...existingList];
  };

  const handleAIAnalyzeAndFetch = async () => {
    if (!word.trim() || aiBusy) return;
    setAiBusy(true);
    setAiNotice('');
    const typedWord = word.trim();
    try {
      const res = await enrichWordWithAI({
        word: typedWord,
        meaning: meaning.trim(),
        forms: forms.trim(),
        domains: pressSources.map((s) => s.domain),
        onlyContexts: false,
      });

      const d = res.data;
      setAiMode(res.mode);
      if (res.quota) setAiQuota(res.quota);

      const nextCanonical = d.canonicalWord || d.vocalizedWord || '';
      const normalizedChanged =
        Boolean(nextCanonical) && stripHarakat(nextCanonical) !== stripHarakat(typedWord);
      if (nextCanonical) {
        setWord(nextCanonical);
      }

      if (!meaning.trim() && d.meaning) setMeaning(d.meaning);
      if (!nuance.trim() && d.nuance) setNuance(d.nuance);

      // Strict zero-guess tagging: accept exact tags (or empty [] if none match)
      if (Array.isArray(d.typeTags)) setTypeTags(d.typeTags);
      if (Array.isArray(d.domainTags)) setDomainTags(d.domainTags);

      if (d.morphology?.root) setRoot(d.morphology.root);
      if (d.morphology?.forms) setForms(d.morphology.forms);
      if (
        d.morphology?.preposition !== undefined &&
        (d.morphology.preposition || !preposition.trim())
      ) {
        setPreposition(d.morphology.preposition);
      }
      if (Array.isArray(d.prepositionUsages) && d.prepositionUsages.length > 0) {
        setPrepositionUsages(d.prepositionUsages);
      }
      if (!synonymsInput.trim() && d.synonyms?.length) setSynonymsInput(d.synonyms.join('، '));
      if (!antonymsInput.trim() && d.antonyms?.length) setAntonymsInput(d.antonyms.join('، '));
      if (d.contexts?.length) {
        setContexts((prev) => mergeContexts(prev, d.contexts));
      }

      const maziPrefix = normalizedChanged
        ? `Mazi esas alındı: "${typedWord}" → "${nextCanonical}". `
        : '';
      if (res.warning) {
        setAiNotice(`${maziPrefix}${res.warning}`);
      } else {
        setAiNotice(
          `${maziPrefix}Kök, harf-i cer ve ${d.contexts?.length || 0} güncel basın gövde cümlesi çıkarıldı.`
        );
      }
      showToast?.(
        normalizedChanged
          ? `Mazi esas alındı (${nextCanonical}) ve analiz tamamlandı.`
          : 'YZ morfoloji, harf-i cer ve basın taraması tamamlandı.'
      );
    } catch (err: unknown) {
      setAiNotice(err instanceof Error ? err.message : 'YZ servisine erişilemedi.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!word.trim() || aiBusy) return;

    let finalWord = word.trim();
    let finalMeaning = meaning.trim();
    let finalNuance = nuance.trim();
    let finalTypeTags = typeTags;
    let finalDomainTags = domainTags;
    let finalRoot = root.trim();
    let finalForms = forms.trim();
    let finalPrep = preposition.trim();
    let finalPrepUsages = prepositionUsages.filter((u) => u.preposition.trim());
    let finalSynonyms = parseList(synonymsInput);
    let finalAntonyms = parseList(antonymsInput);
    let finalContexts = contexts;

    const shouldAutoEnrich =
      !initialEntry &&
      getAutoEnrichPref() &&
      (!finalRoot || !finalForms || finalContexts.length === 0 || !finalMeaning);

    if (shouldAutoEnrich) {
      setAiBusy(true);
      setAiNotice('Mazi hali, kök, harf-i cer anlamları ve güncel gazete gövde cümleleri çıkarılıyor...');
      try {
        const res = await enrichWordWithAI({
          word: finalWord,
          meaning: finalMeaning,
          forms: finalForms,
          domains: pressSources.map((s) => s.domain),
          onlyContexts: false,
        });
        const d = res.data;
        const nextCanonical = d.canonicalWord || d.vocalizedWord || '';
        if (nextCanonical) finalWord = nextCanonical;
        if (!finalMeaning && d.meaning) finalMeaning = d.meaning;
        if (!finalNuance && d.nuance) finalNuance = d.nuance;
        if (finalTypeTags.length === 0 && Array.isArray(d.typeTags)) finalTypeTags = d.typeTags;
        if (finalDomainTags.length === 0 && Array.isArray(d.domainTags)) finalDomainTags = d.domainTags;
        if (!finalRoot && d.morphology?.root) finalRoot = d.morphology.root;
        if (!finalForms && d.morphology?.forms) finalForms = d.morphology.forms;
        if (!finalPrep && d.morphology?.preposition) finalPrep = d.morphology.preposition;
        if (finalPrepUsages.length === 0 && Array.isArray(d.prepositionUsages)) {
          finalPrepUsages = d.prepositionUsages;
        }
        if (finalSynonyms.length === 0 && d.synonyms?.length) finalSynonyms = d.synonyms;
        if (finalAntonyms.length === 0 && d.antonyms?.length) finalAntonyms = d.antonyms;
        if (d.contexts?.length) finalContexts = mergeContexts(finalContexts, d.contexts);
      } catch {
        // Proceed with save even if offline/AI fails
      } finally {
        setAiBusy(false);
      }
    }

    if (!finalMeaning) {
      setAiNotice('Lütfen Türkçe anlam girin veya Ayarlar’dan Gemini API anahtarı ekleyin.');
      return;
    }

    const entry: WordEntry = {
      id: initialEntry?.id || generateId(),
      word: finalWord,
      wordPlain: stripHarakat(finalWord),
      meaning: finalMeaning,
      nuance: finalNuance,
      dateKey,
      createdAt: initialEntry?.createdAt || Date.now(),
      typeTags: finalTypeTags,
      domainTags: finalDomainTags,
      morphology: {
        root: finalRoot,
        forms: finalForms,
        preposition: finalPrep || finalPrepUsages.map((u) => u.preposition).join(' / '),
      },
      prepositionUsages: finalPrepUsages,
      synonyms: finalSynonyms,
      antonyms: finalAntonyms,
      audioBlob: audioBlob || undefined,
      imageBlob: imageBlob || undefined,
      youtubeClips: initialEntry?.youtubeClips || [],
      contexts: finalContexts,
      srs: initialEntry?.srs || createInitialSRS(),
    };

    await onSave(entry);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 flex items-end md:items-center justify-center md:p-6 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-elevated)] border-t md:border border-[var(--border-strong)] w-full md:max-w-2xl max-h-[94vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-[var(--border-strong)] flex items-center justify-between">
          <span className="font-mono-swiss text-xs font-semibold uppercase tracking-widest">
            {initialEntry ? 'KAYDI DÜZENLE' : 'YENİ KELİME / İFADE KAYDI'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            aria-label="Formu kapat"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                ARAPÇA KELİME / TABİR / MESEL *
              </label>
              <input
                type="text"
                required
                dir="rtl"
                value={word}
                onChange={(e) => setWord(e.target.value)}
                placeholder="Örn: أَدْلَى بِـ veya يستهدف veya استهداف"
                className="w-full px-3 py-2 font-arabic text-2xl border border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                KAYIT TARİHİ
              </label>
              <input
                type="date"
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
                className="w-full px-3 py-2.5 font-mono-swiss text-xs border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          <div className="border-2 border-[var(--accent)] bg-[var(--bg-surface)] p-3 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="font-mono-swiss text-[10px] font-semibold uppercase tracking-widest text-[var(--accent-text)] flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    MAZİ NORMALİZASYON, KÖK, HARF-İ CER & CANLI BASIN
                  </span>
                  {aiQuota && (
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-mono-swiss ${
                        aiQuota.limitReached
                          ? 'bg-[var(--signal-red)] text-white'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]'
                      }`}
                    >
                      GÜNLÜK YZ KOTA: {aiQuota.used}/{aiQuota.dailyLimit}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Mazi/muzari/emir/masdar ne girerseniz girin mazi esas alınır; kök, harf-i cer anlamları ve haber gövdesi cümleleri otomatik çekilir. Uymayan etiketler boş bırakılır.
                </p>
              </div>
              <button
                type="button"
                disabled={!word.trim() || aiBusy}
                onClick={handleAIAnalyzeAndFetch}
                className="px-3.5 min-h-[40px] bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-xs font-mono-swiss font-semibold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
              >
                {aiBusy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Taranıyor...
                  </>
                ) : (
                  <>
                    <Newspaper className="w-3.5 h-3.5" aria-hidden="true" />
                    YZ: Analiz Et & Basından Çek
                  </>
                )}
              </button>
            </div>
            {aiNotice && (
              <div className="text-[11px] text-[var(--text-primary)] border-t border-[var(--border-subtle)] pt-2 flex items-center justify-between gap-2">
                <span>{aiNotice}</span>
                {aiMode && (
                  <span className="font-mono-swiss text-[10px] uppercase px-1.5 py-0.5 border border-[var(--border-strong)] shrink-0">
                    {aiMode === 'gemini-grounded' ? 'GEMINI + GÖVDE' : 'CANLI GÖVDE'}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                TÜRKÇE ANLAM {getSavedGeminiKey() ? '(BOŞ BIRAKILIRSA YZ DOLDURUR)' : '*'}
              </label>
              <input
                type="text"
                required={!getSavedGeminiKey()}
                value={meaning}
                onChange={(e) => setMeaning(e.target.value)}
                placeholder="Örn: Açıklama yapmak, oy kullanmak"
                className="w-full px-3 py-2 text-sm border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                NÜANS / KULLANIM NOTU
              </label>
              <textarea
                rows={2}
                value={nuance}
                onChange={(e) => setNuance(e.target.value)}
                placeholder="Hangi bağlamda, hangi kelimelerle kullanılır?"
                className="w-full px-3 py-2 text-xs border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          <div className="space-y-3 pt-2 border-t border-[var(--border-subtle)]">
            <div>
              <div className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1.5">
                YAPI / TÜR ETİKETLERİ (OPSİYONEL)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TYPE_TAGS.map((tag) => {
                  const active = typeTags.includes(tag);
                  return (
                    <button
                      type="button"
                      key={tag}
                      onClick={() => toggleItem(typeTags, setTypeTags, tag)}
                      className={`px-2 py-1 text-xs border transition-colors ${
                        active
                          ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1.5">
                ALAN ETİKETLERİ (OPSİYONEL)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {DOMAIN_TAGS.map((tag) => {
                  const active = domainTags.includes(tag);
                  return (
                    <button
                      type="button"
                      key={tag}
                      onClick={() => toggleItem(domainTags, setDomainTags, tag)}
                      className={`px-2 py-1 text-xs border transition-colors ${
                        active
                          ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)] border-[var(--border-strong)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--border-subtle)]">
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                KÖK (جذر)
              </label>
              <input
                type="text"
                dir="rtl"
                value={root}
                onChange={(e) => setRoot(e.target.value)}
                placeholder="د ل و"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                ÇEKİM / ÇOĞUL
              </label>
              <input
                type="text"
                dir="rtl"
                value={forms}
                onChange={(e) => setForms(e.target.value)}
                placeholder="أدلى / يدلي / إدلاء"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                HARF-İ CER
              </label>
              <input
                type="text"
                dir="rtl"
                value={preposition}
                onChange={(e) => setPreposition(e.target.value)}
                placeholder="بـ / عن / إلى"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                HARF-İ CER & HARF-İ CER İLE KAZANDIĞI ANLAMLAR
              </span>
              <button
                type="button"
                onClick={() =>
                  setPrepositionUsages((prev) => [...prev, { preposition: '', meaning: '' }])
                }
                className="px-2 py-0.5 text-[10px] font-mono-swiss uppercase border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              >
                + Harf-i Cer Ekle
              </button>
            </div>
            {prepositionUsages.length > 0 && (
              <div className="space-y-1.5">
                {prepositionUsages.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      dir="rtl"
                      value={item.preposition}
                      onChange={(e) =>
                        setPrepositionUsages((prev) =>
                          prev.map((u, i) =>
                            i === idx ? { ...u, preposition: e.target.value } : u
                          )
                        )
                      }
                      placeholder="في / عن / بـ"
                      className="w-24 px-2 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)]"
                    />
                    <input
                      type="text"
                      value={item.meaning}
                      onChange={(e) =>
                        setPrepositionUsages((prev) =>
                          prev.map((u, i) =>
                            i === idx ? { ...u, meaning: e.target.value } : u
                          )
                        )
                      }
                      placeholder="Bu harf-i cer ile kazandığı Türkçe anlam..."
                      className="flex-1 px-2.5 py-1.5 text-xs border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPrepositionUsages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--signal-red)]"
                      title="Satırı kaldır"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                ≈ المرادف (VİRGÜLLE AYIRIN)
              </label>
              <input
                type="text"
                dir="rtl"
                value={synonymsInput}
                onChange={(e) => setSynonymsInput(e.target.value)}
                placeholder="تَجَنَّبَ، تَحَاشَى"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                ≠ الضد (VİRGÜLLE AYIRIN)
              </label>
              <input
                type="text"
                dir="rtl"
                value={antonymsInput}
                onChange={(e) => setAntonymsInput(e.target.value)}
                placeholder="وَاجَهَ، تَصَدَّى لِـ"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          {contexts.length > 0 && (
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
              <div className="flex items-center justify-between">
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                  OTOMATİK ÇEKİLEN BASIN BAĞLAMLARI ({contexts.length})
                </div>
                <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                  KAYITLA BİRLİKTE SAKLANIR
                </span>
              </div>
              <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)]">
                {contexts.map((ctx) => (
                  <div
                    key={ctx.id}
                    className="p-2.5 bg-[var(--bg-surface)] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-mono-swiss text-[10px] text-[var(--text-secondary)] flex flex-wrap gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {ctx.source}
                        </span>
                        {ctx.category && <span>[{ctx.category}]</span>}
                        {ctx.date && <span>{ctx.date}</span>}
                      </div>
                      <p className="font-arabic text-base text-[var(--text-primary)] leading-relaxed">
                        {ctx.sentence}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setContexts((prev) => prev.filter((c) => c.id !== ctx.id))}
                      className="p-1 text-[var(--text-secondary)] hover:text-[var(--signal-red)] shrink-0"
                      title="Örneği çıkar"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-primary)] font-semibold">
                MANUEL MEDYA (SES & GÖRSEL)
              </span>
              <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                YOUTUBE YZ KESİT DİNLEME — SONRAKİ SÜRÜM
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3 bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2">
                <div className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
                  SES KAYDI / DOSYASI
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={startRecording}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors"
                    >
                      <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                      Kaydet
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--signal-red)] text-white border border-[var(--signal-red)]"
                    >
                      <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      Durdur ({recSeconds}sn)
                    </button>
                  )}

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-pointer">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    Yükle
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={handleAudioUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                {audioBlob && (
                  <div className="flex items-center justify-between pt-1">
                    <AudioPlayer blob={audioBlob} compact />
                    <button
                      type="button"
                      onClick={() => setAudioBlob(null)}
                      className="text-[11px] font-mono-swiss text-[var(--signal-red)] hover:underline"
                    >
                      Kaldır
                    </button>
                  </div>
                )}
              </div>

              <div className="p-3 bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2">
                <div className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
                  FOTOĞRAF / KUPÜR (OTO SIKIŞTIRMA)
                </div>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] cursor-pointer transition-colors">
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  Fotoğraf Seç / Çek
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </label>
                {imageBlob && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <BlobImage
                      blob={imageBlob}
                      className="h-12 w-16 object-cover border border-[var(--border-strong)]"
                    />
                    <button
                      type="button"
                      onClick={() => setImageBlob(null)}
                      className="text-[11px] font-mono-swiss text-[var(--signal-red)] hover:underline"
                    >
                      Kaldır
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {mediaError && (
            <div className="text-xs text-[var(--signal-red)] font-mono-swiss">{mediaError}</div>
          )}

          <div className="pt-4 border-t border-[var(--border-strong)] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 min-h-[42px] text-xs font-semibold uppercase tracking-wider border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            >
              İptal
            </button>
            <button
              type="submit"
              disabled={aiBusy}
              className="px-5 min-h-[42px] text-xs font-semibold uppercase tracking-wider bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 inline-flex items-center gap-2"
            >
              {aiBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {aiBusy
                ? 'YZ İşliyor...'
                : initialEntry
                ? 'Değişiklikleri Kaydet'
                : 'Kaydı Oluştur'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
