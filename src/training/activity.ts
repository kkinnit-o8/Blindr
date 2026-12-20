// Daily training log: minutes per day, the streak and the activity calendar.
import { data, save } from '../store.ts';

const pad = (n: number): string => String(n).padStart(2, '0');

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(t: number = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function shiftDay(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + days, 12).getTime());
}

/** Add a finished (or stopped) session to today's log. Sessions under 5 seconds are ignored. */
export function recordActivity(ms: number, now: number = Date.now()): void {
  if (!(ms >= 5000)) return;
  const day = (data.activity[dayKey(now)] ??= { ms: 0, n: 0 });
  // A session left open overnight should not count as hours of training.
  day.ms += Math.min(ms, 3 * 3600_000);
  day.n++;
  save();
}

export function todayMs(now: number = Date.now()): number {
  return data.activity[dayKey(now)]?.ms ?? 0;
}

/** A day counts towards the streak once it has at least a minute of training. */
const counts = (key: string): boolean => (data.activity[key]?.ms ?? 0) >= 60_000;

export interface Streak {
  /** consecutive days up to today (or yesterday, when today has no training yet) */
  current: number;
  best: number;
  /** today already counts */
  today: boolean;
}

export function streak(now: number = Date.now()): Streak {
  const today = dayKey(now);
  let cur = 0;
  let k = counts(today) ? today : shiftDay(today, -1);
  while (counts(k)) {
    cur++;
    k = shiftDay(k, -1);
  }
  let best = 0;
  let run = 0;
  let prev = '';
  for (const key of Object.keys(data.activity).sort()) {
    if (!counts(key)) continue;
    run = prev && shiftDay(prev, 1) === key ? run + 1 : 1;
    best = Math.max(best, run);
    prev = key;
  }
  return { current: cur, best: Math.max(best, cur), today: counts(today) };
}

export interface DayCell {
  key: string;
  ms: number;
  n: number;
  future: boolean;
}

/** `weeks` columns of 7 days (Monday first), ending with the current week. */
export function calendar(weeks = 12, now: number = Date.now()): DayCell[][] {
  const today = dayKey(now);
  const dow = (new Date(now).getDay() + 6) % 7; // Monday = 0
  const start = shiftDay(today, -dow - (weeks - 1) * 7);
  const out: DayCell[][] = [];
  for (let w = 0; w < weeks; w++) {
    const col: DayCell[] = [];
    for (let d = 0; d < 7; d++) {
      const key = shiftDay(start, w * 7 + d);
      const a = data.activity[key];
      col.push({ key, ms: a?.ms ?? 0, n: a?.n ?? 0, future: key > today });
    }
    out.push(col);
  }
  return out;
}

/** Total training time over the last `days` days including today. */
export function recentMs(days = 7, now: number = Date.now()): number {
  let sum = 0;
  let k = dayKey(now);
  for (let i = 0; i < days; i++) {
    sum += data.activity[k]?.ms ?? 0;
    k = shiftDay(k, -1);
  }
  return sum;
}
