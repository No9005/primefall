// Renders a layout (a text file, one row per line, characters as in assemble.js) from the written atlas, as the game would draw it.
// Run from the repository root:  node docs/design/ice-field/tools/render-layout.mjs <layout.txt> <out.png> [scale]
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const assets = join(here, '..', '..', '..', '..', 'apps', 'web', 'public', 'assets', 'ice-field');
const [layoutFile, outFile, scale = '2'] = process.argv.slice(2);
const layout = (await readFile(resolve(layoutFile), 'utf8')).split('\n').filter(Boolean);
const chromium = (() => { try { return require('@playwright/test').chromium; } catch { return require('playwright').chromium; } })();
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage();
  page.on('pageerror', error => { throw error; });
  await page.setContent('<!doctype html><html><body></body></html>');
  for (const file of [join(here, '..', '..', 'tools', 'pixel-atlas.js'), join(here, 'assemble.js')]) await page.addScriptTag({ content: await readFile(file, 'utf8') });
  const json = JSON.parse(await readFile(join(assets, 'polarnacht.json'), 'utf8')), tileset = JSON.parse(await readFile(join(assets, 'tileset.json'), 'utf8'));
  const png = 'data:image/png;base64,' + (await readFile(join(assets, 'polarnacht.png'))).toString('base64');
  const url = await page.evaluate(async ({ png, json, tileset, layout, scale }) => {
    const image = new Image(); image.src = png; await image.decode();
    const rows = layout.length, cols = layout[0].length;
    const cv = assemble(image, json, tileset, layout, { gate: [Math.floor(cols / 2), Math.floor(rows / 2)], ring: [Math.floor(cols / 2), Math.floor(rows / 2)] });
    const big = document.createElement('canvas'); big.width = cv.width * scale; big.height = cv.height * scale;
    const x = big.getContext('2d'); x.imageSmoothingEnabled = false; x.fillStyle = tileset.sky; x.fillRect(0, 0, big.width, big.height); x.drawImage(cv, 0, 0, big.width, big.height);
    return big.toDataURL('image/png');
  }, { png, json, tileset, layout, scale: Number(scale) });
  await writeFile(resolve(outFile), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
} finally { await browser.close(); }
