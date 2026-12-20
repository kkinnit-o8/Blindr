import { describe, expect, it } from 'vitest';
import { Position, START_FEN, moveToUci } from '../src/chess/board.ts';
import { parseCommand, parseMove, parseMoveAlternatives, parseNumber, parsePieceAnswer, parseSquare, parseSquareOrNone, parseYesNo, parseColorAnswer } from '../src/voice/parse.ts';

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

// ---------- recogniser-style transcripts ----------

const msg = (fen: string, text: string): string => {
  const r = parseMove(Position.fromFEN(fen), text);
  return r.type === 'illegal' || r.type === 'ambiguous' ? r.message : r.type;
};
const table = (fen: string, cases: Record<string, string>): void => {
  for (const [said, want] of Object.entries(cases)) expect(`${said} -> ${uci(fen, said)}`).toBe(`${said} -> ${want}`);
};

const RUY = 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1';
const PROMO = '3r2k1/4P3/8/8/8/8/6K1/8 w - - 0 1';
const TWO_ROOKS = '4k3/8/8/8/8/8/K7/R6R w - - 0 1';
const ROOKS_ON_FILE = '4k3/8/8/4R3/8/8/K7/4R3 w - - 0 1';
const KNIGHTS = '4k3/8/5n2/8/8/8/8/1n2K3 b - - 0 1';
const D4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2';

