// Progress and weaknesses: activity, skill scores, concrete mistakes, and what to train next.
import { AREAS, areaScores, gameStats, recommendations, trainFor, weakestThemes } from '../../training/weakness.ts';
import { THEME_NAMES } from '../../training/puzzlegen.ts';
import { themeAccuracy } from '../../training/puzzles.ts';
import { EXERCISES } from '../../training/exercises.ts';
import type { ExerciseId } from '../../training/exercises.ts';
import { botLevel } from '../../chess/bot.ts';
import { data } from '../../store.ts';
import { h, svg } from '../dom.ts';
import { startSession } from '../session/run.ts';
import { icon } from '../icons.ts';
import { emptyState, fmtDate, fmtDuration, pill, ring, stat } from '../kit.ts';
import { calendar, recentMs, streak } from '../../training/activity.ts';
import { coreSteps, readinessInfo, trendOf } from '../model.ts';

export const ILLEGAL_REASONS: Record<string, string> = {
  'no-such-piece': 'Moved a piece you no longer have',
  'no-piece-there': 'No piece on the square you named',
  'own-piece-on-target': 'Moved onto your own piece',
  geometry: 'The piece cannot move like that',
  blocked: 'The path was blocked',
  'nothing-to-capture': 'Pawn capture onto an empty square',
  'in-check': 'Ignored a check',
  pinned: 'Moved a pinned piece',
  'no-castle': 'Castling was not possible',
};

