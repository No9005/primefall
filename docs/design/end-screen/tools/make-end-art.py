"""The pictures of the end screens in the game (apps/web/public/assets/end/), drawn from numbers:

    node docs/design/end-screen/tools/build-rigs.mjs
    PLAYWRIGHT_CHROMIUM_PATH=<chromium> node docs/design/end-screen/tools/render-scenes.cjs hallV hallD hallN
    python3 -I docs/design/end-screen/tools/make-end-art.py

hall-<outcome>.png   the hall without Heroes on the 320 x 148 grid (the scene shows it 3 times as large), cut to one palette without dither,
                     the column behind the title and the menu rows a little darker so that they read
title-<outcome>.png  the title in the Primefall letters (as the logo of the title screen) on the 960 x 444 frame, transparent
menu-<row>-<state>.png  the rows of the menu (the red pill is the highlighted state), 300 px wide on the 640 x 296 grid of the title screen's rows
door-panel.png, door-band.png  the tiles the doors of the transition are made of
Needs Pillow and NumPy.
"""
import os, sys, numpy as np
from PIL import Image, ImageDraw
HERE = os.path.dirname(os.path.abspath(__file__)); BUILD = os.path.join(HERE, '.build')
OUT = os.path.join(HERE, '..', '..', '..', '..', 'apps', 'web', 'public', 'assets', 'end')
sys.path.insert(0, os.path.join(HERE, '..', '..', 'title', 'tools'))
import pf
from pf import G, width as fw
os.makedirs(OUT, exist_ok=True)

def dilate(m, n=1):
    for _ in range(n):
        p = np.pad(m, 1); m = p[1:-1, 1:-1] | p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
    return m
def glyph_mask(text, scale, gap=1):
    cols = sum(len(G[c][0]) + gap for c in text) - gap; m = np.zeros((7 * scale, cols * scale), bool); x = 0
    for c in text:
        g = G[c]
        for r, row in enumerate(g):
            for k, ch in enumerate(row):
                if ch == '1': m[r * scale:(r + 1) * scale, (x + k) * scale:(x + k + 1) * scale] = True
        x += len(g[0]) + gap
    return m

# ---- halls ----
PAD = {'victory': .86, 'defeat': .8, 'draw': .86}
for name, src in (('victory', 'hallV'), ('defeat', 'hallD'), ('draw', 'hallN')):
    im = Image.open(os.path.join(BUILD, f'scene-{src}.png')).convert('RGB')
    q = np.array(im.quantize(colors=256, method=Image.MEDIANCUT, dither=Image.NONE).convert('RGB')).astype(float)
    q[4:81, 85:235] *= PAD[name]
    Image.fromarray(q.astype('uint8'), 'RGB').save(os.path.join(OUT, f'hall-{name}.png'))

# ---- titles: the letters of make_title.py's chunky(), at 9 px blocks on the 960 x 444 frame ----
W, H = 960, 444
STYLE = {
    'victory': dict(word='VICTORY', ext_hi=(226, 84, 24), ext_lo=(120, 28, 22), face_hi=(248, 252, 255), face_lo=(120, 200, 240)),
    'defeat': dict(word='DEFEAT', ext_hi=(150, 38, 34), ext_lo=(58, 14, 20), face_hi=(176, 184, 206), face_lo=(84, 94, 124)),
    'draw': dict(word='DRAW', ext_hi=(150, 130, 96), ext_lo=(70, 60, 52), face_hi=(236, 238, 232), face_lo=(150, 164, 184)),
}
OUTLINE = {'victory': (14, 10, 28), 'defeat': (10, 8, 18), 'draw': (12, 10, 22)}
def title(name, s=9, depth=9, y0=30):
    st = STYLE[name]; m = glyph_mask(st['word'], s, 1); x0 = (W - m.shape[1]) // 2
    arr = np.zeros((H, W, 3)); big = np.zeros((H, W), bool); big[y0:y0 + m.shape[0], x0:x0 + m.shape[1]] = m
    for d in range(depth, 0, -1):
        sh = np.zeros_like(big); sh[d:, d:] = big[:H - d, :W - d]; t = d / depth
        arr[sh & ~big] = np.array(st['ext_hi']) * (1 - t) + np.array(st['ext_lo']) * t
    allm = big.copy()
    for d in range(1, depth + 1):
        sh = np.zeros_like(big); sh[d:, d:] = big[:H - d, :W - d]; allm |= sh
    ring = dilate(allm, 2) & ~allm; arr[ring] = OUTLINE[name]
    ys, xs = np.nonzero(big)
    for yy, xx in zip(ys, xs):
        t = (yy - y0) / m.shape[0]; col = np.array(st['face_hi']) * (1 - t) + np.array(st['face_lo']) * t
        if not big[yy - 1, xx] or not big[yy, xx - 1]: col = np.array((255, 255, 255)) if st['face_hi'][0] > 200 else np.array(st['face_hi']) * 1.12
        elif (yy - y0) % (s * 3) == s * 3 - 1: col = col * .86
        arr[yy, xx] = np.clip(col, 0, 255)
    alpha = (allm | ring)
    rgba = np.dstack([np.clip(arr, 0, 255), alpha * 255]).astype('uint8')
    Image.fromarray(rgba, 'RGBA').save(os.path.join(OUT, f'title-{name}.png'))
