"""
清境的五棟民宿與綿羊（全部原創，店名是虛構的）：<python> tools/blender/qingjing.py --out <檔.glb> [--only manor,chalet,villa,glass,house,sheep] [--shots <資料夾>]
座標和遊戲相同：y 向上、+Z 是朝馬路的正面、y = 0 是門口的地面，公尺。房子的地基往下做，蓋在坡上才不會懸空。
節點：manor 英式石造莊園、chalet 歐式木屋、villa 白牆紅瓦、glass 玻璃景觀屋、house 台式透天、sheep 綿羊（UV 的 u 記錄是身體的哪一部分，站、吃草、走、趴由遊戲的 shader 擺）。
"""
import math, os, sys
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit as K
import scene, houses
from scene import *
from scene import rng, opt, args, MATS, SCALE
from houses import *

ALL = ('manor', 'chalet', 'villa', 'glass', 'house', 'sheep')
ONLY = opt('--only', ','.join(ALL)).split(',')
NAMES = ['石楠之丘', '杉隙木屋', '紅簷小築', '懸谷玻璃屋', '阿霞的透天厝']

# ───────── 招牌 ─────────
textures()
# 招牌：五家各一列
W, H = 1024, 800; c = np.zeros((H, W, 3)); style = [(0x4b3a28, 0xe9dcc0), (0x5b3a20, 0xf3e3bf), (0xf3eee2, 0x7e2414), (0x1d2022, 0xf0f2f2), (0xc8282a, 0xfff2b0)]
for i, (b, f) in enumerate(style):
    im = Image.new('L', (W, 160), 0); d = ImageDraw.Draw(im); d.text((W / 2, 84), ('民宿 ' if i == 4 else '') + NAMES[i], font=font('LXGWWenKaiTC-Bold.ttf', 104), fill=255, anchor='mm'); d.rounded_rectangle((12, 10, W - 13, 149), 16, outline=150 if i < 4 else 0, width=5)
    g = .88 + .16 * noise(160, W, 12, 3); c[i * 160:i * 160 + 160] = lay(np.ones((160, W, 3)) * rgb(b) * g[..., None], rgb(f), np.asarray(im, float) / 255 * .95)
material('signs', c, .6, None, 1, None)

