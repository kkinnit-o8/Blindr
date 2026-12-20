// Turns everything recorded (drills, puzzles, game moves, illegal attempts,
// assists, multi-board play) into skill scores, and recommends what to train.
import { data } from '../store.ts';
import type { AreaId, GameRecord, StatEvent } from '../store.ts';
import { THEME_NAMES } from './puzzlegen.ts';
import { themeAccuracy, themeAvailability } from './puzzles.ts';
import { mistakeCount } from './mistakes.ts';
import { missedCount } from './missed.ts';
import { CORE_STEPS, isCompleted } from './path.ts';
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
      { label: 'Fix your own mistakes', launch: { type: 'puzzles', source: 'mistakes', levels: [], count: 8 } },
      { label: 'Practice game vs ~600', launch: { type: 'game', boards: 1, level: 'b600', color: 'white', strict: 'free' } },
      { label: 'Loose-piece tactics', launch: { type: 'puzzles', source: 'position', levels: [3, 4], count: 10, themes: ['hanging', 'fork'] } },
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
    train: [
      { label: 'Mate in 1', launch: { type: 'puzzles', source: 'position', levels: [1, 2], count: 10, themes: ['mate1'] } },
      { label: 'Mate in 2', launch: { type: 'puzzles', source: 'position', levels: [3, 4], count: 8, themes: ['mate2'] } },
    ],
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
    train: [
      { label: 'Square colours (speed)', launch: { type: 'exercise', exercise: 'colors', rounds: 30, level: 1 } },
      { label: '60-second colour sprint', launch: { type: 'exercise', exercise: 'colors', rounds: 30, level: 1, sprintSec: 60 } },
    ],
  },
};

export interface AreaScore {
  id: AreaId;
  score: number; // 0..100
  samples: number;
  measured: boolean;
  recentFails: string[];
}

// ---------- scoring ----------
//
// Every area is scored from its events as  score = 100 * (2 + S) / (3 + S + F)  where
//   S = sum of success weights, F = sum of failure weights,
// and the constants 2 and 1 are a prior that starts every area at 67 and keeps the first few
// events from swinging the number.
//
// Weights:
// - A failure counts with its severity `w` (a hung piece in a game: 6, a wrong drill answer: 1).
// - An active success (a drill or puzzle answered correctly) counts 1.
// - A *passive* success counts much less. Every game move that was not a blunder is logged as a
//   success for "hanging" and "memory" (and "multiboard" in a simul); taken at face value, two
//   quiet games would bury a 50% memory-drill record under 80 successes. Passive successes are
//   recognised by how they are logged (see `classify`) and weighted PASSIVE[area], calibrated so
//   that one hung piece per 40-move game scores about 60 and one per four games about 85.
// - Everything is multiplied by a time decay with a 30-day half-life (never below 0.1), so the
//   score follows current form but does not jump when a single event ages.
// - "speed" events for wrong answers are dropped: a wrong answer says nothing about speed, and
//   it is already counted in the drill's own area.
//
// An area is `measured` once its undecayed evidence S + F reaches 4 (four drill answers, or
// sixteen game moves for the passive areas); below that the score is only the prior.

const PRIOR_OK = 2;
const PRIOR_FAIL = 1;
const HALF_LIFE_DAYS = 30;
const MIN_DECAY = 0.1;
const MIN_EVIDENCE = 4;
const WINDOW = 400;
const DAY = 86_400_000;
/** Weight of a passive (game-move) success per area. */
const PASSIVE: Partial<Record<AreaId, number>> = { hanging: 0.25, memory: 0.2, multiboard: 0.25 };

interface Weighted {
  e: StatEvent;
  /** evidence weight before time decay; 0 = ignore */
  w: number;
}

/**
 * Per-event weights. Game moves are logged as one synchronous burst that starts with a
 * 'hanging' event (hanging, [tactics], [mates], memory, [multiboard]), so a success for memory
 * or multiboard that follows a 'hanging' event within a few milliseconds is passive; successes
 * for 'hanging' are always passive (only game moves produce them). A drill logs its own area
 * first and 'speed' right after, which is how a speed "failure" caused by a wrong answer is told
 * apart from a slow answer.
 */
function classify(events: StatEvent[]): Weighted[] {
  const out: Weighted[] = [];
  let burstAt = -Infinity; // timestamp of the last 'hanging' event
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.a === 'hanging') burstAt = e.t;
    let w = e.ok ? 1 : Math.max(0.5, e.w ?? 1);
    if (e.ok) {
      const inBurst = e.t - burstAt >= 0 && e.t - burstAt <= 5;
      if (e.a === 'hanging' || ((e.a === 'memory' || e.a === 'multiboard') && inBurst)) w = PASSIVE[e.a] ?? 1;
      else if (e.w !== undefined && e.w > 0 && e.w < 1) w = e.w; // an explicitly down-weighted success
    } else if (e.a === 'speed') {
      const prev = events[i - 1];
      if (prev && prev.a !== 'speed' && !prev.ok && Math.abs(e.t - prev.t) <= 5) w = 0;
    }
    out.push({ e, w });
  }
  return out;
}

function scoreOf(list: Weighted[], now: number): { score: number; evidence: number } {
  let ok = PRIOR_OK;
  let fail = PRIOR_FAIL;
  let evidence = 0;
  for (const { e, w } of list.slice(-WINDOW)) {
    if (!w) continue;
    const decay = Math.max(MIN_DECAY, Math.pow(0.5, Math.max(0, now - e.t) / (HALF_LIFE_DAYS * DAY)));
    evidence += w;
    if (e.ok) ok += w * decay;
    else fail += w * decay;
  }
  return { score: Math.round((100 * ok) / (ok + fail)), evidence };
}