describe('how recognisers really transcribe moves', () => {
  it('copes with homophones, split and glued coordinates, NATO and filler', () => {
    table(START_FEN, {
      'night f3': 'g1f3',
      'knight to f three': 'g1f3',
      'knight f free': 'g1f3',
      'night see three': 'b1c3',
      'knight sea 3': 'b1c3',
      'e for': 'e2e4',
      'e-4': 'e2e4',
      'E4.': 'e2e4',
      'echo 4': 'e2e4',
      'delta four': 'd2d4',
      'be four': 'b2b4',
      'bee 4': 'b2b4',
      'see 4': 'c2c4',
      'dee 4': 'd2d4',
      'gee 3': 'g2g3',
      'age 3': 'h2h3',
      'aitch 4': 'h2h4',
      'each three': 'h2h3',
      'a for': 'a2a4',
      'e free': 'e2e3',
      'd tree': 'd2d3',
      'um knight f3 please': 'g1f3',
      'I play e4': 'e2e4',
      'move the knight to f3': 'g1f3',
      'my move is d4': 'd2d4',
      'e2 to e4': 'e2e4',
      'e2-e4': 'e2e4',
      'e 2 e 4': 'e2e4',
      'e two to e four': 'e2e4',
      'pawn to e4': 'e2e4',
      'Knight, f3': 'g1f3',
      'N f3': 'g1f3',
      'Ng1f3': 'g1f3',
      'play nf3': 'g1f3',
      'f3 knight': 'g1f3',
    });
  });

  it('understands captures said in different ways', () => {
    table(RUY, {
      'bishop takes c 6': 'b5c6',
      'bishop x c6': 'b5c6',
      'bishop times c6': 'b5c6',
      'bishop captures on c6': 'b5c6',
      'bishop take sea six': 'b5c6',
      'bishop takes knight': 'b5c6',
      'Bxc6': 'b5c6',
    });
    table(D4E5, {
      'd takes e5': 'd4e5',
      'd takes e': 'd4e5',
      'takes e5': 'd4e5',
      takes: 'd4e5',
      'pawn takes pawn': 'd4e5',
      'dee takes e five': 'd4e5',
      'd times e5': 'd4e5',
      'd4 takes e5': 'd4e5',
      dxe5: 'd4e5',
    });
    // "a takes" is often heard as "8 takes" or "hey takes"
    const a5b4 = 'rnbqkbnr/1pp1pppp/8/p2p4/1P6/8/P1PPPPPP/RNBQKBNR b KQkq - 0 2';
    table(a5b4, { 'a takes b four': 'a5b4', 'a takes b for': 'a5b4', '8 takes b4': 'a5b4', 'hey takes b4': 'a5b4', 'a takes b': 'a5b4' });
    table('rnbqkbnr/1ppppppp/8/pP6/8/8/P1PPPPPP/RNBQKBNR w KQkq a6 0 2', { 'b takes a6': 'b5a6', 'be takes a six en passant': 'b5a6' });
  });

  it('understands castling', () => {
    table(CASTLE_BOTH, {
      'castle king side': 'e1g1',
      'king side castle': 'e1g1',
      kingside: 'e1g1',
      'o o': 'e1g1',
      '0-0': 'e1g1',
      'castle short': 'e1g1',
      'long castle': 'e1c1',
      'castle on the queen side': 'e1c1',
      "castle queen's side": 'e1c1',
      'queen side castle': 'e1c1',
      'oh oh oh': 'e1c1',
      '0-0-0': 'e1c1',
      'king g1': 'e1g1',
    });
    expect(uci(RUY, 'castle')).toBe('e1g1'); // only one side is possible
  });

  it('understands promotions', () => {
    table(PROMO, {
      'e8 queen': 'e7e8q',
      'e eight queen': 'e7e8q',
      'e8 equals queen': 'e7e8q',
      'e8=N': 'e7e8n',
      'e8 rook': 'e7e8r',
      'e takes d8 promote to knight': 'e7d8n',
      'e takes d8 queen': 'e7d8q',
      'e takes d8': 'e7d8q',
      'pawn takes rook': 'e7d8q',
      'e8 knight check': 'e7e8n',
      e7e8n: 'e7e8n',
      'e8 under promote to bishop': 'e7e8b',
    });
  });

  it('understands disambiguation by file, rank and square', () => {
    table(TWO_ROOKS, {
      'rook a to d1': 'a1d1',
      'a rook to d1': 'a1d1',
      'the a rook to d1': 'a1d1',
      'rook on a to d1': 'a1d1',
      'rook on the a file to d1': 'a1d1',
      'rook a1 d1': 'a1d1',
      'rook a d 1': 'a1d1',
      'rook a d one': 'a1d1',
      'rook from h1 to d1': 'h1d1',
      'rook hotel d1': 'h1d1',
      'h rook d1': 'h1d1',
      rad1: 'a1d1',
    });
    table(ROOKS_ON_FILE, { 'rook 1 to e3': 'e1e3', 'rook one e3': 'e1e3', 'rook five to e three': 'e5e3', 'rook on the first rank to e3': 'e1e3', R1e3: 'e1e3', 'rook e3': 'ambiguous' });
    table(KNIGHTS, { 'knight on b to d2': 'b1d2', 'the b knight to d2': 'b1d2', 'knight b d2': 'b1d2', 'knight bd2': 'b1d2', Nbd2: 'b1d2', nbd2: 'b1d2', 'knight f d7': 'f6d7' });
    // "a rook": with a single rook that is not on the a file, "a" was just the article
    expect(uci('4k3/8/8/8/8/8/K7/7R w - - 0 1', 'a rook to d1')).toBe('h1d1');
    // ...but a real a-file rook that cannot go there is not silently replaced by the other one
    expect(uci('4k3/8/8/8/8/8/8/RK5R w - - 0 1', 'a rook to d1')).toBe('illegal');
  });

  it('keeps check and checkmate suffixes out of the way', () => {
    const fen = '6k1/5ppp/8/8/8/8/8/3Q2K1 w - - 0 1';
    table(fen, { 'queen d8 checkmate': 'd1d8', 'queen to d8 check': 'd1d8', 'queen d ate mate': 'd1d8', 'Qd8#': 'd1d8', 'Qd8+': 'd1d8' });
    expect(uci('r5k1/7Q/8/8/8/8/8/6K1 w - - 0 1', 'queen takes h7 checkmate')).toBe('illegal');
  });

  it('never plays a different move than the one that was said', () => {
    expect(uci(START_FEN, 'take back')).toBe('none');
    expect(uci(START_FEN, 'takes')).toBe('none');
    expect(uci(START_FEN, 'position')).toBe('none');
    expect(uci(START_FEN, 'where is my queen')).toBe('none');
    expect(uci(START_FEN, 'pause')).toBe('none');
    expect(uci(START_FEN, 'last two moves')).toBe('none');
    expect(uci(START_FEN, 'for')).toBe('none');
    // a recapture said without a square
    const fen = 'r1bqkbnr/pppp1ppp/8/4n3/4P3/8/PPPP1PPP/RNBQKB1R w KQkq - 0 1';
    expect(uci(fen, 'takes back')).toBe('none');
    const recapture = 'r1bqkb1r/pppp1ppp/5n2/4N3/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 1';
    expect(uci(recapture, 'knight takes back')).toBe('f6e4');
    expect(uci(recapture, 'knight takes pawn')).toBe('f6e4');
  });
});

