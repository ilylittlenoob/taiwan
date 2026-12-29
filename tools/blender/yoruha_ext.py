"""夜刃的外觀：鈑件切割、輪子"""
import sys, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
from mathutils.geometry import delaunay_2d_cdt
import yoruha_body as shape
from mats import Mats

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
opt = lambda k, d=None: ARGV[ARGV.index(k) + 1] if k in ARGV else d
LOD = int(opt('--lod', 0))
AXLE, R, TX, TW = 1.35, .35, .835, .25
GAP = .0036                       # 鈑件縫 3.6 mm
SEG = [96, 56, 36, 22][LOD]       # 圓形零件的分段
FINE = LOD <= 1
T0 = time.time()
say = lambda *a: print(f'[{time.time() - T0:5.1f}s]', *a, flush=True)


def inside(p, poly):
    r = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i - 1], poly[i]
        if (y1 > p[1]) != (y2 > p[1]) and p[0] < (x2 - x1) * (p[1] - y1) / (y2 - y1) + x1: r = not r
    return r


def flip(pts): return [(-x, y) for x, y in reversed(pts)]


class Body:
    """由連續曲面切出的鈑件"""
    def __init__(self, m):
        self.m = m
        full = shape.skin([4, 3, 3, 2][LOD])
        ref = shape.skin(4); self.skin = Skin(ref); remove(ref)
        self.solid = full
        self.shell = self.hollow('body_shell', .016)
        self.parts = {}

    def offset(self, d, level=3):
        o = shape.skin(min(level, 2))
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


# ── 輪廓 ──
RAIL_Y = curve([(z, y) for z, _, y in shape.LINES['rail']]); RAIL_X = curve([(z, x) for z, x, _ in shape.LINES['rail']])
BELT_Y = curve([(z, y) for z, _, y in shape.LINES['belt']])
line = lambda f, a, b, n=16: [(a + (b - a) * i / n, f(a + (b - a) * i / n)) for i in range(n + 1)]
DOOR = round_poly(line(lambda z: RAIL_Y(z) - .004, .66, -.36, 20) + [(-.56, .80), (-.60, .62), (-.50, .30), (-.44, .195), (.62, .195), (.72, .34), (.80, .60), (.775, .70)],
                  [0] * 21 + [.03, .05, .05, .04, .05, .05, .04, .03], 5)
DOOR = [p for i, p in enumerate(DOOR) if i == 0 or math.dist(p, DOOR[i - 1]) > .004]
WINDOW = round_poly(line(lambda z: RAIL_Y(z) - .030, .56, -.34, 16) + [(-.50, .885), (-.515, .825)] + line(lambda z: BELT_Y(z) + .028, -.44, .60, 12), [0] * 17 + [.03, .03] + [0] * 13, 4)
WIND = [(-RAIL_X(z) + .034, z) for z in np.linspace(.78, .02, 14)] + [(-.42, -.035), (-.2, -.06), (0, -.065)]
WIND = WIND + [(-x, z) for x, z in reversed(WIND[:-1])]
COWL = [(x, .985 - .42 * x * x) for x in np.linspace(.60, -.60, 17)]
WIND = WIND + COWL
HOOD = round_poly([(-.47, 1.05), (-.24, 1.115), (0, 1.13), (.24, 1.115), (.47, 1.05), (.50, 1.30), (.46, 1.62), (.36, 1.93), (-.36, 1.93), (-.46, 1.62), (-.50, 1.30)], [.05, .3, .3, .3, .05, .3, .3, .05, .05, .3, .3], 6)
REARGLASS = round_poly([(-.30, -.66), (.30, -.66), (.23, -1.30), (-.23, -1.30)], .03)
HEADLAMP = round_poly([(.47, .372), (.70, .392), (.80, .47), (.795, .505), (.66, .437), (.47, .398)], [.012, .03, .02, .012, .04, .012], 5)
INTAKE = round_poly([(-.615, .345), (-.66, .60), (-.70, .655), (-.93, .635), (-.87, .55), (-.80, .36)], [.02, .04, .02, .03, .05, .03], 5)
CENTER_IN = round_poly([(-.36, .228), (.36, .228), (.40, .30), (-.40, .30)], .014)
SIDE_IN = round_poly([(.47, .23), (.70, .245), (.735, .315), (.51, .302)], .014)
TAIL = round_poly([(-.80, .74), (.80, .74), (.76, .81), (.40, .782), (-.40, .782), (-.76, .81)], [.012, .012, .012, .1, .1, .012])
REAR_IN = round_poly([(-.66, .50), (.66, .50), (.74, .69), (-.74, .69)], .03)


