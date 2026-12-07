/**
 * Regenerates LUMA's raster app icons from public/brand/luma-mark-white.svg:
 * browser-tab favicons, the iPhone home-screen icon (apple-touch-icon, opaque —
 * iOS fills transparency with black and rounds the corners itself) and the web
 * manifest icons (192/512 + a maskable 512 with a safe zone).
 *   node scripts/generate-icons.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PURPLE = '#5B3764';
const mark = readFileSync('public/brand/luma-mark-white.svg', 'utf8');
const markUri = `data:image/svg+xml;base64,${Buffer.from(mark).toString('base64')}`;
const out = 'public/brand/icons';

/** size px, mark height as a share of the canvas, corner radius share (0 = square). */
const ICONS = [
  ['favicon-16.png', 16, 0.74, 0.18],
  ['favicon-32.png', 32, 0.72, 0.18],
  ['favicon-48.png', 48, 0.7, 0.18],
  ['apple-touch-icon.png', 180, 0.6, 0],
  ['icon-192.png', 192, 0.62, 0.18],
  ['icon-512.png', 512, 0.62, 0.18],
  ['icon-maskable-512.png', 512, 0.5, 0],
];

const browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {});
const page = await browser.newPage({ deviceScaleFactor: 1 });
const pngs = {};
for (const [name, size, share, radius] of ICONS) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">
    <div style="width:${size}px;height:${size}px;background:${PURPLE};border-radius:${Math.round(size * radius)}px;display:flex;align-items:center;justify-content:center">
      <img src="${markUri}" style="height:${Math.round(size * share)}px;width:auto" />
    </div></body></html>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  const buf = await page.screenshot({ omitBackground: radius > 0, clip: { x: 0, y: 0, width: size, height: size } });
  writeFileSync(`${out}/${name}`, buf);
  pngs[name] = buf;
}
await browser.close();

// favicon.ico (legacy /favicon.ico requests): an ICO container holding PNG frames.
const frames = [['favicon-16.png', 16], ['favicon-32.png', 32], ['favicon-48.png', 48]];
const header = Buffer.alloc(6 + 16 * frames.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(frames.length, 4);
let offset = header.length;
frames.forEach(([name, size], i) => {
  const b = pngs[name];
  const e = 6 + i * 16;
  header.writeUInt8(size, e); header.writeUInt8(size, e + 1); header.writeUInt8(0, e + 2); header.writeUInt8(0, e + 3);
  header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6); header.writeUInt32LE(b.length, e + 8); header.writeUInt32LE(offset, e + 12);
  offset += b.length;
});
writeFileSync('public/favicon.ico', Buffer.concat([header, ...frames.map(([n]) => pngs[n])]));
console.log('icons written to', out, 'and public/favicon.ico');
