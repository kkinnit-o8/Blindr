import { describe, expect, it } from 'vitest';
import { Position, START_FEN, moveToUci } from '../src/chess/board.ts';
import { parseCommand, parseMove, parseMoveAlternatives, parseNumber, parsePieceAnswer, parseSquare, parseYesNo, parseColorAnswer } from '../src/voice/parse.ts';

const uci = (fen: string, text: string): string => {
  const r = parseMove(Position.fromFEN(fen), text);
  return r.type === 'move' ? moveToUci(r.move) : r.type;
};

const ITALIAN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';
const CASTLE_BOTH = 'r3k2r/pppqbppp/2npbn2/4p3/4P3/2NPBN2/PPPQBPPP/R3K2R w KQkq - 0 1';

describe('move parsing', () => {
  it('handles plain spoken moves', () => {
    expect(uci(START_FEN, 'e4')).toBe('e2e4');
    expect(uci(START_FEN, 'E4')).toBe('e2e4');
    expect(uci(START_FEN, 'e 4')).toBe('e2e4');
    expect(uci(START_FEN, 'e for')).toBe('e2e4');
    expect(uci(START_FEN, 'pawn to e4')).toBe('e2e4');
    expect(uci(START_FEN, 'knight f3')).toBe('g1f3');
    expect(uci(START_FEN, 'night to f3')).toBe('g1f3');
    expect(uci(START_FEN, 'Knight F 3')).toBe('g1f3');
    expect(uci(START_FEN, 'horse to c three')).toBe('b1c3');
    expect(uci(START_FEN, 'see for')).toBe('c2c4');
    expect(uci(START_FEN, 'before')).toBe('b2b4');
    expect(uci(START_FEN, 'echo four')).toBe('e2e4');
    expect(uci(START_FEN, 'Nf3')).toBe('g1f3');
    expect(uci(START_FEN, 'nf3')).toBe('g1f3');
    expect(uci(START_FEN, 'g1f3')).toBe('g1f3');
    expect(uci(START_FEN, 'knight g1 to f3')).toBe('g1f3');
  });
  it('handles captures and disambiguation', () => {
    const fen = 'rnbqkbnr/ppp1pppp/8/3p4/2P1P3/8/PP1P1PPP/RNBQKBNR w KQkq - 0 2';
    expect(uci(fen, 'e takes d5')).toBe('e4d5');
    expect(uci(fen, 'c takes d5')).toBe('c4d5');
    expect(uci(fen, 'pawn takes d5')).toBe('ambiguous');
    expect(uci(fen, 'exd5')).toBe('e4d5');
    const two = '4k3/8/8/8/8/8/8/R3K2R w - - 0 1';
    expect(uci(two, 'rook d1')).toBe('a1d1');
    expect(uci(two, 'rook f1')).toBe('h1f1');
    const rr = '4k3/8/8/8/8/8/K7/R6R w - - 0 1';
    expect(uci(rr, 'rook d1')).toBe('ambiguous');
    expect(uci(rr, 'rook a d1')).toBe('a1d1');
    expect(uci(rr, 'rook h to d1')).toBe('h1d1');
    expect(uci(rr, 'rook h to d 1')).toBe('h1d1');
    expect(uci(rr, 'Rhd1')).toBe('h1d1');
    expect(uci(START_FEN, 'e to e4')).toBe('e2e4');
  });
  it('handles castling', () => {
    expect(uci(CASTLE_BOTH, 'castles kingside')).toBe('e1g1');
    expect(uci(CASTLE_BOTH, 'castle king side')).toBe('e1g1');
    expect(uci(CASTLE_BOTH, 'short castle')).toBe('e1g1');
    expect(uci(CASTLE_BOTH, 'castles long')).toBe('e1c1');
    expect(uci(CASTLE_BOTH, 'O-O-O')).toBe('e1c1');
    expect(uci(CASTLE_BOTH, 'castle')).toBe('ambiguous');
    expect(uci(ITALIAN, 'knight f6')).toBe('g8f6');
  });
  it('handles promotion', () => {
    const fen = '8/4P1k1/8/8/8/8/6K1/8 w - - 0 1';
    expect(uci(fen, 'e8')).toBe('e7e8q');
    expect(uci(fen, 'e8 queen')).toBe('e7e8q');
    expect(uci(fen, 'e8 promote to knight')).toBe('e7e8n');
  });
  it('explains illegal moves', () => {
    const p = Position.fromFEN(START_FEN);
    const r1 = parseMove(p, 'bishop c4');
    expect(r1.type === 'illegal' && r1.reason).toBe('blocked');
    const r2 = parseMove(p, 'knight e5');
    expect(r2.type === 'illegal' && r2.reason).toBe('geometry');
    const r3 = parseMove(Position.fromFEN('4k3/8/8/8/8/8/8/4K3 w - - 0 1'), 'queen d4');
    expect(r3.type === 'illegal' && r3.reason).toBe('no-such-piece');
    const pinned = Position.fromFEN('4k3/4r3/8/8/8/8/4N3/4K3 w - - 0 1');
    const r4 = parseMove(pinned, 'knight c3');
    expect(r4.type === 'illegal' && r4.reason).toBe('pinned');
    const r5 = parseMove(p, 'knight d2');
    expect(r5.type === 'illegal' && r5.reason).toBe('own-piece-on-target');
  });
  it('asks for a piece when none was named', () => {
    const r = parseMove(Position.fromFEN(START_FEN), 'f3 knight'.replace(' knight', ''));
    expect(r.type).toBe('move'); // f3 is a legal pawn move
    const r2 = parseMove(Position.fromFEN(START_FEN), 'a3'.replace('a3', 'h3'));
    expect(r2.type).toBe('move');
    const p = Position.fromFEN('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1');
    expect(parseMove(p, 'c3').type).toBe('ambiguous');
  });
  it('prefers the first alternative that parses', () => {
    const p = Position.fromFEN(START_FEN);
    const r = parseMoveAlternatives(p, ['hello there', 'knight f3']);
    expect(r.type === 'move' && moveToUci(r.move)).toBe('g1f3');
  });
});

