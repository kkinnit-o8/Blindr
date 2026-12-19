// Generates the bundled puzzle bank: node scripts/gen-puzzles.ts [scale]
import { writeFileSync } from 'node:fs';
import { tryGamePuzzle, tryPositionPuzzle } from '../src/training/puzzlegen.ts';
import type { Puzzle } from '../src/training/puzzlegen.ts';
import { mulberry32 } from '../src/util/rng.ts';

const scale = Number(process.argv[2] ?? 1);
const rng = mulberry32(20261219);
const out: Puzzle[] = [];
const seen = new Set<string>();

function themeCap(list: Puzzle[], theme: string): number {
  return list.filter((p) => p.themes[0] === theme || (theme === 'hanging' && p.themes.length === 1 && p.themes[0] === 'hanging')).length;
}

function gen(kind: 'position' | 'game', level: number, count: number): void {
  const t = Date.now();
  const mine: Puzzle[] = [];
  let attempts = 0;
  while (mine.length < count && attempts < count * 4000) {
    attempts++;
    const p = kind === 'position' ? tryPositionPuzzle(level, rng) : tryGamePuzzle(level, rng);
    if (!p || seen.has(p.id)) continue;
    // Keep variety: limit plain "take the hanging piece" puzzles and mate-in-1s at tactic levels.
    const primary = p.themes.find((x) => x !== 'check' && x !== 'capture') ?? p.themes[0];
    if (kind === 'position' && level >= 3 && primary === 'hanging' && themeCap(mine, 'hanging') > count * 0.3) continue;
    if (kind === 'position' && level >= 3 && p.mate === 1 && mine.filter((q) => q.mate === 1).length > count * 0.15) continue;
    if (kind === 'position' && p.themes.includes('promotion') && mine.filter((q) => q.themes.includes('promotion')).length > count * 0.15) continue;
    seen.add(p.id);
    mine.push(p);
  }
  out.push(...mine);
  const themes: Record<string, number> = {};
  for (const p of mine) for (const th of p.themes) themes[th] = (themes[th] ?? 0) + 1;
  console.log(`${kind} L${level}: ${mine.length}/${count} in ${attempts} attempts, ${((Date.now() - t) / 1000).toFixed(1)}s`, JSON.stringify(themes));
}

gen('position', 1, Math.round(70 * scale));
gen('position', 2, Math.round(70 * scale));
gen('position', 3, Math.round(90 * scale));
gen('position', 4, Math.round(90 * scale));
gen('position', 5, Math.round(70 * scale));
gen('game', 1, Math.round(60 * scale));
gen('game', 2, Math.round(60 * scale));
gen('game', 3, Math.round(40 * scale));

writeFileSync(new URL('../src/data/puzzles.json', import.meta.url), JSON.stringify(out));
console.log('total', out.length);
