// Throw-away scene composer for the Victory / Defeat proposals. 320 x 148 logical pixels (the map's own pixel grid).
const SW_ = 320, SH_ = 148, T0 = { x: 160, y: 100 };
const tilePos = (c, r) => ({ x: T0.x + (c - r) * 16, y: T0.y + (c + r) * 8 });
const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingEnabled = false; return [c, g]; };
let ATLAS, FR;
function spr(g, name, x, y, o = {}) {
  const f = FR['deck.' + name]; if (!f) throw new Error('no frame ' + name);
  const { x: fx, y: fy, w, h } = f.frame, ax = f.anchor.x * w, ay = f.anchor.y * h;
  g.save(); g.globalAlpha = o.alpha ?? 1; if (o.op) g.globalCompositeOperation = o.op;
  g.drawImage(o.img || ATLAS, fx, fy, w, h, Math.round(x - ax), Math.round(y - ay), w, h);
  g.restore();
}
function tinted(name, color, alpha, scale) {   // a light / glow sprite filled with one colour
  const f = FR['deck.' + name], { x, y, w, h } = f.frame, W = Math.round(w * scale), H = Math.round(h * scale);
  const [c, g] = mk(W, H); g.imageSmoothingEnabled = true; g.drawImage(ATLAS, x, y, w, h, 0, 0, W, H);
  g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, W, H);
  return { c, ax: f.anchor.x * W, ay: f.anchor.y * H, alpha };
}
const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0); };
let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

