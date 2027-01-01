"""
一般車款的共用產生器：由遊戲的 CarSpec（tools/car-specs.mjs 輸出的 JSON）推出特徵線，再套上每台車自己的燈組、格柵、尾燈、輪圈與內裝。
每台車的造型在 street_cars.py。用法：python tools/blender/street.py --car kaze86 [--lod 0..3] [--out 檔.glb] [--blend 檔] [--shots 資料夾 --views a,b --draft --open]
"""
import json, os, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from car import *
from car import _mx

ID = opt('--car')
SPECS = opt('--specs') or os.path.join(HERE, '../../data/models/cars.json')
if not os.path.exists(SPECS): subprocess.run(['node', os.path.join(HERE, '../car-specs.mjs'), SPECS], check=True)
if ID.startswith('ai-'):   # 路上的 AI 車：尺寸與造型在 traffic_cars.py
    import traffic_cars; CAR = traffic_cars.SPECS[ID]
else: CAR = json.load(open(SPECS))[ID]
S = CAR['shape']
from street_cars import CARS, RP
T = traffic_cars.CARS[ID] if ID.startswith('ai-') else CARS[ID]
lin = lambda h, k=1: tuple(k * (((h >> i & 255) / 255) ** 2.2) for i in (16, 8, 0))
rect = lambda x0, y0, x1, y1: [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
ell = lambda x, y, a, c=None, n=28: [(x + math.cos(2 * math.pi * i / n) * a, y + math.sin(2 * math.pi * i / n) * (c or a)) for i in range(n)]

F, B = S['front'], S['rear']
A, R, TX, TW = CAR['wheelBase'] / 2, CAR['wheelRadius'], CAR['track'] / 2, CAR['wheelWidth']
HALF, COWL, RF, RR, HE = S['halfWidth'], S['cowl'], S['roofFront'], S['roofRear'], S['hatchEnd']
OPEN = bool(S.get('open'))
belt_, roof_ = curve(S['belt']), curve(S['roof'])
ROOF = max(p[1] for p in S['roof']); LOWG = belt_(COWL)
BOW0, BOW1 = T.get('bow', (.10, .02)); BOWB = T.get('bowb', .06)
SILL = S['sill']; DECK = HE - B; HINGE = T.get('hinge')
soft = 0 if not S['smooth'] else 1


def cabin_x(y): return S['cabin'][0] + (S['cabin'][1] - S['cabin'][0]) * min(1, max(0, (y - LOWG) / (ROOF - LOWG)))


def width(z):
    fl = S.get('flare') or (0, 0); g = lambda at: math.exp(-((z - at) / .42) ** 2)
    c = S['corner']; w = HALF - S['taperFront'] * smooth(A, F, z) - S['taperRear'] * smooth(-A, B, z) + fl[0] * g(A) + fl[1] * g(-A)
    d = max(0, z - (F - c), B + c - z) / c
    return w - c * T.get('round', .50) * (1 - math.sqrt(max(0, 1 - d * d)))


def derive():
    """十一條特徵線。車室由側面輪廓與座艙寬度決定，引擎蓋與車尾由腰線、葉子板隆起決定"""
    crown, fen, tk = S['hoodCrown'], S.get('fenders') or (0, 0), S['tuck']
    zs = [F, F - .045, F - .15, F - .32, A + .24, A, A - .26, COWL + .24, COWL + .05, (COWL + RF) / 2, RF + .04, RF - .20, (RF + RR) / 2 - .06, RR + .10, RR - .06, (RR + HE) / 2, HE + .02, HE - .10, -A + .16, -A - .14, B + .34, B + .16, B + .045, B]
    Z = []
    for z in sorted(zs, reverse=True):
        if z > F or z < B: continue
        if Z and Z[-1] - z < .062 and z not in (F - .045, B + .045, B): continue
        while z == B + .045 and Z[-1] - z < .062: Z.pop()
        Z.append(z)
    L = {n: [] for n in LINE_ORDER}
    edge = lambda z: smooth(F, F - .35, z) * smooth(B, B + .30, z)
    def hood(z, u):
        """引擎蓋、車尾蓋的高度；u 由中央 0 到邊緣 1"""
        y = belt_(z) + crown * edge(z) * (1 - u ** 3)
        k = math.sin(math.pi * min(1, max(0, (u - .45) / .55))) ** .8 if u > .45 else 0
        return y + k * (fen[0] * smooth(COWL, COWL + .4, z) * smooth(F - .02, F - .4, z) + fen[1] * smooth(HE + .1, HE - .25, z) * smooth(B + .02, B + .35, z))
    def shell(z, u):
        """上半部：車頂輪廓在中央往前（後）凸"""
        k = 1 - u * u; zz = z - BOW0 * k * smooth(RF - .15, COWL, z - BOW0 * k * .5) + BOWB * k * smooth(RR + .2, HE, z + BOWB * k * .5)
        return zz
    dr = T.get('drop', .050)
    for z in Z:
        W = width(z); b = belt_(z); base = SILL + .05 * smooth(F - .5, F, z) + T.get('rake', .09) * smooth(B + .5, B, z)
        inside_ = not OPEN and HE < z < COWL
        def top(u):
            zz = shell(z, u); h = hood(z, u * .72)
            if OPEN or not HE - .02 < zz < COWL + .02: return h
            y = roof_(zz); t = min(1, max(0, (y - b) / .22))
            return max(h, y - dr * u ** 2.4 * t)
        yr = top(1); xr = cabin_x(yr) if yr > b + .03 else None
        x_deck = min(cabin_x(b) * (.90 if z > 0 else .86), W * .80)
        xr = xr if xr else x_deck
        L['center'].append((z, 0, top(0))); L['inner'].append((z, xr * .52, top(.52))); L['rail'].append((z, xr, yr))
        in_g = smooth(COWL + .14, COWL - .04, z) * smooth(HE - .16, HE + .06, z) if not OPEN else 0
        tw = tk[1] * (.55 if soft else .8)
        xb = (S['cabin'][0] + .016) * in_g + (W - tw - .075) * (1 - in_g); xb = min(xb, W - tw - .03); xb = max(xb, xr + .022)
        L['belt'].append((z, xb, (b + .004) * in_g + hood(z, .84) * (1 - in_g)))
        ed = hood(z, .97) - T.get('edge', .012)
        L['crest'].append((z, max(W - tw - .012, xb + .018), ed))
        h = ed - base; q = T.get('side', (.17, .46, .74))
        ws = T.get('waist', .022 if soft else .006) * smooth(A - .10, A - .75, abs(z))      # 兩個輪拱之間的腰身內收
        L['shoulder'].append((z, max(W - .010 * (1 - soft) - .004 - ws * .35, W - tw - .004), ed - q[0] * h))
        L['mid'].append((z, W - ws, ed - q[1] * h)); L['low'].append((z, W - tk[0] * .30 - ws * .9, ed - q[2] * h))
        L['rocker'].append((z, W - tk[0] - .02, base + .035)); L['under'].append((z, W * .55, base)); L['keel'].append((z, 0, base - .005))
    sp = dict(axle=A, r=R, tx=TX, tw=TW, half=HALF, low=SILL - .01, gap=T.get('gap', .050), arrow=tuple(S['bow'][i] * T.get('arrow', 1) for i in (0, 1)), end=T.get('end', .75), z=Z, lines=L,
              chin=T.get('chin', {}), cut=T.get('cut', {}), crease={**({'crest': .5, 'shoulder': .35, 'mid': 0, 'low': .35, 'rocker': .7, 'rail': .5, 'belt': .5} if soft else {'crest': .75, 'shoulder': .6, 'mid': .2, 'low': .5, 'rocker': .8, 'rail': .65, 'belt': .6}), **T.get('crease', {})}, ring={})
    for name, f in T.get('shape', {}).items(): L[name] = [(z, *f(z, x, y)) for z, x, y in L[name]]
    return sp


SPEC = derive()
RAIL_Y, RAIL_X, BELT_Y = feature(SPEC, 'rail'), feature(SPEC, 'rail', 'x'), feature(SPEC, 'belt')
WELL = R + T.get('gap', .050)

# ── 側面的切割線 ──
D0, D1 = T.get('door', (min(COWL + .06, A - WELL - .10), S['doors'][1]))
_lo = SILL + .05
W0 = S['windows'][0] if S['windows'] else None
_up = [(D1 + .05, RAIL_Y(D1 + .05) - .004)] if OPEN else along(RAIL_Y, COWL - .06, W0[3] - .02, 20, -.004) + [(W0[3] - .035, RAIL_Y(W0[3]) - .06)]
if OPEN: DOOR = round_poly([(D0 - .02, 1.0), (D1 + .02, 1.0), (D1, .70), (D1 + .02, .45), (D1 + .11, _lo), (D0 - .17, _lo), (D0 - .06, .40), (D0, .62)], [0, 0, .05, .05, .05, .05, .06, .05], 5)
else: DOOR = tidy(round_poly(_up + [(D1, BELT_Y(D1) + .02), (D1, .62), (D1 + .03, .42), (D1 + .11, _lo), (D0 - .17, _lo), (D0 - .06, .40), (D0, .62), (COWL + .01 if D0 > COWL + .02 else D0 - .01, BELT_Y(COWL) - .055)], [0] * 21 + [.02, .04, .05, .05, .05, .05, .06, .05, .025], 5))
WINDOW = None if OPEN else tidy(round_poly(along(RAIL_Y, W0[0] + .02, W0[3], 18, -.034) + [(W0[1], BELT_Y(W0[1]) + .028)] + along(BELT_Y, W0[1] + .03, W0[0], 12, .026), [0] * 18 + [.02, .02] + [0] * 13, 4))
QUARTER = None
if len(S['windows']) > 1:
    a, c, d, e = S['windows'][1]
    if 'quarter' in T: c, e = T['quarter']
    QUARTER = tidy(round_poly(along(RAIL_Y, d, e, 12, -.036) + [(c, BELT_Y(c) + .05)] + along(BELT_Y, c + .04, a, 8, .030), [.012] + [0] * 11 + [.03, .03] + [0] * 8 + [.012], 4))
WIND = None if OPEN else windshield(RAIL_X, COWL - .035, RF + .025, BOW0 + .02, BOW1, T.get('pillar', .036))
STEEP = not OPEN and (ROOF - belt_(HE)) / max(.01, RR - HE) > 1.05 and RR - HE < .35
if OPEN: BACK = None
elif STEEP:
    y0, y1 = belt_(HE) + .055, roof_(RR) - .045; BACK = round_poly([(-RAIL_X(RR) + .055, y1), (RAIL_X(RR) - .055, y1), (S['cabin'][0] - .10, y0), (-S['cabin'][0] + .10, y0)], .05)
else:
    z0, z1 = RR + T.get('backtop', .0), HE + T.get('backend', .09)
    BACK = round_poly([(-RAIL_X(z0) + .07, z0), (RAIL_X(z0) - .07, z0), (RAIL_X(z1) - .06, z1), (-RAIL_X(z1) + .06, z1)], .05)
_hx = lambda z: feature(SPEC, 'belt', 'x')(z) - .045
_h0, _h1 = COWL + .085, F - T.get('hoodend', .20)
HOOD = T.get('hood') or round_poly([(-_hx(_h0), _h0), (0, _h0 + BOW0), (_hx(_h0), _h0), (_hx((_h0 + _h1) / 2), (_h0 + _h1) / 2), (_hx(_h1), _h1), (0, _h1 + S['bow'][0] * .35), (-_hx(_h1), _h1), (-_hx((_h0 + _h1) / 2), (_h0 + _h1) / 2)], [.04, .6, .04, .5, .05, .6, .05, .5], 6)
POP = S.get('popup')
if POP:
    px, pz, pw, pd = POP['x'], POP['z'], POP['w'] / 2, POP['d'] / 2
    LID = round_poly([(px - pw, pz - pd), (px + pw, pz - pd), (px + pw - T.get('lidtaper', .0), pz + pd - T.get('lidsweep', .0)), (px - pw, pz + pd)], T.get('lidround', .02))
    i = px - pw - .025; HOOD = round_poly([(-_hx(_h0), _h0), (0, _h0 + BOW0), (_hx(_h0), _h0), (_hx(pz - pd - .05), pz - pd - .03), (i, pz - pd - .03), (i, _h1), (0, _h1 + S['bow'][0] * .35), (-i, _h1), (-i, pz - pd - .03), (-_hx(pz - pd - .05), pz - pd - .03)], [.04, .6, .04, .05, .03, .04, .6, .04, .03, .05], 6)
Z_F = lambda b, x, y: (b.skin.cast((x, y, 4), (0, 0, -1)) or ((0, 0, F), 0))[0][2]
Z_B = lambda b, x, y: (b.skin.cast((x, y, -4), (0, 0, 1)) or ((0, 0, B), 0))[0][2]


def body(m):
    b = Shell(m, SPEC)
    tops, backs, sides = [], [], []
    if not OPEN:
        tops.append(('windshield', WIND, (.55, 1.8))); sides.append(('door_glass', WINDOW, (.35, 1.2)))
        if QUARTER: sides.append(('quarter_glass', QUARTER, (.35, 1.2)))
        (backs if STEEP else tops).append(('rear_glass', BACK, (-3, RR + .15) if STEEP else (.7, 1.8)))
        b.glass(tops=tops, sides=sides, backs=backs)
    else:
        c = round_poly([(-.60, COWL - .06), (0, COWL + .02), (.60, COWL - .06), (.625, -.2), (.60, RR - .50), (-.60, RR - .50), (-.625, -.2)], [.08, .5, .08, .3, .10, .10, .3], 6); b.hole(c, 'y', (.62, 2), liner=-.004)
    for q in T.get('lamps', []): b.hole(q['at'], 'z', (F - .75, F + .3), True)
    for q in T.get('mouths', []): b.hole(q['at'], 'z', (F - q.get('reach', .5), F + .3), q.get('pair', False))
    for q in T.get('tails', []): b.hole(q['at'], 'z', (B - .3, B + .55), q.get('pair', True))
    for q in T.get('hoodvents', []): b.hole(q['at'], 'y', (.45, 1.3), q.get('pair', False))
    for q in T.get('sidevents', []): b.hole(q['at'], 'x', (HALF - .22, HALF + .3), True)
    if T.get('diffuser'):
        w, h = T['diffuser']
        for t in (b.shell, b.liner): boolean(t, prism('c', [(-w - .03, .0), (w + .03, .0), (w, h), (-w, h)], 'z', B - .3, B + .42))
    b.doors(DOOR, (.40, 1.3))
    if len(S['doors']) > 2:   # 後門
        z2 = S['doors'][2]; g = S['windows'][1]
        p = tidy(round_poly(along(RAIL_Y, W0[3] - .06, g[3] - .02, 14, -.004) + [(g[1] - .04, BELT_Y(g[1]) + .02), (z2 - .02, BELT_Y(z2) - .14), (-A + WELL + .04, R + .10), (-A + WELL + .06, _lo), (D1 + .075, _lo), (D1 - .005, .42), (D1 - .035, .62), (D1 - .035, BELT_Y(D1) + .02)], [0] * 15 + [.03, .05, .06, .04, .04, .05, .04, .03], 5))
        b.take('rear_door', p, 'x', (.40, 1.3), both=True)
    b.take('hood', HOOD, 'y', (.45, 1.4))
    if POP: b.take('lid_L', LID, 'y', (.40, 1.3)); b.take('lid_R', flip(LID), 'y', (.40, 1.3))
    if DECK > .28 and not T.get('no_deck'):
        x0, x1 = T.get('deck', (_hx(HE - .06) - .02, _hx(B + .16) - .02)); b.take('rear_deck', T.get('deckpoly') or round_poly([(-x0, HE - .035), (x0, HE - .035), (x1, B + .075), (-x1, B + .075)], .035), 'y', (.6, 1.4))
    elif not OPEN and T.get('hatch', True):   # 掀背門
        x = S['cabin'][0]; h = [(-RAIL_X(RR) - .0, ROOF - .02), (RAIL_X(RR) + .0, ROOF - .02), (x - .0, belt_(HE) - .02), (x - .04, T.get('hatchlow', .60)), (-x + .04, T.get('hatchlow', .60)), (-x + .0, belt_(HE) - .02)]
        o = prism('s', offset_poly(round_poly(h, .05), GAP / 2), 'z', B - .3, RR - .05); boolean(b.shell, boolean(o, prism('s', offset_poly(round_poly(h, .05), -GAP / 2), 'z', B - .4, RR + .05)))
    # 異色的鈑件：黑色或碳纖維車頂、T 型天窗、後保險桿下半部
    if T.get('roof'):
        zs = np.linspace(RF - .02, RR + .03, 21); e = [RAIL_X(z) - .020 for z in zs]
        b.take('roof_skin', [(x, z) for x, z in zip(e, zs)] + [(-x, z) for x, z in zip(e[::-1], zs[::-1])], 'y', (1.0, 2), gap=.0016, mat=getattr(m, T['roof']))
    for p in T.get('ttop', []): b.take('t_top_L', p, 'y', (1.0, 2), mat=m.gloss); b.take('t_top_R', flip(p), 'y', (1.0, 2), mat=m.gloss)
    if T.get('rearlow'): b.take('rear_lower', RP(T['rearlow'], .03, 5), 'z', (B - .3, B + .5), gap=.002, mat=m.carbon if T.get('diffmat') is None and T.get('roof') == 'carbon' else m.gloss)
    fb, rb = S['bumper']['front'][1], S['bumper']['rear'][1]
    b.seams(T.get('seams', [[(A + WELL * .72, fb + .03), (F - .30, fb + .02), (F + .3, fb + .02)], [(-A - WELL * .72, rb + .03), (B + .30, rb + .02), (B - .3, rb + .02)]]), (HALF * .45, 1.4))
    if T.get('fuel', True):
        z, y = T.get('fuelat', (-A - .02, belt_(-A) - .115)); s = -1 if T.get('fuelside', 1) < 0 else 1
        b.take('fuel_door', round_poly(rect(z - .075, y - .055, z + .075, y + .055), .022), 'x', (.6, 1.3) if s > 0 else (-1.3, -.6))
    if T.get('parts'): T['parts'].carve(sys.modules['__main__'], m, b)
    b.finish(); return b


def split_lower(m, b, doors):
    """上下分色：沿水平線把車殼與車門切成兩塊"""
    y = S['split']
    for n, k in (('body_shell', None), ('door_L', 'L'), ('door_R', 'R'), ('fuel_door', None)):
        o = b.shell if n == 'body_shell' else b.parts.get(n)
        if not o or min(UNG(v.co)[1] for v in o.data.vertices) > y: continue
        nm = {}
        a = np.empty(len(o.data.loops) * 3, np.float32); o.data.corner_normals.foreach_get('vector', a)
        low = copy(o, 'body_lower' if not k else f'door_lower_{k}')
        for q, keep in ((o, True), (low, False)):
            bm = bmesh.new(); bm.from_mesh(q.data)
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, y), plane_no=(0, 0, 1), clear_inner=keep, clear_outer=not keep)
            bm.to_mesh(q.data); bm.free(); b.skin.fit(q)
        low.data.materials.clear(); low.data.materials.append(m.second)
        if k: doors[k].append(low)