describe('commands and answers', () => {
  it('parses commands', () => {
    expect(parseCommand('repeat')?.cmd).toBe('repeat');
    expect(parseCommand('can you repeat that')?.cmd).toBe('repeat');
    expect(parseCommand("what's on e4")).toEqual({ cmd: 'whatson', square: 52 - 52 + 0x34 });
    expect(parseCommand('where is my queen')).toMatchObject({ cmd: 'whereis', piece: 5, color: 'mine' });
    expect(parseCommand("where's the black knight")).toMatchObject({ cmd: 'whereis', piece: 2, color: 1 });
    expect(parseCommand('read the moves')?.cmd).toBe('moves');
    expect(parseCommand('move list')?.cmd).toBe('moves');
    expect(parseCommand('take back')?.cmd).toBe('undo');
    expect(parseCommand('I resign')?.cmd).toBe('resign');
    expect(parseCommand('knight f3')).toBeNull();
    expect(parseCommand('e4')).toBeNull();
  });
  it('parses answers', () => {
    expect(parseYesNo('yes')).toBe(true);
    expect(parseYesNo('no it is not')).toBe(false);
    expect(parseYesNo('yeah')).toBe(true);
    expect(parseColorAnswer('dark')).toBe('dark');
    expect(parseColorAnswer('light square')).toBe('light');
    expect(parseNumber('three')).toBe(3);
    expect(parseNumber('2')).toBe(2);
    expect(parseNumber('for')).toBe(4);
    expect(parseSquare('f five')).toBe(0x45);
    expect(parsePieceAnswer('white knight')).toEqual({ kind: 'piece', type: 2, color: 0 });
    expect(parsePieceAnswer('nothing')).toEqual({ kind: 'empty' });
  });
});
