import { beforeEach, describe, expect, it } from 'vitest';
import { Position, moveToUci } from '../src/chess/board.ts';
import { mateInOneMoves } from '../src/chess/search.ts';
import { detectThemes, forcesMateInTwo, gamePuzzleSteps, judgeNearBest, judgePuzzleMove, retag, tryPositionPuzzle, validatePuzzle } from '../src/training/puzzlegen.ts';
import type { Puzzle } from '../src/training/puzzlegen.ts';
import { BANK, generatePuzzle, markSeen, pickPuzzles, themeAvailability } from '../src/training/puzzles.ts';
import { DAY_MS, dueMissed, missedCount, pickMissed, recordPuzzleOutcome } from '../src/training/missed.ts';
import { judgeMistakeMove, listMistakes, markMistakeDone, mistakeCount, spokenDate } from '../src/training/mistakes.ts';
import { data } from '../src/store.ts';
import type { BoardRecord } from '../src/store.ts';
import type { MoveAnalysis } from '../src/chess/analysis.ts';
import { mulberry32 } from '../src/util/rng.ts';

beforeEach(() => {
  data.seenPuzzles = [];
  data.puzzles = [];
  data.missed = {};
  data.games = [];
  data.mistakesDone = {};
});

describe('puzzle bank integrity', () => {
  it('every puzzle is sound: legal FEN, legal solution line, true mate claims, games replay to the FEN', () => {
    for (const p of BANK) expect(validatePuzzle(p), p.id).toEqual([]);
  });
  it('ids are unique and themes match what the detector sees', () => {
    expect(new Set(BANK.map((p) => p.id)).size).toBe(BANK.length);
    for (const p of BANK) expect(retag(p), p.id).toEqual(p.themes);
  });
  it('validatePuzzle catches broken entries', () => {
    const good = BANK.find((p) => p.mate === 1 && p.kind === 'position')!;
    const pos = Position.fromFEN(good.fen);
    const quiet = pos.legalMoves().find((m) => !mateInOneMoves(pos).some((x) => moveToUci(x) === moveToUci(m)))!;
    expect(validatePuzzle({ ...good, solution: [moveToUci(quiet)] })).toContain('solution is not mate in one');
    expect(validatePuzzle({ ...good, solution: ['a1a1'] })[0]).toMatch(/illegal/);
    expect(validatePuzzle({ ...good, mate: undefined })).toContain('has an unannounced mate in one');
    const game = BANK.find((p) => p.kind === 'game')!;
    expect(validatePuzzle({ ...game, moves: game.moves!.slice(0, -1) })).toContain('moves do not lead to the FEN');
  });
});

