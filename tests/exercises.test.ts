import { describe, expect, it } from 'vitest';
import { BISHOP, BLACK, KING, KNIGHT, PAWN, Position, QUEEN, ROOK, WHITE, parseSq, pieceColor, pieceType, sqName } from '../src/chess/board.ts';
import { EXERCISES, EXERCISE_ORDER, checkAnswer, crossingSquares, lineReach, lineSquares, makeRoundPicker, roundKey } from '../src/training/exercises.ts';
import type { ExerciseId, Expected, Round } from '../src/training/exercises.ts';
import { AnswerClock, runExercise, sessionCommand } from '../src/ui/session/exercise.ts';
import type { SessionShell } from '../src/ui/session/shell.ts';
import { data } from '../src/store.ts';
import { AbortError, voice } from '../src/voice/speech.ts';
import { mulberry32 } from '../src/util/rng.ts';

// ---------- an independent 8x8 model (no 0x88, no engine) to recompute the answers ----------

type XY = [number, number];
const xy = (name: string): XY => [name.charCodeAt(0) - 97, Number(name[1]) - 1];
const nm = ([x, y]: XY): string => String.fromCharCode(97 + x) + (y + 1);
const inside = ([x, y]: XY): boolean => x >= 0 && x < 8 && y >= 0 && y < 8;
const ROOK_D: XY[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_D: XY[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KNIGHT_D: XY[] = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const DIRS: Record<string, XY[]> = { rook: ROOK_D, bishop: BISHOP_D, queen: [...ROOK_D, ...BISHOP_D] };

/** Squares a piece attacks; sliders stop at (and include) the first blocker. */
function attacks(piece: string, from: string, blockers: string[] = []): string[] {
  const [fx, fy] = xy(from);
  if (piece === 'knight') return KNIGHT_D.map(([dx, dy]): XY => [fx + dx, fy + dy]).filter(inside).map(nm);
  const out: string[] = [];
  for (const [dx, dy] of DIRS[piece]) {
    for (let p: XY = [fx + dx, fy + dy]; inside(p); p = [p[0] + dx, p[1] + dy]) {
      out.push(nm(p));
      if (blockers.includes(nm(p))) break;
    }
  }
  return out;
}

function knightDistance(a: string, b: string): number {
  const dist = new Map<string, number>([[a, 0]]);
  const queue = [a];
  while (queue.length) {
    const s = queue.shift()!;
    if (s === b) return dist.get(s)!;
    for (const t of attacks('knight', s)) {
      if (!dist.has(t)) {
        dist.set(t, dist.get(s)! + 1);
        queue.push(t);
      }
    }
  }
  return -1;
}

const isLight = (name: string): boolean => (xy(name)[0] + xy(name)[1]) % 2 === 1;
const squaresIn = (text: string): string[] => text.match(/\b[a-h][1-8]\b/g) ?? [];
const names = (v: number[]): string[] => v.map(sqName).sort();

function correctAnswer(e: Expected): string {
  switch (e.kind) {
    case 'color':
      return e.value;
    case 'yesno':
      return e.value ? 'yes' : 'no';
    case 'number':
      return String(e.value);
    case 'square':
      return sqName(e.value[0]);
    case 'squareOrNone':
      return e.value === 'none' ? 'none' : sqName(e.value[0]);
    case 'piece':
      return e.value === 'empty' ? 'empty' : `${e.value.color ? 'black' : 'white'} ${['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'][e.value.type]}`;
  }
}

function wrongAnswer(e: Expected): string {
  switch (e.kind) {
    case 'color':
      return e.value === 'light' ? 'dark' : 'light';
    case 'yesno':
      return e.value ? 'no' : 'yes';
    case 'number':
      return String(e.value + 1);
    case 'square':
    case 'squareOrNone': {
      if (e.value === 'none') return 'a1';
      const v = e.value;
      return ['a1', 'h8', 'd4', 'e5', 'b7', 'g2', 'c6', 'f3', 'a8'].find((s) => !v.includes(parseSq(s)))!;
    }
    case 'piece':
      return e.value === 'empty' ? 'white king' : 'empty';
  }
}

function rounds(id: ExerciseId, level: number, n: number, seed = 1): Round[] {
  const rng = mulberry32(seed * 1000 + level);
  return Array.from({ length: n }, () => EXERCISES[id].makeRound(rng, level));
}

const FAST: ExerciseId[] = ['colors', 'diagonals', 'knight', 'check', 'memory', 'lines', 'crossing', 'neighbours'];
const SINGLE = EXERCISE_ORDER.filter((id) => EXERCISES[id].questionsPerRound === 1);
const LEVELS = [1, 2, 3];

/** Legal position: one king each, kings apart, no pawns on the back ranks, side not to move not in check. */
function expectLegal(fen: string, label: string): Position {
  const pos = Position.fromFEN(fen);
  const pcs = pos.pieces();
  const kings = pcs.filter((p) => pieceType(p.piece) === KING);
  expect(kings.filter((k) => pieceColor(k.piece) === WHITE).length, label).toBe(1);
  expect(kings.filter((k) => pieceColor(k.piece) === BLACK).length, label).toBe(1);
  const [a, b] = kings.map((k) => xy(sqName(k.sq)));
  expect(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])), label).toBeGreaterThan(1);
  for (const p of pcs) if (pieceType(p.piece) === PAWN) expect(['1', '8'], label).not.toContain(sqName(p.sq)[1]);
  expect(pos.inCheck(pos.turn === WHITE ? BLACK : WHITE), label).toBe(false);
  return pos;
}

