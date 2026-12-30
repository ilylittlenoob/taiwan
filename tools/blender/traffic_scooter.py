"""
路上的機車：scooter（125 白牌通勤車）、escooter（電動、圓燈），以及安全帽 helmet（四分之三罩）、cap（半罩，原點在頭的關節）。原創外型，沒有品牌標誌。
用法同 street.py：python tools/blender/traffic_scooter.py --car ai-scooter [--bake 檔.bin] [--shots 資料夾 --views a,b --draft]
座標：車頭 +Z、駕駛的左邊 +X、輪胎著地 y = 0。騎士的手、臀、腳的位置在 SEAT（traffic_rider.py 讀）
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from traffic_heavy import *

ID = opt('--car', 'ai-scooter')
FZ, RZ, R = .62, -.60, .245
SEAT = dict(hip=(0, .80, -.30), hand=(.265, .985, .30), foot=(.115, .355, .16), knee=(.17, .74, .16))


def ring(c, w, h, axis, n=20, p=2.6, top=1, front=1):
    """超橢圓的一圈：axis 'z' 是直立的截面（w 半寬、h 半高），'y' 是水平的截面（w 半寬、h 前後半深）"""
    o = []
    for i in range(n):
        a = 2 * math.pi * i / n; co, si = math.cos(a), math.sin(a)
        u = math.copysign(abs(co) ** (2 / p), co) * w; v = math.copysign(abs(si) ** (2 / p), si) * h
        if v > 0: v *= top if axis == 'z' else front
        o.append((c[0] + u, c[1] + v, c[2]) if axis == 'z' else (c[0] + u, c[1], c[2] + v))
    return o


def loft(name, rows, axis, mat, n=20, p=2.6, steps=4, caps=True, **k):
    """一串截面 (z 或 y, 中心, 半寬, 半高) 用平滑曲線接成一塊殼"""
    rows = np.array(rows, float); t = np.arange(len(rows)); T = np.linspace(0, len(rows) - 1, (len(rows) - 1) * steps + 1)
    def spline(col):
        d = np.gradient(col); out = []
        for x in T:
            i = min(int(x), len(col) - 2); u = x - i; h = u * u
            out.append((2 * h * u - 3 * h + 1) * col[i] + (h * u - 2 * h + u) * d[i] + (3 * h - 2 * h * u) * col[i + 1] + (h * u - h) * d[i + 1])
        return out
    C = [spline(rows[:, j]) for j in range(4)]; v, f = [], []
    for s, c, w, h in zip(*C): v += ring((0, c, s) if axis == 'z' else (0, s, c), max(w, .004), max(h, .004), axis, n, p, **k)
    m = len(v) // n
    for i in range(m - 1):
        for j in range(n): a, b = i * n + j, i * n + (j + 1) % n; f.append((a, b, b + n, a + n))
    if caps: f += [tuple(range(n))[::-1], tuple(range((m - 1) * n, m * n))]
    o = obj(name, v, f, mat); recalc(o); return weighted(shade(o))


def wheel(m, z, w=.105, disc=False, spokes=5):
    r = R; P = [(r * .70, -w / 2 + .01), (r * .86, -w / 2), (r * .97, -w / 2 + .022), (r, 0), (r * .97, w / 2 - .022), (r * .86, w / 2), (r * .70, w / 2 - .01)]
    o = [lathe('tyre', P, 28, m.rubber), lathe('rim', [(r * .72, -w * .36), (r * .72, w * .36), (r * .64, w * .30), (r * .62, 0), (r * .64, -w * .30)], 28, m.metal, closed=True), lathe('hub', [(0, .052), (.042, .052), (.046, .03), (.046, -.03), (.042, -.052), (0, -.052)], 16, m.metal)]
    if disc: o.append(lathe('rim', [(0, .040), (r * .60, .030), (r * .66, .020), (r * .66, -.020), (r * .60, -.030), (0, -.040)], 28, m.silver))
    else:
        for i in range(spokes):
            a = 2 * math.pi * i / spokes; c, s = math.cos(a), math.sin(a); q = r * .66
            o.append(sweep('rim', [(0, c * .035, s * .035), (0, c * q * .55 - s * .014, s * q * .55 + c * .014), (0, c * q, s * q)], [(-.016, -.013), (.016, -.013), (.016, .013), (-.016, .013)], m.metal))
        o.append(lathe('disc', [(.055, -.056), (.105, -.056), (.105, -.061), (.055, -.061)], 24, m.steel, closed=True))
    for q in o: apply_transform(q); q.location = G((0, r, z)); apply_transform(q)
    return o


def fender(m, z, mat, a0, a1, w=.075, r=R + .035):
    path = [(0, R + math.sin(a) * r, z + math.cos(a) * r) for a in np.linspace(math.radians(a0), math.radians(a1), 14)]
    sec = [(-w, -.030), (-w * .92, .004), (-w * .5, .020), (0, .025), (w * .5, .020), (w * .92, .004), (w, -.030), (w * .9, -.030), (w * .82, -.004), (0, .012), (-w * .82, -.004), (-w * .9, -.030)]
    return weighted(shade(sweep('fender', path, sec, mat)))


def bars(m, y, z, w=.31, mat=None):
    o = [tube('bar', [(-w, y, z - .05), (-w * .55, y + .01, z), (0, y, z + .03), (w * .55, y + .01, z), (w, y, z - .05)], .011, m.steel, n=8)]
    for s in (1, -1):
        o += [tube('grip', [(s * (w - .11), y + .002, z - .028), (s * (w + .01), y - .001, z - .053)], .0165, m.rubber, n=10), tube('lever', [(s * (w - .13), y - .004, z + .012), (s * (w - .06), y - .012, z + .025), (s * (w + .005), y - .016, z - .005)], .0055, m.steel, n=6), box('switch', (.045, .04, .045), (s * (w - .135), y, z - .018), m.black, r=.008)]
        # 後照鏡：台灣機車最顯眼的兩根
        top = (s * (w + .015), y + .235, z + .005)
        o += [tube('mirror_arm', bez([(s * (w - .13), y + .02, z - .01), (s * (w - .10), y + .12, z + .02), (s * (w - .02), y + .19, z + .02), top], 6), .006, m.black, n=6), shade(lathe('mirror', [(0, .016), (.050, .012), (.062, -.004), (.058, -.010), (0, -.010)], 20, m.black)), shade(lathe('mirror_face', [(0, -.011), (.055, -.0105), (0, -.0112)], 20, m.chrome))]
        for q in o[-2:]:
            q.data.transform(Matrix.Rotation(math.radians(90), 4, 'Z')); q.data.transform(Matrix.Scale(1.25, 4, (1, 0, 0))); q.data.transform(Matrix.Rotation(math.radians(180), 4, 'Z')); q.location = G(top); apply_transform(q)
    return o


def tail_(m, y, z, w=.11):
    """尾燈、方向燈、牌照架與牌照"""
    o = [loft('lamp_tail', [(z + .05, y, w * .95, .030), (z + .01, y, w, .034), (z - .012, y - .002, w * .9, .026)], 'z', m.tail, 16, 3, 3)]
    for s in (1, -1): o.append(loft('lamp_amber', [(z + .055, y - .008, .03, .022), (z + .02, y - .008, .034, .026), (z + .004, y - .008, .024, .018)], 'z', m.amber, 12, 2.4, 2)); o[-1].location = G((s * (w + .025), 0, 0)); apply_transform(o[-1])
    o += [weighted(shade(prism('holder', round_poly([(z + .04, y - .05), (z - .02, y - .06), (z - .10, y - .30), (z - .07, y - .32), (z + .06, y - .12)], .01, 3), 'x', -.055, .055, m.black)))]
    P = [box('plate_frame', (.225, .135, .008), (0, 0, 0), m.black, r=.003), box('plate', (.215, .125, .006), (0, 0, -.004), m.plate, r=.002), words('ABC-2087', .042, (0, -.012, -.0085), m.ink, True)]
    for q in P: apply_transform(q); q.data.transform(Matrix.Rotation(math.radians(-14), 4, 'X')); q.location = G((0, y - .20, z - .085)); apply_transform(q)
    return o + P


def scooter(m):
    P, K = m.paint, m.black
    o = wheel(m, FZ) + wheel(m, RZ, .115) + [fender(m, FZ, P, 18, 150), fender(m, RZ, K, 60, 172, .07)]
    # 前叉、龍頭柱
    for s in (1, -1): o.append(tube('fork', [(s * .078, R, FZ - .005), (s * .078, .50, FZ - .10)], .017, m.steel, n=10))
    # 前擋板：正面有稜線、往上收到大燈下面
    o.append(loft('body_shield', [(.36, .435, .10, .055), (.46, .462, .150, .085), (.60, .470, .185, .092), (.76, .440, .200, .080), (.90, .395, .185, .070), (.965, .375, .150, .060)], 'y', P, 24, 2.3, 4, front=1.35))
    o.append(loft('inner', [(.40, .400, .13, .03), (.60, .400, .165, .035), (.88, .345, .165, .035)], 'y', K, 16, 3, 3))
    # 前面的飾板與方向燈
    o += [plate_('grille', [(-.060, .56), (.060, .56), (.085, .62), (.045, .70), (-.045, .70), (-.085, .62)], 'z', .592, K, .012, .010), plate_('bar', rect(-.05, .632, .05, .638), 'z', .600, m.chrome, .006)]
    for s in (1, -1):
        q = loft('lamp_amber', [(.70, .545, .012, .020), (.76, .540, .020, .034), (.83, .492, .010, .018)], 'y', m.amber, 12, 2.2, 3); q.location = G((s * .125, 0, 0)); apply_transform(q); o.append(q)
    # 龍頭罩與大燈
    o.append(loft('body_cowl', [(.250, 1.025, .10, .045), (.30, 1.030, .175, .070), (.38, 1.020, .180, .082), (.45, 1.005, .150, .072), (.485, .990, .100, .048)], 'z', P, 24, 2.4, 4))
    o.append(loft('lamp_head', [(.445, .995, .118, .050), (.480, .988, .112, .050), (.505, .982, .085, .036), (.512, .980, .05, .02)], 'z', m.lens, 20, 2.6, 3))
    o.append(loft('gauge', [(.245, 1.075, .07, .02), (.30, 1.085, .085, .026), (.345, 1.075, .06, .016)], 'z', m.gloss, 16, 3, 3))
    o += bars(m, 1.015, .315)
    # 腳踏板與底下的側飾板
    o.append(loft('floor', [(-.13, .315, .150, .045), (.02, .305, .165, .032), (.22, .305, .165, .032), (.38, .335, .150, .050)], 'z', K, 20, 5, 3))
    o.append(loft('body_sill', [(-.20, .285, .10, .05), (.0, .272, .152, .034), (.25, .275, .150, .034), (.42, .33, .10, .06)], 'z', P, 20, 3, 3))
    for z in np.linspace(-.02, .30, 7): o.append(box('mat', (.23, .006, .012), (0, .340, z), m.rubber, r=.002, seg=1))
    # 座桶、側板、車尾
    o.append(loft('body_rear', [(-.055, .52, .115, .185), (-.12, .535, .140, .190), (-.28, .585, .165, .160), (-.46, .645, .170, .115), (-.64, .700, .145, .075), (-.79, .735, .100, .045), (-.83, .742, .06, .025)], 'z', P, 24, 2.5, 4))
    o.append(loft('trim', [(-.20, .47, .150, .03), (-.38, .53, .176, .022), (-.60, .635, .160, .012), (-.74, .690, .115, .006)], 'z', K, 20, 2.6, 3))
    o.append(loft('seat', [(-.03, .745, .085, .025), (-.08, .765, .125, .040), (-.24, .775, .150, .042), (-.36, .790, .152, .045), (-.44, .815, .150, .050), (-.60, .820, .135, .044), (-.72, .815, .100, .030), (-.75, .812, .06, .015)], 'z', m.liner, 24, 3, 4))
    o.append(tube('rack', [(.10, .77, -.62), (.105, .815, -.72), (.075, .825, -.83), (0, .825, -.85), (-.075, .825, -.83), (-.105, .815, -.72), (-.10, .77, -.62)], .011, K, n=8))
    o += tail_(m, .705, -.80)
    # 引擎、傳動箱、排氣管、避震器、中柱
    o += [loft('engine', [(-.70, .255, .02, .055), (-.60, .255, .035, .085), (-.30, .275, .035, .075), (-.22, .28, .03, .05)], 'z', m.steel, 16, 4, 3), box('engine', (.20, .17, .24), (0, .33, -.30), m.steel, r=.03), box('airbox', (.07, .13, .26), (.115, .42, -.52), K, r=.03)]
    o[-3].location = G((.105, 0, 0)); apply_transform(o[-3])
    ex = lathe('exhaust', [(0, -.21), (.040, -.21), (.052, -.17), (.056, .10), (.045, .18), (.018, .20), (0, .20)], 20, K); ex.data.transform(Matrix.Rotation(math.radians(90), 4, 'Z')); ex.data.transform(Matrix.Rotation(math.radians(-8), 4, 'X')); ex.location = G((-.150, .275, -.56)); apply_transform(ex)
    o += [shade(ex), box('guard', (.012, .07, .24), (-.205, .285, -.55), m.chrome, r=.006), tube('pipe', [(-.10, .26, -.22), (-.16, .22, -.30), (-.15, .245, -.40)], .015, m.steel, n=8)]
    for s in (1, -1): o.append(tube('shock', [(s * .115, .30, RZ - .04), (s * .125, .58, RZ + .06)], .020, m.steel, n=10))
    o += [tube('stand', [(.09, .24, -.24), (.13, .11, -.42)], .009, m.steel, n=6)]
    return o


def escooter(m):
    P, K = m.paint, m.black
    o = wheel(m, FZ, disc=True) + wheel(m, RZ, .115, disc=True) + [fender(m, FZ, P, 10, 165, .080), fender(m, RZ, K, 55, 150, .07)]
    for s in (1, -1): o.append(tube('fork', [(s * .082, R, FZ), (s * .080, .50, FZ - .10)], .020, m.steel, n=10))
    # 圓潤的一體前擋板與圓燈
    o.append(loft('body_shield', [(.34, .420, .10, .06), (.46, .462, .165, .092), (.62, .470, .200, .100), (.80, .440, .205, .098), (.94, .395, .170, .085), (1.00, .375, .120, .060)], 'y', P, 24, 2.1, 4, front=1.2))
    o.append(loft('inner', [(.40, .385, .14, .03), (.62, .375, .175, .035), (.90, .335, .16, .035)], 'y', K, 16, 3, 3))
    r = lathe('drl', [(.060, 0), (.074, .010), (.078, 0), (.074, -.010)], 28, m.drl, closed=True); q = lathe('lamp_head', [(0, .012), (.045, .010), (.062, 0), (0, -.01)], 24, m.lens); g = lathe('lamp_ring', [(0, -.012), (.088, -.012), (.090, 0), (.080, .006), (0, .004)], 28, K)
    for x in (g, q, r): x.data.transform(Matrix.Rotation(math.radians(-90), 4, 'Z')); x.data.transform(Matrix.Rotation(math.radians(-14), 4, 'X')); x.location = G((0, .845, .552)); apply_transform(x); o.append(shade(x))
    for s in (1, -1):
        q = loft('lamp_amber', [(.855, .500, .010, .012), (.875, .498, .026, .014), (.895, .488, .010, .010)], 'y', m.amber, 12, 2.2, 3); q.location = G((s * .135, 0, 0)); apply_transform(q); o.append(q)
    o.append(loft('body_cowl', [(.25, 1.030, .09, .035), (.30, 1.035, .150, .055), (.37, 1.030, .155, .062), (.43, 1.015, .10, .040)], 'z', P, 24, 2.2, 4))
    o.append(loft('gauge', [(.245, 1.075, .06, .014), (.30, 1.084, .085, .018), (.34, 1.078, .06, .010)], 'z', m.gloss, 16, 4, 3)); o += bars(m, 1.02, .315)
    o.append(loft('floor', [(-.13, .315, .155, .05), (.05, .305, .172, .034), (.24, .305, .172, .034), (.39, .335, .150, .05)], 'z', K, 20, 5, 3)); o.append(loft('body_sill', [(-.24, .29, .10, .05), (.0, .268, .160, .040), (.26, .272, .156, .040), (.43, .33, .10, .06)], 'z', P, 20, 2.6, 3))
    # 圓滾滾的車尾
    o.append(loft('body_rear', [(-.05, .53, .115, .19), (-.13, .545, .150, .20), (-.32, .575, .185, .185), (-.50, .610, .190, .150), (-.67, .660, .165, .105), (-.80, .705, .110, .058), (-.835, .715, .06, .03)], 'z', P, 24, 2.15, 4))
    o.append(loft('seat', [(-.03, .755, .085, .022), (-.08, .775, .130, .036), (-.26, .785, .155, .040), (-.46, .800, .155, .044), (-.64, .800, .130, .038), (-.76, .790, .08, .02)], 'z', m.liner, 24, 2.6, 4))
    o.append(tube('rack', [(.11, .75, -.62), (.115, .80, -.74), (.07, .81, -.86), (-.07, .81, -.86), (-.115, .80, -.74), (-.11, .75, -.62)], .012, m.metal, n=8)); o += tail_(m, .675, -.815, .10)
    # 馬達與搖臂
    o += [loft('motor', [(-.70, .25, .03, .06), (-.58, .25, .04, .095), (-.30, .30, .03, .055), (-.18, .33, .03, .04)], 'z', m.liner, 16, 3, 3)]; o[-1].location = G((.105, 0, 0)); apply_transform(o[-1])
    for s in (1, -1): o.append(tube('shock', [(s * .115, .30, RZ - .04), (s * .125, .56, RZ + .06)], .020, m.steel, n=10))
    o += [box('battery', (.22, .16, .30), (0, .33, -.26), m.liner, r=.03), tube('stand', [(.09, .24, -.24), (.13, .11, -.42)], .009, m.steel, n=6)]
    return o


def shell(name, low, mat, grow=0, a0=-180, a1=180, high=None, thick=.007):
    """安全帽的殼：原點是頭的關節。low(角度) 是下緣的高度，角度 0 是正前方；high 給了就只做一片（鏡片）"""
    c = (0, .098, -.004); E = (.126 + grow, .134 + grow, .152 + grow); n, m = by_lod(56, 48, 40, 36), 14; full = a1 - a0 >= 360; v, f = [], []
    A = [math.radians(a0 + (a1 - a0) * i / (n if full else n - 1)) for i in range(n)]
    for j in range(m + 1):
        for a in A:
            d = math.degrees(a); lo = low(d); top = c[1] + E[1] if high is None else high(d); q = j / m
            y = lo + (top - lo) * (math.sin(q * math.pi / 2) if high is None else q); u = min(1, max(0, (y - c[1]) / E[1])); r = math.sqrt(max(0, 1 - u * u)) if u > 0 else 1 - .10 * smooth(0, .12, c[1] - y)
            v.append((c[0] + math.sin(a) * E[0] * r, y, c[2] + math.cos(a) * E[2] * r))
    for j in range(m):
        for i in range(n if full else n - 1): p, q = j * n + i, j * n + (i + 1) % n; f.append((p, q, q + n, p + n))
    o = obj(name, v, f, mat)
    if high is None: bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.remove_doubles(bm, verts=[x for x in bm.verts if x.co.z > c[1] + E[1] - 1e-4], dist=.01); bm.to_mesh(o.data); bm.free()
    recalc(o); mod(o, 'SOLIDIFY', thickness=thick, offset=-1); bake(o); return weighted(shade(o))


def rim(name, low, mat, r=.004, a0=-180, a1=180, grow=0):
    c = (0, .098, -.004); E = (.124 + grow, .134 + grow, .150 + grow); out = []
    for i in range(60):
        a = math.radians(a0 + (a1 - a0) * i / 60); y = low(math.degrees(a)); u = min(1, max(0, (y - c[1]) / E[1])); k = math.sqrt(1 - u * u) if u > 0 else 1 - .10 * smooth(0, .12, c[1] - y); out.append((math.sin(a) * E[0] * k, y, c[2] + math.cos(a) * E[2] * k))
    return tube(name, out, r, mat, n=6, closed=True)


def helmet(m):
    """四分之三罩：露臉、煙燻鏡片"""
    low = lambda d: .145 - .150 * smooth(52, 78, abs(d)) - .012 * smooth(120, 180, abs(d))
    o = [shell('body_helmet', low, m.paint), rim('trim', low, m.black), shell('visor', lambda d: .055 + .035 * smooth(40, 84, abs(d)), m.gloss, .012, -84, 84, lambda d: .165 - .02 * smooth(50, 84, abs(d)), .003)]
    for s in (1, -1): q = lathe('pivot', [(0, .010), (.016, .010), (.019, 0), (.019, -.012)], 14, m.black); q.location = G((s * .128, .112, .030)); apply_transform(q); o.append(q)
    # 一條飾帶
    b = shell('stripe', lambda d: .172 - .0 * d, m.liner, .0012, -180, 180, lambda d: .184, .002); return o + [b]


def cap(m):
    """半罩：帽簷、扣帶"""
    low = lambda d: .125 - .055 * smooth(60, 110, abs(d))
    o = [shell('body_helmet', low, m.paint), rim('trim', low, m.black)]
    # 帽簷
    v, f, n = [], [], 21
    for i in range(n):
        a = math.radians(-62 + 124 * i / (n - 1)); k = math.cos(a / math.radians(62) * math.pi / 2) ** .6
        for r, y in ((1, .130), (1 + .30 * k, .112)): v.append((math.sin(a) * .122 * (1 + (r - 1) * .4), y, -.004 + math.cos(a) * .148 * r))
    for i in range(n - 1): f.append((i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2))
    q = obj('brim', v, f, m.black); recalc(q); mod(q, 'SOLIDIFY', thickness=.006, offset=0); bake(q); o.append(weighted(shade(q)))
    for s in (1, -1): o.append(tube('strap', [(s * .116, .085, .02), (s * .104, .03, .035), (s * .062, -.012, .055), (0, -.022, .062)], .0045, m.black, n=6))
    return o


def build_():
    reset(); m = Mats(dict(neon=(1, .97, .92), drl='drl_white', ambient=(1, .75, .5), second=((.012, .012, .013), .45, 0, .4, .1), set=dict(SET, amber=mk('indicator', (.55, .16, .01), .25, emit=(1, .35, .02), power=.25), accent2=mk('accent', (.02, .10, .32), .4))))
    for q in {'ai-scooter': scooter, 'ai-escooter': escooter, 'ai-helmet': helmet, 'ai-cap': cap}[ID](m): apply_transform(q)
    say('造型', ID); return m, None


if __name__ == '__main__': run(build_, {'zoom': .62 if 'scooter' in ID else .12, 'fov': .95, 'lift': .12 if 'scooter' in ID else 0, 'fill': [], 'cabin': {}, 'open': lambda: None}, ID)
