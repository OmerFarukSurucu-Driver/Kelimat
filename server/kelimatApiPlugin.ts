import type { Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildStrictPressQueries,
  buildUnifiedLexiconPrompt,
  classifyArabicEntry,
  verifySentenceForEntry,
} from '../src/utils/lexiconEngine';

const DAILY_AI_WORD_LIMIT = 100;
const QUOTA_FILE_PATH = path.resolve(process.cwd(), '.kelimat-quota.json');

interface DailyQuotaState {
  date: string;
  used: number;
}

function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function readDailyQuota(): { date: string; used: number; dailyLimit: number; remaining: number; limitReached: boolean } {
  const today = getTodayIsoDate();
  let state: DailyQuotaState = { date: today, used: 0 };
  try {
    if (fs.existsSync(QUOTA_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(QUOTA_FILE_PATH, 'utf-8'));
      if (parsed && parsed.date === today && typeof parsed.used === 'number') {
        state = { date: today, used: Math.max(0, Math.floor(parsed.used)) };
      }
    }
  } catch {
    // ignore corrupt quota file and reset for today
  }
  const remaining = Math.max(0, DAILY_AI_WORD_LIMIT - state.used);
  return {
    date: today,
    used: state.used,
    dailyLimit: DAILY_AI_WORD_LIMIT,
    remaining,
    limitReached: remaining <= 0,
  };
}

function incrementDailyQuota(): { date: string; used: number; dailyLimit: number; remaining: number; limitReached: boolean } {
  const current = readDailyQuota();
  const nextUsed = current.used + 1;
  try {
    fs.writeFileSync(
      QUOTA_FILE_PATH,
      JSON.stringify({ date: current.date, used: nextUsed }, null, 2),
      'utf-8'
    );
  } catch {
    // ignore write error
  }
  const remaining = Math.max(0, DAILY_AI_WORD_LIMIT - nextUsed);
  return {
    date: current.date,
    used: nextUsed,
    dailyLimit: DAILY_AI_WORD_LIMIT,
    remaining,
    limitReached: remaining <= 0,
  };
}

const TYPE_TAGS = [
  'Fiil',
  'Harf-i Cerli Fiil',
  'İsim',
  'Sıfat',
  'Zarf',
  'Tabir',
  'Kalıp',
  'Mesel',
  'Dua / Nezaket',
  'Eşdizim',
];

const DOMAIN_TAGS = [
  'Basın',
  'Siyaset',
  'Hukuk',
  'Ekonomi',
  'Günlük Fusha',
  'Edebiyat',
  'Akademik',
];

const ARABIC_STOPWORDS = new Set([
  'في',
  'من',
  'الي',
  'علي',
  'عن',
  'مع',
  'بين',
  'ب',
  'ل',
  'و',
  'او',
  'ان',
  'لا',
  'ما',
  'هذا',
  'هذه',
]);

const DOMAIN_DISPLAY_NAMES: Record<string, string> = {
  'aljazeera.net': 'El-Cezire',
  'aawsat.com': "Şarku'l-Evsat",
  'alaraby.co.uk': 'El-Arabi el-Cedid',
  'bbc.com': 'BBC Arabic',
  'aldohamagazine.com': 'El-Doha',
  'almajalla.com': 'El-Mecelle',
  'skynewsarabia.com': 'Sky News Arabia',
  'france24.com': 'France 24 AR',
  'arabic.cnn.com': 'CNN Arabic',
  'independentarabia.com': 'Independent Arabia',
  'alarabiya.net': 'El-Arabiye',
  'dw.com': 'DW Arabic',
  'asharq.com': 'Asharq News',
};

interface PrepositionUsage {
  preposition: string;
  meaning: string;
}

interface LocalLexEntry {
  canonicalWord: string;
  meaning?: string;
  root: string;
  forms: string;
  preposition: string;
  prepositionUsages: PrepositionUsage[];
  typeTags: string[];
  matchStems: string[];
}

