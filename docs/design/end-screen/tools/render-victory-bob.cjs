// The victory scene with the three Heroes bobbing, 8 pictures of a loop: .build/scene-vFanim<n>.png. Then: python3 compose.py --bob
let chromium; try { chromium = require('@playwright/test').chromium; } catch { chromium = require('playwright').chromium; }
const fs = require('fs');
const path = require('path');
const B = path.join(__dirname, '.build') + '/';
const AS = path.join(__dirname, '..', '..', '..', '..', 'apps', 'web', 'public', 'assets', 'notstrom-map') + '/';
const b64 = p => 'data:image/png;base64,' + fs.readFileSync(p).toString('base64');
(async () => {
  const br = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}); const page = await br.newPage();
  page.on('pageerror', e => console.error('PAGEERR', e.message));
  await page.setContent('<html><body></body></html>');
  for (const f of [B + 'rigs-bundle.js', path.join(__dirname, 'scene.js'), path.join(__dirname, 'frontal.js'), path.join(__dirname, 'variants.js')]) await page.addScriptTag({ content: fs.readFileSync(f, 'utf8') });
  const atlas = b64(AS + 'notstrom.png'), json = JSON.parse(fs.readFileSync(AS + 'notstrom.json', 'utf8'));
  const N = 8;
  for (let f = 0; f < N; f++) {
    const d = await page.evaluate(async ([f, N, a, j]) => {
      const V = Object.assign({}, VARIANTS.vF); V.heroes = VARIANTS.vF.heroes.map((h, i) => {
        const ph = [0, .37, .62][i], s = Math.sin(2 * Math.PI * (f / N + ph)), up = Math.abs(s);
        const pose = Object.assign({}, h.pose);
        pose.dy = -Math.round(2.4 * up); pose.armF = pose.armF + 7 * s; pose.armB = pose.armB - 7 * s; pose.stretch = (pose.stretch || 1) + .025 * up; pose.head = (pose.head || 0) - 3 * s;
        return Object.assign({}, h, { pose });
      });
      V.seed = 12 + f * 0;   // sparks stay where they are
      return await drawScene(V, a, j);
    }, [f, N, atlas, json]);
    fs.writeFileSync(B + `scene-vFanim${f}.png`, Buffer.from(d.split(',')[1], 'base64'));
  }
  await br.close();
})();
