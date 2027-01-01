/**
 * KELİMAT — UNIFIED ARABIC LEXICON & CONTEXT ENGINE
 * Shared between Browser (GitHub Pages / Capacitor APK) and Vite Node Server
 * so entry classification, press search queries, sentence verification, and
 * Gemini prompts obey the EXACT same strict linguistic rules everywhere.
 */

export type ArabicEntryKind = 'dua' | 'mesel' | 'kalip' | 'tabir' | 'single';

export interface EntryClassification {
  kind: ArabicEntryKind;
  isMultiWord: boolean;
  /** True when the single word starts with Arabic definite article "ال" (grammatically NEVER a verb!) */
  isDefiniteNoun: boolean;
  /** Cleaned surface phrase (harakat & dictionary parentheticals removed, alef preserved for search) */
  searchPhrase: string;
  /** Core non-stopword normalized tokens */
  contentTokens: string[];
  /** Primary fixed preposition if single harf-i cerli verb (e.g. "على", "إلى", "بـ") */
  fixedPreposition: string;
}

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;

export const ARABIC_STOPWORDS = new Set([
  'في', 'من', 'على', 'الى', 'عن', 'مع', 'بين', 'حتى', 'بعد', 'قبل', 'عند', 'منذ', 'خلال', 'ضد', 'نحو',
  'هو', 'هي', 'هم', 'هن', 'انا', 'نحن', 'انت', 'انتم', 'هذا', 'هذه', 'ذلك', 'تلك', 'التي', 'الذي',
  'الذين', 'اللواتي', 'ان', 'أن', 'كان', 'كانت', 'يكون', 'تكون', 'قد', 'لقد', 'ما', 'لا', 'لم', 'لن',
  'او', 'ام', 'ثم', 'بل', 'لكن', 'كل', 'بعض', 'اي', 'غير', 'دون', 'ذات', 'ذو', 'ذوي', 'لها', 'له',
  'بها', 'به', 'فيها', 'فيه', 'عليها', 'عليه', 'منها', 'منه', 'عنها', 'عنه', 'اليها', 'اليه',
  'بـ', 'لـ', 'و', 'ف', 'ب', 'ل', 'ك',
]);

const KNOWN_DUA_RE =
  /(بارك الله|جزاك الله|جزاكم الله|عافاك|عفا الله|رحم الله|احسن الله|عظم الله|تقبل الله|شفاك|شفاه|سلمت يداك|يعطيك العافيه|يسلمو|حفظك الله|وفقك الله|اهلا وسهلا|على الرحب والسعه|لا باس|ما شاء الله|ان شاء الله|الله يبارك|في امان الله|تشرفت بمعرفتك)/;

const KNOWN_KALIP_START_RE =
  /^(بغض النظر|على الرغم|بالرغم|في ظل|على ضوء|في ضوء|في اطار|في سياق|في صدد|بصدد|من شانه|من شان|بما في ذلك|بالاضافه الى|فضلا عن|علاوه على|ناهيك عن|لا سيما|على حد سواء|الى جانب|من ناحيه|من جهه|من حيث|على اثر|اثر ذلك|تبعا ل|وفقا ل|استنادا الى|بناء على|نظرا ل|نظرا الى|على غرار|بمثابه|من قبل|من اجل|لاجل|فيما يتعلق|فيما يخص|بشان|بخصوص|على صعيد|على مستوى|في خضم|ازاء|حيال|بالمقارنه|مقارنه ب|عوضا عن|بدلا من|بصرف النظر|بغيه|قصد|طالما|كلما|حيثما|مهما|اينما|كيفما|رغم ان|مع ان|الا ان|بيد ان|غير ان|حيث ان|اذ ان|بما ان|لا بد|من المقرر|من المتوقع|من المرجح|من شانها)/;

const KNOWN_MESEL_START_RE =
  /^(رب |من جد|من زرع|من حفر|لا يلدغ|عصفور في|العصفور|اذا تم|ان الطيور|الطيور على|الصبر مفتاح|الوقت كالسيف|درهم وقايه|القرد في عين|ليس كل ما يلمع|ما حك جلدك|يد واحده|في التاني|شر البليه|عند الامتحان|على نفسها جنت|وافق شن|رجع بخفي|سبق السيف|ان غدا لناظره|لكل جواد|الغايه تبرر|السكوت علامه|خير الكلام|اطلبوا العلم)/;

const TRAILING_PREP_RE = /\s+(بـ|لـ|عن|على|إلى|الى|في|من|مع)\s*$/u;

