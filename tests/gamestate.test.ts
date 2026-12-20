import { describe, expect, it } from 'vitest';
import { Game } from '../src/chess/game.ts';
import { analyzeMove } from '../src/chess/analysis.ts';
import { parseYesNo } from '../src/voice/parse.ts';
import { data, normalize } from '../src/store.ts';
import type { ActiveGame, BoardRecord } from '../src/store.ts';
import {
  activeToRecord,
  agoWords,
  blunderReason,
  buildActive,
  costliestMistake,
  debriefSentences,
  describeActive,
  discardActive,
  hasContact,
  isGuardWorthy,
  isPlainYes,
  lastGameRecordId,
  lastMovesText,
  moveEvents,
  newBoardRecord,
  nextTurn,
  restoreActive,
  resumeRecap,
  uniqueGameId,
} from '../src/ui/session/gamestate.ts';
import type { GameLaunch } from '../src/ui/session/gamestate.ts';

const launch: GameLaunch = { type: 'game', boards: 3, level: 'b600', color: 'alternate', strict: 'free' };

function rec(user: 0 | 1, sans: string[], extra: Partial<BoardRecord> = {}): BoardRecord {
  return { ...newBoardRecord(user), sans, ...extra };
}

/** Analyse every user move of a game the way the session does. */
function analysed(user: 0 | 1, sans: string[], extra: Partial<BoardRecord> = {}): BoardRecord {
  const g = new Game();
  const analysis = [];
  for (const s of sans) {
    const m = g.pos.moveFromText(s)!;
    if (g.turn === user) analysis.push(analyzeMove(g.pos, m, g.ply));
    g.play(m);
  }
  return rec(user, sans, { analysis, ...extra });
}

describe('plain yes (resign / confirm / blunder check answers)', () => {
  it('a move that ends in "check" is not a yes', () => {
    // These answers used to resign the game or confirm the wrong move.
    expect(parseYesNo('knight f7 check')).not.toBe(true);
    expect(isPlainYes('knight f7 check')).toBe(false);
    expect(isPlainYes('no, bishop b5 check')).toBe(false);
  });
  it('accepts only a real confirmation', () => {
    for (const t of ['yes', 'Yes.', 'yeah', 'ok', 'confirm', 'yes please', 'play it', 'yes, play it anyway', 'do it']) expect(isPlainYes(t), t).toBe(true);
    for (const t of ['knight f7 check', 'no, bishop b5 check', 'no', 'check', '', 'e4', 'not sure', 'repeat', 'yes knight f3']) expect(isPlainYes(t), t).toBe(false);
  });
});