def with_doors(loose, doors):
    """貼在車側的零件（塗裝、號碼、把手、飾條）沿門縫切開，門上的那一段跟著車門轉"""
    lo, hi = np.min(DOOR, 0), np.max(DOOR, 0); out = []
    for o in loose:
        bpy.context.view_layer.update(); W = o.matrix_world; P = np.array([UNG(W @ v.co) for v in o.data.vertices]) if o.type == 'MESH' and len(o.data.vertices) else None
        if P is None or o.name.startswith('side_skirt') or np.abs(P[:, 0]).min() < .45 or P[:, 2].max() < lo[0] or P[:, 2].min() > hi[0] or P[:, 1].max() < lo[1] or P[:, 1].min() > hi[1]: out.append(o); continue
        k = 'L' if P[:, 0].mean() > 0 else 'R'; on = [inside((p[2], p[1]), DOOR) for p in P]
        if all(on): doors[k].append(o); continue
        if not any(on): out.append(o); continue
        a, z = P.min(0), P.max(0); apply_transform(o); door = copy(o, o.name.split('.')[0] + '_door')
        for q, keep in ((o, False), (door, True)):
            bm = bmesh.new(); bm.from_mesh(q.data)
            for i in range(len(DOOR)):
                (z0, y0), (z1, y1) = DOOR[i - 1], DOOR[i]
                if max(z0, z1) < a[2] or min(z0, z1) > z[2] or max(y0, y1) < a[1] or min(y0, y1) > z[1] or math.dist((z0, y0), (z1, y1)) < 1e-5: continue
                c, n = Vector(G((0, y0, z0))), Vector(G((0, z1 - z0, y0 - y1)))
                bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=c, plane_no=n.normalized())
            bad = [f for f in bm.faces if inside(tuple(UNG(f.calc_center_median())[j] for j in (2, 1)), DOOR) != keep]; bmesh.ops.delete(bm, geom=bad, context='FACES'); bm.to_mesh(q.data); bm.free(); shade(q)
        if o.data.polygons: out.append(o)
        if door.data.polygons: doors[k].append(door)
    return out


