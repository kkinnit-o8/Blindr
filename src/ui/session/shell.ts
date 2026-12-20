// Full-screen session view used by drills, puzzles and games. Everything the app
// says is spoken (if voice is on) and shown as text; input comes from the mic,
// the text box, or the context buttons.
import { AbortError, voice } from '../../voice/speech.ts';
import { data } from '../../store.ts';
import { h, clear, sleep } from '../dom.ts';
import { boardSvg } from '../boardview.ts';
import type { BoardOptions } from '../boardview.ts';

export type PadKind = 'color' | 'yesno' | 'number' | 'square' | 'squareOrNone' | 'piece' | 'move' | 'next' | null;

export interface Chip {
  label: string;
  cmd: string;
  title?: string;
}

export class SessionShell {
  root: HTMLElement;
  aborted = false;
  private titleEl: HTMLElement;
  private progressEl: HTMLElement;
  private promptEl: HTMLElement;
  private logEl: HTMLElement;
  private heardEl: HTMLElement;
  private statusEl: HTMLElement;
  private micBtn: HTMLButtonElement;
  private padEl: HTMLElement;
  private chipsEl: HTMLElement;
  private boardEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private mainEl: HTMLElement;
  private unsub: () => void;
  private wakeLock: { release(): Promise<void> } | null = null;
  private boardTimer: ReturnType<typeof setTimeout> | null = null;
  private keyHandler: (e: KeyboardEvent) => void;
  onExit: (() => void) | null = null;

