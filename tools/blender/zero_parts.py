"""
Zero Custom 的零件庫。車身只有一個，零件分別放在節點 part_<類別>_<編號> 底下，遊戲依玩家的選擇顯示。
規則（任何組合都不能互相穿過）：
  前保桿：輪拱以前、y < SEAM；後保桿：輪拱以後、y < SEAM_R；兩者在接縫與輪拱邊（RING）以內保持原車曲面
  側裙：兩個輪拱之間、車門下緣以下；寬體：輪拱外 RING 以內、y >= 車軸高度；引擎蓋、車頂：同一個外框，只在框內隆起
  車燈：同一個燈槽；排氣：後保桿下方的凹槽，管子只在 |x| < .17 或 .28~.56，擴散器的鰭片避開這些位置
"""
from car import *
from car import _mx
from kit import round_poly as RP

box_ = lambda x0, y0, x1, y1, r=.012: RP([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], r, 4)
ell = lambda x, y, a, c=None, n=32: [(x + math.cos(2 * math.pi * i / n) * a, y + math.sin(2 * math.pi * i / n) * (c or a)) for i in range(n)]
SEAM, SEAM_R, RING = .590, .600, .090
LAMP = RP([(.455, .632), (.700, .632), (.800, .660), (.806, .742), (.640, .742), (.470, .728)], [.02, .04, .03, .02, .04, .02], 5)
TAIL = RP([(.285, .668), (.770, .668), (.800, .700), (.800, .790), (.300, .790)], [.02, .03, .03, .03, .02], 5)
S_ = lambda a, b, v: (lambda t: t * t * (3 - 2 * t))(np.clip((v - a) / (b - a), 0, 1))


class Variant(Body):
    bolts = Shell.bolts
    """車身的變形版本：同一張曲面在接縫以內改變形狀，再切出鈑件"""
    def __init__(self, X, m, b, warp=None):
        base = b.make
        def make(levels):
            o = base(levels)
            if warp:
                a = np.empty(len(o.data.vertices) * 3, np.float32); o.data.vertices.foreach_get('co', a); a = a.reshape(-1, 3)
                x, y, z = warp(a[:, 0].copy(), a[:, 2].copy(), -a[:, 1]); a[:, 0], a[:, 1], a[:, 2] = x, -z, y
                o.data.vertices.foreach_set('co', a.ravel()); o.data.update()
            return o
        super().__init__(m, make); self.spec = b.spec; self.wells = []; self.X = X
        self.shell.data.materials.clear(); self.shell.data.materials.append(m.paint)
        W = X.R + X.T.get('gap', .05); x0 = X.TX - .335
        for z in (X.A, -X.A):
            for s in (1, -1):
                c = lathe('well', [(0, x0), (W - .188, x0), (W - .058, x0 + .10), (W - .018, x0 + .18), (W, x0 + .22), (W, 1.4), (0, 1.4)], 96 if FINE else 40); c.location = G((0, X.R, z)); apply_transform(c); boolean(self.shell, c if s > 0 else _mx(c))

    def piece(self, name, pts, axis, span, mat, holes=(), gap=GAP):
        """holes：(輪廓, 範圍, 左右都切)"""
        o = self.shell; boolean(o, self.cutter(pts, axis, span, -gap / 2), 'INTERSECT')
        for p, sp, both in holes:
            for q in ((p, flip(p)) if both else (p,)): boolean(o, prism('c', q, 'z' if axis == 'x' else axis, *sp))
        o.name = name; o.data.materials.clear(); o.data.materials.append(mat)
        if LOD < 3: mod(o, 'BEVEL', width=.0011 if LOD == 0 else .0014, segments=2 if LOD == 0 else 1, limit_method='ANGLE', angle_limit=math.radians(50), use_clamp_overlap=True); bake(o)
        self.skin.fit(o); remove(self.solid); return o


def put(slot, n, objs, parent=None, prefix='p', tag=''):
    """零件依材質合併，掛在 part_<類別>_<編號> 底下"""
    at = parent.location.copy() if parent else Vector()
    N = empty(f'part_{slot}_{n}{tag}'); N.parent = parent; g = {}
    for o in objs:
        if not o: continue
        if o.type != 'MESH': o.parent = N; continue
        o.parent = None; g.setdefault(o.data.materials[0].name, []).append(o)
    for k, q in g.items():
        j = join(f'{prefix}_{k}_{slot}{n}{tag}', q); L = j.data.materials
        if len(L) > 1: j.data.polygons.foreach_set('material_index', [0] * len(j.data.polygons)); f = next(a for a in L if a); L.clear(); L.append(f)
        box_uv(j); j.data.transform(Matrix.Translation(-at)); j.parent = N
    return N


