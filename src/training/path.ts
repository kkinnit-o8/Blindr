// The step-by-step path. Each step unlocks the next once its goal is met in one session.
// After the final there are bonus challenges (`bonus: true`); they all open once the 17 core
// steps are done and can be played in any order.
import { data, save } from '../store.ts';
import type { Launch, SessionResult } from './types.ts';

export interface Step {
  id: string;
  title: string;
  stage: string;
  why: string;
  goal: string;
  launch: Launch;
  pass(r: SessionResult): boolean;
  /** A challenge beyond the final goal. Not part of the core path. */
  bonus?: boolean;
}

const pct = (a: number, b: number): number => (b ? Math.round((a / b) * 100) : 0);

/** Drill goal: the whole set finished, accuracy at least `minAcc` percent (exact, not rounded), and fast enough. A timed sprint never counts. */
function exerciseGoal(minAcc: number, maxAvgSec?: number) {
  return (r: SessionResult): boolean =>
    r.type === 'exercise' && !r.sprint && r.complete && r.total > 0 && r.correct * 100 >= minAcc * r.total && (maxAvgSec === undefined || r.avgMs <= maxAvgSec * 1000);
}

function puzzleGoal(minSolved: number) {
  return (r: SessionResult): boolean => r.type === 'puzzles' && r.solved >= minSolved;
}

/** Game goals: finished (not stopped), without a single peek, and for `pure` steps without asking for help. */
function fair(r: SessionResult, pure: boolean): r is Extract<SessionResult, { type: 'game' }> {
  return r.type === 'game' && !r.aborted && r.boards.length > 0 && r.peeks === 0 && (!pure || r.assists === 0);
}

function winAll(boards: number, pure = false) {
  return (r: SessionResult): boolean => fair(r, pure) && r.boards.length >= boards && r.boards.every((b) => b.result === 'win');
}

function minPoints(p: number, boards: number) {
  return (r: SessionResult): boolean => fair(r, false) && r.boards.length >= boards && r.points >= p;
}