describe('checkpoint and resume', () => {
  it('nextTurn skips finished boards and wraps', () => {
    expect(nextTurn([false, false, false], 1)).toBe(1);
    expect(nextTurn([false, true, true], 1)).toBe(0);
    expect(nextTurn([true, true, false], 3)).toBe(2);
    expect(nextTurn([true, true], 0)).toBe(-1);
  });

  it('round-trips through storage (JSON + normalize) and rebuilds the boards', () => {
    const boards = [
      { rec: analysed(0, ['e4', 'e5', 'Nf3', 'Nc6']), done: false, losingStreak: 0 },
      { rec: rec(1, ['d4', 'd5', 'c4'], { peeks: 1 }), done: false, losingStreak: 2 },
      { rec: rec(0, ['f3', 'e5', 'g4', 'Qh4#'], { result: 'loss', reason: 'checkmate' }), done: true, losingStreak: 0 },
    ];
    const a = buildActive({ ...launch, resume: true }, 'step-7', 1000, 61_500.4, 1, boards, 5000);
    expect(a.launch).toEqual(launch); // no `resume` flag in the stored launch
    expect(a).toMatchObject({ stepId: 'step-7', started: 1000, elapsedMs: 61_500, turn: 1, savedAt: 5000 });

    const stored = normalize({ ...JSON.parse(JSON.stringify(data)), active: JSON.parse(JSON.stringify(a)) }).active!;
    expect(stored).toEqual(a);
    const r = restoreActive(stored)!;
    expect(r.turn).toBe(1);
    expect(r.boards.map((b) => b.game.ply)).toEqual([4, 3, 4]);
    expect(r.boards.map((b) => b.user)).toEqual([0, 1, 0]);
    expect(r.boards.map((b) => b.done)).toEqual([false, false, true]);
    expect(r.boards[0].rec.analysis.map((x) => x.san)).toEqual(['e4', 'Nf3']);
    expect(r.boards[1].rec.peeks).toBe(1);
    expect(r.boards[1].losingStreak).toBe(2);
    expect(r.boards[1].game.turn).toBe(1); // user (Black) to move
    expect(r.boards[2].rec.result).toBe('loss');
  });

  it('moves the turn off a finished board', () => {
    const a = buildActive(launch, undefined, 1, 0, 0, [
      { rec: rec(0, ['f3', 'e5', 'g4', 'Qh4#'], { result: 'loss', reason: 'checkmate' }), done: true, losingStreak: 0 },
      { rec: rec(0, ['e4']), done: false, losingStreak: 0 },
    ]);
    expect(a.turn).toBe(1);
    expect('stepId' in a).toBe(false);
  });

  it('survives a damaged checkpoint: keeps the legal prefix and drops analysis past it', () => {
    const good = analysed(0, ['e4', 'e5', 'Nf3', 'Nc6']);
    const a = buildActive(launch, undefined, 1, 0, 0, [{ rec: { ...good, sans: ['e4', 'e5', 'Qh7', 'Nc6'] }, done: false, losingStreak: 0 }]);
    const r = restoreActive(a)!;
    expect(r.boards[0].rec.sans).toEqual(['e4', 'e5']);
    expect(r.boards[0].rec.analysis.map((x) => x.ply)).toEqual([0]);
  });

  it('a game that ended right before the app was closed is restored as finished', () => {
    const a = buildActive(launch, undefined, 1, 0, 0, [
      { rec: rec(0, ['f3', 'e5', 'g4', 'Qh4#']), done: false, losingStreak: 0 },
      { rec: rec(0, []), done: false, losingStreak: 0 },
    ]);
    const r = restoreActive(a)!;
    expect(r.boards[0]).toMatchObject({ done: true, rec: { result: 'loss', reason: 'checkmate' } });
    expect(r.turn).toBe(1);
    // ... and with nothing left to play there is nothing to resume.
    expect(restoreActive({ ...a, boards: [a.boards[0]] })).toBeNull();
    expect(restoreActive(null)).toBeNull();
  });

  it('describes the unfinished game for the home screen', () => {
    const sans = Game.fromSans(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']).sans();
    const a = buildActive(launch, undefined, 0, 0, 1, [
      { rec: rec(0, ['e4']), done: false, losingStreak: 0 },
      { rec: rec(1, sans), done: false, losingStreak: 0 },
      { rec: rec(0, ['f3', 'e5', 'g4', 'Qh4#'], { result: 'loss' }), done: true, losingStreak: 0 },
    ], 1_000_000);
    expect(describeActive(a, 1_000_000 + 5 * 60_000)).toEqual({ title: '3-board simul vs ~600 (casual)', detail: 'Move 5 · board 2 to play · 1 finished · saved 5 min ago' });
    const single = buildActive({ ...launch, boards: 1, level: 'b1000' }, undefined, 0, 0, 0, [{ rec: rec(1, ['e4']), done: false, losingStreak: 0 }], 0);
    expect(describeActive(single, 10_000)).toEqual({ title: 'Blindfold game vs ~1000', detail: 'Move 1 · you are Black · saved just now' });
    expect([agoWords(59_000), agoWords(3_600_000), agoWords(49 * 3_600_000)]).toEqual(['just now', '1 h ago', '2 days ago']);
  });

  it('record ids never collide', () => {
    const id = uniqueGameId(123456, []);
    expect(id).toBe('g' + (123456).toString(36));
    expect(uniqueGameId(123456, [id])).toBe(id + '-2');
    expect(uniqueGameId(123456, [id, id + '-2'])).toBe(id + '-3');
  });

  it('discardActive keeps the unfinished game as a record and clears the checkpoint', () => {
    data.games.length = 0;
    const a: ActiveGame = buildActive(launch, 's1', 777, 9000, 0, [
      { rec: rec(0, ['e4', 'e5'], { result: 'win' }), done: false, losingStreak: 0 },
      { rec: rec(0, ['f3', 'e5', 'g4', 'Qh4#'], { result: 'loss', reason: 'checkmate' }), done: true, losingStreak: 0 },
    ]);
    data.games.push({ ...activeToRecord(a, [])!, boards: [] }); // an older record with the same start time
    data.active = a;
    discardActive();
    expect(data.active).toBeNull();
    expect(data.games).toHaveLength(2);
    const g = data.games[1];
    expect(g.id).toBe(uniqueGameId(777, []) + '-2');
    expect(lastGameRecordId()).toBe(g.id);
    expect(g).toMatchObject({ t: 777, level: 'b600', stepId: 's1', durationMs: 9000 });
    expect(g.boards.map((b) => b.result)).toEqual(['unfinished', 'loss']);
    // Nothing played: nothing to keep.
    data.active = buildActive(launch, undefined, 1, 0, 0, [{ rec: rec(0, []), done: false, losingStreak: 0 }]);
    discardActive();
    expect(data.active).toBeNull();
    expect(data.games).toHaveLength(2);
    data.games.length = 0;
  });
});

describe('spoken text', () => {
  it('reads only the last two full moves', () => {
    const g = Game.fromSans(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4']);
    expect(lastMovesText(g.history)).toEqual(['3. Bishop b5, a6.', '4. Bishop a4.']);
    g.play(g.pos.moveFromText('Nf6')!);
    expect(lastMovesText(g.history)).toEqual(['3. Bishop b5, a6.', '4. Bishop a4, Knight f6.']);
    expect(lastMovesText(Game.fromSans(['e4']).history)).toEqual(['1. e4.']);
    expect(lastMovesText(Game.fromSans(['e4', 'e5', 'Nf3']).history)).toEqual(['1. e4, e5.', '2. Knight f3.']);
    expect(lastMovesText([])).toEqual([]);
  });

  it('recaps every board when a simul is resumed', () => {
    const mk = (user: 0 | 1, sans: string[], done = false, result: BoardRecord['result'] = 'unfinished') => ({ game: Game.fromSans(sans), user, done, rec: rec(user, sans, { result }) });
    expect(resumeRecap([mk(0, ['e4', 'e5', 'Nf3', 'Nf6']), mk(1, []), mk(0, ['f3', 'e5', 'g4', 'Qh4#'], true, 'loss')])).toEqual([
      'Resuming your 3-board simul.',
      'Board 1, move 3, you are White. Black played Knight f6.',
      'Board 2, move 1, you are Black. No moves yet.',
      'Board 3 is finished: you lost.',
    ]);
    expect(resumeRecap([mk(1, ['d4'])])).toEqual(['Resuming your game.', 'Move 1, you are Black. White played d4.']);
  });

  it('explains a blunder in a few words', () => {
    const g = Game.fromSans(['e4', 'e5', 'Nf3', 'Nc6']);
    const m = g.pos.moveFromText('Ba6')!;
    const a = analyzeMove(g.pos, m, g.ply);
    expect(isGuardWorthy(a)).toBe(true);
    expect(blunderReason(g.pos, m, a)).toMatch(/^That loses your bishop on a6 to the (pawn|knight)\.$/);
    const safe = g.pos.moveFromText('Bc4')!;
    expect(isGuardWorthy(analyzeMove(g.pos, safe, g.ply))).toBe(false);
    // Walking into mate in one.
    const g2 = Game.fromSans(['f3', 'e5']);
    const m2 = g2.pos.moveFromText('g4')!;
    const a2 = analyzeMove(g2.pos, m2, g2.ply);
    expect(a2.tags).toContain('allowed-mate');
    expect(blunderReason(g2.pos, m2, a2)).toBe('That allows a forced mate.');
  });

  it('debrief: result and the most costly mistake', () => {
    const b1 = analysed(0, ['e4', 'e5', 'Nf3', 'Nc6', 'Ba6', 'bxa6'], { result: 'win', reason: 'resign' });
    const b2 = analysed(0, ['f3', 'e5', 'g4', 'Qh4#'], { result: 'loss', reason: 'checkmate' });
    const b3 = analysed(0, ['e4', 'e5'], { result: 'draw', reason: 'agreement' });
    expect(costliestMistake([b1, b2, b3])).toMatchObject({ board: 1, analysis: { san: 'g4' } });
    expect(debriefSentences([b1, b2, b3])).toEqual(['You won 1 of 3 and drew 1.', 'Board 2, move 2: g4 allowed a forced mate.']);
    expect(debriefSentences([b1])).toEqual(['You won by resignation in 3 moves.', 'Move 3: Bishop a6 lost the bishop to the pawn on b7.']);
    expect(debriefSentences([b2])[0]).toBe('You lost by checkmate after 2 moves.');
    expect(debriefSentences([b3])).toEqual(['A draw by agreement after 1 move.']);
    expect(debriefSentences([])).toEqual([]);
  });
});

describe('stat events per move', () => {
  const g = Game.fromSans(['e4', 'e5', 'Nf3', 'Nc6']);
  it('a quiet move records nothing; a clean streak records memory once in a while', () => {
    const m = g.pos.moveFromText('Bc4')!;
    const a = analyzeMove(g.pos, m, g.ply);
    expect(hasContact(g.pos, m)).toBe(false);
    expect(moveEvents(a, { multi: true, board: 2, contact: false, cleanMoves: 3 })).toEqual([]);
    expect(moveEvents(a, { multi: false, board: 1, contact: false, cleanMoves: 4 })).toEqual([['memory', true]]);
    expect(moveEvents(a, { multi: true, board: 2, contact: true, cleanMoves: 8 })).toEqual([
      ['hanging', true],
      ['memory', true],
      ['multiboard', true],
    ]);
  });
  it('a hung piece is a weighted failure with detail', () => {
    const m = g.pos.moveFromText('Ba6')!;
    expect(hasContact(g.pos, m)).toBe(true);
    const ev = moveEvents(analyzeMove(g.pos, m, g.ply), { multi: true, board: 2, contact: true, cleanMoves: 1 });
    expect(ev.map((e) => [e[0], e[1], e[2]])).toEqual([
      ['hanging', false, 6],
      ['multiboard', false, 6],
    ]);
    expect(ev[1][3]).toMatch(/^Board 2, move 3 Ba6: /);
  });
  it('40 clean moves produce a handful of events, not hundreds', () => {
    const m = g.pos.moveFromText('Bc4')!;
    const a = analyzeMove(g.pos, m, g.ply);
    let n = 0;
    for (let i = 1; i <= 40; i++) n += moveEvents(a, { multi: true, board: 1, contact: false, cleanMoves: i }).length;
    expect(n).toBe(20); // the old code recorded 3 per move = 120
  });
});