# ── 前保桿 ──
def front(X, m, b):
    F, A, W, S = X.F, X.A, X.WELL, X.SILL; reg = [(A + .05, -.2), (F + .5, -.2), (F + .5, SEAM), (A + .05, SEAM)]; sp = (F - .5, F + .3)
    wt = lambda y, z: (1 - S_(SEAM - .09, SEAM - .015, y)) * S_(A + W + RING + .03, A + W + RING + .13, z)
    def grow(dz, dx, y0=.14, y1=.40):   # 下半部往前、往外推
        def f(x, y, z): k = wt(y, z) * (1 - S_(y0, y1, y) * .6); return x * (1 + dx * k), y, z + dz * k
        return f
    def split(w, y, dz, mt, lift=.02, back=.38):
        q = lambda x: F + dz - .05 - .16 * (abs(x) / w) ** 2.2 - .10 * max(0, abs(x) / w - .72) ** 1.5 * 3
        return X.sheet('splitter', np.linspace(-w, w, 41), q, lambda x: F - back, y, .012, mt, lambda x: lift * smooth(w * .8, w, abs(x)))
    def strip(v, y, w, t, h, mt, out=.004): return ribbon('strip', v.front_path([(x, y) for x in np.linspace(-w, w, 41)], out=out), h, t, mt, up=(0, 1, 0))
    def canard(v, s, y0, y1, d, mt):
        zs = np.linspace(A + W + RING + .04, F - .20, 15); p = []
        for i, z in enumerate(zs):
            y = y0 + (y1 - y0) * (1 - i / 14); x = v.skin.side(z, y); k = math.sin(math.pi * min(1, .12 + i / 15)) ** .7; p.append([(s * (x - .012), y, z), (s * (x + d * k), y + .012 * k, z), (s * (x + d * k), y + .030 * k, z - .004)])
        o = recalc(obj('canard', [q for r in p for q in r], [(i * 3 + j, i * 3 + j + 1, i * 3 + j + 4, i * 3 + j + 3) for i in range(14) for j in (0, 1)], mt)); mod(o, 'SOLIDIFY', thickness=.005, offset=0); bake(o); return weighted(shade(o))
    D = [
        # 1 原廠
        dict(mouths=[dict(at=RP([(-.42, .225), (.42, .225), (.36, .365), (-.36, .365)], .03, 5), fill='honey', depth=.10, sink=.03), dict(at=box_(-.32, .455, .32, .520, .014), fill='bars', n=2, mat='gloss', depth=.06), dict(at=RP([(.560, .235), (.730, .260), (.735, .350), (.590, .340)], .02, 5), fill='vbars', n=3, mat='black', depth=.07, pair=True)],
             extra=lambda v: [split(.74, .150, .012, m.black)]),
        # 2 運動：單一大開口
        dict(warp=grow(.018, .012), mouths=[dict(at=RP([(-.34, .205), (.34, .205), (.42, .380), (.33, .525), (-.33, .525), (-.42, .380)], .03, 5), fill='honey', cell=.012, depth=.13, sink=.035, frame='gloss', framew=.006, cross=[(.300, .020, 'carbon')]), dict(at=RP([(.545, .205), (.735, .235), (.750, .420), (.650, .470), (.580, .360)], .03, 5), fill='honey', cell=.012, depth=.08, sink=.03, pair=True)],
             extra=lambda v: [split(.78, .140, .050, m.carbon)]),
        # 3 GT 賽道：滿版水箱開口、雙層側翼、撐桿
        dict(warp=grow(.030, .020), mouths=[dict(at=RP([(-.50, .190), (.50, .190), (.50, .470), (.44, .515), (-.44, .515), (-.50, .470)], .03, 5), fill='honey', cell=.015, depth=.15, sink=.04, cooler=True), dict(at=RP([(.600, .200), (.740, .230), (.755, .480), (.625, .505)], .025, 5), fill='vbars', n=2, mat='carbon', depth=.08, pair=True)],
             extra=lambda v: [split(.82, .128, .100, m.carbon, .03, .42)] + [canard(v, s, y, y + .10, .060, m.carbon) for s in (1, -1) for y in (.265, .405)] + [tube('rod', [(s * .30, .134, F + .010), (s * .30, .245, F - .035)], .005, m.metal, n=10) for s in (1, -1)]),
        # 4 漂移：中冷器外露、拖車帶
        dict(warp=grow(.010, .010), mouths=[dict(at=RP([(-.58, .215), (.58, .215), (.55, .500), (.46, .520), (-.46, .520), (-.55, .500)], .035, 5), fill='none', depth=.16, cooler=True, cross=[(.475, .018, 'black')])],
             extra=lambda v: [split(.76, .150, .030, m.black), strip(v, .196, .46, .010, .018, m.accent2), ribbon('tow', [(-.40, .300, F - .05), (-.40, .262, F + .030), (-.40, .215, F + .050), (-.40, .180, F + .020)], .030, .005, m.strap, up=(1, 0, 0))] + v.bolts([(s * x, .545) for s in (1, -1) for x in (.25, .50, .68)], 1, .007, axis='z')),
        # 5 復古：圓霧燈、鍍鉻飾條
        dict(mouths=[dict(at=box_(-.36, .235, .36, .330, .018), fill='bars', n=3, mat='black', depth=.08)], lamps=[dict(at=ell(.575, .300, .062), depth=.045, back='black', frame='chrome', cover=False, parts=[('bulb', .575, .300, .050)])],
             extra=lambda v: [strip(v, .440, .70, .014, .040, m.black), strip(v, .464, .70, .008, .007, m.chrome, .010), split(.72, .155, .005, m.black)]),
        # 6 未來：封閉式前臉、直立燈刃
        dict(warp=lambda x, y, z: (lambda k: (x, y, z + (.030 * (1 - S_(.16, .30, y)) - .018 * S_(.28, .38, y)) * k))(wt(y, z)), mouths=[dict(at=RP([(-.56, .195), (.56, .195), (.50, .262), (-.50, .262)], .016, 4), fill='bars', n=1, mat='gloss', depth=.09), dict(at=RP([(.675, .215), (.770, .245), (.775, .500), (.715, .515)], .018, 5), fill='none', depth=.05, pair=True)],
             marks=[('drl', RP([(.640, .235), (.652, .235), (.694, .520), (.682, .520)], .003, 3), .002), ('drl', box_(-.50, .290, .50, .295, .002), .001)], extra=lambda v: [split(.78, .140, .030, m.gloss)]),
    ]
    for n, q in enumerate(D, 1):
        v = Variant(X, m, b, q.get('warp')); g = [v.piece('bumper', reg, 'x', (-2, 2), m.paint, [(p['at'], sp, p.get('pair', False)) for p in q['mouths']] + [(p['at'], sp, True) for p in q.get('lamps', ())])]
        for p in q['mouths']:
            for s in ((1, -1) if p.get('pair') else (1,)): g += X.mouth_parts(m, v, p, s)
        for p in q.get('lamps', ()):
            for s in (1, -1): g += X.lamp_parts(m, v, p, s)
        for mt, p, o in q.get('marks', ()):
            for s in ((1, -1) if min(c[0] for c in p) > 0 else (1,)): g.append(v.panel(mt, p if s > 0 else flip(p), 'z', getattr(m, mt), out=o, t=.006))
        put('front', n, g + q['extra'](v))