describe('drill definitions', () => {
  it('lists every drill once, old drills first', () => {
    expect([...EXERCISE_ORDER].sort()).toEqual(Object.keys(EXERCISES).sort());
    expect(EXERCISE_ORDER.slice(0, 7)).toEqual(['colors', 'diagonals', 'knight', 'check', 'memory', 'tracking', 'twoboard']);
    expect(EXERCISE_ORDER.slice(7)).toEqual(['lines', 'crossing', 'neighbours']);
  });
  it('are complete and describe their levels', () => {
    for (const id of EXERCISE_ORDER) {
      const d = EXERCISES[id];
      expect(d.id).toBe(id);
      for (const t of [d.title, d.short, d.description]) expect(t.trim().length, id).toBeGreaterThan(3);
      expect(d.rounds, id).toBeGreaterThan(0);
      expect(d.levels, id).toBeGreaterThanOrEqual(1);
      expect(d.levels, id).toBeLessThanOrEqual(3);
      expect(d.levelNotes.length, id).toBe(d.levels);
      if (d.sprintable) expect(d.questionsPerRound, id).toBe(1);
    }
    expect(EXERCISE_ORDER.filter((id) => EXERCISES[id].sprintable)).toEqual(['colors', 'diagonals', 'knight', 'crossing', 'neighbours']);
  });
  it('sprintable drills ask a single self-contained question', () => {
    for (const id of EXERCISE_ORDER.filter((i) => EXERCISES[i].sprintable)) {
      for (const lvl of LEVELS) for (const r of rounds(id, lvl, 50)) expect(r.intro.length + r.questions.length, id).toBe(1);
    }
  });
  it('every declared level changes the questions', () => {
    for (const id of FAST) {
      const d = EXERCISES[id];
      const sample = (lvl: number): string => rounds(id, lvl, 30, 5).map(roundKey).join('\n');
      for (let lvl = 2; lvl <= d.levels; lvl++) expect(sample(lvl), `${id} level ${lvl}`).not.toBe(sample(lvl - 1));
    }
  });
});

