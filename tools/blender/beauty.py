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


def measure(F, body, eyes):
    """量五官（mm）：和韓國年輕女性的 3D 量測研究比對，不靠感覺調"""
    T, B = [BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in (body, eyes)]; D = Vector((0, 1, 0)); hit = lambda t, x, z: (t.ray_cast(Vector((x, -1, z)), D)[0] or Vector((0, 9, 0))).y
    st = .0004; xs = np.arange(.008, .056, st); zs = np.arange(-.014, .014, st); op = np.array([[hit(B, x, F.ez + z) < hit(T, x, F.ez + z) for x in xs] for z in zs]); c = np.nonzero(op.sum(0) >= 2)[0]; r = np.nonzero(op.any(1))[0]; o = {}
    V = np.array([v.co for v in body.data.vertices]); w = lambda z, y0, y1: 2e3 * max(abs(q[0]) for q in V if abs(q[2] - z) < .004 and y0 < q[1] < y1 and abs(q[0]) < .085)
    if len(c): o.update(eye_w=(xs[c[-1]] - xs[c[0]]) * 1e3, eye_h=op.sum(0).max() * st * 1e3, inter=xs[c[0]] * 2e3, tilt=math.degrees(math.atan2(np.nonzero(op[:, c[-1]])[0].mean() - np.nonzero(op[:, c[0]])[0].mean(), c[-1] - c[0])))
    o.update(pupil=F.ex * 2e3, cheek=w(F.ez - .022, F.ey + .02, F.ey + .062), jaw=w(F.lip.z, F.ey + .02, F.ey + .075), chin=w(F.chin + .012, -1, F.ey + .03))
    nz = F.nose.z - .004; py = [hit(T, x, nz) for x in np.arange(.006, .030, .0005)]; o['nose_w'] = 2e3 * (.006 + .0005 * int(np.argmax(np.diff(py)))); o['nose_out'] = 1e3 * (hit(T, 0, F.nose.z - .012) - F.nose.y)
    o.update(mouth_w=F.lw * 2e3, lips=F.lh * 2e3, eye_nose=(F.ez - F.nose.z) * 1e3, eye_seam=(F.ez - F.seam) * 1e3, seam_chin=(F.seam - F.chin) * 1e3, nose_chin=(F.nose.z - F.chin) * 1e3)
    return ' '.join(f'{k}={v:.1f}' for k, v in o.items())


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
    # 保留照片裡真實的色差（血色、陰影、毛孔），只把整體的色調移到想要的膚色
    mean = np.median(rgb.reshape(-1, 3)[::97], 0); g = np.array(M['skin'], np.float32) / mean; soft = rgb * g; k = M.get('photo', .8)
    return np.clip(np.array(M['skin'], np.float32) * (1 - k) * (1 + (d - 1) * .5) + soft * k, 0, 1)


