"""個別車款專屬的外觀零件（street_cars.py 的 extra）。X 是 street.py 模組，m 材質，b 車殼；回傳零件清單"""
import math
import numpy as np
from car import *


def round_lamp(m, x, y, z, r, tilt=0):
    """遠光燈：碗形燈殼、反射面、燈泡、透明蓋"""
    n = max(16, SEG // 2); g = [lathe('pod', [(0, -.085), (r * .45, -.080), (r * .85, -.045), (r * 1.06, 0), (r * 1.08, .016), (r * 1.00, .018), (r * .98, .004)], n, m.black, axis='z'),
         lathe('pod_ref', [(0, -.050), (r * .4, -.044), (r * .8, -.020), (r * .97, .006)], n, m.silver, axis='z'), lathe('pod_lens', [(0, .018), (r * .6, .015), (r * .97, .008)], n, m.lens, axis='z')]
    for o in g: o.rotation_euler = (tilt, 0, 0); o.location = G((x, y, z))
    return g


def dirt_hunter(X, m, b):
    out = []; add = out.append; S = b.skin; F, B, A, R = X.F, X.B, X.A, X.R
    top = lambda x, z: S.top(x, z)
    # ── 引擎蓋上的四眼遠光燈：碳纖維燈座貼著引擎蓋 ──
    z0 = F - .30; xs = (-.405, -.135, .135, .405); r = .088
    rows = []
    for u in np.linspace(-.545, .545, by_lod(25, 17, 11, 9)):
        e = 1 - max(0, abs(u) - .43) / .115; g = lambda d: top(u, z0 + d) - .006
        h = (.06 + .145 * max(0, e) ** .6)
        rows.append([(u, g(-.26), z0 - .26), (u, g(-.16) + h * .62, z0 - .16), (u, g(-.05) + h * .98, z0 - .05), (u, g(0) + h, z0 + .012), (u, g(0) + h * .5, z0 + .020), (u, g(.03), z0 + .030)])
    add(surf('lamp_pod', rows, m.carbon, 0, by_lod(1, 1, 0, 0)))
    for x in xs: out.extend(round_lamp(m, x, top(x, z0) + .102, z0 + .050, r))
    # ── 車頂進氣口 ──
    zs = [.02, -.06, -.16, -.30, -.44]; w = .17
    sc = [[(x * w * (1 - .25 * i / 4), top(x * w, z) - .004 + h * (1 - abs(x) ** 4) * .98, z) for x in np.linspace(-1, 1, 9)] for i, (z, h) in enumerate(zip(zs, (.082, .088, .076, .044, .0)))]
    add(surf('roof_scoop', sc, m.carbon, .004, by_lod(2, 1, 1, 0)))
    add(box('scoop_mouth', (w * 1.72, .058, .004), (0, top(0, -.01) + .032, -.012), m.liner, r=.001))
    for x in (-.055, .055): add(box('scoop_bar', (.005, .066, .03), (x, top(x, .0) + .034, .002), m.carbon, r=.001))
    # ── 擋泥板 ──
    for s in (1, -1):
        for z, x0, x1, y1 in ((A - X.WELL - .035, .66, .905, .205), (-A - X.WELL - .035, .66, .90, .36)):
            zz = lambda y: z - .05 * (1 - (y - .07) / (y1 - .07)) ** 1.5
            v = [(s * x, y, zz(y)) for y in np.linspace(.075, y1, 7) for x in (x0, (x0 + x1) / 2, x1)]
            o = recalc(obj('mudflap', v, [(j * 3 + i, j * 3 + i + 1, j * 3 + i + 4, j * 3 + i + 3) for j in range(6) for i in (0, 1)], m.second)); mod(o, 'SOLIDIFY', thickness=.005, offset=0); bake(o); add(shade(o, False))
    # ── 底盤護板、拖車鉤 ──
    zs = np.linspace(F - .10, A - .30, 9); yy = curve([(F - .10, X.SILL + .09), (F - .30, X.SILL - .005), (A - .30, X.SILL - .015)])
    v = [(x, yy(z), z) for z in zs for x in (-.50, -.25, 0, .25, .50)]
    o = recalc(obj('sump_guard', v, [(j * 5 + i, j * 5 + i + 1, j * 5 + i + 6, j * 5 + i + 5) for j in range(8) for i in range(4)], m.metal)); mod(o, 'SOLIDIFY', thickness=.006, offset=0); bake(o); add(weighted(shade(o)))
    for z, sg, x in ((X.Z_F(b, .42, .36), 1, .42), (X.Z_B(b, .46, .42), -1, .46)):
        y = .36 if sg > 0 else .42; add(tube('tow_hook', [(x + math.cos(a) * .024, y, z + sg * (.020 + math.sin(a) * .030)) for a in np.linspace(-.5, math.pi + .5, 17)], .0065, m.red, n=10))
    # ── 引擎蓋扣、編號、車名 ──
    for x, z in ((.56, F - .46), (-.56, F - .46), (.56, .98), (-.56, .98)):
        o = lathe('pin', [(0, .012), (.006, .011), (.010, .004), (.022, .003), (.023, -.002)], 18, m.metal, axis='y'); o.location = G((x, top(x, z), z)); add(o)
    for s in (1, -1):
        add(b.panel('door_plate', round_poly([(-.10, .655), (.36, .655), (.36, .93), (-.10, .93)], .03, 5), 'x', m.black, out=.0012, t=.003, s=s))
        add(decal(b, '27', .23, (.13, .792), 'x', m.decal, s, out=.0022))
        add(decal(b, 'DIRT HUNTER', .105, (.07, .415), 'x', m.decal, s, out=.0016))
    # 斜切的飾帶：從車門後方往後輪拱拉高，分色才不是一條平的線
    for s in (1, -1):
        add(b.panel('stripe', [(-.30, .574), (-.44, .574), (-1.10, .935), (-.96, .935)], 'x', m.second, out=.0010, t=.0025, s=s)); add(b.panel('stripe', [(-.48, .574), (-.53, .574), (-1.19, .935), (-1.14, .935)], 'x', m.black, out=.0010, t=.0025, s=s))
        for z in (A, -A):   # 輪拱外擴飾板的螺栓
            out.extend(b.bolts([(z + math.cos(a) * (X.WELL + .058), R + math.sin(a) * (X.WELL + .058)) for a in np.radians((8, 36, 64, 92, 120, 148, 172))], s, .0055, .0035, m.metal, out=.030))
    zs = np.linspace(X.COWL + .18, F - .62, 9)
    add(b.panel('stripe', [(-.13, z) for z in zs] + [(.13, z) for z in zs[::-1]], 'y', m.second, out=.0012, t=.0025))
    return out


