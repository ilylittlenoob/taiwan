"""Apex F 的座艙：碳纖維單體殼內側、躺平的座椅、頭枕護墊、帶螢幕的方向盤、換檔撥片、踏板；頭盔是另一個節點（遊戲掛在駕駛頭上）"""
from apexf import *

WHEEL, LEAN, GRIP, TUBE = (0, .590, .405), 20, .132, .0165
HIP = (0, .222, .135)
KEEL = feature(SPEC, 'keel')
EDGE = curve([(z, x) for x, z in COCK[:11]])


def tub(m, c):
    S = c.S; rows = []
    for z in np.linspace(1.16, -.505, by_lod(44, 30, 20, 14)):
        w = min(.262, S.side(z, .45 if z < .9 else .42) - .020) * (1 - .45 * smooth(-.36, -.52, z)); inside_ = z < .552
        e = EDGE(z) - .0015 if inside_ else w * .8; t = S.top(e, z) - (.0015 if inside_ else .030); lo = max(.124, KEEL(z) + .022); f = smooth(.55, 1.05, z)   # 地板跟著鼻錐往上
        h = [(e, t), (e, t - .016), (max(e, min(w, e + .03)), t - .050), (w, .52 if z < .7 else t - .09), (w, .36), (w * (.97 - .10 * f), lo + .10), (w * (.80 - .18 * f), lo + .018 + .012 * f), (w * .45, lo), (0, lo)]
        for i in range(3, len(h)):   # 不可穿出車殼：往內、往上讓開
            x, y = h[i]; x = min(x, max(0, S.side(z, y) - .018)) if i < 6 else x; low_ = S.cast((x, -1, z), (0, 1, 0)); h[i] = (x, max(y, low_[0][1] + .018) if low_ else y)
        rows.append([(x, y, z) for x, y in h] + [(-x, y, z) for x, y in h[-2::-1]])
    o = surf('tub', rows, m.plastic, 0, by_lod(2, 1, 1, 0)); mod(o, 'SOLIDIFY', thickness=.004, offset=0); bake(o); c.add(weighted(shade(o)))
    # 前後隔板
    for z, k in ((1.155, 0), (-.500, 1)):
        q = rows[0] if not k else rows[-1]; c.add(weighted(shade(prism('bulkhead', [(x, y) for x, y, _ in q], 'z', z, z - .004, m.carbon))))
    # 開口的護邊：沿著切口
    p = [(x * 1.0, S.top(x * 1.02, z) + .0005, z) for x, z in COCK]
    c.add(shade(sweep('coaming', p, circle(.0052, by_lod(12, 10, 6, 5)), m.trim, closed=True)))


def headrest(m, c):
    p = [(.186, .668, .030), (.192, .676, -.10), (.188, .690, -.25), (.160, .706, -.37), (.090, .720, -.440), (0, .725, -.460)]; p = p + [(-x, y, z) for x, y, z in p[-2::-1]]
    sec = round_poly([(-.022, -.060), (.022, -.060), (.022, .030), (-.022, .030)], .014, 3)
    c.add(weighted(shade(sweep('headrest', bez(p, by_lod(10, 7, 4, 3)), sec, m.pad, scale=lambda t: .12 + .88 * smooth(0, .22, min(t, 1 - t))))))


def seat(m, c):
    n0 = len(c.out); hz, hy = HIP[2], HIP[1]
    spine = [(.40, .300, .150), (.27, .205, .175), (.10, .132, .195), (-.02, .128, .200), (-.11, .172, .198), (-.20, .262, .195), (-.29, .368, .200), (-.37, .470, .195), (-.43, .548, .165)]
    us = [(-1, .085), (-.90, .075), (-.62, .022), (0, 0), (.62, .022), (.90, .075), (1, .085)]; rows = []
    for i, (z, y, w) in enumerate(spine):
        a, b = np.array(spine[max(0, i - 1)][:2]), np.array(spine[min(len(spine) - 1, i + 1)][:2]); t = (b - a) / np.linalg.norm(b - a); n = (t[1], -t[0])
        rows.append([(u * w, y + n[1] * h, hz + z - .0 + n[0] * h) for u, h in us])
    c.add(surf('seat_shell', rows, m.carbon, .006)); pad = [[(x * .93, y + .006, z + .003) for x, y, z in r[1:-1]] for r in rows[1:-1]]
    c.add(surf('seat_pad', pad, m.suede, .012))
    c.node('seat_driver', HIP, n0)


