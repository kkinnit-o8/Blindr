// The lesson before square colours: taps, keys, pauses and small screens.
// Run against the preview server: node tests/e2e/lesson.ts [url]
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.argv[2] ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOTS ?? '';
const browser = await chromium.launch();
const check = (ok: boolean, msg: string): void => {
  if (!ok) throw new Error('FAIL ' + msg);
  console.log('ok  ' + msg);
};
type Spoken = { text: string; voice: string };
const open = async (width: number, height: number, state: object, mic: '' | 'ok' | 'denied' = '') => {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000, isMobile: width < 1000 });
  await ctx.addInitScript(
    ([st, m]: [object, string]) => {
      const w = window as unknown as Record<string, unknown>;
      class Rec {
        onerror: ((e: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        start(): void {
          if (m === 'denied') setTimeout(() => (this.onerror?.({ error: 'not-allowed' }), this.onend?.()), 10);
        }
        abort(): void {}
        stop(): void {}
      }
      w.SpeechRecognition = m ? Rec : undefined;
      w.webkitSpeechRecognition = m ? Rec : undefined;
      const mk = (name: string, lang: string, localService: boolean) => ({ name, lang, localService, default: false, voiceURI: name });
      const voices = [mk('Hedda', 'de-DE', true), mk('Google US English', 'en-US', false)];
      const spoken: Spoken[] = [];
      w.__spoken = spoken;
      w.SpeechSynthesisUtterance = class {
        text: string;
        voice: { name: string } | null = null;
        constructor(t: string) {
          this.text = t;
        }
      };
      Object.defineProperty(window, 'speechSynthesis', {
        configurable: true,
        value: {
          speaking: false, pending: false, paused: false, getVoices: () => voices, addEventListener() {}, resume() {}, cancel() {},
          speak(u: { text: string; voice: { name: string } | null; onend?: (e: unknown) => void }) {
            if (u.text.trim()) spoken.push({ text: u.text, voice: u.voice?.name ?? '' });
            setTimeout(() => u.onend?.({}), 10);
          },
        },
      });
      if (!localStorage.getItem('blindr.v1')) localStorage.setItem('blindr.v1', JSON.stringify({ version: 2, onboarded: true, ...st }));
    },
    [state, mic],
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  await page.goto(URL);
  const head = (re: RegExp): Promise<unknown> => page.waitForFunction((r: string) => new RegExp(r).test(document.querySelector('.sess-head-text')?.textContent ?? ''), re.source);
  const prompt = async (): Promise<string> => (await page.textContent('.sess-prompt')) ?? '';
  return { ctx, page, head, prompt };
};
const quiet = { voiceEnabled: false, handsFree: false, sounds: false };

{
  const { ctx, page, head } = await open(390, 844, { settings: quiet });
  await page.click('.next-card .btn.primary');
  await head(/Lesson · 1 of 5/);
  const b = (await page.locator('.chip:has-text("Skip the lesson")').boundingBox())!;
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(150);
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(500);
  await head(/Question 1 of 20/);
  check(!(await page.evaluate(() => JSON.parse(localStorage.getItem('blindr.v1')!).exercises?.colors)), 'a double tap on Skip does not answer the first question');
  await ctx.close();
}
{
  // Text off and typed answers on a laptop.
  const { ctx, page, head, prompt } = await open(1280, 720, { settings: { ...quiet, showText: false }, lessons: { colors: 1 } });
  await page.click('text=Repeat the lesson');
  await head(/Lesson · 1 of 5/);
  await page.click('[aria-label^="Pause"]');
  await page.click('button:has-text("Resume")');
  await page.waitForTimeout(200);
  check(/^First, a trick/.test(await prompt()), 'the text is still there after a pause, also with the text turned off');
  await page.click('[aria-label="Stop the session"]');
  await page.click('.result-actions button:has-text("Again")');
  await head(/Lesson · 1 of 5/);
  check(true, 'Again after stopping the lesson opens the lesson');
  for (let i = 2; i <= 5; i++) {
    await page.waitForTimeout(350);
    await page.keyboard.press('Enter');
    await head(new RegExp(`Lesson · ${i} of 5`));
  }
  await page.waitForTimeout(350);
  await page.keyboard.press('Enter');
  await head(/Practice/);
  await page.fill('.sess-input', 'light');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  check(/On the .-file/.test(await prompt()), 'a double Enter still shows the explanation');
  await page.waitForTimeout(350);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /light or dark\?$/.test(document.querySelector('.sess-prompt')?.textContent ?? ''));
  check(true, 'and Enter goes on from it');
  await ctx.close();
}
for (const [w, hgt] of [[667, 331], [844, 390], [375, 553], [390, 844], [1280, 720]] as const) {
  const { ctx, page, head } = await open(w, hgt, { settings: { voiceEnabled: true, handsFree: false, sounds: false } }, 'denied');
  await page.click('.next-card .btn.primary');
  for (let i = 1; i < 4; i++) {
    await head(new RegExp(`Lesson · ${i} of 5`));
    await page.waitForTimeout(350);
    await page.click('.sess-pad .btn');
  }
  await head(/Lesson · 4 of 5/);
  await page.click('.mic-btn');
  await page.waitForTimeout(200);
  const r = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const m = document.querySelector('.sess-main')!;
    return { over: m.scrollHeight - m.clientHeight, board: Math.round(box('.sess-board svg').width), inside: box('.sess-board svg').bottom <= box('.sess-main').bottom + 1, mic: box('.mic-btn').width, note: box('.sess-heard').height, text: document.querySelector('.sess-heard')!.textContent };
  });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/lesson-${w}x${hgt}.png` });
  check(r.over <= 1 && r.inside && r.board >= 130 && r.mic >= 40, `the lesson fits ${w}x${hgt} (board ${r.board})`);
  check(r.note > 0 && /blocked/i.test(r.text ?? ''), 'and says that the microphone is blocked');
  await ctx.close();
}
{
  // The ladder reads English words, so it keeps the English voice while there is internet.
  const { ctx, page } = await open(390, 844, { settings: { voiceEnabled: true, handsFree: false, sounds: false }, ladder: { best: 12, next: 2, tries: 20 } });
  await page.goto(URL + '#/practice');
  check(await page.isVisible('text=Back to 13 pieces'), 'after a restart from 1 there is a way back to the best level');
  await page.click('text=Go on with 2 pieces');
  await page.waitForTimeout(200);
  const said = await page.evaluate(() => (window as unknown as { __spoken: Spoken[] }).__spoken);
  check(said.length > 0 && said.every((s: Spoken) => s.voice === 'Google US English'), 'the ladder speaks with the English voice');
  await ctx.close();
}
await browser.close();
console.log('LESSON E2E OK');