describe('drill generators', () => {
  it('produce well-formed rounds whose stated answer is accepted and a wrong one is rejected', () => {
    for (const id of FAST) {
      for (const lvl of LEVELS) {
        for (const r of rounds(id, lvl, 300)) {
          expect(r.questions.length, id).toBe(EXERCISES[id].questionsPerRound);
          expect(new Set(r.questions.map((q) => q.prompt)).size, id).toBe(r.questions.length);
          for (const line of r.intro) expect(line.trim(), id).not.toBe('');
          for (const q of r.questions) {
            expect(q.prompt.trim(), id).not.toBe('');
            expect(q.answerText.trim(), id).not.toBe('');
            expect(q.prompt + q.answerText, id).not.toMatch(/undefined|NaN|null/);
            if (q.expected.kind === 'square' || (q.expected.kind === 'squareOrNone' && q.expected.value !== 'none')) expect(q.expected.value.length, q.prompt).toBeGreaterThan(0);
            expect(checkAnswer(q.expected, correctAnswer(q.expected)), `${id}: ${q.prompt}`).toBe(true);
            expect(checkAnswer(q.expected, wrongAnswer(q.expected)), `${id}: ${q.prompt}`).toBe(false);
          }
        }
      }
    }
  });
  it('tracking drills produce legal positions and answerable questions', () => {
    for (const id of ['tracking', 'twoboard'] as const) {
      for (const lvl of LEVELS) {
        for (const r of rounds(id, lvl, 2)) {
          expect(r.questions.length).toBe(EXERCISES[id].questionsPerRound);
          expect(new Set(r.questions.map((q) => q.prompt)).size, id).toBe(r.questions.length);
          for (const v of r.reveal!) expectLegal(v.fen, id);
          for (const q of r.questions) expect(checkAnswer(q.expected, correctAnswer(q.expected)), q.prompt).toBe(true);
        }
      }
    }
  }, 60000);
  it('colours: the stated colour is right', () => {
    let pairs = 0;
    for (const lvl of LEVELS) {
      for (const r of rounds('colors', lvl, 300)) {
        const q = r.questions[0];
        const s = squaresIn(q.prompt);
        if (q.expected.kind === 'color') {
          expect(s.length).toBe(1);
          expect(q.expected.value, q.prompt).toBe(isLight(s[0]) ? 'light' : 'dark');
        } else {
          pairs++;
          expect(lvl).toBeGreaterThan(1);
          expect(s.length).toBe(2);
          expect(s[0]).not.toBe(s[1]);
          expect(q.expected, q.prompt).toEqual({ kind: 'yesno', value: isLight(s[0]) === isLight(s[1]) });
        }
      }
    }
    expect(pairs).toBeGreaterThan(100);
    expect(isLight('h1')).toBe(true);
    expect(isLight('a1')).toBe(false);
  });
  it('diagonals: answers are right, and level 2 never gives it away by colour', () => {
    for (const lvl of LEVELS) {
      let yes = 0;
      for (const r of rounds('diagonals', lvl, 400)) {
        const q = r.questions[0];
        const [a, b] = squaresIn(q.prompt);
        expect(a).not.toBe(b);
        const same = attacks('bishop', a).includes(b);
        expect(q.expected, q.prompt).toEqual({ kind: 'yesno', value: same });
        if (same) yes++;
        else if (lvl >= 2) expect(isLight(a), q.prompt).toBe(isLight(b));
      }
      expect(yes).toBeGreaterThan(140);
      expect(yes).toBeLessThan(260);
    }
  });
  it('knight jumps: the distance is the shortest path and respects the level', () => {
    const max = [0, 3, 4, 6];
    for (const lvl of LEVELS) {
      const seen = new Set<number>();
      for (const r of rounds('knight', lvl, 300)) {
        const q = r.questions[0];
        const [a, b] = squaresIn(q.prompt);
        const d = knightDistance(a, b);
        expect(q.expected, q.prompt).toEqual({ kind: 'number', value: d });
        expect(d).toBeGreaterThan(0);
        expect(d).toBeLessThanOrEqual(max[lvl]);
        seen.add(d);
        // The path in the answer is a real knight path of that length.
        const path = squaresIn(q.answerText);
        expect(path.length).toBe(d + 1);
        for (let i = 1; i < path.length; i++) expect(attacks('knight', path[i - 1]), q.answerText).toContain(path[i]);
      }
      expect(Math.max(...seen)).toBe(lvl === 3 ? 5 : max[lvl]); // 6 exists only corner to corner
    }
  });
  it('is it check: legal positions, right answers, never another drill', () => {
    for (const lvl of LEVELS) {
      let yes = 0;
      for (const r of rounds('check', lvl, 300)) {
        const q = r.questions[0];
        expect(q.prompt).toBe('Is the black king in check?');
        expect(r.repeatIntro).toBe(true);
        const pos = expectLegal(r.reveal![0].fen, r.intro.join(' '));
        expect(pos.turn).toBe(BLACK);
        // Recompute with the independent model: does any white piece attack the black king?
        const pcs = pos.pieces().map((p) => ({ name: sqName(p.sq), type: pieceType(p.piece), white: pieceColor(p.piece) === WHITE }));
        const king = pcs.find((p) => p.type === KING && !p.white)!.name;
        const occupied = pcs.map((p) => p.name);
        const checkers = pcs.filter((p) => {
          if (!p.white) return false;
          if (p.type === PAWN) {
            const [x, y] = xy(p.name);
            return [nm([x - 1, y + 1]), nm([x + 1, y + 1])].includes(king);
          }
          if (p.type === KING) return false;
          const word = p.type === KNIGHT ? 'knight' : p.type === BISHOP ? 'bishop' : p.type === ROOK ? 'rook' : 'queen';
          return attacks(word, p.name, occupied).includes(king);
        });
        expect(q.expected, r.reveal![0].fen).toEqual({ kind: 'yesno', value: checkers.length > 0 });
        if (checkers.length) {
          yes++;
          expect(squaresIn(q.answerText).sort()).toEqual(checkers.map((c) => c.name).sort());
          expect(q.answerText).toMatch(checkers.length > 1 ? / give check\.$/ : / gives check\.$/);
        }
        // Every piece of the position is read out.
        expect(squaresIn(r.intro.join(' ')).sort()).toEqual(occupied.sort());
      }
      expect(yes).toBeGreaterThan(100);
      expect(yes).toBeLessThan(200);
    }
  });
  it('position memory: questions match the position that is revealed', () => {
    for (const lvl of LEVELS) {
      for (const r of rounds('memory', lvl, 150)) {
        const pos = expectLegal(r.reveal![0].fen, 'memory');
        const count = pos.pieces().length;
        expect(count).toBeGreaterThanOrEqual([0, 4, 6, 8][lvl]);
        expect(count).toBeLessThanOrEqual([0, 6, 8, 11][lvl]);
        for (const q of r.questions) {
          const e = q.expected;
          if (e.kind === 'piece') {
            const p = pos.board[parseSq(squaresIn(q.prompt)[0])];
            expect(e.value, q.prompt).toEqual(p ? { type: pieceType(p), color: pieceColor(p) } : 'empty');
          } else if (e.kind === 'square') {
            const want = e.value.map((s) => pos.board[s]);
            expect(new Set(want).size, q.prompt).toBe(1);
            expect(e.value.length, q.prompt).toBe(pos.pieces().filter((p) => p.piece === want[0]).length);
          }
        }
      }
    }
  });
  it('line of sight: the answer matches an independent ray walk', () => {
    for (const lvl of LEVELS) {
      let yes = 0;
      let offLine = 0;
      const types = new Set<number>();
      for (const r of rounds('lines', lvl, 400)) {
        const q = r.questions[0];
        const pos = Position.fromFEN(r.reveal![0].fen);
        const pcs = pos.pieces();
        const piece = pcs.filter((p) => pieceColor(p.piece) === WHITE);
        const pawns = pcs.filter((p) => pieceColor(p.piece) === BLACK);
        expect(piece.length).toBe(1);
        const type = pieceType(piece[0].piece);
        types.add(type);
        const word = type === ROOK ? 'rook' : type === BISHOP ? 'bishop' : 'queen';
        expect([ROOK, BISHOP, QUEEN]).toContain(type);
        for (const p of pawns) {
          expect(pieceType(p.piece)).toBe(PAWN);
          expect(['1', '8']).not.toContain(sqName(p.sq)[1]);
        }
        expect(pawns.length).toBeGreaterThanOrEqual(lvl === 3 ? 1 : 0);
        expect(pawns.length).toBeLessThanOrEqual(lvl);
        const from = sqName(piece[0].sq);
        const pawnNames = pawns.map((p) => sqName(p.sq));
        // The spoken intro names exactly these pieces.
        expect(r.intro[0]).toBe(`White ${word} ${from}.`);
        expect(squaresIn(r.intro[1]).sort()).toEqual([...pawnNames].sort());
        expect(q.prompt).toMatch(new RegExp(`^Can the ${word} reach [a-h][1-8]\\?$`));
        const to = squaresIn(q.prompt)[0];
        expect(to).not.toBe(from);
        expect(pawnNames).not.toContain(to);
        const reach = attacks(word, from, pawnNames).includes(to);
        expect(q.expected, `${r.intro.join(' ')} ${q.prompt}`).toEqual({ kind: 'yesno', value: reach });
        const aligned = attacks(word, from).includes(to);
        if (reach) yes++;
        else if (aligned) expect(pawnNames, q.answerText).toContain(squaresIn(q.answerText)[0]);
        else offLine++;
        if (lvl === 1) {
          expect(aligned).toBe(true);
          const [a, b] = [xy(from), xy(to)];
          expect(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))).toBeLessThanOrEqual(4);
        }
        if (lvl === 3 && !aligned && type === BISHOP) expect(isLight(from)).toBe(isLight(to));
      }
      expect(yes).toBeGreaterThan(150);
      expect(yes).toBeLessThan(250);
      expect(types.has(QUEEN)).toBe(lvl > 1);
      if (lvl > 1) expect(offLine).toBeGreaterThan(10);
    }
  });
  it('crossing lines: exactly the squares both pieces attack', () => {
    for (const lvl of LEVELS) {
      let none = 0;
      for (const r of rounds('crossing', lvl, 400)) {
        const q = r.questions[0];
        const m = q.prompt.match(/^A (\w+) on ([a-h][1-8]) and a (\w+) on ([a-h][1-8])\. /) ?? q.prompt.match(/^(\w+?)s on ([a-h][1-8]) and ()([a-h][1-8])\. /);
        expect(m, q.prompt).not.toBeNull();
        const [, p1, s1, p2raw, s2] = m!;
        const w1 = p1.toLowerCase();
        const w2 = (p2raw || p1).toLowerCase();
        // Neither piece attacks the other, so there is no blocking to argue about.
        expect(attacks(w1, s1), q.prompt).not.toContain(s2);
        expect(attacks(w2, s2), q.prompt).not.toContain(s1);
        const both = attacks(w1, s1).filter((s) => attacks(w2, s2).includes(s)).sort();
        const e = q.expected;
        if (lvl === 1) {
          expect([w1, w2].sort()).toEqual(['bishop', 'rook']);
          expect(e.kind).toBe('square');
          expect(both.length).toBe(1);
        } else expect(e.kind).toBe('squareOrNone');
        if (e.kind !== 'square' && e.kind !== 'squareOrNone') throw new Error('kind');
        if (e.value === 'none') {
          none++;
          expect(both, q.prompt).toEqual([]);
        } else {
          expect(names(e.value), q.prompt).toEqual(both);
          expect(both.length).toBeLessThanOrEqual(lvl === 3 ? 2 : 1);
          expect(squaresIn(q.answerText).sort()).toEqual(both);
        }
      }
      if (lvl === 1) expect(none).toBe(0);
      else {
        expect(none).toBeGreaterThan(50);
        expect(none).toBeLessThan(160);
      }
    }
  });
  it('knight neighbours: targets, counts and shared squares are right', () => {
    for (const lvl of LEVELS) {
      const kinds = new Set<string>();
      for (const r of rounds('neighbours', lvl, 400)) {
        const q = r.questions[0];
        const s = squaresIn(q.prompt);
        const e = q.expected;
        if (e.kind === 'number') {
          kinds.add('count');
          expect(e.value, q.prompt).toBe(attacks('knight', s[0]).length);
        } else if (e.kind === 'square' && s.length === 1) {
          kinds.add('name');
          expect(names(e.value), q.prompt).toEqual(attacks('knight', s[0]).sort());
        } else if (e.kind === 'square') {
          kinds.add('both');
          const both = attacks('knight', s[0]).filter((t) => attacks('knight', s[1]).includes(t)).sort();
          expect(both.length).toBeGreaterThan(0);
          expect(names(e.value), q.prompt).toEqual(both);
          expect(q.prompt.startsWith('Which square')).toBe(both.length === 1);
        } else throw new Error('kind');
        if (e.kind === 'square') expect(squaresIn(q.answerText).filter((t) => !s.includes(t)).sort()).toEqual(names(e.value));
      }
      expect([...kinds].sort()).toEqual([['name'], ['count', 'name'], ['both', 'count', 'name']][lvl - 1]);
    }
  });
  it('line helpers agree with the independent model', () => {
    for (const from of ['a1', 'e4', 'h8', 'c6']) {
      for (const [type, word] of [[ROOK, 'rook'], [BISHOP, 'bishop'], [QUEEN, 'queen'], [KNIGHT, 'knight']] as const) {
        expect(names(lineSquares(type, parseSq(from)))).toEqual(attacks(word, from).sort());
      }
    }
    expect(lineReach(BISHOP, parseSq('c1'), parseSq('h6'), [parseSq('d2')])).toEqual({ ok: false, aligned: true, blocker: parseSq('d2') });
    expect(lineReach(BISHOP, parseSq('c1'), parseSq('g5'), [parseSq('h6')])).toEqual({ ok: true, aligned: true });
    expect(lineReach(ROOK, parseSq('c1'), parseSq('h6'), [])).toEqual({ ok: false, aligned: false });
    expect(names(crossingSquares(ROOK, parseSq('e8'), BISHOP, parseSq('c1')))).toEqual(['e3']);
  });
});