const pct = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}%` : '–');
const GAMES_PAGE = 20;

export function progressScreen(): HTMLElement {
  const root = h('div', { class: 'screen progress' });
  root.append(h('div', { class: 'page-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'How you are doing'), h('h1', {}, 'Progress'), h('p', {}, 'Every drill answer, puzzle and game move is measured, so Blindr can tell you what to train.'))));

  const scores = areaScores();
  const measured = scores.filter((s) => s.measured);
  const hasData = measured.length > 0 || data.games.length > 0 || data.puzzles.length > 0 || Object.keys(data.exercises).length > 0;
  const core = coreSteps();
  const done = core.filter((s) => data.path[s.id]?.completedAt).length;
  const st = streak();
  const r = readinessInfo();
  const gs = gameStats();
  const sessionsPlayed = gs.results.win + gs.results.loss + gs.results.draw;

  root.append(
    h(
      'section',
      { class: 'card overview' },
      ring(r.score / 100, 112, 10, [h('div', { class: 'ring-num' }, String(r.score)), h('div', { class: 'ring-unit' }, 'readiness')], r.score >= 65 ? 'good' : ''),
      h(
        'div',
        { class: 'stats' },
        stat('Path steps', `${done}/${core.length}`),
        stat('Day streak', st.current, `Best: ${st.best}`),
        stat('This week', fmtDuration(recentMs(7)).replace('under 1 min', '0 min')),
        stat('Boards played', sessionsPlayed, 'Finished blindfold boards, simul boards counted one by one'),
        stat('Puzzles solved', data.puzzles.filter((p) => p.ok).length),
      ),
    ),
  );

  if (!hasData) {
    root.append(h('section', { class: 'card' }, emptyState('progress', 'Nothing measured yet', 'Do a drill, a few puzzles or a game. Your skill scores and weak spots appear here.', h('a', { class: 'btn primary', href: '#/path' }, 'Start the first step'))));
    root.append(activityCard());
    return root;
  }

  const left = h('div', {});
  const right = h('div', {});
  root.append(h('div', { class: 'cols even' }, left, right));

  // ----- what to train -----
  const recs = recommendations(3);
  left.append(
    h(
      'section',
      { class: 'card feature' },
      h('h2', {}, 'What to train next'),
      recs.length
        ? h(
            'div',
            { class: 'recs' },
            ...recs.map((rec) =>
              h(
                'div',
                { class: 'rec' },
                h('div', { class: 'row' }, h('strong', { class: 'grow' }, rec.area.name), pill(String(rec.score.score), rec.score.score < 50 ? 'bad' : '')),
                h('div', { class: 'small' }, rec.reason),
                h('div', { class: 'small muted' }, rec.area.tip),
                h('div', { class: 'rec-actions' }, ...trainFor(rec.area.id).map((t) => h('button', { class: 'btn small', type: 'button', onclick: () => void startSession(t.launch) }, t.label))),
              ),
            ),
          )
        : h('p', { class: 'muted' }, measured.length ? 'No clear weakness right now. Keep following the path.' : 'A few more drills, puzzles or games and your weak spots will show up here.'),
    ),
  );

  // ----- skills -----
  left.append(
    h(
      'section',
      { class: 'card' },
      h('h2', {}, 'Skills'),
      h('p', { class: 'muted small' }, 'Scores combine drills, puzzles and every move of your blindfold games. Blunders and illegal moves weigh most.'),
      h(
        'div',
        { class: 'skills' },
        ...scores
          .slice()
          .sort((a, b) => (a.measured === b.measured ? a.score - b.score : a.measured ? -1 : 1))
          .map((s) => {
            const trend = s.measured ? trendOf(s.id) : [];
            return h(
              'div',
              { class: `skill ${s.measured ? '' : 'unmeasured'}` },
              h('div', { class: 'skill-head' }, h('span', { class: 'grow' }, AREAS[s.id].name), trend.length > 1 ? sparkline(trend) : null, h('span', { class: 'skill-num num' }, s.measured ? String(s.score) : 'no data')),
              h('div', { class: 'bar', role: 'img', 'aria-label': s.measured ? `${s.score} out of 100` : 'Not measured yet' }, h('div', { class: `bar-fill ${s.score < 60 ? 'low' : s.score < 80 ? 'mid' : 'high'}`, style: `width:${s.measured ? s.score : 0}%` })),
              h('div', { class: 'small muted' }, AREAS[s.id].what),
            );
          }),
      ),
    ),
  );

  right.append(activityCard());

  // ----- games -----
  if (gs.games) {
    const per100 = (n: number, d: number): string => (d ? (n / d) * 100 : 0).toFixed(1);
    const byBoards = Object.entries(gs.blunderRateByBoards)
      .sort(([a], [b]) => Number(a) - Number(b))
      .map(([n, v]) => h('li', { class: 'row' }, h('span', { class: 'grow' }, `${n} board${Number(n) > 1 ? 's' : ''}`), h('span', { class: 'num' }, `${per100(v.blunders, v.moves)} per 100 moves`)));
    const byPhase = ['opening', 'middlegame', 'endgame'].filter((p) => gs.movesByPhase[p]).map((p) => h('li', { class: 'row' }, h('span', { class: 'grow' }, p[0].toUpperCase() + p.slice(1)), h('span', { class: 'num' }, `${per100(gs.blundersByPhase[p] ?? 0, gs.movesByPhase[p])} per 100 moves`)));
    const illegal = Object.entries(gs.illegalByReason)
      .sort(([, a], [, b]) => b - a)
      .map(([reason, n]) => h('li', { class: 'row' }, h('span', { class: 'grow' }, ILLEGAL_REASONS[reason] ?? reason), h('span', { class: 'num' }, String(n))));
    right.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Blindfold games'),
        h('div', { class: 'stats' }, stat('Won', gs.results.win), stat('Drawn', gs.results.draw), stat('Lost', gs.results.loss), stat('Hung pieces', gs.hung), stat('Missed wins', gs.missedCaptures), stat('Missed mates', gs.missedMates), stat('Illegal tries', gs.illegal), stat('Assists', gs.assists)),
        byBoards.length ? h('div', {}, h('h4', {}, 'Blunders by number of boards'), h('ul', { class: 'plain kv' }, byBoards)) : null,
        byPhase.length ? h('div', {}, h('h4', {}, 'Blunders by game phase'), h('ul', { class: 'plain kv' }, byPhase)) : null,
        illegal.length ? h('div', {}, h('h4', {}, 'Illegal move attempts'), h('ul', { class: 'plain kv' }, illegal)) : null,
      ),
    );
  }

  // ----- puzzles -----
  const themes = Object.entries(themeAccuracy()).filter(([, v]) => v.attempts > 0);
  if (themes.length) {
    const weak = new Set(weakestThemes(3).map((w) => w.theme));
    right.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Puzzle themes'),
        h(
          'div',
          { class: 'tbl-wrap' },
          h(
            'table',
            { class: 'tbl' },
            h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Theme'), h('th', { scope: 'col' }, 'Solved'), h('th', { scope: 'col' }, 'Rate'))),
            h(
              'tbody',
              {},
              ...themes
                .sort(([, a], [, b]) => a.solved / a.attempts - b.solved / b.attempts)
                .map(([t, v]) => h('tr', {}, h('td', {}, THEME_NAMES[t] ?? t, weak.has(t) ? h('span', { class: 'pill bad', style: 'margin-left:8px' }, 'weak') : null), h('td', { class: 'num' }, `${v.solved}/${v.attempts}`), h('td', { class: 'num' }, pct(v.solved, v.attempts)))),
            ),
          ),
        ),
      ),
    );
  }

  // ----- drills -----
  const ex = Object.entries(data.exercises);
  if (ex.length) {
    const bestSprint = (id: string): string => {
      const bests = Object.entries(data.sprints)
        .filter(([k]) => k.startsWith(`${id}:`))
        .map(([, v]) => v.best);
      return bests.length ? String(Math.max(...bests)) : '–';
    };
    left.append(
      h(
        'section',
        { class: 'card' },
        h('h2', {}, 'Drills'),
        h(
          'div',
          { class: 'tbl-wrap' },
          h(
            'table',
            { class: 'tbl' },
            h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Drill'), h('th', { scope: 'col' }, 'Accuracy'), h('th', { scope: 'col' }, 'Avg time'), h('th', { scope: 'col' }, 'Sessions'), h('th', { scope: 'col' }, 'Sprint best'))),
            h(
              'tbody',
              {},
              ...ex.map(([id, s]) =>
                h('tr', {}, h('td', {}, EXERCISES[id as ExerciseId]?.title ?? id), h('td', { class: 'num' }, pct(s.correct, s.attempts)), h('td', { class: 'num' }, `${(s.timeMs / Math.max(1, s.attempts) / 1000).toFixed(1)}s`), h('td', { class: 'num' }, String(s.sessions)), h('td', { class: 'num' }, bestSprint(id))),
              ),
            ),
          ),
        ),
      ),
    );
  }

  // ----- game list -----
  if (data.games.length) root.append(gamesCard());
  return root;
}

function sparkline(values: number[]): SVGElement {
  const w = 56;
  const ht = 18;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * (w - 2) + 1).toFixed(1)},${(ht - 1 - (Math.max(0, Math.min(100, v)) / 100) * (ht - 2)).toFixed(1)}`).join(' ');
  const el = svg('svg', { class: 'spark', width: w, height: ht, viewBox: `0 0 ${w} ${ht}` }, svg('polyline', { points: pts, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

function activityCard(): HTMLElement {
  const weeks = calendar(14);
  const goal = data.settings.dailyGoalMin * 60_000;
  const level = (ms: number): number => (ms < 60_000 ? 0 : ms < goal / 2 ? 1 : ms < goal ? 2 : 3);
  const days = weeks.flat().filter((d) => !d.future);
  const trained = days.filter((d) => d.ms >= 60_000).length;
  const total = days.reduce((s, d) => s + d.ms, 0);
  const grid = h('div', { class: 'heat', role: 'img', 'aria-label': `Trained on ${trained} of the last ${days.length} days, ${fmtDuration(total)} in total` });
  for (const col of weeks) grid.append(h('div', { class: 'heat-col' }, ...col.map((d) => h('span', { class: `heat-cell l${level(d.ms)} ${d.future ? 'future' : ''}`, title: d.future ? '' : `${fmtDate(new Date(`${d.key}T12:00`).getTime(), false)}: ${d.ms >= 60_000 ? fmtDuration(d.ms) : 'no training'}` }))));
  return h(
    'section',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, 'Activity'), h('span', { class: 'small muted' }, `${trained} days · ${fmtDuration(total)}`)),
    h('div', { class: 'heat-wrap' }, h('div', { class: 'heat-days', 'aria-hidden': 'true' }, ...['M', '', 'W', '', 'F', '', 'S'].map((d) => h('span', {}, d))), grid),
    h('div', { class: 'heat-legend small faint', 'aria-hidden': 'true' }, 'Less', h('span', { class: 'heat-cell l0' }), h('span', { class: 'heat-cell l1' }), h('span', { class: 'heat-cell l2' }), h('span', { class: 'heat-cell l3' }), `Goal (${data.settings.dailyGoalMin} min)`),
  );
}

function gamesCard(): HTMLElement {
  const all = data.games.slice().reverse();
  const list = h('ul', { class: 'games plain' });
  let shown = 0;
  const more = h('button', { class: 'btn small', type: 'button' }, 'Show older games');
  const add = (): void => {
    for (const g of all.slice(shown, shown + GAMES_PAGE)) {
      const blunders = g.boards.reduce((s, b) => s + b.analysis.filter((a) => a.kind === 'blunder').length, 0);
      list.append(
        h(
          'li',
          {},
          h(
            'a',
            { class: 'game-row', href: `#/review/${encodeURIComponent(g.id)}` },
            h('span', { class: 'game-results', 'aria-label': g.boards.map((b) => b.result).join(', ') }, ...g.boards.map((b) => h('span', { class: `res ${b.result}` }, b.result === 'win' ? 'W' : b.result === 'loss' ? 'L' : b.result === 'draw' ? 'D' : '–'))),
            h('span', { class: 'game-main' }, h('strong', {}, `${g.boards.length > 1 ? `${g.boards.length}-board simul` : 'Game'} vs ${botLevel(g.level).label}`), h('span', { class: 'small muted' }, `${fmtDate(g.t)} · ${blunders} blunder${blunders === 1 ? '' : 's'}`)),
            icon('chevronRight', 18),
          ),
        ),
      );
    }
    shown = Math.min(all.length, shown + GAMES_PAGE);
    more.classList.toggle('hidden', shown >= all.length);
  };
  more.addEventListener('click', add);
  add();
  return h('section', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'Your games'), h('span', { class: 'small muted' }, `${all.length} saved`)), list, more);
}
