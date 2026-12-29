"""夜刃的外觀零件：燈具、進氣口、擴散器、空力套件、尾翼、鏡頭後視鏡、雨刷"""
from yoruha_ext import *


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


def lamps(m, b):
    out = []
    add = out.append
    for s in (1, -1):
        f = (lambda p: p) if s > 0 else flip
        H = f(HEADLAMP)
        add(duct(b, 'lamp_duct', H, 'z', .09, m.trim))
        add(b.panel('lamp_back', offset_poly(H, .004), 'z', m.accent, out=-.062, t=.003))
        for i, (x, y) in enumerate([(.545, .398), (.625, .408), (.705, .432)]):
            h = b.skin.cast((s * x, y, 4), (0, 0, -1))[0]
            z = h[2]
            for o in (lathe('lamp_bezel', [(.0155, .004), (.0195, .006), (.0215, 0), (.0215, -.045), (.0155, -.045)], max(12, SEG // 3), m.gun, axis='z', closed=True),
                      lathe('headlight', [(0, .0045), (.006, .004), (.011, .0015), (.0155, -.003)], max(12, SEG // 3), m.lens, axis='z')):
                o.location = G((s * x, y + .002, z - .038)); add(o)
        # 日行燈：沿燈槽上緣往葉子板勾起
        top = [(.478, .386), (.56, .391), (.65, .405), (.72, .437), (.785, .49)]
        add(ribbon('drl', b.front_path([(s * p[0], p[1]) for p in bez([(x, y, 0) for x, y in top], 8)], out=-.012), .0055, .006, m.drl))
        add(ribbon('indicator', b.front_path([(s * p[0], p[1]) for p in bez([(.735, .425, 0), (.765, .45, 0), (.788, .478, 0)], 6)], out=-.018), .006, .006, m.amber))
        add(b.panel('lamp_cover', offset_poly(H, -.0022), 'z', m.lampglass, out=-.0015, t=.003, step=.02))
    add(ribbon('nose_line', [tuple(p) for p in b.front_path([(x, .333) for x in np.linspace(-.655, .655, 61)], out=-.0055)], .0065, .007, m.drl))
    # 車尾：內凹的黑色面板、貫穿尾燈、分段煞車燈
    add(duct(b, 'tail_duct', TAIL, 'z', .05, m.trim, s=-1))
    add(b.panel('tail_back', offset_poly(TAIL, .004), 'z', m.accent, out=-.036, t=.003, s=-1))
    curvey = lambda x: .752 + .030 * smooth(.36, .74, abs(x))
    add(ribbon('tail_bar', b.front_path([(x, curvey(x)) for x in np.linspace(-.765, .765, 71)], out=-.022, back=True), .007, .009, m.tail))
    for s in (1, -1):
        for i in range(9):
            x = .47 + i * .031
            y = curvey(x)
            add(ribbon('tail_blade', b.front_path([(s * x, y + .010), (s * (x + .008), y + .026)], out=-.026, back=True), .013, .006, m.tail))
        add(ribbon('indicator', b.front_path([(s * x, curvey(x) - .009) for x in np.linspace(.60, .755, 9)], out=-.024, back=True), .005, .006, m.amber))
        add(ribbon('reverse', b.front_path([(s * x, .744) for x in np.linspace(.20, .30, 6)], out=-.024, back=True), .005, .006, m.reverse))
    t = text('badge', 'Y O R U H A', .020, m.metal, .001); t.rotation_euler = (math.pi / 2, 0, 0)
    t.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, -1, 0), (0, 0, 0, 1)))
    z = b.skin.cast((0, .70, -4), (0, 0, 1))[0][2]
    t.rotation_euler = (math.pi / 2, 0, 0); t.location = G((0, .722, z - .0005)); add(t)
    return out


def openings(m, b):
    out = []
    for s in (1, -1):
        f = (lambda p: p) if s > 0 else flip
        out += [duct(b, 'intake_duct', f(SIDE_IN), 'z', .14, m.trim), honeycomb(b, 'intake_mesh', f(SIDE_IN), .0075, .045, m.grille)]
        out.append(b.panel('intake_back', offset_poly(f(SIDE_IN), .002), 'z', m.liner, out=-.13, t=.003))
        # 車側進氣口：內壁、導流片、光條
        out += [duct(b, 'side_duct', INTAKE, 'x', .13, m.trim, s=s), b.panel('side_back', INTAKE, 'x', m.liner, out=-.125, t=.003, s=s)]
        for z0, z1 in ((-.70, -.745), (-.775, -.825)):
            p = [np.array(q) - np.array((s * .035, 0, 0)) for q in b.side_path([(z0, .365), ((z0 + z1) / 2, .50), (z1, .645)], s)]
            out.append(ribbon('side_vane', bez(p, 6), .055, .006, m.carbon, up=(0, .2, 1)))
        out.append(ribbon('side_line', bez([tuple(q) for q in b.side_path([(-.628, .365), (-.65, .46), (-.668, .575), (-.71, .641)], s, out=-.014)], 8), .0045, .006, m.drl, up=(1, 0, 0)))
    out += [duct(b, 'intake_duct', CENTER_IN, 'z', .14, m.trim), honeycomb(b, 'intake_mesh', CENTER_IN, .0075, .045, m.grille), b.panel('intake_back', offset_poly(CENTER_IN, .002), 'z', m.liner, out=-.13, t=.003)]
    out += [duct(b, 'rear_duct', REAR_IN, 'z', .12, m.trim, s=-1), honeycomb(b, 'rear_mesh', REAR_IN, .0115, .035, m.grille, back=True), b.panel('rear_back', offset_poly(REAR_IN, .002), 'z', m.liner, out=-.11, t=.003, s=-1, step=.06)]
    # 牌照
    pz = b.skin.cast((0, .60, -4), (0, 0, 1))[0][2] - .004
    out.append(box('plate', (.38, .16, .008), (0, .592, pz), m.trim, r=.003))
    pl = make_plate(m, pz - .0045); out += pl
    # 後窗下的散熱葉片
    for i in range(6):
        z = -.76 - i * .092; w = .285 - .012 * i
        y = b.skin.top(0, z) - .034
        out.append(shade(weighted(sweep('louver', [(x, y - .10 * x * x, z) for x in np.linspace(-w, w, 13)], [(-.040, .016), (-.034, .021), (.034, -.010), (.040, -.018), (.034, -.016), (-.034, .014)], m.carbon))))
    out.append(ribbon('core_line', [(0, b.skin.top(0, z) - .062, z) for z in np.linspace(-.70, -1.26, 9)], .02, .006, m.ambient, up=(0, 1, 0)))
    return out


def make_plate(m, z):
    a = box('plate_face', (.37, .15, .003), (0, .592, z), m.leather2, r=.001)
    t = text('plate_text', 'YRH·2087', .072, m.label, .0006)
    t.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, -1, 0), (0, 0, 0, 1)))
    t.rotation_euler = (math.pi / 2, 0, 0); t.location = G((0, .592, z - .0022))
    return [a, t]


