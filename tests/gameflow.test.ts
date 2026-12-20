// The game / simul loop driven by a scripted "user" through a fake shell (no DOM, no speech).
import { beforeEach, describe, expect, it } from 'vitest';
import { Position } from '../src/chess/board.ts';
import { Searcher } from '../src/chess/search.ts';
import { AbortError } from '../src/voice/speech.ts';
import { data } from '../src/store.ts';
import { lastGameRecordId, runGame } from '../src/ui/session/game.ts';
import { buildActive, newBoardRecord } from '../src/ui/session/gamestate.ts';
import type { GameLaunch } from '../src/ui/session/gamestate.ts';
import type { SessionShell } from '../src/ui/session/shell.ts';

type Reply = string | null | undefined;
const STOP = '<stop>';
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Answers like a user: `respond` is called after everything the app says. */
class FakeShell {
  said: string[] = [];
  notes: string[] = [];
  strips: { n: number; label: string; state: string }[][] = [];
  busy: boolean[] = [];
  aborted = false;
  paused = false;
  pauses = 0;
  rate = 1;
  onResume: (() => string | string[] | null) | null = null;
  private waiter: { resolve: (v: string[]) => void; reject: (e: Error) => void } | null = null;
  private buffered: string[][] = [];
  respond: (text: string, shell: FakeShell) => Reply;
  constructor(respond: (text: string, shell: FakeShell) => Reply) {
    this.respond = respond;
  }
  private check(): void {
    if (this.aborted) throw new AbortError();
  }
  /** Like typing / speaking: goes to the waiting prompt, or is buffered until the next one. */
  submit(text: string): void {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.resolve([text]);
    } else this.buffered = [[text]];
  }
  abort(): void {
    this.aborted = true;
    this.waiter?.reject(new AbortError());
    this.waiter = null;
  }
  async say(text: string | string[]): Promise<void> {
    this.check();
    const t = Array.isArray(text) ? text.join(' ') : text;
    this.said.push(t);
    setTimeout(() => {
      if (this.aborted) return;
      const r = this.respond(t, this);
      if (r === STOP) this.abort();
      else if (r) this.submit(r);
    }, 2);
    await tick();
    this.check();
  }
  async input(): Promise<string[]> {
    this.check();
    if (this.buffered.length) return this.buffered.shift()!;
    return new Promise((resolve, reject) => (this.waiter = { resolve, reject }));
  }
  async pause(_ms: number): Promise<void> {
    await tick();
    this.check();
  }
  async pauseSession(): Promise<void> {
    this.pauses++;
  }
  nudgeRate(d: number): number {
    this.rate = Math.round(Math.min(1.6, Math.max(0.6, this.rate + d)) * 10) / 10;
    data.settings.rate = this.rate;
    return this.rate;
  }
  note(t: string): void {
    this.notes.push(t);
  }
  setBusy(b: boolean): void {
    this.busy.push(b);
  }
  setBoardStrip(s: { n: number; label: string; state: string }[]): void {
    this.strips.push(s);
  }
  setPad(): void {}
  setChips(): void {}
  setProgress(): void {}
  showBoard(): void {}
  hideBoard(): void {}
}

