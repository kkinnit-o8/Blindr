// Free practice: any drill, puzzle set or game, any time.
import { EXERCISES } from '../../training/exercises.ts';
import type { ExerciseId } from '../../training/exercises.ts';
import { GAME_LEVELS, POSITION_LEVELS, THEME_NAMES } from '../../training/puzzlegen.ts';
import { BANK } from '../../training/puzzles.ts';
import { weakestThemes } from '../../training/weakness.ts';
import { BOT_LEVELS } from '../../chess/bot.ts';
import { h } from '../dom.ts';
import { startSession } from '../session/run.ts';
import type { Launch } from '../../training/types.ts';

const DRILL_ROUNDS: Record<ExerciseId, number> = { colors: 20, diagonals: 20, knight: 12, check: 12, memory: 5, tracking: 4, twoboard: 3 };

function select(options: [string, string][], value: string): HTMLSelectElement {
  return h('select', {}, ...options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
}

export function practiceScreen(): HTMLElement {
  const root = h('div', { class: 'screen' });

  // Games
  const boards = select(
    [
      ['1', '1 board'],
      ['2', '2 boards'],
      ['3', '3 boards'],
      ['4', '4 boards'],
    ],
    '1',
  );
  const level = select(
    BOT_LEVELS.map((l) => [l.id, l.label]),
    'b600',
  );
  const color = select(
    [
      ['white', 'White'],
      ['black', 'Black'],
      ['random', 'Random'],
      ['alternate', 'Alternate (simul)'],
    ],
    'white',
  );
  const peek = h('input', { type: 'checkbox', checked: true });
  root.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Play blindfold'),
      h('p', { class: 'muted' }, 'One game or a simul. The announcer reads each opponent move with its board number; you answer with your move.'),
      h('div', { class: 'form-grid' }, h('label', {}, 'Boards', boards), h('label', {}, 'Opponents', level), h('label', {}, 'Your colour', color), h('label', { class: 'check' }, peek, 'Allow peeking')),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () =>
            void startSession({
              type: 'game',
              boards: Number(boards.value),
              level: level.value,
              color: color.value as 'white',
              strict: peek.checked ? 'free' : 'nopeek',
            }),
        },
        'Start game',
      ),
    ),
  );

  // Puzzles
  const countBy = (kind: string, lvl: number) => BANK.filter((p) => p.kind === kind && p.level === lvl).length;
  const puzzleBtn = (label: string, sub: string, launch: Launch) =>
    h('button', { class: 'tile', type: 'button', onclick: () => void startSession(launch) }, h('div', { class: 'tile-title' }, label), h('div', { class: 'tile-sub' }, sub));
  const tiles = h('div', { class: 'tiles' });
  for (const [lvl, cfg] of Object.entries(POSITION_LEVELS))
    tiles.append(puzzleBtn(`Level ${lvl}`, `${cfg.label} · ${countBy('position', Number(lvl))} puzzles`, { type: 'puzzles', source: 'position', levels: [Number(lvl)], count: 10 }));
  for (const [lvl, cfg] of Object.entries(GAME_LEVELS))
    tiles.append(puzzleBtn(`Game ${lvl}`, `${cfg.label} · ${countBy('game', Number(lvl))} puzzles`, { type: 'puzzles', source: 'game', levels: [Number(lvl)], count: 8 }));
  const weak = weakestThemes(3);
  const themeTiles = h('div', { class: 'tiles' });
  for (const t of ['fork', 'pin', 'hanging', 'mate1', 'mate2', 'skewer', 'discovered', 'back-rank'])
    themeTiles.append(puzzleBtn(THEME_NAMES[t], 'Levels 2–5', { type: 'puzzles', source: 'position', levels: t.startsWith('mate') || t === 'back-rank' ? [2, 3, 4] : [3, 4, 5], count: 10, themes: [t] }));
  root.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Blindfold puzzles'),
      h('p', { class: 'muted' }, 'Position puzzles are read piece by piece. Game puzzles read the game from move one; then you find the tactic.'),
      weak.length
        ? h(
            'div',
            { class: 'weak-themes' },
            h('strong', {}, 'Your weakest themes: '),
            weak.map((w) => `${w.name} (${Math.round(w.rate * 100)}%)`).join(', '),
            ' ',
            h(
              'button',
              { class: 'btn small', type: 'button', onclick: () => void startSession({ type: 'puzzles', source: 'position', levels: [3, 4, 5], count: 10, themes: weak.map((w) => w.theme) }) },
              'Train these',
            ),
          )
        : null,
      tiles,
      h('h3', {}, 'By theme'),
      themeTiles,
    ),
  );

  // Drills
  const drills = h('div', { class: 'drills' });
  for (const def of Object.values(EXERCISES)) {
    const lvl = select(
      [
        ['1', 'Easy'],
        ['2', 'Medium'],
        ['3', 'Hard'],
      ],
      '1',
    );
    drills.append(
      h(
        'div',
        { class: 'drill' },
        h('div', { class: 'drill-head' }, h('strong', {}, def.title), h('span', { class: 'muted small' }, def.short)),
        h('p', { class: 'small' }, def.description),
        h(
          'div',
          { class: 'row' },
          lvl,
          h(
            'button',
            { class: 'btn small primary', type: 'button', onclick: () => void startSession({ type: 'exercise', exercise: def.id, rounds: DRILL_ROUNDS[def.id], level: Number(lvl.value) }) },
            'Start',
          ),
        ),
      ),
    );
  }
  root.append(h('section', { class: 'card' }, h('h2', {}, 'Drills'), drills));
  return root;
}
