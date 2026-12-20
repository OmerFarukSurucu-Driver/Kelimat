import type { Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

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

  // 1. Check curated high-frequency press verb table first
  const cleanSingle = coreNorm.replace(/^ال/, '');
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

function extractBestBodySentenceFromHtml(html: string, word: string, forms = ''): string | null {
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
    if (!sentenceContainsTargetWord(para, word, forms)) continue;

    const rawSentences = para
      .split(/(?<=[.؟!])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 25);

    for (const sent of rawSentences) {
      if (sent.length <= 290 && sentenceContainsTargetWord(sent, word, forms)) {
        return sent;
      }
    }

    if (para.length <= 320) {
      return para;
    }
    const clauses = para.split(/(?<=،)\s+/);
    const hitIdx = clauses.findIndex((cl) => sentenceContainsTargetWord(cl, word, forms));
    if (hitIdx !== -1) {
      const start = Math.max(0, hitIdx - 1);
      let slice = clauses.slice(start, Math.min(clauses.length, hitIdx + 3)).join(' ').trim();
      if (slice.length > 280) slice = slice.slice(0, 277).trim() + '...';
      if (sentenceContainsTargetWord(slice, word, forms)) {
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
  forms: string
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
        const bodySentence = extractBestBodySentenceFromHtml(html, word, forms);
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

  if (article.desc && sentenceContainsTargetWord(article.desc, word, forms)) {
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

  if (article.title && sentenceContainsTargetWord(article.title, word, forms)) {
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
  forms = ''
): Promise<PressResult[]> {
  const { queryTerms } = buildArabicMatchVariants(word, forms);
  if (queryTerms.length === 0) return [];

  const cleanDomains = preferredDomains
    .filter((d) => d && !d.includes('youglish') && !d.includes('reverso'))
    .slice(0, 6);

  const siteFilter = cleanDomains.map((d) => `site:${d}`).join(' OR ');
  const termExpr = queryTerms
    .slice(0, 3)
    .map((t) => `"${t}"`)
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
    batch.map((art) => fetchSingleArticleBodySentence(art, word, forms))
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

function extractJsonBlock(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

const ALLOWED_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
] as const;

const discoveredModelsCache = new Map<string, { models: string[]; expiresAt: number }>();
const keyProviderCache = new Map<string, 'aistudio' | 'vertex'>();
const keyWorkingModelCache = new Map<string, string>();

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

async function discoverLiveFlashModels(apiKey: string, preferred?: string): Promise<string[]> {
  const keyHash = apiKey.trim().slice(-12);
  const baseChain: string[] = [];
  const lastWorking = keyWorkingModelCache.get(keyHash);
  if (lastWorking) baseChain.push(lastWorking);
  if (preferred && preferred.trim() && !baseChain.includes(preferred.trim())) {
    baseChain.push(preferred.trim());
  }
  for (const m of ALLOWED_GEMINI_MODELS) {
    if (!baseChain.includes(m)) baseChain.push(m);
  }

  const cached = discoveredModelsCache.get(keyHash);
  if (cached && Date.now() < cached.expiresAt) {
    return Array.from(new Set([...baseChain, ...cached.models]));
  }

  try {
    const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
      headers: { 'x-goog-api-key': apiKey.trim() },
    });
    if (!resp.ok) return baseChain;
    const json = await resp.json();
    const allGenerateModels: string[] = (Array.isArray(json?.models) ? json.models : [])
      .filter(
        (m: any) =>
          typeof m?.name === 'string' &&
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes('generateContent') &&
          !/audio|tts|image|vision|live|embedding|thinking-exp|computer-use|robotics/i.test(m.name)
      )
      .map((m: any) => String(m.name).replace(/^models\//, ''));

    const flashModels = allGenerateModels
      .filter((name) => /flash/i.test(name))
      .sort((a, b) => b.localeCompare(a));

    const gemmaModels = allGenerateModels
      .filter((name) => /^gemma-(?:[3-9])/i.test(name) && !/(?:^|-)(?:1b|2b|4b|e2b|e4b)(?:-|$)/i.test(name))
      .sort((a, b) => {
        const sizeA = Number(a.match(/(\d+)b/i)?.[1] || 0);
        const sizeB = Number(b.match(/(\d+)b/i)?.[1] || 0);
        if (sizeB !== sizeA) return sizeB - sizeA;
        return b.localeCompare(a);
      });

    const discovered = Array.from(new Set([...flashModels, ...gemmaModels]));
    if (discovered.length > 0) {
      discoveredModelsCache.set(keyHash, {
        models: discovered,
        expiresAt: Date.now() + 60 * 60 * 1000,
      });
      return Array.from(new Set([...baseChain, ...discovered]));
    }
  } catch {
    // ignore discovery network failure
  }
  return baseChain;
}

function detectContextStyle(word: string, typeTags: string[] = []): 'dua' | 'mesel' | 'tabir' | 'press' {
  const lowerTags = typeTags.map((t) => t.toLocaleLowerCase('tr-TR'));
  if (lowerTags.some((t) => t.includes('dua') || t.includes('nezaket'))) return 'dua';
  const norm = stripHarakat(word);
  if (/(بارك الله|جزاك الله|عافاك|رحم الله|احسن الله|عظم الله|تقبل الله|شفاك|شفاه|سلمت يداك|يعطيك العافيه|يسلمو)/.test(norm)) {
    return 'dua';
  }
  if (lowerTags.includes('mesel')) return 'mesel';
  if (lowerTags.includes('tabir') || lowerTags.includes('kalıp')) return 'tabir';
  return 'press';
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
  preFetchedContexts: PressResult[];
}) {
  const { apiKey, model, word, meaning, forms, typeTags: inputTypeTags = [], domains, onlyContexts, preFetchedContexts } = params;
  const contextStyle = detectContextStyle(word, inputTypeTags);
  const needSearchGrounding = contextStyle === 'press' && preFetchedContexts.length < 2;
  const preferredList = domains
    .filter((d) => d && !d.includes('youglish') && !d.includes('reverso'))
    .slice(0, 8)
    .join(', ');

  const preFetchedBlock =
    preFetchedContexts.length > 0
      ? `\nCanlı Arap gazetelerinin gövde metinlerinden az önce çekilen GERÇEK cümleler:\n${preFetchedContexts
          .map(
            (c, i) =>
              `${i + 1}. [${c.source} | ${c.date}] "${c.sentence}" (URL: ${c.url})`
          )
          .join('\n')}\n`
      : '';

  let contextInstruction = '';
  if (contextStyle === 'dua') {
    contextInstruction = `Bu bir DUA / NEZAKET ifadesidir; haber/gazete metni ARAMA. Bunun yerine günlük Fusha konuşmada veya hikâye/hitabet metinlerinde bu ifadenin hangi durumda kullanıldığını ve karşı tarafın verdiği doğal Arapça cevabı da içeren 2 adet KISA (en fazla 1-2 kısa cümle, max ~25 kelime), harekeli Fusha DİYALOG örneği yaz! "source" alanına "Fusha Diyalog (YZ)" (veya bilinen bir hitabet/edebiyat eseri ise kitap/eser adını), "url" alanına "" yaz; "note" alanına hangi sosyal durumda söylendiğini ve cevabın Türkçesini belirt.`;
  } else if (contextStyle === 'mesel') {
    contextInstruction =
      preFetchedContexts.length >= 2
        ? `Yukarıdaki gerçek basın/köşe yazısı cümlelerini AYNEN koru, her biri için Türkçe kullanım notu yaz.`
        : `Bu bir MESEL (atasözü / kıssa-i mesel) ifadesidir. Güncel medyada yoksa Arap edebiyatı kitapları, hikâye kitapları, klasik/modern hitabet metinleri veya köşe yazılarından KISA (1-2 kısa cümle, uzun paragraf OLMAYACAK, max ~30 kelime) 2 adet bağlam örneği ver. "source" alanında kitabın/alanın türünü ve varsa eser/yazar adını açıkça belirt (örn: "Edebiyat Kitabı — ...", "Hikâye / Hitabet Metni", veya kurgulanmışsa "Fusha Kullanım (YZ)"), "url" alanına doğrulanan link yoksa "" yaz; "note" alanında hangi bağlamda (edebi anlatım, hitabet, hikâye vb.) kullanıldığını kısaca açıkla.`;
  } else if (contextStyle === 'tabir') {
    contextInstruction =
      preFetchedContexts.length >= 2
        ? `Yukarıdaki gerçek gazete cümlelerini AYNEN koru, her biri için Türkçe kullanım notu yaz.`
        : `Bu bir TABİR / KALIP ifadesidir. Yukarıda gazete örneği varsa koru; medyada yeterli örnek yoksa edebiyat kitapları, hikâye-hitabet metinleri, iktisat kitapları, hukuk kitapları veya düşünce eserlerinden KISA (1-2 kısa cümle, max ~30 kelime — uzun paragraf YASAK) örneklerle toplamı 2-3 örneğe tamamla. Her örneğin "source" alanında hangi kitap/metin türünden geldiğini açıkça belirt (örn: "Edebiyat Kitabı", "Hikâye / Hitabet", "İktisat Kitabı", "Hukuk Kitabı", veya kurgulanmışsa "Fusha Kullanım (YZ)"), "note" alanında o disiplindeki bağlamını Türkçe belirt; uydurma URL yazma ("url": "").`;
  } else {
    contextInstruction = needSearchGrounding
      ? `Önce Google Arama ile "${word}" (ve çekimlerinin) güncel Arapça gazete/dergi makale gövdelerinde BİZZAT geçtiği 2-3 gerçek, KISA (1-2 cümle) tam cümle bul. Güncel medyada yeterli örnek bulunamazsa, kelimenin doğasına uygun olarak Arapça EDEBİYAT kitapları, HİKÂYE / HİTABET kitapları, İKTİSAT kitapları, HUKUK kitapları veya akademik eserlerden KISA (en fazla 1-2 kısa cümle, max ~30 kelime — kesinlikle uzun paragraf değil!) bağlam örnekleri ekle. Kitap/eser örneklerinde "source" alanında kitap türünü/eserini açıkça belirt (örn: "Edebiyat Kitabı", "Hukuk Kitabı", "İktisat Kitabı", "Hikâye / Hitabet Metni" veya "Fusha Kullanım (YZ)"), "note" alanında bağlamını Türkçe açıkla; asla uydurma gazete adı veya uydurma URL yazma ("url": "").`
      : `Yukarıdaki gerçek gazete gövde cümlelerini AYNEN koru, her biri için Türkçe kullanım notu yaz.`;
  }

  const prompt = `Sen uzman bir Arapça-Türkçe sözlükbilimci (Hans Wehr / El-Mevrid düzeyinde) ve güncel Arap basını (Fusha / Modern Standard Arabic) araştırmacısısın.
Kullanıcının girdiği Arapça kelime/ifade: "${word}"
${meaning ? `Kullanıcının bildiği/yazdığı Türkçe anlam: "${meaning}"` : ''}
${forms ? `Bilinen çekimler: "${forms}"` : ''}
Tercih edilen güncel Arap basını / dergi kaynakları: ${preferredList || 'aljazeera.net, aawsat.com, alaraby.co.uk, bbc.com/arabic, aldohamagazine.com, almajalla.com'}
${preFetchedBlock}
KESİN SÖZLÜKBİLİM KURALLARI:
1. MAZİ ESASLI NORMALİZASYON ("canonicalWord"):
   - Kullanıcı fiilin hangi çekimini girerse girsin (mazi, muzari, emir veya masdar — örn: "يُدْلِي", "إِدْلَاء", "أَدْلِ", "اسْتِهْدَاف", "مُنَاقَشَة", "تَفَادِي"), kelimenin **3. tekil eril MAZİ** halini harekeli olarak esas al ve "canonicalWord" alanına yaz!
   - Eğer fiil yalnızca tek bir sabit harf-i cer ile kullanılıyorsa onu sonuna ekle (örn: "أَدْلَى بِـ", "تَطَرَّقَ إِلَى", "أَقْدَمَ عَلَى"). Birden fazla zıt/farklı anlamlı harf-i cer alıyorsa (örn: "رَغِبَ" -> في / عن) ana kelimeyi yalın mazi ("رَغِبَ") bırak.
   - Eğer girdi fiil/masdar değil de bağımsız bir isim, sıfat, tabir veya atasözü ise (örn: "جَدْوَى", "عَلَى طَرَفِ لِسَانِي"), onun harekeli sözlük halini "canonicalWord" yap.
2. KÖK & TAM ÇEKİM:
   - "morphology.root": Kelimenin 3 veya 4 harfli Arapça kökünü boşluklu olarak mutlaka çıkar (örn: "د ل و", "ه د ف", "ط ر ق").
   - "morphology.forms": Fiiller için "الماضي / المضارع / الأمر / المصدر" şeklinde tam çekimi yaz (örn: "أَدْلَى / يُدْلِي / أَدْلِ / إِدْلَاء"). İsimler için tekil ve çoğulu yaz.
3. HARF-İ CER & HARF-İ CER ANLAMLARI ("prepositionUsages"):
   - Kelime hangi harf-i cerlerle kullanılıyorsa HER BİRİNİ ayrı nesne olarak "prepositionUsages" dizisinde ver ve O harf-i cer ile kullanıldığında kazandığı Türkçe anlamı netçe yaz!
   - Örnek: "رَغِبَ" için: [{"preposition":"في","meaning":"İstemek, arzulamak"}, {"preposition":"عن","meaning":"Yüz çevirmek, istememek"}].
   - Doğrudan geçişli (harf-i cersiz) ise "preposition": "" ve "prepositionUsages": [] döndür.
4. SIKI ETİKETLEME (ZORLAMA YASAK):
   - "typeTags" yalnızca şu listeden KESİN olarak uyanları içersin: ${TYPE_TAGS.join(', ')}
   - "domainTags" yalnızca şu listeden KESİN olarak uyanları içersin: ${DOMAIN_TAGS.join(', ')}
   - Kelime bu etiketlerden hiçbirine net ve kesin biçimde uymuyorsa İLGİLİ DİZİYİ BOŞ [] BIRAK! Asla tahmini veya zorlama etiket koyma!
5. BAĞLAM ÖRNEKLERİ:
   - ${contextInstruction}
   - "contexts" dizisindeki HER "sentence" metninin içinde hedef kelimenin/ifadenin kendisi veya Arapça çekimli hali BİZZAT geçmek ZORUNDADIR.

Cevabını YALNIZCA geçerli bir JSON nesnesi olarak döndür:
{
  "canonicalWord": "Harekeli MAZİ esaslı ana kelime (veya isim/tabir sözlük hali)",
  "vocalizedWord": "canonicalWord ile aynı",
  "meaning": "Özlü Türkçe anlamlar (virgülle ayrılmış)",
  "nuance": "1-2 cümlelik Türkçe kullanım ve eşdizim nüansı",
  "typeTags": [],
  "domainTags": [],
  "morphology": {
    "root": "د ل و",
    "forms": "أَدْلَى / يُدْلِي / أَدْلِ / إِدْلَاء",
    "preposition": "بـ"
  },
  "prepositionUsages": [
    { "preposition": "بـ", "meaning": "Bu harf-i cer ile kazandığı Türkçe anlam" }
  ],
  "synonyms": ["Harekeli Arapça eş anlamlılar"],
  "antonyms": ["Harekeli Arapça zıt anlamlılar"],
  "contexts": [
    {
      "sentence": "Hedef kelimeyi BİZZAT içeren gerçek Arapça tam gazete/dergi gövde cümlesi",
      "source": "Gazete/Dergi adı",
      "category": "Şu listeden biri: ${DOMAIN_TAGS.join(', ')}",
      "date": "GG.AA.YYYY",
      "url": "Haberin gerçek URL'si",
      "note": "Bu cümledeki kullanıma dair kısa Türkçe not"
    }
  ]
}`;

  const modelsToTry = await discoverLiveFlashModels(apiKey, model);
  const providersToTry = getProviderOrderForKey(apiKey);
  let data: any = null;
  let parsed: Record<string, unknown> | null = null;
  const providerErrors: string[] = [];
  let sawValidProviderRateLimit = false;

  outerLoop: for (const provider of providersToTry) {
    // If Google AI Studio already recognized the key (only rate-limited 429),
    // don't fall through to Vertex AI and show a misleading billing 403 error.
    if (provider === 'vertex' && sawValidProviderRateLimit) break;

    const pName = provider === 'vertex' ? 'Vertex AI' : 'Google AI Studio';
    let providerLastErr = '';
    for (const modelId of modelsToTry) {
      const isGemma = modelId.toLowerCase().startsWith('gemma');
      // Vertex AI Express publisher path doesn't host open Gemma instruction IDs directly
      if (provider === 'vertex' && isGemma) continue;
      const reqInfo = buildGeminiRequestForProvider(apiKey, modelId, provider);

      const attemptCall = async (
        withThinkingZero: boolean,
        withJsonMime: boolean,
        withSearchTool: boolean
      ) => {
        const generationConfig: Record<string, unknown> = {
          temperature: 0.15,
          maxOutputTokens: 2048,
        };
        if (!isGemma && withThinkingZero && modelId.startsWith('gemini-2.5')) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        if (!isGemma && withJsonMime && !withSearchTool) {
          generationConfig.responseMimeType = 'application/json';
        }
        const bodyPayload: Record<string, unknown> = {
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig,
        };
        if (!isGemma && withSearchTool) {
          bodyPayload.tools = [{ google_search: {} }];
        }
        return fetch(reqInfo.url, {
          method: 'POST',
          headers: reqInfo.headers,
          body: JSON.stringify(bodyPayload),
        });
      };

      const initialSearch = !isGemma && needSearchGrounding;
      let resp = await attemptCall(true, true, initialSearch);

      // Free Tier often blocks/rate-limits google_search grounding tool (429/400/403)
      // even when normal generateContent has plenty of free quota!
      // Immediately retry the SAME model without google_search (we already scrape real Arabic newspapers for $0!).
      if (!resp.ok && initialSearch && (resp.status === 429 || resp.status === 400 || resp.status === 403)) {
        const errPreview = await resp.text();
        if (errPreview.includes('API_KEY_INVALID')) {
          providerLastErr = `${pName} (400): API anahtarı geçersiz.`;
          providerErrors.push(providerLastErr);
          continue outerLoop;
        }
        resp = await attemptCall(true, true, false);
      }

      if (!resp.ok && resp.status === 400) {
        const errText = await resp.text();
        let gMsg400 = '';
        try {
          gMsg400 = String(JSON.parse(errText)?.error?.message || '').trim();
        } catch {
          gMsg400 = errText.slice(0, 160);
        }
        if (errText.includes('API_KEY_INVALID') || /api key/i.test(gMsg400)) {
          providerLastErr = `${pName} (400): ${gMsg400 || 'API anahtarı geçersiz.'}`;
          providerErrors.push(providerLastErr);
          continue outerLoop;
        }
        resp = await attemptCall(false, false, false);
      }

      // If this model hit a short per-minute RPM limit (429), wait briefly once if Google suggests <= 8s
      if (!resp.ok && resp.status === 429) {
        const rateTxt = await resp.text();
        sawValidProviderRateLimit = true;
        const retryMatch = rateTxt.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
        const waitSec = retryMatch ? Number(retryMatch[1]) : 0;
        if (waitSec > 0 && waitSec <= 8) {
          await new Promise((r) => setTimeout(r, Math.ceil(waitSec * 1000) + 400));
          resp = await attemptCall(true, true, false);
        } else {
          providerLastErr = `${pName}/${modelId} (429): Ücretsiz dakikalık/günlük hız sınırına ulaşıldı; 15–30 sn bekleyip tekrar deneyin.`;
          continue;
        }
      }

      if (resp.ok) {
        const jsonResp = await resp.json();
        const cand = jsonResp?.candidates?.[0];
        const rawText = (cand?.content?.parts || [])
          .map((p: { text?: string }) => p.text || '')
          .join('\n');
        const maybeParsed = extractJsonBlock(rawText);
        if (maybeParsed) {
          keyProviderCache.set(apiKey.trim().slice(-12), provider);
          keyWorkingModelCache.set(apiKey.trim().slice(-12), modelId);
          data = jsonResp;
          parsed = maybeParsed;
          break outerLoop;
        }
        providerLastErr = `${pName}/${modelId}: geçersiz JSON döndürdü.`;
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
        providerLastErr = `${pName} (400): ${gMsg || 'API anahtarı geçersiz.'}`;
        providerErrors.push(providerLastErr);
        continue outerLoop;
      }
      if (resp.status === 401) {
        providerLastErr = `${pName} (401): ${gMsg || 'Yetkilendirme hatası.'}`;
        providerErrors.push(providerLastErr);
        continue outerLoop;
      }
      if (resp.status === 403) {
        providerLastErr = `${pName} (403): ${gMsg}`;
        providerErrors.push(providerLastErr);
        continue outerLoop;
      }
      if (resp.status === 429) {
        sawValidProviderRateLimit = true;
        providerLastErr = `${pName}/${modelId} (429): Ücretsiz dakikalık/günlük hız sınırına ulaşıldı; 15–30 sn bekleyip tekrar deneyin.`;
        continue;
      }
      if (resp.status === 404) {
        // Don't overwrite a real 429 rate-limit message with an optional fallback model's 404
        if (!sawValidProviderRateLimit) {
          providerLastErr = `${pName}/${modelId} (404): ${gMsg || 'Model bulunamadı.'}`;
        }
        continue;
      }
      providerLastErr = `${pName} (${resp.status}): ${gMsg}`;
    }
    if (providerLastErr) {
      providerErrors.push(providerLastErr);
    }
  }

  if (!data || !parsed) {
    throw new Error(providerErrors.join(' | ') || 'Gemini API yanıt vermedi.');
  }
  const candidate = data?.candidates?.[0];

  const groundingChunks: Array<{ web?: { uri?: string; title?: string } }> =
    candidate?.groundingMetadata?.groundingChunks || [];
  const groundingUrls = groundingChunks
    .map((ch) => ch.web?.uri)
    .filter((u): u is string => Boolean(u && u.startsWith('http')));

  const canonicalWord =
    typeof parsed.canonicalWord === 'string' && parsed.canonicalWord.trim()
      ? parsed.canonicalWord.trim()
      : typeof parsed.vocalizedWord === 'string'
      ? parsed.vocalizedWord.trim()
      : '';

  const resolvedForms = [forms, word, canonicalWord, String((parsed.morphology as any)?.forms || '')]
    .filter(Boolean)
    .join(' / ');

  const isRelaxedStyle = contextStyle === 'dua' || contextStyle === 'mesel' || contextStyle === 'tabir';
  const rawContexts = Array.isArray(parsed.contexts) ? parsed.contexts : [];
  let matchedRawContexts = rawContexts.filter(
    (c: any) =>
      c &&
      typeof c.sentence === 'string' &&
      c.sentence.trim().length > 10 &&
      (isRelaxedStyle
        ? sentenceContainsTargetWord(c.sentence, canonicalWord || word, resolvedForms, true) ||
          sentenceContainsTargetWord(c.sentence, word, resolvedForms, true)
        : sentenceContainsTargetWord(c.sentence, canonicalWord || word, resolvedForms, false))
  );

  // For proverbs / duas / idioms, if Gemini produced valid Arabic contexts with slight classical wording variance,
  // never discard all of them and return empty [] on the first click!
  if (isRelaxedStyle && matchedRawContexts.length === 0 && rawContexts.length > 0) {
    matchedRawContexts = rawContexts.filter(
      (c: any) =>
        c &&
        typeof c.sentence === 'string' &&
        (c.sentence.match(/[\u0600-\u06FF]/g) || []).length >= 10
    );
  }

  const preFetchedUrls = new Set(
    preFetchedContexts
      .map((c) => c.url)
      .filter((u): u is string => typeof u === 'string' && u.startsWith('http'))
  );
  const isDeepArticleUrl = (raw: string): boolean => {
    try {
      const u = new URL(raw);
      const clean = u.pathname.replace(/\/+$/, '');
      return clean.length >= 10;
    } catch {
      return false;
    }
  };
  const verifiedGroundingUrls = groundingUrls.filter(isDeepArticleUrl);
  const verifiedAllUrls = new Set([...preFetchedUrls, ...verifiedGroundingUrls]);

  const contexts: PressResult[] = matchedRawContexts.map((c: any, idx: number) => {
    const rawUrl = typeof c.url === 'string' ? c.url.trim() : '';
    const verifiedUrl =
      rawUrl && verifiedAllUrls.has(rawUrl) && isDeepArticleUrl(rawUrl)
        ? rawUrl
        : verifiedGroundingUrls[idx] || '';
    let src = String(c.source || '').trim();
    const looksLikeBookOrAi = /(YZ|Kitab|Edebiyat|Hikâye|Hikaye|Hitabet|İktisat|Hukuk|Roman|Eser|Diyalog)/i.test(
      src
    );
    if (!verifiedUrl && (!src || !looksLikeBookOrAi)) {
      src = contextStyle === 'dua' ? 'Fusha Diyalog (YZ)' : 'Fusha Kullanım (YZ)';
    }
    return {
      sentence: String(c.sentence).trim(),
      source: src || 'Fusha Kullanım (YZ)',
      category: DOMAIN_TAGS.includes(c.category) ? c.category : inferDomainFromArabicText(c.sentence),
      date: String(c.date || formatDateTR()).trim(),
      url: verifiedUrl,
      note: String(c.note || '').trim(),
    };
  });

  const typeTags = Array.isArray(parsed.typeTags)
    ? parsed.typeTags.filter((t: unknown): t is string => typeof t === 'string' && TYPE_TAGS.includes(t))
    : [];
  const domainTags: string[] = [];

  const prepositionUsages: PrepositionUsage[] = Array.isArray(parsed.prepositionUsages)
    ? parsed.prepositionUsages
        .filter((u: any) => u && typeof u.preposition === 'string' && u.preposition.trim())
        .map((u: any) => ({
          preposition: String(u.preposition).trim(),
          meaning: String(u.meaning || '').trim(),
        }))
    : [];

  const morphPrep =
    String((parsed.morphology as any)?.preposition || '').trim() ||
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
            const apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();
            const model = String(body.model || 'gemini-2.5-flash').trim();

            if (!word) {
              res.statusCode = 400;
              res.end(JSON.stringify({ error: 'Arapça kelime veya ifade gerekli.' }));
              return;
            }

            const contextStyle = detectContextStyle(word, typeTags);

            // Serve cached AI/press enrichment immediately (saves latency + daily AI quota!)
            const enrichCacheKey = `${stripHarakat(word)}|${contextStyle}|${apiKey ? 'ai' : 'local'}|${onlyContexts ? 'ctx' : 'full'}`;
            const cachedEnrich = getCached(aiEnrichCache, enrichCacheKey);
            if (cachedEnrich) {
              res.statusCode = 200;
              res.end(JSON.stringify({ ...cachedEnrich, quota: readDailyQuota() }));
              return;
            }

            // 1. Run local Mazi + Root + Harf-i Cer normalizer first
            const localMorph = analyzeArabicMorphologyLocally(word);
            const searchWord = localMorph.canonicalWord || word;
            const combinedLocalForms = [forms, word, localMorph.forms].filter(Boolean).join(' / ');

            // 2. Fetch real full-body article sentences ($0 search cost)
            // Skip slow newspaper scraping for Dua/Nezaket and Mesel when Gemini API is active
            // so literary/dialogue contexts return immediately (~1-2s) on the very first click!
            const skipPressScrape =
              contextStyle === 'dua' || (contextStyle === 'mesel' && Boolean(apiKey));
            const bodyContexts = skipPressScrape
              ? []
              : await fetchLiveArabicPressBodyContexts(
                  searchWord,
                  domains,
                  combinedLocalForms
                );

            if (apiKey) {
              const quotaBefore = readDailyQuota();
              if (quotaBefore.limitReached) {
                res.statusCode = 200;
                res.end(
                  JSON.stringify({
                    mode: 'press-live-fallback',
                    quota: quotaBefore,
                    warning: `Günlük ${DAILY_AI_WORD_LIMIT} kelimelik YZ kotası doldu (${quotaBefore.used}/${DAILY_AI_WORD_LIMIT}). Ek maliyet oluşmaması için YZ çağrısı durduruldu; ücretsiz yerel mazi/kök analizi ve canlı basın gövdesi kullanıldı.`,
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
                return;
              }

              try {
                const aiResult = await callGeminiEnrich({
                  apiKey,
                  model,
                  word,
                  meaning,
                  forms: combinedLocalForms,
                  typeTags,
                  domains,
                  onlyContexts,
                  preFetchedContexts: bodyContexts,
                });
                const quotaAfter = incrementDailyQuota();

                // If Gemini discovered a different Mazi lemma (e.g., irregular/weak root) and we didn't have enough contexts,
                // run one extra targeted live body fetch using Gemini's exact Mazi + forms!
                let finalContexts = [...aiResult.contexts];
                if (
                  finalContexts.length < 2 &&
                  aiResult.canonicalWord &&
                  getCoreNormalized(aiResult.canonicalWord) !== getCoreNormalized(searchWord)
                ) {
                  const extraBody = await fetchLiveArabicPressBodyContexts(
                    aiResult.canonicalWord,
                    domains,
                    [aiResult.morphology?.forms, word].filter(Boolean).join(' / ')
                  );
                  const existingKeys = new Set(
                    finalContexts.map((c) => stripHarakat(c.sentence).slice(0, 35))
                  );
                  for (const item of extraBody) {
                    const key = stripHarakat(item.sentence).slice(0, 35);
                    if (!existingKeys.has(key) && finalContexts.length < 3) {
                      finalContexts.push(item);
                      existingKeys.add(key);
                    }
                  }
                }

                // Ensure any verified real body contexts from step 2 are preserved if space remains
                const seen = new Set(finalContexts.map((c) => stripHarakat(c.sentence).slice(0, 35)));
                for (const item of bodyContexts) {
                  const key = stripHarakat(item.sentence).slice(0, 35);
                  if (!seen.has(key) && finalContexts.length < 3) {
                    finalContexts.push(item);
                    seen.add(key);
                  }
                }

                aiResult.contexts = finalContexts;

                const responsePayload = {
                  mode: 'gemini-grounded',
                  quota: quotaAfter,
                  warning:
                    aiResult.contexts.length === 0
                      ? 'Bu ifade için doğrulanmış bağlam cümlesi üretilemedi.'
                      : contextStyle === 'dua'
                      ? 'Dua/nezaket ifadesi için doğal Fusha diyalog örnekleri (YZ) oluşturuldu.'
                      : undefined,
                  data: aiResult,
                };
                // Never cache empty context results so retrying works immediately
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
                    warning: `Gemini API yanıt vermedi (${geminiErr?.message || 'hata'}). Yerel mazi/kök analizi ve gerçek haber gövdeleri kullanıldı.`,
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
                return;
              }
            }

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