# ── 後保桿 ──
def rear(X, m, b):
    B, A, W, S = X.B, X.A, X.WELL, X.SILL; reg = [(B - .5, -.2), (-A - .05, -.2), (-A - .05, SEAM_R), (B - .5, SEAM_R)]; sp = (B - .3, B + .40)
    wt = lambda y, z: (1 - S_(SEAM_R - .09, SEAM_R - .015, y)) * S_(A + W + RING + .03, A + W + RING + .12, -z)
    def grow(dz, dx):
        def f(x, y, z): k = wt(y, z) * (1 - S_(.25, .48, y) * .6); return x * (1 + dx * k), y, z - dz * k
        return f
    def under(mt, fins=(), drop=.0, w=.62, top=.325):
        """凹槽的頂板、後壁與鰭片"""
        g = [weighted(shade(box('ceiling', (w * 2, .008, .20), (0, top, B + .105), mt, r=.001))), prism('wall', [(-w, S - .02), (w, S - .02), (w, top), (-w, top)], 'z', B + .20, B + .205, m.liner)]
        g += [box('wall_side', (.006, top - S + .02, .18), (s * w, (top + S - .02) / 2, B + .115), m.liner, r=.001) for s in (1, -1)]
        for x in fins: g.append(weighted(shade(prism('fin', RP([(B + .195, top), (B + .195, S - .02), (B + .05, S - .045 - drop), (B - .010 - drop * .6, S + .005 - drop), (B + .012, top)], .012), 'x', x - .004, x + .004, mt))))
        return g
    def strip(v, y, w, t, h, mt, out=.004): return ribbon('strip', v.front_path([(x, y) for x in np.linspace(-w, w, 41)], out=out, back=True), h, t, mt, up=(0, 1, 0))
    def slit(v, p, mt, n=3):
        g = []
        for s in (1, -1):
            q = p if s > 0 else flip(p); g += [duct(v, 'slit', q, 'z', .06, m.trim, s=-1), v.panel('slit_back', offset_poly(q, .002), 'z', m.liner, out=-.05, t=.003, s=-1)]; ys = [c[1] for c in p]
            for i in range(n):
                y = min(ys) + (max(ys) - min(ys)) * (i + .8) / (n + .6); c = [x for x in np.linspace(min(a for a, _ in p), max(a for a, _ in p), 30) if inside((x, y), p)]
                if len(c) > 3: g.append(ribbon('vane', v.front_path([(s * x, y) for x in np.linspace(c[0], c[-1], 5)], out=-.012, back=True), .020, .004, mt, up=(0, 1, 0)))
        return g
    refl = lambda v, y=.415: [v.panel('tail', p if s > 0 else flip(p), 'z', m.tail, out=.001, t=.004, s=-1) for s in (1, -1) for p in [box_(.60, y, .74, y + .014, .004)]]
    low = [(-.62, -.1), (.62, -.1), (.60, .332), (-.60, .332)]; side = RP([(.655, .255), (.755, .285), (.770, .470), (.700, .455)], .018, 5)
    D = [
        dict(holes=[(low, sp, False)], extra=lambda v: under(m.black, (-.22, .22)) + refl(v) + [strip(v, .368, .64, .006, .024, m.black)]),
        dict(warp=grow(.015, .010), holes=[(low, sp, False), (side, sp, True)], extra=lambda v: under(m.carbon, (-.60, -.22, .22, .60)) + slit(v, side, m.gloss) + refl(v, .500)),
        dict(warp=grow(.028, .016), holes=[(low, sp, False), (RP([(.650, .240), (.770, .280), (.785, .500), (.680, .485)], .02, 5), sp, True)], extra=lambda v: under(m.carbon, (-.60, -.245, -.205, .205, .245, .60), .045) + slit(v, RP([(.650, .240), (.770, .280), (.785, .500), (.680, .485)], .02, 5), m.carbon, 4) + refl(v, .520)),
        dict(holes=[([(-1.2, -.1), (1.2, -.1), (1.2, .365), (-1.2, .365)], (B - .3, B + .22), False)], extra=lambda v: under(m.black, (), 0, .60, .352) + [weighted(shade(sweep('edge', v.front_path([(x, .368) for x in np.linspace(-.70, .70, 41)], out=.001, back=True), circle(.007, 8), m.black)))] + [ribbon('tow', [(.40, .350, B + .03), (.40, .338, B - .030), (.40, .300, B - .040), (.40, .290, B - .005)], .030, .005, m.strap, up=(1, 0, 0))] + refl(v, .470)),
        dict(holes=[(low, sp, False)], extra=lambda v: under(m.black) + [strip(v, .470, .70, .014, .040, m.black), strip(v, .494, .70, .008, .007, m.chrome, .010)] + [q for s in (1, -1) for q in [lathe('reflector_ring', [(.030, -.004), (.031, .006), (.036, .006), (.037, -.004)], 32, m.chrome, axis='z', closed=True), lathe('reflector_face', [(0, .004), (.030, .003)], 32, m.tail, axis='z')] if not (q.data.transform(Matrix.Rotation(math.pi, 4, 'Z')) or setattr(q, 'location', G((s * .665, .400, v.skin.cast((s * .665, .400, -4), (0, 0, 1))[0][2]))))]),
        dict(warp=lambda x, y, z: (lambda k: (x, y, z - (.030 * (1 - S_(.30, .40, y)) - .016 * S_(.40, .48, y)) * k))(wt(y, z)), holes=[(low, sp, False), (RP([(.675, .250), (.765, .275), (.775, .490), (.720, .500)], .016, 5), sp, True)],
             extra=lambda v: under(m.gloss, (-.60, -.22, .22, .60)) + slit(v, RP([(.675, .250), (.765, .275), (.775, .490), (.720, .500)], .016, 5), m.gloss, 2) + [v.panel('tail', p, 'z', m.tail, out=.001, t=.004, s=-1) for p in (box_(-.60, .395, .60, .401, .002), box_(-.030, .345, .030, .375, .006))]),
    ]
    for n, q in enumerate(D, 1):
        v = Variant(X, m, b, q.get('warp')); put('rear', n, [v.piece('bumper', reg, 'x', (-2, 2), m.paint, q['holes'])] + q['extra'](v))