export const STEPS: Step[] = [
  {
    id: 'colors',
    stage: 'See the board',
    title: 'Square colours',
    why: 'Knowing instantly whether a square is light or dark is the base of all board vision: bishops, diagonals and checks follow from it.',
    goal: '20 squares, at least 90% right, averaging under 3.5 seconds.',
    launch: { type: 'exercise', exercise: 'colors', rounds: 20, level: 1 },
    pass: exerciseGoal(90, 3.5),
  },
  {
    id: 'diagonals',
    stage: 'See the board',
    title: 'Diagonals',
    why: 'Bishops and queens move on diagonals. You need to feel which squares connect without seeing them.',
    goal: '20 questions, at least 85% right, averaging under 7 seconds.',
    launch: { type: 'exercise', exercise: 'diagonals', rounds: 20, level: 1 },
    pass: exerciseGoal(85, 7),
  },
  {
    id: 'knight',
    stage: 'See the board',
    title: 'Knight jumps',
    why: 'Knights are the piece blindfold players lose track of most. Counting knight routes builds that picture.',
    goal: '12 questions, at least 85% right.',
    launch: { type: 'exercise', exercise: 'knight', rounds: 12, level: 1 },
    pass: exerciseGoal(85),
  },
  {
    id: 'check',
    stage: 'See the board',
    title: 'Is it check?',
    why: 'Hear a small position and trace every line to the king, noticing blockers. Missing checks is the classic blindfold blunder.',
    goal: '15 positions, at least 85% right.',
    launch: { type: 'exercise', exercise: 'check', rounds: 15, level: 1 },
    pass: exerciseGoal(85),
  },
  {
    id: 'memory',
    stage: 'Hold a position',
    title: 'Position memory',
    why: 'Hear a position once and keep it. This is the "mental board" you will play on.',
    goal: '5 positions × 3 questions, at least 80% right.',
    launch: { type: 'exercise', exercise: 'memory', rounds: 5, level: 1 },
    pass: exerciseGoal(80),
  },
  {
    id: 'mate1',
    stage: 'Hold a position',
    title: 'Blindfold mate in 1',
    why: 'Puzzles read square by square. Small positions first, so you can see the whole board and find the mate.',
    goal: 'Solve at least 8 of 10 on the first try, without peeking.',
    launch: { type: 'puzzles', source: 'position', levels: [1, 2], count: 10 },
    pass: puzzleGoal(8),
  },
  {
    id: 'tracking',
    stage: 'Follow a game',
    title: 'Follow the moves',
    why: 'In a blindfold game you only hear moves. Track a short game from move one and answer questions about the result.',
    goal: '4 games × 3 questions, at least 75% right.',
    launch: { type: 'exercise', exercise: 'tracking', rounds: 4, level: 1 },
    pass: exerciseGoal(75),
  },
  {
    id: 'tactics1',
    stage: 'Follow a game',
    title: 'Blindfold tactics',
    why: 'Forks, pins, hanging pieces and mates in 2, in positions of 5–7 pieces. Win material without seeing the board.',
    goal: 'Solve at least 7 of 10 on the first try.',
    launch: { type: 'puzzles', source: 'position', levels: [3], count: 10 },
    pass: puzzleGoal(7),
  },
  {
    id: 'game400',
    stage: 'First games',
    title: 'First blindfold game',
    why: 'Your first full game without sight, against a ~400 opponent. The announcer reads their moves; you say yours.',
    goal: 'Win one game. No peeking at the board.',
    launch: { type: 'game', boards: 1, level: 'b400', color: 'white', strict: 'nopeek' },
    pass: winAll(1),
  },
  {
    id: 'gamepuzzles1',
    stage: 'First games',
    title: 'Listen and strike',
    why: 'Hear a short game from the start, then find the winning move in the final position: the real blindfold skill.',
    goal: 'Solve at least 6 of 8 on the first try, without asking for the position.',
    launch: { type: 'puzzles', source: 'game', levels: [1], count: 8 },
    pass: puzzleGoal(6),
  },
  {
    id: 'game600',
    stage: 'First games',
    title: 'Beat a 600 blindfold',
    why: 'The opponent strength of your final goal, one board at a time.',
    goal: 'Win one game against ~600. No peeking.',
    launch: { type: 'game', boards: 1, level: 'b600', color: 'white', strict: 'nopeek' },
    pass: winAll(1),
  },
  {
    id: 'tactics2',
    stage: 'Bigger boards',
    title: 'Busy positions',
    why: 'Positions with 8–10 pieces. Real games are crowded; keep every piece in place.',
    goal: 'Solve at least 7 of 10 on the first try.',
    launch: { type: 'puzzles', source: 'position', levels: [4], count: 10 },
    pass: puzzleGoal(7),
  },
  {
    id: 'twoboard',
    stage: 'Two boards',
    title: 'Two-board tracking',
    why: 'Two games read alternately. Keeping boards apart is the new skill a simul demands.',
    goal: '3 rounds × 4 questions, at least 75% right.',
    launch: { type: 'exercise', exercise: 'twoboard', rounds: 3, level: 1 },
    pass: exerciseGoal(75),
  },
  {
    id: 'simul2',
    stage: 'Two boards',
    title: '2-board blindfold simul',
    why: 'Your first simul: two opponents (~600), you play White on both. The announcer goes board to board.',
    goal: 'Win both games. No peeking.',
    launch: { type: 'game', boards: 2, level: 'b600', color: 'white', strict: 'nopeek' },
    pass: winAll(2),
  },
  {
    id: 'gamepuzzles2',
    stage: 'Three boards',
    title: 'Longer games, then strike',
    why: 'Follow 17–30 half-moves, then find the tactic. Builds the stamina to track three games deep into the middlegame.',
    goal: 'Solve at least 6 of 8 on the first try, without asking for the position.',
    launch: { type: 'puzzles', source: 'game', levels: [2], count: 8 },
    pass: puzzleGoal(6),
  },
  {
    id: 'simul3a',
    stage: 'Three boards',
    title: '3-board simul (qualifier)',
    why: 'Three opponents (~600). Get used to the rhythm of three boards before the final.',
    goal: 'Score at least 2 points out of 3. No peeking.',
    launch: { type: 'game', boards: 3, level: 'b600', color: 'white', strict: 'nopeek' },
    pass: minPoints(2, 3),
  },
  {
    id: 'final',
    stage: 'The goal',
    title: 'FINAL: win a 3-board blindfold simul',
    why: 'Three ~600 opponents, all blindfold, tournament style: no peeking and no asking where pieces are. Only "repeat" and the move list are allowed.',
    goal: 'Win all three games.',
    launch: { type: 'game', boards: 3, level: 'b600', color: 'white', strict: 'pure' },
    pass: winAll(3, true),
  },
  // ----- bonus challenges -----
  {
    id: 'bonus-black',
    bonus: true,
    stage: 'Beyond the goal',
    title: 'Win as Black',
    why: 'With Black you react instead of leading, and the board is mirrored in your head. One game against ~600.',
    goal: 'Win one game as Black. No peeking.',
    launch: { type: 'game', boards: 1, level: 'b600', color: 'black', strict: 'nopeek' },
    pass: winAll(1),
  },
  {
    id: 'bonus-alternate',
    bonus: true,
    stage: 'Beyond the goal',
    title: '3 boards, alternating colours',
    why: 'White on boards 1 and 3, Black on board 2: now the boards differ in more than their moves. Opponents are ~600.',
    goal: 'Score at least 2 points out of 3. No peeking.',
    launch: { type: 'game', boards: 3, level: 'b600', color: 'alternate', strict: 'nopeek' },
    pass: minPoints(2, 3),
  },
  {
    id: 'bonus-800',
    bonus: true,
    stage: 'Beyond the goal',
    title: '3-board simul vs ~800',
    why: 'Stronger opponents punish the loose pieces a 600 lets you get away with.',
    goal: 'Score at least 2 points out of 3. No peeking.',
    launch: { type: 'game', boards: 3, level: 'b800', color: 'white', strict: 'nopeek' },
    pass: minPoints(2, 3),
  },
  {
    id: 'bonus-four',
    bonus: true,
    stage: 'Beyond the goal',
    title: '4-board blindfold simul',
    why: 'One more board than the goal. Four ~600 opponents, four positions to keep apart.',
    goal: 'Score at least 3 points out of 4. No peeking.',
    launch: { type: 'game', boards: 4, level: 'b600', color: 'white', strict: 'nopeek' },
    pass: minPoints(3, 4),
  },
];

