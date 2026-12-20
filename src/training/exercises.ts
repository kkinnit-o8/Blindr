// Visualization drills. Each produces rounds: an optional spoken intro (a position
// or a move sequence) followed by questions answered by voice, buttons or typing.
import {
  ALL_SQUARES,
  BISHOP,
  BISHOP_OFFSETS,
  BLACK,
  KING,
  KNIGHT,
  KNIGHT_OFFSETS,
  PAWN,
  Position,
  QUEEN,
  ROOK,
  ROOK_OFFSETS,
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
import { cap, colorName, listJoin, moveListSentences, pieceWord, playedWords, positionSentences } from '../voice/say.ts';
import { parseColorAnswer, parseNumber, parsePieceAnswer, parseSquareOrNone, parseYesNo } from '../voice/parse.ts';
import { defaultRng, pick, randInt, shuffle } from '../util/rng.ts';
import type { Rng } from '../util/rng.ts';
import type { AreaId } from '../store.ts';

export type ExerciseId = 'colors' | 'diagonals' | 'knight' | 'check' | 'memory' | 'tracking' | 'twoboard' | 'lines' | 'crossing' | 'neighbours';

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
  /** Identity of the round for repeat avoidance. Defaults to intro + prompts (see roundKey). */
  key?: string;
  /** True when "repeat" should read the intro (the position) again, not just the question. */
  repeatIntro?: boolean;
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
  /** How many difficulty levels really differ (1-3). Higher levels behave like the last one. */
  levels: number;
  /** One short line per level saying what it changes (levelNotes[level - 1]). */
  levelNotes: string[];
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

const pairKey = (tag: string, a: number, b: number): string => `${tag}:${Math.min(a, b)}-${Math.max(a, b)}`;
const onDiagonal = (a: number, b: number): boolean => a !== b && Math.abs(fileOf(a) - fileOf(b)) === Math.abs(rankOf(a) - rankOf(b));

const colors: ExerciseDef = {
  id: 'colors',
  title: 'Square colours',
  short: 'Light or dark?',
  description: 'Hear a square, say "light" or "dark". The foundation of seeing the board in your head: diagonals, bishops and checks all build on it.',
  area: 'geometry',
  questionsPerRound: 1,
  rounds: 20,
  sprintable: true,
  levels: 2,
  levelNotes: ['One square: light or dark?', 'Mixes in pairs: are two squares the same colour?'],
  makeRound(rng, level) {
    if (level >= 2 && rng() < 0.5) {
      const a = randomSquare(rng);
      let b: number;
      do b = randomSquare(rng);
      while (b === a || fileOf(a) === fileOf(b) || rankOf(a) === rankOf(b));
      const same = isLightSquare(a) === isLightSquare(b);
      const tone = (s: number): string => (isLightSquare(s) ? 'light' : 'dark');
      return {
        intro: [],
        key: pairKey('samecolour', a, b),
        questions: [
          {
            prompt: `${sqName(a)} and ${sqName(b)}: same colour?`,
            expected: { kind: 'yesno', value: same },
            answerText: same ? `Yes, ${sqName(a)} and ${sqName(b)} are both ${tone(a)}.` : `No, ${sqName(a)} is ${tone(a)} and ${sqName(b)} is ${tone(b)}.`,
            fastSec: 6,
          },
        ],
      };
    }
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
  // Every square has at least one diagonal neighbour two or more steps away.
  const options: number[] = [];
  for (const d of BISHOP_OFFSETS) {
    let t = s + d + d;
    while (onBoard(t)) {
      options.push(t);
      t += d;
    }
  }
  return pick(options, rng);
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
  levels: 2,
  levelNotes: ['Some "no" pairs differ in colour, which gives them away.', 'Every "no" pair has the same colour and just misses the diagonal.'],
  makeRound(rng, level) {
    const a = randomSquare(rng);
    let b: number;
    if (rng() < 0.5) {
      b = diagonalPartner(a, rng);
    } else if (level >= 2) {
      // Near miss: same colour, one diagonal over (the file and rank distances differ by exactly two).
      do b = randomSquare(rng);
      while (b === a || Math.abs(Math.abs(fileOf(a) - fileOf(b)) - Math.abs(rankOf(a) - rankOf(b))) !== 2 || fileOf(a) === fileOf(b) || rankOf(a) === rankOf(b));
    } else {
      // Mostly same colour, so colour alone doesn't give it away.
      do b = randomSquare(rng);
      while (b === a || onDiagonal(a, b) || (rng() < 0.75 && isLightSquare(a) !== isLightSquare(b)));
    }
    const same = onDiagonal(a, b);
    return {
      intro: [],
      key: pairKey('diag', a, b),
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
  levels: 3,
  levelNotes: ['Up to 3 moves apart.', 'Up to 4 moves apart.', 'Any two squares, 2 to 6 moves apart.'],
  makeRound(rng, level) {
    const maxD = level >= 3 ? 6 : level >= 2 ? 4 : 3;
    const minD = level >= 3 ? 2 : 1;
    let a: number, b: number, path: number[];
    do {
      a = randomSquare(rng);
      b = randomSquare(rng);
      path = knightPath(a, b);
    } while (a === b || path.length - 1 > maxD || path.length - 1 < minD);
    const n = path.length - 1;
    return {
      intro: [],
      key: pairKey('knight', a, b),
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
  levels: 3,
  levelNotes: ['Few pieces: one or two attackers, at most one other piece.', 'Up to three attackers and three other pieces.', 'As level 2, and every "no" is a near miss: one piece stands in the way of a check.'],
  makeRound(rng, level) {
    let want = rng() < 0.5;
    for (let tries = 0; ; tries++) {
      // Practically never needed; flipping the wanted answer guarantees termination.
      if (tries > 0 && tries % 2000 === 0) want = !want;
      const attackers = randInt(1, level >= 2 ? 3 : 2, rng);
      const blockers = randInt(level >= 3 ? 1 : 0, level >= 2 ? 3 : 1, rng);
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
      if (level >= 3 && !inCheck && !screenedCheck(pos)) continue;
      const attackersSq = pos.attackersOf(pos.kings[BLACK], WHITE);
      const by = attackersSq.map((s) => `the ${pieceWord(pieceType(pos.board[s]))} on ${sqName(s)}`);
      return {
        intro: positionSentences(pos, WHITE),
        repeatIntro: true,
        key: pos.toFEN(),
        questions: [
          {
            prompt: 'Is the black king in check?',
            expected: { kind: 'yesno', value: inCheck },
            answerText: inCheck ? `Yes, ${listJoin(by)} give${by.length > 1 ? '' : 's'} check.` : 'No, the black king is not in check.',
          },
        ],
        reveal: [{ label: 'Position', fen: pos.toFEN() }],
      };
    }
  },
};

/** True when removing one piece (not a king) would put the black king in check: a blocked line. */
function screenedCheck(pos: Position): boolean {
  const k = pos.kings[BLACK];
  for (const pc of pos.pieces()) {
    if (pieceType(pc.piece) === KING) continue;
    const copy = Position.fromFEN(pos.toFEN());
    copy.board[pc.sq] = 0;
    if (copy.attackersOf(k, WHITE).length) return true;
  }
  return false;
}

// ---------- position memory ----------

function pieceQuestions(pos: Position, rng: Rng, count: number, prefix = '', focus: number[] = [], avoid: string[] = []): Question[] {
  const all: Question[] = [];
  const qs = { get length() { return all.length; }, push(q: Question) { if (!avoid.includes(q.prompt)) all.push(q); } };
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
  return all;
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
  levels: 3,
  levelNotes: ['4 to 6 pieces.', '6 to 8 pieces.', '8 to 11 pieces.'],
  makeRound(rng, level) {
    const n = level >= 3 ? randInt(8, 11, rng) : level >= 2 ? randInt(6, 8, rng) : randInt(4, 6, rng);
    for (;;) {
      const list: { type: number; color: Color }[] = [
        { type: KING, color: WHITE },
        { type: KING, color: BLACK },
      ];
      for (let i = 2; i < n; i++) list.push({ type: pick([PAWN, PAWN, PAWN, KNIGHT, BISHOP, ROOK, QUEEN], rng), color: i % 2 ? WHITE : BLACK });
      const pos = placePieces(list, rng, WHITE);
      if (!pos || pos.inCheck(BLACK)) continue;
      return {
        intro: ['Memorize this position.', ...positionSentences(pos, WHITE)],
        key: pos.toFEN(),
        questions: pieceQuestions(pos, rng, 3),
        reveal: [{ label: 'Position', fen: pos.toFEN() }],
      };
    }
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
  return qs.length >= count ? qs : [...qs, ...pieceQuestions(pos, rng, count - qs.length, prefix, focus, qs.map((q) => q.prompt))];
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
  levels: 3,
  levelNotes: ['5 to 7 moves each.', '8 to 12 moves each.', '13 to 18 moves each.'],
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
  levels: 3,
  levelNotes: ['4 to 6 moves on each board.', '7 to 10 moves on each board.', '11 to 14 moves on each board.'],
  makeRound(rng, level) {
    const plies = level >= 3 ? randInt(22, 28, rng) : level >= 2 ? randInt(14, 20, rng) : randInt(8, 12, rng);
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

// ---------- line geometry shared by the board-vision drills ----------

const LINE_DIRS: Record<number, number[]> = {
  [ROOK]: ROOK_OFFSETS,
  [BISHOP]: BISHOP_OFFSETS,
  [QUEEN]: [...ROOK_OFFSETS, ...BISHOP_OFFSETS],
};

/** Squares a rook, bishop, queen or knight on `from` attacks on an otherwise empty board. */
export function lineSquares(type: number, from: number): number[] {
  const out: number[] = [];
  if (type === KNIGHT) {
    for (const o of KNIGHT_OFFSETS) if (onBoard(from + o)) out.push(from + o);
    return out;
  }
  for (const d of LINE_DIRS[type] ?? []) for (let t = from + d; onBoard(t); t += d) out.push(t);
  return out;
}

/**
 * Can a rook, bishop or queen on `from` move to `to` with `blockers` on the board?
 * `aligned` says whether `to` is on one of its lines at all; `blocker` is the piece in the way.
 */
export function lineReach(type: number, from: number, to: number, blockers: readonly number[]): { ok: boolean; aligned: boolean; blocker?: number } {
  for (const d of LINE_DIRS[type] ?? []) {
    let hit: number | undefined;
    for (let t = from + d; onBoard(t); t += d) {
      if (hit === undefined && blockers.includes(t)) hit = t;
      if (t === to) return hit === undefined ? { ok: true, aligned: true } : { ok: false, aligned: true, blocker: hit };
    }
  }
  return { ok: false, aligned: false };
}

const kingStep = (a: number, b: number): number => Math.max(Math.abs(fileOf(a) - fileOf(b)), Math.abs(rankOf(a) - rankOf(b)));
const sortedNames = (sqs: number[]): string[] => sqs.map(sqName).sort();

// ---------- line of sight ----------

const lines: ExerciseDef = {
  id: 'lines',
  title: 'Line of sight',
  short: 'Can the piece get there?',
  description: 'A rook, bishop or queen and a few pawns are named. Can the piece reach the target square, or is something in the way? Seeing open and blocked lines is the core of blindfold tactics.',
  area: 'geometry',
  questionsPerRound: 1,
  rounds: 12,
  sprintable: false,
  levels: 3,
  levelNotes: [
    'Rook or bishop, at most one pawn, targets up to four squares away on its lines.',
    'Queen too, up to two pawns, and targets that are not on a line at all.',
    'Mostly queens, one to three pawns, and near misses: almost on the line, or a pawn just behind the target.',
  ],
  makeRound(rng, level) {
    let want = rng() < 0.5;
    for (let tries = 0; ; tries++) {
      if (tries > 0 && tries % 2000 === 0) want = !want;
      const type = level >= 3 ? pick([QUEEN, QUEEN, ROOK, BISHOP], rng) : level >= 2 ? pick([ROOK, BISHOP, QUEEN], rng) : pick([ROOK, BISHOP], rng);
      const from = randomSquare(rng);
      const to = randomSquare(rng);
      if (to === from) continue;
      const own = lineSquares(type, from);
      const onLine = own.includes(to);
      const dist = kingStep(from, to);
      if (level <= 1 && (!onLine || dist > 4)) continue;
      if (onLine && dist < 2) continue; // the neighbouring square is never interesting
      if (!onLine) {
        if (want || rng() < 0.5) continue; // keep most "no" answers about blockers
        // Off-line targets must be tempting: next to one of the piece's lines.
        if (!own.some((s) => kingStep(s, to) === 1)) continue;
        if (level >= 3 && type === BISHOP && isLightSquare(from) !== isLightSquare(to)) continue;
      }
      // Pawns: between the piece and the target, just behind the target, or anywhere.
      const between = onLine ? own.filter((s) => lineReach(type, from, to, [s]).blocker === s) : [];
      const beyond = onLine ? own.filter((s) => kingStep(s, to) === 1 && kingStep(s, from) === dist + 1 && lineReach(type, from, s, [to]).blocker === to) : [];
      const count = level >= 3 ? randInt(1, 3, rng) : level >= 2 ? randInt(0, 2, rng) : randInt(0, 1, rng);
      const pawns: number[] = [];
      const usable = (s: number): boolean => s !== from && s !== to && !pawns.includes(s) && rankOf(s) > 0 && rankOf(s) < 7;
      for (let i = 0; i < count; i++) {
        const r = rng();
        let pool: number[];
        if (i === 0 && onLine && !want) pool = between;
        else if (r < (level >= 3 ? 0.5 : 0.25)) pool = beyond;
        else if (r < 0.7) pool = own.filter((s) => !between.includes(s));
        else pool = ALL_SQUARES;
        pool = pool.filter(usable);
        if (pool.length) pawns.push(pick(pool, rng));
      }
      const res = lineReach(type, from, to, pawns);
      if (res.ok !== want) continue;
      if (level >= 3 && !pawns.length) continue;
      pawns.sort((a, b) => fileOf(a) - fileOf(b) || rankOf(a) - rankOf(b));
      const name = pieceWord(type);
      const pos = new Position();
      pos.board[from] = makePiece(type, WHITE);
      for (const p of pawns) pos.board[p] = makePiece(PAWN, BLACK);
      const lineWords = type === ROOK ? 'file or rank' : type === BISHOP ? 'diagonals' : 'lines';
      const pawnWords = pawns.length === 0 ? 'No pawns.' : pawns.length === 1 ? `Pawn ${sqName(pawns[0])}.` : `Pawns ${listJoin(pawns.map(sqName))}.`;
      return {
        intro: [`White ${name} ${sqName(from)}.`, pawnWords],
        repeatIntro: true,
        key: `lines:${type}:${from}:${to}:${pawns.join(',')}`,
        questions: [
          {
            prompt: `Can the ${name} reach ${sqName(to)}?`,
            expected: { kind: 'yesno', value: res.ok },
            answerText: res.ok
              ? `Yes, the ${name} reaches ${sqName(to)}.`
              : res.aligned
                ? `No, the pawn on ${sqName(res.blocker!)} is in the way.`
                : `No, ${sqName(to)} is not on the ${name}'s ${lineWords}.`,
          },
        ],
        reveal: [{ label: `${cap(name)} to ${sqName(to)}?`, fen: pos.toFEN() }],
      };
    }
  },
};

// ---------- crossing lines ----------

/** Squares attacked by both pieces on an empty board (never one of the two piece squares). */
export function crossingSquares(typeA: number, a: number, typeB: number, b: number): number[] {
  const la = lineSquares(typeA, a);
  return lineSquares(typeB, b).filter((s) => la.includes(s) && s !== a && s !== b);
}

const crossing: ExerciseDef = {
  id: 'crossing',
  title: 'Crossing lines',
  short: 'Where do two pieces meet?',
  description: 'Two pieces are named. On which square do their lines cross? This is how you find the square where two pieces work together: batteries, forks and mating nets.',
  area: 'geometry',
  questionsPerRound: 1,
  rounds: 12,
  sprintable: true,
  levels: 3,
  levelNotes: [
    'A rook and a bishop whose lines cross on exactly one square.',
    'Two bishops and knights too, and sometimes there is no common square at all.',
    'Queens join in; there can be one or two common squares, or none.',
  ],
  makeRound(rng, level) {
    // "None" needs a knight or two bishops on different colours: a rook or queen always crosses a bishop's diagonal.
    const wantNone = level >= 2 && rng() < 0.25;
    const pairs: [number, number][] =
      level <= 1
        ? [[ROOK, BISHOP]]
        : level === 2
          ? [[ROOK, BISHOP], [BISHOP, BISHOP], [KNIGHT, ROOK], [KNIGHT, BISHOP]]
          : [[QUEEN, BISHOP], [KNIGHT, QUEEN], [BISHOP, BISHOP], [KNIGHT, ROOK], [KNIGHT, BISHOP]];
    for (;;) {
      const [ta, tb] = pick(wantNone ? pairs.filter(([x, y]) => x === KNIGHT || (x === BISHOP && y === BISHOP)) : pairs, rng);
      const a = randomSquare(rng);
      const b = randomSquare(rng);
      // The pieces must not see each other, so neither stands on (or blocks) the other's line.
      if (a === b || lineSquares(ta, a).includes(b) || lineSquares(tb, b).includes(a)) continue;
      const sameColour = isLightSquare(a) === isLightSquare(b);
      // Two bishops only meet on the same colour; a knight only meets a bishop of the other colour.
      // Keep the colour-only "none" to a minority so it stays a question about lines.
      if (ta === BISHOP && tb === BISHOP && !sameColour && (!wantNone || rng() < 0.7)) continue;
      if (ta === KNIGHT && tb === BISHOP && sameColour) continue;
      const cross = crossingSquares(ta, a, tb, b);
      if (wantNone ? cross.length !== 0 : cross.length < 1 || cross.length > (level >= 3 ? 2 : 1)) continue;
      const first = rng() < 0.5;
      const [t1, s1, t2, s2] = first ? [ta, a, tb, b] : [tb, b, ta, a];
      const who = t1 === t2 ? `${cap(pieceWord(t1, true))} on ${sqName(s1)} and ${sqName(s2)}.` : `A ${pieceWord(t1)} on ${sqName(s1)} and a ${pieceWord(t2)} on ${sqName(s2)}.`;
      const names = sortedNames(cross);
      const hasKnight = ta === KNIGHT || tb === KNIGHT;
      const ask =
        level <= 1
          ? 'On which square do their lines cross?'
          : level === 2
            ? hasKnight
              ? 'Which square do both attack, if any?'
              : 'On which square do their lines cross, if any?'
            : hasKnight
              ? 'Name a square both attack, if any.'
              : 'Name a square where their lines cross, if any.';
      return {
        intro: [],
        key: `cross:${[`${ta}${a}`, `${tb}${b}`].sort().join('-')}`,
        questions: [
          {
            prompt: `${who} ${ask}`,
            expected: level <= 1 ? { kind: 'square', value: cross } : { kind: 'squareOrNone', value: cross.length ? cross : 'none' },
            answerText: cross.length === 0 ? (hasKnight ? 'None. No square is attacked by both.' : 'None. Their lines never cross.') : `${listJoin(names)}.`,
            fastSec: 12,
          },
        ],
      };
    }
  },
};

// ---------- knight neighbours ----------

const neighbours: ExerciseDef = {
  id: 'neighbours',
  title: 'Knight neighbours',
  short: 'Where does the knight attack?',
  description: 'Name a square that a knight attacks from where it stands. Knowing every knight jump by heart is what makes knight forks and checks visible without a board.',
  area: 'knight',
  questionsPerRound: 1,
  rounds: 15,
  sprintable: true,
  levels: 3,
  levelNotes: ['Name one square the knight attacks.', 'Also: how many squares does the knight attack?', 'Also: a square that two knights both attack.'],
  makeRound(rng, level) {
    const r = rng();
    if (level >= 3 && r < 0.5) {
      for (;;) {
        const a = randomSquare(rng);
        const b = randomSquare(rng);
        if (a === b) continue;
        const both = crossingSquares(KNIGHT, a, KNIGHT, b);
        if (!both.length) continue;
        const [x, y] = sortedNames([a, b]);
        const names = sortedNames(both);
        return {
          intro: [],
          key: pairKey('twoknights', a, b),
          questions: [
            {
              prompt: both.length === 1 ? `Which square do knights on ${x} and ${y} both attack?` : `Name a square that knights on ${x} and ${y} both attack.`,
              expected: { kind: 'square', value: both },
              answerText: `${listJoin(names)}.`,
              fastSec: 12,
            },
          ],
        };
      }
    }
    const s = randomSquare(rng);
    const targets = lineSquares(KNIGHT, s);
    if (level >= 2 && r >= (level >= 3 ? 0.75 : 0.6)) {
      return {
        intro: [],
        questions: [
          {
            prompt: `How many squares does a knight on ${sqName(s)} attack?`,
            expected: { kind: 'number', value: targets.length },
            answerText: `${targets.length}: ${listJoin(sortedNames(targets))}.`,
            fastSec: 6,
          },
        ],
      };
    }
    return {
      intro: [],
      questions: [
        {
          prompt: `Name a square a knight on ${sqName(s)} attacks.`,
          expected: { kind: 'square', value: targets },
          answerText: `From ${sqName(s)}: ${listJoin(sortedNames(targets))}.`,
          fastSec: 5,
        },
      ],
    };
  },
};

export const EXERCISES: Record<ExerciseId, ExerciseDef> = { colors, diagonals, knight, check, memory, tracking, twoboard, lines, crossing, neighbours };

/** Display order: the original drills first, then the board-vision drills. */
export const EXERCISE_ORDER: ExerciseId[] = ['colors', 'diagonals', 'knight', 'check', 'memory', 'tracking', 'twoboard', 'lines', 'crossing', 'neighbours'];

export function answerKindOf(e: Expected): Expected['kind'] {
  return e.kind;
}

// ---------- repeat avoidance ----------

/** Identity of a round: two rounds with the same key ask the same thing. */
export function roundKey(round: Round): string {
  return round.key ?? [...round.intro, ...round.questions.map((q) => q.prompt)].join('|');
}

/**
 * Round source for one session. It never returns the same round twice in a row and avoids
 * repeating any round already asked in the session while the drill's pool allows it
 * (when the pool runs dry the memory is cleared, still without a back-to-back repeat).
 */
export function makeRoundPicker(def: ExerciseDef, level: number, rng: Rng = defaultRng): () => Round {
  const seen = new Set<string>();
  let last: string | null = null;
  return () => {
    let round = def.makeRound(rng, level);
    let key = roundKey(round);
    for (let tries = 0; seen.has(key) && tries < 300; tries++) {
      round = def.makeRound(rng, level);
      key = roundKey(round);
    }
    if (seen.has(key)) {
      seen.clear();
      for (let tries = 0; key === last && tries < 200; tries++) {
        round = def.makeRound(rng, level);
        key = roundKey(round);
      }
    }
    seen.add(key);
    last = key;
    return round;
  };
}
