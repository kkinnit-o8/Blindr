// Free practice: games and simuls, puzzles, drills and sprints. Choices are remembered.
import { BOT_LEVELS } from '../../chess/bot.ts';
import { EXERCISES } from '../../training/exercises.ts';
import { GAME_LEVELS, POSITION_LEVELS, THEME_NAMES } from '../../training/puzzlegen.ts';
import { BANK } from '../../training/puzzles.ts';
import { weakestThemes } from '../../training/weakness.ts';
import type { Launch } from '../../training/types.ts';
import { data, save } from '../../store.ts';
import type { GameColor } from '../../store.ts';
import { h } from '../dom.ts';
import type { Child } from '../dom.ts';
import { startSession } from '../session/run.ts';
import { icon } from '../icons.ts';
import type { IconName } from '../icons.ts';
import { pill, segmented, switchInput } from '../kit.ts';
import { drillOrder, levelCounts, missedInfo, mistakesOpen } from '../model.ts';

const THEME_ORDER = ['fork', 'pin', 'skewer', 'hanging', 'discovered', 'mate1', 'mate2', 'back-rank', 'promotion'];

export function practiceScreen(): HTMLElement {
  const prefs = data.settings.practice;
  const root = h('div', { class: 'screen practice' });
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'Free training'), h('h1', {}, 'Practice'), h('p', {}, 'Play, solve and drill in any order. Nothing here is locked, and everything feeds your skill scores.'))));

  const left = h('div', {});
  const right = h('div', {});
  root.append(h('div', { class: 'cols even' }, left, right));

  // ----- play -----
  const altNote = h('p', { class: 'small muted' });
  const updateNote = (): void => {
    altNote.textContent =
      prefs.color === 'alternate' ? (prefs.boards > 1 ? 'You get White on odd boards and Black on even boards.' : 'With one board, "Alternate" gives you White.') : prefs.boards > 1 ? 'Moves are announced with their board number; you answer board by board.' : 'One game, announced move by move.';
  };
  updateNote();
  const set = <K extends keyof typeof prefs>(k: K, v: (typeof prefs)[K]): void => {
    prefs[k] = v;
    save();
    updateNote();
  };
  const levelSel = h(
    'select',
    { id: 'practice-level', onchange: (e: Event) => set('level', (e.target as HTMLSelectElement).value) },
    ...BOT_LEVELS.map((l) => h('option', { value: l.id, selected: l.id === prefs.level }, l.label)),
  );
  left.append(
    h(
      'section',
      { class: 'card feature play-card' },
      h('div', { class: 'card-head' }, h('h2', {}, 'Play blindfold'), icon('swords', 22)),
      h('p', { class: 'muted' }, 'One game or a simul against computer opponents that play like club beginners.'),
      h(
        'div',
        { class: 'form-grid' },
        field(
          'Boards',
          segmented(
            'Boards',
            [1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })),
            String(prefs.boards),
            (v) => set('boards', Number(v)),
            true,
          ),
        ),
        h('div', { class: 'field' }, h('label', { class: 'field-label', for: 'practice-level' }, 'Opponents'), levelSel),
        field(
          'Your colour',
          segmented<GameColor>(
            'Your colour',
            [
              { value: 'white', label: 'White' },
              { value: 'black', label: 'Black' },
              { value: 'random', label: 'Random' },
              { value: 'alternate', label: 'Alternate' },
            ],
            prefs.color,
            (v) => set('color', v),
            true,
          ),
          'wide',
        ),
        h(
          'label',
          { class: 'switch-row wide' },
          h('span', {}, h('strong', {}, 'Allow peeking'), h('span', { class: 'small muted' }, 'Lets you say "show board" and ask for hints. Turn off for a strict game.')),
          switchInput(prefs.peek, (v) => set('peek', v)),
        ),
      ),
      altNote,
      h(
        'button',
        {
          class: 'btn primary big',
          type: 'button',
          onclick: () => void startSession({ type: 'game', boards: prefs.boards, level: prefs.level, color: prefs.color, strict: prefs.peek ? 'free' : 'nopeek' }),
        },
        icon('play', 18),
        'Start game',
      ),
    ),
  );

  // ----- drills -----
  const drills = h('div', { class: 'drills' });
  for (const id of drillOrder()) {
    const def = EXERCISES[id];
    if (!def) continue;
    let level = Math.min(3, Math.max(1, prefs.drillLevel[id] ?? 1));
    const best = h('span', { class: 'small faint drill-best' });
    const showBest = (): void => {
      const b = data.sprints[`${id}:${level}`];
      best.textContent = b ? `Sprint best: ${b.best}` : '';
    };
    showBest();
    drills.append(
      h(
        'div',
        { class: 'drill' },
        h('div', { class: 'drill-head' }, h('strong', {}, def.title), h('span', { class: 'small muted' }, def.short)),
        h('p', { class: 'small muted' }, def.description),
        h(
          'div',
          { class: 'drill-controls' },
          segmented(
            `${def.title} difficulty`,
            [
              { value: '1', label: 'Easy' },
              { value: '2', label: 'Medium' },
              { value: '3', label: 'Hard' },
            ],
            String(level),
            (v) => {
              level = Number(v);
              prefs.drillLevel[id] = level;
              save();
              showBest();
            },
          ),
          h('div', { class: 'drill-buttons' }, best, def.sprintable ? h('button', { class: 'btn small', type: 'button', title: 'As many right answers as you can in 60 seconds', onclick: () => void startSession({ type: 'exercise', exercise: id, rounds: def.rounds, level, sprintSec: 60 }) }, icon('bolt', 16), 'Sprint') : null, h('button', { class: 'btn small primary', type: 'button', 'aria-label': `Start ${def.title}`, onclick: () => void startSession({ type: 'exercise', exercise: id, rounds: def.rounds, level }) }, 'Start')),
        ),
      ),
    );
  }
  left.append(h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'Drills'), icon('bolt', 22)), h('p', { class: 'muted' }, 'Short exercises for the building blocks. Sprints give you 60 seconds to beat your own record.'), drills));

  // ----- puzzles -----
  const count = (): number => prefs.puzzleCount;
  const tile = (title: string, sub: Child, launch: () => Launch, ic?: IconName, badge?: HTMLElement | null): HTMLElement =>
    h('button', { class: 'tile', type: 'button', onclick: () => void startSession(launch()) }, h('div', { class: 'tile-title' }, ic ? icon(ic, 18) : null, title, badge ?? null), h('div', { class: 'tile-sub' }, sub));

  const posCounts = levelCounts('position');
  const gameCounts = levelCounts('game');
  const posTiles = h('div', { class: 'tiles' });
  for (const [lvl, cfg] of Object.entries(POSITION_LEVELS)) posTiles.append(tile(`Level ${lvl}`, `${cfg.label} · ${posCounts[Number(lvl)] ?? 0} puzzles`, () => ({ type: 'puzzles', source: 'position', levels: [Number(lvl)], count: count() })));
  const gameTiles = h('div', { class: 'tiles' });
  for (const [lvl, cfg] of Object.entries(GAME_LEVELS)) gameTiles.append(tile(`Game ${lvl}`, `${cfg.label} · ${gameCounts[Number(lvl)] ?? 0} puzzles`, () => ({ type: 'puzzles', source: 'game', levels: [Number(lvl)], count: Math.min(count(), 10) })));

  const themeLevels = (t: string): number[] => (t.startsWith('mate') || t === 'back-rank' ? [2, 3, 4] : [3, 4, 5]);
  const available = (t: string): number => {
    const lv = themeLevels(t);
    return BANK.filter((p) => p.kind === 'position' && lv.includes(p.level) && p.themes.includes(t)).length;
  };
  const themeTiles = h('div', { class: 'tiles' });
  for (const t of THEME_ORDER) {
    const n = available(t);
    if (n < 3) continue; // a tile that cannot fill a session would be a lie
    themeTiles.append(tile(THEME_NAMES[t] ?? t, `${n} puzzles`, () => ({ type: 'puzzles', source: 'position', levels: themeLevels(t), count: count(), themes: [t] })));
  }

  const missed = missedInfo();
  const mistakes = mistakesOpen();
  const personal = h('div', { class: 'tiles two' });
  personal.append(
    tile('Your mistakes', mistakes ? `${mistakes} from your own games` : 'Blunders from your games show up here', () => ({ type: 'puzzles', source: 'mistakes', levels: [], count: Math.min(count(), Math.max(1, mistakes)) }), 'target', mistakes ? pill(String(mistakes), 'accent') : null),
    tile('Missed puzzles', missed.total ? `${missed.due} due now · ${missed.total} waiting` : 'Puzzles you miss come back later', () => ({ type: 'puzzles', source: 'missed', levels: [], count: Math.min(count(), Math.max(1, missed.due)) }), 'repeat', missed.due ? pill(`${missed.due} due`, 'accent') : null),
  );
  if (!mistakes) (personal.children[0] as HTMLButtonElement).disabled = true;
  if (!missed.due) (personal.children[1] as HTMLButtonElement).disabled = true;

  const weak = weakestThemes(3);
  right.append(
    h(
      'section',
      { class: 'card' },
      h('div', { class: 'card-head' }, h('h2', {}, 'Blindfold puzzles'), icon('puzzle', 22)),
      h('p', { class: 'muted' }, 'Position puzzles are read piece by piece. Game puzzles read a game from move one, then you find the tactic.'),
      h(
        'div',
        { class: 'field inline' },
        h('span', { class: 'field-label' }, 'Puzzles per session'),
        segmented(
          'Puzzles per session',
          [5, 10, 15, 20].map((n) => ({ value: String(n), label: String(n) })),
          String([5, 10, 15, 20].includes(prefs.puzzleCount) ? prefs.puzzleCount : 10),
          (v) => set('puzzleCount', Number(v)),
        ),
      ),
      weak.length
        ? h(
            'div',
            { class: 'banner' },
            icon('target', 22),
            h('div', { class: 'banner-body' }, h('div', { class: 'banner-title' }, 'Your weakest themes'), h('div', { class: 'banner-text' }, weak.map((w) => `${w.name} (${Math.round(w.rate * 100)}%)`).join(', '))),
            h('div', { class: 'banner-actions' }, h('button', { class: 'btn small primary', type: 'button', onclick: () => void startSession({ type: 'puzzles', source: 'position', levels: [3, 4, 5], count: count(), themes: weak.map((w) => w.theme) }) }, 'Train these')),
          )
        : null,
      h('h3', {}, 'From your own play'),
      personal,
      h('h3', {}, 'By difficulty'),
      posTiles,
      h('h3', {}, 'From a whole game'),
      gameTiles,
      themeTiles.childElementCount ? h('h3', {}, 'By theme') : null,
      themeTiles.childElementCount ? themeTiles : null,
    ),
  );
  return root;
}

function field(label: string, control: HTMLElement, cls = ''): HTMLElement {
  return h('div', { class: `field ${cls}` }, h('span', { class: 'field-label' }, label), control);
}
