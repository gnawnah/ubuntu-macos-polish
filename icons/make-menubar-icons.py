#!/usr/bin/env python3
"""Builds the top-bar icons from Apple's SF Symbols, the exact glyphs macOS uses.

The symbols live in Apple's SF Pro font (free from https://developer.apple.com/fonts/,
private-use code points U+100000 and up). This script reads their outlines straight from
the font's glyf table and writes GNOME symbolic SVGs into WhiteSur-Mac. Apple's licence
doesn't allow redistributing the glyphs, so the repo ships this script, not the icons.

Usage: make-menubar-icons.py [SF-Pro.ttf] [output dir]
"""
import os
import struct
import sys

FONT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/.local/share/fonts/SF-Pro/SF-Pro.ttf')
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.expanduser('~/.local/share/icons/WhiteSur-Mac/status/symbolic')

SYM = {  # SF Symbols name -> code point in SF Pro
    'speaker.fill': 0x1002A1, 'speaker.slash.fill': 0x1002A3,
    'speaker.wave.1.fill': 0x1002A5, 'speaker.wave.2.fill': 0x1002A7,
    'speaker.wave.3.fill': 0x1002A9, 'magnifyingglass': 0x1002AB,
    'wifi': 0x100647, 'wifi.slash': 0x100648, 'switch.2': None,
    'battery.100': None, 'battery.25': None, 'battery.0': None,
    'battery.50': None, 'battery.75': None, 'battery.100.bolt': 0x10088B,
}
# Each top-bar icon's width in px relative to Wi-Fi (16 px), measured from a macOS menu
# bar; the panel code in clock-right@ubuntu-macos-polish uses these sizes.


class Font:
    def __init__(self, path):
        d = self.d = open(path, 'rb').read()
        n = struct.unpack('>H', d[4:6])[0]
        self.t = {}
        for i in range(n):
            tag, _, off, ln = struct.unpack('>4sIII', d[12 + 16 * i:28 + 16 * i])
            self.t[tag.decode()] = (off, ln)
        self.long_loca = struct.unpack('>h', d[self.t['head'][0] + 50:self.t['head'][0] + 52])[0] == 1
        self.cmap = self._cmap()

    def _cmap(self):
        d, off = self.d, self.t['cmap'][0]
        cm = {}
        for i in range(struct.unpack('>H', d[off + 2:off + 4])[0]):
            _, _, so = struct.unpack('>HHI', d[off + 4 + 8 * i:off + 12 + 8 * i])
            st = off + so
            if struct.unpack('>H', d[st:st + 2])[0] == 12:
                for g in range(struct.unpack('>I', d[st + 12:st + 16])[0]):
                    a, b, gid = struct.unpack('>III', d[st + 16 + 12 * g:st + 28 + 12 * g])
                    for c in range(a, b + 1):
                        cm[c] = gid + c - a
        return cm

    def _loc(self, gid):
        lo = self.t['loca'][0]
        if self.long_loca:
            a, b = struct.unpack('>II', self.d[lo + 4 * gid:lo + 4 * gid + 8])
        else:
            a, b = (2 * x for x in struct.unpack('>HH', self.d[lo + 2 * gid:lo + 2 * gid + 4]))
        return self.t['glyf'][0] + a, b - a

    def contours(self, gid, dx=0, dy=0):
        """List of contours; each is a list of (x, y, on_curve)."""
        d = self.d
        p, ln = self._loc(gid)
        if ln == 0:
            return []
        nc = struct.unpack('>h', d[p:p + 2])[0]
        p += 10
        if nc < 0:  # composite
            out, more = [], True
            while more:
                flags, cg = struct.unpack('>HH', d[p:p + 4]); p += 4
                if flags & 1:
                    a, b = struct.unpack('>hh', d[p:p + 4]); p += 4
                else:
                    a, b = struct.unpack('>bb', d[p:p + 2]); p += 2
                if flags & 8: p += 2
                elif flags & 0x40: p += 4
                elif flags & 0x80: p += 8
                out += self.contours(cg, dx + a, dy + b)
                more = flags & 0x20
            return out
        ends = struct.unpack(f'>{nc}H', d[p:p + 2 * nc]); p += 2 * nc
        il = struct.unpack('>H', d[p:p + 2])[0]; p += 2 + il
        npts = ends[-1] + 1
        flags = []
        while len(flags) < npts:
            f = d[p]; p += 1; flags.append(f)
            if f & 8:
                r = d[p]; p += 1; flags += [f] * r
        def coords(short, same):
            nonlocal p
            v, out = 0, []
            for f in flags:
                if f & short:
                    x = d[p]; p += 1; v += x if f & same else -x
                elif not f & same:
                    v += struct.unpack('>h', d[p:p + 2])[0]; p += 2
                out.append(v)
            return out
        xs = coords(2, 16); ys = coords(4, 32)
        res, s = [], 0
        for e in ends:
            res.append([(xs[i] + dx, ys[i] + dy, flags[i] & 1) for i in range(s, e + 1)])
            s = e + 1
        return res

    def glyph(self, cp):
        return self.contours(self.cmap[cp])


