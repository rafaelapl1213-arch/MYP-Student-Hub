import type { Flashcard } from './schema';
import { addDays } from './dates';

export type ReviewGrade = 0 | 1 | 2 | 3; // again, hard, good, easy

/** SM-2 style spaced repetition. Returns updated scheduling fields. */
export function review(card: Pick<Flashcard, 'ease' | 'interval' | 'reps' | 'lapses'>, grade: ReviewGrade, today: string) {
  let { ease, interval, reps, lapses } = card;
  if (grade === 0) {
    reps = 0;
    lapses += 1;
    interval = 0; // see again today
    ease = Math.max(1.3, ease - 0.2);
  } else {
    if (reps === 0) interval = grade === 3 ? 4 : 1;
    else if (reps === 1) interval = grade === 1 ? 3 : grade === 3 ? 8 : 6;
    else interval = Math.max(interval + 1, Math.round(interval * (grade === 1 ? 1.2 : grade === 3 ? ease * 1.3 : ease)));
    reps += 1;
    ease = Math.min(5, Math.max(1.3, ease + (grade === 1 ? -0.15 : grade === 3 ? 0.15 : 0)));
  }
  return { ease: Math.round(ease * 100) / 100, interval, reps, lapses, due: addDays(today, interval) };
}

export function dueCards<T extends Pick<Flashcard, 'due'>>(cards: T[], today: string): T[] {
  return cards.filter((c) => c.due <= today);
}

/** Share of cards that are "mature" (interval ≥ 21 days) and learned (reviewed at least once). */
export function deckProgress(cards: Pick<Flashcard, 'reps' | 'interval'>[]) {
  const total = cards.length;
  const learned = cards.filter((c) => c.reps > 0).length;
  const mature = cards.filter((c) => c.interval >= 21).length;
  return { total, learned, mature, pct: total ? Math.round((learned / total) * 100) : 0 };
}
