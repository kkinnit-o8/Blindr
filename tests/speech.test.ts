// State-machine tests for the voice channel, with a fake speechSynthesis / SpeechRecognition / document.
import { beforeEach, describe, expect, it, vi } from 'vitest';

class FakeUtterance {
  text: string;
  volume = 1;
  rate = 1;
  pitch = 1;
  lang = '';
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(t: string) {
    this.text = t;
  }
}

class FakeRec {
  static all: FakeRec[] = [];
  static failWith: string | null = null;
  onstart?: () => void;
  onresult?: (e: unknown) => void;
  onend?: () => void;
  onerror?: (e: unknown) => void;
  ended = false;
  constructor() {
    FakeRec.all.push(this);
  }
  start(): void {
    setTimeout(() => {
      if (FakeRec.failWith) {
        this.onerror?.({ error: FakeRec.failWith });
        this.end();
      } else if (!this.ended) this.onstart?.();
    }, 5);
  }
  abort(): void {
    setTimeout(() => this.end(), 5);
  }
  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.onend?.();
  }
  hear(t: string): void {
    this.onresult?.({ results: [Object.assign([{ transcript: t }], { isFinal: true })] });
  }
}

const spoken: string[] = [];
let queue: FakeUtterance[] = [];
let autoEnd = true;
const docListeners: Record<string, (() => void)[]> = {};
const doc = { hidden: false, addEventListener: (ev: string, fn: () => void) => ((docListeners[ev] ??= []).push(fn), undefined) };
const synth = {
  paused: false,
  speaking: false,
  pending: false,
  getVoices: () => [],
  addEventListener() {},
  resume() {},
  cancel() {
    queue = [];
    synth.speaking = false;
  },
  speak(u: FakeUtterance) {
    spoken.push(u.text);
    queue.push(u);
    synth.speaking = true;
    if (autoEnd)
      setTimeout(() => {
        if (!queue.includes(u)) return;
        queue = queue.filter((q) => q !== u);
        synth.speaking = queue.length > 0;
        u.onend?.();
      }, 10);
  },
};

const nav: Record<string, unknown> = { userAgent: 'test', platform: 'test', maxTouchPoints: 0 };
vi.stubGlobal('window', { speechSynthesis: synth, SpeechRecognition: FakeRec, addEventListener() {} });
vi.stubGlobal('document', doc);
vi.stubGlobal('navigator', nav);
vi.stubGlobal('speechSynthesis', synth);
vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);

const { voice, isAbort } = await import('../src/voice/speech.ts');
const { data } = await import('../src/store.ts');
const tick = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));
const liveRecs = (): FakeRec[] => FakeRec.all.filter((r) => !r.ended);

beforeEach(async () => {
  voice.abort();
  await tick(120);
  spoken.length = 0;
  FakeRec.all.length = 0;
  FakeRec.failWith = null;
  autoEnd = true;
  doc.hidden = false;
  nav.standalone = undefined;
  data.settings.voiceEnabled = true;
  data.settings.sounds = false;
  data.settings.listenWhileSpeaking = false;
  voice.setMic(true);
});