# ───────── 1 英式石造莊園 ─────────
def manor():
    H = House(); TRIM = ('stone', 0xefe6d0, .17); SL = (0x59606a, 0x4d545c, 0x656a70, 0x6c6a66, 0x474c55); R = math.radians(50); E = 5.6; B = -5.
    mull = dict(nx=3, ny=3, frame='steel', col=0x3a3a38, trim=TRIM)
    def win(a, b, c, d, n=3, **k): return (a, b, c, d, window, {**mull, 'nx': n, **k})
    def stones(F, a, b, c, d, n):      # 石造豎框
        for i in range(1, n): u = a + (b - a) * i / n; H.bar(F, u - .07, u + .07, c, d, -.14, .03, 'stone', 0xefe6d0)
    def quoins(x, z, sx, sz, y1, y0=0.):
        y = y0; k = 0
        while y + .3 <= y1: a, b = ((.5, .26), (.26, .5))[k % 2]; H.cube((min(x, x - sx * a) - (.03 if sx < 0 else 0), y + .01, min(z, z - sz * b) - (.03 if sz < 0 else 0)), (max(x, x - sx * a) + (.03 if sx > 0 else 0), y + .29, max(z, z - sz * b) + (.03 if sz > 0 else 0)), 'stone', 0xf0e7d2); y += .3; k += 1
    # 主屋
    W = sides(-5, 12, -4.5, 3.5)
    front = [(1.2, 3.4, .8, 2.5), (5.6, 7.1, .05, 2.3), (1.4, 3.2, 3.55, 5.0), (5.5, 7.3, 3.55, 5.0), (9.3, 11.1, 3.55, 5.0), (13.3, 15.1, 3.55, 5.0)]
    hs = [win(*front[0]), (*front[1], door, {'col': 0x3c4a3a}), *[win(*q) for q in front[2:]]]; H.wall(W[0][0], W[0][1], B, E, hs, 'stone')
    for q in (front[0], *front[2:]): stones(W[0][0], *q, 3)
    gab = (None, 4, E + 4 * math.tan(R)); H.wall(W[1][0], W[1][1], B, E, [win(1.2, 2.6, 3.5, 5, 2), win(5.4, 6.8, .8, 2.4, 2), win(5.4, 6.8, 3.5, 5, 2)], 'stone', top=gab)
    H.wall(W[2][0], W[2][1], B, E, [win(x, x + 1.5, y, y + 1.5, 2) for x in (1.5, 5.5, 9.5) for y in (.9, 3.5)], 'stone')
    H.gable(-9, 12.3, -4.5, 3.5, E, R, 0, .35, 'flat', .28, .24, 'slate', SL, 'x', 0x5a5f66)
    # 山牆的石壓頂
    for zc, s in ((3.5, 1), (-4.5, -1)):
        for k in range(12):
            a, b = k / 12, (k + 1) / 12; z = lambda t: -.5 + s * (4.3 - 4.3 * t); y = lambda t: E - .3 * math.tan(R) + 4.3 * math.tan(R) * t + .1
            V = [(x, y(t) + dy, z(t)) for x in (11.9, 12.42) for t in (a, b - .004) for dy in (0, .16)]; C = np.mean(V, 0)
            for f in ((0, 1, 3, 2), (4, 5, 7, 6), (1, 5, 7, 3), (0, 4, 6, 2), (0, 1, 5, 4), (2, 3, 7, 6)): H.face([V[i] for i in f], 'stone', np.mean([V[i] for i in f], 0) - C, 0xe9dfc8)
    # 左翼：山牆朝前
    Wl = sides(-13, -5, -6.5, 6.5); top = (None, 4, E + 4 * math.tan(R)); big = (2.5, 5.5, .7, 2.7); mid = (2.9, 5.1, 3.55, 5.05); att = (3.55, 4.45, 6.6, 7.9)
    H.wall(Wl[0][0], 8, B, E, [win(*big, 4), win(*mid, 3), win(*att, 2)], 'stone', top=top); stones(Wl[0][0], *big, 4); stones(Wl[0][0], *mid, 3)
    H.wall(Wl[1][0], 3, B, E, [win(.9, 2.1, .9, 2.4, 2), win(.9, 2.1, 3.6, 5, 2)], 'stone'); H.wall(flat(-5, -4.5, -5, -6.5)[0], 2, B, E, [], 'stone')
    H.wall(Wl[2][0], 8, B, E, [win(1.2, 2.6, .9, 2.4, 2), win(5.4, 6.8, .9, 2.4, 2), win(3.3, 4.7, 3.5, 5, 2)], 'stone', top=top); H.wall(Wl[3][0], 13, B, E, [win(x, x + 1.5, y, y + 1.5, 2) for x in (1.2, 5.4, 9.8) for y in (.9, 3.5)], 'stone')
    H.gable(-13, -5, -6.5, 6.5, E, R, .35, .3, 'flat', .28, .24, 'slate', SL, 'z', 0x5a5f66)
    for x, z, a, b in ((-13, 6.5, -1, 1), (-5, 6.5, 1, 1), (12, 3.5, 1, 1), (12, -4.5, 1, -1), (-13, -6.5, -1, -1)): quoins(x, z, a, b, E - .1)
    # 分層線與基座
    for F, a, b in ((W[0][0], 0, 17), (Wl[0][0], 0, 8), (Wl[3][0], 0, 13), (W[1][0], 0, 8)): H.bar(F, a, b, 2.95, 3.1, 0, .07, 'stone', 0xe6dcc6); H.bar(F, a, b, -.4, .28, 0, .08, 'stone', 0xd8cfbb)
    # 門廊
    Pw = sides(-.35, 3.05, 3.5, 5.9); t2 = (None, 1.7, 2.7 + 1.7 * math.tan(R)); arch = (.75, 2.65, 0, 2.5); H.wall(Pw[0][0], 3.4, B, 2.7, [(*arch, None, {'depth': .4})], 'stone', top=t2); H.wall(Pw[1][0], 2.4, B, 2.7, [win(.7, 1.7, .9, 2, 2)], 'stone'); H.wall(Pw[3][0], 2.4, B, 2.7, [win(.7, 1.7, .9, 2, 2)], 'stone')
    for s in (1, -1):          # 尖拱
        for k in range(7):
            A = lambda t: (1.7 + s * .95 * math.cos(t * math.pi / 2) ** .9, 1.55 + .95 * math.sin(t * math.pi / 2)); p, q = A(k / 7), A((k + 1) / 7); c = (1.7 + s * .95, 2.5); F = Pw[0][0]
            H.face([F(*p, .0), F(*q, .0), F(*c, .0)], 'stone', (0, 0, 1)); H.face([F(*p, .0), F(*q, .0), F(*q, -.4), F(*p, -.4)], 'stone', (-s, -1, 0), 0xe6dcc6); H.bar(lambda u, v, w: F(p[0] + (q[0] - p[0]) * u + s * v * math.cos((k + .5) / 7 * 1.57), p[1] + (q[1] - p[1]) * u + v * math.sin((k + .5) / 7 * 1.57), w), .02, .98, 0, .2, 0, .06, 'stone', 0xefe6d0)
        F = Pw[0][0]; c = (1.7 + s * .95, 2.5); H.face([F(1.7, 2.5, 0), F(*c, 0), F(1.7, 2.499, 0)], 'stone', (0, 0, 1))
    H.gable(-.35, 3.05, 3.2, 5.9, 2.7, R, .22, .22, 'flat', .26, .22, 'slate', SL, 'z', 0x5a5f66); H.cube((-.35, -.3, 3.5), (3.05, .03, 6.9), 'stone', 0xcfc6b2); H.cube((.2, -.3, 6.9), (2.5, -.12, 7.3), 'stone', 0xcfc6b2)
    # 凸窗
    bay = [(5.2 + 2.6, 3.5), (8.5, 4.5), (10.7, 4.5), (11.4, 3.5)]
    for (ax, az), (bx, bz) in zip(bay, bay[1:]):
        F, L = flat(ax, az, bx, bz); m = .16; H.wall(F, L, B, 2.75, [win(m, L - m, .75, 2.4, max(1, round(L / .65)), sill=False, trim=None)], 'stone', 0xf2ead8)
        H.roof((ax, 2.72, az), ((bx - ax) / L, 0, (bz - az) / L), np.array([0, .75, 0]) + np.array([(bz - az) / L * .66, 0, -(bx - ax) / L * .66]), [(-.15, -.12), (L + .15, -.12), (L * .8, 1), (L * .2, 1)], 'flat', .28, .2, 'slate', SL, 3)
    # 老虎窗
    for x in (4.6, 9.2):
        z1, y0 = 2.45, E + (3.5 - 2.45) * math.tan(R); Dw = flat(x - .75, z1, x + .75, z1); H.wall(Dw[0], 1.5, y0 - .2, y0 + 1.25, [win(.28, 1.22, y0 + .1, y0 + 1.15, 2, trim=None)], 'stone', top=(None, .75, y0 + 1.25 + .75)); yy = y0 + 1.25
        for s in (1, -1): X = x + s * .75; H.face([(X, y0 - .2, z1), (X, yy, z1), (X, yy, z1 - 1.3)], 'slate', (s, 0, 0), 0x565c64)
        H.gable(x - .75, x + .75, -.2, z1, yy, math.radians(45), .18, .18, 'flat', .24, .2, 'slate', SL, 'z', 0x5a5f66)
    chimney(H, 12.35, -.5, 1.0, 1.7, B, 11.9, pots=1); chimney(H, -4.2, -.5, 1.7, .9, 9, 12.1, pots=3); chimney(H, -9, -5.2, 1.5, .9, 8, 12.3)
    ivy(H, W[0][0], [(.5, 1, .9), (.9, 2.6, 1.), (1.3, 4.2, .8), (.5, 4.6, .8)], 1000); ivy(H, W[0][0], [(16.2, .8, .8), (16, 2.6, .9), (15.8, 3.8, .7)], 800, 8); ivy(H, Wl[0][0], [(.5, .8, .6), (.7, 2.4, .8), (1.3, 3.6, .6), (.8, 5, .7)], 700, 9)
    F = Pw[0][0]; board(H, flat(-12.2, 7.6, -9.2, 7.6)[0], 0, 2.6, .95, 1.45, .06, 0)
    for x in (-12.1, -9.7): H.cube((x - .06, -1, 7.48), (x + .06, 1.65, 7.6), 'wood', 0x4a3424)
    lantern(H, F, .4, 2.0); lantern(H, F, 3.0, 2.0)
    for i, (x, z) in enumerate(((-2.5, 4.3), (-1.3, 4.5), (4.3, 4.3), (5.9, 4.4), (-11, 7.4))): bush(H, x, -.1, z, .55, 260, i, .12)
    return H, aged(1.1, .8, .5)

