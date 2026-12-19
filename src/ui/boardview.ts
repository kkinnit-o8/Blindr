// SVG chessboard (used only when you choose to look: peeks, reveals and reviews).
import { Position, ALL_SQUARES, fileOf, pieceColor, pieceType, rankOf, WHITE } from '../chess/board.ts';
import { svg } from './dom.ts';

const GLYPH = ['', '\u265F', '\u265E', '\u265D', '\u265C', '\u265B', '\u265A'];

export interface BoardOptions {
  flip?: boolean;
  highlight?: number[];
  marks?: { sq: number; color: string }[];
  coords?: boolean;
}

export function boardSvg(fen: string, opts: BoardOptions = {}): SVGElement {
  const pos = Position.fromFEN(fen);
  const root = svg('svg', { viewBox: '0 0 8 8', class: 'board', role: 'img', 'aria-label': 'Chess board' });
  const flip = !!opts.flip;
  const place = (sq: number): [number, number] => {
    const f = fileOf(sq);
    const r = rankOf(sq);
    return flip ? [7 - f, r] : [f, 7 - r];
  };
  for (const sq of ALL_SQUARES) {
    const [x, y] = place(sq);
    const light = ((fileOf(sq) + rankOf(sq)) & 1) === 1;
    root.appendChild(svg('rect', { x, y, width: 1, height: 1, class: light ? 'sq-light' : 'sq-dark' }));
  }
  for (const sq of opts.highlight ?? []) {
    const [x, y] = place(sq);
    root.appendChild(svg('rect', { x, y, width: 1, height: 1, class: 'sq-hl' }));
  }
  for (const m of opts.marks ?? []) {
    const [x, y] = place(m.sq);
    root.appendChild(svg('rect', { x: x + 0.04, y: y + 0.04, width: 0.92, height: 0.92, fill: 'none', stroke: m.color, 'stroke-width': 0.08 }));
  }
  if (opts.coords !== false) {
    for (let i = 0; i < 8; i++) {
      const file = flip ? 7 - i : i;
      const rank = flip ? i : 7 - i;
      root.appendChild(svg('text', { x: i + 0.94, y: 7.95, class: 'coord', 'text-anchor': 'end' }, 'abcdefgh'[file]));
      root.appendChild(svg('text', { x: 0.05, y: i + 0.2, class: 'coord' }, String(rank + 1)));
    }
  }
  for (const { sq, piece } of pos.pieces()) {
    const [x, y] = place(sq);
    const white = pieceColor(piece) === WHITE;
    root.appendChild(
      svg('text', { x: x + 0.5, y: y + 0.56, class: white ? 'pc pc-w' : 'pc pc-b', 'text-anchor': 'middle', 'dominant-baseline': 'middle' }, GLYPH[pieceType(piece)] + '\uFE0E'),
    );
  }
  return root;
}
