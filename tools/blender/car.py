"""造車的共用零件：鈑件切割、輪拱、燈槽、縫線、內裝曲面、匯出與檢查圖。每台車的造型在 <車名>*.py"""
import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
from mathutils.geometry import delaunay_2d_cdt
from mats import Mats
import look

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
opt = lambda k, d=None: ARGV[ARGV.index(k) + 1] if k in ARGV else d
LOD = int(opt('--lod', 0))
GAP = .0036                       # 鈑件縫 3.6 mm
SEG = [96, 56, 36, 22][LOD]       # 圓形零件的分段
FINE = LOD <= 1
T0 = time.time()
say = lambda *a: print(f'[{time.time() - T0:5.1f}s]', *a, flush=True)
by_lod = lambda *v: v[LOD]


def inside(p, poly):
    r = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i - 1], poly[i]
        if (y1 > p[1]) != (y2 > p[1]) and p[0] < (x2 - x1) * (p[1] - y1) / (y2 - y1) + x1: r = not r
    return r


def flip(pts): return [(-x, y) for x, y in reversed(pts)]


class Body:
    """由連續曲面切出的鈑件"""
    def __init__(self, m, skin, wall=.016):
        """skin(levels) 回傳完整的車身曲面"""
        self.m, self.make = m, skin
        full = skin([4, 3, 3, 2][LOD])
        ref = skin(4); self.skin = Skin(ref); remove(ref)
        self.solid = full
        self.shell = self.hollow('body_shell', wall)
        self.parts = {}

    def offset(self, d, level=3):
        o = self.make(min(level, 2))
        n = [v.normal.copy() for v in o.data.vertices]
        for v, k in zip(o.data.vertices, n): v.co -= k * d
        return o

    def hollow(self, name, t, at=0):
        o = copy(self.solid, name) if not at else self.offset(at, 3)
        o.name = name
        return boolean(o, self.offset(at + t))

    def cutter(self, pts, axis, span, d): return prism('cut', offset_poly(pts, d), axis, *span)

    def take(self, name, pts, axis, span, gap=GAP, frm=None, mat=None, both=False):
        """切出一塊鈑件（四周留縫），原處留下對應的洞"""
        src = frm or self.shell
        for s, p in ([(1, pts)] if not both else [(1, pts), (-1, pts)]):
            sp = span if s > 0 else (-span[1], -span[0])
            piece = copy(src, name if not both else f'{name}_{"L" if s > 0 else "R"}')
            boolean(piece, self.cutter(p, axis, sp, -gap / 2), 'INTERSECT')
            boolean(src, self.cutter(p, axis, sp, gap / 2))
            if mat: piece.data.materials.clear(); piece.data.materials.append(mat)
            self.parts[piece.name] = piece
        return piece

    def cut(self, pts, axis, span, frm=None, both=False):
        for s in ((1, -1) if both else (1,)):
            p, sp = pts, span
            if s < 0:
                if axis == 'x': sp = (-span[1], -span[0])
                else: p = flip(pts)
            boolean(frm or self.shell, prism('cut', p, axis, *sp))

    def groove(self, path, w, d, frm=None):
        """沿著曲面挖一條槽"""
        boolean(frm or self.shell, sweep('g', path, [(-w / 2, -d), (w / 2, -d), (w / 2, d), (-w / 2, d)], caps=True))

    def side_path(self, zy, s=1, out=0):
        r = []
        for z, y in zy:
            h = self.skin.cast((3 * s, y, z), (-s, 0, 0))
            if h: r.append(tuple(np.array(h[0]) + np.array(h[1]) * out))
        return r

    def top_path(self, xz, out=0):
        r = []
        for x, z in xz:
            h = self.skin.cast((x, 3, z), (0, -1, 0))
            if h: r.append(tuple(np.array(h[0]) + np.array(h[1]) * out))
        return r

    def front_path(self, xy, out=0, back=False):
        r = []
        for x, y in xy:
            h = self.skin.cast((x, y, -4 if back else 4), (0, 0, 1 if back else -1))
            if h: r.append(tuple(np.array(h[0]) + np.array(h[1]) * out))
        return r

    def panel(self, name, pts, axis, mat, out=.0, t=.006, s=1, step=.02, r=0, parent=None):
        """貼著曲面的面板：輪廓投影到曲面，out 往外推，有厚度"""
        p = dense(round_poly(pts, r) if r else pts, step)
        p = [q for i, q in enumerate(p) if math.dist(q, p[i - 1]) > 2e-4]
        cast = {'x': lambda a: self.skin.cast((3 * s, a[1], a[0]), (-s, 0, 0)), 'y': lambda a: self.skin.cast((a[0], 3, a[1]), (0, -1, 0)),
                'z': lambda a: self.skin.cast((a[0], a[1], 4 * s), (0, 0, -s))}[axis]
        # 邊界加上內部格點，做約束三角化
        xs, ys = [q[0] for q in p], [q[1] for q in p]
        g = [(x, y) for x in np.arange(min(xs) + step / 2, max(xs), step) for y in np.arange(min(ys) + step / 2, max(ys), step)
             if inside((x, y), p) and min(math.dist((x, y), q) for q in p) > step * .45]
        n = len(p)
        co, _, tri, *_ = delaunay_2d_cdt([Vector(q) for q in p + g], [], [list(range(n))], 1, 1e-6)
        vs = []
        for q in co:
            h = cast((q.x, q.y)) or ((0, 0, 0), (0, 1, 0))
            vs.append(G(np.array(h[0]) + np.array(h[1]) * out))
        bm = bmesh.new(); vv = [bm.verts.new(v) for v in vs]
        for f3 in tri: bm.faces.new([vv[i] for i in f3])
        me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
        o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o); me.materials.append(mat)
        if parent: o.parent = parent
        # 法線朝外
        recalc(o)
        c = UNG(me.polygons[0].center); n = cast({'x': (c[2], c[1]), 'y': (c[0], c[2]), 'z': c[:2]}[axis])
        if n and me.polygons[0].normal.dot(Vector(G(n[1]))) < 0: me.flip_normals()
        mod(o, 'SOLIDIFY', thickness=t, offset=-1)
        bake(o)
        return shade(o)


CJK = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'   # 中文字的輪廓（文泉驛正黑）


def text(name, s, size, mat, depth=.0004, align='CENTER'):
    c = bpy.data.curves.new(name, 'FONT'); c.body = s
    if not s.isascii(): c.font = bpy.data.fonts.load(CJK, check_existing=True)
    c.size = size; c.extrude = depth; c.align_x = align; c.align_y = 'CENTER'; c.resolution_u = 2
    o = bpy.data.objects.new(name, c); bpy.context.scene.collection.objects.link(o)
    me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(o); bpy.data.curves.remove(c)
    me.materials.clear(); me.materials.append(mat)
    q = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(q)
    return q


def decal(b, s, size, at, axis, mat, side=1, turn=0, out=.0009, step=.012):
    """貼合車身的文字：每個頂點投影到曲面上"""
    o = text('decal', s, size, mat, 0); bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    for _ in range(6):
        long = [e for e in bm.edges if e.calc_length() > step]
        if not long: break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1); bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    c, q = math.cos(turn), math.sin(turn)
    for v in bm.verts:
        x, y = v.co.x * c - v.co.y * q, v.co.x * q + v.co.y * c
        if axis == 'x': h = b.skin.cast((3 * side, at[1] + y, at[0] - side * x), (-side, 0, 0))
        else: h = b.skin.cast((at[0] - x, 3, at[1] + y), (0, -1, 0)) if axis == 'y' else None
        if h: v.co = G(tuple(np.array(h[0]) + np.array(h[1]) * out))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        h = b.skin.tree.find_nearest(f.calc_center_median())
        if f.normal.dot(b.skin.normal(h[2], h[0])) < 0: f.normal_flip()
    bm.to_mesh(o.data); bm.free(); return shade(o)


def offset_poly_line(p, w):
    """折線加寬成細長的多邊形"""
    q = [np.array(a, float) for a in p]; L, Rr = [], []
    for i, a in enumerate(q):
        t = q[min(i + 1, len(q) - 1)] - q[max(i - 1, 0)]; t /= np.linalg.norm(t); n = np.array([-t[1], t[0]]) * w / 2
        L.append(tuple(a + n)); Rr.append(tuple(a - n))
    return L + Rr[::-1]