# ───────── 2 歐式木屋 ─────────
def chalet():
    H = House(); R = math.radians(24); E = 5.5; B = -6.; HW = 8; t = math.tan(R); TIM = 0x7a4a28; DARK = 0x56331c; SH = (0x8a7c6a, 0x7a6b5a, 0x988a76, 0x6c5d4c, 0x857258)
    wn = lambda a, b, c, d, **k: (a, b, c, d, window, {**dict(nx=2, ny=3, col=0xf3efe4, trim=('wood', 0xe9dfc8, .1)), **k})
    W = sides(-8, 8, -5.5, 5.5)
    H.wall(W[0][0], 16, B, 2.8, [wn(1.3, 2.9, .9, 2.2), wn(4.1, 5.7, .9, 2.2), (7.1, 8.9, .03, 2.25, door, {'col': 0x6b3f22}), wn(10.3, 11.9, .9, 2.2), wn(13.1, 14.7, .9, 2.2)], 'stone')
    for i, L in ((1, 11), (2, 16), (3, 11)): H.wall(W[i][0], L, B, 2.8, [wn(x, x + 1.2, .9, 2.1) for x in np.arange(1.5, L - 2, 3.2)], 'stone')
    H.cube((-8.25, 2.72, -5.7), (8.25, 2.95, 5.7), 'wood', DARK)
    up = lambda L, n, y: [wn(L / n * (i + .5) - .62, L / n * (i + .5) + .62, y + .85, y + 2.15, shutter=0x3f5f48) for i in range(n)]
    peak = E + HW * t; top = (None, 8, peak)
    balc = [(*q, door, {'col': 0xe9dfc8}) for q in ((7.1, 8.9, 3.0, 5.1), (7.25, 8.75, 5.75, 7.8))]
    H.wall(W[0][0], 16, 2.95, E, [*up(16, 4, 2.95)[:1], wn(4.5, 5.9, 3.8, 5.1, shutter=0x3f5f48), balc[0], wn(10.1, 11.5, 3.8, 5.1, shutter=0x3f5f48), *up(16, 4, 2.95)[3:], balc[1], wn(5.0, 6.2, 6.3, 7.3), wn(9.8, 11, 6.3, 7.3)], 'planks', top=top)
    H.wall(W[2][0], 16, 2.95, E, up(16, 5, 2.95) + [wn(7.3, 8.7, 6.4, 7.6)], 'planks', top=top)
    for i in (1, 3): H.wall(W[i][0], 11, 2.95, E, up(11, 3, 2.95), 'planks')
    H.gable(-8, 8, -5.5, 5.5, E, R, 1.3, 1.9, 'flat', .32, .3, 'slate', SH, 'z', 0x6d5d4b, uc=0x8a5c36, thick=.2)
    # 牆角交錯的圓木
    for x, sx in ((-8, -1), (8, 1)):
        for z, sz in ((-5.5, -1), (5.5, 1)):
            for k in range(8): y = 3.1 + k * .28; H.rod((x - sx * .1, y, z), (x + sx * .32, y, z), .13, 'wood', TIM, 9); H.rod((x, y + .14, z - sz * .1), (x, y + .14, z + sz * .32), .13, 'wood', TIM, 9)
    # 屋簷下的檁條、斜撐、雕花的封簷板
    for s in (1, -1):
        for x in (0, 2.7, 5.4, 8.0):
            y = peak - x * t - .32; H.cube((s * x - .11, y - .13, -7.2), (s * x + .11, y + .13, 7.2), 'wood', DARK)
            for zz, sg in ((5.5, 1), (-5.5, -1)):
                F = lambda u, v, w, x=s * x, y=y, zz=zz, sg=sg: (x + w, y - 1.05 + v + u * .95, zz + sg * (u * 1.35 + v * 0)); H.bar(F, 0, 1, 0, .17, -.07, .07, 'wood', DARK)
        F = lambda u, v, w, s=s: (s * (9.32 - u), E - 1.32 * t + u * t + v, 7.42 + w); n = 42; L = 9.3
        for k in range(n):
            a, b = L * k / n, L * (k + 1) / n; m = (a + b) / 2; H.face([F(a, .12, 0), F(b, .12, 0), F(b, -.12, 0), F(m, -.24, 0), F(a, -.12, 0)], 'wood', (0, 0, 1), 0xe9dfc8); H.face([F(a, .12, -.04), F(b, .12, -.04), F(b, -.12, -.04), F(m, -.24, -.04), F(a, -.12, -.04)], 'wood', (0, 0, -1), 0xcfc4ac)
    # 陽台
    def deck(y, a, b, d):
        H.cube((a, y - .1, 5.5), (b, y, 5.5 + d), 'wood', 0x80603e, 1.)
        for x in np.linspace(a + .3, b - .3, max(3, round((b - a) / 2))): H.cube((x - .08, y - .3, 5.4), (x + .08, y - .1, 5.5 + d + .12), 'wood', DARK); F = lambda u, v, w, x=x: (x + w, y - 1.1 + u * .85 + v, 5.5 + u * (d - .15)); H.bar(F, 0, 1, 0, .13, -.06, .06, 'wood', DARK)
        rail(H, flat(a, 5.5 + d - .08, b, 5.5 + d - .08)[0], 0, b - a, y, 'carved', TIM); rail(H, flat(b - .08, 5.5 + d, b - .08, 5.5)[0], 0, d, y, 'carved', TIM); rail(H, flat(a + .08, 5.5, a + .08, 5.5 + d)[0], 0, d, y, 'carved', TIM)
        F = flat(a, 5.5 + d, b, 5.5 + d)[0]
        for q in np.arange(.6, b - a - 1.2, 2.1): H.bar(F, q, q + 1.3, y + .72, y + .92, .03, .27, 'wood', DARK); bloom(H, F, q, q + 1.3, y + .95, .15, 60)
    deck(2.95, -7.9, 7.9, 1.55); deck(5.65, -3.6, 3.6, 1.25)
    for s in (1, -1): H.cube((s * 7.7 - .11, -1, 6.75), (s * 7.7 + .11, 2.72, 6.97), 'wood', DARK); H.cube((s * 2.6 - .11, -1, 6.75), (s * 2.6 + .11, 2.72, 6.97), 'wood', DARK)
    chimney(H, 4.2, -2.4, 1.1, .9, 6, 9.3)
    board(H, flat(-1.6, 7.1, 1.6, 7.1)[0], 0, 3.2, 2.15, 2.62, .05, 1); lantern(H, W[0][0], 6.7, 1.9); lantern(H, W[0][0], 9.3, 1.9)
    # 柴堆、花叢、門前的石階
    r = np.random.default_rng(4)
    for j in range(7):
        for i in range(16): H.rod((8.05, .12 + j * .2, -4.6 + i * .21 + (j % 2) * .1), (8.5 + r.uniform(-.04, .04), .12 + j * .2, -4.6 + i * .21 + (j % 2) * .1), .1 * r.uniform(.85, 1.05), 'wood', (0xa98a62, 0x8f7250, 0xb79a70)[r.integers(3)], 7)
    H.cube((-1.4, -.5, 5.5), (1.4, .03, 7.3), 'stone', 0xcfc6b2)
    for i, x in enumerate((-6.6, -5.1, -3.6, 3.6, 5.2, 6.7)): bush(H, x, -.1, 7.5, .5, 240, 30 + i, .3)
    return H, aged(1.0, .6, .55)