describe('illegal move explanations', () => {
  it('names the blocker', () => {
    expect(msg(START_FEN, 'bishop c4')).toBe('Illegal: the bishop on f1 is blocked by your pawn on e2.');
    expect(msg(START_FEN, 'rook a3')).toBe('Illegal: the rook on a1 is blocked by your pawn on a2.');
    expect(msg('4k3/8/8/8/4n3/8/4P3/4K3 w - - 0 1', 'e4')).toBe('Illegal: the pawn on e2 is blocked by the knight on e4.');
  });
  it('says which piece cannot get there', () => {
    expect(msg(START_FEN, 'knight e5')).toBe('Illegal: none of your knights can reach e5.');
    expect(msg(START_FEN, 'queen h5')).toBe('Illegal: the queen on d1 is blocked by your pawn on e2.');
    expect(msg('4k3/8/8/8/8/8/8/1N2K3 w - - 0 1', 'knight e5')).toBe('Illegal: your knight on b1 cannot reach e5.');
    expect(msg(START_FEN, 'e takes d3')).toBe('Illegal: there is nothing on d3 for a pawn to capture.');
  });
  it('does not call a king move into check "pinned"', () => {
    const r = parseMove(Position.fromFEN('4k3/8/8/8/8/8/r7/4K3 w - - 0 1'), 'king e2');
    expect(r.type === 'illegal' && [r.reason, r.message]).toEqual(['in-check', 'Illegal: your king would be in check on e2.']);
    expect(msg('4k3/4r3/8/8/8/8/4N3/4K3 w - - 0 1', 'knight c3')).toBe('Illegal: that knight is pinned to your king.');
    expect(msg('4k3/8/8/8/8/8/3N4/r3K3 w - - 0 1', 'knight f3')).toBe('Illegal: you are in check, and that does not stop it.');
  });
  it('respects a rank or file given as the origin', () => {
    // used to answer "that pawn is pinned" because the origin rank was ignored
    expect(msg(ROOKS_ON_FILE, 'rook 3 to e4')).toBe('Illegal: you have no rook on the third rank.');
    expect(msg(TWO_ROOKS, 'rook c to d1')).toBe('Illegal: you have no rook on the c file.');
    expect(msg(START_FEN, 'e5 to e6')).toBe('Illegal: e5 is empty.');
    expect(msg(START_FEN, 'e7 to e5')).toBe('Illegal: the pawn on e7 is not yours.');
    expect(msg('4k3/8/8/8/8/8/8/4K3 w - - 0 1', 'queen d4')).toBe('Illegal: you have no queen left.');
  });
  it('explains why castling is not possible', () => {
    expect(msg(START_FEN, 'castle king side')).toBe('Illegal: you cannot castle king side yet, there is a bishop on f1.');
    expect(msg(RUY, 'castle queenside')).toBe('Illegal: you cannot castle queen side yet, there is a knight on b1.');
    expect(msg('4k3/8/8/8/8/8/8/R3K2R w - - 0 1', 'castle')).toBe('Illegal: you can no longer castle.');
    expect(msg('4k3/8/8/8/8/8/8/R3K2R w Q - 0 1', 'short castle')).toBe('Illegal: you can no longer castle king side, your king or that rook has moved.');
    expect(msg('4k3/4r3/8/8/8/8/8/R3K2R w KQ - 0 1', 'castle long')).toBe('Illegal: you cannot castle out of check.');
    expect(msg('4k3/5r2/8/8/8/8/8/R3K2R w KQ - 0 1', 'castles short')).toBe('Illegal: you cannot castle king side, f1 is attacked.');
  });
  it('asks a short, answerable question when the move is ambiguous', () => {
    expect(msg(TWO_ROOKS, 'rook d1')).toBe('Which rook, from a1 or h1? Say for example "rook a1 to d1".');
    expect(msg('rnbqkbnr/ppp1pppp/8/3p4/2P1P3/8/PP1P1PPP/RNBQKBNR w KQkq - 0 2', 'pawn takes d5')).toBe('Which pawn, from c4 or e4? Say for example "c takes d5".');
    expect(msg(CASTLE_BOTH, 'castle')).toBe('Castle king side or queen side?');
  });
});

