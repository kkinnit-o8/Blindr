// Drives the puzzle session with a scripted shell: what is said, what is accepted, what is recorded.
import { beforeEach, describe, expect, it } from 'vitest';

(globalThis as unknown as { window: unknown }).window ??= globalThis;

import { Position, moveToUci } from '../src/chess/board.ts';
import { mateInOneMoves } from '../src/chess/search.ts';
import { data } from '../src/store.ts';
import type { Puzzle } from '../src/training/puzzlegen.ts';
import { BANK } from '../src/training/puzzles.ts';
import { DAY_MS } from '../src/training/missed.ts';
import { runPuzzles } from '../src/ui/session/puzzle.ts';
import type { SessionShell } from '../src/ui/session/shell.ts';

type Hook = { fen(): string; puzzle: Puzzle };
const hook = (): Hook => (globalThis as unknown as { __blindrPuzzle: Hook }).__blindrPuzzle;

class Abort extends Error {}

/** `script` is called for every input the session waits for; return the text to "say". */
function fakeShell(script: (n: number, said: string[]) => string) {
  const said: string[] = [];
  const calls = { pauses: 0, nudges: [] as number[], boards: [] as string[] };
  let n = 0;
  const shell = {
    paused: false,
    onResume: null as (() => string | string[] | null) | null,
    async say(t: string | string[]) {
      said.push(...(Array.isArray(t) ? t : [t]));
    },
    note() {},
    async input() {
      if (n > 300) throw new Error('script ran away');
      return [script(n++, said)];
    },
    setPad() {},
    setChips() {},
    setProgress() {},
    setBusy() {},
    showBoard(_fen: string, o: { label?: string } = {}) {
      calls.boards.push(o.label ?? '');
    },
    hideBoard() {},
    async pause() {},
    abort() {
      throw new Abort();
    },
    nudgeRate(d: number) {
      calls.nudges.push(d);
      data.settings.rate = Math.round((data.settings.rate + d) * 100) / 100;
      return data.settings.rate;
    },
    async pauseSession() {
      calls.pauses++;
    },
  };
  return { shell: shell as unknown as SessionShell, said, calls };
}