describe('repeat avoidance', () => {
  it('never asks the same thing twice in a row over 200 rounds of any single-question drill', () => {
    for (const id of SINGLE) {
      for (const lvl of LEVELS) {
        const next = makeRoundPicker(EXERCISES[id], lvl, mulberry32(lvl * 31 + 7));
        let last = '';
        let lastPrompt = '';
        for (let i = 0; i < 200; i++) {
          const r = next();
          const prompt = [...r.intro, r.questions[0].prompt].join(' ');
          expect(roundKey(r), `${id} level ${lvl} round ${i}`).not.toBe(last);
          expect(prompt, `${id} level ${lvl} round ${i}`).not.toBe(lastPrompt);
          last = roundKey(r);
          lastPrompt = prompt;
        }
      }
    }
  });
  it('does not repeat a question within a session while the pool allows it', () => {
    for (const id of SINGLE) {
      for (let seed = 1; seed <= 20; seed++) {
        const next = makeRoundPicker(EXERCISES[id], 1, mulberry32(seed));
        const keys = Array.from({ length: 30 }, () => roundKey(next()));
        expect(new Set(keys).size, `${id} seed ${seed}`).toBe(30);
      }
    }
  });
  it('goes through all 64 squares before a colour question comes back', () => {
    const next = makeRoundPicker(EXERCISES.colors, 1, mulberry32(3));
    const first = Array.from({ length: 60 }, () => next().questions[0].prompt);
    expect(new Set(first).size).toBe(60);
    // Past the pool size it keeps going without a back-to-back repeat.
    let last = first[59];
    for (let i = 0; i < 300; i++) {
      const p = next().questions[0].prompt;
      expect(p).not.toBe(last);
      last = p;
    }
  });
  it('the raw generator does repeat, which is what the picker guards against', () => {
    const rng = mulberry32(1007);
    const prompts = Array.from({ length: 300 }, () => EXERCISES.colors.makeRound(rng, 1).questions[0].prompt);
    expect(prompts.some((p, i) => i > 0 && p === prompts[i - 1])).toBe(true);
  });
  it('treats a swapped pair as the same question', () => {
    const a = EXERCISES.diagonals.makeRound(mulberry32(1), 1);
    expect(roundKey(a)).toMatch(/^diag:\d+-\d+$/);
    expect(roundKey({ intro: ['x'], questions: [{ prompt: 'p?', expected: { kind: 'yesno', value: true }, answerText: 'a' }] })).toBe('x|p?');
  });
});