describe('judgePuzzleMove', () => {
  it('accepts every mate in one when several exist, and nothing else', () => {
    const fen = 'k7/8/1K6/8/8/8/8/5Q1R w - - 0 1'; // Qf8# and Rh8#
    const pos = Position.fromFEN(fen);
    const mates = mateInOneMoves(pos);
    expect(mates.length).toBe(2);
    const pz: Puzzle = { id: 't', kind: 'position', fen, solution: [moveToUci(mates[0])], themes: ['mate1'], level: 1, mate: 1 };
    for (const m of pos.legalMoves()) {
      const isMate = mates.some((x) => moveToUci(x) === moveToUci(m));
      expect(judgePuzzleMove(pz, pos, m, 0), pos.san(m)).toMatchObject({ correct: isMate, done: isMate });
    }
  });
  it('mate in two: accepts every first move that forces mate (even past the tenth), rejects the rest, then demands the mate', () => {
    const fen = '7k/8/5K2/8/8/8/8/QR6 w - - 0 1';
    const pos = Position.fromFEN(fen);
    const pz: Puzzle = { id: 't2', kind: 'position', fen, solution: ['b1b7', 'h8g8', 'a1a8'], themes: ['mate2'], level: 3, mate: 2 };
    let good = 0;
    for (const m of pos.legalMoves()) {
      const forced = forcesMateInTwo(pos, m);
      const j = judgePuzzleMove(pz, pos, m, 0);
      expect(j.correct, pos.san(m)).toBe(forced);
      if (!forced) continue;
      good++;
      expect(j.done).toBe(false);
      expect(j.reply, pos.san(m)).toBeTruthy();
      // play it out: after the reply only a mating move is right
      const p2 = pos.clone();
      p2.makeMove(m);
      p2.makeMove(j.reply!);
      const finishers = mateInOneMoves(p2);
      expect(finishers.length).toBeGreaterThan(0);
      for (const f of p2.legalMoves()) expect(judgePuzzleMove(pz, p2, f, 1).correct).toBe(finishers.some((x) => moveToUci(x) === moveToUci(f)));
    }
    expect(good).toBeGreaterThan(3);
    expect(pos.toFEN()).toBe(fen); // the judge leaves the position untouched
  });
  it('mate-in-two puzzles of the bank follow the stored defence on the main line', () => {
    for (const p of BANK.filter((x) => x.mate === 2).slice(0, 12)) {
      const pos = Position.fromFEN(p.fen);
      const j = judgePuzzleMove(p, pos, pos.moveFromText(p.solution[0])!, 0);
      expect(j.correct && !j.done).toBe(true);
      expect(moveToUci(j.reply!)).toBe(p.solution[1]);
    }
  });
  it('material puzzles: the solution is right, a quiet random move is wrong', () => {
    for (const p of BANK.filter((x) => !x.mate && x.kind === 'position').slice(0, 25)) {
      const pos = Position.fromFEN(p.fen);
      const sol = pos.moveFromText(p.solution[0])!;
      expect(judgePuzzleMove(p, pos, sol, 0).correct, p.id).toBe(true);
      const king = pos.legalMoves().find((m) => m.from === pos.kings[pos.turn] && !m.captured && m.from !== sol.from);
      if (king) expect(judgePuzzleMove(p, pos, king, 0).correct, p.id).toBe(false);
    }
  });
  it('judgeNearBest never accepts the banned move and always accepts the best one and mates', () => {
    const pos = Position.fromFEN('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4');
    const mate = pos.moveFromText('Qxf7#')!;
    const dull = pos.moveFromText('Qf3')!;
    expect(judgeNearBest(pos, mate, moveToUci(mate), moveToUci(dull))).toBe(true);
    expect(judgeNearBest(pos, dull, moveToUci(mate), moveToUci(dull))).toBe(false);
    expect(judgeNearBest(pos, pos.moveFromText('a3')!, moveToUci(mate), moveToUci(dull))).toBe(false);
  });
});

describe('theme detection', () => {
  it('finds a discovered attack only when the moving piece opens the line', () => {
    // Rook e1 behind a knight on e4, black queen on e8: any knight move unmasks the rook.
    const pos = Position.fromFEN('4q2k/8/8/8/4N3/8/8/4R1K1 w - - 0 1');
    expect(detectThemes(pos, pos.moveFromText('Nc5')!)).toContain('discovered');
    expect(detectThemes(pos, pos.moveFromText('Kf1')!)).not.toContain('discovered');
  });
  it('does not call castling a discovered attack', () => {
    const pos = Position.fromFEN('5k2/8/8/8/8/8/8/4K2R w K - 0 1'); // castling gives check from f1
    expect(detectThemes(pos, pos.moveFromText('O-O')!)).not.toContain('discovered');
  });
  it('a queen hitting two loose pawns is not a fork; a knight hitting king and rook is', () => {
    const q = Position.fromFEN('7k/8/p3p3/8/8/8/3Q4/6K1 w - - 0 1');
    expect(detectThemes(q, q.moveFromText('Qd6')!)).not.toContain('fork');
    const n = Position.fromFEN('r3k3/8/8/1N6/8/8/8/6K1 w - - 0 1');
    expect(detectThemes(n, n.moveFromText('Nc7+')!)).toContain('fork');
  });
});

