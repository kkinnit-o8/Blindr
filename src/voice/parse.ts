// Turns what the user said (or typed) into moves, commands and answers.
// Speech recognisers mishear chess talk a lot ("night f3", "see for", "e to e4"),
// so the tokenizer is deliberately forgiving but checks everything against legal moves.
import {
  BISHOP,
  BLACK,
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
  nite_: KNIGHT,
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
  alpha: [0, true],
  alfa: [0, true],
  b: [1, true],
  be: [1, false],
  bee: [1, true],
  bravo: [1, true],
  c: [2, true],
  see: [2, false],
  sea: [2, false],
  cee: [2, true],
  charlie: [2, true],
  d: [3, true],
  dee: [3, true],
  delta: [3, true],
  e: [4, true],
  ee: [4, true],
  echo: [4, true],
  f: [5, true],
  ef: [5, true],
  eff: [5, true],
  foxtrot: [5, true],
  g: [6, true],
  gee: [6, true],
  jee: [6, false],
  golf: [6, true],
  h: [7, true],
  aitch: [7, true],
  age: [7, false],
  each: [7, false],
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
  '7': [6, true],
  seven: [6, true],
  '8': [7, true],
  eight: [7, true],
  ate: [7, false],
};

const CAPTURE_WORDS = new Set(['takes', 'take', 'taking', 'took', 'captures', 'capture', 'capturing', 'x', 'eats', 'by']);
const PROMO_WORDS = new Set(['promote', 'promotes', 'promoting', 'promotion', 'equals', 'becomes', '=']);

type Tok =
  | { k: 'piece'; v: number }
  | { k: 'file'; v: number; weak: boolean }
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
  const words = normalize(text).split(' ').filter(Boolean);
  const expanded: string[] = [];
  for (const w of words) {
    if (SPECIAL_WORDS[w]) {
      expanded.push(...SPECIAL_WORDS[w]);
      continue;
    }
    // "e4", "f3" etc stay together; "nf3"-like typed SAN is handled elsewhere.
    expanded.push(w);
  }
  const toks: Tok[] = [];
  for (const w of expanded) {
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
    if (t.k === 'file' && t.weak && !(next && (next.k === 'x' || next.k === 'sq'))) {
      out.push({ k: 'other', w: '?' });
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
}

export function parseMoveIntent(text: string): MoveIntent | null {
  const n = normalize(text);
  if (/\b(castle|castles|castling|castled|o-o-o|o-o|0-0-0|0-0|ooo|oo)\b/.test(n) || /^(o-o(-o)?|0-0(-0)?)$/.test(n)) {
    if (/\b(queen ?side|long|o-o-o|0-0-0|ooo)\b/.test(n)) return { castle: 'q' };
    if (/\b(king ?side|short|o-o|0-0|oo)\b/.test(n)) return { castle: 'k' };
    return { castle: 'any' };
  }
  const toks = tokens(text);
  const sqIdx: number[] = [];
  toks.forEach((t, i) => t.k === 'sq' && sqIdx.push(i));
  if (!sqIdx.length) return null;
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
    if (i < toIdx && t.k === 'file' && intent.from === undefined) intent.fromFile = t.v;
    if (i < toIdx && t.k === 'rank' && intent.from === undefined) intent.fromRank = t.v;
  }
  return intent;
}

