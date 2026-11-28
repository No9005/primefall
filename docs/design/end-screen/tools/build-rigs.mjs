// Bundles the three Hero rigs (docs/design/heroes/tools/rigs) into one script for the end-screen scenes. Run: node build-rigs.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const rigs = join(here, '..', '..', 'heroes', 'tools', 'rigs') + '/';
const tail = `
function renderPose(extra){ const p = Object.assign({}, REST, extra); drawFigure(p); return fig; }
return { renderPose, REST, SW, SH, OX, OY };`;
let script = 'const RIGS = {};\n';
for (const h of ['bruiser','controller','assassin']) {
  script += `RIGS.${h} = (() => {\n${await readFile(rigs+h+'.js','utf8')}\n${tail}\n})();\n`;
}
script += `
window.renderHero = (hero, pose, scale) => {
  const r = RIGS[hero], c = r.renderPose(pose);
  const o = document.createElement('canvas'); o.width = r.SW*scale; o.height = r.SH*scale;
  const g = o.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(c, 0, 0, o.width, o.height);
  return o.toDataURL('image/png');
};`;
await mkdir(join(here, '.build'), { recursive: true });
await writeFile(join(here, '.build', 'rigs-bundle.js'), script);
console.log('ok', script.length);
