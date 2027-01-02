"""
蓋房子的共用零件：貼圖（石、木、灰泥、瓦…）、牆、屋頂、門窗、欄杆、植物、風化。
清境的民宿（qingjing.py）與翠峰派出所（cuifeng.py）都用它。座標：y 向上、+Z 是正面、公尺。
"""
import math, os, sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageDraw
import kit as K
from scene import *
from scene import rng, MATS, SCALE

# ───────── 貼圖 ─────────
def bricks(S, rows, wide, gap, jitter=0.):
    """一皮一皮的磚石：回傳（離縫多遠 0～1、每塊的亂數）。rows＝每皮高度的範圍（像素）"""
    E, T = np.zeros((S, S)), np.zeros((S, S)); y = 0
    while y < S:
        h = int(rng.integers(rows[0], rows[1] + 1)); h = S - y if S - y - h < rows[0] else h; x = int(rng.integers(0, S)); end = x + S
        while x < end:
            w = int(rng.integers(wide[0], wide[1] + 1)); w = end - x if end - x - w < wide[0] else w; ix = np.arange(x, x + w) % S
            e = np.minimum(np.minimum(np.arange(w), w - 1 - np.arange(w))[None], np.minimum(np.arange(h), h - 1 - np.arange(h))[:, None])
            g = np.ix_(np.arange(y, y + h), ix); E[g] = np.clip((e - gap) / 4, 0, 1); T[g] = rng.random(); x += w
        y += h
    if jitter:
        dx, dy = [((noise(S, S, 14, 5) - .5) * jitter).astype(int) for _ in range(2)]; yy, xx = np.mgrid[0:S, 0:S]; q = ((yy + dy) % S, (xx + dx) % S); E, T = E[q], T[q]
    return E, T