def aero(m, b):
    out = []
    nose = lambda x: 2.24 - .34 * (x / .9) ** 2
    # 前下擾流板：一片碳纖維，邊緣圓角，兩端翹起
    xs = np.linspace(-.80, .80, 41)
    def plate(name, front, back, ys, t, mat):
        v = []; n = len(xs)
        for e in (0, 1):
            for x in xs:
                lift = .05 * smooth(.62, .80, abs(x))
                v.append((x, ys + lift + (front(x) - back) * .01 * 0, front(x) if e == 0 else back))
        o = obj(name, v, [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], mat); recalc(o)
        mod(o, 'SOLIDIFY', thickness=t, offset=0); mod(o, 'BEVEL', width=t * .35, segments=2, limit_method='ANGLE'); bake(o)
        return weighted(shade(o))
    out.append(plate('splitter', lambda x: nose(x) + .004, 1.76, .150, .011, m.carbon))
    for x in (-.60, -.30, .30, .60):
        out.append(box('splitter_fin', (.005, .066, .17), (x, .184, nose(x) - .20), m.carbon, r=.002))
    # 側裙：刀片狀，尾端上揚
    for s in (1, -1):
        zs = np.linspace(.90, -.90, 25)
        path = [(s * (.935 + .018 * math.sin(math.pi * (.9 - z) / 1.8)), .122 + .09 * smooth(-.60, -.90, z) ** 1.5, z) for z in zs]
        out.append(weighted(shade(sweep('side_skirt', path, [(-.05, -.004), (-.05, .006), (.018, .006), (.026, .001), (.018, -.004)], m.carbon))))
        # 前輪後方的導流片
        out.append(ribbon('canard', bez([tuple(p) for p in b.front_path([(s * .74, .355), (s * .79, .37), (s * .85, .41)], out=.012)], 6), .06, .004, m.carbon, up=(0, 1, .25)))
    # 後擴散器
    v = []; zs = np.linspace(-1.66, -2.13, 14); xs2 = np.linspace(-.60, .60, 21)
    for z in zs:
        t = (-1.66 - z) / .47
        for x in xs2: v.append((x, .128 + .285 * t ** 1.35, z))
    w = len(xs2)
    o = recalc(obj('diffuser', v, [(j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i) for j in range(len(zs) - 1) for i in range(w - 1)], m.carbon))
    mod(o, 'SOLIDIFY', thickness=.008, offset=0); bake(o); out.append(weighted(shade(o)))
    out.append(prism('diffuser_wall', [(-.63, .13), (.63, .13), (.63, .43), (-.63, .43)], 'z', -1.79, -1.80, m.liner))
    for i, x in enumerate((-.50, -.36, -.22, -.075, .075, .22, .36, .50)):
        pts = [(-1.70, .135), (-1.73, .115), (-2.11 + abs(x) * .05, .205), (-2.14 + abs(x) * .05, .33), (-2.10, .39), (-1.95, .29)]
        f = prism('diffuser_fin', round_poly(pts, .015), 'x', x - .003, x + .003, m.carbon)
        mod(f, 'BEVEL', width=.0012, segments=2, limit_method='ANGLE'); bake(f); out.append(weighted(shade(f)))
    out.append(ribbon('diffuser_light', [(x, .41, -2.135 + .1 * x * x) for x in np.linspace(-.05, .05, 5)], .012, .014, m.tail))
    return out