const hook = (): { fens(): string[]; done(): boolean[] } => (globalThis as unknown as { __blindrGame: { fens(): string[]; done(): boolean[] } }).__blindrGame;
const isPrompt = (t: string): boolean => /Your move\.$|^Board \d\. [A-Za-z]|^(White|Black): /.test(t) && !/checkmate|You (lost|win)/.test(t);
const boardOf = (t: string): number => Number(/Board (\d)/.exec(t)?.[1] ?? 1) - 1;
/** A sensible move for the board the prompt is about. */
function engineMove(t: string): string {
  const pos = Position.fromFEN(hook().fens()[boardOf(t)]);
  const m = new Searcher(20_000).search(pos.clone(), 1).move!;
  return pos.san(m).replace(/[+#]/g, '');
}

async function run(launch: GameLaunch, respond: (text: string, shell: FakeShell) => Reply, stepId?: string): Promise<{ shell: FakeShell; result: Awaited<ReturnType<typeof runGame>> | null }> {
  const shell = new FakeShell(respond);
  let result = null;
  try {
    result = await runGame(shell as unknown as SessionShell, launch, stepId);
  } catch (e) {
    if (!(e instanceof AbortError)) throw e;
  }
  return { shell, result };
}

const simul: GameLaunch = { type: 'game', boards: 2, level: 'b400', color: 'white', strict: 'free' };
const single: GameLaunch = { type: 'game', boards: 1, level: 'b400', color: 'white', strict: 'free' };
/** A checkpoint with the given moves on one board (user is White). */
const seed = (sans: string[], launch: GameLaunch = single): void => {
  data.active = buildActive(launch, undefined, Date.now() - 60_000, 30_000, 0, [{ rec: { ...newBoardRecord(0), sans }, done: false, losingStreak: 0 }]);
};

beforeEach(() => {
  (globalThis as unknown as { window: unknown }).window = globalThis;
  Object.assign(data.settings, { sounds: false, botDelay: false, readBackMoves: true, confirmMoves: false, blunderGuard: true, botResigns: true, rate: 1 });
  data.games.length = 0;
  data.events.length = 0;
  data.active = null;
});

describe('simul: checkpoint, leave, resume, finish', () => {
  it('keeps the game when the user leaves and continues it later', async () => {
    let moves = 0;
    const first = await run(
      simul,
      (t) => {
        if (!isPrompt(t)) return null;
        if (moves === 5) return STOP;
        moves++;
        return engineMove(t);
      },
      'step-x',
    );
    expect(first.result).toBeNull();
    expect(first.shell.said[0]).toMatch(/^Blindfold simul on 2 boards/);
    expect(first.shell.said[1]).toBe('Board 1. Your move.');
    // Left mid-game: no record, but a checkpoint with every half-move.
    expect(data.games).toHaveLength(0);
    const a = data.active!;
    expect(a).toMatchObject({ stepId: 'step-x', turn: 1, launch: { boards: 2, level: 'b400', strict: 'free' } });
    expect(a.boards.map((b) => b.rec.sans.length)).toEqual([5, 4]); // board 1: 3 moves, 2 replies (the third is still to be announced)
    expect(a.boards[0].rec.analysis).toHaveLength(3);
    expect(a.boards[1].rec.analysis).toHaveLength(2);
    expect(a.elapsedMs).toBeGreaterThanOrEqual(0);
    // The strip marks the board to move.
    expect(first.shell.strips.at(-1)!.map((s) => s.state)).toEqual(['waiting', 'active']);
    expect(first.shell.strips.at(-1)![1].label).toBe('move 3');
    // Engine work is wrapped in the busy indicator, and always switched off again.
    expect(first.shell.busy.filter((b) => b).length).toBeGreaterThanOrEqual(10);
    expect(first.shell.busy.at(-1)).toBe(false);
    // The event log is not flooded: 5 moves used to produce 15+ automatic successes.
    expect(data.events.filter((e) => e.ok).length).toBeLessThanOrEqual(6);

    // ----- resume: recap, then board 2 (whose turn it was); resign both to finish -----
    const sansBefore = a.boards.map((b) => [...b.rec.sans]);
    const second = await run({ ...simul, boards: 1, level: 'b1400', resume: true }, (t) => {
      if (/^Resign/.test(t)) return 'yes';
      return isPrompt(t) ? 'resign' : null;
    });
    expect(second.shell.said[0]).toMatch(/^Resuming your 2-board simul\. Board 1, move 3, you are White\. White played .+\. Board 2, move 3, you are White\. Black played /);
    expect(second.shell.said[1]).toMatch(/^Board 2\. .+ Your move\.$/);
    expect(second.shell.said).toContain('Resign board 2? Say yes to confirm.');
    expect(second.shell.said.at(-1)).toBe('The simul is over. You scored 0 out of 2.');
    expect(second.result).toMatchObject({ aborted: false, points: 0, boards: [{ result: 'loss' }, { result: 'loss' }] });
    expect(second.result!.debrief![0]).toBe('You won 0 of 2.');
    expect(data.active).toBeNull();
    expect(data.games).toHaveLength(1);
    const g = data.games[0];
    expect(lastGameRecordId()).toBe(g.id);
    expect(g).toMatchObject({ level: 'b400', stepId: 'step-x', t: a.started });
    expect(g.boards[1].sans).toEqual(sansBefore[1]);
    expect(g.boards[0].sans.slice(0, 5)).toEqual(sansBefore[0]);
    expect(g.boards[0].sans).toHaveLength(6); // the reply that was pending is recomputed and announced after the resume
    expect(g.boards.map((b) => [b.result, b.reason])).toEqual([
      ['loss', 'resign'],
      ['loss', 'resign'],
    ]);
    expect(second.shell.strips.at(-1)!.map((s) => s.state)).toEqual(['loss', 'loss']);
  }, 60_000);

  it('leaving before any move leaves nothing behind; a new game archives an older unfinished one', async () => {
    await run(single, (t) => (isPrompt(t) ? STOP : null));
    expect(data.active).toBeNull();
    expect(data.games).toHaveLength(0);
    seed(['e4', 'e5']);
    const before = lastGameRecordId();
    await run(single, (t) => (isPrompt(t) ? STOP : null));
    expect(data.active).toBeNull();
    expect(data.games.map((g) => g.boards[0].sans)).toEqual([['e4', 'e5']]);
    expect(lastGameRecordId()).toBe(before); // not presented as "the game you just played"
  });

  it('resume without a checkpoint simply starts a new game', async () => {
    const r = await run({ ...single, resume: true }, (t) => (isPrompt(t) ? STOP : null));
    expect(r.shell.said[0]).toMatch(/^Blindfold game against/);
  });
});

describe('answers inside a game', () => {
  it('take-back undoes the move, the reply and their analysis; commands; resume recap', async () => {
    seed(['e4', 'e5']);
    const script = ['Nf3', 'take back', 'last moves', 'slower', 'pause', 'Nc3', STOP];
    const { shell } = await run({ ...single, resume: true }, (t) => (isPrompt(t) || /^(Slower|Took back)/.test(t) ? script.shift() : null));
    const i = shell.said.findIndex((t) => t.startsWith('Took back'));
    expect(shell.said[i]).toBe('Took back your move Knight f3 and the reply. Black: e5. Your move.');
    expect(shell.said[i + 1]).toBe('Last moves: 1. e4, e5. Your move.');
    expect(shell.said[i + 2]).toBe('Slower.');
    expect(shell.rate).toBe(0.9);
    expect(shell.pauses).toBe(1);
    expect(shell.said[i + 3]).toBe('Black: e5. Your move.'); // re-announced after the pause
    expect(shell.said[i + 4]).toBe('You: Knight c3.');
    const b = data.active!.boards[0].rec;
    expect(b.sans.slice(0, 3)).toEqual(['e4', 'e5', 'Nc3']);
    expect(b.undos).toBe(1);
    expect(b.analysis.map((x) => x.san)).toEqual(['Nc3']);
  });

  it('a move said instead of yes does not resign; it is played', async () => {
    seed(['e4', 'e5']);
    const script = ['resign', 'knight f3 check', STOP];
    const { shell } = await run({ ...single, resume: true }, (t) => (isPrompt(t) || /^Resign/.test(t) ? script.shift() : /^Black: /.test(t) ? STOP : null));
    expect(shell.said).toContain('Resign? Say yes to confirm.');
    expect(shell.said).toContain('You: Knight f3.');
    expect(data.active!.boards[0].rec.sans.slice(0, 3)).toEqual(['e4', 'e5', 'Nf3']);
    expect(data.active!.boards[0].done).toBe(false);
  });

  it('confirm each move: a correction replaces the move instead of confirming it', async () => {
    data.settings.confirmMoves = true;
    seed(['e4', 'e5']);
    const { shell } = await run({ ...single, resume: true }, (t) => {
      if (t === 'Knight f3?') return 'no, bishop c4';
      if (t === 'Bishop c4?') return 'yes';
      if (t === 'You: Bishop c4.') return null;
      return /^Black: e5/.test(t) ? 'Nf3' : /^Black: /.test(t) ? STOP : null;
    });
    expect(shell.said).toContain('Bishop c4?');
    expect(data.active!.boards[0].rec.sans.slice(0, 3)).toEqual(['e4', 'e5', 'Bc4']);
  });

  it('blunder check: warns once, "no" asks again, another move is played', async () => {
    seed(['e4', 'e5', 'Nf3', 'Nc6']);
    const script = ['Ba6', 'no', 'Bc4', STOP];
    const { shell } = await run({ ...single, resume: true }, (t) => (isPrompt(t) || /^Blunder check/.test(t) ? script.shift() : null));
    const i = shell.said.findIndex((t) => t.startsWith('Blunder check'));
    expect(shell.said[i]).toMatch(/^Blunder check\. That loses your bishop on a6 to the (pawn|knight)\. Say yes to play it anyway, or give another move\.$/);
    expect(shell.said[i + 1]).toBe('Your move.');
    expect(shell.said[i + 2]).toBe('You: Bishop c4.');
    const b = data.active!.boards[0].rec;
    expect(b.sans[4]).toBe('Bc4');
    expect(b.analysis.map((x) => x.san)).toEqual(['Bc4']); // the rejected move is not recorded
    expect(data.events.some((e) => e.a === 'hanging' && !e.ok)).toBe(false);
  });

  it('blunder check: yes plays it; a different move given directly is played; off in strict games', async () => {
    seed(['e4', 'e5', 'Nf3', 'Nc6']);
    let script = ['Ba6', 'yes', STOP];
    let r = await run({ ...single, resume: true }, (t) => (isPrompt(t) || /^Blunder check/.test(t) ? script.shift() : null));
    expect(data.active!.boards[0].rec.sans[4]).toBe('Ba6');
    expect(data.active!.boards[0].rec.analysis).toHaveLength(1);
    expect(r.shell.said.filter((t) => t.startsWith('Blunder check'))).toHaveLength(1);
    // The failure is recorded once the move can no longer be taken back (here: on leaving).
    expect(data.events.filter((e) => e.a === 'hanging' && !e.ok)).toHaveLength(1);

    seed(['e4', 'e5', 'Nf3', 'Nc6']);
    script = ['Ba6', 'bishop c4', STOP];
    r = await run({ ...single, resume: true }, (t) => (isPrompt(t) || /^Blunder check/.test(t) ? script.shift() : null));
    expect(data.active!.boards[0].rec.sans[4]).toBe('Bc4');
    expect(data.active!.boards[0].rec.analysis.map((x) => x.san)).toEqual(['Bc4']);

    seed(['e4', 'e5', 'Nf3', 'Nc6'], { ...single, strict: 'nopeek' });
    script = ['Ba6', STOP];
    r = await run({ ...single, resume: true }, (t) => (isPrompt(t) ? script.shift() : null));
    expect(r.shell.said.some((t) => t.startsWith('Blunder check'))).toBe(false);
    expect(data.active!.boards[0].rec.sans[4]).toBe('Ba6');
  });

  it('input from before the announcement is not played on the next board', async () => {
    let sent = false;
    const { shell } = await run(simul, (t, sh) => {
      if (t === 'Board 1. Your move.') return 'e4';
      if (t === 'e4.' && !sent) {
        sent = true;
        sh.submit('d4'); // said too early: board 2 has not been announced yet
        return null;
      }
      return t === 'Board 2. Your move.' ? 'Nf3' : /^Board 1\. /.test(t) ? STOP : null;
    });
    expect(shell.notes.some((n) => n.startsWith('Ignored'))).toBe(true);
    expect(data.active!.boards[1].rec.sans[0]).toBe('Nf3');
  });

  it('illegal moves keep the wording and are recorded', async () => {
    seed(['e4', 'e5']);
    const script = ['queen h7', 'repeat', STOP];
    const { shell } = await run({ ...single, resume: true }, (t) => (isPrompt(t) || /^Illegal/.test(t) ? script.shift() : null));
    expect(shell.said.some((t) => /^Illegal: .* Your move\.$/.test(t))).toBe(true);
    expect(shell.said.at(-1)).toBe('Black: e5.');
    expect(data.active!.boards[0].rec.illegal).toHaveLength(1);
  });
});
