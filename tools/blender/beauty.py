"""
臉部的細緻版：頭部有自己的高解析貼圖，妝容（眉毛、眼線、腮紅、唇色、髮際線）用「臉上的實際位置」畫上去，
再加上從頭皮長出來、沿著頭和肩膀垂下的長髮。原創的長相，不可照著真實的人做。
座標是 Blender 的：x 向左、-y 是臉的方向、z 向上，公尺。
"""
import math
import numpy as np
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from random import Random

mix = lambda a, b, t: a + (b - a) * t
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


class Face:
    """臉上的位置：眼睛、嘴、下巴在哪裡，之後畫妝與長頭髮都以它為準"""
    def __init__(self, body, rig):
        V = body.data.vertices; self.eye = {s: Vector(rig.data.bones['eye.' + s].head_local) for s in 'LR'}
        self.ez = self.eye['L'].z; self.ey = self.eye['L'].y; self.ex = abs(self.eye['L'].x); self.c = Vector((0, self.ey + .085, self.ez + .02))
        li = body.vertex_groups['lips'].index; L = [v.co for v in V if any(g.group == li and g.weight > .5 for g in v.groups)]
        self.lip = Vector((0, min(p.y for p in L), (min(p.z for p in L) + max(p.z for p in L)) / 2)); self.lw = max(p.x for p in L); self.lh = (max(p.z for p in L) - min(p.z for p in L)) / 2
        front = [v.co for v in V if abs(v.co.x) < .004 and v.co.y < self.ey + .03 and self.ez - .14 < v.co.z < self.ez]
        nose = min((p for p in front if p.z > self.lip.z + self.lh), key=lambda p: p.y); self.nose = nose.copy()
        self.chin = min(p.z for p in front if p.y < self.ey + .012)
        seam = [p for p in L if abs(p.x) < .004]; self.seam = sum(p.z for p in seam) / len(seam)

    def hairline(self, x, y):
        """髮際線的高度（相對於眼睛）：額頭圓、鬢角往下、耳後到頸背"""
        a = np.degrees(np.arctan2(np.abs(x), -(y - self.c.y)))
        return self.ez + np.interp(a, [0, 14, 30, 46, 60, 74, 86, 100, 130, 180], [.0570, .0565, .0530, .0440, .0270, .0080, -.0120, -.0420, -.0720, -.0820])


def sculpt(F, body, others, K):
    """素材的形狀調不到的比例，直接用平滑的位移雕：中臉縮短、眼睛放大、嘴唇變小。身體、睫毛、眼球用同一個位移場，才不會分離"""
    lip, ez, chin = F.lip.copy(), F.ez, F.chin
    def warp(p, ball=False):
        x, y, z = p; q = Vector(p); front = float(ss(F.ey + .080, F.ey + .035, y))
        for s in 'LR':
            e = F.eye[s]; d = Vector((x - e.x, y - e.y, z - e.z)); r = math.sqrt((d.x / 1.25) ** 2 + d.z ** 2 + (d.y * .6) ** 2); k = 1 if ball and (x > 0) == (e.x > 0) else float(ss(.034, .011, r)) * front
            if ball and k != 1: k = 0
            q += Vector((d.x * (K['eye'] if ball else K['eye_x']), d.y * K['eye'], d.z * K['eye'])) * k
        if ball: return q
        dx, dz = x / 1.0, z - lip.z; r = math.hypot(dx / .034, dz / .021); k = float(ss(2.0, .60, r)) * front; q += Vector((-dx * K['lip_x'], max(0, F.ey + .02 - y) * K['lip_y'], -dz * K['lip_z'])) * k
        # 下顎往內收，臉往下巴的方向變尖
        jaw = math.exp(-((z - lip.z + .008) / .026) ** 2) * float(ss(.026, .056, abs(x))) * float(ss(F.ey + .125, F.ey + .06, y)); q.x -= math.copysign(K['jaw'], x) * jaw if x else 0
        up = float(ss(ez - .006, lip.z, z)) * float(ss(chin - .085, chin - .004, z)) * float(ss(F.ey + .15, F.ey + .06, y)); q.z += K['short'] * up; q.z += K['chin'] * float(ss(lip.z - .012, chin, z)) * float(ss(chin - .06, chin - .004, z)) * float(ss(F.ey + .15, F.ey + .06, y))
        return q
    for v in body.data.vertices:
        if v.co.z > chin - .09 and abs(v.co.x) < .12: v.co = warp(v.co)
    # 臉頰、法令紋、眼袋、下顎抹平：只動大片的皮膚，眼皮、鼻頭、嘴唇保持原樣
    me = body.data; n = len(me.vertices); co = np.array([v.co for v in me.vertices]); E = np.array([e.vertices for e in me.edges]); cnt = np.bincount(E.ravel(), minlength=n)[:, None]; m = np.zeros(n)
    for i, (x, y, z) in enumerate(co):
        if y > F.ey + .075 or not chin - .02 < z < ez + .075 or abs(x) > .075: continue
        a = min(math.hypot((x - s * F.ex) / 1.35, z - ez) for s in (-1, 1)); b = math.hypot(x / .0165, (z - F.nose.z - .003) / .0125); c = math.hypot(x / .027, (z - lip.z) / .0135)
        m[i] = float(ss(.0135, .021, a)) * float(ss(1.0, 1.7, b)) * float(ss(1.0, 1.55, c)) * (1 - .75 * math.exp(-(x / .010) ** 2) * (z > F.nose.z))
    inside = np.array([v.co.y > F.lip.y + .010 and abs(v.co.x) < .03 and v.normal.y > -.05 for v in me.vertices]); m[inside] = 0
    for _ in range(K['smooth']):
        for lam in (.55, -.42):
            s_ = np.zeros_like(co); np.add.at(s_, E[:, 0], co[E[:, 1]]); np.add.at(s_, E[:, 1], co[E[:, 0]]); co += (s_ / np.maximum(cnt, 1) - co) * (lam * m)[:, None]
    me.vertices.foreach_set('co', co.ravel()); me.update()
    for o, ball in others:
        for v in o.data.vertices: v.co = warp(v.co, ball)


