// Picks puzzles from the bundled bank (with weakness-weighted themes) and falls back
// to on-device generation when the bank runs dry.
import bank from '../data/puzzles.json';
import { data } from '../store.ts';
import { tryGamePuzzle, tryPositionPuzzle } from './puzzlegen.ts';
import type { Puzzle } from './puzzlegen.ts';
import { defaultRng, weightedPick } from '../util/rng.ts';

export const BANK = bank as Puzzle[];

export interface PuzzleSetConfig {
  source: 'position' | 'game';
  levels: number[];
  themes?: string[];
  count: number;
}

/** Accuracy per theme from the user's history (0..1, undefined when unknown). */
export function themeAccuracy(): Record<string, { attempts: number; solved: number }> {
  const out: Record<string, { attempts: number; solved: number }> = {};
  for (const r of data.puzzles.slice(-400)) {
    for (const t of r.themes) {
      const e = (out[t] ??= { attempts: 0, solved: 0 });
      e.attempts++;
      if (r.ok) e.solved++;
    }
  }
  return out;
}

function weightFor(p: Puzzle, acc: Record<string, { attempts: number; solved: number }>): number {
  // Themes you miss more get picked more often.
  let w = 1;
  for (const t of p.themes) {
    const a = acc[t];
    if (!a || a.attempts < 3) continue;
    const rate = a.solved / a.attempts;
    w = Math.max(w, 1 + (1 - rate) * 3);
  }
  return w;
}

export function pickPuzzles(cfg: PuzzleSetConfig): Puzzle[] {
  const seen = new Set(data.seenPuzzles);
  let pool = BANK.filter((p) => p.kind === cfg.source && cfg.levels.includes(p.level));
  if (cfg.themes?.length) {
    const themed = pool.filter((p) => p.themes.some((t) => cfg.themes!.includes(t)));
    if (themed.length >= 3) pool = themed;
  }
  let fresh = pool.filter((p) => !seen.has(p.id));
  if (fresh.length < cfg.count) {
    // Everything seen: reuse the ones seen longest ago.
    const order = new Map(data.seenPuzzles.map((id, i) => [id, i]));
    const old = pool.filter((p) => seen.has(p.id)).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    fresh = [...fresh, ...old.slice(0, Math.max(0, cfg.count - fresh.length) * 2)];
  }
  const acc = themeAccuracy();
  const out: Puzzle[] = [];
  const remaining = fresh.slice();
  // Spread levels evenly when several are requested.
  while (out.length < cfg.count && remaining.length) {
    const lvl = cfg.levels[out.length % cfg.levels.length];
    let cand = remaining.filter((p) => p.level === lvl);
    if (!cand.length) cand = remaining;
    const p = weightedPick(
      cand,
      cand.map((c) => weightFor(c, acc)),
      defaultRng,
    );
    out.push(p);
    remaining.splice(remaining.indexOf(p), 1);
  }
  return out;
}

/** Generate a fresh puzzle on the device (time-sliced so the UI stays responsive). */
export async function generatePuzzle(source: 'position' | 'game', level: number, budgetMs = 6000): Promise<Puzzle | null> {
  const start = performance.now();
  while (performance.now() - start < budgetMs) {
    const p = source === 'position' ? tryPositionPuzzle(level, defaultRng) : tryGamePuzzle(level, defaultRng);
    if (p) return p;
    await new Promise((r) => setTimeout(r, 0));
  }
  return null;
}

export function markSeen(id: string): void {
  const i = data.seenPuzzles.indexOf(id);
  if (i >= 0) data.seenPuzzles.splice(i, 1);
  data.seenPuzzles.push(id);
}
