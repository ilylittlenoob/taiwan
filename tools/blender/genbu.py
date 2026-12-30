"""
玄武 Genbu：原創的裝甲越野車，混合動力四驅。碳灰裝甲、車頂燈排、可升降懸吊（遊戲依驅動模式改變車高）。
用法同 yoruha.py：python tools/blender/genbu.py [--lod 0..3] [--out 檔.glb] [--blend 檔] [--shots 資料夾 --views a,b --draft --open]
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from car import *

GRN = (.25, 1, .55); AMB = (1, .50, .08)
SPEC = dict(
    axle=1.46, r=.425, tx=.845, tw=.30, half=.97, low=.36, arrow=(.17, .09), end=.95,
    z=[2.33, 2.27, 2.10, 1.86, 1.64, 1.46, 1.28, 1.10, .92, .66, .40, .16, -.20, -.60, -1.0, -1.30, -1.50, -1.72, -1.94, -2.06, -2.18, -2.31, -2.37],
    lines={
        'center': [(2.33, 0, 1.12), (1.9, 0, 1.195), (1.4, 0, 1.235), (1.10, 0, 1.26), (.80, 0, 1.52), (.46, 0, 1.785), (.16, 0, 1.865), (-.5, 0, 1.89), (-1.4, 0, 1.865), (-1.94, 0, 1.81), (-2.10, 0, 1.62), (-2.30, 0, 1.22), (-2.37, 0, 1.10)],
        'inner': [(2.33, .30, 1.12), (1.10, .36, 1.255), (.80, .36, 1.515), (.46, .35, 1.78), (.16, .35, 1.86), (-.5, .35, 1.885), (-1.4, .35, 1.86), (-1.94, .35, 1.805), (-2.10, .36, 1.615), (-2.30, .37, 1.215), (-2.37, .37, 1.095)],
        'rail': [(2.33, .55, 1.11), (1.4, .66, 1.215), (1.12, .73, 1.225), (.80, .725, 1.46), (.46, .69, 1.70), (.16, .672, 1.775), (-.5, .668, 1.80), (-1.4, .66, 1.775), (-1.94, .65, 1.72), (-2.10, .67, 1.55), (-2.30, .71, 1.18), (-2.37, .70, 1.08)],
        'belt': [(2.33, .70, 1.09), (1.4, .80, 1.19), (1.12, .845, 1.205), (.5, .865, 1.215), (-1.4, .865, 1.245), (-2.0, .85, 1.245), (-2.30, .81, 1.16), (-2.37, .79, 1.07)],
        'crest': [(2.33, .80, 1.06), (1.9, .87, 1.135), (1.46, .895, 1.165), (.9, .90, 1.17), (-1.46, .91, 1.20), (-2.0, .895, 1.195), (-2.37, .84, 1.05)],
        'shoulder': [(2.33, .875, .98), (1.9, .94, 1.04), (1.46, .965, 1.06), (.9, .935, 1.05), (0, .93, 1.06), (-.9, .94, 1.07), (-1.46, .975, 1.085), (-1.95, .95, 1.075), (-2.37, .885, .99)],
        'mid': [(2.33, .895, .80), (1.46, .985, .82), (.8, .95, .79), (-.8, .95, .79), (-1.46, .99, .83), (-2.37, .90, .82)],
        'low': [(2.33, .87, .60), (1.46, .965, .56), (.8, .935, .52), (-.8, .935, .52), (-1.46, .97, .57), (-2.37, .87, .62)],
        'rocker': [(2.33, .77, .50), (1.46, .90, .42), (-1.46, .90, .42), (-2.37, .77, .53)],
        'under': [(2.33, .4, .48), (1.46, .5, .38), (-1.46, .5, .38), (-2.37, .4, .51)],
        'keel': [(2.33, 0, .475), (1.46, 0, .375), (-1.46, 0, .375), (-2.37, 0, .505)],
    },
    chin={'shoulder': -.01, 'mid': .0, 'low': .05, 'rocker': .13, 'under': .16, 'keel': .16}, cut={'mid': .0, 'low': .05, 'rocker': .13, 'under': .16, 'keel': .16},
    crease={'crest': .85, 'shoulder': .92, 'mid': .55, 'low': .85, 'rocker': .9, 'rail': .8, 'belt': .75}, ring={7: .8, 11: .55, 18: .7})
A, R, TX, TW = SPEC['axle'], SPEC['r'], SPEC['tx'], SPEC['tw']
RAIL_Y, RAIL_X, BELT_Y = feature(SPEC, 'rail'), feature(SPEC, 'rail', 'x'), feature(SPEC, 'belt')

DOOR = tidy(round_poly(along(RAIL_Y, 1.03, .06, 20, -.006) + [(-.03, 1.76), (-.045, 1.2), (-.045, .545), (.80, .545), (.90, .66), (1.045, .93), (1.06, 1.17)], [0] * 21 + [.03, .2, .05, .05, .05, .05, .03], 4))
WINDOW = tidy(round_poly(along(RAIL_Y, .93, .08, 16, -.048) + [(.02, 1.70), (.01, 1.30)] + [(z, 1.285) for z in np.linspace(.06, .99, 10)], [0] * 17 + [.03, .035] + [0] * 10, 4))
RDOOR = tidy(round_poly(along(RAIL_Y, -.055, -.92, 12, -.006) + [(-.99, 1.74), (-1.05, 1.18), (-1.00, .96), (-.88, .72), (-.80, .545), (-.055, .545)], [0] * 13 + [.04, .06, .06, .06, .05, .05], 4))
RWIN = tidy(round_poly(along(RAIL_Y, -.12, -.90, 10, -.048) + [(-.965, 1.70), (-.985, 1.295), (-.11, 1.285)], [0] * 11 + [.04, .04, .03], 4))
QUARTER = round_poly([(-1.13, 1.715), (-1.70, 1.685), (-1.84, 1.60), (-1.80, 1.31), (-1.13, 1.30)], [.03, .06, .06, .05, .03])
WIND = windshield(RAIL_X, 1.065, .47, .035, .010, .050)
BACK = round_poly([(-.52, 1.60), (.52, 1.60), (.55, 1.305), (-.55, 1.305)], .035)
HOOD = round_poly([(-.66, 1.155), (.66, 1.155), (.66, 1.45), (.60, 2.12), (-.60, 2.12), (-.66, 1.45)], .035)
FACE = round_poly([(-.80, .845), (.80, .845), (.76, 1.03), (-.76, 1.03)], .025)       # 前臉：一整道內凹的裝甲縫
TAILS = round_poly([(.66, .86), (.84, .86), (.81, 1.02), (.64, 1.02)], .015)


def body(m):
    b = Shell(m, SPEC, wall=.020)
    b.glass(tops=[('windshield', WIND, (1.0, 2.0))], sides=[('door_glass', WINDOW, (.45, 1.2)), ('rear_window', RWIN, (.45, 1.2)), ('quarter_glass', QUARTER, (.45, 1.2))], backs=[('rear_glass', BACK, (-2.6, -1.8))])
    b.hole(FACE, 'z', (1.9, 2.7)); b.hole(TAILS, 'z', (-2.7, -2.05), True)
    b.doors(DOOR, (.45, 1.3)); b.take('hood', HOOD, 'y', (.9, 1.5))
    for k, s in (('L', 1), ('R', -1)): b.take(f'rear_door_{k}', RDOOR, 'x', (.45, 1.3) if s > 0 else (-1.3, -.45))
    b.seams([[(1.90, .72), (2.02, .745), (2.6, .745)], [(-1.94, .74), (-2.05, .755), (-2.7, .755)]], (.5, 1.3))
    gate = [(-.66, 1.70), (.66, 1.70), (.76, 1.24), (.78, .77), (-.78, .77), (-.76, 1.24)]; p = round_poly(gate, .03)
    boolean(b.shell, boolean(prism('s', offset_poly(p, GAP / 2), 'z', -2.7, -1.92), prism('s', offset_poly(p, -GAP / 2), 'z', -2.8, -1.8)))
    b.take('fuel_door', round_poly([(-1.60, 1.12), (-1.42, 1.12), (-1.42, .985), (-1.60, .985)], .015), 'x', (.7, 1.3)); b.finish(); return b


def plate(b, name, pts, axis, mat, out=.013, t=.012, s=1, r=.012, step=.03, bolts=True, bevel=.0035):
    """貼著曲面的裝甲板：厚邊、倒角、四周螺栓"""
    p = round_poly(pts, r); o = b.panel(name, p, axis, mat, out=out, t=t, s=s, step=step); mod(o, 'BEVEL', width=bevel, segments=2 if FINE else 1, limit_method='ANGLE', angle_limit=math.radians(48)); bake(o); q = [weighted(o)]
    if bolts: q += b.bolts(offset_poly(pts, -.026), s, .0065, .004, axis=axis, out=out)
    return q


def armour(m, b):
    out = []; S = b.skin
    for s in (1, -1):
        # 輪拱：多邊形的厚護板
        for z in (A, -A):
            a = np.radians([-20, 24, 58, 90, 122, 156, 200] if z > 0 else [-20, 24, 58, 90, 122, 156, 200]); r0, r1 = R + .058, R + .150
            I = [(z + math.cos(q) * r0 / math.cos(math.radians(8)), R + math.sin(q) * r0) for q in np.linspace(a[0], a[-1], 25)]; O = [(z + math.cos(q) * r1 * 1.03, R + math.sin(q) * r1 * 1.03) for q in a]
            floor = lambda x, y: next((q for q in np.arange(max(y, .40), .75, .01) if S.cast((3 * s, q - .012, x), (-s, 0, 0))), y)   # 車身下緣以下沒有曲面可貼
            O = [(x, float(floor(x, y))) for x, y in O]; I = [(x, float(floor(x, y))) for x, y in I]
            o = b.panel('fender_armour', O + I[::-1], 'x', m.second, out=.040, t=.036, s=s, step=.026); mod(o, 'BEVEL', width=.006, segments=2 if FINE else 1, limit_method='ANGLE', angle_limit=math.radians(48)); bake(o); out.append(weighted(o))
            out += b.bolts([(z + math.cos(q) * (R + .112), R + math.sin(q) * (R + .112)) for q in np.radians([10, 41, 74, 106, 139, 170])], s, .008, .005, out=.040)
        out += plate(b, 'door_armour', [(.03, .60), (.80, .60), (.90, .74), (.95, .90), (.90, .985), (.03, .985)], 'x', m.armour, s=s)
        out += plate(b, 'door_armour', [(-.13, .60), (-.76, .60), (-.90, .85), (-.95, .985), (-.13, .985)], 'x', m.armour, s=s)
        out += plate(b, 'quarter_armour', [(-1.98, .83), (-2.16, .83), (-2.16, 1.10), (-1.98, 1.13)], 'x', m.armour, s=s, bolts=False)
        # 車門把手、鉸鏈
        for z in (.06, -.86):
            p = b.side_path([(z + .02 + q * .12, 1.10) for q in np.linspace(0, 1, 5)], s, out=.012); out.append(ribbon('door_handle', p, .024, .016, m.black, up=(0, 1, 0)))
        for z, y in ((1.02, 1.10), (1.0, .88), (-.075, 1.10), (-.075, .68)): out += [tube('hinge', b.side_path([(z, y - .028), (z, y + .028)], s, out=.008), .010, m.black, n=12)]
        # 側踏：鋼管與防滑板
        x = s * .985; out.append(tube('rock_slider', bez([(s * .86, .43, .90), (x, .400, .82), (x, .398, 0), (x, .400, -.82), (s * .86, .43, -.90)], 8), .030, m.black, n=by_lod(18, 14, 8, 6)))
        out.append(box('step', (.13, .014, 1.50), (s * .925, .427, 0), m.metal2, r=.004))
        if FINE:
            v = [box('step_grip', (.10, .004, .010), (s * .925, .436, -.70 + i * .05), m.black, r=.001, seg=1) for i in range(29)]; out.append(join('step_grip', v))
    # 引擎蓋：中央隆起板、左右散熱窗
    out += plate(b, 'hood_armour', [(-.30, 1.22), (.30, 1.22), (.36, 1.50), (.28, 2.06), (-.28, 2.06), (-.36, 1.50)], 'y', m.armour, out=.020, t=.020)
    for s in (1, -1):
        for i in range(5):
            z = 1.62 + i * .055; out.append(weighted(shade(sweep('hood_louver', [(x, S.top(x, z) + .008, z) for x in np.linspace(s * .40, s * .55, 5)], [(-.020, -.010), (.020, .012), (.024, .008), (-.014, -.014)], m.black))))
    # 車頂平台：骨架、橫桿、備用油桶座
    yr = lambda x, z: S.top(x, z)
    for s in (1, -1):
        rail = [(s * .585, yr(s * .585, z) + .070, z) for z in np.linspace(.02, -1.80, 12)]; out.append(tube('roof_rail', rail, .017, m.black, n=by_lod(14, 12, 8, 5)))
        for z in (-.05, -.62, -1.18, -1.72): out.append(tube('roof_post', [(s * .60, yr(s * .60, z) - .008, z), (s * .588, yr(s * .588, z) + .066, z)], .013, m.black, n=10))
    for z in np.linspace(-.20, -1.76, by_lod(10, 10, 7, 5)): out.append(ribbon('roof_bar', [(x, yr(x, z) + .066, z) for x in np.linspace(-.58, .58, 9)], .050, .014, m.black, up=(0, 1, 0)))
    # 平台上：救援板與硬殼箱
    for i in range(2): out.append(box('recovery_board', (.27, .016, 1.05), (.36, yr(.36, -1.2) + .090 + i * .022, -1.18), m.orange, r=.006, seg=2))
    if FINE: out.append(join('board_stud', [lathe('stud', [(0, .008), (.006, .007), (.011, 0)], 8, m.orange, axis='y') for _ in range(0)] + [_at(lathe('stud', [(0, .008), (.006, .007), (.011, 0)], 8, m.orange, axis='y'), (.27 + (i % 4) * .06, yr(.36, -1.2) + .1195, -.76 - (i // 4) * .07)) for i in range(48)]))
    c = (-.30, yr(-.30, -1.22) + .155, -1.24); rows = [[(c[0] + x * .27 * k, c[1] + y, c[2] + z * .34 * k) for x, z in ((-1, -.8), (-1, .8), (-.8, 1), (.8, 1), (1, .8), (1, -.8), (.8, -1), (-.8, -1))] for y, k in ((-.080, .02), (-.080, .94), (-.07, 1), (.012, 1), (.014, .985), (.020, .985), (.022, 1), (.066, 1), (.080, .94), (.080, .02))]
    out.append(surf('cargo_case', rows, m.armour, close=True, levels=by_lod(2, 2, 1, 0)))
    for s in (1, -1): out.append(box('case_latch', (.045, .05, .014), (c[0] + s * .13, c[1] + .012, c[2] - .345), m.metal, r=.003))
    # 涉水呼吸管（副駕側）
    q = [(-.955, 1.04, 1.12), (-.985, 1.16, 1.08), (-.955, 1.30, .98), (-.865, 1.52, .78), (-.800, 1.74, .56), (-.785, 1.90, .50)]; out.append(shade(sweep('snorkel', bez(q, by_lod(8, 6, 4, 2)), round_poly([(-.032, -.040), (.032, -.040), (.032, .040), (-.032, .040)], .018, 3), m.black, up=(1, 0, 0))))
    out.append(surf('snorkel_head', [[(-.785 + x * k, 1.90 + y, .50 + z * k) for x, z in ((-.045, -.05), (-.045, .07), (0, .085), (.045, .07), (.045, -.05), (0, -.06))] for y, k in ((0, .7), (.02, 1), (.11, 1.05), (.13, .9), (.131, .02))], m.black, close=True))
    return [o for o in out if o]


def _at(o, p): o.location = G(p); return o


def lights(m, b):
    out = []; add = out.append; S = b.skin
    out += [duct(b, 'face_duct', FACE, 'z', .10, m.black), b.panel('face_back', offset_poly(FACE, .004), 'z', m.trim, out=-.075, t=.003)]
    zf = lambda x, y=.94: S.cast((x, y, 4), (0, 0, -1))[0][2]
    # 中央裝甲格柵：斜的直板
    for i in range(-7, 8):
        x = i * .058; add(weighted(shade(recalc(prism('grille_bar', round_poly([(zf(x) - .016, 1.02), (zf(x) - .066, 1.02), (zf(x) - .070, .855), (zf(x) - .030, .855)], .004), 'x', x - .008, x + .008, m.second)))))
    for s in (1, -1):
        for i in range(3):   # 方形燈組：每側三顆，外框是六角
            x = s * (.505 + i * .088); z = zf(x) - .034 - (.005 * i)
            hexa = [(math.cos(a) * .040, math.sin(a) * .046) for a in np.radians([0, 60, 120, 180, 240, 300])]
            o = prism('lamp_bezel', [(x + a, .938 + c) for a, c in hexa], 'z', z - .035, z, m.gun); boolean(o, prism('c', [(x + a * .84, .938 + c * .84) for a, c in hexa], 'z', z - .020, z + .05)); mod(o, 'BEVEL', width=.002, segments=2, limit_method='ANGLE'); bake(o); add(weighted(shade(o)))
            q = lathe('headlight', [(0, .012), (.012, .010), (.024, .003), (.030, -.006)], max(12, SEG // 2), m.lens, axis='z'); q.location = G((x, .938, z - .010)); add(q)
        add(ribbon('drl', b.front_path([(s * x, y) for x, y in ((.445, 1.012), (.60, 1.012), (.735, 1.008), (.768, .97), (.782, .90), (.784, .862))], out=-.014), .009, .008, m.drl))
        add(ribbon('indicator', b.front_path([(s * x, .862) for x in np.linspace(.56, .755, 7)], out=-.018), .010, .008, m.amber))
        T = TAILS if s > 0 else flip(TAILS)
        out += [duct(b, 'tail_duct', T, 'z', .05, m.black, s=-1), b.panel('tail_back', offset_poly(T, .003), 'z', m.trim, out=-.040, t=.003, s=-1)]
        for i in range(4):
            y = .885 + i * .037; mt = (m.reverse, m.amber, m.tail, m.tail)[i]; add(ribbon('tail', b.front_path([(s * x, y) for x in np.linspace(.672 - .003 * i, .815 - .004 * i, 7)], out=-.018, back=True), .020, .012, mt))
    # 車頂燈排：八顆獨立燈
    y0 = S.top(0, .20) + .062; z0 = .235
    bar = [(x, y0 - .060 * (x / .60) ** 2 * .55, z0 - .10 * (x / .60) ** 2) for x in np.linspace(-.60, .60, 25)]
    add(weighted(shade(sweep('lightbar', bar, round_poly([(-.050, -.038), (.030, -.038), (.046, -.020), (.046, .024), (.026, .038), (-.050, .034)], .008, 3), m.black))))
    for i in range(8):
        x = -.525 + i * .15; y, z = y0 - .033 * (x / .6) ** 2, z0 - .10 * (x / .60) ** 2
        r = box('bar_bezel', (.130, .056, .012), (x, y, z + .047), m.gun, r=.008, seg=3, rot=(0, math.atan(.333 * x) * -1 * -1, 0)); add(r)
        for e in (-.032, 0, .032): q = lathe('headlight', [(0, .007), (.008, .006), (.0145, .001)], 20 if FINE else 10, m.lens, axis='z'); q.location = G((x + e, y, z + .0535 - .33 * x * e)); add(q)
    for s in (1, -1): add(weighted(shade(prism('bar_foot', round_poly([(.30, y0 - .15), (.12, y0 - .13), (.17, y0 - .02), (.26, y0 - .02)], .01), 'x', s * .50 - .008, s * .50 + .008, m.black))))
    out += [front_text(m, b, 'GENBU', .060, 1.066, m.metal, .002), rear_text(m, b, 'G E N B U', .050, .98, m.metal, .002), *number_plate(m, b, 'GNB·2087', .855)]
    return [o for o in out if o]


def bumpers(m, b):
    out = []; add = out.append
    # 前保險桿：鋼板折面，鉸盤在中間
    def bar(back):
        s = -1 if back else 1; xs = np.linspace(-.90, .90, 31); prof = [(-.10, .740), (.055, .730), (.095, .690), (.085, .600), (.030, .520), (-.10, .505)]
        z0 = 2.36 if not back else 2.40
        f = lambda x: z0 - .10 * max(0, abs(x) - .45) / .45 - .16 * smooth(.62, .90, abs(x)); up = lambda x: .08 * smooth(.60, .90, abs(x))
        n = len(prof); v = [(x, y + (up(x) if y < .65 else 0), s * (f(x) + d)) for x in xs for d, y in prof]
        o = recalc(obj('bumper', v, [(i * n + j, i * n + (j + 1) % n, (i + 1) * n + (j + 1) % n, (i + 1) * n + j) for i in range(30) for j in range(n)] + [tuple(range(n)), tuple(range(30 * n, 31 * n))], m.second)); mod(o, 'BEVEL', width=.006, segments=2 if FINE else 1, limit_method='ANGLE', angle_limit=math.radians(25)); bake(o); return weighted(shade(o))
    f, r = bar(False), bar(True)
    boolean(f, prism('c', round_poly([(-.21, .575), (.21, .575), (.21, .70), (-.21, .70)], .015), 'z', 2.30, 2.7)); add(weighted(shade(f))); add(r)
    add(box('winch_bay', (.44, .15, .02), (0, .637, 2.315), m.liner, r=.002))
    drum = lathe('winch', [(0, -.15), (.050, -.15), (.050, -.135), (.034, -.13), *[(.036 + .003 * (i % 2), -.12 + i * .010) for i in range(25)], (.034, .13), (.050, .135), (.050, .15), (0, .15)], 32 if FINE else 14, m.metal); drum.location = G((0, .640, 2.375)); add(drum)
    add(weighted(shade(prism('fairlead', round_poly([(-.10, .60), (.10, .60), (.10, .675), (-.10, .675)], .02), 'z', 2.45, 2.465, m.metal))))
    out += wire('winch_rope', [(0, .64, 2.42), (0, .638, 2.47), (.03, .60, 2.485), (.05, .565, 2.478)], .006, m.orange)
    add(tube('hook', bez([(.05, .575, 2.478), (.05, .545, 2.485), (.068, .525, 2.485), (.088, .54, 2.485), (.084, .562, 2.485)], 6), .007, m.metal, n=12))
    for back in (0, 1):
        s = -1 if back else 1; zz = 2.45 if not back else 2.49
        for x in (.36, -.36):   # D 形環
            add(weighted(shade(prism('tow_lug', round_poly([(s * (zz - .06), .60), (s * (zz + .03), .60), (s * (zz + .03), .65), (s * (zz - .06), .66)], .012), 'x', x - .010, x + .010, m.gun))))
            add(tube('shackle', bez([(x - .028, .625, s * (zz + .010)), (x - .034, .585, s * (zz + .030)), (x, .550, s * (zz + .045)), (x + .034, .585, s * (zz + .030)), (x + .028, .625, s * (zz + .010))], 6), .0095, m.orange, n=12)); add(tube('shackle_pin', [(x - .042, .625, s * (zz + .010)), (x + .042, .625, s * (zz + .010))], .008, m.metal, n=10))
        for x in (.66, -.66):   # 霧燈／倒車燈
            q = lathe('fog', [(0, .010), (.014, .008), (.026, .0)], 28 if FINE else 12, m.lens if not back else m.reverse, axis='z'); k = lathe('fog_bezel', [(.026, .004), (.033, .006), (.036, -.03), (.026, -.03)], 28 if FINE else 12, m.gun, axis='z', closed=True)
            zq = (2.36 if not back else 2.40) - .10 * .21 / .45 - .16 * smooth(.62, .90, .66) + .098
            for o in (q, k):
                if back: o.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
                o.location = G((x, .655, s * zq)); add(o)
    # 護板：前後底盤
    for a, c, y0, y1 in ((2.36, 1.98, .50, .375), (-2.38, -2.0, .52, .385)): add(weighted(shade(prism('skid', [(a, y0), (c, y1), (c, y1 - .010), (a, y0 - .010)], 'x', -.44, .44, m.metal2))))
    # 尾門備胎架（只有架子與裝甲蓋）
    z = b.skin.cast((0, 1.05, -4), (0, 0, 1))[0][2]
    for x in (.45, -.45): out += b.bolts([(x, 1.16), (x, .80)], -1, .010, .006, axis='z', out=0)
    add(tube('ladder', [(.60, 1.22, z + .02), (.60, 1.20, z - .05), (.60, .80, z - .06), (.60, .78, z + .01)], .011, m.black, n=12)); add(tube('ladder', [(.44, 1.22, z + .02), (.44, 1.20, z - .05), (.44, .80, z - .06), (.44, .78, z + .01)], .011, m.black, n=12))
    for y in (.90, 1.0, 1.10): add(tube('ladder', [(.44, y, z - .055), (.60, y, z - .055)], .009, m.black, n=12))
    # 尾管（右側斜出）
    t = lathe('tailpipe', [(.030, 0), (.036, -.003), (.037, .01), (.037, .22), (.031, .22), (.031, .02)], 36 if FINE else 14, m.gun, axis='z', closed=True); t.location = G((-.52, .468, -2.415)); add(t); u = lathe('tailpipe_in', [(0, .10), (.031, .10)], 18, m.liner, axis='z'); u.location = G((-.52, .468, -2.415)); add(u); empty('exhaust', (-.52, .468, -2.42))
    # 看得到的懸吊：叉臂、避震、傳動軸
    for z in (A, -A):
        for s in (1, -1):
            add(tube('wishbone', bez([(s * .32, .42, z + .20), (s * .55, .40, z + .06), (s * .66, .395, z)], 5), .018, m.black, n=10)); add(tube('wishbone', bez([(s * .32, .42, z - .20), (s * .55, .40, z - .06), (s * .66, .395, z)], 5), .018, m.black, n=10))
            coil = [(s * (.60 - .10 * t) + math.cos(t * 2 * math.pi * 7) * .045, .42 + .34 * t, z + .09 + math.sin(t * 2 * math.pi * 7) * .045) for t in np.linspace(0, 1, by_lod(170, 110, 50, 24))]; add(tube('coil', coil, .0075, m.orange, n=by_lod(9, 7, 5, 4))); add(tube('damper', [(s * .60, .42, z + .09), (s * .50, .76, z + .09)], .024, m.metal, n=14)); add(tube('axle', [(s * .15, .425, z), (s * .68, .425, z)], .022, m.gun, n=12))
    return [o for o in out if o]


def mirrors(m, b, doors):
    for k, s in (('L', 1), ('R', -1)):
        h = np.array(b.skin.cast((s * 3, 1.225, .80), (-s, 0, 0))[0]); c = h + (s * .165, .10, -.01)
        for dy in (-.0, .035): doors[k].append(tube('mirror_stem', bez([tuple(h + (-s * .02, dy, 0)), tuple(h + (s * .07, dy + .03, 0)), tuple(c + (-s * .05, dy - .02, 0))], 6), .010, m.black, n=12))
        rows = [[tuple(c + (s * x * q, y * q, z)) for x, y in ((-.075, -.11), (-.082, 0), (-.070, .11), (0, .118), (.070, .105), (.082, 0), (.072, -.105), (0, -.115))] for z, q in ((.050, .02), (.048, .80), (.030, .97), (0, 1), (-.030, 1.0), (-.038, .97))]
        doors[k].append(surf('mirror', rows, m.second, close=True, levels=by_lod(2, 2, 1, 1))); g = prism('mirror_glass', round_poly([(-.066, -.095), (.066, -.092), (.064, .092), (-.062, .097)], .016), 'z', -.040, -.037, m.chrome)
        if s < 0: g.data.transform(Matrix.Scale(-1, 4, (1, 0, 0))); g.data.flip_normals()
        g.location = G(tuple(c)); doors[k].append(g); doors[k].append(ribbon('mirror_led', [tuple(c + (s * .083, y, .012)) for y in np.linspace(-.06, .06, 7)], .004, .010, m.amber, up=(1, 0, 0)))


def wheel(m, rear):
    """防脫圈輪圈＋越野胎：胎塊是真的幾何"""
    w = TW / 2; rr = .262
    side = [(rr, -w * .78), (rr + .012, -w * .94), (.300, -w * 1.02), (.350, -w * 1.03), (.385, -w * .98), (.402, -w * .90), (.406, -w * .80)]
    out = [lathe('tyre', side + [(r, -h) for r, h in reversed(side)], SEG, m.rubber)]
    n = by_lod(34, 34, 26, 18); v, f = [], []
    def lug(a, da, x0, x1, skew, r0, r1):
        i = len(v)
        for r, k in ((r0, 1.0), (r1, .86)):
            for x, e in ((x0, -1), (x1, -1), (x1, 1), (x0, 1)):
                xm, hx = (x0 + x1) / 2, (x - (x0 + x1) / 2) * k; q = a + e * da / 2 * k + skew * (x - xm); v.append((xm + hx, math.cos(q) * r, math.sin(q) * r))
        f.extend([(i + 4, i + 5, i + 6, i + 7), (i, i + 1, i + 5, i + 4), (i + 1, i + 2, i + 6, i + 5), (i + 2, i + 3, i + 7, i + 6), (i + 3, i, i + 4, i + 7)])
    P = 2 * math.pi / n
    for i in range(n):
        a = i * P
        lug(a, P * .62, w * .60, w * 1.00, .5, .398, .425); lug(a + P / 2, P * .62, -w * 1.00, -w * .60, .5, .398, .425)
        lug(a + P * .25, P * .58, w * .08, w * .50, -1.6, .400, .4245); lug(a + P * .75, P * .58, -w * .50, -w * .08, -1.6, .400, .4245)
        lug(a, P * .5, w * .96, w * 1.05, 0, .345 + .012 * (i % 2), .402) if FINE else None
    t = recalc(obj('tyre_lug', v, f, m.rubber)); mod(t, 'BEVEL', width=.0022, segments=1, limit_method='ANGLE') if LOD == 0 else None; bake(t); out.append(weighted(shade(t)))
    out += [lathe('rim_barrel', [(rr, -w * .78), (rr - .01, -w * .76), (.235, -w * .5), (.228, w * .1), (.236, w * .60), (rr - .008, w * .82)], SEG, m.dark), lathe('beadlock', [(.226, w * .80), (.228, w * .90), (.236, w * .935), (.258, w * .935), (.268, w * .90), (.270, w * .80)], SEG, m.gun)]
    sp = []
    for i in range(8):
        a = 2 * math.pi * i / 8; vs = []; st = by_lod(6, 5, 3, 2)
        for k in range(st + 1):
            t = k / st; r = .060 + .172 * t; hw = .030 - .006 * t; x0 = w * (.52 + .26 * t - .10 * math.sin(math.pi * t))
            for u, h in ((-1, -.026), (-.86, 0), (-.30, 0), (0, -.008), (.30, 0), (.86, 0), (1, -.026)): vs.append((x0 + h, math.cos(a) * r - math.sin(a) * u * hw, math.sin(a) * r + math.cos(a) * u * hw))
        sp.append(weighted(shade(recalc(obj('spoke', vs, [(k * 7 + j, k * 7 + (j + 1) % 7, (k + 1) * 7 + (j + 1) % 7, (k + 1) * 7 + j) for k in range(st) for j in range(7)] + [tuple(range(7)), tuple(range(st * 7, st * 7 + 7))], m.black)))))
    out += [join('rim_spokes', sp), lathe('center_cap', [(0, w * .82), (.040, w * .82), (.052, w * .78), (.056, w * .62), (.066, w * .56), (.068, w * .3)], max(12, SEG // 2), m.gun), lathe('cap_ring', [(.042, w * .823), (.049, w * .80), (.049, w * .77)], max(12, SEG // 2), m.orange)]
    if FINE:
        k = []
        for i in range(24): a = 2 * math.pi * i / 24; k.append(_at(lathe('n', [(0, w * .965), (.0045, w * .965), (.0065, w * .945), (.0065, w * .9)], 6, m.metal), (0, math.cos(a) * .247, math.sin(a) * .247)))
        for i in range(6): a = 2 * math.pi * (i + .5) / 6; k.append(_at(lathe('n', [(0, w * .66), (.008, w * .66), (.011, w * .62), (.011, w * .5)], 6, m.metal), (0, math.cos(a) * .062, math.sin(a) * .062)))
        out += [join('rim_bolts', k), ring_text(m, 'GENBU  G-04   ·   TERRA SHELL LT 325/65 R20   ·   ', .332, w * 1.034, .020)]
    return out + disc_parts(m, rear, .195)


def cabin(m, b, doors):
    c = Cabin(m, b, doors); add = c.add; Y = .43
    c.floor(-1.98, 1.30, Y, .86, [(.44, .52, .72), (-.44, .52, .72), (.44, -.62, .40), (-.44, -.62, .40)])
    add(prism('firewall', [(1.27, Y), (1.28, Y), (1.28, 1.10), (1.27, 1.10)], 'x', -c.well(1.28, Y), c.well(1.28, Y), m.trim))
    for s in (1, -1): add(prism('kick', [(.950, Y), (.958, Y), (.958, 1.0), (.950, 1.0)], 'x', *sorted((s * .46, s * .87)), m.trim))   # 腳踏兩側封到輪拱
    for s in (1, -1): add(prism('tunnel_side', [(0.95, Y), (1.28, Y), (1.28, 1.0), (0.95, 1.0)], 'x', *sorted((s * 0.46, s * 0.468)), m.trim))
    # 儀表台：折面的軍規機櫃，上層平台＋垂直儀表面板
    D = c.dash([(1.27, 1.150), (1.08, 1.180), (.90, 1.195), (.800, 1.192), (.784, 1.178), (.782, 1.12), (.800, .97), (.83, .90), (.90, .82), (.96, .72)], m.leather, wrap=.05, edge=.040, crown=.004)
    c.add(*stitch([drop(D, [(u * .80, 1.4, .83 - .05 * abs(u) ** 2.4) for u in np.linspace(-1, 1, 110)])], m))
    def cabinet(name, x0, x1, y0, y1, z, t, mat=None):
        """面板：倒角鋼板加四角螺絲"""
        p = prism(name, round_poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], .008), 'z', z, z + t, mat or m.panel); mod(p, 'BEVEL', width=.0018, segments=2, limit_method='ANGLE'); bake(p); add(weighted(shade(p)))
        for x in (x0 + .010, x1 - .010):
            for y in (y0 + .010, y1 - .010): add(_at(lathe('screw', [(0, -.0015), (.0035, -.0015), (.0042, 0)], 10, m.metal, axis='z'), (x, y, z)))
    cabinet('dash_panel', .165, .735, .955, 1.175, .770, .05); cabinet('dash_panel', -.150, .150, .905, 1.175, .762, .05); cabinet('dash_panel', -.735, -.165, .955, 1.175, .770, .05)
    # 多螢幕：駕駛三片（左副螢幕、主螢幕、右副螢幕）、副駕一片；共用一張貼圖
    c.screen('pano_screen', m.pano, .200, .112, (.440, 1.095, .760), 0, 0, (.25, 0, .75, 1), bezel=.008, frame=m.black, depth=.020)
    c.screen('pano_screen', m.pano, .100, .112, (.605, 1.095, .757), 0, math.radians(-10), (0, 0, .25, 1), bezel=.008, frame=m.black, depth=.020)
    c.screen('pano_screen', m.pano, .100, .112, (.275, 1.095, .757), 0, math.radians(10), (.75, 0, 1, 1), bezel=.008, frame=m.black, depth=.020)
    c.screen('pano_screen', m.pano, .200, .112, (-.440, 1.090, .760), 0, 0, (.25, 0, .75, 1), bezel=.008, frame=m.black, depth=.020)
    c.unit((0, 1.082, .738), math.radians(4), math.radians(6), frame=m.black, bezel=.010, stem=[(0, 1.08, .75), (0, 1.08, .78), (0, 1.08, .80)])
    # 防撞把手
    for x in (.0, ): add(tube('grab', bez([(-.20, 1.00, .772), (-.20, 1.00, .725), (-.20, 1.13, .725), (-.20, 1.13, .772)], 6), .009, m.black, n=14))
    add(tube('grab', bez([(-.62, 1.215, .90), (-.60, 1.245, .82), (-.30, 1.245, .82), (-.28, 1.215, .90)], 8), .012, m.black, n=14))
    # 開關列：帶紅色護蓋的撥桿、旋鈕、按鍵
    for i, nm in enumerate(('WINCH', 'L BAR', 'SPOT', 'COMP')): c.lever((.69 - i * .036, .985, .770), 0, 0, .020, name=nm)
    for i, nm in enumerate(('FR LOCK', 'CT LOCK', 'RR LOCK')): c.key(nm, (.115 - i * .115, .972, .757), .098, .024, mat=m.knob, lit=m.warn if i == 1 else m.label, size=.0090)
    for i, nm in enumerate(('LOW', 'NORMAL', 'HIGH', 'MAX')): c.key(nm, (.1115 - i * .0743, .938, .757), .064, .022, lit=m.warn if i == 1 else m.label, size=.0085)
    c.text('LIFT', .0085, (0, .9185, .7605), m.warn)
    for i, nm in enumerate(('TEMP', 'FAN', 'VOL')): c.dial((-.245 - i * .062, .990, .768), .0195, .018, 0, 0, nm, cap=m.metal, turn=(i - 1) * .7)
    for i, nm in enumerate(('CH1', 'CH2', 'SCAN', 'PTT', 'ENC')): c.key(nm, (-.475 - i * .046, 1.000, .768), .040, .018, lit=m.label)
    for i, nm in enumerate(('A', 'B', 'C', 'D', 'E')): add(_at(lathe('led', [(0, -.004), (.0025, -.0035), (.004, 0)], 12, m.ambient if i % 2 == 0 else m.warn, axis='z'), (-.475 - i * .046, .974, .770)))
    if FINE:
        c.text('CAUTION  高壓電  560 V', .0105, (-.335, 1.1675 - .0, .7695), m.warn); c.text('GENBU  TACTICAL  UNIT 04', .0085, (.44, .985, .7695), m.label)
    for i in range(5):  # 冷氣出風：可關閉的裝甲葉片
        for x in (.60, -.60): add(box('vent_vane', (.15, .006, .016), (x - .0, 1.205 + .000 * i, .86 + i * .022), m.black, r=.001, seg=1, rot=(.5, 0, 0)))
    # 中央鞍座：寬大的裝備台＋全息地圖投影
    wd = lambda z: .165; tp = curve([(-.62, .79), (-.10, .80), (.18, .815), (.46, .845), (.72, .90)])
    con = c.saddle(wd, tp, -.62, .76, Y, m.leather, stitches=True)
    def on(x, z, up=.006): return (x, tp(z) + up, z)
    t = lambda z: math.pi / 2 - math.atan2(tp(z + .02) - tp(z - .02), .04)
    zs = np.linspace(-.06, .68, 18); v = [(sx * .140, tp(z) + .0045, z) for z in zs for sx in (-1, 0, 1)]
    p = recalc(obj('console_plate', v, [(i * 3 + j, i * 3 + j + 1, i * 3 + j + 4, i * 3 + j + 3) for i in range(17) for j in (0, 1)], m.panel)); mod(p, 'SOLIDIFY', thickness=.004, offset=0); mod(p, 'BEVEL', width=.0012, segments=2, limit_method='ANGLE'); bake(p); add(weighted(shade(p)))
    h = on(0, .53, .006)
    add(_at(lathe('holo_base', [(0, .004), (.070, .004), (.076, .010), (.088, .012), (.098, .008), (.102, -.004)], 64 if FINE else 24, m.gun, axis='y'), h), _at(lathe('holo_ring', [(.077, .0112), (.082, .0128), (.087, .0122)], 64 if FINE else 24, m.holo, axis='y'), h), _at(lathe('holo_lens', [(0, .013), (.012, .011), (.022, .006), (.026, .004)], 32 if FINE else 14, m.holo, axis='y'), h))
    H = obj('holo_screen', [(x, y, z) for x, y, z in ((.105, 0, -.075), (-.105, 0, -.075), (-.105, .0, .075), (.105, .0, .075))], [(0, 1, 2, 3)], m.holo2); uv = H.data.uv_layers.new(name='UVMap').data
    for li, l in enumerate(H.data.loops): x, _, z = UNG(H.data.vertices[l.vertex_index].co); uv[li].uv = (.5 - x / .21, .5 + z / .15)
    H.rotation_euler = (math.radians(-24), 0, 0); H.location = G((0, h[1] + .105, h[2] - .005)); add(H)
    # 排檔握把、分動箱桿、旋鈕
    s0 = on(.062, .24); add(_at(lathe('shift_base', [(0, .012), (.026, .010), (.036, 0)], 36 if FINE else 14, m.metal, axis='y'), s0), tube('shifter', [s0, (s0[0], s0[1] + .06, s0[2] - .008), (s0[0], s0[1] + .10, s0[2] - .014)], .009, m.metal, n=14))
    add(surf('shift_grip', [[(s0[0] + math.cos(a) * r * 1.0, s0[1] + y, s0[2] - .014 + dz + math.sin(a) * r * 1.35) for a in np.linspace(0, 2 * math.pi, 12, endpoint=False)] for y, r, dz in ((.078, .002, 0), (.080, .015, 0), (.10, .017, -.002), (.13, .0165, -.004), (.158, .019, -.008), (.172, .016, -.012), (.178, .002, -.012))], m.leather, close=True)); c.key('', (s0[0], s0[1] + .158, s0[2] - .047), .012, .012, .15, mat=m.orange)
    s1 = on(-.060, .24); add(tube('transfer', [s1, (s1[0], s1[1] + .075, s1[2] - .006)], .007, m.metal, n=12), _at(lathe('shift_knob', [(0, .017), (.012, .015), (.017, .004), (.013, -.012), (.006, -.016)], 28 if FINE else 12, m.orange, axis='y'), (s1[0], s1[1] + .088, s1[2] - .007)))
    for i, nm in enumerate(('2H', '4H', 'N', '4L')): c.text(nm, .010, on(-.096, .285 - i * .030, .0072), m.label if nm != '4H' else m.warn, t(.24))
    for i, nm in enumerate(('R', 'N', 'D')): c.text(nm, .011, on(.106, .275 - i * .030, .0072), m.label if nm != 'D' else m.warn, t(.24))
    c.dial(on(0, .115), .032, .022, t(.115), 0, 'TERRAIN', cap=m.orange, ring=m.ambient, turn=.5)
    for i, nm in enumerate(('EV', 'HYB')): c.key(nm, on(.095, .135 - i * .034, .009), .040, .024, t(.12), size=.0095, lit=m.warn if i else m.label)
    for i, nm in enumerate(('HDC', 'ESC')): c.key(nm, on(-.095, .135 - i * .034, .009), .040, .024, t(.12), size=.0095)
    for x in (.07, -.07): add(_at(lathe('cup', [(.036, -.05), (.039, 0), (.043, .004), (.047, 0)], 36 if FINE else 14, m.metal, axis='y'), on(x, -.005, .006)))
    arm = add(surf('armrest', [[(-.150, y0 - .03, z), (-.148, y0 + .015 + e, z), (-.10, y0 + .035 + e, z), (.10, y0 + .035 + e, z), (.148, y0 + .015 + e, z), (.150, y0 - .03, z)] for z, e, y0 in ((-.60, -.04, .80), (-.585, -.005, .80), (-.45, 0, .80), (-.25, 0, .80), (-.105, -.005, .80), (-.09, -.04, .80))], m.leather)); c.add(*stitch([drop(arm, [(s * .095, 1.2, z) for z in np.linspace(-.57, -.12, 60)]) for s in (1, -1)], m))
    # 座椅：磨損皮革、寬大
    for x in (-.44, .44): n0 = len(c.out); c.seat(x, (.33, .10), shell=m.panel, pad=m.leather, cell=m.leather, thread=m.stitch, k=1.06, bolster=.62, cells='blocks', headrest=True, harness=m.strap, badge=None)
    c.node('seat_driver', (.44, Y, 0), n0)
    bench = [[(x * .70, y, z) for x in np.linspace(-1, 1, 15)] for y, z in ((.55, -.66), (.74, -.66), (.785, -.72), (.765, -1.02), (.80, -1.13), (1.10, -1.22), (1.36, -1.28), (1.39, -1.31), (1.36, -1.35), (.70, -1.28))]
    P = add(surf('rear_seat', bench, m.leather)); c.add(*stitch([drop(P, [(x, 1.5, z) for z in np.linspace(-.74, -1.10, 40)]) for x in (-.35, -.008, .008, .35)], m))
    for x in (.40, -.40): add(surf('headrest', [[(x + a * k, 1.47 + y * k, -1.315 + z) for a, y in ((-.11, -.05), (-.12, 0), (-.10, .06), (0, .07), (.10, .06), (.12, 0), (.11, -.05), (0, -.056))] for z, k in ((.036, .02), (.035, .8), (.025, 1), (-.025, 1), (-.035, .8), (-.036, .02))], m.leather, close=True))
    c.wheel((.44, .955, .530), 24, .188, .0175, flat=.10, spokes=4, mats=(m.leather, m.panel), hub=.056, hub_mat=m.black, name='GENBU', marker=m.orange, keys=(('LIFT', .092, .012, m.warn), ('MAP', -.092, .012, None), ('CAM', .092, -.014, None), ('HDC', -.092, -.014, None)))
    c.door_cards(DOOR, WINDOW, (.42, 1.25), (.02, .88, .87), mat=m.panel, second=m.leather, strip=m.ambient, blade=m.metal2, labels=('DOOR', 'GLASS', 'LOCK'))
    c.pedals([(.52, .10, .53), (.34, .058, .53)], 1.06, m.metal2)
    c.mounts(floor=Y + .01, hip=(.44, .746, -.149), recline=20, wheel=dict(at=(.44, .955, .530), lean=24, r=.188, tube=.0175), pedals=dict(brake=(.52, .53, 1.06), throttle=(.34, .53, 1.06)), footrest=(.63, .53, 1.06))
    # 車頂：扶手、頂燈、無線電線、MOLLE 織帶
    S = b.skin
    for s in (1, -1): add(tube('grab', bez([(s * .625, 1.735, .10), (s * .60, 1.69, .06), (s * .60, 1.69, -.14), (s * .625, 1.735, -.18)], 6), .011, m.black, n=12))
    y = S.top(0, .10) - .045
    rows = [[(x, y - d * (1 - (abs(x) / .17) ** 4 * .8), z) for x in np.linspace(-.17, .17, 7)] for z, d in ((.22, 0), (.21, .020), (.08, .028), (-.06, .020), (-.07, 0))]; add(surf('overhead', rows, m.panel, .004))
    for i, nm in enumerate(('BAR', 'WORK', 'BCN', 'AUX1', 'AUX2')):
        x, z = .124 - i * .062, .09; yy = y - .0265
        add(tube('toggle', [(x, yy, z), (x, yy - .012, z - .003), (x, yy - .020, z - .006)], .0026, m.metal, n=10, scale=lambda q: 1 + .7 * q), _at(lathe('toggle_nut', [(.0035, -.004), (.0075, -.004), (.0082, 0)], 6, m.metal, axis='y'), (x, yy, z)))
        if FINE: q = text('label', nm, .0085, m.label, .0002); q.data.transform(Matrix(((-1, 0, 0, 0), (0, -1, 0, 0), (0, 0, -1, 0), (0, 0, 0, 1)))); q.location = G((x, yy - .0004, z + .026)); add(q)
    c.add(*wire('coil_cord', [(-.17, y - .01, .10), (-.20, y - .12, .16), (-.18, y - .16, .26), (-.16, 1.25, .74)], .003, m.black)); add(box('radio_mic', (.050, .085, .028), (-.165, 1.235, .752), m.black, r=.008, seg=3)); add(_at(lathe('mic_grille', [(0, -.0015), (.016, -.001), (.018, 0)], 20, m.metal, axis='z'), (-.165, 1.250, .7378)))
    for i in range(4): add(ribbon('molle', [(x, 1.22 - i * .05, -1.44 + i * .012) for x in np.linspace(-.60, .60, 7)], .024, .003, m.strap, up=(0, 0, 1)))
    c.done()


THEME = dict(neon=(.55, .92, 1), drl='drl_ice', ambient=AMB, second=((.030, .032, .034), .62, .35, .1, .4), worn=(.050, .032, .019), set=dict(
    paint=dict(name='paint_upper', color=(.060, .064, .068), rough=.52, metal=.45, coat=.15, coat_rough=.4), armour=dict(name='armour', color=(.040, .043, .046), rough=.58, metal=.5), black=dict(name='trim_black', color=(.014, .014, .015), rough=.6),
    metal2=dict(name='tread_plate', color=(.20, .205, .21), rough=.45, metal=.9), orange=dict(name='rescue_orange', color=(.75, .17, .015), rough=.5), panel=dict(name='mil_panel', color=(.046, .053, .046), rough=.62, metal=.2), chrome=dict(name='chrome', color=(.75, .76, .78), rough=.06, metal=1),
    holo=dict(name='holo_glow', color=(.02, .3, .16), rough=.3, emit=GRN, power=3), holo2=dict(name='holo_screen', color=(.0, .02, .01), rough=.5, emit=GRN, power=.35, alpha=.5), caliper=dict(name='caliper', color=(.75, .17, .015), rough=.4, coat=.6), stitch=dict(name='stitch', color=(.42, .30, .16), rough=.75), strap=dict(name='strap', color=(.085, .080, .050), rough=.85),
    label=dict(name='label', color=(.72, .80, .72), rough=.5, emit=(.55, 1, .70), power=.7), rubber=dict(name='tyre', color=(.013, .013, .014), rough=.9)))


def build():
    reset(); m = Mats(THEME); b = body(m); doors = {'L': [], 'R': []}
    loose = armour(m, b) + lights(m, b) + bumpers(m, b); mirrors(m, b, doors)
    wiper_pair(m, b, [(.60, 1.085), (-.04, 1.108)], arm=.26, blade=.50, back=.26); put_calipers(m, SPEC, 'GENBU', .172); put_wheels(m, SPEC, lambda r: wheel(m, r)); say('外觀零件')
    if '--no-cabin' not in ARGV: cabin(m, b, doors); say('內裝')
    assemble(m, b, loose, doors, (.90, .80, 1.05))
    return m, b


def opened():
    for k, s in (('L', 1), ('R', -1)): bpy.data.objects[f'door_{k}_hinge'].rotation_euler = (0, 0, s * math.radians(58))


VIEWS = {'open': opened, 'zoom': 1.12, 'lift': .30, 'fov': .84, 'fill': [((0, 1.62, .1), (1, .85, .6), 1.4)], 'cabin': {'cabin': ((.44, 1.50, .02), (.14, 1.10, .92), 15), 'cabin_wide': ((-.50, 1.55, -.30), (.14, .98, .7), 17), 'cabin_seat': ((-.05, 1.50, .62), (.06, .92, -.6), 17), 'cabin_detail': ((.14, 1.38, .14), (-.02, 1.02, .66), 21)}}
if __name__ == '__main__': run(build, VIEWS, 'genbu')
