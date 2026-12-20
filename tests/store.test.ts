import { describe, expect, it } from 'vitest';
import { normalize } from '../src/store.ts';

const day = 86_400_000;
const noon = new Date(2026, 5, 10, 12).getTime();

/** What the first version of the app stored: no onboarded flag, no daily log. */
function v1(): Record<string, unknown> {
  return {
    version: 1,
    createdAt: noon - 30 * day,
    settings: { rate: 1.2, singleColor: 'black' },
    path: { colors: { attempts: 2, completedAt: noon - 3 * day } },
    exercises: {},
    puzzles: [{ id: 'p1', ok: true, themes: ['fork'], level: 2, kind: 'position', t: noon - day, ms: 90_000, assisted: false }],
    seenPuzzles: ['p1'],
    games: [],
    events: [0, 20_000, 50_000, 80_000].map((dt) => ({ a: 'geometry', ok: 1, t: noon + dt })),
    illegal: {},
  };
}

describe('data from the first version', () => {
  it('keeps the progress and the settings', () => {
    const d = normalize(v1());
    expect(d.version).toBe(2);
    expect(d.path.colors.completedAt).toBe(noon - 3 * day);
    expect(d.puzzles).toHaveLength(1);
    expect(d.events).toHaveLength(4);
    expect(d.settings.rate).toBe(1.2);
    expect(d.settings.practice.color).toBe('black');
  });

  it('does not greet a returning user as a newcomer', () => {
    expect(normalize(v1()).onboarded).toBe(true);
    expect(normalize({}).onboarded).toBe(false);
    expect(normalize({ ...v1(), onboarded: false }).onboarded).toBe(false);
  });

  it('rebuilds the daily log from the history', () => {
    const days = Object.values(normalize(v1()).activity);
    expect(days).toHaveLength(2);
    // one drill session of 80 seconds, one 90-second puzzle the day before
    expect(days.map((x) => x.ms).sort((a, b) => a - b)).toEqual([80_000, 90_000]);
    expect(days.every((x) => x.n === 1)).toBe(true);
  });

  it('leaves an existing daily log alone', () => {
    const d = normalize({ ...v1(), activity: { '2026-06-01': { ms: 120_000, n: 1 } } });
    expect(Object.keys(d.activity)).toEqual(['2026-06-01']);
    expect(normalize({}).activity).toEqual({});
  });
});
