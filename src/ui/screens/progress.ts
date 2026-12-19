// Progress and weaknesses: skill scores, concrete mistakes, and what to train next.
import { AREAS, areaScores, gameStats, recommendations, weakestThemes } from '../../training/weakness.ts';
import { THEME_NAMES } from '../../training/puzzlegen.ts';
import { themeAccuracy } from '../../training/puzzles.ts';
import { EXERCISES } from '../../training/exercises.ts';
import type { ExerciseId } from '../../training/exercises.ts';
import { botLevel } from '../../chess/bot.ts';
import { data } from '../../store.ts';
import { h } from '../dom.ts';
import { startSession } from '../session/run.ts';

const REASONS: Record<string, string> = {
  'no-such-piece': 'Moved a piece you no longer have',
  'no-piece-there': 'No piece on the square you named',
  'own-piece-on-target': 'Moved onto your own piece',
  geometry: 'Piece cannot move like that',
  blocked: 'Path was blocked',
  'nothing-to-capture': 'Pawn capture onto an empty square',
  'in-check': 'Ignored a check',
  pinned: 'Moved a pinned piece',
  'no-castle': 'Castling not possible',
};

const pct = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}%` : '–');

export function progressScreen(): HTMLElement {
  const root = h('div', { class: 'screen' });
  const scores = areaScores();
  const measured = scores.filter((s) => s.measured);

  const recs = recommendations(3);
  root.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'What to train next'),
      recs.length
        ? recs.map((r) =>
            h(
              'div',
              { class: 'rec' },
              h('div', {}, h('strong', {}, r.area.name), h('span', { class: 'score-pill' }, String(r.score.score))),
              h('div', { class: 'small' }, r.reason),
              h('div', { class: 'small muted' }, `Tip: ${r.area.tip}`),
              h('div', { class: 'rec-actions' }, ...r.area.train.map((t) => h('button', { class: 'btn small', type: 'button', onclick: () => void startSession(t.launch) }, t.label))),
            ),
          )
        : h('p', { class: 'muted' }, measured.length ? 'No clear weaknesses right now. Keep following the path!' : 'Do a few drills, puzzles or games and your weak spots will show up here.'),
    ),
  );

  root.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Skills'),
      h('p', { class: 'muted small' }, 'Scores combine drills, puzzles and every move of your blindfold games (blunders and illegal moves count most). Grey = not enough data yet.'),
      h(
        'div',
        { class: 'skills' },
        ...scores
          .slice()
          .sort((a, b) => (a.measured === b.measured ? a.score - b.score : a.measured ? -1 : 1))
          .map((s) =>
            h(
              'div',
              { class: `skill ${s.measured ? '' : 'unmeasured'}` },
              h('div', { class: 'skill-head' }, h('span', {}, AREAS[s.id].name), h('span', { class: 'skill-num' }, s.measured ? String(s.score) : '–')),
              h('div', { class: 'bar' }, h('div', { class: `bar-fill ${s.score < 60 ? 'low' : s.score < 80 ? 'mid' : 'high'}`, style: `width:${s.measured ? s.score : 0}%` })),
              h('div', { class: 'small muted' }, AREAS[s.id].what),
            ),
          ),
      ),
    ),
  );

  // Games
  const gs = gameStats();
  if (gs.games) {
    const per100 = (n: number, d: number) => (d ? (n / d) * 100 : 0).toFixed(1);
    const byBoards = Object.entries(gs.blunderRateByBoards)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([n, v]) => h('li', {}, `${n} board${Number(n) > 1 ? 's' : ''}: ${per100(v.blunders, v.moves)} blunders per 100 moves (${v.moves} moves)`));
    const byPhase = ['opening', 'middlegame', 'endgame']
      .filter((p) => gs.movesByPhase[p])
      .map((p) => h('li', {}, `${p[0].toUpperCase() + p.slice(1)}: ${per100(gs.blundersByPhase[p] ?? 0, gs.movesByPhase[p])} per 100 moves`));
    const illegal = Object.entries(gs.illegalByReason)
      .sort(([, a], [, b]) => b - a)
      .map(([r, n]) => h('li', {}, `${REASONS[r] ?? r}: ${n}`));
    root.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Blindfold games'),
        h(
          'div',
          { class: 'stat-row' },
          stat('Games', String(gs.results.win + gs.results.loss + gs.results.draw)),
          stat('Won', String(gs.results.win)),
          stat('Lost', String(gs.results.loss)),
          stat('Drawn', String(gs.results.draw)),
        ),
        h(
          'div',
          { class: 'stat-row' },
          stat('Hung pieces', String(gs.hung)),
          stat('Missed wins', String(gs.missedCaptures)),
          stat('Missed mates', String(gs.missedMates)),
          stat('Illegal tries', String(gs.illegal)),
        ),
        byBoards.length ? h('div', {}, h('h4', {}, 'Blunders by number of boards'), h('ul', { class: 'plain' }, byBoards)) : null,
        byPhase.length ? h('div', {}, h('h4', {}, 'Blunders by game phase'), h('ul', { class: 'plain' }, byPhase)) : null,
        illegal.length ? h('div', {}, h('h4', {}, 'Illegal move attempts'), h('ul', { class: 'plain' }, illegal)) : null,
      ),
    );
  }

  // Puzzles
  const acc = themeAccuracy();
  const themes = Object.entries(acc).filter(([, v]) => v.attempts > 0);
  if (themes.length) {
    const weak = new Set(weakestThemes(3).map((w) => w.theme));
    root.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Puzzle themes'),
        h(
          'table',
          { class: 'tbl' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Theme'), h('th', {}, 'Solved'), h('th', {}, 'Rate'))),
          h(
            'tbody',
            {},
            ...themes
              .sort(([, a], [, b]) => a.solved / a.attempts - b.solved / b.attempts)
              .map(([t, v]) => h('tr', { class: weak.has(t) ? 'weak' : '' }, h('td', {}, THEME_NAMES[t] ?? t), h('td', {}, `${v.solved}/${v.attempts}`), h('td', {}, pct(v.solved, v.attempts)))),
          ),
        ),
      ),
    );
  }

  // Drills
  const ex = Object.entries(data.exercises);
  if (ex.length) {
    root.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Drills'),
        h(
          'table',
          { class: 'tbl' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Drill'), h('th', {}, 'Accuracy'), h('th', {}, 'Avg time'), h('th', {}, 'Sessions'))),
          h(
            'tbody',
            {},
            ...ex.map(([id, s]) =>
              h('tr', {}, h('td', {}, EXERCISES[id as ExerciseId]?.title ?? id), h('td', {}, pct(s.correct, s.attempts)), h('td', {}, `${(s.timeMs / Math.max(1, s.attempts) / 1000).toFixed(1)}s`), h('td', {}, String(s.sessions))),
            ),
          ),
        ),
      ),
    );
  }

  // Recent games
  if (data.games.length) {
    root.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Recent games'),
        h(
          'ul',
          { class: 'games' },
          ...data.games
            .slice(-15)
            .reverse()
            .map((g) => {
              const res = g.boards.map((b) => (b.result === 'win' ? 'W' : b.result === 'loss' ? 'L' : b.result === 'draw' ? 'D' : '·')).join(' ');
              const blunders = g.boards.reduce((s, b) => s + b.analysis.filter((a) => a.kind === 'blunder').length, 0);
              return h(
                'li',
                {},
                h(
                  'a',
                  { href: `#/review/${g.id}` },
                  h('span', {}, new Date(g.t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })),
                  h('span', {}, `${g.boards.length > 1 ? `${g.boards.length} boards` : '1 board'} · ${botLevel(g.level).label}`),
                  h('span', { class: 'mono' }, res),
                  h('span', { class: 'muted' }, `${blunders} blunder${blunders === 1 ? '' : 's'}`),
                ),
              );
            }),
        ),
      ),
    );
  }
  return root;
}

function stat(label: string, value: string): HTMLElement {
  return h('div', { class: 'stat' }, h('div', { class: 'stat-num' }, value), h('div', { class: 'stat-label' }, label));
}
