// Small opening book of common club/beginner lines, so bot games feel natural and varied.
import { Position, START_FEN } from './board.ts';

const LINES = [
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6 O-O O-O',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Be7 O-O O-O',
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5',
  'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 d4 Nd6',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4',
  'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O',
  'e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7',
  'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5',
  'e4 e5 Nc3 Nf6 Bc4 Nc6 d3 Bc5 Nf3 d6',
  'e4 e5 Bc4 Nf6 d3 c6 Nf3 d5',
  'e4 e5 Qh5 Nc6 Bc4 g6 Qf3 Nf6 Ne2 Bg7',
  'e4 e5 f4 exf4 Nf3 g5 h4 g4',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be2 e5',
  'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 Nc3 Bg7',
  'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6',
  'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7',
  'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6',
  'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 Bf5',
  'e4 Nf6 e5 Nd5 d4 d6 Nf3 Bg4',
  'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O',
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5',
  'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5',
  'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5',
  'd4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7',
  'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6 Nd2 e6',
  'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5 b3 Nc6',
  'd4 f5 g3 Nf6 Bg2 e6 Nf3 Be7',
  'c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5 Bg2 Nb6',
  'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7',
  'Nf3 d5 g3 Nf6 Bg2 c6 O-O Bg4',
  'Nf3 Nf6 c4 g6 Nc3 Bg7 e4 d6',
  'e4 e5 Nf3 Nc6 Bc4 Be7 d4 d6 d5 Nb8',
  'e4 e5 d4 exd4 Qxd4 Nc6 Qe3 Nf6',
  'e4 g6 d4 Bg7 Nc3 d6 Be3 a6',
];

let BOOK: Map<string, string[]> | null = null;

function build(): Map<string, string[]> {
  const book = new Map<string, string[]>();
  for (const line of LINES) {
    const pos = Position.fromFEN(START_FEN);
    for (const san of line.split(' ')) {
      const m = pos.moveFromText(san);
      if (!m) throw new Error(`Book line broken at ${san}: ${line}`);
      const k = pos.key();
      const list = book.get(k) ?? [];
      list.push(san); // duplicates weight popular moves
      book.set(k, list);
      pos.makeMove(m);
    }
  }
  return book;
}

/** Candidate book moves (SAN, with repeats as weights) for a position. */
export function bookMoves(pos: Position): string[] {
  if (!BOOK) BOOK = build();
  return BOOK.get(pos.key()) ?? [];
}

export const BOOK_LINES = LINES;
