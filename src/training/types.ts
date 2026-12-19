import type { ExerciseId } from './exercises.ts';

export type Strictness = 'free' | 'nopeek' | 'pure';

export type Launch =
  | { type: 'exercise'; exercise: ExerciseId; rounds: number; level: number }
  | { type: 'puzzles'; source: 'position' | 'game'; levels: number[]; count: number; themes?: string[] }
  | { type: 'game'; boards: number; level: string; color: 'white' | 'black' | 'random' | 'alternate'; strict: Strictness };

export interface ExerciseResult {
  type: 'exercise';
  complete: boolean;
  total: number;
  correct: number;
  avgMs: number;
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
}

export type SessionResult = ExerciseResult | PuzzleResult | GameSessionResult;
