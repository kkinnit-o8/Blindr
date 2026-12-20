// Visualization drills. Each produces rounds: an optional spoken intro (a position
// or a move sequence) followed by questions answered by voice, buttons or typing.
import {
  ALL_SQUARES,
  BISHOP,
  BLACK,
  KING,
  KNIGHT,
  KNIGHT_OFFSETS,
  PAWN,
  Position,
  QUEEN,
  ROOK,
  WHITE,
  fileOf,
  isLightSquare,
  makePiece,
  onBoard,
  pieceColor,
  pieceType,
  rankOf,
  sqName,
} from '../chess/board.ts';
import type { Color } from '../chess/board.ts';
import { Game } from '../chess/game.ts';
import { botLevel, chooseBotMove } from '../chess/bot.ts';
import { colorName, listJoin, moveListSentences, pieceWord, playedWords, positionSentences } from '../voice/say.ts';
import { parseColorAnswer, parseNumber, parsePieceAnswer, parseSquareOrNone, parseYesNo } from '../voice/parse.ts';
import { pick, randInt, shuffle } from '../util/rng.ts';
import type { Rng } from '../util/rng.ts';
import type { AreaId } from '../store.ts';

export type ExerciseId = 'colors' | 'diagonals' | 'knight' | 'check' | 'memory' | 'tracking' | 'twoboard';

export type Expected =
  | { kind: 'color'; value: 'light' | 'dark' }
  | { kind: 'yesno'; value: boolean }
  | { kind: 'number'; value: number }
  | { kind: 'square'; value: number[] }
  | { kind: 'squareOrNone'; value: number[] | 'none' }
  | { kind: 'piece'; value: { type: number; color: Color } | 'empty' };

export interface Question {
  prompt: string;
  expected: Expected;
  answerText: string;
  /** Seconds considered "fast" for the speed statistic. */
  fastSec?: number;
}

export interface Round {
  title?: string;
  intro: string[];
  questions: Question[];
  /** FENs to show after the round (board reveal). */
  reveal?: { label: string; fen: string }[];
}

export interface ExerciseDef {
  id: ExerciseId;
  title: string;
  short: string;
  description: string;
  area: AreaId;
  questionsPerRound: number;
  /** Default number of rounds for a practice session. */
  rounds: number;
  /** True for quick single-question drills that work as a timed sprint. */
  sprintable: boolean;
  makeRound(rng: Rng, level: number): Round;
}

/** Check an answer: true/false, or null when it wasn't understood. */
export function checkAnswer(exp: Expected, input: string): boolean | null {
  switch (exp.kind) {
    case 'color': {
      const a = parseColorAnswer(input);
      return a === null ? null : a === exp.value;
    }
    case 'yesno': {
      const a = parseYesNo(input);
      return a === null ? null : a === exp.value;
    }
    case 'number': {
      const a = parseNumber(input);
      return a === null ? null : a === exp.value;
    }
    case 'square':
    case 'squareOrNone': {
      const a = parseSquareOrNone(input);
      if (a === null) return null;
      if (a === 'none') return exp.value === 'none';
      return exp.value !== 'none' && exp.value.includes(a);
    }
    case 'piece': {
      const a = parsePieceAnswer(input);
      if (a === null) return null;
      if (a.kind === 'empty') return exp.value === 'empty';
      if (exp.value === 'empty') return false;
      return a.type === exp.value.type && (a.color === undefined || a.color === exp.value.color);
    }
  }
}

const sq = (f: number, r: number): number => r * 16 + f;
const randomSquare = (rng: Rng): number => pick(ALL_SQUARES, rng);

// ---------- square colours ----------

const colors: ExerciseDef = {
  id: 'colors',
  title: 'Square colours',
  short: 'Light or dark?',
  description: 'Hear a square, say "light" or "dark". The foundation of seeing the board in your head: diagonals, bishops and checks all build on it.',
  area: 'geometry',
  questionsPerRound: 1,
  rounds: 20,
  sprintable: true,
  makeRound(rng) {
    const s = randomSquare(rng);
    const light = isLightSquare(s);
    return {
      intro: [],
      questions: [{ prompt: `${sqName(s)}?`, expected: { kind: 'color', value: light ? 'light' : 'dark' }, answerText: `${sqName(s)} is ${light ? 'light' : 'dark'}.`, fastSec: 3 }],
    };
  },
};

// ---------- diagonals ----------

