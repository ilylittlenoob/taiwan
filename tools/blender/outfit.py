"""
自己做的衣服：由身體的網格長出來（所以會跟著身體動），用「身上的位置」決定剪裁和花樣。
  street  黑色細肩背心、高腰刷白寬褲
  pilot   白色駕駛服：深灰側片、橘色肩帶、綠色護片、手套（原創的配置，沒有任何標誌或編號）
座標是 Blender 的：x 向左、-y 是身體前面、z 向上，公尺。
"""
import math
import numpy as np
import bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

mix = lambda a, b, t: a + (b - a) * t
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
ARM = ('upperarm', 'lowerarm', 'wrist', 'finger', 'metacarpal')


class Marks:
    """身上的位置：骨頭的高度與四肢的軸線"""
    def __init__(self, rig, body):
        B = rig.data.bones; h = lambda n: np.array(B[n].head_local); self.h = h
        self.hip, self.knee, self.ankle = h('upperleg01.L'), h('lowerleg01.L'), h('foot.L'); self.shoulder, self.elbow, self.wrist = h('upperarm01.L'), h('lowerarm01.L'), h('wrist.L'); self.neck = h('neck01'); self.pelvis = h('spine05')
        names = {g.index: g.name for g in body.vertex_groups}; self.arm = {i for i, n in names.items() if n.startswith(ARM)}; self.hand = {i for i, n in names.items() if n.startswith(('finger', 'metacarpal', 'wrist'))}; self.head = {i for i, n in names.items() if n in ('head', 'jaw', 'neck03')}
        self.crotch = self.hip[2] - .075; self.waist = self.pelvis[2] + .135; self.pit = self.shoulder[2] - .070
    def axis(self, z):
        """這個高度的腿中心（左腿）"""
        t = np.clip((self.hip[2] - z) / (self.hip[2] - self.knee[2]), 0, 1)[..., None]; u = np.clip((self.knee[2] - z) / (self.knee[2] - self.ankle[2]), 0, 1)[..., None]; return mix(mix(self.hip, self.knee, t), mix(self.knee, self.ankle, u), (np.asarray(z) < self.knee[2])[..., None])
    def along(self, P):
        """手臂：從肩膀 0、手肘 1、手腕 2，以及離軸線的距離"""
        P = P.copy(); P[..., 0] = np.abs(P[..., 0]); out = []
        for a, b in ((self.shoulder, self.elbow), (self.elbow, self.wrist)): d = b - a; t = ((P - a) @ d) / (d @ d); out.append((t, np.linalg.norm(P - a - np.clip(t, 0, 1)[..., None] * d, axis=-1)))
        return np.where(out[0][0] < 1, out[0][0], 1 + np.maximum(out[1][0], 0)), np.minimum(out[0][1], out[1][1])


def reach(c, top, low):
    """鞋子蓋住的皮膚沒有網格，褲管往下拉長到指定的高度"""
    c = c.copy(); z = c[:, 2]; m = z.min(); k = z < top; c[k, 2] = low + (z[k] - m) * (top - low) / (top - m); return c


def weights(o, ids): return np.array([sum(g.weight for g in v.groups if g.group in ids) for v in o.data.vertices])