def bake(body, faces, uv, size, attrs):
    """把頂點的位置（和其他數值）攤到貼圖上：每個像素知道自己在臉上的哪裡"""
    me = body.data; P = np.zeros((size, size, 3 + len(attrs)), np.float32); hit = np.zeros((size, size), bool)
    co = np.array([v.co for v in me.vertices], np.float32); D = np.concatenate([co] + [a[:, None] for a in attrs], 1)
    for f in faces:
        li = list(f.loop_indices); vi = list(f.vertices)
        for t in ((0, 1, 2), (0, 2, 3)) if len(li) == 4 else ((0, 1, 2),):
            q = np.array([uv[li[i]] for i in t]) * size; q[:, 1] = size - q[:, 1]; d = D[[vi[i] for i in t]]
            x0, y0 = np.floor(q.min(0) - 1).astype(int); x1, y1 = np.ceil(q.max(0) + 1).astype(int); x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size), min(y1, size)
            if x1 <= x0 or y1 <= y0: continue
            X, Y = np.meshgrid(np.arange(x0, x1) + .5, np.arange(y0, y1) + .5); (ax, ay), (bx, by), (cx, cy) = q; den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            if abs(den) < 1e-9: continue
            u = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / den; v = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / den; w = 1 - u - v; e = .02 if size > 600 else .06
            ok = (u >= -e) & (v >= -e) & (w >= -e); val = u[..., None] * d[0] + v[..., None] * d[1] + w[..., None] * d[2]
            P[y0:y1, x0:x1][ok] = val[ok]; hit[y0:y1, x0:x1] |= ok
    # 邊緣往外擴，縮小貼圖時不會滲進底色
    for _ in range(6):
        for ax, st in ((0, 1), (0, -1), (1, 1), (1, -1)):
            r = np.roll(hit, st, ax) & ~hit; P[r] = np.roll(P, st, ax)[r]; hit |= r
    return P, hit


def tone(rgb, M, H):
    """照片的膚色換成均勻透亮的膚色，只留一點自然的深淺"""
    low = np.dstack([H.fblur(rgb[..., i], 40) for i in range(3)]); d = np.clip(rgb / np.maximum(low, .05), .86, 1.10); wide = low.mean(2, keepdims=True) / low.mean()
    return np.array(M['skin'], np.float32) * (1 + (d - 1) * .30) * np.clip(1 + (wide - 1) * .10, .95, 1.03)