describe('checkAnswer', () => {
  it('accepts the usual ways of answering', () => {
    expect(checkAnswer({ kind: 'color', value: 'light' }, 'light')).toBe(true);
    expect(checkAnswer({ kind: 'color', value: 'light' }, 'white')).toBe(true);
    expect(checkAnswer({ kind: 'color', value: 'light' }, 'dark')).toBe(false);
    expect(checkAnswer({ kind: 'yesno', value: false }, 'nope')).toBe(true);
    expect(checkAnswer({ kind: 'number', value: 3 }, 'three')).toBe(true);
    expect(checkAnswer({ kind: 'number', value: 3 }, '4')).toBe(false);
    expect(checkAnswer({ kind: 'square', value: [parseSq('e4'), parseSq('d5')] }, 'd5')).toBe(true);
    expect(checkAnswer({ kind: 'square', value: [parseSq('e4')] }, 'e5')).toBe(false);
    expect(checkAnswer({ kind: 'square', value: [parseSq('e4')] }, 'none')).toBe(false);
    expect(checkAnswer({ kind: 'squareOrNone', value: 'none' }, 'none')).toBe(true);
    expect(checkAnswer({ kind: 'squareOrNone', value: 'none' }, 'e4')).toBe(false);
    expect(checkAnswer({ kind: 'squareOrNone', value: [parseSq('e4')] }, 'none')).toBe(false);
    expect(checkAnswer({ kind: 'piece', value: { type: KNIGHT, color: WHITE } }, 'white knight')).toBe(true);
    expect(checkAnswer({ kind: 'piece', value: { type: KNIGHT, color: WHITE } }, 'knight')).toBe(true);
    expect(checkAnswer({ kind: 'piece', value: { type: KNIGHT, color: WHITE } }, 'black knight')).toBe(false);
    expect(checkAnswer({ kind: 'piece', value: 'empty' }, 'empty')).toBe(true);
    expect(checkAnswer({ kind: 'piece', value: 'empty' }, 'white pawn')).toBe(false);
  });
  it('returns null when it did not understand', () => {
    const all: Expected[] = [
      { kind: 'color', value: 'dark' },
      { kind: 'yesno', value: true },
      { kind: 'number', value: 2 },
      { kind: 'square', value: [0] },
      { kind: 'squareOrNone', value: 'none' },
      { kind: 'piece', value: 'empty' },
    ];
    for (const e of all) for (const s of ['', 'banana', 'hmm']) expect(checkAnswer(e, s), `${e.kind} "${s}"`).toBeNull();
  });
  it('session commands win over answers they could be mistaken for', () => {
    // "one moment" used to be scored as the number 1.
    expect(checkAnswer({ kind: 'number', value: 1 }, 'one moment')).toBe(true);
    expect(sessionCommand(['one moment'])).toBe('pause');
    expect(sessionCommand(["I don't know"])).toBe('solution');
    expect(sessionCommand(['repeat'])).toBe('repeat');
    expect(sessionCommand(['slow down'])).toBe('slower');
    expect(sessionCommand(['faster'])).toBe('faster');
    expect(sessionCommand(['stop'])).toBe('exit');
    expect(sessionCommand(['help'])).toBe('help');
    for (const answer of ['light', 'dark', 'yes', 'no', 'none', '3', 'three', 'e4', 'white knight', 'empty', 'white', 'black']) expect(sessionCommand([answer]), answer).toBeNull();
  });
});