def cut(body, rig, field, name):
    """留下 field > 0 的部分；邊緣的點沿著邊滑到剛好等於 0 的地方，剪裁線才平順"""
    me = body.data.copy(); me.materials.clear()
    if 'custom_normal' in me.attributes: me.attributes.remove(me.attributes['custom_normal'])      # 身體原本的法線不能留在衣服上
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); o.parent = rig; md = o.modifiers.new('rig', 'ARMATURE'); md.object = rig
    for g in body.vertex_groups: o.vertex_groups.new(name=g.name)
    co = np.array([v.co for v in me.vertices]); f = field(co); keep = np.zeros(len(co), bool)
    for p in me.polygons:
        vs = list(p.vertices)
        if (f[vs] > 0).any(): keep[vs] = True
    best = {}
    for e in me.edges:
        for a, b in (e.vertices, tuple(e.vertices)[::-1]):
            if f[a] <= 0 < f[b]:
                t = f[a] / (f[a] - f[b])
                if a not in best or t < best[a][0]: best[a] = (t, co[a] + (co[b] - co[a]) * t)
    for i, (t, p) in best.items(): co[i] = p
    for p in me.polygons:      # 斜對角的點沒有邊連到裡面：貼到兩旁已經定好的點中間，邊緣才不會冒尖
        vs = list(p.vertices)
        if (f[vs] > 0).any():
            for i in vs:
                if f[i] <= 0 and i not in best: q = [best[j][1] for j in vs if j in best]; co[i] = np.mean(q, 0) if q else co[i]
    me.vertices.foreach_set('co', co.ravel()); bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table(); bm.faces.ensure_lookup_table()
    bad = [q for q in bm.faces if not any(f[v.index] > 0 for v in q.verts) or any(f[v.index] <= 0 and v.index not in best for v in q.verts) and sum(f[v.index] > 0 for v in q.verts) < 2]
    bmesh.ops.delete(bm, geom=bad, context='FACES'); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS'); bmesh.ops.dissolve_degenerate(bm, dist=.0004, edges=bm.edges[:]); bm.to_mesh(me); bm.free(); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); return o


def shape(o, body, move, smooth, gap, *solids):
    """往外推、抹平，最後保證離皮膚至少 gap"""
    me = o.data; me.update(); co = np.array([v.co for v in me.vertices]); no = np.array([v.normal for v in me.vertices]); E = np.array([e.vertices for e in me.edges]); n = len(co); cnt = np.bincount(E.ravel(), minlength=n)[:, None]
    use = np.zeros(len(E), int)
    ek = {tuple(sorted(e.vertices)): i for i, e in enumerate(me.edges)}
    for p in me.polygons:
        for k in p.edge_keys: use[ek[tuple(sorted(k))]] += 1
    rim = np.zeros(n, bool); rim[E[use == 1].ravel()] = True; be = E[use == 1]; bc = np.bincount(be.ravel(), minlength=n)[:, None]
    co = move(co, no, rim)
    for _ in range(smooth):
        s = np.zeros_like(co); np.add.at(s, E[:, 0], co[E[:, 1]]); np.add.at(s, E[:, 1], co[E[:, 0]]); r = np.zeros_like(co); np.add.at(r, be[:, 0], co[be[:, 1]]); np.add.at(r, be[:, 1], co[be[:, 0]])
        co = np.where(rim[:, None], co + (r / np.maximum(bc, 1) - co) * .4, co + (s / np.maximum(cnt, 1) - co) * .5)
    trees = [BVHTree.FromPolygons([v.co for v in b.data.vertices], [tuple(p.vertices) for p in b.data.polygons]) for b in (body, *solids)]
    g = gap(co) if callable(gap) else np.full(n, gap)
    for i in range(n):
        for tree in trees:
            p = Vector(co[i]); q, nn, _, d = tree.find_nearest(p, .04)
            if q is not None and (p - q).dot(nn) < g[i]: co[i] = q + nn * g[i]
    me.vertices.foreach_set('co', co.ravel()); me.update()
    # 布邊往內折，看得出厚度
    bm = bmesh.new(); bm.from_mesh(me); bm.normal_update(); ed = [e for e in bm.edges if e.is_boundary]; nr = {}
    r = bmesh.ops.extrude_edge_only(bm, edges=ed); vs = [v for v in r['geom'] if isinstance(v, bmesh.types.BMVert)]
    old = {tuple(np.round(v.co, 6)): v.normal.copy() for e in ed if e.is_valid for v in e.verts}
    for v in vs: v.co -= old.get(tuple(np.round(v.co, 6)), v.normal) * .0045
    bm.to_mesh(me); bm.free(); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); return o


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


