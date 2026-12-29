// Turns what the user said (or typed) into moves, commands and answers.
// Speech recognisers mishear chess talk a lot ("night f3", "see for", "e to e4"),
// so the tokenizer is deliberately forgiving but checks everything against legal moves.
import {
  BISHOP,
  BLACK,
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  FLAG_CASTLE,
  KING,
  KNIGHT,
  KNIGHT_OFFSETS,
  PAWN,
  QUEEN,
  ROOK,
  WHITE,
  fileOf,
  onBoard,
  pieceColor,
  pieceType,
  rankOf,
  sameMove,
  sq0x88,
  sqName,
} from '../chess/board.ts';
import type { Color, Move, Position } from '../chess/board.ts';
import { pieceWord } from './say.ts';

// ---------- normalisation & tokens ----------

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/'s\b/g, '')
    .replace(/([a-h])\s*-\s*([1-8])/g, '$1$2')
    .replace(/[.,!?;:"()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PIECE_WORDS: Record<string, number> = {
  king: KING,
  kings: KING,
  queen: QUEEN,
  queens: QUEEN,
  quinn: QUEEN,
  queene: QUEEN,
  rook: ROOK,
  rooks: ROOK,
  rock: ROOK,
  rocks: ROOK,
  brook: ROOK,
  ruk: ROOK,
  ruke: ROOK,
  rookie: ROOK,
  roque: ROOK,
  look: ROOK,
  bishop: BISHOP,
  bishops: BISHOP,
  bishup: BISHOP,
  knight: KNIGHT,
  knights: KNIGHT,
  night: KNIGHT,
  nights: KNIGHT,
  nite: KNIGHT,
  knite: KNIGHT,
  n: KNIGHT,
  r: ROOK,
  q: QUEEN,
  k: KING,
  horse: KNIGHT,
  horsey: KNIGHT,
  pawn: PAWN,
  pawns: PAWN,
  pon: PAWN,
  pond: PAWN,
  porn: PAWN,
  prawn: PAWN,
  paun: PAWN,
  pawned: PAWN,
};

// strong = unambiguous on its own; weak = only a file if followed by a rank/square/capture
const FILE_WORDS: Record<string, [number, boolean]> = {
  a: [0, false],
  ay: [0, false],
  eh: [0, false],
  hey: [0, false],
  alpha: [0, true],
  alfa: [0, true],
  b: [1, true],
  be: [1, false],
  bee: [1, true],
  bea: [1, false],
  bravo: [1, true],
  c: [2, true],
  see: [2, false],
  sea: [2, false],
  cee: [2, true],
  si: [2, false],
  charlie: [2, true],
  d: [3, true],
  dee: [3, true],
  di: [3, false],
  delta: [3, true],
  e: [4, true],
  ee: [4, true],
  echo: [4, true],
  f: [5, true],
  ef: [5, true],
  eff: [5, true],
  if: [5, false],
  foxtrot: [5, true],
  g: [6, true],
  gee: [6, true],
  jee: [6, false],
  golf: [6, true],
  h: [7, true],
  aitch: [7, true],
  age: [7, false],
  each: [7, false],
  ache: [7, false],
  edge: [7, false],
  h8ch: [7, true],
  hotel: [7, true],
};

const RANK_WORDS: Record<string, [number, boolean]> = {
  '1': [0, true],
  one: [0, true],
  won: [0, false],
  '2': [1, true],
  two: [1, true],
  too: [1, false],
  to: [1, false],
  '3': [2, true],
  three: [2, true],
  tree: [2, false],
  free: [2, false],
  '4': [3, true],
  four: [3, true],
  for: [3, false],
  fore: [3, false],
  '5': [4, true],
  five: [4, true],
  '6': [5, true],
  six: [5, true],
  sex: [5, false],
  sics: [5, false],
  sicks: [5, false],
  '7': [6, true],
  seven: [6, true],
  '8': [7, true],
  eight: [7, true],
  ate: [7, false],
  ait: [7, false],
};

const ORDINALS: Record<string, number> = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, fifth: 4, '5th': 4, sixth: 5, '6th': 5, seventh: 6, '7th': 6, eighth: 7, '8th': 7 };
const RANK_NAMES = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth'];

const CAPTURE_WORDS = new Set(['takes', 'take', 'taking', 'took', 'captures', 'capture', 'capturing', 'captured', 'recaptures', 'recapture', 'retakes', 'retake', 'x', 'times', 'eats', 'by', 'tax', 'steaks']);
const PROMO_WORDS = new Set(['promote', 'promotes', 'promoting', 'promotion', 'promoted', 'underpromote', 'underpromotes', 'equals', 'equal', 'becomes', 'making', '=']);

type Tok =
  | { k: 'piece'; v: number }
  | { k: 'file'; v: number; weak: boolean; soft?: boolean }
  | { k: 'rank'; v: number; weak: boolean }
  | { k: 'sq'; v: number }
  | { k: 'x' }
  | { k: 'promo' }
  | { k: 'other'; w: string };

const SPECIAL_WORDS: Record<string, string[]> = {
  before: ['b', '4'],
  bf4: ['b', 'f4'],
  seafood: ['c', '4'],
  eighty: ['a', '8'],
};

