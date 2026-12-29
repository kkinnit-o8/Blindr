// Full-screen session view used by drills, puzzles and games. Everything the app
// says is spoken (if voice is on) and shown as text; input comes from the mic,
// the text box, or the context buttons.
import { AbortError, voice } from '../../voice/speech.ts';
import { data, save } from '../../store.ts';
import { h, clear, sleep } from '../dom.ts';
import { boardSvg } from '../boardview.ts';
import type { BoardOptions } from '../boardview.ts';
import { icon } from '../icons.ts';
import { pieceIcon } from '../pieces.ts';
import { KING, QUEEN, ROOK, BISHOP, KNIGHT, PAWN } from '../../chess/board.ts';

export type PadKind = 'color' | 'yesno' | 'number' | 'square' | 'squareOrNone' | 'piece' | 'move' | 'next' | null;

export interface Chip {
  label: string;
  cmd: string;
  title?: string;
}

/** The latest move, shown large in typed sessions (plane mode). */
export interface MoveCard {
  who: string;
  /** e.g. "12… Nf6"; empty before the first move */
  san: string;
}

/** What to show instead of the spoken words (typed sessions show notation). */
export interface Shown {
  prompt?: string;
  log?: string;
}

export interface BoardStatus {
  n: number;
  /** e.g. "move 12" */
  label: string;
  state: 'active' | 'waiting' | 'win' | 'loss' | 'draw';
}

type WakeLockNav = Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
type PausableVoice = typeof voice & { setPaused?: (p: boolean) => void };

export class SessionShell {
  root: HTMLElement;
  aborted = false;
  /** True while the user has paused the session (pause button, "pause" command, or the app went to the background). */
  paused = false;
  /** Set once the result view is shown: the session itself is over. */
  finished = false;
  padKind: PadKind = null;
  onExit: (() => void) | null = null;
  /**
   * Called when the session should recap after a pause from the pause button or after returning
   * from the background ("Welcome back. Board 2: Knight f6. Your move."). Sessions set this.
   */
  onResume: (() => string | string[] | null) | null = null;

  private titleEl: HTMLElement;
  private progressEl: HTMLElement;
  private promptEl: HTMLElement;
  private logEl: HTMLElement;
  private heardEl: HTMLElement;
  private statusEl: HTMLElement;
  private micBtn: HTMLButtonElement;
  private pauseBtn: HTMLButtonElement;
  private padEl: HTMLElement;
  private chipsEl: HTMLElement;
  private boardEl: HTMLElement;
  private stripEl: HTMLElement;
  private inputEl: HTMLInputElement;
  private mainEl: HTMLElement;
  private footEl: HTMLElement;
  private overlayEl: HTMLElement;
  private darkEl: HTMLElement;
  private darkStatus: HTMLElement;
  private unsub: () => void;
  private wakeLock: { release(): Promise<void> } | null = null;
  private boardTimer: ReturnType<typeof setTimeout> | null = null;
  private busy = false;
  private focusBack: Element | null = null;
  private lesson = false;
  eyesClosed = false;
  private resumeWaiters: (() => void)[] = [];
  private pausedAt = 0;
  private pausedTotal = 0;
  private readonly startedAt = Date.now();
  private historyPushed = false;
  private closed = false;
  private pieceColorSel: 'white' | 'black' = 'white';
  private readonly listeners: [EventTarget, string, EventListener][] = [];
  private readonly typed: boolean;
  private readonly visual: boolean;
  private moveEl: HTMLElement;
  private soundBtn: HTMLButtonElement;
  private boardToggleEl: HTMLButtonElement | null = null;
  private padOpen = false;