// High-frequency Modern Standard Arabic press verbs (instant offline Mazi + Root + Harf-i Cer)
const KNOWN_ARABIC_VERBS: LocalLexEntry[] = [
  {
    canonicalWord: 'أَدْلَى بِـ',
    meaning: 'Beyanda bulunmak, açıklama yapmak, oy/ifade vermek',
    root: 'د ل و',
    forms: 'أَدْلَى / يُدْلِي / أَدْلِ / إِدْلَاء',
    preposition: 'بـ',
    prepositionUsages: [{ preposition: 'بـ', meaning: 'Demeç vermek (بتصريح), oy kullanmak (بصوته), ifade vermek (بشهادته)' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['ادلي', 'يدلي', 'تدلي', 'ندلي', 'ادل', 'ادلاء'],
  },
  {
    canonicalWord: 'رَغِبَ',
    meaning: 'İstemek (في ile) / Yüz çevirmek (عن ile)',
    root: 'ر غ ب',
    forms: 'رَغِبَ / يَرْغَبُ / ارْغَبْ / رَغْبَة',
    preposition: 'في / عن',
    prepositionUsages: [
      { preposition: 'في', meaning: 'İstemek, arzulamak, rağbet etmek' },
      { preposition: 'عن', meaning: 'Yüz çevirmek, istememek, kaçınmak' },
    ],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['رغب', 'يرغب', 'ترغب', 'نرغب', 'ارغب', 'رغبه'],
  },
  {
    canonicalWord: 'تَطَرَّقَ إِلَى',
    meaning: 'Bir konuya değinmek, temas etmek',
    root: 'ط ر ق',
    forms: 'تَطَرَّقَ / يَتَطَرَّقُ / تَطَرَّقْ / تَطَرُّق',
    preposition: 'إلى',
    prepositionUsages: [{ preposition: 'إلى', meaning: 'Bir meseleye veya başlığa değinmek, temas etmek' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['تطرق', 'يتطرق', 'تتطرق', 'نتطرق'],
  },
  {
    canonicalWord: 'أَقْدَمَ عَلَى',
    meaning: 'Girişmek, kalkışmak, adım atmak',
    root: 'ق د م',
    forms: 'أَقْدَمَ / يُقْدِمُ / أَقْدِمْ / إِقْدَام',
    preposition: 'على',
    prepositionUsages: [{ preposition: 'على', meaning: 'Genellikle cesur veya riskli bir eyleme girişmek, kalkışmak' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['اقدم', 'يقدم', 'تقدم', 'اقدام'],
  },
  {
    canonicalWord: 'أَفْضَى إِلَى',
    meaning: 'Yol açmak, sonuçlanmak, götürmek',
    root: 'ف ض و',
    forms: 'أَفْضَى / يُفْضِي / أَفْضِ / إِفْضَاء',
    preposition: 'إلى',
    prepositionUsages: [{ preposition: 'إلى', meaning: 'Bir sonuca, anlaşmaya veya krize yol açmak / varmak' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['افضي', 'يفضي', 'تفضي', 'افضاء'],
  },
  {
    canonicalWord: 'اعْتَرَفَ بِـ',
    meaning: 'İtiraf etmek, kabul etmek, resmen tanımak',
    root: 'ع ر ف',
    forms: 'اعْتَرَفَ / يَعْتَرِفُ / اعْتَرِفْ / اعْتِرَاف',
    preposition: 'بـ',
    prepositionUsages: [{ preposition: 'بـ', meaning: 'Bir gerçeği itiraf etmek veya bir devleti/hakkı resmen tanımak' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['اعترف', 'يعترف', 'تعترف', 'نعترف', 'اعتراف'],
  },
  {
    canonicalWord: 'أَسْفَرَ عَنْ',
    meaning: 'Sonuçlanmak, yol açmak, ortaya çıkarmak',
    root: 'س ف ر',
    forms: 'أَسْفَرَ / يُسْفِرُ / أَسْفِرْ / إِسْفَار',
    preposition: 'عن',
    prepositionUsages: [{ preposition: 'عن', meaning: 'Bir olayın/görüşmenin belirli bir sonuç doğurması (مقتل، اتفاق vb.)' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['اسفر', 'يسفر', 'تسفر', 'اسفار'],
  },
  {
    canonicalWord: 'تَصَدَّى لِـ',
    meaning: 'Karşı koymak, göğüs germek, mücadele etmek',
    root: 'ص د ي',
    forms: 'تَصَدَّى / يَتَصَدَّى / تَصَدَّ / تَصَدٍّ',
    preposition: 'لـ',
    prepositionUsages: [{ preposition: 'لـ', meaning: 'Bir tehdit, saldırı veya soruna karşı koymak / müdahale etmek' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['تصدي', 'يتصدي', 'تتصدي', 'نتصدي', 'تصد'],
  },
  {
    canonicalWord: 'أَعْرَبَ عَنْ',
    meaning: 'İfade etmek, dile getirmek (endişe, memnuniyet vb.)',
    root: 'ع ر ب',
    forms: 'أَعْرَبَ / يُعْرِبُ / أَعْرِبْ / إِعْرَاب',
    preposition: 'عن',
    prepositionUsages: [{ preposition: 'عن', meaning: 'Duygu veya tutum belirtmek (عن قلقه، عن أمله، عن تقديره)' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['اعرب', 'يعرب', 'تعرب', 'نعرب', 'اعراب'],
  },
  {
    canonicalWord: 'طَالَبَ بِـ',
    meaning: 'Talep etmek, istemek',
    root: 'ط ل ب',
    forms: 'طَالَبَ / يُطَالِبُ / طَالِبْ / مُطَالَبَة',
    preposition: 'بـ',
    prepositionUsages: [{ preposition: 'بـ', meaning: 'Bir hak, reform, ateşkes veya adım talep etmek' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['طالب', 'يطالب', 'تطالب', 'نطالب', 'مطالبه'],
  },
  {
    canonicalWord: 'حَذَّرَ مِنْ',
    meaning: 'Uyarmak, ikaz etmek',
    root: 'ح ذ ر',
    forms: 'حَذَّرَ / يُحَذِّرُ / حَذِّرْ / تَحْذِير',
    preposition: 'من',
    prepositionUsages: [{ preposition: 'من', meaning: 'Bir tehlike veya olumsuz sonuca karşı uyarmak' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['حذر', 'يحذر', 'تحذر', 'نحذر', 'تحذير'],
  },
  {
    canonicalWord: 'انْطَوَى عَلَى',
    meaning: 'İçermek, barındırmak, beraberinde getirmek',
    root: 'ط و ي',
    forms: 'انْطَوَى / يَنْطَوِي / انْطَوِ / انْطِوَاء',
    preposition: 'على',
    prepositionUsages: [{ preposition: 'على', meaning: 'Risk, anlam veya boyut barındırmak (على مخاطر، على أبعاد)' }],
    typeTags: ['Fiil', 'Harf-i Cerli Fiil'],
    matchStems: ['انطوي', 'ينطوي', 'تنطوي', 'انطواء'],
  },
  {
    canonicalWord: 'تَفَادَى',
    meaning: 'Kaçınmak, sakınmak, bertaraf etmek',
    root: 'ف د ي',
    forms: 'تَفَادَى / يَتَفَادَى / تَفَادَ / تَفَادٍ (تَفَادِي)',
    preposition: '',
    prepositionUsages: [],
    typeTags: ['Fiil'],
    matchStems: ['تفادي', 'يتفادي', 'تتفادي', 'نتفادي', 'تفاد', 'تفاديا'],
  },
  {
    canonicalWord: 'اسْتَهْدَفَ',
    meaning: 'Hedef almak, amaçlamak',
    root: 'ه د ف',
    forms: 'اسْتَهْدَفَ / يَسْتَهْدِفُ / اسْتَهْدِفْ / اسْتِهْدَاف',
    preposition: '',
    prepositionUsages: [],
    typeTags: ['Fiil'],
    matchStems: ['استهدف', 'يستهدف', 'تستهدف', 'نستهدف', 'استهداف'],
  },
];

function stripHarakat(text = ''): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[؟?!.,،؛:"'«»()\-—…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripDiacriticsKeepAlef(text = ''): string {
  return text
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\s+(بـ|لـ|عن|على|في|إلى|من)\s*$/u, '')
    .replace(/ـ/g, '')
    .trim();
}

function getCoreNormalized(word = ''): string {
  const cleaned = word
    .replace(/\s+(بـ|لـ|عن|على|في|إلى|من)\s*$/u, '')
    .replace(/ـ/g, '')
    .trim();
  return stripHarakat(cleaned);
}

/**
 * Local Arabic morphological analyzer (works offline without Gemini API key):
 * - Converts regular Form III–X muzari / masdar / emr into Mazi
 * - Extracts 3-letter root when pattern is unambiguous
 * - Strict zero-guess tagging: returns empty tags [] when uncertain!
 */
function analyzeArabicMorphologyLocally(rawWord = ''): {
  canonicalWord: string;
  meaning?: string;
  root: string;
  forms: string;
  preposition: string;
  prepositionUsages: PrepositionUsage[];
  typeTags: string[];
  domainTags: string[];
} {
  const trimmed = rawWord.trim();
  const coreNorm = getCoreNormalized(trimmed);
  const prepMatch = trimmed.match(/\s+(بـ|لـ|عن|على|في|إلى|من)\s*$/u);
  const explicitPrep = prepMatch ? prepMatch[1] : '';

  const tokens = coreNorm.split(/\s+/).filter(Boolean);
  // Multi-word input: keep as-is unless explicit harf-i cerli verb
  if (tokens.length > 1) {
    return {
      canonicalWord: trimmed,
      root: '',
      forms: '',
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Harf-i Cerli Fiil'] : [],
      domainTags: [],
    };
  }

  // Definite nouns ("الـ..."), tanwin-marked nouns, or standalone "-ة" nouns without a verb preposition
  // must NEVER be misclassified as verbs offline!
  const hasDefiniteArticle = coreNorm.startsWith('ال') && coreNorm.length >= 4;
  const hasTanwin = /[\u064B\u064C\u064D]/.test(trimmed);
  const hasTaMarbuta = /ة[\u064B-\u065F]*$/.test(trimmed);
  if (!explicitPrep && (hasDefiniteArticle || hasTanwin || hasTaMarbuta)) {
    return {
      canonicalWord: trimmed,
      root: '',
      forms: '',
      preposition: '',
      prepositionUsages: [],
      typeTags: ['İsim'],
      domainTags: [],
    };
  }

  // 1. Check curated high-frequency press verb table
  const cleanSingle = coreNorm;
  for (const item of KNOWN_ARABIC_VERBS) {
    if (item.matchStems.includes(cleanSingle)) {
      return {
        canonicalWord: item.canonicalWord,
        meaning: item.meaning,
        root: item.root,
        forms: item.forms,
        preposition: item.preposition,
        prepositionUsages: item.prepositionUsages,
        typeTags: item.typeTags,
        domainTags: [], // Never force domain tags locally
      };
    }
  }

  const w = cleanSingle;
  const suffixPrep = explicitPrep ? ` ${explicitPrep}` : '';

  // 2. Algorithmic Mazi + Root for unmistakable regular verb forms (Forms X, VIII, VII, VI, V, III)
  // Form X Masdar: استفعال (e.g. استهداف -> استهدف, ه د ف)
  if (w.startsWith('است') && w.length === 7 && w[5] === 'ا') {
    const r1 = w[3];
    const r2 = w[4];
    const r3 = w[6];
    const mazi = `است${r1}${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / يست${r1}${r2}${r3} / ${w}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form X Muzari: يستفعل / تستفعل / نستفعل (e.g. يستهدف -> استهدف, ه د ف)
  if (/^[يتن]ست/.test(w) && w.length === 6) {
    const r1 = w[3];
    const r2 = w[4];
    const r3 = w[5];
    const mazi = `است${r1}${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ي${w.slice(1)} / است${r1}${r2}ا${r3}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form X Mazi: استفعل (6 letters)
  if (w.startsWith('است') && w.length === 6) {
    const r1 = w[3];
    const r2 = w[4];
    const r3 = w[5];
    return {
      canonicalWord: `${w}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${w} / يست${r1}${r2}${r3} / است${r1}${r2}ا${r3}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form VII Masdar: انفعال (e.g. اندلاع -> اندلع, د ل ع)
  if (w.startsWith('ان') && w.length === 6 && w[4] === 'ا') {
    const r1 = w[2];
    const r2 = w[3];
    const r3 = w[5];
    const mazi = `ان${r1}${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ين${r1}${r2}${r3} / ${w}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form VII Muzari: ينفعل / تنفعل (e.g. يندلع -> اندلع)
  if (/^[يتن]ن/.test(w) && w.length === 5) {
    const r1 = w[2];
    const r2 = w[3];
    const r3 = w[4];
    const mazi = `ان${r1}${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ين${r1}${r2}${r3} / ان${r1}${r2}ا${r3}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form VIII Masdar: افتعال (e.g. اعتراف -> اعترف, ع ر ف)
  if (w.startsWith('ا') && w.length === 6 && w[2] === 'ت' && w[4] === 'ا') {
    const r1 = w[1];
    const r2 = w[3];
    const r3 = w[5];
    const mazi = `ا${r1}ت${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ي${r1}ت${r2}${r3} / ${w}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form VIII Muzari: يفتعل / تفتعل (e.g. يعترف -> اعترف)
  if (/^[يتن]/.test(w) && w.length === 5 && w[2] === 'ت') {
    const r1 = w[1];
    const r2 = w[3];
    const r3 = w[4];
    const mazi = `ا${r1}ت${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ي${r1}ت${r2}${r3} / ا${r1}ت${r2}ا${r3}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form III Masdar: مفاعلة (e.g. مناقشة -> ناقش, ن ق ش)
  if (w.startsWith('م') && w.length === 6 && w[2] === 'ا' && w[5] === 'ه') {
    const r1 = w[1];
    const r2 = w[3];
    const r3 = w[4];
    const mazi = `${r1}ا${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ي${mazi} / ${w.replace(/ه$/, 'ة')}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form III Muzari: يفاعل / تفاعل (e.g. يناقش -> ناقش)
  if (/^[يتن]/.test(w) && w.length === 5 && w[2] === 'ا') {
    const r1 = w[1];
    const r2 = w[3];
    const r3 = w[4];
    const mazi = `${r1}ا${r2}${r3}`;
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ي${mazi} / م${r1}ا${r2}${r3}ة`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Form VI Muzari: يتفاعل (e.g. يتفادى / يتراجع -> تفادى / تراجع)
  if (/^[يتن]ت/.test(w) && w.length === 6 && w[3] === 'ا') {
    const mazi = w.slice(1);
    const r1 = mazi[1];
    const r2 = mazi[3];
    const r3 = mazi[4];
    return {
      canonicalWord: `${mazi}${suffixPrep}`,
      root: `${r1} ${r2} ${r3}`,
      forms: `${mazi} / ي${mazi}`,
      preposition: explicitPrep,
      prepositionUsages: [],
      typeTags: explicitPrep ? ['Fiil', 'Harf-i Cerli Fiil'] : ['Fiil'],
      domainTags: [],
    };
  }

  // Uncertain offline: NEVER force wrong tags or bad guesses — leave empty!
  return {
    canonicalWord: trimmed,
    root: '',
    forms: '',
    preposition: explicitPrep,
    prepositionUsages: [],
    typeTags: explicitPrep ? ['Harf-i Cerli Fiil'] : [],
    domainTags: [],
  };
}

/**
 * Generates Arabic surface & morphological variants across verb forms I-X and nouns
 * so any future Arabic word matches its real conjugated occurrences in newspaper bodies,
 * while strictly preventing unrelated sentences from passing.
 */
function buildArabicMatchVariants(word = '', forms = ''): {
  exactNormalized: string[];
  queryTerms: string[];
  multiWordTokens: string[];
} {
  const coreNorm = getCoreNormalized(word);
  const coreSurface = stripDiacriticsKeepAlef(word);
  const exactNormSet = new Set<string>();
  const queryTermSet = new Set<string>();

  if (coreNorm.length >= 2) exactNormSet.add(coreNorm);
  if (coreSurface.length >= 2) queryTermSet.add(coreSurface);

  // Explicit conjugated forms if known (e.g., "أدلى / يدلي / إدلاء")
  if (forms) {
    const cleanedForms = forms.replace(/\(.*?\)/g, ' ');
    for (const piece of cleanedForms.split(/[/،,\-|]+/)) {
      const surface = stripDiacriticsKeepAlef(piece);
      const norm = getCoreNormalized(piece);
      if (norm.length >= 3 && !norm.includes(' ')) {
        exactNormSet.add(norm);
        if (surface.length >= 3) queryTermSet.add(surface);
      }
    }
  }

  const tokens = coreNorm.split(/\s+/).filter(Boolean);
  const multiWordTokens =
    tokens.length >= 2
      ? tokens.filter((t) => t.length >= 2 && !ARABIC_STOPWORDS.has(t))
      : [];

  // Single-word Arabic morphological coverage (Forms I-X + nouns)
  if (tokens.length === 1 && coreNorm.length >= 3) {
    const w = coreNorm;

    if (w.startsWith('ال') && w.length >= 5) {
      exactNormSet.add(w.slice(2));
      queryTermSet.add(coreSurface.replace(/^ال/, ''));
    }

    if (w.startsWith('است') && w.length >= 6) {
      const tail = w.slice(1);
      exactNormSet.add(`ي${tail}`);
      exactNormSet.add(`ت${tail}`);
      exactNormSet.add(`ن${tail}`);
      exactNormSet.add(`م${tail}`);
      queryTermSet.add(`ي${coreSurface.slice(1)}`);
    } else if (w.startsWith('ا') && w.length >= 5) {
      const tail = w.slice(1);
      exactNormSet.add(`ي${tail}`);
      exactNormSet.add(`ت${tail}`);
      exactNormSet.add(`ن${tail}`);
      exactNormSet.add(`م${tail}`);
      queryTermSet.add(`ي${coreSurface.slice(1)}`);
    } else if (w.startsWith('ا') && w.length === 4) {
      const stem = w.slice(1);
      exactNormSet.add(`ي${stem}`);
      exactNormSet.add(`ت${stem}`);
      exactNormSet.add(`ن${stem}`);
      queryTermSet.add(`ي${stem}`);
      if (w.endsWith('ي')) {
        exactNormSet.add(`${w.slice(0, -1)}ت`);
        exactNormSet.add(`${w.slice(0, -1)}اء`);
      }
    } else if (w.startsWith('ت') && w.length >= 4) {
      exactNormSet.add(`ي${w}`);
      exactNormSet.add(`ت${w}`);
      exactNormSet.add(`ن${w}`);
      queryTermSet.add(`ي${coreSurface}`);
    } else if (w.length === 4 && w[1] === 'ا') {
      exactNormSet.add(`ي${w}`);
      exactNormSet.add(`ت${w}`);
      exactNormSet.add(`ن${w}`);
      exactNormSet.add(`م${w}ه`);
      queryTermSet.add(`ي${coreSurface}`);
    } else if (w.length === 3) {
      exactNormSet.add(`ي${w}`);
      exactNormSet.add(`ت${w}`);
      exactNormSet.add(`ن${w}`);
      exactNormSet.add(`${w}ت`);
      exactNormSet.add(`${w}وا`);
      queryTermSet.add(`ي${coreSurface}`);
    }

    if (w.endsWith('ي') && w.length >= 4) {
      const baseNoY = w.slice(0, -1);
      exactNormSet.add(`${baseNoY}ت`);
      exactNormSet.add(`${baseNoY}ا`);
      exactNormSet.add(`${baseNoY}يا`);
    }

    if (w.endsWith('ه') && w.length >= 4) {
      exactNormSet.add(`${w.slice(0, -1)}ت`);
    }
  }

  return {
    exactNormalized: Array.from(exactNormSet),
    queryTerms: Array.from(queryTermSet).slice(0, 4),
    multiWordTokens,
  };
}

function stripArabicPronounSuffix(token: string): string {
  // Strip common attached possessive/object pronouns on tokens >= 4 chars
  // so جهودك matches جهودكم / جهوده, رأسه matches رأسك, خطاك matches خطاكم
  if (token.length >= 5) {
    return token.replace(/(كما|كم|كن|هم|هن|ها|نا)$/, '').replace(/(ك|ه|ي)$/, '');
  }
  if (token.length === 4) {
    return token.replace(/(ك|ه|ي)$/, '');
  }
  return token;
}

function sentenceContainsTargetWord(
  sentence = '',
  word = '',
  forms = '',
  relaxedMultiWord = false
): boolean {
  const normSentence = stripHarakat(sentence);
  if (!normSentence || normSentence.length < 12) return false;

  const { exactNormalized, multiWordTokens } = buildArabicMatchVariants(word, forms);

  for (const variant of exactNormalized) {
    if (variant.length < 2) continue;
    const escaped = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(
      `(?:^|[\\s«»"'،,:;()\\-]|(?:^|\\s)(?:و|ف|ب|ل|ك|س|ال|وال|فال|بال|لل))${escaped}`,
      'u'
    );
    if (regex.test(normSentence)) {
      return true;
    }
  }

  if (multiWordTokens.length >= 2) {
    const matchedCount = multiWordTokens.filter((tok) => {
      let cleanTok = tok.startsWith('ال') && tok.length >= 5 ? tok.slice(2) : tok;
      cleanTok = stripArabicPronounSuffix(cleanTok);
      return cleanTok.length >= 2 && normSentence.includes(cleanTok);
    }).length;
    const threshold = relaxedMultiWord
      ? Math.max(2, Math.ceil(multiWordTokens.length * 0.6))
      : multiWordTokens.length;
    if (matchedCount >= threshold) {
      return true;
    }
  }

  return false;
}

function decodeHtmlEntities(str = ''): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatDateTR(dateStr?: string): string {
  try {
    const d = dateStr ? new Date(dateStr) : new Date();
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}.${mm}.${yyyy}`;
  } catch {
    return '';
  }
}

function resolvePublicationName(urlStr: string, fallbackSource = ''): string {
  try {
    const host = new URL(urlStr).hostname.replace(/^www\./, '').toLowerCase();
    for (const [domain, label] of Object.entries(DOMAIN_DISPLAY_NAMES)) {
      if (host === domain || host.endsWith(`.${domain}`)) {
        return label;
      }
    }
    return fallbackSource || host;
  } catch {
    return fallbackSource || 'Arap Basını';
  }
}

function inferDomainFromArabicText(text: string): string {
  const plain = stripHarakat(text);
  if (/(اقتصاد|تضخم|بورصه|استثمار|سوق|بنك|اسعار|ماليه|نفط|تجاره|دولار)/.test(plain)) return 'Ekonomi';
  if (/(محكمه|قانون|قضاء|تشريع|دستور|حكم|نيابه|محامي|جريمه|عقوبه)/.test(plain)) return 'Hukuk';
  if (/(وزير|حكومه|برلمان|انتخابات|رئيس|دبلوماس|سفاره|معاهده|مجلس الامن|سياس)/.test(plain)) return 'Siyaset';
  if (/(روايه|شعر|ادب|ثقافه|مسرح|كتاب|كاتب|سينما|فنون|مهرجان)/.test(plain)) return 'Edebiyat';
  if (/(دراسه|جامعه|بحث علمي|اكاديم|علماء|مختبر|نظريه|اطروحه)/.test(plain)) return 'Akademik';
  return 'Basın';
}

interface PressResult {
  sentence: string;
  source: string;
  category: string;
  date: string;
  url: string;
  note: string;
  fromBody?: boolean;
}

function extractBestBodySentenceFromHtml(
  html: string,
  word: string,
  forms = '',
  typeTags: string[] = []
): string | null {
  const cleanedHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ');

  const paragraphs: string[] = [];
  const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = pRegex.exec(cleanedHtml)) !== null) {
    const text = decodeHtmlEntities(m[1]);
    const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
    if (arabicChars < 25 || text.length < 35) continue;
    if (/(جميع الحقوق محفوظة|ملفات تعريف الارتباط|سياسة الخصوصية|اشترك في النشرة)/.test(text)) continue;
    paragraphs.push(text);
  }

  for (const para of paragraphs) {
    if (!verifySentenceForEntry(para, word, forms, typeTags)) continue;

    const rawSentences = para
      .split(/(?<=[.؟!])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 25);

    for (const sent of rawSentences) {
      if (sent.length <= 290 && verifySentenceForEntry(sent, word, forms, typeTags)) {
        return sent;
      }
    }

    if (para.length <= 320) {
      return para;
    }
    const clauses = para.split(/(?<=،)\s+/);
    const hitIdx = clauses.findIndex((cl) => verifySentenceForEntry(cl, word, forms, typeTags));
    if (hitIdx !== -1) {
      const start = Math.max(0, hitIdx - 1);
      let slice = clauses.slice(start, Math.min(clauses.length, hitIdx + 3)).join(' ').trim();
      if (slice.length > 280) slice = slice.slice(0, 277).trim() + '...';
      if (verifySentenceForEntry(slice, word, forms, typeTags)) {
        return slice;
      }
    }
  }

  return null;
}

function decodeBingDirectUrl(rawLink: string): string {
  try {
    const cleanLink = rawLink.replace(/&amp;/g, '&').trim();
    const u = new URL(cleanLink);
    const direct = u.searchParams.get('url');
    return direct && direct.startsWith('http') ? direct : cleanLink;
  } catch {
    return rawLink;
  }
}

interface CandidateArticle {
  title: string;
  desc: string;
  url: string;
  source: string;
  date: string;
}

async function searchBingArabicNews(query: string): Promise<CandidateArticle[]> {
  const rssUrl = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&setlang=ar`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const resp = await fetch(rssUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!resp.ok) return [];
    const xml = await resp.text();
    const results: CandidateArticle[] = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/g;
    let m: RegExpExecArray | null;
    while ((m = itemRegex.exec(xml)) !== null && results.length < 8) {
      const block = m[1];
      const title = decodeHtmlEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
      const desc = decodeHtmlEntities((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '');
      const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
      const rawDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
      const rawSource = decodeHtmlEntities(
        (block.match(/<News:Source>([\s\S]*?)<\/News:Source>/) ||
          block.match(/<source[^>]*>([\s\S]*?)<\/source>/) ||
          [])[1] || ''
      );
      const url = decodeBingDirectUrl(rawLink);
      if (!url || !url.startsWith('http')) continue;
      results.push({
        title,
        desc,
        url,
        source: resolvePublicationName(url, rawSource),
        date: formatDateTR(rawDate),
      });
    }
    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchSingleArticleBodySentence(
  article: CandidateArticle,
  word: string,
  forms: string,
  typeTags: string[] = []
): Promise<PressResult | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(article.url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'ar,en;q=0.5',
      },
    });
    if (resp.ok) {
      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        const html = await resp.text();
        const bodySentence = extractBestBodySentenceFromHtml(html, word, forms, typeTags);
        if (bodySentence) {
          return {
            sentence: bodySentence,
            source: article.source,
            category: inferDomainFromArabicText(bodySentence),
            date: article.date,
            url: article.url,
            note: `Haber gövdesinden otomatik çekildi (${article.source}).`,
            fromBody: true,
          };
        }
      }
    }
  } catch {
    // Fall through to snippet check below
  } finally {
    clearTimeout(timeout);
  }

  if (article.desc && verifySentenceForEntry(article.desc, word, forms, typeTags)) {
    return {
      sentence: article.desc,
      source: article.source,
      category: inferDomainFromArabicText(article.desc),
      date: article.date,
      url: article.url,
      note: `Haber özet metninden otomatik çekildi (${article.source}).`,
      fromBody: true,
    };
  }

  if (article.title && verifySentenceForEntry(article.title, word, forms, typeTags)) {
    return {
      sentence: article.title,
      source: article.source,
      category: inferDomainFromArabicText(article.title),
      date: article.date,
      url: article.url,
      note: `Haber başlığından otomatik çekildi (${article.source}).`,
      fromBody: false,
    };
  }

  return null;
}

async function fetchLiveArabicPressBodyContexts(
  word: string,
  preferredDomains: string[],
  forms = '',
  typeTags: string[] = []
): Promise<PressResult[]> {
  const { queries } = buildStrictPressQueries(word, forms, typeTags);
  if (queries.length === 0) return [];

  const cleanDomains = preferredDomains
    .filter((d) => d && !d.includes('youglish') && !d.includes('reverso'))
    .slice(0, 6);

  const siteFilter = cleanDomains.map((d) => `site:${d}`).join(' OR ');
  const termExpr = queries
    .slice(0, 3)
    .map((q) => (q.startsWith('"') ? q : `"${q}"`))
    .join(' OR ');

  let candidates = await searchBingArabicNews(
    siteFilter ? `(${termExpr}) (${siteFilter})` : `(${termExpr})`
  );

  if (candidates.length < 4) {
    const broader = await searchBingArabicNews(`(${termExpr})`);
    const seenUrls = new Set(candidates.map((c) => c.url));
    for (const item of broader) {
      if (!seenUrls.has(item.url)) {
        candidates.push(item);
        seenUrls.add(item.url);
      }
    }
  }

  const batch = candidates.slice(0, 6);
  const settled = await Promise.all(
    batch.map((art) => fetchSingleArticleBodySentence(art, word, forms, typeTags))
  );

  const verified: PressResult[] = [];
  const seenKeys = new Set<string>();

  const sorted = settled
    .filter((r): r is PressResult => Boolean(r))
    .sort((a, b) => Number(Boolean(b.fromBody)) - Number(Boolean(a.fromBody)));

  for (const item of sorted) {
    const key = stripHarakat(item.sentence).slice(0, 42);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    verified.push({
      sentence: item.sentence,
      source: item.source,
      category: item.category,
      date: item.date,
      url: item.url,
      note: item.note,
    });
    if (verified.length >= 3) break;
  }

  return verified;
}

function tryParseJsonCandidate(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  try {
    const obj = JSON.parse(cleaned);
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
  } catch {
    try {
      // Repair common LLM JSON hiccups (trailing commas before } or ])
      const repaired = cleaned.replace(/,\s*([}\]])/g, '$1');
      const obj = JSON.parse(repaired);
      return obj && typeof obj === 'object' && !Array.isArray(obj) ? (obj as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
}

function extractJsonBlock(text: string): Record<string, unknown> | null {
  const fencedMatches = Array.from(text.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi));
  for (let i = fencedMatches.length - 1; i >= 0; i--) {
    const block = fencedMatches[i][1].trim();
    const s = block.indexOf('{');
    const e = block.lastIndexOf('}');
    if (s !== -1 && e > s) {
      const parsed = tryParseJsonCandidate(block.slice(s, e + 1));
      if (parsed) return parsed;
    }
  }

  const trimmed = text.trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start !== -1 && end > start) {
    const parsed = tryParseJsonCandidate(trimmed.slice(start, end + 1));
    if (parsed) return parsed;
  }

  // Fallback: scan from the last '}' backwards for a valid balanced JSON object
  if (end !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = end; i >= 0; i--) {
      const ch = trimmed[i];
      if (inString) {
        if (ch === '"' && !escaped) inString = false;
        escaped = ch === '\\' ? !escaped : false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        escaped = false;
      } else if (ch === '}') {
        depth++;
      } else if (ch === '{') {
        depth--;
        if (depth === 0) {
          const parsed = tryParseJsonCandidate(trimmed.slice(i, end + 1));
          if (parsed) return parsed;
          break;
        }
      }
    }
  }
  return null;
}

function extractResponseTextFromCandidate(candidate: any): string {
  const parts: Array<{ thought?: boolean; text?: string }> = Array.isArray(candidate?.content?.parts)
    ? candidate.content.parts
    : [];
  const nonThought = parts
    .filter((p) => !p?.thought && typeof p?.text === 'string')
    .map((p) => p.text || '')
    .join('\n')
    .trim();
  if (nonThought) return nonThought;
  return parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text || '')
    .join('\n')
    .trim();
}

const FALLBACK_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
] as const;

const DISCOVERY_TTL_MS = 24 * 60 * 60 * 1000;
const discoveredModelsCache = new Map<string, { models: string[]; expiresAt: number }>();
const keyProviderCache = new Map<string, 'aistudio' | 'vertex'>();
const keyWorkingModelCache = new Map<string, string>();

function isRetiredOrUnsupportedFlashModel(modelName: string): boolean {
  const m = modelName.toLowerCase();
  if (/^gemini-(?:1\.|2\.0)(?:-|$)/.test(m)) return true;
  if (/audio|tts|image|vision|live|embedding|thinking-exp|computer-use|robotics|customtools/i.test(m)) {
    return true;
  }
  return false;
}

function compareFlashModels(a: string, b: string): number {
  const parse = (name: string) => {
    const m = name.toLowerCase().match(/^gemini-(\d+)(?:\.(\d+))?/);
    const major = m ? Number(m[1]) : 0;
    const minor = m && m[2] !== undefined ? Number(m[2]) : 0;
    const isLite = /lite/i.test(name) ? 1 : 0;
    const isPreview = /preview|exp|-\d{2}-\d{2}|-\d{3}$/i.test(name) ? 1 : 0;
    const isRollingLatest = /latest$/i.test(name) ? 1 : 0;
    return { major, minor, isLite, isPreview, isRollingLatest };
  };
  const pa = parse(a);
  const pb = parse(b);
  // Stable GA models ALWAYS beat preview/exp models for speed & reliable free-tier quotas
  if (pa.isPreview !== pb.isPreview) return pa.isPreview - pb.isPreview;
  if (pa.isRollingLatest !== pb.isRollingLatest) return pa.isRollingLatest - pb.isRollingLatest;
  if (pb.major !== pa.major) return pb.major - pa.major;
  if (pb.minor !== pa.minor) return pb.minor - pa.minor;
  if (pa.isLite !== pb.isLite) return pa.isLite - pb.isLite;
  return b.localeCompare(a);
}

function getProviderOrderForKey(apiKey: string): Array<'aistudio' | 'vertex'> {
  const cleanKey = apiKey.trim();
  const cached = keyProviderCache.get(cleanKey.slice(-12));
  if (cached) {
    return cached === 'aistudio' ? ['aistudio', 'vertex'] : ['vertex', 'aistudio'];
  }
  // Always try Google AI Studio (generativelanguage.googleapis.com) first —
  // Google AI Studio now issues both AIza... and AQ.... keys!
  // If an AQ. key belongs to Vertex AI Express, automatically try aiplatform.googleapis.com next.
  return cleanKey.startsWith('AQ.') ? ['aistudio', 'vertex'] : ['aistudio'];
}

function buildGeminiRequestForProvider(
  apiKey: string,
  modelId: string,
  provider: 'aistudio' | 'vertex'
): { url: string; headers: Record<string, string> } {
  const cleanKey = apiKey.trim();
  if (provider === 'vertex') {
    return {
      url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${modelId}:generateContent`,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cleanKey,
      },
    };
  }
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': cleanKey,
    },
  };
}

async function discoverLiveFlashModels(
  apiKey: string,
  preferred?: string,
  forceRefresh = false
): Promise<string[]> {
  const cleanKey = apiKey.trim();
  const keyHash = cleanKey.slice(-12);
  const lastWorking = keyWorkingModelCache.get(keyHash);
  const cleanPreferred =
    preferred && preferred.trim() && !isRetiredOrUnsupportedFlashModel(preferred.trim())
      ? preferred.trim()
      : '';

  const buildOrdered = (discovered: string[]): string[] => {
    const ordered: string[] = [];
    if (lastWorking && discovered.includes(lastWorking)) ordered.push(lastWorking);
    if (cleanPreferred && discovered.includes(cleanPreferred) && !ordered.includes(cleanPreferred)) {
      ordered.push(cleanPreferred);
    }
    for (const m of discovered) {
      if (!ordered.includes(m)) ordered.push(m);
    }
    return ordered.slice(0, 4);
  };

  const fallbackChain = Array.from(
    new Set(
      [
        lastWorking && !isRetiredOrUnsupportedFlashModel(lastWorking) ? lastWorking : '',
        cleanPreferred,
        ...FALLBACK_GEMINI_MODELS,
      ].filter(Boolean)
    )
  );

  const cached = !forceRefresh ? discoveredModelsCache.get(keyHash) : undefined;
  if (cached && Date.now() < cached.expiresAt && cached.models.length > 0) {
    return buildOrdered(cached.models);
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4000);
  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': cleanKey },
      signal: ctrl.signal,
    });
    if (!resp.ok) return fallbackChain;
    const json = await resp.json();
    const liveFlashModels: string[] = (Array.isArray(json?.models) ? json.models : [])
      .filter(
        (m: any) =>
          typeof m?.name === 'string' &&
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent')
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''))
      .filter((name: string) => /^gemini-.*flash/i.test(name) && !isRetiredOrUnsupportedFlashModel(name))
      .sort(compareFlashModels);

    const uniqueDiscovered = Array.from(new Set(liveFlashModels));
    if (uniqueDiscovered.length > 0) {
      discoveredModelsCache.set(keyHash, {
        models: uniqueDiscovered,
        expiresAt: Date.now() + DISCOVERY_TTL_MS,
      });
      return buildOrdered(uniqueDiscovered);
    }
  } catch {
    // ignore discovery network/timeout failure and use safe fallbacks
  } finally {
    clearTimeout(timer);
  }
  return fallbackChain;
}

async function callGeminiEnrich(params: {
  apiKey: string;
  model?: string;
  word: string;
  meaning?: string;
  forms?: string;
  typeTags?: string[];
  domains: string[];
  onlyContexts?: boolean;
  reanalyze?: boolean;
  uiLang?: 'tr' | 'en' | 'ar';
  preFetchedContexts: PressResult[];
}) {
  const {
    apiKey,
    model,
    word,
    meaning,
    forms,
    typeTags: inputTypeTags = [],
    domains,
    reanalyze = false,
    uiLang = 'tr',
    preFetchedContexts,
  } = params;
  const classification = classifyArabicEntry(word, inputTypeTags);
  const entryKind = classification.kind;
  const needSearchGrounding = entryKind !== 'dua' && preFetchedContexts.length < 2;
  const preferredDomains = domains
    .filter((d) => d && !d.includes('youglish') && !d.includes('reverso'))
    .slice(0, 8);

  const prompt = buildUnifiedLexiconPrompt({
    word,
    meaning,
    forms: entryKind === 'single' && !reanalyze ? forms : '',
    classification,
    preferredDomains,
    preFetchedContexts,
    allowedTypeTags: TYPE_TAGS,
    allowWebSearch: needSearchGrounding,
    reanalyze,
    uiLang,
  });

  // Discover live Flash models ONCE per 24h (0ms cached on repeat clicks — automatically picks up gemini-3.8-flash, gemini-2.5-flash, etc.)
  const keyHash = apiKey.trim().slice(-12);
  let modelsToTry = await discoverLiveFlashModels(apiKey, model);
  const providersToTry = getProviderOrderForKey(apiKey);
  let data: any = null;
  let parsed: Record<string, unknown> | null = null;
  let usedSearchGrounding = false;
  const recordedErrors: Array<{ priority: number; message: string }> = [];
  const deadModels = new Set<string>();
  const deadProviders = new Set<'aistudio' | 'vertex'>();

  const recordError = (priority: number, message: string) => {
    if (!recordedErrors.some((e) => e.message === message)) {
      recordedErrors.push({ priority, message });
    }
  };

  const sendGeminiCall = async (
    provider: 'aistudio' | 'vertex',
    modelId: string,
    withSearchTool: boolean,
    promptText: string,
    disableThinkingConfig = false
  ) => {
    const reqInfo = buildGeminiRequestForProvider(apiKey, modelId, provider);
    const generationConfig: Record<string, unknown> = {
      temperature: 0.15,
      maxOutputTokens: 4096,
    };
    if (!disableThinkingConfig) {
      if (/^gemini-2\.5-flash(?!-lite)/i.test(modelId)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      } else if (/^gemini-[3-9]/i.test(modelId)) {
        generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
      }
    }
    if (!withSearchTool) {
      generationConfig.responseMimeType = 'application/json';
    }
    const bodyPayload: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig,
    };
    if (withSearchTool) {
      bodyPayload.tools = [{ google_search: {} }];
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), withSearchTool ? 25000 : 16000);
    try {
      return await fetch(reqInfo.url, {
        method: 'POST',
        headers: reqInfo.headers,
        body: JSON.stringify(bodyPayload),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  const runPass = async (withSearchTool: boolean, promptText: string) => {
    let sawRateLimit = false;
    outerLoop: for (const provider of providersToTry) {
      if (deadProviders.has(provider)) continue;
      if (provider === 'vertex' && sawRateLimit) break;
      const pName = provider === 'vertex' ? 'Vertex AI' : 'Google AI Studio';

      for (const modelId of modelsToTry) {
        if (deadModels.has(`${provider}:${modelId}`)) continue;
        let resp: Response;
        try {
          resp = await sendGeminiCall(provider, modelId, withSearchTool, promptText, false);
        } catch (err: any) {
          recordError(3, `${pName}/${modelId}: ${err?.name === 'AbortError' ? 'zaman aşımı' : 'ağ hatası'}`);
          continue;
        }

        if (resp.status === 400) {
          const checkTxt = await resp.text();
          if (/thinking/i.test(checkTxt)) {
            try {
              resp = await sendGeminiCall(provider, modelId, withSearchTool, promptText, true);
            } catch (err: any) {
              recordError(3, `${pName}/${modelId}: ${err?.name === 'AbortError' ? 'zaman aşımı' : 'ağ hatası'}`);
              continue;
            }
          } else {
            let gMsg = '';
            try {
              gMsg = String(JSON.parse(checkTxt)?.error?.message || '').trim();
            } catch {
              gMsg = checkTxt.slice(0, 160);
            }
            if (checkTxt.includes('API_KEY_INVALID') || /api key/i.test(gMsg)) {
              deadProviders.add(provider);
              recordError(1, `${pName} (400): ${gMsg || 'API anahtarı geçersiz.'}`);
              continue outerLoop;
            }
            recordError(3, `${pName}/${modelId} (400): ${gMsg}`);
            continue;
          }
        }

        if (resp.ok) {
          const jsonResp = await resp.json();
          const cand = jsonResp?.candidates?.[0];
          const rawText = extractResponseTextFromCandidate(cand);
          const maybeParsed = extractJsonBlock(rawText);
          if (maybeParsed) {
            keyProviderCache.set(keyHash, provider);
            keyWorkingModelCache.set(keyHash, modelId);
            data = jsonResp;
            parsed = maybeParsed;
            usedSearchGrounding = withSearchTool;
            return true;
          }
          const finishReason = cand?.finishReason ? ` (${cand.finishReason})` : '';
          recordError(3, `${pName}/${modelId}: geçersiz JSON döndürdü${finishReason}.`);
          continue;
        }

        const errText = await resp.text();
        let gMsg = '';
        try {
          gMsg = String(JSON.parse(errText)?.error?.message || '').trim();
        } catch {
          gMsg = errText.slice(0, 160);
        }
        if (resp.status === 400 && (errText.includes('API_KEY_INVALID') || /api key/i.test(gMsg))) {
          deadProviders.add(provider);
          recordError(1, `${pName} (400): ${gMsg || 'API anahtarı geçersiz.'}`);
          continue outerLoop;
        }
        if (resp.status === 401 || resp.status === 403) {
          deadProviders.add(provider);
          recordError(1, `${pName} (${resp.status}): ${gMsg || 'Yetkilendirme hatası.'}`);
          continue outerLoop;
        }
        if (resp.status === 429) {
          sawRateLimit = true;
          recordError(2, `${pName}/${modelId} (429): Dakikalık/günlük ücretsiz hız sınırı dolu; 15–30 sn bekleyip tekrar deneyin.`);
          continue;
        }
        if (resp.status === 404) {
          deadModels.add(`${provider}:${modelId}`);
          if (keyWorkingModelCache.get(keyHash) === modelId) {
            keyWorkingModelCache.delete(keyHash);
          }
          recordError(4, `${pName}/${modelId} (404): ${gMsg || 'Model bulunamadı.'}`);
          continue;
        }
        recordError(3, `${pName}/${modelId} (${resp.status}): ${gMsg}`);
      }
    }
    return false;
  };

  // PASS 1: Try Google Search Grounding across ALL live Flash models FIRST (fast, real Arabic media!)
  if (needSearchGrounding) {
    await runPass(true, prompt);
    // If every cached model returned 404 (e.g., Google rotated models), force-refresh discovery once
    if (!parsed && deadModels.size >= modelsToTry.length && deadProviders.size < providersToTry.length) {
      const refreshed = await discoverLiveFlashModels(apiKey, undefined, true);
      const brandNew = refreshed.filter((m) => !modelsToTry.includes(m));
      if (brandNew.length > 0) {
        modelsToTry = brandNew;
        await runPass(true, prompt);
      }
    }
  }
  // PASS 2: Only if Dua OR search grounding failed across all live Flash models -> 1 fast searchless call
  if (!parsed && deadProviders.size < providersToTry.length) {
    const noSearchPrompt =
      entryKind === 'dua'
        ? prompt
        : `${prompt}\n\nÖNEMLİ EK KURAL: Şu an canlı web araması kapalıdır. ASLA uydurma haber linki veya gazete ana sayfası URL'si yazma! Tüm örneklerde "url": "" bırak; edebi/kitap/Fusha örnekler üretip "source" alanına "Edebiyat Kitabı", "Hikâye / Hitabet", "İktisat Kitabı", "Hukuk Kitabı" veya "Fusha Kullanım" yaz.`;
    await runPass(false, noSearchPrompt);
  }

  if (!data || !parsed) {
    recordedErrors.sort((a, b) => a.priority - b.priority);
    const summary = recordedErrors.slice(0, 2).map((e) => e.message).join(' | ');
    console.warn(`[Kelimat AI] Failed for "${word}" | models=[${modelsToTry.join(', ')}] | ${summary}`);
    throw new Error(summary || `Modeller yanıt vermedi (${modelsToTry.join(', ')})`);
  }
  const candidate = data?.candidates?.[0];

  const resolveTitleToPubName = (titleOrHost: string): string => {
    const clean = titleOrHost.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    for (const [domain, label] of Object.entries(DOMAIN_DISPLAY_NAMES)) {
      if (clean === domain || clean.endsWith(`.${domain}`)) return label;
    }
    return '';
  };

  const groundingChunks: Array<{ uri: string; title: string; label: string }> = usedSearchGrounding
    ? (candidate?.groundingMetadata?.groundingChunks || [])
        .map((ch: any) => {
          const uri = typeof ch?.web?.uri === 'string' ? ch.web.uri.trim() : '';
          const title = typeof ch?.web?.title === 'string' ? ch.web.title.trim() : '';
          const label = resolveTitleToPubName(title) || resolvePublicationName(uri, title);
          return { uri, title, label };
        })
        .filter((ch: { uri: string }) => ch.uri.startsWith('http'))
    : [];

  let canonicalWord =
    typeof parsed.canonicalWord === 'string' && parsed.canonicalWord.trim()
      ? parsed.canonicalWord.trim()
      : typeof parsed.vocalizedWord === 'string'
      ? parsed.vocalizedWord.trim()
      : '';

  // NEVER allow Gemini to collapse a multi-word Mesel / Kalıp / Tabir / Dua down to a single bare verb!
  if (classification.isMultiWord && canonicalWord.split(/\s+/).filter(Boolean).length < 2) {
    canonicalWord = word;
  }

  const parsedForms =
    entryKind === 'single' ? String((parsed.morphology as any)?.forms || '').trim() : '';
  const resolvedForms =
    entryKind === 'single'
      ? [forms, word, canonicalWord, parsedForms].filter(Boolean).join(' / ')
      : '';

  const rawContexts = Array.isArray(parsed.contexts) ? parsed.contexts : [];
  let matchedRawContexts = rawContexts.filter(
    (c: any) =>
      c &&
      typeof c.sentence === 'string' &&
      c.sentence.trim().length > 10 &&
      (verifySentenceForEntry(c.sentence, canonicalWord || word, resolvedForms, inputTypeTags) ||
        verifySentenceForEntry(c.sentence, word, resolvedForms, inputTypeTags))
  );

  // If verifier filtered out every grounded/classical sentence due to morphological variation, keep Arabic sentences
  if (matchedRawContexts.length === 0 && rawContexts.length > 0) {
    matchedRawContexts = rawContexts.filter(
      (c: any) =>
        c &&
        typeof c.sentence === 'string' &&
        (c.sentence.match(/[\u0600-\u06FF]/g) || []).length >= 10
    );
  }

  const isDeepArticleUrl = (raw: string): boolean => {
    try {
      const u = new URL(raw);
      if (u.hostname === 'vertexaisearch.cloud.google.com') {
        return u.pathname.includes('grounding-api-redirect');
      }
      const clean = u.pathname.replace(/\/+$/, '');
      return clean.length >= 10;
    } catch {
      return false;
    }
  };
  const verifiedGroundingChunks = groundingChunks.filter((ch) => isDeepArticleUrl(ch.uri));
  const usedChunkIdx = new Set<number>();

  const contexts: PressResult[] = matchedRawContexts.map((c: any) => {
    const rawUrl = typeof c.url === 'string' ? c.url.trim() : '';
    let src = String(c.source || '').replace(/\s*\(YZ\)\s*/g, '').trim();
    const looksLikeBookOrAi = /(Fusha|Kitab|Edebiyat|Hikâye|Hikaye|Hitabet|İktisat|Hukuk|Roman|Eser|Diyalog|Book|Literature)/i.test(
      src
    );

    let matchedChunk: { uri: string; title: string; label: string } | undefined;
    if (usedSearchGrounding && !looksLikeBookOrAi && verifiedGroundingChunks.length > 0) {
      const srcLower = src.toLowerCase();
      let pickIdx = verifiedGroundingChunks.findIndex(
        (ch, i) =>
          !usedChunkIdx.has(i) &&
          srcLower &&
          (ch.title.toLowerCase().includes(srcLower) ||
            ch.label.toLowerCase().includes(srcLower) ||
            srcLower.includes(ch.label.toLowerCase()))
      );
      if (pickIdx === -1) {
        pickIdx = verifiedGroundingChunks.findIndex((_, i) => !usedChunkIdx.has(i));
      }
      if (pickIdx !== -1) {
        usedChunkIdx.add(pickIdx);
        matchedChunk = verifiedGroundingChunks[pickIdx];
      }
    }

    const verifiedUrl =
      matchedChunk?.uri ||
      (usedSearchGrounding && isDeepArticleUrl(rawUrl) ? rawUrl : '');

    if (matchedChunk && (!src || looksLikeBookOrAi)) {
      src = matchedChunk.label || matchedChunk.title;
    } else if (!verifiedUrl && (!src || !looksLikeBookOrAi)) {
      src = entryKind === 'dua' ? 'Fusha Diyalog' : 'Fusha Kullanım';
    }

    return {
      sentence: String(c.sentence).trim(),
      source: src || (verifiedUrl ? resolvePublicationName(verifiedUrl) : 'Fusha Kullanım'),
      category: DOMAIN_TAGS.includes(c.category) ? c.category : inferDomainFromArabicText(c.sentence),
      date: String(c.date || formatDateTR()).trim(),
      url: verifiedUrl,
      note: String(c.note || '').trim(),
    };
  });

  let typeTags = Array.isArray(parsed.typeTags)
    ? Array.from(
        new Set(
          parsed.typeTags.filter(
            (t: unknown): t is string => typeof t === 'string' && TYPE_TAGS.includes(t)
          )
        )
      )
    : [];
  const rawFormsOut = String((parsed.morphology as any)?.forms || '').trim();
  // Hard grammatical safeguard: a definite "الـ..." word is NEVER a verb!
  if (classification.isDefiniteNoun) {
    typeTags = typeTags.filter((t) => t !== 'Fiil' && t !== 'Harf-i Cerli Fiil');
    if (typeTags.length === 0) typeTags = ['İsim'];
  }
  // Resolve contradictory Fiil + İsim tags on single words based on actual morphology forms
  if (entryKind === 'single' && typeTags.includes('Fiil') && typeTags.includes('İsim')) {
    const looksLikeNounForms = /ج\./.test(rawFormsOut);
    typeTags = looksLikeNounForms
      ? typeTags.filter((t) => t !== 'Fiil' && t !== 'Harf-i Cerli Fiil')
      : typeTags.filter((t) => t !== 'İsim');
  }
  const isNounOrAdjOnly =
    entryKind === 'single' &&
    !typeTags.includes('Fiil') &&
    (typeTags.includes('İsim') || typeTags.includes('Sıfat') || typeTags.includes('Zarf'));
  if (isNounOrAdjOnly) {
    typeTags = typeTags.filter((t) => t !== 'Harf-i Cerli Fiil');
  }
  const domainTags: string[] = [];

  const prepositionUsages: PrepositionUsage[] = isNounOrAdjOnly
    ? []
    : Array.isArray(parsed.prepositionUsages)
    ? parsed.prepositionUsages
        .filter((u: any) => u && typeof u.preposition === 'string' && u.preposition.trim())
        .map((u: any) => ({
          preposition: String(u.preposition).trim(),
          meaning: String(u.meaning || '').trim(),
        }))
    : [];

  const morphPrep = isNounOrAdjOnly
    ? ''
    : String((parsed.morphology as any)?.preposition || '').trim() ||
      prepositionUsages.map((u) => u.preposition).join(' / ');

  return {
    canonicalWord,
    vocalizedWord: canonicalWord,
    originalInput: word,
    meaning: typeof parsed.meaning === 'string' ? parsed.meaning.trim() : '',
    nuance: typeof parsed.nuance === 'string' ? parsed.nuance.trim() : '',
    typeTags,
    domainTags,
    morphology: {
      root: String((parsed.morphology as any)?.root || '').trim(),
      forms: String((parsed.morphology as any)?.forms || '').trim(),
      preposition: morphPrep,
    },
    prepositionUsages,
    synonyms: Array.isArray(parsed.synonyms)
      ? parsed.synonyms.filter((s: unknown): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    antonyms: Array.isArray(parsed.antonyms)
      ? parsed.antonyms.filter((a: unknown): a is string => typeof a === 'string' && a.trim().length > 0)
      : [],
    contexts,
  };
}

function extractArticleParagraphsFromHtml(html: string): { title: string; paragraphs: string[] } {
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeHtmlEntities((h1Match || titleTagMatch || [])[1] || '');

  const articleMatch = html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  const targetHtml = (articleMatch?.[1] || mainMatch?.[1] || html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ');

  const paragraphs: string[] = [];
  const seen = new Set<string>();
  const pRegex = /<p[^>]*>([\s\S]*?)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = pRegex.exec(targetHtml)) !== null && paragraphs.length < 80) {
    const text = decodeHtmlEntities(m[1]);
    const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
    if (arabicChars < 18 || text.length < 28) continue;
    if (/(جميع الحقوق محفوظة|ملفات تعريف الارتباط|سياسة الخصوصية|اشترك في النشرة|اقرأ أيضا|مواضيع ذات صلة)/.test(text)) {
      continue;
    }
    const key = text.slice(0, 50);
    if (seen.has(key)) continue;
    seen.add(key);
    paragraphs.push(text);
  }

  return { title, paragraphs };
}

function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_CACHE_ENTRIES = 120;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const articleReaderCache = new Map<string, CacheEntry<Record<string, unknown>>>();
const aiEnrichCache = new Map<string, CacheEntry<Record<string, unknown>>>();

function getCached<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function setCached<T>(map: Map<string, CacheEntry<T>>, key: string, value: T): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

export function kelimatApiPlugin(): Plugin {
  return {
    name: 'kelimat-ai-press-api',
    configureServer(server) {
      server.middlewares.use('/api/ai-quota', (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify(readDailyQuota()));
      });

      server.middlewares.use('/api/ai-test', (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        let rawBody = '';
        req.on('data', (chunk) => {
          rawBody += chunk;
        });
        req.on('end', async () => {
          try {
            const body = JSON.parse(rawBody || '{}');
            const apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();
            const preferredModel = String(body.model || 'gemini-2.5-flash').trim();
            if (!apiKey) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: 'Lütfen önce bir Gemini API anahtarı girin.' }));
              return;
            }
            const modelsToTry = await discoverLiveFlashModels(apiKey, preferredModel);
            const providersToTry = getProviderOrderForKey(apiKey);
            const providerErrors: string[] = [];
            let lastStatus = 502;
            let sawAiStudioRateLimit = false;

            testOuter: for (const provider of providersToTry) {
              if (provider === 'vertex' && sawAiStudioRateLimit) break;
              const pName = provider === 'vertex' ? 'Vertex AI' : 'Google AI Studio';
              for (const modelId of modelsToTry) {
                if (provider === 'vertex' && modelId.toLowerCase().startsWith('gemma')) continue;
                const reqInfo = buildGeminiRequestForProvider(apiKey, modelId, provider);
                const resp = await fetch(reqInfo.url, {
                  method: 'POST',
                  headers: reqInfo.headers,
                  body: JSON.stringify({
                    contents: [{ role: 'user', parts: [{ text: 'OK' }] }],
                    generationConfig: { maxOutputTokens: 8, temperature: 0 },
                  }),
                });
                if (resp.ok) {
                  keyProviderCache.set(apiKey.trim().slice(-12), provider);
                  keyWorkingModelCache.set(apiKey.trim().slice(-12), modelId);
                  const providerLabel =
                    provider === 'vertex'
                      ? `Vertex AI Express (${modelId})`
                      : `Google AI Studio (${modelId})`;
                  res.statusCode = 200;
                  res.end(JSON.stringify({ ok: true, model: providerLabel, quota: readDailyQuota() }));
                  return;
                }
                const errText = await resp.text();
                let googleMsg = '';
                try {
                  const parsedErr = JSON.parse(errText);
                  googleMsg = String(parsedErr?.error?.message || '').trim();
                } catch {
                  googleMsg = errText.slice(0, 180);
                }
                if (resp.status === 400 && errText.includes('API_KEY_INVALID')) {
                  providerErrors.push(`${pName}: API anahtarı geçersiz.`);
                  lastStatus = 401;
                  continue testOuter;
                }
                if (resp.status === 401) {
                  providerErrors.push(
                    `${pName} (401): ${googleMsg || 'Yetkilendirme hatası — yeni AQ anahtarları ~1 dk içinde aktifleşir.'}`
                  );
                  lastStatus = 401;
                  continue testOuter;
                }
                if (resp.status === 403) {
                  providerErrors.push(`${pName} (403): ${googleMsg || 'Bu projede API etkin değil.'}`);
                  lastStatus = 403;
                  continue testOuter;
                }
                if (resp.status === 429) {
                  sawAiStudioRateLimit = true;
                  if (!providerErrors.some((e) => e.includes('(429)'))) {
                    providerErrors.push(`${pName} (429): Dakikalık/günlük ücretsiz hız sınırı dolu. 15–30 sn bekleyip tekrar deneyin.`);
                  }
                  lastStatus = 429;
                  continue;
                }
                if (resp.status === 404 && sawAiStudioRateLimit) continue;
                providerErrors.push(`${pName} (${resp.status})${googleMsg ? `: ${googleMsg}` : ''}`);
                lastStatus = resp.status;
              }
            }
            const combinedError = providerErrors.join(' | ') || 'Bağlantı kurulamadı.';
            res.statusCode = lastStatus;
            res.end(JSON.stringify({ ok: false, error: combinedError }));
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ ok: false, error: err?.message || 'Test sırasında hata oluştu.' }));
          }
        });
      });

      server.middlewares.use('/api/article-reader', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (req.method !== 'GET') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }
        try {
          const reqUrl = new URL(req.url || '', 'http://localhost');
          const targetUrl = (reqUrl.searchParams.get('url') || '').trim();
          if (!isSafePublicHttpUrl(targetUrl)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Geçerli bir haber bağlantısı gerekli.' }));
            return;
          }

          const cachedArticle = getCached(articleReaderCache, targetUrl);
          if (cachedArticle) {
            res.statusCode = 200;
            res.end(JSON.stringify(cachedArticle));
            return;
          }

          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 7000);
          try {
            const resp = await fetch(targetUrl, {
              signal: controller.signal,
              redirect: 'follow',
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                'Accept-Language': 'ar,en;q=0.5',
              },
            });
            if (!resp.ok) {
              res.statusCode = 502;
              res.end(
                JSON.stringify({
                  error: `Kaynak site içeriği döndürmedi (HTTP ${resp.status}). Dış bağlantıyı kullanabilirsiniz.`,
                })
              );
              return;
            }
            const html = await resp.text();
            const { title, paragraphs } = extractArticleParagraphsFromHtml(html);
            const payload = {
              title,
              source: resolvePublicationName(targetUrl),
              url: targetUrl,
              paragraphs,
            };
            if (paragraphs.length > 0) {
              setCached(articleReaderCache, targetUrl, payload);
            }
            res.statusCode = 200;
            res.end(JSON.stringify(payload));
          } finally {
            clearTimeout(timeout);
          }
        } catch (err: any) {
          res.statusCode = 500;
          res.end(
            JSON.stringify({
              error:
                err?.name === 'AbortError'
                  ? 'Kaynak sayfa zaman aşımına uğradı.'
                  : 'Haber gövdesi okunamadı; dış bağlantıyı açabilirsiniz.',
            })
          );
        }
      });

      server.middlewares.use('/api/ai-enrich', async (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end(JSON.stringify({ error: 'Method not allowed' }));
          return;
        }

        let rawBody = '';
        req.on('data', (chunk) => {
          rawBody += chunk;
        });

        req.on('end', async () => {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          try {
            const body = JSON.parse(rawBody || '{}');
            const word = String(body.word || '').trim();
            const meaning = String(body.meaning || '').trim();
            const forms = String(body.forms || '').trim();
            const typeTags: string[] = Array.isArray(body.typeTags)
              ? body.typeTags.map((t: unknown) => String(t).trim()).filter(Boolean)
              : [];
            const domains: string[] = Array.isArray(body.domains) ? body.domains : [];
            const onlyContexts = Boolean(body.onlyContexts);
            const forceRefresh = Boolean(body.forceRefresh);
            const uiLang: 'tr' | 'en' | 'ar' =
              body.uiLang === 'en' || body.uiLang === 'ar' ? body.uiLang : 'tr';
            const apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();
            const model = String(body.model || 'gemini-2.5-flash').trim();

            if (!word) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Arapça kelime veya ifade gerekli.' }));
              return;
            }

            // When re-analyzing/correcting, ignore old single-word POS tags (Fiil/İsim/Sıfat/Zarf)
            // so wrong previous tags never bias classification or Gemini!
            const MULTI_WORD_HINT_TAGS = new Set(['Mesel', 'Kalıp', 'Tabir', 'Eşdizim', 'Dua / Nezaket']);
            const effectiveTypeTags = forceRefresh
              ? typeTags.filter((t) => MULTI_WORD_HINT_TAGS.has(t))
              : typeTags;

            const entryClass = classifyArabicEntry(word, effectiveTypeTags);
            const contextStyle = entryClass.kind;

            // Serve cached AI/press enrichment unless user explicitly requested a fresh re-analysis (forceRefresh)
            const enrichCacheKey = `${stripHarakat(word)}|${contextStyle}|${uiLang}|${apiKey ? 'ai' : 'local'}|${onlyContexts ? 'ctx' : 'full'}`;
            const cachedEnrich = forceRefresh ? null : getCached(aiEnrichCache, enrichCacheKey);
            if (cachedEnrich) {
              res.statusCode = 200;
              res.end(JSON.stringify({ ...cachedEnrich, quota: readDailyQuota() }));
              return;
            }

            // 1. Run local Mazi + Root + Harf-i Cer normalizer ONLY for keyless offline fallback
            const localMorph = entryClass.isMultiWord
              ? {
                  canonicalWord: word,
                  root: '',
                  forms: '',
                  preposition: '',
                  prepositionUsages: [],
                  typeTags: [],
                  domainTags: [],
                }
              : analyzeArabicMorphologyLocally(word);

            // 2. API-FIRST: When user has a Gemini API key, skip slow Bing RSS + HTML scraping completely!
            //    Go straight to ONE fast Gemini + Google Search Grounding call (~2-4s total!).
            if (apiKey) {
              const quotaBefore = readDailyQuota();
              if (quotaBefore.limitReached) {
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    mode: 'press-live-fallback',
                    quota: quotaBefore,
                    warning: `Günlük ${DAILY_AI_WORD_LIMIT} kelimelik tahlil kotası doldu (${quotaBefore.used}/${DAILY_AI_WORD_LIMIT}).`,
                    data: {
                      canonicalWord: localMorph.canonicalWord,
                      vocalizedWord: localMorph.canonicalWord,
                      originalInput: word,
                      meaning: localMorph.meaning || '',
                      typeTags: localMorph.typeTags,
                      domainTags: localMorph.domainTags,
                      morphology: {
                        root: localMorph.root,
                        forms: localMorph.forms,
                        preposition: localMorph.preposition,
                      },
                      prepositionUsages: localMorph.prepositionUsages,
                      contexts: [],
                    },
                  })
                );
                return;
              }

              try {
                const aiResult = await callGeminiEnrich({
                  apiKey,
                  model,
                  word,
                  meaning,
                  // NEVER poison Gemini with regex-guessed localMorph.forms or stale forms on re-analysis!
                  forms: forceRefresh ? '' : forms,
                  typeTags: effectiveTypeTags,
                  domains,
                  onlyContexts,
                  reanalyze: forceRefresh,
                  uiLang,
                  preFetchedContexts: [],
                });
                const quotaAfter = incrementDailyQuota();

                const responsePayload = {
                  mode: 'gemini-grounded',
                  quota: quotaAfter,
                  warning:
                    aiResult.contexts.length === 0
                      ? 'Bu ifade için doğrulanmış bağlam cümlesi üretilemedi.'
                      : contextStyle === 'dua'
                      ? 'Dua/nezaket ifadesi için doğal Fusha diyalog örnekleri oluşturuldu.'
                      : undefined,
                  data: aiResult,
                };
                if (aiResult.contexts.length > 0) {
                  setCached(aiEnrichCache, enrichCacheKey, responsePayload);
                }

                res.statusCode = 200;
                res.end(JSON.stringify(responsePayload));
                return;
              } catch (geminiErr: any) {
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    mode: 'press-live-fallback',
                    quota: readDailyQuota(),
                    warning: `Gemini API yanıt vermedi (${geminiErr?.message || 'hata'}).`,
                    data: {
                      canonicalWord: localMorph.canonicalWord,
                      vocalizedWord: localMorph.canonicalWord,
                      originalInput: word,
                      meaning: localMorph.meaning || '',
                      typeTags: localMorph.typeTags,
                      domainTags: localMorph.domainTags,
                      morphology: {
                        root: localMorph.root,
                        forms: localMorph.forms,
                        preposition: localMorph.preposition,
                      },
                      prepositionUsages: localMorph.prepositionUsages,
                      contexts: [],
                    },
                  })
                );
                return;
              }
            }

            // Keyless fallback ONLY (when user has NOT added a Gemini API key)
            const searchWord = entryClass.isMultiWord ? word : localMorph.canonicalWord || word;
            const combinedLocalForms = entryClass.isMultiWord
              ? ''
              : [forceRefresh ? '' : forms, word, localMorph.forms].filter(Boolean).join(' / ');
            const bodyContexts =
              contextStyle === 'dua'
                ? []
                : await fetchLiveArabicPressBodyContexts(
                    searchWord,
                    domains,
                    combinedLocalForms,
                    effectiveTypeTags
                  );

            // No API key: local Mazi/Root normalizer + strict zero-guess tagging + live article body contexts
            res.statusCode = 200;
            res.end(
              JSON.stringify({
                mode: 'press-live-fallback',
                quota: readDailyQuota(),
                warning:
                  contextStyle === 'dua' || contextStyle === 'mesel'
                    ? 'Dua, nezaket ve mesel ifadeleri haber sitelerinde nadiren geçer; doğal Fusha diyalog/kullanım örnekleri üretmek için Ayarlar’dan ücretsiz Gemini API anahtarı ekleyin.'
                    : 'Anahtarsız modda yalnızca kesin bilinen kalıplar mazi/kök/etiket olarak doldurulur; emin olunmayan etiketler boş bırakılır. Tüm Arapça kökler ve harf-i cer anlamları için Ayarlar’dan Gemini API anahtarı ekleyin.',
                data: {
                  canonicalWord: localMorph.canonicalWord,
                  vocalizedWord: localMorph.canonicalWord,
                  originalInput: word,
                  meaning: localMorph.meaning || '',
                  typeTags: localMorph.typeTags,
                  domainTags: localMorph.domainTags,
                  morphology: {
                    root: localMorph.root,
                    forms: localMorph.forms,
                    preposition: localMorph.preposition,
                  },
                  prepositionUsages: localMorph.prepositionUsages,
                  contexts: bodyContexts,
                },
              })
            );
          } catch (err: any) {
            res.statusCode = 500;
            res.end(JSON.stringify({ error: err?.message || 'Sunucu hatası.' }));
          }
        });
      });
    },
  };
}
