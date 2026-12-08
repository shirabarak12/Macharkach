import { dayNumber } from './dates';

/**
 * Picks the daily inspiration message (FR13).
 * Stable for the whole local day and different on the next day (when there are 2+ messages):
 * the pool is ordered by sort_order and walked one step per local day.
 */
export function pickDailyIndex(day: string, count: number): number {
  if (!Number.isInteger(count) || count <= 0) return -1;
  const n = dayNumber(day);
  return ((n % count) + count) % count;
}

export function pickDailyMessage<T extends { sort_order: number }>(day: string, messages: readonly T[]): T | null {
  const sorted = [...messages].sort((a, b) => a.sort_order - b.sort_order);
  const i = pickDailyIndex(day, sorted.length);
  return i < 0 ? null : (sorted[i] ?? null);
}
