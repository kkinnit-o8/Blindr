// Memory ladder: N pieces are told in notation, then put on an empty board by tapping. Right -> N + 1 pieces,
// wrong -> a new position with N again. It goes on until the user stops.
import { BISHOP, BLACK, KING, KNIGHT, PAWN, PIECE_NAMES, QUEEN, ROOK, WHITE, makePiece, pieceColor, pieceType, sq0x88, sqName } from '../../chess/board.ts';
import type { Color } from '../../chess/board.ts';
import { LADDER_MAX, checkPlacement, clampCount, notePlacement, placementFen, randomPlacement } from '../../training/ladder.ts';
import type { Placement } from '../../training/ladder.ts';
import type { LadderResult, Launch } from '../../training/types.ts';
import { AbortError, voice } from '../../voice/speech.ts';
import { addEvent, data, saveNow } from '../../store.ts';
import { boardSvg } from '../boardview.ts';
import type { BoardOptions } from '../boardview.ts';
import { clear, h } from '../dom.ts';
import { icon } from '../icons.ts';
import { pieceIcon } from '../pieces.ts';
import type { SessionShell } from './shell.ts';

const nameOf = (p: number): string => `${pieceColor(p) === WHITE ? 'white' : 'black'} ${PIECE_NAMES[pieceType(p)]}`;
const count = (n: number): string => `${n} piece${n === 1 ? '' : 's'}`;