def wing(m, b):
    """主動尾翼：平時貼著後廂蓋，升起時連支柱一起動"""
    node = empty('wing', (0, .862, -2.03))
    n = 45
    path, sec = [], airfoil(.25, .10, 14 if FINE else 8)
    xs = np.linspace(-.725, .725, n if FINE else 21)
    v = []
    for x in xs:
        k = 1 - .30 * smooth(.45, .725, abs(x))
        for c, t in sec: v.append((x, t * k + .012 * (x / .72) ** 2, c * k + .035 * (x / .72) ** 2))
    w = len(sec)
    f = [(i * w + j, i * w + (j + 1) % w, (i + 1) * w + (j + 1) % w, (i + 1) * w + j) for i in range(len(xs) - 1) for j in range(w)] + [tuple(range(w)), tuple(range((len(xs) - 1) * w, len(xs) * w))]
    a = weighted(shade(recalc(obj('wing_blade', v, f, m.carbon))))
    out = [a]
    for s in (1, -1):
        p = [(-.05, .0), (.06, .0), (.045, -.26), (-.035, -.26)]
        q = prism('wing_strut', round_poly(p, .004), 'x', s * .40 - .007, s * .40 + .007, m.gun); mod(q, 'BEVEL', width=.003, segments=3, limit_method='ANGLE'); bake(q); out.append(weighted(shade(q)))
        e = prism('wing_plate', round_poly([(-.125, -.012), (.10, -.004), (.085, .035), (-.12, .05)], .012), 'x', s * .728 - .002, s * .728 + .002, m.accent); mod(e, 'BEVEL', width=.001, segments=2, limit_method='ANGLE'); bake(e); out.append(weighted(shade(e)))
    out.append(ribbon('tail_wing', [(x, -.004 + .012 * (x / .72) ** 2, -.168 + .05 * (x / .72) ** 2) for x in np.linspace(-.30, .30, 17)], .004, .004, m.tail))
    for o in out: o.parent = node
    return node


