import { beforeEach, describe, expect, it } from 'vitest';
import { data } from '../src/store.ts';
import type { AreaId, StatEvent } from '../src/store.ts';
import { CORE_STEPS, STEPS, coreComplete, currentStepIndex, isUnlocked, recordStepAttempt } from '../src/training/path.ts';
import { AREAS, areaScores, areaTrend, readiness, recommendations, trainFor } from '../src/training/weakness.ts';
import type { ExerciseResult, GameSessionResult, SessionResult } from '../src/training/types.ts';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

beforeEach(() => {
  data.events = [];
  data.path = {};
  data.puzzles = [];
  data.games = [];
  data.missed = {};
  data.mistakesDone = {};
});

const ev = (a: AreaId, ok: boolean, t: number, w?: number, d?: string): StatEvent => ({ a, ok: ok ? 1 : 0, t, ...(w !== undefined ? { w } : {}), ...(d ? { d } : {}) });
/** The events game.ts logs for one user move (same order, same millisecond). */
function gameMove(t: number, opts: { hung?: boolean; multi?: boolean; blunder?: boolean } = {}): void {
  data.events.push(ev('hanging', !opts.hung, t, 6, opts.hung ? `Move at ${t}: hung a piece` : undefined));
  data.events.push(ev('memory', true, t));
  if (opts.multi) data.events.push(ev('multiboard', !opts.blunder, t, 6, opts.blunder ? 'blundered on board 2' : undefined));
}
const score = (id: AreaId, now = NOW) => areaScores(now).find((a) => a.id === id)!;

describe('area scores', () => {
  it('starts every area unmeasured at the prior', () => {
    for (const a of areaScores(NOW)) expect(a).toMatchObject({ score: 67, samples: 0, measured: false, recentFails: [] });
  });
  it('a failed memory drill is not drowned by quiet game moves', () => {
    // 20 memory-drill answers, half wrong, then two clean 40-move games.
    for (let i = 0; i < 20; i++) data.events.push(ev('memory', i % 2 === 0, NOW - 3 * DAY + i * 1000, undefined, i % 2 ? `Position memory: question ${i}` : undefined));
    const before = score('memory').score;
    for (let i = 0; i < 80; i++) gameMove(NOW - 2 * DAY + i * 20_000);
    const after = score('memory');
    expect(before).toBeLessThan(60);
    expect(after.score).toBeLessThan(75); // the old formula gave about 90 here
    expect(after.score).toBeGreaterThanOrEqual(before);
    expect(after.measured).toBe(true);
  });
  it('hanging: one hung piece a game is a clear weakness, one in four games is fine', () => {
    for (let i = 0; i < 40; i++) gameMove(NOW - DAY + i * 20_000, { hung: i === 20 });
    const oneGame = score('hanging');
    expect(oneGame.score).toBeGreaterThan(50);
    expect(oneGame.score).toBeLessThan(70);
    expect(oneGame.recentFails.length).toBe(1);
    for (let i = 0; i < 120; i++) gameMove(NOW - DAY / 2 + i * 20_000);
    expect(score('hanging').score).toBeGreaterThanOrEqual(84);
    expect(score('hanging').score).toBeLessThan(92);
  });
  it('clean game moves alone measure hanging only after a real sample, and never push past the evidence', () => {
    for (let i = 0; i < 10; i++) gameMove(NOW - 1000 + i);
    expect(score('hanging').measured).toBe(false);
    for (let i = 0; i < 10; i++) gameMove(NOW - 500 + i);
    expect(score('hanging').measured).toBe(true);
    expect(score('hanging').score).toBeLessThan(90);
  });
  it('speed ignores wrong answers and counts slow correct ones', () => {
    // exercise.ts logs the drill area first, then speed (ok only when right AND fast).
    for (let i = 0; i < 10; i++) {
      data.events.push(ev('geometry', false, NOW - 5000 + i * 10, undefined, 'Square colours: e4'));
      data.events.push(ev('speed', false, NOW - 5000 + i * 10));
    }
    expect(score('speed')).toMatchObject({ measured: false, score: 67, samples: 0 });
    expect(score('geometry').score).toBeLessThan(25);
    for (let i = 0; i < 10; i++) {
      data.events.push(ev('geometry', true, NOW - 4000 + i * 10));
      data.events.push(ev('speed', i < 8, NOW - 4000 + i * 10));
    }
    const s = score('speed');
    expect(s.measured).toBe(true);
    expect(s.samples).toBe(10);
    expect(s.score).toBeGreaterThan(70);
    expect(s.score).toBeLessThan(85);
  });
  it('is stable over time and follows recent form', () => {
    for (let i = 0; i < 30; i++) data.events.push(ev('knight', false, NOW - 120 * DAY + i));
    for (let i = 0; i < 30; i++) data.events.push(ev('knight', true, NOW - DAY + i));
    const s = score('knight').score;
    expect(s).toBeGreaterThan(80); // old failures have faded
    expect(Math.abs(score('knight', NOW + DAY).score - s)).toBeLessThanOrEqual(1); // no jump from one day to the next
    expect(score('knight', NOW + 400 * DAY).measured).toBe(true);
  });
  it('recentFails: newest last, no duplicates', () => {
    for (const [i, d] of ['a', 'b', 'b', 'c', 'c', 'd'].entries()) data.events.push(ev('checks', false, NOW - 100 + i, undefined, d));
    expect(score('checks').recentFails).toEqual(['b', 'c', 'd']);
  });
  it('failure severity counts', () => {
    for (let i = 0; i < 10; i++) data.events.push(ev('tactics', true, NOW - 100 + i));
    data.events.push(ev('tactics', false, NOW - 50, 4, 'missed a free queen'));
    const heavy = score('tactics').score;
    data.events[data.events.length - 1] = ev('tactics', false, NOW - 50, 1, 'wrong puzzle');
    expect(score('tactics').score).toBeGreaterThan(heavy);
  });
});

