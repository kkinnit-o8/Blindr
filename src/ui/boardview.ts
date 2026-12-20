// SVG chessboard (used only when you choose to look: peeks, reveals and reviews).
import { Position, ALL_SQUARES, PIECE_NAMES, fileOf, pieceColor, pieceType, rankOf, sqName, WHITE } from '../chess/board.ts';
import { svg } from './dom.ts';
import { pieceGroup } from './pieces.ts';

export interface BoardOptions {
  flip?: boolean;
  highlight?: number[];
  marks?: { sq: number; color: string }[];
  coords?: boolean;
}

/** A short text alternative: "White: king g1, rook e1. Black: king g8." */
function describe(pos: Position): string {
  const side = (c: 0 | 1): string =>
    pos
      .pieces(c)
      .map((p) => `${PIECE_NAMES[pieceType(p.piece)]} ${sqName(p.sq)}`)
      .join(', ');
  return `Chess board. White: ${side(0)}. Black: ${side(1)}.`;
}

export function boardSvg(fen: string, opts: BoardOptions = {}): SVGElement {
  const pos = Position.fromFEN(fen);
  const root = svg('svg', { viewBox: '0 0 8 8', class: 'board', role: 'img', 'aria-label': describe(pos) });
  const flip = !!opts.flip;
  const place = (sq: number): [number, number] => {
    const f = fileOf(sq);
    const r = rankOf(sq);
    return flip ? [7 - f, r] : [f, 7 - r];
  };
  const isLight = (sq: number): boolean => ((fileOf(sq) + rankOf(sq)) & 1) === 1;
  for (const sq of ALL_SQUARES) {
    const [x, y] = place(sq);
    root.appendChild(svg('rect', { x, y, width: 1, height: 1, class: isLight(sq) ? 'sq-light' : 'sq-dark' }));
  }
  for (const sq of opts.highlight ?? []) {
    const [x, y] = place(sq);
    root.appendChild(svg('rect', { x, y, width: 1, height: 1, class: 'sq-hl' }));
  }
  for (const m of opts.marks ?? []) {
    const [x, y] = place(m.sq);
    root.appendChild(svg('rect', { x: x + 0.04, y: y + 0.04, width: 0.92, height: 0.92, class: 'sq-mark', stroke: m.color }));
  }
  if (opts.coords !== false) {
    for (let i = 0; i < 8; i++) {
      const file = flip ? 7 - i : i;
      const rank = flip ? i : 7 - i;
      // The bottom row shows file letters, the left column shows rank numbers; each takes the
      // contrasting colour of the square it sits on.
      const bottomSq = (flip ? 7 : 0) * 16 + file;
      const leftSq = rank * 16 + (flip ? 7 : 0);
      root.appendChild(svg('text', { x: i + 0.93, y: 7.94, class: `coord ${isLight(bottomSq) ? 'on-light' : 'on-dark'}`, 'text-anchor': 'end' }, 'abcdefgh'[file]));
      root.appendChild(svg('text', { x: 0.06, y: i + 0.2, class: `coord ${isLight(leftSq) ? 'on-light' : 'on-dark'}` }, String(rank + 1)));
    }
  }
  for (const { sq, piece } of pos.pieces()) {
    const [x, y] = place(sq);
    const g = pieceGroup(pieceType(piece), pieceColor(piece) === WHITE);
    g.setAttribute('transform', `translate(${x + 0.04} ${y + 0.035}) scale(0.0092)`);
    root.appendChild(g);
  }
  return root;
}