# ───────── 3 白牆紅瓦 ─────────
def villa():
    H = House(); B = -6.; R = math.radians(25); CL = (0xb5532f, 0xa4472a, 0xc4653c, 0x9a4428, 0xbb6a48, 0xa95a3c); WALL = 0xf6f1e6; BLUE = 0x3f6f8f
    wn = lambda a, b, c, d, **k: (a, b, c, d, window, {**dict(nx=2, ny=3, col=0xf0ece0, trim=('stucco', 0xe6d8bd, .12)), **k}); sh = dict(shutter=BLUE)
    def hip(x0, x1, z0, z1, y, over=.55):
        """四坡屋頂"""
        x0, x1, z0, z1 = x0 - over, x1 + over, z0 - over, z1 + over; h = (z1 - z0) / 2; c = (z0 + z1) / 2; sl = h / math.cos(R); y -= over * math.tan(R); yr = y + h * math.tan(R); L = x1 - x0; e = math.cos(R), math.sin(R); k = dict(uc=0xdcd0b8, under='stucco')
        H.roof((x0, y, z1), (1, 0, 0), (0, e[1], -e[0]), [(0, 0), (L, 0), (L - h, sl), (h, sl)], 'barrel', .27, .38, 'clay', CL, 1, **k); H.roof((x1, y, z0), (-1, 0, 0), (0, e[1], e[0]), [(0, 0), (L, 0), (L - h, sl), (h, sl)], 'barrel', .27, .38, 'clay', CL, 2, **k)
        H.roof((x1, y, z1), (0, 0, -1), (-e[0], e[1], 0), [(0, 0), (2 * h, 0), (h, sl)], 'barrel', .27, .38, 'clay', CL, 3, **k); H.roof((x0, y, z0), (0, 0, 1), (e[0], e[1], 0), [(0, 0), (2 * h, 0), (h, sl)], 'barrel', .27, .38, 'clay', CL, 4, **k)
        def cap(a, b):
            a, b = np.array(a), np.array(b); n = max(1, round(np.linalg.norm(b - a) / .42))
            for i in range(n): H.rod(a + (b - a) * i / n, a + (b - a) * (i + 1.08) / n, .125, 'clay', CL[i % 6], 8, .1)
        o = .07; cap((x0 + h, yr + o, c), (x1 - h, yr + o, c))
        for a, b in (((x0, y + o, z0), (x0 + h, yr + o, c)), ((x0, y + o, z1), (x0 + h, yr + o, c)), ((x1, y + o, z0), (x1 - h, yr + o, c)), ((x1, y + o, z1), (x1 - h, yr + o, c))): cap(a, b)
    # 主屋
    W = sides(-10, 4, -6, 5); E = 6.3
    H.wall(W[0][0], 14, B, E, [(1.1, 2.9, .05, 2.3, door, {'col': 0x4a6f86}), (4.6, 6.4, .05, 2.3, door, {'col': 0x4a6f86}), (8.1, 9.9, .05, 2.3, door, {'col': 0x4a6f86}), (11.5, 12.9, .9, 2.2, window, {'nx': 2, 'ny': 3}), *[(x, x + 1.5, 3.45, 5.5, door, {'col': 0x4a6f86}) for x in (1.25, 4.75, 8.25)], wn(11.4, 12.7, 3.9, 5.3)], 'stucco', WALL)
    H.wall(W[1][0], 11, B, E, [wn(7.5, 8.8, 3.9, 5.3, **sh), wn(3.6, 4.9, 3.9, 5.3)], 'stucco', WALL); H.wall(W[2][0], 14, B, E, [wn(x, x + 1.3, y, y + 1.4, **sh) for x in (1.6, 5, 8.4, 11.4) for y in (.9, 3.9)], 'stucco', WALL); H.wall(W[3][0], 11, B, E, [wn(x, x + 1.3, y, y + 1.4, **sh) for x in (1.6, 4.9, 8.2) for y in (.9, 3.9)], 'stucco', WALL)
    for F, L in W: H.bar(F, 0, L, E - .28, E - .05, 0, .12, 'stucco', 0xe6d8bd); H.bar(F, 0, L, -.5, .35, 0, .07, 'stone', 0xd8cfbb)
    hip(-10, 4, -6, 5, E)
    # 拱廊與上面的露台
    F, L = flat(-10, 7.6, 4, 7.6); n = 4; w = L / n; holes = [(w * i + .45, w * (i + 1) - .45, 0, 2.75, None, {'depth': .42}) for i in range(n)]; H.wall(F, L, B, 3.1, holes, 'stucco', WALL)
    Fb = flat(4, 7.18, -10, 7.18)[0]; H.wall(Fb, L, 0, 3.1, [(L - h[1], L - h[0], 0, 2.75, None, {'depth': .01}) for h in holes], 'stucco', 0xe9e2d2)
    for (a, b, *_r) in holes:
        c = (a + b) / 2; q = (b - a) / 2; y0 = 2.75 - q * .92
        for s in (1, -1):
            A = lambda t: (c + s * q * math.cos(t * math.pi / 2), y0 + q * .92 * math.sin(t * math.pi / 2)); N = 9
            for k in range(N):
                p, r2 = A(k / N), A((k + 1) / N); H.face([F(*p, 0), F(*r2, 0), F(c + s * q, 2.75, 0)], 'stucco', (0, 0, 1), WALL); H.face([F(*p, -.42), F(*r2, -.42), F(c + s * q, 2.75, -.42)], 'stucco', (0, 0, -1), WALL); H.face([F(*p, 0), F(*r2, 0), F(*r2, -.42), F(*p, -.42)], 'stucco', (-s, -1, 0), 0xe9e2d2)
                m = (k + .5) / N * math.pi / 2; H.bar(lambda u, v, w: F(p[0] + (r2[0] - p[0]) * u + s * v * math.cos(m), p[1] + (r2[1] - p[1]) * u + v * math.sin(m), w), .01, .99, .02, .2, 0, .05, 'clay', 0xb0573a)
    for s, (F2, L2) in ((1, flat(4, 7.6, 4, 5)), (-1, flat(-10, 5, -10, 7.6))): H.wall(F2, L2, B, 3.1, [], 'stucco', WALL)
    H.cube((-10.15, 3.05, 4.95), (4.15, 3.28, 7.75), 'stucco', 0xe6d8bd, 1.5); H.cube((-10, -.3, 5), (4, .04, 8.0), 'clay', 0xc08a68, 1.)
    rail(H, flat(-10, 7.62, 4, 7.62)[0], 0, 14, 3.28, 'baluster', 0xf4eee0); rail(H, flat(-10, 5.1, -10, 7.62)[0], 0, 2.4, 3.28, 'baluster', 0xf4eee0)
    # 圓塔
    cx, cz, r = 6.6, 4.2, 2.9; T = lambda u, v, w=0: (cx + math.sin(u / r) * (r + w), v, cz + math.cos(u / r) * (r + w)); C = 2 * math.pi * r; tw = lambda a, y, h=1.5: (a * r + C / 2 - .55, a * r + C / 2 + .55, y, y + h, window, dict(nx=2, ny=3, col=0xf0ece0, trim=('stucco', 0xe6d8bd, .12)))
    T2 = lambda u, v, w=0: T(u - C / 2, v, w); H.wall(T2, C, B, 9.2, [(C / 2 - .7, C / 2 + .7, .05, 2.3, door, {'col': 0x4a6f86})] + [tw(a, y) for a in (0, 1.0, 2.0, -1.0) for y in (3.9, 6.9)] + [tw(a, 1.0) for a in (1.15, -1.15)], 'stucco', WALL, step=.5)
    for y, o in ((3.05, .1), (6.3, .1), (9.0, .22)): H.bar(T2, 0, C, y, y + .2, 0, o, 'stucco', 0xe6d8bd, .5)
    N = 36; rows = 12; rr, hh = 3.5, 2.9
    for j in range(rows):
        for i in range(N):
            a0, a1 = (i / N) * 2 * math.pi, ((i + 1) / N) * 2 * math.pi; col = CL[int(rng.integers(6))]; q0, q1 = 1 - j / rows, 1 - (j + 1) / rows
            P = lambda a, q, e: (cx + math.sin(a) * rr * q, 9.1 + hh * (1 - q) + e, cz + math.cos(a) * rr * q); am = a0 + (a1 - a0) * .3; ae = a0 + (a1 - a0) * .6
            for x, y, ex, ey in ((a0, am, 0, .09), (am, ae, .09, 0), (ae, a1, 0, 0)):
                H.face([P(x, q0, ex + .035), P(y, q0, ey + .035), P(y, q1, ey * q1), P(x, q1, ex * q1)], 'clay', (math.sin(a0), 1, math.cos(a0)), col); H.face([P(x, q0, ex + .035), P(y, q0, ey + .035), P(y, q0, -.02), P(x, q0, -.02)], 'clay', (math.sin(a0), 0, math.cos(a0)), 0x8a3f26)
    H.add([(cx + math.sin(a) * q, 9.07, cz + math.cos(a) * q) for q in (rr, 2.8) for a in np.linspace(0, 2 * math.pi, 37)[:-1]], [[i, 36 + i, 36 + (i + 1) % 36, (i + 1) % 36] for i in range(36)], 'stucco', 0xdcd0b8)
    H.rod((cx, 11.9, cz), (cx, 12.25, cz), .16, 'clay', 0xa4472a, 10, .05); H.rod((cx, 12.2, cz), (cx, 13.3, cz), .025, 'steel', 0x3a3a38); H.cube((cx - .45, 12.85, cz - .01), (cx + .45, 12.89, cz + .01), 'steel', 0x3a3a38)
    # 右後側的平房
    W = sides(4, 10.4, -6, 2.2); H.wall(W[1][0], 8.2, B, 3.4, [wn(1.6, 3, .9, 2.3, **sh), wn(5.2, 6.6, .9, 2.3, **sh)], 'stucco', WALL); H.wall(W[2][0], 6.4, B, 3.4, [wn(2.5, 3.9, .9, 2.3, **sh)], 'stucco', WALL); H.wall(W[0][0], 6.4, B, 3.4, [], 'stucco', WALL); hip(3.2, 10.4, -6, 2.2, 3.4)
    chimney(H, -6, -3.4, .9, .9, 6, 9.9, 'stucco', 1)
    board(H, flat(-5, 7.68, -1, 7.68)[0], 0, 4, 2.84, 3.24, .09, 2); lantern(H, T2, C / 2 - 1.1, 1.9)
    bou = np.random.default_rng(8)
    for i in range(900): u = bou.normal(13.3, .6); v = abs(bou.normal(2.2, 1.5)); leaf(H, F(min(13.9, u), v, bou.uniform(.02, .2)), bou.uniform(.05, .09), (0xc43a7a, 0xd65a92, 0xb02e6a)[bou.integers(3)] if bou.random() < .6 else LEAVES[bou.integers(4)], bou)
    for i, x in enumerate((-9.2, -5.7, -2.2, 1.4)): H.rod((x - .6, 0, 8.3), (x - .6, .5, 8.3), .22, 'clay', 0xb0573a, 12, .3); bush(H, x - .6, .45, 8.3, .36, 150, 60 + i, .35)
    return H, aged(1.1, .45, .6)

