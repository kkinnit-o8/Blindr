// Persistent app data (localStorage). Everything stays on the device.
import type { MoveAnalysis } from './chess/analysis.ts';

export type AreaId = 'geometry' | 'knight' | 'memory' | 'tracking' | 'checks' | 'hanging' | 'tactics' | 'mates' | 'multiboard' | 'speed';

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
  singleColor: 'white' | 'black' | 'random';
}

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
  singleColor: 'white',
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

export interface AppData {
  version: 1;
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
}

const KEY = 'blindr.v1';

function fresh(): AppData {
  return {
    version: 1,
    createdAt: Date.now(),
    settings: { ...DEFAULT_SETTINGS },
    path: {},
    exercises: {},
    puzzles: [],
    seenPuzzles: [],
    games: [],
    events: [],
    illegal: {},
    onboarded: false,
  };
}

function loadData(): AppData {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (!raw) return fresh();
    const d = JSON.parse(raw) as AppData;
    const base = fresh();
    return { ...base, ...d, settings: { ...DEFAULT_SETTINGS, ...(d.settings ?? {}) } };
  } catch {
    return fresh();
  }
}

export const data: AppData = loadData();

let timer: ReturnType<typeof setTimeout> | null = null;
export function save(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(saveNow, 150);
}

export function saveNow(): void {
  timer = null;
  // Keep storage bounded.
  if (data.events.length > 4000) data.events.splice(0, data.events.length - 4000);
  if (data.puzzles.length > 1500) data.puzzles.splice(0, data.puzzles.length - 1500);
  if (data.games.length > 150) data.games.splice(0, data.games.length - 150);
  if (data.seenPuzzles.length > 3000) data.seenPuzzles.splice(0, data.seenPuzzles.length - 3000);
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch (e) {
    console.warn('Could not save progress', e);
  }
}

export function addEvent(a: AreaId, ok: boolean, w = 1, d?: string): void {
  data.events.push({ a, ok: ok ? 1 : 0, t: Date.now(), ...(w !== 1 ? { w } : {}), ...(d ? { d } : {}) });
  save();
}

export function exportData(): string {
  return JSON.stringify(data, null, 2);
}

export function importData(json: string): void {
  const d = JSON.parse(json) as AppData;
  if (d.version !== 1 || !d.settings) throw new Error('Not a Blindr backup file');
  const base = fresh();
  Object.assign(data, base, d, { settings: { ...DEFAULT_SETTINGS, ...d.settings } });
  saveNow();
}

export function resetData(keepSettings = true): void {
  const settings = data.settings;
  Object.assign(data, fresh());
  if (keepSettings) data.settings = settings;
  saveNow();
}
