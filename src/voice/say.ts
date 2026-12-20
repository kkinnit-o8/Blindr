// Text for moves and positions. We build display text ("Knight f3"), and
// `speechify` turns it into something TTS pronounces clearly ("Knight F 3").
import { BISHOP, FLAG_CASTLE, FLAG_EP, KING, KNIGHT, PAWN, PIECE_NAMES, QUEEN, ROOK, WHITE, fileOf, pieceColor, pieceType, rankOf, sqName } from '../chess/board.ts';
import type { Color, Move, Position } from '../chess/board.ts';
import type { PlayedMove } from '../chess/game.ts';

const NATO = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'];
let useNato = false;
export function setNato(v: boolean): void {
  useNato = v;
}

export const colorName = (c: Color): string => (c === WHITE ? 'White' : 'Black');
export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function pieceWord(type: number, plural = false): string {
  const n = PIECE_NAMES[type];
  return plural ? n + 's' : n;
}

/** Display a move as words: "Knight f3", "e takes d5", "castles kingside", "Queen takes h7, checkmate". */
export function moveWords(m: Move, san: string): string {
  const t = pieceType(m.piece);
  let s: string;
  if (m.flags & FLAG_CASTLE) {
    s = fileOf(m.to) === 6 ? 'castles kingside' : 'castles queenside';
  } else if (t === PAWN) {
    s = m.captured ? `${'abcdefgh'[fileOf(m.from)]} takes ${sqName(m.to)}` : sqName(m.to);
    if (m.flags & FLAG_EP) s += ' en passant';
    if (m.promo) s += `, promotes to ${pieceWord(m.promo)}`;
  } else {
    const disamb = /^[NBRQK][a-h1-8]{1,2}x?[a-h][1-8]/.test(san.replace(/[+#]/g, '')) && san.replace(/[+#x]/g, '').length > 3;
    const name = cap(pieceWord(t));
    if (disamb) s = `${name} from ${sqName(m.from)} ${m.captured ? 'takes on' : 'to'} ${sqName(m.to)}`;
    else s = `${name} ${m.captured ? 'takes ' : ''}${sqName(m.to)}`;
  }
  if (san.endsWith('#')) s += ', checkmate';
  else if (san.endsWith('+')) s += ', check';
  // Keep squares lowercase ("d5", "e takes d5"); capitalise words ("Knight f3", "Castles kingside").
  return /^[a-h]( |\d)/.test(s) ? s : cap(s);
}

export function playedWords(p: PlayedMove): string {
  return moveWords(p.move, p.san);
}

const ORDER = [KING, QUEEN, ROOK, BISHOP, KNIGHT, PAWN];

/** "King g1. Queen d1. Rooks a1 and f1. Pawns a2, b2 and c2." for one side. */
export function sidePieces(pos: Position, color: Color): string {
  const groups: string[] = [];
  for (const t of ORDER) {
    const sqs = pos
      .pieces(color)
      .filter((p) => pieceType(p.piece) === t)
      .map((p) => p.sq)
      .sort((a, b) => rankOf(a) - rankOf(b) || fileOf(a) - fileOf(b))
      .map(sqName);
    if (!sqs.length) continue;
    groups.push(`${cap(pieceWord(t, sqs.length > 1))} ${listJoin(sqs)}`);
  }
  return groups.join('. ') + '.';
}

export function listJoin(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/** Sentences describing a position, side to move first. */
export function positionSentences(pos: Position, firstColor: Color = pos.turn): string[] {
  const second = (firstColor ^ 1) as Color;
  return [`${colorName(firstColor)}: ${sidePieces(pos, firstColor)}`, `${colorName(second)}: ${sidePieces(pos, second)}`];
}

/** Move list as sentences: "1. e4, e5." "2. Knight f3, Knight c6." */
export function moveListSentences(history: PlayedMove[], startFullmove = 1, startColor: Color = WHITE): string[] {
  const out: string[] = [];
  let num = startFullmove;
  let i = 0;
  if (startColor !== WHITE && history.length) {
    out.push(`${num}... ${playedWords(history[0])}.`);
    i = 1;
    num++;
  }
  for (; i < history.length; i += 2) {
    const w = playedWords(history[i]);
    const b = history[i + 1] ? `, ${playedWords(history[i + 1])}` : '';
    out.push(`${num}. ${w}${b}.`);
    num++;
  }
  return out;
}

export function pieceDescription(piece: number): string {
  return `${colorName(pieceColor(piece)).toLowerCase()} ${pieceWord(pieceType(piece))}`;
}

const LETTER_SAY: Record<string, string> = { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F', g: 'G', h: 'H' };

function fileSay(f: string): string {
  return useNato ? NATO['abcdefgh'.indexOf(f)] : LETTER_SAY[f];
}

const SAN_PIECE: Record<string, string> = { K: 'King', Q: 'Queen', R: 'Rook', B: 'Bishop', N: 'Knight' };
const SAN_SUFFIX = (s: string): string => (s === '#' ? ', checkmate' : s === '+' ? ', check' : '');

/** Convert display text to TTS-friendly text. */
export function speechify(text: string): string {
  return (
    text
      // raw notation that slipped into a sentence: "O-O", "Nbd7", "Qxh7#", "exd5", "e8=Q"
      .replace(/(^|[^\w-])(?:O-O-O|0-0-0)([+#]?)(?![\w-])/g, (_, pre: string, suf: string) => `${pre}castles queenside${SAN_SUFFIX(suf)}`)
      .replace(/(^|[^\w-])(?:O-O|0-0)([+#]?)(?![\w-])/g, (_, pre: string, suf: string) => `${pre}castles kingside${SAN_SUFFIX(suf)}`)
      .replace(/\b([KQRBN])([a-h]?[1-8]?)(x?)([a-h][1-8])([+#]?)(?![\w])/g, (_, p: string, from: string, x: string, to: string, suf: string) => {
        const origin = from.length === 2 ? ` from ${from}` : from ? ` ${/[a-h]/.test(from) ? fileSay(from) : from}` : '';
        return `${SAN_PIECE[p]}${origin} ${x ? (from.length === 2 ? 'takes on ' : 'takes ') : from.length === 2 ? 'to ' : ''}${to}${SAN_SUFFIX(suf)}`;
      })
      .replace(/\b([a-h])x([a-h][1-8])/g, '$1 takes $2')
      .replace(/\b([a-h][18])=([QRBN])([+#]?)(?![\w])/g, (_, sq: string, p: string, suf: string) => `${sq}, promotes to ${SAN_PIECE[p].toLowerCase()}${SAN_SUFFIX(suf)}`)
      .replace(/\b([a-h][1-8])([+#])(?![\w])/g, (_, sq: string, suf: string) => `${sq}${SAN_SUFFIX(suf)}`)
      // squares: e4 -> "E 4"
      .replace(/\b([a-h])([1-8])\b/g, (_, f: string, r: string) => `${fileSay(f)} ${r}`)
      // a lone file letter: "e takes", "the a file", "a-file" (otherwise "a" is read as the article)
      .replace(/\b([a-h]) takes\b/gi, (_, f: string) => `${fileSay(f.toLowerCase())} takes`)
      .replace(/\b([a-h])[ -]file\b/g, (_, f: string) => `${fileSay(f)} file`)
      .replace(/\.\.\./g, '.')
      .replace(/…/g, '.')
      .replace(/\bkingside\b/gi, (m) => (m[0] === 'K' ? 'King side' : 'king side'))
      .replace(/\bqueenside\b/gi, (m) => (m[0] === 'Q' ? 'Queen side' : 'queen side'))
  );
}

/** Full-move number of a played move, read from the position it was played in. */
function moveNumberOf(p: PlayedMove, fallback: number): number {
  const n = Number(p.fenBefore.split(' ')[5]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Only the last `count` full moves, with move numbers: ["12. Knight f3, Knight c6.", "13. e4."].
 * Used by the "last moves" command, where reading the whole game would take too long.
 */
export function lastMovesSentences(history: PlayedMove[], count = 2): string[] {
  if (!history.length) return ['No moves have been played yet.'];
  const rows: { num: number; white?: PlayedMove; black?: PlayedMove }[] = [];
  history.forEach((p, i) => {
    const num = moveNumberOf(p, Math.floor(i / 2) + 1);
    let row = rows[rows.length - 1];
    if (!row || row.num !== num || (p.color === WHITE ? row.white || row.black : row.black)) {
      row = { num };
      rows.push(row);
    }
    if (p.color === WHITE) row.white = p;
    else row.black = p;
  });
  return rows.slice(-Math.max(1, Math.floor(count))).map((r) => {
    if (!r.white) return `${r.num}... ${playedWords(r.black!)}.`;
    return `${r.num}. ${playedWords(r.white)}${r.black ? `, ${playedWords(r.black)}` : ''}.`;
  });
}

export function scoreWords(points: number): string {
  const whole = Math.floor(points);
  const half = points - whole >= 0.5;
  if (!half) return String(whole);
  return whole === 0 ? 'a half' : `${whole} and a half`;
}
