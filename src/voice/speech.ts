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

  private waiter: Waiter | null = null;
  private buffered: string[][] = [];
  private rec: SR = null;
  private speakToken = 0;
  private finishers = new Set<() => void>();
  private pttRequested = false;
  private consecutiveErrors = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private audio: AudioContext | null = null;

  get sttSupported(): boolean {
    return !!this.SRCtor;
  }

  get waiting(): boolean {
    return !!this.waiter;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  // ---------- output ----------

  voices(): SpeechSynthesisVoice[] {
    if (!this.ttsSupported) return [];
    return speechSynthesis.getVoices();
  }

  private pickVoice(): SpeechSynthesisVoice | null {
    const vs = this.voices();
    if (!vs.length) return null;
    const chosen = vs.find((v) => v.voiceURI === data.settings.voiceURI);
    if (chosen) return chosen;
    const lang = data.settings.lang.toLowerCase();
    const en = vs.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(lang.slice(0, 2)));
    const pool = en.length ? en : vs;
    const exact = pool.filter((v) => v.lang.toLowerCase().replace('_', '-') === lang);
    const pref = (list: SpeechSynthesisVoice[]) =>
      list.find((v) => /natural|neural|enhanced|premium|google/i.test(v.name)) ?? list.find((v) => v.default) ?? list[0];
    return pref(exact.length ? exact : pool) ?? null;
  }

  /** Call from a click handler once: some browsers (iOS) only allow speech after a user gesture. */
  unlock(): void {
    if (this.ttsSupported) {
      try {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch {
        /* ignore */
      }
    }
    this.ensureAudio();
  }

  async speak(text: string | string[]): Promise<void> {
    const parts = (Array.isArray(text) ? text : [text]).flatMap(splitChunks);
    if (!parts.length || !data.settings.voiceEnabled || !this.ttsSupported) return;
    const token = this.speakToken;
    this.speaking = true;
    if (!data.settings.listenWhileSpeaking) this.stopRecognition();
    this.emit();
    for (const p of parts) {
      if (token !== this.speakToken) break;
      await this.utter(p, token);
    }
    if (token === this.speakToken) {
      this.speaking = false;
      this.emit();
      this.maybeListen();
    }
  }

  private utter(text: string, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.speakToken) return resolve();
      const u = new SpeechSynthesisUtterance(speechify(text));
      const v = this.pickVoice();
      if (v) {
        u.voice = v;
        u.lang = v.lang;
      } else u.lang = data.settings.lang;
      u.rate = data.settings.rate;
      u.pitch = data.settings.pitch;
      let done = false;
      const estimate = (text.length * 85) / Math.max(0.5, data.settings.rate) + 2500;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        this.finishers.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, estimate);
      u.onend = finish;
      u.onerror = finish;
      this.finishers.add(finish);
      try {
        speechSynthesis.speak(u);
        // Chrome sometimes starts paused.
        if (speechSynthesis.paused) speechSynthesis.resume();
      } catch {
        finish();
      }
    });
  }

  cancelSpeech(): void {
    this.speakToken++;
    if (this.ttsSupported) {
      try {
        speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
    for (const f of [...this.finishers]) f();
    if (this.speaking) {
      this.speaking = false;
      this.emit();
    }
  }

  // ---------- earcons ----------

  private ensureAudio(): AudioContext | null {
    if (this.audio) return this.audio;
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return null;
    try {
      this.audio = new Ctx();
    } catch {
      this.audio = null;
    }
    return this.audio;
  }

  beep(kind: 'listen' | 'good' | 'bad' | 'done' | 'move'): void {
    if (!data.settings.sounds) return;
    const ctx = this.ensureAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended') void ctx.resume();
    const seq: Record<typeof kind, [number, number][]> = {
      listen: [[880, 0.07]],
      good: [
        [660, 0.09],
        [990, 0.12],
      ],
      bad: [
        [300, 0.12],
        [220, 0.18],
      ],
      done: [
        [523, 0.1],
        [659, 0.1],
        [784, 0.18],
      ],
      move: [[520, 0.05]],
    };
    let t = ctx.currentTime;
    for (const [freq, dur] of seq[kind]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.15, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + dur + 0.02);
      t += dur;
    }
  }

  // ---------- input ----------

  /** Wait for the next utterance / typed text / button command. */
  waitInput(): Promise<string[]> {
    if (this.buffered.length) return Promise.resolve(this.buffered.shift()!);
    if (this.waiter) this.waiter.reject(new AbortError());
    return new Promise<string[]>((resolve, reject) => {
      this.waiter = { resolve, reject };
      this.emit();
      this.maybeListen();
    });
  }

  /** Typed text or a button press. Interrupts speech. */
  submit(text: string | string[]): void {
    const alts = (Array.isArray(text) ? text : [text]).map((t) => t.trim()).filter(Boolean);
    if (!alts.length) return;
    this.cancelSpeech();
    this.lastHeard = alts[0];
    this.deliver(alts);
  }

  private deliver(alts: string[]): void {
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      this.stopRecognition();
      w.resolve(alts);
    } else {
      this.buffered = [alts];
    }
    this.emit();
  }

  /** Cancel any pending wait (session ended). */
  abort(): void {
    this.buffered = [];
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(new AbortError());
    }
    this.stopRecognition();
    this.cancelSpeech();
    this.emit();
  }

  clearBuffer(): void {
    this.buffered = [];
  }

  setMic(on: boolean): void {
    this.micOn = on;
    if (on) {
      this.sttBlocked = false;
      this.consecutiveErrors = 0;
      this.sttError = '';
      this.maybeListen();
    } else this.stopRecognition();
    this.emit();
  }

  /** Push-to-talk: listen for one utterance now. */
  listenOnce(): void {
    this.sttBlocked = false;
    this.consecutiveErrors = 0;
    this.pttRequested = true;
    this.cancelSpeech();
    this.maybeListen();
  }

  private maybeListen(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    if (!this.waiter || !this.sttSupported || this.sttBlocked) return;
    if (this.speaking && !data.settings.listenWhileSpeaking) return;
    if (!this.micOn && !this.pttRequested) return;
    if (this.rec) return;
    this.startRecognition();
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
    // Watchdog: some environments never fire onstart/onend (no mic, blocked device). Don't hang forever.
    const watchdog = setTimeout(() => {
      if (started || this.rec !== rec) return;
      this.consecutiveErrors++;
      this.sttError = 'The microphone did not start. Check the mic permission, or type your answers.';
      if (this.consecutiveErrors >= 3) this.sttBlocked = true;
      this.stopRecognition();
      this.emit();
      this.restartTimer = setTimeout(() => this.maybeListen(), 1500);
    }, 6000);
    rec.onstart = () => {
      started = true;
      clearTimeout(watchdog);
      this.listening = true;
      this.beep('listen');
      this.emit();
    };
    rec.onresult = (e: any) => {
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
      this.pttRequested = false;
      this.lastHeard = alts[0];
      if (this.speaking) this.cancelSpeech();
      this.deliver(alts);
    };
    rec.onerror = (e: any) => {
      const err = e?.error ?? 'unknown';
      if (err === 'no-speech' || err === 'aborted') return;
      this.consecutiveErrors++;
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        this.sttBlocked = true;
        this.sttError = 'Microphone access is blocked. Allow the microphone for this site, or type your answers.';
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
      this.listening = false;
      this.interim = '';
      if (this.rec === rec) this.rec = null;
      if (!gotResult && !this.micOn) this.pttRequested = false;
      this.emit();
      const delay = this.consecutiveErrors ? Math.min(4000, 500 * 2 ** this.consecutiveErrors) : 120;
      this.restartTimer = setTimeout(() => this.maybeListen(), delay);
    };
    this.rec = rec;
    try {
      rec.start();
    } catch {
      this.rec = null;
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