// ---------- the session runner, driven through a fake shell ----------

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Fake {
  shell: SessionShell;
  said: string[];
  progress: string[];
  pauses: number;
  nudges: number[];
  pads: unknown[];
}

/**
 * `answer(prompt, n)` returns what the user says to the n-th input request (after `thinkMs`),
 * or null to stay silent (the wait is then only ended by the session itself).
 */
function fakeShell(answer: (prompt: string, n: number) => string | null, opts: { sayMs?: number; thinkMs?: number; pauseMs?: number } = {}): Fake {
  const f: Fake = { said: [], progress: [], pauses: 0, nudges: [], pads: [], shell: null as unknown as SessionShell };
  let n = 0;
  const shell = {
    aborted: false,
    paused: false,
    onResume: null,
    setChips() {},
    setPad(k: unknown) {
      f.pads.push(k);
    },
    setProgress(t: string) {
      f.progress.push(t);
    },
    hideBoard() {},
    showBoard() {},
    showBoards() {},
    note() {},
    async say(text: string | string[]) {
      if (shell.aborted) throw new AbortError();
      f.said.push(Array.isArray(text) ? text.join(' ') : text);
      await sleep(opts.sayMs ?? 0);
    },
    async input() {
      if (shell.aborted) throw new AbortError();
      const a = answer([...f.said].reverse().find((t) => t.endsWith('?')) ?? '', n++);
      if (a === null) return voice.waitInput();
      await sleep(opts.thinkMs ?? 0);
      return [a];
    },
    async pause() {
      if (shell.aborted) throw new AbortError();
    },
    abort() {
      shell.aborted = true;
    },
    nudgeRate(d: number) {
      f.nudges.push(d);
      return 1;
    },
    async pauseSession() {
      f.pauses++;
      shell.paused = true;
      await sleep(opts.pauseMs ?? 0);
      shell.paused = false;
    },
  };
  f.shell = shell as unknown as SessionShell;
  return f;
}