describe('commands never collide with moves', () => {
  const cmd = (t: string): string | null => parseCommand(t)?.cmd ?? null;
  it('parses pause, resume, speed and last-moves commands', () => {
    for (const t of ['pause', 'Pause.', 'pause please', 'hold on', 'wait', 'wait a second', 'one moment', 'pause the game']) expect(`${t}:${cmd(t)}`).toBe(`${t}:pause`);
    for (const t of ['resume', 'unpause', 'carry on', 'keep going', "I'm back", 'resume game']) expect(`${t}:${cmd(t)}`).toBe(`${t}:resume`);
    for (const t of ['slower', 'slow down', 'speak slower', 'too fast', 'a bit slower please', 'more slowly']) expect(`${t}:${cmd(t)}`).toBe(`${t}:slower`);
    for (const t of ['faster', 'speed up', 'talk faster', 'too slow', 'faster please', 'quicker']) expect(`${t}:${cmd(t)}`).toBe(`${t}:faster`);
    for (const t of ['last moves', 'the last moves', 'what were the last moves', 'recap', 'what happened', 'last few moves']) expect(`${t}:${cmd(t)}`).toBe(`${t}:lastmoves`);
    expect(parseCommand('last three moves')).toEqual({ cmd: 'lastmoves', count: 3 });
    expect(parseCommand('last 2 moves')).toEqual({ cmd: 'lastmoves', count: 2 });
  });
  it('keeps the existing commands apart from the new ones', () => {
    expect(cmd('last move')).toBe('repeat');
    expect(cmd('what was the last move')).toBe('repeat');
    expect(cmd('say that again')).toBe('repeat');
    expect(cmd('next')).toBe('next');
    expect(cmd('continue')).toBe('next');
    expect(cmd('skip')).toBe('next');
    expect(cmd('repeat the position')).toBe('position');
    expect(cmd('position')).toBe('position');
    expect(cmd('take it back')).toBe('undo');
    expect(cmd('undo that')).toBe('undo');
    expect(cmd('stop')).toBe('exit');
  });
  it('does not treat a move as a command', () => {
    for (const t of ['knight takes back', 'e8 queen', 'queen takes h7 checkmate', 'knight f3 again', 'e4', 'rook a to d1', 'castle long', 'b4', 'before', 'king e2', 'pawn to e4', 'bishop takes c6', 'queen d8 check'])
      expect(`${t}:${cmd(t)}`).toBe(`${t}:null`);
  });
  it('reports a colour that was named for "white pieces" / "black pieces"', () => {
    expect(parseCommand('my pieces')).toEqual({ cmd: 'mypieces' });
    expect(parseCommand('their pieces')).toEqual({ cmd: 'theirpieces' });
    expect(parseCommand('white pieces')).toEqual({ cmd: 'mypieces', color: 0 });
    expect(parseCommand('black pieces')).toEqual({ cmd: 'theirpieces', color: 1 });
  });
});

describe('answers', () => {
  it('yes / no: "check" is only a yes on its own', () => {
    expect(parseYesNo('check')).toBe(true);
    expect(parseYesNo('it is check')).toBe(true);
    expect(parseYesNo('yes it is check')).toBe(true);
    expect(parseYesNo('no check')).toBe(false);
    expect(parseYesNo('not in check')).toBe(false);
    expect(parseYesNo('knight f3 check')).toBeNull();
    expect(parseYesNo('queen takes h7 check')).toBeNull();
    expect(parseYesNo('check', false)).toBeNull();
    expect(parseYesNo("i don't think so")).toBe(false);
    expect(parseYesNo('i dont think so')).toBe(false);
    expect(parseYesNo('they are not')).toBe(false);
    expect(parseYesNo('they are')).toBe(true);
    expect(parseYesNo('same')).toBe(true);
    expect(parseYesNo('different')).toBe(false);
    expect(parseYesNo('e4')).toBeNull();
  });
  it('numbers: zero, homophones and noise', () => {
    expect(parseNumber('zero')).toBe(0);
    expect(parseNumber('none')).toBe(0);
    expect(parseNumber('no moves')).toBe(0);
    expect(parseNumber('to')).toBe(2);
    expect(parseNumber('too')).toBe(2);
    expect(parseNumber('for')).toBe(4);
    expect(parseNumber('ate')).toBe(8);
    expect(parseNumber('it takes three moves to get there')).toBe(3); // not "to" = 2
    expect(parseNumber('I think it is for')).toBeNull();
    expect(parseNumber('for moves')).toBe(4);
    expect(parseNumber('fifteen')).toBe(15);
    expect(parseNumber('12')).toBe(12);
    expect(parseNumber('e4')).toBeNull();
    expect(parseNumber('knight')).toBeNull();
  });
  it('colours, pieces and squares', () => {
    expect(parseColorAnswer('white')).toBe('light');
    expect(parseColorAnswer('black')).toBe('dark');
    expect(parseColorAnswer('like')).toBe('light');
    expect(parseColorAnswer('knight')).toBeNull();
    expect(parsePieceAnswer('night')).toEqual({ kind: 'piece', type: 2 });
    expect(parsePieceAnswer('black porn')).toEqual({ kind: 'piece', type: 1, color: 1 });
    expect(parsePieceAnswer("it's empty")).toEqual({ kind: 'empty' });
    expect(parsePieceAnswer('e4')).toBeNull();
    expect(parseSquareOrNone('it was captured')).toBe('none');
    expect(parseSquareOrNone('g 1')).toBe(0x06);
    expect(parseSquareOrNone('age ate')).toBe(0x77);
    expect(parseSquareOrNone('hello')).toBeNull();
  });
});
