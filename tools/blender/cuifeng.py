"""
翠峰：派出所與 18K 管制點：<python> tools/blender/cuifeng.py --out <檔.glb> [--only police,gate] [--shots <資料夾>]
座標和遊戲相同：y 向上、+Z 是正面、公尺。
police 翠峰派出所：報導寫「斜屋頂一樓建築，樑柱以泰雅族圖騰雕飾」，長寬與朝向取自 OSM（17.7 × 11.2 m），顏色與細部是推測的。
gate   管制點：馬路中間單柱的倒錐形混凝土傘棚、兩側的紅色拒馬、公告牌與球形路燈（對照清境旅遊資訊網 2006 年的照片）。
       原點在馬路中心，+Z 朝著上山的車，+X 是他們的右手邊。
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

ONLY = opt('--only', 'police,gate').split(',')
houses.ROWS = 5
textures()
# ───────── 招牌與圖騰 ─────────
W, H = 1024, 800; c = np.zeros((H, W, 3))
def row(k, bg, fg, lines, size=104, border=True):
    im = Image.new('L', (W, 160), 0); d = ImageDraw.Draw(im); n = len(lines)
    for i, t in enumerate(lines): d.text((W / 2, 160 * (i + .5) / n + 3), t, font=font('LXGWWenKaiTC-Bold.ttf', size), fill=255, anchor='mm')
    if border: d.rounded_rectangle((10, 8, W - 11, 151), 8, outline=230, width=5)
    c[k * 160:k * 160 + 160] = lay(np.ones((160, W, 3)) * rgb(bg) * (.9 + .12 * noise(160, W, 12, 3))[..., None], rgb(fg), np.asarray(im, float) / 255 * .95)
row(0, 0x1d3f7a, 0xf4f4ee, ['翠峰派出所'], 118)
row(1, 0xe9e7dd, 0x24344c, ['南投縣政府警察局', '仁愛分局'], 62, False)
row(2, 0xa32a20, 0xfff4d8, ['雪季服務　打氣・加水・加掛雪鏈'], 62)
row(3, 0xf1f0ea, 0x2b2f33, ['合歡山區雪季交通管制公告'], 74, False)
row(4, 0xf1f0ea, 0x3a3f44, ['雪季或路面結冰時　請加掛雪鏈', '18K 至 41.5K 依現場管制通行'], 50, False)
material('signs', c, .6, None, 1, None)
# 菱形紋：一層包一層的菱形，紅、白、黑，木頭上刻出來的
S = 256; yy, xx = np.mgrid[0:S, 0:S] / S; q = np.abs(xx - .5) * 2 + np.abs(yy - .5) * 2; k = np.where(q < 1, q, 2 - q)
pal = [rgb(h) for h in (0xa5271d, 0xe8dfc8, 0x241d19, 0xa5271d, 0xe8dfc8)]; ring = np.minimum(4, (k * 5).astype(int)); col = np.array(pal)[ring]; edge = np.abs(k * 5 - np.round(k * 5)) < .1
col = lay(col, rgb(0x3a2c22), edge * .55) * (.72 + .42 * noise(S, S, 7, 2))[..., None]
material('motif', col, .82, (ring % 2) * 7 + (1 - edge) * 3 + noise(S, S, 4, 1) * 3, .8, None)

DARK, TIM, RED = 0x4a3020, 0x6f4a2e, 0xb8321f
def motif(M, F, a, b, c, d, w, size):
    """把一條面貼滿菱形紋，每個約 size 公尺"""
    nu, nv = max(1, round((b - a) / size)), max(1, round((d - c) / size)); M.face([F(a, c, w), F(b, c, w), F(b, d, w), F(a, d, w)], 'motif', np.array(F(a, c, w + 1)) - np.array(F(a, c, w)), WHITE, [(0, 0), (nu, 0), (nu, nv), (0, nv)])

def police():
    H = House(); R = math.radians(27); E = 3.25; B = -3.; X, Z0, Z1, P = 5.3, -8.85, 6.3, 8.45; t = math.tan(R); ROOF = (0x6d2f26, 0x7a372c, 0x62291f, 0x743328)
    wn = lambda a, b, c=.95, d=2.35, **k: (a, b, c, d, window, {**dict(nx=2, ny=2, frame='wood', col=DARK, trim=('wood', TIM, .1)), **k})
    W = sides(-X, X, Z0, Z1); peak = E + X * t; top = (None, X, peak)
    H.wall(W[0][0], 2 * X, B, E, [wn(1., 3.2), (4.3, 6.3, .03, 2.35, door, {'col': DARK}), wn(7.4, 9.6)], 'stucco', 0xf1ead8, top=top)
    H.wall(W[2][0], 2 * X, B, E, [wn(1.6, 3.2), wn(6.6, 8.2)], 'stucco', 0xf1ead8, top=top)
    for i in (1, 3): H.wall(W[i][0], Z1 - Z0, B, E, [wn(x, x + 1.5) for x in (1.2, 4.4, 7.6, 10.8)], 'stucco', 0xf1ead8)
    # 牆腳的石板、木柱、窗帶上方的菱形飾帶
    for i, (F, L) in enumerate(W):
        for a, b in ([(0, 4.2), (6.4, L)] if i == 0 else [(0, L)]): H.bar(F, a, b, B, .8, 0, .09, 'stone', 0xb9b3a4, 1.6)
        H.bar(F, 0, L, 2.62, 3.0, 0, .05, 'wood', TIM); motif(H, F, .05, L - .05, 2.65, 2.97, .055, .32)
        for u in np.linspace(.09, L - .09, 3 if i in (0, 2) else 5):
            if i == 0 and 4 < u < 6.6: continue
            H.bar(F, u - .09, u + .09, .8, 2.62, 0, .08, 'wood', DARK)
    H.gable(-X, X, Z0, P, E, R, .85, .75, 'flat', .34, .32, 'slate', ROOF, 'z', 0x5c261d, uc=0x6a4a30, thick=.18)
    # 門廊：四根雕刻的柱子、橫樑、石板地
    H.cube((-X - .3, -1.6, Z1), (X + .3, .03, P + .25), 'stone', 0xc2bba9, 1.3); H.cube((-1.6, -1.6, P + .2), (1.6, -.0, P + .75), 'stone', 0xb3ac9a)
    for x in (-X + .25, -1.75, 1.75, X - .25):
        H.cube((x - .3, 0, P - .62), (x + .3, .42, P - .02), 'stone', 0xaaa392)
        H.cube((x - .2, .42, P - .52), (x + .2, E - .5, P - .12), 'wood', DARK)
        for F, L in sides(x - .2, x + .2, P - .52, P - .12): motif(H, F, .03, L - .03, .75, 2.5, .006, .34); H.bar(F, -.02, L + .02, .62, .74, 0, .035, 'wood', TIM); H.bar(F, -.02, L + .02, 2.52, 2.64, 0, .035, 'wood', TIM)
    F = flat(-X - .05, P - .1, X + .05, P - .1)[0]; L = 2 * X + .1
    H.bar(F, 0, L, E - .52, E - .2, -.44, .02, 'wood', DARK); motif(H, F, .05, L - .05, E - .51, E - .21, .026, .3)
    for s in (1, -1): H.cube((s * (X - .05) - .12, E - .52, Z1), (s * (X - .05) + .12, E - .22, P - .3), 'wood', DARK)
    # 門廊上的山牆：木板，中間一個大菱形
    f = lambda u, v, w: F(u + .05, v, w); y0 = E - .2; H.plane(lambda u, v, w=0: f(u, v, w - .2), [(.1, y0), (2 * X - .1, y0), (X, peak - .22)], 'planks', 0xd8b48c)
    for k, (r, co) in enumerate(((.98, DARK), (.84, 0xe8dfc8), (.7, RED), (.5, 0x241d19), (.34, 0xe8dfc8), (.18, RED))):
        m = E + 1.02; q = lambda s: [(X - s * 1.25, m), (X, m - s), (X + s * 1.25, m), (X, m + s)]; H.plane(lambda u, v, w=0, k=k: f(u, v, w - .13 + k * .018), q(r), 'wood', co)
        for a, b in zip(q(r), q(r)[1:] + q(r)[:1]): H.face([f(*a, -.2), f(*b, -.2), f(*b, -.13 + k * .018), f(*a, -.13 + k * .018)], 'wood', np.array(f((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0)) - np.array(f(X, m, 0)), co)
    # 封簷板也是菱形紋
    for s in (1, -1):
        n = 20; L0 = X + .85
        for i in range(n):
            a, b = L0 * i / n, L0 * (i + 1) / n; g = lambda u, v: (s * (L0 - u), E - .85 * t + u * t + v, P + .765); H.face([g(a, -.2), g(b, -.2), g(b, .04), g(a, .04)], 'motif', (0, 0, 1), WHITE, [(0, 0), (1, 0), (1, 1), (0, 1)])
    # 招牌、門燈、紅色警示燈
    board(H, F, L / 2 - 1.55, L / 2 + 1.55, 2.2, 2.68, .1, 0); board(H, W[0][0], 1.02, 3.18, .28, .62, .15, 2); board(H, W[0][0], 7.42, 9.58, .28, .62, .15, 1)
    for u in (4., 6.6): lantern(H, W[0][0], u, 2.2)
    H.rod(F(L - .25, 1.84, .2), F(L - .25, 1.9, .2), .12, 'steel', 0x8b8f92, 14); H.rod(F(L - .25, 1.9, .2), F(L - .25, 2.14, .2), .1, 'glow', 0xff3018, 14, .085)
    H.bar(F, L - .28, L - .22, 1.78, 1.84, -.02, .24, 'steel', 0x55595c)
    # 旗桿與花台
    H.cube((-7.4, -1, 9.3), (-6.2, .32, 10.5), 'stone', 0xb9b3a4); H.rod((-6.8, .3, 9.9), (-6.8, 8.2, 9.9), .055, 'steel', 0xd6dadc, 12, .035); H.rod((-6.8, 8.2, 9.9), (-6.8, 8.32, 9.9), .07, 'steel', 0xc9a84a, 10)
    for s in (1, -1):
        g = lambda u, v: (-6.74 + u, 7.95 - v + math.sin(u * 2.1) * -.05, 9.9 + .11 * math.sin(u * 4.2) * u + s * .004)
        for i in range(10):
            a, b = i * .15, (i + 1) * .15
            for v0, v1, co in ((0, .5, 0x12307c if a < .74 else 0xc0201c), (.5, 1., 0xc0201c)): H.face([g(a, v0), g(b, v0), g(b, v1), g(a, v1)], 'grass', (0, 0, s), co)
        H.face([tuple(np.array(g(.375 + math.cos(a) * .13 * (1 + .55 * (i % 2)), .25 + math.sin(a) * .13 * (1 + .55 * (i % 2)))) + (0, 0, s * .012)) for i, a in enumerate(np.linspace(0, 2 * math.pi, 25)[:-1])], 'grass', (0, 0, s), 0xf4f4f0)
    for i, x in enumerate((-4.4, -3.3, 3.3, 4.4)): bush(H, x, -.05, P + .85, .42, 200, 60 + i, .15)
    # 屋側的水桶與水龍頭、打氣機
    H.rod((X + .55, -.3, 2.2), (X + .55, 1.1, 2.2), .42, 'steel', 0x9fb0b8, 18); H.cube((X + .25, -.3, 3.5), (X + .85, .7, 4.3), 'steel', RED); H.rod((X + .55, .7, 3.9), (X + .55, .95, 3.9), .12, 'steel', 0x2a2c2e, 12)
    return H, aged(1.0, .6, .6)

def gate():
    H = House(); CON = 0xd2cfc6; T, Y = .3, 4.95; A = 2.55
    # 柱子：下大上小，柱腳一圈緣石
    C = lambda y, r: [(-r, y, r), (r, y, r), (r, y, -r), (-r, y, -r)]
    def loft(a, b, m=CON):
        for i in range(4): j = (i + 1) % 4; H.face([a[i], a[j], b[j], b[i]], 'concrete', np.array(a[i]) * (1, 0, 1) + np.array(a[j]) * (1, 0, 1), m)
    ys = [0, 1.2, 2.5, 3.85]; rs = [.27, .262, .252, .24]
    for (a, p), (b, q) in zip(zip(ys, rs), zip(ys[1:], rs[1:])): loft(C(a - (.4 if a == 0 else 0), p), C(b, q))
    H.cube((-.42, -.3, -.8), (.42, .2, .8), 'concrete', 0xc4c0b4, .7)
    # 倒錐形的傘：四個斜面由柱頂往外升到邊緣
    n = 1 if houses.FAR else 5; prof = [.24 + (A - .24) * i / n for i in range(n + 1)]; lift = lambda r: 3.85 + (Y - T - 3.85) * ((r - .24) / (A - .24)) ** .8
    for a, b in zip(prof, prof[1:]):
        for i in range(4):
            p, q = C(lift(a), a), C(lift(b), b); j = (i + 1) % 4; m = 1 if houses.FAR else max(1, round(b * 2 / .9)); I = lambda u, v, s: np.array(u) + (np.array(v) - np.array(u)) * s
            for k in range(m): H.face([I(p[i], p[j], k / m), I(p[i], p[j], (k + 1) / m), I(q[i], q[j], (k + 1) / m), I(q[i], q[j], k / m)], 'concrete', (0, -1, 0), CON)
    for i, (F, L) in enumerate(sides(-A, A, -A, A)):
        for a in range(6): H.face([F(L * a / 6, Y - T), F(L * (a + 1) / 6, Y - T), F(L * (a + 1) / 6, Y), F(L * a / 6, Y)], 'concrete', np.array(F(0, 0, 1)) - np.array(F(0, 0, 0)), 0xb9b6ab)
    H.face(C(Y, A), 'concrete', (0, 1, 0), 0x9a978c)
    # 保護層剝落、露出生鏽的鋼筋
    if not houses.FAR:
        r = np.random.default_rng(8)
        for k in range(9):
            s = r.uniform(.9, 2.2); x0 = r.uniform(-.7, .3) * s; L = r.uniform(.4, 1.1); d = .004; H.face([(x0, lift(s) - d, s), (x0 + L, lift(s) - d, s), (x0 + L, lift(s + .035) - d, s + .035), (x0, lift(s + .035) - d, s + .035)], 'concrete', (0, -1, .1), 0x7a4426)
            if k % 2: H.face([(s, lift(s) - d, x0), (s, lift(s) - d, x0 + L), (s + .035, lift(s + .035) - d, x0 + L), (s + .035, lift(s + .035) - d, x0)], 'concrete', (.1, -1, 0), 0x7a4426)
    # 柱腳前後的警示板：紅底白條
    for s in (1, -1):
        F = (lambda u, v, w=0, s=s: (s * u, v, s * (.82 + w))); H.bar(F, -.3, .3, .32, .92, 0, .04, 'steel', RED); H.bar(F, -.22, .22, .58, .66, .04, .047, 'steel', 0xf2f0e8)
        for x in (-.2, .2): H.bar(F, x - .02, x + .02, .15, .34, 0, .03, 'steel', 0x55595c)
    # 兩側的拒馬：紅色的格狀鐵架，平常收在路邊
    def barrier(x, z, L=2.6):
        F = lambda u, v, w=0: (x + w, v, z + u)
        for v in (.2, .62, 1.08): H.bar(F, 0, L, v, v + .07, -.03, .03, 'steel', RED)
        for u in np.linspace(0, L - .06, 7): H.bar(F, u, u + .06, .0, 1.15, -.03, .03, 'steel', RED)
        for u in np.linspace(.2, L - .5, 4): H.bar(F, u, u + .3, .7, .78, .031, .036, 'steel', 0xf2f0e8); H.bar(F, u, u + .3, .7, .78, -.036, -.031, 'steel', 0xf2f0e8)
        for u in (.1, L - .16): H.bar(F, u, u + .06, 0, .06, -.32, .32, 'steel', 0x8a2a1c)
    barrier(-4.72, -2.85); barrier(-4.72, .05); barrier(4.72, -2.85); barrier(4.72, .05)
    # 公告牌（面向上山的車）與球形路燈
    F = lambda u, v, w=0: (6.1 + u, v, -2.6 + w)
    for u in (.12, 1.72): H.rod(F(u, -1.8), F(u, 3.1), .045, 'steel', 0xb8bdc0, 10)
    H.bar(F, 0, 1.84, 1.3, 3.1, .05, .09, 'steel', 0xf1f0ea)
    for k, (a, b) in ((3, (2.62, 3.0)), (4, (1.9, 2.4))): H.face([F(.06, a, .094), F(1.78, a, .094), F(1.78, b, .094), F(.06, b, .094)], 'signs', (0, 0, 1), WHITE, [(.004, 1 - (k + 1) / 5 + .006), (.996, 1 - (k + 1) / 5 + .006), (.996, 1 - k / 5 - .006), (.004, 1 - k / 5 - .006)])
    for v in (1.74, 1.62, 1.5): H.bar(F, .2, 1.64, v, v + .03, .09, .092, 'steel', 0x8b8f92)
    L = (8.2, 1.2); H.rod((L[0], -2.5, L[1]), (L[0], 3.9, L[1]), .055, 'steel', 0x6f7578, 12, .04); H.rod((L[0], 0, L[1]), (L[0], .3, L[1]), .1, 'steel', 0x6f7578, 12)
    H.grid(lambda i, j: (L[0] - .2 * math.sin(j * math.pi) * math.cos(i * 2 * math.pi), 4.08 - .2 * math.cos(j * math.pi), L[1] + .2 * math.sin(j * math.pi) * math.sin(i * 2 * math.pi)), 6 if houses.FAR else 16, 4 if houses.FAR else 10, 'glow', 0xfffaf0)
    return H, aged(1.4, .75, .9)

made = {}
for name, fn in (('police', police), ('gate', gate)):
    for part in ('', '_mid', '_far') if name in ONLY else ():
        houses.MID, houses.FAR = part == '_mid', part == '_far'; H, age = fn(); k = name + part; made[k] = H.build(k, age); print(k, K.tris([made[k]]), flush=True)
if opt('--out'): export(opt('--out'))
if opt('--shots'):
    sc = studio((1000, 720)); g = Mesh(); g.add([(-60, -.02, 60), (60, -.02, 60), (60, -.02, -60), (-60, -.02, -60)], [[0, 1, 2, 3]], 'grass', 0x8f918e); g.build('floor', False)
    V = {'police': {'front': ((-11, 2.6, 21), (0, 2.6, 2), 50), 'side': ((18, 5, 14), (0, 2, 0), 48), 'near': ((2.5, 1.7, 13.5), (-.8, 2.4, 7), 60)}, 'gate': {'front': ((-3.5, 1.7, 13), (.6, 2.4, 0), 55), 'under': ((2.4, 1.5, 4.5), (0, 3.6, 0), 60)}}
    for name in made if opt('--far') else [k for k in made if '_' not in k]:
        for o in bpy.data.objects: o.hide_render = o.type == 'MESH' and o.name not in (name, 'floor')
        for k, v in V[name.split('_')[0]].items(): shoot(sc, *v, os.path.join(opt('--shots'), f'{name}-{k}.png'))