def paint(F, P, hit, rgb, lashes, M, size, seed=5):
    """化妝：全部用臉上的公尺座標"""
    r = Random(seed); x, y, z, lipw = P[..., 0], P[..., 1], P[..., 2], P[..., 3]; ax = np.abs(x); front = y < F.ey + .045
    rough = np.full(x.shape, .50, np.float32); bump = np.zeros(x.shape, np.float32)
    def lay(color, a): rgb[:] = rgb * (1 - a[..., None]) + np.array(color, np.float32) * a[..., None]
    g = lambda cx, cz, sx, sz: np.exp(-(((ax - cx) / sx) ** 2 + ((z - cz) / sz) ** 2)) * front
    # 腮紅、鼻尖與下巴的血色、輪廓的陰影與亮部
    lay(M['blush'], g(F.ex + .008, F.ez - .030, .018, .0105) * .24); lay(M['blush'], g(0, F.nose.z, .008, .006) * .15); lay(M['blush'], g(0, F.chin + .012, .014, .008) * .12)
    lay(np.array(M['skin']) * [.86, .78, .75], np.clip(g(.066, F.lip.z + .012, .014, .034), 0, 1) * .30)
    lay((1, .965, .945), g(0, F.ez - .012, .0042, .017) * .10); lay((1, .965, .945), g(F.ex + .014, F.ez - .019, .014, .006) * .10)
    lay(np.array(M['skin']) * [.88, .79, .76], g(.0095, F.ez + .002, .0035, .010) * .06)      # 鼻樑兩側
    # 嘴唇：中間深、邊緣淡
    lip = ss(.80, 1.0, lipw) * mix(.35, 1, ss(F.lw * 1.0, F.lw * .78, ax)); inner = np.exp(-((z - F.seam) / (F.lh * .50)) ** 2) * ss(F.lw * 1.05, F.lw * .45, ax)
    lay(M['lip'], lip * .66); lay(M['lip_in'], lip * inner * .72); rough = mix(rough, .24, lip * .9); bump -= lip * np.sin(x * 2 * math.pi / .0016 + np.sin(z * 900) * .6) * .012
    # 眼睛：眼影、眼線、臥蠶、睫毛陰影
    for s in 'LR':
        e = F.eye[s]; sg = 1 if s == 'L' else -1; near = (np.abs(x - e.x) < .032) & (np.abs(z - e.z) < .028) & front; iy, ix = np.nonzero(near)
        if not len(iy): continue
        q = np.stack([x[iy, ix], y[iy, ix], z[iy, ix]], 1); up, dn = lashes[s]
        def dist(pts):
            out = np.full(len(q), 9., np.float32); pts = np.asarray(pts, np.float32)
            for i in range(0, len(q), 20000): out[i:i + 20000] = np.sqrt((((q[i:i + 20000, None] - pts[None]) * [1, .25, 1]) ** 2).sum(2)).min(1)
            return out
        du, dd = dist(up), dist(dn); lx = (q[:, 0] - e.x) * sg / .0155; above = q[:, 2] > np.interp(q[:, 0], *line(up)); a = np.zeros(x.shape, np.float32)
        def put(color, v): a[:] = 0; a[iy, ix] = np.clip(v, 0, 1); lay(color, a)
        soft = ss(-1.5, -.9, lx); put(M['shadow'], np.exp(-(du / .0055) ** 2) * .50 * ss(-.0015, .001, q[:, 2] - np.interp(q[:, 0], *line(up))) * soft); put(M['shadow'], np.exp(-(dd / .0026) ** 2) * .28 * ss(-.4, .9, lx))
        put((1, .95, .925), np.exp(-((dd - .0040) / .0016) ** 2) * .30 * ~above * ss(1.25, .7, np.abs(lx))); put(np.array(M['skin']) * [.86, .74, .70], np.exp(-((dd - .0068) / .0011) ** 2) * .20 * ~above * ss(1.1, .5, np.abs(lx)))
        put((.13, .085, .075), np.exp(-(du / mix(.0011, .0022, ss(-.6, .9, lx))) ** 2) * .95); put((.35, .22, .20), np.exp(-(dd / .0006) ** 2) * .40)
        # 雙眼皮的摺線
        put(np.array(M['shadow']) * .72, np.exp(-((du - .0034) / .00055) ** 2) * .55 * above * ss(-1.15, -.5, lx) * ss(1.35, .9, lx))
    # 眉毛：平緩、尾端微微下彎，一根一根畫
    bz = lambda t: F.ez + M['brow_z'] + .0018 * np.sin(np.minimum(t, .72) / .72 * math.pi / 2) - .0060 * np.maximum(t - .70, 0) / .30
    x0, x1 = .0155, .0540; near = (ax > x0 - .005) & (ax < x1 + .006) & (np.abs(z - F.ez - M['brow_z']) < .013) & front; iy, ix = np.nonzero(near); a = np.zeros(len(iy), np.float32); bx, bzv = ax[iy, ix], z[iy, ix]; t = np.clip((bx - x0) / (x1 - x0), 0, 1)
    half = np.interp(t, [0, .12, .6, 1], [.0016, .0024, .0021, .0005]); a = np.maximum(a, np.exp(-((bzv - bz(t)) / (half * .95)) ** 2) * .74 * ss(-.03, .30, (bx - x0) / (x1 - x0)) * ss(1.03, .93, (bx - x0) / (x1 - x0)))
    pix = max(.00013, .30 / size * .55)
    for _ in range(420):
        k = r.random() ** .9; h_ = float(np.interp(k, [0, .12, .6, 1], [.0024, .0031, .0027, .0006])); px = x0 + k * (x1 - x0); pz = float(bz(k)) + r.uniform(-1, 1) * h_; ang = mix(.80, -.12, min(1, k * 1.7)) * (1 if pz < bz(k) + h_ * .4 else .35) + r.gauss(0, .12); ln = r.uniform(.0032, .0056)
        ex_, ez_ = math.cos(ang) * ln, math.sin(ang) * ln; tt = np.clip(((bx - px) * ex_ + (bzv - pz) * ez_) / ln ** 2, 0, 1); dd = np.hypot(bx - px - tt * ex_, bzv - pz - tt * ez_); a = np.maximum(a, np.clip(1.5 - dd / (pix * (1.25 - tt * .7)), 0, 1) * r.uniform(.5, .9) * min(1, .25 + k * 4))
    m = np.zeros(x.shape, np.float32); m[iy, ix] = a; lay(M['brow'], np.clip(m, 0, 1) * .88)
    # 頭皮：髮際線是柔和的細毛，不是一條硬邊
    hl = F.hairline(x, y); rng = np.random.default_rng(2); fuzz = rng.normal(0, 1, x.shape).astype(np.float32); sc = ss(-.004, .010, z - hl + fuzz * .0016); lay(M['scalp'], np.where(hit, sc, 0)); rough = mix(rough, .8, sc)
    rough = np.where(front, rough - .04 * g(0, F.ez - .01, .02, .05), rough)
    return rgb, np.clip(rough, .2, .9), bump