function byArea(upTo = Infinity): Map<AreaId, Weighted[]> {
  const map = new Map<AreaId, Weighted[]>();
  for (const x of classify(data.events)) {
    if (x.e.t > upTo || !(x.e.a in AREAS)) continue;
    const list = map.get(x.e.a);
    if (list) list.push(x);
    else map.set(x.e.a, [x]);
  }
  return map;
}

export function areaScores(now: number = Date.now()): AreaScore[] {
  const map = byArea();
  return (Object.keys(AREAS) as AreaId[]).map((id) => {
    const list = map.get(id) ?? [];
    const { score, evidence } = scoreOf(list, now);
    // The three most recent distinct failure notes, oldest first (the last one is the newest).
    const recentFails: string[] = [];
    for (let i = list.length - 1; i >= 0 && recentFails.length < 3; i--) {
      const d = list[i].e.d;
      if (!list[i].e.ok && d && !recentFails.includes(d)) recentFails.unshift(d);
    }
    return { id, score, samples: list.filter((x) => x.w > 0).length, measured: evidence >= MIN_EVIDENCE, recentFails };
  });
}

/**
 * Weekly history of an area's score, oldest first; the last entry is the week ending now.
 * Each entry is the score as it stood at the end of that week (same formula as `areaScores`),
 * or NaN when the area got no new events during that week - a gap, not a guess.
 */
export function areaTrend(id: AreaId, weeks = 8, now: number = Date.now()): number[] {
  const list = byArea(now).get(id) ?? [];
  const out: number[] = [];
  for (let k = weeks - 1; k >= 0; k--) {
    const end = now - k * 7 * DAY;
    const start = end - 7 * DAY;
    const upTo = list.filter((x) => x.e.t <= end);
    const active = upTo.some((x) => x.w > 0 && x.e.t > start);
    out.push(active ? scoreOf(upTo, end).score : NaN);
  }
  return out;
}

/**
 * One 0-100 "simul readiness" number.
 *
 *   path  = completed core steps / number of core steps          (0..1)
 *   skill = mean score of the measured areas / 100               (0..1)
 *   c     = measured areas / all areas                           (how much of the skill picture is known)
 *   score = 100 * (0.6 * path + 0.4 * (c * skill + (1 - c) * path))
 *
 * The path counts most because each step is a real test passed in one sitting; the measured
 * areas add how well the skills are holding up right now. Areas without data lean on the path
 * progress instead of being counted as zero or as perfect. A new user starts at 0; the full
 * path with every area at 100 gives 100.
 */
export function readiness(now: number = Date.now()): { score: number; measured: number } {
  const path = CORE_STEPS.filter((s) => isCompleted(s.id)).length / CORE_STEPS.length;
  const scores = areaScores(now);
  const measured = scores.filter((a) => a.measured);
  const skill = measured.length ? measured.reduce((n, a) => n + a.score, 0) / measured.length / 100 : 0;
  const c = measured.length / scores.length;
  const score = Math.round(100 * (0.6 * path + 0.4 * (c * skill + (1 - c) * path)));
  return { score: Math.max(0, Math.min(100, score)), measured: measured.length };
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

const TACTIC_THEMES = ['fork', 'pin', 'skewer', 'discovered', 'hanging', 'promotion'];

/**
 * The drills for an area that make sense right now: the mistake trainer only when there are
 * mistakes to fix, themed sets only when the bank has that theme, and for tactics the user's
 * weakest theme first.
 */
export function trainFor(id: AreaId): { label: string; launch: Launch }[] {
  const avail = themeAvailability('position');
  let list = AREAS[id].train.filter((t) => {
    if (t.launch.type !== 'puzzles') return true;
    if (t.launch.source === 'mistakes') return mistakeCount() > 0;
    if (t.launch.source === 'missed') return missedCount().due > 0;
    return !t.launch.themes?.length || t.launch.source !== 'position' || t.launch.themes.some((th) => avail[th]?.count);
  });
  if (id === 'tactics') {
    const weak = weakestThemes(8).find((w) => TACTIC_THEMES.includes(w.theme) && w.rate < 0.7 && avail[w.theme]?.count);
    if (weak) list = [{ label: `${weak.name} (your weakest theme)`, launch: { type: 'puzzles', source: 'position', levels: [3, 4], count: 10, themes: [weak.theme] } }, ...list];
    if (missedCount().due > 0) list = [...list, { label: 'Retry missed puzzles', launch: { type: 'puzzles', source: 'missed', levels: [], count: 10 } }];
  }
  return list.length ? list : AREAS[id].train.slice(-1);
}

/** Weakest measured areas first (unmeasured areas are not judged). `area.train` holds only drills that apply now. */
export function recommendations(limit = 3): Recommendation[] {
  const scores = areaScores().filter((a) => a.measured);
  scores.sort((a, b) => a.score - b.score || a.id.localeCompare(b.id));
  return scores
    .filter((s) => s.score < 85)
    .slice(0, limit)
    .map((s) => ({ area: { ...AREAS[s.id], train: trainFor(s.id) }, score: s, reason: s.recentFails[s.recentFails.length - 1] ?? AREAS[s.id].what }));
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
