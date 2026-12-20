// View-model helpers shared by the screens: one place that knows how the training
// modules fit together, so screens stay about layout.
import { data } from '../store.ts';
import type { AreaId } from '../store.ts';
import { CORE_STEPS, STEPS } from '../training/path.ts';
import type { Step } from '../training/path.ts';
import { EXERCISE_ORDER } from '../training/exercises.ts';
import type { ExerciseId } from '../training/exercises.ts';
import { areaScores, areaTrend, readiness } from '../training/weakness.ts';
import { BANK, themeAvailability } from '../training/puzzles.ts';
import { missedCount } from '../training/missed.ts';
import { mistakeCount } from '../training/mistakes.ts';
import { describeActive, discardActive, restoreActive } from './session/gamestate.ts';

export function coreSteps(): Step[] {
  return CORE_STEPS;
}

export function bonusSteps(): Step[] {
  return STEPS.filter((s) => s.bonus);
}

export interface Readiness {
  /** 0..100: how ready you are for a three-board blindfold simul */
  score: number;
  /** skill areas with enough data to judge */
  measured: number;
  areas: number;
}

export function readinessInfo(): Readiness {
  const r = readiness();
  return { score: r.score, measured: r.measured, areas: areaScores().length };
}

/** Weekly scores for one area, oldest first, without the weeks that had no activity. */
export function trendOf(id: AreaId, weeks = 8): number[] {
  return areaTrend(id, weeks).filter((v) => Number.isFinite(v));
}

/** How many bank puzzles exist per theme for a source. */
export function themeCounts(source: 'position' | 'game'): Record<string, { count: number; levels: number[] }> {
  return themeAvailability(source);
}

export function levelCounts(source: 'position' | 'game'): Record<number, number> {
  const out: Record<number, number> = {};
  for (const p of BANK) if (p.kind === source) out[p.level] = (out[p.level] ?? 0) + 1;
  return out;
}

export function missedInfo(): { due: number; total: number } {
  return missedCount();
}

export function mistakesOpen(): number {
  return mistakeCount();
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
  if (!a) return null;
  try {
    return restoreActive(a) ? describeActive(a) : null;
  } catch {
    return null;
  }
}

/** Give up the unfinished game: it moves to the game history as unfinished. */
export function dropActive(): void {
  discardActive();
}