  /**
   * `typed`: plane mode - no microphone, notation instead of words, and an on/off button for the sound.
   * `visual`: played on the screen by tapping - no microphone and no text input (see setStage).
   */
  constructor(title: string, opts: { typed?: boolean; visual?: boolean } = {}) {
    this.visual = !!opts.visual;
    this.typed = !!opts.typed;
    voice.typedOnly = this.typed || this.visual;
    voice.localVoices = this.typed;
    voice.soundOverride = this.typed ? data.settings.practice.plane.sound : null;
    this.moveEl = h('div', { class: 'sess-move hidden' });
    this.soundBtn = h('button', { class: 'icon-btn', type: 'button', onclick: () => this.toggleSound() });
    this.titleEl = h('div', { class: 'sess-title' }, title);
    this.progressEl = h('div', { class: 'sess-progress' });
    this.promptEl = h('div', { class: 'sess-prompt', 'aria-live': 'polite' });
    this.logEl = h('div', { class: 'sess-log', 'aria-label': 'Conversation so far' });
    this.heardEl = h('div', { class: 'sess-heard' });
    this.statusEl = h('span', { class: 'sess-status', role: 'status' });
    this.stripEl = h('div', { class: 'sess-strip hidden', 'aria-label': 'Boards' });
    this.micBtn = h('button', { class: 'mic-btn', type: 'button', onclick: () => this.toggleMic() }, icon('mic', 24));
    this.pauseBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Pause', title: 'Pause (P)', onclick: () => void this.userPause() }, icon('pause'));
    this.padEl = h('div', { class: 'sess-pad' });
    this.chipsEl = h('div', { class: 'sess-chips' });
    this.boardEl = h('div', { class: 'sess-board hidden' });
    this.inputEl = h('input', {
      class: 'sess-input',
      type: 'text',
      'aria-label': 'Type your answer or a command',
      placeholder: this.typed ? 'Nf3, exd5, O-O, e8=Q' : voice.sttSupported ? 'Speak, or type (Nf3, knight f3, repeat)' : 'Type here (Nf3, knight f3, repeat)',
      autocomplete: 'off',
      autocapitalize: 'off',
      autocorrect: 'off',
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
          if (!v) {
            // An empty Enter is "next", but not the second half of a double Enter.
            if (this.padKind === 'next' && Date.now() - this.typedAt > 320) this.tap('next');
            return;
          }
          this.inputEl.value = '';
          this.typedAt = Date.now();
          voice.submit(v);
          if (this.typed) this.inputEl.focus(); // keep the keyboard up after tapping Send
        },
      },
      this.inputEl,
      h('button', { class: `btn ${this.typed ? 'primary' : ''}`, type: 'submit' }, this.typed ? 'Play' : 'Send'),
    );
    this.mainEl = h('div', { class: 'sess-main' }, this.moveEl, this.promptEl, this.boardEl, this.heardEl, this.logEl);
    this.footEl = h('footer', { class: 'sess-foot' }, this.padEl, this.chipsEl, h('div', { class: 'sess-inputrow' }, this.typed ? null : this.micBtn, form));
    this.overlayEl = h('div', { class: 'sess-overlay hidden' });
    this.darkStatus = h('div', { class: 'dark-status' });
    this.darkEl = this.buildDark();
    this.root = h(
      'div',
      { class: `session ${this.typed ? 'typed' : this.visual ? 'visual' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h(
        'header',
        { class: 'sess-head' },
        h('button', { class: 'icon-btn', type: 'button', title: 'Stop (Esc)', 'aria-label': 'Stop the session', onclick: () => this.requestExit() }, icon('close')),
        h('div', { class: 'sess-head-text' }, this.titleEl, this.progressEl),
        this.statusEl,
        this.typed ? this.soundBtn : this.visual ? null : h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Eyes closed mode', title: 'Eyes closed: black screen, tap anywhere to talk', onclick: () => this.setEyesClosed(true) }, icon('eyeOff')),
        this.pauseBtn,
      ),
      this.stripEl,
      h('div', { class: 'sess-body' }, this.mainEl, this.footEl),
      this.overlayEl,
      this.darkEl,
    );
    this.unsub = voice.onChange(() => this.renderStatus());

    this.on(document, 'keydown', (e) => this.onKey(e as KeyboardEvent));
    this.on(document, 'visibilitychange', () => this.onVisibility());
    this.on(window, 'popstate', () => {
      // Back (browser button or swipe) leaves the session instead of the page.
      if (this.closed || !this.historyPushed) return;
      this.historyPushed = false;
      this.requestExit();
    });
    const vv = window.visualViewport;
    if (vv) {
      const fit = (): void => {
        // Keep the whole session above the on-screen keyboard.
        this.root.style.height = `${vv.height}px`;
        this.root.style.top = `${vv.offsetTop}px`;
        // Media queries do not see the iOS keyboard, so the compact layouts hang on classes.
        this.root.classList.toggle('short', vv.height < 520);
        this.root.classList.toggle('wide', vv.width > vv.height * 1.5);
      };
      this.on(vv, 'resize', fit);
      this.on(vv, 'scroll', fit);
      fit();
    }

    document.body.appendChild(this.root);
    document.body.classList.add('in-session');
    // Keep keyboard focus and screen readers inside the session.
    document.getElementById('app')?.setAttribute('inert', '');
    try {
      // "Again" reuses the entry of the session it replaces.
      if (!(history.state as { blindrSession?: boolean } | null)?.blindrSession) history.pushState({ blindrSession: true }, '');
      this.historyPushed = true;
    } catch {
      /* history not available (sandboxed frame) */
    }
    this.renderStatus();
    void this.requestWakeLock();
    if (this.typed) {
      this.renderSound();
      this.inputEl.focus(); // still inside the click that started the session, so iOS opens the keyboard
    } else if (data.settings.eyesClosed && !this.visual) this.setEyesClosed(true);
  }

  // ---------- typed sessions (plane mode) ----------

  private toggleSound(): void {
    const on = !voice.soundOn;
    data.settings.practice.plane.sound = on;
    save();
    voice.setSound(on);
    this.renderSound();
  }

  private renderSound(): void {
    const on = voice.soundOn;
    const label = on ? 'Turn the sound off' : 'Turn the sound on';
    clear(this.soundBtn);
    this.soundBtn.append(icon(on ? 'volume' : 'volumeOff'));
    this.soundBtn.setAttribute('aria-label', label);
    this.soundBtn.title = label;
  }

  /** Show the latest move in large notation above the prompt (null hides it). */
  setMove(m: MoveCard | null): void {
    clear(this.moveEl);
    this.mainEl.scrollTop = 0;
    this.moveEl.classList.toggle('hidden', !m);
    if (m) this.moveEl.append(h('div', { class: 'eyebrow' }, m.who), h('div', { class: 'sess-move-san' }, m.san));
  }

  /** The prompt without speech (typed sessions). */
  setPrompt(text: string): void {
    this.promptEl.textContent = text;
    this.promptEl.className = 'sess-prompt prompt-app';
  }

  /** Add the "Show board" button in front of the command chips. */
  addBoardToggle(fn: () => void): void {
    this.boardToggleEl = h('button', { type: 'button', class: 'chip board-toggle', onclick: fn });
    this.chipsEl.prepend(this.boardToggleEl);
    this.markBoardToggle(false);
  }

  markBoardToggle(on: boolean): void {
    if (!this.boardToggleEl) return;
    clear(this.boardToggleEl);
    this.boardToggleEl.append(icon(on ? 'eyeOff' : 'eye', 16), on ? 'Hide board' : 'Show board');
    this.boardToggleEl.setAttribute('aria-pressed', String(on));
  }

  private on(target: EventTarget, type: string, fn: EventListener): void {
    target.addEventListener(type, fn);
    this.listeners.push([target, type, fn]);
  }

  // ---------- environment ----------

  private async requestWakeLock(): Promise<void> {
    try {
      const nav = navigator as WakeLockNav;
      if (!nav.wakeLock || this.closed || document.visibilityState !== 'visible') return;
      void this.wakeLock?.release().catch(() => undefined);
      this.wakeLock = await nav.wakeLock.request('screen');
      if (this.closed) void this.wakeLock.release().catch(() => undefined);
    } catch {
      /* not available, or refused (low battery) */
    }
  }

  private onVisibility(): void {
    if (this.closed) return;
    if (document.visibilityState === 'visible') {
      // The browser drops the wake lock whenever the page is hidden.
      void this.requestWakeLock();
    } else if (data.settings.autoPause && !this.finished && !this.aborted && !this.paused) {
      void this.userPause(true);
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (this.closed || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('.scrim')) return;
    if (this.paused) {
      if (e.key === 'Escape') this.requestExit();
      else if (e.key === ' ' || e.key === 'Enter' || e.key.toLowerCase() === 'p') {
        e.preventDefault();
        this.resume();
      }
      return;
    }
    if (this.finished) {
      if (e.key === 'Escape') this.requestExit();
      return;
    }
    if (e.target === this.inputEl) {
      if (e.key === 'Escape') this.inputEl.blur();
      return;
    }
    const tag = (e.target as HTMLElement | null)?.tagName ?? '';
    if (e.key === ' ' || e.code === 'Space') {
      if (tag === 'BUTTON' || tag === 'SUMMARY') return; // let Space press the focused button
      e.preventDefault();
      this.talk();
    } else if (e.key === 'Escape') {
      if (this.eyesClosed) this.setEyesClosed(false);
      else this.requestExit();
    } else if (e.key === 'Enter' && this.padKind === 'next' && tag !== 'BUTTON') {
      e.preventDefault();
      voice.submit('next');
    } else if (e.key.toLowerCase() === 'p' && (tag !== 'BUTTON' || this.visual)) {
      void this.userPause();
    } else if (e.key.length === 1 && /[a-z0-9]/i.test(e.key) && !this.eyesClosed && !this.visual) {
      this.inputEl.focus();
    }
  }

  // ---------- microphone ----------

  private talk(): void {
    if (!voice.sttSupported || this.typed || this.visual) return;
    if (data.settings.handsFree) {
      if (!voice.micOn) voice.setMic(true);
    } else voice.listenOnce();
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
    if (this.busy && !voice.speaking) {
      s = 'Thinking…';
      cls = 'busy';
    } else if (voice.speaking) {
      s = 'Speaking…';
      cls = 'speaking';
    } else if (voice.listening) {
      s = 'Listening…';
      cls = 'listening';
    } else if (this.typed || this.visual) s = '';
    else if (!voice.sttSupported) s = 'Type to answer';
    else if (voice.sttBlocked) {
      s = 'Mic unavailable';
      cls = 'error';
    } else if (data.settings.handsFree && !voice.micOn) s = 'Mic off';
    else if (!data.settings.handsFree) s = 'Tap the mic or press Space';
    else s = voice.waiting ? 'Starting mic…' : '';
    this.statusEl.textContent = s;
    this.statusEl.className = `sess-status ${cls}`;
    const micLive = data.settings.handsFree && voice.micOn;
    this.micBtn.className = `mic-btn ${cls} ${micLive ? 'on' : ''}`;
    const label = !voice.sttSupported ? 'Microphone not available' : data.settings.handsFree ? (voice.micOn ? 'Turn the microphone off' : 'Turn the microphone on') : 'Talk (Space)';
    this.micBtn.setAttribute('aria-label', label);
    this.micBtn.title = label;
    clear(this.micBtn);
    this.micBtn.append(icon(voice.sttSupported && !voice.sttBlocked && (!data.settings.handsFree || voice.micOn) ? 'mic' : 'micOff', 24));
    this.darkStatus.textContent = s || (data.settings.handsFree ? 'Listening…' : 'Tap to talk');
    this.darkStatus.className = `dark-status ${cls}`;
    if (voice.interim) this.setHeard(`Hearing: ${voice.interim}`);
    if (voice.sttError && voice.sttBlocked) {
      this.setHeard(voice.sttError, true);
      // Without a working mic the black screen would be a dead end.
      if (this.eyesClosed) this.setEyesClosed(false);
    }
  }

  // ---------- eyes closed ----------

  private buildDark(): HTMLElement {
    let lastTap = 0;
    let tapTimer: ReturnType<typeof setTimeout> | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let held = false;
    const surface = h(
      'button',
      {
        class: 'dark-surface',
        type: 'button',
        'aria-label': 'Tap to talk. Double tap to hear the last thing again. Hold to pause.',
        onpointerdown: () => {
          held = false;
          holdTimer = setTimeout(() => {
            held = true;
            void this.userPause();
          }, 650);
        },
        onpointerup: () => {
          if (holdTimer) clearTimeout(holdTimer);
        },
        onpointerleave: () => {
          if (holdTimer) clearTimeout(holdTimer);
        },
        onclick: () => {
          if (held) return;
          const now = Date.now();
          if (now - lastTap < 320) {
            if (tapTimer) clearTimeout(tapTimer);
            lastTap = 0;
            voice.submit('repeat');
            return;
          }
          lastTap = now;
          tapTimer = setTimeout(() => this.talk(), 330);
        },
      },
      this.darkStatus,
      h('div', { class: 'dark-hint' }, 'Tap: talk · Double tap: repeat · Hold: pause'),
    );
    return h('div', { class: 'sess-dark hidden' }, h('button', { class: 'btn small ghost dark-exit', type: 'button', onclick: () => this.setEyesClosed(false) }, icon('eye', 16), 'Open eyes'), surface);
  }

  setEyesClosed(on: boolean): void {
    if (on && (!voice.sttSupported || !data.settings.voiceEnabled)) {
      this.note(voice.sttSupported ? 'Eyes closed mode needs the voice turned on (Settings).' : 'Eyes closed mode needs speech recognition, which this browser does not offer.', 'bad');
      return;
    }
    this.eyesClosed = on;
    this.darkEl.classList.toggle('hidden', !on);
    if (on) (this.darkEl.querySelector('.dark-surface') as HTMLElement).focus();
  }

  // ---------- pause ----------

  /** Milliseconds this session has been running, not counting paused time. */
  activeMs(): number {
    return Date.now() - this.startedAt - this.pausedTotal - (this.paused ? Date.now() - this.pausedAt : 0);
  }

  private showPaused(auto: boolean): void {
    clear(this.overlayEl);
    this.overlayEl.append(
      h(
        'div',
        { class: 'pause-card' },
        icon('pause', 30),
        h('h2', {}, 'Paused'),
        h('p', { class: 'muted' }, auto ? 'Blindr paused while the app was in the background. Nothing was lost.' : 'Take your time. The position stays exactly as it is.'),
        h('button', { class: 'btn primary big block', type: 'button', onclick: () => this.resume() }, icon('play', 18), 'Resume'),
        h('button', { class: 'btn ghost block', type: 'button', onclick: () => this.requestExit() }, 'Stop the session'),
      ),
    );
    this.overlayEl.classList.remove('hidden');
    (this.overlayEl.querySelector('.btn.primary') as HTMLElement).focus();
  }

  private enterPause(auto: boolean): void {
    this.paused = true;
    this.pausedAt = Date.now();
    this.focusBack = document.activeElement;
    (voice as PausableVoice).setPaused?.(true);
    this.showPaused(auto);
  }

  private resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.pausedTotal += Date.now() - this.pausedAt;
    this.overlayEl.classList.add('hidden');
    clear(this.overlayEl);
    voice.unlock();
    (voice as PausableVoice).setPaused?.(false);
    void this.requestWakeLock();
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    waiters.forEach((w) => w());
    if (this.eyesClosed) (this.darkEl.querySelector('.dark-surface') as HTMLElement).focus();
    if (this.typed && !this.finished && !this.aborted) this.inputEl.focus();
    if (this.visual && !this.finished && !this.aborted) {
      const back = this.focusBack && this.mainEl.contains(this.focusBack) ? this.focusBack : this.mainEl.querySelector('.ladder-next, .ladder-grid [tabindex="0"]');
      (back as HTMLElement | null)?.focus({ preventScroll: true });
    }
  }

  /** Pause from the button, a key, or the app going to the background; recaps via `onResume` afterwards. */
  private async userPause(auto = false): Promise<void> {
    if (this.paused || this.finished || this.aborted || this.closed) return;
    this.enterPause(auto);
    await new Promise<void>((r) => this.resumeWaiters.push(r));
    if (this.aborted || this.closed) return;
    let recap: string | string[] | null = null;
    try {
      recap = this.onResume?.() ?? null;
    } catch (e) {
      console.error(e);
    }
    if (recap && recap.length) {
      try {
        await this.say(recap);
      } catch {
        /* closed meanwhile */
      }
    }
  }

  /** Resolves immediately unless the session is paused; then when the user resumes. */
  async waitWhilePaused(): Promise<void> {
    while (this.paused && !this.aborted) await new Promise<void>((r) => this.resumeWaiters.push(r));
    if (this.aborted) throw new AbortError();
  }

  /** Pause now (from a voice command). Shows the paused overlay and resolves when the user resumes. */
  async pauseSession(): Promise<void> {
    if (this.finished || this.closed) return;
    if (!this.paused) this.enterPause(false);
    await this.waitWhilePaused();
  }

  /** Speaking-rate change requested by voice ("slower" / "faster"). Returns the new rate. */
  nudgeRate(delta: number): number {
    data.settings.rate = Math.round(Math.min(1.6, Math.max(0.6, data.settings.rate + delta)) * 100) / 100;
    save();
    return data.settings.rate;
  }

  // ---------- output ----------

  setTitle(t: string): void {
    this.titleEl.textContent = t;
  }

  setProgress(t: string): void {
    this.progressEl.textContent = t;
  }

  /** Show or hide a "thinking" indicator while the engine works. */
  setBusy(busy: boolean): void {
    if (this.busy === busy) return;
    this.busy = busy;
    this.renderStatus();
  }

  /** Simul overview: one entry per board, shown as a compact strip. `active` marks the board to move. */
  setBoardStrip(boards: BoardStatus[]): void {
    clear(this.stripEl);
    this.stripEl.classList.toggle('hidden', boards.length < 2);
    const word = { active: 'your move', waiting: 'waiting', win: 'won', loss: 'lost', draw: 'drawn' };
    for (const b of boards)
      this.stripEl.append(
        h('div', { class: `strip-board ${b.state}`, 'aria-label': `Board ${b.n}: ${word[b.state]}, ${b.label}`, 'aria-current': b.state === 'active' ? 'true' : null }, h('span', { class: 'strip-n' }, String(b.n)), h('span', { class: 'strip-label' }, b.state === 'win' ? 'Won' : b.state === 'loss' ? 'Lost' : b.state === 'draw' ? 'Draw' : b.label)),
      );
  }

  /** The prompt on screen is not repeated in the log until something newer replaces it. */
  private pendingLog: { text: string; kind: string } | null = null;

  private logLine(text: string, kind: string, isPrompt = false): void {
    if (this.lesson) return; // the test after it must not start with the explanations on screen
    const prev = this.pendingLog;
    this.pendingLog = null;
    if (prev) this.logLine(prev.text, prev.kind);
    if (isPrompt) {
      this.pendingLog = { text, kind };
      return;
    }
    if (!data.settings.showText && !this.typed && kind === 'app') return;
    this.logEl.prepend(h('div', { class: `log-line log-${kind}` }, text));
    while (this.logEl.childElementCount > 40) this.logEl.lastElementChild?.remove();
  }

  /** Show text without speaking it. */
  note(text: string, kind: 'info' | 'good' | 'bad' = 'info'): void {
    if (this.lesson && kind === 'bad') this.setHeard(text, true); // there is no log in a lesson
    this.logLine(text, kind);
  }

  /** The line under the prompt. An alert also shows in lessons, where the line is hidden otherwise. */
  private setHeard(text: string, alert = false): void {
    this.heardEl.textContent = text;
    this.heardEl.classList.toggle('alert', alert);
  }

  /** Speak (and show) text. Throws AbortError if the session was closed. */
  async say(text: string | string[], kind: 'app' | 'good' | 'bad' = 'app', as: Shown = {}): Promise<void> {
    if (this.aborted) throw new AbortError();
    if (this.paused) await this.waitWhilePaused();
    const parts = Array.isArray(text) ? text : [text];
    const shown = parts.join(' ');
    this.promptEl.textContent = as.prompt ?? (data.settings.showText || this.typed || this.lesson ? shown : '•••');
    this.promptEl.className = `sess-prompt prompt-${kind}`;
    if (as.log !== undefined) {
      if (as.log) this.logLine(as.log, kind);
    } else this.logLine(shown, kind, true);
    await voice.speak(parts);
    if (this.aborted) throw new AbortError();
  }

  /** Wait for the next input (voice, typed or button). */
  async input(): Promise<string[]> {
    if (this.aborted) throw new AbortError();
    // Sessions may call input() right before say(): the waiter must be registered without a tick in between.
    if (this.paused) await this.waitWhilePaused();
    const alts = await voice.waitInput();
    if (this.aborted) throw new AbortError();
    this.setHeard(`You: ${alts[0]}`);
    this.logLine(`You: ${alts[0]}`, 'user');
    return alts;
  }

  // ---------- answer pads ----------

  private lastTap = 0;
  private typedAt = 0;

  /** A pad answer. A double tap must not also answer the next question. */
  private tap(text: string): void {
    const now = Date.now();
    if (now - this.lastTap < 320) return;
    this.lastTap = now;
    voice.submit(text);
  }

  setPad(kind: PadKind): void {
    // Rebuilding the keypad would drop the first letters of a move tapped in while the reply is spoken.
    if (this.typed && kind === 'move' && this.padKind === 'move') return;
    this.padKind = kind;
    clear(this.padEl);
    this.padEl.className = `sess-pad pad-${kind ?? 'none'}`;
    const send = (t: string) => () => this.tap(t);
    const btn = (label: string | Node, text: string, cls = ''): HTMLElement => h('button', { type: 'button', class: `pad-btn ${cls}`, onclick: send(text) }, label);
    switch (kind) {
      case 'color':
        this.padEl.append(h('div', { class: 'pad-pair' }, btn('Light', 'light', 'light'), btn('Dark', 'dark', 'dark')));
        break;
      case 'yesno':
        this.padEl.append(h('div', { class: 'pad-pair' }, btn('Yes', 'yes'), btn('No', 'no')));
        break;
      case 'number':
        this.padEl.append(h('div', { class: 'pad-grid nine' }, ...Array.from({ length: 9 }, (_, i) => btn(String(i), String(i)))));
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
        this.padEl.append(h('button', { type: 'button', class: 'btn primary big block', onclick: send('next') }, 'Next', icon('chevronRight', 18)));
        break;
      default:
        break;
    }
  }

  private squarePad(withNone: boolean): HTMLElement {
    let file = '';
    const fileBtns = 'abcdefgh'.split('').map((f) =>
      h(
        'button',
        {
          type: 'button',
          class: 'pad-btn',
          'aria-pressed': 'false',
          onclick: (e: Event) => {
            file = f;
            fileBtns.forEach((b) => b.setAttribute('aria-pressed', 'false'));
            (e.currentTarget as HTMLElement).setAttribute('aria-pressed', 'true');
          },
        },
        f,
      ),
    );
    const rankBtns = '12345678'.split('').map((r) =>
      h(
        'button',
        {
          type: 'button',
          class: 'pad-btn',
          onclick: () => {
            if (file) this.tap(file + r);
            else this.heardEl.textContent = 'Pick the file (a to h) first, then the rank.';
          },
        },
        r,
      ),
    );
    const wrap = h('div', { class: 'pad-col' }, h('div', { class: 'pad-grid eight', role: 'group', 'aria-label': 'File' }, ...fileBtns), h('div', { class: 'pad-grid eight', role: 'group', 'aria-label': 'Rank' }, ...rankBtns));
    if (withNone) wrap.append(h('button', { type: 'button', class: 'pad-btn wide', onclick: () => this.tap('none') }, 'None / captured'));
    return wrap;
  }

  private piecePad(): HTMLElement {
    const mk = (c: 'white' | 'black'): HTMLElement =>
      h(
        'button',
        {
          type: 'button',
          class: 'pad-btn',
          'aria-pressed': String(this.pieceColorSel === c),
          onclick: () => {
            this.pieceColorSel = c;
            this.setPad('piece');
          },
        },
        c === 'white' ? 'White' : 'Black',
      );
    const colorRow = h('div', { class: 'pad-grid three' }, mk('white'), mk('black'), h('button', { type: 'button', class: 'pad-btn', onclick: () => this.tap('empty') }, 'Empty'));
    const pieceRow = h('div', { class: 'pad-grid six' });
    const white = this.pieceColorSel === 'white';
    for (const [type, name] of [
      [KING, 'king'],
      [QUEEN, 'queen'],
      [ROOK, 'rook'],
      [BISHOP, 'bishop'],
      [KNIGHT, 'knight'],
      [PAWN, 'pawn'],
    ] as [number, string][])
      pieceRow.append(h('button', { type: 'button', class: 'pad-btn piece', title: name, 'aria-label': `${this.pieceColorSel} ${name}`, onclick: () => this.tap(`${this.pieceColorSel} ${name}`) }, pieceIcon(type, white, 30)));
    return h('div', { class: 'pad-col' }, colorRow, pieceRow);
  }

  private movePad(): HTMLElement {
    let text = '';
    const display = h('div', { class: 'move-display', 'aria-live': 'polite' }, '…');
    const upd = (): void => {
      display.textContent = text || '…';
    };
    const add = (t: string) => () => {
      text += t;
      upd();
    };
    const b = (label: string | Node, fn: () => void, cls = '', aria?: string): HTMLElement => h('button', { type: 'button', class: `pad-btn ${cls}`, onclick: fn, 'aria-label': aria }, label);
    const pieces = h('div', { class: 'pad-grid eight' }, ...['K', 'Q', 'R', 'B', 'N'].map((p) => b(p, add(p))), b('x', add('x'), '', 'takes'), b('=', add('='), '', 'promotes to'), b('+', add('+'), '', 'check'));
    const files = h('div', { class: 'pad-grid eight' }, ...'abcdefgh'.split('').map((f) => b(f, add(f))));
    const ranks = h('div', { class: 'pad-grid eight' }, ...'12345678'.split('').map((r) => b(r, add(r))));
    const actions = h(
      'div',
      { class: 'pad-actions' },
      b('O-O', () => voice.submit('O-O'), '', 'castle kingside'),
      b('O-O-O', () => voice.submit('O-O-O'), '', 'castle queenside'),
      display,
      b(
        icon('undo', 18),
        () => {
          text = text.slice(0, -1);
          upd();
        },
        '',
        'Delete',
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
    return h('details', { class: 'movepad', open: this.padOpen, ontoggle: (e: Event) => (this.padOpen = (e.target as HTMLDetailsElement).open) }, h('summary', {}, icon('keyboard', 16), 'Move keypad'), h('div', { class: 'pad-col' }, pieces, files, ranks, actions));
  }

  setChips(chips: Chip[]): void {
    clear(this.chipsEl);
    for (const c of chips) this.chipsEl.append(h('button', { type: 'button', class: 'chip', title: c.title ?? '', onclick: () => this.tap(c.cmd) }, c.label));
  }

  // ---------- boards ----------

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
    if (this.boardTimer) clearTimeout(this.boardTimer);
    this.boardTimer = null;
    this.boardEl.classList.add('hidden');
    clear(this.boardEl);
  }

  // ---------- lifecycle ----------

  /** Lessons: the text small and the whole board in view, without the log. */
  setLesson(on: boolean): void {
    this.lesson = on;
    this.root.classList.toggle('lesson', on);
    this.setHeard('');
    this.mainEl.scrollTop = 0;
  }

  /** Visual sessions draw their own screen in place of the prompt, the log and the input row. */
  setStage(el: HTMLElement): void {
    clear(this.mainEl);
    this.mainEl.append(el);
    this.footEl.classList.add('hidden');
  }

  /** Replace the main area with a results view. */
  showResult(content: HTMLElement): void {
    this.finished = true;
    if (this.paused) this.resume();
    this.setEyesClosed(false);
    this.setPad(null);
    this.setChips([]);
    this.setBusy(false);
    clear(this.mainEl);
    this.mainEl.append(content);
    this.mainEl.scrollTop = 0;
    this.footEl.classList.add('hidden');
    this.stripEl.classList.add('hidden');
    this.statusEl.classList.add('hidden');
    this.pauseBtn.classList.add('hidden');
    this.root.querySelector('[aria-label="Eyes closed mode"]')?.classList.add('hidden');
    this.soundBtn.classList.add('hidden');
    this.root.classList.add('finished');
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  private requestExit(): void {
    if (this.closed) return;
    if (this.aborted || this.finished) {
      this.onExit ? this.onExit() : this.close();
      return;
    }
    this.aborted = true;
    if (this.paused) this.resume();
    voice.abort();
    this.onExit?.();
  }

  abort(): void {
    this.aborted = true;
    if (this.paused) this.resume();
    voice.abort();
  }

  /**
   * Remove the session view. `navigateTo` (a hash like "#/review/x") replaces the session's history
   * entry; `keepHistory` leaves the entry for a session that starts right away; otherwise the entry
   * is popped so Back does not land on a dead state.
   */
  close(opts: { navigateTo?: string; keepHistory?: boolean } = {}): void {
    const { navigateTo, keepHistory } = opts;
    if (this.closed) return;
    this.closed = true;
    this.aborted = true;
    (voice as PausableVoice).setPaused?.(false);
    voice.abort();
    voice.typedOnly = false;
    voice.localVoices = false;
    voice.soundOverride = null;
    this.unsub();
    for (const [t, type, fn] of this.listeners) t.removeEventListener(type, fn);
    if (this.boardTimer) clearTimeout(this.boardTimer);
    void this.wakeLock?.release().catch(() => undefined);
    this.resumeWaiters.splice(0).forEach((w) => w());
    this.root.remove();
    document.body.classList.remove('in-session');
    document.getElementById('app')?.removeAttribute('inert');
    if (navigateTo) {
      try {
        if (this.historyPushed) history.replaceState(null, '', navigateTo);
        else location.hash = navigateTo;
      } catch {
        location.hash = navigateTo;
      }
    } else if (this.historyPushed && !keepHistory) {
      try {
        history.back();
      } catch {
        /* ignore */
      }
    }
    this.historyPushed = false;
  }

  async pause(ms: number): Promise<void> {
    await sleep(ms);
    await this.waitWhilePaused();
  }
}