def upper_only(lash, lines):
    """下睫毛太濃會顯老：只留上睫毛，下面用畫的"""
    import bmesh; bm = bmesh.new(); bm.from_mesh(lash.data); near = lambda c, L: min((c - Vector(q)).length_squared for q in L)
    low = lambda c: c.z < min(q[2] for q in lines['L' if c.x > 0 else 'R'][0]) - .0005
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if low(f.calc_center_median()) or near(f.calc_center_median(), lines['L' if f.calc_center_median().x > 0 else 'R'][1]) < near(f.calc_center_median(), lines['L' if f.calc_center_median().x > 0 else 'R'][0])], context='FACES'); bm.to_mesh(lash.data); bm.free()


def line(pts):
    p = np.asarray(sorted((q[0], q[2]) for q in pts)); return p[:, 0], p[:, 1]


def lash_lines(F, lash, skin):
    """睫毛長出來的那一圈＝眼皮邊緣；分成上、下"""
    out = {}
    for s in 'LR':
        e = F.eye[s]; q = [v.co for v in lash.data.vertices if (v.co.x > 0) == (s == 'L')]; near = [p for p in q if (skin.find_nearest(p)[3] or 9) < .0016] or q
        dense = []
        for side in (1, -1):
            w = sorted([p for p in near if (p.z - e.z) * side > -.0015 or False], key=lambda p: p.x); pts = []
            # 每個 x 位置取最靠近眼睛開口的那一點
            xs = np.linspace(min(p.x for p in near), max(p.x for p in near), 15)
            for i in range(14):
                c = [p for p in w if xs[i] <= p.x <= xs[i + 1]]
                if c: pts.append(min(c, key=lambda p: (p.z - e.z) * side))
            f = [pts[0].lerp(pts[0], 0)]
            for a, b in zip(pts, pts[1:]): f += [a.lerp(b, k / 8) for k in range(1, 9)]
            dense.append([(p.x, p.y, p.z) for p in f])
        out[s] = dense
    return out


