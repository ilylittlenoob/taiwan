"""
夜刃的座艙：戰機式單人感座艙、弧形全景螢幕、Yoke 方向盤。
眼睛在 (0.36, 0.925, -0.22)。螢幕內容（車速、轉速、導航）由遊戲畫上去：
pano_screen（弧形全景）、yoke_screen（方向盤中央）、節點 unit_anchor（車機螢幕的位置，25 × 14.65 cm）。
"""
from yoruha_ext import *
from yoruha_parts import ribbon

EYE = np.array((.36, .925, -.22))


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


def build(m, b, doors):
    S = b.skin; out = []; add = lambda *o: out.extend(x for x in o if x)
    half = lambda z, y, d=.03: max(.2, S.side(z, y) - d)
    L3 = lambda a, bb, c, d: [a, bb, c, d][LOD]

    # ── 地板、隔板 ──
    add(prism('floor', [(-.80, .152), (1.0, .152), (1.0, .158), (-.80, .158)], 'x', -.82, .82, m.trim))
    add(box('mat_L', (.46, .008, .62), (.36, .163, .32), m.suede, r=.003), box('mat_R', (.46, .008, .62), (-.36, .163, .32), m.suede, r=.003))
    rows = []
    for y in np.linspace(.15, .955, 9):
        w = half(-.70, y, .05)
        rows.append([(x * w, y, -.655 - .02 * (1 - x * x) - .03 * y) for x in np.linspace(-1, 1, 13)])
    bulk = surf('bulkhead', rows, m.suede, .012, 1, offset=0); add(bulk)
    add(prism('firewall', [(1.0, .15), (1.01, .15), (1.01, .655), (1.0, .655)], 'x', -.60, .60, m.trim))

    # ── 儀表台：整片曲面，兩端往駕駛包過來 ──
    prof = [(.955, .685), (.80, .696), (.62, .703), (.47, .709), (.425, .703), (.418, .680), (.445, .63), (.50, .55), (.56, .46), (.62, .35)]
    us = np.linspace(-1, 1, 17)
    wrap = lambda u: .17 * abs(u) ** 2.4
    rows = []
    for z, y in prof:
        k = smooth(.95, .5, z)
        rows.append([(u * half(z - wrap(u) * k, y, .034), y + .012 * k * abs(u) ** 3, z - wrap(u) * k) for u in us])
    dash = surf('dashboard', rows, m.leather, .012); add(dash)
    seams = []
    for zc in (.50, .507): seams.append(drop(dash, [(u * .66, .9, zc - .17 * abs(u) ** 2.4) for u in np.linspace(-1, 1, 90)]))
    for xk in (-.40, .0, .40): seams.append(drop(dash, [(xk, .9, z) for z in np.linspace(.52, .90, 30)]))
    add(*stitch(seams, m))
    # 出風口：螢幕下方一整條細縫 + 葉片
    arc = lambda x, z0=.40, k=.52: z0 - k * x * x
    add(ribbon('vent', [(x, .677, arc(x, .428, .40) - .008) for x in np.linspace(-.60, .60, 41)], .024, .012, m.trim, up=(0, 0, 1)))
    if FINE: add(*[box('vent_vane', (.0016, .019, .008), (x, .677, arc(x, .428, .40) - .015), m.metal, r=.0004, seg=1) for x in np.linspace(-.585, .585, L3(64, 24, 0, 0))])
    add(ribbon('ambient', [(x, .6575, arc(x, .436, .40) - .006) for x in np.linspace(-.62, .62, 41)], .0035, .004, m.ambient, up=(0, 0, 1)))

    # ── 弧形全景螢幕 ──
    n = L3(64, 40, 20, 14); w2, hh = .60, .052
    pc = lambda x: np.array((x, .752, arc(x, .392, .46)))
    def strip(name, w, h, back, mat, uv=False):
        v, f = [], []
        for i in range(n + 1):
            x = (i / n * 2 - 1) * w; c = pc(x)
            for e in (-1, 1): v.append((c[0], c[1] + e * h * .985, c[2] + e * h * .17 + back))
        f = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(n)]
        o = obj(name, v, f, mat)
        if o.data.polygons[n // 2].normal.dot(Vector((0, 1, 0))) < 0: o.data.flip_normals()
        if uv:
            l = o.data.uv_layers.new(name='UVMap').data
            for p in o.data.polygons:
                for li in p.loop_indices:
                    vi = o.data.loops[li].vertex_index; l[li].uv = (1 - (vi // 2) / n, vi % 2)
        return shade(o)
    add(strip('pano_screen', w2, hh, 0, m.pano, True))
    bez2 = strip('pano_bezel', w2 + .010, hh + .007, .0016, m.accent); mod(bez2, 'SOLIDIFY', thickness=.011, offset=-1); mod(bez2, 'BEVEL', width=.0025, segments=2, limit_method='ANGLE'); bake(bez2); add(weighted(shade(bez2)))
    add(ribbon('pano_edge', [tuple(pc(x) + (0, -hh * .985 - .0095, -hh * .17 - .001)) for x in np.linspace(-w2, w2, 41)], .0022, .003, m.metal, up=(0, 0, 1)))

    # ── 車機：中央平板，面向駕駛 ──
    ua, ut, uy = (.0, .624, .335), math.radians(17), math.radians(9)
    fr = box('unit_frame', (.264, .1605, .010), (0, 0, 0), m.gun, r=.004, seg=3); apply_transform(fr)
    # box 的座標是遊戲軸：厚度沿 z；轉成文字平面再放
    fr.data.transform(facing(0, 0).inverted()); fr.data.transform(Matrix.Translation((0, 0, -.0065)))
    place(fr, ua, tilt=ut, yaw=uy); add(fr)
    e = empty('unit_anchor'); e.matrix_basis = Matrix.Translation(G(ua)) @ facing(ut, uy)
    stem = sweep('unit_stem', [(0, .614, .36), (0, .594, .42), (0, .574, .50)], round_poly([(-.05, -.02), (.05, -.02), (.05, .02), (-.05, .02)], .008, 3), m.gun); add(weighted(shade(stem)))

    # ── 中央鞍座：從儀表台延伸到座椅之間 ──
    cw = lambda z: .105 + .03 * smooth(.20, .45, z)
    ctop = curve([(-.60, .43), (-.30, .435), (-.05, .455), (.15, .49), (.32, .54), (.46, .585)])
    rows = []
    for z in np.linspace(-.62, .50, 12):
        w, t = cw(z), ctop(z)
        rows.append([(-w - .02, .15, z), (-w - .012, t - .10, z), (-w, t - .022, z), (-w + .014, t, z), (0, t + .003, z), (w - .014, t, z), (w, t - .022, z), (w + .012, t - .10, z), (w + .02, .15, z)])
    con = surf('console', rows, m.leather, 0); add(con)
    add(*stitch([drop(con, [(s * (cw(z) - .012), .9, z) for z in np.linspace(-.60, -.06, 60)]) for s in (1, -1)], m))
    # 碳纖維面板（貼著鞍座斜面）
    def deck(z): return ctop(z) + .0035
    slope = lambda z: math.atan2(ctop(z + .02) - ctop(z - .02), .04)
    v, f = [], []
    zs = np.linspace(-.05, .40, 24)
    for z in zs: v += [(-cw(z) + .018, deck(z), z), (0, deck(z) + .001, z), (cw(z) - .018, deck(z), z)]
    for i in range(len(zs) - 1):
        for j in range(2): a = i * 3 + j; f.append((a, a + 1, a + 4, a + 3))
    pl = recalc(obj('console_plate', v, f, m.carbon)); mod(pl, 'SOLIDIFY', thickness=.003, offset=0); mod(pl, 'BEVEL', width=.0008, segments=2, limit_method='ANGLE'); bake(pl); add(weighted(shade(pl)))
    for s in (1, -1): add(ribbon('console_trim', [(s * (cw(z) - .0165), deck(z) + .001, z) for z in zs], .003, .004, m.metal))
    add(*[ribbon('ambient', [(s * (cw(z) + .010), ctop(z) - .085, z) for z in np.linspace(-.55, .42, 24)], .003, .004, m.ambient) for s in (1, -1)])

    def key(x, z, name, w=.030, d=.017, mat=None, lit=None):
        t = slope(z); y = deck(z) + .004
        k = box('key', (w, .007, d), (x, y, z), mat or m.knob, r=.0018, rot=(-t, 0, 0)); add(k)
        if name: add(label(name, .0062, (x, y + .0040 / math.cos(t), z), lit or m.label, tilt=math.pi / 2 - t))
    for i, row in enumerate((('RAIN', 'LIFT', 'WING'), ('ESC', 'REGEN', 'DRIFT'), ('HAZARD', 'LOCK', 'CAM'))):
        for j, s in enumerate(row): key((1 - j) * .038, .245 - i * .025, s, lit=m.warn if s in ('HAZARD', 'DRIFT') else None)
    # 旋鈕：驅動模式與音量（滾花是真的）
    def dial(x, z, r, h, name):
        t = slope(z); g = []
        k = L3(48, 30, 16, 10)
        prof = [(0, h), (r * .80, h), (r * .88, h - .0012), (r * .92, h - .003), (r * .92, .003), (r, .002), (r, 0)]
        o = lathe('knob', prof, k * 2 if FINE else k, m.knob, axis='y')
        if FINE:
            for vtx in o.data.vertices:
                q = UNG(vtx.co); a = round(math.atan2(q[2], q[0]) / (math.pi / k)); rr = math.hypot(q[0], q[2])
                if a % 2 and .85 * r < rr < .95 * r: vtx.co.x *= .955; vtx.co.y *= .955
        g += [o, lathe('knob_cap', [(0, h + .0006), (r * .70, h + .0006), (r * .74, h - .0002)], k, m.metal, axis='y'), lathe('knob_ring', [(r * 1.04, .0005), (r * 1.10, .0018), (r * 1.16, .0005)], k, m.ambient, axis='y')]
        g.append(box('knob_mark', (.0012, .0008, r * .5), (0, h + .0008, r * .42), m.label, r=0))
        for q in g: apply_transform(q); q.rotation_euler = (-t, 0, 0); q.location = G((x, deck(z) + .001, z))
        add(*g, label(name, .0058, (x, deck(z - r * 1.55) + .001, z - r * 1.55), m.label, tilt=math.pi / 2 - t))
    dial(.050, .125, .021, .020, 'DRIVE'); dial(-.050, .125, .021, .020, 'VOL')
    # 啟動鈕：紅色掀蓋
    z = .125; t = slope(z)
    for q in (lathe('start', [(0, .006), (.010, .006), (.0125, .004), (.013, 0)], 28, m.metal, axis='y'), lathe('start_ring', [(.0142, .001), (.0158, .0025), (.0174, .001)], 28, m.warn, axis='y')):
        q.rotation_euler = (-t, 0, 0); q.location = G((0, deck(z), z)); add(q)
    add(label('START', .0052, (0, deck(.125) + .0068, .125), m.warn, tilt=math.pi / 2 - t))
    # 換檔撥桿：短的飛行搖桿
    sh = surf('shifter', [[(math.cos(a) * r * 1.25, y, .030 + zz + math.sin(a) * r) for a in np.linspace(0, 2 * math.pi, 10, endpoint=False)] for y, r, zz in ((.462, .011, 0), (.49, .010, .002), (.507, .014, .002), (.525, .017, 0), (.545, .0175, -.004), (.560, .013, -.008), (.566, .004, -.010), (.5665, .0002, -.010))], m.leather2, close=True); add(sh)
    add(lathe('shift_base', [(0, .008), (.022, .007), (.030, 0)], 32, m.metal, axis='y')); out[-1].location = G((0, .463, .030))
    add(label('R  N  D', .0075, (0, deck(-.012) + .001, -.012), m.label, tilt=math.pi / 2 - slope(-.012)))
    # 扶手
    arm = surf('armrest', [[(-.085, .425, z), (-.083, .475 + e, z), (-.045, .492 + e, z), (.045, .492 + e, z), (.083, .475 + e, z), (.085, .425, z)] for z, e in ((-.585, -.04), (-.57, -.005), (-.45, 0), (-.25, 0), (-.125, -.005), (-.11, -.04))], m.leather2); add(arm)
    add(*stitch([drop(arm, [(s * .052, .9, z) for z in np.linspace(-.56, -.14, 50)]) for s in (1, -1)], m))

    seats(m, add)
    yoke(m, add)
    door_cards(m, b, doors)
    overhead(m, b, add)

    # ── 踏板 ──
    for x, w, y in ((.44, .075, .27), (.27, .055, .275)):
        p = box('pedal', (w, .13, .008), (x, y, .74), m.metal, r=.003, rot=(.5, 0, 0)); add(p)
        if FINE: add(*[box('pedal_stud', (w * .8, .005, .006), (x, y - .045 + i * .018, .733 - (.045 - i * .018) * -.5), m.trim, r=.001, rot=(.5, 0, 0)) for i in range(6)])
        add(ribbon('pedal_arm', [(x, y + .03, .76), (x, y + .14, .82), (x, y + .24, .90)], .018, .008, m.gun))
    # 後隔板：橫桿、安全帶座、氣氛燈
    add(tube('harness_bar', [(x, .80, -.63) for x in np.linspace(-.66, .66, 13)], .017, m.gun, n=16), ribbon('ambient', [(x, .945, -.672) for x in np.linspace(-.42, .42, 21)], .003, .004, m.ambient, up=(0, 0, 1)))
    # 合併：減少繪製次數（依材質分組，遊戲裡只有一個內裝節點）
    groups = {}
    for o in out:
        if o.name.split('.')[0] in ('pano_screen',) or o.parent: continue
        groups.setdefault(o.data.materials[0].name, []).append(o)
    for k, g in groups.items(): join('cabin_' + k, g)
    return out


def seats(m, add):
    # 坐姿曲線：(z, y)，座墊前緣 → 臀部 → 背 → 頭枕；座椅底下是碳纖維殼
    spine = [(.27, .300), (.24, .345), (.10, .352), (-.04, .325), (-.17, .300), (-.27, .325), (-.335, .42), (-.385, .55), (-.435, .69), (-.475, .81), (-.500, .885), (-.515, .955), (-.522, .985)]
    width = [.205, .225, .235, .235, .228, .220, .220, .232, .238, .215, .150, .125, .10]
    side = [.01, .035, .055, .070, .078, .080, .085, .092, .085, .045, .018, .015, .01]
    N = []
    for i, p in enumerate(spine):
        a, c = np.array(spine[max(0, i - 1)]), np.array(spine[min(len(spine) - 1, i + 1)]); t = (c - a) / np.linalg.norm(c - a)
        N.append((t[1], -t[0]) if (t[1] * .3 - t[0]) > 0 else (-t[1], t[0]))
    us = (-1, -.96, -.80, -.56, -.25, 0, .25, .56, .80, .96, 1)
    lift = (.55, 1.0, .95, .30, .03, 0, .03, .30, .95, 1.0, .55)
    for k in (1, -1):
        cx = k * .36
        def pt(i, u, h):
            z, y = spine[i]; return (cx + u * width[i], y + N[i][1] * h, z + N[i][0] * h)
        shell = surf('seat_shell', [[pt(i, u * 1.05, side[i] * l - .030 - (.012 if abs(u) < .9 else 0)) for u, l in zip(us, lift)] for i in range(len(spine))], m.carbon, .010, offset=1); add(shell)
        pad = surf('seat_pad', [[pt(i, u, side[i] * l - (.018 if abs(u) == 1 else 0)) for u, l in zip(us, lift)] for i in range(len(spine))], m.leather, .022, offset=-1); add(pad)
        # 中央：一格一格的灰色皮革
        def at(s, u, h):
            i = min(len(spine) - 2, int(s)); f = s - i
            a, c = np.array(pt(i, u, side[i] * .02 + h)), np.array(pt(i + 1, u, side[i + 1] * .02 + h)); return a + (c - a) * f
        cells = [(1.15, 2.0), (2.1, 2.95), (3.05, 3.9)] + [(6.1 + j * .62, 6.1 + j * .62 + .54) for j in range(5)]
        pads, lines = [], []
        for a, c in cells:
            rows = [[at(a + (c - a) * t, u * .47, h) for u, h in zip((-1, -.94, -.5, 0, .5, .94, 1), hh)] for t, hh in ((0, (-.004,) * 7), (.06, (0, .007, .009, .009, .009, .007, 0)), (.5, (0, .010, .013, .013, .013, .010, 0)), (.94, (0, .007, .009, .009, .009, .007, 0)), (1, (-.004,) * 7))]
            pads.append(surf('seat_cell', rows, m.leather2, 0, max(1, [2, 2, 1, 1][LOD])))
            for q in (.09, .91): lines.append([tuple(at(a + (c - a) * q, u * .44, .0118)) for u in np.linspace(-1, 1, 24)])
        add(*pads)
        add(*stitch(lines, m))
        edge = []
        for s in (1, -1):
            for u in (.585, .61):
                edge.append([tuple(at(t, s * u, .030 * (1 if 1 < t < 9 else .4) + .002)) for t in np.linspace(1, 9.3, 90)])
        me = pad.data; tree = BVHTree.FromPolygons([v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons])
        snap = []
        for l in edge:
            q = []
            for p in l:
                h = tree.find_nearest(Vector(G(p)))
                if h[0]: q.append(UNG(h[0] + h[1] * .0008))
            snap.append(q)
        add(*stitch(snap, m))
        # 肩帶
        for s in (1, -1):
            p = [tuple(at(t, s * (.30 - .10 * (9.3 - t) / 4), .016)) for t in np.linspace(9.35, 5.6, 16)] + [tuple(at(5.1, s * .10, .03)), tuple(at(4.6, s * .04, .045))]
            p = [(cx + s * .075, .80, -.61), (cx + s * .072, .875, -.545)] + p
            add(strap(p, .046, m.strap))
        add(lathe('buckle', [(0, .016), (.018, .015), (.026, .010), (.028, 0)], 28, m.gun, axis='z')); q = out_last(add); q.rotation_euler = (math.radians(35), 0, math.pi); q.location = G(tuple(at(4.55, 0, .055)))
        t = text('badge', 'YORUHA', .022, m.stitch, .0006); place(t, tuple(np.array(at(10.5, 0, .012))), tilt=math.radians(8)); add(t)


def out_last(add): return add.__closure__[0].cell_contents[-1]


def strap(p, w, mat):
    """左右方向保持水平的織帶"""
    P = [np.array(q) for q in bez(p, 4)]; v = []
    for i, q in enumerate(P):
        for e in (-1, -.92, .92, 1): v.append((q[0] + e * w / 2, q[1], q[2]))
    o = recalc(obj('harness', v, [(i * 4 + j, i * 4 + j + 1, i * 4 + j + 5, i * 4 + j + 4) for i in range(len(P) - 1) for j in range(3)], mat))
    mod(o, 'SOLIDIFY', thickness=.0022, offset=0); bake(o)
    return shade(o)


def yoke(m, add):
    """Yoke：以本地座標建模，轉軸在原點，正面朝 -z（駕駛）"""
    col = empty('steering_column', (.36, .628, .205)); col.rotation_euler = (math.radians(-20) * -1, 0, 0)
    node = empty('steering_wheel', (0, 0, 0), col)
    g = []
    # 握把：兩側直立、下方平，上方開口
    for s in (1, -1):
        path = bez([(s * .062, -.058, .004), (s * .115, -.066, .002), (s * .152, -.045, 0), (s * .163, .0, 0), (s * .160, .042, 0), (s * .146, .078, -.004)], 10)
        r = lambda t: 1.0 + .16 * math.sin(math.pi * min(1, t * 1.15)) - .35 * smooth(.92, 1, t)
        g.append(shade(sweep('steering_rim', path, [(math.cos(a) * .0165, math.sin(a) * .0195) for a in np.linspace(0, 2 * math.pi, [20, 14, 10, 8][LOD], endpoint=False)], m.leather, up=(0, 0, 1), scale=r)))
        g += stitch([[(q[0] - s * .0125 * 1.12, q[1] - .002, q[2] - .0135) for q in path[14:46]]], m, pitch=.006)
        # 拇指按鍵艙
        pod = surf('yoke_pod', [[(s * x, y, z) for x, y in ((.060, -.040), (.060, .030), (.095, .040), (.150, .034), (.152, -.030), (.10, -.046))] for z in (.010, -.004, -.011, -.012)], m.plastic, close=True); g.append(pod)
        cap = prism('yoke_face', round_poly([(s * .064, -.034), (s * .064, .026), (s * .096, .035), (s * .144, .029), (s * .146, -.026), (s * .10, -.040)], .008), 'z', -.0125, -.0100, m.accent); g.append(weighted(shade(cap)))
        names = (('REC', 'BOOST', 'LIGHT'), ('NAV', 'VOICE', 'MENU'))[0 if s > 0 else 1]
        for i, nm in enumerate(names):
            y = .017 - i * .019
            g.append(box('yoke_key', (.026, .013, .004), (s * .124, y, -.0135), m.knob, r=.0018))
            if FINE:
                t = text('label', nm, .0052, m.warn if nm == 'BOOST' else m.label, .0002); place(t, (s * .124, y, -.0157)); g.append(t)
        g.append(lathe('yoke_wheel', [(0, .006), (.007, .006), (.0085, .0045), (.0085, -.004)], 20, m.metal, axis='z')); g[-1].data.transform(Matrix.Rotation(math.pi, 4, 'X') @ Matrix.Rotation(0, 4, 'Z')); g[-1].location = G((s * .085, .010, -.0125))
        # 碳纖維換檔撥片
        p = prism('paddle', round_poly([(s * .085, -.01), (s * .095, .050), (s * .150, .072), (s * .158, .035), (s * .135, -.015)], .008), 'z', .030, .033, m.carbon); g.append(weighted(shade(p)))
    hub = surf('yoke_hub', [[(x * k, y * k - .004, z) for x, y in ((-.070, -.052), (-.074, 0), (-.066, .044), (0, .052), (.066, .044), (.074, 0), (.070, -.052), (0, -.060))] for z, k in ((.045, .55), (.030, .85), (.006, 1.0), (-.006, 1.0), (-.010, .96), (-.0105, .0))], m.plastic, close=True); g.append(hub)
    scr = obj('yoke_screen', [(-.048, -.026, -.0128), (.048, -.026, -.0128), (.048, .030, -.0128), (-.048, .030, -.0128)], [(0, 1, 2, 3)], m.yokescreen)
    if scr.data.polygons[0].normal.y < 0: scr.data.flip_normals()
    uv = scr.data.uv_layers.new(name='UVMap').data
    for li, l in enumerate(scr.data.loops): x, y, _ = UNG(scr.data.vertices[l.vertex_index].co); uv[li].uv = (.5 - x / .096, (y + .026) / .056)
    g.append(weighted(shade(prism('yoke_glass', round_poly([(-.054, -.032), (.054, -.032), (.054, .036), (-.054, .036)], .006), 'z', -.0122, -.0085, m.accent))))
    t = text('label', 'YORUHA', .0075, m.label, .0002); place(t, (0, -.043, -.0118)); g.append(t)
    byname = {}
    for o in g: byname.setdefault(o.data.materials[0].name, []).append(o)
    for k, q in byname.items(): join('steering_' + k, q).parent = node
    scr.parent = node
    c = sweep('steering_stalk', [(0, 0, .03), (0, -.01, .12), (0, -.02, .30)], circle(.030, 20), m.trim); shade(c); c.parent = col


def door_cards(m, b, doors):
    """門板：跟著車門曲面內縮 4.5 cm"""
    S = b.skin
    # 車門的內側輪廓，扣掉車窗
    card = b.hollow('card', .008, .040)
    for k, s in (('L', 1), ('R', -1)):
        sp = (.42, 1.2) if s > 0 else (-1.2, -.42)
        c = copy(card, f'door_card_{k}'); boolean(c, b.cutter(DOOR, 'x', sp, -.024), 'INTERSECT'); boolean(c, b.cutter(WINDOW, 'x', sp, .004))
        c.data.materials.clear(); c.data.materials.append(m.leather); weighted(shade(c)); doors[k].append(c)
        X = lambda z, y, d: s * (S.side(z, y) - d)
        arm = surf('door_arm', [[(X(z, .50, .045), .535, z), (X(z, .50, .045 + w), .528, z), (X(z, .50, .052 + w), .505, z), (X(z, .50, .046 + w * .8), .478, z), (X(z, .45, .045), .455, z)] for z, w in ((-.42, .005), (-.38, .05), (-.20, .062), (.05, .058), (.25, .045), (.42, .02), (.50, .004))], m.leather2, .006); doors[k].append(arm)
        doors[k] += stitch([[(X(z, .50, .062), .5385 - .000, z) for z in np.linspace(-.36, .30, 70)], [(X(z, .64, .0492), .64 + .02 * z, z) for z in np.linspace(-.42, .56, 90)]], m)
        doors[k].append(ribbon('ambient', [(X(z, .60 + .03 * z, .0495), .60 + .03 * z, z) for z in np.linspace(-.44, .58, 30)], .003, .003, m.ambient))
        doors[k].append(ribbon('door_blade', [(X(z, .575 + .03 * z, .052), .575 + .03 * z, z) for z in np.linspace(-.44, .56, 30)], .003, .030, m.carbon, up=(s, 0, 0)))
        h = tube('door_pull', bez([(X(.30, .55, .05), .555, .30), (X(.27, .55, .085), .562, .27), (X(.12, .55, .085), .558, .12), (X(.09, .55, .05), .55, .09)], 8), .007, m.metal, n=14); doors[k].append(h)
        for i, nm in enumerate(('DOOR', 'GLASS', 'SEAT')):
            q = box('door_key', (.018, .006, .030), (X(-.08 - i * .042, .50, .078), .530, -.08 - i * .042), m.knob, r=.002); doors[k].append(q)
            if FINE:
                t = text('label', nm, .006, m.label, .0002); place(t, (X(-.08 - i * .042, .50, .078), .5336, -.08 - i * .042), tilt=math.pi / 2); doors[k].append(t)
        # 喇叭：同心圓孔網
        z0, y0 = .44, .34
        n = np.array((-s, 0, 0)); sp2 = []
        for r, cnt in ((.012, 6), (.024, 12), (.036, 18), (.048, 24)) if FINE else ():
            for i in range(cnt):
                a = 2 * math.pi * i / cnt; q = lathe('speaker', [(0, 0), (.0032, 0)], 8, m.trim); yy, zz = y0 + math.cos(a) * r, z0 + math.sin(a) * r
                if s > 0: q.data.flip_normals()
                q.location = G((X(zz, yy, .0492), yy, zz)); sp2.append(q)
        if sp2: doors[k].append(join('speaker', sp2))
        doors[k].append(lathe('speaker_ring', [(.054, 0), (.0565, .003), (.059, 0)], 40, m.metal)); q = doors[k][-1]
        if s > 0: _flip(q)
        q.location = G((X(z0, y0, .048), y0, z0))
    remove(card)


def _flip(o): o.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))); o.data.flip_normals()