export function normalizeArabicText(text = ''): string {
  return text
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\u0621-\u064A0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ARABIC_DIACRITICS_NO_TATWEEL_RE = /[\u064B-\u065F\u0670]/g;

export function stripDiacriticsPreserveAlef(text = ''): string {
  return text
    .replace(ARABIC_DIACRITICS_NO_TATWEEL_RE, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/ج\.\s*[^\s،,/]+/g, ' ')
    .replace(/\s+(بـ|لـ)\s*$/u, '')
    .replace(/\u0640/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips dictionary formatting like "هَيْمَنَ، يُهَيْمِنُ، الهَيْمَنَةُ (عَلَى)" -> primary headword,
 * while NEVER truncating multi-word idioms, proverbs, or kalıps!
 */
function extractHeadExpression(rawWord: string, typeTags: string[]): string {
  const trimmed = rawWord.trim();
  const lowerTags = typeTags.map((t) => t.toLocaleLowerCase('tr-TR'));
  const isTaggedPhrase = lowerTags.some(
    (t) =>
      t.includes('mesel') ||
      t.includes('tabir') ||
      t.includes('kalıp') ||
      t.includes('dua') ||
      t.includes('nezaket') ||
      t.includes('eşdizim')
  );

  // Dictionary verb listings with 2+ Arabic commas like "هَيْمَنَ، يُهَيْمِنُ، الهَيْمَنَةُ (عَلَى)"
  if (!isTaggedPhrase && (trimmed.match(/،/g) || []).length >= 2) {
    const first = trimmed.split('،')[0].trim();
    const prepMatch = trimmed.match(/\(([^)]+)\)\s*$/);
    return prepMatch ? `${first} ${prepMatch[1].trim()}` : first;
  }

  // Noun plural listing "طَبَقٌ ج. أَطْبَاقٌ" -> "طَبَقٌ"
  if (!isTaggedPhrase && /\s+ج\.\s+/.test(trimmed)) {
    return trimmed.split(/\s+ج\.\s+/)[0].trim();
  }

  // Dual form like "المُرُونَةُ (اسم) / مَرِنٌ (صفة)" -> first head
  if (!isTaggedPhrase && trimmed.includes(' / ')) {
    return trimmed.split(' / ')[0].replace(/\(.*?\)/g, '').trim();
  }

  return trimmed;
}

/**
 * Classifies any Arabic entry into one of 5 strict linguistic categories:
 * - dua: Politeness / prayer / greeting dialogue
 * - mesel: Proverb / aphorism (must match whole proverb, NEVER just a verb!)
 * - kalip: Multi-word structural frame / connector (must match whole frame!)
 * - tabir: Verbal idiom or collocation (must match verb + companion noun together!)
 * - single: Single verb (with or without harf-i cer), noun, adjective, or adverb
 */
export function classifyArabicEntry(word: string, typeTags: string[] = []): EntryClassification {
  const head = extractHeadExpression(word, typeTags);
  const lowerTags = typeTags.map((t) => t.toLocaleLowerCase('tr-TR'));

  // Extract trailing fixed preposition AFTER stripping harakat (preserving tatweel for بـ / لـ)
  const noHarakatHead = head
    .replace(ARABIC_DIACRITICS_NO_TATWEEL_RE, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const prepMatch = noHarakatHead.match(TRAILING_PREP_RE);
  const surfaceNoParens = stripDiacriticsPreserveAlef(head);
  const rawTokens = normalizeArabicText(noHarakatHead).split(/\s+/).filter(Boolean);

  let fixedPreposition = '';
  if (prepMatch && rawTokens.length <= 2) {
    fixedPreposition = prepMatch[1].trim();
  }

  const normalizedFull = normalizeArabicText(surfaceNoParens);
  const contentTokens = normalizeArabicText(surfaceNoParens)
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !ARABIC_STOPWORDS.has(t));

  // Determine whether this is a single-lemma entry (1 word, or 1 verb + 1 harf-i cer)
  const isSingleLemma =
    rawTokens.length <= 1 || (rawTokens.length === 2 && Boolean(fixedPreposition));

  let kind: ArabicEntryKind = 'single';

  if (lowerTags.some((t) => t.includes('dua') || t.includes('nezaket')) || KNOWN_DUA_RE.test(normalizedFull)) {
    kind = 'dua';
  } else if (lowerTags.includes('mesel') || KNOWN_MESEL_START_RE.test(normalizedFull)) {
    kind = 'mesel';
  } else if (lowerTags.includes('kalıp') || KNOWN_KALIP_START_RE.test(normalizedFull)) {
    kind = 'kalip';
  } else if (lowerTags.includes('tabir') || lowerTags.includes('eşdizim')) {
    kind = isSingleLemma ? 'single' : 'tabir';
  } else if (!isSingleLemma) {
    // Untagged multi-word entry: classify by length & structure
    if (rawTokens.length >= 5) {
      kind = 'mesel';
    } else if (contentTokens.length >= 2) {
      kind = 'tabir';
    } else {
      kind = 'kalip';
    }
  }

  const searchPhrase = surfaceNoParens.replace(/\s+(بـ|لـ)\s*$/u, '').trim();
  const firstNormToken = rawTokens[0] || '';
  // In Arabic grammar, the definite article "ال" NEVER attaches to a verb.
  // Exclude known Form VIII/X verb roots that literally start with الـ (very rare: التأم, التزم, التقى, التفت, التمس, التحق, التهب, التبس, التصق, التوى)
  const FORM8_AL_VERBS = /^(التام|التزم|التقي|التفت|التمس|التحق|التهب|التبس|التصق|التوي|التقط|التهم|التف|التجا|التحف|التحم|التاث|التذ)$/;
  const isDefiniteNoun =
    isSingleLemma &&
    !fixedPreposition &&
    firstNormToken.startsWith('ال') &&
    firstNormToken.length >= 4 &&
    !FORM8_AL_VERBS.test(firstNormToken);

  return {
    kind,
    isMultiWord: !isSingleLemma,
    isDefiniteNoun,
    searchPhrase,
    contentTokens,
    fixedPreposition,
  };
}

/**
 * Strips common Arabic proclitics/suffixes lightly for token-level comparison
 * while keeping stem identity intact (prevents false positives on unrelated words).
 */
function stripAttachedPronouns(normToken: string): string {
  if (normToken.length < 3) return normToken;
  let t = normToken;
  // Leading conjunction/preposition/article
  if (/^[وفبلك]ال/.test(t) && t.length >= 6) t = t.slice(3);
  else if (t.startsWith('ال') && t.length >= 5) t = t.slice(2);
  else if (/^[وفبل]/.test(t) && t.length >= 5) t = t.slice(1);

  // Trailing attached object/possessive pronouns (ه، ها، هم، هن، نا، كم)
  for (const suf of ['هما', 'هم', 'هن', 'كم', 'كن', 'ها', 'نا', 'ه']) {
    if (t.endsWith(suf) && t.length - suf.length >= 3) {
      t = t.slice(0, -suf.length);
      break;
    }
  }
  // Trailing accusative tanwin alif (e.g. حدا -> حد, دورا -> دور, جزءا -> جزء)
  if (t.endsWith('ا') && t.length >= 3) {
    const withoutAlif = t.slice(0, -1);
    if (withoutAlif.length >= 2) return withoutAlif;
  }
  return t;
}

/**
 * Generates conjugated variants for a SINGLE Arabic verb/word (Forms I-X).
 * Used ONLY for single-word entries or for the leading verb of a verbal idiom (paired with its object!).
 */
function generateSingleVerbConjugations(surfaceWord: string): string[] {
  const clean = stripDiacriticsPreserveAlef(surfaceWord).split(/\s+/)[0] || '';
  if (clean.length < 3) return [];
  const norm = normalizeArabicText(clean);
  const out = new Set<string>([clean]);

  // Form X: استـ -> يستـ / تستـ / نستـ
  if (norm.startsWith('است') && clean.length >= 6) {
    const tail = clean.slice(1);
    out.add(`ي${tail}`);
    out.add(`ت${tail}`);
    out.add(`ن${tail}`);
  } else if (norm.startsWith('ا') && clean.length >= 5) {
    // Form VII/VIII: انـ / افتـ
    const tail = clean.slice(1);
    out.add(`ي${tail}`);
    out.add(`ت${tail}`);
  } else if (clean.startsWith('ت') && clean.length >= 4) {
    // Form V/VI: تفعل / تفاعل -> يتفعل / تتفعل
    out.add(`ي${clean}`);
    out.add(`ت${clean}`);
  } else if (clean.startsWith('أ') && clean.length === 4) {
    // Form IV: أفعل -> يفعل / تفعل
    const stem = clean.slice(1);
    out.add(`ي${stem}`);
    out.add(`ت${stem}`);
  } else if (/^[يتن]/.test(clean) && clean.length >= 4) {
    // Already muzari -> also include sibling prefixes
    const stem = clean.slice(1);
    out.add(`ي${stem}`);
    out.add(`ت${stem}`);
    out.add(stem);
  } else if (clean.length === 3 || clean.length === 4) {
    // Form I / II / III / Quadriliteral mazi (e.g. هيمن -> يهيمن، تهيمن، وضع -> يضع، تضع، أثار -> يثير)
    if (clean.startsWith('و') && clean.length === 3) {
      out.add(`ي${clean.slice(1)}`);
      out.add(`ت${clean.slice(1)}`);
    } else {
      out.add(`ي${clean}`);
      out.add(`ت${clean}`);
    }
    out.add(`${clean}ت`);
  }

  return Array.from(out).slice(0, 4);
}

/**
 * Builds STRICT press search queries respecting the entry kind:
 * - dua: [] (never search newspapers for politeness/prayers)
 * - mesel: ONLY quoted whole proverb (NEVER lone verbs!)
 * - kalip: ONLY quoted whole frame (NEVER lone words!)
 * - tabir: ONLY full multi-word expression (with conjugated verb + companion noun kept TOGETHER!)
 * - single: verb+preposition pair first (if harf-i cerli), plus conjugated forms
 */
export function buildStrictPressQueries(
  word: string,
  forms = '',
  typeTags: string[] = []
): { classification: EntryClassification; queries: string[] } {
  const classification = classifyArabicEntry(word, typeTags);
  const { kind, searchPhrase, fixedPreposition } = classification;

  if (kind === 'dua') {
    return { classification, queries: [] };
  }

  const queries = new Set<string>();

  if (kind === 'mesel') {
    // Strict: ONLY search the full proverb phrase in quotes (or core 4 words if very long)
    const words = searchPhrase.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      queries.add(`"${words.slice(0, 6).join(' ')}"`);
      if (words.length > 4) {
        queries.add(`"${words.slice(0, 4).join(' ')}"`);
      }
    }
    return { classification, queries: Array.from(queries).slice(0, 2) };
  }

  if (kind === 'kalip') {
    // Strict: ONLY search the full multi-word structural frame in quotes
    const words = searchPhrase.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      queries.add(`"${words.join(' ')}"`);
      // If ends with preposition (e.g. "بغض النظر عن"), also search without trailing prep ("بغض النظر")
      if (words.length >= 3 && TRAILING_PREP_RE.test(searchPhrase)) {
        queries.add(`"${words.slice(0, -1).join(' ')}"`);
      }
    }
    return { classification, queries: Array.from(queries).slice(0, 2) };
  }

  if (kind === 'tabir') {
    // Strict: NEVER search the bare center verb alone! Always keep verb + companion noun(s) together!
    const words = searchPhrase.split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      queries.add(`"${words.join(' ')}"`);
      // Generate tense variations of the FIRST word WHILE KEEPING THE REST OF THE IDIOM ATTACHED
      const rest = words.slice(1).join(' ');
      const firstVariants = generateSingleVerbConjugations(words[0]);
      for (const v of firstVariants) {
        const combo = `${v} ${rest}`.trim();
        queries.add(`"${combo}"`);
        if (queries.size >= 3) break;
      }
      // If forms explicitly contains multi-word variations (e.g., "لقي حتفه / يلقى حتفه"), allow ONLY multi-word ones!
      if (forms) {
        for (const piece of forms.split(/[/،,\-|]+/)) {
          const cleaned = stripDiacriticsPreserveAlef(piece);
          if (cleaned.split(/\s+/).filter(Boolean).length >= 2) {
            queries.add(`"${cleaned}"`);
            if (queries.size >= 4) break;
          }
        }
      }
    }
    return { classification, queries: Array.from(queries).slice(0, 3) };
  }

  // kind === 'single'
  const baseToken = searchPhrase.split(/\s+/)[0] || '';
  if (fixedPreposition && !fixedPreposition.includes('ـ') && baseToken.length >= 2) {
    // Harf-i cerli verb: prioritize exact "verb + preposition" pairs first!
    queries.add(`"${baseToken} ${fixedPreposition}"`);
    const conj = generateSingleVerbConjugations(baseToken);
    for (const c of conj.slice(1, 3)) {
      queries.add(`"${c} ${fixedPreposition}"`);
    }
  } else if (baseToken.length >= 2) {
    queries.add(baseToken);
  }

  // Add single-word conjugated forms for single verbs/nouns
  if (forms) {
    for (const piece of forms.split(/[/،,\-|]+/)) {
      const cleaned = stripDiacriticsPreserveAlef(piece);
      if (cleaned.length >= 3 && !cleaned.includes(' ')) {
        queries.add(cleaned);
        if (queries.size >= 4) break;
      }
    }
  }

  if (queries.size < 2 && baseToken.length >= 3) {
    for (const c of generateSingleVerbConjugations(baseToken)) {
      queries.add(c);
      if (queries.size >= 3) break;
    }
  }

  return { classification, queries: Array.from(queries).slice(0, 3) };
}

