import { describe, expect, it } from 'vitest';
import bank from '../src/data/puzzles.json';
import { Position } from '../src/chess/board.ts';
import { Game } from '../src/chess/game.ts';
import { judgePuzzleMove, tryPositionPuzzle } from '../src/training/puzzlegen.ts';
import type { Puzzle } from '../src/training/puzzlegen.ts';
import { EXERCISES, checkAnswer } from '../src/training/exercises.ts';
import type { Expected } from '../src/training/exercises.ts';
import { CORE_STEPS, STEPS } from '../src/training/path.ts';
import { mulberry32 } from '../src/util/rng.ts';

const puzzles = bank as Puzzle[];

describe('puzzle bank', () => {
  it('has puzzles for every level', () => {
    for (const lvl of [1, 2, 3, 4, 5]) expect(puzzles.filter((p) => p.kind === 'position' && p.level === lvl).length).toBeGreaterThan(30);
    for (const lvl of [1, 2, 3]) expect(puzzles.filter((p) => p.kind === 'game' && p.level === lvl).length).toBeGreaterThan(20);
  });
  it('every solution is legal and accepted by the judge', () => {
    for (const p of puzzles) {
      const pos = Position.fromFEN(p.fen);
      const m = pos.moveFromText(p.solution[0]);
      expect(m, p.id).not.toBeNull();
      expect(judgePuzzleMove(p, pos, m!, 0).correct, p.id).toBe(true);
      if (p.mate === 1) {
        pos.makeMove(m!);
        expect(pos.isCheckmate(), p.id).toBe(true);
      }
      if (p.kind === 'game') expect(Game.fromSans(p.moves!).pos.toFEN()).toBe(p.fen);
    }
  });
  it('rejects a random wrong move', () => {
    const p = puzzles.find((x) => x.level === 3 && !x.mate)!;
    const pos = Position.fromFEN(p.fen);
    const sol = pos.moveFromText(p.solution[0])!;
    const wrong = pos.legalMoves().find((m) => m.from !== sol.from && !m.captured)!;
    expect(judgePuzzleMove(p, pos, wrong, 0).correct).toBe(false);
  });
  it('can generate puzzles on the device', () => {
    const rng = mulberry32(3);
    let found: Puzzle | null = null;
    for (let i = 0; i < 2000 && !found; i++) found = tryPositionPuzzle(1, rng);
    expect(found?.mate).toBe(1);
  });
});

function correctAnswer(e: Expected): string {
  switch (e.kind) {
    case 'color':
      return e.value;
    case 'yesno':
      return e.value ? 'yes' : 'no';
    case 'number':
      return String(e.value);
    case 'square':
      return 'abcdefgh'[e.value[0] & 7] + ((e.value[0] >> 4) + 1);
    case 'squareOrNone':
      return e.value === 'none' ? 'none' : 'abcdefgh'[e.value[0] & 7] + ((e.value[0] >> 4) + 1);
    case 'piece':
      return e.value === 'empty' ? 'empty' : `${e.value.color ? 'black' : 'white'} ${['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'][e.value.type]}`;
  }
}

describe('drills', () => {
  it('generate questions whose correct answers are accepted', () => {
    const rng = mulberry32(11);
    for (const def of Object.values(EXERCISES)) {
      for (const lvl of [1, 2, 3]) {
        const r = def.makeRound(rng, lvl);
        expect(r.questions.length).toBeGreaterThan(0);
        for (const q of r.questions) expect(checkAnswer(q.expected, correctAnswer(q.expected)), `${def.id}: ${q.prompt}`).toBe(true);
      }
    }
  });
});

describe('path', () => {
  it('core path ends with the 3-board simul and has unique ids', () => {
    expect(new Set(STEPS.map((s) => s.id)).size).toBe(STEPS.length);
    const last = CORE_STEPS[CORE_STEPS.length - 1];
    expect(last.launch).toMatchObject({ type: 'game', boards: 3, level: 'b600', strict: 'pure' });
    const boards = CORE_STEPS.filter((s) => s.launch.type === 'game').map((s) => (s.launch as { boards: number }).boards);
    expect(boards).toEqual([1, 1, 2, 3, 3]);
  });
  it('judges results', () => {
    const final = CORE_STEPS[CORE_STEPS.length - 1];
    const win = { type: 'game' as const, boards: [{ result: 'win' as const }, { result: 'win' as const }, { result: 'win' as const }], points: 3, peeks: 0, assists: 0, aborted: false };
    expect(final.pass(win)).toBe(true);
    expect(final.pass({ ...win, boards: [...win.boards.slice(0, 2), { result: 'draw' as const }], points: 2.5 })).toBe(false);
    expect(STEPS[0].pass({ type: 'exercise', complete: true, total: 20, correct: 19, avgMs: 2000 })).toBe(true);
    expect(STEPS[0].pass({ type: 'exercise', complete: false, total: 3, correct: 3, avgMs: 2000 })).toBe(false);
  });
});
