// Retry queue for failed bank puzzles (spaced repetition): a missed puzzle comes back after
// 1, 3, 7 and 21 days. Solving it cleanly when it is due moves it one stage on; after the last
// stage it leaves the queue. Missing it again sends it back to the start.
import { data, save } from '../store.ts';
import type { Puzzle } from './puzzlegen.ts';
import { puzzleById } from './puzzles.ts';

export const DAY_MS = 86_400_000;
/** Days until the retry, by stage. */
export const MISSED_INTERVALS_DAYS: readonly number[] = [1, 3, 7, 21];
/** Never keep more than this many puzzles queued (the oldest scheduled ones go first). */
const MAX_QUEUE = 300;

/**
 * Record the outcome of a puzzle attempt. `ok` means a clean solve (first try, no help).
 * - failed: (re)schedule at stage 0, due in 1 day;
 * - clean solve of a queued puzzle that is due: next stage, or out of the queue after the last;
 * - clean solve of a queued puzzle that is not due yet (met again by chance): nothing changes,
 *   the spacing is the point;
 * - clean solve of a puzzle that is not queued: nothing to do.
 */
export function recordPuzzleOutcome(id: string, ok: boolean, now: number = Date.now()): void {
  const cur = data.missed[id];
  if (!ok) {
    data.missed[id] = { due: now + MISSED_INTERVALS_DAYS[0] * DAY_MS, stage: 0, fails: (cur?.fails ?? 0) + 1 };
    const ids = Object.keys(data.missed);
    if (ids.length > MAX_QUEUE) {
      ids.sort((a, b) => data.missed[a].due - data.missed[b].due);
      for (const old of ids.slice(0, ids.length - MAX_QUEUE)) if (old !== id) delete data.missed[old];
    }
    save();
    return;
  }
  if (!cur || cur.due > now) return;
  const stage = cur.stage + 1;
  if (stage >= MISSED_INTERVALS_DAYS.length) delete data.missed[id];
  else data.missed[id] = { due: now + MISSED_INTERVALS_DAYS[stage] * DAY_MS, stage, fails: cur.fails };
  save();
}

/** Ids of queued puzzles that are due, most overdue first. */
export function dueMissed(now: number = Date.now()): string[] {
  return Object.entries(data.missed)
    .filter(([, m]) => m.due <= now)
    .sort((a, b) => a[1].due - b[1].due || (a[0] < b[0] ? -1 : 1))
    .map(([id]) => id);
}

export function missedCount(now: number = Date.now()): { due: number; total: number } {
  const all = Object.values(data.missed);
  return { due: all.filter((m) => m.due <= now).length, total: all.length };
}

/** When the next queued puzzle becomes due (null when the queue is empty). */
export function nextMissedDue(): number | null {
  const all = Object.values(data.missed);
  return all.length ? Math.min(...all.map((m) => m.due)) : null;
}

/**
 * The due puzzles themselves (most overdue first, at most `limit`). Ids that are no longer in
 * the bank are dropped from the queue.
 */
export function pickMissed(limit: number, now: number = Date.now()): Puzzle[] {
  const out: Puzzle[] = [];
  let dropped = false;
  for (const id of dueMissed(now)) {
    const p = puzzleById(id);
    if (!p) {
      delete data.missed[id];
      dropped = true;
    } else if (out.length < limit) out.push(p);
  }
  if (dropped) save();
  return out;
}
