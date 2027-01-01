import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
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
import type {
  PrepositionUsage,
  PressContext,
  PressSource,
  WordEntry,
  WordSense,
} from '../types/kelimat';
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
import { getEntrySenses, isPredominantlyArabic } from '../utils/normalizeEntry';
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

interface SenseDraft {
  id: string;
  vocalizedWord: string;
  meaning: string;
  nuance: string;
  typeTags: string[];
  root: string;
  forms: string;
  preposition: string;
  prepositionUsages: PrepositionUsage[];
  synonymsInput: string;
  antonymsInput: string;
  contexts: PressContext[];
}

function createEmptySenseDraft(inheritedRoot = '', inheritedWord = ''): SenseDraft {
  return {
    id: generateId(),
    vocalizedWord: inheritedWord,
    meaning: '',
    nuance: '',
    typeTags: [],
    root: inheritedRoot,
    forms: '',
    preposition: '',
    prepositionUsages: [],
    synonymsInput: '',
    antonymsInput: '',
    contexts: [],
  };
}

function wordSenseToDraft(sense: WordSense, fallbackWord: string): SenseDraft {
  return {
    id: sense.id || generateId(),
    vocalizedWord: sense.vocalizedWord || fallbackWord,
    meaning: sense.meaning || '',
    nuance: sense.nuance || '',
    typeTags: Array.isArray(sense.typeTags) ? sense.typeTags : [],
    root: sense.morphology?.root || '',
    forms: sense.morphology?.forms || '',
    preposition: sense.morphology?.preposition || '',
    prepositionUsages: Array.isArray(sense.prepositionUsages)
      ? sense.prepositionUsages
          .filter((u): u is PrepositionUsage => Boolean(u && typeof u === 'object'))
          .map((u) => ({
            preposition: typeof u.preposition === 'string' ? u.preposition : '',
            meaning: typeof u.meaning === 'string' ? u.meaning : '',
          }))
      : [],
    synonymsInput: (Array.isArray(sense.synonyms) ? sense.synonyms : []).join('، '),
    antonymsInput: (Array.isArray(sense.antonyms) ? sense.antonyms : []).join('، '),
    contexts: Array.isArray(sense.contexts) ? sense.contexts : [],
  };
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
  const [dateKey, setDateKey] = useState(initialEntry?.dateKey || getTodayDateKey());
  const [typeTags, setTypeTags] = useState<string[]>(initialEntry?.typeTags || []);
  const [meaningTouched, setMeaningTouched] = useState(false);
  const [tagsTouched, setTagsTouched] = useState(false);

  const [senseDrafts, setSenseDrafts] = useState<SenseDraft[]>(() => {
    if (initialEntry) {
      return getEntrySenses(initialEntry).map((s) => wordSenseToDraft(s, initialEntry.word));
    }
    return [createEmptySenseDraft()];
  });
  const [activeSenseIdx, setActiveSenseIdx] = useState(0);
  const safeSenseIdx = Math.min(activeSenseIdx, Math.max(0, senseDrafts.length - 1));
  const activeSense = senseDrafts[safeSenseIdx] || senseDrafts[0];

  const updateActiveSense = (updater: (prev: SenseDraft) => SenseDraft) => {
    setSenseDrafts((prev) => prev.map((s, idx) => (idx === safeSenseIdx ? updater(s) : s)));
  };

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
    updateActiveSense((s) => ({ ...s, contexts: [newCtx, ...s.contexts] }));
    setCtxSentence('');
    setCtxUrl('');
    setCtxNote('');
    setShowAddCtx(false);
  };

  const handleAddSenseCard = () => {
    const inheritedRoot = senseDrafts[0]?.root || '';
    const nextIdx = senseDrafts.length;
    setSenseDrafts((prev) => [...prev, createEmptySenseDraft(inheritedRoot, word.trim())]);
    setActiveSenseIdx(nextIdx);
    setMeaningTouched(true);
    setShowAddCtx(false);
  };

  const handleRemoveSenseCard = (idxToRemove: number) => {
    if (senseDrafts.length <= 1) return;
    setSenseDrafts((prev) => prev.filter((_, idx) => idx !== idxToRemove));
    setActiveSenseIdx((curr) =>
      curr >= idxToRemove ? Math.max(0, curr - 1) : curr
    );
    setMeaningTouched(true);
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

    const currentMeaningCombined = formatMeaningsForStorage(senseDrafts.map((s) => s.meaning));
    const isEcnasRequest = userSelectedTags.includes('Ecnâs');
    const filledManualCount = senseDrafts.filter((s) => s.meaning.trim().length > 0).length;
    const meaningHintForAI =
      arabicWordChangedFromInitial && !meaningTouched
        ? ''
        : isEcnasRequest && !(meaningTouched && filledManualCount >= 2)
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

      if (isFullAI && Array.isArray(d.senses) && d.senses.length >= 2) {
        // Multi-sense Ecnâs result: build a complete, independent card draft for EVERY sense!
        const nextDrafts = d.senses.map((s) =>
          wordSenseToDraft(s, nextCanonical || typedWord)
        );
        setSenseDrafts(nextDrafts);
        setActiveSenseIdx(0);
        setMeaningTouched(false);
        const nextTags = Array.isArray(d.typeTags) ? [...d.typeTags] : [...typeTags];
        if (!nextTags.includes('Ecnâs')) nextTags.push('Ecnâs');
        setTypeTags(nextTags);
      } else {
        const incomingMeanings =
          Array.isArray(d.meanings) && d.meanings.length > 0
            ? d.meanings
            : parseMeanings(d.meaning);

        if (isFullAI) {
          if (Array.isArray(d.typeTags)) setTypeTags(d.typeTags);
          setSenseDrafts((prev) => {
            const targetIdx = Math.min(activeSenseIdx, Math.max(0, prev.length - 1));
            return prev.map((draft, idx) => {
              if (idx !== targetIdx) return draft;
              return {
                ...draft,
                vocalizedWord: nextCanonical || draft.vocalizedWord || typedWord,
                meaning:
                  incomingMeanings[0] &&
                  (!draft.meaning.trim() || !meaningTouched || arabicWordChangedFromInitial)
                    ? incomingMeanings[0]
                    : draft.meaning,
                nuance: d.nuance !== undefined ? d.nuance || '' : draft.nuance,
                typeTags: Array.isArray(d.typeTags) ? d.typeTags : draft.typeTags,
                root: d.morphology ? d.morphology.root || '' : draft.root,
                forms: d.morphology ? d.morphology.forms || '' : draft.forms,
                preposition: d.morphology ? d.morphology.preposition || '' : draft.preposition,
                prepositionUsages: Array.isArray(d.prepositionUsages)
                  ? d.prepositionUsages
                  : draft.prepositionUsages,
                synonymsInput: Array.isArray(d.synonyms)
                  ? d.synonyms.join('، ')
                  : draft.synonymsInput,
                antonymsInput: Array.isArray(d.antonyms)
                  ? d.antonyms.join('، ')
                  : draft.antonymsInput,
                contexts: d.contexts?.length
                  ? arabicWordChangedFromInitial
                    ? mergeContexts([], d.contexts)
                    : mergeContexts(draft.contexts, d.contexts)
                  : arabicWordChangedFromInitial
                  ? []
                  : draft.contexts,
              };
            });
          });
          setMeaningTouched(false);
        } else {
          // Offline fallback: only fill empty fields on the active card
          if (Array.isArray(d.typeTags) && d.typeTags.length > 0 && typeTags.length === 0) {
            setTypeTags(d.typeTags);
          }
          updateActiveSense((draft) => ({
            ...draft,
            meaning: !draft.meaning.trim() && incomingMeanings[0] ? incomingMeanings[0] : draft.meaning,
            nuance: !draft.nuance.trim() && d.nuance ? d.nuance : draft.nuance,
            root: d.morphology?.root || draft.root,
            forms: d.morphology?.forms || draft.forms,
            preposition: !draft.preposition.trim() && d.morphology?.preposition ? d.morphology.preposition : draft.preposition,
            prepositionUsages:
              draft.prepositionUsages.length === 0 && d.prepositionUsages?.length
                ? d.prepositionUsages
                : draft.prepositionUsages,
            synonymsInput: !draft.synonymsInput.trim() && d.synonyms?.length ? d.synonyms.join('، ') : draft.synonymsInput,
            antonymsInput: !draft.antonymsInput.trim() && d.antonyms?.length ? d.antonyms.join('، ') : draft.antonymsInput,
            contexts: d.contexts?.length ? mergeContexts(draft.contexts, d.contexts) : draft.contexts,
          }));
        }
      }

      // Auto-attach encyclopedic photo for concrete physical nouns (never overwrite user's personal photo!)
      if (isFullAI && !imageBlob && !imagePath) {
        const isExistingAutoPhoto = Boolean(imageCredit && /wikimedia|wikipedia/i.test(imageCredit));
        if (d.imageUrl && (!imageUrl || arabicWordChangedFromInitial || isExistingAutoPhoto)) {
          setImageUrl(d.imageUrl);
          setImageCredit(d.imageCredit || 'Wikimedia Commons');
          setImagePath(undefined);
        } else if (!d.imageUrl && arabicWordChangedFromInitial && isExistingAutoPhoto) {
          setImageUrl(undefined);
          setImageCredit(undefined);
        }
      }

      const senseCount = Array.isArray(d.senses) && d.senses.length >= 2 ? d.senses.length : 0;
      const totalCtxCount =
        senseCount >= 2
          ? d.senses!.reduce((acc, s) => acc + (s.contexts?.length || 0), 0)
          : d.contexts?.length || 0;
      const maziPrefix = normalizedChanged
        ? t('formNormalizedPrefix', { from: typedWord, to: nextCanonical })
        : '';
      const ecnasPrefix = senseCount >= 2 ? `Ecnâs (${senseCount}) — ` : '';
      if (res.warning) {
        setAiNotice(`${maziPrefix}${ecnasPrefix}${res.warning}`);
      } else {
        setAiNotice(
          `${maziPrefix}${ecnasPrefix}${
            initialEntry
              ? t('formNoticeCorrected', { count: totalCtxCount })
              : t('formNoticeAnalyzed', { count: totalCtxCount })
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

  const draftToWordSense = (draft: SenseDraft, fallbackWord: string): WordSense => {
    const cleanPreps = (Array.isArray(draft.prepositionUsages) ? draft.prepositionUsages : [])
      .filter((u) => u && typeof u.preposition === 'string' && u.preposition.trim().length > 0)
      .map((u) => ({
        preposition: u.preposition.trim(),
        meaning: typeof u.meaning === 'string' ? u.meaning.trim() : '',
      }));
    return {
      id: draft.id || generateId(),
      vocalizedWord: draft.vocalizedWord.trim() || fallbackWord,
      meaning: draft.meaning.trim(),
      nuance: draft.nuance.trim(),
      typeTags: draft.typeTags.length > 0 ? draft.typeTags : typeTags.filter((tag) => tag !== 'Ecnâs'),
      morphology: {
        root: draft.root.trim(),
        forms: draft.forms.trim(),
        preposition: draft.preposition.trim() || cleanPreps.map((u) => u.preposition).join(' / '),
      },
      prepositionUsages: cleanPreps,
      synonyms: parseList(draft.synonymsInput),
      antonyms: parseList(draft.antonymsInput),
      contexts: Array.isArray(draft.contexts) ? draft.contexts : [],
    };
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

    let finalTypeTags = Array.isArray(typeTags) ? [...typeTags] : [];
    let finalImageUrl = imageUrl;
    let finalImageCredit = imageCredit;
    let workingDrafts = senseDrafts.map((d) => ({ ...d }));
    const nonEmptyDrafts = workingDrafts.filter((d) => d.meaning.trim().length > 0);
    const hasIncompleteSense = workingDrafts.some(
      (d) =>
        !d.root.trim() ||
        !d.forms.trim() ||
        d.contexts.length === 0 ||
        !d.meaning.trim()
    );

    const shouldAutoEnrich =
      !initialEntry && getAutoEnrichPref() && hasIncompleteSense;

    if (shouldAutoEnrich) {
      setAiBusy(true);
      setAiNotice(t('formAutoEnrichNotice'));
      try {
        const isMulti = nonEmptyDrafts.length >= 2 || finalTypeTags.includes('Ecnâs');
        const reqTags =
          isMulti && !finalTypeTags.includes('Ecnâs')
            ? [...finalTypeTags, 'Ecnâs']
            : finalTypeTags;
        const res = await enrichWordWithAI({
          word: finalWord,
          meaning: formatMeaningsForStorage(nonEmptyDrafts.map((d) => d.meaning)),
          forms: workingDrafts[0]?.forms || '',
          typeTags: reqTags,
          preferredTags: reqTags,
          domains: pressSources.map((s) => s.domain),
          onlyContexts: false,
          uiLang: 'ar',
        });
        const d = res.data;
        const nextCanonical = d.canonicalWord || d.vocalizedWord || '';
        if (nextCanonical) finalWord = nextCanonical;
        if (finalTypeTags.length === 0 && Array.isArray(d.typeTags)) {
          finalTypeTags = d.typeTags;
        }
        if (!imageBlob && !imagePath && !finalImageUrl && d.imageUrl) {
          finalImageUrl = d.imageUrl;
          finalImageCredit = d.imageCredit || 'Wikimedia Commons';
        }
        if (Array.isArray(d.senses) && d.senses.length >= 2) {
          workingDrafts = d.senses.map((s) => wordSenseToDraft(s, finalWord));
          if (!finalTypeTags.includes('Ecnâs')) finalTypeTags.push('Ecnâs');
        } else {
          const first = workingDrafts[0] || createEmptySenseDraft('', finalWord);
          const aiMeanings =
            Array.isArray(d.meanings) && d.meanings.length > 0
              ? d.meanings
              : parseMeanings(d.meaning);
          workingDrafts[0] = {
            ...first,
            vocalizedWord: first.vocalizedWord.trim() || finalWord,
            meaning: first.meaning.trim() || aiMeanings[0] || d.meaning || '',
            nuance: first.nuance.trim() || d.nuance || '',
            root: first.root.trim() || d.morphology?.root || '',
            forms: first.forms.trim() || d.morphology?.forms || '',
            preposition: first.preposition.trim() || d.morphology?.preposition || '',
            prepositionUsages:
              first.prepositionUsages.length > 0
                ? first.prepositionUsages
                : Array.isArray(d.prepositionUsages)
                ? d.prepositionUsages
                : [],
            synonymsInput:
              first.synonymsInput.trim() ||
              (Array.isArray(d.synonyms) ? d.synonyms.join('، ') : ''),
            antonymsInput:
              first.antonymsInput.trim() ||
              (Array.isArray(d.antonyms) ? d.antonyms.join('، ') : ''),
            contexts: d.contexts?.length
              ? mergeContexts(first.contexts, d.contexts)
              : first.contexts,
          };
        }
      } catch {
        // Proceed with save even if offline/AI fails
      } finally {
        setAiBusy(false);
      }
    }

    const builtSenses = workingDrafts
      .filter((d) => d.meaning.trim().length > 0)
      .map((d) => draftToWordSense(d, finalWord));

    if (builtSenses.length === 0) {
      const msg = t('formErrMeaningRequired');
      setAiNotice(msg);
      setSaveError(msg);
      return;
    }

    const primarySense = builtSenses[0];
    const isMultiSense = builtSenses.length >= 2;
    if (isMultiSense && !finalTypeTags.includes('Ecnâs')) {
      finalTypeTags.push('Ecnâs');
    }

    const entry: WordEntry = {
      id: initialEntry?.id || generateId(),
      word: finalWord,
      wordPlain: stripHarakat(finalWord),
      meaning: formatMeaningsForStorage(builtSenses.map((s) => s.meaning)),
      nuance: primarySense.nuance || '',
      dateKey: dateKey || initialEntry?.dateKey || getTodayDateKey(),
      createdAt: initialEntry?.createdAt || Date.now(),
      typeTags: finalTypeTags,
      domainTags: [],
      morphology: primarySense.morphology || { root: '', forms: '', preposition: '' },
      prepositionUsages: primarySense.prepositionUsages || [],
      synonyms: primarySense.synonyms || [],
      antonyms: primarySense.antonyms || [],
      audioBlob: audioBlob || undefined,
      audioUrl: audioBlob ? undefined : audioUrl,
      audioPath: audioBlob ? audioPath : audioUrl ? audioPath : undefined,
      imageBlob: imageBlob || undefined,
      imageUrl: imageBlob ? undefined : finalImageUrl,
      imagePath: imageBlob ? imagePath : finalImageUrl ? imagePath : undefined,
      imageCredit: imageBlob ? undefined : finalImageCredit,
      youtubeClips: initialEntry?.youtubeClips || [],
      contexts: primarySense.contexts || [],
      senses: isMultiSense ? builtSenses : undefined,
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

          {/* MULTI-SENSE / ECNÂS CARD SWITCHER + ACTIVE CARD FIELDS */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)]">
                {t('formMeaningLabel')}
              </label>
              <button
                type="button"
                onClick={handleAddSenseCard}
                className="px-2 py-0.5 text-[10px] font-mono-swiss uppercase border border-[var(--border-subtle)] hover:border-[var(--accent)] hover:text-[var(--accent-text)] inline-flex items-center gap-1 transition-colors"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
                {t('formAddMeaning').replace(/^\+\s*/, '')}
              </button>
            </div>

            {senseDrafts.length >= 2 && (
              <div className="flex items-center gap-1.5 pb-1.5 border-b border-[var(--border-subtle)]">
                <button
                  type="button"
                  disabled={safeSenseIdx === 0}
                  onClick={() => {
                    setActiveSenseIdx((i) => Math.max(0, i - 1));
                    setShowAddCtx(false);
                  }}
                  className="h-9 w-8 flex items-center justify-center border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:border-[var(--accent)] disabled:opacity-35 shrink-0"
                  aria-label={t('detailPrevSense')}
                >
                  <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
                </button>
                <div className="flex-1 flex items-center gap-1.5 overflow-x-auto min-w-0 touch-pan-x">
                  {senseDrafts.map((draft, idx) => {
                    const isActive = idx === safeSenseIdx;
                    const preview = draft.meaning.trim().slice(0, 18);
                    return (
                      <div
                        key={draft.id}
                        className={`inline-flex items-center shrink-0 border transition-colors ${
                          isActive
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-app)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSenseIdx(idx);
                            setShowAddCtx(false);
                          }}
                          className="px-2.5 h-9 text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          <span className="font-mono-swiss text-[10px] font-bold opacity-85">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span
                            dir="auto"
                            className={`max-w-[100px] truncate ${
                              isPredominantlyArabic(preview) ? 'font-arabic-ui text-xs' : 'text-[11px]'
                            }`}
                          >
                            {preview || t('formSenseCardTab', { num: idx + 1 })}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSenseCard(idx)}
                          className={`h-9 w-6 flex items-center justify-center border-s transition-colors ${
                            isActive
                              ? 'border-white/25 hover:bg-white/15 text-white'
                              : 'border-[var(--border-subtle)] hover:text-[var(--signal-red)] text-[var(--text-muted)]'
                          }`}
                          title={t('formRemoveRowTitle')}
                          aria-label={t('formRemoveRowTitle')}
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
                <span className="font-mono-swiss text-[10px] font-semibold text-[var(--text-secondary)] shrink-0">
                  {safeSenseIdx + 1}/{senseDrafts.length}
                </span>
                <button
                  type="button"
                  disabled={safeSenseIdx >= senseDrafts.length - 1}
                  onClick={() => {
                    setActiveSenseIdx((i) => Math.min(senseDrafts.length - 1, i + 1));
                    setShowAddCtx(false);
                  }}
                  className="h-9 w-8 flex items-center justify-center border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:border-[var(--accent)] disabled:opacity-35 shrink-0"
                  aria-label={t('detailNextSense')}
                >
                  <ChevronRight className="w-4 h-4 rtl:rotate-180" />
                </button>
              </div>
            )}

            {senseDrafts.length >= 2 && (
              <div>
                <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                  {t('formSenseVocalizedLabel')}
                </label>
                <input
                  type="text"
                  dir="rtl"
                  value={activeSense.vocalizedWord}
                  onChange={(e) => {
                    const val = e.target.value;
                    updateActiveSense((s) => ({ ...s, vocalizedWord: val }));
                  }}
                  placeholder={word || t('formWordPlaceholder')}
                  className="w-full px-3 py-1.5 font-arabic text-xl border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)]"
                />
              </div>
            )}

            <div>
              <input
                type="text"
                dir="auto"
                required={!getSavedGeminiKey() && safeSenseIdx === 0}
                value={activeSense.meaning}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveSense((s) => ({ ...s, meaning: val }));
                  setMeaningTouched(true);
                }}
                placeholder={
                  safeSenseIdx === 0
                    ? t('formMeaningPlaceholder')
                    : t('formMeaningExtraPlaceholder')
                }
                className={`w-full px-3 py-2 border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)] ${
                  isPredominantlyArabic(activeSense.meaning) ? 'font-arabic-ui text-base' : 'text-sm'
                }`}
              />
            </div>

            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[var(--text-secondary)] mb-1">
                {t('formNuanceLabel')}
              </label>
              <textarea
                rows={2}
                dir="auto"
                value={activeSense.nuance}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveSense((s) => ({ ...s, nuance: val }));
                }}
                placeholder={t('formNuancePlaceholder')}
                className={`w-full px-3 py-2 border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)] ${
                  isPredominantlyArabic(activeSense.nuance) ? 'font-arabic-ui text-sm' : 'text-xs'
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
                value={activeSense.root}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveSense((s) => ({ ...s, root: val }));
                }}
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
                value={activeSense.forms}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveSense((s) => ({ ...s, forms: val }));
                }}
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
                value={activeSense.preposition}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveSense((s) => ({ ...s, preposition: val }));
                }}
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
                  updateActiveSense((s) => ({
                    ...s,
                    prepositionUsages: [...s.prepositionUsages, { preposition: '', meaning: '' }],
                  }))
                }
                className="px-2 py-0.5 text-[10px] font-mono-swiss uppercase border border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
              >
                {t('formAddPrep')}
              </button>
            </div>
            {activeSense.prepositionUsages.length > 0 && (
              <div className="space-y-1.5">
                {activeSense.prepositionUsages.map((item, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      dir="rtl"
                      value={item.preposition}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateActiveSense((s) => ({
                          ...s,
                          prepositionUsages: s.prepositionUsages.map((u, i) =>
                            i === idx ? { ...u, preposition: val } : u
                          ),
                        }));
                      }}
                      placeholder="في / عن / بـ"
                      className="w-24 px-2 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)]"
                    />
                    <input
                      type="text"
                      dir="auto"
                      value={item.meaning}
                      onChange={(e) => {
                        const val = e.target.value;
                        updateActiveSense((s) => ({
                          ...s,
                          prepositionUsages: s.prepositionUsages.map((u, i) =>
                            i === idx ? { ...u, meaning: val } : u
                          ),
                        }));
                      }}
                      placeholder={t('formPrepMeaningPlaceholder')}
                      className={`flex-1 px-2.5 py-1.5 border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none bg-[var(--bg-app)] ${
                        isPredominantlyArabic(item.meaning) ? 'font-arabic-ui text-sm' : 'text-xs'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        updateActiveSense((s) => ({
                          ...s,
                          prepositionUsages: s.prepositionUsages.filter((_, i) => i !== idx),
                        }))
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
                value={activeSense.synonymsInput}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveSense((s) => ({ ...s, synonymsInput: val }));
                }}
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
                value={activeSense.antonymsInput}
                onChange={(e) => {
                  const val = e.target.value;
                  updateActiveSense((s) => ({ ...s, antonymsInput: val }));
                }}
                placeholder="مَحَا، أَزَالَ"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none bg-[var(--bg-app)]"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-mono-swiss text-[10px] uppercase tracking-widest text-[var(--accent-text)] font-semibold">
                  {t('formContextsHeading', { count: activeSense.contexts.length })}
                </span>
                {activeSense.contexts.length > 0 && (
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

            {activeSense.contexts.length > 0 && (
              <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)]">
                {activeSense.contexts.map((ctx) => {
                  const cleanSource = ctx.source.replace(/\s*\(YZ\)\s*/g, '').trim();
                  const hasLink = isRealArticleUrl(ctx.url);
                  const markedHref = hasLink
                    ? buildMarkedSourceUrl(
                        ctx.url!,
                        ctx.sentence,
                        activeSense.vocalizedWord || word,
                        activeSense.forms
                      )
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
                        onClick={() =>
                          updateActiveSense((s) => ({
                            ...s,
                            contexts: s.contexts.filter((c) => c.id !== ctx.id),
                          }))
                        }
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
                    <div className="flex items-center gap-2 min-w-0">
                      <BlobImage
                        blob={imageBlob}
                        src={imageUrl}
                        className="h-12 w-16 object-cover border border-[var(--border-strong)] shrink-0"
                      />
                      {!imageBlob && imageCredit && (
                        <span className="font-mono-swiss text-[10px] text-[var(--text-secondary)] truncate">
                          {imageCredit}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setImageBlob(null);
                        setImageUrl(undefined);
                        setImagePath(undefined);
                        setImageCredit(undefined);
                      }}
                      className="text-[11px] font-mono-swiss text-[var(--signal-red)] hover:underline shrink-0"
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
