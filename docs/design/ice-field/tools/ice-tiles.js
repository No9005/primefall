// The Ice tiles of the snow map "Polarnacht" (ADR 0031): a whole tile of ice in three variants, and a rim for each side
// that faces snow. Runs in a browser page after docs/design/tools/pixel-atlas.js, like tileset.js.
//
// Ice is a layer on top of the ground (it can lie on snow, on the Prime Zone floor, under Cover), so these are decals with
// some transparency: the tile below shows through a little. The variants join without a seam: the sheen bands repeat once
// per 8 px of height, which is how far the next tile along a row or a column is shifted.
// Three looks are drawn for the owner to choose from; the chosen one goes into buildSprites() in tileset.js.

const ICE_LOOKS = {
  glass: { label: 'A  Glass',  alpha: .86, base: '#2c5676', base2: '#41759a', sheen: '#8cc6e4', spark: '#e4f6ff', crack: '#24506f', rim: '#a8dcf2', lip: '#1f3f5a', cracks: [0, 1, 1], frost: 0 },
  frost: { label: 'B  Frost',  alpha: .82, base: '#4a7a9a', base2: '#6a9ab6', sheen: '#b4d8ec', spark: '#ffffff', crack: '#eaf6fd', rim: '#e4f4fc', lip: '#35607e', cracks: [0, 1, 1], frost: .3 },
  clear: { label: 'C  Clear',  alpha: .5,  base: '#4d9cc4', base2: '#6cb8dc', sheen: '#d8f4ff', spark: '#ffffff', crack: '#f0faff', rim: '#bfeaff', lip: '#2c6c92', cracks: [0, 0, 1], frost: 0 }
};

const SIDE_OF = { n: (u, v) => v, s: (u, v) => 1 - v, w: (u, v) => u, e: (u, v) => 1 - u };

// A crack: a thin line from a start inside the tile, two pixels along for every pixel up or down, with a lit pixel under it.
function iceCrack(s, look, n, seed) {
  const crack = rgb(look.crack), spark = rgb(look.spark);
  let x = -10 + Math.round(hash(n, seed, 61) * 6), y = Math.round((hash(seed, n, 62) - .5) * 6), dy = hash(seed, n, 64) < .5 ? -1 : 1;
  for (let k = 0; k < 16; k++) {
    if (Math.abs(x) / 2 + Math.abs(y) > 6.5) break;
    s.px(x, y, crack, look.alpha); s.px(x + 1, y, crack, look.alpha); s.px(x, y + 1, spark, .35 * look.alpha);
    x += 2; if (k % 3 === 2) { if (hash(k + n * 5, seed, 63) < .5) dy = -dy; y += dy; }
  }
}

function iceTile(name, look, n) {
  const s = new Sprite(name, 'decal', 24), c = { base: rgb(look.base), base2: rgb(look.base2), sheen: rgb(look.sheen), spark: rgb(look.spark) };
  eachTilePixel((x, y, u, v) => {
    const b = u + v;   // the height of the pixel in the diamond, 0 to 2: bands of it run across the screen
    let col = mix(c.base, c.base2, hash(x >> 2, (y >> 1) + n * 5, 3) * .7);
    if (look.frost && hash(x, y + n * 3, 41) < look.frost) col = mix(col, WHITE, .35);
    const band = frac(b), seg = hash(x >> 3, Math.floor(b) + n * 2, 42);
    if (seg < .5 && band < .09) col = mix(col, c.sheen, .85);
    else if (seg < .5 && band < .17) col = mix(col, c.sheen, .3);
    if (hash(x, (y >> 1) + n * 9, 43) < .018) col = c.spark;
    s.px(x, y, col, look.alpha);
  });
  if (look.cracks[n]) { iceCrack(s, look, n, 1); if (n === 2) iceCrack(s, look, n, 2); }
  return s;
}

// The rim on a side that faces snow: a lit lip on the two sides turned to the light (north, west), a dark one on the others.
function iceEdge(name, look, side) {
  const s = new Sprite(name, 'decal', 24), lit = side === 'n' || side === 'w';
  eachTilePixel((x, y, u, v) => {
    const d = SIDE_OF[side](u, v);
    if (d < .08) s.px(x, y, rgb(lit ? look.rim : look.lip), lit ? .95 : .9);
    else if (d < .15 && lit) s.px(x, y, rgb(look.rim), .3);
  });
  return s;
}

function iceSprites(look, prefix) {
  const out = [];
  for (let n = 0; n < 3; n++) out.push(iceTile(prefix + 'ice_tile_' + n, look, n));
  for (const side in SIDE_OF) out.push(iceEdge(prefix + 'ice_edge_' + side, look, side));
  return out;
}