const colourOf = (prompt: string): string => (isLight(squaresIn(prompt)[0]) ? 'light' : 'dark');
const launch = (over: Partial<{ exercise: ExerciseId; rounds: number; level: number; sprintSec: number }> = {}) => ({ type: 'exercise' as const, exercise: 'colors' as ExerciseId, rounds: 5, level: 1, ...over });

function resetStore(): void {
  data.settings.sounds = false;
  data.exercises = {};
  data.sprints = {};
}

describe('runExercise', () => {
  it('runs the rounds, never repeats a question and records the statistics', async () => {
    resetStore();
    const f = fakeShell((p) => colourOf(p));
    const res = await runExercise(f.shell, launch({ rounds: 20 }), { rng: mulberry32(1007) });
    expect(res).toMatchObject({ type: 'exercise', complete: true, total: 20, correct: 20 });
    expect(res.sprint).toBeUndefined();
    const asked = f.said.filter((s) => /^[a-h][1-8]\?$/.test(s));
    expect(asked.length).toBe(20);
    expect(new Set(asked).size).toBe(20);
    expect(data.exercises.colors).toMatchObject({ attempts: 20, correct: 20, sessions: 1, bestAccuracy: 1 });
    expect(f.progress).toContain('Question 1 of 20');
    expect(f.progress).toContain('Question 20 of 20');
    expect(f.shell.onResume).toBeNull();
    // The description is only read the first time.
    expect(f.said[0]).toContain(EXERCISES.colors.description);
    const again = fakeShell((p) => colourOf(p));
    await runExercise(again.shell, launch({ rounds: 2 }));
    expect(again.said[0]).toBe('Square colours.');
  });
  it('times only the thinking, not the announcer', async () => {
    resetStore();
    const f = fakeShell((p, n) => (n === 0 ? 'help' : n === 1 ? 'banana' : colourOf(p)), { sayMs: 60, thinkMs: 5 });
    const res = await runExercise(f.shell, launch({ rounds: 2 }));
    expect(res.total).toBe(2);
    expect(f.said.some((s) => s.startsWith('Say light or dark.'))).toBe(true);
    expect(f.said.some((s) => s.startsWith("Sorry, I didn't get that."))).toBe(true);
    // Four waits of about 5 ms; the help and "sorry" speech (60 ms each) must not be in there.
    expect(res.avgMs).toBeLessThan(45);
    expect(data.exercises.colors.timeMs).toBeLessThan(90);
  });
  it('"repeat" says the question again and restarts its timer', async () => {
    resetStore();
    const f = fakeShell((p, n) => (n === 0 ? 'repeat' : colourOf(p)), { thinkMs: 40 });
    const res = await runExercise(f.shell, launch({ rounds: 1 }));
    const asked = f.said.filter((s) => /^[a-h][1-8]\?$/.test(s));
    expect(asked.length).toBe(2);
    expect(asked[0]).toBe(asked[1]);
    expect(res.avgMs).toBeGreaterThan(30);
    expect(res.avgMs).toBeLessThan(75); // one wait of 40 ms, not two
  });
  it('"repeat" reads the position again where the question alone is useless', async () => {
    resetStore();
    const f = fakeShell((_p, n) => (n === 0 ? 'repeat' : 'yes'));
    await runExercise(f.shell, launch({ exercise: 'lines', rounds: 1 }), { rng: mulberry32(5) });
    const repeated = f.said.filter((s) => /^White \w+ [a-h][1-8]\. .*Can the \w+ reach [a-h][1-8]\?$/.test(s));
    expect(repeated.length).toBe(1);
  });
  it('pauses on "one moment" without scoring it, and paused time does not count', async () => {
    resetStore();
    const f = fakeShell((_p, n) => (n === 0 ? 'one moment' : '2'), { pauseMs: 80, thinkMs: 5 });
    const res = await runExercise(f.shell, launch({ exercise: 'knight', rounds: 1 }), { rng: mulberry32(2) });
    // The knight drill expects a number: "one moment" must pause, not answer "1".
    expect(f.pauses).toBe(1);
    expect(res.total).toBe(1);
    expect(res.avgMs).toBeLessThan(60);
  });
  it('"slower" and "faster" change the rate and confirm briefly', async () => {
    resetStore();
    const f = fakeShell((p, n) => (n === 0 ? 'slower' : n === 1 ? 'speed up' : colourOf(p)));
    await runExercise(f.shell, launch({ rounds: 1 }));
    expect(f.nudges).toEqual([-0.1, 0.1]);
    expect(f.said).toContain('Slower.');
    expect(f.said).toContain('Faster.');
  });
  it('"I don\'t know" counts as wrong and gives the answer', async () => {
    resetStore();
    const f = fakeShell(() => "I don't know");
    const res = await runExercise(f.shell, launch({ rounds: 3 }));
    expect(res).toMatchObject({ complete: true, total: 3, correct: 0 });
    expect(f.said.filter((s) => /^[a-h][1-8] is (light|dark)\.$/.test(s)).length).toBe(3);
    expect(data.exercises.colors).toMatchObject({ attempts: 3, correct: 0, bestAccuracy: 0 });
  });
  it('keeps the statistics when the user leaves mid-session', async () => {
    resetStore();
    const f = fakeShell((p, n) => (n === 3 ? 'stop' : colourOf(p)));
    await expect(runExercise(f.shell, launch({ rounds: 10 }))).rejects.toBeInstanceOf(AbortError);
    expect(data.exercises.colors).toMatchObject({ attempts: 3, correct: 3, sessions: 1, bestAccuracy: 0 });
    expect(f.shell.onResume).toBeNull();
  });
  it('sprint: asks until the time is up and records the personal best', async () => {
    resetStore();
    // Answers take 20 ms; after 12 answers the user goes silent and the clock has to end the wait.
    const f = fakeShell((p, n) => (n >= 12 ? null : n === 4 ? (colourOf(p) === 'light' ? 'dark' : 'light') : colourOf(p)), { thinkMs: 20, sayMs: 2 });
    const res = await runExercise(f.shell, launch({ rounds: 3, sprintSec: 1 }), { rng: mulberry32(9) });
    expect(res.complete).toBe(true);
    expect(res.total).toBe(12);
    expect(res.correct).toBe(11);
    expect(res.sprint).toEqual({ seconds: 1, best: 0, isBest: true });
    expect(data.sprints['colors:1']).toMatchObject({ best: 11, runs: 1 });
    expect(f.said[0]).toBe('Square colours sprint. 1 seconds. Go.');
    expect(f.said[f.said.length - 1]).toBe('Time. 11 correct.');
    expect(f.progress.some((p) => /^\d+s left · \d+ correct$/.test(p))).toBe(true);
    expect(data.exercises.colors).toMatchObject({ attempts: 12, correct: 11, sessions: 1, bestAccuracy: 0 });
    expect(voice.waiting).toBe(false);

    // A worse run keeps the best; a better one replaces it.
    const worse = fakeShell((p, n) => (n >= 3 ? null : colourOf(p)), { thinkMs: 20 });
    const r2 = await runExercise(worse.shell, launch({ sprintSec: 1 }));
    expect(r2.sprint).toEqual({ seconds: 1, best: 11, isBest: false });
    expect(data.sprints['colors:1']).toMatchObject({ best: 11, runs: 2 });
    const better = fakeShell((p) => colourOf(p), { thinkMs: 10 });
    const r3 = await runExercise(better.shell, launch({ sprintSec: 1 }));
    expect(r3.correct).toBeGreaterThan(11);
    expect(r3.sprint).toEqual({ seconds: 1, best: 11, isBest: true });
    expect(data.sprints['colors:1']).toMatchObject({ best: r3.correct, runs: 3 });
    expect(better.said[better.said.length - 1]).toBe(`Time. ${r3.correct} correct. A new best.`);
  });
  it('sprint: the clock stands still while the announcer speaks', async () => {
    resetStore();
    // Each question takes 100 ms to say and 20 ms to answer: only the 20 ms may be charged.
    const f = fakeShell((p) => colourOf(p), { thinkMs: 20, sayMs: 100 });
    const t0 = Date.now();
    const res = await runExercise(f.shell, launch({ sprintSec: 1 }));
    expect(Date.now() - t0).toBeGreaterThan(2500);
    expect(res.total).toBeGreaterThan(25);
  }, 20000);
  it('sprint: ignored for drills that are not sprintable, and leaving early records no best', async () => {
    resetStore();
    const f = fakeShell(() => 'yes');
    const res = await runExercise(f.shell, launch({ exercise: 'check', rounds: 2, sprintSec: 30 }), { rng: mulberry32(4) });
    expect(res.sprint).toBeUndefined();
    expect(res.total).toBe(2);
    const quit = fakeShell((p, n) => (n === 2 ? 'exit' : colourOf(p)));
    await expect(runExercise(quit.shell, launch({ sprintSec: 30 }))).rejects.toBeInstanceOf(AbortError);
    expect(data.sprints).toEqual({});
    expect(data.exercises.colors).toMatchObject({ attempts: 2, correct: 2 });
  });
});

describe('AnswerClock', () => {
  it('only counts while running and not paused', async () => {
    let paused = false;
    const c = new AnswerClock(() => paused);
    await sleep(30);
    expect(c.elapsed).toBe(0);
    c.start();
    await sleep(30);
    c.tick(); // the session ticks regularly; a pause is noticed at the next tick
    paused = true;
    await sleep(40);
    c.tick();
    paused = false;
    await sleep(30);
    c.stop();
    const e = c.elapsed;
    expect(e).toBeGreaterThan(50);
    expect(e).toBeLessThan(95);
    await sleep(20);
    expect(c.elapsed).toBe(e);
    c.reset();
    expect(c.elapsed).toBe(0);
  });
});
