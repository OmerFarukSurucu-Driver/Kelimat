import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Search,
  Plus,
  Settings,
  Volume2,
  Image as ImageIcon,
  BookOpen,
  Tag,
  Layers,
  Calendar,
  X,
  Edit3,
  Trash2,
  ExternalLink,
  Mic,
  Square,
  Upload,
  Download,
  Check,
  RotateCcw,
  Eye,
  EyeOff,
  ArrowRightLeft,
  Link2,
  FileText,
  Sparkles,
  ChevronRight
} from 'lucide-react';

// ============================================================================
// 1. CONSTANTS & TAXONOMY
// ============================================================================

const TYPE_TAGS = [
  'İsim',
  'Fiil',
  'Sıfat',
  'Zarf',
  'Harf-i Cerli Fiil',
  'Tabir',
  'Kalıp',
  'Mesel',
  'Eşdizim'
];

const DOMAIN_TAGS = [
  'Basın',
  'Siyaset',
  'Hukuk',
  'Ekonomi',
  'Günlük Fusha',
  'Edebiyat',
  'Akademik'
];

const DEFAULT_PRESS_SOURCES = [
  { id: 'aawsat', name: "Şarku'l-Evsat", domain: 'aawsat.com', type: 'google' },
  { id: 'aljazeera', name: 'El-Cezire', domain: 'aljazeera.net', type: 'google' },
  { id: 'alaraby', name: 'El-Arabi el-Cedid', domain: 'alaraby.co.uk', type: 'google' },
  { id: 'bbc', name: 'BBC Arabic', domain: 'bbc.com/arabic', type: 'google' },
  { id: 'aldoha', name: 'El-Doha', domain: 'aldohamagazine.com', type: 'google' },
  { id: 'almajalla', name: 'El-Mecelle', domain: 'almajalla.com', type: 'google' },
  { id: 'youglish', name: 'YouGlish AR', domain: 'youglish.com', type: 'youglish' },
  { id: 'reverso', name: 'Reverso Context', domain: 'context.reverso.net', type: 'reverso' }
];

const TURKISH_MONTHS = [
  'OCAK', 'ŞUBAT', 'MART', 'NİSAN', 'MAYIS', 'HAZİRAN',
  'TEMMUZ', 'AĞUSTOS', 'EYLÜL', 'EKİM', 'KASIM', 'ARALIK'
];

const TURKISH_DAYS = [
  'Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'
];

// ============================================================================
// 2. ARABIC TEXT HELPERS (Diacritic stripping, Highlighting, Cloze Masking)
// ============================================================================

/**
 * Strips Arabic harakat (diacritics), tatweel, and normalizes alef variants
 * for reliable diacritic-insensitive search and cross-linking.
 */
function stripHarakat(text = '') {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
}

/**
 * Extracts core searchable tokens from an Arabic target word/expression
 * (e.g., "أَدْلَى بِـ" -> "ادلي", "عَلَى طَرَفِ لِسَانِي" -> "علي طرف لساني")
 */
function getMatchCore(targetWord = '') {
  const cleaned = targetWord
    .replace(/\s+(بـ|لـ|عن|على|في|إلى|من)\s*$/u, '')
    .replace(/ـ/g, '')
    .trim();
  return stripHarakat(cleaned);
}

/**
 * Splits an Arabic sentence into segments and highlights occurrences of targetWord
 * regardless of harakat differences.
 */
function highlightArabicSentence(sentence = '', targetWord = '') {
  if (!sentence || !targetWord) return [{ text: sentence, match: false }];

  const core = getMatchCore(targetWord);
  if (!core || core.length < 2) return [{ text: sentence, match: false }];

  // Build a regex that allows optional harakat between each character of core
  const harakatPattern = '[\\u064B-\\u065F\\u0670\\u0640]*';
  const charMap = (ch) => {
    if (ch === 'ا') return '[اأإآ]';
    if (ch === 'ي') return '[يى]';
    if (ch === 'ه') return '[هة]';
    return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  };

  // For single verbs/nouns, match even with common prefixes/suffixes lightly or exact core
  const patternStr = core
    .split('')
    .map((ch) => (ch === ' ' ? '\\s+' : charMap(ch) + harakatPattern))
    .join('');

  try {
    const regex = new RegExp(`(${patternStr})`, 'gi');
    const parts = sentence.split(regex);
    if (parts.length <= 1) return [{ text: sentence, match: false }];
    return parts
      .filter((p) => p !== '')
      .map((part) => ({
        text: part,
        match: regex.test(part)
      }));
  } catch {
    return [{ text: sentence, match: false }];
  }
}

/**
 * Masks the target word in a sentence for Anki cloze hint mode.
 */
function maskArabicSentence(sentence = '', targetWord = '') {
  const segments = highlightArabicSentence(sentence, targetWord);
  return segments.map((seg) => (seg.match ? ' [ ... ] ' : seg.text)).join('');
}

function getTodayDateKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateHeader(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const dayName = TURKISH_DAYS[dt.getDay()];
  const monthName = TURKISH_MONTHS[m - 1];
  return {
    dayNum: String(d).padStart(2, '0'),
    monthName,
    year: y,
    dayName
  };
}

function generateId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================================
// 3. INDEXEDDB WRAPPER & MEDIA HELPERS
// ============================================================================

const DB_NAME = 'mufredat_ar_swiss_db';
const DB_VERSION = 1;

