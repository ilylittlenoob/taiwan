"""
鳶峰：遊客中心（星空劇場）、圓頂天文台、彩色拱架、地名牌：<python> tools/blender/yuanfeng.py --out <檔.glb> [--only center,arches,sign] [--shots <資料夾>]
座標和遊戲相同：y 向上、公尺。外觀對照使用者的照片（refs/鳶峰，不提交），平面輪廓取自 OSM／Overture。
center 原點在遊客中心中央的露台地面；+Z 朝露台（東南），+X 朝東北。房子是三塊錯開的單斜屋頂，露台上有白色圓頂、餐桌與告示牌。
arches 原點在停車場與遊客中心之間那條長帶的中央；+Z 朝停車場，x 是長邊：五組交叉的彩色拱管，後面一段深褐色木圍籬。
sign   咖啡色的「鳶峰 24.3K／標高 2750M」；+Z 朝上山的車。
"""
import math, os, sys
import bpy
import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit as K
import houses
from scene import *
from scene import rng, opt, MATS
from houses import *

ONLY = opt('--only', 'center,arches,sign').split(',')
textures()
S = 512
# 文化石：深灰的薄石片一層層疊起來
E, T = bricks(S, (9, 20), (50, 170), 1, 5); n = noise(S, S, 7, 2); tone = np.array([rgb(h) for h in (0x4a5056, 0x3b4147, 0x5c6268, 0x31363c, 0x6a7076, 0x454b52)])[np.minimum(5, (T * 6).astype(int))]
material('ledger', lay(tone * (.72 + .5 * n)[..., None], rgb(0x1d2023), (1 - E) * .8), .88, E * 6 + T * 5 + n * 4, 1., 1.5)
# 洗石子：淺灰底、密密麻麻的小石頭
n, f = noise(S, S, 2.2, .9), noise(S, S, 40, 12); material('pebble', np.repeat((.5 + .34 * n + .1 * (f - .5))[..., None], 3, -1) * np.array([1., 1.02, 1.0]), .95, n * 4, .9, 1.)
material('shell', np.repeat((.93 + .05 * noise(64, 64, 9, 3))[..., None], 3, -1), .32, None, 1, 2.)
# 招牌
W, H = 1024, 800; c = np.zeros((H, W, 3))
def row(k, bg, fg, items, border=None):
    im = Image.new('L', (W, 160), 0); d = ImageDraw.Draw(im)
    for t, x, y, s in items: d.text((x, y), t, font=font('LXGWWenKaiTC-Bold.ttf', s), fill=255, anchor='mm')
    if border: d.rounded_rectangle((8, 7, W - 9, 152), 10, outline=255, width=border)
    c[k * 160:k * 160 + 160] = lay(np.ones((160, W, 3)) * rgb(bg) * (.94 + .07 * noise(160, W, 20, 6))[..., None], rgb(fg), np.asarray(im, float) / 255 * .96)
row(0, 0x24365c, 0xf4f6fa, [('鳶峰遊客中心', 512, 66, 104), ('Yuanfeng Visitor Center', 512, 133, 34)])
row(1, 0x24365c, 0xdfe7f6, [('星空劇場', 290, 84, 78), ('天文台', 740, 84, 78)])
row(2, 0xf3f2ee, 0xb02a20, [('未開放時間　請勿進入', 512, 84, 80)], 6)
row(3, 0x3c2415, 0xf6f3ea, [('鳶', 330, 86, 150), ('峰', 690, 86, 150)])
row(4, 0xf4f4f0, 0x16181a, [('標高：2750M', 512, 86, 124)], 7)
material('signs', c, .55, None, 1, None)
c = np.ones((160, W, 3)) * rgb(0x3c2415); im = Image.new('L', (W, 160), 0); d = ImageDraw.Draw(im); d.text((620, 84), '24.3K', font=font('LXGWWenKaiTC-Bold.ttf', 128), fill=255, anchor='mm')
shield = Image.new('L', (W, 160), 0); q = ImageDraw.Draw(shield); q.polygon([(226, 10), (374, 10), (384, 62), (300, 152), (216, 62)], fill=255); t = Image.new('L', (W, 160), 0); q = ImageDraw.Draw(t); q.text((300, 56), '14', font=font('LXGWWenKaiTC-Bold.ttf', 72), fill=255, anchor='mm'); q.text((300, 108), '甲', font=font('LXGWWenKaiTC-Bold.ttf', 34), fill=255, anchor='mm')
c = lay(c, rgb(0xf6f3ea), np.asarray(im, float) / 255); c = lay(c, rgb(0x1f4fa0), np.asarray(shield, float) / 255); c = lay(c, rgb(0xffffff), np.asarray(t, float) / 255); material('route', c, .55, None, 1, None)