def span(M, c):
    """布料撐在身體最突出的地方之間：胸前是一整片平順的曲面，不貼著凹處"""
    c = c.copy(); x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]; on = (y < M.neck[1]) & (x < .135) & (z > M.waist - .06) & (z < M.pit + .06); zs = np.arange(M.waist - .08, M.pit + .09, .006)
    f = np.array([min(y[on & (np.abs(z - q) < .008)], default=np.nan) for q in zs]); f = np.interp(zs, zs[~np.isnan(f)], f[~np.isnan(f)]); g = f.copy()
    for i in range(len(zs)):      # 上下也撐平：從最突出處直直垂到腰
        for j in range(i): t = np.arange(j, len(zs)); k = t > i; g[i] = min(g[i], (f[j] + (f[t[k]] - f[j]) * (i - j) / (t[k] - j)).min()) if k.any() else g[i]
    p = np.interp(z, zs, mix(f, g, .75)); goal = p + .36 * x ** 2 / .10; w = ss(M.waist + .005, M.waist + .045, z) * ss(M.pit + .055, M.pit + .015, z) * ss(.135, .100, x); c[on, 1] = np.minimum(y, mix(y, goal, w))[on]; return c


def soften(M, o, rounds=40):
    """身軀的骨頭權重抹平：胸口原本整塊只跟著上背，坐下來時底下會擠出一道摺痕"""
    me = o.data; n = len(me.vertices); W = np.zeros((n, len(o.vertex_groups)), np.float32)
    for v in me.vertices:
        for g in v.groups: W[v.index, g.group] = g.weight
    co = np.array([v.co for v in me.vertices]); k = (ss(M.shoulder[0] + .055, M.shoulder[0] + .02, np.abs(co[:, 0])) * ss(M.hip[2] + .02, M.hip[2] + .10, co[:, 2]) * ss(M.pit + .06, M.pit + .02, co[:, 2]))[:, None]
    E = np.array([e.vertices for e in me.edges]); cnt = np.maximum(np.bincount(E.ravel(), minlength=n), 1)[:, None]
    for _ in range(rounds): t = np.zeros_like(W); np.add.at(t, E[:, 0], W[E[:, 1]]); np.add.at(t, E[:, 1], W[E[:, 0]]); W += (t / cnt - W) * k * .6
    o_ = o.vertex_groups
    for i in np.nonzero(k[:, 0] > 0)[0]:
        for g in list(me.vertices[int(i)].groups): o_[g.group].remove([int(i)])
        top = np.argsort(-W[i])[:4]; sm = W[i, top].sum()
        for g in top:
            if W[i, g] > .002: o_[int(g)].add([int(i)], float(W[i, g] / sm), 'REPLACE')


def positions(o, size):
    uv = {i: tuple(l.uv) for i, l in enumerate(o.data.uv_layers.active.data)}; me = o.data; nz = np.array([v.normal for v in me.vertices], np.float32); return bake(o, me.polygons, uv, size, [nz[:, 0], nz[:, 1], nz[:, 2]])


def noise(H, n, r, seed): a = H.fblur(np.random.default_rng(seed).random((n, n), np.float32), r); return (a - a.mean()) / a.std()


def folds(P, seed, scale=1.0):
    """布料的皺摺：在身上的位置上疊幾層歪斜的波"""
    r = np.random.default_rng(seed); out = 0
    for i in range(7): k = r.normal(0, 1, 3) * [16, 16, 34] * scale; q = r.normal(0, 1, 3) * 9; out = out + np.abs(np.sin(P @ k + 1.7 * np.sin(P @ q + i) + i * 2.1)) ** 3 / 7
    return out


