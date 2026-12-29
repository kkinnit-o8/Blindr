// Voice I/O: text-to-speech out, speech recognition in (Web Speech API),
// plus typed/button input that flows through the same channel.
import { data } from '../store.ts';
import { speechify } from './say.ts';

export class AbortError extends Error {
  constructor() {
    super('aborted');
    this.name = 'AbortError';
  }
}

export const isAbort = (e: unknown): boolean => e instanceof AbortError || (e as Error)?.name === 'AbortError';

type Waiter = { resolve: (alts: string[]) => void; reject: (e: unknown) => void };

/* eslint-disable @typescript-eslint/no-explicit-any */
type SR = any;

function splitChunks(text: string): string[] {
  // Chrome stops long utterances after ~15s, so speak sentence by sentence.
  const raw = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim());
  // Merge tiny fragments ("1." + "e4, e5.") so speech doesn't sound choppy.
  const sentences: string[] = [];
  for (const s of raw) {
    const prev = sentences[sentences.length - 1];
    if (prev !== undefined && (prev.length < 12 || s.length < 6) && (prev + ' ' + s).length <= 180) sentences[sentences.length - 1] = prev + ' ' + s;
    else sentences.push(s);
  }
  const out: string[] = [];
  for (const s of sentences) {
    if (s.length <= 180) {
      out.push(s);
      continue;
    }
    let cur = '';
    for (const part of s.split(/(?<=,)\s+/)) {
      if ((cur + ' ' + part).length > 180 && cur) {
        out.push(cur);
        cur = part;
      } else cur = cur ? cur + ' ' + part : part;
    }
    if (cur) out.push(cur);
  }
  return out;
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** iPhone / iPad (including iPadOS, which reports itself as a Mac). */
function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Installed to the home screen on iOS: speech recognition is not offered there. */
function isIOSStandalone(): boolean {
  return typeof navigator !== 'undefined' && (navigator as any).standalone === true;
}

// macOS / iOS ship joke voices that match "en"; never pick one of those by default.
const NOVELTY_VOICE = /albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|fred|kathy|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley/i;
const GOOD_VOICE = /natural|neural|enhanced|premium|siri|google|samantha|daniel|karen|moira|aria|jenny/i;

/** How long a typed / tapped answer given before the question was asked stays valid. */
const BUFFER_TTL_MS = 10000;

export type Earcon = 'listen' | 'good' | 'bad' | 'done' | 'move';

class VoiceIO {
  readonly ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  private SRCtor: SR = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : undefined;

  speaking = false;
  listening = false;
  micOn = data.settings.handsFree;
  sttBlocked = false;
  sttError = '';
  interim = '';
  lastHeard = '';
  /** While true nothing is spoken and the microphone stays off; see setPaused(). */
  paused = false;
  /** Typed sessions (plane mode): the microphone is never opened and only on-device voices are used. */
  typedOnly = false;
  /** Only voices that are on the device (plane mode): streamed ones may fail at any moment. */
  localVoices = false;
  /** Overrides the "voice" setting for the current session; null = follow the setting. */
  soundOverride: boolean | null = null;

  private waiter: Waiter | null = null;
  private buffered: { alts: string[]; t: number } | null = null;
  private rec: SR = null;
  private speakToken = 0;
  private abortGen = 0;
  private activeSpeaks = 0;
  private chain: Promise<void> = Promise.resolve();
  private finishers = new Set<() => void>();
  // WebKit garbage-collects an utterance that is only referenced by the speech queue, and then onend never fires.
  private live = new Set<SpeechSynthesisUtterance>();
  private pauseWaiters: (() => void)[] = [];
  private lastCancelAt = -1e9;
  private pttRequested = false;
  private consecutiveErrors = 0;
  private quickEnds = 0;
  private beepOnStart = true;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private audio: AudioContext | null = null;

