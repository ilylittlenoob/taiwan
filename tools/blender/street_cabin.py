"""一般車款的內裝：retro（80、90 年代的方正儀表台）、modern（流線、懸浮車機）、race（桶椅與防滾籠），依 CarSpec.shape.interior 決定"""
import math
import numpy as np
from car import *


def shift(X):
    """內裝跟著前擋下緣的位置與高度走：(z 位移, y 位移)"""
    return X.COWL - .79 + X.T.get('cabz', 0), X.LOWG - .866


def EYE(X):
    dz, dy = shift(X); x = X.T.get('seatx', min(.36, X.S['cabin'][0] - .385 + X.T.get('seatin', 0)))
    return x, min(1.05 + dy, X.ROOF - (.02 if X.OPEN else .215)), -.28 + dz


def cabin(X, m, b, doors):
    c = Cabin(m, b, doors); add = c.add; T, S = X.T, X.S; I = S['interior']; dz, dy = shift(X); ex, ey, ez = EYE(X); sdy = ey - 1.05
    FL = S['sill'] + .010; style = I['dash']; modern = style != 'retro'; second = m.accent2; WX = S['cabin'][0]
    bz = -.58 + dz          # 椅背最後面
    zf = min(.98 + dz, X.A - X.WELL - .01) if X.A - X.WELL > .80 + dz else .98 + dz
    c.floor(bz - .22, zf, FL, X.HALF - .10, [(ex, .24 + dz, .56), (-ex, .24 + dz, .56)])
    fw = min(c.half(zf, .5, .06), c.half(zf, X.LOWG - .16, .05)); xs = np.linspace(-fw, fw, 17)     # 封到引擎蓋底下，才不會從前擋下緣看到外面
    add(prism('firewall', [(-fw, FL), (fw, FL)] + [(x, b.skin.top(x, zf) - .026) for x in xs[::-1]], 'z', zf, zf + .01, m.trim))
    # ── 儀表台 ──
    P = [(.985, .815), (.82, .838), (.66, .850), (.52, .852), (.475, .844), (.468, .820), (.49, .765), (.52, .70), (.57, .60), (.63, .48)] if not modern else [(.985, .805), (.82, .828), (.64, .842), (.52, .838), (.462, .818), (.450, .790), (.470, .755), (.505, .725), (.520, .64), (.60, .49)]
    P = [(z + dz, y + dy) for z, y in P]; P = [p for p in P if p[0] < zf]; D = c.dash(P, m.leather, wrap=.08)
    if style != 'retro' or I['seats'] != 'cloth': add(*(stitch([drop(D, [(u * WX * .9, 1.2, .52 + dz - .08 * abs(u) ** 2.4) for u in np.linspace(-1, 1, 90)])], m) or [None]))
    # 副駕那一側的飾板與手套箱
    face = lambda x, y, o=0: (lambda h: h[0] if h else None)(drop(D, [(x, y, 0)], d=(0, 0, 1), far=1.2, lift=.002 + o))
    pan = [[q for q in (face(x, y + dy) for x in np.linspace(-.17, -WX + .14, 13)) if q] for y in (.752, .775, .800)]
    if min(map(len, pan)) == 13: add(surf('trim_panel', pan, second if modern else m.black, .003, 1))
    line = [q for q in (face(x, .64 + dy) for x in np.linspace(-.20, -WX + .17, 21)) if q]
    if len(line) > 5: add(ribbon('glovebox', line, .004, .004, m.black))
    # ── 儀表 ──
    ga, gy, gz = math.radians(14), .775 + dy, .425 + dz; w = .20 if not T.get('pano') else .205
    hood = [[(ex + x * w / .20, gy + y, z + dz) for x, y in ((-.20, -.02), (-.195, .055), (-.16, .088), (0, .098), (.16, .088), (.195, .055), (.20, -.02))] for z in (.62, .50, .405, .392)]; add(surf('binnacle', hood, m.leather, .010))
    p = prism('gauge_panel', round_poly([(-.186, -.075), (.186, -.075), (.186, .072), (-.186, .072)], .02), 'z', 0, 1, m.black); p.data.transform(facing().inverted())
    for v in p.data.vertices: v.co.z = 0 if v.co.z > -.5 else -.004
    recalc(p); p.matrix_basis = Matrix.Translation(G((ex, gy + .004, gz + .012))) @ facing(ga); add(shade(p, False))
    rmax = math.ceil((X.CAR['engine']['redline'] + 900) / 1000) * 1000; kw = dict(needle=m.warn, tick=m.label, ring=m.chrome if T.get('chromering') else m.gun)
    SW = T.get('parts')
    center = T.get('center_tach')     # 中間一顆大轉速表
    if SW: SW.gauges(X, m, c, ex, gy, gz, ga, 10000)
    elif T.get('cluster'): c.screen('pano_screen', m.pano, .345, .115, (ex, gy + .006, gz), ga, bezel=.005, frame=m.gun)   # 整塊數位儀表
    elif center:
        c.gauge('needle_rpm', (ex, gy + .004, gz - .004), .066, rmax, 1000, ga, 0, 'x1000 rpm', 1000, X.CAR['engine']['redline'], **kw); c.gauge('needle_speed', (ex + .122, gy + .000, gz), .046, 240, 40, ga, 0, 'km/h', **kw)
        if T.get('pano'): c.screen('pano_screen', m.pano, .084, .084, (ex - .122, gy + .002, gz), ga, bezel=.004, frame=m.gun)
        else: c.gauge('needle_oil', (ex - .122, gy + .000, gz), .046, 160, 40, ga, 0, 'OIL °C', **kw)
    else:
        c.gauge('needle_rpm', (ex - .108, gy + .004, gz), .060, rmax, 1000, ga, 0, 'x1000 rpm', 1000, X.CAR['engine']['redline'], **kw); c.gauge('needle_speed', (ex + .108, gy + .004, gz), .060, 240, 20, ga, 0, 'km/h', **kw)
        if T.get('pano'): c.screen('pano_screen', m.pano, .082, .092, (ex, gy + .008, gz + .002), ga, bezel=.004, frame=m.gun)
        else:
            c.gauge('needle_volt', (ex, gy + .030, gz + .004), .024, 16, 4, ga, 0, 'V', **kw)
            if not X.CAR['engine'].get('turbos') or T.get('no_pods'): c.gauge('needle_oil', (ex, gy - .030, gz + .004), .024, 160, 40, ga, 0, '°C', **kw)
    if X.CAR['engine'].get('turbos') and not T.get('no_pods') and not X.OPEN:   # 三環錶：增壓、油溫
        for i, (nd, u, tp, st) in enumerate((('needle_boost', 'BAR', 2.5, .5), ('needle_oil', 'OIL °C', 160, 40))):
            x = .045 - i * .09; q = lathe('pod', [(0, .045), (.022, .044), (.034, .030), (.037, 0), (.035, -.002)], SEG // 2 + 8, m.leather, axis='z'); q.location = G((x, .885 + dy, .575 + dz)); q.rotation_euler = (math.radians(-10), 0, 0); add(q); c.gauge(nd, (x, .8855 + dy, .572 + dz), .027, tp, st, math.radians(10), math.radians(6), u, 1, None, 2, **kw)
    # ── 中控 ──
    ut, uy = math.radians(16), math.radians(8)
    c.unit((0, .760 + dy, .418 + dz), ut, uy, bezel=.006, frame=m.black, stem=[(0, .75 + dy, .432 + dz), (0, .745 + dy, .48 + dz), (0, .74 + dy, .55 + dz)])
    q = prism('stack', round_poly(rect_(-.135, .555 + dy, .135, .680 + dy), .014), 'z', .478 + dz, .60 + dz, m.black if modern else m.plastic); mod(q, 'BEVEL', width=.004, segments=2, limit_method='ANGLE'); bake(q); add(weighted(shade(q)))
    if modern:
        for i in (-1, 1): c.dial((i * .092, .628 + dy, .476 + dz), .019, .016, 0, name='TEMP', ring=second if style == 'race' else None)
        for i, nm in enumerate(('AUTO', 'A/C', 'MODE', 'FAN')): c.key(nm, (.048 - i * .032, .640 + dy, .476 + dz), .028, .016)
        for i, nm in enumerate(('HAZ', 'SPORT', 'ESC', 'EXH', 'LIFT')): c.key(nm, (.076 - i * .038, .592 + dy, .476 + dz), .032, .018, lit=m.warn if nm == 'HAZ' else None)
    else:
        for i, nm in enumerate(('FAN', 'TEMP', 'MODE')): c.dial((.082 - i * .082, .640 + dy, .476 + dz), .021, .017, 0, name=nm, turn=(i - 1) * .7)
        add(box('cassette', (.18, .034, .008), (0, .585 + dy, .476 + dz), m.knob, r=.002), box('cassette_slot', (.110, .010, .004), (0, .588 + dy, .4715 + dz), m.black, r=.001))
        for i in (-1, 1): c.dial((i * .108, .585 + dy, .476 + dz), .010, .012, 0)
    # 出風口：中央兩個、兩側各一
    for x, y0 in ((WX - .115, .775), (-WX + .115, .775)):
        z0 = face(x, y0 + dy); z0 = z0[2] if z0 else .47 + dz
        if modern:
            q = lathe('vent_ring', [(.030, .010), (.036, .012), (.040, .004), (.040, -.02), (.031, -.02)], 40 if FINE else 18, second if style == 'race' else m.gun, axis='z', closed=True); q.location = G((x, y0 + dy, z0 - .002)); q.data.transform(Matrix.Rotation(math.pi, 4, 'Z')); add(q)
        else: add(box('vent_ring', (.100, .062, .012), (x, y0 + dy, z0), m.black, r=.005))
        for i in range(5): add(ribbon('vent_vane', [(x - (.029 * math.cos((i - 2) * .45) if modern else .042), y0 + dy + (i - 2) * .0105, z0 - .008), (x + (.029 * math.cos((i - 2) * .45) if modern else .042), y0 + dy + (i - 2) * .0105, z0 - .008)], .012, .0018, m.gun, up=(0, 1, 0)))
    # ── 中央鞍座、排檔、手煞車 ──
    wd = lambda z: .092 + .025 * smooth(.2 + dz, .5 + dz, z); y1 = max(.40, FL + .23) + sdy * .6; tp = curve([(bz - .10, y1), (-.30 + dz, y1 + .005), (dz, y1 + .02), (.25 + dz, y1 + .055), (.45 + dz, y1 + .11)])
    c.saddle(wd, tp, bz - .10, .52 + dz, FL, m.leather if modern else m.plastic, stitches=modern)
    zs = np.linspace(-.04 + dz, .34 + dz, 16); v = [(sx * (wd(z) - .022), tp(z) + .0045, z) for z in zs for sx in (-1, 0, 1)]
    p = recalc(obj('console_plate', v, [(i * 3 + j, i * 3 + j + 1, i * 3 + j + 4, i * 3 + j + 3) for i in range(15) for j in (0, 1)], m.carbon if T.get('carboncabin') else m.black)); mod(p, 'SOLIDIFY', thickness=.003, offset=0); mod(p, 'BEVEL', width=.0008, segments=2, limit_method='ANGLE'); bake(p); add(weighted(shade(p)))
    base = (0, tp(.15 + dz) + .006, .15 + dz); DR = X.DRIVER = dict(floor=FL)
    if SW: at, knob = SW.knobs(X, m, c, base, tp); DR['shift'] = dict(kind='manual', pivot=at, knob=knob)
    elif I['shifter'] == 'manual':
        n0 = len(c.out)
        add(surf('shift_boot', [[(base[0] + math.cos(a) * r * (1 + .08 * (i % 2)), base[1] + h, base[2] + math.sin(a) * r * (1 + .08 * (i % 2))) for i, a in enumerate(np.linspace(0, 2 * math.pi, 20, endpoint=False))] for h, r in ((0, .050), (.014, .044), (.028, .030), (.044, .026), (.060, .016), (.068, .011))], m.leather, close=True))
        t = np.array(base) + (0, .115, -.018); add(tube('shifter', [tuple(np.array(base) + (0, .05, -.004)), tuple(t)], .0065, m.metal, n=14)); k = lathe('shift_knob', [(0, .026), (.012, .025), (.021, .018), (.0245, .004), (.022, -.012), (.013, -.024), (.009, -.028)], 40 if FINE else 16, second if T.get('knobaccent') else m.leather if not modern else m.metal, axis='y'); k.location = G(tuple(t + (0, .018, 0))); add(k)
        if FINE: q = text('label', '1 3 5\n2 4 R' if len(X.CAR['gears']) < 6 else 'R 1 3 5\n   2 4 6', .008, m.label if not modern else m.black, .0002); place(q, tuple(t + (0, .0446, .002)), tilt=math.pi / 2); add(q)
        at = tuple(np.array(base) + (0, -.04, 0)); knob = tuple(t + (0, .018, 0)); c.node('shift_lever', at, n0, knob); DR['shift'] = dict(kind='manual', pivot=at, knob=knob)
    else:
        k = surf('shift_lever', [[(x * w_, base[1] + h, base[2] + d + z * l) for x, z in ((-1, -.7), (-1, .7), (-.6, 1), (.6, 1), (1, .7), (1, -.7), (.6, -1), (-.6, -1))] for h, w_, l, d in ((0, .016, .026, 0), (.04, .013, .020, -.004), (.066, .020, .028, -.010), (.092, .022, .032, -.014), (.102, .016, .024, -.014), (.104, .002, .002, -.014))], m.leather, close=True); add(k)
        for i, s0 in enumerate('PRND'): c.text(s0, .011, (.050, tp(.20 + dz - i * .026) + .0068, .20 + dz - i * .026), m.label if s0 != 'D' else m.warn, math.pi / 2 - .1)
        c.key('START', (-.045, tp(.26 + dz) + .009, .26 + dz), .034, .028, math.pi / 2 - .14, lit=m.hot, size=.008); c.dial((.040, tp(.27 + dz) + .006, .27 + dz), .020, .016, math.pi / 2 - .12, 0, '', cap=second)
    hb = -.055 if not modern else .058
    n0 = len(c.out)
    if not T.get('no_handbrake'):       # 軸在後面、按鈕朝前，拉起時前端抬高
        hy, at = tp(-.12 + dz), (hb, tp(-.12 + dz) - .012, -.165 + dz)
        add(tube('handbrake', [at, (hb, hy + .040, -.085 + dz)], .009, m.gun, n=14), tube('handbrake_grip', [(hb, hy + .038, -.089 + dz), (hb, hy + .082, .030 + dz)], .0145, m.leather, n=18), tube('handbrake_tip', [(hb, hy + .082, .030 + dz), (hb, hy + .0855, .040 + dz)], .008, m.metal, n=12))
        gr = (hb, hy + .061, -.027 + dz); c.node('handbrake_lever', at, n0, gr); DR['handbrake'] = dict(pivot=at, grip=gr, tip=(hb, hy + .082, .030 + dz), r=.0145)
    q = lathe('cup', [(.030, -.045), (.033, 0), (.037, .003), (.040, 0)], 32 if FINE else 14, m.gun, axis='y'); q.location = G((-.03 if hb > 0 else .030, tp(-.11 + dz) + .006, -.115 + dz)); add(q)
    # ── 座椅 ──
    kind = I['seats']; W = dict(bucket=dict(pad=m.leather2, cell=m.suede, shell=m.carbon, harness=m.strap, bolster=1.0, cells='blocks'), sport=dict(pad=m.leather2, cell=m.leather2, shell=m.plastic, bolster=.85, headrest=True, thick=.026, cells='bars'), cloth=dict(pad=m.leather2, cell=m.cloth, shell=m.plastic, bolster=.6, headrest=True, thick=.028, cells='plain'))[kind]
    if SW: SW.seats(X, m, c, ex, sdy, dz, FL)
    for x in () if SW else (-ex, ex):
        n0 = len(c.out); c.seat(x, (sdy, -.06 + dz), thread=m.stitch, k=T.get('seatk', .97), **W)
    if not SW: c.node('seat_driver', (ex, FL, dz), n0)      # 駕駛座：依角色的身高前後移動
    k = T.get('seatk', .97); DR['hip'] = (ex, .300 * k + sdy + .098, -.235 * k - .06 + dz); DR['recline'] = 20
    # ── 方向盤 ──
    sp = {'three': 3, 'four': 4}.get(I['wheel'], 3); at = (ex, .655 + dy, .255 + dz)
    if SW: SW.steers(X, m, c, at)
    else: c.wheel(at, 21, T.get('wheelr', .176), .0145 if not modern else .0165, flat=.12 if modern and sp == 3 and T.get('flat', True) else 0, spokes=sp, mats=(m.suede if style == 'race' else m.leather, m.gun if modern else m.black), hub=.050 if modern else .062, hub_mat=m.leather if not modern else m.plastic, name=T.get('hubname', ''), marker=second if style == 'race' or T.get('marker') else None, paddles=m.gun if I['shifter'] != 'manual' else None, keys=(('VOL', .075, .004, None), ('SET', -.075, .004, None)) if modern else ())
    DR['wheel'] = dict(at=at, lean=21, r=T.get('wheelr', .176), tube=.0145 if not modern else .0165)
    for s in (1, -1): add(tube('stalk', [(ex + s * .03, at[1] - .006, at[2] + .055), (ex + s * .12, at[1] + .010, at[2] + .040), (ex + s * .165, at[1] + .014, at[2] + .036)], .0062, m.black, n=12, scale=lambda t: .8 + .5 * t))
    # ── 門板、踏板 ──
    ya = min(.58 + dy * .6, X.LOWG - .27); lo = min(X.DOOR, key=lambda q: q[0])[0]
    win = X.WINDOW or [(X.D0 - .10, X.BELT_Y(X.D0 - .10) - .012), (X.D0 - .10, 1.5), (X.D1 - .10, 1.5), (X.D1 - .10, X.BELT_Y(X.D1) - .012)]
    c.door_cards(X.DOOR, win, (.38, 1.2), (X.D1 + .10, X.D0 - .24, ya), mat=m.leather, second=m.leather2 if kind != 'bucket' else m.suede, strip=m.ambient if modern and T.get('strip', True) else None, blade=second if modern else None)
    if X.OPEN:   # 敞篷：門板上緣不可翻進車室
        for D in doors.values():
            for o in D:
                if not o.name.startswith('door_'): continue
                bm = bmesh.new(); bm.from_mesh(o.data); bx = feature(X.SPEC, 'belt', 'x')
                bad = [f for f in bm.faces if (lambda q: abs(q[0]) < bx(q[2]) - .055 and q[1] > .62)(UNG(f.calc_center_median())) or any((lambda q: abs(q[0]) < bx(q[2]) - .16)(UNG(v.co)) for v in f.verts)]
                bmesh.ops.delete(bm, geom=bad, context='FACES'); bm.to_mesh(o.data); bm.free()
    man = I['shifter'] == 'manual'; fr = (ex + .20, FL + .115, min(.66 + dz, zf - .14) + .02); n0 = len(c.out)
    add(box('footrest', (.075, .20, .012), fr, m.black, r=.004, rot=(.62, 0, 0)), *[box('footrest_rib', (.060, .005, .005), (fr[0], fr[1] - .07 + i * .035, fr[2] - .008 + (.07 - i * .035) * .70), m.trim, r=.001) for i in range(5)] if FINE else ())
    DR['footrest'] = fr
    pz = min(.66 + dz, zf - .14)
    c.pedals([(ex + .10, .052, FL + .125), (ex, .055, FL + .125), (ex - .10, .055, FL + .12)] if man else [(ex + .02, .10, FL + .125), (ex - .10, .055, FL + .12)], pz, m.metal if modern else m.gun)
    DR['pedals'] = {k: v for k, v in zip(('clutch', 'brake', 'throttle')[0 if man else 1:], [(ex + .10, FL + .125, pz), (ex, FL + .125, pz), (ex - .10, FL + .12, pz)] if man else [(ex + .02, FL + .125, pz), (ex - .10, FL + .12, pz)])}
    # ── 後座或行李空間 ──
    tpy = min(X.belt_(max(X.HE, bz - .62)) + .03, (9 if X.OPEN else X.roof_(max(X.HE, bz - .60)) - .13)); hx = lambda z, y, d=.075: min(c.half(z, y, d), WX - .045)
    if X.OPEN: c.wall(bz - .035, FL, X.belt_(bz) - .03, m.suede, d=.07, lean=.01)
    elif T.get('rear', 'bench') == 'bench':
        rows = [[(u * min(.60, hx(z, y, .07)), y, z) for u in np.linspace(-1, 1, 13)] for y, z in ((.28, bz - .06), (.42, bz - .06), (.465, bz - .11), (.445, bz - .34), (.49, bz - .42), (.68, bz - .49), (tpy - .02, bz - .565), (tpy, bz - .59), (tpy - .02, bz - .62), (.45, bz - .60))]
        q = add(surf('rear_seat', rows, m.leather2)); add(*(stitch([drop(q, [(x, 1.3, z) for z in np.linspace(bz - .13, bz - .33, 30)]) for x in (-.33, -.10, .10, .33)], m) or [None]))
        if kind == 'cloth' or T.get('rearcell'):
            for s in (1, -1): add(surf('seat_cell', [[(s * (min(.47, hx(z, y - .06, .10)) - .16 + x * .16), y + e, z) for x, e in zip((-1, -.92, 0, .92, 1), (-.006, .010, .013, .010, -.006))] for y, z in ((.462, bz - .14), (.462, bz - .16), (.448, bz - .30), (.452, bz - .32))], W['cell'], 0, 1))
        back = bz - .60
    else:
        c.wall(bz - .05, FL, tpy - .03, m.suede, d=.07, lean=.10); back = bz - .10
    if not X.OPEN:
        z1 = X.HE + .06; f = lambda z: tpy - .03 + (min(tpy - .03, X.belt_(X.HE) - .035) - tpy + .03) * (back - z) / max(.05, back - z1)
        if back - z1 > .06: add(surf('parcel', [[(u * hx(z, f(z), .085), f(z), z) for u in np.linspace(-1, 1, 11)] for z in np.linspace(back + .015, z1, 6)], m.suede, .006, 1))
    # ── 車頂零件 ──
    if not X.OPEN:
        zz = X.RF - .10; y = b.skin.top(0, zz) - .035; add(box('dome', (.10, .014, .06), (0, y, zz - .06), m.plastic, r=.005), box('dome_lamp', (.06, .005, .032), (0, y - .008, zz - .06), m.ambient, r=.002)); yy = y
        for s in (1, -1): add(box('visor', (.34, .010, .125), (s * ex * .94, b.skin.top(s * ex, X.RF - .06) - .048, X.RF - .075), m.plastic, r=.005, rot=(.18, 0, 0)))
        mz = X.RF + .02
    else: yy, mz = X.ROOF - .02, X.RF + .03
    add(box('mirror_inner', (.20, .050, .016), (0, yy - .055, mz), m.black, r=.008, seg=4), box('mirror_inner_glass', (.188, .040, .002), (0, yy - .055, mz - .0095), m.chrome, r=.001), tube('mirror_inner_stem', [(0, yy - .008, mz + .025), (0, yy - .045, mz + .010)], .005, m.black, n=10))
    if SW: SW.cages(X, m, b, c, bz, cage)
    elif I.get('cage'): cage(X, m, b, c, bz)
    if T.get('cabinextra'): T['cabinextra'](X, m, b, c)
    if X.OPEN: DR['roof'] = 2.0
    c.mounts(**DR)
    c.done()


rect_ = lambda x0, y0, x1, y1: [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def cage(X, m, b, c, bz):
    """防滾籠：主環、斜撐、門邊防撞桿，收在車身曲面裡 5 公分"""
    S = b.skin; z = bz - .10
    def tuck(p, d=.055):
        x, y, q = p; s = 1 if x >= 0 else -1; h = S.cast((x, 3, q), (0, -1, 0))
        if h: y = min(y, h[0][1] - d)
        h = S.cast((3 * s, y, q), (-s, 0, 0)); return (s * min(abs(x), abs(h[0][0]) - d), y, q) if h else (x, y, q)
    ct = lambda p, r=.019: c.add(tube('roll_cage', bez([tuck(q) for q in p], 6), r, m.cage, n=by_lod(20, 14, 9, 7)))
    w = min(c.half(z, .5, .07), .66); t = X.roof_(z) - .06; b0 = X.S['sill'] + .02
    ct([(w, b0, z), (w, .55, z), (w - .04, .86, z), (.52, t - .06, z), (.40, t, z), (-.40, t, z), (-.52, t - .06, z), (-w + .04, .86, z), (-w, .55, z), (-w, b0, z)])
    ct([(w - .06, .30, z), (0, .70, z), (-.44, t - .05, z)], .016)
    for s in (1, -1): ct([(s * .46, t - .02, z - .01), (s * .50, t - .16, z - .22), (s * .50, X.belt_(z - .45) - .08, z - .45)], .016)