def bbox(contours):
    xs = [x for c in contours for x, _, _ in c]; ys = [y for c in contours for _, y, _ in c]
    return min(xs), min(ys), max(xs), max(ys)


def path(contour, tf):
    pts = [tf(x, y) + (on,) for x, y, on in contour]
    # TrueType quadratic contour -> SVG
    if not pts[0][2]:
        if pts[-1][2]: pts = [pts[-1]] + pts[:-1]
        else: pts = [((pts[0][0] + pts[-1][0]) / 2, (pts[0][1] + pts[-1][1]) / 2, 1)] + pts
    s = f'M{pts[0][0]:.2f},{pts[0][1]:.2f}'
    i, n = 1, len(pts)
    while i <= n:
        p = pts[i % n]
        if p[2]:
            s += f'L{p[0]:.2f},{p[1]:.2f}'; i += 1
        else:
            q = pts[(i + 1) % n]
            if q[2]:
                s += f'Q{p[0]:.2f},{p[1]:.2f} {q[0]:.2f},{q[1]:.2f}'; i += 2
            else:
                mx, my = (p[0] + q[0]) / 2, (p[1] + q[1]) / 2
                s += f'Q{p[0]:.2f},{p[1]:.2f} {mx:.2f},{my:.2f}'; i += 1
    return s + 'Z'


def box_tf(ref, align='center'):
    """Square canvas exactly as wide as ref, so the panel can size every icon to its
    symbol's real width and the gaps between symbols come out even. Returns (tf, side)."""
    x0, y0, x1, y1 = ref
    side = max(x1 - x0, y1 - y0)
    ox = -x0 if align == 'left' else (side - (x1 - x0)) / 2 - x0
    oy = (side + (y1 - y0)) / 2 + y0
    return (lambda x, y: (ox + x, oy - y)), side


def svg(side, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" '
            f'viewBox="0 0 {side:.0f} {side:.0f}"><g fill="#bebebe">{body}</g></svg>\n')


def shape(contours, tf, extra=''):
    return f'<path fill-rule="evenodd"{extra} d="{"".join(path(c, tf) for c in contours)}"/>'


def single(glyph):
    tf, side = box_tf(bbox(glyph))
    return svg(side, shape(glyph, tf))