def volt_x(X, m, b):
    out = []; add = out.append; S = b.skin; F, B, A, R = X.F, X.B, X.A, X.R
    # ── 主動尾翼：平時貼著車尾，遊戲裡會升起、立起來當空氣煞車 ──
    z, y = B + .20, max(S.top(0, B + .20), S.top(.5, B + .24)) + .016; N = empty('wing', (0, y, z)); w = .80; sec = airfoil(.20, .11, 12 if FINE else 6); k = len(sec); xs = np.linspace(-w, w, by_lod(49, 33, 19, 13))
    yy = lambda x: S.top(x, z + .05 * (x / w) ** 2) + .014 - y
    v = [(x, yy(x) + t, .05 * (x / w) ** 2 + c) for x in xs for c, t in sec]
    o = weighted(shade(recalc(obj('wing_blade', v, [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for i in range(len(xs) - 1) for j in range(k)] + [tuple(range(k)), tuple(range((len(xs) - 1) * k, len(xs) * k))], m.carbon)))); o.parent = N
    for s in (1, -1): q = tube('wing_strut', [(s * .42, -.20, -.01), (s * .42, yy(s * .42), 0)], .012, m.metal, n=12); q.parent = N
    # ── 車側：碳纖維導流刃由門下往後拉到進氣口，裡面藏一條燈帶 ──
    for s in (1, -1):
        add(b.panel('blade', round_poly([(.92, .165), (.86, .215), (.10, .300), (-.55, .480), (-.80, .640), (-.72, .470), (-.60, .250), (-.56, .165)], [.02, .03, .2, .1, .01, .08, .05, .02], 5), 'x', m.carbon, out=.006, t=.008, s=s))
        add(ribbon('blade_light', b.side_path([(q, curve([(.70, .242), (.10, .306), (-.30, .402), (-.55, .487), (-.76, .622)])(q)) for q in np.linspace(.70, -.76, 25)], s, out=.008), .006, .005, m.ambient))
        # 前輪後方的出風口葉片
        for i in range(4): add(ribbon('gill', b.side_path([(A - X.WELL - .045 - i * .035, q) for q in np.linspace(.42 + i * .02, .60 - i * .015, 7)], s, out=.003), .020, .005, m.gloss, up=(1, 0, 0)))
        # 車頂到車尾的飛扶壁線
        add(ribbon('roof_rail', b.top_path([(s * (X.RAIL_X(q) - .004), q) for q in np.linspace(X.RF - .1, X.HE + .12, 33)], out=.001), .010, .008, m.gloss))
    # ── 車尾 X 形燈：四條細燈往中央收 ──
    for s in (1, -1):
        for y0, y1 in ((.775, .735), (.690, .728)):
            add(ribbon('x_light', b.front_path([(s * x, y0 + (y1 - y0) * (1 - (x - .10) / .68)) for x in np.linspace(.10, .78, 25)], out=.003, back=True), .012, .006, m.tail))
    add(rear_text(m, b, 'VOLT X', .034, .822, m.chrome, .003, 0))
    # ── 引擎蓋的兩道導流槽 ──
    for s in (1, -1): add(ribbon('hood_line', b.top_path([(s * (.20 + .22 * t), 1.14 + .86 * t) for t in np.linspace(0, 1, 25)], out=.001), .006, .005, m.gloss))
    # 充電孔蓋上的燈
    return out
