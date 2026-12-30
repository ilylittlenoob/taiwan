"""
赤雷 Akarai：原創的街頭改裝轎跑，前置渦輪、後驅。暗紅金屬漆、引擎蓋開口露出渦輪與管線、鉚釘寬體、底盤紅光。
用法同 yoruha.py：python tools/blender/akarai.py [--lod 0..3] [--out 檔.glb] [--blend 檔] [--shots 資料夾 --views a,b --draft --open]
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from car import *

RED = (1, .03, .05); PINK = (1, .05, .42)
SPEC = dict(
    axle=1.32, r=.345, tx=.86, tw=.29, half=.93, low=.15, arrow=(.20, .10), end=.8,
    z=[2.24, 2.17, 2.02, 1.76, 1.54, 1.32, 1.12, .9, .66, .36, .06, -.26, -.6, -.92, -1.2, -1.42, -1.68, -1.94, -2.12, -2.2, -2.26],
    lines={
        'center': [(2.24, 0, .635), (1.9, 0, .735), (1.4, 0, .81), (1.0, 0, .86), (.76, 0, .895), (.40, 0, 1.07), (.04, 0, 1.225), (-.3, 0, 1.268), (-.7, 0, 1.24), (-1.1, 0, 1.14), (-1.55, 0, .995), (-1.85, 0, .945), (-2.1, 0, .965), (-2.26, 0, 1.0)],
        'inner': [(2.24, .24, .634), (1.4, .28, .808), (.76, .37, .888), (.40, .35, 1.06), (.04, .31, 1.215), (-.3, .29, 1.258), (-.7, .28, 1.23), (-1.1, .26, 1.13), (-1.55, .26, .985), (-1.9, .27, .94), (-2.26, .27, .995)],
        'rail': [(2.24, .46, .63), (1.9, .53, .725), (1.4, .60, .80), (1.0, .67, .85), (.80, .70, .868), (.40, .655, 1.015), (.04, .59, 1.165), (-.3, .555, 1.205), (-.7, .54, 1.175), (-1.1, .51, 1.08), (-1.55, .50, .955), (-1.9, .52, .925), (-2.26, .54, .985)],
        'belt': [(2.24, .60, .625), (1.9, .64, .735), (1.32, .70, .835), (1.0, .745, .845), (.80, .785, .848), (.4, .805, .862), (-.3, .80, .885), (-.9, .77, .91), (-1.3, .68, .93), (-1.8, .64, .92), (-2.26, .66, .97)],
        'crest': [(2.24, .72, .615), (1.9, .80, .745), (1.5, .845, .83), (1.2, .86, .84), (.8, .865, .82), (.3, .87, .825), (-.3, .872, .84), (-.8, .885, .88), (-1.3, .895, .94), (-1.7, .875, .93), (-2.26, .80, .945)],
        'shoulder': [(2.24, .81, .58), (1.9, .915, .655), (1.55, .97, .70), (1.32, .98, .705), (1.05, .955, .685), (.7, .91, .665), (.2, .905, .67), (-.4, .915, .69), (-.85, .955, .72), (-1.32, .995, .755), (-1.7, .98, .765), (-2.26, .89, .80)],
        'mid': [(2.24, .83, .45), (1.7, .95, .48), (1.32, .98, .48), (.95, .92, .46), (.4, .875, .45), (-.3, .88, .455), (-.8, .935, .47), (-1.32, .998, .50), (-1.75, .97, .54), (-2.26, .885, .58)],
        'low': [(2.24, .82, .30), (1.32, .97, .30), (.9, .94, .27), (-.5, .94, .265), (-1.32, .985, .30), (-1.8, .945, .34), (-2.26, .86, .40)],
        'rocker': [(2.24, .76, .20), (1.32, .945, .16), (.6, .925, .145), (-.6, .925, .145), (-1.32, .95, .17), (-1.8, .885, .23), (-2.26, .79, .31)],
        'under': [(2.24, .4, .185), (1.32, .5, .14), (-1.3, .5, .14), (-1.8, .45, .21), (-2.26, .4, .30)],
        'keel': [(2.24, 0, .18), (1.32, 0, .14), (-1.3, 0, .14), (-1.8, 0, .21), (-2.26, 0, .30)],
    },
    chin={'mid': .015, 'low': .03, 'rocker': .06, 'under': .07, 'keel': .07}, cut={'shoulder': .03, 'mid': .07, 'low': .10, 'rocker': .16, 'under': .18, 'keel': .18},
    crease={'crest': .5, 'shoulder': .75, 'mid': .1, 'low': .5, 'rocker': .8, 'rail': .5, 'belt': .35})
A, R, TX, TW = SPEC['axle'], SPEC['r'], SPEC['tx'], SPEC['tw']
RAIL_Y, RAIL_X, BELT_Y = feature(SPEC, 'rail'), feature(SPEC, 'rail', 'x'), feature(SPEC, 'belt')

DOOR = tidy(round_poly(along(RAIL_Y, .70, -.52, 20, -.004) + [(-.66, 1.06), (-.72, .84), (-.62, .44), (-.55, .205), (.62, .205), (.74, .38), (.84, .64), (.815, .80)], [0] * 21 + [.03, .06, .05, .04, .05, .05, .05, .03], 5))
WINDOW = tidy(round_poly(along(RAIL_Y, .60, -.48, 16, -.032) + [(-.60, 1.06), (-.63, .935)] + along(BELT_Y, -.56, .66, 12, .026), [0] * 17 + [.03, .03] + [0] * 13, 4))
QUARTER = round_poly([(-.735, 1.115), (-1.02, 1.045), (-.96, .965), (-.735, .955)], .025)
WIND = windshield(RAIL_X, .79, .06, .17, .02)
BACK = round_poly([(-.44, -.72), (.44, -.72), (.40, -1.50), (-.40, -1.50)], .05)
HOOD = round_poly([(-.56, 1.02), (0, 1.10), (.56, 1.02), (.60, 1.32), (.55, 1.75), (.44, 2.04), (-.44, 2.04), (-.55, 1.75), (-.60, 1.32)], [.04, .5, .04, .3, .3, .05, .05, .3, .3], 6)
BAY = round_poly([(-.50, 1.20), (-.06, 1.22), (-.03, 1.66), (-.12, 1.82), (-.43, 1.74)], .035)      # 引擎蓋開口：露出渦輪（副駕側）
VENT = round_poly([(.16, 1.30), (.44, 1.27), (.42, 1.44), (.17, 1.47)], .02)
LAMP = round_poly([(.43, .535), (.74, .51), (.80, .565), (.77, .605), (.44, .598)], [.012, .02, .02, .015, .012], 5)
MOUTH = round_poly([(-.47, .245), (.47, .245), (.40, .475), (-.40, .475)], .03)
CHEEK = round_poly([(.55, .25), (.76, .27), (.80, .43), (.60, .455)], .022)
TAIL = round_poly([(-.80, .775), (.80, .775), (.79, .865), (.30, .84), (-.30, .84), (-.79, .865)], [.02, .02, .02, .06, .06, .02])
SIDE_VENT = round_poly([(-.80, .34), (-.835, .60), (-.76, .635), (-.68, .56), (-.70, .40)], .022)


def body(m):
    b = Shell(m, SPEC)
    b.glass(tops=[('windshield', WIND, (.7, 1.5)), ('rear_glass', BACK, (.8, 1.5))], sides=[('door_glass', WINDOW, (.4, 1.2)), ('quarter_glass', QUARTER, (.35, 1.2))])
    b.hole(LAMP, 'z', (1.6, 2.6), True); b.hole(CHEEK, 'z', (1.75, 2.6), True); b.hole(MOUTH, 'z', (1.75, 2.6)); b.hole(TAIL, 'z', (-2.6, -1.9))
    b.hole(SIDE_VENT, 'x', (.75, 1.2), True)
    b.hole(BAY, 'y', (.35, 1.2)); b.hole(VENT, 'y', (.5, 1.2))
    DIFF = [(-.70, .30), (-.60, .40), (.60, .40), (.70, .30), (.70, .0), (-.70, .0)]
    for t in (b.shell, b.liner): boolean(t, prism('c', DIFF, 'z', -2.6, -1.80))
    b.doors(DOOR, (.42, 1.3)); b.take('hood', HOOD, 'y', (.5, 1.2))
    b.take('rear_deck', round_poly([(-.56, -1.60), (.56, -1.60), (.58, -2.10), (-.58, -2.10)], .04), 'y', (.8, 1.2))
    b.seams([[(1.72, .60), (1.86, .56), (2.04, .52), (2.4, .50)], [(-1.72, .62), (-1.92, .66), (-2.12, .73), (-2.5, .74)], [(-.70, 1.10), (-.86, 1.10), (-1.05, 1.08), (-1.2, 1.3)]], (.5, 1.3))
    cap = [(-1.28 + math.cos(a) * .062, .845 + math.sin(a) * .045) for a in np.linspace(0, 2 * math.pi, 28, endpoint=False)]
    b.take('fuel_door', cap, 'x', (.7, 1.2)); b.finish()
    return b


def lights(m, b):
    out = []; add = out.append
    for s in (1, -1):
        f = (lambda p: p) if s > 0 else flip
        add(duct(b, 'lamp_duct', f(LAMP), 'z', .09, m.trim)); add(b.panel('lamp_back', offset_poly(f(LAMP), .004), 'z', m.gloss, out=-.065, t=.003))
        for x in (.545, .655):   # 雙圓形投射燈
            h = b.skin.cast((s * x, .555, 4), (0, 0, -1))[0]
            for o in (lathe('lamp_bezel', [(.024, .004), (.029, .007), (.032, 0), (.032, -.05), (.024, -.05)], max(12, SEG // 2), m.gun, axis='z', closed=True), lathe('headlight', [(0, .008), (.010, .006), (.018, .002), (.024, -.004)], max(12, SEG // 2), m.lens, axis='z'),
                      lathe('lamp_halo', [(.0335, .003), (.0365, .005), (.0365, 0), (.0335, 0)], max(12, SEG // 2), m.drl, axis='z', closed=True)): o.location = G((s * x, .555, h[2] - .045)); add(o)
        add(ribbon('drl', b.front_path([(s * x, y) for x, y in ((.45, .588), (.60, .591), (.70, .594), (.765, .590), (.785, .57))], out=-.010), .005, .006, m.drl))
        add(ribbon('indicator', b.front_path([(s * x, y) for x, y in ((.70, .525), (.74, .522), (.775, .548))], out=-.016), .006, .006, m.amber))
        add(b.panel('lamp_cover', offset_poly(f(LAMP), -.0022), 'z', m.lampglass, out=-.0015, t=.003))
        out += [duct(b, 'cheek_duct', f(CHEEK), 'z', .13, m.trim), honeycomb(b, 'cheek_mesh', f(CHEEK), .0085, .05, m.grille), b.panel('cheek_back', offset_poly(f(CHEEK), .002), 'z', m.liner, out=-.12, t=.003)]
        # 尾燈：每側三道斜的燈刀
        for i in range(3):
            x = .44 + i * .115
            add(ribbon('tail', b.front_path([(s * (x + q * .085), .798 + q * .034) for q in np.linspace(0, 1, 8)], out=-.020, back=True), .012, .010, m.tail))
        add(ribbon('indicator', b.front_path([(s * x, .790) for x in np.linspace(.62, .765, 9)], out=-.024, back=True), .005, .006, m.amber))
        add(ribbon('reverse', b.front_path([(s * x, .795) for x in np.linspace(.26, .36, 6)], out=-.024, back=True), .007, .006, m.reverse))
    add(ribbon('tail_line', b.front_path([(x, .826 + .010 * smooth(.3, .7, abs(x))) for x in np.linspace(-.74, .74, 71)], out=-.022, back=True), .0045, .008, m.tail))
    out += [duct(b, 'tail_duct', TAIL, 'z', .05, m.trim, s=-1), b.panel('tail_back', offset_poly(TAIL, .004), 'z', m.gloss, out=-.036, t=.003, s=-1)]
    out += [rear_text(m, b, 'A K A R A I', .034, .800, m.metal, -.020), *number_plate(m, b, 'AKR·2087', .60)]
    # 進氣口：中冷器在裡面
    out += [duct(b, 'mouth_duct', MOUTH, 'z', .16, m.trim)]
    z = 2.02
    for i in range(by_lod(26, 14, 8, 6)):
        y = .262 + i * (.20 / by_lod(26, 14, 8, 6)); add(ribbon('intercooler', [(x, y, z) for x in (-.42, 0, .42)], .03, .0035, m.metal, up=(0, 1, 0)))
    add(box('intercooler_core', (.86, .22, .02), (0, .36, z - .03), m.trim, r=.004))
    for s in (1, -1): add(box('intercooler_tank', (.05, .22, .07), (s * .445, .36, z - .01), m.metal, r=.014, seg=4))
    add(front_text(m, b, 'AKARAI', .042, .30, m.label, -.205, x=0)) if FINE else None
    return [o for o in out if o]


def engine(m, b):
    """引擎蓋開口：渦輪、排氣歧管、進氣管、洩壓閥"""
    out = []; add = out.append; S = b.skin; c = np.array((-.27, .720, 1.50))
    # 開口的翻邊與艙底
    rim = [b.skin.cast((x, 3, z), (0, -1, 0)) for x, z in dense(BAY, .02)]
    add(shade(sweep('bay_rim', [tuple(np.array(h[0]) + np.array(h[1]) * .002) for h in rim if h], circle(.0055, 8), m.gloss, closed=True, up=(0, 1, 0))))
    add(box('bay_floor', (.56, .02, .72), (-.265, .48, 1.50), m.liner, r=.004))
    p = offset_poly(BAY, .010); n = len(p); v = [(x, S.top(x, z) - .012, z) for x, z in p] + [(x, .49, z) for x, z in p]
    w = recalc(obj('bay_wall', v, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], m.liner)); mod(w, 'SOLIDIFY', thickness=.003, offset=0); bake(w); add(shade(w))
    # 渦輪：蝸殼是半徑漸增的螺旋管
    def volute(name, at, r0, r1, a0, mat, flip_=1):
        P, n, q = [], by_lod(40, 26, 16, 10), by_lod(18, 14, 10, 7)
        for i in range(n + 1):
            t = i / n; a = a0 + flip_ * 2 * math.pi * t * 1.02; P.append((at[0], at[1] + math.cos(a) * (r0 + .014 * t), at[2] + math.sin(a) * (r0 + .014 * t)))
        d = np.array(P[-1]) - np.array(P[-2]); d /= np.linalg.norm(d); P += [tuple(np.array(P[-1]) + d * k) for k in (.03, .06, .09)]
        return tube(name, P, r1, mat, n=q, up=(1, 0, 0), scale=lambda t: .42 + .58 * min(1, t * 1.15)), P[-1], d
    comp, ce, cd = volute('turbo_comp', c + (.055, 0, 0), .058, .034, math.radians(200), m.metal); turb, te, td = volute('turbo_hot', c + (-.060, 0, 0), .054, .032, math.radians(20), m.heat, -1); out += [comp, turb]
    add(lathe('turbo_body', [(0, -.10), (.058, -.10), (.064, -.09), (.062, -.045), (.040, -.03), (.036, 0), (.040, .025), (.066, .04), (.068, .085), (.052, .095), (.050, .135), (.044, .135), (.043, .10), (0, .085)], SEG, m.gun)); out[-1].location = G(tuple(c))
    # 壓縮葉輪
    bl = []
    for i in range(by_lod(12, 8, 6, 0)):
        a = 2 * math.pi * i / 12 if LOD == 0 else 2 * math.pi * i / by_lod(12, 8, 6, 1); vs = []
        for t in (0, .5, 1):
            for h in (0, 1): r, q = .010 + .030 * t, a + .5 * h; vs.append((.092 + .020 * h, math.cos(q) * r, math.sin(q) * r))
        o = obj('impeller', vs, [(0, 1, 3, 2), (2, 3, 5, 4)], m.metal); mod(o, 'SOLIDIFY', thickness=.0012, offset=0); bake(o); o.location = G(tuple(c)); bl.append(o)
    if bl: add(join('impeller', bl))
    add(lathe('impeller_nut', [(0, .124), (.006, .122), (.008, .112), (.012, .09)], 12, m.brass)); out[-1].location = G(tuple(c))
    # 管線：進氣、中冷、歧管、廢氣旁通、機油與水管
    pipe = lambda n, p, r, mat, k=16: add(tube(n, bez(p, by_lod(10, 7, 4, 3)), r, mat, n=by_lod(k, 12, 8, 6)))
    clamp_ = lambda at, d, r: add(tube('clamp', [tuple(np.array(at) - np.array(d) * .006), tuple(np.array(at) + np.array(d) * .006)], r * 1.10, m.metal, n=20)) if FINE else None
    pipe('intake_pipe', [tuple(c + (.125, 0, 0)), tuple(c + (.165, .000, .03)), (-.095, .690, 1.64), (-.11, .62, 1.80)], .043, m.second2, 20)
    e = np.array(ce); pipe('charge_pipe', [tuple(e), tuple(e + cd * .06), (-.255, .655, 1.71), (-.26, .56, 1.82)], .034, m.metal, 20); clamp_(e + cd * .015, cd, .034)
    q = np.array(te); pipe('downpipe', [tuple(q), tuple(q + td * .05), (-.36, .64, 1.33), (-.36, .52, 1.22)], .034, m.heat, 20)
    for i in range(4): pipe('header', [(-.415 + .002 * i, .52, 1.30 + i * .085), (-.40, .57 + .012 * i, 1.33 + i * .07), (-.36, .60, 1.40 + i * .045), tuple(c + (-.055, -.055, -.02 + i * .012))], .015, m.heat, 12)
    out += wire('oil_line', [tuple(c + (0, .038, 0)), tuple(c + (.015, .085, -.05)), (-.20, .70, 1.36), (-.13, .58, 1.28)], .0065, m.braid, m.blue) + wire('water_line', [tuple(c + (0, .02, .035)), tuple(c + (-.01, .05, .11)), (-.31, .62, 1.70), (-.36, .52, 1.74)], .0075, m.second2, m.metal)
    add(lathe('wastegate', [(0, .05), (.026, .048), (.034, .036), (.036, .012), (.028, .004), (.018, -.02), (.018, -.05)], 32, m.second2, axis='y')); out[-1].location = G((-.415, .700, 1.36)); add(tube('wastegate_rod', [(-.415, .70, 1.38), (-.345, .70, 1.46)], .0035, m.metal, n=8))
    if FINE: t = text('label', '2.2 BAR', .012, m.label, .0003); place(t, (-.415, .7505, 1.36), tilt=math.pi / 2); add(t)
    # 左側散熱孔
    add(b.panel('vent_back', offset_poly(VENT, .002), 'y', m.liner, out=-.05, t=.003))
    for i in range(5):
        z = 1.305 + i * .034; add(weighted(shade(sweep('hood_louver', [(x, S.top(x, z) - .010, z) for x in np.linspace(.165, .435, 7)], [(-.017, .010), (.017, -.008), (.019, -.013), (-.015, .006)], m.gloss))))
    return [o for o in out if o]


def aero(m, b):
    out = []; add = out.append
    # 鉚釘寬體：四個輪拱
    for s in (1, -1):
        for z in (A, -A):
            add(b.arch('overfender', z, s, R + .052, R + .118, m.second, out=.016, a0=-14 if z > 0 else -8, a1=188 if z > 0 else 194))
            out += b.bolts([(z + math.cos(a) * (R + .098), R + math.sin(a) * (R + .098)) for a in np.radians(np.linspace(8, 172, 9))], s, .0065, .004, out=.016)
    def sheet(name, xs, front, back, y, t, mat, lift=lambda x: 0):
        n = len(xs); v = [(x, y + lift(x), (front(x) if e == 0 else back(x))) for e in (0, 1) for x in xs]
        o = recalc(obj(name, v, [(i, i + 1, n + i + 1, n + i) for i in range(n - 1)], mat)); mod(o, 'SOLIDIFY', thickness=t, offset=0); mod(o, 'BEVEL', width=t * .35, segments=2, limit_method='ANGLE'); bake(o); return weighted(shade(o))
    add(sheet('splitter', np.linspace(-.84, .84, 41), lambda x: 2.27 - .20 * (x / .93) ** 2, lambda x: 1.80, .152, .012, m.carbon, lambda x: .07 * smooth(.70, .84, abs(x))))
    for x in (-.62, -.22, .22, .62): add(tube('splitter_rod', [(x, .158, 2.17 - .2 * x * x), (x * .98, .235, 2.09 - .2 * x * x)], .004, m.metal, n=8))
    for s in (1, -1):
        add(weighted(shade(sweep('side_skirt', [(s * .945, .130 + .07 * smooth(-.70, -.92, z), z) for z in np.linspace(.90, -.92, 25)], [(-.06, -.005), (-.06, .007), (.022, .007), (.030, .001), (.022, -.005)], m.carbon))))
        # 底盤紅光：側裙下的燈條
        add(ribbon('underglow', [(s * .90, .122, z) for z in np.linspace(.86, -.86, 13)], .014, .006, m.drl))
        for i in range(2):  # 前保險桿風刀
            y0 = .33 + i * .09; add(ribbon('canard', bez([tuple(p) for p in b.front_path([(s * .775, y0), (s * .81, y0 + .010), (s * .85, y0 + .032)], out=.018)], 6), .055, .004, m.carbon, up=(0, 1, .25)))
    add(ribbon('underglow', [(x, .135, 2.0) for x in np.linspace(-.6, .6, 9)], .014, .006, m.drl)); add(ribbon('underglow', [(x, .19, -1.76) for x in np.linspace(-.55, .55, 9)], .014, .006, m.drl))
    # 後擴散器
    zs, xs = np.linspace(-1.70, -2.16, 14), np.linspace(-.66, .66, 21); w = len(xs); v = [(x, .145 + .235 * ((-1.70 - z) / .46) ** 1.35, z) for z in zs for x in xs]
    o = recalc(obj('diffuser', v, [(j * w + i, j * w + i + 1, (j + 1) * w + i + 1, (j + 1) * w + i) for j in range(len(zs) - 1) for i in range(w - 1)], m.carbon)); mod(o, 'SOLIDIFY', thickness=.008, offset=0); bake(o); add(weighted(shade(o)))
    add(prism('diffuser_wall', [(-.68, .15), (.68, .15), (.68, .41), (-.68, .41)], 'z', -1.81, -1.82, m.liner))
    for x in (-.52, -.36, -.12, .12, .36, .52):
        f = prism('diffuser_fin', round_poly([(-1.74, .145), (-1.78, .125), (-2.14, .20), (-2.18, .32), (-2.12, .36), (-1.98, .28)], .015), 'x', x - .003, x + .003, m.carbon); mod(f, 'BEVEL', width=.0012, segments=2, limit_method='ANGLE'); bake(f); add(weighted(shade(f)))
    # 排氣：兩支斜切大口徑尾管；節點 exhaust 是噴火的位置
    for i, s in enumerate((1, -1)):
        x, y, z = s * .24, .335, -2.245
        t = lathe('tailpipe', [(.048, .0), (.055, -.004), (.057, .01), (.057, .30), (.050, .30), (.049, .02)], SEG, m.heat, axis='z', closed=True)
        for vx in t.data.vertices:
            q = UNG(vx.co)
            if q[2] < .02: vx.co = G((q[0], q[1], q[2] + (q[1]) * .35))
        t.location = G((x, y, z)); add(t); u = lathe('tailpipe_in', [(0, .12), (.049, .12)], 24, m.liner, axis='z'); u.location = G((x, y, z)); add(u); empty('exhaust' if i == 0 else 'exhaust_2', (x, y, z - .006))
    # 尾翼：鴨尾上的高腳碳纖維翼
    sec = airfoil(.26, .10, 14 if FINE else 8); xs = np.linspace(-.80, .80, 45 if FINE else 19); v = [(x, 1.235 + t, -2.06 + c) for x in xs for c, t in sec]; w = len(sec)
    add(weighted(shade(recalc(obj('rear_wing', v, [(i * w + j, i * w + (j + 1) % w, (i + 1) * w + (j + 1) % w, (i + 1) * w + j) for i in range(len(xs) - 1) for j in range(w)] + [tuple(range(w)), tuple(range((len(xs) - 1) * w, len(xs) * w))], m.carbon)))))
    for s in (1, -1):
        y = b.skin.top(s * .42, -1.98) - .006
        q = prism('wing_strut', round_poly([(-1.93, y), (-2.05, y), (-2.10, 1.17), (-2.13, 1.262), (-2.02, 1.262), (-2.0, 1.17)], .012), 'x', s * .42 - .005, s * .42 + .005, m.gun); mod(q, 'BEVEL', width=.002, segments=2, limit_method='ANGLE'); bake(q); add(weighted(shade(q)))
        e = prism('wing_plate', round_poly([(-1.93, 1.19), (-2.24, 1.175), (-2.26, 1.29), (-1.96, 1.275)], .02), 'x', s * .805 - .0025, s * .805 + .0025, m.second); add(weighted(shade(e)))
    # 後輪前的進氣口
    for s in (1, -1):
        out += [duct(b, 'side_duct', SIDE_VENT, 'x', .10, m.trim, s=s), b.panel('side_back', SIDE_VENT, 'x', m.liner, out=-.095, t=.003, s=s)]
        for i in range(4):
            y = .40 + i * .055; p = [np.array(q) - np.array((s * .022, 0, 0)) for q in b.side_path([(-.69, y + .012), (-.76, y), (-.82, y - .012)], s)]; add(ribbon('side_vane', bez(p, 5), .036, .005, m.gloss, up=(0, 1, 0)))
    # 引擎蓋插銷、拖車鉤
    for s in (1, -1):
        add(lathe('hood_pin', [(0, .008), (.010, .007), (.017, .002), (.018, 0)], 20, m.metal, axis='y')); out[-1].location = G((s * .40, b.skin.top(s * .40, 1.93), 1.93))
    h = b.skin.cast((.50, .215, 4), (0, 0, -1))
    if h: add(tube('tow_hook', [(.50, .20, h[0][2] - .02), (.50, .20, h[0][2] + .045), (.50, .235, h[0][2] + .055), (.50, .245, h[0][2] + .02)], .007, m.drl2, n=10))
    return out


def mirrors(m, b, doors):
    for k, s in (('L', 1), ('R', -1)):
        h = np.array(b.skin.cast((s * 3, .845, .52), (-s, 0, 0))[0]); c = h + (s * .115, .075, -.01)
        stem = bez([tuple(h - (s * .02, 0, 0)), tuple(h + (s * .05, .03, 0)), tuple(c - (s * .03, .02, 0))], 8); doors[k].append(shade(sweep('mirror_stem', stem, [(math.cos(a) * .022, math.sin(a) * .008) for a in np.linspace(0, 2 * math.pi, 14, endpoint=False)], m.gloss)))
        rows = []
        for z, q in ((.052, .02), (.050, .55), (.030, .88), (0, 1), (-.030, 1.02), (-.038, .97)): rows.append([tuple(c + (s * x * q, y * q, z)) for x, y in ((-.085, -.030), (-.085, .030), (-.04, .050), (.05, .046), (.092, .022), (.090, -.020), (.05, -.042), (-.04, -.046))])
        doors[k].append(surf('mirror', rows, m.carbon, close=True)); g = prism('mirror_glass', round_poly([(-.078, -.036), (.082, -.030), (.084, .020), (.045, .040), (-.075, .042)], .015), 'z', -.040, -.037, m.chrome)
        if s < 0: _mx_(g)
        g.location = G(tuple(c)); doors[k].append(g)
        doors[k].append(ribbon('mirror_led', [tuple(c + (s * x, .004, .047 - .30 * abs(x - .01) ** 1.6)) for x in np.linspace(-.05, .085, 9)], .004, .004, m.amber, up=(0, 1, 0)))


def _mx_(o): o.data.transform(((-1, 0, 0, 0), (0, 1, 0, 0), (0, 0, 1, 0), (0, 0, 0, 1))); o.data.flip_normals()


def wheel(m, rear):
    """深唇鍛造輪圈：六組 Y 字輻條、外露螺栓、紅色輪唇"""
    w = TW / 2
    side = [(.248, -w * .80), (.258, -w * .95), (.280, -w * 1.0), (.310, -w * 1.01), (.329, -w * .97), (.339, -w * .90), (.3438, -w * .80)]
    g = [] if LOD == 3 else [q for c in (-.50, 0, .50) for q in ((.345, (c - .05) * w), (.337, (c - .04) * w), (.337, (c + .04) * w), (.345, (c + .05) * w))]
    out = [lathe('tyre', side + g + [(r, -h) for r, h in reversed(side)], SEG, m.rubber), lathe('rim_barrel', [(.248, -w * .80), (.240, -w * .78), (.224, -w * .6), (.220, 0), (.224, w * .30), (.236, w * .46), (.238, w * .80), (.248, w * .86), (.252, w * .80)], SEG, m.dark), lathe('rim_lip', [(.2385, w * .50), (.2395, w * .82), (.2475, w * .875), (.2525, w * .84)], SEG, m.second2)]
    sp = []; st = by_lod(8, 6, 4, 2)
    for i in range(6):
        for e in (-1, 1):
            vs = []
            for k in range(st + 1):
                t = k / st; r = .046 + .186 * t; a = 2 * math.pi * i / 6 + e * (.05 + .20 * smooth(.25, 1, t)); hw = .016 - .004 * t; x0 = w * (.60 - .30 * smooth(0, .9, t))
                for u, h in ((-1, -.020), (-.8, .002), (0, .005), (.8, .002), (1, -.020), (0, -.024)): vs.append((x0 + h, math.cos(a) * r - math.sin(a) * u * hw, math.sin(a) * r + math.cos(a) * u * hw))
            sp.append(weighted(shade(recalc(obj('spoke', vs, [(k * 6 + j, k * 6 + (j + 1) % 6, (k + 1) * 6 + (j + 1) % 6, (k + 1) * 6 + j) for k in range(st) for j in range(6)] + [tuple(range(6)), tuple(range(st * 6, st * 6 + 6))], m.gun)))))
    out += [join('rim_spokes', sp), lathe('center_cap', [(0, w * .74), (.022, w * .74), (.028, w * .70), (.030, w * .64), (.056, w * .62), (.060, w * .3)], max(12, SEG // 2), m.gun), lathe('cap_dot', [(0, w * .745), (.016, w * .745)], 20, m.second2)]
    if FINE:
        n = []
        for i in range(5): a = 2 * math.pi * i / 5; n.append(lathe('n', [(0, w * .86), (.006, w * .86), (.0085, w * .80), (.0085, w * .6)], 6, m.second2)); n[-1].location = G((0, math.cos(a) * .043, math.sin(a) * .043))
        for i in range(24): a = 2 * math.pi * i / 24; n.append(lathe('n', [(0, w * .50), (.003, w * .50), (.0045, w * .46), (.0045, w * .4)], 6, m.metal)); n[-1].location = G((0, math.cos(a) * .2325, math.sin(a) * .2325))
        out += [join('rim_bolts', n), ring_text(m, 'AKARAI  R-02   ·   STREET CLAW 305/30 R19   ·   ', .295, w * 1.013, .021)]
    return out + disc_parts(m, rear, .188)


def cabin(m, b, doors):
    c = Cabin(m, b, doors); add = c.add
    c.floor(-1.05, 1.0, .165, .82, [(.36, .28, .62), (-.36, .28, .62)])
    c.wall(-1.12, .17, .93, m.suede, d=.06); add(prism('firewall', [(.98, .17), (.99, .17), (.99, .70), (.98, .70)], 'x', -.60, .60, m.trim))
    add(surf('parcel', [[(x * min(c.half(z, .84, .08), .60 if y < .7 else 9), y, z) for x in np.linspace(-1, 1, 9)] for z, y in ((-1.14, .90), (-1.12, .905), (-1.0, .62), (-.90, .40), (-.84, .30), (-.82, .17))], m.suede, .006, 1))
    # 儀表台：復古的方正線條，中間一塊拉絲金屬
    D = c.dash([(.985, .825), (.82, .842), (.66, .852), (.52, .856), (.475, .848), (.468, .825), (.49, .77), (.52, .70), (.57, .60), (.63, .48)], m.leather, wrap=.08)
    c.add(*stitch([drop(D, [(u * .70, 1.05, .515 - .08 * abs(u) ** 2.4) for u in np.linspace(-1, 1, 90)], lift=.0008), drop(D, [(u * .70, 1.05, .523 - .08 * abs(u) ** 2.4) for u in np.linspace(-1, 1, 90)])], m))
    # 儀表：罩子底下兩個大錶＋中間小螢幕
    ga, gy, gz = math.radians(14), .775, .425
    hood = [[(.36 + x, gy + y, z) for x, y in ((-.20, -.02), (-.195, .055), (-.16, .092), (0, .102), (.16, .092), (.195, .055), (.20, -.02))] for z in (.62, .50, .405, .392)]; add(surf('binnacle', hood, m.leather, .010))
    add(b_panel(c, m, (.36, gy + .008, gz + .036), .372, .150, ga, m.brushedm))
    c.gauge('needle_rpm', (.36 + .115, gy + .006, gz), .060, 9000, 1000, ga, 0, 'x1000 rpm', 1000, 7600, needle=m.drl2, tick=m.label)
    c.gauge('needle_speed', (.36 - .115, gy + .006, gz), .060, 240, 20, ga, 0, 'km/h', needle=m.drl2, tick=m.label)
    c.screen('pano_screen', m.pano, .094, .094, (.36, gy + .010, gz + .004), ga, bezel=.005, frame=m.gun)
    # A 柱與中控上緣的三個小錶
    for i, (nd, u, top, st, dv) in enumerate((('needle_boost', 'BAR', 2.5, .5, 1), ('needle_oil', 'OIL °C', 160, 40, 1), ('needle_volt', 'VOLT', 16, 4, 1))):
        x = .085 - i * .085; add(lathe('pod', [(.0, .045), (.022, .044), (.036, .030), (.039, .0), (.037, -.002)], SEG // 2 + 8, m.leather2, axis='z')); q = add(); q = c.out[-1]; q.rotation_euler = (0, 0, 0); q.location = G((x, .895, .565)); q.rotation_euler = (math.radians(-10), 0, 0)
        c.gauge(nd, (x, .8955, .562), .029, top, st, math.radians(10), math.radians(6), u, dv, None, 2, needle=m.drl2, tick=m.label)
    # 中控：車機、開關、旋鈕
    ut, uy = math.radians(16), math.radians(8); add(b_panel(c, m, (0, .715, .485), .30, .235, ut, m.brushedm))
    c.unit((0, .760, .418), ut, uy, bezel=.006, stem=[(0, .75, .432), (0, .745, .48), (0, .74, .55)])
    for i, nm in enumerate(('FUEL', 'FAN', 'N2O', 'ALS', 'GLOW')): c.lever((.092 - i * .046, .652, .478), ut, 0, .020, name=nm, mat=m.drl2 if nm == 'N2O' else None)
    c.dial((.075, .607, .497), .0185, .018, ut, name='BOOST', ring=m.ambient); c.dial((0, .607, .497), .0185, .018, ut, name='TEMP'); c.dial((-.075, .607, .497), .0185, .018, ut, name='VOL', turn=.8)
    # 中央鞍座：金屬面板、霓虹排檔桿、手煞車拉桿
    wd = lambda z: .100 + .02 * smooth(.2, .5, z); tp = curve([(-.80, .42), (-.30, .425), (0, .44), (.25, .475), (.45, .53)])
    c.saddle(wd, tp, -.80, .50, .165, m.leather)
    zs = np.linspace(-.06, .36, 16); v = [(sx * (wd(z) - .018), tp(z) + .0045, z) for z in zs for sx in (-1, 0, 1)]
    p = recalc(obj('console_plate', v, [(i * 3 + j, i * 3 + j + 1, i * 3 + j + 4, i * 3 + j + 3) for i in range(15) for j in (0, 1)], m.brushedm)); mod(p, 'SOLIDIFY', thickness=.003, offset=0); mod(p, 'BEVEL', width=.0008, segments=2, limit_method='ANGLE'); bake(p); add(weighted(shade(p)))
    base = (.012, tp(.13) + .006, .13)
    add(surf('shift_boot', [[(base[0] + math.cos(a) * r * (1 + .08 * (i % 2)), base[1] + h, base[2] + math.sin(a) * r * (1 + .08 * (i % 2))) for i, a in enumerate(np.linspace(0, 2 * math.pi, 20, endpoint=False))] for h, r in ((0, .052), (.012, .046), (.022, .030), (.034, .028), (.046, .016), (.052, .012))], m.leather, close=True))
    top = np.array(base) + (.004, .215, -.035); n0 = len(c.out)
    path = bez([tuple(np.array(base) + (0, .04, 0)), tuple(np.array(base) + (.001, .11, -.010)), tuple(top)], 14)
    add(tube('shifter', path, .0085, m.gloss, n=16))
    if FINE:  # 霓虹管繞著排檔桿
        h = []
        for i in range(241): t = i / 240; k = np.array(path[min(len(path) - 1, int(t * (len(path) - 1)))]); a = t * 2 * math.pi * 7; h.append(tuple(k + (math.cos(a) * .0125, 0, math.sin(a) * .0125)))
        add(tube('neon', h, .0026, m.neon2, n=7))
    else: add(tube('neon', path, .011, m.neon2, n=8))
    add(lathe('shift_knob', [(0, .034), (.014, .032), (.024, .022), (.027, .006), (.024, -.012), (.014, -.022), (.010, -.024)], 40 if FINE else 16, m.metal, axis='y')); c.out[-1].location = G(tuple(top + (0, .018, 0)))
    if FINE: t = text('label', 'R 1 3 5\n   2 4 6', .0095, m.warn, .0002); place(t, tuple(top + (0, .0525, .003)), tilt=math.pi / 2); add(t)
    at_, knob = (base[0], base[1] - .03, base[2]), tuple(top + (0, .022, 0)); c.node('shift_lever', at_, n0, knob); n0 = len(c.out)
    hb = tube('handbrake', [(-.055, tp(-.02) + .01, .02), (-.055, .56, -.05), (-.055, .67, -.085)], .009, m.metal, n=14); add(hb, tube('handbrake_grip', [(-.055, .60, -.063), (-.055, .72, -.10)], .0155, m.second2, n=18))
    hp, hg, ht = (-.055, tp(-.02) + .01, .02), (-.055, .66, -.0815), (-.055, .72, -.10); c.node('handbrake_lever', hp, n0, hg)
    c.key('START', (.062, tp(.27) + .008, .27), .034, .026, math.pi / 2 - .16, mat=m.drl2, lit=m.label, size=.0075)
    for i, nm in enumerate(('LIGHT', 'WING', 'EXH')): c.key(nm, (.0 - i * .034, tp(.27) + .008, .27), .029, .020, math.pi / 2 - .16)
    # 外露線路：從儀表台下方垂到鞍座與門邊
    for i, (mt, dx) in enumerate(((m.second2, 0), (m.blue, .012), (m.yellow, .024), (m.braid, .038), (m.neon2, .050))):
        c.add(*wire('wire', [(-.20 - dx, .70, .56), (-.225 - dx, .62, .52 - .01 * i), (-.18 - dx * .6, .54, .47), (-.135 - dx * .3, .46 - .01 * i, .38), (-.13 - dx * .2, .40, .20), (-.128 - dx * .2, .36, -.10)], .0035 + .0008 * (i % 2), mt, m.trim))
        c.add(*wire('wire', [(-.24 - dx, .69, .55), (-.40, .655 - .012 * i, .515), (-.58, .68 - .010 * i, .53), (-.70, .70 - .01 * i, .56)], .0032 + .0008 * (i % 2), mt, m.trim))
    c.add(box('ecu', (.15, .035, .10), (-.46, .60, .60), m.brushedm, r=.004)); 
    if FINE: t = text('label', 'AKR ECU-02', .012, m.warn, .0003); place(t, (-.46, .605, .5485)); add(t)
    n0 = len(c.out); c.seat(.36, (0, -.06), pad=m.leather, cell=m.suede2, thread=m.stitch, harness=m.strap, badge='AKARAI'); c.node('seat_driver', (.36, .165, 0), n0); c.seat(-.36, (0, -.06), pad=m.leather, cell=m.suede2, thread=m.stitch, harness=m.strap, badge='AKARAI')
    c.wheel((.36, .655, .255), 21, .168, .0165, flat=.14, spokes=3, mats=(m.suede, m.gun), marker=m.second2, hub_mat=m.gloss, name='AKR', paddles=None, keys=(('N2O', .062, .020, m.warn), ('ALS', -.062, .020, None)))
    c.door_cards(DOOR, WINDOW, (.42, 1.2), (-.50, .44, .56), mat=m.leather, second=m.suede2, strip=m.ambient, blade=m.brushedm)
    c.pedals([(.46, .055, .285), (.36, .055, .29), (.26, .055, .285)], .74)
    c.mounts(floor=.175, hip=(.36, .398, -.295), recline=20, wheel=dict(at=(.36, .655, .255), lean=21, r=.168, tube=.0165), shift=dict(kind='manual', pivot=at_, knob=knob), handbrake=dict(pivot=hp, grip=hg, tip=ht, r=.0155), pedals=dict(clutch=(.46, .285, .74), brake=(.36, .29, .74), throttle=(.26, .285, .74)), footrest=(.55, .285, .76))
    # 防滾籠：主環、前柱、斜撐、門邊防撞桿
    S = b.skin; e = .055; r = .019
    main = [(s * x, y, -.72) for s, x, y in ((1, .74, .18), (1, .735, .55), (1, .700, .86), (1, .550, 1.065), (1, .43, 1.12), (-1, .43, 1.12), (-1, .550, 1.065), (-1, .700, .86), (-1, .735, .55), (-1, .74, .18))]
    def tuck(p, d=.055):
        """把管子的點收進車身曲面裡 d 公尺"""
        x, y, z = p; s = 1 if x >= 0 else -1
        h = S.cast((x, 3, z), (0, -1, 0))
        if h: y = min(y, h[0][1] - d)
        h = S.cast((3 * s, y, z), (-s, 0, 0))
        return (s * min(abs(x), abs(h[0][0]) - d), y, z) if h else (x, y, z)
    ct = lambda n, p, q=r: add(tube(n, bez(p, 6), q, m.cage, n=by_lod(20, 14, 9, 7)))
    main = [tuck(p) for p in main]
    ct('roll_cage', main)
    for s in (1, -1):
        rl = lambda z, d=.05: (s * (RAIL_X(z) - d), RAIL_Y(z) - .055, z)
        ct('roll_cage', [(s * .53, 1.075, -.72), rl(-.5, .06), rl(-.2, .06), rl(.05, .065), rl(.30, .07), rl(.55, .075), (s * .70, .79, .70), (s * .72, .60, .76)])
        ct('roll_cage', [(s * .48, 1.09, -.735), (s * .52, 1.0, -.95), (s * .53, .80, -1.10)], .017)
        add(tube('cage_pad', [(s * .738, .60, -.72), (s * .72, .84, -.72)], .030, m.suede, n=20))
    ct('roll_cage', [(.70, .22, -.735), (0, .66, -.74), (-.56, 1.0, -.735)], .017); ct('roll_cage', [(-.70, .22, -.745), (0, .66, -.75), (.56, 1.0, -.745)], .017); ct('roll_cage', [(.73, .79, -.725), (0, .79, -.725), (-.73, .79, -.725)], .017)
    add(tube('neon', [(x, 1.135, -.70) for x in np.linspace(-.40, .40, 9)], .004, m.neon2, n=8))
    add(ribbon('ambient', [(u * .66, .742, .478 - .03 * abs(u)) for u in np.linspace(-1, -.28, 20)], .0035, .004, m.ambient, up=(0, 0, 1)))
    # 滅火器
    q = lathe('extinguisher', [(0, .17), (.030, .165), (.050, .14), (.050, -.14), (.044, -.16), (0, -.165)], 32, m.second2); q.location = G((-.36, .26, .24)); add(q); q = lathe('extinguisher_cap', [(0, .20), (.012, .20), (.014, .17)], 16, m.metal); q.location = G((-.36, .26, .24)); add(q)
    c.done()


def b_panel(c, m, at, w, h, tilt, mat):
    o = prism('gauge_panel', round_poly([(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)], .012), 'z', -.003, .003, mat); mod(o, 'BEVEL', width=.0012, segments=2, limit_method='ANGLE'); bake(o); weighted(shade(o)); o.data.transform(facing().inverted()); o.matrix_basis = Matrix.Translation(G(at)) @ facing(tilt); return o


THEME = dict(neon=RED, drl='drl_red', ambient=PINK, second=((.012, .012, .014), .30, .2, 1, .05), set=dict(
    paint=dict(name='paint_upper', color=(.105, .003, .007), rough=.30, metal=.72, coat=1, coat_rough=.03), second2=dict(name='anodised', color=(.42, .006, .012), rough=.28, metal=.9),
    drl2=dict(name='needle_red', color=(.6, .02, .02), rough=.4, emit=RED, power=1.6), hot=dict(name='tick_red', color=(.6, .02, .02), rough=.5, emit=RED, power=1.4), neon2=dict(name='neon_pink', color=(.6, .05, .3), rough=.3, emit=PINK, power=5),
    heat=dict(name='heat_steel', color=(.30, .17, .12), rough=.32, metal=1), brass=dict(name='brass', color=(.55, .36, .10), rough=.3, metal=1), braid=dict(name='braid', color=(.34, .35, .37), rough=.5, metal=.8), blue=dict(name='wire_blue', color=(.01, .06, .45), rough=.4), yellow=dict(name='wire_yellow', color=(.55, .34, .01), rough=.45),
    chrome=dict(name='chrome', color=(.75, .76, .78), rough=.06, metal=1), cage=dict(name='cage', color=(.30, .008, .014), rough=.35, metal=.3, coat=.8), caliper=dict(name='caliper', color=(.55, .33, .04), rough=.35, metal=.4, coat=.8), stitch=dict(name='stitch', color=(.55, .012, .02), rough=.7), strap=dict(name='strap', color=(.30, .008, .012), rough=.8),
    label=dict(name='label', color=(.85, .82, .78), rough=.5, emit=(1, .86, .72), power=.8)))


def build():
    reset(); m = Mats(THEME); m.brushedm = m.metal
    m.brushedm = m.metal.copy(); m.brushedm.name = 'brushed_dark'; m.brushedm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.10, .105, .115, 1); m.brushedm['tile'] = .2
    m.suede2 = m.suede.copy(); m.suede2.name = 'suede_red'; m.suede2.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.075, .006, .010, 1); m.suede2['tile'] = .05
    b = body(m); doors = {'L': [], 'R': []}
    loose = lights(m, b) + engine(m, b) + aero(m, b); mirrors(m, b, doors)
    wiper_pair(m, b, [(.46, .885), (-.10, .945)], back=.30); put_calipers(m, SPEC, 'AKARAI', .168); put_wheels(m, SPEC, lambda r: wheel(m, r)); say('外觀零件')
    if '--no-cabin' not in ARGV: cabin(m, b, doors); say('內裝')
    assemble(m, b, loose, doors, (.90, .60, .80))
    return m, b


def opened():
    for k, s in (('L', 1), ('R', -1)): bpy.data.objects[f'door_{k}_hinge'].rotation_euler = (0, 0, s * math.radians(58))


VIEWS = {'open': opened, 'fov': .86, 'fill': [((0, 1.08, -.1), (1, .55, .6), .9)], 'cabin': {'cabin': ((.36, 1.03, -.30), (.12, .76, .62), 15), 'cabin_wide': ((-.44, 1.06, -.55), (.12, .62, .5), 17), 'cabin_seat': ((-.10, .98, .36), (.10, .48, -.5), 18), 'cabin_detail': ((.14, .90, -.02), (-.02, .66, .40), 24)}}
if __name__ == '__main__': run(build, VIEWS, 'akarai')