function candidates(moves: Move[], intent: MoveIntent, pos: Position): Move[] {
  if (intent.castle) {
    const c = moves.filter((m) => m.flags & FLAG_CASTLE);
    if (intent.castle === 'any') return c;
    return c.filter((m) => (fileOf(m.to) === 6) === (intent.castle === 'k'));
  }
  let c = moves.filter((m) => {
    if (intent.to !== undefined && m.to !== intent.to) return false;
    if (intent.from !== undefined && m.from !== intent.from) return false;
    if (intent.fromFile !== undefined && fileOf(m.from) !== intent.fromFile) return false;
    if (intent.fromRank !== undefined && rankOf(m.from) !== intent.fromRank) return false;
    const t = pieceType(m.piece);
    if (intent.piece !== undefined) {
      if (t !== intent.piece) return false;
    } else if (intent.from === undefined && t !== PAWN) return false;
    if (intent.promo !== undefined) {
      if (m.promo !== intent.promo) return false;
    } else if (m.promo && m.promo !== QUEEN) return false;
    return true;
  });
  if (intent.capture && c.some((m) => m.captured)) c = c.filter((m) => m.captured);
  void pos;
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

function explainIllegal(pos: Position, intent: MoveIntent): { reason: IllegalReason; piece: number; message: string } {
  const us = pos.turn;
  if (intent.castle) return { reason: 'no-castle', piece: KING, message: 'You cannot castle there right now.' };
  let type = intent.piece ?? PAWN;
  if (intent.from !== undefined) {
    const p = pos.board[intent.from];
    if (!p || pieceColor(p) !== us) return { reason: 'no-piece-there', piece: type, message: `You have no piece on ${sqName(intent.from)}.` };
    type = pieceType(p);
  }
  const to = intent.to!;
  const own = pos
    .pieces(us)
    .filter((p) => pieceType(p.piece) === type)
    .filter((p) => intent.fromFile === undefined || fileOf(p.sq) === intent.fromFile)
    .filter((p) => intent.from === undefined || p.sq === intent.from);
  const name = pieceWord(type);
  if (!own.length) {
    if (intent.fromFile !== undefined && pos.pieces(us).some((p) => pieceType(p.piece) === type))
      return { reason: 'no-piece-there', piece: type, message: `You have no ${name} on the ${'abcdefgh'[intent.fromFile]} file.` };
    return { reason: 'no-such-piece', piece: type, message: `Illegal: you have no ${name} left.` };
  }
  const target = pos.board[to];
  if (target && pieceColor(target) === us) return { reason: 'own-piece-on-target', piece: type, message: `Illegal: your own ${pieceWord(pieceType(target))} is on ${sqName(to)}.` };
  // Pseudo-legal but leaves king in check?
  const pseudo = pos.generatePseudo().filter((m) => m.to === to && pieceType(m.piece) === type && own.some((o) => o.sq === m.from));
  if (pseudo.length) {
    if (pos.inCheck()) return { reason: 'in-check', piece: type, message: 'Illegal: you are in check.' };
    return { reason: 'pinned', piece: type, message: `Illegal: that ${name} is pinned, moving it would expose your king.` };
  }
  const geo = own.filter((o) => geometricReach(type, us, o.sq, to));
  if (!geo.length) {
    return { reason: 'geometry', piece: type, message: `Illegal: no ${name} of yours can reach ${sqName(to)}.` };
  }
  if (type === PAWN && !target && geo.every((o) => fileOf(o.sq) !== fileOf(to)))
    return { reason: 'nothing-to-capture', piece: type, message: `Illegal: there is nothing on ${sqName(to)} for a pawn to capture.` };
  return { reason: 'blocked', piece: type, message: `Illegal: the way to ${sqName(to)} is blocked.` };
}

/** Typed SAN / UCI like "Nf3", "nf3", "e2e4", "O-O". */
function parseTypedNotation(pos: Position, text: string): Move | null {
  const t = text.trim();
  if (!/^[a-hNBRQKnrqkO0x1-8=+#\-]{2,8}$/.test(t)) return null;
  const direct = pos.moveFromText(t);
  if (direct) return direct;
  if (/^[nrqk]/.test(t)) return pos.moveFromText(t[0].toUpperCase() + t.slice(1));
  if (/^b[a-h]?x?[a-h][1-8]/.test(t)) return pos.moveFromText('B' + t.slice(1));
  return null;
}

export function parseMove(pos: Position, text: string): MoveParse {
  const legal = pos.legalMoves();
  const typed = parseTypedNotation(pos, text);
  if (typed) return { type: 'move', move: typed };
  const intent = parseMoveIntent(text);
  if (!intent) return { type: 'none' };
  const c = candidates(legal, intent, pos);
  if (c.length === 1) return { type: 'move', move: c[0] };
  if (c.length > 1) {
    const froms = [...new Set(c.map((m) => sqName(m.from)))];
    if (intent.castle === 'any') return { type: 'ambiguous', moves: c, message: 'Castle king side or queen side?' };
    const name = pieceWord(pieceType(c[0].piece));
    return { type: 'ambiguous', moves: c, message: `Which ${name}? Two can go to ${sqName(c[0].to)}. Say for example "${name} ${froms[0]} to ${sqName(c[0].to)}".` };
  }
  // No piece named and no pawn fits: maybe they forgot to name the piece.
  if (intent.piece === undefined && intent.from === undefined && !intent.castle && intent.to !== undefined) {
    const anyPiece = legal.filter((m) => m.to === intent.to && (intent.fromFile === undefined || fileOf(m.from) === intent.fromFile));
    if (anyPiece.length && !pos.pieces(pos.turn).some((p) => pieceType(p.piece) === PAWN && geometricReach(PAWN, pos.turn, p.sq, intent.to!))) {
      return { type: 'ambiguous', moves: anyPiece, message: `Which piece goes to ${sqName(intent.to)}? Name the piece, for example "knight ${sqName(intent.to)}".` };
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
  color?: 'mine' | 'theirs' | Color;
  square?: number;
}

const has = (n: string, re: RegExp): boolean => re.test(n);

export function parseCommand(text: string): Command | null {
  const n = normalize(text);
  if (!n) return null;
  if (has(n, /^(pause|hold on|wait|one moment|just a moment|give me a (second|minute))( please)?$/)) return { cmd: 'pause' };
  if (has(n, /^(resume|unpause|i'm back|im back|i am back|carry on|let's continue|lets continue)( please)?$/)) return { cmd: 'resume' };
  if (has(n, /^(speak |talk |go )?(slower|more slowly|slow down)( please)?$/)) return { cmd: 'slower' };
  if (has(n, /^(speak |talk |go )?(faster|quicker|more quickly|speed up)( please)?$/)) return { cmd: 'faster' };
  if (has(n, /^(the )?(last|recent|previous) (two |few |2 )?moves( please)?$/)) return { cmd: 'lastmoves' };
  if (parseSquares(n).length === 0 && has(n, /\b(repeat|again|pardon|what did you say|what was (that|the move)|last move)\b/)) return { cmd: 'repeat' };
  if (has(n, /^(read |list |say )?(the )?(moves|move list|game|game score|score sheet|notation)( please)?$/) || has(n, /^(read|list) (all )?(the )?moves/)) return { cmd: 'moves' };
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
  if (has(n, /^(read |say |tell me )?(the )?(position|board|whole board|all pieces|pieces)( please)?$/) || has(n, /\bread (the )?(position|board)\b/)) return { cmd: 'position' };
  if (has(n, /^(my|our) pieces$|^(read |list )?(my|white) pieces$|^(read |list )?white$/)) return { cmd: 'mypieces' };
  if (has(n, /^(their|his|opponent|opponents|black)( pieces)?$|^(read |list )?(their|black|opponents) pieces$/)) return { cmd: 'theirpieces' };
  if (has(n, /^(undo|take ?back|takeback|cancel|wrong move|that's wrong|thats wrong|that was wrong|not that|no undo|misheard)( (please|that|it|the move))?$/)) return { cmd: 'undo' };
  if (has(n, /^(i )?resign$|^i give up the game$/)) return { cmd: 'resign' };
  if (has(n, /^(offer (a )?)?draw( offer)?$|^(i )?offer a draw$/)) return { cmd: 'draw' };
  if (has(n, /^(help|commands|what can i say|options)$/)) return { cmd: 'help' };
  if (has(n, /^(hint|give me a hint|clue|a hint)( please)?$/)) return { cmd: 'hint' };
  if (has(n, /^(solution|show (me )?(the )?(solution|answer)|give up|i give up|i don't know|i dont know|tell me|answer)( please)?$/)) return { cmd: 'solution' };
  if (has(n, /^(next|continue|go on|next (one|puzzle|question|round)|go|ok next|okay next|move on)( please)?$/)) return { cmd: 'next' };
  if (has(n, /^(peek|show (me )?(the )?board|let me see|look)$/)) return { cmd: 'peek' };
  if (has(n, /^(stop|exit|quit|end( session)?|finish|stop session)$/)) return { cmd: 'exit' };
  if (has(n, /^(status|which board|what board|score|material|count material|what move( is it)?)$/)) return { cmd: 'status' };
  if (has(n, /^(yes|yeah|yep|yup|yes please|correct|right|true|affirmative|sure|ok|okay|confirm|confirmed)$/)) return { cmd: 'yes' };
  if (has(n, /^(no|nope|nah|false|negative|wrong|incorrect|not)$/)) return { cmd: 'no' };
  return null;
}

// ---------- answers ----------

export function parseYesNo(text: string): boolean | null {
  const n = normalize(text);
  if (/\b(yes|yeah|yep|yup|correct|true|affirmative|sure|it is|they are|check)\b/.test(n) && !/\b(not|no check|isn't|is not|aren't)\b/.test(n)) return true;
  if (/\b(no|nope|nah|false|negative|not|isn't|aren't)\b/.test(n)) return false;
  return null;
}

export function parseColorAnswer(text: string): 'light' | 'dark' | null {
  const n = normalize(text);
  if (/\b(light|lite|white|bright|like|lights)\b/.test(n)) return 'light';
  if (/\b(dark|black|darc|duck|doc|dock|bark|dog)\b/.test(n)) return 'dark';
  return null;
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  none: 0,
  nothing: 0,
  one: 1,
  won: 1,
  two: 2,
  to: 2,
  too: 2,
  three: 3,
  tree: 3,
  free: 3,
  four: 4,
  for: 4,
  fore: 4,
  five: 5,
  six: 6,
  sex: 6,
  seven: 7,
  eight: 8,
  ate: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

export function parseNumber(text: string): number | null {
  const n = normalize(text);
  const d = n.match(/\b(\d{1,2})\b/);
  if (d) return Number(d[1]);
  for (const w of n.split(' ')) if (w in NUMBER_WORDS) return NUMBER_WORDS[w];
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