function rawTokens(text: string): Tok[] {
  const words = normalize(text).replace(/[-+#]/g, ' ').split(' ').filter(Boolean);
  const expanded: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    let m: RegExpMatchArray | null;
    if (SPECIAL_WORDS[w]) expanded.push(...SPECIAL_WORDS[w]);
    // "the a file", "the first rank": explicit, never an article or filler.
    else if (next === 'file' && w in FILE_WORDS) expanded.push('abcdefgh'[FILE_WORDS[w][0]] + '!');
    else if ((next === 'rank' || next === 'row') && (w in ORDINALS || w in RANK_WORDS)) expanded.push(String((ORDINALS[w] ?? RANK_WORDS[w][0]) + 1) + '!');
    // glued notation inside a sentence: "bd2" (file + square), "e2e4", "nf3", "e8q", "e8=q"
    else if ((m = w.match(/^([a-h])([a-h][1-8])$/))) expanded.push(m[1] + '!', m[2]);
    else if ((m = w.match(/^([a-h][1-8])([a-h][1-8])([nbrq]?)$/))) expanded.push(m[1], m[2], ...(m[3] ? ['=', m[3] === 'b' ? 'bishop' : m[3]] : []));
    else if ((m = w.match(/^([nrqk])x?([a-h][1-8])$/))) expanded.push(m[1], m[2]);
    else if ((m = w.match(/^([a-h])x([a-h][1-8])$/))) expanded.push(m[1] + '!', 'x', m[2]);
    else if ((m = w.match(/^([a-h][1-8])=?([nrq])$/))) expanded.push(m[1], '=', m[2]);
    else expanded.push(w);
  }
  const toks: Tok[] = [];
  for (const w of expanded) {
    const forced = w.match(/^([a-h1-8])!$/);
    if (forced) {
      if (forced[1] >= 'a') toks.push({ k: 'file', v: forced[1].charCodeAt(0) - 97, weak: false });
      else toks.push({ k: 'rank', v: Number(forced[1]) - 1, weak: false });
      continue;
    }
    const sq = w.match(/^([a-h])([1-8])$/);
    if (sq) {
      toks.push({ k: 'sq', v: sq0x88(w.charCodeAt(0) - 97, Number(sq[2]) - 1) });
      continue;
    }
    if (w in PIECE_WORDS) {
      toks.push({ k: 'piece', v: PIECE_WORDS[w] });
      continue;
    }
    if (CAPTURE_WORDS.has(w)) {
      toks.push({ k: 'x' });
      continue;
    }
    if (PROMO_WORDS.has(w)) {
      toks.push({ k: 'promo' });
      continue;
    }
    if (w in FILE_WORDS) {
      const [v, strong] = FILE_WORDS[w];
      toks.push({ k: 'file', v, weak: !strong });
      continue;
    }
    if (w in RANK_WORDS) {
      const [v, strong] = RANK_WORDS[w];
      toks.push({ k: 'rank', v, weak: !strong });
      continue;
    }
    toks.push({ k: 'other', w });
  }
  return toks;
}

/** Merge file+rank pairs into squares and drop weak words that are not used as coordinates. */
function tokens(text: string): Tok[] {
  const raw = rawTokens(text);
  const out: Tok[] = [];
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    const next = raw[i + 1];
    if (t.k === 'file' && next && next.k === 'rank') {
      // "rook h to d1": a weak rank word ("to", "for") followed by a square is a separator, not a rank.
      const after = raw[i + 2];
      if (next.weak && after && (after.k === 'sq' || (after.k === 'file' && raw[i + 3]?.k === 'rank'))) {
        out.push({ k: 'file', v: t.v, weak: false });
        i++;
        continue;
      }
      out.push({ k: 'sq', v: sq0x88(t.v, next.v) });
      i++;
      continue;
    }
    if (t.k === 'file' && t.weak) {
      // "a rook to d1": probably the article, so the file is only a soft hint.
      if (next && next.k === 'piece') {
        out.push({ k: 'file', v: t.v, weak: false, soft: true });
        continue;
      }
      const usable = next && (next.k === 'x' || next.k === 'sq' || (next.k === 'file' && raw[i + 2]?.k === 'rank'));
      if (!usable) {
        out.push({ k: 'other', w: '?' });
        continue;
      }
    }
    // "a takes b5" is often heard as "8 takes b5".
    if (t.k === 'rank' && t.v === 7 && next && next.k === 'x' && !out.some((o) => o.k === 'piece' || o.k === 'file' || o.k === 'sq')) {
      out.push({ k: 'file', v: 0, weak: false });
      continue;
    }
    if (t.k === 'rank' && t.weak) {
      out.push({ k: 'other', w: '?' });
      continue;
    }
    out.push(t);
  }
  return out;
}

/** All squares mentioned, in order. */
export function parseSquares(text: string): number[] {
  return tokens(text)
    .filter((t): t is { k: 'sq'; v: number } => t.k === 'sq')
    .map((t) => t.v);
}

export function parseSquare(text: string): number | null {
  const s = parseSquares(text);
  return s.length ? s[0] : null;
}

// ---------- moves ----------

export interface MoveIntent {
  piece?: number;
  from?: number;
  fromFile?: number;
  fromRank?: number;
  to?: number;
  capture?: boolean;
  promo?: number;
  castle?: 'k' | 'q' | 'any';
  /** "bishop takes knight": the piece being captured, when no square was named. */
  targetPiece?: number;
  /** "d takes e": the file captured on, when no square was named. */
  toFile?: number;
  /** fromFile came from a word that may just be filler ("a rook to d1"). */
  softFile?: boolean;
}

const CASTLE_RE = /\b(castle|castles|castling|castled|o-o-o|o-o|0-0-0|0-0|ooo|oo)\b/;
const SPOKEN_OO = /^(o|oh|0|zero)( (o|oh|0|zero)){1,2}$/;
const SIDE_ONLY_RE = /^(castle |castles |i castle |i )?((on )?(the )?)?(king[ -]?side|queen[ -]?side|short|long)( castle| castles| castling)?$/;