const db = {
  _open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const database = e.target.result;
        if (!database.objectStoreNames.contains('entries')) {
          database.createObjectStore('entries', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },

  async getAllEntries() {
    const database = await this._open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('entries', 'readonly');
      const store = tx.objectStore('entries');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  },

  async putEntry(entry) {
    const database = await this._open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('entries', 'readwrite');
      tx.objectStore('entries').put(entry);
      tx.oncomplete = () => resolve(entry);
      tx.onerror = () => reject(tx.error);
    });
  },

  async deleteEntry(id) {
    const database = await this._open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('entries', 'readwrite');
      tx.objectStore('entries').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async clearEntries() {
    const database = await this._open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('entries', 'readwrite');
      tx.objectStore('entries').clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  async getMeta(key) {
    const database = await this._open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  },

  async setMeta(key, value) {
    const database = await this._open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
};

/**
 * Compresses an uploaded image file to max 1200px width JPEG Blob via Canvas.
 */
function compressImageToBlob(file, maxWidth = 1200, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { width, height } = img;
      if (width > maxWidth) {
        height = Math.round((height * maxWidth) / width);
        width = maxWidth;
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Görsel sıkıştırılamadı.'));
        },
        'image/jpeg',
        quality
      );
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function base64ToBlob(base64) {
  const res = await fetch(base64);
  return await res.blob();
}

// ============================================================================
// 4. ANKI SM-2 SPACED REPETITION ENGINE
// ============================================================================

function createInitialSRS() {
  return {
    status: 'new',
    nextReview: Date.now(),
    interval: 0,
    easeFactor: 2.5,
    reps: 0,
    lapses: 0
  };
}

/**
 * Computes the next SRS state based on Anki SM-2 rules.
 * rating: 'again' | 'hard' | 'good' | 'easy'
 */
function calculateNextSRS(srs, rating) {
  const now = Date.now();
  const MIN_MS = 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  let { status, interval, easeFactor, reps, lapses } = {
    ...createInitialSRS(),
    ...srs
  };

  if (rating === 'again') {
    status = 'learning';
    reps = 0;
    lapses += 1;
    interval = 0; // 10 minutes
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      srs: { status, nextReview: now + 10 * MIN_MS, interval, easeFactor, reps, lapses },
      label: '10dk'
    };
  }

  if (rating === 'hard') {
    if (status === 'new' || reps === 0) {
      status = 'learning';
      interval = 0.5; // 12 hours
      easeFactor = Math.max(1.3, easeFactor - 0.15);
      return {
        srs: { status, nextReview: now + 12 * 60 * MIN_MS, interval, easeFactor, reps: 1, lapses },
        label: '12sa'
      };
    } else {
      status = 'review';
      interval = Math.max(1, Math.round(interval * 1.2));
      easeFactor = Math.max(1.3, easeFactor - 0.15);
      reps += 1;
      return {
        srs: { status, nextReview: now + interval * DAY_MS, interval, easeFactor, reps, lapses },
        label: `${interval}g`
      };
    }
  }

  if (rating === 'good') {
    status = 'review';
    if (reps === 0) {
      interval = 1;
    } else if (reps === 1) {
      interval = 3;
    } else {
      interval = Math.max(1, Math.round(interval * easeFactor));
    }
    reps += 1;
    return {
      srs: { status, nextReview: now + interval * DAY_MS, interval, easeFactor, reps, lapses },
      label: `${interval}g`
    };
  }

  // rating === 'easy'
  status = 'review';
  easeFactor = Math.min(3.0, easeFactor + 0.15);
  if (reps === 0) {
    interval = 4;
  } else if (reps === 1) {
    interval = 6;
  } else {
    interval = Math.max(2, Math.round(interval * easeFactor * 1.3));
  }
  reps += 1;
  return {
    srs: { status, nextReview: now + interval * DAY_MS, interval, easeFactor, reps, lapses },
    label: `${interval}g`
  };
}

function getPreviewIntervals(srs) {
  return {
    again: calculateNextSRS(srs, 'again').label,
    hard: calculateNextSRS(srs, 'hard').label,
    good: calculateNextSRS(srs, 'good').label,
    easy: calculateNextSRS(srs, 'easy').label
  };
}

// ============================================================================
// 5. QASID LEVEL 4 SEED DATA (6 Rich Arabic Entries)
// ============================================================================

const SEED_ENTRIES = [
  {
    id: 'seed-1',
    word: 'أَدْلَى بِـ',
    wordPlain: stripHarakat('أَدْلَى بِـ'),
    meaning: 'Açıklama yapmak, oy kullanmak, beyanda bulunmak',
    nuance: 'Basın Arapçasında özellikle "تصريح" (demeç), "بصوته" (oyunu) ve "بشهادته" (ifadesini) kelimeleriyle kalıp oluşturur.',
    dateKey: '2026-12-18',
    createdAt: new Date('2026-12-18T14:20:00').getTime(),
    typeTags: ['Harf-i Cerli Fiil', 'Eşdizim'],
    domainTags: ['Basın', 'Siyaset'],
    morphology: {
      root: 'د ل و',
      forms: 'أدلى / يدلي / إدلاء',
      preposition: 'بـ'
    },
    synonyms: ['صَرَّحَ بِـ', 'أَعْلَنَ'],
    antonyms: ['تَكَتَّمَ عَلَى'],
    contexts: [
      {
        id: 'ctx-1a',
        sentence: 'أدلى وزير الخارجية بتصريح مقتضب عقب انتهاء المحادثات في عمّان.',
        source: "Şarku'l-Evsat",
        category: 'Siyaset',
        date: '18.12.2026',
        note: 'Burada "تصريح مقتضب" (kısa demeç) ile birlikte resmi açıklama anlamında kullanılmış.'
      },
      {
        id: 'ctx-1b',
        sentence: 'توجّه الناخبون منذ الصباح الباكر للإدلاء بأصواتهم في الانتخابات البلدية.',
        source: 'El-Cezire',
        category: 'Basın',
        date: '15.12.2026',
        note: 'Masdar hali (الإدلاء بأصواتهم) oy kullanmak anlamında kalıplaşmıştır.'
      }
    ],
    srs: createInitialSRS()
  },
  {
    id: 'seed-2',
    word: 'جَدْوَى',
    wordPlain: stripHarakat('جَدْوَى'),
    meaning: 'Fayda, yarar, etkinlik, uygulanabilirlik',
    nuance: 'Ekonomi ve analiz metinlerinde "دراسة جدوى" (fizibilite çalışması) ve "دون جدوى" (nafile, boşuna) kalıplarında çok sık geçer.',
    dateKey: '2026-12-18',
    createdAt: new Date('2026-12-18T11:05:00').getTime(),
    typeTags: ['İsim'],
    domainTags: ['Basın', 'Ekonomi'],
    morphology: {
      root: 'ج د و',
      forms: 'جَدْوَى (ج: جَدَاوَى)',
      preposition: ''
    },
    synonyms: ['فَائِدَة', 'نَفْع'],
    antonyms: ['عَبَث', 'عَدَم جَدْوَى'],
    contexts: [
      {
        id: 'ctx-2a',
        sentence: 'شكّك خبراء في جدوى الإجراءات الجديدة للحد من التضخم خلال الربع الأول.',
        source: "Şarku'l-Evsat",
        category: 'Ekonomi',
        date: '17.12.2026',
        note: '"شكك في جدوى" (etkinliğinden şüphe etmek) basın dilinde yüksek frekanslı bir eşdizimdir.'
      },
      {
        id: 'ctx-2b',
        sentence: 'حاولت اللجنة تقريب وجهات النظر بين الطرفين ولكن دون جدوى.',
        source: 'El-Mecelle',
        category: 'Siyaset',
        date: '12.12.2026',
        note: '"دون جدوى" = sonuçsuz / boşuna.'
      }
    ],
    srs: createInitialSRS()
  },
  {
    id: 'seed-3',
    word: 'تَفَادَى',
    wordPlain: stripHarakat('تَفَادَى'),
    meaning: 'Kaçınmak, sakınmak, bertaraf etmek',
    nuance: 'Doğrudan meful alır (harf-i cersiz). Kriz, çatışma veya hatadan sakınma bağlamlarında "تجنب" ile dönüşümlü kullanılır.',
    dateKey: '2026-12-17',
    createdAt: new Date('2026-12-17T18:30:00').getTime(),
    typeTags: ['Fiil'],
    domainTags: ['Basın', 'Günlük Fusha'],
    morphology: {
      root: 'ف د ي',
      forms: 'تفادى / يتفادى / تفادياً',
      preposition: ''
    },
    synonyms: ['تَجَنَّبَ', 'تَحَاشَى'],
    antonyms: ['وَاجَهَ', 'تَصَدَّى لِـ'],
    contexts: [
      {
        id: 'ctx-3a',
        sentence: 'تسعى الحكومة إلى تفادي أزمة طاقة جديدة مع حلول فصل الشتاء.',
        source: 'BBC Arabic',
        category: 'Basın',
        date: '16.12.2026',
        note: 'Masdar kullanımı: "إلى تفادي أزمة" (bir krizi bertaraf etmek için).'
      }
    ],
    srs: createInitialSRS()
  },
  {
    id: 'seed-4',
    word: 'عَلَى طَرَفِ لِسَانِي',
    wordPlain: stripHarakat('عَلَى طَرَفِ لِسَانِي'),
    meaning: 'Dilimin ucunda (hatırlamak üzereyim)',
    nuance: 'Hem kültür-sanat röportajlarında hem de güncel fusha konuşma dilinde sık kullanılan canlı bir deyim.',
    dateKey: '2026-12-17',
    createdAt: new Date('2026-12-17T10:15:00').getTime(),
    typeTags: ['Tabir', 'Kalıp'],
    domainTags: ['Günlük Fusha'],
    morphology: {
      root: 'ط ر ف / ل س ن',
      forms: 'İsim tamlaması kalıbı',
      preposition: 'على'
    },
    synonyms: ['يَكَادُ يَحْضُرُنِي'],
    antonyms: [],
    contexts: [
      {
        id: 'ctx-4a',
        sentence: 'اسم الروائي على طرف لساني لكنني لا أستطيع تذكره في هذه اللحظة.',
        source: 'El-Doha',
        category: 'Edebiyat',
        date: '10.12.2026',
        note: 'Röportaj metninde bir yazarın adını hatırlamaya çalışırken kullanılmış.'
      }
    ],
    srs: createInitialSRS()
  },
  {
    id: 'seed-5',
    word: 'بَعْدَ خَرَابِ مَالْطَا',
    wordPlain: stripHarakat('بَعْدَ خَرَابِ مَالْطَا'),
    meaning: 'İş işten geçtikten sonra (Malta yıkıldıktan sonra)',
    nuance: 'Klasikleşmiş bir meseldir; modern Arapça köşe yazılarında geç kalınmış siyasi veya idari adımları eleştirmek için ironik biçimde kullanılır.',
    dateKey: '2026-12-16',
    createdAt: new Date('2026-12-16T19:45:00').getTime(),
    typeTags: ['Mesel'],
    domainTags: ['Edebiyat', 'Basın'],
    morphology: {
      root: 'خ ر ب',
      forms: 'Mesel / Atasözü kalıbı',
      preposition: ''
    },
    synonyms: ['بَعْدَ فَوَاتِ الْأَوَانِ'],
    antonyms: [],
    contexts: [
      {
        id: 'ctx-5a',
        sentence: 'جاءت قرارات الإصلاح المالي بعد خراب مالطا، حين فقدت السوق ثقتها بالكامل.',
        source: 'El-Arabi el-Cedid',
        category: 'Basın',
        date: '14.12.2026',
        note: 'Köşe yazısında geç kalmış mali reformları eleştirmek için kullanılmış.'
      }
    ],
    srs: createInitialSRS()
  },
  {
    id: 'seed-6',
    word: 'تَجَنَّبَ',
    wordPlain: stripHarakat('تَجَنَّبَ'),
    meaning: 'Uzak durmak, kaçınmak',
    nuance: 'Siyasi metinlerde gerilimden veya doğrudan çatışmadan kaçınma bağlamında "تفادى" ile eş anlamlıdır.',
    dateKey: '2026-12-16',
    createdAt: new Date('2026-12-16T09:10:00').getTime(),
    typeTags: ['Fiil'],
    domainTags: ['Basın', 'Siyaset'],
    morphology: {
      root: 'ج ن ب',
      forms: 'تجنب / يتجنب / تجنباً',
      preposition: ''
    },
    synonyms: ['تَفَادَى', 'ابْتَعَدَ عَنْ'],
    antonyms: ['وَاجَهَ'],
    contexts: [
      {
        id: 'ctx-6a',
        sentence: 'تجنّب المتحدث الرسمي الإجابة المباشرة عن سؤال يتعلق بموعد القمة المقبلة.',
        source: 'El-Cezire',
        category: 'Siyaset',
        date: '13.12.2026',
        note: 'Doğrudan cevap vermekten kaçınmak bağlamında.'
      }
    ],
    srs: createInitialSRS()
  }
];

// ============================================================================
// 6. SUB-COMPONENTS
// ============================================================================

/**
 * Safe Blob Audio Player
 */
function AudioPlayer({ blob, compact = false }) {
  const [url, setUrl] = useState(null);
  const audioRef = useRef(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(blob);
    setUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [blob]);

  if (!url) return null;

  const togglePlay = (e) => {
    e.stopPropagation();
    if (!audioRef.current) return;
    if (playing) {
      audioRef.current.pause();
    } else {
      audioRef.current.play();
    }
  };

  return (
    <div className="inline-flex items-center">
      <audio
        ref={audioRef}
        src={url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <button
        type="button"
        onClick={togglePlay}
        className={`inline-flex items-center gap-1.5 border border-[#111111] transition-colors ${
          playing
            ? 'bg-[#111111] text-white'
            : 'bg-white text-[#111111] hover:bg-[#F4F4F2]'
        } ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-xs font-mono-swiss uppercase tracking-wider'}`}
        title="Sesi Oynat / Durdur"
      >
        <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
        {!compact && <span>{playing ? 'DURDUR' : 'DİNLE'}</span>}
      </button>
    </div>
  );
}

/**
 * Blob Image Preview with optional Lightbox trigger
 */
function BlobImage({ blob, alt = 'Görsel', className = '', onClick }) {
  const [url, setUrl] = useState(null);

  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(blob);
    setUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [blob]);

  if (!url) return null;
  return (
    <img
      src={url}
      alt={alt}
      onClick={onClick}
      className={className}
    />
  );
}

// ============================================================================
// 7. MAIN APPLICATION COMPONENT
// ============================================================================

export default function App() {
  // Core Data State
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pressSources, setPressSources] = useState(DEFAULT_PRESS_SOURCES);

  // Navigation & Filtering State
  const [activeTab, setActiveTab] = useState('daily'); // 'daily' | 'tags' | 'anki'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTags, setSelectedTags] = useState([]);

  // Modals State
  const [detailEntryId, setDetailEntryId] = useState(null);
  const [editingEntry, setEditingEntry] = useState(null); // null | 'new' | VocabEntry
  const [showSettings, setShowSettings] = useState(false);
  const [lightboxBlob, setLightboxBlob] = useState(null);
  const [confirmState, setConfirmState] = useState(null); // { message, onConfirm }
  const [toast, setToast] = useState(null);

  const showToast = useCallback((message) => {
    setToast(message);
    setTimeout(() => setToast(null), 2600);
  }, []);

  // Load initial data from IndexedDB (seed if first launch)
  useEffect(() => {
    let mounted = true;
    async function init() {
      try {
        const seeded = await db.getMeta('seeded_v1');
        let all = await db.getAllEntries();
        if (!seeded && all.length === 0) {
          for (const item of SEED_ENTRIES) {
            await db.putEntry(item);
          }
          await db.setMeta('seeded_v1', true);
          all = await db.getAllEntries();
        }
        const savedDomains = await db.getMeta('custom_press_sources');
        if (mounted) {
          setEntries(all.sort((a, b) => b.createdAt - a.createdAt));
          if (Array.isArray(savedDomains) && savedDomains.length > 0) {
            setPressSources([...DEFAULT_PRESS_SOURCES, ...savedDomains]);
          }
          setLoading(false);
        }
      } catch (err) {
        console.error('IndexedDB init error:', err);
        if (mounted) {
          setEntries(SEED_ENTRIES);
          setLoading(false);
        }
      }
    }
    init();
    return () => {
      mounted = false;
    };
  }, []);

  // Global ESC key to close modals
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (lightboxBlob) setLightboxBlob(null);
        else if (confirmState) setConfirmState(null);
        else if (editingEntry) setEditingEntry(null);
        else if (showSettings) setShowSettings(false);
        else if (detailEntryId) setDetailEntryId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxBlob, confirmState, editingEntry, showSettings, detailEntryId]);

  // CRUD Handlers
  const handleSaveEntry = async (entry) => {
    const normalized = {
      ...entry,
      wordPlain: stripHarakat(entry.word)
    };
    await db.putEntry(normalized);
    setEntries((prev) => {
      const exists = prev.some((e) => e.id === normalized.id);
      const next = exists
        ? prev.map((e) => (e.id === normalized.id ? normalized : e))
        : [normalized, ...prev];
      return next.sort((a, b) => b.createdAt - a.createdAt);
    });
    setEditingEntry(null);
    showToast('Kayıt veritabanına işlendi.');
  };

  const handleUpdateEntrySilent = async (entry) => {
    const normalized = {
      ...entry,
      wordPlain: stripHarakat(entry.word)
    };
    await db.putEntry(normalized);
    setEntries((prev) =>
      prev.map((e) => (e.id === normalized.id ? normalized : e))
    );
  };

  const handleDeleteEntry = (id) => {
    setConfirmState({
      message: 'Bu kelime kaydını ve bağlı tüm basın örneklerini kalıcı olarak silmek istiyor musunuz?',
      onConfirm: async () => {
        await db.deleteEntry(id);
        setEntries((prev) => prev.filter((e) => e.id !== id));
        if (detailEntryId === id) setDetailEntryId(null);
        setConfirmState(null);
        showToast('Kayıt silindi.');
      }
    });
  };

  // Search & Filter Logic
  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim();
    const qPlain = stripHarakat(q).toLowerCase();

    return entries.filter((entry) => {
      if (q) {
        const haystacks = [
          entry.wordPlain.toLowerCase(),
          entry.meaning.toLowerCase(),
          (entry.nuance || '').toLowerCase(),
          ...(entry.synonyms || []).map((s) => stripHarakat(s).toLowerCase()),
          ...(entry.antonyms || []).map((a) => stripHarakat(a).toLowerCase()),
          ...(entry.contexts || []).map((c) => stripHarakat(c.sentence).toLowerCase())
        ];
        const matchesQuery = haystacks.some((h) => h.includes(qPlain));
        if (!matchesQuery) return false;
      }

      if (activeTab === 'tags' && selectedTags.length > 0) {
        const entryTags = [...(entry.typeTags || []), ...(entry.domainTags || [])];
        const hasAll = selectedTags.every((t) => entryTags.includes(t));
        if (!hasAll) return false;
      }

      return true;
    });
  }, [entries, searchQuery, activeTab, selectedTags]);

  // Group entries by dateKey for Daily Flow
  const groupedByDate = useMemo(() => {
    const map = new Map();
    for (const entry of filteredEntries) {
      const key = entry.dateKey || getTodayDateKey();
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(entry);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filteredEntries]);

  // Anki Due Counts
  const dueStats = useMemo(() => {
    const now = Date.now();
    let newCount = 0;
    let learningCount = 0;
    let reviewCount = 0;

    for (const e of entries) {
      const srs = e.srs || createInitialSRS();
      if (srs.status === 'new') {
        newCount++;
      } else if (srs.status === 'learning' && srs.nextReview <= now) {
        learningCount++;
      } else if (srs.status === 'review' && srs.nextReview <= now) {
        reviewCount++;
      }
    }
    return {
      newCount,
      learningCount,
      reviewCount,
      totalDue: newCount + learningCount + reviewCount
    };
  }, [entries]);

  const activeDetailEntry = useMemo(
    () => entries.find((e) => e.id === detailEntryId) || null,
    [entries, detailEntryId]
  );

  // Lookup entry by Arabic text for synonym/antonym cross-linking
  const findEntryByArabic = useCallback(
    (arabicText) => {
      const target = getMatchCore(arabicText);
      if (!target) return null;
      return (
        entries.find(
          (e) => getMatchCore(e.word) === target || e.wordPlain === stripHarakat(arabicText)
        ) || null
      );
    },
    [entries]
  );

  const toggleTag = (tag) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#111111] flex flex-col selection:bg-[#E03131] selection:text-white">
      {/* Swiss Design Typography & Strict Styles */}
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap');

        body {
          font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, sans-serif;
          background-color: #FFFFFF;
          color: #111111;
          -webkit-font-smoothing: antialiased;
        }

        .font-mono-swiss {
          font-family: 'IBM Plex Mono', monospace;
          font-variant-numeric: tabular-nums;
        }

        .font-arabic {
          font-family: 'IBM Plex Sans Arabic', sans-serif;
          direction: rtl;
          line-height: 1.9;
        }

        /* Sharp Swiss scrollbar */
        ::-webkit-scrollbar {
          width: 6px;
          height: 6px;
        }
        ::-webkit-scrollbar-track {
          background: #F4F4F2;
        }
        ::-webkit-scrollbar-thumb {
          background: #111111;
        }
      `}</style>

      {/* ==================================================================== */}
      {/* TOP BAR (FIXED SWISS HEADER)                                         */}
      {/* ==================================================================== */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#111111]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-6 shrink-0">
            <button
              onClick={() => setActiveTab('daily')}
              className="flex items-center gap-2 text-left group"
            >
              <span className="w-2.5 h-2.5 bg-[#E03131] inline-block" />
              <span className="font-bold tracking-tight text-sm sm:text-base">
                MÜFREDAT <span className="font-mono-swiss font-normal text-[#666666]">// AR</span>
              </span>
            </button>

            {/* Desktop Tabs */}
            <nav className="hidden md:flex items-center h-14">
              <button
                onClick={() => setActiveTab('daily')}
                className={`h-full px-4 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors flex items-center gap-1.5 ${
                  activeTab === 'daily'
                    ? 'border-[#E03131] text-[#111111]'
                    : 'border-transparent text-[#666666] hover:text-[#111111]'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" strokeWidth={1.5} />
                Günlük Akış
              </button>
              <button
                onClick={() => setActiveTab('tags')}
                className={`h-full px-4 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors flex items-center gap-1.5 ${
                  activeTab === 'tags'
                    ? 'border-[#E03131] text-[#111111]'
                    : 'border-transparent text-[#666666] hover:text-[#111111]'
                }`}
              >
                <Tag className="w-3.5 h-3.5" strokeWidth={1.5} />
                Etiketler
              </button>
              <button
                onClick={() => setActiveTab('anki')}
                className={`h-full px-4 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors flex items-center gap-2 ${
                  activeTab === 'anki'
                    ? 'border-[#E03131] text-[#111111]'
                    : 'border-transparent text-[#666666] hover:text-[#111111]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" strokeWidth={1.5} />
                Tekrar (Anki)
                <span className="font-mono-swiss text-[11px] px-1.5 py-0.5 bg-[#F4F4F2] border border-[#E2E2DE] text-[#111111]">
                  {dueStats.totalDue}
                </span>
              </button>
            </nav>
          </div>

          {/* Search & Actions */}
          <div className="flex items-center gap-2 flex-1 md:flex-initial justify-end">
            {activeTab !== 'anki' && (
              <div className="relative flex-1 max-w-xs">
                <Search
                  className="w-3.5 h-3.5 text-[#666666] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.5}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Arapça / Türkçe ara..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-[#F4F4F2] border border-[#E2E2DE] focus:border-[#111111] focus:bg-white focus:outline-none transition-colors"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#666666] hover:text-[#111111]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <button
              onClick={() => setEditingEntry('new')}
              className="bg-[#E03131] hover:bg-[#c92a2a] text-white px-3 py-1.5 text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              <span className="hidden sm:inline">Yeni Kayıt</span>
            </button>

            <button
              onClick={() => setShowSettings(true)}
              className="p-1.5 border border-[#E2E2DE] hover:border-[#111111] text-[#111111] bg-white transition-colors shrink-0"
              title="Yedekle / Ayarlar"
            >
              <Settings className="w-4 h-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </header>

      {/* ==================================================================== */}
      {/* MAIN CONTENT AREA                                                    */}
      {/* ==================================================================== */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pb-24 md:pb-12 pt-6">
        {loading ? (
          <div className="py-24 text-center font-mono-swiss text-xs uppercase tracking-widest text-[#666666]">
            VERİTABANI YÜKLENİYOR...
          </div>
        ) : activeTab === 'daily' ? (
          <DailyFlowView
            groupedByDate={groupedByDate}
            totalCount={entries.length}
            onSelectEntry={(id) => setDetailEntryId(id)}
          />
        ) : activeTab === 'tags' ? (
          <TagsView
            entries={filteredEntries}
            selectedTags={selectedTags}
            onToggleTag={toggleTag}
            onClearTags={() => setSelectedTags([])}
            onSelectEntry={(id) => setDetailEntryId(id)}
          />
        ) : (
          <AnkiReviewView
            entries={entries}
            dueStats={dueStats}
            onUpdateEntry={handleUpdateEntrySilent}
            onOpenLightbox={setLightboxBlob}
          />
        )}
      </main>

      {/* ==================================================================== */}
      {/* MOBILE BOTTOM NAVIGATION                                             */}
      {/* ==================================================================== */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#FFFFFF] border-t border-[#111111] grid grid-cols-3 h-14">
        <button
          onClick={() => setActiveTab('daily')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold uppercase tracking-wider border-t-2 ${
            activeTab === 'daily'
              ? 'border-[#E03131] text-[#111111] bg-[#F4F4F2]'
              : 'border-transparent text-[#666666]'
          }`}
        >
          <Calendar className="w-4 h-4" strokeWidth={1.5} />
          Günlük
        </button>
        <button
          onClick={() => setActiveTab('tags')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold uppercase tracking-wider border-t-2 ${
            activeTab === 'tags'
              ? 'border-[#E03131] text-[#111111] bg-[#F4F4F2]'
              : 'border-transparent text-[#666666]'
          }`}
        >
          <Tag className="w-4 h-4" strokeWidth={1.5} />
          Etiketler
        </button>
        <button
          onClick={() => setActiveTab('anki')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold uppercase tracking-wider border-t-2 ${
            activeTab === 'anki'
              ? 'border-[#E03131] text-[#111111] bg-[#F4F4F2]'
              : 'border-transparent text-[#666666]'
          }`}
        >
          <div className="flex items-center gap-1">
            <Layers className="w-4 h-4" strokeWidth={1.5} />
            <span className="font-mono-swiss text-[10px] text-[#E03131]">
              {dueStats.totalDue}
            </span>
          </div>
          Tekrar
        </button>
      </nav>

      {/* ==================================================================== */}
      {/* MODALS & OVERLAYS                                                    */}
      {/* ==================================================================== */}
      {activeDetailEntry && (
        <DetailIndexCardModal
          entry={activeDetailEntry}
          pressSources={pressSources}
          findEntryByArabic={findEntryByArabic}
          onJumpToEntry={(id) => setDetailEntryId(id)}
          onClose={() => setDetailEntryId(null)}
          onEdit={() => setEditingEntry(activeDetailEntry)}
          onDelete={() => handleDeleteEntry(activeDetailEntry.id)}
          onUpdateEntry={handleUpdateEntrySilent}
          onOpenLightbox={setLightboxBlob}
          showToast={showToast}
        />
      )}

      {editingEntry && (
        <EntryFormModal
          initialEntry={editingEntry === 'new' ? null : editingEntry}
          onClose={() => setEditingEntry(null)}
          onSave={handleSaveEntry}
        />
      )}

      {showSettings && (
        <SettingsModal
          entries={entries}
          pressSources={pressSources}
          onUpdateCustomSources={async (customList) => {
            await db.setMeta('custom_press_sources', customList);
            setPressSources([...DEFAULT_PRESS_SOURCES, ...customList]);
            showToast('Basın kaynakları güncellendi.');
          }}
          onImportEntries={async (imported) => {
            await db.clearEntries();
            for (const item of imported) {
              await db.putEntry(item);
            }
            setEntries(imported.sort((a, b) => b.createdAt - a.createdAt));
            showToast(`${imported.length} kayıt başarıyla içe aktarıldı.`);
          }}
          onClose={() => setShowSettings(false)}
          showToast={showToast}
        />
      )}

      {/* Lightbox Overlay */}
      {lightboxBlob && (
        <div
          onClick={() => setLightboxBlob(null)}
          className="fixed inset-0 z-50 bg-[#111111]/90 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            onClick={() => setLightboxBlob(null)}
            className="absolute top-4 right-4 bg-white text-[#111111] p-2 border border-[#111111]"
          >
            <X className="w-5 h-5" />
          </button>
          <BlobImage
            blob={lightboxBlob}
            className="max-w-full max-h-[90vh] object-contain border border-white"
          />
        </div>
      )}

      {/* Custom Confirm Modal (Zero alert/confirm) */}
      {confirmState && (
        <div className="fixed inset-0 z-50 bg-[#111111]/60 flex items-center justify-center p-4">
          <div className="bg-white border border-[#111111] max-w-md w-full p-6">
            <div className="font-mono-swiss text-xs uppercase tracking-widest text-[#E03131] mb-2">
              ONAY GEREKLİ
            </div>
            <p className="text-sm text-[#111111] mb-6 leading-relaxed">
              {confirmState.message}
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setConfirmState(null)}
                className="px-4 py-2 text-xs font-semibold uppercase tracking-wider border border-[#E2E2DE] hover:border-[#111111]"
              >
                Vazgeç
              </button>
              <button
                onClick={confirmState.onConfirm}
                className="px-4 py-2 text-xs font-semibold uppercase tracking-wider bg-[#E03131] text-white hover:bg-[#c92a2a]"
              >
                Sil
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Swiss Toast Notification */}
      {toast && (
        <div className="fixed bottom-16 md:bottom-6 right-4 sm:right-6 z-50 bg-[#111111] text-white px-4 py-2.5 text-xs font-mono-swiss border border-[#111111] flex items-center gap-2">
          <span className="w-2 h-2 bg-[#E03131]" />
          {toast}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 8. TAB 1: DAILY FLOW VIEW (Asymmetric 2-Column Swiss Grid)
// ============================================================================

function DailyFlowView({ groupedByDate, totalCount, onSelectEntry }) {
  if (groupedByDate.length === 0) {
    return (
      <div className="border border-[#E2E2DE] p-12 text-center bg-[#F4F4F2]">
        <p className="font-mono-swiss text-xs uppercase tracking-widest text-[#666666]">
          EŞLEŞEN KAYIT BULUNAMADI
        </p>
      </div>
    );
  }

  return (
    <div>
      {/* Minimal Status Strip */}
      <div className="flex items-center justify-between pb-4 mb-6 border-b border-[#E2E2DE] text-xs">
        <span className="font-mono-swiss uppercase tracking-widest text-[#666666]">
          GÜNLÜK ARŞİV AKIŞI
        </span>
        <span className="font-mono-swiss text-[#111111]">
          TOPLAM {String(totalCount).padStart(2, '0')} KAYIT
        </span>
      </div>

      <div className="space-y-10">
        {groupedByDate.map(([dateKey, dayEntries]) => {
          const { dayNum, monthName, dayName } = formatDateHeader(dateKey);
          return (
            <section
              key={dateKey}
              className="grid grid-cols-1 md:grid-cols-12 gap-4 md:gap-8 border-t border-[#111111] pt-4"
            >
              {/* Left Sticky Date Column */}
              <div className="md:col-span-3">
                <div className="md:sticky md:top-20">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono-swiss text-3xl sm:text-4xl font-semibold tracking-tight leading-none">
                      {dayNum}
                    </span>
                    <span className="text-sm font-bold tracking-wider">
                      {monthName}
                    </span>
                  </div>
                  <div className="mt-1.5 font-mono-swiss text-xs text-[#666666] flex items-center gap-2">
                    <span>{dayName}</span>
                    <span>•</span>
                    <span>{dayEntries.length} kayıt</span>
                  </div>
                </div>
              </div>

              {/* Right Word Rows */}
              <div className="md:col-span-9 divide-y divide-[#E2E2DE] border-b border-[#E2E2DE]">
                {dayEntries.map((entry) => (
                  <WordListRow
                    key={entry.id}
                    entry={entry}
                    onClick={() => onSelectEntry(entry.id)}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Compact Swiss Word Row
 */
function WordListRow({ entry, onClick }) {
  const allTags = [...(entry.typeTags || []), ...(entry.domainTags || [])];
  const ctxCount = (entry.contexts || []).length;

  return (
    <div
      onClick={onClick}
      className="group py-3.5 px-2 -mx-2 hover:bg-[#F4F4F2] cursor-pointer transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-6"
    >
      {/* Left: Meaning & Tags */}
      <div className="order-2 sm:order-1 flex-1 min-w-0">
        <div className="text-sm font-medium text-[#111111] truncate">
          {entry.meaning}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {allTags.slice(0, 4).map((tag) => (
            <span
              key={tag}
              className="text-[10px] font-mono-swiss uppercase px-1.5 py-0.5 border border-[#E2E2DE] bg-white text-[#666666] group-hover:border-[#111111] group-hover:text-[#111111] transition-colors"
            >
              {tag}
            </span>
          ))}

          {/* Media & Context indicators */}
          <div className="inline-flex items-center gap-2 ml-1 text-[#666666]">
            {entry.audioBlob && (
              <Volume2 className="w-3.5 h-3.5 text-[#111111]" strokeWidth={1.5} title="Ses kaydı var" />
            )}
            {entry.imageBlob && (
              <ImageIcon className="w-3.5 h-3.5 text-[#111111]" strokeWidth={1.5} title="Fotoğraf var" />
            )}
            {ctxCount > 0 && (
              <span
                className="inline-flex items-center gap-0.5 font-mono-swiss text-[10px]"
                title={`${ctxCount} basın bağlamı`}
              >
                <FileText className="w-3 h-3" strokeWidth={1.5} />
                {ctxCount}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Right: Vocalized Arabic Word */}
      <div className="order-1 sm:order-2 flex items-center justify-between sm:justify-end gap-3 shrink-0">
        <span className="font-arabic text-xl sm:text-2xl font-semibold text-[#111111]">
          {entry.word}
        </span>
        <ChevronRight
          className="w-4 h-4 text-[#E2E2DE] group-hover:text-[#111111] transition-colors hidden sm:block"
          strokeWidth={1.5}
        />
      </div>
    </div>
  );
}

// ============================================================================
// 9. TAB 2: TAGS VIEW (Multi-Select Rectangular Swiss Filter Chips)
// ============================================================================

function TagsView({ entries, selectedTags, onToggleTag, onClearTags, onSelectEntry }) {
  return (
    <div>
      <div className="border border-[#111111] bg-[#FFFFFF] p-4 sm:p-5 mb-8">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-[#E2E2DE]">
          <span className="font-mono-swiss text-xs uppercase tracking-widest text-[#111111] font-semibold">
            ETİKET FİLTRESİ
          </span>
          {selectedTags.length > 0 && (
            <button
              onClick={onClearTags}
              className="font-mono-swiss text-xs text-[#E03131] hover:underline uppercase"
            >
              Temizle ({selectedTags.length})
            </button>
          )}
        </div>

        {/* Row 1: Structure / Type */}
        <div className="mb-4">
          <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
            YAPI / TÜR
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TYPE_TAGS.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  key={tag}
                  onClick={() => onToggleTag(tag)}
                  className={`px-2.5 py-1 text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-[#111111] text-white border-[#111111]'
                      : 'bg-white text-[#111111] border-[#E2E2DE] hover:border-[#111111]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>

        {/* Row 2: Domain */}
        <div>
          <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
            BAĞLAM / ALAN
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DOMAIN_TAGS.map((tag) => {
              const active = selectedTags.includes(tag);
              return (
                <button
                  key={tag}
                  onClick={() => onToggleTag(tag)}
                  className={`px-2.5 py-1 text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-[#111111] text-white border-[#111111]'
                      : 'bg-white text-[#111111] border-[#E2E2DE] hover:border-[#111111]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Results */}
      <div className="flex items-center justify-between pb-3 border-b border-[#111111] text-xs font-mono-swiss">
        <span className="uppercase tracking-widest text-[#666666]">SONUÇLAR</span>
        <span>{entries.length} KAYIT</span>
      </div>

      {entries.length === 0 ? (
        <div className="py-12 text-center bg-[#F4F4F2] border-b border-[#E2E2DE] font-mono-swiss text-xs text-[#666666]">
          SEÇİLİ ETİKETLERE UYAN KAYIT YOK
        </div>
      ) : (
        <div className="divide-y divide-[#E2E2DE] border-b border-[#E2E2DE]">
          {entries.map((entry) => (
            <WordListRow
              key={entry.id}
              entry={entry}
              onClick={() => onSelectEntry(entry.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 10. DETAIL POP-UP (INDEX-CARD MODAL WITH HYBRID PRESS CONTEXTS)
// ============================================================================

function DetailIndexCardModal({
  entry,
  pressSources,
  findEntryByArabic,
  onJumpToEntry,
  onClose,
  onEdit,
  onDelete,
  onUpdateEntry,
  onOpenLightbox,
  showToast
}) {
  const [showAddCtx, setShowAddCtx] = useState(false);
  const [ctxSentence, setCtxSentence] = useState('');
  const [ctxSource, setCtxSource] = useState("Şarku'l-Evsat");
  const [ctxCategory, setCtxCategory] = useState('Basın');
  const [ctxNote, setCtxNote] = useState('');
  const [ctxUrl, setCtxUrl] = useState('');

  const handleAddContext = async (e) => {
    e.preventDefault();
    if (!ctxSentence.trim()) return;
    const now = new Date();
    const dateStr = `${String(now.getDate()).padStart(2, '0')}.${String(
      now.getMonth() + 1
    ).padStart(2, '0')}.${now.getFullYear()}`;

    const newCtx = {
      id: generateId(),
      sentence: ctxSentence.trim(),
      source: ctxSource.trim() || 'Basın',
      category: ctxCategory.trim(),
      date: dateStr,
      url: ctxUrl.trim(),
      note: ctxNote.trim()
    };

    await onUpdateEntry({
      ...entry,
      contexts: [newCtx, ...(entry.contexts || [])]
    });

    setCtxSentence('');
    setCtxNote('');
    setCtxUrl('');
    setShowAddCtx(false);
    showToast('Basın bağlamı karta eklendi.');
  };

  const handleDeleteContext = async (ctxId) => {
    await onUpdateEntry({
      ...entry,
      contexts: (entry.contexts || []).filter((c) => c.id !== ctxId)
    });
    showToast('Bağlam örneği kaldırıldı.');
  };

  const buildPressUrl = (source) => {
    const cleanQuery = entry.word
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/\s+(بـ|لـ)\s*$/u, '')
      .trim();
    const encoded = encodeURIComponent(cleanQuery);

    if (source.type === 'youglish') {
      return `https://youglish.com/pronounce/${encoded}/arabic`;
    }
    if (source.type === 'reverso') {
      return `https://context.reverso.net/translation/arabic-english/${encoded}`;
    }
    return `https://www.google.com/search?q=site:${source.domain}+%22${encoded}%22`;
  };

  const allTags = [...(entry.typeTags || []), ...(entry.domainTags || [])];

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-40 bg-[#111111]/60 flex items-end md:items-center justify-center md:p-6 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[#FFFFFF] border-t md:border border-[#111111] w-full md:max-w-3xl max-h-[94vh] md:max-h-[90vh] flex flex-col overflow-hidden"
      >
        {/* CELL 1: HEADER CELL */}
        <div className="p-5 sm:p-6 border-b border-[#111111] bg-[#FFFFFF] flex flex-col gap-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2 font-mono-swiss text-[11px] text-[#666666]">
              <span>{entry.dateKey}</span>
              <span>•</span>
              <span>SRS: {(entry.srs?.status || 'new').toUpperCase()}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={onEdit}
                className="p-1.5 border border-[#E2E2DE] hover:border-[#111111] text-[#111111]"
                title="Düzenle"
              >
                <Edit3 className="w-4 h-4" strokeWidth={1.5} />
              </button>
              <button
                onClick={onDelete}
                className="p-1.5 border border-[#E2E2DE] hover:border-[#E03131] hover:text-[#E03131] text-[#111111]"
                title="Sil"
              >
                <Trash2 className="w-4 h-4" strokeWidth={1.5} />
              </button>
              <button
                onClick={onClose}
                className="p-1.5 border border-[#111111] bg-[#111111] text-white hover:bg-[#333333] ml-1"
                title="Kapat (Esc)"
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {entry.audioBlob && <AudioPlayer blob={entry.audioBlob} />}
              {allTags.map((tag) => (
                <span
                  key={tag}
                  className="text-[11px] font-mono-swiss uppercase px-2 py-0.5 border border-[#111111] text-[#111111]"
                >
                  {tag}
                </span>
              ))}
            </div>
            <h2 className="font-arabic text-3xl sm:text-4xl font-bold text-[#111111] ml-auto">
              {entry.word}
            </h2>
          </div>
        </div>

        {/* SCROLLABLE BODY */}
        <div className="overflow-y-auto flex-1 divide-y divide-[#111111]">
          {/* CELL 2: MIDDLE 2-COLUMN CELL */}
          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#E2E2DE]">
            {/* Left: Meaning, Nuance, Morphology */}
            <div className="p-5 sm:p-6 space-y-4">
              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-1">
                  TÜRKÇE ANLAM
                </div>
                <div className="text-base font-semibold text-[#111111]">
                  {entry.meaning}
                </div>
                {entry.nuance && (
                  <p className="mt-2 text-xs text-[#666666] leading-relaxed">
                    {entry.nuance}
                  </p>
                )}
              </div>

              {(entry.morphology?.root ||
                entry.morphology?.forms ||
                entry.morphology?.preposition) && (
                <div className="pt-3 border-t border-[#E2E2DE] grid grid-cols-2 gap-3 text-xs">
                  {entry.morphology?.root && (
                    <div>
                      <span className="font-mono-swiss text-[10px] uppercase text-[#666666] block">
                        KÖK (جذر)
                      </span>
                      <span className="font-arabic text-base font-medium">
                        {entry.morphology.root}
                      </span>
                    </div>
                  )}
                  {entry.morphology?.preposition && (
                    <div>
                      <span className="font-mono-swiss text-[10px] uppercase text-[#666666] block">
                        HARF-İ CER
                      </span>
                      <span className="font-arabic text-base font-medium text-[#E03131]">
                        {entry.morphology.preposition}
                      </span>
                    </div>
                  )}
                  {entry.morphology?.forms && (
                    <div className="col-span-2">
                      <span className="font-mono-swiss text-[10px] uppercase text-[#666666] block">
                        ÇEKİM / ÇOĞUL
                      </span>
                      <span className="font-arabic text-base font-medium">
                        {entry.morphology.forms}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right: Synonyms, Antonyms (with Cross-Linking) & Photo */}
            <div className="p-5 sm:p-6 space-y-4 bg-[#F4F4F2]/40">
              {/* Synonyms */}
              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
                  ≈ المرادف (EŞ ANLAMLI)
                </div>
                {entry.synonyms && entry.synonyms.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 justify-end" dir="rtl">
                    {entry.synonyms.map((syn, idx) => {
                      const linked = findEntryByArabic(syn);
                      if (linked && linked.id !== entry.id) {
                        return (
                          <button
                            key={idx}
                            onClick={() => onJumpToEntry(linked.id)}
                            className="font-arabic text-base px-2.5 py-0.5 bg-[#111111] text-white border border-[#111111] hover:bg-[#E03131] hover:border-[#E03131] transition-colors inline-flex items-center gap-1.5"
                            title="Arşivdeki karta git"
                          >
                            <span>{syn}</span>
                            <Link2 className="w-3 h-3" />
                          </button>
                        );
                      }
                      return (
                        <span
                          key={idx}
                          className="font-arabic text-base px-2.5 py-0.5 bg-white border border-[#E2E2DE] text-[#111111]"
                        >
                          {syn}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <span className="font-mono-swiss text-xs text-[#666666]">—</span>
                )}
              </div>

              {/* Antonyms */}
              <div>
                <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
                  ≠ الضد (ZIT ANLAMLI)
                </div>
                {entry.antonyms && entry.antonyms.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 justify-end" dir="rtl">
                    {entry.antonyms.map((ant, idx) => {
                      const linked = findEntryByArabic(ant);
                      if (linked && linked.id !== entry.id) {
                        return (
                          <button
                            key={idx}
                            onClick={() => onJumpToEntry(linked.id)}
                            className="font-arabic text-base px-2.5 py-0.5 bg-[#111111] text-white border border-[#111111] hover:bg-[#E03131] hover:border-[#E03131] transition-colors inline-flex items-center gap-1.5"
                            title="Arşivdeki karta git"
                          >
                            <span>{ant}</span>
                            <Link2 className="w-3 h-3" />
                          </button>
                        );
                      }
                      return (
                        <span
                          key={idx}
                          className="font-arabic text-base px-2.5 py-0.5 bg-white border border-[#E2E2DE] text-[#666666]"
                        >
                          {ant}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <span className="font-mono-swiss text-xs text-[#666666]">—</span>
                )}
              </div>

              {/* Photo Thumbnail */}
              {entry.imageBlob && (
                <div className="pt-2 border-t border-[#E2E2DE]">
                  <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
                    EKLİ FOTOĞRAF (BÜYÜTMEK İÇİN TIKLA)
                  </div>
                  <BlobImage
                    blob={entry.imageBlob}
                    onClick={() => onOpenLightbox(entry.imageBlob)}
                    className="w-full h-36 object-cover border border-[#111111] cursor-zoom-in"
                  />
                </div>
              )}
            </div>
          </div>

          {/* CELL 3: HYBRID PRESS & MAGAZINE CONTEXTS */}
          <div className="p-5 sm:p-6 bg-[#FFFFFF]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="font-mono-swiss text-xs font-semibold uppercase tracking-widest text-[#111111]">
                BASIN & DERGİ BAĞLAMLARI ({(entry.contexts || []).length})
              </div>
              <button
                onClick={() => setShowAddCtx((v) => !v)}
                className="px-2.5 py-1 text-xs font-mono-swiss uppercase border border-[#111111] bg-white hover:bg-[#111111] hover:text-white transition-colors"
              >
                {showAddCtx ? 'Formu Kapat' : '+ Bağlam Ekle'}
              </button>
            </div>

            {/* Quick Press Search Bar */}
            <div className="mb-5 p-3 bg-[#F4F4F2] border border-[#E2E2DE]">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
                GÜNCEL BASINDA TEK TIKLA ARA
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pressSources.map((src) => (
                  <a
                    key={src.id}
                    href={buildPressUrl(src)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-white border border-[#E2E2DE] hover:border-[#111111] text-[#111111] transition-colors"
                  >
                    <span>{src.name}</span>
                    <ExternalLink className="w-3 h-3 text-[#666666]" strokeWidth={1.5} />
                  </a>
                ))}
              </div>
            </div>

            {/* Inline + Bağlam Ekle Form */}
            {showAddCtx && (
              <form
                onSubmit={handleAddContext}
                className="mb-6 p-4 border border-[#111111] bg-[#F4F4F2] space-y-3"
              >
                <div>
                  <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                    ARAPÇA BASIN / DERGİ CÜMLESİ *
                  </label>
                  <textarea
                    required
                    rows={2}
                    dir="rtl"
                    value={ctxSentence}
                    onChange={(e) => setCtxSentence(e.target.value)}
                    placeholder="Gazeteden kopyaladığınız cümleyi buraya yapıştırın..."
                    className="w-full p-2.5 font-arabic text-lg bg-white border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                      KAYNAK
                    </label>
                    <input
                      type="text"
                      list="press-source-suggestions"
                      value={ctxSource}
                      onChange={(e) => setCtxSource(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
                    />
                    <datalist id="press-source-suggestions">
                      {pressSources.map((s) => (
                        <option key={s.id} value={s.name} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                      KATEGORİ
                    </label>
                    <select
                      value={ctxCategory}
                      onChange={(e) => setCtxCategory(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
                    >
                      {DOMAIN_TAGS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                      HABER LİNKİ (OPSİYONEL)
                    </label>
                    <input
                      type="url"
                      value={ctxUrl}
                      onChange={(e) => setCtxUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                    TÜRKÇE KULLANIM / NÜANS NOTU
                  </label>
                  <input
                    type="text"
                    value={ctxNote}
                    onChange={(e) => setCtxNote(e.target.value)}
                    placeholder="Örn: Burada olumsuz yapıyla 'boşuna' anlamında kullanılmış..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold uppercase tracking-wider bg-[#111111] text-white hover:bg-[#E03131] transition-colors"
                  >
                    Bağlamı Kaydet
                  </button>
                </div>
              </form>
            )}

            {/* Saved Contexts List */}
            {(!entry.contexts || entry.contexts.length === 0) ? (
              <div className="py-6 text-center border border-[#E2E2DE] font-mono-swiss text-xs text-[#666666]">
                HENÜZ KAYITLI BASIN BAĞLAMI YOK
              </div>
            ) : (
              <div className="divide-y divide-[#E2E2DE] border-t border-[#E2E2DE]">
                {entry.contexts.map((ctx) => {
                  const segments = highlightArabicSentence(ctx.sentence, entry.word);
                  return (
                    <div key={ctx.id} className="py-4 group">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex flex-wrap items-center gap-2 font-mono-swiss text-[11px] text-[#666666]">
                          {ctx.category && (
                            <span className="px-1.5 py-0.5 border border-[#E2E2DE] text-[#111111] uppercase text-[10px]">
                              {ctx.category}
                            </span>
                          )}
                          <span className="font-semibold text-[#111111]">{ctx.source}</span>
                          {ctx.date && <span>• {ctx.date}</span>}
                          {ctx.url && (
                            <a
                              href={ctx.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#E03131] hover:underline inline-flex items-center gap-0.5"
                            >
                              Kaynak <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        <button
                          onClick={() => handleDeleteContext(ctx.id)}
                          className="opacity-0 group-hover:opacity-100 text-[#666666] hover:text-[#E03131] p-1 transition-opacity"
                          title="Bağlamı sil"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <p className="font-arabic text-xl text-[#111111] leading-loose">
                        {segments.map((seg, i) =>
                          seg.match ? (
                            <mark
                              key={i}
                              className="bg-[#E03131]/15 text-[#111111] border-b-2 border-[#E03131] px-1"
                            >
                              {seg.text}
                            </mark>
                          ) : (
                            <span key={i}>{seg.text}</span>
                          )
                        )}
                      </p>

                      {ctx.note && (
                        <p className="mt-2 text-xs text-[#666666] border-l-2 border-[#E2E2DE] pl-3">
                          {ctx.note}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 11. ADD / EDIT ENTRY MODAL (Audio Recorder + Canvas Image Compression)
// ============================================================================

function EntryFormModal({ initialEntry, onClose, onSave }) {
  const [word, setWord] = useState(initialEntry?.word || '');
  const [meaning, setMeaning] = useState(initialEntry?.meaning || '');
  const [nuance, setNuance] = useState(initialEntry?.nuance || '');
  const [dateKey, setDateKey] = useState(initialEntry?.dateKey || getTodayDateKey());
  const [typeTags, setTypeTags] = useState(initialEntry?.typeTags || []);
  const [domainTags, setDomainTags] = useState(initialEntry?.domainTags || []);
  const [root, setRoot] = useState(initialEntry?.morphology?.root || '');
  const [forms, setForms] = useState(initialEntry?.morphology?.forms || '');
  const [preposition, setPreposition] = useState(initialEntry?.morphology?.preposition || '');
  const [synonymsInput, setSynonymsInput] = useState((initialEntry?.synonyms || []).join('، '));
  const [antonymsInput, setAntonymsInput] = useState((initialEntry?.antonyms || []).join('، '));

  // Media State
  const [audioBlob, setAudioBlob] = useState(initialEntry?.audioBlob || null);
  const [imageBlob, setImageBlob] = useState(initialEntry?.imageBlob || null);
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [mediaError, setMediaError] = useState('');

  const mediaRecorderRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);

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

  const handleAudioUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) setAudioBlob(file);
  };

  const handleImageUpload = async (e) => {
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

  const toggleItem = (list, setList, value) => {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  };

  const parseList = (str) =>
    str
      .split(/[,،\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!word.trim() || !meaning.trim()) return;

    const entry = {
      id: initialEntry?.id || generateId(),
      word: word.trim(),
      wordPlain: stripHarakat(word.trim()),
      meaning: meaning.trim(),
      nuance: nuance.trim(),
      dateKey,
      createdAt: initialEntry?.createdAt || Date.now(),
      typeTags,
      domainTags,
      morphology: {
        root: root.trim(),
        forms: forms.trim(),
        preposition: preposition.trim()
      },
      synonyms: parseList(synonymsInput),
      antonyms: parseList(antonymsInput),
      audioBlob: audioBlob || undefined,
      imageBlob: imageBlob || undefined,
      contexts: initialEntry?.contexts || [],
      srs: initialEntry?.srs || createInitialSRS()
    };

    onSave(entry);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-[#111111]/60 flex items-end md:items-center justify-center md:p-6 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white border-t md:border border-[#111111] w-full md:max-w-2xl max-h-[94vh] flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#111111] flex items-center justify-between">
          <span className="font-mono-swiss text-xs font-semibold uppercase tracking-widest">
            {initialEntry ? 'KAYDI DÜZENLE' : 'YENİ KELİME / İFADE KAYDI'}
          </span>
          <button
            onClick={onClose}
            className="p-1 border border-[#E2E2DE] hover:border-[#111111]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-5 flex-1">
          {/* Word & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                ARAPÇA KELİME / TABİR / MESEL *
              </label>
              <input
                type="text"
                required
                dir="rtl"
                value={word}
                onChange={(e) => setWord(e.target.value)}
                placeholder="Örn: أَدْلَى بِـ"
                className="w-full px-3 py-2 font-arabic text-2xl border border-[#111111] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                KAYIT TARİHİ
              </label>
              <input
                type="date"
                value={dateKey}
                onChange={(e) => setDateKey(e.target.value)}
                className="w-full px-3 py-2.5 font-mono-swiss text-xs border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
          </div>

          {/* Meaning & Nuance */}
          <div className="space-y-3">
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                TÜRKÇE ANLAM *
              </label>
              <input
                type="text"
                required
                value={meaning}
                onChange={(e) => setMeaning(e.target.value)}
                placeholder="Örn: Açıklama yapmak, oy kullanmak"
                className="w-full px-3 py-2 text-sm border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                NÜANS / KULLANIM NOTU
              </label>
              <textarea
                rows={2}
                value={nuance}
                onChange={(e) => setNuance(e.target.value)}
                placeholder="Hangi bağlamda, hangi kelimelerle kullanılır?"
                className="w-full px-3 py-2 text-xs border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
          </div>

          {/* Tags */}
          <div className="space-y-3 pt-2 border-t border-[#E2E2DE]">
            <div>
              <div className="font-mono-swiss text-[10px] uppercase text-[#666666] mb-1.5">
                YAPI / TÜR ETİKETLERİ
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
                          ? 'bg-[#111111] text-white border-[#111111]'
                          : 'bg-white text-[#111111] border-[#E2E2DE] hover:border-[#111111]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="font-mono-swiss text-[10px] uppercase text-[#666666] mb-1.5">
                ALAN ETİKETLERİ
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
                          ? 'bg-[#111111] text-white border-[#111111]'
                          : 'bg-white text-[#111111] border-[#E2E2DE] hover:border-[#111111]'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Morphology */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[#E2E2DE]">
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                KÖK (جذر)
              </label>
              <input
                type="text"
                dir="rtl"
                value={root}
                onChange={(e) => setRoot(e.target.value)}
                placeholder="د ل و"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                ÇEKİM / ÇOĞUL
              </label>
              <input
                type="text"
                dir="rtl"
                value={forms}
                onChange={(e) => setForms(e.target.value)}
                placeholder="أدلى / يدلي / إدلاء"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                HARF-İ CER
              </label>
              <input
                type="text"
                dir="rtl"
                value={preposition}
                onChange={(e) => setPreposition(e.target.value)}
                placeholder="بـ / عن / إلى"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
          </div>

          {/* Synonyms & Antonyms */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                ≈ المرادف (VİRGÜLLE AYIRIN)
              </label>
              <input
                type="text"
                dir="rtl"
                value={synonymsInput}
                onChange={(e) => setSynonymsInput(e.target.value)}
                placeholder="تَجَنَّبَ، تَحَاشَى"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-mono-swiss text-[10px] uppercase text-[#666666] mb-1">
                ≠ الضد (VİRGÜLLE AYIRIN)
              </label>
              <input
                type="text"
                dir="rtl"
                value={antonymsInput}
                onChange={(e) => setAntonymsInput(e.target.value)}
                placeholder="وَاجَهَ، تَصَدَّى لِـ"
                className="w-full px-2.5 py-1.5 font-arabic text-base border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
            </div>
          </div>

          {/* Audio & Photo Section */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-[#E2E2DE]">
            {/* Audio */}
            <div className="p-3 bg-[#F4F4F2] border border-[#E2E2DE] space-y-2">
              <div className="font-mono-swiss text-[10px] uppercase text-[#666666]">
                SES KAYDI / DOSYASI
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!isRecording ? (
                  <button
                    type="button"
                    onClick={startRecording}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-[#111111] hover:bg-[#111111] hover:text-white transition-colors"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    Kaydet
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-[#E03131] text-white border border-[#E03131]"
                  >
                    <Square className="w-3.5 h-3.5" />
                    Durdur ({recSeconds}sn)
                  </button>
                )}

                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-[#E2E2DE] hover:border-[#111111] cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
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
                    className="text-[11px] font-mono-swiss text-[#E03131] hover:underline"
                  >
                    Kaldır
                  </button>
                </div>
              )}
            </div>

            {/* Photo */}
            <div className="p-3 bg-[#F4F4F2] border border-[#E2E2DE] space-y-2">
              <div className="font-mono-swiss text-[10px] uppercase text-[#666666]">
                FOTOĞRAF / KUPÜR (OTO SIKIŞTIRMA)
              </div>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs bg-white border border-[#111111] hover:bg-[#111111] hover:text-white cursor-pointer transition-colors">
                <ImageIcon className="w-3.5 h-3.5" />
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
                    className="h-12 w-16 object-cover border border-[#111111]"
                  />
                  <button
                    type="button"
                    onClick={() => setImageBlob(null)}
                    className="text-[11px] font-mono-swiss text-[#E03131] hover:underline"
                  >
                    Kaldır
                  </button>
                </div>
              )}
            </div>
          </div>

          {mediaError && (
            <div className="text-xs text-[#E03131] font-mono-swiss">{mediaError}</div>
          )}

          {/* Footer Buttons */}
          <div className="pt-4 border-t border-[#111111] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold uppercase tracking-wider border border-[#E2E2DE] hover:border-[#111111]"
            >
              İptal
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-xs font-semibold uppercase tracking-wider bg-[#E03131] text-white hover:bg-[#c92a2a]"
            >
              {initialEntry ? 'Değişiklikleri Kaydet' : 'Kaydı Oluştur'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ============================================================================
// 12. TAB 3: ANKI (SM-2) SPACED REPETITION MODULE
// ============================================================================

function AnkiReviewView({ entries, dueStats, onUpdateEntry, onOpenLightbox }) {
  const [scope, setScope] = useState('due'); // 'due' | 'tag' | 'last7'
  const [scopeTag, setScopeTag] = useState('Tabir');
  const [direction, setDirection] = useState('ar-tr'); // 'ar-tr' | 'tr-ar'

  const [sessionQueue, setSessionQueue] = useState(null); // null = setup screen
  const [currentIdx, setCurrentIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showClozeHint, setShowClozeHint] = useState(false);
  const [sessionDoneCount, setSessionDoneCount] = useState(0);

  const startSession = () => {
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;

    let pool = [];
    if (scope === 'due') {
      pool = entries.filter((e) => {
        const srs = e.srs || createInitialSRS();
        return srs.status === 'new' || srs.nextReview <= now;
      });
    } else if (scope === 'tag') {
      pool = entries.filter((e) =>
        [...(e.typeTags || []), ...(e.domainTags || [])].includes(scopeTag)
      );
    } else if (scope === 'last7') {
      pool = entries.filter((e) => e.createdAt >= sevenDaysAgo);
    }

    setSessionQueue(pool);
    setCurrentIdx(0);
    setFlipped(false);
    setShowClozeHint(false);
    setSessionDoneCount(0);
  };

  const currentCard = sessionQueue && sessionQueue[currentIdx] ? sessionQueue[currentIdx] : null;

  const handleRate = useCallback(
    async (rating) => {
      if (!currentCard) return;
      const { srs: nextSRS } = calculateNextSRS(currentCard.srs || createInitialSRS(), rating);
      const updated = { ...currentCard, srs: nextSRS };
      await onUpdateEntry(updated);

      setFlipped(false);
      setShowClozeHint(false);

      if (rating === 'again') {
        // Re-queue at end of current session
        setSessionQueue((prev) => {
          const rest = prev.slice(currentIdx + 1);
          return [...rest, updated];
        });
        setCurrentIdx(0);
      } else {
        setSessionDoneCount((c) => c + 1);
        setCurrentIdx((i) => i + 1);
      }
    },
    [currentCard, currentIdx, onUpdateEntry]
  );

  // Keyboard shortcuts during active review (Space to flip, 1-4 to rate)
  useEffect(() => {
    if (!currentCard) return;
    const onKeyDown = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!flipped) setFlipped(true);
      } else if (flipped) {
        if (e.key === '1') handleRate('again');
        else if (e.key === '2') handleRate('hard');
        else if (e.key === '3') handleRate('good');
        else if (e.key === '4') handleRate('easy');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentCard, flipped, handleRate]);

  // 1) SESSION SETUP SCREEN
  if (sessionQueue === null) {
    return (
      <div className="max-w-2xl mx-auto">
        <div className="border border-[#111111] bg-white">
          {/* Header Counters */}
          <div className="grid grid-cols-3 divide-x divide-[#111111] border-b border-[#111111]">
            <div className="p-4 text-center">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666]">
                YENİ
              </div>
              <div className="font-mono-swiss text-2xl font-semibold text-[#1971C2] mt-1">
                {String(dueStats.newCount).padStart(2, '0')}
              </div>
            </div>
            <div className="p-4 text-center">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666]">
                ÖĞRENİLİYOR
              </div>
              <div className="font-mono-swiss text-2xl font-semibold text-[#E03131] mt-1">
                {String(dueStats.learningCount).padStart(2, '0')}
              </div>
            </div>
            <div className="p-4 text-center">
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666]">
                TEKRAR
              </div>
              <div className="font-mono-swiss text-2xl font-semibold text-[#2B8A3E] mt-1">
                {String(dueStats.reviewCount).padStart(2, '0')}
              </div>
            </div>
          </div>

          {/* Controls */}
          <div className="p-6 space-y-6">
            <div>
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
                ÇALIŞMA KAPSAMI
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'due', label: 'Bugün Vadesi Gelenler' },
                  { id: 'tag', label: 'Etikete Göre Filtrele' },
                  { id: 'last7', label: 'Son 7 Gün' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setScope(opt.id)}
                    className={`px-3 py-2.5 text-xs font-medium border text-left transition-colors ${
                      scope === opt.id
                        ? 'bg-[#111111] text-white border-[#111111]'
                        : 'bg-white text-[#111111] border-[#E2E2DE] hover:border-[#111111]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {scope === 'tag' && (
                <div className="mt-3">
                  <select
                    value={scopeTag}
                    onChange={(e) => setScopeTag(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-[#111111] bg-white focus:outline-none"
                  >
                    {[...TYPE_TAGS, ...DOMAIN_TAGS].map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666] mb-2">
                ÇALIŞMA YÖNÜ
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setDirection('ar-tr')}
                  className={`px-3 py-2.5 text-xs font-medium border flex items-center justify-center gap-2 ${
                    direction === 'ar-tr'
                      ? 'bg-[#111111] text-white border-[#111111]'
                      : 'bg-white text-[#111111] border-[#E2E2DE] hover:border-[#111111]'
                  }`}
                >
                  Arapça <ArrowRightLeft className="w-3.5 h-3.5" /> Türkçe
                </button>
                <button
                  onClick={() => setDirection('tr-ar')}
                  className={`px-3 py-2.5 text-xs font-medium border flex items-center justify-center gap-2 ${
                    direction === 'tr-ar'
                      ? 'bg-[#111111] text-white border-[#111111]'
                      : 'bg-white text-[#111111] border-[#E2E2DE] hover:border-[#111111]'
                  }`}
                >
                  Türkçe <ArrowRightLeft className="w-3.5 h-3.5" /> Arapça
                </button>
              </div>
            </div>

            <button
              onClick={startSession}
              className="w-full py-3 bg-[#E03131] hover:bg-[#c92a2a] text-white text-xs font-semibold uppercase tracking-widest transition-colors"
            >
              Tekrar Oturumunu Başlat
            </button>

            <div className="text-center font-mono-swiss text-[11px] text-[#666666]">
              KISAYOLLAR: [BOŞLUK] CEVABI GÖSTER • [1-4] PUANLA
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2) SESSION COMPLETE SCREEN
  if (!currentCard) {
    return (
      <div className="max-w-xl mx-auto border border-[#111111] p-10 text-center bg-white">
        <div className="font-mono-swiss text-xs uppercase tracking-widest text-[#2B8A3E] mb-2">
          OTURUM TAMAMLANDI
        </div>
        <h3 className="text-xl font-bold mb-2">
          {sessionDoneCount > 0
            ? `${sessionDoneCount} kart başarıyla tekrar edildi.`
            : 'Seçili kapsamda bekleyen kart bulunmuyor.'}
        </h3>
        <p className="text-xs text-[#666666] mb-6">
          SM-2 algoritması bir sonraki tekrar tarihlerinizi güncelledi.
        </p>
        <button
          onClick={() => setSessionQueue(null)}
          className="px-5 py-2.5 bg-[#111111] text-white text-xs font-semibold uppercase tracking-wider"
        >
          Tekrar Menüsüne Dön
        </button>
      </div>
    );
  }

  // 3) ACTIVE REVIEW CARD
  const intervals = getPreviewIntervals(currentCard.srs || createInitialSRS());
  const firstCtx = (currentCard.contexts || [])[0];
  const remaining = sessionQueue.length - currentIdx;

  return (
    <div className="max-w-2xl mx-auto">
      {/* Top Session Strip */}
      <div className="flex items-center justify-between mb-4 font-mono-swiss text-xs">
        <button
          onClick={() => setSessionQueue(null)}
          className="text-[#666666] hover:text-[#111111] uppercase"
        >
          ← Oturumu Bitir
        </button>
        <div className="flex items-center gap-3">
          <span className="text-[#666666]">KALAN: {remaining}</span>
          <span>•</span>
          <span className="text-[#2B8A3E]">TAMAMLANAN: {sessionDoneCount}</span>
        </div>
      </div>

      {/* Main Flashcard */}
      <div className="border border-[#111111] bg-white">
        {/* FRONT FACE */}
        <div className="p-8 sm:p-10 text-center border-b border-[#E2E2DE]">
          <div className="flex items-center justify-center gap-2 mb-5">
            {(currentCard.typeTags || []).map((t) => (
              <span
                key={t}
                className="font-mono-swiss text-[10px] uppercase px-2 py-0.5 border border-[#E2E2DE] text-[#666666]"
              >
                {t}
              </span>
            ))}
          </div>

          {direction === 'ar-tr' ? (
            <div className="font-arabic text-4xl sm:text-5xl font-bold text-[#111111] mb-4">
              {currentCard.word}
            </div>
          ) : (
            <div className="text-2xl sm:text-3xl font-bold text-[#111111] mb-4">
              {currentCard.meaning}
            </div>
          )}

          {direction === 'ar-tr' && currentCard.audioBlob && (
            <div className="mt-3">
              <AudioPlayer blob={currentCard.audioBlob} />
            </div>
          )}

          {/* Optional Cloze Context Hint */}
          {!flipped && firstCtx && (
            <div className="mt-6">
              {!showClozeHint ? (
                <button
                  onClick={() => setShowClozeHint(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono-swiss uppercase border border-[#E2E2DE] hover:border-[#111111] text-[#666666] hover:text-[#111111]"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Bağlam İpucu Göster
                </button>
              ) : (
                <div className="mt-4 p-4 bg-[#F4F4F2] border border-[#E2E2DE] text-right">
                  <div className="font-mono-swiss text-[10px] text-[#666666] mb-1 text-left uppercase">
                    İPUCU • {firstCtx.source}
                  </div>
                  <p className="font-arabic text-xl text-[#111111]">
                    {maskArabicSentence(firstCtx.sentence, currentCard.word)}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* BACK FACE (REVEALED) */}
        {flipped ? (
          <div>
            <div className="p-6 sm:p-8 bg-[#F4F4F2]/50 space-y-5">
              <div className="text-center">
                {direction === 'ar-tr' ? (
                  <div className="text-xl font-bold text-[#111111]">
                    {currentCard.meaning}
                  </div>
                ) : (
                  <div className="font-arabic text-4xl font-bold text-[#111111]">
                    {currentCard.word}
                  </div>
                )}
                {currentCard.nuance && (
                  <p className="mt-2 text-xs text-[#666666] max-w-lg mx-auto leading-relaxed">
                    {currentCard.nuance}
                  </p>
                )}
              </div>

              {/* Morphology + Synonyms/Antonyms */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-[#E2E2DE] text-xs">
                <div>
                  {currentCard.morphology?.root && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[#666666]">KÖK: </span>
                      <span className="font-arabic text-base">{currentCard.morphology.root}</span>
                    </div>
                  )}
                  {currentCard.morphology?.forms && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[#666666]">ÇEKİM: </span>
                      <span className="font-arabic text-base">{currentCard.morphology.forms}</span>
                    </div>
                  )}
                </div>
                <div className="sm:text-right space-y-1">
                  {currentCard.synonyms?.length > 0 && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[#666666]">≈ المرادف: </span>
                      <span className="font-arabic text-base">
                        {currentCard.synonyms.join('، ')}
                      </span>
                    </div>
                  )}
                  {currentCard.antonyms?.length > 0 && (
                    <div>
                      <span className="font-mono-swiss text-[10px] text-[#666666]">≠ الضد: </span>
                      <span className="font-arabic text-base text-[#666666]">
                        {currentCard.antonyms.join('، ')}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {currentCard.imageBlob && (
                <div className="flex justify-center pt-2">
                  <BlobImage
                    blob={currentCard.imageBlob}
                    onClick={() => onOpenLightbox(currentCard.imageBlob)}
                    className="h-32 object-contain border border-[#111111] cursor-zoom-in"
                  />
                </div>
              )}

              {/* Press Contexts */}
              {currentCard.contexts && currentCard.contexts.length > 0 && (
                <div className="pt-4 border-t border-[#E2E2DE] space-y-3">
                  {currentCard.contexts.slice(0, 2).map((ctx) => {
                    const segs = highlightArabicSentence(ctx.sentence, currentCard.word);
                    return (
                      <div key={ctx.id} className="bg-white p-3 border border-[#E2E2DE]">
                        <div className="font-mono-swiss text-[10px] text-[#666666] mb-1">
                          {ctx.source} {ctx.category ? `• ${ctx.category}` : ''}
                        </div>
                        <p className="font-arabic text-lg text-[#111111]">
                          {segs.map((s, i) =>
                            s.match ? (
                              <mark
                                key={i}
                                className="bg-[#E03131]/15 border-b border-[#E03131] px-0.5"
                              >
                                {s.text}
                              </mark>
                            ) : (
                              <span key={i}>{s.text}</span>
                            )
                          )}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 4 SM-2 RATING BUTTONS */}
            <div className="grid grid-cols-4 divide-x divide-[#111111] border-t border-[#111111]">
              <button
                onClick={() => handleRate('again')}
                className="py-4 px-2 bg-white hover:bg-[#E03131] hover:text-white transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[#E03131] group-hover:text-white font-semibold">
                  {intervals.again}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">1 Tekrar</div>
              </button>
              <button
                onClick={() => handleRate('hard')}
                className="py-4 px-2 bg-white hover:bg-[#E8590C] hover:text-white transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[#E8590C] group-hover:text-white font-semibold">
                  {intervals.hard}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">2 Zor</div>
              </button>
              <button
                onClick={() => handleRate('good')}
                className="py-4 px-2 bg-white hover:bg-[#2B8A3E] hover:text-white transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[#2B8A3E] group-hover:text-white font-semibold">
                  {intervals.good}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">3 İyi</div>
              </button>
              <button
                onClick={() => handleRate('easy')}
                className="py-4 px-2 bg-white hover:bg-[#1971C2] hover:text-white transition-colors group text-center"
              >
                <div className="font-mono-swiss text-[11px] text-[#1971C2] group-hover:text-white font-semibold">
                  {intervals.easy}
                </div>
                <div className="text-xs font-bold uppercase mt-0.5">4 Kolay</div>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-4 bg-[#F4F4F2]">
            <button
              onClick={() => setFlipped(true)}
              className="w-full py-3.5 bg-[#111111] hover:bg-[#333333] text-white text-xs font-semibold uppercase tracking-widest transition-colors"
            >
              Cevabı Göster (Boşluk)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 13. SETTINGS & BACKUP MODAL (JSON Export/Import + Custom Press Domains)
// ============================================================================

function SettingsModal({
  entries,
  pressSources,
  onUpdateCustomSources,
  onImportEntries,
  onClose,
  showToast
}) {
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [busy, setBusy] = useState(false);

  const customSources = pressSources.filter(
    (s) => !DEFAULT_PRESS_SOURCES.some((d) => d.id === s.id)
  );

  const handleAddSource = (e) => {
    e.preventDefault();
    if (!newName.trim() || !newDomain.trim()) return;
    const cleanDomain = newDomain.trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
    const updated = [
      ...customSources,
      { id: generateId(), name: newName.trim(), domain: cleanDomain, type: 'google' }
    ];
    onUpdateCustomSources(updated);
    setNewName('');
    setNewDomain('');
  };

  const handleRemoveSource = (id) => {
    onUpdateCustomSources(customSources.filter((s) => s.id !== id));
  };

  const handleExportJSON = async () => {
    setBusy(true);
    try {
      const serialized = await Promise.all(
        entries.map(async (entry) => {
          const copy = { ...entry };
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
        type: 'application/json'
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `mufredat-ar-yedek-${getTodayDateKey()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('JSON yedeği indirildi.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportJSON = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed)) throw new Error('Geçersiz JSON formatı.');

      const restored = await Promise.all(
        parsed.map(async (item) => {
          const copy = { ...item };
          if (item.audioBase64) {
            copy.audioBlob = await base64ToBlob(item.audioBase64);
            delete copy.audioBase64;
          }
          if (item.imageBase64) {
            copy.imageBlob = await base64ToBlob(item.imageBase64);
            delete copy.imageBase64;
          }
          return copy;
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
      className="fixed inset-0 z-50 bg-[#111111]/60 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-[#111111] max-w-lg w-full max-h-[90vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-[#111111] flex items-center justify-between">
          <span className="font-mono-swiss text-xs font-semibold uppercase tracking-widest">
            YEDEKLEME & BASIN KAYNAKLARI
          </span>
          <button
            onClick={onClose}
            className="p-1 border border-[#E2E2DE] hover:border-[#111111]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
          {/* JSON Backup */}
          <div className="space-y-3">
            <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666]">
              VERİTABANI YEDEKLEME (MEDYA DAHİL)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                disabled={busy}
                onClick={handleExportJSON}
                className="flex items-center justify-center gap-2 py-2.5 px-3 border border-[#111111] bg-[#111111] text-white hover:bg-[#333333] text-xs font-semibold uppercase tracking-wider"
              >
                <Download className="w-3.5 h-3.5" />
                JSON Dışa Aktar
              </button>
              <label className="flex items-center justify-center gap-2 py-2.5 px-3 border border-[#111111] bg-white hover:bg-[#F4F4F2] text-xs font-semibold uppercase tracking-wider cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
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
          <div className="pt-4 border-t border-[#E2E2DE] space-y-3">
            <div className="font-mono-swiss text-[10px] uppercase tracking-widest text-[#666666]">
              ÖZEL GAZETE / DERGİ KAYNAĞI EKLE
            </div>
            <form onSubmit={handleAddSource} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Ad (örn: El-Gad)"
                className="flex-1 px-2.5 py-1.5 text-xs border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
              <input
                type="text"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="Domain (örn: alghad.com)"
                className="flex-1 px-2.5 py-1.5 text-xs font-mono-swiss border border-[#E2E2DE] focus:border-[#111111] focus:outline-none"
              />
              <button
                type="submit"
                className="px-3 py-1.5 text-xs font-semibold uppercase bg-[#111111] text-white hover:bg-[#E03131]"
              >
                Ekle
              </button>
            </form>

            {customSources.length > 0 && (
              <div className="divide-y divide-[#E2E2DE] border border-[#E2E2DE]">
                {customSources.map((s) => (
                  <div
                    key={s.id}
                    className="px-3 py-2 flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-medium">{s.name}</span>
                      <span className="font-mono-swiss text-[#666666] ml-2">
                        ({s.domain})
                      </span>
                    </div>
                    <button
                      onClick={() => handleRemoveSource(s.id)}
                      className="text-[#E03131] hover:underline font-mono-swiss text-[11px]"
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