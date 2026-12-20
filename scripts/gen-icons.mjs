// Renders the app icons and iOS launch screens to PNG with Playwright's Chromium:
//   node scripts/gen-icons.mjs
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const icons = join(root, 'public', 'icons');
const splash = join(root, 'public', 'splash');
mkdirSync(icons, { recursive: true });
mkdirSync(splash, { recursive: true });

const INK = '#0a0c11';
const BRASS = '#f2b544';

// The mark: a brass knight wearing a blindfold. Drawn on a 100x100 grid.
const KNIGHT = 'M31 80 C32 68 44 64 48 52 C43 56 35 63 29 64 C22 65 17 59 19 53 C22 44 30 34 35 22 L39 6 L49 17 C68 19 81 41 77 80 Z';
const mark = `<path d="${KNIGHT}" fill="${BRASS}"/><rect x="14" y="27" width="62" height="13" rx="6.5" fill="${INK}" stroke="#ffd68a" stroke-width="2.6" transform="rotate(-12 45 33)"/>`;

/** `scale` is the size of the mark relative to the canvas; maskable icons keep it inside the safe zone. */
function iconSvg(size, { radius = 0.23, scale = 0.72, flat = false } = {}) {
  const s = (size * scale) / 100;
  const off = (size - size * scale) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c2230"/><stop offset="1" stop-color="${INK}"/></linearGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${size * radius}" fill="${flat ? '#161a24' : 'url(#bg)'}"/>
  <g transform="translate(${off + size * 0.015} ${off - size * 0.01}) scale(${s})">${mark}</g>
</svg>`;
}

// iPhone launch screens (portrait): [css width, css height, pixel ratio]
const PHONES = [
  [440, 956, 3],
  [430, 932, 3],
  [428, 926, 3],
  [402, 874, 3],
  [393, 852, 3],
  [390, 844, 3],
  [375, 812, 3],
  [414, 896, 3],
  [414, 896, 2],
  [375, 667, 2],
];

const fontUrl = pathToFileURL(join(root, 'src', 'assets', 'fonts', 'fraunces-latin-opsz-normal.woff2')).href;
const splashHtml = (w, h) => `<html><head><style>
  @font-face { font-family: F; src: url('${fontUrl}') format('woff2'); font-weight: 100 900; }
  html, body { margin: 0; width: ${w}px; height: ${h}px; background: ${INK}; }
  /* flat background: a gradient would make every launch screen hundreds of kilobytes */
  body { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; }
  svg { width: 96px; height: 96px; }
  div { font: 420 34px F, Georgia, serif; color: #f1ead9; letter-spacing: -0.01em; }
</style></head><body>${iconSvg(96, { radius: 0.24, flat: true })}<div>Blindr</div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, opts, transparent] of [
  ['icon-192.png', 192, {}, true],
  ['icon-512.png', 512, {}, true],
  ['icon-maskable-512.png', 512, { radius: 0, scale: 0.56 }, false],
  ['apple-touch-icon.png', 180, { radius: 0, scale: 0.66 }, false],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${iconSvg(size, opts)}</body></html>`);
  await page.screenshot({ path: join(icons, name), omitBackground: transparent, clip: { x: 0, y: 0, width: size, height: size } });
}
writeFileSync(join(icons, 'favicon.svg'), iconSvg(64) + '\n');
await page.close();

const links = [];
for (const [w, h, dpr] of PHONES) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const p = await ctx.newPage();
  await p.setContent(splashHtml(w, h));
  await p.evaluate(() => document.fonts.ready);
  const name = `iphone-${w * dpr}x${h * dpr}.png`;
  await p.screenshot({ path: join(splash, name) });
  await ctx.close();
  links.push(`    <link rel="apple-touch-startup-image" href="./splash/${name}" media="(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)" />`);
}
await browser.close();
console.log(`icons written to ${icons}\nlaunch screens written to ${splash}\n\nindex.html links:\n${links.join('\n')}`);
