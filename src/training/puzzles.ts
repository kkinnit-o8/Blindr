// Picks puzzles from the bundled bank (with weakness-weighted themes) and falls back
// to on-device generation when the bank runs dry.
import bank from '../data/puzzles.json';
import { data } from '../store.ts';
import { GAME_LEVELS, POSITION_LEVELS, canGenerateTheme, gamePuzzleSteps, tryPositionPuzzle } from './puzzlegen.ts';
import type { Puzzle } from './puzzlegen.ts';
import { defaultRng, weightedPick } from '../util/rng.ts';
import type { Rng } from '../util/rng.ts';

export const BANK = bank as Puzzle[];

const BY_ID = new Map(BANK.map((p) => [p.id, p]));

export function puzzleById(id: string): Puzzle | undefined {
  return BY_ID.get(id);
}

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

/**
 * What the bundled bank holds per theme, so the UI can show real counts and hide empty themes.
 * `levels` are the levels that have at least one puzzle with the theme (ascending).
 */
export function themeAvailability(source: 'position' | 'game'): Record<string, { count: number; levels: number[] }> {
  const out: Record<string, { count: number; levels: number[] }> = {};
  for (const p of BANK) {
    if (p.kind !== source) continue;
    for (const t of p.themes) {
      const e = (out[t] ??= { count: 0, levels: [] });
      e.count++;
      if (!e.levels.includes(p.level)) e.levels.push(p.level);
    }
  }
  for (const e of Object.values(out)) e.levels.sort((a, b) => a - b);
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

const hasTheme = (p: Puzzle, themes?: string[]): boolean => !themes?.length || p.themes.some((t) => themes.includes(t));

/**
 * Choose up to `count` bank puzzles.
 *
 * A theme filter is always honoured: every returned puzzle carries one of the themes. When the
 * requested levels do not hold enough of them, puzzles of the same theme from the nearest other
 * levels fill the gap (the theme matters more than the level); if the bank still runs short,
 * fewer puzzles come back and the caller can top up with `generatePuzzle(..., theme)`.
 *
 * Unseen puzzles come first; once everything has been seen, the ones seen longest ago return.
 */
export function pickPuzzles(cfg: PuzzleSetConfig, rng: Rng = defaultRng): Puzzle[] {
  const count = Math.max(0, Math.floor(cfg.count));
  const known = Object.keys(cfg.source === 'game' ? GAME_LEVELS : POSITION_LEVELS).map(Number);
  const levels = cfg.levels.filter((l) => known.includes(l));
  if (!levels.length) levels.push(...known);
  const all = BANK.filter((p) => p.kind === cfg.source && hasTheme(p, cfg.themes));
  const seenAt = new Map(data.seenPuzzles.map((id, i) => [id, i]));
  const acc = themeAccuracy();
  const out: Puzzle[] = [];

  /** Take from `pool`: fresh ones by weakness-weighted draw, then the least recently seen. */
  const take = (pool: Puzzle[], level: number | null): boolean => {
    const cand = pool.filter((p) => !out.includes(p) && (level === null || p.level === level));
    if (!cand.length) return false;
    const fresh = cand.filter((p) => !seenAt.has(p.id));
    if (fresh.length) {
      out.push(
        weightedPick(
          fresh,
          fresh.map((c) => weightFor(c, acc)),
          rng,
        ),
      );
      return true;
    }
    // Everything seen: the oldest quarter (at least 4) keeps some variety without repeating recent ones.
    cand.sort((a, b) => seenAt.get(a.id)! - seenAt.get(b.id)!);
    const oldest = cand.slice(0, Math.max(4, Math.ceil(cand.length / 4)));
    out.push(oldest[Math.floor(rng() * oldest.length)]);
    return true;
  };

  // Spread the requested levels evenly.
  const inLevels = all.filter((p) => levels.includes(p.level));
  for (let i = 0; out.length < count && i < count * 2; i++) {
    if (!take(inLevels, levels[i % levels.length]) && !take(inLevels, null)) break;
  }
  if (out.length < count && cfg.themes?.length) {
    // Not enough of this theme at these levels: widen to the nearest levels.
    const dist = (p: Puzzle): number => Math.min(...levels.map((l) => Math.abs(l - p.level)));
    const rest = all.filter((p) => !levels.includes(p.level)).sort((a, b) => dist(a) - dist(b));
    for (const d of [...new Set(rest.map(dist))]) {
      const ring = rest.filter((p) => dist(p) === d);
      while (out.length < count && take(ring, null));
    }
  }
  return out;
}

/**
 * Generate a fresh puzzle on the device without freezing the UI.
 *
 * Work is cut into short slices: the event loop gets a turn at least every ~16 ms of work. One
 * try (a random position, or one move of a bot game) is capped by a small node budget - about
 * 25 ms on a laptop instead of the 600 to 1600 ms an uncapped try could take - and the budget is
 * halved whenever a try still takes longer than 40 ms, so a slow phone adapts within a few tries.
 * With `theme`, only a puzzle carrying that theme is returned.
 */
export async function generatePuzzle(source: 'position' | 'game', level: number, budgetMs = 6000, theme?: string): Promise<Puzzle | null> {
  if (theme && !canGenerateTheme(source, theme)) return null;
  const start = performance.now();
  let sliceStart = start;
  let maxNodes = 10_000;
  let game: Generator<void, Puzzle | null, void> | null = null;
  for (;;) {
    const t0 = performance.now();
    if (t0 - start >= budgetMs) return null;
    let found: Puzzle | null = null;
    if (source === 'position') found = tryPositionPuzzle(level, defaultRng, { maxNodes, theme });
    else {
      game ??= gamePuzzleSteps(level, defaultRng, { maxNodes, theme, fastBots: true });
      const r = game.next();
      if (r.done) {
        found = r.value;
        game = null;
      }
    }
    if (found) return found;
    const now = performance.now();
    if (now - t0 > 40 && maxNodes > 2_500) {
      maxNodes = Math.max(2_500, maxNodes >> 1);
      game = null; // restart with the smaller budget
    }
    if (now - sliceStart >= 16) {
      await new Promise((r) => setTimeout(r, 0));
      sliceStart = performance.now();
    }
  }
}

/**
 * Bank puzzles for a set, topped up with freshly generated ones when the bank cannot fill it
 * (rare themes, or everything at these levels has been used). May still return fewer than asked.
 */
export async function preparePuzzles(cfg: PuzzleSetConfig, onGenerating?: () => void, budgetMs = 5000): Promise<Puzzle[]> {
  const out = pickPuzzles(cfg);
  if (out.length >= cfg.count) return out;
  onGenerating?.();
  const levels = cfg.levels.length ? cfg.levels : [cfg.source === 'game' ? 1 : 3];
  const deadline = performance.now() + budgetMs * 3;
  let misses = 0;
  while (out.length < cfg.count && misses < 2 && performance.now() < deadline) {
    const theme = cfg.themes?.length ? cfg.themes[out.length % cfg.themes.length] : undefined;
    const p = await generatePuzzle(cfg.source, levels[out.length % levels.length], budgetMs, theme);
    if (!p) misses++;
    else if (!out.some((q) => q.id === p.id)) out.push(p);
  }
  return out;
}

export function markSeen(id: string): void {
  const i = data.seenPuzzles.indexOf(id);
  if (i >= 0) data.seenPuzzles.splice(i, 1);
  data.seenPuzzles.push(id);
}
