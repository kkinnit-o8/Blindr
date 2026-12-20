// Review a finished blindfold game: step through the moves, see every mistake explained.
import { Game } from '../../chess/game.ts';
import { botLevel } from '../../chess/bot.ts';
import { data } from '../../store.ts';
import type { BoardRecord, GameRecord } from '../../store.ts';
import { h, clear } from '../dom.ts';
import { boardSvg } from '../boardview.ts';
import { icon } from '../icons.ts';
import { button, emptyState, fmtDate, fmtDuration, iconButton, stat, toast } from '../kit.ts';
import { onScreenLeave } from '../nav.ts';
import { ILLEGAL_REASONS } from './progress.ts';

const RESULT = { win: 'You won', loss: 'You lost', draw: 'Draw', unfinished: 'Unfinished' } as const;
const REASON: Record<string, string> = {
  checkmate: 'checkmate',
  stalemate: 'stalemate',
  repetition: 'threefold repetition',
  'fifty-move': 'fifty-move rule',
  insufficient: 'not enough material to mate',
  resign: 'resignation',
  agreement: 'draw agreed',
};
const MARK = { blunder: '??', mistake: '?', inaccuracy: '?!', ok: '' } as const;

export function pgnOf(rec: GameRecord, b: BoardRecord, n: number): string {
  const d = new Date(rec.t);
  const date = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
  const bot = `Blindr bot ${botLevel(rec.level).label}`;
  const res = b.result === 'draw' ? '1/2-1/2' : b.result === 'unfinished' ? '*' : (b.result === 'win') === (b.userColor === 0) ? '1-0' : '0-1';
  const moves: string[] = [];
  b.sans.forEach((san, i) => moves.push(i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san));
  const body = [...moves, res].join(' ').replace(/(.{1,78})(\s|$)/g, '$1\n').trim();
  return [`[Event "Blindfold ${rec.boards.length > 1 ? `simul, board ${n}` : 'game'}"]`, '[Site "Blindr"]', `[Date "${date}"]`, `[White "${b.userColor === 0 ? 'You' : bot}"]`, `[Black "${b.userColor === 1 ? 'You' : bot}"]`, `[Result "${res}"]`, '', body, ''].join('\n');
}

async function copyText(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    // Clipboard blocked (permissions, insecure context): fall back to a selectable field.
    const ta = h('textarea', { class: 'visually-hidden' }, text);
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand?.('copy');
    ta.remove();
    toast(ok ? done : 'Copying is blocked in this browser.');
  }
}

export function reviewScreen(id: string): HTMLElement {
  const rec = data.games.find((g) => g.id === id);
  const root = h('div', { class: 'screen review-screen' });
  root.append(h('a', { href: '#/progress', class: 'back' }, icon('chevronLeft', 18), 'Progress'));
  if (!rec) {
    root.append(h('section', { class: 'card' }, emptyState('list', 'Game not found', 'It may have been removed when progress was reset.', h('a', { class: 'btn', href: '#/progress' }, 'Back to progress'))));
    return root;
  }
  const multi = rec.boards.length > 1;
  root.append(
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, h('div', { class: 'eyebrow' }, 'Game review'), h('h1', {}, `${multi ? `${rec.boards.length}-board simul` : 'Blindfold game'} vs ${botLevel(rec.level).label}`), h('p', {}, `${fmtDate(rec.t)} · ${fmtDuration(rec.durationMs)}`)),
      multi ? button('Copy all PGNs', () => void copyText(rec.boards.map((b, i) => pgnOf(rec, b, i + 1)).join('\n'), 'All games copied as PGN.'), { icon: 'copy', size: 'small' }) : null,
    ),
  );
  const controllers: BoardController[] = [];
  rec.boards.forEach((b, i) => {
    const c = boardReview(rec, b, multi ? i + 1 : 0);
    root.append(c.el);
    if (c.key) controllers.push(c as BoardController);
  });

  // Arrow keys drive the board that was used last (the first one by default).
  let current = controllers[0];
  controllers.forEach((c) => c.el.addEventListener('pointerdown', () => (current = c), true));
  controllers.forEach((c) => c.el.addEventListener('focusin', () => (current = c)));
  const onKey = (e: KeyboardEvent): void => {
    if (!current || e.ctrlKey || e.metaKey || e.altKey || document.body.classList.contains('in-session') || document.querySelector('.scrim')) return;
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    if (current.key(e.key)) e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  onScreenLeave(() => {
    document.removeEventListener('keydown', onKey);
    controllers.forEach((c) => c.stop());
  });
  return root;
}