describe('pickPuzzles', () => {
  const TILES = ['fork', 'pin', 'hanging', 'mate1', 'mate2', 'skewer', 'discovered', 'back-rank'];
  it('honours the theme filter for every Practice tile', () => {
    for (const theme of TILES) {
      const set = pickPuzzles({ source: 'position', levels: [3, 4], themes: [theme], count: 10 }, mulberry32(1));
      expect(set.length, theme).toBe(10);
      for (const p of set) expect(p.themes, `${theme} ${p.id}`).toContain(theme);
      expect(new Set(set.map((p) => p.id)).size).toBe(set.length);
    }
  });
  it('never pads a themed set with other themes: fewer come back instead', () => {
    const avail = themeAvailability('game');
    const theme = 'discovered';
    const set = pickPuzzles({ source: 'game', levels: [1, 2, 3], themes: [theme], count: 50 }, mulberry32(2));
    expect(set.length).toBe(avail[theme]?.count ?? 0);
    for (const p of set) expect(p.themes).toContain(theme);
    expect(pickPuzzles({ source: 'position', levels: [3], themes: ['no-such-theme'], count: 5 })).toEqual([]);
  });
  it('prefers the requested levels and widens to the nearest ones only when it must', () => {
    const avail = themeAvailability('position');
    const at3 = BANK.filter((p) => p.kind === 'position' && p.level === 3 && p.themes.includes('pin')).length;
    expect(at3).toBeGreaterThan(3);
    const few = pickPuzzles({ source: 'position', levels: [3], themes: ['pin'], count: 3 }, mulberry32(3));
    expect(few.every((p) => p.level === 3)).toBe(true);
    const many = pickPuzzles({ source: 'position', levels: [3], themes: ['pin'], count: avail.pin.count }, mulberry32(3));
    expect(many.length).toBe(avail.pin.count);
    expect(many.slice(0, at3).every((p) => p.level === 3)).toBe(true);
  });
  it('spreads levels, skips seen puzzles, and recycles the oldest once all are seen', () => {
    const set = pickPuzzles({ source: 'position', levels: [1, 2], count: 10 }, mulberry32(4));
    expect(set.filter((p) => p.level === 1).length).toBe(5);
    for (const p of set) markSeen(p.id);
    const again = pickPuzzles({ source: 'position', levels: [1, 2], count: 10 }, mulberry32(4));
    expect(again.some((p) => set.includes(p))).toBe(false);
    const all = BANK.filter((p) => p.kind === 'game' && p.level === 3);
    for (const p of all) markSeen(p.id);
    const recycled = pickPuzzles({ source: 'game', levels: [3], count: 3 }, mulberry32(5));
    expect(recycled.length).toBe(3);
    const recent = new Set(data.seenPuzzles.slice(-Math.floor(all.length / 2)));
    expect(recycled.some((p) => recent.has(p.id))).toBe(false);
  });
  it('themeAvailability reports real counts and levels', () => {
    const a = themeAvailability('position');
    for (const t of TILES) {
      expect(a[t].count, t).toBe(BANK.filter((p) => p.kind === 'position' && p.themes.includes(t)).length);
      expect(a[t].count, t).toBeGreaterThanOrEqual(30);
    }
    expect(a.mate1.levels).toContain(1);
    expect(a.discovered.levels).toEqual([3, 4, 5]);
  });
});

