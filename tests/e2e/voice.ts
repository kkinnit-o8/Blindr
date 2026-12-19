// Voice-loop test with a fake SpeechRecognition + speechSynthesis injected into the page.
// Run against a build: node tests/e2e/voice.ts [url]
import { createRequire } from 'node:module';
import { Position } from '../../src/chess/board.ts';
import { Searcher } from '../../src/chess/search.ts';
import { moveWords } from '../../src/voice/say.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.argv[2] ?? 'http://localhost:4173/';

const browser = await chromium.launch();
const ctx = await browser.newContext();
await ctx.addInitScript(() => {
  const w = window as unknown as Record<string, unknown> & { __heard: string[]; __spoken: string[]; __recStarts: number; __recWhileSpeaking: number; __speaking: boolean };
  w.__heard = [];
  w.__spoken = [];
  w.__recStarts = 0;
  w.__recWhileSpeaking = 0;
  w.__speaking = false;
  class FakeRec {
    onstart?: () => void;
    onresult?: (e: unknown) => void;
    onend?: () => void;
    onerror?: (e: unknown) => void;
    lang = '';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    private dead = false;
    private timer: ReturnType<typeof setTimeout> | undefined;
    start() {
      w.__recStarts++;
      if (w.__speaking) w.__recWhileSpeaking++;
      this.timer = setTimeout(() => {
        this.onstart?.();
        const poll = () => {
          if (this.dead) return;
          const t = w.__heard.shift();
          if (t === undefined) {
            this.timer = setTimeout(poll, 40);
            return;
          }
          const alt = Object.assign([{ transcript: t, confidence: 0.9 }], { isFinal: true });
          this.onresult?.({ results: [alt] });
          this.dead = true;
          this.onend?.();
        };
        poll();
      }, 20);
    }
    abort() {
      if (this.dead) return;
      this.dead = true;
      clearTimeout(this.timer);
      setTimeout(() => this.onend?.(), 0);
    }
    stop() {
      this.abort();
    }
  }
  w.webkitSpeechRecognition = FakeRec;
  w.SpeechRecognition = FakeRec;
  const fakeSynth = {
    paused: false,
    speaking: false,
    pending: false,
    getVoices: () => [],
    addEventListener() {},
    resume() {},
    cancel() {
      w.__speaking = false;
    },
    speak(u: SpeechSynthesisUtterance) {
      w.__spoken.push(u.text);
      w.__speaking = true;
      setTimeout(() => {
        w.__speaking = false;
        u.onend?.(new Event('end') as SpeechSynthesisEvent);
      }, 15);
    },
  };
  Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth, configurable: true });
  localStorage.setItem('blindr.v1', JSON.stringify({ version: 1, onboarded: true, settings: { voiceEnabled: true, handsFree: true, botDelay: false, sounds: false } }));
});
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e: Error) => errors.push(e.message));
page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push(m.text()));
await page.goto(URL + '#/practice');
await page.waitForSelector('text=Start game');
await page.selectOption('.form-grid label:has-text("Opponents") select', 'b400');
await page.click('text=Start game');
await page.waitForSelector('.session');

const say = (t: string) => page.evaluate((x: string) => (window as unknown as { __heard: string[] }).__heard.push(x), t);
const fen = () => page.evaluate(() => (window as unknown as { __blindrGame: { fens(): string[] } }).__blindrGame.fens()[0]);
const plyOf = (f: string) => {
  const p = f.split(' ');
  return (Number(p[5]) - 1) * 2 + (p[1] === 'b' ? 1 : 0);
};

// Commands by voice.
await page.waitForFunction(() => /Your move/.test(document.querySelector('.sess-prompt')?.textContent ?? ''));
await say('where is my queen');
await page
  .waitForFunction(() => /Your queen: d1/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 5000 })
  .catch(async (e: Error) => {
    console.log(
      await page.evaluate(() => ({
        log: document.querySelector('.sess-log')?.textContent,
        status: document.querySelector('.sess-status')?.textContent,
        w: { starts: (window as any).__recStarts, heard: (window as any).__heard, spoken: (window as any).__spoken },
      })),
    );
    throw e;
  });
await say('night to f three'); // misheard "knight to f3"
let n = 0;
let last = await fen();
await page.waitForFunction((l: string) => (window as unknown as { __blindrGame: { fens(): string[] } }).__blindrGame.fens()[0] !== l, last, { timeout: 5000 });
while (n < 60) {
  // wait for our turn (white to move) or the end
  await page.waitForFunction(
    () => {
      const f = (window as unknown as { __blindrGame: { fens(): string[]; done(): boolean[] } }).__blindrGame;
      return f.done()[0] || (f.fens()[0].split(' ')[1] === 'w' && /White|Black|Your move/.test(document.querySelector('.sess-prompt')?.textContent ?? ''));
    },
    null,
    { timeout: 20000 },
  );
  if (await page.$('.result')) break;
  const done = await page.evaluate(() => (window as unknown as { __blindrGame: { done(): boolean[] } }).__blindrGame.done()[0]);
  if (done) break;
  last = await fen();
  const pos = Position.fromFEN(last);
  const best = new Searcher(60000).search(pos.clone(), 2).move!;
  // Speak it the way a person would: "Knight f3", "e takes d5", "castles kingside".
  const spoken = moveWords(best, pos.san(best)).replace(/, (check|checkmate)$/, '');
  await say(spoken.toLowerCase());
  n++;
  await page.waitForFunction(
    (p: number) => {
      const g = (window as unknown as { __blindrGame: { fens(): string[]; done(): boolean[] } }).__blindrGame;
      const f = g.fens()[0].split(' ');
      return g.done()[0] || (Number(f[5]) - 1) * 2 + (f[1] === 'b' ? 1 : 0) > p;
    },
    plyOf(last),
    { timeout: 20000 },
  );
}
await page.waitForSelector('.result', { timeout: 20000 });
const stats = await page.evaluate(() => {
  const w = window as unknown as { __spoken: string[]; __recStarts: number; __recWhileSpeaking: number };
  return { spoken: w.__spoken, recStarts: w.__recStarts, recWhileSpeaking: w.__recWhileSpeaking };
});
console.log(`Voice game over after ${n} spoken moves:`, (await page.textContent('.result'))?.replace(/\s+/g, ' ').slice(0, 100));
console.log('Recognition starts:', stats.recStarts, '| started while speaking:', stats.recWhileSpeaking);
console.log('Sample TTS lines:', stats.spoken.slice(0, 8));
await browser.close();
if (errors.length) {
  console.log('ERRORS', errors);
  process.exit(1);
}
if (stats.recWhileSpeaking > 0) {
  console.log('FAIL: recogniser ran while the app was speaking');
  process.exit(1);
}
console.log('VOICE E2E OK');
