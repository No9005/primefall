// Renders the end-screen scenes (320 x 148 px) into .build/scene-<name>.png. Run: node render-scenes.cjs vF dF (after node build-rigs.mjs)
let chromium; try { chromium = require('@playwright/test').chromium; } catch { chromium = require('playwright').chromium; }
const fs = require('fs');
const path = require('path');
const B = path.join(__dirname, '.build') + '/';
const AS = path.join(__dirname, '..', '..', '..', '..', 'apps', 'web', 'public', 'assets', 'notstrom-map') + '/';
const b64 = p => 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
const variants = fs.readFileSync(path.join(__dirname, 'variants.js'), 'utf8');
(async () => {
  const br = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}); const page = await br.newPage();
  page.on('pageerror', e => console.error('PAGEERR', e.message)); page.on('console', m => console.log('LOG', m.text()));
  await page.setContent('<html><body></body></html>');
  await page.addScriptTag({ content: fs.readFileSync(B + 'rigs-bundle.js', 'utf8') });
  await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, 'scene.js'), 'utf8') });
  await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, 'frontal.js'), 'utf8') });
  await page.addScriptTag({ content: variants });
  const atlas = b64(AS + 'notstrom.png'), json = JSON.parse(fs.readFileSync(AS + 'notstrom.json', 'utf8'));
  for (const name of process.argv.slice(2)) {
    const d = await page.evaluate(async ([n, a, j]) => await drawScene(VARIANTS[n], a, j), [name, atlas, json]);
    fs.writeFileSync(B + 'scene-' + name + '.png', Buffer.from(d.split(',')[1], 'base64'));
    console.log('wrote', name);
  }
  await br.close();
})();
