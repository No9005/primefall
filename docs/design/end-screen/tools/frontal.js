// Frontal (one-point perspective) room, like the hangar: back wall, side walls, ceiling, floor with the Prime Zone ellipse.
const VP = { x: 160, y: 66 }, BW = { x0: 84, x1: 236, y0: 14, y1: 84 };
const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

const GLYPH = { P: ['11110','10001','10001','11110','10000','10000','10000'], R: ['11110','10001','10001','11110','10100','10010','10001'], I: ['111','010','010','010','010','010','111'], M: ['10001','11011','10101','10001','10001','10001','10001'], E: ['11111','10000','10000','11110','10000','10000','11111'], Z: ['11111','00001','00010','00100','01000','10000','11111'], O: ['01110','10001','10001','10001','10001','10001','01110'], N: ['10001','11001','10101','10011','10001','10001','10001'] };
const FOCAL = 76, EYE_ = 18 / 76, CEIL_ = 52 / 76;        // one consistent room: back wall at depth 1, 76 px from the middle, 18 px under and 52 px over the horizon
function drawFrontRoom(g, V) {
  const img = g.createImageData(SW_, SH_), d = img.data, C = V.room, fog = hex(C.fog), fa = C.fogA;
  const put = (x, y, c) => { if (x < 0 || y < 0 || x >= SW_ || y >= SH_) return; const i = (y * SW_ + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255; };
  const fr = v => v - Math.floor(v), SP = .14;
  const lampsOut = [];
  for (let y = 0; y < SH_; y++) for (let x = 0; x < SW_; x++) {
    const dx = x - VP.x, ax = Math.abs(dx);
    const ceilY = ax <= 76 ? 14 : VP.y - CEIL_ * ax, floorY = ax <= 76 ? 84 : VP.y + EYE_ * ax;
    let col, z = 1;
    if (y < ceilY) {                                           // ceiling: cross ribs at equal depths, a light strip down the middle
      z = FOCAL * .684 / Math.max(1, VP.y - y); const X = dx * z / FOCAL, fp = fr((1 - z) / SP);
      col = C.ceil; if (fp < .2) col = C.beamLo; if (fp > .2 && fp < .26) col = C.beam; if (Math.abs(X) < .1) col = C.strip; if (Math.abs(X) > .96 && Math.abs(X) < 1.02) col = C.beam;
    } else if (y >= floorY) {                                  // floor: equal tiles, grout kept at about one pixel so it does not shimmer
      z = EYE_ * FOCAL / Math.max(1, y - VP.y); const X = dx * z / FOCAL, rv = Math.floor(z / .06), cu = Math.floor(X / .17);
      const tz = Math.min(.5, z * z / 18 / .06 * .9), tx = Math.min(.5, z / FOCAL / .17 * 1.1);
      col = ((cu + rv) & 1) ? C.floorA : C.floorB; if (hash(cu + 30, rv + 7) % 11 === 0) col = C.floorRust;
      if (fr(z / .06) < tz || fr(X / .17) < tx) col = C.grout;
      if (Math.abs(Math.abs(X) - .9) < z / FOCAL * 1.5) col = C.hazA;       // a hazard strip along each wall foot
    } else if (ax <= 76) {                                     // back wall at depth 1
      const px = x - BW.x0, py = y - BW.y0;
      col = C.wall; if (px % 19 === 0) col = C.seam; else if (px % 19 === 1) col = C.sideHi;
      if (py === 22 || py === 56) col = C.beam; if (py === 23 || py === 57) col = C.beamLo;
      if (x >= 130 && x <= 190) {                              // the shaft the core hangs in: ribbed, with hazard posts
        col = C.recess; if ((y >> 2) % 3 === 0) col = C.seam; if (x <= 132 || x >= 188) col = ((y >> 2) & 1) ? C.hazA : C.hazB;
      }
      if (y >= 76) col = ((x + y) >> 2) & 1 ? C.hazA : C.hazB;
    } else {                                                   // side wall: pillars at equal depths, two conduits along it
      z = FOCAL / ax; const Y = (VP.y - y) * z / FOCAL, fp = fr((1 - z) / SP);
      col = C.side; if (fp < .22) col = C.sideHi; if (fp < .04 || (fp > .22 && fp < .26)) col = C.seam;
      if (fp >= .26 && Math.abs(Y - .12) < z / FOCAL * 2.2) col = C.beam; if (fp >= .26 && Math.abs(Y - .3) < z / FOCAL * 1.2) col = C.beamLo;
      if (Y < -.02) col = (fp < .22) ? C.sideHi : C.floorB;   // a kick plate at the foot
    }
    const f = Math.max(0, Math.min(1, (z - .45) / .55)) * fa, c = hex(col);
    put(x, y, [c[0] + (fog[0] - c[0]) * f, c[1] + (fog[1] - c[1]) * f, c[2] + (fog[2] - c[2]) * f]);
  }
  // The Prime Zone: an ellipse on the floor, a yellow-black band around a lighter, tinted inside
  const cx = 160, cy = V.zoneY || 120, a = 66, b = 10;
  for (let y = cy - b - 4; y <= cy + b + 4; y++) for (let x = cx - a - 6; x <= cx + a + 6; x++) {
    const e = ((x - cx) / a) ** 2 + ((y - cy) / b) ** 2;
    if (e < .86) { const i = (y * SW_ + x) * 4; for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, d[i + k] * .8 + V.zoneTint[k] * .4); }
    else if (e < 1.14) put(x, y, hex(((Math.floor(Math.atan2((y - cy) / b, (x - cx) / a) * 9 + 20)) & 1) ? C.hazA : C.hazB));
  }
  g.putImageData(img, 0, 0);
  // stencil on the back wall
  const stencil = (word, x0, y0) => { let x = x0; for (const ch of word) { const gl = GLYPH[ch]; gl.forEach((row, r) => [...row].forEach((v, k) => { if (v === '1') { g.fillStyle = C.stencil; g.fillRect(x + k, y0 + r, 1, 1); } })); x += gl[0].length + 1; } };
  stencil('PRIME', 91, 62); stencil('ZONE', 196, 62);
  // lamps: ceiling strip lights at equal depths and lamps up the side walls
  for (let k = 0; k < 4; k++) {
    const z = 1 - k * SP * 1.5 - .02;
    for (const sx of [-1, 1]) { const x = Math.round(VP.x + sx * FOCAL * .5 / z), y = Math.round(VP.y - FOCAL * .684 / z); g.fillStyle = C.lamp; g.fillRect(x - 3, y, 6, 2); lampsOut.push({ x, y }); }
    for (const sx of [-1, 1]) { const x = Math.round(VP.x + sx * FOCAL / z), y = Math.round(VP.y - FOCAL * .45 / z); g.fillStyle = C.lamp; g.fillRect(x - (sx > 0 ? 0 : 1), y - 3, 2, 7); lampsOut.push({ x, y }); }
  }
  return lampsOut;
}
function disc(g, cx, cy, r, col) { g.fillStyle = col; for (let y = -r; y <= r; y++) { const w = Math.floor(Math.sqrt(r * r - y * y + r * .5)); g.fillRect(cx - w, cy + y, w * 2 + 1, 1); } }
function drawFrontCore(g, V) {
  const ox = 160, oy = V.orbY || 62, R = 11;
  g.fillStyle = '#20242f'; g.fillRect(159, -10, 3, oy - R - 6 + 10); g.fillStyle = '#3c4354'; g.fillRect(159, -10, 1, oy - R - 4 + 10);
  g.fillStyle = '#2a2f3c'; g.fillRect(155, oy - R - 8, 11, 5); g.fillStyle = '#4a5266'; g.fillRect(155, oy - R - 8, 11, 1);
  if (V.beam) { for (let k = 0; k < 4; k++) { g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = V.beamColor.replace('A', (V.beam * (.25 - k * .05)).toFixed(2)); g.fillRect(ox - 2 - k, oy, 5 + k * 2, (V.zoneY || 116) - oy); g.restore(); } }
  const open = V.clawOpen || 0;
  const prong = side => { for (let th = 18; th <= 78 + open; th += 3) { const a = th * Math.PI / 180, px = ox + side * Math.round(Math.sin(a) * (R + 4)), py = oy - Math.round(Math.cos(a) * (R + 4)); g.fillStyle = '#2d3342'; g.fillRect(px - 1, py - 1, 3, 3); g.fillStyle = '#6a7390'; g.fillRect(px - (side > 0 ? 1 : 0), py - 1, 1, 1); } };
  prong(-1); prong(1);
  if (V.orbDead) {
    disc(g, ox, oy, R, '#0d0b14'); disc(g, ox - 1, oy - 1, R - 2, '#171320'); g.fillStyle = '#2c2540'; g.fillRect(ox - 6, oy - 7, 3, 2);
    g.fillStyle = '#ff7a2a'; for (const [x, y] of [[-3, -4], [-2, -3], [-1, -1], [0, 0], [1, 1], [1, 2], [2, 3], [2, 4]]) g.fillRect(ox + x, oy + y, 1, 1);
    g.fillStyle = '#ffd070'; g.fillRect(ox, oy, 1, 1);
  } else {
    for (const [r, c] of [[R, V.orb[0]], [R - 2, V.orb[1]], [R - 5, V.orb[2]], [R - 8, V.orb[3]]]) disc(g, ox, oy, r, c);
  }
}
function frontGlow(g, V, lamps) {
  for (const l of lamps) { const t = tinted('light', V.lampGlowColor, 1, .08); g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = V.lampGlow; g.drawImage(t.c, Math.round(l.x - t.ax), Math.round(l.y + 1 - t.ay)); g.restore(); }
}
