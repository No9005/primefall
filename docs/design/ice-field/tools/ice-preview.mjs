// Draws the Ice tiles of ice-tiles.js for a choice, without touching the atlas: one picture per look (a lake on snow,
// Ice in the Prime Zone, Ice under Cover) and one picture with every tile of every look, large.
// Run from the repository root:  node docs/design/ice-field/tools/ice-preview.mjs <output folder>
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, '..', 'overview'));
const chromium = (() => { try { return require('@playwright/test').chromium; } catch { return require('playwright').chromium; } })();
const bytes = url => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');

// 13 by 9 tiles. . snow, I ice, P Prime Zone floor, J ice on Prime Zone floor (the two strips of ADR 0031), K Half Cover on ice,
// H Half Cover, F Full Cover, # cliff
const SCENE_ROWS = [
  '.............',
  '..IIII.....#.',
  '.IIIIII.PPPPP',
  '.IIIIII.PJJJP',
  '..IIKII.PPPPP',
  '..IIIII.PJJJP',
  '...III..PPPPP',
  '..F..H.......',
  '#............'
];

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {});
try {
  await mkdir(out, { recursive: true });
  const page = await browser.newPage();
  page.on('pageerror', error => { throw error; });
  await page.setContent('<!doctype html><html><body></body></html>');
  for (const file of [join(here, '..', '..', 'tools', 'pixel-atlas.js'), join(here, 'tileset.js'), join(here, 'ice-tiles.js')]) await page.addScriptTag({ content: await readFile(file, 'utf8') });
  const pictures = await page.evaluate(async ({ scene }) => {
    const { list, groups } = buildSprites();
    for (const key in ICE_LOOKS) iceSprites(ICE_LOOKS[key], key + '_').forEach(sp => list.push(sp));
    const { png, json, info } = packAtlas(list, groups, { prefix: 'ice.', image: 'x.png', app: 'preview' });
    const tileset = { prefix: 'ice.', lighting: lightingManifest(LIGHTING), sprites: info, groups };
    const image = new Image(); image.src = png; await image.decode();
    const big = (cv, scale) => { const c = document.createElement('canvas'); c.width = cv.width * scale; c.height = cv.height * scale; const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.fillStyle = '#070c14'; x.fillRect(0, 0, c.width, c.height); x.drawImage(cv, 0, 0, c.width, c.height); return c; };
    const rows = scene.length, cols = scene[0].length, pad = 40, W = (cols + rows) * 16 + pad * 2, H = (cols + rows) * 8 + 150, X0 = rows * 16 + pad;
    const at = (c, r) => ({ x: X0 + (c - r) * 16, y: 70 + (c + r) * 8 + 8 });
    const K = (c, r) => (r < 0 || r >= rows || c < 0 || c >= cols ? ' ' : scene[r][c]);
    const isIce = k => k === 'I' || k === 'J' || k === 'K';
    const pictures = {};
    for (const key in ICE_LOOKS) {
      const S = stage(image, json, tileset, W, H), pre = key + '_';
      const tile = (name, c, r) => { const p = at(c, r); S.tile(name, p.x, p.y); }, put = (name, c, r) => { const p = at(c, r); S.put(name, p.x, p.y); };
      const pick = (g, c, r, salt) => tileset.groups[g][Math.floor(tileHash(c, r, salt) * tileset.groups[g].length)];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const k = K(c, r); if (k === '#') continue;
        tile(k === 'P' || k === 'J' ? 'prime_floor' : pick('snow', c, r, 6), c, r);
        if (isIce(k)) {
          put(pre + 'ice_tile_' + Math.floor(tileHash(c, r, 20) * 3), c, r);
          for (const [side, dc, dr] of [['n', 0, -1], ['s', 0, 1], ['w', -1, 0], ['e', 1, 0]]) if (!isIce(K(c + dc, r + dr))) put(pre + 'ice_edge_' + side, c, r);
        }
      }
      for (let sum = 0; sum <= cols + rows - 2; sum++) for (let r = 0; r < rows; r++) {
        const c = sum - r; if (c < 0 || c >= cols) continue; const k = K(c, r), p = at(c, r);
        if (k === '#') tile(pick('cliff', c, r, 9), c, r);
        else if (k === 'H' || k === 'K') { tile(pick('half_cover', c, r, 11), c, r); S.lamp('cover', p.x, p.y); }
        else if (k === 'F') { tile('full_cover', c, r); S.lamp('cover', p.x, p.y); }
      }
      for (const [c, r] of [[10, 4]]) { const p = at(c, r); S.lamp('centre', p.x, p.y); }
      const cv = big(S.finish(), 3), x = cv.getContext('2d');
      x.fillStyle = '#e8f0f8'; x.font = 'bold 30px sans-serif'; x.fillText(ICE_LOOKS[key].label, 24, 44);
      pictures[key] = cv.toDataURL('image/png');
    }
    // every tile of every look, large, on a snow tile and alone on dark
    const keys = Object.keys(ICE_LOOKS), names = ['ice_tile_0', 'ice_tile_1', 'ice_tile_2', 'ice_edge_n', 'ice_edge_e', 'ice_edge_s', 'ice_edge_w'];
    const sheet = document.createElement('canvas'); sheet.width = names.length * 40 + 80; sheet.height = keys.length * 28 + 6;
    const sx = sheet.getContext('2d'); sx.imageSmoothingEnabled = false; sx.fillStyle = '#070c14'; sx.fillRect(0, 0, sheet.width, sheet.height);
    const draw = (name, x, y) => { const f = json.frames['ice.' + name]; if (f) sx.drawImage(image, f.frame.x, f.frame.y, f.frame.w, f.frame.h, Math.round(x - f.anchor.x * f.frame.w), Math.round(y - f.anchor.y * f.frame.h), f.frame.w, f.frame.h); };
    keys.forEach((key, row) => names.forEach((n, i) => { draw('snow_' + (i % 3), 20 + i * 40 + 40, 14 + row * 28 + 6); draw(key + '_' + n, 20 + i * 40 + 40, 14 + row * 28 + 6); }));
    pictures.sheet = big(sheet, 4).toDataURL('image/png');
    return pictures;
  }, { scene: SCENE_ROWS });
  for (const [name, url] of Object.entries(pictures)) await writeFile(join(out, `ice-${name}.png`), bytes(url));
  console.log('written to ' + out + ': ' + Object.keys(pictures).join(', '));
} finally {
  await browser.close();
}