# ───────── 4 玻璃景觀屋 ─────────
def glassy():
    H = House(); BLK = 0x23262a; B = -11.
    X0, X1, Z0, Z1 = -8, 8, -7.5, 4.5
    for y, o in ((0, .0), (3.45, .5), (6.9, 1.1)):
        t = .32 if y < 6 else .38; H.cube((X0 - (o if y > 6 else 0), y - t, Z0 - (1.6 if 0 < y < 6 else o)), (X1 + o, y, Z1 + o), 'concrete', 0xd9d7d0, 2.); H.cube((X0 - (o if y > 6 else 0) + .06, y - t - .05, Z0 - (1.6 if 0 < y < 6 else o) + .06), (X1 + o - .06, y - t, Z1 + o - .06), 'wood', 0xa57a4c, 2.)
    H.cube((X0 - 1.2, 6.9, Z0 - 1.2), (X1 + 1.2, 7.02, Z1 + 1.2), 'steel', BLK, 3.)
    # 清水混凝土的樓梯間
    W = sides(-8, -4.4, -4, 2.5)
    for i, (F, L) in enumerate(W): H.wall(F, L, B if i != 9 else 0, 8.6, [(1.5, 2.1, .6, 7.8, window, {'nx': 1, 'ny': 6, 'frame': 'steel', 'col': BLK, 'sill': False})] if i == 0 else [], 'concrete', 0xd0cec8, step=1.)
    H.cube((-8.05, 8.5, -4.05), (-4.35, 8.65, 2.55), 'steel', BLK)
    # 玻璃帷幕
    def curtain(F, L, y0, y1, skip=()):
        n = round(L / 1.55)
        for k in range(n):
            a, b = L * k / n, L * (k + 1) / n
            if k not in skip:
                for s in (1, -1): H.face([F(a + .04, y0 + .05, s * .01), F(b - .04, y0 + .05, s * .01), F(b - .04, y1 - .05, s * .01), F(a + .04, y1 - .05, s * .01)], 'pane', (np.array(F(0, 0, 1)) - np.array(F(0, 0, 0))) * s)
        for k in range(n + 1): u = L * k / n; H.bar(F, u - .035, u + .035, y0, y1, -.07, .07, 'steel', BLK)
        for v in (y0 + .025, y1 - .025, y0 + 2.45): H.bar(F, 0, L, v - .025, v + .025, -.05, .05, 'steel', BLK)
    for y0, y1 in ((0, 3.08), (3.45, 6.47)):
        curtain(flat(-4.4, 4.3, 7.8, 4.3)[0], 12.2, y0, y1, (3,) if y0 == 0 else ()); curtain(flat(7.8, 4.3, 7.8, -7.3)[0], 11.6, y0, y1); curtain(flat(7.8, -7.3, -7.8, -7.3)[0], 15.6, y0, y1); curtain(flat(-7.8, -7.3, -7.8, -4)[0], 3.3, y0, y1); curtain(flat(-7.8, 2.5, -7.8, 4.3)[0], 1.8, y0, y1)
    curtain(flat(-7.8, 4.3, -4.4, 4.3)[0], 3.4, 3.45, 6.47); curtain(flat(-7.8, 4.3, -4.4, 4.3)[0], 3.4, 0, 3.08)
    F = flat(0, 4.3, 1, 4.3)[0]; H.bar(F, .5, 1.45, 0, 2.4, .02, .07, 'steel', BLK); 
    # 室內：木地板、沙發、床、吊燈、畫
    for y in (0, 3.45): H.face([(-4.4, y + .012, 4.2), (7.7, y + .012, 4.2), (7.7, y + .012, -7.2), (-4.4, y + .012, -7.2)], 'room', (0, 1, 0), 0xb58b5c)
    H.cube((1.2, 0, -3.3), (1.4, 3.08, 2.0), 'room', 0xe9e4d8); H.cube((1.2, 3.45, -7.2), (1.4, 6.47, 1.6), 'room', 0xe9e4d8); H.cube((-4.3, 3.45, -2), (1.2, 6.47, -1.85), 'room', 0xe9e4d8)
    for x, z, w, d, h, c in ((-1.8, .6, 2.4, .95, .42, 0x8a8f94), (-1.8, .2, 2.4, .25, .85, 0x7c8186), (-1.7, 2.3, 1.2, .6, .38, 0x6b4a2e), (4.5, 1.2, 2.2, 1., .74, 0x7a5535), (4.5, -4, 2.6, .6, .9, 0xd9d5ca)): H.cube((x - w / 2, .01, z - d / 2), (x + w / 2, h, z + d / 2), 'room', c)
    for x, z in ((-1.6, .8), (4.6, .2), (4.6, -5)): H.cube((x - .9, 3.46, z - 1.05), (x + .9, 3.95, z + 1.05), 'room', 0xf2efe6); H.cube((x - .9, 3.95, z - 1.05), (x + .9, 4.0, z + .3), 'room', 0x56738a); H.cube((x - .95, 3.46, z + 1.05), (x + .95, 4.5, z + 1.13), 'room', 0x6b4a2e)
    for x, z, y in ((-1.8, 1.6, 3.0), (4.5, 1.2, 3.0), (-1.6, 2.4, 6.4), (4.6, 2.4, 6.4), (4.5, -4, 3.)): H.rod((x, y - .9, z), (x, y, z), .008, 'steel', BLK, 5); H.rod((x, y - 1.15, z), (x, y - .9, z), .2, 'glow', WHITE, 12, .07)
    # 懸在山谷上的露台、細柱與斜撐
    H.cube((-4, -.28, Z0 - 2.4), (8, -.0, Z0), 'wood', 0x9a7048, 1.5); rail(H, flat(8, Z0 - 2.35, -4, Z0 - 2.35)[0], 0, 12, 0, 'glass', BLK); rail(H, flat(7.95, Z0, 7.95, Z0 - 2.4)[0], 0, 2.4, 0, 'glass', BLK); rail(H, flat(-3.95, Z0 - 2.4, -3.95, Z0)[0], 0, 2.4, 0, 'glass', BLK)
    rail(H, flat(8, Z0 - 1.55, -8, Z0 - 1.55)[0], 0, 16, 3.45, 'glass', BLK)
    for x in (-7, -2, 3, 7.2):
        for z in (-6.8, -1.5, 3.6): H.rod((x, B, z), (x, -.3, z), .17, 'steel', BLK, 12)
        H.rod((x, -4.6, -6.8), (x, -.3, Z0 - 2.1), .09, 'steel', BLK, 8)
        for a, b in ((-6.8, -1.5), (-1.5, 3.6)): H.rod((x, -.5, a), (x, -5.5, b), .05, 'steel', 0x4a4f55, 6); H.rod((x, -5.5, a), (x, -.5, b), .05, 'steel', 0x4a4f55, 6)
    for z in (-6.8, -1.5, 3.6): H.cube((-7.8, -.62, z - .12), (7.8, -.37, z + .12), 'steel', BLK)
    # 門口的木棧板、招牌
    H.cube((-4, -.1, 4.5), (8, .0, 7.0), 'wood', 0x9a7048, 1.5); board(H, flat(-7.9, 2.56, -4.5, 2.56)[0], .0, 3.4, 2.4, 2.9, 2.1, 3)
    for i, x in enumerate((-3.2, 5.0, 7.3)): H.cube((x - .35, 0, 5.9), (x + .35, .55, 6.6), 'concrete', 0xbdbab2); bush(H, x, .5, 6.25, .42, 220, 90 + i)
    return H, aged(1.2, .35, .5)