def street(M, body, rig, H, size, T, shoes):
    arm = weights(body, M.arm); zt = M.shoulder[2]; nz = zt - .030; belt = M.waist
    def tank(P):
        x, y, z = np.abs(P[:, 0]), P[:, 1], P[:, 2]; back = ss(M.neck[1] - .010, M.neck[1] + .030, y)
        neck = nz + .030 * (x / .075) ** 4 - back * .006; strap = .0125 - np.abs(x - .076); top = np.maximum(neck - z, strap); hole = np.interp(z, [M.pit - .03, M.pit + .004, M.pit + .03, nz, zt + .06], [.30, .150, .118, .0895, .0885]) - x
        return np.minimum(np.minimum(top, hole), np.minimum(z - (belt - .022), .5 - arm)) if len(P) == len(arm) else np.minimum(top, hole)
    t = cut(body, rig, tank, 'human_tank'); shape(t, body, lambda c, n, r: span(M, c + n * .0046), 16, lambda c: np.where(c[:, 2] > nz, .0046, .0046)); soften(M, t)
    def jeans(P): return np.minimum(np.minimum(belt + .004 * np.sin(P[:, 0] * 9) - P[:, 2], P[:, 2] - .040), .5 - arm)
    def wide(c, n, rim):
        c = reach(c, M.knee[2], .030)
        z = c[:, 2]; s = np.where(c[:, 0] < 0, -1, 1); a = M.axis(z); d = np.stack([c[:, 0] * s - a[:, 0], c[:, 1] - a[:, 1]], 1); r = np.linalg.norm(d, axis=1); an = np.arctan2(d[:, 1], d[:, 0]); k = np.array([M.ankle[2] - .02, M.ankle[2] + .12, M.knee[2], M.knee[2] + .12, M.crotch, M.hip[2]])
        R = np.interp(z, k, [.100, .096, .090, .089, .090, .092]) + .0018 * np.sin(z * 75 + 2 * np.sin(an) + s) * ss(M.knee[2], M.ankle[2] + .05, z) + .003 * np.sin(an * 5 + z * 9)
        w = ss(M.hip[2] + .04, M.crotch - .10, z); rr = mix(r + .006, np.maximum(r + .010, R), w); q = d / np.maximum(r, 1e-5)[:, None] * rr[:, None]; leg = np.stack([(np.maximum(q[:, 0] + a[:, 0], .0035)) * s, q[:, 1] + a[:, 1], z], 1); up = c + n * (.0110 + .001 * ss(belt - .02, M.hip[2], z))[:, None]
        return mix(up, leg, w[:, None])
    shoe = lambda c: np.where(c[:, 2] < M.crotch, .004, .0105)
    j = cut(body, rig, jeans, 'human_jeans'); shape(j, body, wide, 8, shoe, shoes); soften(M, j)
    # 花樣
    P, hit = positions(t, size // 2); n = size // 2; y_, x_ = np.mgrid[0:n, 0:n]; f = folds(P[..., :3], 4, 1.2); col = np.array([.060, .062, .070], np.float32) * (1 + .10 * (f - f.mean()))[..., None]
    T(t, 'tank', col, f * .05 + .010 * np.sin(x_ * math.pi / 1.5), .74)
    P, hit = positions(j, size); x, y, z = P[..., 0], P[..., 1], P[..., 2]; ax = np.abs(x); front = y < M.axis(z)[..., 1] - .0; f = folds(P[..., :3], 9); a = M.axis(z); an = np.arctan2(y - a[..., 1], ax - a[..., 0]); n = size
    weave = .5 + .5 * np.sin((np.mgrid[0:n, 0:n][0] + np.mgrid[0:n, 0:n][1]) * math.pi / 1.5); wash = np.exp(-((ax - a[..., 0]) / .045) ** 2) * front * np.exp(-((z - M.hip[2] + .20) / .22) ** 2)
    col = np.array([.755, .785, .810], np.float32) * (1 + .006 * noise(H, n, 2, 1) + .012 * noise(H, n, 14, 2) + .02 * (weave - .5) - .10 * (f - f.mean()))[..., None]; col = mix(col, np.array([.90, .91, .92]), (wash * .55)[..., None]); bump = f * .10 + weave * .004
    def seam(d, w=.0011, deep=.05):
        nonlocal col, bump; k = np.exp(-(d / w) ** 2); col = col * (1 - .30 * k[..., None]); bump = bump - k * deep
        for o_ in (-.0032, .0032): q = np.exp(-((d - o_) / .0006) ** 2) * (np.sin((z + x * .7) * 2 * math.pi / .0042) > -.3); col = mix(col, np.array([.80, .77, .70]), (q * .55)[..., None])
    side = np.abs(an) * .10; seam(np.where((ax > a[..., 0]) & (z < belt - .03), side, 9)); seam(np.where((ax < a[..., 0]) & (z < M.crotch - .02), (math.pi - np.abs(an)) * .10, 9)); seam(np.where(z > M.crotch + .02, x, 9)); seam(z - (belt - .036), deep=.03)
    fly = np.where(front & (z > M.hip[2] - .02) & (z < belt - .036), x - .020 * ss(M.hip[2] - .02, M.hip[2] + .02, z), 9); seam(fly, .0007, .02)
    pk = np.where(front & (ax > .062) & (z < belt - .036) & (z > belt - .115), z - (belt - .036 - .075 * ss(.060, .150, ax) ** .7), 9); seam(pk)
    for sx, w in ((-.085, 1), (.085, 1)):      # 後口袋
        u, v = np.abs(x - sx), z - (M.hip[2] + .020); box = np.maximum(u - .058, np.maximum(np.abs(v) - .060, (v + .060) * -1 + (u - .058) * .3)); seam(np.where(~front & (np.abs(box) < .02), box, 9), .0009, .03)
    bt = np.hypot(x, z - (belt - .018)) * np.where(front, 1, 99); col = mix(col, np.array([.60, .56, .50]), ss(.0088, .0075, bt)[..., None]); bump = bump + ss(.0088, .0068, bt) * .15
    for u in (.075, .165): k = ss(.0062, .0052, np.abs(ax - u)) * (z > belt - .040) * ss(-1, 0, z); bump = bump + k * .10; col = col * (1 - .10 * k[..., None])
    T(j, 'jeans', col, bump, .86); return join('human_outfit', [t, j])


def pilot(M, body, rig, H, size, T, shoes):
    hand, head = weights(body, M.hand), weights(body, M.head); zn = M.neck[2] + .030; c0 = np.array([v.co for v in body.data.vertices]); t0, _ = M.along(c0)
    arm = weights(body, M.arm)
    def suit(P): return np.minimum(np.minimum(zn - P[:, 2] + .25 * np.minimum(P[:, 1] - M.neck[1], 0), P[:, 2] - (M.ankle[2] - .005)), np.where(arm > .5, (1.93 - t0) * .25, 1))
    def zones(P):
        x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; t, _ = M.along(P); onarm = ss(.10, .16, t) * (x > M.shoulder[0] - .01); front = ss(M.neck[1] - .012, M.neck[1] - .03, y); torso = 1 - onarm
        zz = {}; bar = lambda d, w, e=.0012: ss(w + e, w - e, np.abs(d))
        zz['strap'] = bar(x - .108 - .10 * np.maximum(0, M.shoulder[2] - .01 - z), .0125) * (z > M.shoulder[2] - .062) * (z < zn)      # 橘色肩帶
        zz['guard'] = ss(.020 + .0012, .020 - .0012, np.abs(z - (M.pit - .085) - .10 * (x - .09))) * ss(.045, .047, x) * torso * (z < M.pit)      # 肋骨旁的護片
        side = M.axis(z)[..., 1] * 0 + M.pelvis[1] + .008; zz['side'] = ss(.030, .027, np.abs(y - side) - .010 * np.cos((z - M.waist) * 9)) * torso * (x > .06) * (z < M.pit + .03) * (z > M.hip[2] + .02)
        zz['inner'] = np.maximum(ss(.62, .59, t) * onarm * ss(.012, .016, z * 0 + .02) * (np.abs(y - M.shoulder[1]) < .028), 0) * (P[..., 0] * 0 + 1)
        zz['elbow'] = bar(t - 1.0, .11, .012) * onarm; zz['cuff'] = ss(1.76, 1.775, t) * (x > M.elbow[0]); zz['knee'] = bar(z - M.knee[2] - .010, .050) * (y < M.knee[1]); zz['thigh'] = bar(z - M.crotch + .075, .0075); zz['collar'] = ss(zn - .034, zn - .032, z - .25 * np.minimum(y - M.neck[1], 0)) * (x < .09); zz['yoke'] = bar(z - (M.shoulder[2] - .012) - .22 * x * front, .0011, .0009) * torso; zz['shin'] = ss(M.ankle[2] + .125, M.ankle[2] + .122, z)
        return zz
    def move(c, n, rim):
        c = reach(c, M.knee[2] - .06, M.ankle[2] + .012); k = zones(c); h = .0032 + .0022 * k['strap'] + .0040 * k['guard'] + .0030 * k['knee'] + .0055 * k['collar'] + .0045 * k['cuff'] + .0030 * k['shin'] + .0025 * k['thigh']; return span(M, c) + n * h[:, None]
    def thick(c):
        # 有厚度的布料會跨過凹下去的地方：胯下撐平（胸口在 span）
        x = np.exp(-(c[:, 0] / .034) ** 2); z = c[:, 2]; low = ss(M.crotch - .035, M.crotch - .005, z) * ss(M.crotch + .16, M.crotch + .08, z); return .0030 + x * .013 * low
    s = cut(body, rig, suit, 'human_suit'); shape(s, body, move, 24, thick, shoes); soften(M, s)
    P, hit = positions(s, size); k = zones(P[..., :3]); x, y, z = np.abs(P[..., 0]), P[..., 1], P[..., 2]; n = size; f = folds(P[..., :3], 5, .8); white = np.array([.880, .885, .905], np.float32)
    col = white * (1 - .05 * (f - f.mean()))[..., None]; bump = f * .045 + .003 * noise(H, n, 1, 3); rough = np.full(z.shape, .46, np.float32)
    grey, orange, green, dark = (.165, .175, .200), (.900, .390, .090), (.200, .640, .400), (.085, .090, .105)
    for name, c in (('side', grey), ('inner', grey), ('elbow', grey), ('strap', orange), ('guard', green), ('knee', (.80, .81, .84)), ('thigh', orange), ('collar', dark), ('cuff', (.80, .81, .84)), ('yoke', (.45, .46, .50)), ('shin', (.80, .81, .84))):
        m = k[name]; col = mix(col, np.array(c, np.float32), m[..., None] * .97); edge = np.abs(np.roll(m, 1, 0) - m) + np.abs(np.roll(m, 1, 1) - m); g = np.clip(H.fblur(edge.astype(np.float32), 1) * 1.6, 0, 1); col = col * (1 - .35 * g[..., None]); bump = bump + m * .05 - g * .05
    for d in (np.where(z > M.crotch, P[..., 0], 9), np.where((z < M.hip[2]) & (y < M.axis(z)[..., 1]), np.abs(x - M.axis(z)[..., 0]) - .040, 9)): q = np.exp(-(d / .0009) ** 2); col = col * (1 - .28 * q[..., None]); bump = bump - q * .05
    T(s, 'suit', np.clip(col, 0, 1), bump, rough)
    # 胸口的指示燈：小圓鈕（發亮的樹脂），跟著上背的骨頭
    tree = BVHTree.FromPolygons([v.co for v in s.data.vertices], [tuple(p.vertices) for p in s.data.polygons]); hitp = tree.ray_cast(Vector((0, -1, M.pit + .015)), Vector((0, 1, 0))); bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=10, radius=1); me = bpy.data.meshes.new('gem'); bm.to_mesh(me); bm.free(); me.uv_layers.new(name=s.data.uv_layers.active.name)
    for v in me.vertices: v.co = hitp[0] + Vector((v.co.x * .0125, v.co.y * .0065, v.co.z * .0170))
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); g = bpy.data.objects.new('gem', me); bpy.context.scene.collection.objects.link(g); g.parent = rig; g.vertex_groups.new(name='spine01').add(range(len(me.vertices)), 1, 'REPLACE')
    m = bpy.data.materials.new('suit_gem'); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value = (.03, .22, .12, 1); b.inputs['Roughness'].default_value = .12; me.materials.append(m)
    return join('human_outfit', [s, g])


def gloves(M, P, hit, rgb):
    """駕駛服的手套：直接畫在手的皮膚上，手指的粗細不變，握方向盤的計算照舊"""
    t, _ = M.along(P[..., :3]); on = ss(1.86, 1.88, t) * (np.abs(P[..., 0]) > M.elbow[0]) * hit; tip = ss(.0, 1, on); return mix(rgb, np.array([.86, .865, .885], np.float32), tip[..., None]), on


def join(name, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join(); o = objs[0]; o.name = o.data.name = name; return o


MAKE = {'street': street, 'pilot': pilot}
