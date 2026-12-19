// Turns everything recorded (drills, puzzles, game moves, illegal attempts,
// assists, multi-board play) into skill scores, and recommends what to train.
import { data } from '../store.ts';
import type { AreaId, GameRecord } from '../store.ts';
import { THEME_NAMES } from './puzzlegen.ts';
import { themeAccuracy } from './puzzles.ts';
import type { Launch } from './types.ts';

export interface AreaInfo {
  id: AreaId;
  name: string;
  what: string;
  tip: string;
  train: { label: string; launch: Launch }[];
}

export const AREAS: Record<AreaId, AreaInfo> = {
  geometry: {
    id: 'geometry',
    name: 'Board geometry',
    what: 'Square colours, diagonals and lines. Also illegal moves where a bishop, rook or queen could never reach the square.',
    tip: 'Picture the diagonal as a chain of same-coloured squares. a1–h8 and h1–a8 are your anchors.',
    train: [
      { label: 'Square colours', launch: { type: 'exercise', exercise: 'colors', rounds: 20, level: 1 } },
      { label: 'Diagonals', launch: { type: 'exercise', exercise: 'diagonals', rounds: 20, level: 1 } },
    ],
  },
  knight: {
    id: 'knight',
    name: 'Knight vision',
    what: 'Knight-route drills and illegal knight moves in games.',
    tip: 'A knight always lands on the opposite colour. From the centre it reaches 8 squares; count them in a circle.',
    train: [{ label: 'Knight jumps', launch: { type: 'exercise', exercise: 'knight', rounds: 15, level: 2 } }],
  },
  memory: {
    id: 'memory',
    name: 'Piece memory',
    what: 'Position-memory drills, asking where pieces are during games, and moves with pieces you no longer have or that are blocked.',
    tip: 'Group pieces: say the king position first, then the pieces around it. Re-tell the position to yourself every few moves.',
    train: [
      { label: 'Position memory', launch: { type: 'exercise', exercise: 'memory', rounds: 6, level: 2 } },
      { label: 'Busy-position puzzles', launch: { type: 'puzzles', source: 'position', levels: [4, 5], count: 8 } },
    ],
  },
  tracking: {
    id: 'tracking',
    name: 'Move tracking',
    what: 'Following games move by move: tracking drills and puzzles that start with a move list.',
    tip: 'After each move, update one thing: what moved, what it now attacks, what it left undefended.',
    train: [
      { label: 'Follow the moves', launch: { type: 'exercise', exercise: 'tracking', rounds: 4, level: 2 } },
      { label: 'Listen and strike', launch: { type: 'puzzles', source: 'game', levels: [1, 2], count: 8 } },
    ],
  },
  checks: {
    id: 'checks',
    name: 'Checks & king safety',
    what: 'Check-detection drills, and illegal moves that ignore a check or a pin.',
    tip: 'Before every move ask: is my king in check? Is the piece I move shielding my king?',
    train: [{ label: 'Is it check?', launch: { type: 'exercise', exercise: 'check', rounds: 15, level: 2 } }],
  },
  hanging: {
    id: 'hanging',
    name: 'Leaving pieces hanging',
    what: 'Game moves that let the opponent win material or mate.',
    tip: 'Blunder check before you speak: "After my move, what can they capture, and is it defended?"',
    train: [
      { label: 'Tactics (defence)', launch: { type: 'puzzles', source: 'position', levels: [3, 4], count: 10, themes: ['hanging', 'fork', 'pin', 'skewer'] } },
      { label: 'Practice game vs ~600', launch: { type: 'game', boards: 1, level: 'b600', color: 'white', strict: 'free' } },
    ],
  },
  tactics: {
    id: 'tactics',
    name: 'Spotting tactics',
    what: 'Tactics puzzles, and free material the opponent gave you in games that you did not take.',
    tip: 'Every time the opponent moves, ask: what did that piece leave undefended? Can I take something?',
    train: [{ label: 'Blindfold tactics', launch: { type: 'puzzles', source: 'position', levels: [3, 4], count: 10 } }],
  },
  mates: {
    id: 'mates',
    name: 'Mating patterns',
    what: 'Mate puzzles, and mates in one you missed in games.',
    tip: 'Look at the enemy king\'s escape squares first; then find a check that covers them.',
    train: [{ label: 'Mate in 1', launch: { type: 'puzzles', source: 'position', levels: [1, 2], count: 10, themes: ['mate1', 'mate2', 'back-rank'] } }],
  },
  multiboard: {
    id: 'multiboard',
    name: 'Multi-board focus',
    what: 'Two-board drills, and how often you blunder when playing several boards compared to one.',
    tip: 'When the announcer names a board, first recall that game\'s last two moves before you think about a new one.',
    train: [
      { label: 'Two-board tracking', launch: { type: 'exercise', exercise: 'twoboard', rounds: 3, level: 1 } },
      { label: '2-board practice simul', launch: { type: 'game', boards: 2, level: 'b400', color: 'white', strict: 'free' } },
    ],
  },
  speed: {
    id: 'speed',
    name: 'Speed',
    what: 'How fast you answer board-geometry drills. Speed shows the picture is automatic, not calculated.',
    tip: 'Do short daily sets of square colours. Aim for under 2 seconds per square.',
    train: [{ label: 'Square colours (speed)', launch: { type: 'exercise', exercise: 'colors', rounds: 30, level: 1 } }],
  },
};

