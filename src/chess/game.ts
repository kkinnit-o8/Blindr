// A game: position + history + end-of-game detection.
import { Position, START_FEN, WHITE, moveToUci } from './board.ts';
import type { Color, Move } from './board.ts';

export interface PlayedMove {
  move: Move;
  san: string;
  uci: string;
  color: Color;
  fenBefore: string;
}

export type ResultReason = 'checkmate' | 'stalemate' | 'repetition' | 'fifty-move' | 'insufficient' | 'resign' | 'agreement';

export interface GameResult {
  winner: Color | null;
  reason: ResultReason;
}

export class Game {
  pos: Position;
  startFen: string;
  history: PlayedMove[] = [];
  keys: string[] = [];
  result: GameResult | null = null;

  constructor(fen: string = START_FEN) {
    this.startFen = fen;
    this.pos = Position.fromFEN(fen);
    this.keys.push(this.pos.key());
  }

  static fromSans(sans: string[], fen: string = START_FEN): Game {
    const g = new Game(fen);
    for (const s of sans) {
      const m = g.pos.moveFromText(s);
      if (!m) throw new Error(`Illegal move in sequence: ${s}`);
      g.play(m);
    }
    return g;
  }

  get turn(): Color {
    return this.pos.turn;
  }

  get ply(): number {
    return this.history.length;
  }

  legal(): Move[] {
    return this.pos.legalMoves();
  }

  play(m: Move): PlayedMove {
    const legal = this.pos.legalMoves();
    const pm: PlayedMove = { move: m, san: this.pos.san(m, legal), uci: moveToUci(m), color: this.pos.turn, fenBefore: this.pos.toFEN() };
    this.pos.makeMove(m);
    this.history.push(pm);
    this.keys.push(this.pos.key());
    this.result = this.checkEnd();
    return pm;
  }

  undo(): PlayedMove | undefined {
    const pm = this.history.pop();
    if (!pm) return undefined;
    this.pos.unmakeMove();
    this.keys.pop();
    this.result = null;
    return pm;
  }

  sans(): string[] {
    return this.history.map((h) => h.san);
  }

  lastMove(): PlayedMove | undefined {
    return this.history[this.history.length - 1];
  }

  checkEnd(): GameResult | null {
    const pos = this.pos;
    if (!pos.hasLegalMove()) {
      if (pos.inCheck()) return { winner: (pos.turn ^ 1) as Color, reason: 'checkmate' };
      return { winner: null, reason: 'stalemate' };
    }
    if (pos.isInsufficientMaterial()) return { winner: null, reason: 'insufficient' };
    if (pos.halfmove >= 100) return { winner: null, reason: 'fifty-move' };
    const k = this.keys[this.keys.length - 1];
    let reps = 0;
    for (const x of this.keys) if (x === k) reps++;
    if (reps >= 3) return { winner: null, reason: 'repetition' };
    return null;
  }

  /** PGN-ish move text: "1. e4 e5 2. Nf3". */
  moveText(): string {
    const parts: string[] = [];
    const startBlack = Position.fromFEN(this.startFen).turn !== WHITE;
    let moveNo = Position.fromFEN(this.startFen).fullmove;
    this.history.forEach((h, i) => {
      if (h.color === WHITE) parts.push(`${moveNo}. ${h.san}`);
      else {
        if (i === 0 && startBlack) parts.push(`${moveNo}... ${h.san}`);
        else parts.push(h.san);
        moveNo++;
      }
    });
    return parts.join(' ');
  }
}
