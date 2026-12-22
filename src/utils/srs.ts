import type { DueStats, SRSRating, SRSState, WordEntry } from '../types/kelimat';
import type { UILang } from '../i18n/translations';

const MIN_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Exact Anki v3 SM-2 Default Scheduler Parameters
 * - Learning steps: 1 min -> 10 min -> graduates at 1 day (Easy = 4 days)
 * - Relearning step (on review lapse): 10 min -> recovers to max(1d, 25% of prior interval)
 * - Day rollover anchored at 04:00 local time (Anki's nextDayStartsAt = 4)
 * - Learn-ahead window: 20 minutes (Anki's default learnAheadSecs = 1200)
 */
export const ANKI_LEARNING_STEPS_MIN = [1, 10] as const;
export const ANKI_RELEARNING_STEPS_MIN = [10] as const;
export const ANKI_GRADUATING_INTERVAL_DAYS = 1;
export const ANKI_EASY_INTERVAL_DAYS = 4;
export const ANKI_STARTING_EASE = 2.5;
export const ANKI_MIN_EASE = 1.3;
export const ANKI_MAX_EASE = 3.0;
export const ANKI_HARD_MULTIPLIER = 1.2;
export const ANKI_EASY_BONUS = 1.3;
export const ANKI_LAPSE_NEW_INTERVAL_MULT = 0.25;
export const ANKI_DAY_ROLLOVER_HOUR = 4;
export const ANKI_LEARN_AHEAD_MS = 20 * MIN_MS;
export const DEFAULT_DAILY_NEW_LIMIT = 20;

const DAILY_NEW_LIMIT_KEY = 'kelimat_anki_daily_new_limit';
const REMINDER_ENABLED_KEY = 'kelimat_anki_reminder_enabled';
const REMINDER_SNOOZE_KEY = 'kelimat_anki_reminder_snooze_until';
const REMINDER_LAST_NOTIF_KEY = 'kelimat_anki_reminder_last_notif';

export function getSavedDailyNewLimit(): number {
  try {
    const raw = Number(localStorage.getItem(DAILY_NEW_LIMIT_KEY));
    if (Number.isFinite(raw) && raw >= 0 && raw <= 9999) return Math.floor(raw);
  } catch {
    // ignore storage errors
  }
  return DEFAULT_DAILY_NEW_LIMIT;
}

export function saveDailyNewLimit(limit: number): void {
  try {
    localStorage.setItem(DAILY_NEW_LIMIT_KEY, String(Math.max(0, Math.floor(limit))));
  } catch {
    // ignore
  }
}

export function getReminderEnabled(): boolean {
  try {
    return localStorage.getItem(REMINDER_ENABLED_KEY) === '1';
  } catch {
    return false;
  }
}

export function setReminderEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(REMINDER_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function getReminderSnoozeUntil(): number {
  try {
    const val = Number(localStorage.getItem(REMINDER_SNOOZE_KEY) || 0);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function snoozeReminder(hours = 4): void {
  try {
    localStorage.setItem(REMINDER_SNOOZE_KEY, String(Date.now() + hours * 60 * 60 * 1000));
  } catch {
    // ignore
  }
}

export function getLastBrowserNotifAt(): number {
  try {
    const val = Number(localStorage.getItem(REMINDER_LAST_NOTIF_KEY) || 0);
    return Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

export function markBrowserNotifSent(now = Date.now()): void {
  try {
    localStorage.setItem(REMINDER_LAST_NOTIF_KEY, String(now));
  } catch {
    // ignore
  }
}

/**
 * Returns the local timestamp for the start of the current Anki study day (04:00 AM).
 */
export function getAnkiStudyDayStart(now = Date.now()): number {
  const dt = new Date(now);
  const start = new Date(
    dt.getFullYear(),
    dt.getMonth(),
    dt.getDate(),
    ANKI_DAY_ROLLOVER_HOUR,
    0,
    0,
    0
  );
  if (dt.getHours() < ANKI_DAY_ROLLOVER_HOUR) {
    start.setDate(start.getDate() - 1);
  }
  return start.getTime();
}

/**
 * Schedules a day-based review interval anchored to Anki's 04:00 AM day rollover
 * so a 1-day card reviewed at 23:30 becomes due tomorrow morning at 04:00.
 */
export function scheduleDaysFromNow(days: number, now = Date.now()): number {
  const dayStart = getAnkiStudyDayStart(now);
  return dayStart + Math.max(1, Math.round(days)) * DAY_MS;
}

export function formatMinutesLabel(minutes: number, lang: UILang = 'tr'): string {
  const m = Math.max(1, Math.round(minutes));
  if (lang === 'en') return `${m}m`;
  if (lang === 'ar') return `${m}د`;
  return `${m}dk`;
}

export function formatIntervalLabel(days: number, lang: UILang = 'tr'): string {
  const d = Math.max(1, Math.round(days));
  if (d < 30) {
    if (lang === 'en') return `${d}d`;
    if (lang === 'ar') return `${d}ي`;
    return `${d}g`;
  }
  if (d < 365) {
    const months = d / 30;
    const val =
      months >= 10 || Number.isInteger(months)
        ? String(Math.round(months))
        : months.toFixed(1).replace('.0', '');
    if (lang === 'en') return `${val}mo`;
    if (lang === 'ar') return `${val}ش`;
    return `${val}ay`;
  }
  const years = (d / 365).toFixed(1).replace('.0', '');
  if (lang === 'en') return `${years}y`;
  if (lang === 'ar') return `${years}س`;
  return `${years}yıl`;
}

export function formatRelativeTime(
  targetTs: number,
  lang: UILang = 'tr',
  now = Date.now()
): string {
  const diffMs = targetTs - now;
  if (diffMs <= 30_000) {
    if (lang === 'en') return 'now';
    if (lang === 'ar') return 'الآن';
    return 'şimdi';
  }
  const diffMin = Math.ceil(diffMs / MIN_MS);
  if (diffMin < 60) {
    if (lang === 'en') return `in ${diffMin}m`;
    if (lang === 'ar') return `بعد ${diffMin} د`;
    return `${diffMin} dk sonra`;
  }
  const diffHours = Math.round(diffMs / (60 * MIN_MS));
  if (diffHours < 24) {
    if (lang === 'en') return `in ${diffHours}h`;
    if (lang === 'ar') return `بعد ${diffHours} س`;
    return `${diffHours} saat sonra`;
  }
  const diffDays = Math.round(diffMs / DAY_MS);
  if (diffDays === 1) {
    if (lang === 'en') return 'tomorrow';
    if (lang === 'ar') return 'غداً';
    return 'yarın';
  }
  if (lang === 'en') return `in ${diffDays}d`;
  if (lang === 'ar') return `بعد ${diffDays} ي`;
  return `${diffDays} gün sonra`;
}

export function formatRelativeTimeTR(targetTs: number, now = Date.now()): string {
  return formatRelativeTime(targetTs, 'tr', now);
}

export function createInitialSRS(): SRSState {
  return {
    status: 'new',
    nextReview: Date.now(),
    interval: 0,
    easeFactor: ANKI_STARTING_EASE,
    reps: 0,
    lapses: 0,
    stepIndex: 0,
  };
}

export function normalizeSRS(raw?: Partial<SRSState> | null): SRSState {
  const base = createInitialSRS();
  if (!raw || typeof raw !== 'object') return base;
  const status =
    raw.status === 'learning' || raw.status === 'review' || raw.status === 'relearning'
      ? raw.status
      : 'new';
  const easeFactor =
    typeof raw.easeFactor === 'number' && Number.isFinite(raw.easeFactor)
      ? Math.min(ANKI_MAX_EASE, Math.max(ANKI_MIN_EASE, raw.easeFactor))
      : ANKI_STARTING_EASE;
  return {
    status,
    nextReview:
      typeof raw.nextReview === 'number' && Number.isFinite(raw.nextReview)
        ? raw.nextReview
        : base.nextReview,
    interval:
      typeof raw.interval === 'number' && Number.isFinite(raw.interval) && raw.interval >= 0
        ? raw.interval
        : 0,
    easeFactor,
    reps: typeof raw.reps === 'number' && Number.isFinite(raw.reps) ? Math.max(0, Math.floor(raw.reps)) : 0,
    lapses:
      typeof raw.lapses === 'number' && Number.isFinite(raw.lapses) ? Math.max(0, Math.floor(raw.lapses)) : 0,
    stepIndex:
      typeof raw.stepIndex === 'number' && Number.isFinite(raw.stepIndex)
        ? Math.max(0, Math.floor(raw.stepIndex))
        : 0,
    prevInterval:
      typeof raw.prevInterval === 'number' && Number.isFinite(raw.prevInterval) && raw.prevInterval > 0
        ? raw.prevInterval
        : undefined,
    lastReviewedAt:
      typeof raw.lastReviewedAt === 'number' && Number.isFinite(raw.lastReviewedAt)
        ? raw.lastReviewedAt
        : undefined,
  };
}

export function calculateNextSRS(
  srs: Partial<SRSState> | undefined,
  rating: SRSRating,
  now = Date.now(),
  lang: UILang = 'tr'
): { srs: SRSState; label: string } {
  const cur = normalizeSRS(srs);
  const { status, interval, easeFactor, reps, lapses, stepIndex = 0, prevInterval } = cur;

  // 1. NEW CARD (Anki v3: Again=1m, Hard=6m, Good=10m, Easy=4d)
  if (status === 'new') {
    if (rating === 'again') {
      return {
        srs: {
          status: 'learning',
          stepIndex: 0,
          nextReview: now + ANKI_LEARNING_STEPS_MIN[0] * MIN_MS,
          interval: 0,
          easeFactor,
          reps,
          lapses,
          lastReviewedAt: now,
        },
        label: formatMinutesLabel(ANKI_LEARNING_STEPS_MIN[0], lang),
      };
    }
    if (rating === 'hard') {
      const hardMin = Math.round((ANKI_LEARNING_STEPS_MIN[0] + ANKI_LEARNING_STEPS_MIN[1]) / 2);
      return {
        srs: {
          status: 'learning',
          stepIndex: 0,
          nextReview: now + hardMin * MIN_MS,
          interval: 0,
          easeFactor,
          reps,
          lapses,
          lastReviewedAt: now,
        },
        label: formatMinutesLabel(hardMin, lang),
      };
    }
    if (rating === 'good') {
      return {
        srs: {
          status: 'learning',
          stepIndex: 1,
          nextReview: now + ANKI_LEARNING_STEPS_MIN[1] * MIN_MS,
          interval: 0,
          easeFactor,
          reps,
          lapses,
          lastReviewedAt: now,
        },
        label: formatMinutesLabel(ANKI_LEARNING_STEPS_MIN[1], lang),
      };
    }
    // easy -> graduate directly at 4 days
    return {
      srs: {
        status: 'review',
        stepIndex: 0,
        nextReview: scheduleDaysFromNow(ANKI_EASY_INTERVAL_DAYS, now),
        interval: ANKI_EASY_INTERVAL_DAYS,
        easeFactor,
        reps: reps + 1,
        lapses,
        lastReviewedAt: now,
      },
      label: formatIntervalLabel(ANKI_EASY_INTERVAL_DAYS, lang),
    };
  }

  // 2. LEARNING CARD (stepping through [1m, 10m] -> graduates to 1d review)
  if (status === 'learning') {
    const step = Math.min(stepIndex, ANKI_LEARNING_STEPS_MIN.length - 1);
    if (rating === 'again') {
      return {
        srs: {
          status: 'learning',
          stepIndex: 0,
          nextReview: now + ANKI_LEARNING_STEPS_MIN[0] * MIN_MS,
          interval: 0,
          easeFactor,
          reps,
          lapses,
          lastReviewedAt: now,
        },
        label: formatMinutesLabel(ANKI_LEARNING_STEPS_MIN[0], lang),
      };
    }
    if (rating === 'hard') {
      const hardMin =
        step === 0
          ? Math.round((ANKI_LEARNING_STEPS_MIN[0] + ANKI_LEARNING_STEPS_MIN[1]) / 2)
          : ANKI_LEARNING_STEPS_MIN[step];
      return {
        srs: {
          status: 'learning',
          stepIndex: step,
          nextReview: now + hardMin * MIN_MS,
          interval: 0,
          easeFactor,
          reps,
          lapses,
          lastReviewedAt: now,
        },
        label: formatMinutesLabel(hardMin, lang),
      };
    }
    if (rating === 'good') {
      const nextStep = step + 1;
      if (nextStep < ANKI_LEARNING_STEPS_MIN.length) {
        const mins = ANKI_LEARNING_STEPS_MIN[nextStep];
        return {
          srs: {
            status: 'learning',
            stepIndex: nextStep,
            nextReview: now + mins * MIN_MS,
            interval: 0,
            easeFactor,
            reps,
            lapses,
            lastReviewedAt: now,
          },
          label: formatMinutesLabel(mins, lang),
        };
      }
      // Passed final learning step -> graduate to Review (1d)
      return {
        srs: {
          status: 'review',
          stepIndex: 0,
          nextReview: scheduleDaysFromNow(ANKI_GRADUATING_INTERVAL_DAYS, now),
          interval: ANKI_GRADUATING_INTERVAL_DAYS,
          easeFactor,
          reps: reps + 1,
          lapses,
          lastReviewedAt: now,
        },
        label: formatIntervalLabel(ANKI_GRADUATING_INTERVAL_DAYS, lang),
      };
    }
    // easy -> graduate directly to 4d
    return {
      srs: {
        status: 'review',
        stepIndex: 0,
        nextReview: scheduleDaysFromNow(ANKI_EASY_INTERVAL_DAYS, now),
        interval: ANKI_EASY_INTERVAL_DAYS,
        easeFactor,
        reps: reps + 1,
        lapses,
        lastReviewedAt: now,
      },
      label: formatIntervalLabel(ANKI_EASY_INTERVAL_DAYS, lang),
    };
  }

  // 3. RELEARNING CARD (after a lapse on a graduated Review card)
  if (status === 'relearning') {
    const recoveryDays = Math.max(
      1,
      Math.round(interval || (prevInterval ? prevInterval * ANKI_LAPSE_NEW_INTERVAL_MULT : 1))
    );
    if (rating === 'again') {
      const mins = ANKI_RELEARNING_STEPS_MIN[0];
      return {
        srs: {
          status: 'relearning',
          stepIndex: 0,
          nextReview: now + mins * MIN_MS,
          interval: recoveryDays,
          prevInterval,
          easeFactor,
          reps,
          lapses,
          lastReviewedAt: now,
        },
        label: formatMinutesLabel(mins, lang),
      };
    }
    if (rating === 'hard') {
      const hardMin = Math.round(ANKI_RELEARNING_STEPS_MIN[0] * 1.5);
      return {
        srs: {
          status: 'relearning',
          stepIndex: 0,
          nextReview: now + hardMin * MIN_MS,
          interval: recoveryDays,
          prevInterval,
          easeFactor,
          reps,
          lapses,
          lastReviewedAt: now,
        },
        label: formatMinutesLabel(hardMin, lang),
      };
    }
    if (rating === 'good') {
      return {
        srs: {
          status: 'review',
          stepIndex: 0,
          nextReview: scheduleDaysFromNow(recoveryDays, now),
          interval: recoveryDays,
          easeFactor,
          reps: reps + 1,
          lapses,
          lastReviewedAt: now,
        },
        label: formatIntervalLabel(recoveryDays, lang),
      };
    }
    // easy on relearning -> max(recovery + 1, 4d)
    const easyDays = Math.max(recoveryDays + 1, ANKI_EASY_INTERVAL_DAYS);
    return {
      srs: {
        status: 'review',
        stepIndex: 0,
        nextReview: scheduleDaysFromNow(easyDays, now),
        interval: easyDays,
        easeFactor,
        reps: reps + 1,
        lapses,
        lastReviewedAt: now,
      },
      label: formatIntervalLabel(easyDays, lang),
    };
  }

  // 4. REVIEW CARD (Anki v3 SM-2 with overdue bonus & strict interval ordering)
  const curInterval = Math.max(1, Math.round(interval || 1));
  const delayDays = Math.max(0, (now - cur.nextReview) / DAY_MS);

  const hardInterval = Math.max(
    curInterval === 1 ? 1 : curInterval + 1,
    Math.round((curInterval + delayDays / 4) * ANKI_HARD_MULTIPLIER)
  );
  const goodInterval = Math.max(
    hardInterval + 1,
    Math.round((curInterval + delayDays / 2) * easeFactor)
  );
  const easyInterval = Math.max(
    goodInterval + 1,
    Math.round((curInterval + delayDays) * easeFactor * ANKI_EASY_BONUS)
  );

  if (rating === 'again') {
    const nextEase = Math.max(ANKI_MIN_EASE, Number((easeFactor - 0.2).toFixed(2)));
    const recoveryDays = Math.max(1, Math.round(curInterval * ANKI_LAPSE_NEW_INTERVAL_MULT));
    const relearnMin = ANKI_RELEARNING_STEPS_MIN[0];
    return {
      srs: {
        status: 'relearning',
        stepIndex: 0,
        nextReview: now + relearnMin * MIN_MS,
        interval: recoveryDays,
        prevInterval: curInterval,
        easeFactor: nextEase,
        reps,
        lapses: lapses + 1,
        lastReviewedAt: now,
      },
      label: formatMinutesLabel(relearnMin, lang),
    };
  }

  if (rating === 'hard') {
    const nextEase = Math.max(ANKI_MIN_EASE, Number((easeFactor - 0.15).toFixed(2)));
    return {
      srs: {
        status: 'review',
        stepIndex: 0,
        nextReview: scheduleDaysFromNow(hardInterval, now),
        interval: hardInterval,
        easeFactor: nextEase,
        reps: reps + 1,
        lapses,
        lastReviewedAt: now,
      },
      label: formatIntervalLabel(hardInterval, lang),
    };
  }

  if (rating === 'good') {
    return {
      srs: {
        status: 'review',
        stepIndex: 0,
        nextReview: scheduleDaysFromNow(goodInterval, now),
        interval: goodInterval,
        easeFactor,
        reps: reps + 1,
        lapses,
        lastReviewedAt: now,
      },
      label: formatIntervalLabel(goodInterval, lang),
    };
  }

  // easy
  const nextEase = Math.min(ANKI_MAX_EASE, Number((easeFactor + 0.15).toFixed(2)));
  return {
    srs: {
      status: 'review',
      stepIndex: 0,
      nextReview: scheduleDaysFromNow(easyInterval, now),
      interval: easyInterval,
      easeFactor: nextEase,
      reps: reps + 1,
      lapses,
      lastReviewedAt: now,
    },
    label: formatIntervalLabel(easyInterval, lang),
  };
}

export function getPreviewIntervals(
  srs: Partial<SRSState> | undefined,
  now = Date.now(),
  lang: UILang = 'tr'
): Record<SRSRating, string> {
  return {
    again: calculateNextSRS(srs, 'again', now, lang).label,
    hard: calculateNextSRS(srs, 'hard', now, lang).label,
    good: calculateNextSRS(srs, 'good', now, lang).label,
    easy: calculateNextSRS(srs, 'easy', now, lang).label,
  };
}

/**
 * Computes exact Anki-style due counts for the current study day,
 * respecting the daily new-card cap and Anki's 20-minute learn-ahead window.
 */
export function computeDueStats(
  entries: WordEntry[],
  now = Date.now(),
  dailyNewLimit = getSavedDailyNewLimit()
): DueStats {
  const studyDayStart = getAnkiStudyDayStart(now);
  let totalNewCount = 0;
  let newIntroducedToday = 0;
  let learningCount = 0;
  let learningDueNow = 0;
  let reviewCount = 0;
  let nextDueAt: number | null = null;

  for (const e of entries) {
    const srs = normalizeSRS(e.srs);
    if (srs.status === 'new') {
      totalNewCount++;
    } else {
      // Count cards that were first studied today (reps <= 1 and reviewed since 04:00 today)
      if (
        srs.lastReviewedAt &&
        srs.lastReviewedAt >= studyDayStart &&
        srs.lapses === 0 &&
        ((srs.status === 'learning' && srs.reps === 0) || (srs.status === 'review' && srs.reps === 1))
      ) {
        newIntroducedToday++;
      }

      if (srs.status === 'learning' || srs.status === 'relearning') {
        if (srs.nextReview <= now) {
          learningDueNow++;
          learningCount++;
        } else if (srs.nextReview <= now + ANKI_LEARN_AHEAD_MS) {
          learningCount++;
        } else if (nextDueAt === null || srs.nextReview < nextDueAt) {
          nextDueAt = srs.nextReview;
        }
      } else if (srs.status === 'review') {
        if (srs.nextReview <= now) {
          reviewCount++;
        } else if (nextDueAt === null || srs.nextReview < nextDueAt) {
          nextDueAt = srs.nextReview;
        }
      }
    }
  }

  const remainingNewQuota =
    dailyNewLimit === 0 ? totalNewCount : Math.max(0, dailyNewLimit - newIntroducedToday);
  const newCount = Math.min(totalNewCount, remainingNewQuota);

  return {
    newCount,
    totalNewCount,
    learningCount,
    learningDueNow,
    reviewCount,
    totalDue: newCount + learningCount + reviewCount,
    nextDueAt,
  };
}

export function getSRSStatusLabel(
  status?: SRSState['status'],
  lang: UILang = 'tr'
): string {
  if (lang === 'en') {
    if (status === 'learning') return 'LEARNING';
    if (status === 'relearning') return 'RELEARNING';
    if (status === 'review') return 'REVIEW';
    return 'NEW';
  }
  if (lang === 'ar') {
    if (status === 'learning') return 'قيد التعلّم';
    if (status === 'relearning') return 'إعادة التعلّم';
    if (status === 'review') return 'مراجعة';
    return 'جديد';
  }
  if (status === 'learning') return 'ÖĞRENİLİYOR';
  if (status === 'relearning') return 'YENİDEN ÖĞRENME';
  if (status === 'review') return 'TEKRAR';
  return 'YENİ';
}

export function getSRSStatusLabelTR(status?: SRSState['status']): string {
  return getSRSStatusLabel(status, 'tr');
}