export interface AreaScore {
  id: AreaId;
  score: number; // 0..100
  samples: number;
  measured: boolean;
  recentFails: string[];
}

export function areaScores(): AreaScore[] {
  const byArea = new Map<AreaId, typeof data.events>();
  for (const e of data.events) {
    const list = byArea.get(e.a) ?? [];
    list.push(e);
    byArea.set(e.a, list);
  }
  return (Object.keys(AREAS) as AreaId[]).map((id) => {
    const evs = (byArea.get(id) ?? []).slice(-150);
    // Recent events weigh more; failures weigh by their severity.
    let ok = 2;
    let fail = 1;
    evs.forEach((e, i) => {
      const rec = 0.5 + (0.5 * (i + 1)) / evs.length;
      if (e.ok) ok += rec;
      else fail += rec * (e.w ?? 1);
    });
    const recentFails = evs
      .filter((e) => !e.ok && e.d)
      .slice(-3)
      .map((e) => e.d!);
    return { id, score: Math.round((100 * ok) / (ok + fail)), samples: evs.length, measured: evs.length >= 5, recentFails };
  });
}

export interface GameStats {
  games: number;
  moves: number;
  blunders: number;
  hung: number;
  missedCaptures: number;
  missedMates: number;
  illegal: number;
  assists: number;
  blunderRateByBoards: Record<number, { moves: number; blunders: number }>;
  blundersByPhase: Record<string, number>;
  movesByPhase: Record<string, number>;
  illegalByReason: Record<string, number>;
  results: { win: number; loss: number; draw: number };
}

export function gameStats(games: GameRecord[] = data.games): GameStats {
  const s: GameStats = {
    games: games.length,
    moves: 0,
    blunders: 0,
    hung: 0,
    missedCaptures: 0,
    missedMates: 0,
    illegal: 0,
    assists: 0,
    blunderRateByBoards: {},
    blundersByPhase: {},
    movesByPhase: {},
    illegalByReason: {},
    results: { win: 0, loss: 0, draw: 0 },
  };
  for (const g of games) {
    const nb = g.boards.length;
    const bucket = (s.blunderRateByBoards[nb] ??= { moves: 0, blunders: 0 });
    for (const b of g.boards) {
      if (b.result === 'win' || b.result === 'loss' || b.result === 'draw') s.results[b.result]++;
      s.assists += b.assists;
      for (const a of b.analysis) {
        s.moves++;
        bucket.moves++;
        s.movesByPhase[a.phase] = (s.movesByPhase[a.phase] ?? 0) + 1;
        if (a.kind === 'blunder') {
          s.blunders++;
          bucket.blunders++;
          s.blundersByPhase[a.phase] = (s.blundersByPhase[a.phase] ?? 0) + 1;
        }
        if (a.tags.includes('hung-piece') || a.tags.includes('allowed-mate')) s.hung++;
        if (a.tags.includes('missed-capture')) s.missedCaptures++;
        if (a.tags.includes('missed-mate')) s.missedMates++;
      }
      for (const il of b.illegal) {
        s.illegal++;
        s.illegalByReason[il.reason] = (s.illegalByReason[il.reason] ?? 0) + 1;
      }
    }
  }
  return s;
}

export interface Recommendation {
  area: AreaInfo;
  score: AreaScore;
  reason: string;
}

/** Weakest measured areas first (unmeasured areas are not judged). */
export function recommendations(limit = 3): Recommendation[] {
  const scores = areaScores().filter((a) => a.measured);
  scores.sort((a, b) => a.score - b.score);
  return scores
    .filter((s) => s.score < 85)
    .slice(0, limit)
    .map((s) => ({ area: AREAS[s.id], score: s, reason: s.recentFails[s.recentFails.length - 1] ?? AREAS[s.id].what }));
}

export function weakestThemes(limit = 3): { theme: string; name: string; rate: number; attempts: number }[] {
  const acc = themeAccuracy();
  return Object.entries(acc)
    .filter(([, v]) => v.attempts >= 3)
    .map(([theme, v]) => ({ theme, name: THEME_NAMES[theme] ?? theme, rate: v.solved / v.attempts, attempts: v.attempts }))
    .sort((a, b) => a.rate - b.rate)
    .slice(0, limit);
}

/** Map an illegal-move reason (and piece) to the skill it reveals. */
export function areaForIllegal(reason: string, pieceType: number): AreaId {
  if (reason === 'geometry') return pieceType === 2 ? 'knight' : 'geometry';
  if (reason === 'pinned' || reason === 'in-check') return 'checks';
  return 'memory';
}