# ───────── 5 台式透天 ─────────
def town():
    H = House(); B = -5.; X = 5.6; Z1, Z0 = 5.2, -5.2; FL = [0, 3.6, 6.9, 10.2]; SS = 0xd6dadd; PAINT = 0xd9d4c6
    def grille(H, F, a, b, c, d, **k):
        """鋁窗外面的鐵窗花"""
        glazing(H, F, a, b, c, d, -.1, 2, 1, 'steel', 0xc9ccce, .05); w0, w1 = .0, .34
        if FAR:
            for v in (c - .05, (c + d) / 2, d + .03): H.bar(F, a - .06, b + .06, v, v + .03, w1 - .03, w1, 'steel', SS)
            for u in (a - .06, (a + b) / 2, b + .03): H.bar(F, u, u + .03, c - .05, d + .05, w1 - .03, w1, 'steel', SS)
            return
        n = max(3, round((b - a) / .16))
        for v in (c - .05, c + (d - c) * .33, c + (d - c) * .66, d + .05):
            H.bar(F, a - .06, b + .06, v - .012, v + .012, w1 - .024, w1, 'steel', SS)
            for u in (a - .06, b + .036): H.bar(F, u, u + .024, v - .012, v + .012, w0, w1, 'steel', SS)
        for i in range(n + 1): u = a - .05 + (b - a + .1) * i / n; H.bar(F, u - .008, u + .008, c - .05, d + .05, w1 - .02, w1 - .004, 'steel', SS)
        for u in (a - .06, b + .06): [H.bar(F, u - .008, u + .008, c - .05, d + .05, w - .008, w + .008, 'steel', SS) for w in (.11, .22)]
        for i in range(0, n, 2):          # 菱形的花
            u = a - .05 + (b - a + .1) * (i + 1) / n; v = (c + d) / 2
            if i + 2 <= n:
                for p, q in (((-.15, 0), (0, .2)), ((0, .2), (.15, 0)), ((.15, 0), (0, -.2)), ((0, -.2), (-.15, 0))): H.rod(F(u + p[0], v + p[1], w1), F(u + q[0], v + q[1], w1), .009, 'steel', SS, 4, cap=False)
        H.bar(F, a - .06, b + .06, c - .08, c - .05, 0, w1, 'steel', SS)
    gr = lambda a, b, c, d: (a, b, c, d, grille)
    Wf = flat(-X, Z1, X, Z1); D = 2 * X
    for f in (1, 2): y = FL[f]; H.wall(Wf[0], D, y - .35, FL[f + 1] - .35 if f < 2 else FL[3], [(.8, 2.6, y + .02, y + 2.3, None, {'depth': .9}), gr(3.3, 4.9, y + .9, y + 2.2), gr(6.3, 7.9, y + .9, y + 2.2), (8.6, 10.4, y + .02, y + 2.3, None, {'depth': .9})], 'tile')
    for f in (1, 2):
        y = FL[f]
        for a, b in ((.8, 2.6), (8.6, 10.4)):
            glazing(H, Wf[0], a, b, y + .02, y + 2.3, -.88, 2, 1, 'steel', 0xc9ccce)
            c = (a + b) / 2; H.bar(Wf[0], c - 1.25, c + 1.25, y - .16, y, 0, 1.0, 'concrete', 0xd8d4ca); rail(H, lambda u, v, w: Wf[0](u, v, w + .95), c - 1.2, c + 1.2, y, 'bars', SS)
            for s in (-1, 1): rail(H, lambda u, v, w, q=c + s * 1.2: Wf[0](q, v, u), 0, .95, y, 'bars', SS)
    # 騎樓
    for x in (-X + .25, 0, X - .25): H.cube((x - .27, B, Z1 - .55), (x + .27, 3.25, Z1 - .01), 'tile', WHITE, .8)
    H.cube((-X + .04, 3.18, Z1 - 2.9), (X - .04, 3.3, Z1 - .05), 'stucco', 0xe4e0d4); Wi = flat(-X, Z1 - 2.8, X, Z1 - 2.8)
    H.wall(Wi[0], D, 0, 3.25, [(.5, 4.9, .02, 2.7, None, {'depth': .12}), (6.3, 8.9, .02, 2.5, door, {'col': 0x8a6a4a}), gr(9.3, 10.7, 1., 2.3)], 'tile')
    for k in range(27): H.bar(Wi[0], .5, 4.9, .02 + k * .1, .02 + k * .1 + .085, -.12, -.1 + .012 * (k % 2), 'steel', 0xaeb6b4)
    H.cube((-X + .02, -.5, Z1 - 2.8), (X - .02, .03, Z1 + .5), 'concrete', 0xc6c2b8, 1.5)
    # 側牆：水泥漆、水痕、管線。後面
    Ws = [flat(X, Z1, X, Z0), flat(X, Z0, -X, Z0), flat(-X, Z0, -X, Z1)]
    for i, (F, L) in enumerate(Ws): H.wall(F, L, B, FL[3], [gr(x, x + 1.1, y + 1, y + 2.1) for x in ((2.0, 6.6) if i != 1 else (1.5, 5, 8.4)) for y in FL[:3]] if i != 1 or True else [], 'concrete', PAINT, step=1.)
    for F, u in ((Ws[0][0], 9.3), (Ws[2][0], 1.0)):
        for d, r, c in ((0, .055, 0xc9c5ba), (.2, .035, 0x8d9aa2)): H.rod(F(u + d, -.5, .09), F(u + d, FL[3] + .3, .09), r, 'steel', c, 8)
    # 冷氣室外機
    def ac(F, u, v): H.bar(F, u, u + .82, v, v + .58, .12, .44, 'steel', 0xe6e4dc); c = F(u + .33, v + .29, .445); H.rod(F(u + .33, v + .29, .43), c, .23, 'steel', 0x4b4e50, 16); H.bar(F, u - .02, u + .04, v - .05, v, 0, .46, 'steel', 0x6f7376); H.bar(F, u + .76, u + .82, v - .05, v, 0, .46, 'steel', 0x6f7376)
    for F, u, v in ((Ws[0][0], 3.6, 4.0), (Ws[0][0], 3.6, 7.3), (Ws[2][0], 4.0, 4.0), (Ws[2][0], 4.0, 7.3), (Ws[1][0], 3.3, 4.2), (Wf[0], 5.2, 7.0)): ac(F, u, v)
    # 屋頂：女兒牆、鐵皮加蓋、水塔、太陽能熱水器
    y = FL[3]; H.cube((-X + .1, y - .2, Z0 + .1), (X - .1, y, Z1 - .1), 'concrete', 0xb9b5aa, 2.)
    for (F, L), m in zip(sides(-X, X, Z0, Z1), ('tile', 'concrete', 'concrete', 'concrete')): H.bar(F, .006, L - .006, y + .002, y + .95, -.16, 0, m, WHITE if m == 'tile' else PAINT, 1.5); H.bar(F, -.04, L + .04, y + .95, y + 1.03, -.2, .05, 'concrete', 0xd8d4ca)
    sx0, sx1, sz0, sz1 = -5.2, 1.4, -4.9, 1.6
    for F, L in sides(sx0, sx1, sz0, sz1):
        n = round(L / .2)
        for k in range(n):
            a, b = L * k / n, L * (k + 1) / n; m1, m2 = a + (b - a) * .35, a + (b - a) * .65
            if F is not None:
                for p, q, w0, w1 in ((a, m1, 0, 0), (m1, m2, .03, .03), (m2, b, 0, 0), (m1, m1, 0, .03), (m2, m2, .03, 0)):
                    h = 2.55; H.face([F(p, y, w0), F(q, y, w1), F(q, y + h, w1), F(p, y + h, w0)], 'steel', np.array(F(0, 0, 1)) - np.array(F(0, 0, 0)) + (np.array(F(1, 0, 0)) - np.array(F(0, 0, 0))) * (0 if p != q else (-.5 if w0 < w1 else .5)), 0xd9d8cc)
    F = flat(sx0, sz1, sx1, sz1)[0]; H.bar(F, 4.4, 5.4, y, y + 2, .03, .07, 'steel', 0x8aa09a); glazing(H, F, 1.0, 3.0, y + .9, y + 2, .05, 2, 1, 'steel', 0xb9bcbe)
    L = sx1 - sx0 + .9; sl = (sz1 - sz0 + 1.0) / math.cos(.1); H.roof((sx0 - .45, y + 2.55, sz1 + .5), (1, 0, 0), (0, math.sin(.1), -math.cos(.1)), [(0, 0), (L, 0), (L, sl), (0, sl)], 'sheet', .25, 1.2, 'steel', (0x3f7f6e, 0x3c7867, 0x44857a), 5, under='steel', uc=0xa9b0ae, thick=.05)
    cx, cz = 3.6, -2.8
    for a in range(4): H.rod((cx + .6 * math.cos(a * 1.57 + .78), y, cz + .6 * math.sin(a * 1.57 + .78)), (cx + .6 * math.cos(a * 1.57 + .78), y + 1.5, cz + .6 * math.sin(a * 1.57 + .78)), .04, 'steel', 0x8f9699, 6)
    H.rod((cx, y + 1.5, cz), (cx, y + 1.56, cz), .78, 'steel', 0x8f9699, 20); H.rod((cx, y + 1.56, cz), (cx, y + 3.2, cz), .72, 'steel', 0xe2e6e8, 24); H.rod((cx, y + 3.2, cz), (cx, y + 3.45, cz), .72, 'steel', 0xe2e6e8, 24, .25); H.rod((cx, y + 3.45, cz), (cx, y + 3.56, cz), .22, 'steel', 0xcfd4d6, 14)
    for k in range(4): H.rod((cx, y + 1.8 + k * .36, cz), (cx, y + 1.84 + k * .36, cz), .74, 'steel', 0xcfd4d6, 24)
    G = lambda u, v, w: (2.2 + u, y + .5 + v * .6 + w * .8, 2.6 - v * .8 + w * .6); H.bar(G, 0, 2, 0, 2, 0, .08, 'steel', 0x1f2c3c); H.rod((2.1, y + 1.85, 1.0), (4.3, y + 1.85, 1.0), .24, 'steel', SS, 14)
    for u in (.1, 1.8): H.rod(G(u, 1.9, 0), (2.2 + u, y, 2.6 - 1.52), .03, 'steel', 0x8f9699, 5); H.rod(G(u, .1, 0), (2.2 + u, y, 2.5), .03, 'steel', 0x8f9699, 5)
    H.rod((-3, y + 2.9, -3), (-3, y + 5.2, -3), .02, 'steel', 0x8f9699, 5)
    for k in range(5): H.rod((-3.5 + k * .04, y + 4.3 + k * .18, -3), (-2.5 - k * .04, y + 4.3 + k * .18, -3), .008, 'steel', 0x8f9699, 4)
    # 招牌、盆栽、紅燈籠、桌椅
    F = Wf[0]; board(H, F, 2.9, 8.3, 2.98, 3.5, .14, 4)
    for u in (.55, D - .55):
        p = F(u, 2.55, .25); H.rod((p[0], 2.85, p[2]), (p[0], 3.2, p[2]), .01, 'steel', 0x2a2724, 4); H.grid(lambda i, j: (p[0] + math.cos(-i * 2 * math.pi) * .2 * math.sin(.35 + j * 2.44), 2.5 + .36 * (j - .5) * 1.0 + .17, p[2] + math.sin(-i * 2 * math.pi) * .2 * math.sin(.35 + j * 2.44)), 14, 6, 'glow', 0xd2301e)
    for i, x in enumerate((-4.9, -4.2, -.9, .9, 4.9)): H.rod((x, .03, Z1 + .25), (x, .36, Z1 + .25), .15, ('clay', 'steel')[i % 2], (0x9a5a3a, 0x3f6a8a)[i % 2], 10, .2); bush(H, x, .36, Z1 + .25, .3, 110, 120 + i, .2)
    H.cube((1.4, .7, 3.0), (2.6, .75, 3.8), 'steel', SS); [H.rod((x, .03, z), (x, .7, z), .02, 'steel', SS, 5) for x in (1.5, 2.5) for z in (3.1, 3.7)]
    for x, z in ((1.1, 3.4), (2.9, 3.4)): H.rod((x, .03, z), (x, .45, z), .15, 'steel', 0xc0392b, 12, .13)
    return H, aged(.7, .25, .75)

