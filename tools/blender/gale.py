"""
風城 Gale：原創的復古未來掀背車，輕量電動、後驅。珍珠白配橘色，像素點陣頭燈與尾燈。
用法同 yoruha.py：python tools/blender/gale.py [--lod 0..3] [--out 檔.glb] [--blend 檔] [--shots 資料夾 --views a,b --draft --open]
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from car import *

AMB = (1, .42, .05); WARM = (1, .72, .42)
SPEC = dict(
    axle=1.28, r=.325, tx=.765, tw=.205, half=.86, low=.17, arrow=(.13, .09), end=.72,
    z=[1.97, 1.92, 1.80, 1.58, 1.42, 1.28, 1.12, .97, .78, .55, .26, -.08, -.42, -.80, -1.14, -1.36, -1.50, -1.68, -1.84, -1.95, -2.01],
    lines={
        'center': [(1.97, 0, .755), (1.6, 0, .825), (1.2, 0, .868), (.99, 0, .895), (.62, 0, 1.13), (.26, 0, 1.345), (-.08, 0, 1.412), (-.6, 0, 1.425), (-1.15, 0, 1.40), (-1.40, 0, 1.365), (-1.68, 0, 1.12), (-1.86, 0, .945), (-2.01, 0, .885)],
        'inner': [(1.97, .25, .754), (1.2, .28, .866), (.99, .36, .89), (.62, .35, 1.12), (.26, .33, 1.335), (-.08, .32, 1.402), (-.6, .32, 1.415), (-1.15, .31, 1.39), (-1.40, .31, 1.355), (-1.68, .31, 1.11), (-1.86, .31, .938), (-2.01, .31, .88)],
        'rail': [(1.97, .50, .75), (1.2, .60, .86), (1.0, .665, .875), (.62, .655, 1.08), (.26, .612, 1.295), (-.08, .592, 1.362), (-.6, .588, 1.372), (-1.15, .578, 1.345), (-1.40, .572, 1.31), (-1.68, .592, 1.08), (-1.86, .605, .92), (-2.01, .59, .872)],
        'belt': [(1.97, .63, .742), (1.2, .69, .85), (1.0, .735, .858), (.62, .757, .866), (-.4, .76, .885), (-1.15, .75, .905), (-1.5, .73, .912), (-2.01, .66, .862)],
        'crest': [(1.97, .725, .725), (1.6, .785, .80), (1.2, .80, .835), (.6, .805, .838), (-.4, .81, .85), (-1.3, .81, .868), (-1.7, .79, .865), (-2.01, .73, .84)],
        'shoulder': [(1.97, .775, .685), (1.6, .84, .745), (1.28, .86, .765), (.8, .84, .765), (-.4, .842, .785), (-1.28, .864, .80), (-1.7, .84, .80), (-2.01, .775, .795)],
        'mid': [(1.97, .79, .52), (1.28, .876, .53), (.7, .846, .53), (-.7, .848, .54), (-1.28, .88, .55), (-1.7, .85, .56), (-2.01, .79, .58)],
        'low': [(1.97, .785, .33), (1.28, .872, .30), (.7, .852, .28), (-.7, .852, .28), (-1.28, .876, .31), (-2.01, .78, .36)],
        'rocker': [(1.97, .73, .23), (1.28, .845, .185), (-1.28, .848, .19), (-2.01, .72, .27)],
        'under': [(1.97, .4, .215), (1.28, .45, .17), (-1.28, .45, .175), (-2.01, .4, .255)],
        'keel': [(1.97, 0, .21), (1.28, 0, .17), (-1.28, 0, .175), (-2.01, 0, .25)],
    },
    chin={'shoulder': -.012, 'mid': -.012, 'low': .012, 'rocker': .04, 'under': .05, 'keel': .05}, cut={'mid': .01, 'low': .03, 'rocker': .07, 'under': .08, 'keel': .08},
    crease={'crest': .45, 'shoulder': .55, 'mid': .1, 'low': .35, 'rocker': .75, 'rail': .55, 'belt': .4}, ring={7: .25, 15: .35})
A, R, TX, TW = SPEC['axle'], SPEC['r'], SPEC['tx'], SPEC['tw']
RAIL_Y, RAIL_X, BELT_Y = feature(SPEC, 'rail'), feature(SPEC, 'rail', 'x'), feature(SPEC, 'belt')

DOOR = tidy(round_poly(along(RAIL_Y, .86, -.30, 22, -.004) + [(-.385, 1.31), (-.40, .90), (-.40, .32), (-.35, .235), (.70, .235), (.80, .42), (.90, .66), (.905, .84)], [0] * 23 + [.04, .3, .06, .04, .05, .06, .06, .03], 5))
WINDOW = tidy(round_poly(along(RAIL_Y, .74, -.28, 18, -.036) + [(-.345, 1.29), (-.355, .925)] + along(BELT_Y, -.30, .80, 12, .028), [0] * 19 + [.035, .035] + [0] * 13, 4))
QUARTER = round_poly([(-.455, 1.315), (-1.13, 1.292), (-1.20, 1.25), (-1.16, .945), (-.455, .925)], [.035, .05, .06, .05, .035])
WIND = windshield(RAIL_X, .955, .275, .10, .015, .040)
BACK = [(-.50, 1.275), (.50, 1.275), (.545, .985), (-.545, .985)]
BACK = round_poly(BACK, .05)
HOOD = round_poly([(-.60, 1.09), (0, 1.14), (.60, 1.09), (.64, 1.40), (.60, 1.80), (-.60, 1.80), (-.64, 1.40)], [.04, .6, .04, .4, .06, .06, .4], 6)
MASK = round_poly([(-.735, .545), (.735, .545), (.715, .70), (-.715, .70)], .055, 8)       # 一整片黑色面罩：像素燈在裡面
TAIL = round_poly([(-.735, .635), (.735, .635), (.70, .785), (-.70, .785)], .05, 8)
LOWER = round_poly([(-.46, .285), (.46, .285), (.43, .385), (-.43, .385)], .04)


def body(m):
    b = Shell(m, SPEC)
    b.glass(tops=[('windshield', WIND, (.7, 1.6))], sides=[('door_glass', WINDOW, (.4, 1.2)), ('quarter_glass', QUARTER, (.4, 1.2))], backs=[('rear_glass', BACK, (-2.4, -1.2))])
    b.hole(MASK, 'z', (1.55, 2.4)); b.hole(TAIL, 'z', (-2.4, -1.75)); b.hole(LOWER, 'z', (1.6, 2.4))
    b.doors(DOOR, (.42, 1.2)); b.take('hood', HOOD, 'y', (.5, 1.2))
    b.seams([[(1.66, .50), (1.76, .455), (2.2, .455)], [(-1.62, .50), (-1.76, .47), (-2.3, .47)], [(1.62, .74), (1.75, .725), (2.2, .72)]], (.45, 1.3))
    # 掀背門的分件線
    HATCH = [(-.60, 1.335), (.60, 1.335), (.66, .90), (.64, .60), (-.64, .60), (-.66, .90)]
    boolean(b.shell, _ring(HATCH, 'z', -2.4, -1.30))
    port = [(-1.30 + math.cos(a) * .058, .74 + math.sin(a) * .045) for a in np.linspace(0, 2 * math.pi, 28, endpoint=False)]; b.take('charge_port', port, 'x', (.6, 1.2))
    b.finish(); return b


def _ring(p, axis, a, c):
    """一圈的縫：外框減內框"""
    p = round_poly(p, .05); o = prism('s', offset_poly(p, GAP / 2), axis, a, c); return boolean(o, prism('s', offset_poly(p, -GAP / 2), axis, a - .1, c + .1))


def pixels(b, name, pts, size, mat, back=False, sink=.022, t=.008):
    """像素燈：每一點是有圓角的小方塊，貼著曲面往內 sink"""
    v, f = [], []; s = -1 if back else 1
    h = size / 2; k = h * .72
    for x, y in pts:
        q = b.skin.cast((x, y, 4 * s), (0, 0, -s))
        if not q: continue
        z = q[0][2] - sink * s; i = len(v)
        ring = [(-h, -k), (-k, -h), (k, -h), (h, -k), (h, k), (k, h), (-k, h), (-h, k)] if LOD < 2 else [(-h, -h), (h, -h), (h, h), (-h, h)]
        n = len(ring); v += [(x + a, y + c, z - t * s) for a, c in ring] + [(x + a, y + c, z) for a, c in ring] + ([(x + a * .82, y + c * .82, z + .0016 * s) for a, c in ring] if LOD < 2 else [])
        L = 3 if LOD < 2 else 2
        for r in range(L - 1): f += [(i + r * n + j, i + r * n + (j + 1) % n, i + (r + 1) * n + (j + 1) % n, i + (r + 1) * n + j) for j in range(n)]
        f.append(tuple(i + (L - 1) * n + j for j in range(n)))
    if not v: return None
    o = obj(name, v, f, mat)
    if s < 0: o.data.flip_normals()
    return o


EYE = ("..XXXXXX..", ".X......X.", "X..XXXX..X", "X.XXXXXX.X", "X.XXXXXX.X", "X..XXXX..X", ".X......X.", "..XXXXXX..")


def lights(m, b):
    out = []; add = out.append; P = .0128
    out += [duct(b, 'mask_duct', MASK, 'z', .055, m.trim), b.panel('mask_back', offset_poly(MASK, .004), 'z', m.gloss, out=-.034, t=.003), b.panel('mask_cover', offset_poly(MASK, -.0022), 'z', m.lampglass, out=-.0015, t=.003)]
    out += [duct(b, 'tail_duct', TAIL, 'z', .055, m.trim, s=-1), b.panel('tail_back', offset_poly(TAIL, .004), 'z', m.gloss, out=-.034, t=.003, s=-1), b.panel('tail_cover', offset_poly(TAIL, -.0022), 'z', m.lampglass, out=-.0015, t=.003, s=-1)]
    white, core, amber, dim, red, red2, turn, rev = [], [], [], [], [], [], [], []
    for s in (1, -1):
        for j, row in enumerate(EYE):
            for i, ch in enumerate(row):
                x, y = s * (.545 + (i - 4.5) * P), .622 + (3.5 - j) * P
                (core if 2 <= i <= 7 and 2 <= j <= 5 and ch == 'X' else white if ch == 'X' else dim).append((x, y))
        for i in range(3):
            for j in range(6): amber.append((s * (.645 + i * P), .590 + j * P)) if (i + j) % 2 == 0 or i == 2 else dim.append((s * (.645 + i * P), .590 + j * P))
    for i in range(-31, 32):   # 中央：稀疏的點陣，像待機畫面的風
        for j in range(8):
            q = (i * P, .622 + (3.5 - j) * P); w = math.sin(i * .32 + j * .9) + math.sin(i * .13 - j * .5)
            (white if j in (3, 4) and abs(i) < 30 and (i + j) % 2 else dim if w > -.4 else []).append(q)
    out += [pixels(b, 'pixel_drl', white, P * .80, m.drl), pixels(b, 'pixel_head', core, P * .86, m.lens), pixels(b, 'pixel_turn', amber, P * .80, m.amber), pixels(b, 'pixel_off', dim if FINE else [], P * .80, m.pix)]
    dim2 = []
    for s in (1, -1):   # 尾燈：像素方向箭頭＋方塊
        for i in range(16):
            for j in range(8):
                q = (s * (.470 + i * P), .710 + (3.5 - j) * P); e = i in (0, 15) or j in (0, 7)
                (red if e or (3 <= i <= 8 and 2 <= j <= 5) else turn if i >= 11 and abs(j - 3.5) < 4 - (i - 10) * .6 and i < 15 else rev if i in (9, 10) and 3 <= j <= 4 else dim2).append(q)
    for i in range(-35, 36):
        for j in range(8): (red if j in (3, 4) else dim2).append((i * P, .710 + (3.5 - j) * P))
    out += [pixels(b, 'tail', red, P * .80, m.tail, True), pixels(b, 'pixel_turn', turn, P * .80, m.amber, True), pixels(b, 'pixel_rev', rev, P * .80, m.reverse, True), pixels(b, 'pixel_off', dim2 if FINE else [], P * .80, m.pix, True)]
    # 下方進氣口
    out += [duct(b, 'mouth_duct', LOWER, 'z', .10, m.trim), honeycomb(b, 'mouth_mesh', LOWER, .0105, .03, m.grille), b.panel('mouth_back', offset_poly(LOWER, .002), 'z', m.liner, out=-.09, t=.003)]
    out += [rear_text(m, b, 'GALE', .040, .822, m.black, .006, x=.42), rear_text(m, b, 'E-RWD', .026, .822, m.second, .006, x=-.44), *number_plate(m, b, 'GAL·2087', .545, face=m.cream)]
    return [o for o in out if o]


def trim(m, b):
    out = []; add = out.append; S = b.skin
    # 橘色飾帶：沿車側、引擎蓋、車頂
    for s in (1, -1):
        def band(y0, y1, a, c, mat, cuts):
            for z0, z1 in cuts:
                z0, z1 = max(z0, a), min(z1, c)
                if z1 > z0 + .03: add(b.panel('stripe', [(z0, y0), (z1, y0), (z1, y1), (z0, y1)], 'x', mat, out=.0007, t=.0011, s=s, step=.03))
        spans = [(-1.74, -.405), (-.396, .84), (.918, 1.74)]
        band(.655, .700, -1.72, 1.74, m.second, spans); band(.630, .643, -1.72, 1.74, m.second, spans)
        # 黑色輪拱護板與側裙
        for z in (A, -A): add(b.arch('arch_trim', z, s, R + .046, R + .092, m.black, out=.009, a0=-10, a1=190))
        add(weighted(shade(sweep('sill', [(s * (.862 - .010 * abs(z) ** 2), .245, z) for z in np.linspace(.80, -.80, 21)], [(-.03, -.075), (.004, -.070), (.010, -.050), (.010, .030), (.004, .040), (-.03, .040)], m.black))))
        add(ribbon('sill_line', [(s * (.874 - .010 * abs(z) ** 2), .262, z) for z in np.linspace(.78, -.78, 21)], .006, .004, m.second))
        # 門把：按壓式，橘色拉環
        h = np.array(S.cast((3 * s, .835, -.27), (-s, 0, 0))[0]); add(ribbon('handle', [tuple(np.array(S.cast((3 * s, .815, z), (-s, 0, 0))[0]) + (s * .006, 0, 0)) for z in np.linspace(-.20, -.34, 7)], .020, .010, m.black, up=(0, 1, 0)))
        # 雨溝
        add(ribbon('drip', [tuple(np.array(q) + (s * .001, .004, 0)) for q in b.side_path([(z, RAIL_Y(z) - .013) for z in np.linspace(.82, -1.32, 41)], s)], .008, .009, m.black))
    for x0, x1, in ((-.18, -.13), (-.118, -.104), (.104, .118), (.13, .18)):
        for z0, z1 in ((1.145, 1.79),): add(b.panel('hood_stripe', [(x0, z0), (x1, z0), (x1, z1), (x0, z1)], 'y', m.second, out=.0007, t=.0011, step=.03))
        add(b.panel('roof_stripe', [(x0, .20), (x1, .20), (x1, -1.28), (x0, -1.28)], 'y', m.second, out=.0007, t=.0011, step=.03))
    # 前後保險桿：黑色緩衝條
    for back in (False, True):
        y = .425 if not back else .44; p = b.front_path([(x, y) for x in np.linspace(-.755, .755, 41)], out=.010, back=back)
        add(shade(sweep('bumper_strip', p, round_poly([(-.014, -.030), (.012, -.030), (.012, .030), (-.014, .030)], .009, 3), m.black)))
        add(ribbon('bumper_line', [tuple(np.array(q) + (0, 0, .0135 if not back else -.0135)) for q in p], .006, .003, m.second))
    # 掀背上緣的擾流板：百葉造型
    ys = 1.372; xs = np.linspace(-.56, .56, 25); sec = airfoil(.20, .13, 12 if FINE else 7); w = len(sec)
    v = [(x, ys + t - .020 * (x / .56) ** 2, -1.455 + c + .02 * (x / .56) ** 2) for x in xs for c, t in sec]
    add(weighted(shade(recalc(obj('roof_spoiler', v, [(i * w + j, i * w + (j + 1) % w, (i + 1) * w + (j + 1) % w, (i + 1) * w + j) for i in range(24) for j in range(w)] + [tuple(range(w)), tuple(range(24 * w, 25 * w))], m.paint)))))
    for s in (1, -1):
        q = prism('spoiler_leg', round_poly([(-1.36, 1.345), (-1.48, 1.27), (-1.52, 1.355), (-1.40, 1.385)], .01), 'x', s * .44 - .012, s * .44 + .012, m.black); add(weighted(shade(q)))
    add(ribbon('tail_high', [(x, ys - .008, -1.590 + .02 * (x / .56) ** 2) for x in np.linspace(-.16, .16, 9)], .010, .008, m.tail))
    # 天線、後雨刷
    y = S.top(.0, -1.10); add(tube('antenna', [(0, y - .01, -1.10), (0, y + .06, -1.16), (0, y + .17, -1.27)], .0032, m.black, n=8, scale=lambda t: 1.4 - .8 * t)); add(lathe('antenna_base', [(0, .018), (.010, .016), (.018, .004), (.019, -.002)], 20, m.black, axis='y')); out[-1].location = G((0, y, -1.10))
    # 引擎蓋上的復古散熱縫
    for i in range(6): z = 1.18 + i * .022; add(ribbon('hood_slot', b.top_path([(x, z) for x in np.linspace(.30, .52, 9)], out=.0002), .007, .0016, m.black, up=(0, 1, 0)))
    return [o for o in out if o]


def mirrors(m, b, doors):
    """方正的復古後視鏡，外殼橘色"""
    for k, s in (('L', 1), ('R', -1)):
        h = np.array(b.skin.cast((s * 3, .865, .68), (-s, 0, 0))[0]); c = h + (s * .115, .080, -.015)
        doors[k].append(shade(sweep('mirror_stem', bez([tuple(h - (s * .02, 0, 0)), tuple(h + (s * .04, .025, 0)), tuple(c - (s * .03, .03, 0))], 8), circle(.013, 14), m.black)))
        rows = []
        for z, q in ((.048, .02), (.047, .72), (.036, .94), (.005, 1), (-.030, 1.0), (-.036, .97)): rows.append([tuple(c + (s * x * q, y * q, z)) for x, y in ((-.080, -.044), (-.088, 0), (-.080, .046), (0, .052), (.080, .046), (.088, 0), (.080, -.044), (0, -.050))])
        doors[k].append(surf('mirror', rows, m.second, close=True)); g = prism('mirror_glass', round_poly([(-.074, -.038), (.074, -.038), (.074, .040), (-.074, .040)], .016), 'z', -.038, -.035, m.chrome); g.location = G(tuple(c)); doors[k].append(g)


def wheel(m, rear):
    """碟盤式輪圈：白色圓碟、像素開孔、橘色外圈"""
    w = TW / 2
    side = [(.235, -w * .80), (.246, -w * .96), (.268, -w * 1.02), (.295, -w * 1.02), (.311, -w * .97), (.320, -w * .88), (.3242, -w * .76)]
    g = [] if LOD == 3 else [q for c in (-.45, 0, .45) for q in ((.325, (c - .06) * w), (.318, (c - .045) * w), (.318, (c + .045) * w), (.325, (c + .06) * w))]
    out = [lathe('tyre', side + g + [(r, -h) for r, h in reversed(side)], SEG, m.rubber), lathe('rim_barrel', [(.235, -w * .80), (.228, -w * .78), (.215, -w * .6), (.212, w * .3), (.226, w * .72), (.235, w * .86), (.239, w * .80)], SEG, m.dark), lathe('rim_ring', [(.205, w * .74), (.206, w * .80), (.225, w * .865), (.2345, w * .87), (.236, w * .80)], SEG, m.second)]
    # 白色圓碟：一圈一圈的面板，開孔以方格留空
    rings = [(.052, .62), (.080, .70), (.108, .755), (.136, .785), (.164, .795), (.192, .785), (.206, .775)]; n = by_lod(60, 60, 30, 20); v, f = [], []
    for r, h in rings: v += [(w * h, math.cos(2 * math.pi * i / n) * r, math.sin(2 * math.pi * i / n) * r) for i in range(n)]
    per = n // 10
    for k in range(len(rings) - 1):
        for i in range(n):
            u = i % per
            hole = (k == 3 and u in (0, 1)) or (k == 2 and u == 0 and per > 2) or (k == 4 and u in (0, 1, 2) and per > 3) if per > 2 else (k == 3 and u == 0)
            if not hole: f.append((k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i))
    d = recalc(obj('rim_disc', v, f, m.white)); mod(d, 'SOLIDIFY', thickness=.007, offset=0)
    if LOD < 2: mod(d, 'BEVEL', width=.0013, segments=2, limit_method='ANGLE', angle_limit=math.radians(50))
    bake(d); out.append(weighted(shade(d)))
    out += [lathe('center_cap', [(0, w * .76), (.026, w * .76), (.034, w * .73), (.052, w * .64), (.056, w * .5)], max(14, SEG // 2), m.black), lathe('cap_ring', [(.036, w * .735), (.040, w * .725), (.040, w * .69)], max(14, SEG // 2), m.second)]
    if FINE: out.append(ring_text(m, 'GALE  G-03   ·   BREEZE 205/55 R18   ·   ', .280, w * 1.022, .018))
    return out + disc_parts(m, rear, .172)


def cabin(m, b, doors):
    c = Cabin(m, b, doors); add = c.add; Y = .20
    c.floor(-1.72, 1.12, Y, .76, [(.34, .42, .66), (-.34, .42, .66), (.34, -.62, .30), (-.34, -.62, .30)])
    add(prism('firewall', [(1.10, Y), (1.11, Y), (1.11, .76), (1.10, .76)], 'x', -c.well(1.1, Y), c.well(1.1, Y), m.trim))
    for s in (1, -1): add(prism('kick', [(.865, Y), (.873, Y), (.873, .74), (.865, .74)], 'x', *sorted((s * .38, s * .77)), m.trim))   # 腳踏兩側封到輪拱
    for s in (1, -1): add(prism('tunnel_side', [(0.865, Y), (1.11, Y), (1.11, 0.74), (0.865, 0.74)], 'x', *sorted((s * 0.38, s * 0.388)), m.trim))
    # 後座：長椅加格紋；行李廂蓋
    bench = [[(x * min(.60, c.half(z, y - .06, .05)), y, z) for x in np.linspace(-1, 1, 13)] for y, z in ((.30, -.60), (.46, -.60), (.505, -.66), (.49, -.95), (.52, -1.06), (.80, -1.17), (1.02, -1.245), (1.05, -1.28), (1.02, -1.32), (.50, -1.24))]
    P = add(surf('rear_seat', bench, m.leather2)); c.add(*stitch([drop(P, [(x, 1.2, z) for z in np.linspace(-.68, -1.02, 40)]) for x in (-.30, -.008, .008, .30)], m, mat=m.orange2))
    for s in (1, -1): add(surf('seat_cell', [[(s * (.30 + x * .22), y + q, z) for x, q in zip((-1, -.92, 0, .92, 1), (-.006, .010, .013, .010, -.006))] for y, z in ((.505, -.69), (.507, -.71), (.495, -.92), (.50, -.94))], m.cloth, 0, 2))
    for s in (1, -1): add(surf('seat_cell', [[(s * (.30 + x * .22), y, z + q) for x, q in zip((-1, -.92, 0, .92, 1), (-.008, .012, .016, .012, -.008))] for y, z in ((.62, -1.092), (.64, -1.100), (.95, -1.205), (.97, -1.213))], m.cloth, 0, 2))
    add(prism('parcel', [(-1.30, .905), (-1.72, .885), (-1.72, .895), (-1.30, .915)], 'x', -.56, .56, m.suede))
    # 儀表台：一整條水平的圓角長板，懸在前擋下方
    D = c.dash([(1.10, .835), (.96, .872), (.80, .892), (.66, .895), (.615, .888), (.600, .868), (.60, .80), (.602, .735), (.63, .70), (.72, .66), (.80, .55)], m.white2, wrap=.06, crown=.004)
    c.add(*stitch([drop(D, [(u * .70, 1.1, .655 - .06 * abs(u) ** 2.4) for u in np.linspace(-1, 1, 90)])], m, mat=m.orange2))
    add(ribbon('dash_line', [(u * .70, .725, .600 - .058 * abs(u) ** 2.4) for u in np.linspace(-1, 1, 41)], .010, .010, m.second))
    # 映像管主螢幕（儀表）：厚外殼、弧面玻璃
    t0 = math.radians(12)
    def crt(at, w, h, tilt, yaw, deep, sc=None, mat=None):
        shell_ = []
        for z, k in ((-.014, 1.0), (.000, 1.045), (.012, 1.05), (.05, 1.0), (deep, .74), (deep + .004, .02)): shell_.append([(x * (w / 2 + .024) * k, y * (h / 2 + .024) * k, z) for x, y in ((-1, -.72), (-1, .72), (-.86, 1), (.86, 1), (1, .72), (1, -.72), (.86, -1), (-.86, -1))])
        o = surf('crt_shell', shell_, mat or m.cream, close=True); o.data.transform(facing().inverted()); o.matrix_basis = Matrix.Translation(G(at)) @ facing(tilt, yaw); add(o)
        fr = prism('crt_mask', round_poly([(-w / 2 - .017, -h / 2 - .017), (w / 2 + .017, -h / 2 - .017), (w / 2 + .017, h / 2 + .017), (-w / 2 - .017, h / 2 + .017)], .022, 8), 'z', -.0158, -.012, m.black); fr.data.transform(facing().inverted()); fr.matrix_basis = Matrix.Translation(G(at)) @ facing(tilt, yaw); add(weighted(shade(fr)))
    at = (.34, .945, .585); crt(at, .205, .132, t0, 0, .17); n = facing(t0) @ Vector((0, 0, .0165)); n = UNG(n)
    c.screen('pano_screen', m.pano, .205, .132, tuple(np.array(at) + n), t0, bezel=.001, bulge=.010, frame=m.black, depth=.004)
    for i, nm in enumerate(('MODE', 'TRIP', 'SET')): c.dial(tuple(np.array(at) + UNG(facing(t0) @ Vector((.1155 + .0, .040 - i * .040, .010)))), .0075, .012, t0, 0, '', cap=m.second)
    # 中央車機：同樣的映像管外殼
    ut, uy = math.radians(14), math.radians(9); ua = (0, .925, .545); crt(ua, .252, .150, ut, uy, .13, mat=m.second)
    e = np.array(ua) + UNG(facing(ut, uy) @ Vector((0, 0, .0215))); c.unit(tuple(e), ut, uy, frame=m.black, bezel=.004)
    # 旋鈕與撥桿：儀表台正面一整排
    for i, nm in enumerate(('FAN', 'TEMP', 'VOL', 'TUNE')): c.dial((-.10 - i * .062, .800, .596 - .01 * (i / 4) ** 2), .0205, .020, math.radians(2), 0, nm, mat=m.cream, cap=m.second if i % 2 else m.metal, turn=(i - 1.5) * .5)
    for i, nm in enumerate(('HAZ', 'FOG', 'DEF', 'WIPE', 'HORN')): c.lever((.115 - i * .037, .800, .598), math.radians(2), 0, .021, .0026, nm, mat=m.second if i == 0 else None)
    # 收音機頻率尺
    c.screen('radio', m.radio, .20, .030, (-.47, .803, .5735), math.radians(2), 0, bezel=.005, frame=m.metal)
    if FINE:
        for i in range(21): q = box('tuner_tick', (.0010, .010 if i % 5 else .015, .0006), (-.375 - i * .0095, .806, .5722), m.black, r=0); add(q)
        for i, s0 in enumerate(('88', '93', '98', '103', '108')): c.text(s0, .008, (-.375 - i * .0475, .7955, .5722), m.black)
    add(box('tuner_needle', (.0018, .024, .0010), (-.46, .803, .5715), m.second, r=0))
    # 出風口：圓形、可轉的葉片
    for x in (.655, -.655):
        q = lathe('vent_ring', [(.030, .010), (.037, .012), (.041, .004), (.041, -.02), (.031, -.02)], 40 if FINE else 18, m.metal, axis='z', closed=True); q.location = G((x, .815, .528)); q.rotation_euler = (0, 0, 0); add(q)
        for i in range(5): add(ribbon('vent_vane', [(x - .029 * math.cos((i - 2) * .45), .815 + (i - 2) * .0115, .525), (x + .029 * math.cos((i - 2) * .45), .815 + (i - 2) * .0115, .525)], .012, .0018, m.black, up=(0, 1, 0)))
    # 中央：懸浮小台、排檔滑桿、杯架
    wd = lambda z: .088; tp = curve([(-.42, .40), (-.10, .405), (.20, .42), (.40, .45), (.56, .49)])
    c.saddle(wd, tp, -.42, .58, Y, m.cream, stitches=False)
    zs = np.linspace(-.02, .46, 14); v = [(sx * .068, tp(z) + .0045, z) for z in zs for sx in (-1, 0, 1)]
    p = recalc(obj('console_plate', v, [(i * 3 + j, i * 3 + j + 1, i * 3 + j + 4, i * 3 + j + 3) for i in range(13) for j in (0, 1)], m.metal)); mod(p, 'SOLIDIFY', thickness=.003, offset=0); mod(p, 'BEVEL', width=.0008, segments=2, limit_method='ANGLE'); bake(p); add(weighted(shade(p)))
    add(ribbon('shift_slot', [(.030, tp(z) + .0068, z) for z in np.linspace(.12, .32, 9)], .012, .0014, m.black, up=(0, 1, 0)))
    add(tube('shifter', [(.030, tp(.26) + .004, .26), (.030, tp(.26) + .05, .254), (.030, tp(.26) + .075, .25)], .0055, m.metal, n=14)); q = lathe('shift_knob', [(0, .020), (.013, .018), (.019, .008), (.019, -.006), (.012, -.016), (.006, -.018)], 32 if FINE else 14, m.second, axis='y'); q.location = G((.030, tp(.26) + .088, .249)); add(q)
    for i, s0 in enumerate('PRND'): c.text(s0, .013, (.052, tp(.31 - i * .055) + .0068, .31 - i * .055), m.black if s0 != 'D' else m.warn, math.pi / 2 - .08)
    for i, nm in enumerate(('ECO', 'SPORT', 'TURBO')): c.key(nm, (-.030, tp(.32 - i * .034) + .009, .32 - i * .034), .050, .024, math.pi / 2 - .08, mat=(m.cream, m.cream, m.second)[i], lit=m.black, size=.0085)
    c.dial((-.028, tp(.17) + .006, .17), .022, .018, math.pi / 2 - .06, 0, 'DRIVE', mat=m.cream, cap=m.second, ring=m.ambient)
    for z in (.05, -.045):
        q = lathe('cup', [(.030, -.045), (.033, .0), (.037, .003), (.040, .0)], 32 if FINE else 14, m.metal, axis='y'); q.location = G((0, tp(z) + .006, z)); add(q)
    for x in (-.34, .34): n0 = len(c.out); c.seat(x, (.055, .06), shell=m.cream, pad=m.leather2, cell=m.cloth, thread=m.orange2, k=.97, bolster=.55, cells='plain', headrest=True, thick=.026, badge=None)
    c.node('seat_driver', (.34, Y, 0), n0)
    c.wheel((.34, .738, .375), 24, .178, .0135, spokes=2, mats=(m.cream2, m.metal), hub=.052, hub_mat=m.cream, name='GALE', marker=m.second, keys=(('VOL', .090, 0, m.warn), ('NAV', -.090, 0, m.warn)))
    # 方向盤柱的長撥桿
    for s in (1, -1): add(tube('stalk', [(.34 + s * .03, .73, .43), (.34 + s * .12, .748, .415), (.34 + s * .155, .753, .41)], .0055, m.metal, n=12)); q = lathe('stalk_end', [(0, .014), (.009, .010), (.010, -.012)], 16, m.second, axis='x'); q.location = G((.34 + s * .160, .754, .409)); add(q)
    c.door_cards(DOOR, WINDOW, (.42, 1.2), (-.30, .66, .62), mat=m.white2, second=m.leather2, strip=m.ambient, blade=m.second)
    c.pedals([(.40, .10, .30), (.25, .055, .30)], .90, m.metal)
    c.mounts(floor=Y + .01, hip=(.34, .444, -.168), recline=20, wheel=dict(at=(.34, .738, .375), lean=24, r=.178, tube=.0135), pedals=dict(brake=(.40, .30, .90), throttle=(.25, .30, .90)), footrest=(.52, .30, .90))
    # 車頂燈、遮陽板、後視鏡
    y = b.skin.top(0, .13) - .035; add(box('dome', (.10, .014, .06), (0, y, .06), m.cream, r=.006), box('dome_lamp', (.07, .006, .035), (0, y - .009, .06), m.ambient, r=.003))
    for s in (1, -1): add(box('visor', (.36, .010, .13), (s * .33, b.skin.top(s * .33, .16) - .045, .15), m.white2, r=.005, rot=(.22, 0, 0)))
    add(box('mirror_inner', (.20, .052, .016), (0, y - .055, .20), m.black, r=.008, seg=4), box('mirror_inner_glass', (.188, .042, .002), (0, y - .055, .1905), m.chrome, r=.001)); add(tube('mirror_inner_stem', [(0, y - .004, .214), (0, y - .04, .21)], .005, m.metal, n=10))
    # 儀表台上的小風車擺飾
    q = lathe('toy_base', [(0, .010), (.014, .009), (.018, 0)], 20, m.second, axis='y'); q.location = G((-.42, .908, .70)); add(q, tube('toy_pole', [(-.42, .905, .70), (-.42, .975, .70)], .0016, m.metal, n=8))
    for i in range(4):
        a = i * math.pi / 2 + .3; pt = lambda r, q, dz: (-.42 + math.cos(a + q) * r, 0.975 + math.sin(a + q) * r, .697 + dz); o = obj('toy_blade', [pt(.001, 0, 0), pt(.030, 0, 0), pt(.022, .75, -.006)], [(0, 1, 2)], m.second if i % 2 else m.cream); mod(o, 'SOLIDIFY', thickness=.0008, offset=0); bake(o); add(o)
    c.done()


THEME = dict(neon=(1, .93, .80), drl='drl_white', ambient=AMB, second=((.80, .165, .012), .34, .05, .9, .04), plaid=((.055, .050, .046), (.42, .13, .03), (.62, .58, .50)), set=dict(
    paint=dict(name='paint_upper', color=(.72, .70, .66), rough=.28, metal=.12, coat=1, coat_rough=.03), white=dict(name='wheel_white', color=(.70, .69, .66), rough=.32, coat=.6), pix=dict(name='pixel_off', color=(.030, .030, .033), rough=.35),
    black=dict(name='trim_black', color=(.018, .018, .019), rough=.55), cream=dict(name='cream', color=(.52, .47, .38), rough=.42, coat=.15), cream2=dict(name='cream_grip', color=(.42, .37, .29), rough=.6), radio=dict(name='radio', color=(.5, .32, .12), rough=.4, emit=(1, .55, .16), power=.8),
    chrome=dict(name='chrome', color=(.75, .76, .78), rough=.06, metal=1), orange2=dict(name='stitch', color=(.80, .20, .03), rough=.7), stitch=dict(name='stitch2', color=(.80, .20, .03), rough=.7), caliper=dict(name='caliper', color=(.75, .16, .015), rough=.35, coat=.8),
    label=dict(name='label', color=(.10, .08, .06), rough=.5), amber=dict(name='indicator', color=(.5, .14, .01), rough=.3, emit=(1, .35, .02), power=.35)))


def build():
    reset(); m = Mats(THEME)
    m.leather2.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.115, .062, .034, 1)
    m.white2 = m.leather.copy(); m.white2.name = 'leather_cream'; m.white2.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (.36, .32, .255, 1); m.white2['tile'] = .11
    b = body(m); doors = {'L': [], 'R': []}
    loose = lights(m, b) + trim(m, b); mirrors(m, b, doors)
    wiper_pair(m, b, [(.50, .985), (-.06, 1.045)], arm=.27, blade=.50, back=.30); put_calipers(m, SPEC, 'GALE', .152); put_wheels(m, SPEC, lambda r: wheel(m, r)); say('外觀零件')
    if '--no-cabin' not in ARGV: cabin(m, b, doors); say('內裝')
    assemble(m, b, loose, doors, (.80, .60, .89))
    return m, b


def opened():
    for k, s in (('L', 1), ('R', -1)): bpy.data.objects[f'door_{k}_hinge'].rotation_euler = (0, 0, s * math.radians(58))


VIEWS = {'open': opened, 'fov': .92, 'lift': .08, 'fill': [((0, 1.22, .1), (1, .85, .65), 1.0)], 'cabin': {'cabin': ((.34, 1.15, -.16), (.10, .86, .72), 15), 'cabin_wide': ((-.42, 1.18, -.42), (.12, .68, .6), 17), 'cabin_seat': ((-.05, 1.12, .48), (.05, .56, -.6), 17), 'cabin_detail': ((.10, 1.02, .10), (-.04, .80, .55), 22)}}
if __name__ == '__main__': run(build, VIEWS, 'gale')