# ── 燈組與開口 ──
def lamp_parts(m, b, q, s, back=False):
    """燈槽裡的零件。parts：('lens', x, y, r) 投射燈、('bulb', …) 圓形反射燈、('fill', 材質, 輪廓)、('line', 材質, 折線, 寬)、('ring', 材質, x, y, r)、('ribs', 材質, 輪廓, 間隔)"""
    out = []; add = out.append; f = (lambda p: p) if s > 0 else flip; k = -1 if back else 1
    at = q['at']; d = q.get('depth', .07); Zs = Z_B if back else Z_F; pr = dict(s=k)
    add(duct(b, 'lamp_duct', f(at), 'z', d + .02, getattr(m, q.get('wall', 'trim')), s=k)); add(b.panel('lamp_back', offset_poly(f(at), .004), 'z', getattr(m, q.get('back', 'gloss')), out=-d, t=.003, **pr))
    for p in q['parts']:
        kind = p[0]; dd = d * .72
        if kind in ('lens', 'bulb', 'round'):
            mat = m.lens if kind != 'round' else getattr(m, p[4]); x, y, r = p[1:4]; z = Zs(b, s * x, y) - dd * k; n = max(14, SEG // 2)
            if kind == 'round': # 圓形尾燈：外圈、燈面、中心
                core = p[5] if len(p) > 5 else None; prof = [(0, .010), (r * .5, .009), (r * .9, .005), (r, -.004)]
                g = [lathe('round', prof, n, mat, axis='z'), lathe('round_ring', [(r, -.006), (r * 1.02, .010), (r * 1.10, .011), (r * 1.13, -.010)], n, m.gloss if len(p) < 7 else getattr(m, p[6]), axis='z')]
                if core: g.append(lathe('round_core', [(0, .014), (r * .36, .013), (r * .42, .006)], n, getattr(m, core), axis='z'))
            elif kind == 'lens':
                g = [lathe('lamp_bezel', [(r, .004), (r * 1.18, .008), (r * 1.32, 0), (r * 1.32, -.04), (r, -.04)], n, m.gun, axis='z', closed=True), lathe('headlight', [(0, r * .36), (r * .4, r * .30), (r * .76, r * .12), (r, -.004)], n, mat, axis='z')]
            else:
                g = [lathe('reflector', [(0, -.045), (r * .35, -.040), (r * .75, -.022), (r, .004), (r * 1.07, .007), (r * 1.09, -.006)], n, m.silver, axis='z'), lathe('headlight', [(0, r * .16), (r * .5, r * .13), (r * .97, 0)], n, mat, axis='z')]
            for o in g:
                if back: o.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
                o.location = G((s * x, y, z)); add(o)
        elif kind == 'fill': add(b.panel(p[1], f(p[2]), 'z', getattr(m, p[1]), out=-d * (p[3] if len(p) > 3 else .45), t=.005, **pr))
        elif kind == 'ribs' and FINE:
            xs = [c[0] for c in p[2]]; ys = [c[1] for c in p[2]]
            for y in np.arange(min(ys) + p[3], max(ys) - p[3] * .3, p[3]): add(ribbon('rib', b.front_path([(s * x, y) for x in np.linspace(min(xs) + .005, max(xs) - .005, 9)], out=-d * .45 + .0008, back=back), .0022, .002, getattr(m, p[1])))
        elif kind == 'line': add(ribbon(p[1], b.front_path([(s * x, y) for x, y in (bez(p[2], 5) if len(p[2]) > 2 else [tuple(np.array(p[2][0]) + (np.array(p[2][1]) - np.array(p[2][0])) * t) for t in np.linspace(0, 1, 9)])], out=-d * (p[4] if len(p) > 4 else .5), back=back), p[3], .007, getattr(m, p[1])))
        elif kind == 'dot':
            x, y, r = p[2:5]; o = lathe('dot', [(0, r * .5), (r * .6, r * .4), (r, 0), (r, -.004)], 16 if FINE else 8, getattr(m, p[1]), axis='z')
            if back: o.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
            o.location = G((s * x, y, Zs(b, s * x, y) - dd * k + .010 * k)); add(o)
        elif kind == 'ring':
            x, y, r = p[2:5]; o = lathe('halo', [(r, .002), (r * 1.10, .004), (r * 1.10, -.004), (r, -.004)], max(14, SEG // 2), getattr(m, p[1]), axis='z', closed=True)
            if back: o.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
            o.location = G((s * x, y, Zs(b, s * x, y) - dd * k + .008 * k)); add(o)
    if q.get('cover', True): add(b.panel('lamp_cover', offset_poly(f(at), -.0022), 'z', getattr(m, q.get('glass', 'lampglass')), out=-.0015, t=.003, **pr))
    if q.get('frame'):
        path = b.front_path(dense(f(at), .015), out=.0015, back=back); add(shade(sweep('lamp_frame', path, circle(q.get('framew', .004), 6), getattr(m, q['frame']), closed=True)))
    return out


def mouth_parts(m, b, q, s):
    out = []; add = out.append; f = (lambda p: p) if s > 0 else flip; at = f(q['at']); d = q.get('depth', .10)
    add(duct(b, 'mouth_duct', at, 'z', d + .02, m.trim)); add(b.panel('mouth_back', offset_poly(at, .003), 'z', m.liner, out=-d, t=.003))
    xs, ys = [p[0] for p in at], [p[1] for p in at]; kind = q.get('fill', 'honey'); mat = getattr(m, q.get('mat', 'grille')); sink = q.get('sink', .022)
    def clip_line(y):
        c = []
        for i in range(len(at)):
            (x1, y1), (x2, y2) = at[i - 1], at[i]
            if (y1 > y) != (y2 > y): c.append(x1 + (x2 - x1) * (y - y1) / (y2 - y1))
        return (min(c) + .003, max(c) - .003) if len(c) > 1 else None
    if kind == 'honey': add(honeycomb(b, 'mouth_mesh', at, q.get('cell', .0095), sink, mat, stretch=q.get('stretch', 1.4)))
    elif kind == 'bars':
        for y in np.linspace(min(ys), max(ys), q['n'] + 2)[1:-1]:
            c = clip_line(y)
            if c: add(ribbon('grille_bar', b.front_path([(x, y) for x in np.linspace(*c, max(3, int((c[1] - c[0]) / .03)))], out=-sink), .016, q.get('thick', .006), mat, up=(0, 1, .2)))
    elif kind == 'vbars':
        for i in range(q['n']):
            x = min(xs) + (max(xs) - min(xs)) * (i + 1) / (q['n'] + 1); c = [y for y in np.linspace(min(ys), max(ys), 40) if inside((x, y), at)]
            if c: add(ribbon('grille_bar', b.front_path([(x, y) for y in np.linspace(c[0], c[-1], 7)], out=-sink), .007, .016, mat, up=(1, 0, 0)))
    if q.get('cooler') and LOD < 3:
        y0, y1 = min(ys), max(ys); x1 = max(map(abs, xs)) * .93; z = Z_F(b, 0, (y0 + y1) / 2) - d * .75; n = by_lod(22, 12, 6, 4)
        for i in range(n): add(ribbon('intercooler', [(x, y0 + (y1 - y0) * (i + .5) / n, z) for x in (-x1, 0, x1)], .02, .0035, m.metal, up=(0, 1, 0)))
    if q.get('frame'): add(shade(sweep('mouth_frame', b.front_path(dense(at, .015), out=q.get('frameout', .002)), circle(q.get('framew', .006), 8), getattr(m, q['frame']), closed=True)))
    for y, h, mt in q.get('cross', ()):   # 橫樑
        c = clip_line(y); add(weighted(shade(sweep('crossbar', b.front_path([(x, y) for x in np.linspace(*c, 21)], out=.0), round_poly([(-.03, -h / 2), (.004, -h / 2), (.004, h / 2), (-.03, h / 2)], .006, 3), getattr(m, mt)))))
    return out


def lights(m, b):
    out = []
    for q in T.get('lamps', []):
        for s in (1, -1): out += lamp_parts(m, b, q, s)
    for q in T.get('tails', []):
        for s in ((1, -1) if q.get('pair', True) else (1,)): out += lamp_parts(m, b, q, s, True)
    for q in T.get('mouths', []):
        for s in ((1, -1) if q.get('pair') else (1,)): out += mouth_parts(m, b, q, s)
    for q in T.get('marks', []):   # 貼在表面的燈與飾片：(面, 材質, 輪廓, 凸出)
        ax, mt, p, o_ = q; ax, sg = {'front': ('z', 1), 'rear': ('z', -1), 'top': ('y', 1), 'side': ('x', 1)}[ax]
        for s in ((1, -1) if any(x > .02 for x, _ in p) and not any(x < -.02 for x, _ in p) or ax == 'x' else (1,)):
            if ax == 'x': out.append(b.panel(mt, p, 'x', getattr(m, mt), out=o_, t=.006, s=s))
            else: out.append(b.panel(mt, p if s > 0 else flip(p), ax, getattr(m, mt), out=o_, t=.006, **({'s': sg} if ax == 'z' else {})))
    for q in T.get('texts', []): (out.append(rear_text(m, b, *q[1:3], q[3], getattr(m, q[4]), .003, q[5])) if q[0] == 'rear' else out.append(front_text(m, b, *q[1:3], q[3], getattr(m, q[4]), .003, q[5])))
    if S['plate'].get('rear'): out += number_plate(m, b, T.get('plate', 'TWN·86'), T.get('platey', S['plate']['rear']), .34, .145, face=m.plate)
    if T.get('frontplate', True):
        y = S['plate']['front']; z = Z_F(b, 0, y) + .012; t = text('plate_text', T.get('plate', 'TWN·86'), .06, m.label, .0006); t.data.transform(Matrix.Rotation(math.pi, 4, 'Z') @ facing()); t.location = G((0, y, z + .0062))
        out += [box('plate', (.33, .15, .008), (0, y, z), m.trim, r=.003), box('plate_face', (.32, .14, .003), (0, y, z + .0045), m.plate, r=.001), t]
    if T.get('badge'):   # 車頭徽章
        x, y, r = T['badge']; h = b.skin.cast((x, y, 4), (0, 0, -1))
        if h: o = lathe('emblem', [(0, .004), (r * .8, .004), (r, .001), (r, -.003)], 24, m.chrome, axis='z'); o.location = G(h[0]); out.append(o)
    return [o for o in out if o]


def popups(m, b):
    """升降頭燈：軸心在後緣，遊戲轉動 x"""
    if not POP: return
    px, pz, pw, pd = POP['x'], POP['z'], POP['w'] / 2, POP['d'] / 2
    for k, s in (('L', 1), ('R', -1)):
        y = b.skin.top(s * px, pz - pd) - .008; N = empty(f'headlight_{k}', (s * px, y, pz - pd)); lid = b.parts.pop(f'lid_{k}'); lid.name = f'headlight_lid_{k}'
        zf = pz + pd - .012; yt = b.skin.top(s * px, zf) - .022; w = pw - .012; h = .105
        prof = round_poly([(zf, yt), (zf - .004, yt - h), (pz - pd + .06, y - .075), (pz - pd + .012, y - .022)], .01); g = [lid]
        g.append(weighted(shade(prism('headlight_case', prof, 'x', s * px - w, s * px + w, m.gloss))))
        g.append(box('headlight_bezel', (w * 2 - .012, h - .010, .006), (s * px, yt - h / 2, zf + .000), m.trim, r=.004))
        if T.get('poplamp') == 'round':
            r = h * .44; o = lathe('headlight', [(0, .012), (r * .5, .010), (r, .002)], max(14, SEG // 2), m.lens, axis='z'); o.location = G((s * px, yt - h / 2, zf + .003)); g.append(o); q = lathe('headlight_ring', [(r, .002), (r * 1.06, .007), (r * 1.12, .001)], max(14, SEG // 2), m.chrome, axis='z'); q.location = o.location; g.append(q)
        else:
            g.append(box('headlight', (w * 2 - .036, h - .030, .006), (s * px, yt - h / 2, zf + .003), m.lens, r=.002))
            if FINE: g += [box('headlight_rib', (.0012, h - .034, .001), (s * px - w + .03 + i * (w * 2 - .06) / 11, yt - h / 2, zf + .0066), m.silver, r=0) for i in range(12)]
        for o in g: apply_transform(o); o.data.transform(Matrix.Translation(-N.location)); o.parent = N


# ── 外觀零件 ──
def sheet(name, xs, front, back, y, t, mat, lift=lambda x: 0):
    n = len(xs); v = [(x, y + lift(x), (front(x) if e == 0 else back(x))) for e in (0, 1) for x in xs]
    o = recalc(obj(name, v, [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], mat)); mod(o, 'SOLIDIFY', thickness=t, offset=0); mod(o, 'BEVEL', width=t * .35, segments=2, limit_method='ANGLE'); bake(o); return weighted(shade(o))


def wing(m, b, W):
    """尾翼：遊戲可以關掉，全部掛在節點 spoiler。kind：lip 貼在尾蓋上、hoop 兩端彎下來、high 高腳平板"""
    N = empty('spoiler', (0, 0, 0)); g = []; w, y, z, c = W['w'] / 2, W['y'], W['z'], W.get('chord', .16); mat = getattr(m, W.get('mat', 'paint')); n = by_lod(49, 33, 19, 13)
    sec = airfoil(c, W.get('thick', .13), 12 if FINE else 6); k = len(sec); xs = np.linspace(-w, w, n); bend = W.get('sweep', .06)
    def loft(name, pts, mt):
        v = [(x, yy + t * sc, zz + cc * sc) for x, yy, zz, sc in pts for cc, t in sec]
        return weighted(shade(recalc(obj(name, v, [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for i in range(len(pts) - 1) for j in range(k)] + [tuple(range(k)), tuple(range((len(pts) - 1) * k, len(pts) * k))], mt))))
    if W['kind'] == 'hoop':
        # 中段是翼面，兩端彎下來接到尾蓋
        zz = z + bend; foot = b.skin.top(w * .98, zz + .03) - .01; p = []
        half_ = [(0, y, z)] + [(w * t, y - .006 * t, z + bend * t * t) for t in (.3, .6, .8)] + [(w * .93, y - .020, zz), (w * .985, y - .07, zz + .012), (w, (y + foot) / 2 - .02, zz + .025), (w * .985, foot, zz + .035)]
        q = bez([(-a, h, d) for a, h, d in half_[::-1]] + half_[1:], by_lod(8, 5, 3, 2)); P = [np.array(a) for a in q]; v = []
        for i, a in enumerate(P):
            t = P[min(i + 1, len(P) - 1)] - P[max(0, i - 1)]; t = np.array((t[0], t[1], 0)); t /= np.linalg.norm(t); up = np.array((-t[1], t[0], 0)); v += [tuple(a + up * tt + np.array((0, 0, cc))) for cc, tt in sec]
        g.append(weighted(shade(recalc(obj('spoiler_wing', v, [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for i in range(len(P) - 1) for j in range(k)] + [tuple(range(k)), tuple(range((len(P) - 1) * k, len(P) * k))], mat)))))
    elif W['kind'] == 'lip':
        # 貼著尾蓋後緣翹起的小鴨尾
        rows = []
        for x in np.linspace(-w, w, n):
            e = 1 - max(0, abs(x) / w - .75) / .25; zz = z + bend * (x / w) ** 2; h = W['h'] * (.25 + .75 * smooth(0, 1, e)); base = lambda d: b.skin.top(x, zz + d)
            rows.append([(x, base(c * .75) - .004, zz + c * .75), (x, base(c * .35) + h * .35, zz + c * .35), (x, base(0) + h * .92, zz + .012), (x, base(0) + h, zz - .004), (x, base(0) + h * .80, zz - .012), (x, base(.006) - .006, zz + .004)])
        g.append(surf('spoiler_wing', rows, mat, 0, by_lod(1, 1, 0, 0)))
    elif W['kind'] == 'roof':
        g.append(loft('spoiler_wing', [(x, y - W.get('crown', .02) * (x / w) ** 2, z + bend * (x / w) ** 2, 1) for x in xs], mat))
        for s in (1, -1): q = prism('spoiler_leg', round_poly([(z + c * .5, y - .035), (z - c * .1, y - .10), (z - c * .3, y - .015), (z + c * .2, y + .005)], .01), 'x', s * w * .86 - .012, s * w * .86 + .012, m.black); g.append(weighted(shade(q)))
    else:
        g.append(loft('spoiler_wing', [(x, y - W.get('crown', 0) * (x / w) ** 2, z + bend * (x / w) ** 2, 1) for x in xs], mat)); px = W.get('leg', .55) * w
        for s in (1, -1):
            e = prism('spoiler_plate', round_poly([(z + c * .42 + bend, y - .075), (z - c * .72 + bend, y - .075), (z - c * .76 + bend, y + .060), (z + c * .36 + bend, y + .035)], .018), 'x', s * w - .004, s * w + .004, getattr(m, W.get('plate', 'gloss'))); g.append(weighted(shade(e)))
            y0 = b.skin.top(s * px, z + .05) - .008
            if W.get('swan'):   # 鵝頸：從上面勾住翼面
                q = sweep('spoiler_stand', bez([(s * px, y0, z + .16), (s * px, (y0 + y) / 2, z + .20), (s * px, y + .010, z + .155), (s * px, y + .040, z + .06), (s * px, y + .012, z - .01)], 8), round_poly([(-.007, -.028), (.007, -.028), (.007, .028), (-.007, .028)], .004, 3), getattr(m, W.get('standmat', 'gloss')), up=(1, 0, 0)); q = weighted(shade(q))
            else: q = prism('spoiler_stand', round_poly([(z + .11, y0), (z - .05, y0), (z - .06, y - .02), (z - .05, y + .006), (z + .03, y + .006), (z + .05, y - .03)], .012), 'x', s * px - .009, s * px + .009, getattr(m, W.get('standmat', 'gloss'))); mod(q, 'BEVEL', width=.003, segments=2, limit_method='ANGLE'); bake(q); weighted(shade(q))
            g.append(q)
    for k2, q in _by(g).items(): o = join('spoiler_' + k2, q); o.parent = N


def _by(g):
    d = {}
    for o in g: d.setdefault(o.data.materials[0].name, []).append(o)
    return d


def exterior(m, b):
    out = []; add = out.append; X = b.skin
    for s in (1, -1):
        # 輪拱翻邊
        for z in (A, -A):
            if 'arch' in T: w, o_, mt = T['arch']; add(b.arch('arch_trim', z, s, WELL + .006, WELL + .006 + w, getattr(m, mt), out=o_, a0=T.get('archa', (-8, 188))[0], a1=T.get('archa', (-8, 188))[1]))
            elif not T.get('parts'): add(shade(tube('arch_lip', [p for p in b.side_path([(z + math.cos(a) * (WELL + .002), R + math.sin(a) * (WELL + .002)) for a in np.radians(np.linspace(-6, 186, 61 if FINE else 31))], s, out=-.003)], .0045, m.second if T.get('two') else m.paint, n=8)))
        # 門把
        z, y = T.get('handle', (D1 + .135, BELT_Y(D1) - .085)); hm = getattr(m, T.get('handlemat', 'paint'))
        zs = [z] + ([S['doors'][2] + .20] if len(S['doors']) > 2 else [])
        for z in zs:
            if T.get('handlekind', 'bar') == 'flap':   # 80 年代的嵌入式把手
                add(b.panel('handle_plate', round_poly(rect(z - .075, y - .020, z + .075, y + .020), .008), 'x', m.black, out=.0025, t=.006, s=s)); add(ribbon('handle', b.side_path([(q, y + .004) for q in np.linspace(z - .060, z + .060, 7)], s, out=.0065), .020, .006, hm, up=(0, 1, 0)))
            else:
                p = b.side_path([(q, y) for q in np.linspace(z - .085, z + .085, 11)], s); o_ = [.004, .018, .026, .030, .031, .032, .031, .030, .026, .018, .004]
                add(tube('handle', bez([tuple(np.array(a) + (s * e, 0, 0)) for a, e in zip(p, o_)], 3), .0095, hm, n=12, up=(0, 1, 0))); add(b.panel('handle_cup', ell(z, y, .055, .024, 20), 'x', m.gloss, out=.0006, t=.002, s=s))
        # 窗緣黑色飾條
        if not OPEN:
            add(ribbon('belt_trim', b.side_path([(q, BELT_Y(q) + .012) for q in np.linspace(W0[0] - .01, S['windows'][-1][1] - .01, 41)], s, out=.002), .014, .006, m.black if not T.get('chrometrim') else m.chrome))
            add(ribbon('drip', b.side_path([(q, RAIL_Y(q) - .016) for q in np.linspace(COWL - .10, (S['windows'][-1][3]) - .02, 41)], s, out=.001), .010, .006, m.black if not T.get('chrometrim') else m.chrome))
        for z0, z1 in T.get('mould', []):   # 車側防擦條
            add(ribbon('side_mould', b.side_path([(q, T['mouldy']) for q in np.linspace(z0, z1, 41)], s, out=.004), .024, .010, m.black))
    for q in T.get('sidevents', []):   # 車側進氣口、散熱口
        for s in (1, -1):
            p = q['at']; d = q.get('depth', .06); out += [duct(b, 'side_duct', p, 'x', d + .01, m.trim, s=s), b.panel('side_back', offset_poly(p, .002), 'x', m.liner, out=-d, t=.003, s=s)]; zs, ys = [c[0] for c in p], [c[1] for c in p]
            for i in range(q.get('n', 3)):
                y = min(ys) + (max(ys) - min(ys)) * (i + .7) / (q.get('n', 3) + .4); c = [z for z in np.linspace(min(zs), max(zs), 30) if inside((z, y), p)]
                if len(c) > 3: add(ribbon('side_vane', b.side_path([(z, y) for z in np.linspace(c[0], c[-1], 5)], s, out=-.014), .024, .004, getattr(m, q.get('mat', 'gloss')), up=(0, 1, 0)))
    # 側裙、前下巴、後擴散器
    if S.get('skirts') or T.get('skirt'):
        mt = getattr(m, T.get('skirt', 'black')); z0, z1 = A - WELL - .02, -A + WELL + .02
        for s in (1, -1):
            zs = np.linspace(z0, z1, 25); p = [(s * (X.side(z, SILL + .07) - .004), SILL + .012, z) for z in zs]; add(weighted(shade(sweep('side_skirt', p, [(-.05, -.018), (-.05, .010), (.012, .016), (.022, .004), (.020, -.012), (.010, -.018)], mt))))
    if S.get('splitter') or T.get('splitter'):
        w, y, dz, mt = T.get('splitter', (HALF - .10, SILL + .035, .05, 'black')); q = lambda x: F + dz - S['bow'][0] * (x / HALF) ** 2 - .10 * max(0, abs(x) / w - .72) ** 1.5 * 3
        add(sheet('splitter', np.linspace(-w, w, 41), q, lambda x: F - .38, y, .012, getattr(m, mt), lambda x: T.get('splitlift', .02) * smooth(w * .8, w, abs(x))))
    if T.get('diffuser'):
        w, h = T['diffuser']; mt = getattr(m, T.get('diffmat', 'carbon')); z0, z1 = B + .42, B + T.get('diffin', .06); zs, xs = np.linspace(z0, z1, 12), np.linspace(-w, w, 21); n = len(xs)
        yy = lambda z: SILL - .005 + (h - SILL - .02) * ((z0 - z) / (z0 - z1)) ** 1.3
        o = recalc(obj('diffuser', [(x, yy(z), z) for z in zs for x in xs], [(j * n + i, j * n + i + 1, (j + 1) * n + i + 1, (j + 1) * n + i) for j in range(len(zs) - 1) for i in range(n - 1)], mt)); mod(o, 'SOLIDIFY', thickness=.008, offset=0); bake(o); add(weighted(shade(o)))
        add(prism('diffuser_wall', [(-w, SILL), (w, SILL), (w, h + .01), (-w, h + .01)], 'z', B + .40, B + .39, m.liner))
        for x in T.get('fins', (-.45, -.27, -.09, .09, .27, .45)):
            f = prism('diffuser_fin', round_poly([(z0 - .06, SILL), (z0 - .12, SILL - .02), (z1 - .0, yy(z1) - .10), (z1 - .005, yy(z1) - .012), (z0 - .22, yy(z0 - .22) - .002)], .012), 'x', x - .004, x + .004, mt); add(weighted(shade(f)))
    # 排氣
    ex = [] if T.get('parts') else S['exhausts']; y = T.get('pipey', .27); r = T.get('piper', .036); pm = getattr(m, T.get('pipemat', 'chrome'))
    for i, x in enumerate(ex):
        zb = min(Z_B(b, x + dx, max(y + dy, SILL + .12)) for dx in (-.03, 0, .03) for dy in (0, .03)); z = min(zb, B + .12) - T.get('pipeout', .018)
        t = lathe('tailpipe', [(r * .86, 0), (r * .94, -.004), (r, .002), (r, .30), (r * .88, .30), (r * .86, .02)], SEG, pm, axis='z', closed=True); t.location = G((x, y, z)); add(t); u = lathe('tailpipe_in', [(0, .10), (r * .87, .10)], 24, m.liner, axis='z'); u.location = G((x, y, z)); add(u); empty('exhaust' if i == 0 else f'exhaust_{i + 1}', (x, y, z - .010))
    # 引擎蓋：散熱孔、進氣口、噴水嘴
    for q in T.get('hoodvents', []):
        for s in ((1, -1) if q.get('pair') else (1,)):
            p = q['at'] if s > 0 else flip(q['at']); add(b.panel('vent_back', offset_poly(p, .002), 'y', m.liner, out=-.05, t=.003)); xs, zs = [c[0] for c in p], [c[1] for c in p]; n = q.get('n', 5)
            for i in range(n):
                z = min(zs) + (max(zs) - min(zs)) * (i + .6) / n; c = [x for x in np.linspace(min(xs), max(xs), 40) if inside((x, z), p)]
                if len(c) > 3: add(weighted(shade(sweep('hood_louver', [(x, X.top(x, z) - .008, z) for x in np.linspace(c[0], c[-1], 7)], [(-.016, .009), (.016, -.008), (.018, -.013), (-.014, .005)], getattr(m, q.get('mat', 'black'))))))
    for s in (1, -1):
        h = X.cast((s * .22, 3, COWL + BOW0 + .16), (0, -1, 0)); add(box('washer', (.022, .010, .016), tuple(np.array(h[0]) + (0, .004, 0)), m.black, r=.003)) if FINE and h else None
    # 雨刷下方的黑色通風板
    if not OPEN:
        lo, hi = lambda x: COWL - .02 + (BOW0 + .02) * (1 - (x / .60) ** 2), lambda x: COWL + .075 + BOW0 * (1 - (x / .62) ** 2); xs = np.linspace(-.56, .56, 25); add(b.panel('cowl_grille', [(x, lo(x) + .008) for x in xs] + [(x, hi(x)) for x in xs[::-1]], 'y', m.black, out=.0012, t=.003))
    if T.get('antenna', True):
        z = T.get('antz', HE - .10 if DECK > .3 else RR + .10); x = T.get('antx', .0 if T.get('fin') else HALF * .78 if DECK > .3 else 0); y = X.top(x, z)
        if T.get('fin'): add(surf('shark_fin', [[(a * w_, y + h - .004, z + d) for a in (-1, -.5, 0, .5, 1)] for w_, h, d in ((.022, 0, .075), (.018, .02, .04), (.010, .045, -.01), (.006, .055, -.05), (.010, .02, -.065), (.016, 0, -.07))], m.paint, 0))
        else: add(tube('antenna', [(x, y - .01, z), (x, y + .05, z - .015), (x, y + .16, z - .05)], .0028, m.black, n=8, scale=lambda t: 1.4 - .8 * t)); o = lathe('antenna_base', [(0, .012), (.008, .011), (.014, .002), (.014, -.004)], 16, m.black, axis='y'); o.location = G((x, y, z)); add(o)
    if T.get('extra'): out += T['extra'](sys.modules['__main__'], m, b) or []
    return [o for o in out if o]


def mirrors(m, b, doors):
    q = {'w': .088, 'h': .050, 'out': .105, 'up': .072, 'mat': 'paint', 'z': COWL - .10, 'round': .8, **T.get('mirror', {})}
    for k, s in (('L', 1), ('R', -1)):
        yb = BELT_Y(q['z']) - .012; h = np.array(b.skin.cast((s * 3, yb, q['z']), (-s, 0, 0))[0]); c = h + (s * q['out'], q['up'], -.012); w, t = q['w'], q['h']
        doors[k].append(shade(sweep('mirror_stem', bez([tuple(h - (s * .025, 0, 0)), tuple(h + (s * .03, .018, 0)), tuple(c - (s * w * .45, t * .5, 0))], 8), [(math.cos(a) * .024, math.sin(a) * .010) for a in np.linspace(0, 2 * math.pi, 14, endpoint=False)], getattr(m, q.get('stem', 'black')))))
        e = q['round']; ring = [(-1, -.55), (-1, .55), (-.62, 1), (0, 1.06), (.62, .96), (1, .5), (1, -.45), (.62, -.9), (0, -1), (-.62, -.98)]; rows = []
        for z, f in ((.062, .02), (.058, .50 + .2 * (1 - e)), (.040, .84), (.008, 1), (-.028, 1.02), (-.036, .97)): rows.append([tuple(c + (s * x * w * f, y * t * f, z)) for x, y in ring])
        doors[k].append(surf('mirror', rows, getattr(m, q['mat']), close=True))
        g = prism('mirror_glass', round_poly([(-w * .90, -t * .84), (w * .90, -t * .78), (w * .90, t * .78), (-w * .90, t * .90)], .014), 'z', -.040, -.036, m.chrome)
        if s < 0: _mx(g)
        g.location = G(tuple(c)); doors[k].append(g)


# ── 輪圈 ──
def wheel(m, rear):
    """輪圈：spokes 組輻條，twin 是一組兩支的開角；lip 深唇、dish 中心內凹"""
    q = {'spokes': S['rim']['spokes'], 'twin': 0, 'w0': .020, 'w1': .016, 'mat': 'rim', 'lip': 'rimlip', 'dish': .22, 'cap': 'gun', 'curve': 0, 'thick': .024, **T.get('wheel', {})}
    w = TW / 2; r1 = S['rim']['radius'] * q.get('scale', 1); r1 = min(r1, R - .055); k = (R - r1)
    side = [(r1 + .004, -w * .80), (r1 + k * .10, -w * .95), (r1 + k * .32, -w * 1.0), (r1 + k * .64, -w * 1.01), (r1 + k * .84, -w * .97), (r1 + k * .95, -w * .90), (R - .0012, -w * .80)]
    g = [] if LOD == 3 else [p for c in (-.50, 0, .50) for p in ((R, (c - .05) * w), (R - .008, (c - .04) * w), (R - .008, (c + .04) * w), (R, (c + .05) * w))]
    lm = getattr(m, q['lip']); sm = getattr(m, q['mat']); face = q.get('face', .72)
    if q.get('knobs'): side = [(r if r < R - .004 else R - .009, h) for r, h in side]; g = []
    out = [lathe('tyre', side + g + [(r, -h) for r, h in reversed(side)], SEG, m.rubber),
           lathe('rim_barrel', [(r1 + .002, -w * .80), (r1 - .008, -w * .78), (r1 - .024, -w * .6), (r1 - .028, 0), (r1 - .024, w * .30), (r1 - .012, w * .42), (r1 - .011, w * .80)], SEG, sm if q.get('solid') else m.dark),
           lathe('rim_lip', [(r1 - .012, w * .40), (r1 - .0105, w * .82), (r1 - .002, w * .875), (r1 + .004, w * .83)], SEG, lm)]
    if q.get('knobs') and LOD < 3:   # 砂石胎：一塊一塊的胎紋
        kb = []; nk = by_lod(44, 36, 24, 24)
        for i in range(nk):
            for c, off, l in ((-.72, .5, .46), (0, 0, .40), (.72, .5, .46)):
                a = 2 * math.pi * (i + off) / nk; o = box('k', (w * l, .016, 2 * math.pi * R / nk * .58), (c * w, 0, 0), m.rubber, r=.0015 if LOD == 0 else 0); o.data.transform(Matrix.Translation(G((0, R - .0082, 0)))); o.data.transform(Matrix.Rotation(a, 4, 'X')); apply_transform(o); kb.append(o)
        out.append(join('tyre_knobs', kb))
    sp = []; st = by_lod(8, 6, 4, 2); n = q['spokes']; hub = q.get('hub', .046); end = r1 - .010
    for i in range(n):
        for e in ((-1, 1) if q['twin'] else (0,)):
            vs = []
            for j in range(st + 1):
                t = j / st; r = hub * .8 + (end - hub * .8) * t; a = 2 * math.pi * i / n + e * q['twin'] * (.25 + .75 * smooth(q.get('fork', .1), 1, t)) + q['curve'] * t * t; hw = q['w0'] + (q['w1'] - q['w0']) * t + q.get('waist', 0) * math.sin(math.pi * t); x0 = w * (face - q['dish'] * (1 - t) ** 1.6 - .02 * t)
                for u, h in ((-1, -q['thick']), (-.86, -.002), (-.5, .003), (.5, .003), (.86, -.002), (1, -q['thick'])): vs.append((x0 + h, math.cos(a) * r - math.sin(a) * u * hw, math.sin(a) * r + math.cos(a) * u * hw))
            sp.append(weighted(shade(recalc(obj('spoke', vs, [(c * 6 + d, c * 6 + (d + 1) % 6, (c + 1) * 6 + (d + 1) % 6, (c + 1) * 6 + d) for c in range(st) for d in range(6)] + [tuple(range(6)), tuple(range(st * 6, st * 6 + 6))], sm)))))
    ch = w * (face - q['dish']); out += [join('rim_spokes', sp), lathe('rim_hub', [(0, ch + .006), (hub * .55, ch + .006), (hub, ch + .001), (hub * 1.12, ch - .018), (hub * 1.12, ch - .05)], max(14, SEG // 2), sm), lathe('center_cap', [(0, ch + .016), (hub * .42, ch + .015), (hub * .52, ch + .010), (hub * .54, ch)], max(12, SEG // 2), getattr(m, q['cap']))]
    if FINE:
        g = []
        nuts = q.get('nuts', 5)
        if nuts == 1: g.append(lathe('n', [(0, ch + .034), (.020, ch + .034), (.026, ch + .028), (.028, ch + .004)], 6, getattr(m, q.get('nut', 'metal'))))
        else:
            for i in range(nuts): a = 2 * math.pi * (i + .5) / nuts; g.append(lathe('n', [(0, ch + .016), (.006, ch + .016), (.008, ch + .010), (.008, ch - .01)], 6, m.metal)); g[-1].location = G((0, math.cos(a) * hub * .78, math.sin(a) * hub * .78))
        for i in range(q.get('rivets', 0)): a = 2 * math.pi * i / q['rivets']; g.append(lathe('n', [(0, w * .44), (.003, w * .44), (.004, w * .40)], 6, m.metal)); g[-1].location = G((0, math.cos(a) * (r1 - .020), math.sin(a) * (r1 - .020)))
        out += [join('rim_bolts', g), ring_text(m, T.get('tyre', 'SHANLU SPORT   ·   TAIWAN MOUNTAIN   ·   '), r1 + k * .5, w * 1.013, k * .24)]
    return out + disc_parts(m, rear, min(.172 if T.get('parts') else .190, r1 - .040))


def base_wheel(m, rear):
    """改裝車：輪胎（遊戲依尺寸重新產生形狀）與碟盤，輪圈另外放"""
    g = wheel(m, rear); ok = lambda n: n.startswith(('tyre', 'brake')) and not n.startswith('tyre_text'); keep = [o for o in g if ok(o.name)]; remove(*[o for o in g if not ok(o.name)]); return keep


from street_cabin import cabin, EYE


def roadster(m, b, loose):
    """敞篷：獨立的前擋、框、收起來的軟篷"""
    y0, y1 = belt_(COWL) + .01, ROOF; z0, z1 = COWL - .02, RF; x0, x1 = S['cabin'][0] - .015, S['cabin'][1] + .035; n, k = by_lod(24, 16, 10, 6), by_lod(8, 6, 4, 3); v = []
    P = lambda u, t: ((x0 + (x1 - x0) * t - .055 * max(0, (t - .72) / .28) ** 3) * u, y0 + (y1 - y0) * t - .010 * (1 - t) * u * u + .010 * t * (1 - u * u), z0 + (z1 - z0) * (t ** .92 if t > 0 else t) + (BOW0 * (1 - t) + BOW1 * t) * (1 - u * u))
    for j in range(k + 1): v += [P(i / n * 2 - 1, j / k) for i in range(n + 1)]
    o = recalc(obj('windshield', v, [(j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i) for j in range(k) for i in range(n)], m.glass)); mod(o, 'SOLIDIFY', thickness=.005, offset=0); bake(o); shade(o); b.parts['windshield'] = o
    path = [P(-1, t) for t in np.linspace(-.10, 1, 23)] + [P(u, 1) for u in np.linspace(-1, 1, 17)[1:-1]] + [P(1, t) for t in np.linspace(1, -.10, 23)]
    loose.append(weighted(shade(sweep('ws_frame', path, round_poly([(-.013, -.011), (.013, -.011), (.013, .011), (-.013, .011)], .006, 3), m.black)))); loose.append(ribbon('ws_base', [P(u, .02) for u in np.linspace(-1, 1, 21)], .02, .014, m.black))
    z = RR - .50; rows = []
    for d, h in ((.07, -.02), (.06, .035), (.02, .065), (-.05, .070), (-.12, .050), (-.15, .0), (-.15, -.03)): rows.append([(u * (.60 - .02 * abs(u) ** 4), belt_(z) + h - .035 * abs(u) ** 4, z + d + .05 * abs(u) ** 3) for u in np.linspace(-1, 1, 15)])
    q = surf('soft_top', rows, m.cloth2, 0); loose.append(q)
    loose += [ribbon('soft_fold', [(u * .56, belt_(z) + .071 - .035 * abs(u) ** 4 - i * .012, z - .015 - i * .045 + .05 * abs(u) ** 3) for u in np.linspace(-1, 1, 21)], .010, .008, m.black, up=(0, 1, 0)) for i in range(3)]


def theme():
    I = S['interior']; c, seat, tr = lin(I['color'], .8), lin(I['seat'], .8), lin(I['trim'], .8)
    st = T.get('stitch', tuple(min(1, q * 1.6 + .02) for q in tr)); rim = lin(T.get('rimcolor', S['rim']['color']))
    mk = lambda n, **k: dict(name=n, **k)
    return dict(neon=T.get('drlcolor', (1, .97, .92)), drl='drl_white', ambient=T.get('ambient', (1, .75, .5)), second=((.012, .012, .013), .45, 0, .4, .1) if ID != 'dirt-hunter' else (lin(CAR['paints'][0]['lower']), .28, .1, 1, .03), plaid=T.get('plaid', (tuple(q * .7 for q in seat), tuple(q * 1.35 for q in seat), tuple(q * .4 for q in seat))), set=dict(
        paint=mk('paint_upper', color=lin(CAR['paints'][0]['upper']), rough=.28, metal=.1, coat=1, coat_rough=.03), black=mk('trim_black', color=(.014, .014, .015), rough=.55), plate=mk('plate_white', color=(.62, .62, .60), rough=.5), chrome=mk('chrome', color=(.75, .76, .78), rough=.08, metal=1), silver=mk('reflector', color=(.70, .71, .73), rough=.14, metal=1),
        rim=mk('rim_paint', color=rim, rough=.30, metal=.75, coat=.6, coat_rough=.08), rimlip=mk('rim_lip', color=T.get('lipcolor', (.62, .63, .65)), rough=.16, metal=1), label=mk('label', color=(.80, .80, .78), rough=.5, emit=(1, .92, .80), power=.55), hot=mk('label_red', color=(.6, .02, .01), rough=.5, emit=(1, .06, .03), power=.6),
        amber=mk('indicator', color=(.55, .16, .01), rough=.25, emit=(1, .35, .02), power=.25), smoke=mk('lamp_smoke', color=(.03, .008, .008), rough=.03, alpha=.35), caliper=mk('caliper', color=T.get('calipercolor', (.10, .10, .11)), rough=.4, metal=.2, coat=.6), stitch=mk('stitch', color=st, rough=.7), strap=mk('strap', color=T.get('strapcolor', (.35, .01, .012)), rough=.8),
        accent2=mk('accent', color=tr, rough=.35, metal=T.get('trimmetal', .3), coat=.5), cloth2=mk('soft_top_cloth', color=(.012, .012, .013), rough=.95), bronze=mk('bronze', color=(.28, .17, .07), rough=.32, metal=.8, coat=.5), white=mk('rim_white', color=(.68, .68, .66), rough=.3, coat=.6), red=mk('badge_red', color=(.55, .012, .012), rough=.3, coat=.8), decal=mk('decal', color=T.get('decalcolor', (.82, .83, .84)), rough=.4), decal2=mk('decal_dark', color=(.014, .015, .017), rough=.4), heat=mk('heat', color=(.20, .15, .12), rough=.35, metal=1), cage=mk('cage', color=T.get('cagecolor', (.55, .55, .53)), rough=.35, coat=.5))), c, seat


def build():
    reset(); th, c, seat = theme(); m = Mats(th); val = lambda q, col: q.node_tree.nodes['Principled BSDF'].inputs['Base Color'].__setattr__('default_value', (*col, 1))
    val(m.leather, tuple(max(.006, q) for q in c)); val(m.plastic, tuple(max(.006, q * .85) for q in c)); val(m.leather2, tuple(max(.008, q) for q in seat)); val(m.suede, tuple(max(.008, q * 1.05) for q in c))
    b = body(m); doors = {'L': [], 'R': []}
    popups(m, b); loose = lights(m, b) + exterior(m, b)
    if not T.get('parts'): mirrors(m, b, doors)
    if OPEN: roadster(m, b, loose)
    W = T.get('wing')
    if W: wing(m, b, W)
    if not OPEN: wiper_pair(m, b, T.get('wipers', [(.50, COWL + .055), (-.06, COWL + .05 + BOW0)]), arm=.25, blade=T.get('blade', .46), back=.26)
    else: wiper_ends(m, b)
    put_calipers(m, SPEC, T.get('calname', ''), min(.150, S['rim']['radius'] - .062)); put_wheels(m, SPEC, lambda r: base_wheel(m, r) if T.get('parts') else wheel(m, r)); say('外觀零件')
    if '--no-cabin' not in ARGV: cabin(sys.modules['__main__'], m, b, doors); say('內裝')
    if T.get('two'): split_lower(m, b, doors)
    loose = with_doors(loose, doors)
    assemble(m, b, loose, doors, HINGE or (feature(SPEC, 'mid', 'x')(D0) - .05, .60, D0 - .02))
    if T.get('parts'): T['parts'].outside(sys.modules['__main__'], m, b, T); pick = {**T['parts'].SHOW, **dict((k, int(v)) for k, v in (q.split('=') for q in opt('--pick', '').split(',') if q))}; T['parts'].show(pick); bpy.context.view_layer.update() if not opt('--shots') else show_rims(pick.get('rim', 1))
    return m, b


def show_rims(n):
    """渲染用：把選中的輪圈複製到四輪"""
    src = bpy.data.objects[f'part_rim_{n}']
    for k in ('FL', 'FR', 'RL', 'RR'):
        for o in src.children: q = o.copy(); q.hide_render = False; bpy.context.scene.collection.objects.link(q); q.parent = bpy.data.objects[f'wheel_{k}']; q.rotation_euler = (0, 0, math.pi) if k[1] == 'R' else (0, 0, 0)


def wiper_ends(m, b):
    for i, (x, z) in enumerate(((.42, COWL + .02), (-.10, COWL + .10))):
        node = empty(f'wiper_{i}', (x, belt_(COWL) + .028, z)); node.rotation_mode = 'XYZ'; node.rotation_euler = (-math.atan2(COWL - RF, ROOF - LOWG), 0, 0)
        for q in (ribbon('wiper_arm', [(-t * .22, .002, .012) for t in np.linspace(0, 1, 5)], .010, .005, m.trim, up=(0, 0, 1)), ribbon('wiper_blade', [(-.02 - t * .36, .004, .006) for t in np.linspace(0, 1, 9)], .009, .009, m.trim, up=(0, 0, 1)), lathe('wiper_cap', [(0, .018), (.010, .017), (.012, .010), (.012, -.03)], 16, m.trim, axis='z')): q.parent = node


def opened():
    for k, s in (('L', 1), ('R', -1)): bpy.data.objects[f'door_{k}_hinge'].rotation_euler = (math.radians(-58), 0, 0) if HINGE else (0, 0, s * math.radians(58))


ex, ey, ez = EYE(sys.modules['__main__'])
VIEWS = {'open': opened, 'zoom': 1.25 if ID.startswith('ai-') else 1, 'fov': .92, 'lift': .06, 'fill': [((0, ROOF - .2, RF - .2), (1, .92, .8), 1.0)], 'cabin': {'cabin': ((ex, ey, ez), (.10, ey - .27, ez + .92), 15), 'cabin_wide': ((-.40, ey + .02, ez - .25), (.12, ey - .45, ez + .8), 17), 'cabin_seat': ((-.05, ey - .02, ez + .60), (.05, ey - .55, ez - .45), 17), 'cabin_detail': ((.12, ey - .10, ez + .26), (-.03, ey - .36, ez + .72), 22)}}
if '--meta' in ARGV:   # 遊戲要的位置：眼睛、左側頭燈（掀燈的光源放在車頭最前面，才不會照亮自己的引擎蓋）
    q = T['lamps'][0]['at'] if T.get('lamps') and not POP else None
    lx, ly, lz = (float(np.mean([p[0] for p in q])), float(np.mean([p[1] for p in q])), F - .14) if q else (POP['x'], belt_(POP['z']) + .06, F + .02)
    print(json.dumps(dict(id=ID, eye=[round(v, 3) for v in (ex, ey, ez)], lamp=[round(v, 3) for v in (lx, ly, lz)], dash=[round(COWL - .37 + T.get('cabz', 0), 2), round(LOWG - .02, 2)], back=round(HE if not OPEN else -.9, 2), front=round(COWL + .22, 2))))
elif __name__ == '__main__': run(build, VIEWS, ID)
