// The Blindr piece set: six original silhouettes on a 100x100 grid. Colour comes from CSS custom
// properties (--pc-fill / --pc-stroke / --pc-detail), so one symbol serves both sides and the
// board looks the same on every platform (no dependence on chess glyphs in system fonts).
const BASE = '<rect class="pc-body" x="21" y="77" width="58" height="12" rx="4"/>';

const SHAPES: Record<string, string> = {
  p: `<path class="pc-body" d="M44 42 Q46 60 31 78 H69 Q54 60 56 42 Z"/>${BASE}<rect class="pc-body" x="37" y="40" width="26" height="7" rx="3.5"/><circle class="pc-body" cx="50" cy="29" r="13"/>`,
  r: `<path class="pc-body" d="M35 38 L32 70 H68 L65 38 Z"/><path class="pc-body" d="M26 15 h12 v8 h7 v-8 h10 v8 h7 v-8 h12 v19 q0 5 -5 5 H31 q-5 0 -5 -5 z"/><rect class="pc-body" x="27" y="67" width="46" height="9" rx="3.5"/>${BASE}`,
  b: `<path class="pc-body" d="M44 57 Q45 66 31 78 H69 Q55 66 56 57 Z"/>${BASE}<path class="pc-body" d="M50 17 C60 26 67 36 62 46 C61 49 58 51 55 52 H45 C42 51 39 49 38 46 C33 36 40 26 50 17 Z"/><rect class="pc-body" x="36" y="51" width="28" height="7" rx="3.5"/><circle class="pc-body" cx="50" cy="13" r="4.5"/><path class="pc-line" d="M56 27 L48 39"/>`,
  q: `<path class="pc-body" d="M33 62 Q34 70 28 78 H72 Q66 70 67 62 Z"/>${BASE}<path class="pc-body" d="M30 56 L22 31 L30 45 L35.5 23 L43 43 L50 20 L57 43 L64.5 23 L70 45 L78 31 L70 56 Z"/><rect class="pc-body" x="28" y="55" width="44" height="7" rx="3.5"/><circle class="pc-body" cx="21" cy="27" r="4.2"/><circle class="pc-body" cx="35" cy="19" r="4.2"/><circle class="pc-body" cx="50" cy="16" r="4.2"/><circle class="pc-body" cx="65" cy="19" r="4.2"/><circle class="pc-body" cx="79" cy="27" r="4.2"/>`,
  k: `<path class="pc-body" d="M34 62 Q35 70 28 78 H72 Q65 70 66 62 Z"/>${BASE}<path class="pc-body" d="M47 6 h6 v6 h6 v6 h-6 v9 h-6 v-9 h-6 v-6 h6 z"/><path class="pc-body" d="M50 27 C58 22 72 24 73 34 C74 42 68 50 66 56 H34 C32 50 26 42 27 34 C28 24 42 22 50 27 Z"/><rect class="pc-body" x="30" y="55" width="40" height="7" rx="3.5"/>`,
  n: `<path class="pc-body" d="M29 78 C30 67 41 63 45 52 C40 56 33 62 27 63 C21 64 16 59 18 53 C21 45 28 36 33 25 L37 10 L46 20 C64 22 77 42 73 78 Z"/>${BASE}<path class="pc-line thin" d="M52 27 C62 34 66 50 64 70"/><circle class="pc-dot" cx="36" cy="35" r="2.6"/><circle class="pc-dot" cx="22.5" cy="55" r="1.5"/>`,
};

/** Piece letters by engine piece type (1 = pawn ... 6 = king). */
export const PIECE_KEY = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
const NS = 'http://www.w3.org/2000/svg';

/** A <g> holding one piece, drawn in a 100x100 box. Scale and translate it into place. */
export function pieceGroup(type: number, white: boolean): SVGGElement {
  const g = document.createElementNS(NS, 'g');
  g.setAttribute('class', `pc ${white ? 'w' : 'b'}`);
  g.innerHTML = SHAPES[PIECE_KEY[type]] ?? '';
  return g;
}

/** A standalone piece icon (used on answer buttons and in lists). */
export function pieceIcon(type: number, white: boolean, size = 28): SVGSVGElement {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', '0 0 100 100');
  el.setAttribute('width', String(size));
  el.setAttribute('height', String(size));
  el.setAttribute('class', 'piece-icon');
  el.setAttribute('aria-hidden', 'true');
  el.appendChild(pieceGroup(type, white));
  return el;
}