def mirrors(m, b, doors):
    """鏡頭式後視鏡：碳纖維支架 + 水滴形鏡頭艙"""
    for k, s in (('L', 1), ('R', -1)):
        h = np.array(b.skin.cast((s * 3, .725, .50), (-s, 0, 0))[0])
        tip = np.array((s * 1.015, .80, .47))
        arm = bez([tuple(h - (s * .02, 0, 0)), tuple(h + (s * .05, .018, 0)), tuple(tip)], 8)
        o = shade(sweep('mirror_stem', arm, [(math.cos(a) * .030, math.sin(a) * .0065) for a in np.linspace(0, 2 * math.pi, 16, endpoint=False)], m.carbon, up=(0, 1, 0), scale=lambda t: 1 - .35 * t))
        prof = [(0, .075), (.010, .070), (.020, .050), (.0255, .015), (.0265, -.02), (.0245, -.05), (.0225, -.052)]
        pod = lathe('mirror', prof, max(12, SEG // 3), m.accent, axis='z'); pod.scale = (1.25, 1, .85); apply_transform(pod); pod.location = G(tip); 
        glass = lathe('mirror_glass', [(.0225, -.050), (.014, -.049), (.0125, -.052), (.009, -.0545), (0, -.056)], max(12, SEG // 3), m.unit, axis='z'); glass.location = G(tip)
        led = ribbon('mirror_led', [tuple(tip + (s * .0338 * math.cos(a), .0268 * math.sin(a) , .01 - abs(a) * .01)) for a in np.linspace(-.8, .8, 9)], .003, .003, m.amber, up=(0, 0, 1))
        for q in (o, pod, glass, led): doors[k].append(q)


def wipers(m, b):
    """兩支雨刷：節點原點在軸心，臂沿本地 -x；靜止時貼在玻璃下緣"""
    for i, x in enumerate((.44, -.06)):
        z = .955 - .42 * x * x - .012
        h = b.skin.cast((x, 3, z), (0, -1, 0))
        z2 = z - .34; h2 = b.skin.cast((x - .2, 3, z2), (0, -1, 0))
        tilt = math.atan2(z - z2, h2[0][1] - h[0][1])
        node = empty(f'wiper_{i}', tuple(np.array(h[0]) + np.array(h[1]) * .004))
        node.rotation_mode = 'XYZ'; node.rotation_euler = (-tilt, 0, 0)
        o = [ribbon('wiper_arm', [(-t * .27, .002, .012 + .006 * math.sin(t * 3.1)) for t in np.linspace(0, 1, 7)], .012, .005, m.trim, up=(0, 0, 1)),
             ribbon('wiper_blade', [(-.02 - t * .50, .004, .0045 + .004 * math.sin(t * 3.14)) for t in np.linspace(0, 1, 13)], .010, .010, m.trim, up=(0, 0, 1)),
             lathe('wiper_cap', [(0, .018), (.010, .017), (.012, .010), (.012, -.03)], 16, m.trim, axis='z')]
        for q in o: q.parent = node


def calipers(m):
    for k, s, z in (('FL', 1, 1), ('FR', -1, 1), ('RL', 1, -1), ('RR', -1, -1)):
        node = empty(f'caliper_{k}', (s * TX, R, z * AXLE))
        a0 = math.pi if z > 0 else 0
        pts = [(-s * .015, math.sin(a0 + a) * .176, math.cos(a0 + a) * .176) for a in np.linspace(-.42, .42, 13)]
        o = weighted(shade(sweep('caliper', pts, round_poly([(-.034, -.042), (.034, -.042), (.034, .042), (-.034, .042)], .012, 3), m.caliper, up=(1, 0, 0))))
        o.parent = node
        if FINE:
            t = text('caliper_text', 'YORUHA', .019, m.label, .0005)
            for v in t.data.vertices:
                a = a0 + (-v.co.x if s > 0 else v.co.x) / .176 * (1 if z > 0 else 1); r = .176 + v.co.y * (1 if z < 0 or True else -1)
                v.co = G((s * (.0275 + v.co.z), math.sin(a) * r, math.cos(a) * r))
            recalc(t); t.parent = node


def wheels(m):
    for rear in (0, 1):
        src = wheel(m, rear)
        for k, s in (('L', 1), ('R', -1)):
            node = empty(f"wheel_{'R' if rear else 'F'}{k}", (s * TX, R, -AXLE if rear else AXLE))
            for o in src:
                q = o.copy(); q.name = o.name; bpy.context.scene.collection.objects.link(q); q.parent = node
                if s < 0: q.rotation_euler = (0, 0, math.pi)
        for o in src: bpy.data.objects.remove(o)
