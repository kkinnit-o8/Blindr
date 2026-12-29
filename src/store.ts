// Persistent app data (localStorage). Everything stays on the device.
//
// Whatever is read from storage or from a backup file goes through `normalize`,
// so a damaged or hand-edited blob can never crash a screen later on.
import type { MoveAnalysis } from './chess/analysis.ts';
import type { Launch } from './training/types.ts';

export type AreaId = 'geometry' | 'knight' | 'memory' | 'tracking' | 'checks' | 'hanging' | 'tactics' | 'mates' | 'multiboard' | 'speed';
export const AREA_IDS: readonly AreaId[] = ['geometry', 'knight', 'memory', 'tracking', 'checks', 'hanging', 'tactics', 'mates', 'multiboard', 'speed'];

export type ThemeMode = 'auto' | 'dark' | 'light';
export const THEME_MODES: readonly ThemeMode[] = ['auto', 'dark', 'light'];
export type BoardTheme = 'walnut' | 'slate' | 'forest' | 'rose';
export const BOARD_THEMES: readonly BoardTheme[] = ['walnut', 'slate', 'forest', 'rose'];
export type GameColor = 'white' | 'black' | 'random' | 'alternate';
const GAME_COLORS: readonly GameColor[] = ['white', 'black', 'random', 'alternate'];

/** What the Practice screen remembers between visits. */
/** Plane mode: typed games that work offline. */
export interface PlanePrefs {
  boards: number;
  level: string;
  color: GameColor;
  /** speak the opponent's moves (independent of the global voice setting) */
  sound: boolean;
}

export interface PracticePrefs {
  plane: PlanePrefs;
  boards: number;
  level: string;
  color: GameColor;
  peek: boolean;
  puzzleCount: number;
  drillLevel: Record<string, number>;
}

export interface Settings {
  voiceEnabled: boolean;
  voiceURI: string;
  rate: number;
  pitch: number;
  nato: boolean;
  lang: string;
  handsFree: boolean;
  listenWhileSpeaking: boolean;
  confirmMoves: boolean;
  readBackMoves: boolean;
  sounds: boolean;
  showText: boolean;
  botDelay: boolean;
  botResigns: boolean;
  showBoardAfterPuzzle: boolean;
  /** App colour scheme. 'auto' follows the device. */
  theme: ThemeMode;
  boardTheme: BoardTheme;
  /** Daily training goal in minutes. */
  dailyGoalMin: number;
  /** In practice games (peeking allowed), warn before a move that hangs a piece or allows mate. */
  blunderGuard: boolean;
  /** Pause a session when the app goes to the background and recap on return. */
  autoPause: boolean;
  /** Start sessions with the black "eyes closed" screen. */
  eyesClosed: boolean;
  practice: PracticePrefs;
}

export const DEFAULT_PLANE: PlanePrefs = { boards: 1, level: 'b600', color: 'white', sound: true };
export const DEFAULT_PRACTICE: PracticePrefs = { boards: 1, level: 'b600', color: 'white', peek: true, puzzleCount: 10, drillLevel: {}, plane: { ...DEFAULT_PLANE } };

export const DEFAULT_SETTINGS: Settings = {
  voiceEnabled: true,
  voiceURI: '',
  rate: 1,
  pitch: 1,
  nato: false,
  lang: 'en-US',
  handsFree: true,
  listenWhileSpeaking: false,
  confirmMoves: false,
  readBackMoves: true,
  sounds: true,
  showText: true,
  botDelay: true,
  botResigns: true,
  showBoardAfterPuzzle: true,
  theme: 'auto',
  boardTheme: 'walnut',
  dailyGoalMin: 10,
  blunderGuard: true,
  autoPause: true,
  eyesClosed: false,
  practice: { ...DEFAULT_PRACTICE, drillLevel: {}, plane: { ...DEFAULT_PLANE } },
};

export interface StatEvent {
  a: AreaId;
  ok: 0 | 1;
  t: number;
  /** weight of a failure (game blunders count more than a wrong drill answer) */
  w?: number;
  /** short detail for the report */
  d?: string;
}

export interface ExerciseStat {
  attempts: number;
  correct: number;
  timeMs: number;
  sessions: number;
  bestAccuracy: number;
}

export interface PuzzleRecord {
  id: string;
  ok: boolean;
  themes: string[];
  level: number;
  kind: 'position' | 'game';
  t: number;
  ms: number;
  assisted: boolean;
}

