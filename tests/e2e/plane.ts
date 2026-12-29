// Plane mode with the network switched off: load once, go offline, reload, play a typed game.
// Run against the preview server: node tests/e2e/plane.ts [url]
import { createRequire } from 'node:module';
import { Position } from '../../src/chess/board.ts';
import { Searcher } from '../../src/chess/search.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.argv[2] ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOTS ?? '';
type W = { __spoken: { text: string; local: boolean }[]; __recStarts: number; __blindrGame: { fens(): string[]; done(): boolean[] } };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
await ctx.addInitScript(() => {
  const w = window as unknown as Record<string, unknown> & W;
  w.__spoken = [];
  w.__recStarts = 0;
  class Rec {
    start(): void {
      w.__recStarts++;
    }
    abort(): void {}
    stop(): void {}
  }
  w.SpeechRecognition = Rec;
  w.webkitSpeechRecognition = Rec;
  const mk = (name: string, localService: boolean) => ({ name, lang: 'en-US', localService, default: false, voiceURI: name });
  const voices = [mk('Google US English', false), mk('Device English', true)];
  class Utter {
    voice: { localService: boolean } | null = null;
    onend: ((e: unknown) => void) | null = null;
    volume = 1;
    text: string;
    constructor(t: string) {
      this.text = t;
    }
  }
  w.SpeechSynthesisUtterance = Utter;
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      speaking: false, pending: false, paused: false, getVoices: () => voices, addEventListener() {}, resume() {}, cancel() {},
      speak(u: Utter) {
        if (u.text.trim()) w.__spoken.push({ text: u.text, local: !!u.voice?.localService });
        setTimeout(() => u.onend?.({}), 15);
      },
    },
  });
  // Voice is off and the mic is on in the settings: plane mode must speak anyway and never listen.
  if (!localStorage.getItem('blindr.v1')) localStorage.setItem('blindr.v1', JSON.stringify({ version: 2, onboarded: true, settings: { voiceEnabled: false, handsFree: true, botDelay: false, sounds: false, showText: false, eyesClosed: true, blunderGuard: false } }));
});
const page = await ctx.newPage();
page.setDefaultTimeout(12000);
const errors: string[] = [];
page.on('pageerror', (e: Error) => errors.push('pageerror: ' + e.message));

const check = (ok: unknown, what: string): void => {
  if (!ok) throw new Error('FAILED: ' + what);
  console.log('ok  ' + what);
};
const text = async (sel: string): Promise<string> => ((await page.textContent(sel)) ?? '').trim();
const fen = (i = 0): Promise<string> => page.evaluate((n: number) => (window as unknown as W).__blindrGame.fens()[n], i);
const spoken = (): Promise<{ text: string; local: boolean }[]> => page.evaluate(() => (window as unknown as W).__spoken);
const send = async (t: string): Promise<void> => {
  await page.fill('.sess-input', t);
  await page.press('.sess-input', 'Enter');
};
const promptIs = (re: RegExp): Promise<unknown> => page.waitForFunction((s: string) => new RegExp(s).test(document.querySelector('.sess-prompt')?.textContent ?? ''), re.source, { timeout: 15000 });
const shot = async (n: string): Promise<unknown> => SHOTS && page.screenshot({ path: `${SHOTS}/plane-${n}.png` });
const myMove = (f: string): string => {
  const p = Position.fromFEN(f);
  return p.san(new Searcher(60_000).search(p, 2).move!);
};
/** Play one move and wait for the reply (or the end of the game). */
const play = async (san: string): Promise<void> => {
  const before = await fen();
  await send(san);
  await page.waitForFunction((b: string) => {
    if (document.querySelector('.result')) return true;
    const f = (window as unknown as W).__blindrGame.fens()[0];
    return f !== b && f.split(' ')[1] === b.split(' ')[1] && /Your move/.test(document.querySelector('.sess-prompt')?.textContent ?? '');
  }, before, { timeout: 20000 });
};

await page.goto(URL + '#/practice');
await page.waitForSelector('.plane-card .offline-state.good', { timeout: 20000 });
check(/Works without internet/.test(await text('.offline-state')), 'the card says the app is saved for offline use');
await ctx.setOffline(true);
const dead = await page.evaluate((u: string) => fetch(u + 'favicon-not-cached-' + 1).then(() => false, () => true), URL);
check(dead, 'the network is really off');
await page.reload();
await page.waitForSelector('.plane-card .offline-state.good');
await shot('0-card');
await page.locator('.plane-card').scrollIntoViewIfNeeded();
await page.click('text=Start plane mode');
await promptIs(/Your move/);
check(await page.evaluate(() => document.activeElement?.classList.contains('sess-input')), 'the text field has the focus');
check(!(await page.isVisible('.mic-btn')) && !(await page.isVisible('.sess-dark')), 'no microphone button, no black screen');

await play('e4');
const san = await text('.sess-move-san');
check(/^1… \S+$/.test(san), `the reply is shown in notation (${san})`);
check(/Black played/.test(await text('.sess-move')), 'and labelled as the opponent\'s');
const said = await spoken();
check(said.some((s) => /^Black\b/.test(s.text)), `the reply is spoken (${said.at(-1)?.text})`);
check(said.every((s) => s.local), 'with a voice that is on the device');
await shot('1-move');