describe('voice channel', () => {
  it('speaks, then listens, and never listens while speaking', async () => {
    const p = voice.speak('Your move.');
    expect(voice.speaking).toBe(true);
    const w = voice.waitInput();
    await tick(5);
    expect(liveRecs().length).toBe(0);
    await p;
    expect(voice.speaking).toBe(false);
    await tick();
    expect(liveRecs().length).toBe(1);
    expect(voice.listening).toBe(true);
    liveRecs()[0].hear('knight f3');
    expect(await w).toEqual(['knight f3']);
  });

  it('queues overlapping speak() calls instead of interleaving them, and stays "speaking" until the last ends', async () => {
    const a = voice.speak(['One. This is the first sentence of the first call.', 'And this is its second sentence.']);
    const b = voice.speak('Second call.');
    await a;
    expect(voice.speaking).toBe(true);
    await b;
    expect(voice.speaking).toBe(false);
    expect(spoken[spoken.length - 1]).toBe('Second call.');
  });

  it('delivers a tap made while the question is read, but drops a stale leftover', async () => {
    const p = voice.speak('Is it check?');
    voice.submit('yes');
    await p;
    expect(await voice.waitInput()).toEqual(['yes']);
    vi.useFakeTimers();
    try {
      voice.submit('no');
      vi.advanceTimersByTime(11000);
      let got: string[] | null = null;
      void voice.waitInput().then((a) => (got = a), () => undefined);
      await Promise.resolve();
      expect(got).toBeNull();
      expect(voice.waiting).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a result from a recogniser that was already stopped (previous question)', async () => {
    const w1 = voice.waitInput();
    await tick();
    const old = liveRecs()[0];
    voice.submit('e4');
    expect(await w1).toEqual(['e4']);
    old.hear('late echo');
    const w2 = voice.waitInput();
    let got: string[] | null = null;
    void w2.then((a) => (got = a));
    await tick();
    expect(got).toBeNull();
    liveRecs()[0].hear('d4');
    expect(await w2).toEqual(['d4']);
  });

  it('keeps the listening flag when an old recogniser ends after a new one started', async () => {
    const w = voice.waitInput();
    await tick();
    const first = liveRecs()[0];
    await voice.speak('Hello.'); // stops `first`, then listening restarts
    await tick(3);
    first.end();
    await tick();
    expect(voice.listening).toBe(true);
    voice.submit('x');
    await w;
  });

  it('pauses: no speech, no microphone, buttons still answer, and resumes cleanly', async () => {
    const w = voice.waitInput();
    await tick();
    expect(voice.listening).toBe(true);
    let changes = 0;
    const off = voice.onChange(() => changes++);
    voice.setPaused(true);
    expect(voice.paused).toBe(true);
    expect(changes).toBeGreaterThan(0);
    expect(voice.listening).toBe(false);
    let said = false;
    const sp = voice.speak('Later.').then(() => (said = true));
    await tick(150);
    expect(spoken).toEqual([]);
    expect(said).toBe(false);
    expect(liveRecs().length).toBe(0);
    voice.listenOnce();
    await tick();
    expect(liveRecs().length).toBe(0);
    expect(voice.waiting).toBe(true);
    voice.setPaused(false);
    await sp;
    expect(spoken).toEqual(['Later.']);
    await tick();
    expect(voice.listening).toBe(true);
    voice.setPaused(true);
    voice.submit('resume');
    expect(await w).toEqual(['resume']);
    voice.setPaused(false);
    off();
  });

  it('pausing cuts the current speech short and abort() ends the pause', async () => {
    autoEnd = false;
    let done = false;
    const p = voice.speak('A long explanation.').then(() => (done = true));
    await tick(5);
    voice.setPaused(true);
    await p;
    expect(done).toBe(true);
    expect(voice.speaking).toBe(false);
    const queued = voice.speak('Never said.');
    const w = voice.waitInput();
    voice.abort();
    await queued;
    await expect(w).rejects.toSatisfy(isAbort);
    expect(voice.paused).toBe(false);
    expect(spoken).toEqual(['A long explanation.']);
  });

  it('does not open the microphone while the page is hidden and recovers when it is shown again', async () => {
    autoEnd = false; // the engine silently dies in the background: onend never fires
    doc.hidden = true;
    const p = voice.speak('Your move.');
    const w = voice.waitInput();
    await tick();
    expect(liveRecs().length).toBe(0);
    synth.speaking = false;
    doc.hidden = false;
    for (const fn of docListeners.visibilitychange ?? []) fn();
    await p; // the stuck utterance is released
    await tick();
    expect(voice.speaking).toBe(false);
    expect(liveRecs().length).toBe(1);
    doc.hidden = true;
    for (const fn of docListeners.visibilitychange ?? []) fn();
    expect(voice.listening).toBe(false);
    voice.submit('ok');
    await w;
  });

  it('explains that voice input is unavailable in the installed iOS app', async () => {
    nav.standalone = true;
    FakeRec.failWith = 'service-not-allowed';
    const w = voice.waitInput();
    await tick(60);
    expect(voice.sttBlocked).toBe(true);
    expect(voice.sttError).toBe('Voice input is not available in the installed app on this iPhone. Open Blindr in Safari for voice, or type and tap your answers.');
    await tick(300);
    expect(FakeRec.all.length).toBe(1); // blocked: no restart loop
    voice.submit('e4');
    expect(await w).toEqual(['e4']);
  });

  it('backs off instead of spinning when recognition keeps ending immediately', async () => {
    const w = voice.waitInput();
    for (let i = 0; i < 40; i++) {
      await tick(25);
      for (const r of liveRecs()) r.end();
    }
    expect(FakeRec.all.length).toBeLessThan(8);
    voice.submit('x');
    await w;
  });
});