export interface IllegalAttempt {
  ply: number;
  text: string;
  reason: string;
  piece: number;
}

export interface BoardRecord {
  userColor: 0 | 1;
  sans: string[];
  result: 'win' | 'loss' | 'draw' | 'unfinished';
  reason: string;
  analysis: MoveAnalysis[];
  illegal: IllegalAttempt[];
  assists: number;
  peeks: number;
  undos: number;
  missedOpponentBlunders: number;
  opponentBlunders: number;
}

export interface GameRecord {
  id: string;
  t: number;
  level: string;
  boards: BoardRecord[];
  stepId?: string;
  durationMs: number;
}

export interface StepProgress {
  attempts: number;
  completedAt?: number;
  best?: string;
  lastResult?: string;
}

/** One day of training, keyed by local date (YYYY-MM-DD) in `AppData.activity`. */
export interface DayActivity {
  /** milliseconds spent in sessions */
  ms: number;
  /** sessions finished or stopped with at least one answer */
  n: number;
}

/** A puzzle the user failed, scheduled to come back (spaced repetition). */
export interface MissedPuzzle {
  /** timestamp when it is due again */
  due: number;
  /** index into the retry intervals (0 = first retry) */
  stage: number;
  fails: number;
}

/** Memory ladder progress. */
export interface LadderStat {
  /** most pieces rebuilt correctly */
  best: number;
  /** number of pieces to go on with */
  next: number;
  tries: number;
}

export interface SprintBest {
  /** most correct answers in one sprint */
  best: number;
  t: number;
  runs: number;
}

/** A game or simul in progress, checkpointed after every move so it survives a reload or the OS killing the app. */
export interface ActiveGame {
  launch: Extract<Launch, { type: 'game' }>;
  stepId?: string;
  started: number;
  /** play time so far, excluding time the app was closed */
  elapsedMs: number;
  /** index of the board whose turn it is in the simul rotation */
  turn: number;
  boards: ActiveBoard[];
  savedAt: number;
}

export interface ActiveBoard {
  rec: BoardRecord;
  done: boolean;
  losingStreak: number;
}

export interface AppData {
  version: 2;
  createdAt: number;
  settings: Settings;
  path: Record<string, StepProgress>;
  exercises: Record<string, ExerciseStat>;
  puzzles: PuzzleRecord[];
  seenPuzzles: string[];
  games: GameRecord[];
  events: StatEvent[];
  illegal: Record<string, number>;
  onboarded: boolean;
  activity: Record<string, DayActivity>;
  /** failed puzzles waiting for a retry, by puzzle id */
  missed: Record<string, MissedPuzzle>;
  /** sprint personal bests, keyed `${exerciseId}:${level}` */
  sprints: Record<string, SprintBest>;
  ladder: LadderStat;
  /** Drill lessons that were seen: exercise id -> time. */
  lessons: Record<string, number>;
  /** own-game mistakes already fixed in the mistake trainer, keyed `${gameId}:${boardIndex}:${ply}` -> timestamp */
  mistakesDone: Record<string, number>;
  active: ActiveGame | null;
  lastBackupAt: number;
  /** hints the user dismissed (install card, backup reminder...) -> timestamp */
  dismissed: Record<string, number>;
}

const KEY = 'blindr.v1';
const BACKUP_KEY = 'blindr.v1.bak';
const CORRUPT_KEY = 'blindr.v1.corrupt';
const EVENTS_PER_AREA = 300;

function fresh(): AppData {
  return {
    version: 2,
    createdAt: Date.now(),
    settings: { ...DEFAULT_SETTINGS, practice: { ...DEFAULT_PRACTICE, drillLevel: {}, plane: { ...DEFAULT_PLANE } } },
    path: {},
    exercises: {},
    puzzles: [],
    seenPuzzles: [],
    games: [],
    events: [],
    illegal: {},
    onboarded: false,
    activity: {},
    missed: {},
    sprints: {},
    ladder: { best: 0, next: 1, tries: 0 },
    lessons: {},
    mistakesDone: {},
    active: null,
    lastBackupAt: 0,
    dismissed: {},
  };
}

// ---------- validation ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, d: number, min = -Infinity, max = Infinity): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => ((list as readonly unknown[]).includes(v) ? (v as T) : d);
const strings = (v: unknown): string[] => arr(v).filter((x): x is string => typeof x === 'string');