function diagonalPartner(s: number, rng: Rng): number {
  const dirs = shuffle([15, 17, -15, -17], rng);
  for (const d of dirs) {
    const options: number[] = [];
    let t = s + d;
    while (onBoard(t)) {
      options.push(t);
      t += d;
    }
    const far = options.filter((_, i) => i >= 1);
    if (far.length) return pick(far, rng);
  }
  return s;
}

const diagonals: ExerciseDef = {
  id: 'diagonals',
  title: 'Diagonals',
  short: 'Same diagonal?',
  description: 'Two squares are named: are they on the same diagonal? This is how you "see" bishop and queen lines without a board.',
  area: 'geometry',
  questionsPerRound: 1,
  rounds: 20,
  sprintable: true,
  makeRound(rng) {
    let a = randomSquare(rng);
    let b: number;
    const yes = rng() < 0.5;
    if (yes) {
      b = diagonalPartner(a, rng);
      if (b === a) {
        a = sq(2, 0);
        b = sq(7, 5);
      }
    } else {
      // Mostly same colour, so colour alone doesn't give it away.
      do {
        b = randomSquare(rng);
      } while (b === a || Math.abs(fileOf(a) - fileOf(b)) === Math.abs(rankOf(a) - rankOf(b)) || (rng() < 0.75 && isLightSquare(a) !== isLightSquare(b)));
    }
    const same = Math.abs(fileOf(a) - fileOf(b)) === Math.abs(rankOf(a) - rankOf(b));
    return {
      intro: [],
      questions: [
        {
          prompt: `${sqName(a)} and ${sqName(b)}: same diagonal?`,
          expected: { kind: 'yesno', value: same },
          answerText: same ? `Yes, ${sqName(a)} and ${sqName(b)} share a diagonal.` : `No, ${sqName(a)} and ${sqName(b)} are not on the same diagonal.`,
          fastSec: 6,
        },
      ],
    };
  },
};

// ---------- knight distance ----------

export function knightPath(from: number, to: number): number[] {
  const prev = new Map<number, number>();
  const queue = [from];
  prev.set(from, -1);
  while (queue.length) {
    const s = queue.shift()!;
    if (s === to) break;
    for (const o of KNIGHT_OFFSETS) {
      const t = s + o;
      if (onBoard(t) && !prev.has(t)) {
        prev.set(t, s);
        queue.push(t);
      }
    }
  }
  const path: number[] = [];
  let cur = to;
  while (cur !== -1) {
    path.unshift(cur);
    cur = prev.get(cur)!;
  }
  return path;
}

const knight: ExerciseDef = {
  id: 'knight',
  title: 'Knight jumps',
  short: 'How many knight moves?',
  description: 'How many moves does a knight need from one square to another? Blindfold players lose track of knights more than any other piece; this fixes that.',
  area: 'knight',
  questionsPerRound: 1,
  rounds: 12,
  sprintable: true,
  makeRound(rng, level) {
    const maxD = level >= 2 ? 4 : 3;
    let a: number, b: number, path: number[];
    do {
      a = randomSquare(rng);
      b = randomSquare(rng);
      path = knightPath(a, b);
    } while (a === b || path.length - 1 > maxD);
    const n = path.length - 1;
    return {
      intro: [],
      questions: [
        {
          prompt: `Knight from ${sqName(a)} to ${sqName(b)}. How many moves?`,
          expected: { kind: 'number', value: n },
          answerText: `${n} move${n > 1 ? 's' : ''}: ${path.map(sqName).join(', ')}.`,
          fastSec: 8,
        },
      ],
    };
  },
};

// ---------- check detection ----------

function placePieces(list: { type: number; color: Color }[], rng: Rng, turn: Color = BLACK): Position | null {
  const pos = new Position();
  const free = shuffle(ALL_SQUARES.slice(), rng);
  for (const pc of list) {
    const i = free.findIndex((s) => {
      if (pc.type === PAWN && (rankOf(s) === 0 || rankOf(s) === 7)) return false;
      if (pc.type === KING) {
        const o = pos.kings[pc.color ^ 1];
        if (o >= 0 && Math.abs(fileOf(o) - fileOf(s)) <= 1 && Math.abs(rankOf(o) - rankOf(s)) <= 1) return false;
      }
      return true;
    });
    if (i < 0) return null;
    const s = free.splice(i, 1)[0];
    pos.board[s] = makePiece(pc.type, pc.color);
    if (pc.type === KING) pos.kings[pc.color] = s;
  }
  pos.turn = turn;
  return Position.fromFEN(pos.toFEN());
}