# ───────── 綿羊 ─────────
def sheep():
    """站著、頭向前（+Z）。UV 的 u＝(部位＋0.5)/8：0 身體、1 頭與頸、2～5 左前 右前 左後 右後腿。
    身體與頭先疊一堆毛球，再重新產生一整片表面，才有捲毛的樣子"""
    H = Mesh(); r = np.random.default_rng(12); WO, FA, DK = 0xe9e0cc, 0xdcccb6, 0x3a2e2a
    def skin(prims, part, voxel, want, smooth):
        bm = bmesh.new()
        for c, q, _ in prims:
            vs = bmesh.ops.create_icosphere(bm, subdivisions=3 if max(q) > .09 else 2, radius=1)['verts']
            for v in vs: v.co = Vector([c[i] + v.co[i] * q[i] for i in range(3)])
        me = bpy.data.meshes.new('s'); bm.to_mesh(me); bm.free(); o = bpy.data.objects.new('s', me); bpy.context.scene.collection.objects.link(o)
        m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel; m = o.modifiers.new('s', 'SMOOTH'); m.factor = .5; m.iterations = smooth; K.bake(o)
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, want / (2 * len(o.data.polygons))); K.bake(o); me = o.data; V = np.array([v.co for v in me.vertices]); F = [list(p.vertices) for p in me.polygons]
        C = np.array([p[0] for p in prims], float); Q = np.array([p[1] for p in prims], float); col = np.array([rgb(p[2]) for p in prims]) ** 2.2
        who = np.concatenate([np.argmin(np.linalg.norm((V[i:i + 400, None] - C[None]) / Q[None], axis=-1), axis=1) for i in range(0, len(V), 400)]); bpy.data.objects.remove(o)
        H.add(V, F, 'wool', col[who], [[((part + .5) / 8, .5)] * len(f) for f in F])
    def curls(c, q, n, s, keep=lambda p: True):
        """橢球表面均勻撒毛球"""
        out = []
        for i in range(n):
            z = 1 - 2 * (i + .5) / n; a = i * 2.39996; d = np.array([math.sqrt(1 - z * z) * math.cos(a), math.sqrt(1 - z * z) * math.sin(a), z]); p = np.array(c) + d * q; k = s * r.uniform(.75, 1.25)
            if keep(p): out.append((p, (k, k, k), WO if r.random() < .8 else 0xdbd0b8))
        return out
    body = [((0, .67, -.06), (.25, .235, .43), WO), ((0, .78, .29), (.17, .19, .17), WO)] + curls((0, .67, -.06), (.255, .24, .44), 420, .036) + curls((0, .78, .30), (.17, .19, .17), 130, .034) + curls((0, .64, -.50), (.045, .09, .04), 26, .025)
    skin(body, 0, .0135, 5200, 1)
    neck = [((0, .80 + k * .17, .36 + k * .17), (.145 - .045 * k,) * 3, WO) for k in np.linspace(0, 1, 6)]; face = [((0, .97, .62), (.07, .08, .09), FA), ((0, .945, .69), (.056, .062, .09), FA), ((0, .925, .755), (.043, .044, .06), FA), ((0, .935, .803), (.026, .018, .014), DK), ((0, .905, .775), (.034, .016, .04), 0xc9b49c)]
    for s in (1, -1): face += [((s * .09, .995, .57), (.04, .022, .026), FA), ((s * .135, .985, .565), (.045, .014, .027), 0xd6bca6), ((s * .055, .985, .672), (.013, .014, .016), 0x14110f)]
    skin(neck + curls((0, .87, .44), (.115, .13, .13), 90, .03) + curls((0, 1.02, .565), (.07, .05, .065), 46, .026) + face, 1, .0105, 3000, 1)
    for k, (x, z) in enumerate(((.12, .22), (-.12, .22), (.12, -.33), (-.12, -.33))):
        h = z < 0; L = [((x, .56, z), .085), ((x, .44, z + (-.02 if h else .01)), .062), ((x, .33, z + (-.05 if h else .0)), .036), ((x, .28, z + (-.055 if h else .0)), .033), ((x, .16, z + (-.03 if h else 0)), .025), ((x, .085, z - .01), .027), ((x, .06, z), .034), ((x, .03, z + .006), .037), ((x, 0, z + .012), .041)]; n = 10
        V = [(c[0] + math.cos(a) * q, c[1], c[2] + math.sin(a) * q) for c, q in L for a in np.linspace(0, 2 * math.pi, n + 1)[:-1]]; C = [tuple(rgb(WO if j < 2 else FA if j < 6 else DK) ** 2.2) for j in range(len(L)) for _ in range(n)]
        F = [[j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i] for j in range(len(L) - 1) for i in range(n)]; H.add(V, F, 'wool', C, [[((2 + k + .5) / 8, .5)] * 4] * len(F))
    return H, lambda me, V, col, m: weather_wool(me, V, col)