/** The 17 steps up to and including the final. */
export const CORE_STEPS: Step[] = STEPS.filter((s) => !s.bonus);

export function stepIndex(id: string): number {
  return STEPS.findIndex((s) => s.id === id);
}

export function isCompleted(id: string): boolean {
  return !!data.path[id]?.completedAt;
}

/** True once every core step (up to the final) is done. */
export function coreComplete(): boolean {
  return CORE_STEPS.every((s) => isCompleted(s.id));
}

/** The first step that is not completed, over the full list with bonus steps (-1 when everything is done). */
export function currentStepIndex(): number {
  return STEPS.findIndex((s) => !isCompleted(s.id));
}

/**
 * Core steps open one at a time: everything up to the first unfinished one.
 * Bonus steps all open together once the core path is complete. Unknown ids are locked.
 */
export function isUnlocked(id: string): boolean {
  const i = stepIndex(id);
  if (i < 0) return false;
  if (isCompleted(id)) return true;
  if (STEPS[i].bonus) return coreComplete();
  const cur = STEPS.findIndex((s) => !s.bonus && !isCompleted(s.id));
  return cur === -1 || i <= cur;
}

export function describeResult(r: SessionResult): string {
  if (r.type === 'exercise') return `${r.correct}/${r.total} right (${pct(r.correct, r.total)}%), avg ${(r.avgMs / 1000).toFixed(1)}s`;
  if (r.type === 'puzzles') return `${r.solved}/${r.total} solved`;
  if (r.type === 'ladder') return `${r.best} pieces`;
  const res = r.boards.map((b) => (b.result === 'win' ? 'W' : b.result === 'loss' ? 'L' : b.result === 'draw' ? 'D' : '–')).join(' ');
  return `${r.points}/${r.boards.length} points (${res})${r.peeks ? `, ${r.peeks} peeks` : ''}`;
}

/**
 * Record a path attempt. Returns true if the step was just completed.
 * Results that cannot belong to the step (a timed sprint, or another kind of session) are ignored.
 */
export function recordStepAttempt(stepId: string, r: SessionResult): boolean {
  const step = STEPS.find((s) => s.id === stepId);
  if (!step || r.type !== step.launch.type || (r.type === 'exercise' && r.sprint)) return false;
  const prog = (data.path[stepId] ??= { attempts: 0 });
  prog.attempts++;
  prog.lastResult = describeResult(r);
  const passed = step.pass(r);
  const first = passed && !prog.completedAt;
  if (first) prog.completedAt = Date.now();
  if (passed) prog.best = prog.lastResult;
  save();
  return first;
}