def lathe_tyre(m, name):
    """輪胎：胎壁圓弧、排水溝是真的幾何"""
    w = TW / 2
    side = [(.262, -w * .80), (.272, -w * .95), (.290, -w * 1.0), (.318, -w * 1.01), (.335, -w * .97), (.344, -w * .90), (.3488, -w * .80)]
    grooves = [] if LOD == 3 else [g for c in (-.52, 0, .52) for g in ((.35, (c - .06) * w), (.3425, (c - .048) * w), (.3425, (c + .048) * w), (.35, (c + .06) * w))]
    prof = side + grooves + [(r, -h) for r, h in reversed(side)]
    return lathe(name, prof, SEG, m.rubber)


def wheel(m, rear):
    """輪子：外側朝 +x，中心在原點。渦輪葉片輪圈 + 青色光環"""
    w = TW / 2
    tyre = lathe_tyre(m, 'tyre')
    lip = lathe('rim_barrel', [(.262, -w * .80), (.254, -w * .78), (.236, -w * .6), (.232, w * .2), (.240, w * .62), (.250, w * .80), (.262, w * .86), (.266, w * .80)], SEG, m.dark)
    glow = lathe('rim_glow', [(.2475, w * .775), (.2515, w * .80), (.2535, w * .785), (.2495, w * .755)], SEG, m.drl, closed=True)
    # 葉片：一片是扭轉的曲面，繞一圈
    blades = []
    n = 12
    for i in range(n):
        vs, st = [], [10, 6, 4, 2][LOD]
        for k in range(st + 1):
            t = k / st
            r = .052 + (.243 - .052) * t
            a = 2 * math.pi * i / n + .55 * t ** 1.5
            half = (.017 + .014 * t)
            tilt = .30 + .5 * t
            x0 = w * (.62 + .18 * t - .22 * math.sin(math.pi * t) * .6)
            for e, h in ((-1, 0), (-.7, .0045), (.7, .0045), (1, 0), (.7, -.0045), (-.7, -.0045)):
                da = e * half / r
                vs.append((x0 + e * half * math.sin(tilt) + h, math.cos(a + da * math.cos(tilt)) * r, math.sin(a + da * math.cos(tilt)) * r))
        fs = [(k * 6 + j, k * 6 + (j + 1) % 6, (k + 1) * 6 + (j + 1) % 6, (k + 1) * 6 + j) for k in range(st) for j in range(6)] + [tuple(range(6)), tuple(range(st * 6, st * 6 + 6))]
        o = shade(recalc(obj('blade', vs, fs, m.gun if i % 2 == 0 else m.dark)))
        blades.append(weighted(o))
    spokes = join('rim_spokes', blades)
    cap = lathe('center_cap', [(0, w * .80), (.030, w * .80), (.040, w * .77), (.056, w * .70), (.060, w * .55), (.060, w * .3)], max(12, SEG // 2), m.gun)
    ring = lathe('cap_ring', [(.0315, w * .803), (.0345, w * .803), (.0345, w * .79), (.0315, w * .79)], max(12, SEG // 2), m.drl, closed=True)
    out = [tyre, lip, glow, spokes, cap, ring]
    if LOD < 3:
        d = lathe('brake_disc', [(.075, -.03), (.198, -.03), (.198, -.0), (.075, -.0)], SEG, m.disc2 if rear else m.disc, closed=True)
        out += [weighted(d), lathe('brake_hat', [(.05, .01), (.08, .01), (.085, -.02)], max(12, SEG // 2), m.dark)]
    if FINE:
        # 陶瓷碟盤的鑽孔（深色小圓片）與輪圈螺絲
        holes = []
        for i in range(48):
            a = 2 * math.pi * i / 48; r = .105 + .026 * (i % 4)
            holes.append(lathe('h', [(0, .0006), (.0035, .0006)], 8, m.trim)); holes[-1].location = G((0, math.cos(a) * r, math.sin(a) * r))
        for i in range(5):
            a = 2 * math.pi * i / 5
            holes.append(lathe('n', [(0, w * .72), (.006, w * .72), (.0075, w * .69), (.0075, w * .6)], 6, m.metal)); holes[-1].location = G((0, math.cos(a) * .047, math.sin(a) * .047))
        out.append(join('brake_holes', holes))
        # 胎壁浮字
        out.append(ring_text(m, 'YORUHA  R-01   ·   VOLT GRIP 275/35 R20   ·   ', .303, w * 1.013, .021))
    return out


def text(name, s, size, mat, depth=.0004, align='CENTER'):
    c = bpy.data.curves.new(name, 'FONT'); c.body = s; c.size = size; c.extrude = depth; c.align_x = align; c.align_y = 'CENTER'; c.resolution_u = 2
    o = bpy.data.objects.new(name, c); bpy.context.scene.collection.objects.link(o)
    me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(o); bpy.data.curves.remove(c)
    me.materials.clear(); me.materials.append(mat)
    q = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(q)
    return q


def ring_text(m, s, r, x, size):
    o = text('tyre_text', s * 2, size, m.knob, .0005)
    xs = [v.co.x for v in o.data.vertices]; w = max(xs) - min(xs)
    for v in o.data.vertices:
        a = -v.co.x / w * 2 * math.pi * .98; q = r + v.co.y
        v.co = G((x + v.co.z, math.cos(a) * q, math.sin(a) * q))
    return recalc(o)


def exterior(m):
    b = Body(m); S = b.skin
    say('曲面完成')
    # 輪拱：x 0.70 以外全徑，往內收
    for z in (AXLE, -AXLE):
        for s in (1, -1):
            c = lathe('well', [(0, .50), (.20, .50), (.33, .60), (.37, .68), (.388, .72), (.388, 1.3), (0, 1.3)], 96 if FINE else 40); c.location = G((0, R, z)); apply_transform(c)
            if s < 0: c.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))); c.data.flip_normals()
            boolean(b.solid, copy(c, 'w2')); boolean(b.shell, c)
    # 內襯：鈑件縫底下的深色層（也是輪拱內襯與車室頂襯）
    liner = b.hollow('liner', .004, .0175); liner.data.materials.clear(); liner.data.materials.append(m.liner)
    wells = []
    for z in (AXLE, -AXLE):
        for s in (1, -1):
            boolean(liner, _well(z, s, .386))
            w = lathe('arch_liner', [(.0, .505), (.197, .505), (.327, .603), (.367, .683), (.384, .723), (.384, .80), (.384, .88), (.384, .955)], 64 if FINE else 28, m.liner)
            w.location = G((0, R, z)); apply_transform(w)
            if s < 0: w = _mx(w)

            wells.append(w)
    # 輪拱內襯裁到車身裡面
    for w in wells:
        bm = bmesh.new(); bm.from_mesh(w.data)
        kill = []
        for v in bm.verts:
            x, y, z = UNG(v.co)
            sx = S.side(z, y) if x > 0 else -S.side(z, y)
            if abs(x) > .7 and (sx == 0 or abs(x) > abs(sx) - .012):
                if sx and abs(sx) > .72: v.co = G(((abs(sx) - .012) * (1 if x > 0 else -1), y, z))
                else: kill.append(v)
            elif y < .13: kill.append(v)
        bmesh.ops.delete(bm, geom=kill, context='VERTS'); bm.to_mesh(w.data); bm.free()
        # 看得到的是朝輪胎那一面

        mod(w, 'SOLIDIFY', thickness=.003, offset=0); bake(w); shade(w)
    parts = b.parts
    b.shell.data.materials.clear(); b.shell.data.materials.append(m.paint)

    # ── 玻璃：先從另一層 5 mm 的薄殼取玻璃，再把車殼開洞 ──
    thin = b.hollow('thin', .005); thin.data.materials.clear(); thin.data.materials.append(m.glass)
    def pane(name, pts, axis, span, mat=m.glass):
        p = copy(thin, name); boolean(p, b.cutter(pts, axis, span, -GAP / 2), 'INTERSECT')
        p.data.materials.clear(); p.data.materials.append(mat); parts[name] = p; return p
    windows = [('windshield', WIND, 'y', (.6, 1.3)), ('rear_glass', REARGLASS, 'y', (.7, 1.3))]
    for n, p, a, sp in windows:
        pane(n, p, a, sp); boolean(b.shell, b.cutter(p, a, sp, GAP / 2)); boolean(liner, b.cutter(p, a, sp, -.014))
    for k, s in (('L', 1), ('R', -1)):
        sp = (.4, 1.2) if s > 0 else (-1.2, -.4)
        pane(f'door_glass_{k}', WINDOW, 'x', sp); boolean(b.shell, b.cutter(WINDOW, 'x', sp, GAP / 2)); boolean(liner, b.cutter(WINDOW, 'x', sp, -.012))
    remove(thin)
    say('玻璃')
    # ── 燈槽與進氣口 ──
    for s in (1, -1):
        f = (lambda p: p) if s > 0 else flip
        boolean(b.shell, prism('c', f(HEADLAMP), 'z', 1.6, 2.6)); boolean(liner, prism('c', f(offset_poly(HEADLAMP, .004)), 'z', 1.6, 2.6))
        boolean(b.shell, prism('c', f(SIDE_IN), 'z', 1.75, 2.6)); boolean(liner, prism('c', f(offset_poly(SIDE_IN, .004)), 'z', 1.75, 2.6))
        sp = (.6, 1.3) if s > 0 else (-1.3, -.6)
        boolean(b.shell, prism('c', INTAKE, 'x', *sp)); boolean(liner, prism('c', offset_poly(INTAKE, .004), 'x', *sp))
    for t, d in ((b.shell, 0), (liner, .004)):
        boolean(t, prism('c', offset_poly(CENTER_IN, d), 'z', 1.75, 2.6))
        boolean(t, prism('c', offset_poly(TAIL, d), 'z', -2.6, -1.9)); boolean(t, prism('c', offset_poly(REAR_IN, d), 'z', -2.6, -1.85))
    # 後擴散器：車尾下緣切開
    DIFF = [(-.64, .30), (-.55, .425), (.55, .425), (.64, .30), (.64, .0), (-.64, .0)]
    for t in (b.shell, liner): boolean(t, prism('c', DIFF, 'z', -2.6, -1.78))
    # 光條的槽
    nose = [(x, .333 + .0 * x) for x in np.linspace(-.66, .66, 45)]
    npath = b.front_path(nose)
    b.groove(npath, .013, .011)
    say('燈與進氣口')
    # ── 鈑件 ──
    for k, s in (('L', 1), ('R', -1)):
        sp = (.42, 1.3) if s > 0 else (-1.3, -.42)
        d = b.take(f'door_{k}', DOOR, 'x', sp); boolean(liner, b.cutter(DOOR, 'x', sp, -.022))
    b.take('hood', HOOD, 'y', (.30, 1.0))
    # 前後保險桿、葉子板的分件線：只切縫
    def seam(path, d=.03, w=GAP): boolean(b.shell, sweep('s', path, [(-w / 2, -d), (w / 2, -d), (w / 2, d), (-w / 2, d)]))
    def seam_prism(p, axis, span): boolean(b.shell, prism('s', offset_poly_line(p, GAP), axis, *span))
    for s in (1, -1):
        sp = (.5, 1.3) if s > 0 else (-1.3, -.5)
        seam_prism([(1.70, .54), (1.86, .50), (2.02, .455), (2.3, .40)], 'x', sp)          # 前保險桿上緣
        seam_prism([(-1.70, .60), (-1.90, .63), (-2.10, .70), (-2.4, .705)], 'x', sp)        # 後保險桿上緣
        seam_prism([(-.565, .80), (-.80, .87), (-1.0, .93), (-1.4, 1.2)], 'x', sp)           # 後葉子板與車頂
        seam_prism([(.96, .52), (.90, .60), (.83, .705), (.80, .80)], 'x', sp)               # 前葉子板後緣
    CLAM = round_poly([(-.36, -1.36), (.36, -1.36), (.70, -1.62), (.70, -1.90), (-.70, -1.90), (-.70, -1.62)], .05)
    b.take('rear_deck', CLAM, 'y', (.6, 1.1))
    port = [(1.02 + math.cos(a) * .052, .655 + math.sin(a) * .038) for a in np.linspace(0, 2 * math.pi, 28, endpoint=False)]
    b.take('charge_port', port, 'x', (.7, 1.2))
    say('鈑件')
    # 倒角與法線
    for n, o in {'body_shell': b.shell, **parts}.items():
        if LOD < 3:
            mod(o, 'BEVEL', width=.0011 if LOD == 0 else .0014, segments=2 if LOD == 0 else 1, limit_method='ANGLE', angle_limit=math.radians(50), use_clamp_overlap=True); bake(o)
        S.fit(o)
    weighted(shade(liner))
    remove(b.solid)
    say('倒角與法線', tris([b.shell, *parts.values()]))
    b.liner = liner; b.wells = wells; b.nose = npath
    return b


def _mx(o):
    o.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))); o.data.flip_normals(); return o


def _well(z, s, r):
    c = lathe('well', [(0, .50), (r - .188, .50), (r - .058, .60), (r - .018, .68), (r, .72), (r, 1.3), (0, 1.3)], 64); c.location = G((0, R, z)); apply_transform(c)
    return c if s > 0 else _mx(c)


def offset_poly_line(p, w):
    """折線加寬成細長的多邊形"""
    q = [np.array(a, float) for a in p]; L, Rr = [], []
    for i, a in enumerate(q):
        t = q[min(i + 1, len(q) - 1)] - q[max(i - 1, 0)]; t /= np.linalg.norm(t); n = np.array([-t[1], t[0]]) * w / 2
        L.append(tuple(a + n)); Rr.append(tuple(a - n))
    return L + Rr[::-1]