def wheel(m, c):
    """方向盤：中央面板與螢幕、兩側直握把、按鍵、旋鈕；撥片在背面"""
    col = empty('steering_column', WHEEL); col.rotation_euler = (math.radians(LEAN), 0, 0); node = empty('steering_wheel', (0, 0, 0), col); g = []; r = GRIP
    for s in (1, -1):   # 握把：繞著軸心的弧，手指沿著它握住
        a = np.radians(np.linspace(-34, 44, by_lod(22, 16, 10, 7))); p = [(s * math.cos(q) * r, math.sin(q) * r, 0) for q in a]
        p = [(s * .085, -.088, .004)] + p + [(s * .078, .098, .004)]; p = bez(p, by_lod(3, 2, 1, 1))
        g.append(shade(sweep('steering_rim', p, [(math.cos(t) * TUBE * .96, math.sin(t) * TUBE * 1.06) for t in np.linspace(0, 2 * math.pi, by_lod(20, 16, 10, 7), endpoint=False)], m.grip, up=(0, 0, 1))))
        if FINE: g += stitch([[(x * .9, y * .9, -TUBE * .80) for x, y, z in p]], m, pitch=.0065)
    face = [(-.070, -.082), (.070, -.082), (.100, -.050), (.104, .020), (.086, .074), (.060, .088), (-.060, .088), (-.086, .074), (-.104, .020), (-.100, -.050)]
    g.append(weighted(shade(surf('steering_body', [[(x * k, y * k, z) for x, y in face] for z, k in ((.030, .02), (.030, .70), (.022, .92), (.006, 1), (-.008, 1), (-.0125, .965), (-.0128, .02))], m.carbon, close=True))))
    # 螢幕
    w, h, y0 = .116, .070, .026; sc = obj('yoke_screen', [(-w / 2, y0 - h / 2, -.0150), (w / 2, y0 - h / 2, -.0150), (w / 2, y0 + h / 2, -.0150), (-w / 2, y0 + h / 2, -.0150)], [(0, 1, 2, 3)], m.yokescreen)
    uv = sc.data.uv_layers.new(name='UVMap').data
    for i, l in enumerate(sc.data.loops): x, y = [(-1, 0), (1, 0), (1, 1), (-1, 1)][l.vertex_index]; uv[i].uv = (.5 - x * .5, y)
    if sc.data.polygons[0].normal.dot(Vector(G((0, 0, -1)))) < 0: sc.data.flip_normals()
    sc.parent = node
    fr = prism('screen_frame', round_poly([(-w / 2 - .006, y0 - h / 2 - .006), (w / 2 + .006, y0 - h / 2 - .006), (w / 2 + .006, y0 + h / 2 + .006), (-w / 2 - .006, y0 + h / 2 + .006)], .007), 'z', -.0110, -.0145, m.trim); g.append(weighted(shade(fr)))
    # 按鍵：字朝駕駛（駕駛的右邊是 -x）
    keys = [('N', .083, .052, m.key_g), ('DRINK', .088, .026, m.key_b), ('PIT', .088, .000, m.key_r), ('RADIO', -.083, .052, m.key_y), ('OT', -.088, .026, m.key_r), ('BOX', -.088, .000, m.key_b), ('+', .040, -.022, m.key_y), ('-', .018, -.022, m.key_y), ('+', -.018, -.022, m.key_g), ('-', -.040, -.022, m.key_g)]
    for t, x, y, mt in keys:
        g.append(lathe('steering_key', [(0, -.0185), (.0055, -.0185), (.0066, -.0172), (.0066, -.0125), (.0084, -.0125), (.0090, -.0118)], by_lod(24, 16, 10, 8), mt, axis='z')); g[-1].location = G((x, y, 0))
        if FINE: q = text('label', t, .0048, m.label, .0002); place(q, (x, y - .0125, -.0134)); g.append(q)
    for x, y, rr, t in ((.050, -.052, .0115, 'DIFF'), (0, -.056, .0130, 'STRAT'), (-.050, -.052, .0115, 'BRAKE')):
        k = by_lod(40, 28, 14, 10); g.append(lathe('steering_dial', [(0, -.0235), (rr * .8, -.0235), (rr * .92, -.0215), (rr * .92, -.0150), (rr * 1.1, -.0135), (rr * 1.15, -.0115)], k, m.knob, axis='z')); g[-1].location = G((x, y, 0))
        g.append(box('dial_mark', (.0016, rr * .8, .001), (x, y + rr * .45, -.0238), m.label, r=0))
        if FINE: q = text('label', t, .0046, m.label, .0002); place(q, (x, y - rr * 1.5, -.0134)); g.append(q)
    for s in (1, -1):   # 換檔撥片與離合器撥片
        g.append(weighted(shade(prism('paddle', round_poly([(s * .050, .004), (s * .066, .044), (s * .112, .050), (s * .120, .014), (s * .104, -.006)], .008), 'z', .030, .0325, m.metal))))
        g.append(weighted(shade(prism('paddle', round_poly([(s * .050, -.030), (s * .060, -.060), (s * .098, -.058), (s * .106, -.030)], .008), 'z', .034, .0365, m.carbon))))
    by = {}
    for o in g: by.setdefault(o.data.materials[0].name, []).append(o)
    for k, q in by.items(): join('steering_' + k, q).parent = node
    q = weighted(lathe('steering_release', [(.0, .030), (.030, .030), (.032, .034), (.032, .050), (.024, .054), (.022, .30)], SEG // 2, m.metal, axis='z')); q.parent = col


def helmet(m):
    """頭盔：座標原點在兩眼中點；遊戲讓它跟著頭部轉動"""
    N = empty('helmet', (0, 0, 0)); g = []; c = np.array((0, .030, -.072)); n, k = by_lod(40, 28, 18, 12), by_lod(64, 44, 26, 18)
    def at(a, e, d=0):   # a：繞 y 軸（0 是正前方）、e：仰角
        rx, ry, rz = .134 + d, .150 + d, .158 + d; x, y, z = math.sin(a) * math.cos(e) * rx, math.sin(e) * ry, math.cos(a) * math.cos(e) * rz
        chin = smooth(-.2, -.8, e) * max(0, math.cos(a)); z += .012 * chin; y = max(y, -.118 - .016 * max(0, math.cos(a)) + .0 * d)   # 下緣平，下巴往前
        return tuple(c + (x, y, z))
    def patch(name, a0, a1, e0, e1, mat, d, na, ne, t):
        v = [at(a0 + (a1 - a0) * i / na, e0 + (e1 - e0) * j / ne, d) for j in range(ne + 1) for i in range(na + 1)]; f = [(j * (na + 1) + i, j * (na + 1) + i + 1, (j + 1) * (na + 1) + i + 1, (j + 1) * (na + 1) + i) for j in range(ne) for i in range(na)]
        o = obj(name, v, f, mat); bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=2e-5)
        for q in bm.faces:
            if q.normal.dot(q.calc_center_median() - Vector(G(tuple(c)))) < 0: q.normal_flip()
        bm.to_mesh(o.data); bm.free()
        if t: mod(o, 'SOLIDIFY', thickness=t, offset=-1); bake(o)
        return weighted(shade(o))
    shell = patch('helmet_shell', -math.pi, math.pi, math.radians(-64), math.pi / 2, m.paint, 0, k, n, 0)
    bm = bmesh.new(); bm.from_mesh(shell.data); V = (math.radians(-9), math.radians(23), math.radians(84)); kill = []
    for f in bm.faces:
        p = np.array(UNG(f.calc_center_median())) - c; e = math.asin(max(-1, min(1, p[1] / .150))); a = math.atan2(p[0] / .134, p[2] / .158)
        if V[0] < e < V[1] and abs(a) < V[2]: kill.append(f)
    bmesh.ops.delete(bm, geom=kill, context='FACES'); bm.to_mesh(shell.data); bm.free(); mod(shell, 'SOLIDIFY', thickness=.006, offset=-1); bake(shell); g.append(weighted(shade(shell)))
    g.append(patch('helmet_visor', -math.radians(92), math.radians(92), math.radians(-13), math.radians(27), m.visor, .0035, k // 2, by_lod(12, 8, 6, 4), .003))
    for s in (1, -1):
        q = lathe('visor_pivot', [(0, .006), (.014, .005), (.017, .001), (.017, -.006)], 24 if FINE else 10, m.metal, axis='x'); p = at(s * math.radians(88), math.radians(6), .004)
        if s < 0: q.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
        q.location = G(p); g.append(q)
    g.append(patch('helmet_stripe', -math.pi, math.pi, math.radians(33), math.radians(43), m.second, .0018, k, 2, .0015)); g.append(patch('helmet_stripe', -math.pi, math.pi, math.radians(46), math.radians(48.5), m.decal, .0018, k, 1, .0015))
    g.append(patch('helmet_chin', -math.radians(34), math.radians(34), math.radians(-42), math.radians(-24), m.trim, .0022, 10, 3, .003))
    for s in (1, -1): g.append(surf('helmet_fin', [[tuple(np.array(at(s * math.radians(150 + q * 6), math.radians(40 - 26 * t), .002 + h)) ) for q, h in ((-1, 0), (0, .010 * math.sin(3.14 * t) + .002), (1, 0))] for t in np.linspace(0, 1, 6)], m.trim))
    by = {}
    for o in g: by.setdefault(o.data.materials[0].name, []).append(o)
    for k2, q in by.items(): join('helmet_' + k2, q).parent = N


def build(m, b):
    c = Cabin(m, b, {}); tub(m, c); headrest(m, c); seat(m, c); wheel(m, c); helmet(m)
    c.pedals([(.075, .065, .325), (-.075, .060, .325)], .985, m.metal)
    # 座艙前方的小面板與火警拉環
    c.add(weighted(shade(surf('dash_hood', [[(x, c.S.top(0, .53) - d - .10 * (x / .14) ** 2, z) for x in np.linspace(-.13, .13, 9)] for z, d in ((.56, .030), (.52, .022), (.48, .022), (.475, .030))], m.trim, .003))))
    c.done(); c.mounts(floor=.13, hip=HIP, recline=42, slide=[-.10, .10], roof=1.05, wheel=dict(at=WHEEL, lean=LEAN, r=GRIP, tube=TUBE), pedals=dict(brake=[.075, .325, .985], throttle=[-.075, .325, .985]), footrest=[.15, .32, .985])
