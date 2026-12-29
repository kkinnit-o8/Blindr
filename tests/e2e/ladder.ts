// Memory ladder: play it by tapping. Run against the preview server: node tests/e2e/ladder.ts [url]
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.argv[2] ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOTS ?? '';
type W = { __recStarts: number; __spoken: string[]; __cancels: number; __blindrLadder: { n: number; target(): [string, string][] } };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
await ctx.addInitScript(() => {
  const w = window as unknown as Record<string, unknown> & W;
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
  w.__spoken = [];
  w.__cancels = 0;
  w.SpeechSynthesisUtterance = class {
    text: string;
    onend: ((e: unknown) => void) | null = null;
    constructor(t: string) {
      this.text = t;
    }
  };
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: {
      speaking: false, pending: false, paused: false, getVoices: () => [], addEventListener() {}, resume() {},
      cancel: () => w.__cancels++,
      speak(u: { text: string; onend?: (e: unknown) => void }) {
        if (u.text.trim()) w.__spoken.push(u.text);
        setTimeout(() => u.onend?.({}), 15);
      },
    },
  });
  // Eyes closed and hands free are on: a mode played by looking and tapping must ignore both.
  if (!localStorage.getItem('blindr.v1')) localStorage.setItem('blindr.v1', JSON.stringify({ version: 2, onboarded: true, settings: { voiceEnabled: true, handsFree: true, sounds: false, eyesClosed: true } }));
});
const page = await ctx.newPage();
page.setDefaultTimeout(8000);
const errors: string[] = [];
page.on('pageerror', (e: Error) => errors.push(String(e)));
const check = (ok: boolean, msg: string): void => {
  if (!ok) throw new Error('FAIL ' + msg);
  console.log('ok  ' + msg);
};
const shot = async (name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/ladder-${name}.png` });
};
const target = (): Promise<[string, string][]> => page.evaluate(() => (window as unknown as W).__blindrLadder.target());
const stored = (): Promise<{ best: number; next: number; tries: number }> => page.evaluate(() => JSON.parse(localStorage.getItem('blindr.v1')!).ladder);
const prompt = async (): Promise<string> => (await page.textContent('.ladder-prompt')) ?? '';
const tap = async (sq: string, piece: string): Promise<void> => {
  const b = page.locator(`.ladder-palette [aria-label="${piece}"]`);
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  await page.click(`[data-sq="${sq}"]`);
};
const pieces = (): Promise<number> => page.locator('.ladder-board svg .pc').count();
const next = '.ladder-next';
const go = async (): Promise<void> => {
  await page.waitForTimeout(430); // a second tap right after the first is ignored
  await page.click(next);
};

await page.goto(URL + '#/practice');
await page.click('text=Start with 1 piece');
for (let n = 1; n <= 5; n++) {
  if (n > 1) await go();
  const t = await target();
  const LETTER: Record<string, string> = { king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: '' };
  const told = await page.locator('.ladder-notation li').allTextContents();
  check(JSON.stringify([...told].sort()) === JSON.stringify(t.map(([sq, p]) => LETTER[p.split(' ')[1]] + sq).sort()), `round ${n} tells ${told.join(' ')}`);
  check(!(await page.locator('.ladder svg.board').count()), 'without showing a board');
  await page.waitForTimeout(120);
  const spoken = await page.evaluate(() => (window as unknown as W).__spoken.splice(0).join(' '));
  check(t.every(([sq, p]) => spoken.toLowerCase().includes(`${p.split(' ')[1]} ${sq[0]} ${sq[1]}`)), `and says "${spoken}"`);
  if (n === 5) await shot('1-look');
  await go();
  check((await pieces()) === 0, 'the board is empty after hiding');
  check(await page.isDisabled('button:has-text("Check")'), 'Check waits for every piece');
  for (const [sq, p] of t) await tap(sq, p);
  if (n === 5) await shot('2-rebuild');
  await page.click('button:has-text("Check")');
  check((await prompt()) === 'Right!', `round ${n} is right`);
}
await shot('3-right');
check((await stored()).best === 5 && (await stored()).next === 6, 'best 5, next 6 are stored');

// Wrong: one piece on another square. The count stays, and a new position comes.
await go();
const t6 = await target();
await go();
const free = ['a4', 'b4', 'c4', 'd4', 'e4', 'f4', 'g4'].find((s) => !t6.some(([q]) => q === s))!;
await tap(free, t6[0][1]);
// Correct a slip first: tapping a placed piece takes it off, another piece replaces it.
await page.click(`[data-sq="${free}"]`);
check((await pieces()) === 0, 'tapping a piece again takes it off');
await tap(free, t6[0][1]);
for (const [sq, p] of t6.slice(1)) await tap(sq, p);
await page.click('button:has-text("Check")');
check(/^5 of 6 right/.test(await prompt()), 'a wrong answer says how many were right');
check((await page.textContent('.ladder-diff'))!.includes(`${t6[0][1]} ${t6[0][0]}`), 'and names the missed piece');
await shot('4-wrong');
check((await stored()).best === 5 && (await stored()).next === 6, 'a wrong answer keeps the count at 6');
await go();
check((await target()).length === 6 && JSON.stringify(await target()) !== JSON.stringify(t6), 'a new position with 6 again');

// A double tap skips nothing, a pause does not lose the reading, and the keyboard goes on where it was.
await page.waitForTimeout(100);
await page.evaluate(() => (window as unknown as W).__spoken.splice(0));
await page.keyboard.press('p');
check(await page.isVisible('text=Resume'), 'P pauses');
await page.click('text=Resume');
await page.waitForTimeout(150);
check((await page.evaluate(() => (window as unknown as W).__spoken.join(' '))).includes(':'), 'the position is read again after a pause');
await page.waitForTimeout(430);
await page.keyboard.press('Enter');
check((await page.locator('.ladder-grid').count()) === 1, 'Enter goes on after a pause');
const six = ['a3', 'b3', 'c3', 'd3', 'e3', 'f3'];
await page.click('[data-sq="h3"]');
check(/Pick a piece below first/.test(await prompt()), 'a square without a piece asks for one');
for (const sq of six) await tap(sq, 'white pawn');
check(/^Place them/.test(await prompt()), 'the hint goes away again');
await page.keyboard.press('ArrowRight');
check((await page.evaluate(() => document.activeElement?.getAttribute('data-sq'))) === 'g3', 'arrow keys start from the last square');
await page.dblclick('button:has-text("Check")');
await page.waitForTimeout(150);
check(/of 6 right/.test(await prompt()), 'a double tap on Check still shows the correction');
await page.click('[aria-label="Stop the session"]');
await page.waitForSelector('.result');
check(/New personal best/.test((await page.textContent('.result'))!), 'stopping shows the result');
await shot('5-result');
await page.click('button:has-text("Go on with 6")');
check((await target()).length === 6, '"Go on" continues with 6');
await page.click('[aria-label="Stop the session"]');
await page.waitForSelector('.result');
await page.click('button:has-text("Done")');
await page.goto(URL + '#/practice');
await page.locator('.ladder-card').scrollIntoViewIfNeeded();
await shot('6-card');
await page.reload();
check(await page.isVisible('text=Go on with 6 pieces'), 'the count survives a reload');

// Everything fits without scrolling, on phones and laptops, also with a long list of mistakes.
await page.evaluate(() => {
  const d = JSON.parse(localStorage.getItem('blindr.v1')!);
  d.ladder.next = 32;
  localStorage.setItem('blindr.v1', JSON.stringify(d));
});
await page.reload();
await page.click('text=Go on with 32 pieces');
const sizes: [number, number][] = [[390, 844], [390, 664], [375, 553], [320, 568], [667, 375], [667, 331], [844, 390], [1280, 720], [1440, 900], [768, 1024]];
const fits = async (stage: string): Promise<void> => {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(80);
    const r = await page.evaluate(() => {
      const m = document.querySelector('.sess-main')!;
      const b = document.querySelector('.ladder-board, .ladder-notes')!.getBoundingClientRect();
      const low = Math.max(...[...document.querySelectorAll('.ladder button')].map((x) => x.getBoundingClientRect().bottom));
      return { over: m.scrollHeight - m.clientHeight, board: Math.round(b.width), low: low - innerHeight };
    });
    await shot(`7-${stage}-${width}x${height}`);
    check(r.over <= 1 && r.low <= 0 && r.board >= 200, `${stage} fits ${width}x${height} (board ${r.board})`);
  }
};
await fits('look');
await go();
await fits('rebuild');
// wrong on purpose: 32 pawns
await page.setViewportSize({ width: 390, height: 844 });
for (const r of [3, 4, 5, 6]) for (const f of 'abcdefgh') await tap(f + r, 'white pawn');
await page.click('button:has-text("Check")');
await fits('wrong');
check((await page.evaluate(() => (window as unknown as W).__recStarts)) === 0, 'the microphone was never opened');
check(!errors.length, 'no page errors ' + errors.join());
await browser.close();
console.log('LADDER E2E OK');