export function parseMoveIntent(text: string): MoveIntent | null {
  const n = normalize(text);
  if (CASTLE_RE.test(n) || SPOKEN_OO.test(n) || /^(o-o(-o)?|0-0(-0)?)$/.test(n) || SIDE_ONLY_RE.test(n)) {
    if (/\b(queen[ -]?side|long|o-o-o|0-0-0|ooo)\b|^\S+ \S+ \S+$/.test(n) && (!SPOKEN_OO.test(n) || n.split(' ').length === 3) && (SPOKEN_OO.test(n) || /\b(queen[ -]?side|long|o-o-o|0-0-0|ooo)\b/.test(n))) return { castle: 'q' };
    if (/\b(king[ -]?side|short|o-o|0-0|oo)\b/.test(n) || SPOKEN_OO.test(n)) return { castle: 'k' };
    return { castle: 'any' };
  }
  const toks = tokens(text);
  const sqIdx: number[] = [];
  toks.forEach((t, i) => t.k === 'sq' && sqIdx.push(i));
  if (!sqIdx.length) return squarelessIntent(n, toks);
  const toIdx = sqIdx[sqIdx.length - 1];
  const intent: MoveIntent = { to: (toks[toIdx] as { v: number }).v };
  if (sqIdx.length >= 2) intent.from = (toks[sqIdx[sqIdx.length - 2]] as { v: number }).v;
  let promoNext = false;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k === 'x') intent.capture = true;
    if (t.k === 'promo') promoNext = true;
    if (t.k === 'piece') {
      if (i > toIdx || promoNext) {
        if (t.v !== KING && t.v !== PAWN) intent.promo = t.v;
      } else if (intent.piece === undefined) intent.piece = t.v;
    }
    if (i < toIdx && t.k === 'file' && intent.from === undefined) {
      intent.fromFile = t.v;
      intent.softFile = !!t.soft;
    }
    if (i < toIdx && t.k === 'rank' && intent.from === undefined) intent.fromRank = t.v;
  }
  if (!intent.softFile) delete intent.softFile;
  return intent;
}

/** Moves said without a square: "bishop takes knight", "d takes e", "takes", "promote to queen". */
function squarelessIntent(n: string, toks: Tok[]): MoveIntent | null {
  const xIdx = toks.findIndex((t) => t.k === 'x');
  const promoIdx = toks.findIndex((t) => t.k === 'promo');
  if (xIdx < 0 && promoIdx < 0) return null;
  if (parseCommand(n)) return null; // "take back", "take it back" are commands
  const intent: MoveIntent = {};
  if (xIdx >= 0) intent.capture = true;
  toks.forEach((t, i) => {
    if (t.k === 'piece') {
      if (promoIdx >= 0 && i > promoIdx) {
        if (t.v !== KING && t.v !== PAWN) intent.promo = t.v;
      } else if (xIdx >= 0 && i > xIdx) intent.targetPiece ??= t.v;
      else intent.piece ??= t.v;
    } else if (t.k === 'file') {
      if (xIdx >= 0 && i > xIdx) intent.toFile ??= t.v;
      else intent.fromFile ??= t.v;
    } else if (t.k === 'rank' && !t.weak && (xIdx < 0 || i < xIdx)) intent.fromRank ??= t.v;
  });
  if (xIdx < 0 && intent.promo === undefined) return null;
  return intent;
}

function candidates(moves: Move[], intent: MoveIntent): Move[] {
  if (intent.castle) {
    const c = moves.filter((m) => m.flags & FLAG_CASTLE);
    if (intent.castle === 'any') return c;
    return c.filter((m) => (fileOf(m.to) === 6) === (intent.castle === 'k'));
  }
  const squareless = intent.to === undefined;
  let c = moves.filter((m) => {
    if (m.flags & FLAG_CASTLE && squareless) return false;
    if (intent.to !== undefined && m.to !== intent.to) return false;
    if (intent.from !== undefined && m.from !== intent.from) return false;
    if (intent.fromFile !== undefined && fileOf(m.from) !== intent.fromFile) return false;
    if (intent.fromRank !== undefined && rankOf(m.from) !== intent.fromRank) return false;
    if (intent.toFile !== undefined && fileOf(m.to) !== intent.toFile) return false;
    if (intent.targetPiece !== undefined && pieceType(m.captured) !== intent.targetPiece) return false;
    if (squareless && intent.capture && !m.captured) return false;
    if (squareless && !intent.capture && !m.promo) return false;
    const t = pieceType(m.piece);
    if (intent.piece !== undefined) {
      if (t !== intent.piece) return false;
    } else if (squareless) {
      // "d takes e" is a pawn; a bare "takes" or "takes the queen" may be any piece.
      if (intent.fromFile !== undefined && t !== PAWN) return false;
    } else if (intent.from === undefined && t !== PAWN) return false;
    if (intent.promo !== undefined) {
      if (m.promo !== intent.promo) return false;
    } else if (m.promo && m.promo !== QUEEN) return false;
    return true;
  });
  if (intent.capture && c.some((m) => m.captured)) c = c.filter((m) => m.captured);
  return c;
}

export type IllegalReason =
  | 'no-such-piece'
  | 'no-piece-there'
  | 'own-piece-on-target'
  | 'geometry'
  | 'blocked'
  | 'nothing-to-capture'
  | 'in-check'
  | 'pinned'
  | 'no-castle';

export type MoveParse =
  | { type: 'move'; move: Move }
  | { type: 'ambiguous'; moves: Move[]; message: string }
  | { type: 'illegal'; intent: MoveIntent; reason: IllegalReason; piece: number; message: string }
  | { type: 'none' };

/** Could a piece of this type move from → to on an empty board? */
export function geometricReach(type: number, color: Color, from: number, to: number): boolean {
  const df = fileOf(to) - fileOf(from);
  const dr = rankOf(to) - rankOf(from);
  const adf = Math.abs(df);
  const adr = Math.abs(dr);
  if (from === to) return false;
  switch (type) {
    case KNIGHT:
      return KNIGHT_OFFSETS.includes(to - from) && adf + adr === 3;
    case BISHOP:
      return adf === adr;
    case ROOK:
      return df === 0 || dr === 0;
    case QUEEN:
      return adf === adr || df === 0 || dr === 0;
    case KING:
      return adf <= 1 && adr <= 1;
    case PAWN: {
      const dir = color === WHITE ? 1 : -1;
      const startRank = color === WHITE ? 1 : 6;
      if (df === 0 && dr === dir) return true;
      if (df === 0 && dr === 2 * dir && rankOf(from) === startRank) return true;
      return adf === 1 && dr === dir;
    }
  }
  return false;
}