function record<T>(v: unknown, each: (x: unknown, key: string) => T | null): Record<string, T> {
  const out: Record<string, T> = {};
  if (!isObj(v)) return out;
  for (const [k, x] of Object.entries(v)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    const r = each(x, k);
    if (r !== null) out[k] = r;
  }
  return out;
}

function normalizeSettings(v: unknown): Settings {
  const s = isObj(v) ? v : {};
  const d = DEFAULT_SETTINGS;
  const p = isObj(s.practice) ? s.practice : {};
  const pl = isObj(p.plane) ? p.plane : {};
  return {
    voiceEnabled: bool(s.voiceEnabled, d.voiceEnabled),
    voiceURI: str(s.voiceURI, d.voiceURI),
    rate: num(s.rate, d.rate, 0.5, 2),
    pitch: num(s.pitch, d.pitch, 0.5, 2),
    nato: bool(s.nato, d.nato),
    lang: str(s.lang, d.lang),
    handsFree: bool(s.handsFree, d.handsFree),
    listenWhileSpeaking: bool(s.listenWhileSpeaking, d.listenWhileSpeaking),
    confirmMoves: bool(s.confirmMoves, d.confirmMoves),
    readBackMoves: bool(s.readBackMoves, d.readBackMoves),
    sounds: bool(s.sounds, d.sounds),
    showText: bool(s.showText, d.showText),
    botDelay: bool(s.botDelay, d.botDelay),
    botResigns: bool(s.botResigns, d.botResigns),
    showBoardAfterPuzzle: bool(s.showBoardAfterPuzzle, d.showBoardAfterPuzzle),
    theme: oneOf(s.theme, THEME_MODES, d.theme),
    boardTheme: oneOf(s.boardTheme, BOARD_THEMES, d.boardTheme),
    dailyGoalMin: Math.round(num(s.dailyGoalMin, d.dailyGoalMin, 1, 180)),
    blunderGuard: bool(s.blunderGuard, d.blunderGuard),
    autoPause: bool(s.autoPause, d.autoPause),
    eyesClosed: bool(s.eyesClosed, d.eyesClosed),
    practice: {
      boards: Math.round(num(p.boards, DEFAULT_PRACTICE.boards, 1, 6)),
      level: str(p.level, DEFAULT_PRACTICE.level),
      // v1 kept the preferred colour in `singleColor`.
      color: oneOf(p.color ?? s.singleColor, GAME_COLORS, DEFAULT_PRACTICE.color),
      peek: bool(p.peek, DEFAULT_PRACTICE.peek),
      puzzleCount: Math.round(num(p.puzzleCount, DEFAULT_PRACTICE.puzzleCount, 3, 30)),
      drillLevel: record(p.drillLevel, (x) => (typeof x === 'number' ? Math.round(num(x, 1, 1, 3)) : null)),
      plane: {
        boards: Math.round(num(pl.boards, DEFAULT_PLANE.boards, 1, 6)),
        level: str(pl.level, DEFAULT_PLANE.level),
        color: oneOf(pl.color, GAME_COLORS, DEFAULT_PLANE.color),
        sound: bool(pl.sound, DEFAULT_PLANE.sound),
      },
    },
  };
}

const RESULTS = ['win', 'loss', 'draw', 'unfinished'] as const;
const KINDS = ['ok', 'inaccuracy', 'mistake', 'blunder'] as const;
const PHASES = ['opening', 'middlegame', 'endgame'] as const;

function normalizeAnalysis(v: unknown): MoveAnalysis | null {
  if (!isObj(v) || typeof v.ply !== 'number' || typeof v.san !== 'string') return null;
  return {
    ply: num(v.ply, 0, 0),
    san: v.san,
    bestSan: str(v.bestSan, ''),
    bestScore: num(v.bestScore, 0),
    playedScore: num(v.playedScore, 0),
    loss: num(v.loss, 0, 0),
    kind: oneOf(v.kind, KINDS, 'ok'),
    tags: strings(v.tags) as MoveAnalysis['tags'],
    phase: oneOf(v.phase, PHASES, 'middlegame'),
    note: str(v.note, ''),
  };
}