describe('on-device generation', () => {
  it('themed generation returns the theme, verified', () => {
    const rng = mulberry32(9);
    for (const theme of ['discovered', 'mate2', 'back-rank']) {
      let p: Puzzle | null = null;
      for (let i = 0; i < 20000 && !p; i++) p = tryPositionPuzzle(3, rng, { theme, maxNodes: 10_000 });
      expect(p, theme).not.toBeNull();
      expect(p!.themes).toContain(theme);
      expect(validatePuzzle(p!)).toEqual([]);
    }
  });
  it('a single capped try stays short (it used to take up to 600 ms for positions and 1.6 s for games)', () => {
    const rng = mulberry32(21);
    let worst = 0;
    for (let i = 0; i < 400; i++) {
      const t = performance.now();
      tryPositionPuzzle(5, rng, { maxNodes: 10_000 });
      worst = Math.max(worst, performance.now() - t);
    }
    let it = gamePuzzleSteps(3, rng, { maxNodes: 10_000, fastBots: true });
    for (let i = 0; i < 150; i++) {
      const t = performance.now();
      const r = it.next();
      worst = Math.max(worst, performance.now() - t);
      if (r.done) it = gamePuzzleSteps(3, rng, { maxNodes: 10_000, fastBots: true });
    }
    expect(worst).toBeLessThan(500);
  }, 30000); // 550 tries: the whole loop takes over 5 s on a slow CI machine
  it('generatePuzzle yields to the event loop while it works and honours the theme', async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 5);
    // A lucky first try is over before there is anything to yield for, so go on until a search took
    // longer. If generatePuzzle never yielded, the timer could not fire however many are made.
    for (let i = 0; i < 40 && !ticks; i++) {
      const p = await generatePuzzle('position', 3, 15000, 'hanging');
      expect(p).not.toBeNull();
      expect(p!.themes).toContain('hanging');
    }
    clearInterval(timer);
    expect(await generatePuzzle('game', 1, 50, 'mate2')).toBeNull(); // not a theme the game generator can aim for
    expect(ticks).toBeGreaterThan(0);
  }, 20000);
});

describe('missed-puzzle queue', () => {
  const id = BANK[0].id;
  const t0 = 1_700_000_000_000;
  it('comes back after 1, 3, 7 and 21 days, then leaves the queue', () => {
    recordPuzzleOutcome(id, false, t0);
    expect(data.missed[id]).toEqual({ due: t0 + DAY_MS, stage: 0, fails: 1 });
    expect(dueMissed(t0)).toEqual([]);
    expect(missedCount(t0)).toEqual({ due: 0, total: 1 });
    let now = t0 + DAY_MS;
    expect(dueMissed(now)).toEqual([id]);
    for (const days of [3, 7, 21]) {
      recordPuzzleOutcome(id, true, now);
      expect(data.missed[id].due).toBe(now + days * DAY_MS);
      expect(dueMissed(now)).toEqual([]);
      now += days * DAY_MS;
    }
    recordPuzzleOutcome(id, true, now);
    expect(data.missed[id]).toBeUndefined();
  });
  it('a solve before the due date changes nothing; a new failure resets to stage 0', () => {
    recordPuzzleOutcome(id, false, t0);
    recordPuzzleOutcome(id, true, t0 + 1000);
    expect(data.missed[id].stage).toBe(0);
    recordPuzzleOutcome(id, true, t0 + DAY_MS);
    expect(data.missed[id].stage).toBe(1);
    recordPuzzleOutcome(id, false, t0 + 2 * DAY_MS);
    expect(data.missed[id]).toEqual({ due: t0 + 3 * DAY_MS, stage: 0, fails: 2 });
    recordPuzzleOutcome('never-missed', true, t0);
    expect(data.missed['never-missed']).toBeUndefined();
  });
  it('lists the most overdue first and drops ids that left the bank', () => {
    const [a, b] = [BANK[1].id, BANK[2].id];
    recordPuzzleOutcome(a, false, t0 + 5000);
    recordPuzzleOutcome(b, false, t0);
    recordPuzzleOutcome('gone', false, t0 - 9000);
    const now = t0 + 2 * DAY_MS;
    expect(dueMissed(now)).toEqual(['gone', b, a]);
    expect(pickMissed(5, now).map((p) => p.id)).toEqual([b, a]);
    expect(data.missed.gone).toBeUndefined();
    expect(pickMissed(1, now).map((p) => p.id)).toEqual([b]);
  });
});