def _mx(o):
    o.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))); o.data.flip_normals(); return o


def ring_text(m, s, r, x, size):
    o = text('tyre_text', s * 2, size, m.knob, .0005)
    xs = [v.co.x for v in o.data.vertices]; w = max(xs) - min(xs)
    for v in o.data.vertices:
        a = -v.co.x / w * 2 * math.pi * .98; q = r + v.co.y
        v.co = G((x + v.co.z, math.cos(a) * q, math.sin(a) * q))
    return recalc(o)


def duct(b, name, pts, axis, depth, mat, s=1, step=.02, sink=.004):
    """進氣口的內壁：由曲面往內延伸"""
    p = dense(pts, step)
    d = np.array({'z': (0, 0, -1 * s), 'x': (-1 * s, 0, 0)}[axis], float)
    a = []
    for q in p:
        o = (q[0], q[1], 4 * s) if axis == 'z' else (3 * s, q[1], q[0])
        h = b.skin.cast(o, d)
        a.append(np.array(h[0]) + d * sink if h else None)
    good = [x for x in a if x is not None]
    a = [x if x is not None else good[0] for x in a]
    n = len(a)
    c = np.mean(a, axis=0)
    v = [tuple(x) for x in a] + [tuple(c + (x - c) * .93 + d * depth) for x in a]
    o = obj(name, v, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], mat)
    mod(o, 'SOLIDIFY', thickness=.002, offset=0); bake(o)
    return shade(o)


def honeycomb(b, name, poly, cell, depth, mat, back=False, stretch=1.6):
    """蜂巢網：依曲面往內 depth"""
    s = -1 if back else 1
    big = offset_poly(poly, cell * .6)
    xs, ys = [p[0] for p in big], [p[1] for p in big]
    v, f = [], []
    j, y = 0, min(ys)
    k = 1 if FINE else 1.8
    cell *= k
    zc = {}
    def z(x, y):
        q = (round(x, 2), round(y, 2))
        if q not in zc:
            h = b.skin.cast((q[0], q[1], 4 * s), (0, 0, -s)); zc[q] = h[0][2] if h else 1.98 * s
        return zc[q] - depth * s
    while y < max(ys):
        x = min(xs) + (cell * stretch * .866 if j % 2 else 0)
        while x < max(xs):
            if inside((x, y), big):
                q = len(v)
                for r, dz in ((1.0, 0), (.86, 0), (.80, -.012 * s)):
                    for i in range(6):
                        a = math.pi / 6 + i * math.pi / 3
                        px, py = x + math.cos(a) * cell * r * stretch, y + math.sin(a) * cell * r
                        v.append((px, py, z(px, py) + dz))
                for a in range(2):
                    for i in range(6):
                        g = (q + a * 6 + i, q + a * 6 + (i + 1) % 6, q + a * 6 + 6 + (i + 1) % 6, q + a * 6 + 6 + i)
                        f.append(g if s > 0 else g[::-1])
            x += cell * stretch * 1.732
        y += cell * 1.5; j += 1
    return obj(name, v, f, mat)


def ribbon(name, path, w, t, mat, up=(0, 1, 0)):
    """圓角的細長條"""
    a, c = w / 2, t / 2
    k = min(a, c) * .5
    return shade(sweep(name, path, [(-a, -c + k), (-a + k, -c), (a - k, -c), (a, -c + k), (a, c - k), (a - k, c), (-a + k, c), (-a, c - k)], mat, up=up))


def airfoil(chord, t, n=14):
    """翼剖面 (弦向, 厚度)，前緣在 +"""
    up = []
    for i in range(n + 1):
        x = (1 - math.cos(math.pi * i / n)) / 2
        y = 5 * t * (.2969 * x**.5 - .126 * x - .3516 * x**2 + .2843 * x**3 - .1036 * x**4)
        up.append((x, y - .035 * math.sin(math.pi * x)))
    lo = [(x, -(y + .035 * math.sin(math.pi * x)) * .55 - .035 * math.sin(math.pi * x)) for x, y in up]
    return [((.35 - x) * chord, y * chord) for x, y in up + lo[-2:0:-1]]


def subd(o, levels=2):
    mod(o, 'SUBSURF', levels=levels, render_levels=levels); bake(o); return shade(o)


def surf(name, rows, mat, thick=0, levels=None, close=False, offset=-1):
    """控制點格 → 細分曲面"""
    n = len(rows[0]); v = [tuple(p) for r in rows for p in r]
    f = [(j * n + i, j * n + (i + 1) % n, (j + 1) * n + (i + 1) % n, (j + 1) * n + i) for j in range(len(rows) - 1) for i in range(n if close else n - 1)]
    o = obj(name, v, f, mat)
    recalc(o)
    if thick: mod(o, 'SOLIDIFY', thickness=thick, offset=offset); bake(o)
    return subd(o, levels if levels is not None else [2, 2, 1, 1][LOD])


def stitch(paths, m, lift=.0006, pitch=.0085, mat=None):
    """縫線：一針一針的真實幾何"""
    if LOD > 1: return []
    if LOD == 1: pitch *= 2.2
    v, f = [], []
    for path in paths:
        P = np.array(path, float); d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
        for s in np.arange(0, d[-1] - pitch, pitch):
            a, b = (np.array([np.interp(q, d, P[:, k]) for k in range(3)]) for q in (s, s + pitch * .66))
            t = b - a; L = np.linalg.norm(t)
            if L < 1e-5: continue
            t /= L; u = np.cross(t, (.31, .87, .39)); u /= np.linalg.norm(u); w = np.cross(t, u); r = .00075; i = len(v)
            c = (a + b) / 2
            v += [tuple(a), *(tuple(c + (u * x + w * y) * r) for x, y in ((1, 0), (0, 1), (-1, 0), (0, -1))), tuple(b)]
            f += [(i, i + 1 + k, i + 1 + (k + 1) % 4) for k in range(4)] + [(i + 5, i + 1 + (k + 1) % 4, i + 1 + k) for k in range(4)]
    return [obj('stitch', v, f, mat or m.stitch)] if v else []


def drop(o, pts, d=(0, -1, 0), far=.5, lift=.0008):
    """把線投影到物件表面"""
    me = o.data
    tree = BVHTree.FromPolygons([o.matrix_basis @ v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons])
    D = Vector(G(d)).normalized(); out = []
    for p in pts:
        h = tree.ray_cast(Vector(G(p)) - D * far, D)
        if h[0]: out.append(UNG(h[0] - D * lift))
    return out


def place(o, at, look=None, tilt=0, yaw=0):
    """朝駕駛的面板：正面是本地 +Z（Blender 文字平面），tilt 往上仰、yaw 往駕駛轉"""
    o.matrix_basis = Matrix.Translation(G(at)) @ facing(tilt, yaw) @ o.matrix_basis
    return o


def facing(tilt=0, yaw=0):
    """文字平面 (x 右, y 上, z 正面) → 面向車尾（駕駛）；tilt 0 是直立，90 度是平躺朝上"""
    # 駕駛看出去的右邊是遊戲 -x，也就是 Blender -x；上是 +z；正面是遊戲 -z = Blender +y
    base = Matrix(((-1, 0, 0), (0, 0, 1), (0, 1, 0))).to_4x4()
    return Matrix.Rotation(yaw, 4, 'Z') @ Matrix.Rotation(tilt, 4, 'X') @ base


def label(s, size, at, mat, tilt=0, yaw=0):
    return place(text('label', s, size, mat, .0002), at, tilt=tilt, yaw=yaw) if FINE else None


def strap(p, w, mat):
    """左右方向保持水平的織帶"""
    P = [np.array(q) for q in bez(p, 4)]; v = []
    for i, q in enumerate(P):
        for e in (-1, -.92, .92, 1): v.append((q[0] + e * w / 2, q[1], q[2]))
    o = recalc(obj('harness', v, [(i * 4 + j, i * 4 + j + 1, i * 4 + j + 5, i * 4 + j + 4) for i in range(len(P) - 1) for j in range(3)], mat))
    mod(o, 'SOLIDIFY', thickness=.0022, offset=0); bake(o)
    return shade(o)


