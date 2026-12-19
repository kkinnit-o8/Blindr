// Renders the app icons to PNG with Playwright's Chromium: node scripts/gen-icons.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

function svg(size, maskable) {
  const pad = maskable ? size * 0.12 : 0;
  const r = maskable ? 0 : size * 0.22;
  const inner = size - pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f2736"/><stop offset="1" stop-color="#0d1016"/></linearGradient>
  </defs>
  <rect width="${size}" height="${size}" rx="${r}" fill="url(#bg)"/>
  <g transform="translate(${pad},${pad})">
    ${[0, 1, 2, 3].map((i) => `<rect x="${inner * (0.14 + i * 0.18)}" y="${inner * 0.8}" width="${inner * 0.18}" height="${inner * 0.08}" fill="${i % 2 ? '#8ca2ad' : '#dee3e6'}" opacity="0.9"/>`).join('')}
    <text x="${inner * 0.5}" y="${inner * 0.74}" text-anchor="middle" font-family="DejaVu Sans" font-size="${inner * 0.66}" fill="#f2b544">&#9822;&#xFE0E;</text>
    <rect x="${inner * 0.2}" y="${inner * 0.475}" width="${inner * 0.62}" height="${inner * 0.1}" rx="${inner * 0.045}" fill="#0b0e13" stroke="#ffd27a" stroke-width="${inner * 0.012}" transform="rotate(-10 ${inner * 0.5} ${inner * 0.525})"/>
  </g>
</svg>`;
}

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, maskable] of [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size, maskable)}</body></html>`);
  await page.screenshot({ path: join(out, name), omitBackground: !maskable, clip: { x: 0, y: 0, width: size, height: size } });
}
await browser.close();
console.log('icons written to', out);