await send('Qh7');
await promptIs(/Illegal/);
check((await text('.sess-move-san')) === san, 'an illegal move is explained and the last reply stays visible');
await send('banana');
await promptIs(/can't read/);
check(!(await page.isVisible('.sess-board')), 'the board is hidden by default');
await page.click('.board-toggle');
check((await page.isVisible('.sess-board svg.board')) && /Hide board/.test(await text('.board-toggle')), 'the board opens with the button');
await page.waitForTimeout(5500);
check(await page.isVisible('.sess-board svg.board'), 'and stays open');
const label1 = await page.getAttribute('.sess-board svg', 'aria-label');
await play(myMove(await fen()));
check((await page.getAttribute('.sess-board svg', 'aria-label')) !== label1, 'the open board follows the game');
await shot('2-board');
await send('hide board');
await page.waitForSelector('.sess-board', { state: 'hidden' });
console.log('ok  "hide board" closes it');

await page.click('[aria-label="Turn the sound off"]');
const n = (await spoken()).length;
await play(myMove(await fen()));
check((await spoken()).length === n, 'the sound button silences the voice');
await page.click('[aria-label="Turn the sound on"]');
await send('moves');
await promptIs(/^1\. e4 /);
console.log('ok  "moves" shows', (await text('.sess-prompt')).slice(0, 60));

// The phone is locked / the app is closed mid-flight: continue from the home screen, still offline.
const saved = await fen();
await page.goto(URL + '#/path');
await page.reload();
await page.waitForSelector('text=Plane mode vs');
await page.click('button:has-text("Resume")');
await promptIs(/Your move/);
check((await fen()) === saved && !(await page.isVisible('.mic-btn')), 'the game resumes in plane mode after a reload');

await send('resign');
await page.waitForSelector('.pad-pair');
await page.click('.pad-pair button:has-text("No")');
await promptIs(/game on/);
for (let i = 0; i < 90 && !(await page.isVisible('.result')); i++) await play(myMove(await fen()));
if (!(await page.isVisible('.result'))) {
  await send('resign');
  await send('y');
}
await page.waitForSelector('.result');
console.log('ok  game finished:', (await text('.result-hero')).slice(0, 60));
await shot('3-result');
check((await page.evaluate(() => (window as unknown as W).__recStarts)) === 0, 'the microphone was never opened');
const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('blindr.v1')!).games.at(-1));
check(rec.boards[0].peeks === 2, `looks at the board are counted per move (${rec.boards[0].peeks})`);
await page.click('.result-actions button:has-text("Done")');
await page.waitForSelector('.session', { state: 'detached' });

// Slow speech: what is typed or tapped while Blindr is talking must not get lost.
await page.goto(URL + '#/practice');
await page.evaluate(() => {
  (window.speechSynthesis as unknown as { speak: unknown }).speak = (u: { onend?: (e: unknown) => void }) => setTimeout(() => u.onend?.({}), 900);
});
await page.click('text=Start plane mode');
await page.waitForTimeout(300);
await page.click('.board-toggle');
check(await page.isVisible('.sess-board svg.board'), 'the board opens during the introduction');
await page.click('.board-toggle');
await send('e4');
await page.waitForFunction(() => (window as unknown as W).__blindrGame.fens()[0].startsWith('rnbqkbnr/pppppppp/8/8/4P3') || / w /.test((window as unknown as W).__blindrGame.fens()[0]) && !(window as unknown as W).__blindrGame.fens()[0].includes('PPPPPPPP'), null, { timeout: 10000 });
console.log('ok  a move typed during the introduction is played');
await page.waitForFunction(() => /Black played/.test(document.querySelector('.sess-move')?.textContent ?? ''), null, { timeout: 10000 });
await page.evaluate(() => (document.activeElement as HTMLElement).blur());
await page.click('.movepad summary');
await page.click('.movepad .pad-btn:text-is("N")');
await page.waitForTimeout(1500); // the reply is spoken to the end meanwhile
await page.click('.movepad .pad-btn:text-is("f")');
await page.click('.movepad .pad-btn:text-is("3")');
check((await text('.move-display')) === 'Nf3', 'a move started on the keypad survives the end of the speech');
await page.evaluate(() => (document.querySelector('.sess-input') as HTMLElement).focus());

// The whole board and the move fit above an open phone keyboard, upright and sideways.
await page.click('.board-toggle');
for (const [width, height] of [[390, 464], [375, 300], [667, 184], [844, 184], [667, 375]]) {
  await page.setViewportSize({ width, height });
  await page.focus('.sess-input');
  await page.waitForTimeout(150);
  const fits = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const main = box('.sess-main');
    const inside = (s: string) => box(s).top >= main.top - 1 && box(s).bottom <= main.bottom + 1 && box(s).width > 60;
    return inside('.sess-board svg') && inside('.sess-move-san') && box('.sess-input').bottom <= innerHeight;
  });
  await shot(`5-${width}x${height}`);
  check(fits, `move, board and input fit in ${width}x${height}`);
}
await page.setViewportSize({ width: 390, height: 844 });
await page.click('[aria-label="Stop the session"]');
await page.click('button:has-text("Discard game")');
await page.waitForSelector('.session', { state: 'detached' });
await page.reload();

// Two boards as Black.
await page.goto(URL + '#/practice');
await page.click('[aria-label="Plane mode boards"] button:has-text("2")');
await page.click('[aria-label="Plane mode colour"] button:has-text("Black")');
await page.click('text=Start plane mode');
for (const b of [1, 2, 1]) {
  await page.waitForFunction((k: number) => new RegExp(`Board ${k} · White played`).test(document.querySelector('.sess-move')?.textContent ?? '') && /Your move/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), b, { timeout: 15000 });
  await send(myMove(await fen(b - 1)));
}
await shot('4-two-boards');
console.log('ok  two boards take turns');
await browser.close();
if (errors.length) throw new Error(errors.join('\n'));
console.log('PLANE E2E OK');