def textures():
    S = 512; pick = lambda T, cols: np.array([rgb(h) for h in cols])[np.minimum(len(cols) - 1, (T * len(cols)).astype(int))]
    grey = lambda a: np.repeat(a[..., None], 3, -1)
    # 砂岩：蜂蜜色、粗面、灰縫
    E, T = bricks(S, (26, 58), (44, 130), 1, 7); n = noise(S, S, 9, 3); big = noise(S, S, 60, 20)
    c = pick(T, (0xb29a72, 0xa48d68, 0xbfa880, 0x9b8a6c, 0xb0a084, 0xa89070, 0x8f8268)) * (.78 + .36 * n)[..., None]; c = lay(c, rgb(0x6f6a5c), np.clip((big - .6) * 2, 0, .5)); c = lay(c, rgb(0xa39c8a) * .9, 1 - E)
    material('stone', c, .93, E * 7 + n * 7 * E, .7, 2.4)
    # 石板瓦、木瓦、樑柱：顏色在頂點上
    n = noise(S, S, 20, 5); f = noise(S, S, 2, 1); material('slate', grey(.72 + .2 * n + .16 * (f - .5)), .72, n * 5 + f * 2, .8, .8)
    # 木料：順著 u 的木紋
    def grain(a, b): return unit(np.fft.irfft2(np.fft.rfft2(rng.standard_normal((S, S))) * np.exp(-2 * (math.pi * a * np.fft.fftfreq(S)[:, None]) ** 2 - 2 * (math.pi * b * np.fft.rfftfreq(S)[None]) ** 2), s=(S, S)))
    g = grain(1.2, 70); c = grey(.70 + .5 * (g - .4)) * (.92 + .16 * noise(S, S, 60, 20))[..., None]; material('wood', c, .82, g * 6, .8, 1.)
    # 橫向木板牆：每 16 cm 一片，年久泛灰
    g = grain(1.1, 60); yy = np.mgrid[0:S, 0:S][0]; P = 64; row = yy // P; j = np.minimum(yy % P, P - 1 - yy % P); tone = np.array([.86, 1., .93, 1.06, .9, 1.02, .95, 1.])[row % 8]
    c = pick(np.zeros((S, S)), (0x8a5a34,)) * ((.72 + .5 * g) * tone)[..., None]; c = lay(c, rgb(0x6d655a), np.clip((noise(S, S, 50, 12) - .55) * 2, 0, .45)); c = lay(c, rgb(0x2c1d12), (j < 3) * .8)
    material('planks', c, .8, np.clip(j / 5, 0, 1) * 9 + g * 4, .8, 1.3)
    # 白灰泥：鏝刀痕
    n = noise(S, S, 40, 16, 7); f = noise(S, S, 2, 1); material('stucco', grey(.86 + .12 * n + .05 * (f - .5)), .9, n * 9 + f * 1.5, .7, 2.)
    # 陶瓦
    n = noise(S, S, 30, 9); f = noise(S, S, 3, 1); c = grey(.74 + .28 * n + .14 * (f - .5)); c = lay(c, rgb(0xcfc2a8), np.clip((noise(S, S, 9, 3) - .74) * 5, 0, .5)); material('clay', c, .84, f * 3 + n * 3, .7, .9)
    # 二丁掛：6 × 22.7 cm 的長磚
    yy, xx = np.mgrid[0:S, 0:S]; h, w = 32, 128; r = yy // h; xo = xx + (r % 2) * w // 2; e = np.minimum(np.minimum(yy % h, h - 1 - yy % h), np.minimum(xo % w, w - 1 - xo % w)); idx = rng.random((S // h, S // w)); T = idx[r, (xo // w) % (S // w)]
    c = pick(T, (0x966850, 0x91624b, 0x9b6c54, 0x946650, 0x8d604a)) * (.9 + .16 * noise(S, S, 5, 2))[..., None]; c = lay(c, rgb(0xb5aea2), (e < 2.2) * 1.); c = lay(c, rgb(0x55493f), np.clip((noise(S, S, 60, 18) - .6) * 2, 0, .4))
    material('tile', c, .45, np.clip(e / 3, 0, 1) * 5, .8, .96)
    # 抹面水泥：水痕、修補
    n, f = noise(S, S, 50, 14), noise(S, S, 2, .8); c = np.ones((S, S, 3)) * rgb(0xb4b0a6) * (.78 + .3 * n + .09 * (f - .5))[..., None]; c = lay(c, rgb(0x7c786f), np.clip((noise(S, S, 30, 9) - .62) * 2.4, 0, .5)); c = c * .5 + c.mean((0, 1)) * .5; material('concrete', c, .88, f * 1.5 + n * 4, 1, 3.)
    material('steel', grey(.86 + .14 * noise(S // 2, S // 2, 24, 5)), .45, None, 1, .6, .35)
    material('grass', grey(.7 + .4 * noise(S // 2, S // 2, 6, 2)), .95, None, 1, .5)
    material('wool', grey(.8 + .2 * noise(S // 2, S // 2, 3, 1)), .98, None, 1, None)
    # 窗：深色玻璃、兩側拉開的窗簾、室內的燈。夜裡用同一張圖發光
    H, W = 384, 256; yy, xx = np.mgrid[0:H, 0:W]; u, v = xx / W, 1 - yy / H
    c = np.ones((H, W, 3)) * rgb(0x26313a) * (.55 + .8 * v)[..., None]; c = lay(c, rgb(0x6f5a3c), np.exp(-((u - .55) ** 2 / .05 + (v - .62) ** 2 / .03)) * .7); c = lay(c, rgb(0x3b3026), (v < .18) * .6)
    edge = .17 + .08 * np.abs(v - .42) + .015 * np.sin(v * 9); cur = (u < edge) | (u > 1 - edge); fold = .72 + .28 * np.sin(u * 150 + np.sin(v * 4)); c = np.where(cur[..., None], rgb(0xd8cdb6) * fold[..., None] * (.55 + .4 * v)[..., None], c)
    c = lay(c, rgb(0x93a8b8), np.clip((np.sin((u * .8 + v) * 5 + .6) - .55) * .9, 0, .28)); material('glass', c, .12, None, 1, None)
    material('pane', np.ones((8, 8, 3)) * rgb(0x9db4b8), .05, None, 1, 1.)
    material('glow', np.ones((8, 8, 3)) * rgb(0xffe0a8), .6, None, 1, 1.)
    material('room', grey(.86 + .1 * noise(64, 64, 9, 3)), .85, None, 1, 2.)      # 玻璃屋的室內：夜裡打燈
    material('leaf', grey(.62 + .5 * noise(128, 128, 9, 3)), .85, None, 1, .5)

# ───────── 房子的零件 ─────────
WHITE = 0xffffff
ROWS = 5             # 招牌貼圖有幾列
MID = FAR = False    # MID：中等距離，瓦片與葉子大一些；FAR：遠看的簡化版，屋瓦、窗格、欄杆只剩大塊
def clip(poly, a, b, c):
    """留下 a·u + b·v ≤ c 的部分"""
    out = []
    for i, p in enumerate(poly):
        q = poly[(i + 1) % len(poly)]; dp, dq = a * p[0] + b * p[1] - c, a * q[0] + b * q[1] - c
        if dp <= 1e-9: out.append(p)
        if (dp < -1e-9 and dq > 1e-9) or (dp > 1e-9 and dq < -1e-9): t = dp / (dp - dq); out.append((p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t))
    return out
def cuts(lo, hi, marks, step):
    """lo～hi 切成不超過 step 的小段，經過 marks"""
    m = sorted({round(x, 4) for x in [lo, hi, *marks] if lo - 1e-6 <= x <= hi + 1e-6}); out = []
    for a, b in zip(m, m[1:]):
        n = max(1, math.ceil((b - a) / step - 1e-6)); out += [a + (b - a) * k / n for k in range(n)]
    return out + [m[-1]]

class House(Mesh):
    def face(self, pts, mat, out, color=WHITE, uv=None):
        p = [np.array(q, float) for q in pts]; n = sum((np.cross(p[i] - p[0], p[i + 1] - p[0]) for i in range(1, len(p) - 1)), np.zeros(3))
        if np.linalg.norm(n) < 1e-7: return
        idx = list(range(len(p))); flip = n @ np.array(out, float) < 0
        self.add(p, [idx[::-1] if flip else idx], mat, color, [uv[::-1] if flip else uv] if uv else None)
    def bar(self, F, u0, u1, v0, v1, w0, w1, mat, color=WHITE, seg=3.):
        """沿著牆面座標的長方體（w 是離牆面多遠）；長的切成幾段"""
        C = lambda u, v, w: np.array(F(u, v, w)); o = C((u0 + u1) / 2, (v0 + v1) / 2, (w0 + w1) / 2)
        U, V = cuts(u0, u1, [], seg), cuts(v0, v1, [], seg)
        for w, s in ((w1, 1), (w0, -1)):
            for a, b in zip(U, U[1:]):
                for c, d in zip(V, V[1:]): self.face([C(a, c, w), C(b, c, w), C(b, d, w), C(a, d, w)], mat, C(a, c, w1) - C(a, c, w0) if s > 0 else C(a, c, w0) - C(a, c, w1), color)
        for u, s in ((u0, -1), (u1, 1)):
            for c, d in zip(V, V[1:]): self.face([C(u, c, w0), C(u, c, w1), C(u, d, w1), C(u, d, w0)], mat, (C(u1, v0, w0) - C(u0, v0, w0)) * s, color)
        for v, s in ((v0, -1), (v1, 1)):
            for a, b in zip(U, U[1:]): self.face([C(a, v, w0), C(a, v, w1), C(b, v, w1), C(b, v, w0)], mat, (C(u0, v1, w0) - C(u0, v0, w0)) * s, color)
    def cube(self, lo, hi, mat, color=WHITE, seg=2.):
        self.bar(lambda u, v, w: (u, v, w), lo[0], hi[0], lo[1], hi[1], lo[2], hi[2], mat, color, seg)
    def rod(self, a, b, r, mat, color=WHITE, n=8, r2=None, cap=True):
        if FAR:
            if max(r, r2 or 0) < .025: return
            n = min(n, 6) if r < .5 else min(n, 12)
        a, b = np.array(a, float), np.array(b, float); d = b - a; d /= np.linalg.norm(d); s = np.cross(d, [0, 0, 1] if abs(d[2]) < .9 else [1, 0, 0]); s /= np.linalg.norm(s); t = np.cross(d, s); r2 = r if r2 is None else r2
        R = [[c + (s * math.cos(k / n * 2 * math.pi) + t * math.sin(k / n * 2 * math.pi)) * q for k in range(n)] for c, q in ((a, r), (b, r2))]
        for k in range(n): j = (k + 1) % n; self.face([R[0][k], R[0][j], R[1][j], R[1][k]], mat, R[0][k] + R[0][j] - 2 * a + 1e-6, color)
        if cap:
            self.face(R[0], mat, -d, color)
            if r2 > .002: self.face(R[1], mat, d, color)
    def wall(self, F, L, y0, y1, holes, mat, color=WHITE, top=None, depth=.16, step=.8):
        """一面牆：挖掉開口、補上開口的側面。top(u)＝山牆的高度（在 peak 折一次）"""
        peak = top[1] if top else L / 2; U = cuts(0, L, [x for h in holes for x in h[:2]] + [peak], step); V = cuts(y0, max(y1, top[2] if top else y1), [x for h in holes for x in h[2:4]] + [y1], step)
        for a, b in zip(U, U[1:]):
            for c, d in zip(V, V[1:]):
                m, n = (a + b) / 2, (c + d) / 2
                if any(h[0] < m < h[1] and h[2] < n < h[3] for h in holes): continue
                q = [(a, c), (b, c), (b, d), (a, d)]
                if top and d > y1:
                    k = (top[2] - y1) / peak if m < peak else -(top[2] - y1) / (L - peak); q = clip(q, -k, 1, y1 if m < peak else top[2] - k * peak)
                    if len(q) < 3: continue
                o = np.array(F(m, n, 1)) - np.array(F(m, n, 0)); self.face([F(*p, 0) for p in q], mat, o, color)
        for h in holes:
            a, b, c, d = h[:4]; f = lambda u, v, w: np.array(F(u, v, w)); um, vm = (a + b) / 2, (c + d) / 2; C = f(um, vm, 0); dd = h[5].get('depth', depth) if len(h) > 5 else depth
            for p, q in (((a, c), (a, d)), ((b, c), (b, d)), ((a, c), (b, c)), ((a, d), (b, d))):
                m = f((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 0); self.face([f(*p, 0), f(*q, 0), f(*q, -dd), f(*p, -dd)], mat, C - m, color)
            if h[4]: h[4](self, F, a, b, c, d, **{k: v for k, v in (h[5] if len(h) > 5 else {}).items() if k != 'depth'})
    def plane(self, F, pts, mat, color=WHITE): self.face([F(*p) for p in pts], mat, np.array(F(0, 0, 1)) - np.array(F(0, 0, 0)), color)

    def roof(self, O, eu, ev, poly, kind, w, h, mat, cols, seed=1, under='wood', uc=0x8a7b66, thick=.16):
        """斜屋頂的一面：O 原點、eu 沿屋簷、ev 往屋脊（單位向量），poly 是 (u, v) 的凸多邊形。
        kind：flat 平板瓦（交錯）、barrel 西班牙瓦、sheet 浪板"""
        O, eu, ev = (np.array(x, float) for x in (O, eu, ev)); n = np.cross(eu, ev); n = n if n[1] > 0 else -n; n /= np.linalg.norm(n); r = np.random.default_rng(seed)
        us, vs = [p[0] for p in poly], [p[1] for p in poly]; inside = poly if sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(poly, poly[1:] + poly[:1])) > 0 else poly[::-1]
        def cut(q):
            for a, b in zip(inside, inside[1:] + inside[:1]):
                nx, ny = b[1] - a[1], a[0] - b[0]; q = clip(q, nx, ny, nx * a[0] + ny * a[1])
                if len(q) < 3: return None
            return q
        if FAR: w, h, kind = w * (5 if kind == 'flat' else 4), h * 4, 'flat'
        elif MID: w, h = w * 1.5, h * 1.6
        prof = {'flat': [(0, .0), (1, .0)], 'barrel': [(0, 0), (.1, .055), (.27, .085), (.44, .055), (.54, 0), (1, .0)], 'sheet': [(0, 0), (.2, .0), (.35, .03), (.65, .03), (.8, 0), (1, 0)]}[kind]
        lift = {'flat': .035, 'barrel': .03, 'sheet': 0}[kind]; rows = math.ceil((max(vs) - min(vs)) / h); base = [np.array(rgb(c)) ** 2.2 for c in cols]
        for j in range(rows):
            v0 = min(vs) + j * h; off = (j % 2) * w / 2 if kind == 'flat' else 0
            for i in range(-1, math.ceil((max(us) - min(us)) / w) + 1):
                u0 = min(us) + i * w + off; col = base[r.integers(len(base))] * r.uniform(.8, 1.12); tip = r.uniform(.7, 1.3) if kind == 'flat' else 1; gap = .006 if kind == 'flat' else 0
                for (a, ha), (b, hb) in zip(prof, prof[1:]):
                    ua, ub = u0 + a * w + gap, u0 + b * w - gap; q = cut([(ua, v0), (ub, v0), (ub, v0 + h), (ua, v0 + h)])
                    if not q: continue
                    if FAR: self.face([O + eu * u + ev * v + n * .05 for u, v in q], mat, n, [tuple(col)] * len(q)); continue
                    H = lambda u, v: ha + (hb - ha) * (u - ua) / (ub - ua) + lift * tip * (1 - (v - v0) / h)
                    self.face([O + eu * u + ev * v + n * (H(u, v) + .004) for u, v in q], mat, n, [tuple(col)] * len(q))
                    low = [p for p in q if abs(p[1] - v0) < 1e-6]
                    if len(low) == 2 and (lift or j == 0):
                        (p0, _), (p1, _) = low; t = lambda u: O + eu * u + ev * v0; d = .006 if j else -.05
                        self.face([t(p0) + n * (H(p0, v0) + .004), t(p1) + n * (H(p1, v0) + .004), t(p1) + n * (min(ha, hb) * (kind != 'flat') + d - .01), t(p0) + n * (min(ha, hb) * (kind != 'flat') + d - .01)], mat, -ev, [tuple(col * .6)] * 4)
        # 屋面底下的板與封簷板
        D = lambda p, k: O + eu * p[0] + ev * p[1] - n * k; self.face([D(p, thick) for p in inside], under, -n, uc); m = np.mean(inside, 0)
        for a, b in zip(inside, inside[1:] + inside[:1]): self.face([D(a, -.002), D(b, -.002), D(b, thick), D(a, thick)], under, D(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), 0) - D(m, 0), uc)
    def gable(self, x0, x1, z0, z1, y, pitch, ox, oz, kind, w, h, mat, cols, along='x', ridge=None, **k):
        """人字屋頂，屋脊沿 along。ox、oz 是外挑。回傳屋脊高度"""
        if along == 'x': half, c, L0, L1 = (z1 - z0) / 2, (z0 + z1) / 2, x0 - ox, x1 + ox; over = oz; P = lambda a, y, b: (a, y, c + b)
        else: half, c, L0, L1 = (x1 - x0) / 2, (x0 + x1) / 2, z0 - oz, z1 + oz; over = ox; P = lambda a, y, b: (c + b, y, a)
        t = math.tan(pitch); sl = (half + over) / math.cos(pitch); yr = y + half * t
        for s in (1, -1):
            O = P(L0, y - over * t, s * (half + over)); eu = np.array(P(1, 0, 0)) - P(0, 0, 0); ev = np.array(P(0, math.sin(pitch), -s * math.cos(pitch))) - P(0, 0, 0)
            self.roof(O, eu, ev, [(0, 0), (L1 - L0, 0), (L1 - L0, sl), (0, sl)], kind, w, h, mat, cols, seed=7 + s, **k)
        if ridge:
            for a, b in zip(*(lambda q: (q, q[1:]))(cuts(L0, L1, [], .45))): self.rod(P(a + .005, yr + .03, 0), P(b + .02, yr + .03, 0), .1, mat, ridge, 8)
        return yr

def flat(ax, az, bx, bz):
    """a 到 b 的牆面座標：u 沿牆、v 高度、w 朝外（由 a 看向 b 的左邊，從上往下看）"""
    L = math.hypot(bx - ax, bz - az); d = ((bx - ax) / L, (bz - az) / L); return (lambda u, v, w=0: (ax + d[0] * u - d[1] * w, v, az + d[1] * u + d[0] * w)), L
def sides(x0, x1, z0, z1):
    """四面牆：前、右、後、左"""
    return [flat(*q) for q in ((x0, z1, x1, z1), (x1, z1, x1, z0), (x1, z0, x0, z0), (x0, z0, x0, z1))]

def glazing(H, F, a, b, c, d, w, nx, ny, mat, col, t=.05, glass=True):
    """窗框、分格與玻璃"""
    if glass: H.face([F(a, c, w), F(b, c, w), F(b, d, w), F(a, d, w)], 'glass', np.array(F(a, c, 1)) - np.array(F(a, c, 0)), WHITE, [(0, 0), (1, 0), (1, 1), (0, 1)])
    if FAR:
        for u0, u1, v0, v1 in ((a, a + t, c, d), (b - t, b, c, d), ((a + b - t) / 2, (a + b + t) / 2, c, d)): H.plane(lambda u, v, q=0: F(u, v, w + .01 + q), [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], mat, col)
        return
    for u0, u1, v0, v1 in ((a, a + t, c, d), (b - t, b, c, d), (a + t, b - t, c, c + t), (a + t, b - t, d - t, d)): H.bar(F, u0, u1, v0, v1, w, w + .05, mat, col)
    for i in range(1, nx): u = a + (b - a) * i / nx; H.bar(F, u - t * .35, u + t * .35, c + t, d - t, w, w + .035, mat, col)
    for i in range(1, ny): v = c + (d - c) * i / ny; H.bar(F, a + t, b - t, v - t * .3, v + t * .3, w, w + .03, mat, col)
def window(H, F, a, b, c, d, nx=2, ny=3, frame='wood', col=0xf0ece0, trim=None, shutter=None, box=False, sill=True, w=-.13):
    glazing(H, F, a, b, c, d, w, nx, ny, frame, col)
    if trim:
        m, tc, t = trim
        for u0, u1, v0, v1 in ((a - t, a, c, d), (b, b + t, c, d), (a - t * 1.3, b + t * 1.3, d, d + t * 1.1)): H.bar(F, u0, u1, v0, v1, -.02, .045, m, tc)
    if sill: m, tc, t = trim or (frame, col, .08); H.bar(F, a - t * 1.2, b + t * 1.2, c - .1, c, -.02, .11, m, tc)
    if shutter:
        s = (b - a) * .46
        for u0, u1 in ((a - s - .03, a - .03), (b + .03, b + s + .03)):
            if FAR or MID: H.bar(F, u0, u1, c, d, 0, .04, 'wood', shutter); continue
            for x0, x1, y0, y1 in ((u0, u0 + .06, c, d), (u1 - .06, u1, c, d), (u0 + .06, u1 - .06, c, c + .08), (u0 + .06, u1 - .06, d - .08, d), (u0 + .06, u1 - .06, (c + d) / 2 - .04, (c + d) / 2 + .04)): H.bar(F, x0, x1, y0, y1, .0, .05, 'wood', shutter)
            k = c + .1
            while k < d - .14: H.bar(F, u0 + .06, u1 - .06, k, k + .045, .008, .032, 'wood', shutter); k += .075
    if box: H.bar(F, a - .05, b + .05, c - .3, c - .1, .06, .3, 'wood', 0x6d4526); bloom(H, F, a, b, c - .1, .18, int((b - a) * 34))
def door(H, F, a, b, c, d, col=0x5a3a22, glass=True, w=-.12):
    if FAR: H.plane(lambda u, v, q=0: F(u, v, w + q), [(a, c), (b, c), (b, c + 1), (a, c + 1)], 'wood', col); return glazing(H, F, a, b, c + 1, d, w, 2, 1, 'wood', col)
    H.bar(F, a, b, c, d, w - .04, w, 'wood', col); t = .07; m = (a + b) / 2
    for u0, u1 in (((a, m), (m, b)) if b - a > 1.3 else ((a, b),)):
        for x0, x1, y0, y1 in ((u0, u0 + t, c, d), (u1 - t, u1, c, d), (u0 + t, u1 - t, d - t, d), (u0 + t, u1 - t, c, c + .14), (u0 + t, u1 - t, c + .9, c + 1.02)): H.bar(F, x0, x1, y0, y1, w, w + .03, 'wood', col)
        if glass: glazing(H, F, u0 + t, u1 - t, c + 1.02, d - t, w + .006, 2, 3, 'wood', col, .03)
        else: H.bar(F, u0 + t + .05, u1 - t - .05, c + 1.1, d - t - .05, w, w + .02, 'wood', col)
        H.bar(F, u1 - t + .01, u1 - t + .035, c + .98, c + 1.12, w + .03, w + .07, 'steel', 0xc9b27a)
LEAVES = (0x4d6a2c, 0x3f5a26, 0x5d7a34, 0x35501f); PETALS = (0xd2463c, 0xe06a8a, 0xf2e6e0, 0xe8a034)
def leaf(H, p, s, col, r):
    if FAR:
        if r.random() > .1: return
        s *= 2.6
    elif MID:
        if r.random() > .35: return
        s *= 1.6
    d = r.standard_normal(3); d /= np.linalg.norm(d); e = np.cross(d, r.standard_normal(3)); e /= np.linalg.norm(e); p = np.array(p); q = [p - d * s, p + e * s * .55, p + d * s, p - e * s * .55]; n = np.cross(d, e)
    H.face(q, 'leaf', n, col); H.face([x - n * .001 for x in q], 'leaf', -n, col)
def bloom(H, F, a, b, v, w, n, seed=3):
    r = np.random.default_rng(seed + int(a * 97 + v * 31))
    for i in range(n): u = r.uniform(a, b); leaf(H, F(u, v + abs(r.normal(0, .09)), w + r.normal(0, .07)), r.uniform(.035, .07), (PETALS if r.random() < .42 else LEAVES)[r.integers(4)], r)
def ivy(H, F, pts, n, seed=5):
    """爬牆的藤：pts 是 (u, v, 半徑) 的團塊"""
    r = np.random.default_rng(seed); W = np.array([p[2] ** 2 for p in pts]); W = W / W.sum()
    for i in range(n):
        u, v, q = pts[r.choice(len(pts), p=W)]; a, k = r.uniform(0, 6.28), math.sqrt(r.random()) * q; leaf(H, F(u + math.cos(a) * k, max(.03, v + math.sin(a) * k), r.uniform(.02, .12)), r.uniform(.05, .1), LEAVES[r.integers(4)], r)
def bush(H, x, y, z, r0, n, seed=1, flower=0.):
    r = np.random.default_rng(seed)
    for i in range(n): d = r.standard_normal(3); d /= np.linalg.norm(d); d[1] = abs(d[1]); leaf(H, (x + d[0] * r0, y + d[1] * r0 * .9, z + d[2] * r0), r.uniform(.06, .12), PETALS[r.integers(4)] if r.random() < flower else LEAVES[r.integers(4)], r)
    H.add([(x + math.cos(-a) * r0 * .86 * c, y + r0 * .78 * s, z + math.sin(-a) * r0 * .86 * c) for c, s in ((1, 0), (.8, .6), (0, 1)) for a in np.linspace(0, 2 * math.pi, 9)[:-1]], [[j * 8 + i, j * 8 + (i + 1) % 8, j * 8 + 8 + (i + 1) % 8, j * 8 + 8 + i] for j in range(2) for i in range(8)], 'leaf', 0x2b3d1a)
def board(H, F, a, b, c, d, w, k):
    """招牌的字：貼圖的第 k 列"""
    H.bar(F, a - .05, b + .05, c - .05, d + .05, w - .06, w - .004, 'wood', 0x4a3424)
    H.face([F(a, c, w), F(b, c, w), F(b, d, w), F(a, d, w)], 'signs', np.array(F(a, c, 1)) - np.array(F(a, c, 0)), WHITE, [(.004, 1 - (k + 1) / ROWS + .006), (.996, 1 - (k + 1) / ROWS + .006), (.996, 1 - k / ROWS - .006), (.004, 1 - k / ROWS - .006)])
def rail(H, F, a, b, y, kind, col, w=0., h=1.05):
    """陽台欄杆：carved 木屋的鏤空木板、bars 直立鐵條、baluster 花瓶欄杆、glass 玻璃"""
    if FAR:
        o = (np.array(F(0, 0, 1)) - np.array(F(0, 0, 0))); m = {'carved': 'wood', 'baluster': 'stucco', 'glass': 'pane'}.get(kind, 'steel')
        if kind in ('carved', 'glass'): [H.face([F(a, y + .1, w + s * .012), F(b, y + .1, w + s * .012), F(b, y + h, w + s * .012), F(a, y + h, w + s * .012)], m, o * s, col if kind == 'carved' else WHITE) for s in (1, -1)]
        else:
            n = max(1, round((b - a) / .5))
            for k in range(n + 1): u = a + (b - a) * k / n; H.bar(F, u - .03, u + .03, y, y + h, w - .03, w + .03, m, col)
        return H.bar(F, a, b, y + h - .08, y + h, w - .05, w + .05, m if m != 'pane' else 'steel', col)
    if kind == 'carved':
        H.bar(F, a, b, y + h - .09, y + h, w - .07, w + .07, 'wood', col); H.bar(F, a, b, y + .1, y + .19, w - .035, w + .035, 'wood', col); u = a + .02
        while u + .17 < b:       # 每片中間收腰，兩片之間就有一個菱形的洞
            for s, side in ((1, .034), (-1, .034)):
                pr = [(0, .12), (.0, .36), (.045, .5), (.0, .64), (0, h - .1)]; q = [(u + x, y + v) for x, v in pr] + [(u + .18 - x, y + v) for x, v in pr[::-1]]
                H.face([F(*p, w + s * .012) for p in q], 'wood', (np.array(F(0, 0, 1)) - np.array(F(0, 0, 0))) * s, col)
            u += .2
        for k in np.linspace(a, b, max(2, round((b - a) / 2.4) + 1)): H.bar(F, k - .06, k + .06, y, y + h + .06, w - .06, w + .06, 'wood', col)
    elif kind == 'bars':
        H.bar(F, a, b, y + h - .05, y + h, w - .03, w + .03, 'steel', col); H.bar(F, a, b, y + .08, y + .12, w - .015, w + .015, 'steel', col); n = max(2, round((b - a) / .13))
        for k in range(n + 1): u = a + (b - a) * k / n; H.bar(F, u - .01, u + .01, y + (.0 if k % 12 == 0 else .1), y + h - .04, w - .01, w + .01, 'steel', col)
    elif kind == 'baluster':
        H.bar(F, a, b, y + h - .12, y + h, w - .13, w + .13, 'stucco', col); H.bar(F, a, b, y, y + .12, w - .11, w + .11, 'stucco', col); n = max(2, round((b - a) / .27)); pr = [(.055, .12), (.055, .2), (.035, .26), (.085, .42), (.075, .52), (.035, .74), (.055, .8), (.055, h - .12)]
        for k in range(n):
            u = a + (b - a) * (k + .5) / n; p = F(u, y, w)
            H.grid(lambda i, j: (p[0] + math.cos(-i * 2 * math.pi) * pr[round(j * 7)][0], y + pr[round(j * 7)][1], p[2] + math.sin(-i * 2 * math.pi) * pr[round(j * 7)][0]), 8, 7, 'stucco', col)
        for k in np.linspace(a, b, max(2, round((b - a) / 3) + 1)): H.bar(F, k - .15, k + .15, y, y + h + .08, w - .15, w + .15, 'stucco', col)
    else:
        H.bar(F, a, b, y + h - .03, y + h, w - .025, w + .025, 'steel', col); n = max(1, round((b - a) / 1.5))
        for k in range(n):
            u0, u1 = a + (b - a) * k / n + .03, a + (b - a) * (k + 1) / n - .03
            for s in (1, -1): H.face([F(u0, y + .06, w + s * .006), F(u1, y + .06, w + s * .006), F(u1, y + h - .03, w + s * .006), F(u0, y + h - .03, w + s * .006)], 'pane', (np.array(F(0, 0, 1)) - np.array(F(0, 0, 0))) * s)
        for k in range(n + 1): u = a + (b - a) * k / n; H.bar(F, u - .02, u + .02, y, y + h, w - .02, w + .02, 'steel', col)
def lantern(H, F, u, v, col=0x2a2724):
    H.bar(F, u - .02, u + .02, v + .1, v + .14, 0, .2, 'steel', col); H.bar(F, u - .07, u + .07, v - .16, v + .06, .12, .26, 'glow'); H.bar(F, u - .09, u + .09, v + .06, v + .1, .1, .28, 'steel', col); H.bar(F, u - .08, u + .08, v - .19, v - .16, .11, .27, 'steel', col)
def chimney(H, x, z, w, d, y0, y1, mat='stone', pots=2):
    H.cube((x - w / 2, y0, z - d / 2), (x + w / 2, y1, z + d / 2), mat, WHITE, .8)
    for k, (o, t) in enumerate(((.06, .12), (.12, .14), (.07, .1))): H.cube((x - w / 2 - o, y1 + .13 * k, z - d / 2 - o), (x + w / 2 + o, y1 + .13 * k + t, z + d / 2 + o), mat, 0xe8e2d4)
    for k in range(pots): u = x + (k - (pots - 1) / 2) * .42; H.rod((u, y1 + .35, z), (u, y1 + .85, z), .15, 'clay', 0xb06a44, 12, .12); H.rod((u, y1 + .851, z), (u, y1 + .86, z), .09, 'steel', 0x141210, 10)

def aged(reach, moss, streak):
    """房子的風化：牆腳與凹處的灰、北面與屋頂的青苔、窗台下的水痕"""
    def go(me, V, col, mesh):
        N = np.array([K.UNG(v.normal) for v in me.vertices]); bvh = BVHTree.FromPolygons([tuple(v) for v in V], [list(f) for f in mesh.f]); D = np.random.default_rng(5).standard_normal((14, 3)); D /= np.linalg.norm(D, axis=1)[:, None]
        mat = np.array([''] * len(V), dtype=object)
        for f, m in zip(mesh.f, mesh.m):
            for i in f: mat[i] = m
        ao = np.ones(len(V)); skip = np.isin(mat, ['leaf', 'pane', 'glow'])
        for i in np.flatnonzero(~skip):
            n = N[i]; p = Vector(V[i] + n * .012); hit = 0
            for d in D:
                d = d if d @ n > 0 else -d; h = bvh.ray_cast(p, Vector(d), reach)
                if h[0] is not None: hit += 1 - h[3] / reach
            ao[i] = 1 - hit / len(D)
        keep = np.isin(mat, ['glass', 'signs', 'leaf', 'pane', 'glow', 'room'])
        k = np.where(mat == 'glass', .6 + .4 * ao, .3 + .75 * ao); col = col * np.clip(k, 0, 1)[:, None]
        a, b = wave(V, 1.3, 1), wave(V, 7, 2); up = np.clip(N[:, 1], 0, 1); low = np.clip(1 - V[:, 1] / .9, 0, 1); roofy = np.isin(mat, ['slate', 'clay'])
        m = np.clip((up * .5 + low * .45 + .5 * b + .55 * a + .25 * (1 - ao) - 1.1) * 2, 0, 1) * moss * np.where(roofy, 1, .7) * ~keep; col = col * (1 - m[:, None]) + m[:, None] * np.array([.085, .10, .045])
        s = np.clip((wave(V * [1, .05, 1], 5, 3) * .6 + wave(V * [1, .1, 1], 19, 4) * .5 - .55) * 2.6, 0, 1) * (1 - np.abs(N[:, 1])) * streak * ~keep; return np.clip(col * (1 - s * .55)[:, None], 0, 1)
    return go