function drawRoom(g, V) {
  g.fillStyle = V.void; g.fillRect(0, 0, SW_, SH_);
  const items = [];
  for (let c = -7; c <= 8; c++) for (let r = -7; r <= 8; r++) {
    const p = tilePos(c, r); if (p.x < -20 || p.x > SW_ + 20 || p.y < 0 || p.y > SH_ + 12) continue;
    if (c < -4 || r < -4) continue;                          // behind the back walls
    const zone = c >= -1 && c <= 1 && r >= -1 && r <= 1;
    const v = hash(c + 9, r + 9) % 7;
    spr(g, zone ? (V.guideDead ? 'floor_rust_' + (v % 2) : 'prime_floor') : v < 4 ? 'floor_plate_' + v : v < 6 ? 'floor_rust_' + (v - 4) : 'floor_grate_0', p.x, p.y);
  }
  // hazard band around the Prime Zone
  const haz = (c, r, k) => { const p = tilePos(c, r); spr(g, k, p.x, p.y); };
  for (let k = -1; k <= 1; k++) { haz(-2, k, 'hazard_edge_e'); haz(2, k, 'hazard_edge_w'); haz(k, -2, 'hazard_edge_s'); haz(k, 2, 'hazard_edge_n'); }
  haz(-2, -2, 'hazard_corner_se'); haz(2, -2, 'hazard_corner_sw'); haz(-2, 2, 'hazard_corner_ne'); haz(2, 2, 'hazard_corner_nw');
  spr(g, 'prime_ring', T0.x, T0.y, { alpha: V.ring });
  // guide lights toward the core from the front corners
  for (let k = 2; k <= 5; k++) { let p = tilePos(k, 0); spr(g, V.guideDead ? 'guide_col_dead' : 'guide_col', p.x, p.y); p = tilePos(0, k); spr(g, V.guideDead ? 'guide_row_dead' : 'guide_row', p.x, p.y); }
  // walls, back to front
  const walls = [];
  for (let k = -4; k <= 6; k++) { walls.push([k, -5]); walls.push([-5, k]); }
  walls.push([-5, -5]);
  walls.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]));
  const lamps = [];
  for (const [c, r] of walls) {
    const p = tilePos(c, r); if (p.y - 30 > SH_) continue;
    let n = 'wall_' + (hash(c + 3, r + 3) % 4);
    const lampAt = (r === -5 && (c === -2 || c === 3)) || (c === -5 && (r === -2 || r === 3));
    if (lampAt) { n = 'wall_lamp'; lamps.push(p); }
    if ((r === -5 && c > 5) || (c === -5 && r > 5)) n = 'wall_cut_' + (hash(c, r) % 2);
    spr(g, n, p.x, p.y);
  }
  // stencil text on the walls
  let p = tilePos(-1, -5); spr(g, 'text_south_reactor_right', p.x, p.y, { alpha: V.text });
  p = tilePos(-5, 0); spr(g, 'text_east_reactor_left', p.x, p.y, { alpha: V.text });
  return lamps;
}
function drawCore(g, V) {
  spr(g, 'core_claw_back', T0.x, T0.y);
  if (V.beam) spr(g, 'core_beam', T0.x, T0.y, { alpha: V.beam });
  const orb = FR['deck.core_orb'].frame;
  spr(g, V.orbFrame || 'core_orb', T0.x, T0.y);
  if (V.orbDark) { const t = tinted('core_orb', V.orbDark, .8, 1); g.drawImage(t.c, Math.round(T0.x - t.ax), Math.round(T0.y - t.ay)); }
  spr(g, 'core_claw_front', T0.x, T0.y);
}
function lightMap(V, lamps) {
  const [L, g] = mk(SW_, SH_); g.fillStyle = V.ambient; g.fillRect(0, 0, SW_, SH_); g.globalCompositeOperation = 'lighter';
  for (const l of V.lights) {
    const t = tinted('light', l.color, l.alpha, l.scale);
    g.save(); g.globalAlpha = Math.min(1, t.alpha); g.drawImage(t.c, Math.round(l.x - t.ax), Math.round(l.y - t.ay)); g.restore();
  }
  for (const p of lamps) {
    const t = tinted('light', V.lampLight.color, V.lampLight.alpha, V.lampLight.scale);
    g.save(); g.globalAlpha = Math.min(1, t.alpha); g.drawImage(t.c, Math.round(p.x - t.ax), Math.round(p.y - (V.frontal ? -2 : 14) - t.ay)); g.restore();
  }
  return L;
}
function stepped(g, fn) {   // per-pixel pass with flat steps (no gradients)
  const img = g.getImageData(0, 0, SW_, SH_), d = img.data;
  for (let y = 0; y < SH_; y++) for (let x = 0; x < SW_; x++) fn(d, (y * SW_ + x) * 4, x, y);
  g.putImageData(img, 0, 0);
}
function rays(g, cx, cy, n, color, a, reach) {
  const [c, h] = mk(SW_, SH_), img = h.getImageData(0, 0, SW_, SH_), d = img.data;
  for (let y = 0; y < SH_; y++) for (let x = 0; x < SW_; x++) {
    const dx = x - cx, dy = y - cy, ang = Math.atan2(dy, dx), dist = Math.hypot(dx, dy * 1.4);
    if (dist > reach || dist < 10) continue;
    const s = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * n * 2 + .25);
    if (s % 2) continue;
    const fall = Math.floor((1 - dist / reach) * 4) / 4; if (fall <= 0) continue;
    const i = (y * SW_ + x) * 4; d[i] = color[0]; d[i + 1] = color[1]; d[i + 2] = color[2]; d[i + 3] = 255 * a * fall;
  }
  h.putImageData(img, 0, 0); g.save(); g.globalCompositeOperation = 'lighter'; g.drawImage(c, 0, 0); g.restore();
}
function rect(g, x, y, w, h, col) { g.fillStyle = col; g.fillRect(Math.round(x), Math.round(y), w, h); }
function heroAt(g, hero, pose, x, y, flip, V) {
  const [hc, hg] = mk(136, 104);
  const url = renderHero(hero, pose, 1);
  return new Promise(res => { const im = new Image(); im.onload = () => {
    hg.drawImage(im, 0, 0);
    // soft contact shadow, two flat steps
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x - 15, y - 2, 30, 4); g.fillRect(x - 11, y - 4, 22, 8); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(x - 11, y - 3, 22, 6);
    // grade
    hg.globalCompositeOperation = 'source-atop';
    if (V.heroTint) { hg.fillStyle = V.heroTint; hg.fillRect(0, 0, 136, 104); }
    if (V.heroRim) { hg.globalCompositeOperation = 'lighter'; hg.fillStyle = V.heroRim; hg.globalAlpha = 1;
      // rim: pixels whose upper-left neighbour is empty
      const sd = hg.getImageData(0, 0, 136, 104), s = sd.data, out = hg.createImageData(136, 104), o = out.data;
      for (let yy = 1; yy < 104; yy++) for (let xx = 1; xx < 135; xx++) { const i = (yy * 136 + xx) * 4, u = ((yy - 1) * 136 + xx) * 4, l = (yy * 136 + xx - 1) * 4, r2 = (yy * 136 + xx + 1) * 4;
        if (s[i + 3] && (!s[u + 3] || (V.rimSide && !s[(V.rimSide > 0 ? r2 : l) + 3]))) { o[i] = V.rimRGB[0]; o[i + 1] = V.rimRGB[1]; o[i + 2] = V.rimRGB[2]; o[i + 3] = 255 * V.rimA; } }
      const [rc, rg] = mk(136, 104); rg.putImageData(out, 0, 0); hg.globalCompositeOperation = 'source-over'; hg.drawImage(rc, 0, 0);
    }
    g.save(); g.translate(x, y); if (flip) g.scale(-1, 1); g.drawImage(hc, -58, -86); g.restore(); res(); }; im.src = url; });
}
window.drawScene = async function (V, atlasUrl, atlasJson, skyUrl) {
  ATLAS = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = atlasUrl; }); FR = atlasJson.frames; seed = V.seed || 7;
  const [S, g] = mk(SW_, SH_);
  const lamps = V.frontal ? drawFrontRoom(g, V) : drawRoom(g, V); if (V.frontal) drawFrontCore(g, V); else drawCore(g, V);
  const L = lightMap(V, lamps); g.save(); g.globalCompositeOperation = 'multiply'; g.drawImage(L, 0, 0); g.restore();
  // glow layer
  if (V.frontal) frontGlow(g, V, lamps); else for (const p of lamps) { const t = tinted('wall_lamp_glow', V.lampGlowColor || '#ff5a48', V.lampGlow, 1); g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = V.lampGlow; g.drawImage(t.c, Math.round(p.x - t.ax), Math.round(p.y - t.ay)); g.restore(); }
  if (V.coreGlow) for (const k of V.coreGlow) { const t = tinted('light', k.color, k.alpha, k.scale); g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = k.alpha; g.drawImage(t.c, Math.round(T0.x - t.ax), Math.round((V.orbY || (T0.y - 64)) - t.ay)); g.restore(); }
  if (V.orbWhite && !V.frontal) spr(g, 'core_orb', T0.x, T0.y, { op: 'lighter', alpha: V.orbWhite });
  if (V.rays) rays(g, T0.x, V.orbY || (T0.y - 60), V.rays.n, V.rays.color, V.rays.a, V.rays.reach);
  if (V.extra) V.extra(g, { rect, tilePos, rnd, spr, tinted, stepped });
  // heroes
  for (const h of V.heroes) await heroAt(g, h.hero, h.pose, h.x, h.y, h.flip, V);
  if (V.after) V.after(g, { rect, rnd, stepped, tilePos, T0 });
  if (V.vignette) stepped(g, (d, i, x, y) => { const dx = (x - 160) / 160, dy = (y - 74) / 74, r = Math.hypot(dx * .85, dy * .9), k = Math.min(4, Math.max(0, Math.floor((r - .55) * 6))) * .13 * V.vignette; d[i] *= 1 - k; d[i + 1] *= 1 - k; d[i + 2] *= 1 - k; });
  return S.toDataURL('image/png');
};