def _flip(o): o.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))); o.data.flip_normals()


def box_uv(o):
    """有貼圖的材質：依面的方向投影，單位是公尺 ÷ 貼圖大小"""
    me = o.data
    tile = [s.get('tile', 0) if s else 0 for s in me.materials]
    if not any(tile) or me.uv_layers: return
    uv = me.uv_layers.new(name='UVMap').data
    for p in me.polygons:
        t = tile[p.material_index] or 1
        n = [abs(c) for c in p.normal]; a = n.index(max(n))
        i, j = [(1, 2), (0, 2), (0, 1)][a]
        for l in p.loop_indices:
            c = me.vertices[me.loops[l].vertex_index].co; uv[l].uv = (c[i] / t, c[j] / t)


# ── 以下是赤雷、風城、玄武共用的 ──────────────────────────────

LINE_ORDER = ('center', 'inner', 'rail', 'belt', 'crest', 'shoulder', 'mid', 'low', 'rocker', 'under', 'keel')


def cage_skin(spec):
    """特徵線 → 半邊控制網格 → Mirror + Subdivision Surface。
    spec：lines（同夜刃）、z、crease、ring（橫向的折線 {第幾排: 強度}）、arrow（車頭、車尾俯視往後收的量）、chin、cut（下緣內收）"""
    lines, Z = spec['lines'], sorted(spec['z'], reverse=True)
    f = [(curve([(z, x) for z, x, _ in lines[n]]), curve([(z, y) for z, _, y in lines[n]])) for n in LINE_ORDER]
    n, (af, ar), w = len(LINE_ORDER), spec['arrow'], spec['half']

    def make(levels):
        v, q = [], []
        for z in Z:
            for name, (fx, fy) in zip(LINE_ORDER, f):
                x = fx(z); k = (x / w) ** 2
                v.append((x, fy(z), z - af * k * smooth(Z[0] - .8, Z[0], z) + ar * k * smooth(Z[-1] + .7, Z[-1], z)
                          - spec['chin'].get(name, 0) * smooth(Z[0] - .55, Z[0], z) + spec['cut'].get(name, 0) * smooth(Z[-1] + .5, Z[-1], z)))
        for i in range(len(Z) - 1):
            for j in range(n - 1):
                a = i * n + j; q.append((a, a + 1, a + n + 1, a + n))
        for e in (0, (len(Z) - 1) * n):
            for i in range(n // 2):
                a, b, c, d = i, i + 1, n - 2 - i, n - 1 - i
                q.append(tuple(e + k for k in ((a, b, c, d) if b != c else (a, b, d))))
        o = obj('body_cage', v, q)
        for name, k in spec['crease'].items():
            j = LINE_ORDER.index(name); crease(o, {(i * n + j, (i + 1) * n + j) for i in range(len(Z) - 1)}, k)
        for i, k in {0: spec.get('end', .75), len(Z) - 1: spec.get('end', .75), **spec.get('ring', {})}.items(): crease(o, {(i * n + j, i * n + j + 1) for j in range(n - 1)}, k)
        recalc(o)
        mod(o, 'MIRROR', use_clip=True, merge_threshold=.0005); mod(o, 'SUBSURF', levels=levels, render_levels=levels)
        bake(o); recalc(o); shade(o); o.name = o.data.name = 'skin'
        return o
    return make


def feature(spec, name, axis='y'):
    return curve([(z, y if axis == 'y' else x) for z, x, y in spec['lines'][name]])


along = lambda f, a, b, n=16, d=0: [(a + (b - a) * i / n, f(a + (b - a) * i / n) + d) for i in range(n + 1)]
tidy = lambda p, e=.004: [q for i, q in enumerate(p) if i == 0 or math.dist(q, p[i - 1]) > e]


def windshield(rail_x, z0, z1, bow0, bow1, inset=.036, n=14):
    """前擋的俯視輪廓：兩側沿 A 柱，上下緣是弧線（bow：中央往前凸的量）"""
    side = [(rail_x(z) - inset, z) for z in np.linspace(z0, z1, n)]
    a, b = side[0], side[-1]
    top = [(x, z1 + bow1 * (1 - (x / b[0]) ** 2)) for x in np.linspace(b[0], -b[0], 13)[1:-1]]
    low = [(x, z0 + bow0 * (1 - (x / a[0]) ** 2)) for x in np.linspace(-a[0], a[0], 17)[1:-1]]
    return side + top + [(-x, z) for x, z in reversed(side)] + low


def trim_card(o, s, rail, low, d=.068):
    """門板上半部多切到的前擋曲面拿掉：比 A 柱還靠裡面的都不要"""
    import bmesh
    q = bmesh.new(); q.from_mesh(o.data)
    bad = [f for f in q.faces if (lambda c: c[1] > low and s * c[0] < rail(c[2]) - d)(UNG(f.calc_center_median()))]
    bmesh.ops.delete(q, geom=bad, context='FACES'); q.to_mesh(o.data); q.free()


class Shell(Body):
    """車殼：曲面、輪拱、玻璃、鈑件的共同步驟"""
    def __init__(self, m, spec, wall=.016):
        super().__init__(m, cage_skin(spec), wall)
        self.spec = spec; S = self.skin
        A, R, TX = spec['axle'], spec['r'], spec['tx']; x0 = TX - .335; W = R + spec.get('gap', .038)
        def well(z, s, r, seg):
            c = lathe('well', [(0, x0), (r - .188, x0), (r - .058, x0 + .10), (r - .018, x0 + .18), (r, x0 + .22), (r, 1.4), (0, 1.4)], seg); c.location = G((0, R, z)); apply_transform(c)
            return c if s > 0 else _mx(c)
        self.liner = None
        for z in (A, -A):
            for s in (1, -1):
                c = well(z, s, W, 96 if FINE else 40); boolean(self.solid, copy(c, 'w2')); boolean(self.shell, c)
        l = self.liner = self.hollow('liner', .004, wall + .0015); l.data.materials.clear(); l.data.materials.append(m.liner)
        self.wells = []
        low = spec['low']
        for z in (A, -A):
            for s in (1, -1):
                boolean(l, well(z, s, W - .002, 64))
                w = lathe('arch_liner', [(0, x0 + .005), (W - .191, x0 + .005), (W - .061, x0 + .103), (W - .021, x0 + .183), (W - .004, x0 + .223), *((W - .004, x) for x in np.linspace(x0 + .30, spec['half'] + .06, 4))], 64 if FINE else 28, m.liner)
                w.location = G((0, R, z)); apply_transform(w)
                self.wells.append(w if s > 0 else _mx(w))
        for w in self.wells:
            bm = bmesh.new(); bm.from_mesh(w.data); kill = []
            for v in bm.verts:
                x, y, z = UNG(v.co); sx = S.side(z, y)
                if abs(x) > TX - .13 and (sx == 0 or abs(x) > sx - .012):
                    if sx > TX - .11: v.co = G(((sx - .012) * (1 if x > 0 else -1), y, z))
                    else: kill.append(v)
                elif y < low: kill.append(v)
            bmesh.ops.delete(bm, geom=kill, context='VERTS'); bm.to_mesh(w.data); bm.free()
            mod(w, 'SOLIDIFY', thickness=.003, offset=0); bake(w); shade(w)
        self.shell.data.materials.clear(); self.shell.data.materials.append(m.paint)
        say('車殼與輪拱')

    def glass(self, tops=(), sides=(), backs=()):
        """玻璃：tops 由上往下切、sides 左右各一、backs 由後往前切；每項是 (名稱, 輪廓, 範圍)"""
        m = self.m
        thin = self.hollow('thin', .005); thin.data.materials.clear(); thin.data.materials.append(m.glass)
        jobs = [(n, p, 'y', sp) for n, p, sp in tops] + [(n, p, 'z', sp) for n, p, sp in backs]
        for n, p, (a, b) in sides: jobs += [(f'{n}_L', p, 'x', (a, b)), (f'{n}_R', p, 'x', (-b, -a))]
        for n, p, ax, sp in jobs:
            q = copy(thin, n); boolean(q, self.cutter(p, ax, sp, -GAP / 2), 'INTERSECT'); q.data.materials.clear(); q.data.materials.append(m.glass); self.parts[n] = q
            boolean(self.shell, self.cutter(p, ax, sp, GAP / 2)); boolean(self.liner, self.cutter(p, ax, sp, -.013))
        remove(thin); say('玻璃')

    def hole(self, pts, axis, span, both=False, liner=.004):
        """開口：燈槽、進氣口"""
        for s in ((1, -1) if both else (1,)):
            p, sp = (pts, span) if s > 0 else ((pts, (-span[1], -span[0])) if axis == 'x' else (flip(pts), span))
            boolean(self.shell, prism('c', p, axis, *sp)); boolean(self.liner, prism('c', offset_poly(p, liner), axis, *sp))

    def doors(self, pts, span):
        for k, s in (('L', 1), ('R', -1)):
            sp = span if s > 0 else (-span[1], -span[0])
            self.take(f'door_{k}', pts, 'x', sp); boolean(self.liner, self.cutter(pts, 'x', sp, -.022))

    def seams(self, lines, span):
        """鈑件分件線：lines 是 (z, y) 折線，左右都切"""
        for sp in (span, (-span[1], -span[0])):
            for p in lines: boolean(self.shell, prism('s', offset_poly_line(p, GAP), 'x', *sp))

    def seam_top(self, lines, span):
        for p in lines: boolean(self.shell, prism('s', offset_poly_line(p, GAP), 'y', *span))

    def finish(self):
        for n, o in {'body_shell': self.shell, **self.parts}.items():
            if LOD < 3:
                mod(o, 'BEVEL', width=.0011 if LOD == 0 else .0014, segments=2 if LOD == 0 else 1, limit_method='ANGLE', angle_limit=math.radians(50), use_clamp_overlap=True); bake(o)
            self.skin.fit(o)
        weighted(shade(self.liner)); remove(self.solid)
        say('鈑件', tris([self.shell, *self.parts.values()]))

    def arch(self, name, z, s, r0, r1, mat, out=.012, a0=-12, a1=192, t=.010, step=.022):
        """輪拱外擴飾板：沿輪拱的環帶，貼著曲面"""
        a = np.radians(np.linspace(a0, a1, 40)); R = self.spec['r']
        p = [(z + math.cos(q) * r1, R + math.sin(q) * r1) for q in a] + [(z + math.cos(q) * r0, R + math.sin(q) * r0) for q in a[::-1]]
        o = self.panel(name, p, 'x', mat, out=out, t=t, s=s, step=step)
        mod(o, 'BEVEL', width=.0025, segments=2, limit_method='ANGLE', angle_limit=math.radians(50)); bake(o)
        return weighted(o)

    def bolts(self, at, s, r=.006, h=.004, mat=None, axis='x', out=0):
        """六角螺栓：貼在曲面上、朝法線方向"""
        if not FINE: return []
        o = []
        for a, b in at:
            hit = self.skin.cast((3 * s, b, a), (-s, 0, 0)) if axis == 'x' else self.skin.cast((a, 3, b), (0, -1, 0)) if axis == 'y' else self.skin.cast((a, b, 4 * s), (0, 0, -s))
            if not hit: continue
            q = lathe('bolt', [(0, h), (r * .7, h), (r * .92, h * .75), (r, 0), (r * 1.35, 0), (r * 1.35, -.002)], 6, mat or self.m.metal, axis='z')
            q.data.transform(Matrix.Rotation(math.pi / 2, 4, 'X').inverted())  # 遊戲的 z 軸 → Blender 本地 z
            n = Vector(G(hit[1])); q.matrix_basis = Matrix.Translation(Vector(G(hit[0])) + n * out) @ n.to_track_quat('Z', 'Y').to_matrix().to_4x4(); o.append(q)
        return [join('bolts', o)] if o else []


def assemble(m, b, loose, doors, hinge):
    """外觀零件依材質合併；車門與門上的零件掛在軸心節點底下"""
    groups = {}
    for o in loose + b.wells: groups.setdefault(o.data.materials[0].name, []).append(o)
    for k, g in groups.items(): join('ext_' + k, g)
    for k, s in (('L', 1), ('R', -1)):
        node = empty(f'door_{k}_hinge', (s * hinge[0], hinge[1], hinge[2])); groups = {}
        for o in doors[k]:
            groups.setdefault(('mirror_' if o.name.startswith('mirror') else 'door_in_') + o.data.materials[0].name, []).append(o)
        for o in [b.parts[f'door_{k}'], *([b.parts[f'door_glass_{k}']] if f'door_glass_{k}' in b.parts else []), *(join(f'{n}_{k}', g) for n, g in groups.items())]:
            apply_transform(o); o.data.transform(Matrix.Translation(-node.location)); o.parent = node
    for o in bpy.context.scene.objects:
        if o.type != 'MESH': continue
        L = o.data.materials
        if len(L) > 1:   # 布林運算會多出空的材質格：都併回第一格
            o.data.polygons.foreach_set('material_index', [0] * len(o.data.polygons)); first = next(q for q in L if q); L.clear(); L.append(first)
        box_uv(o)


def put_wheels(m, spec, make):
    """make(rear) 回傳外側朝 +x 的零件；四個輪子共用網格"""
    A, R, TX = spec['axle'], spec['r'], spec['tx']
    for rear in (0, 1):
        src = make(rear)
        for k, s in (('L', 1), ('R', -1)):
            node = empty(f"wheel_{'R' if rear else 'F'}{k}", (s * TX, R, -A if rear else A))
            for o in src:
                q = o.copy(); q.name = o.name; bpy.context.scene.collection.objects.link(q); q.parent = node
                if s < 0: q.rotation_euler = (0, 0, math.pi)
        for o in src: bpy.data.objects.remove(o)


def put_calipers(m, spec, name, r=.176):
    A, R, TX = spec['axle'], spec['r'], spec['tx']
    for k, s, z in (('FL', 1, 1), ('FR', -1, 1), ('RL', 1, -1), ('RR', -1, -1)):
        node = empty(f'caliper_{k}', (s * TX, R, z * A)); a0 = math.pi if z > 0 else 0
        pts = [(-s * .015, math.sin(a0 + a) * r, math.cos(a0 + a) * r) for a in np.linspace(-.42, .42, 13)]
        o = weighted(shade(sweep('caliper', pts, round_poly([(-.034, -.040), (.034, -.040), (.034, .040), (-.034, .040)], .012, 3), m.caliper, up=(1, 0, 0)))); o.parent = node
        if FINE:
            t = text('caliper_text', name, .019, m.label, .0005)
            for v in t.data.vertices:
                a = a0 + (-v.co.x if s > 0 else v.co.x) / r; q = r + v.co.y; v.co = G((s * (.0275 + v.co.z), math.sin(a) * q, math.cos(a) * q))
            recalc(t); t.parent = node


def disc_parts(m, rear, r=.198):
    if LOD == 3: return []
    d = lathe('brake_disc', [(.075, -.03), (r, -.03), (r, 0), (.075, 0)], SEG, m.disc2 if rear else m.disc, closed=True)
    out = [weighted(d), lathe('brake_hat', [(.05, .01), (.08, .01), (.085, -.02)], max(12, SEG // 2), m.dark)]
    if FINE:
        h = []
        for i in range(48):
            a = 2 * math.pi * i / 48; q = .105 + (r - .12) / 3 * (i % 4); h.append(lathe('h', [(0, .0006), (.0035, .0006)], 8, m.trim)); h[-1].location = G((0, math.cos(a) * q, math.sin(a) * q))
        out.append(join('brake_holes', h))
    return out


def wiper_pair(m, b, pivots, arm=.27, blade=.50, back=.34):
    """節點原點在軸心，臂沿本地 -x；pivots 是 (x, z)"""
    for i, (x, z) in enumerate(pivots):
        h = b.skin.cast((x, 3, z), (0, -1, 0)); h2 = b.skin.cast((x - .15, 3, z - back), (0, -1, 0))
        node = empty(f'wiper_{i}', tuple(np.array(h[0]) + np.array(h[1]) * .004)); node.rotation_mode = 'XYZ'; node.rotation_euler = (-math.atan2(back, h2[0][1] - h[0][1]), 0, 0)
        for q in (ribbon('wiper_arm', [(-t * arm, .002, .012 + .006 * math.sin(t * 3.1)) for t in np.linspace(0, 1, 7)], .012, .005, m.trim, up=(0, 0, 1)),
                  ribbon('wiper_blade', [(-.02 - t * blade, .004, .0045 + .004 * math.sin(t * 3.14)) for t in np.linspace(0, 1, 13)], .010, .010, m.trim, up=(0, 0, 1)),
                  lathe('wiper_cap', [(0, .018), (.010, .017), (.012, .010), (.012, -.03)], 16, m.trim, axis='z')): q.parent = node


def rear_text(m, b, s, size, y, mat, out=.001, x=0):
    """車尾的立體字：從後方看是正的"""
    t = text('badge', s, size, mat, .0012); t.data.transform(facing())
    t.location = G((x, y, b.skin.cast((x, y, -4), (0, 0, 1))[0][2] - out)); return t


def front_text(m, b, s, size, y, mat, out=.001, x=0):
    t = text('badge', s, size, mat, .0012); t.data.transform(Matrix.Rotation(math.pi, 4, 'Z') @ facing())
    t.location = G((x, y, b.skin.cast((x, y, 4), (0, 0, -1))[0][2] + out)); return t


def number_plate(m, b, s, y, w=.38, h=.15, face=None):
    z = b.skin.cast((0, y, -4), (0, 0, 1))[0][2] - .006
    t = text('plate_text', s, h * .48, m.label, .0006); t.data.transform(facing()); t.location = G((0, y, z - .0062))
    return [box('plate', (w, h + .01, .008), (0, y, z), m.trim, r=.003), box('plate_face', (w - .01, h, .003), (0, y, z - .0045), face or m.leather2, r=.001), t]


# ── 座艙 ──
class Cabin:
    """收集零件，最後依材質合併"""
    def __init__(self, m, b, doors):
        self.m, self.b, self.doors, self.out = m, b, doors, []
        self.S = b.skin

    def add(self, *o):
        self.out.extend(x for x in o if x); return o[-1] if o else None

    def half(self, z, y, d=.03): return min(max(.2, self.S.side(z, y) - d), self.well(z, y))

    def well(self, z, y):
        """輪拱佔掉的空間：這個高度、里程的內裝最多能到多寬"""
        q = self.b.spec; W = q['r'] + q.get('gap', .038) + .03
        return q['tx'] - .335 - .025 if math.hypot(abs(z) - q['axle'], y - q['r']) < W else 9

    def done(self):
        g = {}
        for o in self.out:
            if o.parent or o.name.split('.')[0].endswith('_screen'): continue
            g.setdefault(o.data.materials[0].name, []).append(o)
        for k, q in g.items(): join('cabin_' + k, q)

    def node(self, name, at, start, grip=None):
        """從第 start 個零件開始的東西做成一個會動的節點（支點在 at）；grip 是手或腳碰的位置，節點 grip_<name>"""
        N = empty(name, at); g = {}
        for o in self.out[start:]:
            if not o.parent: g.setdefault(o.data.materials[0].name, []).append(o)
        del self.out[start:]
        for k, q in g.items():
            j = join(f'cabin_{name}_{k}', q); j.data.transform(Matrix.Translation(-Vector(G(at)))); j.parent = N
        if grip: e = empty('grip_' + name, tuple(np.array(grip) - np.array(at))); e.parent = N
        return N

    def mounts(self, **d):
        """加上 --driver 時印出駕駛的掛載點，填進 CarSpec.driver"""
        x, _, z = d['hip']
        if 'roof' not in d: d['roof'] = min(self.S.top(x, z + q) for q in (-.12, -.05, .02, .08)) - .045
        if '--driver' in ARGV: import json; print('DRIVER', json.dumps(d, default=float), flush=True)

    def floor(self, z0, z1, y, w, mats=()):
        m = self.m
        zs = np.linspace(z0, z1, 41); xs = [min(w, self.well(z, y)) for z in zs]
        self.add(prism('floor', [(x, z) for x, z in zip(xs, zs)] + [(-x, z) for x, z in zip(xs[::-1], zs[::-1])], 'y', y, y + .006, m.trim))
        for x, z, l in mats: self.add(box('mat', (.46, .008, l), (x, y + .010, z), m.suede, r=.003))

    def wall(self, z, y0, y1, mat, d=.05, lean=.03, levels=1):
        rows = [[(x * self.half(z - .03, y, d), y, z - .02 * (1 - x * x) - lean * (y - y0)) for x in np.linspace(-1, 1, 13)] for y in np.linspace(y0, y1, 9)]
        return self.add(surf('bulkhead', rows, mat, .012, levels, offset=0))

    def dash(self, prof, mat, wrap=.10, edge=.034, n=17, crown=.012):
        """儀表台：prof 是 (z, y) 剖面，由前擋往駕駛；兩端往後包"""
        rows = []
        z0, z1 = prof[0][0], min(p[0] for p in prof)
        for z, y in prof:
            k = smooth(z0, z1, z); rows.append([(u * self.half(z - wrap * abs(u) ** 2.4, y, edge), y + crown * k * abs(u) ** 3, z - wrap * abs(u) ** 2.4 * k) for u in np.linspace(-1, 1, n)])
        return self.add(surf('dashboard', rows, mat, .012))

    def saddle(self, width, top, z0, z1, y0, mat, stitches=True, n=12):
        """中央鞍座"""
        rows = []
        for z in np.linspace(z0, z1, n):
            w, t = width(z), top(z)
            rows.append([(-w - .02, y0, z), (-w - .012, t - .09, z), (-w, t - .022, z), (-w + .014, t, z), (0, t + .003, z), (w - .014, t, z), (w, t - .022, z), (w + .012, t - .09, z), (w + .02, y0, z)])
        o = self.add(surf('console', rows, mat, 0))
        if stitches: self.add(*stitch([drop(o, [(s * (width(z) - .012), top(z) + .4, z) for z in np.linspace(z0 + .04, z1 - .1, 60)]) for s in (1, -1)], self.m))
        return o

    def key(self, name, at, w=.030, d=.017, tilt=0, yaw=0, mat=None, lit=None, size=.0062, h=.007):
        """按鍵：朝 facing(tilt, yaw) 的方向，字在上面"""
        k = box('key', (w, d, h), (0, 0, 0), mat or self.m.knob, r=.0018); apply_transform(k); k.data.transform(facing().inverted())
        F = Matrix.Translation(G(at)) @ facing(tilt, yaw); k.matrix_basis = F; self.add(k)
        if name and FINE:
            t = text('label', name, size, lit or self.m.label, .0002); t.matrix_basis = F @ Matrix.Translation((0, 0, h / 2 + .0003)); self.add(t)

    def dial(self, at, r, h, tilt=0, yaw=0, name='', mat=None, cap=None, ring=None, turn=0):
        """滾花旋鈕"""
        m = self.m; k = by_lod(44, 28, 16, 10); F = Matrix.Translation(G(at)) @ facing(tilt, yaw)
        # lathe 的 y 軸 → 面板的正面 (Blender 本地 z 就是遊戲 y)
        o = lathe('knob', [(0, h), (r * .80, h), (r * .88, h - .0012), (r * .92, h - .003), (r * .92, .003), (r, .002), (r, 0)], k * 2 if FINE else k, mat or m.knob, axis='y')
        if FINE:
            for v in o.data.vertices:
                rr = math.hypot(v.co.x, v.co.y)
                if .85 * r < rr < .95 * r and round(math.atan2(v.co.y, v.co.x) / (math.pi / k)) % 2: v.co.x *= .95; v.co.y *= .95
        g = [o, lathe('knob_cap', [(0, h + .0006), (r * .70, h + .0006), (r * .74, h - .0002)], k, cap or m.metal, axis='y')]
        if ring: g.append(lathe('knob_ring', [(r * 1.04, .0005), (r * 1.10, .0018), (r * 1.16, .0005)], k, ring, axis='y'))
        mk = box('knob_mark', (.0014, .0008, r * .5), (0, h + .0009, -r * .42), m.label, r=0); apply_transform(mk); mk.data.transform(Matrix.Rotation(turn, 4, 'Z')); g.append(mk)
        for q in g: apply_transform(q); q.matrix_basis = F; self.add(q)
        if name and FINE:
            t = text('label', name, .0058, m.label, .0002); t.matrix_basis = F @ Matrix.Translation((0, -r * 1.6, .0004)); self.add(t)

    def lever(self, at, tilt=0, yaw=0, l=.022, r=.0022, name='', mat=None):
        """金屬撥桿"""
        m = self.m; F = Matrix.Translation(G(at)) @ facing(tilt, yaw)
        for q in (lathe('toggle_nut', [(.003, .004), (.0066, .004), (.0072, 0)], 6, m.metal, axis='y'), tube('toggle', [(0, 0, 0), (0, l * .6, -.002), (0, l, -.006)], r, mat or m.metal, n=10, scale=lambda t: 1 + .8 * t)): q.matrix_basis = F; self.add(q)
        if name and FINE:
            t = text('label', name, .0056, m.label, .0002); t.matrix_basis = F @ Matrix.Translation((0, -.0145, .0004)); self.add(t)

    def text(self, s, size, at, mat, tilt=0, yaw=0): self.add(label(s, size, at, mat, tilt, yaw))

    def screen(self, name, mat, w, h, at, tilt=0, yaw=0, uv=(0, 0, 1, 1), bezel=.008, bulge=0, frame=None, depth=.014):
        """螢幕：uv 是貼圖上的範圍 (u0, v0, u1, v1)；bulge 是映像管的弧面"""
        F = Matrix.Translation(G(at)) @ facing(tilt, yaw); n = 1 if not bulge else by_lod(16, 12, 6, 4)
        v, f = [], []
        for j in range(n + 1):
            for i in range(n + 1):
                a, c = i / n * 2 - 1, j / n * 2 - 1; v.append((a * w / 2, c * h / 2, bulge * (1 - a * a) * (1 - c * c) ** .8 if bulge else 0))
        f = [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(n) for i in range(n)]
        o = obj(name, v, f, mat, game=False); l = o.data.uv_layers.new(name='UVMap').data
        for li, lp in enumerate(o.data.loops):
            c = o.data.vertices[lp.vertex_index].co; l[li].uv = (uv[0] + (uv[2] - uv[0]) * (c.x / w + .5), uv[1] + (uv[3] - uv[1]) * (c.y / h + .5))
        o.matrix_basis = F; shade(o); self.add(o)
        r = min(w, h) * .06 + bezel * .6
        fr = prism('screen_frame', round_poly([(-w / 2 - bezel, -h / 2 - bezel), (w / 2 + bezel, -h / 2 - bezel), (w / 2 + bezel, h / 2 + bezel), (-w / 2 - bezel, h / 2 + bezel)], r), 'z', 0, 1)
        fr.data.transform(facing().inverted())
        zs = [q.co.z for q in fr.data.vertices]; mid = (min(zs) + max(zs)) / 2
        for q in fr.data.vertices: q.co.z = -.0008 if q.co.z > mid else -depth
        fr.data.materials.append(frame or self.m.gun); mod(fr, 'BEVEL', width=min(.003, bezel * .4), segments=2, limit_method='ANGLE'); bake(fr); fr.matrix_basis = F; recalc(fr); self.add(weighted(shade(fr)))
        return o

    def unit(self, at, tilt, yaw, frame=None, bezel=.007, stem=None):
        """車機：節點 unit_anchor 加外框（25 × 14.65 cm，畫面由遊戲貼上）"""
        fr = box('unit_frame', (.25 + bezel * 2, .1465 + bezel * 2, .010), (0, 0, 0), frame or self.m.gun, r=.004, seg=3); apply_transform(fr)
        fr.data.transform(facing().inverted()); fr.data.transform(Matrix.Translation((0, 0, -.0065))); F = Matrix.Translation(G(at)) @ facing(tilt, yaw)
        fr.matrix_basis = F; self.add(fr); e = empty('unit_anchor'); e.matrix_basis = F
        if stem: self.add(weighted(shade(sweep('unit_stem', stem, round_poly([(-.05, -.02), (.05, -.02), (.05, .02), (-.05, .02)], .008, 3), self.m.gun))))

    def gauge(self, node, at, r, top, step, tilt=0, yaw=0, unit='', divide=1, red=None, minor=2, face=None, needle=None, ring=None, tick=None):
        """類比儀表：刻度與數字是立體的，指針是獨立節點（遊戲轉動 z）；DIAL 由 -130 到 130 度"""
        m = self.m; F = Matrix.Translation(G(at)) @ facing(tilt, yaw); g = []
        turn = lambda k: math.radians(-130 + 260 * k)
        g += [lathe('gauge_face', [(0, 0), (r, 0)], SEG, face or m.trim, axis='y'), lathe('gauge_ring', [(r * .985, .001), (r * .99, .008), (r * 1.05, .012), (r * 1.13, .008), (r * 1.15, -.012)], SEG, ring or m.gun, axis='y')]
        n = round(top / step) * minor; v, f, v2, f2 = [], [], [], []
        for i in range(n + 1):
            a = turn(i / n); big = i % minor == 0; hot = red is not None and i / n * top >= red
            V, Fc = (v2, f2) if hot else (v, f); r0, w = r * (.80 if big else .87), r * (.017 if big else .009); q = len(V)
            for rr, e in ((r0, -w), (r0, w), (r * .95, w), (r * .95, -w)): V.append((math.sin(a) * rr + math.cos(a) * e, math.cos(a) * rr - math.sin(a) * e, .0008))
            Fc.append((q, q + 1, q + 2, q + 3))
            if big and FINE:
                t = text('label', f'{i / n * top / divide:g}', r * .17, m.warn if hot else (tick or m.label), .0001); t.data.transform(Matrix.Translation((math.sin(a) * r * .64, math.cos(a) * r * .64, .0008))); g.append(t)
        for V, Fc, mt in ((v, f, tick or m.label), (v2, f2, m.hot if hasattr(m, 'hot') else m.warn)):
            if V:
                o = obj('gauge_tick', V, Fc, mt, game=False)
                for p in o.data.polygons:
                    if p.normal.z < 0: p.flip()
                g.append(o)
        if unit and FINE: t = text('label', unit, r * .13, tick or m.label, .0001); t.data.transform(Matrix.Translation((0, -r * .42, .0008))); g.append(t)
        for q in g: q.matrix_basis = F; self.add(q)
        N = empty(node); N.matrix_basis = F @ Matrix.Translation((0, 0, .0035)) @ Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
        nd = needle or m.warn
        a = obj('needle', [(-r * .028, -r * .16, 0), (r * .028, -r * .16, 0), (r * .010, r * .86, 0), (-r * .010, r * .86, 0)], [(0, 1, 2, 3)], nd); mod(a, 'SOLIDIFY', thickness=.0012, offset=0); bake(a); a.parent = N
        c = lathe('needle_hub', [(0, .0025), (r * .09, .002), (r * .11, -.001)], 20 if FINE else 10, m.gun, axis='z'); c.parent = N
        # 指針節點靜止時指向 0
        return N

    def pedals(self, list_, z, mat=None):
        m = self.m
        for name, (x, w, y) in zip(('clutch', 'brake', 'throttle')[3 - len(list_):], list_):
            n0 = len(self.out)
            self.add(box('pedal', (w, .12, .008), (x, y, z), mat or m.metal, r=.003, rot=(.5, 0, 0)))
            if FINE: self.add(*[box('pedal_stud', (w * .8, .005, .006), (x, y - .045 + i * .018, z - .007 + (.045 - i * .018) * .5), m.trim, r=.001, rot=(.5, 0, 0)) for i in range(6)])
            self.add(ribbon('pedal_arm', [(x, y + .03, z + .02), (x, y + .14, z + .08), (x, y + .24, z + .16)], .018, .008, m.gun))
            self.node('pedal_' + name, (x, y + .24, z + .16), n0, (x, y, z - .006))

    def seat(self, cx, at=(0, 0), shell=None, pad=None, cell=None, thread=None, harness=None, badge=None, k=1.0, bolster=1.0, cells='bars', headrest=False, thick=.022):
        """座椅：和夜刃同一套曲面；at 是 (y, z) 位移"""
        m = self.m; dy, dz = at
        spine = [(.27, .300), (.24, .345), (.10, .352), (-.04, .325), (-.17, .300), (-.27, .325), (-.335, .42), (-.385, .55), (-.435, .69), (-.475, .81), (-.500, .885)]
        spine += [(-.505, .905), (-.508, .915)] if headrest else [(-.515, .955), (-.522, .985)]
        width = [.205, .225, .235, .235, .228, .220, .220, .232, .238, .215, .150, .125, .10]
        if headrest: width[9:] = [.225, .20, .19, .17]
        side = [q * bolster for q in (.01, .035, .055, .070, .078, .080, .085, .092, .085, .045, .018, .015, .01)]
        spine = [(z * k + dz, y * k + dy) for z, y in spine]; width = [w * k for w in width]
        N = []
        for i in range(len(spine)):
            a, c = np.array(spine[max(0, i - 1)]), np.array(spine[min(len(spine) - 1, i + 1)]); t = (c - a) / np.linalg.norm(c - a)
            N.append((t[1], -t[0]) if (t[1] * .3 - t[0]) > 0 else (-t[1], t[0]))
        us = (-1, -.96, -.80, -.56, -.25, 0, .25, .56, .80, .96, 1); lift = (.55, 1.0, .95, .30, .03, 0, .03, .30, .95, 1.0, .55)
        pt = lambda i, u, h: (cx + u * width[i], spine[i][1] + N[i][1] * h, spine[i][0] + N[i][0] * h)
        self.add(surf('seat_shell', [[pt(i, u * 1.05, side[i] * l - .030 - (.012 if abs(u) < .9 else 0)) for u, l in zip(us, lift)] for i in range(len(spine))], shell or m.carbon, .010, offset=1))
        P = self.add(surf('seat_pad', [[pt(i, u, side[i] * l - (.018 if abs(u) == 1 else 0)) for u, l in zip(us, lift)] for i in range(len(spine))], pad or m.leather, thick, offset=-1))
        def on(s, u, h):
            i = min(len(spine) - 2, int(s)); f = s - i; a, c = np.array(pt(i, u, side[i] * .02 + h)), np.array(pt(i + 1, u, side[i + 1] * .02 + h)); return a + (c - a) * f
        spans = {'bars': [(1.15, 2.0), (2.1, 2.95), (3.05, 3.9)] + [(6.1 + j * .62, 6.1 + j * .62 + .54) for j in range(5)], 'plain': [(1.2, 4.3), (6.0, 9.3)], 'blocks': [(1.15, 2.5), (2.65, 4.0), (6.05, 7.05), (7.2, 8.2), (8.35, 9.25)]}[cells]
        lines = []
        for a, c in spans:
            n = 5 if c - a < 1.5 else 9; T = np.linspace(.06, .94, n - 2)
            hs = [(0, (-.004,) * 7), *((t, (0, .008, .011, .012, .011, .008, 0)) for t in T), (1, (-.004,) * 7)]
            self.add(surf('seat_cell', [[on(a + (c - a) * t, u * .47, h) for u, h in zip((-1, -.94, -.5, 0, .5, .94, 1), hh)] for t, hh in hs], cell or m.leather2, 0, max(1, [2, 2, 1, 1][LOD])))
            for q in (.07, .93): lines.append([tuple(on(a + (c - a) * q, u * .44, .0112)) for u in np.linspace(-1, 1, 24)])
        self.add(*stitch(lines, m, mat=thread))
        tree = BVHTree.FromPolygons([v.co for v in P.data.vertices], [tuple(p.vertices) for p in P.data.polygons]); snap = []
        for s in (1, -1):
            for u in (.585, .61):
                q = []
                for t in np.linspace(1, 9.3, 90):
                    h = tree.find_nearest(Vector(G(tuple(on(t, s * u, .030 * (1 if 1 < t < 9 else .4) * bolster + .002)))))
                    if h[0]: q.append(UNG(h[0] + h[1] * .0008))
                snap.append(q)
        self.add(*stitch(snap, m, mat=thread))
        if headrest:
            c = np.array(on(10.9, 0, 0)); H = [[(cx + x * k, c[1] + .055 + y * k, c[2] + .028 + z * k) for x, y in ((-.11, -.05), (-.125, 0), (-.105, .062), (0, .075), (.105, .062), (.125, 0), (.11, -.05), (0, -.058))] for z in (.035, .030, -.03, -.045)]
            H = [[tuple(np.mean(H[0], axis=0) + (np.array(p) - np.mean(H[0], axis=0)) * .02) for p in H[0]]] + H + [[tuple(np.mean(H[-1], axis=0) + (np.array(p) - np.mean(H[-1], axis=0)) * .02) for p in H[-1]]]
            self.add(surf('headrest', H, pad or m.leather, close=True)); self.add(*[tube('headrest_post', [(cx + s * .05, c[1] - .05, c[2] - .012), (cx + s * .05, c[1] + .03, c[2] + .01)], .006, m.metal, n=10) for s in (1, -1)])
        if harness:
            for s in (1, -1):
                p = [tuple(on(t, s * (.30 - .10 * (9.3 - t) / 4), .016)) for t in np.linspace(9.35, 5.6, 16)] + [tuple(on(5.1, s * .10, .03)), tuple(on(4.6, s * .04, .045))]
                self.add(strap([(cx + s * .075, dy + .80 * k, dz - .60 * k), (cx + s * .072, dy + .885 * k, dz - .545 * k)] + p, .046, harness))
            q = self.add(lathe('buckle', [(0, .016), (.018, .015), (.026, .010), (.028, 0)], 28, m.gun, axis='z')); q.rotation_euler = (math.radians(35), 0, math.pi); q.location = G(tuple(on(4.55, 0, .055)))
        if badge: t = text('badge', badge, .022, thread or m.stitch, .0006); place(t, tuple(on(10.5 if not headrest else 9.0, 0, .013)), tilt=math.radians(10), yaw=math.pi); self.add(t)

    def wheel(self, at, lean, r=.175, tube_r=.0155, flat=0, spokes=3, mats=None, hub=.045, name='', keys=(), hub_mat=None, marker=None, screen=None, paddles=None, squeeze=1.0):
        """圓形方向盤：steering_column（傾角）→ steering_wheel（遊戲轉動 z）；flat 是平底的程度"""
        m = self.m; rim, spoke = mats or (m.leather, m.gun); col = empty('steering_column', at); col.rotation_euler = (math.radians(lean), 0, 0); node = empty('steering_wheel', (0, 0, 0), col); g = []
        n = by_lod(72, 48, 28, 20); path = []
        for i in range(n):
            a = 2 * math.pi * i / n; x, y = math.sin(a) * r, math.cos(a) * r * squeeze
            if flat: y = max(y, -r * (1 - flat))
            path.append((x, y, 0))
        g.append(shade(sweep('steering_rim', path, [(math.cos(a) * tube_r, math.sin(a) * tube_r * 1.12) for a in np.linspace(0, 2 * math.pi, by_lod(18, 14, 10, 7), endpoint=False)], rim, closed=True, up=(0, 0, 1))))
        g += stitch([[(q[0] * (1 - tube_r / r * .75), q[1] * (1 - tube_r / r * .75), -tube_r * .85) for q in path + path[:1]]], m, pitch=.0065)
        if marker: g.append(tube('steering_mark', [(math.sin(a) * r, math.cos(a) * r, 0) for a in np.linspace(-.06, .06, 5)], tube_r * 1.05, marker, n=16))
        ang = {2: (90, 270), 3: (90, 180, 270), 4: (75, 135, 225, 285)}[spokes]
        for q in ang:
            a = math.radians(q); d, e = np.array((math.sin(a), math.cos(a), 0)), np.array((math.cos(a), -math.sin(a), 0)); end = r * (1 - (flat if q == 180 else 0))
            rows = []
            for t, w, z in ((hub * .5, .030, .016), (hub, .026, .012), ((hub + end) / 2, .019, .006), (end - tube_r * .3, .021, .001)): rows.append([tuple(d * t + e * w * c + np.array((0, 0, z + h))) for c, h in ((-1, .002), (-.8, -.004), (0, -.005), (.8, -.004), (1, .002), (.8, .005), (0, .006), (-.8, .005))])
            g.append(surf('steering_spoke', rows, spoke, close=True))
        g.append(lathe('steering_hub', [(0, -.012), (hub * .75, -.012), (hub * .92, -.008), (hub, .002), (hub, .03), (hub * .7, .05)], SEG, hub_mat or m.plastic, axis='z'))
        if name and FINE: t = text('label', name, .010, m.label, .0003); place(t, (0, 0, -.0126)); g.append(t)
        for s0, x, y, lit in keys:
            g.append(box('steering_key', (.024, .013, .006), (x, y, -.003), m.knob, r=.0018))
            if FINE: t = text('label', s0, .0052, lit or m.label, .0002); place(t, (x, y, -.0064)); g.append(t)
        for s in (1, -1) if paddles else (): g.append(weighted(shade(prism('paddle', round_poly([(s * .06, -.01), (s * .075, .040), (s * .130, .055), (s * .138, .02), (s * .115, -.02)], .008), 'z', .030, .033, paddles))))
        by = {}
        for o in g: by.setdefault(o.data.materials[0].name, []).append(o)
        for k, q in by.items(): join('steering_' + k, q).parent = node
        c = shade(sweep('steering_stalk', [(0, 0, .03), (0, -.01, .12), (0, -.02, .30)], circle(.032, 20), m.trim)); c.parent = col
        return col

    def door_cards(self, door, window, span, arm, mat=None, second=None, strip=None, pocket=True, labels=('DOOR', 'GLASS', 'LOCK'), blade=None):
        """門板：跟著車門曲面內縮；arm＝(z0, z1, y) 扶手"""
        m, b, S = self.m, self.b, self.S; card = b.hollow('card', .008, .040); z0, z1, ya = arm
        for k, s in (('L', 1), ('R', -1)):
            sp = span if s > 0 else (-span[1], -span[0]); D = self.doors[k]
            c = copy(card, f'door_card_{k}'); boolean(c, b.cutter(door, 'x', sp, -.024), 'INTERSECT'); boolean(c, b.cutter(window, 'x', sp, .004)); trim_card(c, s, feature(b.spec, 'rail', 'x'), max(min(y for _, y in window) + .03, 0)); c.data.materials.clear(); c.data.materials.append(mat or m.leather); weighted(shade(c)); D.append(c)
            X = lambda z, y, d: s * (S.side(z, y) - d); L = z1 - z0; y5 = ya
            D.append(surf('door_arm', [[(X(z, y5, .045), y5 + .035, z), (X(z, y5, .045 + w), y5 + .028, z), (X(z, y5, .052 + w), y5 + .005, z), (X(z, y5, .046 + w * .8), y5 - .022, z), (X(z, y5 - .05, .045), y5 - .045, z)] for z, w in ((z0, .005), (z0 + .04, .05), (z0 + L * .25, .062), (z0 + L * .5, .058), (z0 + L * .72, .045), (z1 - .06, .02), (z1, .004))], second or m.leather2, .006))
            up = ya + .10; lo, hi = z0 - .02, z1 + .08
            D += stitch([[(X(z, ya, .062), ya + .0385, z) for z in np.linspace(z0 + .06, z0 + L * .7, 70)], [(X(z, up + .04, .0492), up + .04, z) for z in np.linspace(lo, hi, 90)]], m)
            if strip: D.append(ribbon('ambient', [(X(z, up, .0495), up, z) for z in np.linspace(lo, hi, 30)], .003, .003, strip))
            if blade: D.append(ribbon('door_blade', [(X(z, up - .025, .052), up - .025, z) for z in np.linspace(lo, hi, 30)], .003, .034, blade, up=(s, 0, 0)))
            zc = z0 + L * .72; D.append(tube('door_pull', bez([(X(zc + .10, ya + .05, .05), ya + .055, zc + .10), (X(zc + .07, ya + .05, .085), ya + .062, zc + .07), (X(zc - .07, ya + .05, .085), ya + .058, zc - .07), (X(zc - .10, ya + .05, .05), ya + .05, zc - .10)], 8), .007, m.metal, n=14))
            for i, nm in enumerate(labels):
                z = z0 + L * .38 - i * .042; D.append(box('door_key', (.018, .006, .030), (X(z, ya, .078), ya + .030, z), m.knob, r=.002))
                if FINE: t = text('label', nm, .006, m.label, .0002); place(t, (X(z, ya, .078), ya + .0336, z), tilt=math.pi / 2); D.append(t)
            z2, y2 = z1 - .04, ya - .16; sp2 = []
            for r, cnt in ((.012, 6), (.024, 12), (.036, 18), (.048, 24)) if FINE else ():
                for i in range(cnt):
                    a = 2 * math.pi * i / cnt; q = lathe('speaker', [(0, 0), (.0032, 0)], 8, m.trim); yy, zz = y2 + math.cos(a) * r, z2 + math.sin(a) * r
                    if s > 0: q.data.flip_normals()
                    q.location = G((X(zz, yy, .0492), yy, zz)); sp2.append(q)
            if sp2: D.append(join('speaker', sp2))
            q = lathe('speaker_ring', [(.054, 0), (.0565, .003), (.059, 0)], 40, m.metal); D.append(q)
            if s > 0: _flip(q)
            q.location = G((X(z2, y2, .048), y2, z2))
        remove(card)


def wire(name, pts, r, mat, clips=None, n=8):
    """外露線路；clips 給固定夾的材質"""
    p = bez(pts, by_lod(8, 6, 4, 3)); out = [tube(name, p, r, mat, n=by_lod(n, n, 5, 4))]
    if clips and FINE:
        for q in range(len(p) // 4, len(p) - 2, max(6, len(p) // 4)):
            d = np.array(p[q + 1]) - np.array(p[q - 1]); d /= np.linalg.norm(d)
            out.append(tube('clip', [tuple(np.array(p[q]) - d * .005), tuple(np.array(p[q]) + d * .005)], r * 1.35, clips, n=12))
    return out


def run(build, views, name):
    """命令列入口：--lod --out --blend --shots --views --draft --dark --open --stats"""
    m, b = build(); say('三角形', tris())
    if '--stats' in ARGV:
        c = {}
        for o in bpy.context.scene.objects:
            if o.type == 'MESH': k = o.name.split('.')[0]; c[k] = c.get(k, 0) + tris([o])
        print(sorted(c.items(), key=lambda x: -x[1])[:28])
    if opt('--blend'): bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(opt('--blend')))
    if opt('--bake'):   # 路上的車：整台烤成一個網格
        from traffic_bake import export
        export(os.path.abspath(opt('--bake'))); say('烤好', name); return
    if opt('--out'):
        path = os.path.abspath(opt('--out')); bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True, export_image_format='WEBP', export_image_quality=88, export_cameras=False, export_lights=False, export_attributes=False); say('匯出', path)
    if not opt('--shots'): return
    folder = opt('--shots'); os.makedirs(folder, exist_ok=True); look.studio('--dark' in ARGV)
    draft = '--draft' in ARGV; size, n = ((800, 450), 8) if draft else ((1920, 1080), int(opt('--samples', 64)))
    if '--open' in ARGV: views['open']()
    glass = bpy.data.materials['glass'].node_tree.nodes['Principled BSDF'].inputs['Alpha']
    bpy.data.materials['glass'].node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = .12   # 棚燈的倒影會像破面，渲染時壓低
    for v in opt('--views', ','.join(look.VIEWS)).split(','):
        inn = v in views['cabin']; glass.default_value = .1 if inn else .42
        if v in look.VIEWS: p, to, fl = look.VIEWS[v]
        at = views['cabin'].get(v) or [tuple(np.array(p) * views.get('zoom', 1) + (0, views.get('lift', 0), 0)), tuple(np.array(to) + (0, views.get('lift', 0), 0)), fl * views.get('fov', 1)]
        if inn and not bpy.data.objects.get('fill'):
            for p, c, e in views['fill']:
                d = bpy.data.lights.new('fill', 'POINT'); d.energy = e; d.color = c; d.shadow_soft_size = .3; l = bpy.data.objects.new('fill', d); bpy.context.scene.collection.objects.link(l); l.location = G(p)
        look.shoot(os.path.join(folder, v + '.png'), *at, size=size, samples=n, exposure=.9 if inn else 0); say('渲染', v)