/**
 * Checks if a single target Arabic word (or its Form I-X conjugation) appears in a list of normalized sentence tokens.
 */
function tokenMatchesTarget(sentToken: string, targetNorm: string): boolean {
  if (!sentToken || !targetNorm || targetNorm.length < 2) return false;
  if (sentToken === targetNorm) return true;

  const sentStem = stripAttachedPronouns(sentToken);
  const targetStem = stripAttachedPronouns(targetNorm);
  if (sentStem === targetStem) return true;
  if (sentToken === targetStem || sentStem === targetNorm) return true;

  // Prefix/suffix inflection tolerance for >= 3-letter roots (e.g. هيمن <-> يهيمن / تهيمن / هيمنت)
  if (targetStem.length >= 3) {
    if (
      sentStem === `ي${targetStem}` ||
      sentStem === `ت${targetStem}` ||
      sentStem === `ن${targetStem}` ||
      sentStem === `${targetStem}ت` ||
      sentStem === `${targetStem}وا` ||
      sentStem === `${targetStem}ون` ||
      sentStem === `${targetStem}ين` ||
      sentStem === `${targetStem}ات`
    ) {
      return true;
    }
    // Weak/Form IV/VIII/X stem match: استند -> يستند / استناد, أثار -> يثير, وضع -> يضع
    if (targetStem.startsWith('ا') && targetStem.length >= 4) {
      const tail = targetStem.slice(1);
      if (sentStem === `ي${tail}` || sentStem === `ت${tail}` || sentStem === `ن${tail}` || sentStem === `م${tail}`) {
        return true;
      }
    }
    if (targetStem.startsWith('و') && targetStem.length === 3) {
      const tail = targetStem.slice(1);
      if (sentStem === `ي${tail}` || sentStem === `ت${tail}` || sentStem === `ن${tail}`) {
        return true;
      }
    }
    // Hollow verb medial alef -> ya/waw (e.g. أثار -> يثير, قال -> يقول, زار -> يزور)
    if (targetStem.length === 3 && targetStem[1] === 'ا') {
      const r1 = targetStem[0];
      const r3 = targetStem[2];
      if (
        sentStem === `ي${r1}و${r3}` ||
        sentStem === `ت${r1}و${r3}` ||
        sentStem === `ي${r1}ي${r3}` ||
        sentStem === `ت${r1}ي${r3}`
      ) {
        return true;
      }
    }
    if (targetStem.length === 4 && targetStem[0] === 'ا' && targetStem[2] === 'ا') {
      const r1 = targetStem[1];
      const r3 = targetStem[3];
      if (sentStem === `ي${r1}ي${r3}` || sentStem === `ت${r1}ي${r3}` || sentStem === `م${r1}ي${r3}`) {
        return true;
      }
    }
  }

  return false;
}

/**
 * STRICT linguistic verifier: ensures a sentence truly uses the FULL expression
 * (never accepting a sentence that only contains the bare verb of an idiom/proverb/kalıp!).
 */