const solutionSan = (): string => {
  const pos = Position.fromFEN(hook().fen());
  const pz = hook().puzzle;
  // at step two of a mate in two, the mate; otherwise the stored first move
  const m = pz.fen === hook().fen() ? pos.moveFromText(pz.solution[0])! : mateInOneMoves(pos)[0];
  return pos.san(m).replace(/[+#]/g, '');
};
const wrongSan = (): string => {
  const pos = Position.fromFEN(hook().fen());
  const sol = hook().puzzle.solution[0];
  const m = pos.legalMoves().find((x) => x.from === pos.kings[pos.turn] && !x.captured && moveToUci(x) !== sol && !mateInOneMoves(pos).some((y) => moveToUci(y) === moveToUci(x)))!;
  return moveToUci(m);
};

beforeEach(() => {
  data.puzzles = [];
  data.seenPuzzles = [];
  data.missed = {};
  data.events = [];
  data.games = [];
  data.mistakesDone = {};
  data.settings.sounds = false;
  data.settings.showBoardAfterPuzzle = false;
  data.settings.rate = 1;
});

describe('puzzle session', () => {
  it('bank positions: clean solves count, the prompts stay as the e2e test expects', async () => {
    const { shell, said } = fakeShell((n) => (n % 2 === 0 ? solutionSan() : 'next'));
    const res = await runPuzzles(shell, { type: 'puzzles', source: 'position', levels: [1, 2], count: 3 });
    expect(res).toEqual({ type: 'puzzles', total: 3, solved: 3 });
    expect(said.filter((s) => /^Puzzle \d\.$/.test(s)).length).toBe(3);
    expect(said.some((s) => s === 'Find mate in one.')).toBe(true);
    expect(said.filter((s) => s === 'Say next when you are ready.').length).toBe(2);
    expect(said.filter((s) => s.startsWith('Correct!')).length).toBe(3);
    expect(data.puzzles.length).toBe(3);
    expect(data.puzzles.every((p) => p.ok)).toBe(true);
    expect(Object.keys(data.missed)).toEqual([]);
  });

  it('three wrong tries end the puzzle, speak the solution and queue it for a retry', async () => {
    const { shell, said } = fakeShell(() => wrongSan());
    const res = await runPuzzles(shell, { type: 'puzzles', source: 'position', levels: [3], count: 1, themes: ['fork'] });
    expect(res).toEqual({ type: 'puzzles', total: 1, solved: 0 });
    expect(said.filter((s) => /Try again, or say solution/.test(s)).length).toBe(2);
    expect(said.some((s) => s.startsWith('The solution: '))).toBe(true);
    const id = data.puzzles[0].id;
    expect(data.puzzles[0].themes).toContain('fork');
    expect(data.missed[id]).toMatchObject({ stage: 0, fails: 1 });
    expect(data.events.some((e) => e.a === 'tactics' && !e.ok && e.d)).toBe(true);
  });

  it('mate in two: a slip on the second move means it is not a clean solve', async () => {
    const run = async (slip: boolean) => {
      data.seenPuzzles = [];
      let slipped = !slip;
      const { shell, said } = fakeShell(() => {
        const atStepTwo = hook().fen() !== hook().puzzle.fen;
        if (atStepTwo && !slipped) {
          slipped = true;
          return wrongSan();
        }
        return solutionSan();
      });
      const res = await runPuzzles(shell, { type: 'puzzles', source: 'position', levels: [3], count: 1, themes: ['mate2'] });
      return { res, said };
    };
    const clean = await run(false);
    expect(clean.said).toContain('Find mate in two.');
    expect(clean.said.some((s) => /^Good\. (White|Black) plays .* Now finish it\.$/.test(s))).toBe(true);
    expect(clean.res.solved).toBe(1);
    const slipped = await run(true);
    expect(slipped.said.some((s) => s.startsWith('Correct!'))).toBe(true);
    expect(slipped.res).toEqual({ type: 'puzzles', total: 1, solved: 0 }); // used to count as solved on the first try
  });

  it('hint, peek and (in game puzzles) asking for the position spoil a clean solve; solution gives up', async () => {
    for (const [help, source] of [['hint', 'position'], ['peek', 'position'], ['position', 'game'], ['solution', 'position']] as const) {
      data.seenPuzzles = [];
      const { shell } = fakeShell((n) => (n === 0 ? help : solutionSan()));
      const res = await runPuzzles(shell, { type: 'puzzles', source, levels: [1], count: 1 });
      expect(res, help).toEqual({ type: 'puzzles', total: 1, solved: 0 });
    }
    // ...but re-reading a position puzzle is free
    const { shell } = fakeShell((n) => (n < 2 ? ['repeat', 'white pieces'][n] : solutionSan()));
    expect((await runPuzzles(shell, { type: 'puzzles', source: 'position', levels: [1], count: 1 })).solved).toBe(1);
  });

  it('pause, slower, faster and last moves are handled without touching the puzzle', async () => {
    const inputs = ['pause', 'slower', 'faster', 'faster', 'last moves', 'status'];
    const { shell, said, calls } = fakeShell((n) => inputs[n] ?? solutionSan());
    const res = await runPuzzles(shell, { type: 'puzzles', source: 'game', levels: [1], count: 1 });
    expect(calls.pauses).toBe(1);
    expect(calls.nudges).toEqual([-0.1, 0.1, 0.1]);
    expect(said).toContain('Slower.');
    expect(said).toContain('Faster.');
    expect(said).toContain('The last moves.');
    expect(said).toContain('Puzzle 1 of 1. 0 solved so far.');
    expect(res.solved).toBe(1);
    const p = fakeShell((n) => (n === 0 ? 'last moves' : solutionSan()));
    await runPuzzles(p.shell, { type: 'puzzles', source: 'position', levels: [1], count: 1 });
    expect(p.said.some((s) => s.startsWith('This puzzle has no moves'))).toBe(true);
  });

  it('a second "next" left over from the previous puzzle does not skip the new one', async () => {
    const inputs = [null, 'next', 'next', null];
    const { shell } = fakeShell((n) => inputs[n] ?? solutionSan());
    const res = await runPuzzles(shell, { type: 'puzzles', source: 'position', levels: [1], count: 2 });
    expect(res).toEqual({ type: 'puzzles', total: 2, solved: 2 });
  });

  it('exit aborts through the shell', async () => {
    const { shell } = fakeShell(() => 'exit');
    await expect(runPuzzles(shell, { type: 'puzzles', source: 'position', levels: [1], count: 2 })).rejects.toBeInstanceOf(Abort);
  });

  it('missed source: serves only due puzzles, announces them, and advances the stage on a clean solve', async () => {
    const empty = fakeShell(() => 'next');
    expect(await runPuzzles(empty.shell, { type: 'puzzles', source: 'missed', levels: [], count: 5 })).toEqual({ type: 'puzzles', total: 0, solved: 0 });
    expect(empty.said[0]).toMatch(/^No missed puzzles are due/);
    const due = BANK.find((p) => p.level === 1)!;
    const later = BANK.find((p) => p.level === 2)!;
    data.missed[due.id] = { due: Date.now() - 1000, stage: 0, fails: 1 };
    data.missed[later.id] = { due: Date.now() + DAY_MS, stage: 0, fails: 1 };
    data.missed.vanished = { due: Date.now() - 5000, stage: 0, fails: 1 };
    const { shell, said } = fakeShell(() => solutionSan());
    const res = await runPuzzles(shell, { type: 'puzzles', source: 'missed', levels: [], count: 5 });
    expect(res).toEqual({ type: 'puzzles', total: 1, solved: 1 });
    expect(said).toContain('Puzzle 1. You missed this one before.');
    expect(data.puzzles[0].id).toBe(due.id);
    expect(data.missed[due.id].stage).toBe(1);
    expect(data.missed[later.id].stage).toBe(0);
    expect(data.missed.vanished).toBeUndefined();
  });

  it('mistakes source: reads the game, names the move played, accepts a better one and marks it fixed', async () => {
    const none = fakeShell(() => 'next');
    expect(await runPuzzles(none.shell, { type: 'puzzles', source: 'mistakes', levels: [], count: 5 })).toEqual({ type: 'puzzles', total: 0, solved: 0 });
    expect(none.said[0]).toMatch(/^No mistakes to fix/);
    data.games = [
      {
        id: 'g1',
        t: Date.now() - 3600_000,
        level: 'b600',
        durationMs: 1,
        boards: [
          {
            userColor: 0,
            sans: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qf3', 'd6'],
            result: 'loss',
            reason: '',
            analysis: [{ ply: 6, san: 'Qf3', bestSan: 'Qxf7#', bestScore: 99999, playedScore: 0, loss: 10000, kind: 'blunder', tags: ['missed-mate'], phase: 'opening', note: 'You had mate in one with Qxf7#.' }],
            illegal: [],
            assists: 0,
            peeks: 0,
            undos: 0,
            missedOpponentBlunders: 0,
            opponentBlunders: 0,
          },
        ],
      },
    ];
    const inputs = ['Qf3', 'a3', 'Qxf7'];
    const { shell, said } = fakeShell((n) => inputs[n]);
    const res = await runPuzzles(shell, { type: 'puzzles', source: 'mistakes', levels: [], count: 5 });
    expect(res).toEqual({ type: 'puzzles', total: 1, solved: 0 }); // found, but not on the first try
    expect(said.some((s) => /^From your game (today|yesterday)\. You are White\.$/.test(s))).toBe(true);
    expect(said.some((s) => s.startsWith('1. '))).toBe(true); // six plies: read as moves
    expect(said.some((s) => /^Here you played .*\. Find a better move\.$/.test(s))).toBe(true);
    expect(said.some((s) => /is what you played\. Try again/.test(s))).toBe(true);
    expect(said.some((s) => /is not good enough\. Try again/.test(s))).toBe(true);
    expect(data.mistakesDone['g1:0:6']).toBeGreaterThan(0);
    expect(data.puzzles).toEqual([]); // own mistakes stay out of the bank statistics
    expect(data.events.some((e) => e.a === 'mates' && !e.ok)).toBe(true);
    // fixed: nothing left
    const after = fakeShell(() => 'next');
    expect((await runPuzzles(after.shell, { type: 'puzzles', source: 'mistakes', levels: [], count: 5 })).total).toBe(0);
  });
});