interface BoardController {
  el: HTMLElement;
  key: (key: string) => boolean;
  stop: () => void;
}

function boardReview(rec: GameRecord, b: BoardRecord, n: number): { el: HTMLElement; key?: (key: string) => boolean; stop?: () => void } {
  let game: Game;
  try {
    game = Game.fromSans(b.sans);
  } catch {
    return { el: h('section', { class: 'card' }, h('p', { class: 'muted' }, 'This game could not be replayed.')) };
  }
  const total = game.history.length;
  const fens = [game.startFen, ...game.history.map((_, i) => (i + 1 < total ? game.history[i + 1].fenBefore : game.pos.toFEN()))];
  const anaByPly = new Map(b.analysis.map((a) => [a.ply, a]));
  let ply = total;
  let timer: ReturnType<typeof setInterval> | null = null;

  const boardEl = h('div', { class: 'review-board' });
  const noteEl = h('div', { class: 'review-note', 'aria-live': 'polite' });
  const movesEl = h('div', { class: 'review-moves', role: 'group', 'aria-label': 'Moves' });
  const playBtn = iconButton('play', 'Play through the game', () => (timer ? stop() : play()));

  const render = (): void => {
    clear(boardEl);
    const last = game.history[ply - 1];
    boardEl.append(boardSvg(fens[ply], { flip: b.userColor === 1, highlight: last ? [last.move.from, last.move.to] : [] }));
    const a = last ? anaByPly.get(ply - 1) : undefined;
    const label = last ? `${Math.ceil(ply / 2)}${last.color === 0 ? '.' : '…'} ${last.san}` : 'Starting position';
    clear(noteEl);
    if (a && a.kind !== 'ok') noteEl.append(h('strong', {}, `${label}${MARK[a.kind]} `), a.note || `Better was ${a.bestSan}.`);
    else noteEl.append(h('strong', {}, label));
    noteEl.className = `review-note ${a?.kind ?? ''}`;
    let cur: HTMLElement | null = null;
    movesEl.querySelectorAll<HTMLElement>('.mv').forEach((el) => {
      const on = Number(el.dataset.ply) === ply;
      el.classList.toggle('cur', on);
      if (on) {
        el.setAttribute('aria-current', 'true');
        cur = el;
      } else el.removeAttribute('aria-current');
    });
    // Keep the current move visible inside the list without scrolling the page.
    const c = cur as HTMLElement | null;
    if (c && movesEl.scrollHeight > movesEl.clientHeight) movesEl.scrollTop = c.offsetTop - movesEl.offsetTop - movesEl.clientHeight / 2 + c.offsetHeight / 2;
    else if (!c) movesEl.scrollTop = 0;
  };
  const go = (p: number): void => {
    ply = Math.max(0, Math.min(total, p));
    render();
  };
  function stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
    clear(playBtn);
    playBtn.append(icon('play'));
    playBtn.setAttribute('aria-label', 'Play through the game');
  }
  function play(): void {
    if (ply >= total) go(0);
    clear(playBtn);
    playBtn.append(icon('pause'));
    playBtn.setAttribute('aria-label', 'Pause');
    timer = setInterval(() => {
      if (ply >= total || !boardEl.isConnected) return stop();
      go(ply + 1);
    }, 900);
  }

  for (let i = 0; i < total; i += 2) {
    const pair = h('span', { class: 'mv-pair' }, h('span', { class: 'mv-num' }, `${i / 2 + 1}.`));
    for (const j of [i, i + 1]) {
      const m = game.history[j];
      if (!m) continue;
      const a = anaByPly.get(j);
      const mark = a ? MARK[a.kind] : '';
      pair.append(
        h(
          'button',
          {
            type: 'button',
            class: `mv ${a && a.kind !== 'ok' ? a.kind : ''} ${m.color === b.userColor ? 'mine' : ''}`,
            'data-ply': String(j + 1),
            onclick: () => {
              stop();
              go(j + 1);
            },
          },
          m.san + mark,
        ),
      );
    }
    movesEl.append(pair);
  }

  const mistakePlies = b.analysis
    .filter((a) => a.kind === 'blunder' || a.kind === 'mistake')
    .map((a) => a.ply + 1)
    .sort((x, y) => x - y);
  const jumpMistake = (dir: 1 | -1): void => {
    const next = dir > 0 ? mistakePlies.find((p) => p > ply) : [...mistakePlies].reverse().find((p) => p < ply);
    if (next !== undefined) {
      stop();
      go(next);
    }
  };
  const nav = h(
    'div',
    { class: 'review-nav' },
    iconButton('first', 'First move', () => (stop(), go(0))),
    iconButton('chevronLeft', 'Previous move (left arrow)', () => (stop(), go(ply - 1))),
    playBtn,
    iconButton('chevronRight', 'Next move (right arrow)', () => (stop(), go(ply + 1))),
    iconButton('last', 'Last move', () => (stop(), go(total))),
    mistakePlies.length ? button('Next mistake', () => jumpMistake(1), { size: 'small', icon: 'alert', title: 'Jump to your next mistake (M)' }) : null,
  );

  const mistakes = b.analysis.filter((a) => a.kind === 'blunder' || a.kind === 'mistake');
  const pgn = (): string => pgnOf(rec, b, n || 1);
  const canShare = typeof navigator.share === 'function';
  const el = h(
    'section',
    { class: 'card review' },
    h(
      'div',
      { class: 'card-head' },
      h('h2', {}, `${n ? `Board ${n} · ` : ''}${RESULT[b.result]}`),
      h('span', { class: `pill ${b.result === 'win' ? 'good' : b.result === 'loss' ? 'bad' : ''}` }, `${b.userColor === 0 ? 'White' : 'Black'}${b.reason ? ` · ${REASON[b.reason] ?? b.reason}` : ''}`),
    ),
    h(
      'div',
      { class: 'stats' },
      stat('Blunders', b.analysis.filter((a) => a.kind === 'blunder').length),
      stat('Mistakes', b.analysis.filter((a) => a.kind === 'mistake').length),
      stat('Illegal tries', b.illegal.length),
      stat('Assists', b.assists),
      stat('Peeks', b.peeks),
      stat('Take-backs', b.undos),
    ),
    h('div', { class: 'review-grid' }, h('div', { class: 'review-left' }, boardEl, nav, noteEl), h('div', { class: 'review-right' }, movesEl, h('div', { class: 'row review-export' }, button('Copy PGN', () => void copyText(pgn(), 'Game copied as PGN.'), { icon: 'copy', size: 'small' }), canShare ? button('Share', () => void navigator.share({ title: 'Blindfold game', text: pgn() }).catch(() => undefined), { icon: 'share', size: 'small' }) : null))),
    mistakes.length
      ? h(
          'div',
          {},
          h('h3', {}, 'Key mistakes'),
          h(
            'ul',
            { class: 'plain mistakes' },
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
                      stop();
                      go(a.ply + 1);
                      boardEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
                    },
                  },
                  `Move ${Math.floor(a.ply / 2) + 1}: ${a.san}${MARK[a.kind]}`,
                ),
                ` ${a.note || `Better: ${a.bestSan}.`}`,
              ),
            ),
          ),
        )
      : total
        ? h('p', { class: 'good' }, 'No serious mistakes found. Clean game.')
        : null,
    b.illegal.length ? h('div', {}, h('h3', {}, 'Illegal move attempts'), h('ul', { class: 'plain mistakes' }, ...b.illegal.map((il) => h('li', {}, h('strong', {}, `Move ${Math.floor(il.ply / 2) + 1}: `), `"${il.text}". ${ILLEGAL_REASONS[il.reason] ?? il.reason}.`)))) : null,
  );
  render();
  const key = (k: string): boolean => {
    if (k === 'ArrowLeft') return stop(), go(ply - 1), true;
    if (k === 'ArrowRight') return stop(), go(ply + 1), true;
    if (k === 'Home') return stop(), go(0), true;
    if (k === 'End') return stop(), go(total), true;
    if (k === 'm' || k === 'M') return jumpMistake(1), true;
    return false;
  };
  return { el, key, stop };
}