const check: ExerciseDef = {
  id: 'check',
  title: 'Is it check?',
  short: 'Spot checks in a position',
  description: 'A small position is read aloud. Is the black king in check? Trains you to trace lines and knight jumps, and to notice blockers.',
  area: 'checks',
  questionsPerRound: 1,
  rounds: 12,
  sprintable: false,
  makeRound(rng, level) {
    const want = rng() < 0.5;
    for (let tries = 0; tries < 500; tries++) {
      const attackers = randInt(1, level >= 2 ? 3 : 2, rng);
      const blockers = randInt(0, level >= 2 ? 3 : 1, rng);
      const list: { type: number; color: Color }[] = [
        { type: KING, color: WHITE },
        { type: KING, color: BLACK },
      ];
      for (let i = 0; i < attackers; i++) list.push({ type: pick([QUEEN, ROOK, BISHOP, KNIGHT, BISHOP, ROOK, PAWN], rng), color: WHITE });
      for (let i = 0; i < blockers; i++) list.push({ type: pick([PAWN, PAWN, KNIGHT, BISHOP], rng), color: pick([WHITE, BLACK], rng) });
      const pos = placePieces(list, rng, BLACK);
      if (!pos || pos.inCheck(WHITE)) continue;
      const inCheck = pos.inCheck(BLACK);
      if (inCheck !== want) continue;
      // Make "no" positions tempting: a white piece on a line/diagonal/knight-jump with the king.
      const attackersSq = pos.attackersOf(pos.kings[BLACK], WHITE);
      const by = attackersSq.map((s) => `the ${pieceWord(pieceType(pos.board[s]))} on ${sqName(s)}`);
      return {
        intro: positionSentences(pos, WHITE),
        questions: [
          {
            prompt: 'Is the black king in check?',
            expected: { kind: 'yesno', value: inCheck },
            answerText: inCheck ? `Yes, ${listJoin(by)} gives check.` : 'No, the black king is not in check.',
          },
        ],
        reveal: [{ label: 'Position', fen: pos.toFEN() }],
      };
    }
    return colors.makeRound(rng, level);
  },
};

// ---------- position memory ----------

function pieceQuestions(pos: Position, rng: Rng, count: number, prefix = '', focus: number[] = []): Question[] {
  const qs: Question[] = [];
  const occupied = pos.pieces();
  const used = new Set<string>();
  let guard = 0;
  while (qs.length < count && guard++ < 200) {
    const r = rng();
    if (r < 0.45) {
      // What's on X? Prefer focus squares and squares near pieces.
      let s: number;
      if (focus.length && rng() < 0.7) s = pick(focus, rng);
      else if (rng() < 0.6) s = pick(occupied, rng).sq;
      else s = randomSquare(rng);
      const key = 'on' + s;
      if (used.has(key)) continue;
      used.add(key);
      const p = pos.board[s];
      qs.push({
        prompt: `${prefix}What is on ${sqName(s)}?`,
        expected: { kind: 'piece', value: p ? { type: pieceType(p), color: pieceColor(p) } : 'empty' },
        answerText: p ? `A ${colorName(pieceColor(p)).toLowerCase()} ${pieceWord(pieceType(p))} is on ${sqName(s)}.` : `${sqName(s)} is empty.`,
      });
    } else if (r < 0.85) {
      const pc = pick(occupied, rng);
      const t = pieceType(pc.piece);
      const c = pieceColor(pc.piece);
      const key = 'where' + t + c;
      if (used.has(key)) continue;
      used.add(key);
      const all = occupied.filter((o) => o.piece === pc.piece).map((o) => o.sq);
      const name = `${colorName(c).toLowerCase()} ${pieceWord(t)}`;
      qs.push({
        prompt: all.length > 1 ? `${prefix}Name a square with a ${name}.` : `${prefix}Where is the ${name}?`,
        expected: { kind: 'square', value: all },
        answerText: all.length > 1 ? `The ${name}s are on ${listJoin(all.map(sqName))}.` : `The ${name} is on ${sqName(all[0])}.`,
      });
    } else {
      const c = pick([WHITE, BLACK] as Color[], rng);
      const t = pick([PAWN, PAWN, KNIGHT, BISHOP, ROOK], rng);
      const key = 'count' + t + c;
      if (used.has(key)) continue;
      used.add(key);
      const n = occupied.filter((o) => o.piece === makePiece(t, c)).length;
      qs.push({
        prompt: `${prefix}How many ${colorName(c).toLowerCase()} ${pieceWord(t, true)}?`,
        expected: { kind: 'number', value: n },
        answerText: `${colorName(c)} has ${n} ${pieceWord(t, n !== 1)}.`,
      });
    }
  }
  return qs;
}

