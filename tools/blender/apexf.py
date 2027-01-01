"""
Apex F：原創的單座開放輪方程式賽車。1.6 升渦輪 V6 混合動力、Halo、前後翼、底板與擴散器。
車身（鼻錐、座艙、側箱、引擎蓋）是同一張連續曲面，進氣口與座艙從上面切出來；沒有使用任何真實車隊、贊助商的標誌。
用法同 yoruha.py：python tools/blender/apexf.py [--lod 0..3] [--out 檔.glb] [--blend 檔] [--shots 資料夾 --views a,b --draft]
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from car import *

A, R, TX = 1.78, .355, .81            # 前後軸到車身中心、輪胎半徑、輪距的一半
WF, WR = .30, .36                     # 前後胎寬
SPEC = dict(
    axle=A, r=R, tx=TX, tw=WF, half=.72, low=.10, arrow=(0, 0), end=.9,
    z=[2.66, 2.60, 2.46, 2.25, 2.0, 1.78, 1.5, 1.22, .98, .78, .66, .585, .545, .505, .44, .32, .14, -.06, -.26, -.44, -.54, -.60, -.645, -.70, -.82, -1.0, -1.2, -1.42, -1.64, -1.84, -2.02, -2.10],
    lines={
        # 中線與兩側：鼻錐 → 座艙前緣 → 座艙（之後切開）→ 頭後的進氣口（陡升）→ 引擎蓋
        'center': [(2.66, 0, .262), (2.46, 0, .318), (2.0, 0, .440), (1.5, 0, .555), (.98, 0, .640), (.66, 0, .672), (0, 0, .690), (-.44, 0, .735), (-.54, 0, .775), (-.60, 0, .865), (-.645, 0, .955), (-.82, 0, .962), (-1.2, 0, .880), (-1.64, 0, .690), (-2.02, 0, .500), (-2.10, 0, .470)],
        'inner': [(2.66, .030, .261), (2.46, .046, .316), (2.0, .070, .437), (1.5, .100, .552), (.98, .125, .636), (.66, .140, .667), (0, .150, .690), (-.44, .150, .735), (-.54, .120, .772), (-.60, .078, .860), (-.645, .060, .948), (-.82, .052, .952), (-1.2, .030, .868), (-1.64, .020, .678), (-2.02, .026, .492), (-2.10, .026, .462)],
        'rail': [(2.66, .058, .252), (2.46, .084, .302), (2.0, .124, .418), (1.5, .172, .530), (.98, .215, .612), (.66, .248, .655), (0, .272, .700), (-.44, .268, .738), (-.54, .215, .750), (-.60, .150, .800), (-.645, .112, .880), (-.82, .096, .875), (-1.2, .062, .780), (-1.64, .044, .590), (-2.02, .056, .445), (-2.10, .056, .420)],
        'belt': [(2.66, .074, .232), (2.46, .104, .276), (2.0, .148, .380), (1.5, .202, .480), (.98, .250, .560), (.66, .286, .600), (.44, .300, .618), (0, .312, .640), (-.44, .306, .655), (-.60, .225, .690), (-.645, .190, .720), (-.82, .165, .700), (-1.2, .118, .610), (-1.64, .080, .480), (-2.02, .082, .385), (-2.10, .080, .370)],
        'crest': [(2.66, .080, .214), (2.46, .112, .252), (2.0, .158, .345), (1.5, .214, .430), (.98, .262, .505), (.66, .300, .540), (.585, .308, .548), (.545, .330, .556), (.505, .380, .566), (.44, .400, .574), (.14, .400, .580), (-.44, .385, .566), (-.82, .300, .520), (-1.2, .215, .440), (-1.64, .125, .360), (-2.02, .098, .330), (-2.10, .094, .325)],
        'shoulder': [(2.66, .080, .200), (2.46, .112, .232), (2.0, .158, .312), (1.5, .214, .388), (.98, .262, .455), (.66, .300, .490), (.585, .312, .498), (.545, .440, .520), (.505, .600, .540), (.44, .636, .550), (.14, .655, .548), (-.26, .645, .518), (-.60, .585, .455), (-1.0, .430, .360), (-1.42, .235, .275), (-1.84, .120, .262), (-2.10, .096, .290)],
        'mid': [(2.66, .078, .190), (2.46, .108, .215), (2.0, .154, .285), (1.5, .208, .350), (.98, .256, .405), (.66, .296, .430), (.585, .312, .440), (.545, .480, .462), (.505, .665, .478), (.44, .700, .482), (.14, .720, .470), (-.26, .705, .430), (-.60, .635, .365), (-1.0, .465, .285), (-1.42, .255, .225), (-1.84, .128, .225), (-2.10, .096, .265)],
        'low': [(2.66, .072, .182), (2.46, .100, .202), (2.0, .144, .262), (1.5, .194, .316), (.98, .242, .350), (.66, .284, .360), (.585, .304, .372), (.545, .460, .392), (.505, .640, .402), (.44, .668, .398), (.14, .665, .370), (-.26, .635, .330), (-.60, .565, .285), (-1.0, .420, .225), (-1.42, .240, .180), (-1.84, .124, .195), (-2.10, .090, .245)],
        'rocker': [(2.66, .058, .174), (2.46, .084, .190), (2.0, .120, .242), (1.5, .164, .285), (.98, .206, .290), (.66, .250, .270), (.545, .300, .262), (.44, .400, .240), (.14, .445, .205), (-.26, .470, .180), (-.60, .450, .165), (-1.0, .350, .145), (-1.42, .215, .135), (-1.84, .112, .165), (-2.10, .074, .230)],
        'under': [(2.66, .030, .170), (2.46, .046, .184), (2.0, .070, .230), (1.5, .098, .268), (.98, .130, .240), (.66, .170, .170), (.44, .240, .115), (.14, .300, .105), (-.60, .330, .105), (-1.0, .260, .110), (-1.42, .160, .120), (-1.84, .070, .155), (-2.10, .036, .224)],
        'keel': [(2.66, 0, .169), (2.46, 0, .182), (2.0, 0, .227), (1.5, 0, .262), (.98, 0, .225), (.66, 0, .150), (.44, 0, .110), (.14, 0, .102), (-.60, 0, .102), (-1.42, 0, .118), (-1.84, 0, .152), (-2.10, 0, .222)],
    },
    chin={}, cut={}, crease={'crest': .15, 'low': .25}, ring={})
COCK = [(x, z) for z, x in ((.560, 0), (.552, .070), (.515, .130), (.42, .172), (.24, .196), (0, .212), (-.20, .214), (-.36, .200), (-.47, .165), (-.505, .09), (-.510, 0))]
COCK = COCK + [(-x, z) for x, z in COCK[-2:0:-1]]   # 座艙開口（俯視）
POD = round_poly([(.395, .418), (.640, .418), (.665, .475), (.640, .528), (.420, .545), (.380, .500)], [.03, .035, .03, .03, .03, .03], 6)   # 側箱進氣口（前視）
BOX = round_poly([(-.070, .825), (.070, .825), (.088, .870), (.060, .922), (-.060, .922), (-.088, .870)], .024, 6)            # 頭後方的進氣口


def body(m):
    b = Body(m, cage_skin(SPEC), .010); b.spec = SPEC; b.wells = []
    b.shell.data.materials.clear(); b.shell.data.materials.append(m.paint)
    b.cut(COCK, 'y', (.50, 1.3)); b.cut(POD, 'z', (.30, .80), both=True); b.cut(BOX, 'z', (-.74, -.50))
    b.cut(round_poly([(-.042, .395), (.042, .395), (.042, .465), (-.042, .465)], .03), 'z', (-2.3, -2.0))   # 尾管出口
    # 引擎蓋後段、側箱下半用第二種顏色：直接從車殼切出來，不是另外貼一片
    b.take('engine_fin', [(-.96, 1.05), (-1.20, .67), (-1.56, .46), (-2.3, .30), (-2.3, 1.05)], 'x', (-.5, .5), gap=.0022, mat=m.second)
    b.take('nose_tip', [(-.3, 2.32), (-.3, 3), (.3, 3), (.3, 2.32), (0, 2.18)], 'y', (0, .6), gap=.0022, mat=m.second)
    b.take('pod_side', [(.62, .470), (-.10, .440), (-.90, .285), (-1.20, .10), (.62, .10)], 'x', (.31, .9), gap=.0022, mat=m.second, both=True)
    remove(b.solid)
    for o in (b.shell, *b.parts.values()):
        if LOD < 3: mod(o, 'BEVEL', width=.0011 if LOD == 0 else .0014, segments=2 if LOD == 0 else 1, limit_method='ANGLE', angle_limit=math.radians(50), use_clamp_overlap=True); bake(o)
        b.skin.fit(o)
    say('車殼', tris([b.shell, *b.parts.values()])); return b


def foil(name, stations, mat, n=None, close=True):
    """沿翼展放樣：stations 是 (x, 前緣 y, 前緣 z, 弦長, 攻角度數, 厚度比)，左右一體、沒有接縫"""
    n = n or by_lod(14, 12, 8, 6); xs = [s[0] for s in stations]; f = [curve([(s[0], s[k]) for s in stations]) for k in range(1, 6)]
    k = by_lod(40, 28, 16, 10); rows = []
    for x in np.linspace(xs[0], xs[-1], k):
        y, z, c, a, t = (q(x) for q in f); a = math.radians(a); s, co = math.sin(a), math.cos(a)
        rows.append([(x, y - (p - .35 * c) * s + h * co, z + (p - .35 * c) * co + h * s) for p, h in airfoil(c, t, n)])
    m = len(rows[0]); v = [p for r in rows for p in r]
    fc = [(i * m + j, i * m + (j + 1) % m, (i + 1) * m + (j + 1) % m, (i + 1) * m + j) for i in range(k - 1) for j in range(m)] + [tuple(range(m)), tuple(range((k - 1) * m, k * m))]
    o = recalc(obj(name, v, fc, mat)); mod(o, 'EDGE_SPLIT', split_angle=math.radians(60)) if 0 else None
    return weighted(shade(o))


def sheet(name, rows, mat, t, levels=None):
    """有厚度的薄板曲面（端板、底板、導流板）"""
    o = surf(name, rows, mat, 0, levels if levels is not None else by_lod(3, 2, 2, 1)); mod(o, 'SOLIDIFY', thickness=t, offset=0); bake(o)
    if LOD < 2: mod(o, 'BEVEL', width=t * .3, segments=2, limit_method='ANGLE', angle_limit=math.radians(50)); bake(o)
    return weighted(shade(o))


def both(make):
    a = make(); return [a, mirrored(a, a.name)]


def front_wing(m, b):
    out = []
    # 四片翼：中央在鼻錐下，往外漸高、弦長漸短
    el = [(.095, 2.80, .30, 2, .10), (.150, 2.585, .165, 12, .11), (.205, 2.445, .145, 21, .11), (.262, 2.325, .120, 30, .11)]
    for i, (y, z, c, a, t) in enumerate(el):
        mat = m.carbon if i == 0 else m.second if i == 3 else m.paint if i == 2 else m.carbon
        up = (.0, .012, .016, .016)[i]
        st = [(0, y + .012 - .018 * i, z, c * (1.0 if i < 2 else .9), a * .8, t), (.18, y + .004 - .012 * i, z, c, a * .9, t), (.45, y + up, z - .012, c, a, t), (.74, y + up * 1.2, z - .045, c * .94, a * .9, t), (.935, y + up * .7, z - .085, c * .80, a * .55, t)]
        if i < 2: out.append(foil('front_wing', [(-x, *q) for x, *q in st[:0:-1]] + st, mat))
        else:   # 上面兩片讓開鼻錐
            st = [(.135, *st[1][1:])] + st[2:]; out += both(lambda: foil('front_wing', st, mat))
    # 端板：往外翻的連續曲面
    def plate():
        rows = [[(x + .020 * math.sin(q * 3.14) + .025 * max(0, (2.46 - z) / .4), y0 + (y1 - y0) * q, z) for q in np.linspace(0, 1, 5)] for z, x, y0, y1 in ((2.79, .925, .060, .115), (2.70, .935, .055, .165), (2.55, .940, .052, .225), (2.40, .940, .055, .275), (2.28, .945, .070, .305), (2.215, .950, .100, .300))]
        return sheet('endplate', rows, m.paint, .008)
    out += both(plate)
    out += both(lambda: sheet('wing_foot', [[(x, .058 + .010 * abs(x - .90) / .05, z) for x in (.86, .90, .945, .965)] for z in (2.72, 2.55, 2.38, 2.24)], m.carbon, .005))
    # 鼻錐下的吊架
    out += both(lambda: sheet('pylon', [[(.055 + .012 * (1 - q), .105 + q * .125, z) for q in (0, .5, 1)] for z in (2.70, 2.62, 2.50, 2.42)], m.carbon, .009))
    return out


def rear_wing(m, b):
    out = []
    st = lambda y, z, c, a, t, dy, w=.535: [(0, y - dy, z, c * 1.05, a, t), (.25, y - dy * .7, z, c, a, t), (w - .095, y, z, c * .97, a * .9, t), (w, y + .020, z, c * .9, a * .7, t)]
    sp = lambda s: [(-x, *q) for x, *q in s[:0:-1]] + s
    out.append(foil('rear_wing', sp(st(.800, -2.085, .250, 13, .12, .030)), m.carbon))
    out.append(foil('rear_flap', sp(st(.882, -2.290, .140, 33, .11, .014, .512)), m.second))
    out.append(foil('beam_wing', sp([(0, .400, -2.06, .14, 14, .11), (.25, .405, -2.06, .14, 14, .11), (.50, .425, -2.07, .13, 12, .11)]), m.carbon))
    out.append(foil('beam_wing', sp([(0, .452, -2.165, .11, 30, .11), (.25, .457, -2.165, .11, 30, .11), (.50, .475, -2.17, .10, 26, .11)]), m.carbon))
    # 端板：上緣向內捲進主翼，下緣收到擴散器
    def plate():
        rows = [[(x, y, z0 + (z1 - z0) * q) for q in np.linspace(0, 1, 6)] for x, y, z0, z1 in ((.440, .215, -1.985, -2.150), (.470, .330, -1.985, -2.215), (.520, .480, -1.990, -2.300), (.545, .640, -2.005, -2.400), (.552, .780, -2.030, -2.440), (.545, .870, -2.070, -2.440), (.520, .925, -2.130, -2.435), (.470, .945, -2.210, -2.430))]
        return sheet('rear_endplate', rows, m.paint, .009)
    out += both(plate)
    # 天鵝頸吊架
    out += both(lambda: weighted(shade(sweep('swan', bez([(.045, .44, -2.03), (.050, .62, -1.985), (.052, .80, -1.995), (.052, .875, -2.060), (.052, .855, -2.13)], by_lod(8, 6, 4, 3)), round_poly([(-.007, -.030), (.007, -.030), (.007, .030), (-.007, .030)], .006, 2), m.carbon, up=(1, 0, 0)))))
    # 尾端防撞結構與雨燈
    out.append(surf('crash', [[(x * k, y0 + y * k, z) for x, y in ((-.050, -.035), (-.050, .035), (.050, .035), (.050, -.035))] for z, k, y0 in ((-2.06, 1.1, .300), (-2.20, .95, .300), (-2.36, .75, .302), (-2.40, .68, .302), (-2.402, .02, .302))], m.carbon, close=True))
    out.append(box('tail_light', (.050, .060, .010), (0, .302, -2.406), m.tail, r=.004))
    if FINE: out += [box('tail_frame', (.060, .005, .014), (0, .302 + s * .034, -2.402), m.trim, r=.002) for s in (1, -1)]
    out += both(lambda: ribbon('tail_light', bez([(.5335, .58, -2.366), (.543, .66, -2.397), (.5485, .74, -2.420), (.5495, .81, -2.431)], 5), .007, .010, m.tail, up=(0, 0, 1)))
    # 尾管
    out.append(weighted(lathe('exhaust_pipe', [(.030, -1.94), (.034, -2.165), (.0365, -2.170), (.0385, -2.165), (.0385, -1.94)], SEG // 2, m.heat, axis='z')))
    out[-1].location = G((0, .430, 0)); apply_transform(out[-1])
    empty('exhaust', (0, .430, -2.18))
    return out


def floor(m, b):
    """底板：前緣的導流板、側緣、後段的擴散器"""
    out = []; n = 9
    w = curve([(.86, .36), (.70, .60), (.45, .76), (0, .80), (-.80, .78), (-1.15, .70), (-1.36, .585), (-1.9, .545), (-2.14, .530)])
    y = curve([(.86, .150), (.70, .098), (.45, .072), (0, .066), (-1.2, .070), (-1.50, .105), (-1.85, .190), (-2.14, .285)])
    zs = [.86, .78, .68, .55, .40, .15, -.2, -.6, -.95, -1.2, -1.38, -1.55, -1.75, -1.95, -2.14]
    lip = lambda u, z: .012 * max(0, abs(u) - .80) / .2 * smooth(.9, .3, z) * smooth(-1.4, -1.0, z)   # 側緣微微上翹
    out.append(sheet('floor', [[(u * w(z), y(z) + lip(u, z), z) for u in np.linspace(-1, 1, 17)] for z in zs], m.carbon, .010, by_lod(3, 2, 1, 0)))
    out.append(box('plank', (.26, .012, 2.35), (0, .066, -.35), m.plank, r=.004))   # 中央的木製滑板：底盤磨地時先碰到它
    if FINE: out += [lathe('skid', [(0, .0475), (.016, .0475), (.018, .050)], 20, m.metal, axis='y') for _ in range(0)]
    for z in (.62, -.10, -.95): out += both(lambda: box('skid', (.030, .004, .060), (.085, .0595, z), m.metal, r=.001))
    # 前緣導流板
    for i, (x, z0, l) in enumerate(((.38, .80, .34), (.48, .76, .32), (.58, .70, .30))):
        out += both(lambda: sheet('fence', [[(x + .05 * q * q + .03 * p, .085 + (.15 + .02 * i) * p * (1 - .55 * q), z0 - l * q) for p in (0, .5, 1)] for q in (0, .33, .66, 1)], m.carbon, .005))
    # 側緣的小翼
    out += both(lambda: sheet('floor_edge', [[(.785 + .02 * p, .078 + .050 * p, z) for p in (0, .5, 1)] for z in (.34, .10, -.35, -.72)], m.carbon, .004))
    # 擴散器的隔板與側牆
    for x in (.13, .27, .41): out += both(lambda: sheet('strake', [[(x + .012 * q, y(z) - .004 - p * d, z) for p in (0, .5, 1)] for q, z, d in ((0, -1.60, .030), (.4, -1.80, .085), (.8, -2.0, .140), (1, -2.13, .165))], m.carbon, .005))
    out += both(lambda: sheet('diffuser_wall', [[(w(z) - .004, y(z) + .010 - p * d, z) for p in (0, .5, 1)] for z, d in ((-1.52, .045), (-1.75, .105), (-1.95, .165), (-2.14, .205))], m.carbon, .006))
    return out


def halo(m, b):
    side = [(.262, .690, -.50), (.285, .775, -.42), (.298, .838, -.26), (.290, .872, -.02), (.240, .892, .20), (.140, .902, .345), (0, .905, .395)]
    p = bez(side + [(-x, y, z) for x, y, z in side[-2::-1]], by_lod(10, 8, 5, 3))
    el = lambda a, c, n: [(math.cos(t) * a, math.sin(t) * c) for t in np.linspace(0, 2 * math.pi, n, endpoint=False)]
    o = [weighted(shade(sweep('halo', p, el(.026, .021, by_lod(24, 18, 12, 8)), m.carbon)))]
    o.append(weighted(shade(sweep('halo_post', bez([(0, .905, .395), (0, .850, .470), (0, .750, .555), (0, .640, .610)], by_lod(10, 6, 4, 3)), el(.014, .034, by_lod(20, 16, 10, 8)), m.carbon, up=(1, 0, 0), scale=lambda t: 1 - .1 * math.sin(3.14 * t)))))
    for s in (1, -1): o.append(surf('halo_foot', [[(s * (.262 + x * k), y, -.505 + z * k) for x, z in ((-.03, -.05), (-.03, .05), (.03, .05), (.03, -.05))] for y, k in ((.700, 1.25), (.745, 1.0), (.765, .62), (.766, .02))], m.carbon, close=True))
    # Halo 上緣的小導流片（第二種顏色的細條）
    top = [q for q in p if q[2] > -.15]; o.append(ribbon('halo_strip', [(x * 1.0, y + .0205, z) for x, y, z in top], .012, .004, m.second))
    return o


def mirrors(m, b):
    for k, s in (('L', 1), ('R', -1)):
        N = empty(f'mirror_{k}', (s * .50, .655, .46)); g = []
        g.append(surf('mirror', [[(s * (.50 + x * kx), .700 + y * ky, z) for x, y in ((-.078, -.030), (-.084, .004), (-.066, .032), (.066, .032), (.084, .004), (.078, -.030))] for z, kx, ky in ((.505, .02, .02), (.500, .55, .5), (.475, .92, .9), (.440, 1, 1), (.415, 1, 1), (.418, .94, .90), (.426, .93, .88))], m.paint, close=True))
        q = prism('mirror_glass', round_poly([(s * .50 + x, .700 + y) for x, y in ((-.070, -.025), (-.075, .004), (-.060, .027), (.060, .027), (.075, .004), (.070, -.025))], .008), 'z', .4195, .4215, m.mirror); g.append(weighted(shade(q)))
        g += [shade(sweep('mirror_stem', bez([(s * .440, S_top(b, s * .440, .44) - .004, .440), (s * .448, .645, .448), (s * .462, .680, .455)], 6), circle(.0075, 10), m.carbon)), shade(sweep('mirror_stem', bez([(s * .575, S_top(b, s * .575, .44) - .004, .440), (s * .568, .640, .446), (s * .556, .680, .455)], 6), circle(.0075, 10), m.carbon))]
        for o in g: apply_transform(o); o.data.transform(Matrix.Translation(-N.location)); o.parent = N


def S_top(b, x, z): return b.skin.top(x, z)


def arms(m, b):
    """雙 A 臂與推桿、轉向拉桿：一組一個節點，遊戲依懸吊行程轉動（支點在車身側）"""
    for k, s, z in (('FL', 1, A), ('FR', -1, A), ('RL', 1, -A), ('RR', -1, -A)):
        front = z > 0; hub = .655 if front else .625; px = .16 if front else .11; N = empty(f'arms_{k}', (s * px, R, z)); g = []
        el = lambda c, t: [(math.cos(a) * t, math.sin(a) * c) for a in np.linspace(0, 2 * math.pi, by_lod(16, 12, 8, 6), endpoint=False)]
        def arm(a, c, w=.022, t=.0075): g.append(weighted(shade(sweep('arm', [tuple(np.array(a) + (np.array(c) - a) * q) for q in np.linspace(0, 1, by_lod(5, 4, 3, 2))], el(w, t), m.carbon, up=(1e-4, 1, 0)))))
        yu, yl = R + .125, R - .120
        for d in (.19, -.24) if front else (.30, -.16):   # 前後兩支組成 A 臂
            arm((s * (px - .03), yu - (.03 if front else .06), z + d), (s * hub, yu, z + .012 * (1 if d > 0 else -1)))
            arm((s * (px - .02), yl + (.02 if front else .0), z + d * 1.1), (s * (hub + .01), yl, z + .012 * (1 if d > 0 else -1)))
        arm((s * (px - .02), (R + .155) if front else (R - .09), z - .02), (s * (hub - .02), (R - .10) if front else (R + .10), z - .02), .016, .008)   # 推桿
        arm((s * (px - .02), R + .04, z + (.14 if front else -.20)), (s * (hub - .01), R + .05, z + (.11 if front else -.11)), .014, .006)            # 轉向拉桿、束角桿
        if not front: g.append(tube('shaft', [(s * .07, R - .01, z), (s * (hub + .04), R, z)], .020, m.metal, n=by_lod(20, 14, 10, 6)))
        for o in g: o.data.transform(Matrix.Translation(-N.location))
        by = {}
        for o in g: by.setdefault(o.data.materials[0].name, []).append(o)
        for n, q in by.items(): join(f'arms_{n}', q).parent = N


def wheels(m):
    """18 吋、光頭胎：外側是空力輪蓋，內側煞車鼓（不轉的部分在 caliper 節點）"""
    for rear in (0, 1):
        W = (WR if rear else WF) / 2; r0 = .230; src = []
        # 胎面微拱、胎肩圓角、胎壁鼓起
        prof = [(r0 - .004, -W + .030), (r0 + .012, -W + .010), (r0 + .050, -W - .000), (R - .040, -W + .004), (R - .014, -W + .012), (R - .003, -W + .030), (R, -W + .070), (R + .0008, 0), (R, W - .070), (R - .003, W - .030), (R - .014, W - .012), (R - .040, W - .004), (r0 + .050, W), (r0 + .012, W - .010), (r0 - .004, W - .030)]
        t = lathe('tyre', prof, by_lod(128, 80, 48, 30), m.rubber, closed=False); src.append(t)
        for side in (1, -1): src.append(lathe('tyre_band', [(R - .050, side * (W - .0015)), (R - .0475, side * (W + .0005)), (R - .0345, side * (W - .0022)), (R - .032, side * (W - .006))], by_lod(128, 80, 48, 30), m.band))
        if FINE: src.append(ring_text(m, 'APEX  F  ·  SLICK  18  ·  ', r0 + .038, W - .0006, .020))
        src.append(weighted(lathe('wheel_rim', [(r0 - .002, -W + .030), (r0 + .006, -W + .020), (r0 + .006, -W + .016), (r0 - .012, -W + .022), (r0 - .020, -W + .070), (r0 - .020, W - .060), (r0 - .012, W - .022), (r0 + .006, W - .016), (r0 + .006, W - .020), (r0 - .002, W - .030)], SEG, m.dark)))
        # 輪蓋：連續的淺碟，八道往外捲的刻槽
        k = by_lod(160, 96, 48, 24); rs = [0, .040, .060, .085, .115, .145, .175, .200, r0 - .014]; v, f = [], []
        for r in rs:
            for i in range(k):
                a = 2 * math.pi * i / k; q = (a * 8 / (2 * math.pi) + r * 2.2) % 1; gr = math.exp(-((q - .5) / .10) ** 2) * smooth(.06, .09, r) * (1 - smooth(.185, .212, r))
                v.append((W - .030 - .026 * (1 - (r / r0) ** 2) - .012 * gr, math.cos(a) * r, math.sin(a) * r))
        for j in range(len(rs) - 1):
            for i in range(k): f.append((j * k + i, j * k + (i + 1) % k, (j + 1) * k + (i + 1) % k, (j + 1) * k + i))
        c = obj('wheel_cover', v, f, m.cover); bm = bmesh.new(); bm.from_mesh(c.data); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5); bm.to_mesh(c.data); bm.free(); recalc(c)
        if c.data.polygons[len(c.data.polygons) // 2].normal.x < 0: c.data.flip_normals()
        if LOD < 2: c.data = subd(c, 1).data
        src.append(shade(c))
        src.append(lathe('cover_ring', [(r0 - .024, W - .031), (r0 - .020, W - .0275), (r0 - .012, W - .0265), (r0 - .010, W - .030)], SEG, m.second))
        src.append(weighted(lathe('wheel_nut', [(0, W - .030), (.016, W - .030), (.020, W - .034), (.034, W - .038), (.040, W - .046), (.042, W - .062)], 24 if FINE else 12, m.nut)))
        for a in range(3): src.append(box('nut_slot', (.006, .010, .050), (W - .034, 0, 0), m.trim, r=.001)); apply_transform(src[-1]); src[-1].data.transform(Matrix.Rotation(a * math.pi / 3, 4, 'X'))
        src += disc_parts(m, rear, .165)
        for k2, s in (('L', 1), ('R', -1)):
            node = empty(f"wheel_{'R' if rear else 'F'}{k2}", (s * TX, R, -A if rear else A))
            for o in src:
                q = o.copy(); q.name = o.name; bpy.context.scene.collection.objects.link(q); q.parent = node
                if s < 0: q.rotation_euler = (0, 0, math.pi)
        for o in src: bpy.data.objects.remove(o)
    # 煞車鼓、導風管、輪上小翼：跟著轉向但不轉動
    for k, s, z in (('FL', 1, 1), ('FR', -1, 1), ('RL', 1, -1), ('RR', -1, -1)):
        W = (WF if z > 0 else WR) / 2; N = empty(f'caliper_{k}', (s * TX, R, z * A)); g = []
        g.append(weighted(lathe('brake_drum', [(.0, -s * (W - .020)), (.170, -s * (W - .020)), (.196, -s * (W - .030)), (.200, -s * (W - .060)), (.200, -s * .010)], SEG // (1 if FINE else 2), m.carbon)))
        g.append(surf('brake_scoop', [[(-s * (W - .010 + d), y, zz) for y, zz in ((-.050, .030), (.090, .030), (.090, .135), (-.050, .135))] for d in (-.01, .030, .034)], m.carbon, close=True))
        g.append(surf('scoop_mouth', [[(-s * (W + .0245), .02 + y * q, .0825 + y2 * q) for y, y2 in ((-.060, -.042), (.060, -.042), (.060, .042), (-.060, .042))] for q in (1, .02)], m.trim, close=True))
        if z > 0:   # 前輪後上方的小翼
            g.append(sheet('winglet', [[(-s * (W + .030 - .010 * q) + s * 0, (R + .030) * math.sin(a), (R + .030) * math.cos(a)) for a in np.radians(np.linspace(60, 128, 7))]  for q in (0, 1)] + [[(-s * (W - .070), (R + .034) * math.sin(a), (R + .034) * math.cos(a)) for a in np.radians(np.linspace(66, 122, 7))]], m.carbon, .005))
            g.append(weighted(shade(sweep('winglet_stay', [(-s * (W + .020), .08, -.02), (-s * (W + .030), .22, -.05), (-s * (W + .024), R + .022, -.06)], round_poly([(-.004, -.022), (.004, -.022), (.004, .022), (-.004, .022)], .003, 2), m.carbon, up=(1, 0, 0)))))
        by = {}
        for o in g: by.setdefault(o.data.materials[0].name, []).append(o)
        for n, q in by.items(): join(f'hub_{n}', q).parent = N


def decal(b, s, size, at, axis, mat, side=1, turn=0, out=.0009, step=.012):
    """貼合車身的文字：每個頂點投影到曲面上"""
    o = text('decal', s, size, mat, 0); bm = bmesh.new(); bm.from_mesh(o.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    for _ in range(6):
        long = [e for e in bm.edges if e.calc_length() > step]
        if not long: break
        bmesh.ops.subdivide_edges(bm, edges=long, cuts=1); bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 3])
    c, q = math.cos(turn), math.sin(turn)
    for v in bm.verts:
        x, y = v.co.x * c - v.co.y * q, v.co.x * q + v.co.y * c
        if axis == 'x': h = b.skin.cast((3 * side, at[1] + y, at[0] - side * x), (-side, 0, 0))
        else: h = b.skin.cast((at[0] - x, 3, at[1] + y), (0, -1, 0)) if axis == 'y' else None
        if h: v.co = G(tuple(np.array(h[0]) + np.array(h[1]) * out))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        h = b.skin.tree.find_nearest(f.calc_center_median())
        if f.normal.dot(b.skin.normal(h[2], h[0])) < 0: f.normal_flip()
    bm.to_mesh(o.data); bm.free(); return shade(o)


def details(m, b):
    out = []; S = b.skin; add = out.append
    for s in (1, -1):
        p = POD if s > 0 else flip(POD)
        add(duct(b, 'pod_duct', p, 'z', .34, m.trim)); add(b.panel('pod_lip', p, 'z', m.carbon, out=.0, t=.004, step=.02)) if 0 else None
        # 水箱：進氣口深處的散熱片
        add(prism('radiator', offset_poly(p, -.008), 'z', .22, .215, m.grille))
        # 進氣口的直立導流片
        x = s * .53; z = S.cast((x, .48, 4), (0, 0, -1))[0][2]; add(box('pod_vane', (.005, .118, .09), (x, .480, z - .055), m.carbon, r=.002))
        # 側箱上方的散熱百葉
        for i in range(by_lod(7, 7, 5, 4)):
            # 只放在側箱上面比較平的地方：貼著法線，往外彎下去之前就收掉
            zz = -.34 - i * .050; xs = [x for x in np.linspace(.36 - i * .012, .56 - i * .020, 15) if S.cast((s * x, 3, zz), (0, -1, 0))[1][1] > .80]
            if len(xs) < 5: continue
            path = [tuple(np.array(h[0]) + np.array(h[1]) * .004) for h in (S.cast((s * x, 3, zz), (0, -1, 0)) for x in xs)]
            add(weighted(shade(sweep('louver', path, [(-.016, -.006), (.014, .008), (.016, .005), (-.010, -.008)], m.carbon, up=tuple(S.cast((s * xs[len(xs) // 2], 3, zz), (0, -1, 0))[1])))))
        # 前鼻側的細長燈條（夜間用，原創設計）
        q = [(z, curve([(2.56, .262), (2.0, .372)])(z)) for z in np.linspace(2.54, 2.10, 12)]
        add(ribbon('nose_light', b.side_path(q, s, .0015), .011, .005, m.lens, up=(0, 1, 0))); add(ribbon('nose_drl', b.side_path([(z, y + .017) for z, y in q], s, .001), .004, .004, m.drl, up=(0, 1, 0)))
        # 皮托管、天線
    add(duct(b, 'airbox_duct', BOX, 'z', .30, m.trim)); add(prism('airbox_back', offset_poly(BOX, -.010), 'z', -.86, -.855, m.trim))
    zb = S.cast((0, .87, 4), (0, 0, -1)); add(box('airbox_bar', (.006, .100, .060), (0, .872, -.665), m.carbon, r=.002))
    add(tube('pitot', [(0, S.top(0, 2.14) - .004, 2.14), (0, S.top(0, 2.14) + .050, 2.14), (0, S.top(0, 2.14) + .060, 2.20)], .0035, m.metal, n=10))
    add(box('camera', (.20, .016, .050), (0, 1.000, -.74), m.trim, r=.007, seg=3)); add(surf('camera_stem', [[(x, y, z) for x, z in ((-.010, -.775), (-.010, -.705), (.010, -.705), (.010, -.775))] for y in (.94, .965, .995)], m.carbon, close=True))
    # 引擎蓋頂的鯊魚鰭
    zs = np.linspace(-1.06, -2.00, 9); hh = curve([(-1.06, .002), (-1.3, .050), (-1.7, .110), (-2.0, .150)])
    add(sheet('shark_fin', [[(0, S.top(0, z) - .010 + (hh(z) + .010) * q, z - .05 * q) for q in (0, .5, 1)] for z in zs], m.second, .005))
    # 號碼與車名：虛構
    add(decal(b, '08', .17, (0, 1.72), 'y', m.decal, turn=math.pi)) ; 
    for s in (1, -1): add(decal(b, 'APEX F', .105, (.09, .500), 'x', m.decal, s)); add(decal(b, '08', .125, (-1.345, .715), 'x', m.decal2, s))
    return out


def build():
    reset(); m = Mats(THEME); b = body(m)
    loose = front_wing(m, b) + rear_wing(m, b) + floor(m, b) + halo(m, b) + details(m, b); say('空力套件')
    mirrors(m, b); arms(m, b); wheels(m); say('懸吊與輪胎')
    if '--no-cabin' not in ARGV:
        import apexf_cabin; apexf_cabin.build(m, b); say('座艙')
    groups = {}
    for o in loose: groups.setdefault(o.data.materials[0].name, []).append(o)
    for k, g in groups.items(): join('ext_' + k, g)
    for o in bpy.context.scene.objects:
        if o.type != 'MESH': continue
        L = o.data.materials
        if len(L) > 1: o.data.polygons.foreach_set('material_index', [0] * len(o.data.polygons)); f = next(q for q in L if q); L.clear(); L.append(f)
        box_uv(o)
    return m, b


AMB = (1, .42, .06)
THEME = dict(neon=(.55, .85, 1), drl='drl_white', ambient=(.3, .6, 1), second=((.75, .06, .012), .22, .1, 1, .04), set={
    'paint': dict(name='paint_upper', color=(.008, .016, .030), rough=.28, metal=.25, coat=1, coat_rough=.04),
    'plank': dict(name='plank', color=(.030, .020, .014), rough=.8), 'band': dict(name='tyre_band', color=(.80, .52, .02), rough=.7),
    'cover': dict(name='wheel_cover', color=(.016, .017, .019), rough=.30, metal=.5, coat=.6, coat_rough=.1), 'nut': dict(name='wheel_nut', color=(.55, .05, .02), rough=.3, metal=.9),
    'heat': dict(name='heat', color=(.16, .13, .11), rough=.34, metal=1), 'mirror': dict(name='chrome', color=(.75, .78, .8), rough=.03, metal=1),
    'grip': dict(name='suede_grip', color=(.020, .021, .023), rough=.95), 'pad': dict(name='leather_pad', color=(.045, .047, .052), rough=.6), 'visor': dict(name='visor', color=(.010, .012, .016), rough=.04, metal=.6, coat=1, coat_rough=.02),
    'key_r': dict(name='key_red', color=(.45, .012, .010), rough=.4), 'key_g': dict(name='key_green', color=(.02, .28, .07), rough=.4), 'key_b': dict(name='key_blue', color=(.015, .10, .42), rough=.4), 'key_y': dict(name='key_yellow', color=(.62, .40, .02), rough=.4),
    'decal': dict(name='decal', color=(.82, .84, .86), rough=.35), 'decal2': dict(name='decal_dark', color=(.012, .014, .018), rough=.35)})
VIEWS = dict(zoom=1.12, lift=-.02, fov=1, cabin={'pod': ((2.1, 1.15, .75), (.55, .50, -.15), 60), 'cockpit': ((0, .735, -.30), (0, .56, .60), 16), 'eye': ((0, .775, -.12), (0, .52, .60), 16), 'rim': ((-.05, .80, -.10), (.20, .66, .12), 45), 'above': ((.55, 1.75, -.55), (0, .5, .05), 40), 'seat': ((.0, 1.15, .75), (0, .45, -.3), 24), 'nose': ((1.6, .9, 4.2), (.2, .3, 2.2), 50), 'tail': ((1.9, .75, -3.9), (.1, .5, -2.0), 45), 'wheelin': ((.05, .9, 3.1), (.75, .35, 1.75), 40)}, fill=[((0, 1.0, -.1), (.8, .9, 1), .8)], open=lambda: None)
if __name__ == '__main__': run(build, VIEWS, 'Apex F')
