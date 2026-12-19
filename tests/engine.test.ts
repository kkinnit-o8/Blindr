import { describe, expect, it } from 'vitest';
import { Position, START_FEN, perft, moveToUci } from '../src/chess/board.ts';
import { Game } from '../src/chess/game.ts';
import { Searcher, mateInOneMoves } from '../src/chess/search.ts';
import { BOT_LEVELS, chooseBotMove } from '../src/chess/bot.ts';
import { analyzeMove } from '../src/chess/analysis.ts';
import { mulberry32 } from '../src/util/rng.ts';

describe('move generation (perft)', () => {
  const cases: [string, number[]][] = [
    [START_FEN, [20, 400, 8902]],
    ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039]],
    ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812]],
    ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
    ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486]],
  ];
  for (const [fen, counts] of cases) {
    it(fen, () => {
      const p = Position.fromFEN(fen);
      counts.forEach((n, i) => expect(perft(p, i + 1)).toBe(n));
      expect(p.toFEN()).toBe(fen);
    });
  }
});

describe('SAN and game rules', () => {
  it('generates SAN with disambiguation, checks and mates', () => {
    const g = Game.fromSans(['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']);
    expect(g.result).toEqual({ winner: 0, reason: 'checkmate' });
    expect(g.moveText()).toBe('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#');
    const p = Position.fromFEN('4k3/8/8/8/8/8/K7/R6R w - - 0 1');
    const m = p.legalMoves().find((x) => moveToUci(x) === 'a1b1')!;
    expect(p.san(m)).toBe('Rab1');
  });
  it('detects stalemate, repetition and insufficient material', () => {
    const st = new Game('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(st.checkEnd()?.reason).toBe('stalemate');
    const rep = Game.fromSans(['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']);
    expect(rep.result?.reason).toBe('repetition');
    expect(new Game('8/8/4k3/8/8/3NK3/8/8 w - - 0 1').checkEnd()?.reason).toBe('insufficient');
  });
  it('handles en passant and promotion', () => {
    const g = Game.fromSans(['e4', 'a6', 'e5', 'd5', 'exd6']);
    expect(g.pos.board[0x53]).not.toBe(0);
    expect(g.pos.board[0x43]).toBe(0);
    const p = Position.fromFEN('8/4P1k1/8/8/8/8/6K1/8 w - - 0 1');
    expect(p.moveFromText('e8=N')).not.toBeNull();
  });
});

describe('search', () => {
  it('finds mate in one and wins a hanging queen', () => {
    const p = Position.fromFEN('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1');
    expect(mateInOneMoves(p).map(moveToUci)).toEqual(['a1a8']);
    const q = Position.fromFEN('4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1');
    expect(moveToUci(new Searcher().search(q, 3).move!)).toBe('d2d5');
  });
});

describe('bots', () => {
  it('play complete legal games at every level', () => {
    const rng = mulberry32(1);
    for (const lvl of BOT_LEVELS) {
      const g = new Game();
      while (!g.result && g.ply < 60) {
        const m = chooseBotMove(g.pos, lvl, g.ply, rng);
        expect(g.pos.legalMoves().some((x) => moveToUci(x) === moveToUci(m))).toBe(true);
        g.play(m);
      }
    }
  }, 60_000);
});

describe('analysis', () => {
  it('flags hanging a piece and missing a mate', () => {
    const p = Position.fromFEN('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
    const hang = analyzeMove(p, p.moveFromText('Ng5')!, 4); // Qxg5 wins the knight
    expect(hang.kind).toBe('blunder');
    expect(hang.tags).toContain('hung-piece');
    const fine = analyzeMove(p, p.moveFromText('Bc4')!, 4);
    expect(fine.kind).toBe('ok');
    const p2 = Position.fromFEN('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2');
    const bad = analyzeMove(p2, p2.moveFromText('Qg4')!, 2);
    expect(bad.tags).not.toContain('missed-mate');
    const p3 = Position.fromFEN('r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4');
    const miss = analyzeMove(p3, p3.moveFromText('d3')!, 6);
    expect(miss.tags).toContain('missed-mate');
    expect(miss.kind).toBe('blunder');
    const p4 = Position.fromFEN('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
    const hung = analyzeMove(p4, p4.moveFromText('Qg5')!, 3);
    expect(hung.tags).toContain('hung-piece');
  });
});
