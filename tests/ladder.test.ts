import { describe, expect, it } from 'vitest';
import { KING, PAWN, Position, fileOf, makePiece, pieceType, rankOf } from '../src/chess/board.ts';
import { LADDER_MAX, checkPlacement, clampCount, notePlacement, placementFen, randomPlacement } from '../src/training/ladder.ts';
import { mulberry32 } from '../src/util/rng.ts';

describe('memory ladder', () => {
  it('places exactly the asked number of pieces, from one chess set, on possible squares', () => {
    const rng = mulberry32(7);
    for (let n = 1; n <= LADDER_MAX; n++)
      for (let i = 0; i < 30; i++) {
        const pl = randomPlacement(n, rng);
        expect(pl.size).toBe(n);
        const all = [...pl];
        for (const c of [0, 1] as const)
          for (const [t, max] of [[1, 8], [2, 2], [3, 2], [4, 2], [5, 1], [6, 1]]) expect(all.filter(([, p]) => p === makePiece(t, c)).length).toBeLessThanOrEqual(max);
        for (const [s, p] of all) if (pieceType(p) === PAWN) expect(rankOf(s) > 0 && rankOf(s) < 7).toBe(true);
        const k = all.filter(([, p]) => pieceType(p) === KING).map(([s]) => s);
        if (k.length === 2) expect(Math.max(Math.abs(fileOf(k[0]) - fileOf(k[1])), Math.abs(rankOf(k[0]) - rankOf(k[1])))).toBeGreaterThan(1);
      }
  });

  it('writes a FEN that reads back as the same position', () => {
    const rng = mulberry32(3);
    for (const n of [1, 2, 9, 32]) {
      const pl = randomPlacement(n, rng);
      const back = Position.fromFEN(placementFen(pl)).pieces();
      expect(new Map(back.map((p) => [p.sq, p.piece]))).toEqual(new Map([...pl].sort((a, b) => a[0] - b[0])));
    }
  });

  it('tells the position in notation, White first, king to pawns', () => {
    const pos = Position.fromFEN('6k1/5p2/8/8/4P3/5N2/P7/R5KR w - - 0 1');
    const sides = notePlacement(new Map(pos.pieces().map((p) => [p.sq, p.piece])));
    expect(sides.map((s) => s.notation)).toEqual([['Kg1', 'Ra1', 'Rh1', 'Nf3', 'a2', 'e4'], ['Kg8', 'f7']]);
    expect(sides[0].words).toBe('White: king g1, rook a1, rook h1, knight f3, pawn a2, pawn e4.');
    expect(sides[1].words).toBe('Black: king g8, pawn f7.');
    const rng = mulberry32(5);
    for (const n of [1, 6, 32]) expect(notePlacement(randomPlacement(n, rng)).flatMap((s) => s.notation).length).toBe(n);
    expect(notePlacement(new Map([[0, makePiece(2, 1)]]))).toEqual([{ color: 1, notation: ['Na1'], words: 'Black: knight a1.' }]);
  });

  it('checks square, piece and colour', () => {
    const wn = makePiece(2, 0);
    const bn = makePiece(2, 1);
    const target = new Map([[0, wn], [17, bn]]);
    expect(checkPlacement(target, new Map([[17, bn], [0, wn]]))).toEqual({ ok: true, right: [0, 17], missed: [], wrong: [] });
    expect(checkPlacement(target, new Map([[0, bn], [17, bn]]))).toEqual({ ok: false, right: [17], missed: [0], wrong: [0] });
    expect(checkPlacement(target, new Map([[0, wn], [18, bn]]))).toEqual({ ok: false, right: [0], missed: [17], wrong: [18] });
  });

  it('keeps the count between 1 and 32', () => {
    expect([0, -4, NaN, 5, 33].map(clampCount)).toEqual([1, 1, 1, 5, 32]);
  });
});