def weather_wool(me, V, col):
    """毛縫深一點、肚子底下暗、膝蓋以上沾一點土"""
    N = np.array([K.UNG(v.normal) for v in me.vertices]); pit = np.zeros(len(V)); cnt = np.zeros(len(V))
    for e in me.edges: a, b = e.vertices; d = V[b] - V[a]; l = np.linalg.norm(d) + 1e-6; pit[a] += d @ N[a] / l; pit[b] -= d @ N[b] / l; cnt[a] += 1; cnt[b] += 1
    pit = np.clip(pit / np.maximum(cnt, 1) * 2.4, -.3, .65); dirt = np.clip((.55 - V[:, 1]) * 2, 0, .5) * wave(V, 9, 4)
    return np.clip(col * (1 - pit)[:, None] * (.68 + .36 * np.clip((V[:, 1] - .3) / .45, 0, 1))[:, None] * (1 - dirt[:, None] * np.array([.3, .42, .6])), 0, 1)

made = {}
for name, fn in (('manor', manor), ('chalet', chalet), ('villa', villa), ('glass', glassy), ('house', town), ('sheep', sheep)):
    for part in ('', '_mid', '_far') if name in ONLY and name != 'sheep' else ('',) if name in ONLY else ():
        MID, FAR = houses.MID, houses.FAR = part == '_mid', part == '_far'; H, age = fn(); k = name + part; made[k] = H.build(k, age); print(k, K.tris([made[k]]), flush=True)
if opt('--blend'): bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(opt('--blend')))
if opt('--out'): export(opt('--out'))
if opt('--shots'):
    sc = studio((1000, 720)); g = Mesh(); g.add([(-60, -.02, 60), (60, -.02, 60), (60, -.02, -60), (-60, -.02, -60)], [[0, 1, 2, 3]], 'grass', 0x7d9a4e); g.build('floor', False)
    for m in ('pane',): I = MATS[m].node_tree.nodes['Principled BSDF'].inputs; I['Alpha'].default_value = .25
    for name in made if opt('--far') else [k for k in made if '_' not in k]:
        for o in bpy.data.objects: o.hide_render = o.type == 'MESH' and o.name not in (name, 'floor')
        views = {'front': ((-13, 3.2, 25), (0, 4, 0), 50), 'right': ((24, 7, 17), (0, 3.6, 0), 48), 'back': ((-19, 8, -23), (0, 3, 0), 48), 'near': ((3.5, 1.7, 12), (-1.5, 3, 3), 62)} if name != 'sheep' else {'front': ((1.3, 1.1, 1.6), (0, .6, .05), 42)}
        for k in opt('--views', ','.join(views)).split(','):
            if k in views: shoot(sc, *views[k], os.path.join(opt('--shots'), f'{name}-{k}.png'))