  constructor(title: string) {
    this.titleEl = h('div', { class: 'sess-title' }, title);
    this.progressEl = h('div', { class: 'sess-progress' });
    this.promptEl = h('div', { class: 'sess-prompt', 'aria-live': 'polite' });
    this.logEl = h('div', { class: 'sess-log' });
    this.heardEl = h('div', { class: 'sess-heard' });
    this.statusEl = h('span', { class: 'sess-status' });
    this.micBtn = h('button', { class: 'mic-btn', type: 'button', title: 'Microphone (Space)', onclick: () => this.toggleMic() }, '🎤');
    this.padEl = h('div', { class: 'sess-pad' });
    this.chipsEl = h('div', { class: 'sess-chips' });
    this.boardEl = h('div', { class: 'sess-board hidden' });
    this.inputEl = h('input', {
      class: 'sess-input',
      type: 'text',
      placeholder: voice.sttSupported ? 'Speak, or type here (e.g. Nf3, knight f3, repeat)' : 'Type here (e.g. Nf3, knight f3, repeat)',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      enterkeyhint: 'send',
    });
    const form = h(
      'form',
      {
        class: 'sess-form',
        onsubmit: (e: Event) => {
          e.preventDefault();
          const v = this.inputEl.value.trim();
          if (!v) return;
          this.inputEl.value = '';
          voice.submit(v);
        },
      },
      this.inputEl,
      h('button', { class: 'btn', type: 'submit' }, 'Send'),
    );
    this.mainEl = h('div', { class: 'sess-main' }, this.promptEl, this.boardEl, this.heardEl, this.logEl);
    this.root = h(
      'div',
      { class: 'session' },
      h(
        'header',
        { class: 'sess-head' },
        h('button', { class: 'icon-btn', type: 'button', title: 'Exit', 'aria-label': 'Exit', onclick: () => this.requestExit() }, '✕'),
        h('div', { class: 'sess-head-text' }, this.titleEl, this.progressEl),
        this.statusEl,
      ),
      this.mainEl,
      h('footer', { class: 'sess-foot' }, this.padEl, this.chipsEl, h('div', { class: 'sess-inputrow' }, this.micBtn, form)),
    );
    this.unsub = voice.onChange(() => this.renderStatus());
    this.keyHandler = (e: KeyboardEvent) => {
      if (e.target === this.inputEl) {
        if (e.key === 'Escape') this.inputEl.blur();
        return;
      }
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        if (voice.sttSupported) voice.listenOnce();
      } else if (e.key === 'Escape') this.requestExit();
      else if (e.key === 'Enter' && this.padKind === 'next') voice.submit('next');
      else if (e.key.length === 1 && /[a-z0-9]/i.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.inputEl.focus();
      }
    };
    document.addEventListener('keydown', this.keyHandler);
    document.body.appendChild(this.root);
    document.body.classList.add('in-session');
    this.renderStatus();
    void this.requestWakeLock();
  }

  private async requestWakeLock(): Promise<void> {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
      if (nav.wakeLock) this.wakeLock = await nav.wakeLock.request('screen');
    } catch {
      /* not available */
    }
  }

  private toggleMic(): void {
    if (!voice.sttSupported) {
      this.note('Speech recognition is not available in this browser. Chrome, Edge and Safari support it. You can type instead.', 'bad');
      return;
    }
    if (data.settings.handsFree) voice.setMic(!voice.micOn);
    else voice.listenOnce();
  }

  private renderStatus(): void {
    let s: string;
    let cls = '';
    if (voice.speaking) {
      s = 'Speaking…';
      cls = 'speaking';
    } else if (voice.listening) {
      s = 'Listening…';
      cls = 'listening';
    } else if (!voice.sttSupported) s = 'Type to answer';
    else if (voice.sttBlocked) {
      s = 'Mic unavailable';
      cls = 'error';
    } else if (data.settings.handsFree && !voice.micOn) s = 'Mic off';
    else if (!data.settings.handsFree) s = 'Press 🎤 or Space to talk';
    else s = voice.waiting ? 'Starting mic…' : '';
    this.statusEl.textContent = s;
    this.statusEl.className = 'sess-status ' + cls;
    this.micBtn.className = 'mic-btn ' + cls + (data.settings.handsFree && voice.micOn ? ' on' : '');
    if (voice.interim) this.heardEl.textContent = `Hearing: ${voice.interim}`;
    if (voice.sttError && voice.sttBlocked) this.heardEl.textContent = voice.sttError;
  }

  setTitle(t: string): void {
    this.titleEl.textContent = t;
  }

  setProgress(t: string): void {
    this.progressEl.textContent = t;
  }

  private logLine(text: string, kind: string): void {
    if (!data.settings.showText && kind === 'app') return;
    this.logEl.prepend(h('div', { class: `log-line log-${kind}` }, text));
    while (this.logEl.childElementCount > 40) this.logEl.lastElementChild?.remove();
  }

  /** Show text without speaking it. */
  note(text: string, kind: 'info' | 'good' | 'bad' = 'info'): void {
    this.logLine(text, kind);
  }

  /** Speak (and show) text. Throws AbortError if the session was closed. */
  async say(text: string | string[], kind: 'app' | 'good' | 'bad' = 'app'): Promise<void> {
    if (this.aborted) throw new AbortError();
    const parts = Array.isArray(text) ? text : [text];
    const shown = parts.join(' ');
    this.promptEl.textContent = data.settings.showText ? shown : '•••';
    this.promptEl.className = `sess-prompt prompt-${kind}`;
    this.logLine(shown, kind);
    await voice.speak(parts);
    if (this.aborted) throw new AbortError();
  }

  /** Wait for the next input (voice, typed or button). */
  async input(): Promise<string[]> {
    if (this.aborted) throw new AbortError();
    const alts = await voice.waitInput();
    if (this.aborted) throw new AbortError();
    this.heardEl.textContent = `You: ${alts[0]}`;
    this.logLine(`You: ${alts[0]}`, 'user');
    return alts;
  }

  padKind: PadKind = null;
  private pieceColorSel: 'white' | 'black' = 'white';

  setPad(kind: PadKind): void {
    this.padKind = kind;
    clear(this.padEl);
    const send = (t: string) => () => voice.submit(t);
    const btn = (label: string, text: string, cls = '') => h('button', { type: 'button', class: `pad-btn ${cls}`, onclick: send(text) }, label);
    switch (kind) {
      case 'color':
        this.padEl.append(btn('Light', 'light', 'wide light'), btn('Dark', 'dark', 'wide dark'));
        break;
      case 'yesno':
        this.padEl.append(btn('Yes', 'yes', 'wide'), btn('No', 'no', 'wide'));
        break;
      case 'number':
        for (let i = 0; i <= 8; i++) this.padEl.append(btn(String(i), String(i)));
        break;
      case 'square':
      case 'squareOrNone':
        this.padEl.append(this.squarePad(kind === 'squareOrNone'));
        break;
      case 'piece':
        this.padEl.append(this.piecePad());
        break;
      case 'move':
        this.padEl.append(this.movePad());
        break;
      case 'next':
        this.padEl.append(btn('Next ▶', 'next', 'wide primary'));
        break;
      default:
        break;
    }
  }

  private squarePad(withNone: boolean): HTMLElement {
    let file = '';
    const fileRow = h('div', { class: 'pad-row' });
    const rankRow = h('div', { class: 'pad-row' });
    const files = 'abcdefgh'.split('');
    const fileBtns = files.map((f) =>
      h(
        'button',
        {
          type: 'button',
          class: 'pad-btn small',
          onclick: (e: Event) => {
            file = f;
            fileBtns.forEach((b) => b.classList.remove('sel'));
            (e.currentTarget as HTMLElement).classList.add('sel');
          },
        },
        f,
      ),
    );
    fileRow.append(...fileBtns);
    for (let r = 1; r <= 8; r++)
      rankRow.append(
        h(
          'button',
          {
            type: 'button',
            class: 'pad-btn small',
            onclick: () => {
              if (file) voice.submit(file + r);
            },
          },
          String(r),
        ),
      );
    const wrap = h('div', { class: 'pad-col' }, fileRow, rankRow);
    if (withNone) wrap.append(h('div', { class: 'pad-row' }, h('button', { type: 'button', class: 'pad-btn', onclick: () => voice.submit('none') }, 'None / captured')));
    return wrap;
  }

  private piecePad(): HTMLElement {
    const colorRow = h('div', { class: 'pad-row' });
    const mk = (c: 'white' | 'black') =>
      h(
        'button',
        {
          type: 'button',
          class: `pad-btn ${this.pieceColorSel === c ? 'sel' : ''}`,
          onclick: () => {
            this.pieceColorSel = c;
            this.setPad('piece');
          },
        },
        c === 'white' ? 'White' : 'Black',
      );
    colorRow.append(mk('white'), mk('black'), h('button', { type: 'button', class: 'pad-btn', onclick: () => voice.submit('empty') }, 'Empty'));
    const pieceRow = h('div', { class: 'pad-row' });
    for (const [g, name] of [
      ['♚', 'king'],
      ['♛', 'queen'],
      ['♜', 'rook'],
      ['♝', 'bishop'],
      ['♞', 'knight'],
      ['♟\uFE0E', 'pawn'],
    ])
      pieceRow.append(h('button', { type: 'button', class: 'pad-btn glyph', title: name, onclick: () => voice.submit(`${this.pieceColorSel} ${name}`) }, g));
    return h('div', { class: 'pad-col' }, colorRow, pieceRow);
  }

  private movePad(): HTMLElement {
    let text = '';
    const display = h('div', { class: 'move-display' }, '…');
    const upd = () => (display.textContent = text || '…');
    const add = (t: string) => () => {
      text += t;
      upd();
    };
    const b = (label: string, fn: () => void, cls = 'small') => h('button', { type: 'button', class: `pad-btn ${cls}`, onclick: fn }, label);
    const pieces = h('div', { class: 'pad-row' }, ...['K', 'Q', 'R', 'B', 'N'].map((p) => b(p, add(p))), b('x', add('x')), b('O-O', () => voice.submit('O-O')), b('O-O-O', () => voice.submit('O-O-O')));
    const files = h('div', { class: 'pad-row' }, ...'abcdefgh'.split('').map((f) => b(f, add(f))));
    const ranks = h('div', { class: 'pad-row' }, ...'12345678'.split('').map((r) => b(r, add(r))));
    const actions = h(
      'div',
      { class: 'pad-row' },
      display,
      b(
        '⌫',
        () => {
          text = text.slice(0, -1);
          upd();
        },
        'small',
      ),
      b(
        'Play',
        () => {
          if (text) voice.submit(text);
          text = '';
          upd();
        },
        'primary',
      ),
    );
    const details = h('details', { class: 'movepad' }, h('summary', {}, 'Move keypad'), h('div', { class: 'pad-col' }, pieces, files, ranks, actions));
    return details;
  }

  setChips(chips: Chip[]): void {
    clear(this.chipsEl);
    for (const c of chips) this.chipsEl.append(h('button', { type: 'button', class: 'chip', title: c.title ?? '', onclick: () => voice.submit(c.cmd) }, c.label));
  }

  showBoard(fen: string, opts: BoardOptions & { label?: string; ms?: number } = {}): void {
    if (this.boardTimer) clearTimeout(this.boardTimer);
    clear(this.boardEl);
    if (opts.label) this.boardEl.append(h('div', { class: 'board-label' }, opts.label));
    this.boardEl.append(boardSvg(fen, opts));
    this.boardEl.classList.remove('hidden');
    if (opts.ms) this.boardTimer = setTimeout(() => this.hideBoard(), opts.ms);
  }

  showBoards(list: { label: string; fen: string; opts?: BoardOptions }[]): void {
    if (this.boardTimer) clearTimeout(this.boardTimer);
    clear(this.boardEl);
    const wrap = h('div', { class: 'board-multi' });
    for (const b of list) wrap.append(h('div', { class: 'board-cell' }, h('div', { class: 'board-label' }, b.label), boardSvg(b.fen, b.opts ?? {})));
    this.boardEl.append(wrap);
    this.boardEl.classList.remove('hidden');
  }

  hideBoard(): void {
    this.boardEl.classList.add('hidden');
    clear(this.boardEl);
  }

  /** Replace the main area with a results view. */
  showResult(content: HTMLElement): void {
    this.setPad(null);
    this.setChips([]);
    clear(this.mainEl);
    this.mainEl.append(content);
    this.root.querySelector('.sess-foot')?.classList.add('hidden');
  }

  private requestExit(): void {
    if (this.aborted) {
      this.close();
      return;
    }
    this.aborted = true;
    voice.abort();
    this.onExit?.();
  }

  abort(): void {
    this.aborted = true;
    voice.abort();
  }

  close(): void {
    this.aborted = true;
    voice.abort();
    this.unsub();
    document.removeEventListener('keydown', this.keyHandler);
    if (this.boardTimer) clearTimeout(this.boardTimer);
    void this.wakeLock?.release().catch(() => undefined);
    this.root.remove();
    document.body.classList.remove('in-session');
  }

  async pause(ms: number): Promise<void> {
    await sleep(ms);
    if (this.aborted) throw new AbortError();
  }

  // ----- contract for session code (implemented by the shell UI) -----

  /** True while the user has paused the session (pause button, "pause" command, or the app went to the background). */
  paused = false;

  /** Show or hide a "thinking" indicator while the engine works. */
  setBusy(_busy: boolean): void {}

  /** Simul overview: one entry per board, shown as a compact strip. `active` marks the board to move. */
  setBoardStrip(_boards: BoardStatus[]): void {}

  /**
   * Called by the shell when the session should recap after a pause or after returning from the
   * background ("Welcome back. Board 2: Knight f6. Your move."). Sessions set this.
   */
  onResume: (() => string | string[] | null) | null = null;

  /** Speak-rate change requested by voice ("slower" / "faster"). Returns the new rate. */
  nudgeRate(delta: number): number {
    data.settings.rate = Math.round(Math.min(1.6, Math.max(0.6, data.settings.rate + delta)) * 100) / 100;
    return data.settings.rate;
  }

  /** Enter the paused state: stops listening and waits until the user resumes. Resolves when resumed. */
  async waitWhilePaused(): Promise<void> {}

  /** Pause now (from a voice command). The shell shows the paused overlay and resolves when the user resumes. */
  async pauseSession(): Promise<void> {}
}

export interface BoardStatus {
  n: number;
  /** e.g. "move 12" */
  label: string;
  state: 'active' | 'waiting' | 'win' | 'loss' | 'draw';
}