# ── 引擎蓋 ──
def hood(X, m, b):
    H = X.HOOD; ex = lambda z: np.interp(z, [X._h0, (X._h0 + X._h1) / 2, X._h1], [X._hx(X._h0), X._hx((X._h0 + X._h1) / 2), X._hx(X._h1)])
    edge = lambda x, z: S_(.03, .16, ex(z) - np.abs(x)) * S_(X._h0 + .05, X._h0 + .22, z) * S_(X._h1 - .02, X._h1 - .26, z)
    def rise(f): return lambda x, y, z: (x, y + np.where(y > .55, f(x, z) * edge(x, z), 0), z)
    def louver(v, p, n, mt, pair):
        g = []
        for s in ((1, -1) if pair else (1,)):
            q = p if s > 0 else flip(p); xs, zs = [c[0] for c in q], [c[1] for c in q]
            for i in range(n):
                z = min(zs) + (max(zs) - min(zs)) * (i + .6) / n; c = [x for x in np.linspace(min(xs), max(xs), 40) if inside((x, z), q)]
                if len(c) > 3: g.append(weighted(shade(sweep('louver', [(x, v.skin.top(x, z) - .006, z) for x in np.linspace(c[0], c[-1], 7)], [(-.016, .008), (.016, -.005), (.018, -.009), (-.014, .004)], mt))))
        return g
    def scoop(v):
        z0, z1, w = X._h0 + .22, X._h0 + .62, .17; rows = []
        for t, h, k in ((0, -.006, 1.0), (.12, .020, .98), (.45, .050, .95), (.80, .066, .95), (1, .064, .95)):
            z = z0 + (z1 - z0) * t; rows.append([(w * u * k, v.skin.top(w * u * k, z) + h * e - .004 * (1 - e), z) for u, e in ((-1.12, 0), (-1, .35), (-.88, .92), (-.4, 1), (.4, 1), (.88, .92), (1, .35), (1.12, 0))])
        return [surf('scoop', rows, m.paint, .006), surf('scoop_in', [[(w * .80 * u, v.skin.top(0, z1 - .05) + y, z1 - .05) for u in (-1, 0, 1)] for y in (.002, .052)], m.liner, 0, 0)]
    A1 = RP([(.120, 1.30), (.340, 1.24), (.360, 1.40), (.150, 1.47)], .03, 5); A2 = RP([(-.30, 1.24), (.30, 1.24), (.26, 1.56), (-.26, 1.56)], .04, 5); A3 = RP([(.300, 1.12), (.420, 1.10), (.440, 1.44), (.340, 1.48)], .03, 5)
    pins = lambda v: v.bolts([(s * .44, X._h1 - .14) for s in (1, -1)], 1, .010, .006, axis='y')
    D = [dict(), dict(holes=[(A1, True)], lou=(A1, 3, m.black, True)),
         dict(warp=rise(lambda x, z: .040 * S_(.30, .18, np.abs(x)))),
         dict(warp=rise(lambda x, z: .010 * S_(.30, .20, np.abs(x))), extra=scoop),
         dict(mat=m.carbon, holes=[(A2, False), (A3, True)], lou=(A2, 6, m.carbon, False), lou2=(A3, 5, m.carbon, True), extra=pins),
         dict(warp=rise(lambda x, z: .034 * S_(.14, .26, np.abs(x)) * S_(.48, .34, np.abs(x)) - .010 * S_(.16, .08, np.abs(x))), holes=[(RP([(.240, 1.40), (.350, 1.38), (.345, 1.52), (.255, 1.54)], .02, 5), True)], lou=(RP([(.240, 1.40), (.350, 1.38), (.345, 1.52), (.255, 1.54)], .02, 5), 3, m.gloss, True))]
    for n, q in enumerate(D, 1):
        v = Variant(X, m, b, q.get('warp')); g = [v.piece('hood', H, 'y', (.45, 1.4), q.get('mat', m.paint), [(p, (.45, 1.4), two) for p, two in q.get('holes', ())])]
        for k in ('lou', 'lou2'):
            if k in q: g += louver(v, *q[k])
        put('hood', n, g + (q['extra'](v) if 'extra' in q else []))


# ── 側裙（y < 車門下緣） ──
def skirts(X, m, b):
    S = X.SILL; z0, z1 = X.A - X.WELL - .035, -X.A + X.WELL + .035; zs = np.linspace(z0, z1, 29); Y = S + .030
    sx = lambda z: b.skin.side(z, Y)
    run = lambda sec, mt, s, a=0, c=29: weighted(shade(sweep('skirt', [(s * (sx(z) - .006), Y, z) for z in zs[a:c]], sec, mt)))
    def plate(s, d, y, mt, taper=.10):
        v = [(s * (sx(z) + e * d * smooth(0, taper, min(z0 - z, z - z1)) - .012 * (1 - e)), y, z) for z in zs for e in (0, 1)]
        o = recalc(obj('blade', v, [(i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2) for i in range(28)], mt)); mod(o, 'SOLIDIFY', thickness=.008, offset=0); bake(o); return weighted(shade(o))
    fin = lambda s, z, d, h, mt: weighted(shade(prism('winglet', RP([(z + .10, S - .028), (z - .02, S - .028), (z - .03, S + h), (z + .03, S + h * .7)], .012), 'x', *sorted((s * (sx(z) + d), s * (sx(z) + d + .005))), mt)))
    sec = lambda o, h=.016: [(-.03, -.030), (-.03, h), (o * .6, h), (o, h * .2), (o, -.020), (o * .7, -.030)]
    F = [lambda s: [run(sec(.008), m.black, s)], lambda s: [run(sec(.032), m.paint, s), plate(s, .040, S - .006, m.black)],
         lambda s: [plate(s, .070, S - .004, m.carbon), fin(s, z1 + .06, .060, .040, m.carbon)], lambda s: [run(sec(.016), m.black, s), plate(s, .100, S - .010, m.carbon, .16), fin(s, z1 + .10, .088, .040, m.carbon)] + [tube('rod', [(s * (sx(z) + .070), S - .006, z), (s * (sx(z) + .004), S + .036, z)], .0045, m.metal, n=10) for z in (.45, -.25)],
         lambda s: [run([(-.03, -.030), (-.03, .016), (.030, .016), (.034, .012), (.034, -.022), (.028, -.030)], m.paint, s), ribbon('line', [(s * (sx(z) + .029), Y - .004, z) for z in zs[1:-1]], .010, .005, m.black)],
         lambda s: [run(sec(.028), m.gloss, s), ribbon('light', [(s * (sx(z) + .0235), Y - .004, z) for z in zs[2:-2]], .007, .005, m.ambient), plate(s, .045, S - .008, m.gloss)]]
    for n, f in enumerate(F, 1): put('skirt', n, [o for s in (1, -1) for o in f(s)])