def overhead(m, b, add):
    """頭頂開關面板：戰機式撥動開關"""
    S = b.skin; z0 = -.10
    y = lambda z: S.top(0, z) - .040
    rows = [[(x, y(z) - d * (1 - (abs(x) / .11) ** 4 * .8), z) for x in np.linspace(-.11, .11, 7)] for z, d in ((.02, .0), (.01, .016), (-.10, .022), (-.21, .016), (-.22, .0))]
    add(surf('overhead', rows, m.plastic, .004))
    for i in range(4):
        for j in range(2):
            x, z = .072 - i * .048, -.055 - j * .085
            yy = y(z) - .0215
            add(lathe('toggle_nut', [(.003, -.004), (.0065, -.004), (.0072, 0)], 6, m.metal, axis='y')); out_last(add).location = G((x, yy, z))
            add(tube('toggle', [(x, yy, z), (x, yy - .010, z - .003), (x, yy - .017, z - .0055)], .0021, m.metal, n=10, scale=lambda t: 1 + .7 * t))
            if FINE:
                t = text('label', (('PUMP', 'INV A', 'INV B', 'AUX'), ('CABIN', 'HUD', 'FOG', 'MAIN'))[j][i], .0062, m.warn if i == 3 and j else m.label, .0002)
                t.data.transform(Matrix(((-1, 0, 0, 0), (0, -1, 0, 0), (0, 0, -1, 0), (0, 0, 0, 1))))
                t.location = G((x, yy - .0006, z + .021)); add(t)
    add(ribbon('ambient', [(x, y(-.225) - .004, -.226) for x in np.linspace(-.09, .09, 9)], .003, .003, m.ambient, up=(0, 0, 1)))
