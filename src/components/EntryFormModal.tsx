import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Image as ImageIcon,
  Info,
  Loader2,
  Mic,
  Newspaper,
  Plus,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { DEFAULT_PRESS_SOURCES, TYPE_TAGS } from '../constants/kelimat';
import {
  enrichWordWithAI,
  fetchAIQuota,
  getAutoEnrichPref,
  getSavedGeminiKey,
  type AIQuotaInfo,
  type EnrichedPressContext,
} from '../services/aiPressService';
import type { PrepositionUsage, PressContext, PressSource, WordEntry } from '../types/kelimat';
import {
  buildMarkedSourceUrl,
  formatMeaningsForStorage,
  generateId,
  getTodayDateKey,
  isRealArticleUrl,
  parseMeanings,
  stripHarakat,
} from '../utils/arabic';
import { compressImageToBlob } from '../utils/db';
import { isPredominantlyArabic } from '../utils/normalizeEntry';
import { createInitialSRS } from '../utils/srs';
import { useI18n } from '../i18n/I18nContext';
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
  const { t, tTag } = useI18n();
  const [word, setWord] = useState(initialEntry?.word || '');
  const [meanings, setMeanings] = useState<string[]>(() => {
    const parsed = parseMeanings(initialEntry?.meaning);
    return parsed.length > 0 ? parsed : [''];
  });
  const [meaningTouched, setMeaningTouched] = useState(false);
  const [tagsTouched, setTagsTouched] = useState(false);
  const [nuance, setNuance] = useState(initialEntry?.nuance || '');
  const [dateKey, setDateKey] = useState(initialEntry?.dateKey || getTodayDateKey());
  const [typeTags, setTypeTags] = useState<string[]>(initialEntry?.typeTags || []);
  const [root, setRoot] = useState(initialEntry?.morphology?.root || '');
  const [forms, setForms] = useState(initialEntry?.morphology?.forms || '');
  const [preposition, setPreposition] = useState(initialEntry?.morphology?.preposition || '');
  const [prepositionUsages, setPrepositionUsages] = useState<PrepositionUsage[]>(() =>
    Array.isArray(initialEntry?.prepositionUsages)
      ? initialEntry.prepositionUsages
          .filter((u): u is PrepositionUsage => Boolean(u && typeof u === 'object'))
          .map((u) => ({
            preposition: typeof u.preposition === 'string' ? u.preposition : '',
            meaning: typeof u.meaning === 'string' ? u.meaning : '',
          }))
      : []
  );
  const [synonymsInput, setSynonymsInput] = useState(
    (Array.isArray(initialEntry?.synonyms) ? initialEntry.synonyms : []).join('، ')
  );
  const [antonymsInput, setAntonymsInput] = useState(
    (Array.isArray(initialEntry?.antonyms) ? initialEntry.antonyms : []).join('، ')
  );
  const [contexts, setContexts] = useState<PressContext[]>(
    Array.isArray(initialEntry?.contexts) ? initialEntry.contexts : []
  );

  // Manual Context inline drawer inside EntryFormModal
  const [showAddCtx, setShowAddCtx] = useState(false);
  const [ctxSentence, setCtxSentence] = useState('');
  const [ctxSource, setCtxSource] = useState(pressSources[0]?.name || 'El-Cezire');
  const [ctxUrl, setCtxUrl] = useState('');
  const [ctxNote, setCtxNote] = useState('');

  // AI Auto-Tag & Live Press State
  const [aiBusy, setAiBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [aiNotice, setAiNotice] = useState('');
  const [aiMode, setAiMode] = useState('');
  const [aiQuota, setAiQuota] = useState<AIQuotaInfo | null>(null);
  const [showAiHelp, setShowAiHelp] = useState(false);

  // Media State (Manual for now; YouTube AI clips planned for next phase)
  const [audioBlob, setAudioBlob] = useState<Blob | null>(initialEntry?.audioBlob || null);
  const [audioUrl, setAudioUrl] = useState<string | undefined>(initialEntry?.audioUrl);
  const [audioPath, setAudioPath] = useState<string | undefined>(initialEntry?.audioPath);
  const [imageBlob, setImageBlob] = useState<Blob | null>(initialEntry?.imageBlob || null);
  const [imageUrl, setImageUrl] = useState<string | undefined>(initialEntry?.imageUrl);
  const [imagePath, setImagePath] = useState<string | undefined>(initialEntry?.imagePath);
  const [imageCredit, setImageCredit] = useState<string | undefined>(initialEntry?.imageCredit);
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
      setMediaError(t('formMicError'));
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
      setMediaError(t('formImgError'));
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

  const handleAddManualContext = () => {
    if (!ctxSentence.trim()) return;
    const now = new Date();
    const dateStr = `${String(now.getDate()).padStart(2, '0')}.${String(
      now.getMonth() + 1
    ).padStart(2, '0')}.${now.getFullYear()}`;
    const newCtx: PressContext = {
      id: generateId(),
      sentence: ctxSentence.trim(),
      source: ctxSource.trim() || 'Basın',
      category: '',
      date: dateStr,
      url: ctxUrl.trim(),
      note: ctxNote.trim(),
    };
    setContexts((prev) => [newCtx, ...prev]);
    setCtxSentence('');
    setCtxUrl('');
    setCtxNote('');
    setShowAddCtx(false);
  };

  const handleAIAnalyzeAndFetch = async () => {
    if (!word.trim() || aiBusy) return;
    setAiBusy(true);
    setAiNotice('');
    setSaveError('');
    const typedWord = word.trim();
    const arabicWordChangedFromInitial =
      Boolean(initialEntry) &&
      stripHarakat(typedWord) !== stripHarakat(initialEntry?.word || '');

    // Respect user's explicitly chosen tags (new entry, touched tags, or same word),
    // while avoiding stale old tags when the user replaced the Arabic word without touching tags.
    const userSelectedTags =
      !initialEntry || tagsTouched || !arabicWordChangedFromInitial ? typeTags : [];

    const currentMeaningCombined = formatMeaningsForStorage(meanings);
    const meaningHintForAI =
      arabicWordChangedFromInitial && !meaningTouched
        ? ''
        : initialEntry && !meaningTouched
        ? ''
        : currentMeaningCombined;
    try {
      const res = await enrichWordWithAI({
        word: typedWord,
        meaning: meaningHintForAI,
        forms: '',
        typeTags: userSelectedTags,
        preferredTags: userSelectedTags,
        domains: pressSources.map((s) => s.domain),
        onlyContexts: false,
        forceRefresh: true,
        uiLang: 'ar',
      });

      const d = res.data;
      const isFullAI = res.mode === 'gemini-grounded';
      setAiMode(res.mode);
      if (res.quota) setAiQuota(res.quota);

      const nextCanonical = d.canonicalWord || d.vocalizedWord || '';
      const normalizedChanged =
        Boolean(nextCanonical) && stripHarakat(nextCanonical) !== stripHarakat(typedWord);
      if (nextCanonical) {
        setWord(nextCanonical);
      }

      const incomingMeanings =
        Array.isArray(d.meanings) && d.meanings.length > 0
          ? d.meanings
          : parseMeanings(d.meaning);
      if (
        incomingMeanings.length > 0 &&
        (!currentMeaningCombined || !meaningTouched || arabicWordChangedFromInitial)
      ) {
        setMeanings(incomingMeanings);
        setMeaningTouched(false);
      }

      if (isFullAI) {
        // Full AI tashih: overwrite & correct ALL linguistic fields cleanly (honoring selected tags!)
        if (d.nuance !== undefined) setNuance(d.nuance || '');
        if (Array.isArray(d.typeTags)) setTypeTags(d.typeTags);
        if (d.morphology) {
          setRoot(d.morphology.root || '');
          setForms(d.morphology.forms || '');
          setPreposition(d.morphology.preposition || '');
        }
        if (Array.isArray(d.prepositionUsages)) {
          setPrepositionUsages(d.prepositionUsages);
        }
        if (Array.isArray(d.synonyms)) {
          setSynonymsInput(d.synonyms.join('، '));
        }
        if (Array.isArray(d.antonyms)) {
          setAntonymsInput(d.antonyms.join('، '));
        }
      } else {
        // Offline fallback: only fill empty fields so we never wipe valid data without Gemini
        if (!nuance.trim() && d.nuance) setNuance(d.nuance);
        if (Array.isArray(d.typeTags) && d.typeTags.length > 0 && typeTags.length === 0) {
          setTypeTags(d.typeTags);
        }
        if (d.morphology?.root) setRoot(d.morphology.root);
        if (d.morphology?.forms) setForms(d.morphology.forms);
        if (d.morphology?.preposition && !preposition.trim()) {
          setPreposition(d.morphology.preposition);
        }
        if (Array.isArray(d.prepositionUsages) && d.prepositionUsages.length > 0) {
          setPrepositionUsages(d.prepositionUsages);
        }
        if (!synonymsInput.trim() && d.synonyms?.length) setSynonymsInput(d.synonyms.join('، '));
        if (!antonymsInput.trim() && d.antonyms?.length) setAntonymsInput(d.antonyms.join('، '));
      }

      if (d.contexts?.length) {
        setContexts((prev) =>
          arabicWordChangedFromInitial ? mergeContexts([], d.contexts) : mergeContexts(prev, d.contexts)
        );
      } else if (arabicWordChangedFromInitial) {
        setContexts([]);
      }

      const maziPrefix = normalizedChanged
        ? t('formNormalizedPrefix', { from: typedWord, to: nextCanonical })
        : '';
      if (res.warning) {
        setAiNotice(`${maziPrefix}${res.warning}`);
      } else {
        setAiNotice(
          `${maziPrefix}${
            initialEntry
              ? t('formNoticeCorrected', { count: d.contexts?.length || 0 })
              : t('formNoticeAnalyzed', { count: d.contexts?.length || 0 })
          }`
        );
      }
      showToast?.(
        initialEntry
          ? t('formToastCorrected')
          : normalizedChanged
          ? t('formToastNormalized', { word: nextCanonical })
          : t('formToastAnalyzed')
      );
    } catch (err: unknown) {
      setAiNotice(err instanceof Error ? err.message : t('formErrService'));
    } finally {
      setAiBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (aiBusy || saving) return;
    setSaveError('');

    let finalWord = word.trim();
    if (!finalWord) {
      setSaveError(t('formErrWordRequired'));
      return;
    }

    let finalMeaning = formatMeaningsForStorage(meanings);
    let finalNuance = nuance.trim();
    let finalTypeTags = Array.isArray(typeTags) ? typeTags : [];
    let finalRoot = root.trim();
    let finalForms = forms.trim();
    let finalPrep = preposition.trim();
    let finalPrepUsages = (Array.isArray(prepositionUsages) ? prepositionUsages : [])
      .filter((u) => u && typeof u.preposition === 'string' && u.preposition.trim().length > 0)
      .map((u) => ({
        preposition: u.preposition.trim(),
        meaning: typeof u.meaning === 'string' ? u.meaning.trim() : '',
      }));
    let finalSynonyms = parseList(synonymsInput);
    let finalAntonyms = parseList(antonymsInput);
    let finalContexts = Array.isArray(contexts) ? contexts : [];

    const shouldAutoEnrich =
      !initialEntry &&
      getAutoEnrichPref() &&
      (!finalRoot || !finalForms || finalContexts.length === 0 || !finalMeaning);

    if (shouldAutoEnrich) {
      setAiBusy(true);
      setAiNotice(t('formAutoEnrichNotice'));
      try {
        const res = await enrichWordWithAI({
          word: finalWord,
          meaning: finalMeaning,
          forms: finalForms,
          typeTags: finalTypeTags,
          preferredTags: finalTypeTags,
          domains: pressSources.map((s) => s.domain),
          onlyContexts: false,
          uiLang: 'ar',
        });
        const d = res.data;
        const nextCanonical = d.canonicalWord || d.vocalizedWord || '';
        if (nextCanonical) finalWord = nextCanonical;
        if (!finalMeaning) {
          const aiMeanings =
            Array.isArray(d.meanings) && d.meanings.length > 0
              ? d.meanings
              : parseMeanings(d.meaning);
          finalMeaning = formatMeaningsForStorage(aiMeanings) || d.meaning || '';
        }
        if (!finalNuance && d.nuance) finalNuance = d.nuance;
        if (finalTypeTags.length === 0 && Array.isArray(d.typeTags)) finalTypeTags = d.typeTags;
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
      const msg = t('formErrMeaningRequired');
      setAiNotice(msg);
      setSaveError(msg);
      return;
    }

    const entry: WordEntry = {
      id: initialEntry?.id || generateId(),
      word: finalWord,
      wordPlain: stripHarakat(finalWord),
      meaning: finalMeaning,
      nuance: finalNuance,
      dateKey: dateKey || initialEntry?.dateKey || getTodayDateKey(),
      createdAt: initialEntry?.createdAt || Date.now(),
      typeTags: finalTypeTags,
      domainTags: [],
      morphology: {
        root: finalRoot,
        forms: finalForms,
        preposition: finalPrep || finalPrepUsages.map((u) => u.preposition).join(' / '),
      },
      prepositionUsages: finalPrepUsages,
      synonyms: finalSynonyms,
      antonyms: finalAntonyms,
      audioBlob: audioBlob || undefined,
      audioUrl: audioBlob ? undefined : audioUrl,
      audioPath: audioBlob ? audioPath : audioUrl ? audioPath : undefined,
      imageBlob: imageBlob || undefined,
      imageUrl: imageBlob ? undefined : imageUrl,
      imagePath: imageBlob ? imagePath : imageUrl ? imagePath : undefined,
      imageCredit: imageBlob ? undefined : imageCredit,
      youtubeClips: initialEntry?.youtubeClips || [],
      contexts: finalContexts,
      srs: initialEntry?.srs || createInitialSRS(),
    };

    setSaving(true);
    try {
      await onSave(entry);
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : t('formErrSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 flex items-end md:items-center justify-center md:p-6 [@media(max-height:520px)]:p-0 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[var(--bg-elevated)] border-t md:border [@media(max-height:520px)]:border-x-0 border-[var(--border-strong)] w-full md:max-w-2xl max-h-[92dvh] md:max-h-[90dvh] [@media(max-height:520px)]:max-h-[100dvh] flex flex-col px-safe"
      >
        <div className="px-4 sm:px-5 py-3 [@media(max-height:520px)]:py-2 border-b border-[var(--border-strong)] flex items-center justify-between shrink-0">
          <span className="font-mono-swiss text-xs font-semibold uppercase tracking-widest">
            {initialEntry ? t('formTitleEdit') : t('formTitleNew')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
            aria-label={t('formCloseAria')}
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="p-4 sm:p-5 pb-[calc(1.25rem+var(--safe-bottom))] overflow-y-auto overscroll-contain space-y-5 flex-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formWordLabel')}
              </label>
              <input
                type="text"
                required
                dir="rtl"
                value={word}
                onChange={(e) => setWord(e.target.value)}
                placeholder={t('formWordPlaceholder')}
                className="w-full px-3 py-2 font-arabic text-2xl border border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formDateLabel')}
              </label>
              <input
                type="date"
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
                className="w-full px-3 py-2.5 font-mono-swiss text-xs border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
                {t('formTagsLabel')}
              </span>
              <span className="font-mono-swiss text-[10px] text-[var(--accent-text)]">
                {t('formTagsGuideHint')}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {TYPE_TAGS.map((tag) => {
                const active = typeTags.includes(tag);
                return (
                  <button
                    type="button"
                    key={tag}
                    onClick={() => {
                      setTagsTouched(true);
                      toggleItem(typeTags, setTypeTags, tag);
                    }}
                    className={`px-2 py-1 text-xs border transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {tTag(tag)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="relative border-2 border-[var(--accent)] bg-[var(--bg-surface)] p-3 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono-swiss text-[10px] font-semibold uppercase tracking-widest text-[var(--accent-text)] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    {t('formAnalysisBanner')}
                  </span>

                  {/* Hover / Tap Info Trigger */}
                  <button
                    type="button"
                    onClick={() => setShowAiHelp((v) => !v)}
                    onMouseEnter={() => setShowAiHelp(true)}
                    onMouseLeave={() => setShowAiHelp(false)}
                    onFocus={() => setShowAiHelp(true)}
                    onBlur={() => setShowAiHelp(false)}
                    aria-label={t('formAnalysisHelpAria')}
                    aria-expanded={showAiHelp}
                    className="p-0.5 text-[var(--text-secondary)] hover:text-[var(--accent-text)] focus:outline-none focus:text-[var(--accent-text)] transition-colors"
                  >
                    <Info className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>

                {aiQuota && (
                  <div>
                    <span className="inline-block px-1.5 py-0.5 text-[10px] font-mono-swiss border border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)]">
                      {t('formDailyQuota', { used: aiQuota.used })}
                    </span>
                  </div>
                )}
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
                    {t('formScanning')}
                  </>
                ) : (
                  <>
                    <Newspaper className="w-3.5 h-3.5" aria-hidden="true" />
                    {initialEntry ? t('formBtnCorrect') : t('formBtnAnalyze')}
                  </>
                )}
              </button>
            </div>

            {showAiHelp && (
              <div
                role="tooltip"
                onMouseEnter={() => setShowAiHelp(true)}
                onMouseLeave={() => setShowAiHelp(false)}
                className="absolute left-0 right-0 top-full mt-1.5 z-30 p-3 bg-[var(--bg-ink)] text-[var(--text-on-ink)] border border-[var(--border-strong)] text-xs leading-relaxed shadow-lg"
              >
                {t('formAnalysisHelpText')}
              </div>
            )}
            {aiNotice && (
              <div className="text-[11px] text-[var(--text-primary)] border-t border-[var(--border-subtle)] pt-2 flex items-center justify-between gap-2">
                <span>{aiNotice}</span>
                {aiMode && (
                  <span className="font-mono-swiss text-[10px] uppercase px-1.5 py-0.5 border border-[var(--border-strong)] shrink-0">
                    {aiMode === 'gemini-grounded' ? t('formBadgeGrounded') : t('formBadgeLive')}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
                  {t('formMeaningLabel')} {getSavedGeminiKey() ? t('formMeaningAutoHint') : '*'}
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setMeanings((prev) => [...prev, '']);
                    setMeaningTouched(true);
                  }}
                  className="px-2 py-0.5 text-[10px] font-mono-swiss uppercase border border-[var(--border-subtle)] hover:border-[var(--accent)] hover:text-[var(--accent-text)] inline-flex items-center gap-1 transition-colors"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  {t('formAddMeaning').replace(/^\+\s*/, '')}
                </button>
              </div>
              <div className="space-y-1.5">
                {meanings.map((mItem, idx) => {
                  const isArItem = isPredominantlyArabic(mItem);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      {meanings.length > 1 && (
                        <span className="font-mono-swiss text-[10px] font-semibold text-[var(--accent-text)] w-5 text-center shrink-0">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                      )}
                      <input
                        type="text"
                        dir="auto"
                        required={idx === 0 && !getSavedGeminiKey()}
                        value={mItem}
                        onChange={(e) => {
                          const val = e.target.value;
                          setMeanings((prev) => prev.map((v, i) => (i === idx ? val : v)));
                          setMeaningTouched(true);
                        }}
                        placeholder={
                          idx === 0 ? t('formMeaningPlaceholder') : t('formMeaningExtraPlaceholder')
                        }
                        className={`flex-1 px-3 py-2 border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)] ${
                          isArItem ? 'font-arabic-ui text-base' : 'text-sm'
                        }`}
                      />
                      {meanings.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setMeanings((prev) => prev.filter((_, i) => i !== idx));
                            setMeaningTouched(true);
                          }}
                          className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--signal-red)] shrink-0"
                          title={t('formRemoveRowTitle')}
                          aria-label={t('formRemoveRowTitle')}
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formNuanceLabel')}
              </label>
              <textarea
                rows={2}
                dir="auto"
                value={nuance}
                onChange={(e) => setNuance(e.target.value)}
                placeholder={t('formNuancePlaceholder')}
                className={`w-full px-3 py-2 border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)] ${
                  isPredominantlyArabic(nuance) ? 'font-arabic-ui text-sm' : 'text-xs'
                }`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--border-subtle)]">
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formRootLabel')}
              </label>
              <input
                type="text"
                dir="rtl"
                value={root}
                onChange={(e) => setRoot(e.target.value)}
                placeholder="ك ت ب"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formFormsLabel')}
              </label>
              <input
                type="text"
                dir="rtl"
                value={forms}
                onChange={(e) => setForms(e.target.value)}
                placeholder="كَتَبَ / يَكْتُبُ / اُكْتُبْ / كِتَابَة"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formPrepLabel')}
              </label>
              <input
                type="text"
                dir="rtl"
                value={preposition}
                onChange={(e) => setPreposition(e.target.value)}
                placeholder="إلى / عن / على"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                {t('formPrepUsagesLabel')}
              </span>
              <button
                type="button"
                onClick={() =>
                  setPrepositionUsages((prev) => [...prev, { preposition: '', meaning: '' }])
                }
                className="px-2 py-0.5 text-[10px] font-mono-swiss uppercase border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              >
                {t('formAddPrep')}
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
                      dir="auto"
                      value={item.meaning}
                      onChange={(e) =>
                        setPrepositionUsages((prev) =>
                          prev.map((u, i) =>
                            i === idx ? { ...u, meaning: e.target.value } : u
                          )
                        )
                      }
                      placeholder={t('formPrepMeaningPlaceholder')}
                      className={`flex-1 px-2.5 py-1.5 border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)] ${
                        isPredominantlyArabic(item.meaning) ? 'font-arabic-ui text-sm' : 'text-xs'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setPrepositionUsages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--signal-red)]"
                      title={t('formRemoveRowTitle')}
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
                {t('formSynonymsLabel')}
              </label>
              <input
                type="text"
                dir="rtl"
                value={synonymsInput}
                onChange={(e) => setSynonymsInput(e.target.value)}
                placeholder="دَوَّنَ، سَطَّرَ"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formAntonymsLabel')}
              </label>
              <input
                type="text"
                dir="rtl"
                value={antonymsInput}
                onChange={(e) => setAntonymsInput(e.target.value)}
                placeholder="مَحَا، أَزَالَ"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                  {t('formContextsHeading', { count: contexts.length })}
                </span>
                {contexts.length > 0 && (
                  <span className="hidden sm:inline font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                    · {t('formContextsSavedNote')}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowAddCtx((v) => !v)}
                className="px-2 py-0.5 text-[10px] font-mono-swiss uppercase border border-[var(--border-strong)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] inline-flex items-center gap-1 transition-colors"
              >
                {showAddCtx ? (
                  t('detailCloseAddCtx')
                ) : (
                  <>
                    <Plus className="w-3 h-3" aria-hidden="true" />
                    {t('detailAddManualCtx').replace(/^\+\s*/, '')}
                  </>
                )}
              </button>
            </div>

            {showAddCtx && (
              <div className="p-3 border border-[var(--border-strong)] bg-[var(--bg-surface)] space-y-2.5">
                <div>
                  <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                    {t('detailManualSentenceLabel')}
                  </label>
                  <textarea
                    rows={2}
                    dir="rtl"
                    value={ctxSentence}
                    onChange={(e) => setCtxSentence(e.target.value)}
                    placeholder={t('detailManualSentencePlaceholder')}
                    className="w-full p-2 font-arabic text-base bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                      {t('detailManualSourceLabel')}
                    </label>
                    <input
                      type="text"
                      list="form-press-source-suggestions"
                      value={ctxSource}
                      onChange={(e) => setCtxSource(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                    <datalist id="form-press-source-suggestions">
                      {pressSources.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                      {t('detailManualUrlLabel')}
                    </label>
                    <input
                      type="url"
                      dir="ltr"
                      value={ctxUrl}
                      onChange={(e) => setCtxUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                    {t('detailManualNoteLabel')}
                  </label>
                  <input
                    type="text"
                    dir="auto"
                    value={ctxNote}
                    onChange={(e) => setCtxNote(e.target.value)}
                    placeholder={t('detailManualNotePlaceholder')}
                    className={`w-full px-2.5 py-1.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none ${
                      isPredominantlyArabic(ctxNote) ? 'font-arabic-ui text-sm' : 'text-xs'
                    }`}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddCtx(false)}
                    className="px-3 py-1 text-[11px] border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
                  >
                    {t('cancelShort')}
                  </button>
                  <button
                    type="button"
                    disabled={!ctxSentence.trim()}
                    onClick={handleAddManualContext}
                    className="px-3.5 py-1 text-[11px] font-semibold uppercase tracking-wider bg-[var(--bg-ink)] text-[var(--text-on-ink)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50 transition-colors"
                  >
                    {t('detailSaveContext')}
                  </button>
                </div>
              </div>
            )}

            {contexts.length > 0 && (
              <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)]">
                {contexts.map((ctx) => {
                  const cleanSource = ctx.source.replace(/\s*\(YZ\)\s*/g, '').trim();
                  const hasLink = isRealArticleUrl(ctx.url);
                  const markedHref = hasLink
                    ? buildMarkedSourceUrl(ctx.url!, ctx.sentence, word, forms)
                    : '';
                  return (
                    <div
                      key={ctx.id}
                      className="p-2.5 bg-[var(--bg-surface)] flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="font-mono-swiss text-[10px] text-[var(--text-secondary)] flex flex-wrap items-center gap-2">
                          {hasLink ? (
                            <a
                              href={markedHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[var(--accent)]/10 border border-[var(--accent)]/40 hover:bg-[var(--accent)] hover:text-white hover:border-[var(--accent)] text-[var(--accent-text)] font-semibold transition-colors"
                              title={t('detailOpenMarkedTitle')}
                            >
                              <span>{cleanSource || t('detailSourceLink')}</span>
                              <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="font-semibold text-[var(--text-primary)]">
                              {cleanSource}
                            </span>
                          )}
                          {ctx.category && <span>[{ctx.category}]</span>}
                          {ctx.date && <span>{ctx.date}</span>}
                        </div>
                        <p dir="rtl" className="font-arabic text-base text-[var(--text-primary)] leading-relaxed">
                          {ctx.sentence}
                        </p>
                        {ctx.note && (
                          <p
                            dir="auto"
                            className={`text-[var(--text-secondary)] border-s-2 border-[var(--border-subtle)] ps-2 ${
                              isPredominantlyArabic(ctx.note) ? 'font-arabic-ui text-xs' : 'text-[11px]'
                            }`}
                          >
                            {ctx.note}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => setContexts((prev) => prev.filter((c) => c.id !== ctx.id))}
                        className="p-1 text-[var(--text-secondary)] hover:text-[var(--signal-red)] shrink-0"
                        title={t('formRemoveContextTitle')}
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--text-primary)] font-semibold">
                {t('formMediaHeading')}
              </span>
              <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)]">
                {t('formYoutubeSoon')}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3 bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2">
                <div className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
                  {t('formAudioHeading')}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isRecording ? (
                    <button
                      type="button"
                      onClick={startRecording}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] transition-colors"
                    >
                      <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                      {t('formRecord')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={stopRecording}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--signal-red)] text-white border border-[var(--signal-red)]"
                    >
                      <Square className="w-3.5 h-3.5" aria-hidden="true" />
                      {t('formStopRec', { sec: recSeconds })}
                    </button>
                  )}

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-pointer">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    {t('formUpload')}
                    <input
                      type="file"
                      accept="audio/*"
                      onChange={handleAudioUpload}
                      className="hidden"
                    />
                  </label>
                </div>
                {(audioBlob || audioUrl) && (
                  <div className="flex items-center justify-between pt-1">
                    <AudioPlayer blob={audioBlob} src={audioUrl} compact />
                    <button
                      type="button"
                      onClick={() => {
                        setAudioBlob(null);
                        setAudioUrl(undefined);
                        setAudioPath(undefined);
                      }}
                      className="text-[11px] font-mono-swiss text-[var(--signal-red)] hover:underline"
                    >
                      {t('formRemove')}
                    </button>
                  </div>
                )}
              </div>

              <div className="p-3 bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2">
                <div className="font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
                  {t('formPhotoHeading')}
                </div>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-ink)] hover:text-[var(--text-on-ink)] cursor-pointer transition-colors">
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  {t('formPickPhoto')}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </label>
                {(imageBlob || imageUrl) && (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <BlobImage
                      blob={imageBlob}
                      src={imageUrl}
                      className="h-12 w-16 object-cover border border-[var(--border-strong)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setImageBlob(null);
                        setImageUrl(undefined);
                        setImagePath(undefined);
                        setImageCredit(undefined);
                      }}
                      className="text-[11px] font-mono-swiss text-[var(--signal-red)] hover:underline"
                    >
                      {t('formRemove')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {mediaError && (
            <div className="text-xs text-[var(--signal-red)] font-mono-swiss">{mediaError}</div>
          )}

          {saveError && (
            <div
              role="alert"
              className="p-3 border border-[var(--signal-red)] bg-[var(--signal-red-soft)] text-xs text-[var(--text-primary)] leading-relaxed"
            >
              {saveError}
            </div>
          )}

          <div className="pt-4 border-t border-[var(--border-strong)] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 min-h-[42px] text-xs font-semibold uppercase tracking-wider border border-[var(--border-subtle)] hover:border-[var(--border-strong)] disabled:opacity-50"
            >
              {t('cancelShort')}
            </button>
            <button
              type="submit"
              disabled={aiBusy || saving}
              className="px-5 min-h-[42px] text-xs font-semibold uppercase tracking-wider bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-60 inline-flex items-center gap-2"
            >
              {(aiBusy || saving) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {aiBusy
                ? t('formSubmittingAnalyze')
                : saving
                ? t('formSubmittingSave')
                : initialEntry
                ? t('formSaveChanges')
                : t('formCreateEntry')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