for name in STYLE: title(name)

# ---- menu rows (the drawing of make_title.py's section 7; 300 px wide) ----
ROWS = [('playagain', 'PLAY AGAIN', 3), ('menu', 'MENU', 2), ('rematch', 'REMATCH', 3), ('leave', 'LEAVE', 2)]
for key, label, sc in ROWS:
    tw = fw(label, sc); bw = max(124, tw + 40) if sc == 3 else tw + 40; bh = 30 if sc == 3 else 22; BH = 40 if sc == 3 else 28
    for state in ('off', 'on'):
        im = Image.new('RGBA', (300, BH), (0, 0, 0, 0)); d = ImageDraw.Draw(im); bx = (300 - bw) // 2; by = (BH - bh) // 2
        if state == 'on':
            d.rounded_rectangle([bx - 3, by - 3, bx + bw + 3, by + bh + 3], radius=8, fill=(255, 60, 30)); d.rounded_rectangle([bx, by, bx + bw, by + bh], radius=6, fill=(150, 16, 18))
            for k in range(bh // 2): d.line([(bx + 3, by + 3 + k), (bx + bw - 3, by + 3 + k)], fill=(int(220 - k * 3), int(40 - k), 26))
            pf.text(d, (300 - tw) // 2, by + (bh - 7 * sc) // 2, label, (255, 255, 255), sc, shadow=(60, 6, 8))
        else:
            # a dark outline all round the label, so that it reads over the bright core of the Victory hall (the pill has a ground of its own)
            for ox, oy in ((-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)):
                pf.text(d, (300 - tw) // 2 + ox, by + (bh - 7 * sc) // 2 + oy, label, (14, 10, 28), sc)
            pf.text(d, (300 - tw) // 2, by + (bh - 7 * sc) // 2, label, (232, 238, 255), sc, shadow=(14, 10, 28))
        im.save(os.path.join(OUT, f'menu-{key}-{state}.png'))

# ---- door tiles on the 640 x 296 grid ----
panel = Image.new('RGB', (160, 296), (52, 60, 82)); g = ImageDraw.Draw(panel)
for x in range(0, 160, 40): g.line([(x, 0), (x, 296)], fill=(34, 40, 58), width=2); g.line([(x + 2, 0), (x + 2, 296)], fill=(72, 82, 108), width=1)
for y in (60, 150, 240): g.rectangle([0, y, 160, y + 3], fill=(34, 40, 58)); g.rectangle([0, y + 3, 160, y + 4], fill=(86, 98, 128))
for y in range(12, 296, 28):
    for x in range(10, 160, 40): g.rectangle([x, y, x + 2, y + 2], fill=(110, 122, 150))
panel.save(os.path.join(OUT, 'door-panel.png'))
band = Image.new('RGB', (40, 40))
for y in range(40):
    for x in range(40): band.putpixel((x, y), (224, 170, 46) if ((x + y) // 10) % 2 else (28, 27, 36))
band.save(os.path.join(OUT, 'door-band.png'))
print('written to', os.path.abspath(OUT))