def paint(F, P, hit, rgb, lashes, M, size, seed=5):
    """化妝：全部用臉上的公尺座標"""
    r = Random(seed); x, y, z, lipw = P[..., 0], P[..., 1], P[..., 2], P[..., 3]; ax = np.abs(x); front = y < F.ey + .045
    rough = np.full(x.shape, .50, np.float32); bump = np.zeros(x.shape, np.float32)
    def lay(color, a):
        a = a * M.get('strength', 1); rgb[:] = rgb * (1 - a[..., None]) + np.array(color, np.float32) * a[..., None]
    g = lambda cx, cz, sx, sz: np.exp(-(((ax - cx) / sx) ** 2 + ((z - cz) / sz) ** 2)) * front
    S = M.get('make', 1)
    # 腮紅、鼻尖與下巴的血色、輪廓的陰影與亮部
    lay(M['blush'], g(F.ex + .008, F.ez - .030, .018, .0105) * .24); lay(M['blush'], g(0, F.nose.z, .008, .006) * .15); lay(M['blush'], g(0, F.chin + .012, .014, .008) * .12)
    lay(np.array(M['skin']) * [.86, .78, .75], np.clip(g(.066, F.lip.z + .012, .014, .034), 0, 1) * .30)
    lay((1, .965, .945), g(0, F.ez - .012, .0042, .017) * .10); lay((1, .965, .945), g(F.ex + .014, F.ez - .019, .014, .006) * .10)
    lay(np.array(M['skin']) * [.88, .79, .76], g(.0095, F.ez + .002, .0035, .010) * .06)      # 鼻樑兩側
    # 嘴唇：中間深、邊緣淡
    lip = ss(.84, 1.0, lipw) * mix(.35, 1, ss(F.lw * 1.0, F.lw * .78, ax)); inner = np.exp(-((z - F.seam) / (F.lh * .50)) ** 2) * ss(F.lw * 1.05, F.lw * .45, ax)
    lay(M['lip'], lip * .58); lay(M['lip_in'], lip * inner * .62); rough = mix(rough, .24, lip * .9); bump -= lip * np.sin(x * 2 * math.pi / .0016 + np.sin(z * 900) * .6) * .012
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
    half = np.interp(t, [0, .12, .6, 1], [.0016, .0024, .0021, .0005]); a = np.maximum(a, np.exp(-((bzv - bz(t)) / (half * .95)) ** 2) * .74 * ss(-.05, .42, (bx - x0) / (x1 - x0)) * ss(1.03, .93, (bx - x0) / (x1 - x0)))
    pix = max(.00013, .30 / size * .55)
    for _ in range(420):
        k = r.random() ** .9; h_ = float(np.interp(k, [0, .12, .6, 1], [.0024, .0031, .0027, .0006])); px = x0 + k * (x1 - x0); pz = float(bz(k)) + r.uniform(-1, 1) * h_; ang = mix(.80, -.12, min(1, k * 1.7)) * (1 if pz < bz(k) + h_ * .4 else .35) + r.gauss(0, .12); ln = r.uniform(.0032, .0056)
        ex_, ez_ = math.cos(ang) * ln, math.sin(ang) * ln; tt = np.clip(((bx - px) * ex_ + (bzv - pz) * ez_) / ln ** 2, 0, 1); dd = np.hypot(bx - px - tt * ex_, bzv - pz - tt * ez_); a = np.maximum(a, np.clip(1.5 - dd / (pix * (1.25 - tt * .7)), 0, 1) * r.uniform(.5, .9) * min(1, .10 + k * 2.6))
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


def eye_map(H, src, M, eyes, F):
    """虹膜：深棕、外圈較深、稍微大一點；眼白乾淨"""
    a = H.load(src)[..., :3].copy(); n = a.shape[0]; lum = a @ np.array([.3, .59, .11], np.float32); a = lum[..., None] + (a - lum[..., None]) * .35; yy, xx = np.mgrid[0:n, 0:n] / n
    a = np.clip(a * [1.16, 1.15, 1.15], 0, .93)
    for cx, cy in ((.7066, .298), (.291, .709)):
        d = np.hypot(xx - cx, yy - cy) / M['iris']; an = np.arctan2(yy - cy, xx - cx); fib = .5 + .5 * np.sin(an * 61 + 3 * np.sin(an * 7)) * np.sin(an * 37 + 1.3)
        c = np.array(M['iris_in'])[None, None] * (.75 + .5 * fib[..., None]); c = mix(c, np.array(M['iris_out']), ss(.38, .92, d)[..., None]); c = mix(np.array([.012, .01, .01]), c, ss(.33, .42, d)[..., None]); k = ss(1.04, .95, d)[..., None]
        base = np.where((d < 1.35)[..., None], np.array([.90, .885, .875]), a); a = base * (1 - k) + c * k
        # 上眼皮在眼球上的影子：眼睛才不會像瞪著人
    uv = eyes.data.uv_layers.active.data; co = {l.index: eyes.data.vertices[l.vertex_index].co for l in eyes.data.loops}
    for s in 'LR':
        e = F.eye[s]; k = [i for i, c in co.items() if (c.x > 0) == (s == 'L') and c.y < e.y - .006]; A_ = np.array([[uv[i].uv.x, uv[i].uv.y, 1] for i in k]); w, *_ = np.linalg.lstsq(A_, np.array([co[i].z - e.z for i in k]), rcond=None); c0 = A_.mean(0)
        dz = xx * w[0] + (1 - yy) * w[1] + w[2]; near = np.hypot(xx - c0[0], 1 - yy - c0[1]) < .29; sh = ss(.0005, .0062, dz) * .62 * near; a *= (1 - sh[..., None] * np.array([.92, 1, 1]))
    return a


