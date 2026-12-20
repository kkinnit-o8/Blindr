// Puzzle bank tool.
//   node scripts/gen-puzzles.ts [scale]        regenerate the whole bank (slow)
//   node scripts/gen-puzzles.ts check          validate every puzzle, print theme counts
//   node scripts/gen-puzzles.ts retag          re-detect themes, drop invalid puzzles
//   node scripts/gen-puzzles.ts extend [n]     add about n puzzles per under-served theme
import { readFileSync, writeFileSync } from 'node:fs';
import { retag, tryGamePuzzle, tryPositionPuzzle, validatePuzzle } from '../src/training/puzzlegen.ts';
import type { Puzzle } from '../src/training/puzzlegen.ts';
import { mulberry32 } from '../src/util/rng.ts';

const FILE = new URL('../src/data/puzzles.json', import.meta.url);
const mode = process.argv[2] ?? '1';

function counts(list: Puzzle[]): Record<string, number> {
  const c: Record<string, number> = {};
  for (const p of list) for (const t of p.themes) c[`${p.kind}:${t}`] = (c[`${p.kind}:${t}`] ?? 0) + 1;
  return Object.fromEntries(Object.entries(c).sort());
}

function load(): Puzzle[] {
  return JSON.parse(readFileSync(FILE, 'utf8')) as Puzzle[];
}

function store(list: Puzzle[]): void {
  writeFileSync(FILE, JSON.stringify(list));
  console.log('total', list.length, counts(list));
}

if (mode === 'check' || mode === 'retag') {
  const out: Puzzle[] = [];
  let bad = 0;
  let changed = 0;
  for (const p of load()) {
    const errs = validatePuzzle(p);
    if (errs.length) {
      bad++;
      console.log('INVALID', p.id, errs.join('; '));
      continue;
    }
    const themes = retag(p);
    if (themes.join() !== p.themes.join()) changed++;
    out.push(mode === 'retag' ? { ...p, themes } : p);
  }
  console.log(`${bad} invalid, ${changed} with different themes under the current detector`);
  if (mode === 'retag') store(out);
  else console.log('total', out.length, counts(out));
} else if (mode === 'extend') {
  const per = Number(process.argv[3] ?? 24);
  const rng = mulberry32(20261220);
  const bank = load();
  const seen = new Set(bank.map((p) => p.id));
  const plan: ['position' | 'game', string, number[]][] = [
    ['position', 'discovered', [3, 4, 5]],
    ['position', 'pin', [3, 4, 5]],
    ['position', 'skewer', [3, 4, 5]],
    ['position', 'mate2', [3, 4, 5]],
    ['position', 'fork', [3, 4]],
  ];
  for (const [kind, theme, levels] of plan) {
    const t = Date.now();
    let made = 0;
    let attempts = 0;
    while (made < per && attempts < per * 20000) {
      const level = levels[made % levels.length];
      attempts++;
      const p = kind === 'position' ? tryPositionPuzzle(level, rng, { theme }) : tryGamePuzzle(level, rng, { theme });
      if (!p || seen.has(p.id) || validatePuzzle(p).length) continue;
      seen.add(p.id);
      bank.push(p);
      made++;
    }
    console.log(`${kind} ${theme}: +${made} in ${attempts} attempts, ${((Date.now() - t) / 1000).toFixed(1)}s`);
  }
  store(bank);
} else {
  const scale = Number(mode);
  const rng = mulberry32(20261219);
  const out: Puzzle[] = [];
  const seen = new Set<string>();
  const themeCap = (list: Puzzle[], theme: string): number => list.filter((p) => p.themes[0] === theme).length;
  const gen = (kind: 'position' | 'game', level: number, count: number): void => {
    const t = Date.now();
    const mine: Puzzle[] = [];
    let attempts = 0;
    while (mine.length < count && attempts < count * 4000) {
      attempts++;
      const p = kind === 'position' ? tryPositionPuzzle(level, rng) : tryGamePuzzle(level, rng);
      if (!p || seen.has(p.id) || validatePuzzle(p).length) continue;
      // Keep variety: limit plain "take the hanging piece" puzzles and mate-in-1s at tactic levels.
      const primary = p.themes.find((x) => x !== 'check' && x !== 'capture') ?? p.themes[0];
      if (kind === 'position' && level >= 3 && primary === 'hanging' && themeCap(mine, 'hanging') > count * 0.3) continue;
      if (kind === 'position' && level >= 3 && p.mate === 1 && mine.filter((q) => q.mate === 1).length > count * 0.15) continue;
      if (kind === 'position' && p.themes.includes('promotion') && mine.filter((q) => q.themes.includes('promotion')).length > count * 0.15) continue;
      seen.add(p.id);
      mine.push(p);
    }
    out.push(...mine);
    console.log(`${kind} L${level}: ${mine.length}/${count} in ${attempts} attempts, ${((Date.now() - t) / 1000).toFixed(1)}s`);
  };
  gen('position', 1, Math.round(70 * scale));
  gen('position', 2, Math.round(70 * scale));
  gen('position', 3, Math.round(90 * scale));
  gen('position', 4, Math.round(90 * scale));
  gen('position', 5, Math.round(70 * scale));
  gen('game', 1, Math.round(60 * scale));
  gen('game', 2, Math.round(60 * scale));
  gen('game', 3, Math.round(40 * scale));
  store(out);
}
