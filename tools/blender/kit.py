"""
Blender 造車的共用工具（背景模式）。
座標沿用遊戲：x 向左（駕駛座側）、y 向上、z 向前，單位公尺，y = 0 是地面；G() 換成 Blender 的 Z 向上。
"""
import math
import bpy, bmesh
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

G = lambda p: (p[0], -p[2], p[1])
UNG = lambda p: (p[0], p[2], -p[1])


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def curve(pts):
    """單調三次內插（不會過衝）：[(z, 值)…]，z 由大到小或由小到大都可以"""
    pts = sorted(pts)
    x = np.array([p[0] for p in pts], float); y = np.array([p[1] for p in pts], float)
    h = np.diff(x); d = np.diff(y) / h
    m = np.zeros(len(x)); m[0], m[-1] = d[0], d[-1]
    for i in range(1, len(x) - 1):
        if d[i - 1] * d[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    def f(q):
        q = min(max(q, x[0]), x[-1])
        i = min(len(h) - 1, max(0, int(np.searchsorted(x, q) - 1)))
        t = (q - x[i]) / h[i]
        return float((2 * t**3 - 3 * t**2 + 1) * y[i] + (t**3 - 2 * t**2 + t) * h[i] * m[i] + (3 * t**2 - 2 * t**3) * y[i + 1] + (t**3 - t**2) * h[i] * m[i + 1])
    return f


def smooth(a, b, x):
    t = min(1, max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def obj(name, verts, faces, mat=None, parent=None, game=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([G(v) if game else tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.validate()
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    if mat: me.materials.append(mat)
    if parent: o.parent = parent
    return o


def empty(name, at=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(o)
    o.location = G(at)
    if parent: o.parent = parent
    return o


def mod(o, kind, **kw):
    m = o.modifiers.new(kind.lower(), kind)
    for k, v in kw.items(): setattr(m, k, v)
    return m


def bake(o):
    """套用全部修改器"""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    old = o.data
    o.modifiers.clear()
    o.data = me
    if old.users == 0: bpy.data.meshes.remove(old)
    return o


def copy(o, name):
    c = o.copy(); c.data = o.data.copy(); c.name = name; c.data.name = name
    bpy.context.scene.collection.objects.link(c)
    return c


def remove(*objs):
    for o in objs:
        me = o.data
        bpy.data.objects.remove(o)
        if me and me.users == 0 and isinstance(me, bpy.types.Mesh): bpy.data.meshes.remove(me)


def recalc(o, inside=False):
    bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if inside: bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free()
    return o


def crease(o, edges, value):
    """edges：{(頂點, 頂點)}"""
    at = o.data.attributes.get('crease_edge') or o.data.attributes.new('crease_edge', 'FLOAT', 'EDGE')
    for e in o.data.edges:
        a, b = e.vertices
        if (a, b) in edges or (b, a) in edges: at.data[e.index].value = value


def shade(o, on=True):
    o.data.polygons.foreach_set('use_smooth', [on] * len(o.data.polygons))
    return o


def boolean(o, cutter, op='DIFFERENCE', keep=False, solver='MANIFOLD'):
    before = len(o.data.polygons)
    m = mod(o, 'BOOLEAN', operation=op, object=cutter, solver=solver)
    bake(o)
    if not len(o.data.polygons) and before: print('!! 布林運算變成空的', o.name, cutter.name)
    if not keep: remove(cutter)
    return o


# ── 2D 輪廓 ──
def offset_poly(pts, d):
    """多邊形往外推 d（負的往內）。pts 逆時針或順時針都可以"""
    p = np.array(pts, float)
    area = 0.5 * np.sum(p[:, 0] * np.roll(p[:, 1], -1) - np.roll(p[:, 0], -1) * p[:, 1])
    s = 1 if area > 0 else -1
    out = []
    for i in range(len(p)):
        a, b, c = p[i - 1], p[i], p[(i + 1) % len(p)]
        u = (b - a) / (np.linalg.norm(b - a) or 1); v = (c - b) / (np.linalg.norm(c - b) or 1)
        n1 = np.array([u[1], -u[0]]) * s; n2 = np.array([v[1], -v[0]]) * s
        k = n1 + n2; q = float(k @ n1)
        out.append(b + k * (d / max(0.35, q)))
    return [tuple(q) for q in out]


def round_poly(pts, r, n=6):
    """轉角圓角；r 可以是每個角各自的半徑"""
    p = [np.array(q, float) for q in pts]
    out = []
    for i, b in enumerate(p):
        a, c = p[i - 1], p[(i + 1) % len(p)]
        rr = r[i] if isinstance(r, (list, tuple)) else r
        u, v = a - b, c - b
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        u, v = u / lu, v / lv
        ang = math.acos(max(-1, min(1, float(u @ v))))
        t = min(rr / max(1e-6, math.tan(ang / 2)), 0.48 * lu, 0.48 * lv)
        if rr <= 0 or ang > 3.1: out.append(tuple(b)); continue
        s, e = b + u * t, b + v * t
        for k in range(n + 1):
            w = k / n
            out.append(tuple((1 - w) ** 2 * s + 2 * w * (1 - w) * b + w * w * e))
    return out


def dense(pts, step=0.02, closed=True):
    out = []
    n = len(pts)
    for i in range(n if closed else n - 1):
        a, b = np.array(pts[i], float), np.array(pts[(i + 1) % n], float)
        k = max(1, int(np.linalg.norm(b - a) / step))
        out += [tuple(a + (b - a) * j / k) for j in range(k)]
    if not closed: out.append(tuple(pts[-1]))
    return out


def prism(name, pts, axis, a, b, mat=None):
    """把 2D 輪廓沿 axis 從 a 拉到 b。axis x：輪廓是 (z, y)；axis y：(x, z)；axis z：(x, y)"""
    to = {'x': lambda p, t: (t, p[1], p[0]), 'y': lambda p, t: (p[0], t, p[1]), 'z': lambda p, t: (p[0], p[1], t)}[axis]
    n = len(pts)
    v = [to(p, a) for p in pts] + [to(p, b) for p in pts]
    f = [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return recalc(obj(name, v, f, mat))


# ── 曲面零件 ──
def sweep(name, path, section, mat=None, closed=False, up=(0, 1, 0), caps=True, scale=None):
    """沿 path 掃出 section（局部 (側向, 向上) 座標）；scale(t) 回傳倍率"""
    P = [np.array(p, float) for p in path]
    n, m = len(P), len(section)
    U = np.array(up, float)
    v = []
    for i, p in enumerate(P):
        t = (P[(i + 1) % n] - P[i - 1]) if closed else P[min(i + 1, n - 1)] - P[max(i - 1, 0)]
        t = t / (np.linalg.norm(t) or 1)
        s = np.cross(U, t); s /= np.linalg.norm(s) or 1
        w = np.cross(t, s)
        k = scale(i / max(1, n - 1)) if scale else 1
        v += [tuple(p + s * a * k + w * b * k) for a, b in section]
    f = []
    for i in range(n if closed else n - 1):
        for j in range(m):
            a, b = i * m + j, i * m + (j + 1) % m
            c, d = ((i + 1) % n) * m + (j + 1) % m, ((i + 1) % n) * m + j
            f.append((a, b, c, d))
    if caps and not closed: f += [tuple(range(m)), tuple(range((n - 1) * m, n * m))]
    return recalc(obj(name, v, f, mat))


circle = lambda r, n=12: [(math.cos(2 * math.pi * i / n) * r, math.sin(2 * math.pi * i / n) * r) for i in range(n)]


def tube(name, path, r, mat=None, n=12, closed=False, **kw):
    return shade(sweep(name, path, circle(r, n), mat, closed, **kw))


def bez(pts, n=24):
    """Catmull-Rom 曲線"""
    P = [np.array(p, float) for p in pts]
    P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        for k in range(n):
            t = k / n
            a, b, c, d = P[i - 1:i + 3]
            out.append(tuple(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3)))
    out.append(tuple(P[-2]))
    return out


def lathe(name, profile, seg=96, mat=None, axis='x', closed=False):
    """輪廓 (半徑, 軸向) 繞 axis 旋轉"""
    n = len(profile)
    v, f = [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        for r, h in profile:
            c, s = math.cos(a) * r, math.sin(a) * r
            v.append({'x': (h, c, s), 'y': (c, h, s), 'z': (c, s, h)}[axis])
    for i in range(seg):
        for j in range(n if closed else n - 1):
            a, b = i * n + j, i * n + (j + 1) % n
            c, d = ((i + 1) % seg) * n + (j + 1) % n, ((i + 1) % seg) * n + j
            f.append((a, b, c, d))
    o = obj(name, v, f, mat)
    if any(r == 0 for r, _ in profile):  # 軸心上的點合併
        bm = bmesh.new(); bm.from_mesh(o.data)
        k = {'x': (1, 2), 'y': (0, 1), 'z': (0, 2)}[axis]
        bmesh.ops.remove_doubles(bm, verts=[v for v in bm.verts if abs(v.co[k[0]]) + abs(v.co[k[1]]) < 1e-7], dist=1e-6)
        bm.to_mesh(o.data); bm.free()
    return shade(recalc(o))


def box(name, size, at, mat=None, r=0.004, seg=2, rot=None, parent=None):
    """圓角方塊：只用在按鍵、開關這類小零件"""
    w, h, d = (s / 2 for s in size)
    v = [(x * w, y * h, z * d) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]
    o = recalc(obj(name, v, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], mat))
    if r: mod(o, 'BEVEL', width=min(r, min(size) * 0.49), segments=seg, limit_method='NONE'); bake(o)
    shade(o)
    weighted(o)
    o.location = G(at)
    if rot: o.rotation_euler = (rot[0], -rot[2], rot[1])
    if parent: o.parent = parent
    return o


def weighted(o):
    mod(o, 'WEIGHTED_NORMAL', keep_sharp=True, weight=80)
    return bake(o)


def apply_transform(o):
    o.data.transform(o.matrix_basis); o.matrix_basis.identity()
    return o


def join(name, objs):
    """合併成一個物件（位置已經套用）；材質保留各自的"""
    objs = [o for o in objs if o]
    for o in objs: apply_transform(o)
    base = objs[0]
    if len(objs) > 1:
        with bpy.context.temp_override(active_object=base, selected_editable_objects=objs, selected_objects=objs):
            bpy.ops.object.join()
    base.name = name; base.data.name = name
    return base


def mirrored(o, name):
    """左右對稱的另一個（網格直接翻過去，法線正確）"""
    c = copy(o, name)
    me = c.data
    normals = None
    if me.has_custom_normals:
        a = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get('vector', a); normals = a.reshape(-1, 3)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co[0::3] *= -1; me.vertices.foreach_set('co', co)
    if normals is not None:
        key = [None] * len(me.loops)
        for p in me.polygons:
            for li in p.loop_indices: key[li] = (p.index, me.loops[li].vertex_index)
        table = {k: normals[i] * (-1, 1, 1) for i, k in enumerate(key)}
    me.flip_normals()
    if normals is not None:
        out = np.zeros_like(normals)
        for p in me.polygons:
            for li in p.loop_indices: out[li] = table[(p.index, me.loops[li].vertex_index)]
        me.normals_split_custom_set([tuple(v) for v in out])
    c.location.x *= -1
    return c


class Skin:
    """完整、還沒切開的曲面：切完的鈑件向它取法線，反光才會連續"""
    def __init__(self, o):
        me = o.data
        self.verts = [v.co.copy() for v in me.vertices]
        self.faces = [tuple(p.vertices) for p in me.polygons]
        self.normals = [v.normal.copy() for v in me.vertices]
        self.tree = BVHTree.FromPolygons(self.verts, self.faces)

    def normal(self, i, p):
        f = self.faces[i]
        w = [1 / (1e-6 + (self.verts[k] - p).length_squared) for k in f]
        n = Vector()
        for k, q in zip(f, w): n += self.normals[k] * q
        return n.normalized()

    def cast(self, a, d):
        """遊戲座標：從 a 往 d 方向第一個碰到的點與法線"""
        hit = self.tree.ray_cast(Vector(G(a)), Vector(G(d)).normalized())
        return (UNG(hit[0]), UNG(self.normal(hit[2], hit[0]))) if hit[0] else None

    def side(self, z, y): 
        h = self.cast((3, y, z), (-1, 0, 0)); return h[0][0] if h else 0
    def top(self, x, z):
        h = self.cast((x, 3, z), (0, -1, 0)); return h[0][1] if h else 0

    def fit(self, o, reach=0.0025, sharp=40):
        """鈑件外表面的法線換成原曲面的；切口與內側用面積加權法線"""
        weighted(shade(o))
        me = o.data
        base = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get('vector', base); base = base.reshape(-1, 3)
        cache = {}
        lim = math.cos(math.radians(sharp))
        for p in me.polygons:
            for li in p.loop_indices:
                vi = me.loops[li].vertex_index
                if vi not in cache:
                    co = me.vertices[vi].co
                    q, _, i, d = self.tree.find_nearest(co)
                    cache[vi] = self.normal(i, q) if d is not None and d < reach else None
                n = cache[vi]
                if n is not None and p.normal.dot(n) > lim: base[li] = n
        me.normals_split_custom_set([tuple(v) for v in base])
        return o


def tris(objs=None):
    n = 0
    for o in objs or bpy.context.scene.objects:
        if o.type == 'MESH' and not o.hide_render: n += sum(len(p.vertices) - 2 for p in o.data.polygons)
    return n