function normalizeBoard(v: unknown): BoardRecord | null {
  if (!isObj(v)) return null;
  return {
    userColor: v.userColor === 1 ? 1 : 0,
    sans: strings(v.sans),
    result: oneOf(v.result, RESULTS, 'unfinished'),
    reason: str(v.reason, ''),
    analysis: arr(v.analysis)
      .map(normalizeAnalysis)
      .filter((a): a is MoveAnalysis => a !== null),
    illegal: arr(v.illegal)
      .filter(isObj)
      .map((il) => ({ ply: num(il.ply, 0, 0), text: str(il.text, ''), reason: str(il.reason, ''), piece: num(il.piece, 0) })),
    assists: num(v.assists, 0, 0),
    peeks: num(v.peeks, 0, 0),
    undos: num(v.undos, 0, 0),
    missedOpponentBlunders: num(v.missedOpponentBlunders, 0, 0),
    opponentBlunders: num(v.opponentBlunders, 0, 0),
  };
}

function normalizeGame(v: unknown): GameRecord | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const boards = arr(v.boards)
    .map(normalizeBoard)
    .filter((b): b is BoardRecord => b !== null);
  if (!boards.length) return null;
  return { id: v.id, t: num(v.t, Date.now()), level: str(v.level, 'b600'), boards, ...(typeof v.stepId === 'string' ? { stepId: v.stepId } : {}), durationMs: num(v.durationMs, 0, 0) };
}

function normalizeActive(v: unknown): ActiveGame | null {
  if (!isObj(v) || !isObj(v.launch) || v.launch.type !== 'game') return null;
  const l = v.launch;
  const boards = arr(v.boards)
    .filter(isObj)
    .map((b) => {
      const rec = normalizeBoard(b.rec);
      return rec ? { rec, done: bool(b.done, false), losingStreak: num(b.losingStreak, 0, 0) } : null;
    })
    .filter((b): b is ActiveBoard => b !== null);
  if (!boards.length) return null;
  return {
    launch: {
      type: 'game',
      boards: boards.length,
      level: str(l.level, 'b600'),
      color: oneOf(l.color, GAME_COLORS, 'white'),
      strict: oneOf(l.strict, ['free', 'nopeek', 'pure'] as const, 'free'),
      ...(l.typed === true ? { typed: true } : {}),
    },
    ...(typeof v.stepId === 'string' ? { stepId: v.stepId } : {}),
    started: num(v.started, Date.now()),
    elapsedMs: num(v.elapsedMs, 0, 0),
    turn: Math.round(num(v.turn, 0, 0, boards.length - 1)),
    boards,
    savedAt: num(v.savedAt, Date.now()),
  };
}

/** Coerce anything (stored blob, imported backup, older version) into valid AppData. */
export function normalize(raw: unknown): AppData {
  const d = isObj(raw) ? raw : {};
  const ld = isObj(d.ladder) ? d.ladder : {};
  const base = fresh();
  const out: AppData = {
    version: 2,
    createdAt: num(d.createdAt, base.createdAt),
    settings: normalizeSettings(d.settings),
    path: record(d.path, (x) =>
      isObj(x)
        ? {
            attempts: num(x.attempts, 0, 0),
            ...(typeof x.completedAt === 'number' ? { completedAt: x.completedAt } : {}),
            ...(typeof x.best === 'string' ? { best: x.best } : {}),
            ...(typeof x.lastResult === 'string' ? { lastResult: x.lastResult } : {}),
          }
        : null,
    ),
    exercises: record(d.exercises, (x) =>
      isObj(x) ? { attempts: num(x.attempts, 0, 0), correct: num(x.correct, 0, 0), timeMs: num(x.timeMs, 0, 0), sessions: num(x.sessions, 0, 0), bestAccuracy: num(x.bestAccuracy, 0, 0, 1) } : null,
    ),
    puzzles: arr(d.puzzles)
      .filter(isObj)
      .filter((p) => typeof p.id === 'string')
      .map((p) => ({
        id: p.id as string,
        ok: bool(p.ok, false),
        themes: strings(p.themes),
        level: num(p.level, 1),
        kind: p.kind === 'game' ? ('game' as const) : ('position' as const),
        t: num(p.t, 0),
        ms: num(p.ms, 0, 0),
        assisted: bool(p.assisted, false),
      })),
    seenPuzzles: strings(d.seenPuzzles),
    games: arr(d.games)
      .map(normalizeGame)
      .filter((g): g is GameRecord => g !== null),
    events: arr(d.events)
      .filter(isObj)
      .filter((e) => (AREA_IDS as readonly unknown[]).includes(e.a))
      .map((e) => ({
        a: e.a as AreaId,
        ok: e.ok ? (1 as const) : (0 as const),
        t: num(e.t, 0),
        ...(typeof e.w === 'number' && e.w !== 1 ? { w: num(e.w, 1, 0, 20) } : {}),
        ...(typeof e.d === 'string' ? { d: e.d.slice(0, 300) } : {}),
      })),
    illegal: record(d.illegal, (x) => (typeof x === 'number' ? num(x, 0, 0) : null)),
    onboarded: bool(d.onboarded, false),
    activity: record(d.activity, (x, k) => (isObj(x) && /^\d{4}-\d{2}-\d{2}$/.test(k) ? { ms: num(x.ms, 0, 0), n: num(x.n, 0, 0) } : null)),
    missed: record(d.missed, (x) => (isObj(x) ? { due: num(x.due, 0), stage: Math.round(num(x.stage, 0, 0, 10)), fails: num(x.fails, 1, 0) } : null)),
    sprints: record(d.sprints, (x) => (isObj(x) ? { best: num(x.best, 0, 0), t: num(x.t, 0), runs: num(x.runs, 0, 0) } : null)),
    ladder: { best: Math.round(num(ld.best, 0, 0, 32)), next: Math.round(num(ld.next, 1, 1, 32)), tries: Math.round(num(ld.tries, 0, 0)) },
    lessons: record(d.lessons, (x) => (typeof x === 'number' && x > 0 ? x : null)),
    mistakesDone: record(d.mistakesDone, (x) => (typeof x === 'number' ? x : null)),
    active: normalizeActive(d.active),
    lastBackupAt: num(d.lastBackupAt, 0, 0),
    dismissed: record(d.dismissed, (x) => (typeof x === 'number' ? x : null)),
  };
  // Data saved by the first version has neither of these: don't greet a returning user as
  // a newcomer, and rebuild the daily log from the history that is there.
  const hasHistory = out.games.length > 0 || out.puzzles.length > 0 || out.events.length > 0 || Object.keys(out.path).length > 0;
  if (typeof d.onboarded !== 'boolean') out.onboarded = hasHistory;
  if (!isObj(d.activity) && hasHistory) out.activity = activityFromHistory(out);
  return out;
}