# ── 寬體：輪拱外的環帶 ──
WIDE = [0, .022, .045, .058, .055, .065]
def flares(X, m, b):
    W, R = X.WELL, X.R; AA = np.radians(np.linspace(-1, 181, by_lod(97, 61, 37, 25)))
    def ring(z0, s, prof, mt):
        """prof：(半徑由內緣算起的比例 0~1, 凸出)；外緣貼著車身"""
        v = []; n = len(prof) + 2
        for a in AA:
            pt = lambda r: (z0 + math.cos(a) * r, R + math.sin(a) * r); base = [b.skin.cast((3 * s, pt(W + RING * .9 * k)[1], pt(W + RING * .9 * k)[0]), (-s, 0, 0))[0][0] for k, _ in prof]
            e = smooth(0, .14, a) * smooth(math.pi, math.pi - .14, a); e = .62 + .38 * e
            row = [(x + s * max(min(o, .0065), o * e), *pt(W + RING * .9 * k)[::-1]) for x, (k, o) in zip(base, prof)]
            x0 = row[-1][0]; z, y = pt(W - .001); row += [(x0 - s * .010, y, z), (base[-1] - s * .012, y, z)]; v += row
        o = recalc(obj('flare', v, [(i * n + j, i * n + j + 1, (i + 1) * n + j + 1, (i + 1) * n + j) for i in range(len(AA) - 1) for j in range(n - 1)], mt))
        f = o.data.polygons[len(AA) // 2 * (n - 1) + 1]
        if f.normal.x * s < 0 and f.normal.z < .5: o.data.flip_normals()
        mod(o, 'SOLIDIFY', thickness=.003, offset=-1); bake(o); return weighted(shade(o))
    lip = lambda s, z: [tube('lip', b.side_path([(z + math.cos(a) * (W + .002), R + math.sin(a) * (W + .002)) for a in AA], s, out=-.003), .0045, m.paint, n=8)]
    bolts = lambda s, z, w: b.bolts([(z + math.cos(a) * (W + RING * .74), R + math.sin(a) * (W + RING * .74)) for a in np.radians(np.linspace(12, 168, 9))], s, .007, .005, out=w)
    E = {2: [(1, .0038), (.90, .0070), (.78, .0085), (.62, .0110), (.45, .0145), (.25, .0190), (0, .022)], 3: [(1, .004), (.97, .008), (.62, .010), (.50, .016), (.18, .040), (0, .045)], 4: [(1, .0038), (.92, .0065), (.82, .012), (.68, .020), (.55, .031), (.28, .052), (0, .058)], 5: [(1, .003), (.96, .020), (.88, .044), (.80, .052), (0, .055)], 6: [(1, .004), (.94, .012), (.60, .034), (.30, .060), (0, .065)]}
    mats = {2: m.black, 3: m.black, 4: m.paint, 5: m.paint, 6: m.carbon}
    for n in range(1, 7):
        g = []
        for z in (X.A, -X.A):
            for s in (1, -1):
                if n == 1: g += lip(s, z); continue
                g.append(ring(z, s, E[n], mats[n]))
                if n in (3, 6): g += bolts(s, z, .0095 if n == 3 else .024)
        put('flare', n, g)


# ── 尾翼：都裝在尾蓋同一個位置 ──
def wings(X, m, b):
    B = X.B; top = b.skin.top(0, B + .12)
    def made(W):
        before = set(bpy.data.objects); X.wing(m, b, W); new = [o for o in bpy.data.objects if o not in before]; N = next(o for o in new if o.type == 'EMPTY'); g = [o for o in new if o.type == 'MESH']
        for o in g: o.parent = None
        bpy.data.objects.remove(N); return g
    D = [None, dict(kind='lip', w=1.24, y=0, z=B + .085, h=.032, chord=.10, bend=.07, mat='gloss'), dict(kind='lip', w=1.28, y=0, z=B + .075, h=.085, chord=.24, bend=.07, mat='paint'), dict(kind='hoop', w=1.36, y=top + .150, z=B + .13, chord=.17, bend=.06, mat='paint'),
         dict(kind='high', w=1.50, y=top + .270, z=B + .10, chord=.25, sweep=.02, leg=.52, mat='carbon', plate='gloss', standmat='gloss'), dict(kind='high', w=1.66, y=top + .340, z=B + .03, chord=.30, sweep=.03, leg=.46, mat='carbon', plate='carbon', standmat='metal', swan=True), dict(kind='high', w=1.56, y=top + .300, z=B + .08, chord=.26, sweep=.02, leg=.54, mat='paint', plate='accent2', standmat='gun')]
    for n, W in enumerate(D, 1):
        g = made(W) if W else []
        if n == 7:   # 第二片翼
            sec = airfoil(.13, .12, 10 if FINE else 6); k = len(sec); xs = np.linspace(-.775, .775, by_lod(33, 21, 13, 9)); y, z = top + .345, B - .085
            g.append(weighted(shade(recalc(obj('flap', [(x, y + t + c * -.35, z + c) for x in xs for c, t in sec], [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for i in range(len(xs) - 1) for j in range(k)] + [tuple(range(k)), tuple(range((len(xs) - 1) * k, len(xs) * k))], m.carbon)))))
        put('wing', n, g)


# ── 車燈：燈槽固定，裡面換 ──
def lamps(X, m, b):
    f = lambda **k: dict(at=LAMP, depth=.060, back='black', frame='black', **k); r = lambda **k: dict(at=TAIL, depth=.045, back='gloss', **k)
    D = [(f(parts=[('lens', .560, .686, .030), ('lens', .665, .690, .030), ('line', 'drl', [(.480, .648), (.690, .648), (.780, .674), (.786, .725)], .009, .35)]), r(parts=[('fill', 'tail', box_(.310, .722, .775, .775, .012), .5), ('fill', 'amber', box_(.330, .688, .560, .708, .004), .5), ('fill', 'reverse', box_(.575, .688, .700, .708, .004), .5)])),
         (f(parts=[('bulb', .530, .682, .040), ('bulb', .638, .688, .042), ('bulb', .742, .694, .036)]), r(glass='smoke', parts=[('round', .365, .729, .044, 'tail', 'amber'), ('round', .480, .729, .044, 'tail', None), ('round', .595, .729, .044, 'tail', None), ('round', .710, .729, .044, 'tail', 'reverse')])),
         (dict(at=LAMP, depth=.026, back='paint', wall='paint', cover=False, parts=[('bulb', .640, .688, .046), ('ring', 'chrome', .640, .688, .050), ('dot', 'amber', .740, .690, .020)]), dict(at=TAIL, depth=.022, back='paint', wall='paint', cover=False, parts=[('round', .430, .729, .046, 'tail', 'reverse', 'chrome'), ('round', .620, .729, .046, 'tail', 'amber', 'chrome')])),
         (f(glass='smoke', parts=[('line', 'drl', [(.475, .700), (.640, .712), (.795, .716)], .010, .2), ('line', 'drl', [(.475, .660), (.680, .662), (.790, .690)], .006, .2), ('lens', .700, .688, .010), ('lens', .735, .692, .010)]), r(glass='smoke', parts=[('line', 'tail', [(.300, .729), (.550, .729), (.790, .745)], .012, .2), ('fill', 'amber', box_(.330, .685, .470, .695, .002), .5), ('fill', 'reverse', box_(.490, .685, .580, .695, .002), .5)])),
         (f(parts=[('lens', .610, .688, .040), ('ring', 'drl', .610, .688, .047), ('line', 'amber', [(.700, .650), (.780, .676), (.785, .725)], .008, .4)]), r(parts=[('ring', 'tail', .380, .729, .040), ('ring', 'tail', .500, .729, .040), ('ring', 'tail', .700, .729, .040), ('fill', 'amber', box_(.560, .700, .640, .758, .010), .5), ('fill', 'reverse', ell(.380, .729, .022), .5)])),
         (f(parts=[('line', 'drl', [(.480 + i * .060, .655), (.510 + i * .060, .688), (.480 + i * .060, .720)], .008, .25) for i in range(4)] + [('lens', .745, .694, .024)]), r(parts=[('line', 'tail', [(.330 + i * .075, .690), (.360 + i * .075, .729), (.330 + i * .075, .768)], .010, .3) for i in range(5)] + [('fill', 'reverse', box_(.715, .700, .770, .722, .004), .5), ('fill', 'amber', box_(.715, .735, .770, .757, .004), .5)]))]
    for n, (a, c) in enumerate(D, 1): put('light', n, [o for s in (1, -1) for o in X.lamp_parts(m, b, a, s) + X.lamp_parts(m, b, c, s, True)])


# ── 車頂 ──
def roofs(X, m, b):
    zs = np.linspace(X.RF - .02, X.RR + .03, 21); e = [X.RAIL_X(z) - .020 for z in zs]; P = [(x, z) for x, z in zip(e, zs)] + [(-x, z) for x, z in zip(e[::-1], zs[::-1])]; zm, L = (X.RF + X.RR) / 2, (X.RF - X.RR) / 2
    bub = lambda x, y, z: (x, y + np.where(y > 1.0, .020 * S_(.06, .24, np.abs(x)) * S_(.46, .34, np.abs(x)) * S_(L - .03, L - .22, np.abs(z - zm)), 0), z)
    def scoop(v):
        z0, z1, w = X.RF - .44, X.RF - .12, .12; rows = []
        for t, h in ((0, -.004), (.2, .022), (.6, .048), (1, .056)):
            z = z0 + (z1 - z0) * t; rows.append([(w * u, v.skin.top(w * u, z) + h * k - .003 * (1 - k), z) for u, k in ((-1.15, 0), (-1, .4), (-.85, .95), (0, 1), (.85, .95), (1, .4), (1.15, 0))])
        return [surf('roof_scoop', rows, m.carbon, .005), surf('scoop_in', [[(w * .78 * u, v.skin.top(0, z1 - .04) + y, z1 - .04) for u in (-1, 0, 1)] for y in (.002, .044)], m.liner, 0, 0)]
    def vortex(v):
        g = []
        for i in range(8):
            x = (i - 3.5) * .115; z = X.RR + .12; y = v.skin.top(x, z); g.append(weighted(shade(prism('vortex', RP([(z + .060, v.skin.top(x, z + .06) - .003), (z - .045, v.skin.top(x, z - .045) - .003), (z - .040, y + .026), (z - .020, y + .030)], .005), 'x', x - .004, x + .004, m.black))))
        return g
    D = [(None, m.paint, None), (None, m.gloss, None), (None, m.carbon, None), (bub, m.paint, None), (None, m.paint, scoop), (None, m.gloss, vortex)]
    for n, (w, mt, x) in enumerate(D, 1):
        v = Variant(X, m, b, w); put('roof', n, [v.piece('roof', P, 'y', (1.0, 2), mt, gap=.0016)] + (x(v) if x else []))


# ── 排氣管 ──
def exhausts(X, m, b):
    def pipe(n, i, x, y, r, mt, oval=1, slash=0):
        zb = X.B + .012 + slash; g = [lathe('tailpipe', [(r * .86, 0), (r * .94, -.004), (r, .002), (r, .15), (r * .88, .15), (r * .86, .02)], SEG, mt, axis='z', closed=True), lathe('pipe_in', [(0, .09), (r * .87, .09)], 24, m.liner, axis='z')]
        for o in g:
            if oval != 1: o.data.transform(Matrix.Diagonal((oval, 1, 1, 1)))
            o.location = G((x, y, zb))
        t = empty(f'tip_{n}_{i}', (x, y, zb - .010)); return g + [t]
    Y = .238
    D = [[(-.42, .036, 'chrome')], [(-.42, .042, 'chrome'), (.42, .042, 'chrome')], [(s * x, .038, 'gun') for s in (-1, 1) for x in (.34, .46)], [(-.065, .046, 'metal'), (.065, .046, 'metal')], [(-.42, .070, 'metal')], [(-.44, .050, 'heat'), (.44, .050, 'heat')], [(-.110, .036, 'heat'), (0, .036, 'heat'), (.110, .036, 'heat')]]
    for n, L in enumerate(D, 1): put('exhaust', n, [o for i, (x, r, mt) in enumerate(L) for o in pipe(n, i, x, Y if r < .06 else .232, r, getattr(m, mt))])


# ── 後照鏡（跟著車門） ──
def mirrors(X, m, b, T):
    old = T.get('mirror'); H = {k: bpy.data.objects[f'door_{k}_hinge'] for k in 'LR'}
    def cam(k, s):
        z = X.COWL - .10; yb = X.BELT_Y(z) - .012; h = np.array(b.skin.cast((s * 3, yb, z), (-s, 0, 0))[0]); g = [surf('cam', [[tuple(h + (s * d, .030 + .012 * d / .17 + y * k2, q * k2 - .03 * d / .17)) for y, q in ((-.008, -.020), (.006, -.022), (.010, 0), (.006, .024), (-.008, .022), (-.012, 0))] for d, k2 in ((-.02, 1.3), (.04, 1), (.12, .85), (.165, .8), (.172, .3))], m.gloss, close=True)]
        o = lathe('cam_lens', [(0, .004), (.007, .003), (.009, -.002)], 20, m.lens, axis='z'); o.data.transform(Matrix.Rotation(math.pi, 4, 'Z')); o.location = G(tuple(h + (s * .145, .040, -.046))); return g + [o]
    D = [dict(), dict(mat='gloss', w=.082, h=.044, round=1, up=.080), dict(mat='carbon', w=.092, h=.046, out=.115, stem='carbon'), dict(mat='chrome', w=.060, h=.052, round=1, out=.085, stem='chrome'), None, dict(mat='paint', w=.074, h=.040, round=.3, out=.140, up=.060, stem='metal')]
    for n, q in enumerate(D, 1):
        d = {'L': [], 'R': []}
        if q is None: d = {'L': cam('L', 1), 'R': cam('R', -1)}
        else: T['mirror'] = q; X.mirrors(m, b, d)
        for k in 'LR': put('mirror', n, d[k], H[k], 'mirror', k)
    T['mirror'] = old or {}


# ── 輪圈：半徑 .235、寬度等於原廠胎寬，遊戲依尺寸縮放、複製到四輪 ──
def rims(X, m, T):
    old = T.get('wheel'); D = [dict(spokes=5, w0=.030, w1=.022, dish=.10, face=.74, mat='rim', lip='rim'), dict(spokes=10, twin=.16, fork=.45, w0=.012, w1=.009, dish=.16, face=.66, mat='rim', lip='rimlip', rivets=24), dict(spokes=6, w0=.026, w1=.030, thick=.030, dish=.14, face=.72, mat='rim', lip='rim'),
        dict(spokes=12, w0=.010, w1=.022, curve=.42, dish=.08, face=.78, thick=.012, mat='rim', lip='rim', nuts=1, nut='accent2'), dict(spokes=4, w0=.034, w1=.038, dish=.10, face=.58, mat='rim', lip='rimlip', cap='chrome'), dict(spokes=7, twin=.12, fork=.0, w0=.014, w1=.010, dish=.10, face=.76, mat='rim', lip='rim'), dict(spokes=18, w0=.010, w1=.036, dish=.04, face=.80, thick=.008, mat='rim', lip='rim'), dict(spokes=5, twin=.34, fork=.30, w0=.018, w1=.013, curve=.10, dish=.12, face=.74, mat='rim', lip='rimlip')]
    for n, q in enumerate(D, 1):
        T['wheel'] = q; g = X.wheel(m, 0); keep = [o for o in g if o.name.startswith(('rim', 'center_cap', 'spoke'))]; remove(*[o for o in g if o not in keep]); put('rim', n, keep, prefix='rim')
    T['wheel'] = old


# ── 內裝 ──
def gauges(X, m, c, ex, gy, gz, ga, rmax):
    """儀表：指針節點加上編號，遊戲選用後改回原名"""
    w0 = dict(needle=m.warn, tick=m.label, ring=m.gun); ch = dict(needle=m.red, tick=m.label, ring=m.chrome); wh = dict(needle=m.red, tick=m.black, ring=m.chrome, face=m.white); red = rmax * .85
    def two(r=.060, d=.108, k=w0): c.gauge('needle_rpm', (ex - d, gy + .004, gz), r, rmax, 1000, ga, 0, 'x1000 rpm', 1000, red, **k); c.gauge('needle_speed', (ex + d, gy + .004, gz), r, 240, 20 if r > .055 else 40, ga, 0, 'km/h', **k)
    def one(k=w0): c.gauge('needle_rpm', (ex, gy + .004, gz - .004), .066, rmax, 1000, ga, 0, 'x1000 rpm', 1000, red, **k); c.gauge('needle_speed', (ex + .122, gy, gz), .046, 240, 40, ga, 0, 'km/h', **k); c.gauge('needle_oil', (ex - .122, gy, gz), .046, 160, 40, ga, 0, 'OIL °C', **k)
    sm = lambda: c.screen('pano_screen', m.pano, .082, .092, (ex, gy + .008, gz + .002), ga, bezel=.004, frame=m.gun)
    vt = lambda: (c.gauge('needle_volt', (ex, gy + .030, gz + .004), .024, 16, 4, ga, 0, 'V', **ch), c.gauge('needle_oil', (ex, gy - .030, gz + .004), .024, 160, 40, ga, 0, '°C', **ch))
    F = [lambda: (two(), sm()), one, lambda: one(wh), lambda: c.screen('pano_screen', m.pano, .345, .115, (ex, gy + .006, gz), ga, bezel=.005, frame=m.gun), lambda: c.screen('pano_screen', m.pano, .255, .085, (ex, gy + .010, gz - .004), ga, bezel=.014, frame=m.carbon), lambda: (two(k=ch), vt())]
    for n, f in enumerate(F, 1):
        before = set(bpy.data.objects); k0 = len(c.out); f(); g = c.out[k0:]; del c.out[k0:]; new = [o for o in bpy.data.objects if o not in before]; N = put('gauge', n, [o for o in g if not o.name.startswith('pano') and not o.parent], prefix='cabin')
        for o in new:
            try: nm = o.name
            except ReferenceError: continue
            if nm.startswith('needle_') and o.type == 'EMPTY': o.name = f"{nm.split('.')[0]}__{n}"; o.parent = N
            elif nm.startswith('pano_screen'): o.name = f'pano_screen__{n}'; o.parent = N


def seats(X, m, c, ex, sdy, dz, FL):
    k = X.T.get('seatk', .97); N = empty('seat_driver', (ex, FL, dz))
    D = [dict(pad=m.leather2, cell=m.leather2, shell=m.plastic, bolster=.85, headrest=True, thick=.026, cells='bars'), dict(pad=m.leather2, cell=m.cloth, shell=m.plastic, bolster=.6, headrest=True, thick=.028, cells='plain'), dict(pad=m.suede, cell=m.leather2, shell=m.carbon, bolster=1.0, cells='blocks'), dict(pad=m.leather2, cell=m.suede, shell=m.carbon, harness=m.strap, bolster=1.0, cells='blocks'), dict(pad=m.suede, cell=m.suede, shell=m.paint, harness=m.strap, bolster=1.05, cells='plain'), dict(pad=m.leather, cell=m.leather2, shell=m.gloss, bolster=.9, headrest=True, thick=.024, cells='blocks', thread=m.ambient)]
    for n, W in enumerate(D, 1):
        for x, tag in ((-ex, ''), (ex, 'd')):
            k0 = len(c.out); c.seat(x, (sdy, -.06 + dz), k=k, **{'thread': m.stitch, **W}); g = c.out[k0:]; del c.out[k0:]; put('seat', n, g, N if tag else None, 'cabin', tag)


def steers(X, m, c, at):
    K = (('VOL', .075, .004, None), ('SET', -.075, .004, None)); base = None
    D = [dict(flat=.12, spokes=3, mats=(m.leather, m.gun), hub=.050, hub_mat=m.leather, keys=K), dict(spokes=3, mats=(m.leather, m.chrome), hub=.046, hub_mat=m.black), dict(flat=.12, spokes=3, mats=(m.suede, m.gun), hub=.044, hub_mat=m.gun, marker=m.accent2), dict(spokes=4, mats=(m.leather, m.plastic), hub=.064, hub_mat=m.plastic), dict(flat=.14, spokes=2, mats=(m.carbon, m.gloss), hub=.060, hub_mat=m.carbon, marker=m.ambient, keys=K), dict(spokes=3, mats=(m.suede, m.accent2), hub=.040, hub_mat=m.metal, marker=m.label)]
    for n, q in enumerate(D, 1):
        before = set(bpy.data.objects); col = c.wheel(at, 21, .176, .0165, **q); new = [o for o in bpy.data.objects if o not in before]; node = next(o for o in new if o.name.startswith('steering_wheel')); g = [o for o in node.children]
        if not base: base = (col, node)
        P = put('steer', n, g, None, 'steering'); P.parent = base[1]
        if col is not base[0]:
            for o in (node, *[o for o in new if o.name.startswith('steering_stalk') or o is col]): bpy.data.objects.remove(o)


def knobs(X, m, c, base, tp):
    """排檔桿：桿身固定，換頭；握的位置與大小相同"""
    n0 = len(c.out); t = np.array(base) + (0, .115, -.018); K = tuple(t + (0, .018, 0))
    c.add(surf('shift_boot', [[(base[0] + math.cos(a) * r * (1 + .08 * (i % 2)), base[1] + h, base[2] + math.sin(a) * r * (1 + .08 * (i % 2))) for i, a in enumerate(np.linspace(0, 2 * math.pi, 20, endpoint=False))] for h, r in ((0, .050), (.014, .044), (.028, .030), (.044, .026), (.060, .016), (.068, .011))], m.leather, close=True), tube('shifter', [tuple(np.array(base) + (0, .05, -.004)), tuple(t)], .0065, m.metal, n=14))
    at = tuple(np.array(base) + (0, -.04, 0)); N = c.node('shift_lever', at, n0, K); seg = 40 if FINE else 16
    ball = [(0, .026), (.012, .025), (.021, .018), (.0245, .004), (.022, -.012), (.013, -.024), (.009, -.028)]; cyl = [(0, .030), (.016, .030), (.019, .026), (.019, -.016), (.014, -.026), (.009, -.028)]; tear = [(0, .034), (.010, .031), (.018, .020), (.021, .006), (.017, -.010), (.011, -.022), (.008, -.028)]; flat = [(0, .020), (.020, .020), (.0245, .014), (.0245, .002), (.014, -.018), (.009, -.028)]
    D = [(ball, m.metal), (ball, m.leather), (cyl, m.metal), (tear, m.heat), (flat, m.carbon), (ball, m.ambient)]
    for n, (p, mt) in enumerate(D, 1):
        o = lathe('shift_knob', p, seg, mt, axis='y'); o.location = G(K); P = put('knob', n, [o], N, 'cabin')
    return at, K


def cages(X, m, b, c, bz, cage):
    """防滾籠：後半籠、加斜撐、六點、門邊防撞桿、鉻鉬細管"""
    S = b.skin; z = bz - .10; w = min(c.half(z, .5, .07), .66); t = X.roof_(z) - .06; b0 = X.S['sill'] + .02
    def tuck(p, d=.058):
        x, y, q = p; s = 1 if x >= 0 else -1; h = S.cast((x, 3, q), (0, -1, 0))
        if h: y = min(y, h[0][1] - d)
        h = S.cast((3 * s, y, q), (-s, 0, 0)); return (s * min(abs(x), abs(h[0][0]) - d), y, q) if h else (x, y, q)
    def tb(p, r, mt): c.add(tube('roll_cage', bez([tuck(q) for q in p], 6), r, mt, n=by_lod(20, 14, 9, 7)))
    hoop = lambda r, mt: tb([(w, b0, z), (w, .55, z), (w - .04, .86, z), (.52, t - .06, z), (.40, t, z), (-.40, t, z), (-.52, t - .06, z), (-w + .04, .86, z), (-w, .55, z), (-w, b0, z)], r, mt)
    back = lambda r, mt: [tb([(s * .46, t - .02, z - .01), (s * .50, t - .16, z - .18), (s * .50, X.belt_(z - .36) - .08, z - .36)], r, mt) for s in (1, -1)]
    cross = lambda r, mt: [tb([(s * (w - .06), .32, z - .03 * (s > 0)), (0, .70, z - .03 * (s > 0)), (-s * .44, t - .05, z - .03 * (s > 0))], r, mt) for s in (1, -1)]
    zf = X.COWL - .17
    front_ = lambda r, mt: [tb([(s * .50, t - .01, z), (s * .535, X.ROOF - .060, (X.RF + z) / 2), (s * .545, X.roof_(X.RF) - .070, X.RF - .03), (s * .66, X.LOWG + .01, zf), (s * .70, .62, zf + .04), (s * .68, b0, zf + .05)], r, mt) for s in (1, -1)]
    bars = lambda r, mt: [tb([(s * w, .34, z), (s * (w + .02), .36, (z + zf) / 2), (s * .69, .40, zf + .04)], r, mt) for s in (1, -1)]
    F = [lambda: None, lambda: (hoop(.019, m.cage), back(.016, m.cage)), lambda: (hoop(.019, m.accent2), back(.016, m.accent2), cross(.016, m.accent2)), lambda: (hoop(.019, m.cage), back(.016, m.cage), cross(.016, m.cage), front_(.017, m.cage)), lambda: (hoop(.020, m.black), back(.016, m.black), cross(.016, m.black), front_(.018, m.black), bars(.017, m.black)), lambda: (hoop(.015, m.heat), back(.012, m.heat), cross(.012, m.heat), front_(.013, m.heat))]
    for n, f in enumerate(F, 1): k0 = len(c.out); f(); g = c.out[k0:]; del c.out[k0:]; put('cage', n, g, prefix='cabin')


def carve(X, m, b):
    """車身挖掉要換的部位；接縫後面留 5 公分的內襯"""
    F, B, A, W = X.F, X.B, X.A, X.WELL
    for pts, y, in_ in (([(A + .05, -.2), (F + .5, -.2), (F + .5, SEAM), (A + .05, SEAM)], SEAM, [(A + W + .05, -.2), (F + .5, -.2), (F + .5, SEAM - .05), (A + W + .05, SEAM - .05)]), ([(B - .5, -.2), (-A - .05, -.2), (-A - .05, SEAM_R), (B - .5, SEAM_R)], SEAM_R, [(B - .5, -.2), (-A - W - .05, -.2), (-A - W - .05, SEAM_R - .05), (B - .5, SEAM_R - .05)])):
        boolean(b.shell, b.cutter(pts, 'x', (-2, 2), GAP / 2)); boolean(b.liner, prism('c', in_, 'x', -2, 2))
    b.hole(LAMP, 'z', (F - .75, F + .3), True); b.hole(TAIL, 'z', (B - .3, B + .55), True)
    for n in ('hood', 'roof_skin'): remove(b.parts.pop(n))


def outside(X, m, b, T):
    """assemble 之後：車門軸心節點已經有了"""
    for f in (front, rear, hood, skirts, flares, wings, lamps, roofs, exhausts): f(X, m, b); say(f.__name__)
    mirrors(X, m, b, T); rims(X, m, T); say('後照鏡、輪圈')


SHOW = dict(front=2, rear=2, hood=3, skirt=3, flare=3, wing=5, light=1, roof=3, exhaust=3, mirror=1, seat=4, steer=3, gauge=1, knob=1, cage=1)
def show(pick):
    """渲染用：只留下選中的零件"""
    import re
    for o in bpy.data.objects:
        p = o
        while p:
            k = re.match(r'part_([a-z]+)_(\d+)', p.name)
            if k: o.hide_render = k[1] == 'rim' or int(k[2]) != pick.get(k[1], 1); break
            p = p.parent
