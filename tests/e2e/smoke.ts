// End-to-end smoke test against a running build (npm run build && npx vite preview --port 4173).
// Run: node tests/e2e/smoke.ts [url]
import { createRequire } from 'node:module';
import { Position, isLightSquare, parseSq } from '../../src/chess/board.ts';
import { Searcher } from '../../src/chess/search.ts';
import { knightPath } from '../../src/training/exercises.ts';

const { chromium } = createRequire(import.meta.url)('playwright');
const URL = process.argv[2] ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOTS ?? '';

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 420, height: 860 } });
await ctx.addInitScript(() => {
  if (!localStorage.getItem('blindr.v1')) {
    localStorage.setItem('blindr.v1', JSON.stringify({ version: 1, settings: { voiceEnabled: false, handsFree: false, botDelay: false, sounds: false, blunderGuard: false } }));
  }
});
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e: Error) => errors.push('pageerror: ' + e.message));
page.on('console', (m: { type(): string; text(): string }) => m.type() === 'error' && errors.push('console: ' + m.text()));

const shot = async (name: string) => SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` }));
const send = async (text: string) => {
  await page.fill('.sess-input', text);
  await page.press('.sess-input', 'Enter');
};
const prompt = async () => (await page.textContent('.sess-prompt')) ?? '';
const done = async () => {
  await page.click('.result-actions button:has-text("Done")');
  await page.waitForSelector('.session', { state: 'detached' });
};
const waitPromptChange = async (old: string) => {
  await page.waitForFunction((o: string) => document.querySelector('.sess-prompt')?.textContent !== o, old, { timeout: 15000 });
};

await page.goto(URL);
await page.waitForSelector('.next-card');
await shot('01-path');
await page.click('text=Got it');
await page.waitForSelector('.next-card');

// ---- Step 1: square colours, answered correctly ----
if (!/Learn it/.test((await page.textContent('.next-card .btn.primary')) ?? '')) throw new Error('Step 1 does not offer the lesson');
await page.click('.next-card .btn.primary');
await page.waitForSelector('.session');
// First the lesson: cards with a board, then practice that does not count.
const progress = async () => (await page.textContent('.sess-head-text')) ?? '';
const next = async () => {
  await page.waitForTimeout(350); // a double tap is ignored
  await page.click('.sess-pad .btn:has-text("Next")');
};
for (let i = 1; i <= 5; i++) {
  await page.waitForFunction((n: number) => document.querySelector('.sess-head-text')?.textContent?.includes(`Lesson · ${n} of 5`), i, { timeout: 5000 });
  if (!(await page.isVisible('.sess-board svg'))) throw new Error('The lesson card has no board');
  await shot(`02-lesson-${i}`);
  await next();
}
for (let i = 0; i < 6; i++) {
  await page.waitForFunction(() => /[a-h][1-8]: light or dark\?$/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 5000 });
  if (await page.isVisible('.sess-board svg')) throw new Error('The practice question shows the board');
  const s = parseSq(/([a-h][1-8]): light/.exec(await prompt())![1]);
  const wrong = i === 1;
  await page.waitForTimeout(350);
  await page.click(`.sess-pad .pad-btn:has-text("${isLightSquare(s) !== wrong ? 'Light' : 'Dark'}")`);
  await page.waitForFunction((w: string) => document.querySelector('.sess-prompt')?.textContent?.startsWith(w), wrong ? 'Not quite. On the' : 'Right. On the', { timeout: 5000 });
  if (!(await page.isVisible('.sess-board svg'))) throw new Error('The explanation has no board');
  if (wrong) await shot('02-lesson-wrong');
  if (!(await progress()).includes(`${wrong ? 0 : i < 1 ? 1 : i - 1} of 4`)) throw new Error('Streak: ' + (await progress()));
  await next();
}
await page.waitForFunction(() => /real thing/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 5000 });
if (await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('blindr.v1') ?? '{}').exercises ?? {}).length)) throw new Error('Practice was counted');
await next();
await page.waitForFunction(() => /Question 1 of 20/.test(document.querySelector('.sess-head-text')?.textContent ?? ''), null, { timeout: 5000 });
if (/odd is dark|Right\. On/.test((await page.textContent('.sess-log')) ?? '')) throw new Error('The test starts with the explanations on screen');
console.log('Lesson before step 1 OK');
for (let i = 0; i < 20; i++) {
  await page.waitForFunction(() => /^[a-h][1-8]\?$/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 15000 });
  const p = await prompt();
  const sq = parseSq(p.slice(0, 2));
  if (i === 3) await shot('02-colors');
  await send(isLightSquare(sq) ? 'light' : 'dark');
  await page.waitForFunction((o: string) => document.querySelector('.sess-prompt')?.textContent !== o || !!document.querySelector('.result'), p, { timeout: 15000 });
}
await page.waitForSelector('.result', { timeout: 15000 });
const res1 = await page.textContent('.result');
console.log('Step 1 result:', res1?.replace(/\s+/g, ' ').slice(0, 120));
if (!res1?.includes('Step complete')) throw new Error('Step 1 not passed');
await shot('03-result');
await done();

// ---- Step 2: diagonals ----
await page.click('.next-card .btn.primary');
for (let i = 0; i < 20; i++) {
  await page.waitForFunction(() => /same diagonal\?$/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 15000 });
  const p = await prompt();
  const [a, b] = [parseSq(p.slice(0, 2)), parseSq(p.slice(7, 9))];
  const same = Math.abs((a & 7) - (b & 7)) === Math.abs((a >> 4) - (b >> 4));
  await send(i === 5 ? 'banana' : same ? 'yes' : 'no');
  if (i === 5) {
    await page.waitForFunction(() => (document.querySelector('.sess-prompt')?.textContent ?? '').startsWith('Sorry'), null, { timeout: 5000 });
    await page.waitForTimeout(200);
    await send(same ? 'yeah' : 'nope');
  }
  await page.waitForFunction((o: string) => document.querySelector('.sess-prompt')?.textContent !== o || !!document.querySelector('.result'), p, { timeout: 15000 });
}
await page.waitForSelector('.result');
console.log('Step 2 result:', (await page.textContent('.result'))?.replace(/\s+/g, ' ').slice(0, 80));
await done();

// ---- Step 3: knight ----
await page.click('.next-card .btn.primary');
for (let i = 0; i < 12; i++) {
  await page.waitForFunction(() => /How many moves\?$/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 15000 });
  const p = await prompt();
  const m = p.match(/from ([a-h][1-8]) to ([a-h][1-8])/)!;
  const n = knightPath(parseSq(m[1]), parseSq(m[2])).length - 1;
  await send(String(n));
  await page.waitForFunction((o: string) => document.querySelector('.sess-prompt')?.textContent !== o || !!document.querySelector('.result'), p, { timeout: 15000 });
}
await page.waitForSelector('.result');
console.log('Step 3 result:', (await page.textContent('.result'))?.replace(/\s+/g, ' ').slice(0, 80));
await done();

// ---- Practice: puzzles level 3, solved via the debug hook, plus one wrong + one illegal answer ----
await page.goto(URL + '#/practice');
await page.waitForSelector('.tile');
await shot('04-practice');
await page.click('.tile:has-text("Level 3")');
for (let i = 0; i < 10; i++) {
  await page.waitForFunction(() => /Find (the best move|mate)/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 20000 });
  const info = await page.evaluate(() => {
    const w = window as unknown as { __blindrPuzzle: { fen(): string; puzzle: { solution: string[]; mate?: number } } };
    return { fen: w.__blindrPuzzle.fen(), sol: w.__blindrPuzzle.puzzle.solution, mate: w.__blindrPuzzle.puzzle.mate };
  });
  const pos = Position.fromFEN(info.fen);
  if (i === 0) {
    // A legal but wrong move first, then an illegal one.
    const wrong = pos.legalMoves().find((m) => m.from !== pos.moveFromText(info.sol[0])!.from);
    if (wrong) {
      const old = await prompt();
      await send(pos.san(wrong));
      await waitPromptChange(old);
      console.log('  wrong move feedback:', await prompt());
    }
    const old2 = await prompt();
    await send('queen a1 to h8 please');
    await waitPromptChange(old2);
    console.log('  odd input feedback:', await prompt());
  }
  if (i === 1) await shot('05-puzzle');
  let cur = Position.fromFEN(info.fen);
  const first = cur.moveFromText(info.sol[0])!;
  const old = await prompt();
  await send(cur.san(first).replace(/[+#]/g, ''));
  await waitPromptChange(old);
  if (info.mate === 2) {
    await page.waitForFunction(() => /finish it/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 10000 });
    const now = await page.evaluate(() => (window as unknown as { __blindrPuzzle: { fen(): string } }).__blindrPuzzle.fen());
    cur = Position.fromFEN(now);
    const mate = cur.legalMoves().find((m) => {
      cur.makeMove(m);
      const r = cur.isCheckmate();
      cur.unmakeMove();
      return r;
    })!;
    const o2 = await prompt();
    await send(cur.san(mate));
    await waitPromptChange(o2);
  }
  if (i < 9) {
    await page.waitForFunction(() => /Say next/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 15000 });
    if (i === 0) await shot('06-puzzle-solved');
    await send('next');
  }
}
await page.waitForSelector('.result', { timeout: 20000 });
console.log('Puzzles result:', (await page.textContent('.result'))?.replace(/\s+/g, ' ').slice(0, 100));
await done();

// ---- Practice: 2-board simul vs ~400, played with a depth-2 engine by typing moves ----
await page.goto(URL + '#/practice');
await page.waitForSelector('#practice-level');
await page.click('[role="radiogroup"][aria-label="Boards"] button:has-text("2")');
await page.selectOption('#practice-level', 'b400');
await page.click('text=Start game');
await page.waitForSelector('.session');
let moves = 0;
let illegalTried = false;
while (moves < 400) {
  await page.waitForFunction(
    () => {
      const t = document.querySelector('.sess-prompt')?.textContent ?? '';
      return /Your move|^Board \d\. [A-Za-z]|^Black: |^White: /.test(t) || !!document.querySelector('.result');
    },
    null,
    { timeout: 30000 },
  );
  if (await page.$('.result')) break;
  const p = await prompt();
  const bm = p.match(/Board (\d)/);
  const bi = bm ? Number(bm[1]) - 1 : 0;
  const st = await page.evaluate(() => {
    const g = (window as unknown as { __blindrGame: { fens(): string[]; done(): boolean[] } }).__blindrGame;
    return { fens: g.fens(), done: g.done() };
  });
  const pos = Position.fromFEN(st.fens[bi]);
  if (!illegalTried && moves === 2) {
    illegalTried = true;
    await send('queen h7');
    await page.waitForFunction(() => /Illegal/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 5000 });
    console.log('  illegal feedback:', await prompt());
    await send('repeat');
    await page.waitForTimeout(300);
  }
  if (moves === 4) await shot('07-simul');
  const best = new Searcher(60000).search(pos.clone(), 2).move!;
  const words = ['', 'pawn', 'knight', 'bishop', 'rook', 'queen', 'king'][best.piece & 7];
  // Mix input styles: SAN, and spoken style.
  const san = pos.san(best).replace(/[+#]/g, '');
  const text = moves % 3 === 0 && !san.startsWith('O') && !best.promo && (best.piece & 7) !== 1 && !/^[NBRQK][a-h1-8]x?[a-h][1-8]/.test(san.slice(0, 4)) ? `${words} to ${san.slice(-2)}` : san;
  const old = p;
  await send(text);
  moves++;
  await page.waitForFunction((o: string) => document.querySelector('.sess-prompt')?.textContent !== o || !!document.querySelector('.result'), old, { timeout: 30000 });
}
await page.waitForSelector('.result', { timeout: 30000 });
console.log(`Simul finished after ${moves} user moves:`, (await page.textContent('.result'))?.replace(/\s+/g, ' ').slice(0, 140));
await shot('08-simul-result');
await page.click('.result-actions button:has-text("Review")');
await page.waitForSelector('.review');
if (await page.$('.session')) throw new Error('Session view still open after going to the review');
await page.keyboard.press('ArrowLeft');
await page.click('.review >> text=Copy PGN');
await shot('09-review');
await page.goto(URL + '#/progress');
await page.waitForSelector('.skills');
await shot('10-progress');
await page.goto(URL + '#/settings');
await page.waitForSelector('.setting');
await shot('11-settings');

// ---- Choices on the practice screen are remembered ----
await page.goto(URL + '#/practice');
await page.waitForSelector('#practice-level');
if ((await page.inputValue('#practice-level')) !== 'b400') throw new Error('Opponent level was not remembered');
if ((await page.getAttribute('[role="radiogroup"][aria-label="Boards"] button:has-text("2")', 'aria-checked')) !== 'true') throw new Error('Board count was not remembered');

// ---- An interrupted game can be resumed, and Back leaves the session instead of the app ----
await page.click('[role="radiogroup"][aria-label="Boards"] button:has-text("1")');
await page.click('text=Start game');
await page.waitForSelector('.session');
await page.waitForFunction(() => /Your move/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 30000 });
{
  const old = await prompt();
  await send('e4');
  // The opponent's reply is announced as "Black: ...".
  await page.waitForFunction((o: string) => /Your move|^Black: /.test(document.querySelector('.sess-prompt')?.textContent ?? '') && document.querySelector('.sess-prompt')?.textContent !== o, old, { timeout: 30000 });
}
// Pause and resume with the keyboard.
await page.locator('.sess-main').click({ position: { x: 5, y: 5 } });
await page.keyboard.press('p');
await page.waitForSelector('.pause-card');
await page.keyboard.press('Enter');
await page.waitForSelector('.pause-card', { state: 'detached' });
// Browser Back stops the session and shows the saved game.
await page.goBack();
await page.waitForSelector('.result');
if (!(await page.textContent('.result'))?.includes('Game saved')) throw new Error('Stopped game was not offered for resuming: ' + (await page.textContent('.result')));
await done();
if (!page.url().includes('#/practice')) throw new Error('Leaving the session changed the page: ' + page.url());
await page.goto(URL + '#/path');
await page.waitForSelector('.banner:has-text("Unfinished")');
await page.reload();
await page.waitForSelector('.banner:has-text("Unfinished")');
await page.click('.banner >> text=Resume');
await page.waitForSelector('.session');
await page.waitForFunction(() => (document.querySelector('.sess-prompt')?.textContent ?? '').length > 3, null, { timeout: 30000 });
console.log('  resume recap:', await prompt());
{
  const fens = await page.evaluate(() => (window as unknown as { __blindrGame: { fens(): string[] } }).__blindrGame.fens());
  if (!/ w /.test(fens[0]) || fens[0].startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP')) throw new Error('Resumed game lost its moves: ' + fens[0]);
}
await page.keyboard.press('Escape');
await page.waitForSelector('.result');
await page.click('.result-actions button:has-text("Discard")');
await page.waitForSelector('.session', { state: 'detached' });
if (await page.$('.banner:has-text("Unfinished")')) throw new Error('Discarded game is still offered');

// ---- A 60 second sprint starts and counts answers ----
await page.goto(URL + '#/practice');
await page.click('.drill:has-text("Square colours") >> text=Sprint');
await page.waitForSelector('.session');
for (let i = 0; i < 3; i++) {
  await page.waitForFunction(() => /^[a-h][1-8]\?$/.test(document.querySelector('.sess-prompt')?.textContent ?? ''), null, { timeout: 15000 });
  const p = await prompt();
  await send(isLightSquare(parseSq(p.slice(0, 2))) ? 'light' : 'dark');
  await page.waitForFunction((o: string) => document.querySelector('.sess-prompt')?.textContent !== o, p, { timeout: 15000 });
}
await page.click('[aria-label="Stop the session"]');
await page.waitForSelector('.result');
console.log('Sprint stopped:', (await page.textContent('.result'))?.replace(/\s+/g, ' ').slice(0, 90));
await done();

// ---- Laptop layout: sidebar navigation and keyboard shortcuts ----
await page.setViewportSize({ width: 1440, height: 900 });
await page.goto(URL + '#/path');
await page.waitForSelector('.tabs .tab[aria-current="page"]');
await page.keyboard.press('3');
await page.waitForSelector('.screen.progress');
if (!(await page.title()).startsWith('Progress')) throw new Error('Document title not updated: ' + (await page.title()));
await page.keyboard.press('4');
await page.waitForSelector('.screen.settings');
await page.click('[role="radiogroup"][aria-label="Theme"] button:has-text("Light")');
if ((await page.getAttribute('html', 'data-theme')) !== 'light') throw new Error('Light theme was not applied');
await shot('12-settings-light-desktop');
await page.goto(URL + '#/review/does-not-exist');
await page.waitForSelector('text=Game not found');

await browser.close();
if (errors.length) {
  console.log('ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('E2E OK');