/**
 * An estimate of past training time per day, from the timestamps of answers, puzzles and games:
 * answers less than five minutes apart belong to one session.
 */
function activityFromHistory(d: AppData): AppData['activity'] {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const keyOf = (t: number): string => {
    const x = new Date(t);
    return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
  };
  const stamps: number[] = [];
  const extra = new Map<string, number>();
  for (const e of d.events) if (e.t > 0) stamps.push(e.t);
  for (const p of d.puzzles) {
    if (!(p.t > 0)) continue;
    stamps.push(p.t);
    extra.set(keyOf(p.t), (extra.get(keyOf(p.t)) ?? 0) + Math.min(Math.max(p.ms, 0), 600_000));
  }
  for (const g of d.games) {
    if (!(g.t > 0)) continue;
    stamps.push(g.t);
    extra.set(keyOf(g.t), (extra.get(keyOf(g.t)) ?? 0) + Math.min(Math.max(g.durationMs, 0), 3 * 3600_000));
  }
  stamps.sort((a, b) => a - b);
  const out: AppData['activity'] = {};
  let prev = 0;
  for (const t of stamps) {
    const day = (out[keyOf(t)] ??= { ms: 0, n: 0 });
    const gap = t - prev;
    if (prev && gap < 300_000 && keyOf(prev) === keyOf(t)) day.ms += gap;
    else day.n++;
    prev = t;
  }
  for (const [k, ms] of extra) if (out[k]) out[k].ms = Math.min(Math.max(out[k].ms, ms), 3 * 3600_000);
  return out;
}

// ---------- load / save ----------

const hasStorage = typeof localStorage !== 'undefined';

function loadData(): AppData {
  if (!hasStorage) return fresh();
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    return normalize(JSON.parse(raw));
  } catch {
    // Keep the unreadable blob so it can be recovered by hand instead of silently replacing it.
    try {
      if (raw) localStorage.setItem(CORRUPT_KEY, raw);
    } catch {
      /* ignore */
    }
    return fresh();
  }
}

export const data: AppData = loadData();

let timer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;
let lastWritten = '';
/** True when the last write to storage failed (quota or private mode). */
export let saveFailed = false;

type Listener = () => void;
const changeListeners = new Set<Listener>();
const failListeners = new Set<Listener>();

/** Called when the data was replaced from outside (another tab, an import). */
export function onExternalChange(fn: Listener): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

/** Called when saving to storage starts failing. */
export function onSaveFailed(fn: Listener): () => void {
  failListeners.add(fn);
  return () => failListeners.delete(fn);
}