export async function runLadder(shell: SessionShell, launch: Extract<Launch, { type: 'ladder' }>): Promise<LadderResult> {
  const prevBest = data.ladder.best;
  const res: LadderResult = { type: 'ladder', best: 0, prevBest, right: 0, tries: 0 };
  let n = clampCount(launch.start);

  const boardEl = h('div', { class: 'ladder-board' });
  const promptEl = h('div', { class: 'ladder-prompt', role: 'status' });
  const controls = h('div', { class: 'ladder-controls' });
  shell.setStage(h('div', { class: 'ladder' }, promptEl, boardEl, controls));

  let stopped: () => void = () => undefined;
  const stop = new Promise<never>((_, reject) => (stopped = () => reject(new AbortError())));
  stop.catch(() => undefined);
  shell.onExit = () => stopped();

  const say = (text: string, kind = ''): void => {
    if (promptEl.textContent !== text) promptEl.textContent = text; // the same text is not announced again
    promptEl.className = `ladder-prompt ${kind}`;
  };
  const show = (pl: Placement, opts: BoardOptions = {}): void => {
    clear(boardEl);
    boardEl.className = 'ladder-board';
    boardEl.append(boardSvg(placementFen(pl), opts));
  };
  /** The position in notation only, no board: the picture has to be made in the head. */
  const tell = (pl: Placement): void => {
    const sides = notePlacement(pl);
    const read = (): void => void voice.speak(sides.map((s) => s.words)).catch(() => undefined);
    clear(boardEl);
    boardEl.className = `ladder-notes ${pl.size <= 8 ? 'few' : ''}`;
    for (const s of sides)
      boardEl.append(
        h(
          'section',
          {},
          h('div', { class: 'eyebrow' }, s.color === WHITE ? 'White' : 'Black'),
          h('ul', { class: 'ladder-notation', 'aria-label': s.words }, ...s.notation.map((t) => h('li', {}, t))),
        ),
      );
    if (voice.soundOn && voice.ttsSupported) boardEl.append(h('button', { class: 'chip ladder-again', type: 'button', onclick: () => (voice.cancelSpeech(), read()) }, icon('volume', 16), 'Hear it again'));
    shell.onResume = () => (read(), null); // a pause cut the reading off
    read();
  };
  /** A big button; resolves when it is pressed. A double tap or a held Enter on the last screen does not count. */
  const press = (label: string, ic: 'eyeOff' | 'chevronRight' | 'repeat'): Promise<void> =>
    new Promise((resolve) => {
      const since = performance.now();
      const b = h(
        'button',
        {
          class: 'btn primary big block ladder-next',
          type: 'button',
          onclick: () => {
            if (performance.now() - since > 400) resolve();
          },
          onkeydown: (e: KeyboardEvent) => {
            if (e.repeat && e.key === 'Enter') e.preventDefault();
          },
        },
        icon(ic, 18),
        label,
      );
      controls.append(b);
      b.focus({ preventScroll: true });
    });

  /** Let the user put pieces on an empty board. Resolves with the finished position. */
  const rebuild = (total: number): Promise<Placement> =>
    new Promise((resolve) => {
      const answer: Placement = new Map();
      let selected = 0;
      let at = sq0x88(4, 3); // the square arrow keys start from
      const squares = new Map<number, HTMLButtonElement>();
      const palette = new Map<number, HTMLButtonElement>();
      const drawing = h('div', {});
      const progress = h('div', { class: 'ladder-count' });

      const hint = (): void => say(total === 1 ? 'Where is it? Pick the piece, then tap its square.' : 'Place them. Pick a piece, then tap its square.');
      const refresh = (): void => {
        clear(drawing);
        drawing.append(boardSvg(placementFen(answer)));
        drawing.setAttribute('aria-hidden', 'true');
        for (const [s, b] of squares) {
          const p = answer.get(s);
          b.setAttribute('aria-label', `${sqName(s)}${p ? `, ${nameOf(p)}` : ''}`);
        }
        for (const [p, b] of palette) b.setAttribute('aria-pressed', String(p === selected));
        progress.textContent = `${answer.size} of ${total} placed`;
        check.disabled = answer.size !== total;
        wipe.disabled = !answer.size;
      };
      const moveTo = (s: number): void => {
        squares.get(at)!.tabIndex = -1;
        at = s;
        squares.get(s)!.tabIndex = 0;
      };
      const tap = (s: number): void => {
        moveTo(s); // arrow keys go on from here
        const here = answer.get(s);
        if (here && (!selected || here === selected)) {
          answer.delete(s);
          hint();
        } else if (!selected) {
          say('Pick a piece below first, then tap its square.');
          return;
        } else if (!here && answer.size >= total) {
          say(`All ${total} placed. Tap a piece on the board to take it off.`);
          // With a piece selected, a tap on another piece would replace it instead.
          selected = 0;
        } else {
          answer.set(s, selected);
          hint();
        }
        refresh();
      };
      const wipe = h('button', { class: 'btn', type: 'button', onclick: () => (answer.clear(), hint(), refresh()) }, icon('trash', 18), 'Clear');
      const check = h('button', { class: 'btn primary', type: 'button', onclick: () => resolve(answer) }, icon('check', 18), 'Check');

      const grid = h('div', {
        class: 'ladder-grid',
        role: 'group',
        'aria-label': 'Empty board',
        onkeydown: (e: KeyboardEvent) => {
          const d = { ArrowUp: 16, ArrowDown: -16, ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!d) return;
          e.preventDefault();
          const next = squares.get(at + d);
          if (!next) return;
          moveTo(at + d);
          next.focus();
        },
      });
      for (let r = 7; r >= 0; r--)
        for (let f = 0; f < 8; f++) {
          const s = sq0x88(f, r);
          const b = h('button', { type: 'button', class: 'ladder-sq', 'data-sq': sqName(s), tabindex: s === at ? '0' : '-1', onclick: () => tap(s) });
          squares.set(s, b);
          grid.append(b);
        }
      clear(boardEl);
      boardEl.className = 'ladder-board';
      boardEl.append(drawing, grid);

      const pal = h('div', { class: 'pad-grid six ladder-palette' });
      for (const c of [WHITE, BLACK] as Color[])
        for (const t of [KING, QUEEN, ROOK, BISHOP, KNIGHT, PAWN]) {
          const p = makePiece(t, c);
          const b = h(
            'button',
            {
              type: 'button',
              class: 'pad-btn piece',
              'aria-label': nameOf(p),
              title: nameOf(p),
              onclick: () => {
                selected = selected === p ? 0 : p;
                hint();
                refresh();
              },
            },
            pieceIcon(t, c === WHITE, 30),
          );
          palette.set(p, b);
          pal.append(b);
        }
      controls.append(pal, h('div', { class: 'ladder-row' }, wipe, progress, check));
      hint();
      refresh();
    });

  const play = async (): Promise<void> => {
    for (;;) {
      shell.setProgress(`${count(n)} · best ${Math.max(prevBest, res.best) || '–'}`);
      const target = randomPlacement(n);
      // Read-only hook for automated tests.
      (window as unknown as { __blindrLadder?: unknown }).__blindrLadder = { target: () => [...target].map(([s, p]) => [sqName(s), nameOf(p)]), n };

      clear(controls);
      tell(target);
      say(n === 1 ? 'Memorize where this piece is.' : `Memorize where these ${n} pieces are.`);
      await Promise.race([press('Hide and place', 'eyeOff'), stop]);
      shell.onResume = null;
      voice.cancelSpeech();

      clear(controls);
      const answer = await Promise.race([rebuild(n), stop]);

      const c = checkPlacement(target, answer);
      res.tries++;
      data.ladder.tries++;
      // Only counts that match the position-memory drill say something about the skill score.
      if (n >= 4 && (c.ok || n <= 11)) addEvent('memory', c.ok, 1, c.ok ? undefined : `Memory ladder with ${n} pieces: ${c.missed.length} not right`);
      clear(controls);
      if (c.ok) {
        res.right++;
        res.best = Math.max(res.best, n);
        if (n > data.ladder.best) data.ladder.best = n;
        const top = n === LADDER_MAX;
        n = clampCount(n + 1);
        data.ladder.next = n;
        saveNow();
        voice.beep('good');
        show(target, { marks: c.right.map((sq) => ({ sq, color: 'var(--good)' })) });
        say(top ? 'All 32. That is a whole chess set!' : 'Right!', 'good');
        await Promise.race([press(top ? 'Again with 32' : `Next: ${count(n)}`, 'chevronRight'), stop]);
      } else {
        data.ladder.next = n;
        saveNow();
        voice.beep('bad');
        show(target, { marks: [...c.right.map((sq) => ({ sq, color: 'var(--good)' })), ...c.missed.map((sq) => ({ sq, color: 'var(--bad)' }))] });
        say(`${c.right.length} of ${n} right. This is how it should be.`, 'bad');
        const line = (label: string, pl: Placement, sqs: number[]): HTMLElement | null => (sqs.length ? h('p', {}, h('strong', {}, `${label}: `), sqs.map((s) => `${nameOf(pl.get(s)!)} ${sqName(s)}`).join(', ')) : null);
        controls.append(h('div', { class: 'ladder-diff small' }, line('Missed', target, c.missed), line('You put', answer, c.wrong)));
        await Promise.race([press(`Try ${count(n)} again`, 'repeat'), stop]);
      }
    }
  };

  try {
    await play();
  } catch (e) {
    // Stopping is how the ladder ends. Only a run without a single answer has nothing to show.
    if (!(e instanceof AbortError) || !res.tries) throw e;
  }
  return res;
}
