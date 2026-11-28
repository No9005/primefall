"""Three ways to get from the map to the end screen, as GIF previews (Victory on the left, Defeat on the right).

    npm run screenshots -w apps/web                      # writes the map frame apps/web/screenshots/05-resolution-mid.png
    python3 -I docs/design/end-screen/tools/transitions.py

Writes docs/design/end-screen/transition-1-mosaic.gif, -2-light.gif and -3-doors.gif (12 pictures a second, 640 x 296 per side).
Needs Pillow and NumPy. These are previews to choose from; the build draws the scene itself (PixiJS), not from these pictures.
"""
import os, numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..'); ROOT = os.path.join(HERE, '..', '..', '..', '..')
W, H = 640, 296
FPS_MS = 80
ORB = (390, 144)          # the core on the map frame, scaled from the 844 x 390 screenshot

def load_map():
    m = Image.open(os.path.join(ROOT, 'apps', 'web', 'screenshots', '05-resolution-mid.png')).convert('RGB')
    return m.resize((W, H), Image.LANCZOS)
def load_end(name):
    return Image.open(os.path.join(OUT, name)).convert('RGB').resize((W, H), Image.NEAREST)

def ease_in(t): return t * t * t
def ease_out(t): return 1 - (1 - t) ** 3
def mix(a, b, k): return Image.blend(a, b, max(0, min(1, k)))
def tint(img, rgb, k): return Image.blend(img, Image.new('RGB', img.size, rgb), k)
def pixelate(img, b):
    if b <= 1: return img
    return img.resize((W // b, H // b), Image.BOX).resize((W, H), Image.NEAREST)
def hold(frames, img, n): frames.extend([img] * n)

# ---- 1 mosaic: the map breaks into growing blocks, the end screen builds itself back up out of them ----
def mosaic(mapi, end, outcome):
    fr = []; hold(fr, mapi, 3)
    glow = (255, 220, 140) if outcome == 'v' else (150, 20, 20)
    for i, b in enumerate([2, 4, 8, 16, 32, 64]): fr.append(tint(pixelate(mapi, b), glow, .08 * (i + 1)))
    for i, b in enumerate([64, 32, 16, 8, 4, 2]): fr.append(tint(pixelate(end, b), glow, .08 * (6 - i)))
    hold(fr, end, 12); return fr

# ---- 2 light: the Prime Zone's light decides it. Victory: a ring of light grows from the core and the hall is inside it.
#      Defeat: the ring shrinks to the core, the screen goes black and the hall comes back red out of the dark. ----
def circle_mask(r, step=4):
    yy, xx = np.mgrid[0:H, 0:W]; d = np.hypot(xx - ORB[0], (yy - ORB[1]) * 1.0)
    r = int(r // step * step); return d <= r, d, r
def ring(img, r, rgb, width=4):
    a = np.array(img).astype(float); m, d, r = circle_mask(r)
    band = (d <= r + width) & (d > r - width * 1.5)
    for k, w in ((1.0, band), ):
        a[band] = np.array(rgb)
    halo = (d <= r + width * 4) & (d > r + width)
    a[halo] = a[halo] * .65 + np.array(rgb) * .35
    return Image.fromarray(a.astype('uint8'))
def light(mapi, end, outcome):
    fr = []; hold(fr, mapi, 3); RMAX = 760
    if outcome == 'v':
        gold = (255, 226, 150)
        for i in range(1, 15):
            t = ease_in(i / 14); r = t * RMAX; m, d, rr = circle_mask(r)
            base = tint(mapi, (20, 16, 10), .55 * t); out = np.array(base); inn = np.array(end); out[m] = inn[m]
            fr.append(ring(Image.fromarray(out), rr, gold))
        hold(fr, end, 12)
    else:
        red = (255, 64, 44)
        for i in range(1, 13):                                   # iris closes on the core, the map sinks into red and black
            t = ease_in(i / 12); r = RMAX * (1 - t); m, d, rr = circle_mask(r)
            lit = tint(mapi, (110, 10, 14), .5 * t); out = np.zeros((H, W, 3), 'uint8'); out[m] = np.array(lit)[m]
            fr.append(ring(Image.fromarray(out), rr, red) if rr > 8 else Image.new('RGB', (W, H)))
        hold(fr, Image.new('RGB', (W, H)), 4)
        for i, k in enumerate([.25, .5, .35, .75, 1.0]):         # the hall returns in stepped, flickering light
            fr.append(Image.blend(Image.new('RGB', (W, H)), end, k))
        hold(fr, end, 10)
    return fr

# ---- 3 doors: hazard-striped hangar doors shut over the map, a beat, they open on the end screen. ----
def door(side):
    d = Image.new('RGB', (W // 2, H), (52, 60, 82)); g = ImageDraw.Draw(d)
    for x in range(0, W // 2, 40): g.line([(x, 0), (x, H)], fill=(34, 40, 58), width=2); g.line([(x + 2, 0), (x + 2, H)], fill=(72, 82, 108), width=1)
    for y in (60, 150, 240): g.rectangle([0, y, W // 2, y + 3], fill=(34, 40, 58)); g.rectangle([0, y + 3, W // 2, y + 4], fill=(86, 98, 128))
    for y in range(12, H, 28):
        for x in range(10, W // 2, 40): g.rectangle([x, y, x + 2, y + 2], fill=(110, 122, 150))
    edge = 40; x0 = W // 2 - edge if side == 'l' else 0                         # hazard band on the inner edge
    for y in range(H):
        for x in range(x0, x0 + edge):
            d.putpixel((x, y), (224, 170, 46) if ((x + y) // 10) % 2 else (28, 27, 36))
    inner = W // 2 - 1 if side == 'l' else 0; g.line([(inner, 0), (inner, H)], fill=(10, 10, 16), width=2)
    return d
DOOR = {'l': door('l'), 'r': door('r')}
def with_doors(base, p, shake=0):
    img = base.copy(); half = W // 2; off = int(round(p * half))
    img.paste(DOOR['l'], (-half + off, shake)); img.paste(DOOR['r'], (W - off, shake)); return img
def spill(img, p, rgb):
    # light leaking through the gap while it is open: stepped columns at the opening's edges
    a = np.array(img).astype(float); half = W // 2; gap = int(round((1 - p) * half))
    for k in range(4):
        w = 6 - k; al = .45 - .1 * k
        for x0 in (half - gap - w * 2 + k * 0, half + gap):
            a[:, max(0, x0):max(0, x0) + w * 2] = a[:, max(0, x0):max(0, x0) + w * 2] * (1 - al) + np.array(rgb) * al
    return Image.fromarray(a.astype('uint8'))
def sparks(img, t, seed=5):
    # Sparks thrown out where the doors meet: they leave the seam, fly outwards, fall and cool from white to red (t = pictures since the impact)
    import random
    r = random.Random(seed); d = ImageDraw.Draw(img); cx = W // 2
    for i in range(70):
        y0 = H * (0.2 + 0.78 * r.random() ** .7); vx = r.choice((-1, 1)) * r.uniform(3, 13); vy = r.uniform(-6, 0.5); life = r.randint(6, 11)
        if t >= life: continue
        x = cx + vx * t; y = y0 + vy * t + .8 * t * t
        c = [(255, 255, 240), (255, 236, 150), (255, 150, 40), (210, 60, 24)][min(3, int(4 * t / life))]
        sz = 3 if t < life * .35 else 2
        for k in range(3, 0, -1):                                   # a trail of two dimmer steps behind the head, dark-edged so it reads on the yellow bands
            tx, ty = x - vx * .35 * k, y - (vy + 1.6 * t) * .35 * k
            d.rectangle([tx - 1, ty - 1, tx + sz, ty + sz], fill=(28, 14, 12))
        d.rectangle([x - 1, y - 1, x + sz, y + sz], fill=(28, 14, 12))
        for k in range(3, 0, -1):
            tx, ty = x - vx * .35 * k, y - (vy + 1.6 * t) * .35 * k
            d.rectangle([tx, ty, tx + sz - 1, ty + sz - 1], fill=(255, 170, 60) if k > 1 else (255, 210, 110))
        d.rectangle([x, y, x + sz - 1, y + sz - 1], fill=c)
    if t == 0: d.rectangle([cx - 3, 0, cx + 2, H], fill=(255, 240, 190))        # one bright seam on the very first picture of the impact
    return img
def doors(mapi, end, outcome):
    fr = []; hold(fr, mapi, 3); rgb = (255, 226, 150) if outcome == 'v' else (255, 70, 48)
    for i in range(1, 7): fr.append(with_doors(mapi, ease_in(i / 6)))
    hit = len(fr) - 1
    fr.append(with_doors(Image.new('RGB', (W, H)), 1, shake=3)); fr.append(with_doors(Image.new('RGB', (W, H)), 1, shake=-2)); fr.append(with_doors(Image.new('RGB', (W, H)), 1))
    hold(fr, with_doors(Image.new('RGB', (W, H)), 1), 2)
    for i in range(1, 10):
        p = 1 - ease_out(i / 9); fr.append(spill(with_doors(end, p), p, rgb) if p > 0 else end)
    hold(fr, end, 12)
    for k in range(11):
        if hit + k < len(fr): fr[hit + k] = sparks(fr[hit + k].copy(), k)
    return fr

def side_by_side(name, build):
    mapi = load_map(); v = build(mapi, load_end('victory.png'), 'v'); d = build(mapi, load_end('defeat.png'), 'd')
    n = max(len(v), len(d)); v += [v[-1]] * (n - len(v)); d += [d[-1]] * (n - len(d))
    frames = []
    for a, b in zip(v, d):
        f = Image.new('RGB', (W * 2 + 8, H), (0, 0, 0)); f.paste(a, (0, 0)); f.paste(b, (W + 8, 0)); frames.append(f)
    frames[0].save(os.path.join(OUT, name), save_all=True, append_images=frames[1:], duration=FPS_MS, loop=0)
    print(name, n, 'pictures', os.path.getsize(os.path.join(OUT, name)) // 1024, 'KB')

if __name__ == '__main__':
    side_by_side('transition-1-mosaic.gif', mosaic); side_by_side('transition-2-light.gif', light); side_by_side('transition-3-doors.gif', doors)
