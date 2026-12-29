import type { ExerciseId } from './exercises.ts';

export type Strictness = 'free' | 'nopeek' | 'pure';

export type Launch =
  /** `sprintSec`: timed sprint (answer as many as you can) instead of a fixed number of rounds. */
  | { type: 'exercise'; exercise: ExerciseId; rounds: number; level: number; sprintSec?: number; /** start with the lesson, seen before or not */ lesson?: boolean }
  /**
   * `source`: 'position' / 'game' come from the puzzle bank; 'mistakes' are built from the user's own
   * game blunders; 'missed' are bank puzzles the user failed that are due for a retry.
   */
  | { type: 'puzzles'; source: PuzzleSource; levels: number[]; count: number; themes?: string[] }
  /**
   * `resume`: continue the checkpointed game in `data.active` instead of starting a new one.
   * `typed`: plane mode. Moves are typed in notation, the mic stays off and the board can be kept open.
   */
  | { type: 'game'; boards: number; level: string; color: 'white' | 'black' | 'random' | 'alternate'; strict: Strictness; resume?: boolean; typed?: boolean }
  /** Memory ladder: rebuild `start` pieces from memory, then one more each time it is right. */
  | { type: 'ladder'; start: number };

export interface LadderResult {
  type: 'ladder';
  /** most pieces rebuilt correctly in this run (0 = none) */
  best: number;
  /** personal best before this run */
  prevBest: number;
  right: number;
  tries: number;
}

export type PuzzleSource = 'position' | 'game' | 'mistakes' | 'missed';

export interface ExerciseResult {
  type: 'exercise';
  complete: boolean;
  total: number;
  correct: number;
  avgMs: number;
  /** Set for timed sprints: `best` is the previous personal best (correct answers). */
  sprint?: { seconds: number; best: number; isBest: boolean };
}

export interface PuzzleResult {
  type: 'puzzles';
  total: number;
  solved: number; // solved on the first try, without assistance
}

export interface GameBoardOutcome {
  result: 'win' | 'loss' | 'draw' | 'unfinished';
}

export interface GameSessionResult {
  type: 'game';
  boards: GameBoardOutcome[];
  points: number;
  peeks: number;
  assists: number;
  aborted: boolean;
  /** Spoken end-of-session summary: the result plus one or two key mistakes. */
  debrief?: string[];
}

export type SessionResult = ExerciseResult | PuzzleResult | GameSessionResult | LadderResult;
