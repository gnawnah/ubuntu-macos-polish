#!/usr/bin/env python3
"""Draw the window shadows mac-windows puts behind rounded windows, as 9-slice images.

Each image is the shadow round a rounded box: a soft key shadow dropped down, plus a
tight rim that outlines the window, as on macOS. Inside the window it's transparent, so a
see-through window doesn't show its own shadow. The corners are cut from a large box and
the 1 px middle row and column come from the middle of its edges, so GNOME can stretch the
image to any window size. Plain Python, no dependencies; writes the PNGs next to itself.

The numbers here must match SHADOW_SLICE in extension.js; run this after changing them.
"""
import math, os, struct, zlib

HERE = os.path.dirname(os.path.abspath(__file__))

# the focused window's shadow is larger and darker, as on a Mac
STYLES = {
    'focused':   dict(sigma=18.0, dy=16.0, alpha=0.40, rim_sigma=1.0, rim_alpha=0.20),
    'unfocused': dict(sigma=10.0, dy=8.0,  alpha=0.22, rim_sigma=1.0, rim_alpha=0.15),
}
RADII = [10, 12]        # extension.js: RADIUS and RADIUS_GTK

# how far the image reaches outside the window (the focused shadow's 3 sigma)
F = STYLES['focused']
OUT_L = OUT_R = math.ceil(3 * F['sigma'])
OUT_T = math.ceil(3 * F['sigma'] - F['dy'])
OUT_B = math.ceil(3 * F['sigma'] + F['dy'])
# and how far it reaches inside: the shadow along an edge changes only this near a corner
IN = 12 + math.ceil(2 * F['sigma'])

BIG = 800               # the box the shadow is worked out for; its middle is plain edge


def box_x(x, y, sigma, r, hx, hy):
    """Blur along x of a rounded box's row at height y (box centred on 0)."""
    delta = min(hy - r - abs(y), 0.0)
    curved = hx - r + math.sqrt(max(0.0, r * r - delta * delta))
    k = 1 / (math.sqrt(2) * sigma)
    return 0.5 * (math.erf((x + curved) * k) - math.erf((x - curved) * k))


def box_shadow(x, y, sigma, r, hx, hy, n=48):
    """Gaussian blur of a rounded box with half size hx, hy at (x, y): exact along x,
    integrated along y."""
    lo, hi = max(-3 * sigma, y - hy), min(3 * sigma, y + hy)
    if hi <= lo:
        return 0.0
    step = (hi - lo) / n
    v = 0.0
    for i in range(n):
        t = lo + step * (i + 0.5)
        v += box_x(x, y - t, sigma, r, hx, hy) * math.exp(-t * t / (2 * sigma * sigma)) * step
    return v / (math.sqrt(2 * math.pi) * sigma)


def cover(x, y, r, hx, hy, ss=4):
    """How much of the pixel centred at (x, y) the rounded box covers."""
    n = 0
    for i in range(ss):
        for j in range(ss):
            px, py = abs(x - 0.5 + (i + 0.5) / ss), abs(y - 0.5 + (j + 0.5) / ss)
            qx, qy = px - (hx - r), py - (hy - r)
            if px > hx or py > hy:
                continue
            if qx > 0 and qy > 0 and qx * qx + qy * qy > r * r:
                continue
            n += 1
    return n / (ss * ss)


def png(path, w, h, alpha):
    rows = b''.join(b'\0' + bytes(c for a in alpha[y * w:(y + 1) * w] for c in (0, 0, 0, a))
                    for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))


def make(style, r):
    s = STYLES[style]
    left, top = OUT_L + IN, OUT_T + IN          # the slices; the middle is 1 px
    w, h = left + 1 + IN + OUT_R, top + 1 + IN + OUT_B
    hx = hy = BIG / 2
    # image pixel -> position in the big box (centred on 0): the middle maps to the centre
    def to_box(c, lead):
        if c < lead:
            return c - lead + IN - hx
        if c == lead:
            return 0.0
        return c - lead - 1 - IN + hx
    alpha = []
    for y in range(h):
        by = to_box(y, top) + 0.5
        for x in range(w):
            bx = to_box(x, left) + 0.5
            c = cover(bx, by, r, hx, hy)
            if c >= 1:
                alpha.append(0)
                continue
            key = s['alpha'] * box_shadow(bx, by - s['dy'], s['sigma'], r, hx, hy)
            rim = s['rim_alpha'] * box_shadow(bx, by, s['rim_sigma'], r, hx, hy, n=12)
            a = (1 - (1 - key) * (1 - rim)) * (1 - c)
            alpha.append(max(0, min(255, round(a * 255))))
    png(os.path.join(HERE, f'shadow-{r}-{style}.png'), w, h, alpha)
    return w, h


if __name__ == '__main__':
    for style in STYLES:
        for r in RADII:
            print(style, r, make(style, r))
    print(f'SHADOW_SLICE = {{ out: [{OUT_T}, {OUT_R}, {OUT_B}, {OUT_L}], in: {IN} }}')