def main():
    f = Font(FONT)
    # names whose code points are found by position next to known ones
    order = sorted(c for c in f.cmap if c >= 0x100000)
    idx = {c: i for i, c in enumerate(order)}
    SYM['switch.2'] = order[1690]
    SYM['battery.100'], SYM['battery.25'], SYM['battery.0'] = order[1667], order[1668], order[1669]
    SYM['battery.50'], SYM['battery.75'] = order[3149], order[3150]
    for name, k in [('sun.max.fill', 404), ('moon.fill', 414), ('gearshape', 833), ('lock.fill', 896),
                    ('power', 398), ('airplane', 1047), ('mic.fill', 661), ('mic.slash.fill', 663),
                    ('location.fill', 694)]:
        SYM[name] = order[k]
    g = {k: f.glyph(v) for k, v in SYM.items()}
    icons = {}

    # Wi-Fi: dim the arcs that have no signal, like the Mac
    tf0, side = box_tf(bbox(g['wifi']))
    nudge = side / 64                       # a quarter pixel down at 16 px: lands on the others' centre line
    tf = lambda x, y: (tf0(x, y)[0], tf0(x, y)[1] + nudge)
    parts = sorted(g['wifi'], key=lambda c: bbox([c])[1])          # bottom (wedge) first
    def wifi(level):
        return svg(side, ''.join(shape([c], tf, '' if i < level else ' opacity=".3"')
                                 for i, c in enumerate(parts)))
    for name, lv in [('none', 0), ('weak', 1), ('ok', 2), ('good', 3), ('excellent', 3)]:
        icons[f'network-wireless-signal-{name}-symbolic'] = wifi(lv)
    icons['network-wireless-connected-symbolic'] = wifi(3)
    for n in ('acquiring', 'no-route', 'offline'):
        icons[f'network-wireless-{n}-symbolic'] = wifi(0)
    icons['network-wireless-disabled-symbolic'] = svg(side, shape(g['wifi.slash'], tf))

    # sound: the three-wave speaker with the waves above the level dimmed (like Wi-Fi);
    tf, side = box_tf(bbox(g['speaker.wave.3.fill']))
    sp = sorted(g['speaker.wave.3.fill'], key=lambda c: bbox([c])[0])   # speaker, then waves
    body = [c for c in sp if bbox([c])[0] < bbox(sp)[0] + 1]
    waves = [c for c in sp if c not in body]
    def sound(level):
        return svg(side, shape(body, tf) + ''.join(
            shape([c], tf, '' if i < level else ' opacity=".3"') for i, c in enumerate(waves)))
    for name, lv in [('low', 1), ('medium', 2), ('high', 3), ('overamplified', 3)]:
        icons[f'audio-volume-{name}-symbolic'] = sound(lv)
    # muted: on the same canvas and scale as the speaker with waves, its left edge and
    # middle lined up with it, so the speaker lands on the same pixels when it switches
    mb, wb = bbox(g['speaker.slash.fill']), bbox(g['speaker.wave.3.fill'])
    mdx, mdy = wb[0] - mb[0], (wb[1] + wb[3] - mb[1] - mb[3]) / 2
    icons['audio-volume-muted-symbolic'] = svg(side, shape(g['speaker.slash.fill'],
                                                         lambda x, y: tf(x + mdx, y + mdy)))
    for gname, name in [('mic.slash.fill', 'muted'), ('mic.fill', 'low'), ('mic.fill', 'medium'),
                        ('mic.fill', 'high')]:
        icons[f'audio-input-microphone-{name}-symbolic'] = single(g[gname])
    icons['audio-input-microphone-symbolic'] = single(g['mic.fill'])

    # battery: one canvas for every level
    tf, side = box_tf(bbox(g['battery.0']))
    def bat(level):
        key = 'battery.' + str(min((0, 25, 50, 75, 100), key=lambda v: abs(v - level)))
        return svg(side, shape(g[key], tf))
    bolt = svg(side, shape(g['battery.100.bolt'], tf))
    for n in range(0, 101, 10):
        icons[f'battery-level-{n}-symbolic'] = bat(n)
        icons[f'battery-level-{n}-charging-symbolic'] = bolt
        icons[f'battery-level-{n}-plugged-in-symbolic'] = bolt
    icons['battery-level-100-charged-symbolic'] = bat(100)
    icons['battery-full-charged-symbolic'] = bat(100)
    for name, n in [('full', 100), ('good', 70), ('medium', 50), ('low', 20), ('caution', 10), ('empty', 0)]:
        icons[f'battery-{name}-symbolic'] = bat(n)
        icons[f'battery-{name}-charging-symbolic'] = bolt
    icons['battery-missing-symbolic'] = bat(0)

    # Spotlight, Control Center, and the system menu
    icons['mac-spotlight-symbolic'] = single(g['magnifyingglass'])
    icons['mac-control-center-symbolic'] = single(g['switch.2'])
    for gname, names in [('sun.max.fill', ['display-brightness-symbolic']),
                         ('moon.fill', ['night-light-symbolic']),
                         ('gearshape', ['preferences-system-symbolic', 'emblem-system-symbolic']),
                         ('lock.fill', ['changes-prevent-symbolic', 'system-lock-screen-symbolic']),
                         ('power', ['system-shutdown-symbolic']),
                         ('airplane', ['airplane-mode-symbolic']),
                         ('location.fill', ['find-location-symbolic', 'location-services-active-symbolic'])]:
        for n in names:
            icons[n] = single(g[gname])

    os.makedirs(OUT, exist_ok=True)
    for name, data in icons.items():
        with open(os.path.join(OUT, name + '.svg'), 'w') as fh:
            fh.write(data)
    print(len(icons), 'icons in', OUT)


if __name__ == '__main__':
    main()