export function verifySentenceForEntry(
  sentence: string,
  word: string,
  forms = '',
  typeTags: string[] = []
): boolean {
  if (!sentence || sentence.trim().length < 12) return false;
  const classification = classifyArabicEntry(word, typeTags);
  const sentNorm = normalizeArabicText(sentence);
  const sentTokens = sentNorm.split(/\s+/).filter(Boolean);
  if (sentTokens.length < 3) return false;

  const phraseNorm = normalizeArabicText(classification.searchPhrase);

  // Fast exact phrase substring check
  if (phraseNorm.length >= 4 && sentNorm.includes(phraseNorm)) {
    return true;
  }

  const { kind, contentTokens } = classification;

  if (kind === 'dua') {
    // Must contain at least 2 content words (or all if 1-2) of the dua/greeting
    if (contentTokens.length === 0) return sentNorm.includes(phraseNorm);
    const needed = Math.min(2, contentTokens.length);
    let hits = 0;
    for (const ct of contentTokens) {
      if (sentTokens.some((st) => tokenMatchesTarget(st, ct))) hits++;
    }
    return hits >= needed;
  }

  if (kind === 'mesel') {
    // STRICT: Proverb must match AT LEAST 65% (min 2, or 3 if 4+ tokens) of its content words!
    // Never accept a sentence that only contains 1 verb/noun from the proverb!
    if (contentTokens.length <= 1) return sentNorm.includes(phraseNorm);
    const needed =
      contentTokens.length >= 4
        ? Math.max(3, Math.ceil(contentTokens.length * 0.65))
        : contentTokens.length;
    let hits = 0;
    for (const ct of contentTokens) {
      if (sentTokens.some((st) => tokenMatchesTarget(st, ct))) hits++;
    }
    return hits >= needed;
  }

  if (kind === 'kalip') {
    // STRICT: ALL content tokens of the kalıp MUST appear within tight proximity (span <= contentTokens.length + 3)
    const targetWords = phraseNorm.split(/\s+/).filter((t) => t.length >= 2);
    const checkTokens = contentTokens.length >= 2 ? contentTokens : targetWords;
    if (checkTokens.length === 0) return false;

    const matchPositions: number[][] = checkTokens.map((ct) => {
      const pos: number[] = [];
      sentTokens.forEach((st, idx) => {
        if (tokenMatchesTarget(st, ct)) pos.push(idx);
      });
      return pos;
    });
    if (matchPositions.some((p) => p.length === 0)) return false;
    if (matchPositions.length === 1) return true;

    // Verify all tokens appear within a tight window (<= 6 tokens apart)
    const maxSpan = checkTokens.length + 4;
    for (const startPos of matchPositions[0]) {
      const allClose = matchPositions.every((positions) =>
        positions.some((p) => Math.abs(p - startPos) <= maxSpan)
      );
      if (allClose) return true;
    }
    return false;
  }

  if (kind === 'tabir') {
    // STRICT: Idiom/collocation MUST match BOTH the leading word AND the companion noun(s) within tight proximity!
    // NEVER pass if only the bare center verb appears!
    if (contentTokens.length < 2) {
      return sentNorm.includes(phraseNorm);
    }
    const matchPositions: number[][] = contentTokens.map((ct) => {
      const pos: number[] = [];
      sentTokens.forEach((st, idx) => {
        if (tokenMatchesTarget(st, ct)) pos.push(idx);
      });
      return pos;
    });
    // Require ALL key tokens (if 2-3 content words) or at least N-1 (if 4+ content words), ALWAYS including the non-first anchor noun
    const missingCount = matchPositions.filter((p) => p.length === 0).length;
    if (contentTokens.length <= 3 && missingCount > 0) return false;
    if (contentTokens.length >= 4 && missingCount > 1) return false;

    const presentLists = matchPositions.filter((p) => p.length > 0);
    const maxSpan = contentTokens.length + 5;
    for (const anchor of presentLists[0]) {
      const withinWindow = presentLists.every((positions) =>
        positions.some((p) => Math.abs(p - anchor) <= maxSpan)
      );
      if (withinWindow) return true;
    }
    return false;
  }

  // kind === 'single': match base token OR any explicitly listed single-word conjugated/plural form
  const targetCandidates = new Set<string>();
  const primaryToken = phraseNorm.split(/\s+/)[0] || '';
  if (primaryToken.length >= 2) targetCandidates.add(primaryToken);

  if (forms) {
    // Strip plural/singular markers like "ج." / "م." and parentheses so "ج. أُسُودٌ، آسَادٌ" yields ["اسود", "اساد"]!
    const cleanedForms = forms
      .replace(/(?:^|[\s/،,(])(?:ج|م|مث)\.\s*/g, ' ')
      .replace(/[()[\]]/g, ' ');
    for (const piece of cleanedForms.split(/[/،,\-|\s]+/)) {
      const norm = normalizeArabicText(piece);
      if (norm.length >= 3) {
        targetCandidates.add(norm);
      }
    }
  }

  for (const cand of targetCandidates) {
    if (sentTokens.some((st) => tokenMatchesTarget(st, cand))) {
      return true;
    }
  }
  return false;
}

/**
 * Builds the unified, entry-kind-aware Arabic lexicography prompt for Gemini.
 * Guarantees:
 * - Single verbs -> 3rd-person masc. sing. harekeli MAZİ (+ fixed prep)
 * - Mesel / Kalıp / Tabir / Dua -> PRESERVE THE ENTIRE EXPRESSION intact (NEVER collapse to a lone verb!)
 * - Priority 1: Keep verified live media contexts if provided
 * - Priority 2: Search live Arabic media for the FULL expression (not its lone verb)
 * - Priority 3: Concise (1-2 sentence) literary / story / speech / economics / law / Fusha examples when not found in media
 */
export function buildUnifiedLexiconPrompt(params: {
  word: string;
  meaning?: string;
  forms?: string;
  classification: EntryClassification;
  preferredDomains: string[];
  preFetchedContexts: Array<{ sentence: string; source: string; date: string; url: string }>;
  allowedTypeTags: readonly string[];
  allowWebSearch: boolean;
  reanalyze?: boolean;
  preferredTags?: string[];
  uiLang?: 'tr' | 'en' | 'ar';
}): string {
  const {
    word,
    meaning,
    forms,
    classification,
    preferredDomains,
    preFetchedContexts,
    allowedTypeTags,
    reanalyze = false,
    preferredTags = [],
  } = params;

  const cleanPreferredTags = Array.from(
    new Set(preferredTags.filter((tag) => allowedTypeTags.includes(tag)))
  );
  const wantsFullEcnas = cleanPreferredTags.includes('Ecnâs');
  const requestedUserMeanings = (meaning || '')
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const hasMultipleUserMeanings = requestedUserMeanings.length >= 2;

  // DEDICATED EXHAUSTIVE ARABIC ECNÂS / HOMONYM & HOMOGRAPH LEXICOGRAPHY PROMPT:
  // Bypasses single-sense POS restrictions completely so Gemini sweeps ALL classical & modern
  // meanings (المشترك اللفظي + المثلثات اللغوية والأجناس + الأفعال والأسماء لنفس الرسم).
  if (wantsFullEcnas) {
    const bareNoHarakat = stripDiacriticsPreserveAlef(word);
    const bareSkeleton =
      classification.isDefiniteNoun && bareNoHarakat.startsWith('ال') && bareNoHarakat.length >= 4
        ? bareNoHarakat.slice(2)
        : bareNoHarakat;
    const userMeaningsNote =
      requestedUserMeanings.length > 0
        ? `\n- أشار المستخدم إلى المعاني التالية (أدرجها ضمن البطاقات وأضف إليها **جميع** المعاني والأجناس الأخرى الثابتة دون أن تقتصر عليها):\n  ${requestedUserMeanings.map((m, i) => `${i + 1}. ${m}`).join('\n  ')}`
        : '';

    return `أنت معجميّ عربيّ محقّق على مستوى (لسان العرب، القاموس المحيط، المعجم الوسيط، مثلث قطرب، وكتب الوجوه والنظائر والمشترك اللفظي).
الإدخال: "${word}"
الرسم المجرد من الحركات (الذي يجب استقصاؤه بالكامل): "${bareSkeleton}"${userMeaningsNote}

المهمة الإلزامية — استقصاء شامل وكامل لـ [الأجناس والمشترك اللفظي] (Ecnâs):
تجاهل أي حركات مرسومة على الإدخال وافحص الرسم المجرد "${bareSkeleton}" استقصاءً معجمياً شاملاً لتستخرج **كلّ** المعاني والوجوه الثابتة في العربية الفصحى (الكلاسيكية والقرآنية والأدبية والعصرية) عبر المحاور الأربعة الآتية معاً، **ولا تتوقف عند ٣ أو ٤ معانٍ أبداً** إذا كانت للكلمة معانٍ أكثر (أنتج من ٢ إلى ٢٠ بطاقة كاملة بحسب ما يثبت معجمياً للكلمة):

1. **المشترك اللفظي بنفس التشكيل والضبط** (كل المعاني المستقلة التي تشترك في اللفظ والحركات نفسها — مثل «عَيْنٌ»: العضو الباصر، نبع الماء، الجاسوس، الشخص/الذات، الشريف والسيد، الذهب والنقد، حرف العين، عين الشمس، حقيقة الشيء وجوهره، المطر المتواصل أياماً؛ أو «أُمَّةٌ»: الجماعة من الناس، الإمام المقتدى به، الدين والملة، الحين والزمن، القامة؛ أو «خَالٌ»: أخو الأم، الشامة، السحاب، اللواء، المتكبر).
2. **المثلثات اللغوية والأجناس باختلاف الحركات والشدّة لنفس الحروف** (مثل: بَرٌّ / بِرٌّ / بُرٌّ — سَلَمٌ / سِلْمٌ / سُلَّمٌ / سَلِمَ / سَلَّمَ — جَدٌّ / جِدٌّ — شَعْرٌ / شِعْرٌ — قَسْطٌ / قِسْطٌ — عَقْدٌ / عِقْدٌ — قَدْرٌ / قَدَرٌ / قِدْرٌ — حُكْمٌ / حَكَمٌ — عَلَمٌ / عِلْمٌ — دَيْنٌ / دِينٌ — جُنَّةٌ / جَنَّةٌ / جِنَّةٌ).
3. **اختلاف نوع الكلمة لنفس الرسم** (الاسم والصفة والفعل الثلاثي أو المزيد المشترك في الحروف ذاتها مثل: ذَهَبٌ اسم مقابل ذَهَبَ فعل، حَكَمَ فعل مقابل حُكْمٌ وحَكَمٌ اسم، عَلِمَ وعَلَّمَ مقابل عَلَمٌ وعِلْمٌ، عَقَدَ مقابل عَقْدٌ وعِقْدٌ).
4. **المعاني القرآنية والشرعية والاصطلاحية والأدبية والعصرية الراسخة** (لا تهمل المعاني المشهورة في التراث أو الصحافة المعاصرة، وتجنب فقط المعاني المختلقة أو غير الثابتة في المعاجم).

قواعد البناء الصارمة (مهم جداً):
- **قاعدة الجرد أولاً (Inventory-First):** في الحقل "meanings" في أعلى الـ JSON، اسرد أولاً **قائمة كاملة غير منقوصة** بكل قراءة ومعنى على حدة بصيغة «التشكيل: المعنى الموجز» (مثلاً: "عَيْنٌ: عضو الإبصار"، "عَيْنٌ: نبع الماء"، ...)، ثم أنشئ في المصفوفة "senses" **بطاقة مستقلة ومكتملة لكل عنصر من عناصر "meanings" بنسبة ١ إلى ١ دون حذف أي عنصر!**
- **لغة الشرح:** جميع الحقول النصية (meaning, meanings, nuance, prepositionUsages[].meaning, contexts[].note) يجب أن تكون **بالعربية الفصحى فقط** (أسلوب المعجم الوسيط الموجز والدقيق، بلا تركية أو إنجليزية نهائياً).
- **ضوابط كل بطاقة داخل "senses":**
  * "vocalizedWord": اللفظ المضبوط بالشكل الكامل الخاص بهذه البطاقة تحديداً (اسم مرفوع منوّن، أو فعل ماضٍ مفرد مذكر مع حرف جره الثابت إن لزم).
  * "meaning": تعريف معجمي موجز ودقيق بالعربية الفصحى لهذا المعنى وحده.
  * "nuance": فرق دلالي أو استعمال موجز بالعربية الفصحى (جملة قصيرة).
  * "typeTags": اختر بدقة من هذه القائمة الحرفية فقط (${allowedTypeTags.filter((t) => t !== 'Ecnâs').join(', ')}): للفعل ["Fiil"] أو ["Fiil", "Harf-i Cerli Fiil"]، وللاسم ["İsim"]، وللصفة ["Sıfat"]، وللظرف ["Zarf"]. لا تجمع Fiil و İsim داخل البطاقة الواحدة.
  * "morphology": {"root": "الجذر المفصول بمسافات مثل ع ي ن", "forms": "للاسم: المفرد / ج. الجمع — للفعل: الماضي / المضارع / الأمر / المصدر", "preposition": "حرف الجر الثابت إن وجد وإلا فارغ"}.
  * "prepositionUsages": للفعل المتعدي بحروف جر أدرج أبرزها مع معانيها بالفصحى، وللاسم اتركها [].
  * "synonyms": ٢–٣ مرادفات فصيحة مشكولة من نفس نوع الكلمة (واضحة ومطابقة لهذا المعنى تحديداً).
  * "antonyms": ١–٢ أضداد مشكولة إن وجد ضد طبيعي لهذا المعنى، وإلا [].
  * "contexts": أدرج **جملة واحدة** واضحة، طبيعية، فصيحة ومشكولة (١٠–٢٠ كلمة) تُبرز هذا المعنى وحده بشكل قاطع ("source": "Fusha Kullanım" أو "Edebiyat Kitabı"، "url": ""، "category": من Basın/Siyaset/Ekonomi/Hukuk/Edebiyat/Akademik، "note": ملاحظة سياقية قصيرة بالفصحى). إذا كان عدد البطاقات ٢–٤ يمكنك وضع ١–٢ جملة لكل بطاقة.
- اترك حقل "contexts" في المستوى الأعلى مصفوفة فارغة [] لتوفير المساحة لبطاقات "senses"، وضع في "canonicalWord" اللفظ الأشهر مشكولاً، وفي "typeTags" العلوية ["Ecnâs"] مع نوع البطاقة الأولى، وفي "domainTags": [].
- **الصورة التلقائية للأسماء المحسوسة فقط ("concreteVisual"):**
  * إذا كان المعنى الأساسي (البطاقة الأولى) **اسماً مادياً ملموساً قابلاً للتصوير الفوتوغرافي** (مثل حيوان، نبات، طعام، أداة، آلة، لباس، مبنى، معلم طبيعي، عضو جسد، مركبة)، فاجعل "isConcrete": true واكتب في "englishQuery" عنوان مقالة ويكيبيديا الإنجليزية الدقيق المفرد (مع التوضيح عند الالتباس، مثل "Human eye" أو "Date palm" أو "Lion" أو "Dallah") وفي "arabicTitle" عنوان ويكيبيديا العربية المفرد بلا حركات (مثل "أسد" أو "دلة").
  * أما الأفعال والأسماء المعنوية المجردة (مثل: حرية، اقتصاد، عدالة، فكرة، معاهدة، أمل) والصفات والظروف والتعابير والأمثال فاجعل "isConcrete": false واترك الحقلين فارغين "".

أرجع JSON صالحاً فقط دون أي نص خارجه:
{
  "canonicalWord": "",
  "vocalizedWord": "",
  "meaning": "",
  "meanings": [],
  "nuance": "",
  "typeTags": ["Ecnâs"],
  "domainTags": [],
  "concreteVisual": { "isConcrete": false, "englishQuery": "", "arabicTitle": "" },
  "morphology": { "root": "", "forms": "", "preposition": "" },
  "prepositionUsages": [],
  "synonyms": [],
  "antonyms": [],
  "contexts": [],
  "senses": [
    {
      "vocalizedWord": "",
      "meaning": "",
      "nuance": "",
      "typeTags": [],
      "morphology": { "root": "", "forms": "", "preposition": "" },
      "prepositionUsages": [],
      "synonyms": [],
      "antonyms": [],
      "contexts": [
        { "sentence": "", "source": "", "category": "", "date": "", "url": "", "note": "" }
      ]
    }
  ]
}`;
  }

  let userTagConstraintBlock = '';
  if (cleanPreferredTags.length > 0) {
    const wantsVerb =
      cleanPreferredTags.includes('Fiil') || cleanPreferredTags.includes('Harf-i Cerli Fiil');
    const wantsPrepVerb = cleanPreferredTags.includes('Harf-i Cerli Fiil');
    const wantsNoun = cleanPreferredTags.includes('İsim') && !wantsVerb;
    const wantsAdj = cleanPreferredTags.includes('Sıfat') && !wantsVerb;
    const wantsAdv = cleanPreferredTags.includes('Zarf') && !wantsVerb;
    const phraseTags = cleanPreferredTags.filter((t) =>
      ['Tabir', 'Kalıp', 'Mesel', 'Eşdizim', 'Dua / Nezaket'].includes(t)
    );

    const specificRules: string[] = [];
    if (wantsFullEcnas) {
      specificRules.push(
        `- Kullanıcı özellikle [Ecnâs] etiketini seçti: Bu kelimenin klasik ve modern Arapçadaki **BÜTÜN** yerleşik eşsesli ve çok anlamlı karşılıklarını (hem aynı harekeyle birden fazla anlam taşıyan **المشترك اللفظي** hem de aynı ünsüzlerle farklı harekeli okunan **الأجناس والمثلثات اللغوية** — örn. بَرّ / بِرّ / بُرّ، جَدّ / جِدّ، شَعْر / شِعْر، قِسْط / قَسْط veya عَيْنٌ için göz, pınar/kaynak, casus, bizzat/öz, ileri gelen/seçkin, güneş, altın/para, harf gibi) EKSİKSİZ biçimde "senses" dizisinde ayrı ayrı kartlar hâlinde listele (en fazla 12 karta kadar; kelimenin 6-10 yerleşik anlamı varsa 3-4'te kesme, HEPSİNİ ver!). HER BİR kart kendi doğru harekeli başlığına ("vocalizedWord"), Arapça Fusha tanımına ("meaning"), kısa nüansına ("nuance"), sözcük türüne ("typeTags"), kök ve çekim/çoğul bilgisine ("morphology"), varsa harf-i cerlerine ("prepositionUsages"), 2-3 eş anlamlısına ("synonyms"), varsa zıt anlamlısına ("antonyms") ve O MANAYI DOĞRUDAN ÖRNEKLEYEN harekeli Fusha bağlam cümlesine ("contexts") sahip olmalıdır!`
      );
    }
    if (phraseTags.length > 0) {
      specificRules.push(
        `- Kullanıcı [${phraseTags.join(', ')}] etiketini seçti: İfadeyi kesinlikle bu türde ve BÜTÜN hâliyle tahlil et; asla tek bir fiile indirgeme.`
      );
    } else if (wantsVerb) {
      specificRules.push(
        `- Kullanıcı [${cleanPreferredTags.join(', ')}] etiketini seçti: Bu kelimeyi KESİNLİKLE FİİL olarak tahlil et! "canonicalWord" harekeli 3. tekil eril MAZİ fiil olsun; "morphology.forms" 4 biçim ("الماضي / المضارع / الأمر / المصدر") olsun; "synonyms" ve "antonyms" fiil olsun; "typeTags" mutlaka ${
          wantsPrepVerb ? '["Fiil", "Harf-i Cerli Fiil"]' : '["Fiil"]'
        } içersin ve "İsim" ekleme.${
          wantsPrepVerb
            ? ' Ayrıca bu fiilin aldığı önemli harf-i cerleri ve her bir harf-i cerle kazandığı Arapça anlamları "prepositionUsages" dizisinde eksiksiz listele.'
            : ''
        }`
      );
    } else if (wantsNoun || wantsAdj || wantsAdv) {
      const targetPos = wantsNoun ? 'İSİM (اسم)' : wantsAdj ? 'SIFAT (صفة)' : 'ZARF (ظرف)';
      specificRules.push(
        `- Kullanıcı [${cleanPreferredTags.join(', ')}] etiketini seçti: Bu kelimeyi KESİNLİKLE ${targetPos} olarak tahlil et! ASLA fiile/maziye çevirme; "canonicalWord" harekeli tekil ${targetPos} hâli olsun; "morphology.forms" isim/sıfat biçimleri ("المفرد / ج. الجمع" veya müzekker/müennes/çoğul) olsun; ASLA fiil çekimi yazma; "typeTags" yalnızca [${cleanPreferredTags
          .map((t) => `"${t}"`)
          .join(', ')}] olsun ve "Fiil"/"Harf-i Cerli Fiil" YAZMA.`
      );
    }

    userTagConstraintBlock = `\n0. KULLANICININ SEÇTİĞİ ETİKET (EN YÜKSEK ÖNCELİKLİ KESİN KISIT):
   - Kullanıcı bu kayıt için özellikle şu etiket(ler)i seçti: [${cleanPreferredTags.join(', ')}]
   ${specificRules.join('\n   ')}
   - Aşağıdaki genel varsayılan kurallar bu seçimle çelişirse DAİMA kullanıcının seçtiği etiket geçerlidir!\n`;
  }

  const ecnasDirective = wantsFullEcnas
    ? `\n5. ECNÂS / BÜTÜN EŞSESLİLER KURALI ("senses" — EKSİKSİZ TAM LİSTE, 2–12 KART):
   - "Ecnâs" etiketi seçildiği için kelimenin sözlüklerde yerleşik **TÜM** eşsesli okuyuşlarını (farklı harekeli müstakil kelimeler dahil: المثلثات والأجناس) ve tüm ayrı manalarını (المشترك اللفظي) eksiksiz olarak "senses" dizisinde ayrı kartlar hâlinde ver (en yaygın 1. manayı üst düzey alanlara da yaz; en fazla 12 kart).
   - HER bir sense nesnesi eksiksiz olsun: { "vocalizedWord", "meaning", "nuance", "typeTags", "morphology": { "root", "forms", "preposition" }, "prepositionUsages", "synonyms", "antonyms", "contexts": [...] }.
   - 2–4 kart varsa her kartta 1–2 kısa harekeli Fusha cümle, 5+ kart varsa JSON'un eksiksiz bitmesi için her kartta 1 adet çok net ve kısa (10–20 kelime) harekeli Fusha örnek cümle yaz; cümle YALNIZCA o kartın manasını göstermelidir.`
    : hasMultipleUserMeanings
    ? `\n5. KULLANICININ GİRDİĞİ ÇOKLU MANALAR ("senses" — HER MANA İÇİN AYRI TAM KART):
   - Kullanıcı bu kelime için şu ${requestedUserMeanings.length} ayrı manayı belirtti:
     ${requestedUserMeanings.map((m, i) => `${i + 1}. ${m}`).join('\n     ')}
   - "senses" dizisinde BU MANALARIN HER BİRİ için ayrı ve eksiksiz bir kart nesnesi üret (Arapça Fusha tanım, nüans, o manaya ait morfoloji/çoğul/çekim, harf-i cerler, eş/zıt anlamlılar ve o manayı doğrudan örnekleyen 1–2 harekeli Fusha cümle!).`
    : `\n5. ECNÂS / ÇOK ANLAMLILIK KURALI ("senses" — İHTİYATLI):
   - "Ecnâs" etiketi SEÇİLMEMİŞTİR. Varsayılan olarak kelimenin tek bir ana manasına odaklan ve "senses": [] bırak.
   - ANCAK kelime günlük ve modern Arapçada herkesçe çok yaygın kullanılan, birbirinden tamamen ayrı 2–3 ana manaya sahipse (örn. عَيْن: göz / pınar / casus; سَاعَة: saat / kıyamet; دَار: ev / dönmek; ضَرَبَ: vurmak / örnek vermek; عَقْد: sözleşme / on yıl / kolye) yalnızca bu en yaygın 2–3 manayı eksiksiz kart nesneleri hâlinde "senses" dizisine ekleyebilirsin (her biri kendi Arapça tanımı, morfolojisi, eş/zıt anlamları ve 1–2 Fusha bağlam cümlesiyle birlikte). Nadir/arkaik manaları ekleme!`;

  const outputLangDirective = `\n4. لغة الشرح (العربية الفصحى دائماً — إلزامي مهما كانت لغة الواجهة!):
   - اكتب الحقول التالية **باللغة العربية الفصحى فقط** (أسلوب المعجم الوسيط: تعريف معجمي موجز ودقيق وواضح، وبلا ترجمة تركية أو إنجليزية نهائياً):
     * "meaning": المعنى الأساسي المختصر والدقيق بالعربية الفصحى.
     * "meanings": مصفوفة المعاني (طابقها مع معاني "senses" إن وُجدت، وإلا فاجعلها من عنصر واحد يطابق "meaning").
     * "nuance": ملاحظة الاستعمال والفروق الدقيقة بالعربية الفصحى المختصرة.
     * "prepositionUsages[].meaning": المعنى المكتسب مع كل حرف جر بالعربية الفصحى المختصرة.
     * "contexts[].note": ملاحظة سياقية موجزة بالعربية الفصحى.
     * وكذلك جميع الحقول النصية داخل كل عنصر في "senses[]" (meaning, nuance, prepositionUsages[].meaning, contexts[].note) يجب أن تكون بالعربية الفصحى فقط.
   - أبقِ قيم "typeTags" (سواءً في المستوى الأعلى أو داخل "senses[]") حرفياً من القائمة المسموح بها أعلاه (${allowedTypeTags.join(', ')}) دون ترجمتها.`;

  const { kind } = classification;
  const preferredList =
    preferredDomains.length > 0
      ? preferredDomains.slice(0, 6).join(', ')
      : 'aljazeera.net, aawsat.com, bbc.com/arabic, alaraby.co.uk, almajalla.com';

  const preFetchedBlock =
    preFetchedContexts.length > 0
      ? `\nCanlı Arap basınından az önce çekilen GERÇEK ve DOĞRULANMIŞ haber cümleleri:\n${preFetchedContexts
          .map((c, i) => `${i + 1}. [${c.source} | ${c.date}] "${c.sentence}" (URL: ${c.url})`)
          .join('\n')}\n`
      : '';

  // Entry-kind-specific Rule 1 (Canonical Word, Strict POS Fiil vs İsim & Morphology)
  let canonicalRule = '';
  if (kind === 'single' && classification.isDefiniteNoun) {
    canonicalRule = `1. KESİN İSİM / SIFAT KURALI (EL-TAKILI KELİME — FİİL OLAMAZ!):
   - Bu kelime başında **"الـ" (harf-i tarif)** taşımaktadır. Arapça dilbilgisinde başında "الـ" bulunan bir kelime KESİNLİKLE FİİL OLAMAZ!
   - ASLA "الـ" takısını kaldırıp fiile/maziye çevirme (örn. "الأسد" → ASLA "أَسَدَ" fiili yapma; doğru sözlük hâli "أَسَدٌ" veya "الأَسَدُ", anlamı "aslan"dır!).
   - "canonicalWord": Harekeli tekil isim/sıfat hâli (örn. "الأَسَدُ" veya "مُعَاهَدَةٌ").
   - "typeTags": Yalnızca ["İsim"] veya ["Sıfat"] yaz. "Fiil" veya "Harf-i Cerli Fiil" YAZILMASI KESİNLİKLE YASAKTIR!
   - "morphology.root": 3 veya 4 harfli boşluklu kök (örn. "أ س د").
   - "morphology.forms": Tekil ve çoğul ("المفرد / ج. الجمع", örn. "أَسَدٌ / ج. أُسُودٌ، آسَادٌ"); sıfat ise müzekker/müennes/çoğul. ASLA mazi/muzari/emir fiil çekimi yazma!
   - "morphology.preposition": "" ve "prepositionUsages": [].
   - "synonyms": Aynı türden (isimse isim, sıfatsa sıfat) 2-4 harekeli Arapça eş anlamlı (örn. "لَيْثٌ"، "غَضَنْفَرٌ"، "ضِرْغَامٌ").
   - "antonyms": Aynı türden 1-3 harekeli Arapça zıt anlamlı (somut varlık adının doğal zıt anlamlısı yoksa [] bırak).`;
  } else if (kind === 'single') {
    canonicalRule = `1. SÖZCÜK TÜRÜ AYRIMI (FİİL vs İSİM / SIFAT / ZARF — ÇOK KRİTİK!), NORMALİZASYON & MORFOLOJİ:
   - Bu TEKİL bir sözcüktür. ÖNCE kelimenin Modern Standart Arapçadaki **EN YAYGIN, BİRİNCİL** sözcük türünü (Fiil / İsim / Sıfat / Zarf) belirle.
   - **BİRİNCİL ANLAM KURALI:** Harekelenmemiş 3 harfli bir sözcük hem çok yaygın bir İSİM (örn. أسد = aslan, بحر = deniz, جبل = dağ, شمس = güneş, قمر = ay, كتاب = kitap, بيت = ev, رجل = adam, قلم = kalem) hem de çok nadir/arkaik bir fiil olarak okunabiliyorsa, kullanıcı açıkça fiil anlamı ("-mek/-mak") yazmadıkça **DAİMA YAYGIN İSİM ANLAMINI SEÇ**; yaygın bir ismi asla nadir bir mazi fiile çevirme!
   - **A) EĞER İSİM, SIFAT VEYA ZARF İSE** (somut/soyut adlar, başında الـ olanlar, tenvinli veya kapalı te "ة" ile biten adlar, ism-i fâil/mef'ûl/mekân, nispet sıfatı "ـيّ/ـيّة", kırık/düzenli çoğullar, kavramsal mastar-isimler — örn. أَسَد aslan, اِقْتِصَاد ekonomi, مُعَاهَدَة antlaşma, تَقْرِير rapor, تَضَخُّم enflasyon, مَشْرُوع proje, مَرِن esnek):
     * ASLA fiile/maziye dönüştürme! "canonicalWord" alanına harekeli tekil sözlük hâlini yaz (örn. "أَسَدٌ", "مُعَاهَدَةٌ").
     * "typeTags": Yalnızca ["İsim"] veya ["Sıfat"] veya ["Zarf"] yaz; ASLA "Fiil" veya "Harf-i Cerli Fiil" ekleme!
     * "morphology.root": 3 veya 4 harfli boşluklu kök (örn. "أ س د" veya "ع ه د").
     * "morphology.forms": İsim ise tekil ve çoğul ("المفرد / ج. الجمع", örn. "أَسَدٌ / ج. أُسُودٌ", "تَقْرِيرٌ / ج. تَقَارِيرُ"); sıfat ise müzekker/müennes/çoğul. ASLA fiil çekimi (mazi/muzari/emir) yazma!
     * "morphology.preposition": "" ve "prepositionUsages": [] (sabit harf-i cerli sıfat/isim kalıbı değilse).
     * "synonyms": Aynı sözcük türünden (isimse isim, sıfatsa sıfat) 2-4 harekeli Arapça eş anlamlı.
     * "antonyms": Aynı sözcük türünden 1-3 harekeli Arapça zıt anlamlı (doğal zıt anlamlısı yoksa []).
   - **B) EĞER GERÇEKTEN FİİL İSE** (yaygın mazi/muzari/emir çekimi veya harf-i cerli fiil, örn. كتب، يكتب، أَدْلَى بِـ، يستهدف، استهداف):
     * "canonicalWord": 3. tekil eril harekeli **MAZİ** hâli (tek sabit harf-i ceri varsa sonuna ekle, örn. "أَدْلَى بِـ", "هَيْمَنَ عَلَى").
     * "typeTags": Sabit harf-i ceri varsa ["Fiil", "Harf-i Cerli Fiil"], harf-i cersizse ["Fiil"] yaz; ASLA "İsim" ekleme!
     * "morphology.root": 3 veya 4 harfli boşluklu kök (örn. "د ل و").
     * "morphology.forms": HER ZAMAN TAM 4 BİÇİM harekeli olarak: "الماضي / المضارع / الأمر / المصدر" (örn. "أَدْلَى / يُدْلِي / أَدْلِ / إِدْلَاء").
     * "prepositionUsages": Aldığı her harf-i cer için {"preposition":"...","meaning":"..."} yaz; harf-i cersiz fiilse [] ve "morphology.preposition": "".
     * "synonyms": Mazi fiil hâlinde 2-4 harekeli Arapça eş anlamlı fiil.
     * "antonyms": Mazi fiil hâlinde 1-3 harekeli Arapça zıt anlamlı fiil (yoksa []).`;
  } else if (kind === 'tabir') {
    canonicalRule = `1. TABİR / EŞDİZİM BÜTÜNLÜĞÜ ("canonicalWord"):
   - Bu çok kelimeli bir TABİR / EŞDİZİM ifadesidir! ASLA içindeki tek bir fiile indirgeme; İFADENİN TAMAMINI harekeli olarak "canonicalWord" alanına yaz (fiil ile başlıyorsa yalnızca fiil kısmını mazi yapıp ifadenin kalanını AYNEN koru, örn: "لَقِيَ حَتْفَهُ", "وَضَعَ حَدًّا لِـ").
   - "morphology.root": İfadenin anahtar kelimesinin kökü (veya boş "").
   - "morphology.forms": Yalnızca ifadenin bütün hâlindeki çekimini yaz (örn: "لَقِيَ حَتْفَهُ / يَلْقَى حَتْفَهُ"); tek başına çıplak fiil çekimi YAZMA!
   - "prepositionUsages": Bu kalıbın kullandığı sabit harf-i cer varsa anlamıyla yaz, yoksa [].`;
  } else if (kind === 'kalip') {
    canonicalRule = `1. KALIP İFADE BÜTÜNLÜĞÜ ("canonicalWord"):
   - Bu çok kelimeli bir KALIP / BAĞLAÇ yapısıdır! ASLA içindeki tek bir kelimeye veya fiile indirgeme; KALIBIN TAMAMINI harekeli olarak "canonicalWord" alanına yaz (örn: "بِغَضِّ النَّظَرِ عَنْ", "فِي ظِلِّ", "عَلَى الرَّغْمِ مِنْ").
   - "morphology.root": Kalıbın merkez kelimesinin kökü (veya "").
   - "morphology.forms": Boş "" bırak veya yalnızca kalıbın bütün varyasyonlarını yaz.
   - "prepositionUsages": Kalıbın bitiştiği harf-i cer ve anlamı varsa yaz, yoksa [].`;
  } else if (kind === 'mesel') {
    canonicalRule = `1. MESEL / ATASÖZÜ BÜTÜNLÜĞÜ ("canonicalWord"):
   - Bu bir MESEL (atasözü / kıssa-i mesel) ifadesidir! ASLA içindeki tek bir fiile veya kelimeye indirgeme; MESELİN TAMAMINI harekeli olarak AYNEN "canonicalWord" alanına yaz!
   - "morphology.root": "" bırak (veya anahtar kök). "morphology.forms": "" bırak (asla çıplak fiil çekimi yazma!).
   - "prepositionUsages": [].`;
  } else {
    canonicalRule = `1. DUA / NEZAKET BÜTÜNLÜĞÜ ("canonicalWord"):
   - Bu bir DUA / NEZAKET ifadesidir! İFADENİN TAMAMINI harekeli olarak "canonicalWord" alanına yaz, asla tek bir fiile indirgeme.
   - "morphology.root": "", "morphology.forms": "", "prepositionUsages": [].`;
  }

  // Entry-kind-specific Rule 3 (Fast, high-quality Fusha / press-style & literary examples)
  let contextRule = '';
  if (kind === 'dua') {
    contextRule = `3. BAĞLAM ÖRNEKLERİ (DUA / NEZAKET — ZORUNLU 2 ÖRNEK):
   - Günlük Fusha konuşmada bu ifadenin geçtiği durum + karşı cevabı içeren TAM 2 adet KISA (1-2 cümle, max ~25 kelime) harekeli Fusha DİYALOG örneği yaz.
   - "source": "Fusha Diyalog", "url": "", "note": Hangi durumda söylendiği ve cevabın anlamı.`;
  } else {
    contextRule = `3. BAĞLAM ÖRNEKLERİ (ZORUNLU — HER ZAMAN TAM 2 ÖRNEK ÜRET!):
   - "contexts" dizisini ASLA boş bırakma! Hedef kelimeyi/ifadeyi${
     kind === 'mesel' || kind === 'kalip' || kind === 'tabir'
       ? ' (ifadenin TAMAMINI eksiksiz biçimde!)'
       : ' (sabit harf-i ceri varsa onunla birlikte)'
   } doğal, akıcı ve doğru biçimde kullanan TAM 2 adet KISA (12–28 kelime) harekeli Fusha Arapça örnek cümle yaz:
     * 1. örnek: Güncel Arap basını / haber üslubunda ("source": "Fusha Kullanım").
     * 2. örnek: Edebiyat, iktisat, hukuk veya akademik kitap üslubunda ("source": "Edebiyat Kitabı" veya "Fusha Kullanım").
   - Tüm örneklerde "url": "" bırak, "category" alanına uygun alanı (Basın/Siyaset/Ekonomi/Hukuk/Edebiyat/Akademik) ve "note" alanına kısa kullanım notu ekle.`;
  }

  return `Sen uzman bir Arapça sözlükbilimci (El-Mu'cemü'l-Vasît / Lisânü'l-Arab düzeyinde) ve Fusha üslup uzmanısın.
Girdi: "${word}"
Tür sınıfı: ${kind.toUpperCase()}
${cleanPreferredTags.length > 0 ? `Kullanıcının seçtiği etiket(ler): ${cleanPreferredTags.join(', ')}` : ''}
${meaning ? `Kullanıcı anlam ipucu (yalnızca Arapça kelimeyle uyumluysa ipucu olarak kullan; ilgisizse yok say ve Arapça kelimenin gerçek Arapça tanımını yaz): "${meaning}"` : ''}
${forms && kind === 'single' && !reanalyze ? `Bilinen çekimler: "${forms}"` : ''}
${reanalyze ? 'MOD: BAĞIMSIZ TASHİH — Önceki hatalı kayıt verilerini dikkate almadan (ancak kullanıcının açıkça seçtiği etiket varsa ona kesinlikle uyarak) başlık biçimini, Arapça tanım(lar)ı, kökü, çekimleri, harf-i cerleri, eş anlamlıları ve zıt anlamlıları sıfırdan doğru biçimde üret.' : ''}
Tercih edilen gazeteler: ${preferredList}
${preFetchedBlock}
KESİN KURALLAR:${userTagConstraintBlock}
${canonicalRule}
2. SIKI ETİKETLEME ("typeTags"):
   - Yalnızca şu listeden KESİN uyanları seç: ${allowedTypeTags.join(', ')}
   - Fiil ve İsim etiketlerini AYNI ANDA verme; tekil kelimede asıl sözcük türünü (veya kullanıcının seçtiği türü) kullan.
   - Uymuyorsa [] boş bırak; "domainTags" daima [] olsun.
${contextRule}${outputLangDirective}${ecnasDirective}
6. SOMUT İSİM GÖRSEL KURALI ("concreteVisual"):
   - Kelime **yalnızca somut, fiziksel, fotoğraflanabilir bir İSİM / VARLIK / EŞYA** ise (hayvan, bitki, meyve, yemek, alet, eşya, giysi, müzik aleti, bina, taşıt, doğal yer şekli, organ — örn. أَسَدٌ، قَلَمٌ، كِتَابٌ، رُمَّانٌ، جَمَلٌ، سَيْفٌ، فِنْجَانٌ، مَسْجِدٌ، جَبَلٌ، عُودٌ، سَفِينَةٌ، سَاعَةٌ):
     * "isConcrete": true
     * "englishQuery": O somut varlığın İngilizce Wikipedia'daki tam ve tekil madde başlığı (anlam belirsizliği varsa parantezle netleştir; örn. "Lion", "Fountain pen", "Pomegranate", "Date palm", "Camel", "Dallah", "Oud", "Hourglass", "Crane (bird)").
     * "arabicTitle": O somut varlığın harekesiz Arapça Wikipedia madde başlığı (örn. "أسد", "رمان", "قلم", "دلة").
   - Kelime **FİİL**, **soyut isim** (حرية، عدالة، اقتصاد، سياسة، تضخم، معاهدة، فكرة، أمل، نجاح، علاقة، نظام، مبدأ، وقت), **sıfat**, **zarf**, **tabir**, **kalıp**, **mesel** veya **dua** ise KESİNLİKLE "concreteVisual": { "isConcrete": false, "englishQuery": "", "arabicTitle": "" } döndür!

YALNIZCA geçerli JSON döndür:
{
  "canonicalWord": "",
  "vocalizedWord": "",
  "meaning": "",
  "meanings": [],
  "nuance": "",
  "typeTags": [],
  "domainTags": [],
  "concreteVisual": { "isConcrete": false, "englishQuery": "", "arabicTitle": "" },
  "morphology": { "root": "", "forms": "", "preposition": "" },
  "prepositionUsages": [],
  "synonyms": [],
  "antonyms": [],
  "contexts": [
    {
      "sentence": "",
      "source": "",
      "category": "",
      "date": "",
      "url": "",
      "note": ""
    }
  ],
  "senses": [
    {
      "vocalizedWord": "",
      "meaning": "",
      "nuance": "",
      "typeTags": [],
      "morphology": { "root": "", "forms": "", "preposition": "" },
      "prepositionUsages": [],
      "synonyms": [],
      "antonyms": [],
      "contexts": [
        { "sentence": "", "source": "", "category": "", "date": "", "url": "", "note": "" }
      ]
    }
  ]
}`;
}

/**
 * Lightweight, ~1-second prompt when the user clicks "Yeni Örnek Üret" on a word card.
 * Generates 2 fresh, distinct Fusha Arabic example sentences in strict JSON.
 */
export function buildFreshContextsPrompt(params: {
  word: string;
  meaning?: string;
  forms?: string;
  classification: EntryClassification;
  uiLang?: 'tr' | 'en' | 'ar';
}): string {
  const { word, meaning = '', forms = '', classification } = params;
  const isDua = classification.kind === 'dua';
  const noteLang = 'اكتب حقل "note" دائماً باللغة العربية الفصحى المختصرة والواضحة.';

  return `Sen uzman bir Arapça dilbilimci ve üslupçusun.
Kelime/İfade: "${word}"${meaning ? ` (Anlam: ${meaning})` : ''}${forms ? ` | Çekimler: ${forms}` : ''}

GÖREV:
- ${
    isDua
      ? 'Günlük Fusha konuşmada bu ifadenin geçtiği durum + karşı cevabı içeren TAM 2 farklı, kısa harekeli Fusha DİYALOG örneği yaz ("source": "Fusha Diyalog").'
      : `Bu kelimeyi/ifadeyi${
          classification.isMultiWord ? ' (ifadenin TAMAMINI eksiksiz biçimde!)' : ''
        } doğal, akıcı ve doğru biçimde kullanan TAM 2 farklı, kısa (12–28 kelime) harekeli Fusha Arapça örnek cümle yaz (biri güncel haber/basın üslubunda, biri edebiyat/akademik/kitap üslubunda olsun).`
  }
- "url" her zaman "" olsun; "source" için "${isDua ? 'Fusha Diyalog' : 'Fusha Kullanım'}" veya "Edebiyat Kitabı" yaz.
- "category" için şunlardan birini seç: Basın, Siyaset, Ekonomi, Hukuk, Edebiyat, Akademik.
- ${noteLang}

YALNIZCA geçerli JSON döndür:
{
  "contexts": [
    { "sentence": "", "source": "", "category": "", "date": "", "url": "", "note": "" }
  ]
}`;
}
