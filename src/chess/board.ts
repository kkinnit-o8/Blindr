// Chess rules: 0x88 board, legal move generation, make/unmake, FEN, SAN.

export type Color = 0 | 1;
export const WHITE: Color = 0;
export const BLACK: Color = 1;

export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

export const FLAG_EP = 1;
export const FLAG_CASTLE = 2;
export const FLAG_DOUBLE = 4;

export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface Move {
  from: number;
  to: number;
  piece: number; // moving piece code
  captured: number; // captured piece code, 0 if none
  promo: number; // promotion piece type, 0 if none
  flags: number;
}

interface Undo {
  move: Move;
  castling: number;
  ep: number;
  halfmove: number;
}

/** Piece code = type | (color << 3). 0 is empty. */
export const makePiece = (type: number, color: Color): number => type | (color << 3);
export const pieceType = (p: number): number => p & 7;
export const pieceColor = (p: number): Color => (p >> 3) as Color;

export const fileOf = (sq: number): number => sq & 7;
export const rankOf = (sq: number): number => sq >> 4;
export const sq0x88 = (file: number, rank: number): number => rank * 16 + file;
export const onBoard = (sq: number): boolean => (sq & 0x88) === 0;

export const FILES = 'abcdefgh';
export const sqName = (sq: number): string => FILES[fileOf(sq)] + (rankOf(sq) + 1);
export function parseSq(name: string): number {
  if (name.length !== 2) return -1;
  const f = FILES.indexOf(name[0]);
  const r = name.charCodeAt(1) - 49;
  if (f < 0 || r < 0 || r > 7) return -1;
  return sq0x88(f, r);
}

/** All 64 squares in 0x88 indexing, a1..h8. */
export const ALL_SQUARES: number[] = [];
for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) ALL_SQUARES.push(sq0x88(f, r));

export const KNIGHT_OFFSETS = [33, 31, 18, 14, -33, -31, -18, -14];
export const BISHOP_OFFSETS = [15, 17, -15, -17];
export const ROOK_OFFSETS = [16, -16, 1, -1];
export const KING_OFFSETS = [16, -16, 1, -1, 15, 17, -15, -17];

const PIECE_CHARS = ' pnbrqk';
export const PIECE_LETTER = ['', '', 'N', 'B', 'R', 'Q', 'K'];
export const PIECE_NAMES = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];
export const PIECE_VALUES = [0, 100, 320, 330, 500, 900, 0];

// Castling-rights mask per square: rights &= mask[from] & mask[to]
const CASTLE_MASK = new Uint8Array(128).fill(15);
CASTLE_MASK[0] = 15 & ~CASTLE_WQ;
CASTLE_MASK[7] = 15 & ~CASTLE_WK;
CASTLE_MASK[4] = 15 & ~(CASTLE_WK | CASTLE_WQ);
CASTLE_MASK[112] = 15 & ~CASTLE_BQ;
CASTLE_MASK[119] = 15 & ~CASTLE_BK;
CASTLE_MASK[116] = 15 & ~(CASTLE_BK | CASTLE_BQ);

export class Position {
  board = new Int8Array(128);
  turn: Color = WHITE;
  castling = 0;
  ep = -1;
  halfmove = 0;
  fullmove = 1;
  kings: [number, number] = [-1, -1];
  private stack: Undo[] = [];

  static fromFEN(fen: string): Position {
    const p = new Position();
    p.loadFEN(fen);
    return p;
  }

  static start(): Position {
    return Position.fromFEN(START_FEN);
  }