def eye_map(H, src, M):
    """虹膜：深棕、外圈較深、稍微大一點；眼白乾淨"""
    a = H.load(src)[..., :3].copy(); n = a.shape[0]; lum = a @ np.array([.3, .59, .11], np.float32); a = lum[..., None] + (a - lum[..., None]) * .35; yy, xx = np.mgrid[0:n, 0:n] / n
    a = np.clip(a * [1.16, 1.15, 1.15], 0, .93)
    for cx, cy in ((.7066, .298), (.291, .709)):
        d = np.hypot(xx - cx, yy - cy) / M['iris']; an = np.arctan2(yy - cy, xx - cx); fib = .5 + .5 * np.sin(an * 61 + 3 * np.sin(an * 7)) * np.sin(an * 37 + 1.3)
        c = np.array(M['iris_in'])[None, None] * (.75 + .5 * fib[..., None]); c = mix(c, np.array(M['iris_out']), ss(.38, .92, d)[..., None]); c = mix(np.array([.012, .01, .01]), c, ss(.33, .42, d)[..., None]); k = ss(1.04, .95, d)[..., None]
        base = np.where((d < 1.35)[..., None], np.array([.90, .885, .875]), a); a = base * (1 - k) + c * k
    return a


def long_strands(H):
    """長髮的髮束：髮根到髮梢，兩欄密、兩欄疏；同一束裡深淺不同才看得出一絲一絲"""
    r = Random(17); W, HH = 512, 512; al = np.zeros((HH, W), np.float32); co = np.zeros((HH, W), np.float32); X = np.arange(W)
    for c in range(4):
        for _ in range((70, 62, 26, 16)[c]):
            x0 = min(.97, max(.03, r.gauss(.5, .235))); end = r.uniform(.80, 1.02) - abs(x0 - .5) * .30; w = r.uniform(.6, 1.5); t = r.random(); sway = r.uniform(-.05, .05); ph = r.uniform(0, 6.3); j0 = int(r.random() ** 2 * .055 * HH)
            for j in range(j0, int(min(1, end) * HH)):
                k = j / HH; xc = (c + .5 + (x0 - .5) * .92 * (1 - .35 * k ** 3) + sway * math.sin(k * 4 + ph) * k) * W / 4; ww = w * (1 - .75 * ss(end - .30, end, k)); lo, hi = max(int(xc - ww - 1), c * W // 4), min(int(xc + ww + 2), (c + 1) * W // 4); v = np.clip(ww - np.abs(X[lo:hi] - xc) + .5, 0, 1); m = v > al[j, lo:hi]; al[j, lo:hi][m] = v[m]; co[j, lo:hi][m] = t
    return al, co


def long_hair(F, body, solids, rig, M, count, seg, seed=31):
    """從頭皮長出來的長髮：順著分線往兩側梳，貼著頭、垂過肩膀。layer 0 是裡面打底的，2 是外面的細髮絲"""
    r = Random(seed); me = body.data; me.calc_loop_triangles(); trees = [BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in [body, *solids]]
    tri = [t for t in me.loop_triangles if t.center.z > F.ez - .09 and all(me.vertices[i].co.z > F.hairline(me.vertices[i].co.x, me.vertices[i].co.y) + .001 for i in t.vertices)]
    cum = np.cumsum([t.area for t in tri]); cum = cum / cum[-1]; V, Fc, Nn, uvs, Wt = [], [], [], [], []; nn, sd = None, 9; px = M['part']; top = max(v.co.z for v in me.vertices)
    def push(p, h):
        """離身體與衣服至少 h；回傳最近表面的法線"""
        best = None
        for t in trees:
            q, n, _, d = t.find_nearest(p, .12)
            if q is None: continue
            if q.z > F.ez + .02 and n.dot(q - F.c) < 0: n = (q - F.c).normalized()      # 頭頂有幾個面的方向不對，髮片會翻面變黑
            sd = (p - q).dot(n); sd = d if sd >= 0 else -d
            if best is None or sd < best[0]: best = (sd, n, q)
            if sd < h: p = q + n * h
        return p, (best[1] if best else None), (best[0] if best else 9)
    for n in range(count):
        layer = 0 if n < count * .42 else 1 if n < count * .86 else 2
        t = tri[int(np.searchsorted(cum, r.random()))]; a, b, c = [me.vertices[i].co for i in t.vertices]; u, v = sorted((r.random(), r.random())); p = a * u + b * (v - u) + c * (1 - v)
        pick = r.random() if layer else 1
        if pick < .24:      # 前額的髮際線，往兩側撥開
            a_ = math.radians(r.triangular(0, 62, 6)) * r.choice((-1, 1)); q = trees[0].ray_cast(Vector((F.c.x, F.c.y, F.ez + .054)), Vector((math.sin(a_), -math.cos(a_), .10)))
            for _ in range(12):
                if q[0] is None or q[0].z > F.hairline(q[0].x, q[0].y) + .0015: break
                q = trees[0].find_nearest(q[0] + Vector((0, .004, .006)))
            if q[0]: p = q[0]
        elif pick < .80:      # 外層多從分線與頭頂長出來，蓋住下面
            y = mix(F.c.y - .092, F.c.y + .045, r.random()); q = trees[0].ray_cast(Vector((px + r.gauss(0, .0035), y, top + .1)), Vector((0, 0, -1)))
            if q[0] and q[0].z > F.hairline(q[0].x, q[0].y): p = q[0]
        side = 1 if p.x > px else -1; ang = math.degrees(math.atan2(abs(p.x), -(p.y - F.c.y))); frame = ang < 42 and abs(p.x) < .05 and p.y < F.c.y - .062 and layer
        edge = r.uniform(-.004, .007) - (.004 if frame else 0); h = (.0035, .0085, .0125)[layer] * r.uniform(.8, 1.25); rootz = p.z; end = F.ez - r.gauss(.375, .035) + (0 if layer else .03); front = p.y < F.c.y - .012 and r.random() < .62
        if frame and r.random() < .45: end = F.chin - r.uniform(-.004, .065)       # 修飾臉型的短一點的髮束
        d = Vector((side * .9, .25, .1)); W = (.021, .017, .011)[layer] * r.uniform(.8, 1.2) * M.get('wide', 1); col = r.choice((0, 1)) if layer < 2 else r.choice((2, 3)); total = (rootz - end) * 1.24 + abs(p.x - px) * .3; st = total / seg; wave = r.uniform(0, 6.3); i0 = len(V); pts = []; jit = Vector((r.gauss(0, .035), r.gauss(0, .04), 0))
        tx = side * (r.uniform(.046, .094) if front else min(.085, abs(r.gauss(0, .045)))); ty = F.c.y + (r.uniform(-.052, -.040) if front else r.uniform(.070, .095)); z0, z1 = F.ez - r.uniform(.045, .080), F.ez - (.195 if front else .150); at0 = None
        steps = [.45 + 1.1 * ss(.15, .55, (i + .5) / seg) for i in range(seg)]; tot = sum(steps); run = 0; ks = []
        for s in range(seg + 1):
            hh = h * min(1, .35 + run * 7) + .0018; q = p.copy(); sub = 4; st = total * steps[s - 1] / tot if s else 0
            for _ in range(sub if s else 1):
                hz = q.z - F.ez; w = max(0, min(1, (hz - .015) / .075)); rx = min(1, abs(q.x - px) / .075)
                back = max(0, min(1, (q.y - F.c.y + .02) / .06)); goal = Vector((side * mix(1.0, .30, rx) * (1 - back * .45), mix(-.02, .55, back), mix(-.9, -.35, 1 - rx) - back * .5)) + jit
                d = (d * .45 + goal.lerp(Vector((0, .02 if not front else -.05, -1)), 1 - w).normalized() * .55).normalized()
                if s: q = q + d * (st / sub)
                # 下巴以下分成兩路：前面的垂在鎖骨前，後面的垂在背後，不會堆在肩膀上
                if q.z < z0:
                    if at0 is None: at0 = q.copy()
                    m = float(ss(z0, z1, q.z)); q.x, q.y = mix(at0.x, tx, m), (mix(at0.y, ty, m) if q.z > z1 else q.y)
                q, nn, sd = push(q, hh)
                # 不遮住臉：前面的頭髮沿著額頭的弧線撥到臉的外側
                if s and q.y < F.c.y - .030 and F.chin - .05 < q.z < F.ez + .070:
                    lim = float(np.interp(q.z - F.ez, [F.chin - F.ez - .05, F.chin - F.ez, F.lip.z - F.ez, 0, .012, .028, .040, .049, .057], [.042, .046, .054, .0625, .0600, .0480, .0310, .0130, 0])) + edge
                    if abs(q.x) < lim: q.x = side * lim
            p = q; run += steps[s - 1] / tot if s else 0; pts.append((p.copy(), nn)); ks.append(run)
        for _ in range(3):      # 磨掉小轉折，頭髮的弧線才順
            pts = [pts[0]] + [((pts[i - 1][0] + pts[i][0] * 2 + pts[i + 1][0]) / 4, (pts[i - 1][1] or pts[i][1] or Vector((0, 0, 1))) + (pts[i][1] or Vector((0, 0, 1))) * 2 + (pts[i + 1][1] or pts[i][1] or Vector((0, 0, 1)))) for i in range(1, seg)] + [pts[-1]]; pts = [(p, n_.normalized() if n_ is not None and n_.length > .01 else n_) for p, n_ in pts]
        pts = [(push(p, h + (.007 if p.z < F.chin - .06 else 0))[0], n_) if i and p.z < F.ez else (p, n_) for i, (p, n_) in enumerate(pts)]      # 磨順之後再推出來一次，胸前才不會穿出頭髮
        for s, (p, nn) in enumerate(pts):
            k = ks[s]; t_ = (pts[min(s + 1, seg)][0] - pts[max(s - 1, 0)][0]).normalized(); N = Vector((p.x, p.y - F.c.y, 0)); N = N.normalized() if N.length > .01 else Vector((0, 0, 1))
            N = N.lerp(nn or N, .55 if p.z > F.ez - .05 else .25); N = (N - t_ * N.dot(t_)); N = N.normalized() if N.length > .05 else Vector((0, -1, 0)); sd = N.cross(t_).normalized(); w = W * float(np.interp(k, [0, .1, .4, .85, 1], [.45, .95, 1.05, .85, .28])) / 2
            curl = N * (-.010 * max(0, k - .86) / .14) if layer and not front else Vector(); wv = sd * math.sin(k * 5 + wave) * .0035 * k
            hd = float(ss(F.chin - .10, F.chin + .005, p.z))
            for e in (-1, 1): V.append(p + curl + wv + sd * w * e - N * .0012); Nn.append((N + sd * e * .55).normalized()); uvs.append(((col + .5 + e * .485) / 4, 1 - (.004 + .992 * k))); Wt.append(hd)
            if s: i = i0 + s * 2; Fc.append((i - 2, i, i + 1, i - 1))
    def twisted(f):      # 折到背面的小片會變成黑斑：拿掉，旁邊的髮片會蓋住
        a, b, c, d = [V[i] for i in f]; return (c - a).cross(d - b).normalized().dot(sum((Nn[i] for i in f), Vector()).normalized()) < .30
    Fc = [f for f in Fc if not twisted(f)]
    m = bpy.data.meshes.new('human_strands'); m.from_pydata(V, [], Fc); uv = m.uv_layers.new(name='UVMap')
    for l in m.loops: uv.data[l.index].uv = uvs[l.vertex_index]
    m.polygons.foreach_set('use_smooth', [True] * len(m.polygons)); m.normals_split_custom_set_from_vertices(Nn)
    o = bpy.data.objects.new('human_strands', m); bpy.context.scene.collection.objects.link(o); o.parent = rig
    gh, gs = o.vertex_groups.new(name='head'), o.vertex_groups.new(name='spine01')      # 下半段跟著上背，轉頭時髮尾留在肩上
    for i, w in enumerate(Wt):
        if w > 0: gh.add([i], w, 'REPLACE')
        if w < 1: gs.add([i], 1 - w, 'REPLACE')
    md = o.modifiers.new('rig', 'ARMATURE'); md.object = rig; return o