describe('recommendations', () => {
  it('weakest measured area first, with a drill that trains it', () => {
    for (let i = 0; i < 10; i++) data.events.push(ev('knight', i < 2, NOW - 100 + i, undefined, 'Knight jumps: b1 to g5'));
    for (let i = 0; i < 10; i++) data.events.push(ev('checks', i < 6, NOW - 100 + i, undefined, 'Is it check?'));
    for (let i = 0; i < 10; i++) data.events.push(ev('geometry', true, NOW - 100 + i));
    data.events.push(ev('mates', false, NOW)); // not measured: not judged
    const recs = recommendations(3);
    expect(recs.map((r) => r.area.id)).toEqual(['knight', 'checks']);
    expect(recs[0].reason).toBe('Knight jumps: b1 to g5');
    expect(recs[0].area.train[0].launch).toMatchObject({ type: 'exercise', exercise: 'knight' });
  });
  it('every area has at least one drill, and the mistake trainer is offered only when there are mistakes', () => {
    for (const id of Object.keys(AREAS) as AreaId[]) expect(trainFor(id).length, id).toBeGreaterThan(0);
    expect(trainFor('hanging').some((t) => t.launch.type === 'puzzles' && t.launch.source === 'mistakes')).toBe(false);
    data.games = [
      {
        id: 'g',
        t: 1,
        level: 'b600',
        durationMs: 1,
        boards: [
          {
            userColor: 0,
            sans: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qf3'],
            result: 'loss',
            reason: '',
            analysis: [{ ply: 6, san: 'Qf3', bestSan: 'Qxf7#', bestScore: 99999, playedScore: 0, loss: 10000, kind: 'blunder', tags: ['missed-mate'], phase: 'opening', note: '' }],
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
    expect(trainFor('hanging')[0].launch).toMatchObject({ type: 'puzzles', source: 'mistakes' });
  });
  it('tactics leads with the weakest theme', () => {
    for (let i = 0; i < 6; i++) data.puzzles.push({ id: `x${i}`, ok: i === 0, themes: ['pin'], level: 3, kind: 'position', t: NOW, ms: 1, assisted: false });
    for (let i = 0; i < 6; i++) data.puzzles.push({ id: `y${i}`, ok: true, themes: ['fork'], level: 3, kind: 'position', t: NOW, ms: 1, assisted: false });
    expect(trainFor('tactics')[0].launch).toMatchObject({ type: 'puzzles', themes: ['pin'] });
  });
});

describe('readiness and trend', () => {
  it('readiness runs from 0 for a new user to 100 for a finished path with perfect areas', () => {
    expect(readiness(NOW)).toEqual({ score: 0, measured: 0 });
    for (const s of CORE_STEPS.slice(0, 8)) data.path[s.id] = { attempts: 1, completedAt: NOW };
    const half = readiness(NOW);
    expect(half.score).toBe(Math.round((100 * 8) / 17));
    for (let i = 0; i < 40; i++) data.events.push(ev('geometry', true, NOW - i));
    const better = readiness(NOW);
    expect(better.measured).toBe(1);
    expect(better.score).toBeGreaterThan(half.score);
    data.events = [];
    for (let i = 0; i < 40; i++) data.events.push(ev('geometry', false, NOW - i));
    expect(readiness(NOW).score).toBeLessThan(half.score);
    data.events = [];
    for (const s of CORE_STEPS) data.path[s.id] = { attempts: 1, completedAt: NOW };
    expect(readiness(NOW).score).toBe(100);
    for (const id of Object.keys(AREAS) as AreaId[]) for (let i = 0; i < 200; i++) data.events.push(ev(id === 'hanging' ? 'knight' : id, true, NOW - i));
    expect(readiness(NOW).score).toBeGreaterThanOrEqual(99);
  });
  it('areaTrend gives one score per week, oldest first, NaN for weeks without events', () => {
    for (let i = 0; i < 10; i++) data.events.push(ev('knight', false, NOW - 20 * DAY + i));
    for (let i = 0; i < 30; i++) data.events.push(ev('knight', true, NOW - DAY + i));
    const t = areaTrend('knight', 4, NOW);
    expect(t.length).toBe(4);
    expect(Number.isNaN(t[0])).toBe(true); // 28-21 days ago: nothing yet
    expect(t[1]).toBeLessThan(30); // the week of the failures
    expect(Number.isNaN(t[2])).toBe(true);
    expect(t[3]).toBe(areaScores(NOW).find((a) => a.id === 'knight')!.score);
    expect(t[3]).toBeGreaterThan(t[1]);
    expect(areaTrend('mates', 8, NOW).every(Number.isNaN)).toBe(true);
    expect(areaTrend('knight', 8, NOW).length).toBe(8);
  });
});

describe('path', () => {
  const ex = (correct: number, total: number, avgMs = 1000, extra: Partial<ExerciseResult> = {}): ExerciseResult => ({ type: 'exercise', complete: true, total, correct, avgMs, ...extra });
  const game = (results: GameSessionResult['boards'][number]['result'][], extra: Partial<GameSessionResult> = {}): GameSessionResult => ({
    type: 'game',
    boards: results.map((result) => ({ result })),
    points: results.reduce((n, r) => n + (r === 'win' ? 1 : r === 'draw' ? 0.5 : 0), 0),
    peeks: 0,
    assists: 0,
    aborted: false,
    ...extra,
  });
  const step = (id: string) => STEPS.find((s) => s.id === id)!;

  it('keeps the 17 core steps and adds four bonus steps after the final', () => {
    expect(CORE_STEPS.map((s) => s.id)).toEqual([
      'colors', 'diagonals', 'knight', 'check', 'memory', 'mate1', 'tracking', 'tactics1', 'game400', 'gamepuzzles1', 'game600', 'tactics2', 'twoboard', 'simul2', 'gamepuzzles2', 'simul3a', 'final',
    ]);
    expect(STEPS.slice(0, 17)).toEqual(CORE_STEPS);
    const bonus = STEPS.slice(17);
    expect(bonus.length).toBe(4);
    expect(bonus.every((s) => s.bonus && s.launch.type === 'game' && s.launch.strict === 'nopeek')).toBe(true);
    expect(bonus.map((s) => (s.launch.type === 'game' ? `${s.launch.boards}${s.launch.color}${s.launch.level}` : ''))).toEqual(['1blackb600', '3alternateb600', '3whiteb800', '4whiteb600']);
    expect(new Set(STEPS.map((s) => s.id)).size).toBe(STEPS.length);
  });
  it('drill goals match their text exactly', () => {
    const colors = step('colors'); // 20 squares, at least 90%, under 3.5 s
    expect(colors.pass(ex(18, 20, 3500))).toBe(true);
    expect(colors.pass(ex(17, 20, 1000))).toBe(false);
    expect(colors.pass(ex(18, 20, 3501))).toBe(false);
    expect(colors.pass(ex(20, 20, 1000, { complete: false }))).toBe(false);
    expect(step('knight').pass(ex(10, 12))).toBe(false); // 83.3% is not 85%
    expect(step('knight').pass(ex(11, 12))).toBe(true);
    expect(step('check').pass(ex(179, 200))).toBe(true); // 89.5% of a longer set still clears 85%
    expect(step('colors').pass(ex(179, 200))).toBe(false); // ...but 89.5% is not "at least 90%" (it used to be rounded up)
    expect(step('memory').pass(ex(0, 0))).toBe(false);
  });
  it('a sprint never passes or even counts as an attempt', () => {
    const sprint = ex(40, 40, 800, { sprint: { seconds: 60, best: 30, isBest: true } });
    expect(step('colors').pass(sprint)).toBe(false);
    expect(recordStepAttempt('colors', sprint)).toBe(false);
    expect(data.path.colors).toBeUndefined();
  });
  it('puzzle and game goals', () => {
    const pz = (solved: number): SessionResult => ({ type: 'puzzles', total: 10, solved });
    expect(step('mate1').pass(pz(8))).toBe(true);
    expect(step('mate1').pass(pz(7))).toBe(false);
    expect(step('game600').pass(game(['win']))).toBe(true);
    expect(step('game600').pass(game(['draw']))).toBe(false);
    expect(step('game600').pass(game(['win'], { aborted: true }))).toBe(false);
    expect(step('game600').pass(game(['win'], { peeks: 1 }))).toBe(false);
    expect(step('simul2').pass(game(['win']))).toBe(false); // one board is not a 2-board simul
    expect(step('simul2').pass(game(['win', 'win']))).toBe(true);
    expect(step('simul3a').pass(game(['win', 'win', 'loss']))).toBe(true);
    expect(step('simul3a').pass(game(['win', 'draw', 'loss']))).toBe(false);
    expect(step('final').pass(game(['win', 'win', 'win']))).toBe(true);
    expect(step('final').pass(game(['win', 'win', 'win'], { assists: 1 }))).toBe(false);
    expect(step('final').pass(game(['win', 'win', 'draw']))).toBe(false);
    expect(step('bonus-four').pass(game(['win', 'win', 'win', 'loss']))).toBe(true);
    expect(step('bonus-four').pass(game(['win', 'win', 'win']))).toBe(false);
  });
  it('unlocks one core step at a time; bonus steps open together after the final', () => {
    expect(currentStepIndex()).toBe(0);
    expect(isUnlocked('colors')).toBe(true);
    expect(isUnlocked('diagonals')).toBe(false);
    expect(isUnlocked('bonus-black')).toBe(false);
    expect(isUnlocked('no-such-step')).toBe(false);
    expect(recordStepAttempt('no-such-step', ex(20, 20))).toBe(false);
    expect(recordStepAttempt('colors', game(['win']))).toBe(false); // wrong kind of session
    expect(data.path.colors).toBeUndefined();
    expect(recordStepAttempt('colors', ex(10, 20))).toBe(false);
    expect(data.path.colors).toMatchObject({ attempts: 1 });
    expect(data.path.colors.completedAt).toBeUndefined();
    expect(recordStepAttempt('colors', ex(19, 20))).toBe(true);
    expect(recordStepAttempt('colors', ex(20, 20))).toBe(false); // already done
    expect(data.path.colors).toMatchObject({ attempts: 3, best: '20/20 right (100%), avg 1.0s' });
    expect(recordStepAttempt('colors', ex(5, 20))).toBe(false);
    expect(data.path.colors.completedAt).toBeTruthy();
    expect(data.path.colors.best).toBe('20/20 right (100%), avg 1.0s');
    expect(currentStepIndex()).toBe(1);
    expect(isUnlocked('diagonals')).toBe(true);
    expect(coreComplete()).toBe(false);
    for (const s of CORE_STEPS) data.path[s.id] = { attempts: 1, completedAt: 1 };
    expect(coreComplete()).toBe(true);
    expect(currentStepIndex()).toBe(17);
    for (const s of STEPS) expect(isUnlocked(s.id), s.id).toBe(true);
    data.path['bonus-800'] = { attempts: 1, completedAt: 1 };
    expect(currentStepIndex()).toBe(17);
    for (const s of STEPS) data.path[s.id] = { attempts: 1, completedAt: 1 };
    expect(currentStepIndex()).toBe(-1);
  });
});