  constructor() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    document.addEventListener('visibilitychange', () => (document.hidden ? this.onHidden() : this.onVisible()));
    window.addEventListener('pageshow', (e) => {
      if ((e as PageTransitionEvent).persisted) this.onVisible();
    });
    // A suspended AudioContext (autoplay policy, iOS after an interruption) can only be resumed from a gesture.
    const wake = () => this.resumeAudio();
    for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, wake, { capture: true, passive: true });
    if (this.ttsSupported) {
      try {
        speechSynthesis.getVoices(); // triggers the asynchronous voice load in Chrome / Safari
        const changed = () => this.emit();
        if (typeof speechSynthesis.addEventListener === 'function') speechSynthesis.addEventListener('voiceschanged', changed);
        else (speechSynthesis as any).onvoiceschanged = changed;
      } catch {
        /* ignore */
      }
    }
  }

  get sttSupported(): boolean {
    return !!this.SRCtor;
  }

  get waiting(): boolean {
    return !!this.waiter;
  }

  /** Is speech switched on right now? */
  get soundOn(): boolean {
    return this.soundOverride ?? data.settings.voiceEnabled;
  }

  /** Turn speech on or off for this session only (stops what is being said). */
  setSound(on: boolean): void {
    this.soundOverride = on;
    if (!on) this.cancelSpeech();
    this.emit();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        /* a broken listener must not break the voice loop */
      }
    }
  }

  private get hidden(): boolean {
    return typeof document !== 'undefined' && document.hidden;
  }

  // ---------- pause / background ----------

  /**
   * Pause or resume all voice activity. While paused nothing is spoken (speak() calls wait until unpaused),
   * the microphone is off and is not restarted, and a pending waitInput() stays pending - submit() still answers it.
   */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      this.stopRecognition();
      this.cancelSpeech();
    } else {
      this.releasePauseWaiters();
      this.beepOnStart = true;
      this.maybeListen();
    }
    this.emit();
  }

  private releasePauseWaiters(): void {
    const ws = this.pauseWaiters;
    this.pauseWaiters = [];
    for (const w of ws) w();
  }

  private onHidden(): void {
    // The mic must not stay open in the background (iOS kills it silently anyway).
    if (this.rec) {
      this.stopRecognition();
      this.emit();
    }
  }

  private onVisible(): void {
    // iOS stops synthesis and recognition in the background without firing any event, so anything that was
    // "speaking" when we come back is stuck: clear it so the awaiting session can carry on.
    let stuck = false;
    if (this.ttsSupported && (this.speaking || this.finishers.size)) {
      try {
        stuck = isIOS() || speechSynthesis.paused || !(speechSynthesis.speaking || speechSynthesis.pending);
      } catch {
        stuck = true;
      }
    }
    if (stuck) this.cancelSpeech();
    this.resumeAudio();
    this.quickEnds = 0;
    this.maybeListen();
    this.emit();
  }

  // ---------- output ----------

  voices(): SpeechSynthesisVoice[] {
    if (!this.ttsSupported) return [];
    try {
      return speechSynthesis.getVoices() ?? [];
    } catch {
      return [];
    }
  }

  private pickVoice(): SpeechSynthesisVoice | null {
    let vs = this.voices();
    if (!vs.length) return null;
    // Chrome's "Google" voices are streamed from the internet and stay silent offline.
    if (this.localVoices || navigator.onLine === false) {
      // Even a voice in another language can say "E 5"; a streamed one says nothing.
      const local = vs.filter((v) => v.localService);
      if (local.length) vs = local;
    }
    const chosen = vs.find((v) => v.voiceURI === data.settings.voiceURI);
    if (chosen) return chosen;
    const norm = (v: SpeechSynthesisVoice) => (v.lang || '').toLowerCase().replace('_', '-');
    const lang = data.settings.lang.toLowerCase();
    const sameLang = vs.filter((v) => norm(v).startsWith(lang.slice(0, 2)));
    const pool = sameLang.length ? sameLang : vs;
    const exact = pool.filter((v) => norm(v) === lang);
    const pref = (list: SpeechSynthesisVoice[]) => {
      const sane = list.filter((v) => !NOVELTY_VOICE.test(v.name));
      const l = sane.length ? sane : list;
      return l.find((v) => GOOD_VOICE.test(v.name)) ?? l.find((v) => v.default) ?? l.find((v) => v.localService) ?? l[0];
    };
    return pref(exact.length ? exact : pool) ?? null;
  }

  /** Call from a click handler once: some browsers (iOS) only allow speech and audio after a user gesture. */
  unlock(): void {
    if (this.ttsSupported && !this.speaking) {
      try {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        speechSynthesis.speak(u);
        if (speechSynthesis.paused) speechSynthesis.resume();
      } catch {
        /* ignore */
      }
    }
    this.ensureAudio();
    this.resumeAudio();
  }

  async speak(text: string | string[]): Promise<void> {
    const parts = (Array.isArray(text) ? text : [text]).flatMap(splitChunks);
    if (!parts.length) return;
    const gen = this.abortGen;
    if (this.paused) await new Promise<void>((resolve) => this.pauseWaiters.push(resolve));
    if (gen !== this.abortGen) return;
    if (!this.soundOn || !this.ttsSupported) return;
    const token = this.speakToken;
    this.activeSpeaks++;
    this.speaking = true;
    if (!data.settings.listenWhileSpeaking) this.stopRecognition();
    this.emit();
    // One speak() at a time: overlapping calls are queued instead of interleaving their sentences.
    const run = this.chain.then(async () => {
      for (const p of parts) {
        if (token !== this.speakToken) break;
        await this.utter(p, token);
      }
    });
    this.chain = run.catch(() => undefined);
    await this.chain;
    if (token === this.speakToken) {
      this.activeSpeaks = Math.max(0, this.activeSpeaks - 1);
      if (this.activeSpeaks === 0) {
        this.speaking = false;
        this.beepOnStart = true;
        this.emit();
        this.maybeListen();
      }
    }
  }

  private utter(text: string, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.speakToken) return resolve();
      let u: SpeechSynthesisUtterance;
      try {
        u = new SpeechSynthesisUtterance(speechify(text));
      } catch {
        return resolve();
      }
      const v = this.pickVoice();
      if (v) {
        u.voice = v;
        u.lang = v.lang;
      } else u.lang = data.settings.lang;
      u.rate = data.settings.rate;
      u.pitch = data.settings.pitch;
      let done = false;
      let extended = false;
      const estimate = (text.length * 85) / Math.max(0.5, data.settings.rate) + 2500;
      let timer: ReturnType<typeof setTimeout>;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.finishers.delete(finish);
        this.live.delete(u);
        u.onend = null;
        u.onerror = null;
        resolve();
      };
      // Safety net for browsers that never fire onend. If the engine is audibly still going, give it a bit longer
      // once, so the microphone is not opened on top of our own voice.
      const onTimeout = () => {
        let still = false;
        try {
          still = !extended && speechSynthesis.speaking && !speechSynthesis.paused && !this.hidden;
        } catch {
          /* ignore */
        }
        if (still) {
          extended = true;
          timer = setTimeout(finish, estimate * 0.6);
        } else finish();
      };
      timer = setTimeout(onTimeout, estimate);
      u.onend = finish;
      u.onerror = finish;
      this.finishers.add(finish);
      this.live.add(u);
      const start = () => {
        if (done) return;
        if (token !== this.speakToken) return finish();
        try {
          speechSynthesis.speak(u);
          // Chrome sometimes starts paused.
          if (speechSynthesis.paused) speechSynthesis.resume();
        } catch {
          finish();
        }
      };
      // Safari drops an utterance queued in the same tick as cancel().
      const since = now() - this.lastCancelAt;
      if (since < 80) setTimeout(start, 80 - since);
      else start();
    });
  }

  cancelSpeech(): void {
    this.speakToken++;
    if (this.ttsSupported) {
      try {
        if (this.finishers.size || speechSynthesis.speaking || speechSynthesis.pending) this.lastCancelAt = now();
        speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    for (const f of [...this.finishers]) f();
    this.live.clear();
    this.activeSpeaks = 0;
    if (this.speaking) {
      this.speaking = false;
      this.emit();
    }
  }

  // ---------- earcons ----------

  private ensureAudio(): AudioContext | null {
    if (this.audio) return this.audio;
    if (typeof window === 'undefined') return null;
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return null;
    try {
      this.audio = new Ctx();
    } catch {
      this.audio = null;
    }
    return this.audio;
  }

  private resumeAudio(): void {
    const ctx = this.audio;
    // 'interrupted' is what iOS reports after a phone call or after the app was in the background.
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => undefined);
  }

  /** Short, quiet cues: soft sine notes with a gentle attack and a long release. */
  beep(kind: Earcon): void {
    if (!data.settings.sounds || this.soundOverride === false || this.hidden) return;
    const ctx = this.ensureAudio();
    if (!ctx) return;
    if (ctx.state !== 'running') this.resumeAudio();
    // [frequency Hz, start offset s, length s, peak gain]
    const seq: Record<Earcon, [number, number, number, number][]> = {
      listen: [[784, 0, 0.11, 0.05]],
      good: [
        [659.3, 0, 0.16, 0.07],
        [987.8, 0.09, 0.24, 0.07],
      ],
      bad: [
        [233.1, 0, 0.2, 0.08],
        [174.6, 0.13, 0.3, 0.08],
      ],
      done: [
        [523.3, 0, 0.2, 0.06],
        [659.3, 0.1, 0.2, 0.06],
        [784, 0.2, 0.2, 0.06],
        [1046.5, 0.3, 0.42, 0.06],
      ],
      move: [[392, 0, 0.07, 0.04]],
    };
    try {
      const t0 = ctx.currentTime + 0.01;
      for (const [freq, at, dur, peak] of seq[kind]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = kind === 'bad' ? 'triangle' : 'sine';
        o.frequency.value = freq;
        const t = t0 + at;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(ctx.destination);
        o.start(t);
        o.stop(t + dur + 0.03);
      }
    } catch {
      /* audio is a nicety, never fatal */
    }
  }

  // ---------- input ----------

  /** Wait for the next utterance / typed text / button command. */
  waitInput(): Promise<string[]> {
    const b = this.buffered;
    this.buffered = null;
    // An answer tapped or typed while the question was still being read counts; an old leftover does not.
    if (b && now() - b.t <= BUFFER_TTL_MS) return Promise.resolve(b.alts);
    if (this.waiter) this.waiter.reject(new AbortError());
    return new Promise<string[]>((resolve, reject) => {
      this.waiter = { resolve, reject };
      this.beepOnStart = true;
      this.emit();
      this.maybeListen();
    });
  }

  /** Typed text or a button press. Interrupts speech. Works while paused. */
  submit(text: string | string[]): void {
    const alts = (Array.isArray(text) ? text : [text]).map((t) => t.trim()).filter(Boolean);
    if (!alts.length) return;
    this.cancelSpeech();
    this.lastHeard = alts[0];
    this.deliver(alts, true);
  }

  private deliver(alts: string[], mayBuffer: boolean): void {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      this.stopRecognition();
      w.resolve(alts);
    } else if (mayBuffer) {
      this.buffered = { alts, t: now() };
    }
    this.emit();
  }

  /** Cancel any pending wait (session ended). Also ends a pause. */
  abort(): void {
    this.abortGen++;
    this.buffered = null;
    this.pttRequested = false;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(new AbortError());
    }
    this.stopRecognition();
    this.cancelSpeech();
    this.paused = false;
    this.releasePauseWaiters();
    this.emit();
  }

  clearBuffer(): void {
    this.buffered = null;
  }

  setMic(on: boolean): void {
    this.micOn = on;
    if (on) {
      this.sttBlocked = false;
      this.consecutiveErrors = 0;
      this.quickEnds = 0;
      this.sttError = '';
      this.beepOnStart = true;
      this.maybeListen();
    } else {
      this.pttRequested = false;
      this.stopRecognition();
    }
    this.emit();
  }

  /** Push-to-talk: listen for one utterance now. */
  listenOnce(): void {
    if (this.paused || this.typedOnly) return;
    this.sttBlocked = false;
    this.consecutiveErrors = 0;
    this.quickEnds = 0;
    this.pttRequested = true;
    this.beepOnStart = true;
    this.cancelSpeech();
    this.maybeListen();
  }

  private maybeListen(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (!this.waiter || !this.sttSupported || this.sttBlocked || this.typedOnly) return;
    if (this.paused || this.hidden) return;
    if (this.speaking && !data.settings.listenWhileSpeaking) return;
    if (!this.micOn && !this.pttRequested) return;
    if (this.rec) return;
    this.startRecognition();
  }

  private retryLater(ms: number): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.maybeListen();
    }, ms);
  }

  private startRecognition(): void {
    let rec: SR;
    try {
      rec = new this.SRCtor();
    } catch {
      return;
    }
    rec.lang = data.settings.lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    let gotResult = false;
    let started = false;
    const createdAt = now();
    // Watchdog: some environments never fire onstart/onend (no mic, blocked device). Don't hang forever.
    const watchdog = setTimeout(() => {
      if (started || this.rec !== rec) return;
      this.consecutiveErrors++;
      this.sttError = 'The microphone did not start. Check the mic permission, or type your answers.';
      if (this.consecutiveErrors >= 3) this.sttBlocked = true;
      this.stopRecognition();
      this.emit();
      this.retryLater(1500);
    }, 8000);
    rec.onstart = () => {
      started = true;
      clearTimeout(watchdog);
      if (this.rec !== rec) return; // stopped before it got going
      this.listening = true;
      if (this.sttError && !this.consecutiveErrors) this.sttError = '';
      // Cue only when listening begins after a prompt, not on every silent auto-restart.
      if (this.beepOnStart) this.beep('listen');
      this.beepOnStart = false;
      this.emit();
    };
    rec.onresult = (e: any) => {
      // A result from a recogniser we already stopped belongs to an earlier question.
      if (this.rec !== rec || this.paused) return;
      const res = e.results[e.results.length - 1];
      if (!res) return;
      if (!res.isFinal) {
        this.interim = res[0]?.transcript ?? '';
        this.emit();
        return;
      }
      const alts: string[] = [];
      for (let i = 0; i < res.length; i++) {
        const t = String(res[i].transcript ?? '').trim();
        if (t && !alts.includes(t)) alts.push(t);
      }
      this.interim = '';
      if (!alts.length) return;
      gotResult = true;
      this.consecutiveErrors = 0;
      this.quickEnds = 0;
      this.sttError = '';
      this.pttRequested = false;
      this.lastHeard = alts[0];
      if (this.speaking) this.cancelSpeech();
      this.deliver(alts, false);
    };
    rec.onerror = (e: any) => {
      const err = e?.error ?? 'unknown';
      if (err === 'no-speech' || err === 'aborted') return;
      if (this.rec !== rec && this.rec !== null) return; // an old recogniser dying must not block the current one
      this.consecutiveErrors++;
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        this.sttBlocked = true;
        this.sttError = isIOSStandalone()
          ? 'Voice input is not available in the installed app on this iPhone. Open Blindr in Safari for voice, or type and tap your answers.'
          : 'Microphone access is blocked. Allow the microphone for this site, or type your answers.';
      } else if (err === 'audio-capture') {
        this.sttBlocked = true;
        this.sttError = 'No microphone found. You can type your moves instead.';
      } else if (err === 'network') {
        this.sttError = 'Speech recognition needs an internet connection in this browser. You can type instead.';
      } else if (err === 'language-not-supported') {
        this.sttBlocked = true;
        this.sttError = `Speech recognition does not support ${data.settings.lang} here.`;
      } else {
        this.sttError = `Speech recognition error: ${err}`;
      }
      if (this.consecutiveErrors >= 4) this.sttBlocked = true;
      this.emit();
    };
    rec.onend = () => {
      clearTimeout(watchdog);
      // We stopped this one ourselves; whoever stopped it decides what happens next. Touching `listening` here
      // would switch off the indicator of a newer recogniser that is already running.
      if (this.rec !== rec) return;
      this.rec = null;
      this.listening = false;
      this.interim = '';
      if (!gotResult && !this.micOn) this.pttRequested = false;
      this.emit();
      // Ended almost at once without hearing anything, again and again: back off instead of spinning.
      this.quickEnds = !gotResult && now() - createdAt < 700 ? this.quickEnds + 1 : 0;
      let delay = this.consecutiveErrors ? Math.min(4000, 500 * 2 ** this.consecutiveErrors) : 120;
      if (this.quickEnds >= 3) delay = Math.max(delay, Math.min(5000, 400 * this.quickEnds));
      this.retryLater(delay);
    };
    this.rec = rec;
    try {
      rec.start();
    } catch {
      // e.g. InvalidStateError while the previous recogniser is still shutting down
      clearTimeout(watchdog);
      this.rec = null;
      this.quickEnds++;
      this.retryLater(Math.min(5000, 300 * this.quickEnds));
    }
  }

  private stopRecognition(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const rec = this.rec;
    if (!rec) return;
    this.rec = null;
    try {
      rec.abort();
    } catch {
      /* ignore */
    }
    this.listening = false;
    this.interim = '';
  }
}

export const voice = new VoiceIO();

/** Speak and wait; shorthand used by sessions. */
export const say = (t: string | string[]): Promise<void> => voice.speak(t);
