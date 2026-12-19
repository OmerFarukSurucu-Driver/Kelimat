import type { SRSRating, SRSState } from '../types/kelimat';

export function createInitialSRS(): SRSState {
  return {
    status: 'new',
    nextReview: Date.now(),
    interval: 0,
    easeFactor: 2.5,
    reps: 0,
    lapses: 0,
  };
}

export function calculateNextSRS(
  srs: Partial<SRSState> | undefined,
  rating: SRSRating
): { srs: SRSState; label: string } {
  const now = Date.now();
  const MIN_MS = 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  let { status, interval, easeFactor, reps, lapses } = {
    ...createInitialSRS(),
    ...srs,
  };

  if (rating === 'again') {
    status = 'learning';
    reps = 0;
    lapses += 1;
    interval = 0;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      srs: { status, nextReview: now + 10 * MIN_MS, interval, easeFactor, reps, lapses },
      label: '10dk',
    };
  }

  if (rating === 'hard') {
    if (status === 'new' || reps === 0) {
      status = 'learning';
      interval = 0.5;
      easeFactor = Math.max(1.3, easeFactor - 0.15);
      return {
        srs: { status, nextReview: now + 12 * 60 * MIN_MS, interval, easeFactor, reps: 1, lapses },
        label: '12sa',
      };
    }
    status = 'review';
    interval = Math.max(1, Math.round(interval * 1.2));
    easeFactor = Math.max(1.3, easeFactor - 0.15);
    reps += 1;
    return {
      srs: { status, nextReview: now + interval * DAY_MS, interval, easeFactor, reps, lapses },
      label: `${interval}g`,
    };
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
      label: `${interval}g`,
    };
  }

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
    label: `${interval}g`,
  };
}

export function getPreviewIntervals(srs: Partial<SRSState> | undefined): Record<SRSRating, string> {
  return {
    again: calculateNextSRS(srs, 'again').label,
    hard: calculateNextSRS(srs, 'hard').label,
    good: calculateNextSRS(srs, 'good').label,
    easy: calculateNextSRS(srs, 'easy').label,
  };
}