describe('mistake trainer', () => {
  const an = (ply: number, san: string, bestSan: string, kind: MoveAnalysis['kind'], note = ''): MoveAnalysis => ({
    ply,
    san,
    bestSan,
    bestScore: 0,
    playedScore: -300,
    loss: 300,
    kind,
    tags: kind === 'blunder' ? ['missed-mate'] : [],
    phase: 'opening',
    note,
  });
  const board = (userColor: 0 | 1, sans: string[], analysis: MoveAnalysis[]): BoardRecord => ({
    userColor,
    sans,
    result: 'loss',
    reason: '',
    analysis,
    illegal: [],
    assists: 0,
    peeks: 0,
    undos: 0,
    missedOpponentBlunders: 0,
    opponentBlunders: 0,
  });
  const sans = ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qf3', 'd6'];
  beforeEach(() => {
    data.games = [
      { id: 'old', t: 1000, level: 'b600', durationMs: 1, boards: [board(0, sans, [an(6, 'Qf3', 'Qxf7#', 'blunder', 'You had mate in one with Qxf7#.'), an(4, 'Qh5', 'Qh5', 'mistake'), an(2, 'Bc4', 'Nf3', 'inaccuracy')])] },
      {
        id: 'new',
        t: 2000,
        level: 'b600',
        durationMs: 1,
        boards: [board(0, ['e4', 'e5'], []), board(1, sans.slice(0, 6), [an(5, 'Nf6', 'g6', 'mistake'), an(9, 'Xx1', 'Yy2', 'blunder'), an(3, 'Nc6', 'Zz9', 'blunder')])],
      },
    ];
  });
  it('lists blunders and mistakes with a different best move, newest game first', () => {
    const list = listMistakes();
    expect(list.map((m) => m.key)).toEqual(['new:1:5', 'old:0:6']);
    expect(mistakeCount()).toBe(2);
    const m = list[1];
    expect(m).toMatchObject({ gameId: 'old', board: 1, boards: 1, ply: 6, userColor: 0, played: 'Qf3', playedUci: 'h5f3', best: 'Qxf7#', bestUci: 'h5f7', kind: 'blunder' });
    expect(m.moves).toEqual(sans.slice(0, 6));
    expect(m.fen.startsWith('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w')).toBe(true);
    expect(list[0]).toMatchObject({ board: 2, boards: 2, userColor: 1, playedUci: 'g8f6', bestUci: 'g7g6' });
  });
  it('judges answers: the best move and equally good ones are right, the played move never is', () => {
    const [black, white] = listMistakes();
    expect(judgeMistakeMove(white, 'h5f7')).toBe(true);
    expect(judgeMistakeMove(white, 'h5f3')).toBe(false);
    expect(judgeMistakeMove(white, 'a2a3')).toBe(false);
    expect(judgeMistakeMove(white, 'a1a8')).toBe(false); // not even legal
    expect(judgeMistakeMove(black, 'g7g6')).toBe(true);
    expect(judgeMistakeMove(black, 'g8f6')).toBe(false);
    expect(judgeMistakeMove(black, 'a7a6')).toBe(false); // allows mate on f7
  });
  it('a fixed mistake leaves the list', () => {
    markMistakeDone('old:0:6', 5);
    expect(data.mistakesDone['old:0:6']).toBe(5);
    expect(listMistakes().map((m) => m.key)).toEqual(['new:1:5']);
  });
  it('speaks dates briefly', () => {
    const now = new Date(2026, 11, 20, 15).getTime();
    expect(spokenDate(now - 3600_000, now)).toBe('today');
    expect(spokenDate(new Date(2026, 11, 19, 23).getTime(), now)).toBe('yesterday');
    expect(spokenDate(new Date(2026, 11, 16, 9).getTime(), now)).toBe('Wednesday');
    expect(spokenDate(new Date(2026, 2, 4).getTime(), now)).toBe('March 4');
    expect(spokenDate(new Date(2025, 2, 4).getTime(), now)).toBe('March 4, 2025');
  });
});