/** Why castling to one side is not possible right now (null when it is). */
function castleProblem(pos: Position, side: 'k' | 'q'): string | null {
  const us = pos.turn;
  const them = (us ^ 1) as Color;
  const home = us === WHITE ? 0 : 7;
  const right = us === WHITE ? (side === 'k' ? CASTLE_WK : CASTLE_WQ) : side === 'k' ? CASTLE_BK : CASTLE_BQ;
  const sideName = side === 'k' ? 'king side' : 'queen side';
  if (!(pos.castling & right)) return `you can no longer castle ${sideName}, your king or that rook has moved.`;
  if (pos.inCheck()) return 'you cannot castle out of check.';
  const between = side === 'k' ? [5, 6] : [1, 2, 3];
  const blocker = between.map((f) => sq0x88(f, home)).find((s) => pos.board[s]);
  if (blocker !== undefined) return `you cannot castle ${sideName} yet, there is a ${pieceWord(pieceType(pos.board[blocker]))} on ${sqName(blocker)}.`;
  const path = (side === 'k' ? [5, 6] : [3, 2]).map((f) => sq0x88(f, home));
  const hit = path.find((s) => pos.isAttacked(s, them));
  if (hit !== undefined) return `you cannot castle ${sideName}, ${sqName(hit)} is attacked.`;
  return null;
}

/** First occupied square strictly between two squares on a line, or the target itself for a blocked pawn push. */
function firstBlocker(pos: Position, from: number, to: number): number | null {
  const df = Math.sign(fileOf(to) - fileOf(from));
  const dr = Math.sign(rankOf(to) - rankOf(from));
  const step = dr * 16 + df;
  for (let s = from + step; s !== to && onBoard(s); s += step) if (pos.board[s]) return s;
  return pos.board[to] ? to : null;
}

function explainIllegal(pos: Position, intent: MoveIntent): { reason: IllegalReason; piece: number; message: string } {
  const us = pos.turn;
  if (intent.castle) {
    const sides: ('k' | 'q')[] = intent.castle === 'any' ? ['k', 'q'] : [intent.castle];
    const why = sides.map((s) => castleProblem(pos, s)).find((w) => w) ?? 'you cannot castle right now.';
    const lost = intent.castle === 'any' && sides.every((s) => castleProblem(pos, s)?.startsWith('you can no longer'));
    return { reason: 'no-castle', piece: KING, message: `Illegal: ${lost ? 'you can no longer castle.' : why}` };
  }
  let type = intent.piece ?? PAWN;
  if (intent.to === undefined) {
    if (!intent.capture) return { reason: 'geometry', piece: PAWN, message: 'Illegal: you have no pawn that can promote right now.' };
    const what = intent.targetPiece !== undefined ? `a ${pieceWord(intent.targetPiece)}` : 'anything';
    const who = intent.piece !== undefined ? `your ${pieceWord(type)}` : intent.fromFile !== undefined ? `your pawn on the ${'abcdefgh'[intent.fromFile]} file` : 'you';
    return { reason: 'nothing-to-capture', piece: type, message: `Illegal: ${who} cannot capture ${what}${intent.toFile !== undefined ? ` on the ${'abcdefgh'[intent.toFile]} file` : ''}.` };
  }
  if (intent.from !== undefined) {
    const p = pos.board[intent.from];
    if (!p) return { reason: 'no-piece-there', piece: type, message: `Illegal: ${sqName(intent.from)} is empty.` };
    if (pieceColor(p) !== us) return { reason: 'no-piece-there', piece: type, message: `Illegal: the ${pieceWord(pieceType(p))} on ${sqName(intent.from)} is not yours.` };
    if (intent.piece !== undefined && intent.piece !== pieceType(p)) return { reason: 'no-piece-there', piece: type, message: `Illegal: the piece on ${sqName(intent.from)} is a ${pieceWord(pieceType(p))}, not a ${pieceWord(intent.piece)}.` };
    type = pieceType(p);
  }
  const to = intent.to;
  const all = pos.pieces(us).filter((p) => pieceType(p.piece) === type);
  const own = all
    .filter((p) => intent.fromFile === undefined || fileOf(p.sq) === intent.fromFile)
    .filter((p) => intent.fromRank === undefined || rankOf(p.sq) === intent.fromRank)
    .filter((p) => intent.from === undefined || p.sq === intent.from);
  const name = pieceWord(type);
  if (!own.length) {
    if (all.length && intent.fromFile !== undefined) return { reason: 'no-piece-there', piece: type, message: `Illegal: you have no ${name} on the ${'abcdefgh'[intent.fromFile]} file.` };
    if (all.length && intent.fromRank !== undefined) return { reason: 'no-piece-there', piece: type, message: `Illegal: you have no ${name} on the ${RANK_NAMES[intent.fromRank]} rank.` };
    return { reason: 'no-such-piece', piece: type, message: `Illegal: you have no ${name} left.` };
  }
  const one = own.length === 1 ? `your ${name} on ${sqName(own[0].sq)}` : null;
  const target = pos.board[to];
  if (target && pieceColor(target) === us) return { reason: 'own-piece-on-target', piece: type, message: `Illegal: your own ${pieceWord(pieceType(target))} is on ${sqName(to)}.` };
  // Pseudo-legal but leaves the king in check?
  const pseudo = pos.generatePseudo().filter((m) => m.to === to && !(m.flags & FLAG_CASTLE) && pieceType(m.piece) === type && own.some((o) => o.sq === m.from));
  if (pseudo.length) {
    if (type === KING) return { reason: 'in-check', piece: type, message: `Illegal: your king would be in check on ${sqName(to)}.` };
    if (pos.inCheck()) return { reason: 'in-check', piece: type, message: 'Illegal: you are in check, and that does not stop it.' };
    return { reason: 'pinned', piece: type, message: `Illegal: that ${name} is pinned to your king.` };
  }
  const geo = own.filter((o) => geometricReach(type, us, o.sq, to));
  if (!geo.length) {
    const message = one ? `Illegal: ${one} cannot reach ${sqName(to)}.` : `Illegal: none of your ${name}s can reach ${sqName(to)}.`;
    return { reason: 'geometry', piece: type, message };
  }
  if (type === PAWN && !target && geo.every((o) => fileOf(o.sq) !== fileOf(to)))
    return { reason: 'nothing-to-capture', piece: type, message: `Illegal: there is nothing on ${sqName(to)} for a pawn to capture.` };
  const mover = geo.find((o) => type !== PAWN || fileOf(o.sq) === fileOf(to)) ?? geo[0];
  const blk = firstBlocker(pos, mover.sq, to);
  if (blk !== null) {
    const bp = pos.board[blk];
    const whose = pieceColor(bp) === us ? 'your' : 'the';
    return { reason: 'blocked', piece: type, message: `Illegal: the ${name} on ${sqName(mover.sq)} is blocked by ${whose} ${pieceWord(pieceType(bp))} on ${sqName(blk)}.` };
  }
  return { reason: 'blocked', piece: type, message: `Illegal: the way to ${sqName(to)} is blocked.` };
}

