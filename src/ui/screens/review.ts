// Review a finished blindfold game: step through the moves, see every blunder explained.
import { Game } from '../../chess/game.ts';
import { botLevel } from '../../chess/bot.ts';
import { data } from '../../store.ts';
import type { BoardRecord } from '../../store.ts';
import { h, clear } from '../dom.ts';
import { boardSvg } from '../boardview.ts';

const RESULT = { win: 'You won', loss: 'You lost', draw: 'Draw', unfinished: 'Unfinished' } as const;

export function reviewScreen(id: string): HTMLElement {
  const rec = data.games.find((g) => g.id === id);
  const root = h('div', { class: 'screen' });
  root.append(h('a', { href: '#/progress', class: 'back' }, '← Progress'));
  if (!rec) {
    root.append(h('p', {}, 'Game not found.'));
    return root;
  }
  root.append(
    h(
      'h2',
      {},
      `${rec.boards.length > 1 ? `${rec.boards.length}-board simul` : 'Blindfold game'} vs ${botLevel(rec.level).label}`,
      h('div', { class: 'muted small' }, `${new Date(rec.t).toLocaleString()} · ${Math.round(rec.durationMs / 60000)} min`),
    ),
  );
  rec.boards.forEach((b, i) => root.append(boardReview(b, rec.boards.length > 1 ? i + 1 : 0)));
  return root;
}

function boardReview(b: BoardRecord, n: number): HTMLElement {
  let game: Game;
  try {
    game = Game.fromSans(b.sans);
  } catch {
    return h('section', { class: 'card' }, h('p', {}, 'Could not replay this game.'));
  }
  const fens = [game.startFen, ...game.history.map((_, i) => (i + 1 < game.history.length ? game.history[i + 1].fenBefore : game.pos.toFEN()))];
  const anaByPly = new Map(b.analysis.map((a) => [a.ply, a]));
  let ply = game.history.length;
  const boardEl = h('div', { class: 'review-board' });
  const noteEl = h('div', { class: 'review-note' });
  const movesEl = h('div', { class: 'review-moves' });

  const render = () => {
    clear(boardEl);
    const last = game.history[ply - 1];
    boardEl.append(boardSvg(fens[ply], { flip: b.userColor === 1, highlight: last ? [last.move.from, last.move.to] : [] }));
    const a = last ? anaByPly.get(ply - 1) : undefined;
    noteEl.textContent = a && a.kind !== 'ok' ? `${a.kind === 'blunder' ? '??' : a.kind === 'mistake' ? '?' : '?!'} ${a.note || `Better was ${a.bestSan}.`}` : last ? `${Math.ceil(ply / 2)}${last.color === 0 ? '.' : '...'} ${last.san}` : 'Start position';
    noteEl.className = `review-note ${a?.kind ?? ''}`;
    movesEl.querySelectorAll('.mv').forEach((el) => el.classList.toggle('cur', Number((el as HTMLElement).dataset.ply) === ply));
  };

  game.history.forEach((m, i) => {
    if (m.color === 0) movesEl.append(h('span', { class: 'mv-num' }, `${Math.floor(i / 2) + 1}.`));
    const a = anaByPly.get(i);
    const mark = a ? (a.kind === 'blunder' ? '??' : a.kind === 'mistake' ? '?' : '') : '';
    movesEl.append(
      h(
        'button',
        {
          type: 'button',
          class: `mv ${a?.kind ?? ''} ${m.color === b.userColor ? 'mine' : ''}`,
          'data-ply': String(i + 1),
          onclick: () => {
            ply = i + 1;
            render();
          },
        },
        m.san + mark,
      ),
    );
  });

  const nav = h(
    'div',
    { class: 'row center' },
    h('button', { class: 'btn small', type: 'button', onclick: () => ((ply = 0), render()) }, '⏮'),
    h('button', { class: 'btn small', type: 'button', onclick: () => ((ply = Math.max(0, ply - 1)), render()) }, '◀'),
    h('button', { class: 'btn small', type: 'button', onclick: () => ((ply = Math.min(game.history.length, ply + 1)), render()) }, '▶'),
    h('button', { class: 'btn small', type: 'button', onclick: () => ((ply = game.history.length), render()) }, '⏭'),
  );

  const mistakes = b.analysis.filter((a) => a.kind === 'blunder' || a.kind === 'mistake');
  const section = h(
    'section',
    { class: 'card review' },
    h('h3', {}, `${n ? `Board ${n} · ` : ''}${RESULT[b.result]}${b.reason ? ` (${b.reason})` : ''} · you played ${b.userColor === 0 ? 'White' : 'Black'}`),
    h(
      'div',
      { class: 'stat-row' },
      mini('Blunders', b.analysis.filter((a) => a.kind === 'blunder').length),
      mini('Mistakes', b.analysis.filter((a) => a.kind === 'mistake').length),
      mini('Illegal tries', b.illegal.length),
      mini('Assists', b.assists),
      mini('Take-backs', b.undos),
    ),
    h('div', { class: 'review-grid' }, h('div', {}, boardEl, nav, noteEl), movesEl),
    mistakes.length
      ? h(
          'div',
          {},
          h('h4', {}, 'Key mistakes'),
          h(
            'ul',
            { class: 'plain' },
            ...mistakes.map((a) =>
              h(
                'li',
                {},
                h(
                  'button',
                  {
                    class: 'link',
                    type: 'button',
                    onclick: () => {
                      ply = a.ply + 1;
                      render();
                    },
                  },
                  `Move ${Math.floor(a.ply / 2) + 1}: ${a.san}${a.kind === 'blunder' ? '??' : '?'}`,
                ),
                ` ${a.note || `Better: ${a.bestSan}.`}`,
              ),
            ),
          ),
        )
      : h('p', { class: 'good' }, 'No serious mistakes found. Nice!'),
    b.illegal.length
      ? h(
          'div',
          {},
          h('h4', {}, 'Illegal move attempts'),
          h('ul', { class: 'plain' }, ...b.illegal.map((il) => h('li', {}, `Move ${Math.floor(il.ply / 2) + 1}: "${il.text}" (${il.reason})`))),
        )
      : null,
  );
  render();
  return section;
}

function mini(label: string, n: number): HTMLElement {
  return h('div', { class: 'stat' }, h('div', { class: 'stat-num' }, String(n)), h('div', { class: 'stat-label' }, label));
}