def streaks(size, seed=9):
    """順著髮流（貼圖的直向）的細絲：粗、中、細三層，慢慢左右飄。回傳 0～1"""
    rng = np.random.default_rng(seed); X = np.arange(size); y = np.linspace(0, 1, size)[:, None]; out = np.zeros((size, size), np.float32)
    for k, amp in ((size // 420 + 1, .45), (size // 160, .35), (size // 40, .20)):
        c = rng.random(size); c = np.convolve(np.concatenate([c[-k:], c, c[:k]]), np.ones(k) / k, 'same')[k:-k]; c = (c - c.mean()) / (c.std() + 1e-6)
        drift = (np.sin(y * 5 + k) * .006 + np.sin(y * 11 + k * 2) * .003) * size; out += amp * np.take_along_axis(np.repeat(c[None], size, 0), ((X[None] + drift) % size).astype(int), 1)
    return np.clip(.5 + out * .30, 0, 1)


def long_strands(H):
    """髮束：髮根到髮梢，四欄由密到疏；同一束裡深淺不同才看得出一絲一絲，兩側疏、髮梢收尖，沒有硬邊"""
    r = Random(17); W, HH = 512, 1024; al = np.zeros((HH, W), np.float32); co = np.zeros((HH, W), np.float32); X = np.arange(W)
    for c in range(4):
        for _ in range((58, 40, 20, 9)[c]):
            x0 = min(.97, max(.03, r.gauss(.5, .19))); off = abs(x0 - .5); end = r.uniform(.72, 1.02) - off * .55; w = r.uniform(.45, 1.15); t = r.random(); sway = r.uniform(-.06, .06); ph = r.uniform(0, 6.3); j0 = int((r.random() ** 2 * .07 + off * .10) * HH)
            for j in range(j0, int(min(1, end) * HH)):
                k = j / HH; xc = (c + .5 + (x0 - .5) * .92 * (1 - .45 * k ** 3) + sway * math.sin(k * 4 + ph) * k) * W / 4; ww = w * min(1, (j - j0) / 30 + .4) * (1 - .8 * ss(end - .35, end, k)); lo, hi = max(int(xc - ww - 1), c * W // 4 + 1), min(int(xc + ww + 2), (c + 1) * W // 4 - 1); v = np.clip(ww - np.abs(X[lo:hi] - xc) + .5, 0, 1); m = v > al[j, lo:hi]; al[j, lo:hi][m] = v[m]; co[j, lo:hi][m] = t
    return al, co


def long_hair(F, body, solids, rig, wig, M, count, seg, seed=31):
    """長髮：設計師做的髮型決定輪廓與髮流（貼圖的直向就是髮流），外面再加一層細髮束，臉旁邊有修飾臉型的瀏海"""
    r = Random(seed); trees = [BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in [body, *solids]]
    def push(p, h):
        for t in trees:
            q, n, _, d = t.find_nearest(p, .10)
            if q is None: continue
            if q.z > F.ez + .02 and n.dot(q - F.c) < 0: n = (q - F.c).normalized()
            if (p - q).dot(n) < h: p = q + n * h
        return p
    for v in wig.data.vertices:
        if v.co.z < F.ez - .03: v.co = push(v.co, .004)
    me = wig.data; uvl = me.uv_layers.active.data; main = [p for p in me.polygons if max(uvl[i].uv.x for i in p.loop_indices) < .625]; g = 512
    P, hit = bake(wig, main, {i: tuple(uvl[i].uv) for p in main for i in p.loop_indices}, g, []); V, Fc, Nn, uvs = [], [], [], []
    def at(u, v):
        x, y = min(g - 1, max(0, int(u * g))), min(g - 1, max(0, int((1 - v) * g))); return Vector(P[y, x]) if hit[y, x] else None
    def card(pts, W, col, taper=(.35, .9, 1, .75, .22)):
        i0 = len(V); n = len(pts) - 1
        for s, p in enumerate(pts):
            k = s / n; t = (pts[min(s + 1, n)] - pts[max(s - 1, 0)]).normalized(); N = Vector((p.x, p.y - F.c.y, max(0, p.z - F.ez - .02) * 1.2)).normalized(); N = (N - t * N.dot(t)).normalized(); sd = N.cross(t).normalized(); w = W * float(np.interp(k, [0, .12, .5, .85, 1], taper)) / 2
            for e in (-1, 1): V.append(p + sd * w * e - N * .0008); Nn.append((N + sd * e * .5).normalized()); uvs.append(((col + .5 + e * .48) / 4, 1 - (.004 + .992 * k)))
            if s: i = i0 + s * 2; Fc.append((i - 2, i, i + 1, i - 1))
    def smooth(pts, n=3):
        for _ in range(n): pts = [pts[0]] + [(pts[i - 1] + pts[i] * 2 + pts[i + 1]) / 4 for i in range(1, len(pts) - 1)] + [pts[-1]]
        return pts
    for n in range(count):
        u, v1 = r.uniform(.02, .60), None; col = np.nonzero(hit[:, int(u * g)])[0]
        if len(col) < g * .3: continue
        a, b = 1 - col[0] / g, 1 - col[-1] / g; a -= (r.random() ** 2.2) * .30 * (a - b); b += r.random() * .10 * (a - b); du = r.uniform(-.006, .006); lift = r.uniform(.0008, .0038); pts = []
        for s in range(seg + 1):
            k = s / seg; p = at(u + du * math.sin(k * 5), a + (b - a) * k)
            if p is None: continue
            N = Vector((p.x, p.y - F.c.y, max(0, p.z - F.ez - .02) * 1.2)).normalized(); pts.append(p + N * (lift * min(1, .3 + k * 3) + .004 * k * k * r.random()))
        if len(pts) < seg * .7 or max((b_ - a_).length for a_, b_ in zip(pts, pts[1:])) > .16: continue
        pts = smooth(pts); card([push(p, .005) if p.z < F.ez - .05 else p for p in pts], r.uniform(.010, .019) * M.get('wide', 1), r.choice((0, 1, 1, 2)))
    # 修飾臉型的長瀏海：由分線往兩側撥，沿著顴骨外側垂到下巴
    fr = trees[0]; bangs = M.get('bangs', 30) * max(.4, count / 520)
    for n in range(int(bangs) * 2):
        sg = 1 if n % 2 else -1; k_ = (n // 2 + r.random()) / bangs; dep = mix(.0, .040, k_); up = mix(.066, .083, k_); x0 = M['part'] + sg * .0015; end = F.ez - mix(.085, .165, r.random()); out = r.uniform(-.003, .004)
        c = [Vector((x0, F.c.y - .092 + dep, F.ez + up)), Vector((sg * .022, F.c.y - .096 + dep * .8, F.ez + .068)), Vector((sg * .047 + out * sg, F.c.y - .078 + dep * .4, F.ez + .044)), Vector((sg * (.0625 + out), F.c.y - .054 + dep * .2, F.ez + .006)), Vector((sg * (.0665 + out), F.c.y - .046, F.ez - .035)), Vector((sg * (.0620 + out), F.c.y - .050, F.ez - .080)), Vector((sg * (.068 + out * 2), F.c.y - .052, end))]
        pts = []
        for s in range(seg + 1):      # Catmull-Rom
            t = s / seg * (len(c) - 1); i = min(int(t), len(c) - 2); f = t - i; q = [c[max(i - 1, 0)], c[i], c[i + 1], c[min(i + 2, len(c) - 1)]]
            pts.append((q[1] * 2 + (q[2] - q[0]) * f + (q[0] * 2 - q[1] * 5 + q[2] * 4 - q[3]) * f * f + (q[1] * 3 - q[0] - q[2] * 3 + q[3]) * f ** 3) * .5)
        h = r.uniform(.0025, .0085); pts = [push(p, h) for p in pts]; card(smooth(pts, 2), r.uniform(.007, .013) * M.get('wide', 1), r.choice((0, 1, 2, 2, 3)))
    m = bpy.data.meshes.new('human_strands'); m.from_pydata(V, [], Fc); uv = m.uv_layers.new(name='UVMap')
    for l in m.loops: uv.data[l.index].uv = uvs[l.vertex_index]
    m.polygons.foreach_set('use_smooth', [True] * len(m.polygons)); m.normals_split_custom_set_from_vertices(Nn)
    o = bpy.data.objects.new('human_strands', m); bpy.context.scene.collection.objects.link(o); o.parent = rig; md = o.modifiers.new('rig', 'ARMATURE'); md.object = rig
    for q in (o, wig):      # 下半段跟著上背，轉頭時髮尾留在肩上
        q.vertex_groups.clear(); gh, gs = q.vertex_groups.new(name='head'), q.vertex_groups.new(name='spine01')
        for v in q.data.vertices:
            w = float(ss(F.chin - .10, F.chin + .005, v.co.z))
            if w > 0: gh.add([v.index], w, 'REPLACE')
            if w < 1: gs.add([v.index], 1 - w, 'REPLACE')
    return o
