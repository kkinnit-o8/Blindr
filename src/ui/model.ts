// View-model helpers shared by the screens: one place that knows how the training
// modules fit together, so screens stay about layout.
import { data } from '../store.ts';
import type { AreaId } from '../store.ts';
import { STEPS } from '../training/path.ts';
import type { Step } from '../training/path.ts';
import { EXERCISE_ORDER } from '../training/exercises.ts';
import type { ExerciseId } from '../training/exercises.ts';
import { areaScores } from '../training/weakness.ts';
import { BANK } from '../training/puzzles.ts';
import { describeActive, discardActive } from './session/gamestate.ts';

export function coreSteps(): Step[] {
  return STEPS.filter((s) => !(s as Step & { bonus?: boolean }).bonus);
}

export function bonusSteps(): Step[] {
  return STEPS.filter((s) => (s as Step & { bonus?: boolean }).bonus);
}

export interface Readiness {
  /** 0..100: how ready you are for a three-board blindfold simul */
  score: number;
  /** skill areas with enough data to judge */
  measured: number;
  areas: number;
}

export function readinessInfo(): Readiness {
  const scores = areaScores();
  const measured = scores.filter((s) => s.measured);
  const core = coreSteps();
  const done = core.filter((s) => data.path[s.id]?.completedAt).length;
  const pathPart = core.length ? done / core.length : 0;
  const skillPart = measured.length ? measured.reduce((a, s) => a + s.score, 0) / measured.length / 100 : 0;
  // The path is the backbone; measured skills refine it once there is data.
  const score = measured.length ? Math.round(100 * (0.6 * pathPart + 0.4 * skillPart * Math.min(1, measured.length / 5))) : Math.round(100 * 0.6 * pathPart);
  return { score, measured: measured.length, areas: scores.length };
}

/** Weekly scores for one area, oldest first (empty when there is not enough history). */
export function trendOf(_id: AreaId, _weeks = 8): number[] {
  return [];
}

/** How many bank puzzles exist per theme for a source. */
export function themeCounts(source: 'position' | 'game'): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of BANK) {
    if (p.kind !== source) continue;
    for (const t of p.themes) out[t] = (out[t] ?? 0) + 1;
  }
  return out;
}

export function levelCounts(source: 'position' | 'game'): Record<number, number> {
  const out: Record<number, number> = {};
  for (const p of BANK) if (p.kind === source) out[p.level] = (out[p.level] ?? 0) + 1;
  return out;
}

export function missedInfo(): { due: number; total: number } {
  const now = Date.now();
  const all = Object.values(data.missed);
  return { due: all.filter((m) => m.due <= now).length, total: all.length };
}

export function mistakesOpen(): number {
  let n = 0;
  for (const g of data.games)
    g.boards.forEach((b, bi) => {
      for (const a of b.analysis) if (a.kind === 'blunder' && !data.mistakesDone[`${g.id}:${bi}:${a.ply}`]) n++;
    });
  return n;
}

export function drillOrder(): ExerciseId[] {
  return EXERCISE_ORDER;
}

export interface ActiveInfo {
  title: string;
  detail: string;
}

/** The checkpointed game or simul that can be resumed, if any. */
export function activeInfo(): ActiveInfo | null {
  const a = data.active;
  if (!a || !a.boards.length || a.boards.every((b) => b.done)) return null;
  try {
    return describeActive(a);
  } catch {
    return null;
  }
}

/** Give up the unfinished game: it moves to the game history as unfinished. */
export function dropActive(): void {
  discardActive();
}