const LETTER_PIECE: Record<string, number> = { n: KNIGHT, b: BISHOP, r: ROOK, q: QUEEN, k: KING };

/** Tolerant SAN / long algebraic: over-disambiguated ("Nbd2" when only one knight can go), lower case, "Ng1f3", "e7e8n". */
function looseNotation(legal: Move[], text: string): Move | null {
  const t = text.replace(/[+#!?]/g, '');
  const m = t.match(/^([NBRQKnbrqk]?)([a-h]?)([1-8]?)[x-]?([a-h])([1-8])(?:=?([NBRQnbrq]))?$/);
  if (!m) return null;
  const to = sq0x88(m[4].charCodeAt(0) - 97, Number(m[5]) - 1);
  const promo = m[6] ? LETTER_PIECE[m[6].toLowerCase()] : undefined;
  const pick = (piece: number | undefined, file: string, rank: string): Move | null => {
    const c = legal.filter((mv) => {
      if (mv.to !== to) return false;
      if (file && fileOf(mv.from) !== file.charCodeAt(0) - 97) return false;
      if (rank && rankOf(mv.from) !== Number(rank) - 1) return false;
      const pt = pieceType(mv.piece);
      if (piece !== undefined ? pt !== piece : !(file && rank) && pt !== PAWN) return false;
      return promo !== undefined ? mv.promo === promo : !mv.promo || mv.promo === QUEEN;
    });
    return c.length === 1 ? c[0] : null;
  };
  if (!m[1]) return pick(undefined, m[2], m[3]);
  // A lower-case "b" may be the b file ("bc3" = b takes c3) or a bishop ("bc4").
  if (m[1] === 'b' && !m[2] && !m[3]) return pick(undefined, 'b', '') ?? pick(BISHOP, '', '');
  return pick(LETTER_PIECE[m[1].toLowerCase()], m[2], m[3]);
}

/** Typed SAN / UCI like "Nf3", "nf3", "e2e4", "O-O". */
function parseTypedNotation(pos: Position, legal: Move[], text: string): Move | null {
  const t = text.trim();
  if (!/^[a-hNBRQKnrqkO0x1-8=+#\-]{2,8}$/.test(t)) return null;
  const direct = pos.moveFromText(t);
  if (direct) return direct;
  if (/^[nrqk]/.test(t)) {
    const m = pos.moveFromText(t[0].toUpperCase() + t.slice(1));
    if (m) return m;
  }
  return looseNotation(legal, t);
}

/** "12... Nf6!" -> "Nf6", "0-0" -> "O-O", "exd6 e.p." -> "exd6". */
function cleanNotation(text: string): string {
  const t = text
    .trim()
    .replace(/[\s.,;:'"’”)]+$/, '')
    .replace(/\s+(check|checkmate|mate|ch)$/i, '')
    .replace(/^\d+\s*(\.+|…)\s*/, '')
    .replace(/\s*e\.?p\.?$/i, '')
    .replace(/[+#!?\s]+/g, '')
    .replace(/[×:]/g, 'x')
    .replace(/[–—]/g, '-');
  // Caps Lock: "NF3", "BXC3", "D5". Mixed case is left alone, there the capital B means the bishop.
  if (!/[A-H][1-8]/.test(t) || /[a-hx]/.test(t)) return t;
  return /^([NRQK]|B[A-HX])/.test(t) ? t[0] + t.slice(1).toLowerCase() : t.toLowerCase();
}

const NOTATION = /^([NBRQKnrqk]?)([a-h]?)([1-8]?)[x-]?([a-h])([1-8])(?:=?\(?([NBRQnbrq])\)?)?$/;
const CASTLE_NOTATION = /^[o0]-?[o0](-?[o0])?$/i;

/** Does this look like written notation (rather than a command or spoken words)? */
export function isNotation(text: string): boolean {
  const t = cleanNotation(text);
  return CASTLE_NOTATION.test(t) || NOTATION.test(t) || NOTATION.test(t.replace(/^b/, 'B'));
}

/**
 * A move typed in notation. Unlike speech, the letters are taken literally: "Bxc3" is always the
 * bishop, "d5" is a push and never a capture, and "bc4" that could be a pawn or a bishop is asked
 * about. Anything that is not notation ("knight f3") goes through the spoken-move parser.
 */
export function parseTypedMove(pos: Position, text: string): MoveParse {
  const t = cleanNotation(text);
  const legal = pos.legalMoves();
  const castle = t.match(CASTLE_NOTATION);
  const readings: MoveIntent[] = [];
  if (castle) readings.push({ castle: castle[1] ? 'q' : 'k' });
  else {
    const read = (m: RegExpMatchArray | null): void => {
      if (!m) return;
      const intent: MoveIntent = { to: sq0x88(m[4].charCodeAt(0) - 97, Number(m[5]) - 1) };
      const file = m[2] ? m[2].charCodeAt(0) - 97 : undefined;
      const rank = m[3] ? Number(m[3]) - 1 : undefined;
      if (m[1]) intent.piece = LETTER_PIECE[m[1].toLowerCase()];
      if (file !== undefined && rank !== undefined) intent.from = sq0x88(file, rank);
      else {
        if (file !== undefined) intent.fromFile = file;
        if (rank !== undefined) intent.fromRank = rank;
      }
      if (t.includes('x')) intent.capture = true;
      if (m[6]) intent.promo = LETTER_PIECE[m[6].toLowerCase()];
      readings.push(intent);
    };
    // A small "b" is the b file or a bishop; every other letter is unambiguous.
    // "bb5" can only be the bishop, and "bxc6" onto an empty square is a mistaken pawn capture.
    if (!/^bx?b/.test(t)) read(t.match(NOTATION));
    const target = t.match(/([a-h])([1-8])(?:=?\(?[nbrq]\)?)?$/i);
    const emptyTarget = !!target && !pos.board[sq0x88(target[1].toLowerCase().charCodeAt(0) - 97, Number(target[2]) - 1)];
    if (t[0] === 'b' && readings[0]?.from === undefined && !(/^bx[^b]/.test(t) && emptyTarget)) read(('B' + t.slice(1)).match(NOTATION));
  }
  if (!readings.length) {
    // Words. Without a square ("take back that", "takes") they are too vague to play a move on.
    const said = parseMoveIntent(text);
    return said && (said.to !== undefined || said.castle) ? parseMove(pos, text) : { type: 'none' };
  }

  const plainPawn = (i: MoveIntent): boolean => !i.castle && i.piece === undefined && i.from === undefined && i.fromFile === undefined;
  const found: Move[] = [];
  const captures: Move[] = []; // "d5" typed where only a pawn capture is possible
  for (const i of readings)
    for (const m of candidates(legal, i)) {
      if (plainPawn(i) && !i.capture && m.captured) {
        captures.push(m);
        continue;
      }
      if (!found.some((x) => sameMove(x, m))) found.push(m);
    }
  if (found.length === 1) return { type: 'move', move: found[0] };
  if (found.length > 1) {
    const sans = found.map((m) => pos.san(m, legal).replace(/[+#]/g, ''));
    const exact = sans.indexOf(t); // "bxc3" written in full is the pawn, even when Bxc3 is possible too
    if (exact >= 0) return { type: 'move', move: found[exact] };
    return { type: 'ambiguous', moves: found, message: `Which one: ${sans.join(' or ')}?` };
  }
  if (captures.length) return { type: 'ambiguous', moves: captures, message: `To capture there, type ${captures.map((m) => pos.san(m, legal).replace(/[+#]/g, '')).join(' or ')}.` };
  // Explain the reading that fits a piece that is actually there.
  const own = pos.pieces(pos.turn);
  const fits = (i: MoveIntent): boolean => i.castle !== undefined || i.from !== undefined || own.some((p) => pieceType(p.piece) === (i.piece ?? PAWN) && (i.fromFile === undefined || fileOf(p.sq) === i.fromFile));
  const intent = readings.find((i) => fits(i) && explainIllegal(pos, i).reason !== 'geometry') ?? readings.find(fits) ?? readings[0];
  if (intent.promo !== undefined && candidates(legal, { ...intent, promo: undefined }).some((m) => !m.promo))
    return { type: 'illegal', intent, reason: 'geometry', piece: PAWN, message: `Illegal: that move to ${sqName(intent.to!)} is not a promotion.` };
  return { type: 'illegal', intent, ...explainIllegal(pos, intent) };
}

const exampleFor = (m: Move): string => {
  const t = pieceType(m.piece);
  if (t === PAWN && m.captured) return `${'abcdefgh'[fileOf(m.from)]} takes ${sqName(m.to)}`;
  return `${pieceWord(t)} ${sqName(m.from)} to ${sqName(m.to)}`;
};

export function parseMove(pos: Position, text: string): MoveParse {
  const legal = pos.legalMoves();
  const typed = parseTypedNotation(pos, legal, text);
  if (typed) return { type: 'move', move: typed };
  let intent = parseMoveIntent(text);
  if (!intent) return { type: 'none' };
  let c = candidates(legal, intent);
  // "a rook to d1": the "a" was only the article.
  if (!c.length && intent.softFile) {
    const { fromFile: _f, softFile: _s, ...rest } = intent;
    const c2 = candidates(legal, rest);
    if (!pos.pieces(pos.turn).some((p) => pieceType(p.piece) === intent!.piece && fileOf(p.sq) === intent!.fromFile)) {
      intent = rest;
      c = c2;
    }
  }
  // "f3 knight": the piece was named after the square, it is not a promotion.
  if (!c.length && intent.promo !== undefined && intent.piece === undefined && intent.to !== undefined) {
    const c2 = candidates(legal, { ...intent, promo: undefined, piece: intent.promo });
    if (c2.length) {
      intent = { ...intent, promo: undefined, piece: intent.promo };
      c = c2;
    }
  }
  const bare = intent.to === undefined && !intent.castle && intent.piece === undefined && intent.fromFile === undefined && intent.targetPiece === undefined && intent.toFile === undefined && intent.promo === undefined;
  if (c.length === 1) return { type: 'move', move: c[0] };
  if (bare && !c.length) return { type: 'none' };
  if (c.length > 1) {
    if (intent.castle === 'any') return { type: 'ambiguous', moves: c, message: 'Castle king side or queen side?' };
    if (intent.to === undefined) {
      const message = intent.capture ? `Which capture? Name the square, for example "${exampleFor(c[0])}".` : 'Promote on which square?';
      return { type: 'ambiguous', moves: c, message };
    }
    const froms = [...new Set(c.map((m) => sqName(m.from)))];
    const name = pieceWord(pieceType(c[0].piece));
    return { type: 'ambiguous', moves: c, message: `Which ${name}, from ${froms.join(' or ')}? Say for example "${exampleFor(c[0])}".` };
  }
  // No piece named and no pawn fits: maybe they forgot to name the piece.
  if (intent.piece === undefined && intent.from === undefined && !intent.castle && intent.to !== undefined) {
    const to = intent.to;
    const anyPiece = legal.filter((m) => m.to === to && (intent!.fromFile === undefined || fileOf(m.from) === intent!.fromFile) && (intent!.fromRank === undefined || rankOf(m.from) === intent!.fromRank));
    if (anyPiece.length && !pos.pieces(pos.turn).some((p) => pieceType(p.piece) === PAWN && geometricReach(PAWN, pos.turn, p.sq, to))) {
      const eg = pieceWord(pieceType(anyPiece[0].piece));
      return { type: 'ambiguous', moves: anyPiece, message: `Which piece goes to ${sqName(to)}? Name it, for example "${eg} ${sqName(to)}".` };
    }
  }
  const ex = explainIllegal(pos, intent);
  return { type: 'illegal', intent, ...ex };
}

/** Try recogniser alternatives in order; only fall back to a lower alternative when the first doesn't parse at all
 * (so a clearly spoken illegal move is reported as illegal instead of silently replaced by a misheard legal one). */
export function parseMoveAlternatives(pos: Position, alternatives: string[]): MoveParse {
  for (const alt of alternatives) {
    const r = parseMove(pos, alt);
    if (r.type !== 'none') return r;
  }
  return { type: 'none' };
}

// ---------- commands ----------

export type CommandName =
  | 'repeat'
  | 'moves'
  | 'position'
  | 'whereis'
  | 'whatson'
  | 'undo'
  | 'resign'
  | 'draw'
  | 'help'
  | 'hint'
  | 'solution'
  | 'next'
  | 'peek'
  | 'exit'
  | 'status'
  | 'yes'
  | 'no'
  | 'mypieces'
  | 'theirpieces'
  | 'pause'
  | 'resume'
  | 'slower'
  | 'faster'
  | 'lastmoves';

export interface Command {
  cmd: CommandName;
  piece?: number;
  /** whereis: whose piece. mypieces/theirpieces: set to WHITE/BLACK when the user named a colour ("white pieces"). */
  color?: 'mine' | 'theirs' | Color;
  square?: number;
  /** lastmoves: how many full moves were asked for ("last three moves"), if said. */
  count?: number;
}

const has = (n: string, re: RegExp): boolean => re.test(n);
const POLITE = /^(please |can you |could you |would you |ok |okay |um |uh |hey )+|( please| thanks| thank you| now)+$/g;

export function parseCommand(text: string): Command | null {
  const full = normalize(text);
  if (!full) return null;
  // Strip politeness so "pause please" / "can you repeat that" behave like the bare command.
  const n = full.replace(POLITE, '').trim() || full;
  // --- session control: whole-utterance only, so they can never swallow a move ---
  if (has(n, /^(pause|paws|pose|hold on|hang on|wait|wait a (second|minute|moment|sec)|one (moment|second|sec|minute)|just a (second|moment|minute|sec)|give me a (second|moment|minute)|time ?out|pause (the )?(game|session|training))$/)) return { cmd: 'pause' };
  if (has(n, /^(resume|unpause|un pause|carry on|keep going|i am back|i'm back|im back|resume (the )?(game|session|training)|continue (the )?(game|session|training))$/)) return { cmd: 'resume' };
  if (has(n, /^((speak|talk|go|read) )?(a (bit|little) )?(slower|more slowly|slowly)$|^slow(er)? down( a (bit|little))?$|^(that is |that's |thats |you are |you're )?too (fast|quick)$/)) return { cmd: 'slower' };
  if (has(n, /^((speak|talk|go|read) )?(a (bit|little) )?(faster|quicker|more quickly)$|^speed (it )?up( a (bit|little))?$|^(that is |that's |thats |you are |you're )?too slow$/)) return { cmd: 'faster' };
  const lm = n.match(/^(?:what (?:were|are|was) |read |say |repeat |tell me )?(?:the |my |our )?(?:last|previous|past|recent) (?:(\w+) )?moves$/);
  if (lm) {
    const count = lm[1] && lm[1] !== 'few' ? parseNumber(lm[1]) : null;
    return count ? { cmd: 'lastmoves', count } : { cmd: 'lastmoves' };
  }
  if (has(n, /^(recap|what happened|what just happened|how did we get here|where are we|what were the last moves)$/)) return { cmd: 'lastmoves' };
  if (has(n, /^(read |say |tell me |repeat |what is |what's )?(the )?(position|board|whole board|all pieces|all the pieces|pieces)$/) || has(n, /\b(read|repeat|describe) (me )?(the )?(position|board)\b/)) return { cmd: 'position' };
  if (parseSquares(n).length === 0 && has(n, /\b(repeat|again|pardon|sorry|what did you say|say that again|come again|what was (that|the move|your move)|last move|what did (you|he|she|they) play)\b/) && !has(n, /\b(takes|take|captures)\b/)) return { cmd: 'repeat' };
  if (has(n, /^(read |list |say )?(the )?(moves|move list|game|game score|score sheet|notation|all moves|all the moves)$/) || has(n, /^(read|list) (all )?(the )?moves/)) return { cmd: 'moves' };
  if (has(n, /\bwhere\b|\bwheres\b/)) {
    const pieceTok = rawTokens(n).find((t) => t.k === 'piece') as { k: 'piece'; v: number } | undefined;
    if (pieceTok) {
      let color: Command['color'] = 'mine';
      if (/\b(their|his|her|opponent|opponents|enemy|your)\b/.test(n)) color = 'theirs';
      if (/\bwhite\b/.test(n)) color = WHITE;
      if (/\bblack\b/.test(n)) color = BLACK;
      return { cmd: 'whereis', piece: pieceTok.v, color };
    }
  }
  if (has(n, /\bwhat(s| is|'s)? (on|at|in)\b|\bwhat's on\b|\bwhat is on\b|\bwho is on\b|\bwhat stands on\b/)) {
    const sq = parseSquare(n);
    if (sq !== null) return { cmd: 'whatson', square: sq };
  }
  if (has(n, /^(read |list |where are )?(my|our)( pieces)?$/) && n !== 'my' && n !== 'our') return { cmd: 'mypieces' };
  if (has(n, /^(read |list |where are )?(their|his|her|opponent|opponents|the opponent|enemy|your)( pieces)?$/) && n !== 'her' && n !== 'your') return { cmd: 'theirpieces' };
  // A named colour: sessions should prefer `color` over mine/theirs (the user may be playing Black).
  if (has(n, /^(read |list )?(the )?white( pieces)?$/)) return { cmd: 'mypieces', color: WHITE };
  if (has(n, /^(read |list )?(the )?black( pieces)?$/)) return { cmd: 'theirpieces', color: BLACK };
  if (has(n, /^(undo|undo (that|it|the move|my move|last move)|take ?back( (my|the|that|your))?( last)?( moves?)?|takeback|take (it|that|the move|my move) back|go back|cancel|wrong move|that's wrong|thats wrong|that was wrong|not that|no undo|misheard|you misheard( me)?)( (that|it|the move))?$/)) return { cmd: 'undo' };
  if (has(n, /^(i )?resign$|^i give up the game$/)) return { cmd: 'resign' };
  if (has(n, /^(offer (a )?)?draw( offer)?$|^(i )?offer a draw$/)) return { cmd: 'draw' };
  if (has(n, /^(help|commands|what can i say|options)$/)) return { cmd: 'help' };
  if (has(n, /^(hint|give me a hint|clue|a hint)$/)) return { cmd: 'hint' };
  if (has(n, /^(solution|show (me )?(the )?(solution|answer)|give up|i give up|i don't know|i dont know|no idea|tell me|answer|the answer)$/)) return { cmd: 'solution' };
  if (has(n, /^(next|continue|go on|next (one|puzzle|question|round|board)|go|ok next|okay next|move on|skip|skip (it|this|this one))$/)) return { cmd: 'next' };
  if (has(n, /^(peek|show (me )?(the )?board|let me see|look)$/)) return { cmd: 'peek' };
  if (has(n, /^(stop|exit|quit|end( session)?|finish|stop session)$/)) return { cmd: 'exit' };
  if (has(n, /^(status|which board|what board|score|material|count material|what move( is it)?)$/)) return { cmd: 'status' };
  if (has(n, /^(yes|yeah|yep|yup|yes please|correct|right|true|affirmative|sure|ok|okay|confirm|confirmed)$/)) return { cmd: 'yes' };
  if (has(n, /^(no|nope|nah|false|negative|wrong|incorrect|not)$/)) return { cmd: 'no' };
  return null;
}

// ---------- answers ----------

const CHECK_ONLY = /^(yes |yeah |yep )?((it is|it's|its|he is|he's|she is|the king is|king is|that is|that's) )?(in )?(a )?check$/;
const NEGATIVE = /\b(no|nope|nah|false|negative|not|isn't|isnt|aren't|arent|don't|dont|doesn't|doesnt|cannot|can't|cant|never|incorrect|wrong|different|neither)\b/;
const POSITIVE = /\b(yes|yeah|yep|yup|yah|correct|true|affirmative|sure|right|same|it is|it does|they are|they do|i think so|think so|of course|definitely|absolutely)\b/;

/**
 * Yes / no. A bare "check" ("it is check", "in check") counts as yes for the check drill, but a move that merely
 * ends in "check" ("queen h5 check") is never a yes. Pass checkMeansYes = false where "check" must not confirm anything.
 */
export function parseYesNo(text: string, checkMeansYes = true): boolean | null {
  const n = normalize(text);
  if (NEGATIVE.test(n)) return false;
  if (POSITIVE.test(n)) return true;
  if (checkMeansYes && CHECK_ONLY.test(n)) return true;
  return null;
}

export function parseColorAnswer(text: string): 'light' | 'dark' | null {
  const n = normalize(text);
  const light = /\b(light|lite|white|bright|like|lights|lied|lit)\b/.test(n);
  const dark = /\b(dark|black|darc|duck|doc|dock|bark|dog|dirk|dart)\b/.test(n);
  if (light === dark) return null; // neither, or a contradictory "not light, dark" style answer
  return light ? 'light' : 'dark';
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  none: 0,
  nothing: 0,
  nil: 0,
  one: 1,
  once: 1,
  two: 2,
  twice: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

// Homophones a recogniser produces for a spoken number; only trusted when no real number word is present.
const NUMBER_HOMOPHONES: Record<string, number> = { won: 1, wan: 1, to: 2, too: 2, tu: 2, tree: 3, free: 3, for: 4, fore: 4, fife: 5, sex: 6, sics: 6, sicks: 6, ate: 8, ait: 8, nein: 9, tan: 10, oh: 0 };

export function parseNumber(text: string): number | null {
  const n = normalize(text);
  const d = n.match(/\b(\d{1,2})\b/);
  if (d) return Number(d[1]);
  const words = n.split(' ');
  for (const w of words) if (w in NUMBER_WORDS) return NUMBER_WORDS[w];
  // "no moves", "it can't", "impossible" all mean zero.
  if (/^(no|no (moves?|way|squares?|pieces?)|not any|there (are|is) (none|no \w+)|it (can't|cant|cannot)|impossible|never)$/.test(n)) return 0;
  // Homophones only in a short answer ("for", "to moves"), and the last one wins ("it takes for").
  if (words.length <= 3) for (let i = words.length - 1; i >= 0; i--) if (words[i] in NUMBER_HOMOPHONES) return NUMBER_HOMOPHONES[words[i]];
  return null;
}

export type PieceAnswer = { kind: 'empty' } | { kind: 'piece'; type: number; color?: Color };

export function parsePieceAnswer(text: string): PieceAnswer | null {
  const n = normalize(text);
  if (/\b(empty|nothing|none|no piece|blank|free|vacant|no one|nobody|it's empty|clear)\b/.test(n)) return { kind: 'empty' };
  const tok = rawTokens(n).find((t) => t.k === 'piece') as { k: 'piece'; v: number } | undefined;
  if (!tok) return null;
  let color: Color | undefined;
  if (/\bwhite\b/.test(n)) color = WHITE;
  else if (/\bblack\b/.test(n)) color = BLACK;
  return { kind: 'piece', type: tok.v, color };
}

/** Square answers, or "none"/"captured" when the piece no longer exists. */
export function parseSquareOrNone(text: string): number | 'none' | null {
  const n = normalize(text);
  if (/\b(none|nowhere|captured|gone|taken|dead|off the board|no longer|doesn't exist|not there)\b/.test(n)) return 'none';
  return parseSquare(n);
}

export { onBoard };