  loadFEN(fen: string): void {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 2) throw new Error('Bad FEN: ' + fen);
    this.board.fill(0);
    this.kings = [-1, -1];
    this.stack = [];
    const rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('Bad FEN rows: ' + fen);
    for (let i = 0; i < 8; i++) {
      const rank = 7 - i;
      let file = 0;
      for (const ch of rows[i]) {
        if (ch >= '1' && ch <= '8') {
          file += Number(ch);
        } else {
          const lower = ch.toLowerCase();
          const type = PIECE_CHARS.indexOf(lower);
          if (type <= 0 || file > 7) throw new Error('Bad FEN piece: ' + fen);
          const color: Color = ch === lower ? BLACK : WHITE;
          const sq = sq0x88(file, rank);
          this.board[sq] = makePiece(type, color);
          if (type === KING) this.kings[color] = sq;
          file++;
        }
      }
    }
    this.turn = parts[1] === 'b' ? BLACK : WHITE;
    this.castling = 0;
    const c = parts[2] ?? '-';
    if (c.includes('K')) this.castling |= CASTLE_WK;
    if (c.includes('Q')) this.castling |= CASTLE_WQ;
    if (c.includes('k')) this.castling |= CASTLE_BK;
    if (c.includes('q')) this.castling |= CASTLE_BQ;
    // Drop castling rights that are impossible for the placement.
    if (this.board[4] !== makePiece(KING, WHITE)) this.castling &= ~(CASTLE_WK | CASTLE_WQ);
    if (this.board[7] !== makePiece(ROOK, WHITE)) this.castling &= ~CASTLE_WK;
    if (this.board[0] !== makePiece(ROOK, WHITE)) this.castling &= ~CASTLE_WQ;
    if (this.board[116] !== makePiece(KING, BLACK)) this.castling &= ~(CASTLE_BK | CASTLE_BQ);
    if (this.board[119] !== makePiece(ROOK, BLACK)) this.castling &= ~CASTLE_BK;
    if (this.board[112] !== makePiece(ROOK, BLACK)) this.castling &= ~CASTLE_BQ;
    const ep = parts[3] ?? '-';
    this.ep = ep === '-' ? -1 : parseSq(ep);
    this.halfmove = Number(parts[4] ?? 0) || 0;
    this.fullmove = Number(parts[5] ?? 1) || 1;
  }

  toFEN(): string {
    let s = '';
    for (let rank = 7; rank >= 0; rank--) {
      let empty = 0;
      for (let file = 0; file < 8; file++) {
        const p = this.board[sq0x88(file, rank)];
        if (!p) {
          empty++;
          continue;
        }
        if (empty) {
          s += empty;
          empty = 0;
        }
        const ch = PIECE_CHARS[pieceType(p)];
        s += pieceColor(p) === WHITE ? ch.toUpperCase() : ch;
      }
      if (empty) s += empty;
      if (rank > 0) s += '/';
    }
    let c = '';
    if (this.castling & CASTLE_WK) c += 'K';
    if (this.castling & CASTLE_WQ) c += 'Q';
    if (this.castling & CASTLE_BK) c += 'k';
    if (this.castling & CASTLE_BQ) c += 'q';
    return `${s} ${this.turn === WHITE ? 'w' : 'b'} ${c || '-'} ${this.ep >= 0 ? sqName(this.ep) : '-'} ${this.halfmove} ${this.fullmove}`;
  }

  /** Key identifying the position for repetition purposes. */
  key(): string {
    const f = this.toFEN().split(' ');
    // Only count en passant if a capture is actually possible.
    let ep = '-';
    if (this.ep >= 0) {
      const dir = this.turn === WHITE ? -16 : 16;
      const pawn = makePiece(PAWN, this.turn);
      for (const d of [-1, 1]) {
        const s = this.ep + dir + d;
        if (onBoard(s) && this.board[s] === pawn) ep = f[3];
      }
    }
    return `${f[0]} ${f[1]} ${f[2]} ${ep}`;
  }

  clone(): Position {
    const p = new Position();
    p.board.set(this.board);
    p.turn = this.turn;
    p.castling = this.castling;
    p.ep = this.ep;
    p.halfmove = this.halfmove;
    p.fullmove = this.fullmove;
    p.kings = [this.kings[0], this.kings[1]];
    return p;
  }

  isAttacked(sq: number, by: Color): boolean {
    const b = this.board;
    // Pawns
    if (by === WHITE) {
      let s = sq - 15;
      if (onBoard(s) && b[s] === makePiece(PAWN, WHITE)) return true;
      s = sq - 17;
      if (onBoard(s) && b[s] === makePiece(PAWN, WHITE)) return true;
    } else {
      let s = sq + 15;
      if (onBoard(s) && b[s] === makePiece(PAWN, BLACK)) return true;
      s = sq + 17;
      if (onBoard(s) && b[s] === makePiece(PAWN, BLACK)) return true;
    }
    const n = makePiece(KNIGHT, by);
    for (const o of KNIGHT_OFFSETS) {
      const s = sq + o;
      if (onBoard(s) && b[s] === n) return true;
    }
    const k = makePiece(KING, by);
    for (const o of KING_OFFSETS) {
      const s = sq + o;
      if (onBoard(s) && b[s] === k) return true;
    }
    const bq = makePiece(BISHOP, by);
    const rq = makePiece(ROOK, by);
    const q = makePiece(QUEEN, by);
    for (const o of BISHOP_OFFSETS) {
      let s = sq + o;
      while (onBoard(s)) {
        const p = b[s];
        if (p) {
          if (p === bq || p === q) return true;
          break;
        }
        s += o;
      }
    }
    for (const o of ROOK_OFFSETS) {
      let s = sq + o;
      while (onBoard(s)) {
        const p = b[s];
        if (p) {
          if (p === rq || p === q) return true;
          break;
        }
        s += o;
      }
    }
    return false;
  }

  /** Squares of pieces of color `by` that attack `sq`. */
  attackersOf(sq: number, by: Color): number[] {
    const out: number[] = [];
    const b = this.board;
    const pawnSrc = by === WHITE ? [sq - 15, sq - 17] : [sq + 15, sq + 17];
    for (const s of pawnSrc) if (onBoard(s) && b[s] === makePiece(PAWN, by)) out.push(s);
    for (const o of KNIGHT_OFFSETS) {
      const s = sq + o;
      if (onBoard(s) && b[s] === makePiece(KNIGHT, by)) out.push(s);
    }
    for (const o of KING_OFFSETS) {
      const s = sq + o;
      if (onBoard(s) && b[s] === makePiece(KING, by)) out.push(s);
    }
    for (const [offs, t] of [
      [BISHOP_OFFSETS, BISHOP],
      [ROOK_OFFSETS, ROOK],
    ] as const) {
      for (const o of offs) {
        let s = sq + o;
        while (onBoard(s)) {
          const p = b[s];
          if (p) {
            if (pieceColor(p) === by && (pieceType(p) === t || pieceType(p) === QUEEN)) out.push(s);
            break;
          }
          s += o;
        }
      }
    }
    return out;
  }

  inCheck(color: Color = this.turn): boolean {
    const k = this.kings[color];
    return k >= 0 && this.isAttacked(k, (color ^ 1) as Color);
  }

  /** Pseudo-legal moves (may leave own king in check). Castling is fully checked. */
  generatePseudo(capturesOnly = false): Move[] {
    const moves: Move[] = [];
    const b = this.board;
    const us = this.turn;
    const them = (us ^ 1) as Color;
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) {
        sq += 7;
        continue;
      }
      const p = b[sq];
      if (!p || pieceColor(p) !== us) continue;
      const t = pieceType(p);
      if (t === PAWN) {
        const dir = us === WHITE ? 16 : -16;
        const startRank = us === WHITE ? 1 : 6;
        const promoRank = us === WHITE ? 7 : 0;
        const one = sq + dir;
        if (onBoard(one) && !b[one]) {
          if (rankOf(one) === promoRank) {
            for (const pr of [QUEEN, ROOK, BISHOP, KNIGHT]) moves.push({ from: sq, to: one, piece: p, captured: 0, promo: pr, flags: 0 });
          } else if (!capturesOnly) {
            moves.push({ from: sq, to: one, piece: p, captured: 0, promo: 0, flags: 0 });
            const two = one + dir;
            if (rankOf(sq) === startRank && !b[two]) moves.push({ from: sq, to: two, piece: p, captured: 0, promo: 0, flags: FLAG_DOUBLE });
          }
        }
        for (const side of [dir - 1, dir + 1]) {
          const to = sq + side;
          if (!onBoard(to)) continue;
          const c = b[to];
          if (c && pieceColor(c) === them) {
            if (rankOf(to) === promoRank) {
              for (const pr of [QUEEN, ROOK, BISHOP, KNIGHT]) moves.push({ from: sq, to, piece: p, captured: c, promo: pr, flags: 0 });
            } else {
              moves.push({ from: sq, to, piece: p, captured: c, promo: 0, flags: 0 });
            }
          } else if (to === this.ep) {
            moves.push({ from: sq, to, piece: p, captured: makePiece(PAWN, them), promo: 0, flags: FLAG_EP });
          }
        }
        continue;
      }
      if (t === KNIGHT || t === KING) {
        const offs = t === KNIGHT ? KNIGHT_OFFSETS : KING_OFFSETS;
        for (const o of offs) {
          const to = sq + o;
          if (!onBoard(to)) continue;
          const c = b[to];
          if (c) {
            if (pieceColor(c) === them) moves.push({ from: sq, to, piece: p, captured: c, promo: 0, flags: 0 });
          } else if (!capturesOnly) {
            moves.push({ from: sq, to, piece: p, captured: 0, promo: 0, flags: 0 });
          }
        }
        if (t === KING && !capturesOnly) this.genCastles(sq, moves);
        continue;
      }
      const offs = t === BISHOP ? BISHOP_OFFSETS : t === ROOK ? ROOK_OFFSETS : KING_OFFSETS;
      for (const o of offs) {
        let to = sq + o;
        while (onBoard(to)) {
          const c = b[to];
          if (c) {
            if (pieceColor(c) === them) moves.push({ from: sq, to, piece: p, captured: c, promo: 0, flags: 0 });
            break;
          }
          if (!capturesOnly) moves.push({ from: sq, to, piece: p, captured: 0, promo: 0, flags: 0 });
          to += o;
        }
      }
    }
    return moves;
  }

  private genCastles(sq: number, moves: Move[]): void {
    const us = this.turn;
    const them = (us ^ 1) as Color;
    const b = this.board;
    const king = makePiece(KING, us);
    if (us === WHITE && sq === 4) {
      if (this.castling & CASTLE_WK && !b[5] && !b[6] && b[7] === makePiece(ROOK, WHITE)) {
        if (!this.isAttacked(4, them) && !this.isAttacked(5, them) && !this.isAttacked(6, them))
          moves.push({ from: 4, to: 6, piece: king, captured: 0, promo: 0, flags: FLAG_CASTLE });
      }
      if (this.castling & CASTLE_WQ && !b[3] && !b[2] && !b[1] && b[0] === makePiece(ROOK, WHITE)) {
        if (!this.isAttacked(4, them) && !this.isAttacked(3, them) && !this.isAttacked(2, them))
          moves.push({ from: 4, to: 2, piece: king, captured: 0, promo: 0, flags: FLAG_CASTLE });
      }
    } else if (us === BLACK && sq === 116) {
      if (this.castling & CASTLE_BK && !b[117] && !b[118] && b[119] === makePiece(ROOK, BLACK)) {
        if (!this.isAttacked(116, them) && !this.isAttacked(117, them) && !this.isAttacked(118, them))
          moves.push({ from: 116, to: 118, piece: king, captured: 0, promo: 0, flags: FLAG_CASTLE });
      }
      if (this.castling & CASTLE_BQ && !b[115] && !b[114] && !b[113] && b[112] === makePiece(ROOK, BLACK)) {
        if (!this.isAttacked(116, them) && !this.isAttacked(115, them) && !this.isAttacked(114, them))
          moves.push({ from: 116, to: 114, piece: king, captured: 0, promo: 0, flags: FLAG_CASTLE });
      }
    }
  }

  makeMove(m: Move): void {
    const b = this.board;
    const us = this.turn;
    this.stack.push({ move: m, castling: this.castling, ep: this.ep, halfmove: this.halfmove });
    b[m.from] = 0;
    b[m.to] = m.promo ? makePiece(m.promo, us) : m.piece;
    if (m.flags & FLAG_EP) {
      b[us === WHITE ? m.to - 16 : m.to + 16] = 0;
    } else if (m.flags & FLAG_CASTLE) {
      if (m.to === 6) {
        b[5] = b[7];
        b[7] = 0;
      } else if (m.to === 2) {
        b[3] = b[0];
        b[0] = 0;
      } else if (m.to === 118) {
        b[117] = b[119];
        b[119] = 0;
      } else if (m.to === 114) {
        b[115] = b[112];
        b[112] = 0;
      }
    }
    if (pieceType(m.piece) === KING) this.kings[us] = m.to;
    this.castling &= CASTLE_MASK[m.from] & CASTLE_MASK[m.to];
    this.ep = m.flags & FLAG_DOUBLE ? (m.from + m.to) >> 1 : -1;
    this.halfmove = pieceType(m.piece) === PAWN || m.captured ? 0 : this.halfmove + 1;
    if (us === BLACK) this.fullmove++;
    this.turn = (us ^ 1) as Color;
  }

  unmakeMove(): void {
    const u = this.stack.pop();
    if (!u) throw new Error('Nothing to unmake');
    const m = u.move;
    const b = this.board;
    this.turn = (this.turn ^ 1) as Color;
    const us = this.turn;
    if (us === BLACK) this.fullmove--;
    this.castling = u.castling;
    this.ep = u.ep;
    this.halfmove = u.halfmove;
    b[m.from] = m.piece;
    if (m.flags & FLAG_EP) {
      b[m.to] = 0;
      b[us === WHITE ? m.to - 16 : m.to + 16] = m.captured;
    } else {
      b[m.to] = m.captured;
    }
    if (m.flags & FLAG_CASTLE) {
      if (m.to === 6) {
        b[7] = b[5];
        b[5] = 0;
      } else if (m.to === 2) {
        b[0] = b[3];
        b[3] = 0;
      } else if (m.to === 118) {
        b[119] = b[117];
        b[117] = 0;
      } else if (m.to === 114) {
        b[112] = b[115];
        b[115] = 0;
      }
    }
    if (pieceType(m.piece) === KING) this.kings[us] = m.from;
  }

  /** Make a move only if it does not leave the mover in check. Returns success. */
  tryMove(m: Move): boolean {
    const us = this.turn;
    this.makeMove(m);
    if (this.inCheck(us)) {
      this.unmakeMove();
      return false;
    }
    return true;
  }

  legalMoves(): Move[] {
    const out: Move[] = [];
    for (const m of this.generatePseudo()) {
      if (this.tryMove(m)) {
        this.unmakeMove();
        out.push(m);
      }
    }
    return out;
  }

  hasLegalMove(): boolean {
    for (const m of this.generatePseudo()) {
      if (this.tryMove(m)) {
        this.unmakeMove();
        return true;
      }
    }
    return false;
  }

  isCheckmate(): boolean {
    return this.inCheck() && !this.hasLegalMove();
  }

  isStalemate(): boolean {
    return !this.inCheck() && !this.hasLegalMove();
  }

  isInsufficientMaterial(): boolean {
    const minors: { color: Color; type: number; sq: number }[] = [];
    for (const sq of ALL_SQUARES) {
      const p = this.board[sq];
      if (!p) continue;
      const t = pieceType(p);
      if (t === KING) continue;
      if (t === PAWN || t === ROOK || t === QUEEN) return false;
      minors.push({ color: pieceColor(p), type: t, sq });
    }
    if (minors.length <= 1) return true;
    // Only bishops, all on the same square colour.
    if (minors.every((m) => m.type === BISHOP)) {
      const c = (fileOf(minors[0].sq) + rankOf(minors[0].sq)) & 1;
      return minors.every((m) => ((fileOf(m.sq) + rankOf(m.sq)) & 1) === c);
    }
    return false;
  }

  pieces(color?: Color): { sq: number; piece: number }[] {
    const out: { sq: number; piece: number }[] = [];
    for (const sq of ALL_SQUARES) {
      const p = this.board[sq];
      if (p && (color === undefined || pieceColor(p) === color)) out.push({ sq, piece: p });
    }
    return out;
  }

  /** Material in centipawns for a color (kings excluded). */
  material(color: Color): number {
    let s = 0;
    for (const { piece } of this.pieces(color)) s += PIECE_VALUES[pieceType(piece)];
    return s;
  }

  /** SAN for a legal move in this position. */
  san(m: Move, legal?: Move[]): string {
    let s: string;
    const t = pieceType(m.piece);
    if (m.flags & FLAG_CASTLE) {
      s = fileOf(m.to) === 6 ? 'O-O' : 'O-O-O';
    } else if (t === PAWN) {
      s = m.captured ? FILES[fileOf(m.from)] + 'x' + sqName(m.to) : sqName(m.to);
      if (m.promo) s += '=' + PIECE_LETTER[m.promo];
    } else {
      const all = legal ?? this.legalMoves();
      const others = all.filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
      let dis = '';
      if (others.length) {
        const sameFile = others.some((o) => fileOf(o.from) === fileOf(m.from));
        const sameRank = others.some((o) => rankOf(o.from) === rankOf(m.from));
        if (!sameFile) dis = FILES[fileOf(m.from)];
        else if (!sameRank) dis = String(rankOf(m.from) + 1);
        else dis = sqName(m.from);
      }
      s = PIECE_LETTER[t] + dis + (m.captured ? 'x' : '') + sqName(m.to);
    }
    this.makeMove(m);
    if (this.inCheck()) s += this.hasLegalMove() ? '+' : '#';
    this.unmakeMove();
    return s;
  }

  /** Find a legal move from SAN or UCI text. Returns null if none. */
  moveFromText(text: string): Move | null {
    const legal = this.legalMoves();
    const clean = text.trim().replace(/[+#!?]/g, '').replace(/0/g, 'O');
    const uci = clean.toLowerCase().match(/^([a-h][1-8])-?([a-h][1-8])([qrbn])?$/);
    if (uci) {
      const from = parseSq(uci[1]);
      const to = parseSq(uci[2]);
      const promo = uci[3] ? ' pnbrqk'.indexOf(uci[3]) : 0;
      const found = legal.find((m) => m.from === from && m.to === to && (m.promo === promo || (!uci[3] && m.promo === QUEEN)));
      if (found) return found;
    }
    for (const m of legal) {
      const s = this.san(m, legal).replace(/[+#]/g, '');
      if (s === clean || s.replace('=', '') === clean.replace('=', '')) return m;
    }
    return null;
  }
}

export function moveToUci(m: Move): string {
  return sqName(m.from) + sqName(m.to) + (m.promo ? ' pnbrqk'[m.promo] : '');
}

export function sameMove(a: Move, b: Move): boolean {
  return a.from === b.from && a.to === b.to && a.promo === b.promo;
}

export function perft(pos: Position, depth: number): number {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of pos.generatePseudo()) {
    if (!pos.tryMove(m)) continue;
    n += depth === 1 ? 1 : perft(pos, depth - 1);
    pos.unmakeMove();
  }
  return n;
}

export function isLightSquare(sq: number): boolean {
  return ((fileOf(sq) + rankOf(sq)) & 1) === 1;
}