LED, PEB, TRIM, SLATE, BROWN = 0xffffff, 0xf2f4f4, 0xf4f6f4, (0x788b95, 0x70838d, 0x80939d, 0x748791), 0x4a3026
def worn(*a):
    """風化；圓頂是烤漆的，只有下緣髒一點"""
    go = aged(*a)
    def f(me, V, col, mesh):
        out = go(me, V, col, mesh); shell = np.zeros(len(V), bool)
        for q, m in zip(mesh.f, mesh.m):
            if m == 'shell': shell[list(q)] = True
        out[shell] = (col * (.8 + .2 * np.clip((V[:, 1:2] - .3) / 1.2, 0, 1)))[shell]; return out
    return f
def text(M, F, a, b, c, d, w, k, mat='signs', rows=5):
    M.face([F(a, c, w), F(b, c, w), F(b, d, w), F(a, d, w)], mat, np.array(F(a, c, w + 1)) - np.array(F(a, c, w)), WHITE, [(.004, 1 - (k + 1) / rows + .006), (.996, 1 - (k + 1) / rows + .006), (.996, 1 - k / rows - .006), (.004, 1 - k / rows - .006)])

def center():
    H = House(); B = -5.
    wn = lambda a, b, c, d, nx=2, ny=2: (a, b, c, d, window, dict(nx=nx, ny=ny, frame='steel', col=0xf2f3f1, sill=False))
    def louver(H, F, a, b, c, d):
        H.bar(F, a, b, c, d, -.12, -.06, 'steel', 0xdfe2df)
        if houses.FAR: return
        for v in np.arange(c + .05, d - .03, .085): H.bar(F, a + .05, b - .05, v, v + .05, -.06, -.02, 'steel', 0xf3f5f2)
        H.bar(F, (a + b) / 2 - .03, (a + b) / 2 + .03, c, d, -.06, 0, 'steel', 0xf3f5f2)
    def pillar(x0, x1, z0, z1, y1): H.cube((x0, B, z0), (x1, y1, z1), 'ledger', LED, 1.4)
    def shed(eave, ridge, y0, y1, along, lo, hi, over=.7, side=.55):
        """單斜屋頂：eave／ridge 是簷口與高側的座標；along 沿哪一軸，lo、hi 是另一軸的範圍。回傳某座標的屋面高度"""
        s = 1 if ridge > eave else -1; run = abs(ridge - eave); g = (y1 - y0) / run; L = math.hypot(1, g); e0 = eave - s * over; r1 = ridge + s * .25
        P = (lambda u, y, v: (u, y, v)) if along == 'z' else (lambda u, y, v: (v, y, u)); h = lambda u: y0 + abs(u - eave) * g * (1 if (u - eave) * s >= 0 else -1)
        o = P(e0, h(e0) + .2, lo - side); eu = np.array(P(0, 0, 1.)); ev = np.array(P(s / L, g / L, 0)); W = hi - lo + 2 * side; V = abs(r1 - e0) * L
        H.roof(o, eu, ev, [(0, 0), (W, 0), (W, V), (0, V)], 'flat', .42, .3, 'slate', SLATE, seed=int(abs(eave) * 7), under='steel', uc=0xc9ccc9, thick=.22)
        # 白色封簷板、灰色的收邊
        for v0, v1 in ((lo - side - .03, lo - side + .03), (hi + side - .03, hi + side + .03)):
            pts = [P(e0, h(e0) - .12, 0), P(r1, h(r1) - .12, 0), P(r1, h(r1) + .1, 0), P(e0, h(e0) + .1, 0)]; n = np.array(P(0, 0, 1.))
            for v, d in ((v0, -1), (v1, 1)): H.face([np.array(p) + n * v for p in pts], 'steel', n * d, TRIM)
        H.bar(lambda u, v, w: P(e0 - s * w, h(e0) - .1 + v, lo - side + u), 0, W, 0, .3, 0, .09, 'steel', 0x3f4b52); H.bar(lambda u, v, w: P(r1 + s * w, h(r1) - .1 + v, lo - side + u), 0, W, 0, .36, 0, .09, 'steel', 0x3f4b52)
        return h
    def slope(F, L, h, mat='pebble', holes=()):
        """頂邊照屋面斜的牆；h(u) 是高度。窗口貼在牆面前緣"""
        U = cuts(0, L, [x for q in holes for x in q[:2]], .9)
        for a, b in zip(U, U[1:]):
            hole = next((q for q in holes if q[0] - 1e-6 <= a and b <= q[1] + 1e-6), None)
            for c0, c1 in ([(None, hole[2]), (hole[3], None)] if hole else [(None, None)]):
                y = lambda u, t: (B if c0 is None else c0) if not t else (h(u) + .1 if c1 is None else c1); H.face([F(a, y(a, 0), 0), F(b, y(b, 0), 0), F(b, y(b, 1), 0), F(a, y(a, 1), 0)], mat, np.array(F(0, 0, 1)) - np.array(F(0, 0, 0)), PEB)
        for q in holes:
            for p0, p1 in (((q[0], q[2]), (q[0], q[3])), ((q[1], q[2]), (q[1], q[3])), ((q[0], q[2]), (q[1], q[2])), ((q[0], q[3]), (q[1], q[3]))): H.face([F(*p0, 0), F(*p1, 0), F(*p1, -.14), F(*p0, -.14)], mat, np.array(F((q[0] + q[1]) / 2, (q[2] + q[3]) / 2, 0)) - np.array(F((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, 0)), PEB)
            q[4](H, F, *q[:4], **(q[5] if len(q) > 5 else {}))
    # 南側（靠停車場）：簷口在 -X，往中間升高
    h = shed(-15.5, -6.2, 2.45, 4.5, 'z', -1, 14.4)
    F, L = flat(-15.5, -1, -15.5, 14.4); slope(F, L, lambda u: h(-15.5), holes=[(x, x + 2.1, 1.35, 2.1, louver) for x in (.9, 4.3, 7.9, 11.6)])
    for z in (-.95, 3.55, 7.1, 10.8, 14.0): pillar(-15.72, -15.4, z - .3, z + .36, h(-15.5) - .02)
    F, L = flat(-15.5, 14.4, -6.2, 14.4); slope(F, L, lambda u: h(-15.5 + u)); F, L = flat(-6.2, -1, -15.5, -1); slope(F, L, lambda u: h(-6.2 - u)); F, L = flat(-6.2, 14.4, -6.2, -1); slope(F, L, lambda u: h(-6.2))
    for x in (-15.3, -6.5): pillar(x - .42, x + .42, 14.3, 14.62, h(x) - .02)
    # 中央：入口。屋脊在後，往露台降；前面一排石柱
    h2 = shed(10.3, 1.2, 3.25, 5.75, 'x', -6.6, 6.8, side=.7); hb = shed(-1.9, 1.2, 4.7, 5.75, 'x', -6.6, 6.8, side=.7)
    hh = lambda z: h2(z) if z > 1.2 else hb(z)
    F, L = flat(-6.6, 8, 6.8, 8); gl = dict(nx=3, ny=1, frame='steel', col=0x23282b, sill=False)
    slope(F, L, lambda u: h2(8), holes=[(1.2, 3.6, .9, 2.5, window, gl), (5., 8.6, .03, 2.7, window, dict(gl, nx=4)), (9.9, 12.3, .9, 2.5, window, gl)])
    F, L = flat(6.8, 8, 6.8, -1.9); slope(F, L, lambda u: hh(8 - u)); F, L = flat(-6.6, -1.9, -6.6, 8); slope(F, L, lambda u: hh(-1.9 + u)); F, L = flat(6.8, -1.9, -6.6, -1.9); slope(F, L, lambda u: hb(-1.9))
    for x in (-5.9, -2.3, 2.1, 5.2): pillar(x - .32, x + .32, 9.7, 10.34, h2(10) - .02)
    H.cube((-6.4, h2(10) - .5, 9.85), (5.5, h2(10) - .12, 10.2), 'steel', TRIM); text(H, flat(-3.4, 10.2, 1.6, 10.2)[0], .6, 4.4, h2(10) - .49, h2(10) + .1, .04, 0)
    # 北側：往 +X 降下去；朝露台的牆有兩扇窗
    h3 = shed(16.2, 7.1, 2.6, 4.75, 'z', -11.6, 6.4)
    F, L = flat(7.1, 6.4, 16.2, 6.4); slope(F, L, lambda u: h3(7.1 + u), holes=[wn(1.5, 3.3, .85, 2.5), wn(5.2, 7., .75, 2.15)])
    F, L = flat(16.2, 6.4, 16.2, -11.6); slope(F, L, lambda u: h3(16.2), holes=[wn(x, x + 1.6, .9, 2.1) for x in (2., 6.6, 11.2, 15.)]); F, L = flat(16.2, -11.6, 7.1, -11.6); slope(F, L, lambda u: h3(16.2 - u)); F, L = flat(7.1, -11.6, 7.1, 6.4); slope(F, L, lambda u: h3(7.1))
    for x in (11.5, 16.): pillar(x - .36, x + .36, 6.3, 6.66, h3(x) - .02)
    # 轉角的石塔與木框的展示櫃
    pillar(5.5, 7.9, 6.6, 10.2, 4.75); H.cube((5.3, 4.75, 6.4), (8.1, 4.95, 10.4), 'steel', 0x3f4b52)
    F = flat(5.5, 10.2, 7.9, 10.2)[0]; H.bar(F, .25, 2.15, .95, 2.55, 0, .3, 'wood', 0xb98a5a); H.bar(F, .4, 1.55, 1.08, 2.42, .3, .32, 'steel', 0x16191c)
    # ── 圓頂天文台：白色的球，正面一道開口、兩圈凸緣，坐在灰色圓座上 ──
    cx, cz, R = 11.2, 13.4, 1.78; N, M_ = (14, 9) if houses.FAR else (28, 14) if houses.MID else (48, 24)
    H.rod((cx, 0, cz), (cx, .16, cz), 2.16, 'concrete', 0x8b979d, N); H.rod((cx, .16, cz), (cx, .34, cz), 1.86, 'concrete', 0x9aa5aa, N)
    low, cy = math.asin(-.78), 1.68
    def ball(r, a0, a1, e0, e1, col=0xfbfbfa, n=N, m=M_):
        P = lambda a, e: (cx + r * math.cos(e) * math.sin(a), cy + r * math.sin(e), cz + r * math.cos(e) * math.cos(a))
        for i in range(n):
            for j in range(m):
                a, b, c_, d_ = a0 + (a1 - a0) * i / n, a0 + (a1 - a0) * (i + 1) / n, e0 + (e1 - e0) * j / m, e0 + (e1 - e0) * (j + 1) / m
                q = [P(a, c_), P(b, c_), P(b, d_), P(a, d_)]; H.face(q if d_ < math.pi / 2 - 1e-4 else q[:3], 'shell', np.array(P((a + b) / 2, (c_ + d_) / 2)) - (cx, cy, cz), col)
    ball(R, 0, 2 * math.pi, low, math.pi / 2)
    ball(R + .022, -.48, .48, -.05, 1.16, 0xffffff, 12, 10)       # 正面的開口蓋板
    for y in (1.02, 1.22): r = math.sqrt(R * R - (y - cy) ** 2); H.rod((cx, y - .04, cz), (cx, y + .04, cz), r + .045, 'shell', 0xffffff, N)
    if not houses.FAR:
        for s in (-.5, .5): ball(R + .026, s - .012, s + .012, -.25, 1.42, 0xb9bdbf, 1, 16)
        F = lambda u, v, w: (cx + u, v, cz + 1.62 + w); H.bar(F, .62, .78, 2.18, 2.28, -.1, .16, 'steel', 0xdfe3e4); H.rod((cx - .1, 1.95, cz + 1.66), (cx + .22, 1.95, cz + 1.66), .018, 'steel', 0x2b2e30, 6)
    # 露台上的餐桌與長椅
    for x, z in ((-1.5, 15.6), (2.6, 16.2)):
        H.cube((x - .95, .7, z - .38), (x + .95, .76, z + .38), 'steel', 0x8a8f90)
        for s in (1, -1): H.cube((x - .95, .41, z + s * .78 - .16), (x + .95, .46, z + s * .78 + .16), 'steel', 0x7d8283)
        for u in (-.7, .7): H.cube((x + u - .03, 0, z - .33), (x + u + .03, .7, z + .33), 'steel', 0x4c5052); [H.cube((x + u - .03, 0, z + s * .78 - .13), (x + u + .03, .41, z + s * .78 + .13), 'steel', 0x4c5052) for s in (1, -1)]
    # 天文台前的矮柵門與告示牌
    F = lambda u, v, w=0: (13.5 + u, v, 15.9 + w)
    H.bar(F, .0, 1.35, .0, 2.3, 0, .05, 'steel', 0x24365c); text(H, F, .03, 1.32, 1.72, 2.2, .056, 0); text(H, F, .03, 1.32, 1.2, 1.55, .056, 1); H.bar(F, .0, .06, 0, .4, -.5, 0, 'steel', BROWN); H.bar(F, 1.29, 1.35, 0, .4, -.5, 0, 'steel', BROWN)
    F = lambda u, v, w=0: (-5.2 + u, v, 10.36 + w); text(H, F, 0, .0 + .62, 1.5, 1.72, .01, 2)
    return H, worn(1.1, .45, .6)

def arches():
    H = House(); n = 7 if houses.FAR else 12 if houses.MID else 22; seg = 6 if houses.FAR else 12
    COL = (0xc0241f, 0xe9a51e, 0xe7b52c, 0x1f7a4d, 0x27408f)
    def tube(pts, r, col):
        for i, (a, b) in enumerate(zip(pts, pts[1:])): H.rod(a, b, r, 'steel', col, seg, cap=i in (0, len(pts) - 2))
    for i, col in enumerate(COL):
        x = -8.8 + i * 4.3
        for s in (1, -1):        # 兩支弧管由兩側往上彎，在頂端交叉後多出一截
            tube([(x + .3 * s, 5.2 * (1 - (1 - t) ** 1.75), s * (1.75 + .5 * math.sin(t * math.pi) * (1 - t) - 2.95 * t ** 2.1)) for t in np.linspace(0, 1, n)], .12, col); H.cube((x + .3 * s - .24, -.5, s * 1.75 - .24), (x + .3 * s + .24, .12, s * 1.75 + .24), 'concrete', 0xa9a69c)
    if not houses.FAR:           # 管子之間拉的鋼索
        for i in range(4):
            x = -8.8 + i * 4.3
            for s in (1, -1):
                for k in (1.9, 3.3): H.rod((x + .3 * s, k, s * 1.75), (x + 4.3 + .3 * s, k, s * 1.75), .012, 'steel', 0x9aa0a3, 4, cap=False)
    # 木圍籬：深褐色直板，方柱刷成灰白
    F = lambda u, v, w=0: (-13. + u, v, 2.15 + w); u = 0.
    for k in range(5): H.bar(F, k * 2.05 - .06, k * 2.05 + .06, -.4, 1.32, -.07, .07, 'steel', 0xb9bdbc)
    for v in (.3, .98): H.bar(F, 0, 8.2, v, v + .08, -.05, -.01, 'wood', 0x3a241a)
    while u < 8.1:
        if min(abs(u + .07 - k * 2.05) for k in range(5)) > .12: H.bar(F, u, u + .14, .08, 1.26, -.01, .02, 'wood', 0x4a2e20)
        u += .5 if houses.FAR else .165
    return H, aged(1.2, .35, .5)

def sign():
    H = House(); F = lambda u, v, w=0: (u, v, w)
    for u in (-.42, .42): H.rod((u, -1.6, -.05), (u, 2.72, -.05), .038, 'steel', 0xb5babb, 10)
    H.bar(F, -.92, .92, 1.74, 2.96, -.01, .015, 'steel', 0x3c2415); text(H, F, -.86, .86, 2.34, 2.9, .02, 3); text(H, F, -.86, .86, 1.8, 2.3, .02, 0, 'route', 1)
    for v0, v1, u0, u1 in ((1.76, 1.785, -.9, .9), (2.915, 2.94, -.9, .9), (1.785, 2.915, -.9, -.875), (1.785, 2.915, .875, .9)): H.bar(F, u0, u1, v0, v1, .015, .021, 'steel', 0xf6f3ea)
    H.bar(F, -.92, .92, 1.25, 1.66, -.01, .015, 'steel', 0x16181a); text(H, F, -.91, .91, 1.26, 1.65, .02, 4)
    return H, aged(.6, .2, .3)

made = {}
for name, fn in (('center', center), ('arches', arches), ('sign', sign)):
    for part in ('', '_mid', '_far') if name in ONLY else ():
        houses.MID, houses.FAR = part == '_mid', part == '_far'; H, age = fn(); k = name + part; made[k] = H.build(k, age); print(k, K.tris([made[k]]), flush=True)
if opt('--out'): export(opt('--out'))
if opt('--shots'):
    sc = studio((1000, 720)); g = Mesh(); g.add([(-60, -.02, 60), (60, -.02, 60), (60, -.02, -60), (-60, -.02, -60)], [[0, 1, 2, 3]], 'grass', 0x9a7f70); g.build('floor', False)
    V = {'center': {'photo4': ((-29, 6.5, 26), (-1, 1.2, 6), 48), 'dome': ((5, 1.7, 19.5), (10.5, 2, 9), 62), 'front': ((2, 3, 27), (0, 2.2, 5), 55)}, 'arches': {'front': ((-12, 1.7, 13), (0, 2, 0), 62)}, 'sign': {'front': ((-.6, 1.7, 4.4), (0, 1.9, 0), 42)}}
    for name in made if opt('--far') else [k for k in made if '_' not in k]:
        for o in bpy.data.objects: o.hide_render = o.type == 'MESH' and o.name not in (name, 'floor')
        for k, v in V[name.split('_')[0]].items(): shoot(sc, *v, os.path.join(opt('--shots'), f'{name}-{k}.png'))