const memory: ExerciseDef = {
  id: 'memory',
  title: 'Position memory',
  short: 'Hold a position in your head',
  description: 'A position is read once. Then answer questions about it: what stands where, where a piece is, how many there are. No repeats of the position.',
  area: 'memory',
  questionsPerRound: 3,
  rounds: 5,
  sprintable: false,
  makeRound(rng, level) {
    const n = level >= 3 ? randInt(8, 11, rng) : level >= 2 ? randInt(6, 8, rng) : randInt(4, 6, rng);
    for (let tries = 0; tries < 100; tries++) {
      const list: { type: number; color: Color }[] = [
        { type: KING, color: WHITE },
        { type: KING, color: BLACK },
      ];
      for (let i = 2; i < n; i++) list.push({ type: pick([PAWN, PAWN, PAWN, KNIGHT, BISHOP, ROOK, QUEEN], rng), color: i % 2 ? WHITE : BLACK });
      const pos = placePieces(list, rng, WHITE);
      if (!pos || pos.inCheck(BLACK)) continue;
      return {
        intro: ['Memorize this position.', ...positionSentences(pos, WHITE)],
        questions: pieceQuestions(pos, rng, 3),
        reveal: [{ label: 'Position', fen: pos.toFEN() }],
      };
    }
    return colors.makeRound(rng, level);
  },
};

// ---------- move tracking ----------

export function randomGame(plies: number, rng: Rng): Game {
  for (let tries = 0; tries < 30; tries++) {
    const g = new Game();
    const w = botLevel(pick(['b800', 'b1000', 'b1000'], rng));
    const b = botLevel(pick(['b800', 'b1000', 'b1000'], rng));
    while (g.ply < plies && !g.result) g.play(chooseBotMove(g.pos, g.turn === WHITE ? w : b, g.ply, rng));
    if (!g.result) return g;
  }
  const g = new Game();
  while (g.ply < plies && !g.result) g.play(chooseBotMove(g.pos, botLevel('b1000'), g.ply, rng));
  return g;
}

function trackingFocus(g: Game): number[] {
  const recent = g.history.slice(-8);
  return [...new Set(recent.flatMap((h) => [h.move.from, h.move.to]))];
}

const START_SQUARES: Record<number, number[]> = {};
(() => {
  const back = [ROOK, KNIGHT, BISHOP, QUEEN, KING, BISHOP, KNIGHT, ROOK];
  for (let f = 0; f < 8; f++) {
    for (const [c, r, pr] of [
      [WHITE, 0, 1],
      [BLACK, 7, 6],
    ] as const) {
      (START_SQUARES[makePiece(back[f], c)] ??= []).push(sq(f, r));
      (START_SQUARES[makePiece(PAWN, c)] ??= []).push(sq(f, pr));
    }
  }
})();