export function save(): void {
  dirty = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(saveNow, 150);
}

/** Keep storage bounded. Events are trimmed per skill area so a rarely trained area keeps its history. */
function trim(): void {
  if (data.events.length > EVENTS_PER_AREA) {
    const count: Partial<Record<AreaId, number>> = {};
    const keep: StatEvent[] = [];
    for (let i = data.events.length - 1; i >= 0; i--) {
      const e = data.events[i];
      const n = (count[e.a] = (count[e.a] ?? 0) + 1);
      if (n <= EVENTS_PER_AREA) keep.push(e);
    }
    if (keep.length !== data.events.length) data.events = keep.reverse();
  }
  if (data.puzzles.length > 1500) data.puzzles.splice(0, data.puzzles.length - 1500);
  if (data.games.length > 150) data.games.splice(0, data.games.length - 150);
  if (data.seenPuzzles.length > 3000) data.seenPuzzles.splice(0, data.seenPuzzles.length - 3000);
  const days = Object.keys(data.activity);
  if (days.length > 800) for (const k of days.sort().slice(0, days.length - 800)) delete data.activity[k];
}

function write(): boolean {
  try {
    const json = JSON.stringify(data);
    localStorage.setItem(KEY, json);
    lastWritten = json;
    return true;
  } catch {
    return false;
  }
}

export function saveNow(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  dirty = false;
  if (!hasStorage) return;
  trim();
  let ok = write();
  if (!ok) {
    // Probably out of quota: drop the bulkiest history (old game analysis, then old games) and retry.
    for (const g of data.games.slice(0, Math.max(0, data.games.length - 30))) for (const b of g.boards) b.analysis = b.analysis.filter((a) => a.kind !== 'ok');
    ok = write();
    if (!ok) {
      data.games.splice(0, Math.floor(data.games.length / 2));
      data.puzzles.splice(0, Math.floor(data.puzzles.length / 2));
      ok = write();
    }
  }
  if (!ok && !saveFailed) {
    saveFailed = true;
    console.warn('Could not save progress');
    failListeners.forEach((f) => f());
  } else if (ok) saveFailed = false;
}

/** Write pending changes immediately (the page is being hidden or closed). */
export function flush(): void {
  if (dirty) saveNow();
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
  // Another tab or window of the app saved: adopt its data unless we have unsaved changes of our own.
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue || e.newValue === lastWritten || dirty) return;
    try {
      Object.assign(data, normalize(JSON.parse(e.newValue)));
      lastWritten = e.newValue;
      changeListeners.forEach((f) => f());
    } catch {
      /* ignore a half-written value */
    }
  });
}

export function addEvent(a: AreaId, ok: boolean, w = 1, d?: string): void {
  data.events.push({ a, ok: ok ? 1 : 0, t: Date.now(), ...(w !== 1 ? { w } : {}), ...(d ? { d } : {}) });
  save();
}

// ---------- backup ----------

export function exportData(): string {
  return JSON.stringify(data, null, 2);
}

export interface BackupSummary {
  games: number;
  puzzles: number;
  steps: number;
  createdAt: number;
}

/** Parse and validate a backup without applying it. Throws when it is not a Blindr backup. */
export function readBackup(json: string): { data: AppData; summary: BackupSummary } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (!isObj(raw) || (raw.version !== 1 && raw.version !== 2) || !isObj(raw.settings)) throw new Error('This is not a Blindr backup file.');
  const d = normalize(raw);
  return { data: d, summary: { games: d.games.length, puzzles: d.puzzles.length, steps: Object.values(d.path).filter((p) => p.completedAt).length, createdAt: d.createdAt } };
}

/** Replace everything with a backup. The previous data is kept once under a backup key. */
export function importData(json: string): BackupSummary {
  const { data: d, summary } = readBackup(json);
  try {
    if (hasStorage) localStorage.setItem(BACKUP_KEY, JSON.stringify(data));
  } catch {
    /* no room for a safety copy */
  }
  // A game in progress belongs to the device it was played on.
  d.active = null;
  Object.assign(data, d);
  saveNow();
  changeListeners.forEach((f) => f());
  return summary;
}

export function resetData(keepSettings = true): void {
  const settings = data.settings;
  const onboarded = data.onboarded;
  Object.assign(data, fresh());
  if (keepSettings) {
    data.settings = settings;
    data.onboarded = onboarded;
  }
  saveNow();
  changeListeners.forEach((f) => f());
}