/** Questions about a game position that only someone who followed the moves can answer. */
function trackingQuestions(pos: Position, rng: Rng, count: number, prefix: string, focus: number[]): Question[] {
  const qs: Question[] = [];
  const used = new Set<string>();
  const pieces = pos.pieces();
  const moved = pieces.filter((p) => pieceType(p.piece) !== PAWN && !(START_SQUARES[p.piece] ?? []).includes(p.sq));
  let guard = 0;
  while (qs.length < count && guard++ < 200) {
    const r = rng();
    if (r < 0.45 && focus.length) {
      const s = pick(focus, rng);
      if (used.has('on' + s)) continue;
      used.add('on' + s);
      const p = pos.board[s];
      qs.push({
        prompt: `${prefix}What is on ${sqName(s)}?`,
        expected: { kind: 'piece', value: p ? { type: pieceType(p), color: pieceColor(p) } : 'empty' },
        answerText: p ? `A ${colorName(pieceColor(p)).toLowerCase()} ${pieceWord(pieceType(p))} is on ${sqName(s)}.` : `${sqName(s)} is empty.`,
      });
    } else if (r < 0.85 && moved.length) {
      const pc = pick(moved, rng);
      if (used.has('w' + pc.piece)) continue;
      used.add('w' + pc.piece);
      const t = pieceType(pc.piece);
      const c = pieceColor(pc.piece);
      const name = `${colorName(c).toLowerCase()} ${pieceWord(t)}`;
      const total = pieces.filter((p) => p.piece === pc.piece);
      const movedSame = moved.filter((p) => p.piece === pc.piece).map((p) => p.sq);
      const prompt =
        total.length === 1 ? `Where is the ${name}?` : movedSame.length === 1 ? `Where is the ${name} that has moved?` : `Name a square with a ${name} that has moved.`;
      qs.push({
        prompt: prefix + prompt,
        expected: { kind: 'square', value: movedSame },
        answerText: movedSame.length === 1 ? `The ${name} is on ${sqName(movedSame[0])}.` : `They are on ${listJoin(movedSame.map(sqName))}.`,
      });
    } else {
      const c = pick([WHITE, BLACK] as Color[], rng);
      const t = pick([PAWN, KNIGHT, BISHOP, ROOK, QUEEN], rng);
      const n = pieces.filter((p) => p.piece === makePiece(t, c)).length;
      const start = (START_SQUARES[makePiece(t, c)] ?? []).length;
      if (n === start || used.has('c' + t + c)) continue; // only ask when something was captured
      used.add('c' + t + c);
      qs.push({
        prompt: `${prefix}How many ${colorName(c).toLowerCase()} ${pieceWord(t, true)} are left?`,
        expected: { kind: 'number', value: n },
        answerText: `${colorName(c)} has ${n} ${pieceWord(t, n !== 1)} left.`,
      });
    }
  }
  return qs.length >= count ? qs : [...qs, ...pieceQuestions(pos, rng, count - qs.length, prefix, focus)];
}

const tracking: ExerciseDef = {
  id: 'tracking',
  title: 'Follow the moves',
  short: 'Track a game from the start',
  description: 'The moves of a game are read from the start. Keep the board in your head, then answer questions about the final position. This is exactly what you do in a blindfold game.',
  area: 'tracking',
  questionsPerRound: 3,
  rounds: 4,
  sprintable: false,
  makeRound(rng, level) {
    const plies = level >= 3 ? randInt(26, 36, rng) : level >= 2 ? randInt(16, 24, rng) : randInt(10, 14, rng);
    const g = randomGame(plies, rng);
    return {
      intro: ['Follow this game.', ...moveListSentences(g.history)],
      questions: trackingQuestions(g.pos, rng, 3, '', trackingFocus(g)),
      reveal: [{ label: `After ${Math.ceil(g.ply / 2)} moves`, fen: g.pos.toFEN() }],
    };
  },
};

// ---------- two boards ----------

const twoboard: ExerciseDef = {
  id: 'twoboard',
  title: 'Two-board tracking',
  short: 'Follow two games at once',
  description: 'Two games are read alternately, board 1 then board 2, like a simul. Keep both positions apart in your head, then answer questions about each.',
  area: 'multiboard',
  questionsPerRound: 4,
  rounds: 3,
  sprintable: false,
  makeRound(rng, level) {
    const plies = level >= 2 ? randInt(14, 20, rng) : randInt(8, 12, rng);
    const g1 = randomGame(plies, rng);
    const g2 = randomGame(plies, rng);
    const intro: string[] = ['Two boards. Follow both games.'];
    for (let i = 0; i < Math.max(g1.ply, g2.ply); i += 2) {
      const n = i / 2 + 1;
      for (const [bi, g] of [
        [1, g1],
        [2, g2],
      ] as const) {
        const a = g.history[i];
        const b = g.history[i + 1];
        if (!a) continue;
        intro.push(`Board ${bi}, move ${n}: ${playedWords(a)}${b ? `, ${playedWords(b)}` : ''}.`);
      }
    }
    const q1 = trackingQuestions(g1.pos, rng, 2, 'Board 1: ', trackingFocus(g1));
    const q2 = trackingQuestions(g2.pos, rng, 2, 'Board 2: ', trackingFocus(g2));
    return {
      intro,
      questions: shuffle([...q1, ...q2], rng),
      reveal: [
        { label: 'Board 1', fen: g1.pos.toFEN() },
        { label: 'Board 2', fen: g2.pos.toFEN() },
      ],
    };
  },
};

export const EXERCISES: Record<ExerciseId, ExerciseDef> = { colors, diagonals, knight, check, memory, tracking, twoboard };

export function answerKindOf(e: Expected): Expected['kind'] {
  return e.kind;
}

