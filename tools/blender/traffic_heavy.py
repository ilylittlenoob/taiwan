"""
路上的廂型車、小發財、貨車、聯結車、客運：side 輪廓拉出車身、倒圓角，再整台一起往上收窄。
用法同 street.py：python tools/blender/traffic_heavy.py --car ai-van [--out 檔.glb] [--shots 資料夾 --views a,b --draft]
尺寸要和 src/traffic/models.ts 的 MODELS 一致
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from car import *

ID = opt('--car', 'ai-van')
SEGW = by_lod(48, 40, 32, 24)
mk = lambda n, c, rough=.5, **k: dict(name=n, color=c, rough=rough, **k)
SET = dict(
    paint=mk('paint_upper', (.6, .6, .6), .28, metal=.1, coat=1, coat_rough=.03), black=mk('trim_black', (.014, .014, .015), .55), plate=mk('plate_white', (.62, .62, .60)), chrome=mk('chrome', (.75, .76, .78), .08, metal=1),
    silver=mk('reflector', (.70, .71, .73), .14, metal=1), steel=mk('steel', (.42, .43, .45), .45, metal=.6), box=mk('box_white', (.62, .63, .64), .5), cargo=mk('cargo_paint', (.5, .5, .5), .55), red=mk('badge_red', (.55, .012, .012), .35),
    stripe=mk('reflect_strip', (.62, .30, .02), .4), strip2=mk('reflect_red', (.5, .02, .015), .4), led=mk('led_sign', (.9, .32, .03), .5, emit=(1, .4, .05), power=1.5), wood=mk('wood', (.20, .12, .06), .8), ink=mk('ink', (.012, .012, .014), .5))


def arch(z, r, y0, n=20):
    """車底往上挖的輪拱（由前往後）"""
    a0 = math.asin(max(-1, min(1, (y0 - r * .92) / (r * 1.16)))); R = r * 1.16
    return [(z + math.cos(a) * R, r * .92 + math.sin(a) * R) for a in np.linspace(a0, math.pi - a0, n)]


def slab(name, prof, x0, x1, mat, r=.03, seg=3, rnd=None):
    o = prism(name, round_poly(prof, rnd or 0) if rnd else prof, 'x', x0, x1, mat)
    if r: mod(o, 'BEVEL', width=r, segments=seg, limit_method='ANGLE', angle_limit=math.radians(50)); bake(o)
    return weighted(shade(o))


def plate_(name, pts, axis, at, mat, t=.012, r=0, side=1):
    """貼在平面上的薄片（車窗、燈、門縫）：axis x 的輪廓是 (z, y)，z 是 (x, y)"""
    p = round_poly(pts, r, 4) if r else pts
    return shade(prism(name, p, axis, at - t * .7 * side, at + t * .3 * side, mat)) if t else None


rect = lambda x0, y0, x1, y1: [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def frame(name, x0, y0, x1, y1, axis, at, mat, w=.008, side=1):
    """門縫：一圈細線"""
    return [plate_(name, q, axis, at, mat, .004, side=side) for q in (rect(x0, y0, x1, y0 + w), rect(x0, y1 - w, x1, y1), rect(x0, y0, x0 + w, y1), rect(x1 - w, y0, x1, y1))]


def seam(pts, x, mat, s, w=.008):
    """車門縫：沿著多邊形的細線（z, y）"""
    o = []
    for (a, b), (c, d) in zip(pts, pts[1:] + pts[:1]):
        l = math.hypot(c - a, d - b); u, v = (c - a) / l * w / 2, (d - b) / l * w / 2
        o.append(plate_('seam', [(a - u - v, b - v + u), (c + u - v, d + v + u), (c + u + v, d + v - u), (a - u + v, b - v - u)], 'x', x, mat, .004, side=s))
    return o


def wheels(m, axles, tx, r, w, dual=(), steel=True):
    out = []
    for z in axles:
        for s in (1, -1):
            n = 5 if steel else 5
            prof = [(r * .60, -w / 2), (r * .97, -w / 2 + .012), (r, -w / 2 + .05), (r, w / 2 - .05), (r * .97, w / 2 - .012), (r * .60, w / 2)]
            g = [lathe('tyre', prof, SEGW, m.rubber), lathe('rim', [(r * .62, w * .42), (r * .60, w * .49), (r * .55, w * .46), (r * .50, w * .22 if z not in dual else -.02), (r * .30, w * .10 if z not in dual else -.05), (r * .28, w * .34), (r * .16, w * .40), (0, w * .40)], SEGW, m.steel if steel else m.silver)]
            for i in range(10):
                a = 2 * math.pi * i / 10; q = lathe('nut', [(0, w * .20), (r * .035, w * .20), (r * .035, w * .02)], 6, m.metal); q.location = G((0, math.cos(a) * r * .40, math.sin(a) * r * .40)); g.append(q)
            for o in g:
                apply_transform(o)
                if s < 0: o.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
                o.location = G((s * (tx if z not in dual else tx - .02), r, z)); apply_transform(o)
            out += g
            if z in dual: q = lathe('tyre', prof, SEGW, m.rubber); q.location = G((s * (tx - w - .06), r, z)); apply_transform(q); out.append(q)
    return out


def words(s, size, at, mat, back=False, side=0, font=None):
    """貼字：正面、背面（back）、側面（side ±1）"""
    o = text('letters', s, size, mat, .003)
    M = facing() if back else Matrix.Rotation(math.pi, 4, 'Z') @ facing()
    if side: M = Matrix.Rotation(math.radians(-90 if side > 0 else 90), 4, 'Z') @ facing()
    o.data.transform(M); o.location = G(at); apply_transform(o); return o


def lamp(m, x0, y0, x1, y1, z, back=False, parts=(), r=.02):
    """燈：深色燈座，裡面幾塊發光面（材質、輪廓比例），外面一層燈罩邊"""
    out = []; s = -1 if back else 1
    for k in (1, -1):
        def q(a, b, c, d):
            u, v = sorted((k * (x0 + (x1 - x0) * a), k * (x0 + (x1 - x0) * c))); return rect(u, y0 + (y1 - y0) * b, v, y0 + (y1 - y0) * d)
        out.append(plate_('lamp_base', q(0, 0, 1, 1), 'z', z, m.gloss, .03, r, s))
        for mat, *b in parts: out.append(plate_('lamp_' + mat, q(*b), 'z', z + s * .012, getattr(m, mat), .012, .004, s))
    return out


HEAD = [('silver', .06, .12, .94, .88), ('lens', .12, .20, .50, .80), ('lens', .56, .20, .80, .80), ('amber', .84, .20, .92, .80)]
TAIL = [('tail', .06, .10, .94, .52), ('amber', .06, .56, .94, .76), ('reverse', .06, .80, .94, .94)]


def mirrors_(m, x, y, z, w=.17, h=.24, arm=.18):
    out = []
    for s in (1, -1):
        out += [box('mirror', (w, h, .07), (s * (x + arm), y, z), m.black, r=.025), box('mirror_face', (w * .84, h * .88, .006), (s * (x + arm), y, z - .036), m.chrome, r=.002), tube('mirror_arm', [(s * (x - .02), y + h * .3, z - .02), (s * (x + arm * .5), y + h * .36, z), (s * (x + arm), y + h * .3, z)], .012, m.black, n=8), tube('mirror_arm', [(s * (x - .02), y - h * .4, z - .02), (s * (x + arm), y - h * .4, z)], .010, m.black, n=8)]
    return out


def wipers(m, y, z, xs, l=.6):
    return [ribbon('wiper', [(x + l * t, y + .03 + .04 * t, z + .012 - .03 * t) for t in np.linspace(0, 1, 6)], .012, .010, m.black, up=(0, 1, 0)) for x in xs]


def van(m):
    """廂型車（貨運最常見的那種）：短車頭、滑門、整片側板"""
    L, W, H = 4.90, .945, 1.98; F, B = L / 2, -L / 2; A = (1.50, -1.45); r = .325
    prof = [(F, .34), (F, .78), (F - .10, 1.00), (F - .34, 1.12), (F - 1.02, 1.83), (F - 1.45, 1.94), (0, H), (B + .5, H - .01), (B + .10, H - .08), (B, H - .30), (B, .40), (B + .10, .30)] + arch(A[1], r, .28)[::-1] + arch(A[0], r, .28)[::-1] + [(F - .12, .26)]
    o = [slab('body', prof, -W, W, m.paint, .075, 4)]
    for s in (1, -1):
        x = s * W
        o += [plate_('glass', [(F - .52, 1.18), (F - 1.05, 1.74), (F - 1.62, 1.76), (F - 1.62, 1.14), (F - .60, 1.12)], 'x', x, m.gloss, .012, .04, s), plate_('glass', rect(-.62, 1.15, .70, 1.76), 'x', x, m.gloss, .012, .05, s), plate_('glass', rect(B + .22, 1.15, -.72, 1.75), 'x', x, m.gloss, .012, .05, s)]
        o += seam([(F - 1.70, .37), (F - 1.70, 1.82), (F - 1.02, 1.80), (F - .47, 1.10), (F - .62, .86), (F - 1.12, .80), (F - 1.37, .56), (F - 1.38, .37)], x, m.liner, s) + frame('seam', -.67, .36, .75, 1.86, 'x', x, m.liner, side=s) + [box('handle', (.022, .030, .15), (x + s * .008, .98, z), m.black, r=.008) for z in (F - 1.58, .60)]
        o += [plate_('rail', rect(B + .10, .965, -.70, .985), 'x', x, m.black, .012, side=s), plate_('mould', rect(-1.0, .50, 1.05, .58), 'x', x, m.black, .02, .02, s)]
    fr = lambda t: (F - .34 - .68 * t, 1.12 + .71 * t)   # 擋風玻璃的斜面
    v = []
    for t in (.05, .93): z, y = fr(t); v += [(-(W - .10 - .05 * t), y + .010, z + .010), (W - .10 - .05 * t, y + .010, z + .010)]
    g = obj('windshield', v, [(0, 1, 3, 2)], m.gloss); mod(g, 'SOLIDIFY', thickness=.016, offset=0); bake(g); recalc(g); o.append(weighted(shade(g)))
    o += [plate_('grille', RP_(-.46, .66, .46, .76, .03), 'z', F + .004, m.black, .02), plate_('grille', rect(-.60, .36, .60, .50), 'z', F + .004, m.black, .02, .03)] + [plate_('bar', rect(-.44, y, .44, y + .012), 'z', F + .014, m.chrome, .012) for y in (.685, .72)]
    o += lamp(m, .52, .62, .86, .80, F + .004, parts=HEAD) + lamp(m, .80, .86, .92, 1.36, B - .004, True, TAIL)
    o += [plate_('glass', RP_(-.72, 1.18, .72, 1.70, .06), 'z', B - .003, m.gloss, .012, side=-1), box('bumper', (1.84, .24, .12), (0, .42, B - .005), m.black, r=.03), plate_('seam', rect(-.80, .60, .80, .608), 'z', B, m.liner, .004, side=-1), box('handle', (.30, .05, .03), (0, .92, B - .012), m.black, r=.01)]
    o += plates(m, F, .43, B, .76) + mirrors_(m, W, 1.20, F - .86, .15, .19, .12) + wipers(m, 1.15, F - .33, (-.62, .02)) + wheels(m, A, .815, r, .20, steel=False)
    return o, dict(lean=.085, y0=.95, y1=H, bow=.16, F=F, nose=.75, tail=.05, B=B)


RP_ = lambda x0, y0, x1, y1, r: round_poly(rect(x0, y0, x1, y1), r, 4)


def plates(m, F, yf, B, yb, s='ABC-2087', w=.38):
    o = []
    for z, y, k in ((F, yf, 1), (B, yb, -1)):
        o += [box('plate_frame', (w + .02, .17, .02), (0, y, z + k * .02), m.black, r=.004), box('plate', (w, .15, .008), (0, y, z + k * .032), m.plate, r=.002)]
        o.append(words(s, .072, (0, y, z + k * .0375), m.ink, k < 0))
    return o


def cab(m, F, D, W, y0, H, belt, slope, ax, r):
    """平頭車頭：回傳零件。F 車頭最前面、D 深度、belt 腰線"""
    P = m.paint; o = [box('liner', (W * 1.1, .5, D - .2), (0, y0 + .30, F - D / 2), m.liner, r=.01)]
    prof = [(F, y0), (F, belt), (F - slope, H - .12), (F - slope - .16, H), (F - D, H), (F - D, y0)] + arch(ax, r, y0, 18)[::-1]
    o.append(slab('cab', prof, -W, W, P, .07, 4))
    n = np.array((slope, H - .12 - belt)); n = n / np.linalg.norm(n); zz = lambda y: F - slope * (y - belt) / (H - .12 - belt)
    g = obj('windshield', [(x, y, zz(y) + .008) for y in (belt + .05, H - .20) for x in (-W + .09, W - .09)], [(0, 1, 3, 2)], m.gloss); mod(g, 'SOLIDIFY', thickness=.02, offset=0); bake(g); recalc(g); o.append(weighted(shade(g)))
    for s in (1, -1):
        zf = zz(H - .24) - .12
        o += [plate_('glass', [(zz(belt + .02) - .14, belt - .02), (zf, H - .24), (F - D + .22, H - .24), (F - D + .22, belt - .02)], 'x', s * W, m.gloss, .012, .04, s)]
        yb = r * 2.08 + .05; o += seam([(F - D + .13, yb), (F - D + .13, H - .16), (zz(H - .16) - .07, H - .16), (zz(belt) - .06, belt), (F - .06, yb)], s * W, m.liner, s) + [box('handle', (.024, .035, .16), (s * (W + .008), belt - .16, F - D + .34), m.black, r=.008)]
    return o


def minitruck(m):
    """小發財：短車頭、開放式貨斗、帆布架與紙箱"""
    L, W, H = 4.10, .795, 1.88; F, B = L / 2, -L / 2; A = (1.30, -1.05); r = .28; D = 1.42
    o = cab(m, F, D, W, .36, H, 1.06, .42, A[0], r) + [box('bumper', (1.58, .22, .10), (0, .42, F - .01), m.black, r=.03), plate_('grille', RP_(-.40, .80, .40, .90, .02), 'z', F + .004, m.black, .02)]
    o += lamp(m, .44, .66, .74, .86, F + .004, parts=HEAD) + mirrors_(m, W, 1.24, F - .30, .13, .18, .12) + wipers(m, 1.09, F + .0, (-.52, .04), .5)
    z0, z1 = F - D - .05, B + .02; y = .72
    o += [slab('bed_floor', rect(z1, y - .10, z0, y), -W + .02, W - .02, m.paint, .01, 2)] + [slab('bed_side', rect(z1, y - .04, z0, y + .34), s * (W - .015) - .018, s * (W - .015) + .018, m.paint, .012, 2) for s in (1, -1)]
    o += [box('bed_gate', (W * 2 - .06, .36, .03), (0, y + .15, z), m.paint, r=.01) for z in (z1, z0)] + [box('rib', (.012, .28, .05), (s * (W + .008), y + .15, z), m.paint, r=.004) for s in (1, -1) for z in np.linspace(z1 + .25, z0 - .25, 5)]
    # 後窗架與紙箱、籃子
    o += [tube('rack', [(-W + .05, y, z0 - .03), (-W + .05, 1.62, z0 - .03), (W - .05, 1.62, z0 - .03), (W - .05, y, z0 - .03)], .018, m.steel, n=8), tube('rack', [(-W + .05, 1.24, z0 - .03), (W - .05, 1.24, z0 - .03)], .014, m.steel, n=8)]
    q = np.random.default_rng(7); zc = z0 - .32
    for i in range(3):
        for x in (-.44, .02, .46):
            h = .30 + .22 * q.random(); o.append(box('crate', (.40, h, .50), (x, y + h / 2, zc - i * .58), (m.wood, m.box, m.cargo)[int(q.integers(3))], r=.008))
    o += [box('chassis', (.90, .16, 3.4), (0, .50, -.1), m.liner, r=.01), box('tail_bar', (1.40, .12, .05), (0, .50, B + .02), m.black, r=.01)] + lamp(m, .42, .47, .72, .60, B - .008, True, [('tail', .05, .15, .45, .85), ('amber', .48, .15, .72, .85), ('reverse', .75, .15, .95, .85)]) + plates(m, F + .03, .42, B - .01, .53, w=.32)
    for s in (1, -1): o.append(slab('fender', arch(A[0], r, .36, 18) + arch(A[0], r * 1.10, .36, 18)[::-1], s * W - .05, s * W + .010, m.black, .006, 1))
    o += wheels(m, A, .69, r, .165)
    return o, dict(lean=.05, y0=1.05, y1=H, bow=.10, F=F, nose=.5, tail=0, B=B, only='front')


def boxed(m, z0, z1, y0, y1, W, mat, ribs=0):
    """貨廂：鋁框、門、門桿、反光條"""
    o = [slab('cargo_box', rect(z0, y0, z1, y1), -W, W, mat, .012, 1)]
    for s in (1, -1):
        o += [box('rail', (.03, .07, z1 - z0 + .02), (s * (W - .004), y, (z0 + z1) / 2), m.steel, r=.008) for y in (y0 + .03, y1 - .03)] + [box('corner', (.05, y1 - y0, .05), (s * (W - .012), (y0 + y1) / 2, z), m.steel, r=.01) for z in (z0 + .012, z1 - .012)]
        if ribs: o += [box('rib', (.024, y1 - y0 - .14, .07), (s * W, (y0 + y1) / 2, z), mat, r=.008, seg=1) for z in np.linspace(z0 + .16, z1 - .16, ribs)]
        for i in range(int((z1 - z0) / .9)): o.append(plate_('strip', rect(z0 + .3 + i * .9, y0 + .09, z0 + .75 + i * .9, y0 + .14), 'x', s * (W + (.013 if ribs else .002)), m.stripe if i % 2 else m.strip2, .006, side=s))
        for x in (.30, .78): o.append(tube('door_bar', [(s * x, y0 + .06, z0 - .035), (s * x, y1 - .06, z0 - .035)], .015, m.steel, n=8)); o += [box('hinge', (.09, .05, .05), (s * x, y, z0 - .02), m.steel, r=.006) for y in (y0 + .25, y0 + 1.0, y1 - .25)]
        o.append(box('latch', (.26, .035, .03), (s * .54, y0 + .75, z0 - .035), m.steel, r=.006))
    o.append(plate_('seam', rect(-.006, y0 + .05, .006, y1 - .05), 'z', z0, m.liner, .004, side=-1)); return o


def rear_bar(m, B, W, y=.55):
    return [box('under_bar', (W * 2 - .2, .12, .08), (0, y, B + .06), m.steel, r=.012), box('lamp_bar', (W * 2 - .06, .17, .07), (0, y + .28, B + .04), m.black, r=.012)] + lamp(m, W - .52, y + .215, W - .06, y + .345, B + .002, True, [('tail', .04, .12, .40, .88), ('amber', .43, .12, .70, .88), ('reverse', .73, .12, .96, .88)]) + [box('bracket', (.06, .3, .06), (s * .55, y + .14, B + .10), m.steel, r=.006) for s in (1, -1)] + [box('mudflap', (.42, .36, .012), (s * (W - .30), .36, B + .22), m.black, r=.003) for s in (1, -1)]


def truck(m):
    """中型廂式貨車"""
    L, W, H = 8.5, 1.12, 3.3; F, B = L / 2, -L / 2; r = .42; A = (F - 1.05, B + 2.1); D = 1.75
    o = cab(m, F, D, W - .06, .62, 2.42, 1.42, .16, A[0], r)
    o += [box('bumper', (2.16, .34, .16), (0, .55, F - .02), m.paint, r=.05), plate_('grille', RP_(-.72, 1.02, .72, 1.28, .04), 'z', F + .006, m.black, .03)] + [plate_('bar', rect(-.68, y, .68, y + .02), 'z', F + .02, m.chrome, .012) for y in (1.09, 1.16, 1.23)]
    o += lamp(m, .64, .48, 1.0, .66, F + .064, parts=HEAD) + mirrors_(m, W - .06, 1.86, F - .02, .18, .36, .20) + wipers(m, 1.46, F + .01, (-.82, -.05, .5), .55) + [box('step', (.12, .05, .5), (s * (W - .06), .50, F - 1.05 - .55), m.black, r=.01) for s in (1, -1)]
    o += [slab('deflector', [(F - .42, 2.40), (F - 1.05, 2.95), (F - 1.40, 3.0), (F - 1.40, 2.40)], -.86, .86, m.paint, .06, 3)]
    o += boxed(m, B + .02, F - D - .12, .98, H, W + .09, m.box, 0) + rear_bar(m, B, W + .05, .52)
    o += [box('chassis', (.86, .24, L - 1.2), (0, .78, -.3), m.liner, r=.01), box('tank', (.42, .42, .9), (.82, .66, .2), m.steel, r=.10, seg=4), box('toolbox', (.40, .38, .7), (-.84, .66, .3), m.black, r=.02)]
    for s in (1, -1):
        o += [slab('fender', arch(A[0], r, .62) + [(p[0], p[1]) for p in arch(A[0], r * 1.12, .62)[::-1]], s * (W - .06) - .20, s * (W - .06) + .015, m.black, .006, 1), box('side_guard', (.03, .10, 2.0), (s * W, .62, -1.0), m.steel, r=.008), box('side_guard', (.03, .10, 2.0), (s * W, .84, -1.0), m.steel, r=.008)]
        o.append(words('山路貨運', .46, (s * (W + .094), 2.35, -1.2), m.accent2 if hasattr(m, 'accent2') else m.red, side=s)); o.append(words('SHANLU EXPRESS', .15, (s * (W + .094), 1.98, -1.2), m.ink, side=s))
    o += plates(m, F + .06, .50, B - .012, .80) + wheels(m, A, .95, r, .24, dual=(A[1],))
    return o, dict(lean=0, y0=1, y1=2, bow=.06, F=F, nose=.4, tail=0, B=B, only='front')


def semi(m):
    """聯結車：雙軸曳引車＋三軸板台、貨櫃"""
    L, W, H = 16.5, 1.14, 4.0; F, B = L / 2, -L / 2; r = .50; A = (F - 1.45, F - 4.85); T3 = (B + 1.35, B + 2.65, B + 3.95); D = 2.25
    o = cab(m, F, D, W, .75, 3.0, 1.75, .14, A[0], r)
    o += [slab('roof_fairing', [(F - .30, 2.96), (F - .75, 3.45), (F - 1.5, 3.82), (F - D, 3.88), (F - D, 2.96)], -W + .06, W - .06, m.paint, .10, 4), box('bumper', (2.26, .46, .20), (0, .62, F - .02), m.paint, r=.07, seg=3), plate_('grille', RP_(-.80, .98, .80, 1.62, .06), 'z', F + .006, m.black, .03)] + [plate_('bar', rect(-.75, y, .75, y + .03), 'z', F + .022, m.chrome, .014) for y in (1.08, 1.21, 1.34, 1.47)]
    o += lamp(m, .60, .52, 1.06, .74, F + .084, parts=HEAD) + mirrors_(m, W, 2.35, F - .06, .20, .46, .20) + wipers(m, 1.80, F + .01, (-.88, -.10, .48), .58) + [box('visor', (2.0, .05, .26), (0, 2.90, F - .02), m.gloss, r=.02)] + [box('marker', (.10, .04, .05), (x, 3.02, F - .38), m.amber, r=.01) for x in (-.7, -.35, 0, .35, .7)]
    o += [box('cab_step', (.16, .06, .5), (s * (W - .03), y, F - .60), m.black, r=.01) for s in (1, -1) for y in (.42, .78)] + [box('fuel_tank', (.55, .60, 1.25), (s * .84, .78, F - 3.0), m.steel, r=.12, seg=4) for s in (1, -1)] + [box('chassis', (.80, .28, 5.4), (0, .92, F - 3.2), m.liner, r=.01), box('fifth_wheel', (.9, .08, .9), (0, 1.12, A[1]), m.black, r=.03)]
    z1 = F - D - .55
    o += boxed(m, B + .03, z1, 1.42, H, 1.22, m.cargo, 26) + [box('deck', (2.36, .16, z1 - B), (0, 1.33, (z1 + B) / 2), m.steel, r=.01)] + [box('beam', (.20, .34, z1 - B - 1), (s * .5, 1.08, (z1 + B) / 2 - .4), m.steel, r=.01) for s in (1, -1)] + rear_bar(m, B, 1.2, .62)
    zl = A[1] - 1.7; o += [box('leg', (.12, .95, .12), (s * .72, .72, zl), m.steel, r=.01) for s in (1, -1)] + [box('foot', (.26, .03, .26), (s * .72, .22, zl), m.steel, r=.005) for s in (1, -1)] + [box('side_guard', (.03, .11, 4.2), (s * 1.16, y, zl - 2.6), m.steel, r=.008) for s in (1, -1) for y in (.60, .86)]
    for s in (1, -1):
        o.append(slab('fender', arch(A[0], r, .75) + arch(A[0], r * 1.1, .75)[::-1], s * W - .22, s * W + .012, m.black, .006, 1))
        for z in T3 + (A[1],): o.append(slab('mudguard', arch(z, r * .98, r * .92 + .20, 14) + arch(z, r * 1.04, r * .92 + .20, 14)[::-1], s * .72, s * 1.18, m.black, .004, 1))
        o += [words('山海航運', .80, (s * 1.246, 2.95, -2.6), m.box, side=s), words('SHANHAI LINE', .26, (s * 1.246, 2.32, -2.6), m.box, side=s)]
    o += plates(m, F + .075, .60, B - .012, .90) + wheels(m, A + T3, .98, r, .27, dual=(A[1],) + T3)
    return o, dict(lean=0, y0=1, y1=2, bow=.07, F=F, nose=.4, tail=0, B=B, only='front')


def bus(m):
    """國道客運：整片前擋、黑色側窗帶、行李艙、車頂空調"""
    L, W, H = 12.2, 1.245, 3.6; F, B = L / 2, -L / 2; r = .50; A = (F - 2.65, B + 3.1); T0 = 3.36
    prof = [(F, .34), (F, 1.15), (F - .26, 2.75), (F - .60, T0), (B + .5, T0), (B + .12, T0 - .14), (B, T0 - .5), (B, .42), (B + .15, .34)] + arch(A[1], r, .34)[::-1] + arch(A[0], r, .34)[::-1]
    o = [slab('body', prof, -W, W, m.paint, .11, 5)]
    zz = lambda y: F - .26 * (y - 1.15) / 1.60
    g = obj('windshield', [(x, y, zz(y) + .010) for y in (1.16, 2.72) for x in (-W + .06, W - .06)], [(0, 1, 3, 2)], m.gloss); mod(g, 'SOLIDIFY', thickness=.026, offset=0); bake(g); recalc(g); o.append(weighted(shade(g)))
    q = lambda y: (F - .26 - .34 * (y - 2.75) / .61) + .012
    y0, y1 = 2.78, 3.20; g = obj('sign_glass', [(x, y, q(y)) for y in (y0, y1) for x in (-W + .10, W - .10)], [(0, 1, 3, 2)], m.gloss); mod(g, 'SOLIDIFY', thickness=.02, offset=0); bake(g); recalc(g); o.append(weighted(shade(g)))
    s_ = words('1688  臺北－高雄', .24, (0, 0, 0), m.led); s_.data.transform(Matrix.Rotation(math.atan2(.34, .61), 4, 'X')); s_.location = G((0, 2.99, q(2.99) + .018)); apply_transform(s_); o.append(s_)
    for s in (1, -1):
        x = s * W; o += [plate_('glass', [(F - .55, 1.62), (F - .72, 2.88), (B + .45, 2.88), (B + .45, 1.62)], 'x', x, m.gloss, .016, .08, s)] + [plate_('pillar', rect(z - .014, 1.64, z + .014, 2.86), 'x', x + s * .006, m.liner, .006, side=s) for z in np.arange(B + 1.9, F - 1.4, 1.42)]
        o += [plate_('swoosh', [(F - .3, 1.02), (F - .3, 1.18), (0, 1.46), (B + .1, 1.52), (B + .1, 1.34), (0, 1.26)], 'x', x, m.cargo, .006, side=s), plate_('swoosh', [(F - .3, .88), (F - .3, .94), (0, 1.16), (B + .1, 1.26), (B + .1, 1.20), (0, 1.08)], 'x', x, m.gloss, .006, side=s)]
        for i in range(3): o += frame('seam', A[1] + .85 + i * 1.62, .46, A[1] + 2.40 + i * 1.62, 1.04, 'x', x, m.liner, .010, s) + [box('latch', (.02, .035, .12), (x + s * .004, .92, A[1] + 1.62 + i * 1.62), m.black, r=.006)]
        o.append(words('山路客運', .36, (s * (W + .004), 3.09, -1.2), m.cargo, side=s))
    o += frame('seam', F - 1.52, .40, F - .62, 2.60, 'x', -W, m.liner, .014, -1) + [plate_('door_glass', RP_(F - 1.46, .70, F - .68, 2.52, .06), 'x', -W, m.gloss, .018, side=-1)]
    o += [slab('ac', [(1.6, T0 - .02), (1.45, H), (-1.7, H), (-1.9, T0 - .02)], -.86, .86, m.paint, .07, 3)] + [box('vent', (1.2, .012, .10), (0, H + .002, z), m.black, r=.003) for z in np.arange(-1.3, 1.2, .24)]
    o += lamp(m, .72, .74, 1.14, .98, F + .006, parts=HEAD, r=.05) + [plate_('drl', rect(k * .93 - .2, .69, k * .93 + .2, .71), 'z', F + .012, m.drl, .010) for k in (1, -1)] + [plate_('grille', RP_(-.55, .52, .55, .66, .02), 'z', F + .006, m.black, .02)]
    for s in (1, -1): o += [tube('mirror_arm', bez([(s * (W - .12), 3.06, F - .45), (s * (W + .04), 3.02, F + .10), (s * (W + .06), 2.70, F + .26), (s * (W + .06), 2.50, F + .26)], 5), .026, m.black, n=10), box('mirror', (.20, .44, .11), (s * (W + .06), 2.28, F + .25), m.black, r=.04, seg=3), box('mirror_face', (.17, .38, .006), (s * (W + .06), 2.28, F + .192), m.chrome, r=.002)]
    o += wipers(m, 1.20, F + .012, (-1.02, .06), .92) + lamp(m, .98, .95, 1.16, 1.75, B - .006, True, TAIL) + [plate_('glass', RP_(-.98, 2.05, .98, 2.85, .08), 'z', B - .004, m.gloss, .014, side=-1), plate_('grille', RP_(-.80, .92, .80, 1.62, .04), 'z', B - .004, m.black, .014, side=-1), box('bumper', (2.44, .30, .12), (0, .55, B - .0), m.paint, r=.04)] + [box('louver', (1.5, .022, .03), (0, y, B - .02), m.trim, r=.005) for y in np.arange(.99, 1.6, .075)]
    o += [words('山路客運', .22, (0, 1.80, B - .006), m.cargo, True)] + plates(m, F + .0, .43, B - .055, .55, 'KAA-87', .40) + wheels(m, A, 1.03, r, .28, dual=(A[1],))
    return o, dict(lean=.035, y0=1.6, y1=H, bow=.16, F=F, nose=.9, tail=.05, B=B)


MODELS = dict(van=van, minitruck=minitruck, truck=truck, semi=semi, bus=bus)


def bend(objs, d):
    """整台一起變形：往上收窄、車頭（車尾）中央往前凸"""
    W = max(abs(UNG(v.co)[0]) for o in objs for v in o.data.vertices if o.name.startswith(('body', 'cab')))
    for o in objs:
        if o.name.startswith(('tyre', 'rim', 'nut')): continue
        for v in o.data.vertices:
            x, y, z = UNG(v.co); front = z > d['F'] - 2.4
            if d['lean'] and (front or d.get('only') != 'front'): x *= 1 - d['lean'] * smooth(d['y0'], d['y1'] + .3, y) * 1.4
            u = min(1, abs(x) / W)
            z -= d['bow'] * u * u * smooth(d['F'] - d['nose'], d['F'] - .02, z)
            if d['tail']: z += d['tail'] * u * u * smooth(d['B'] + .5, d['B'] + .02, z)
            v.co = G((x, y, z))
        o.data.update()


def build():
    reset(); m = Mats(dict(neon=(1, .97, .92), drl='drl_white', ambient=(1, .75, .5), second=((.012, .012, .013), .45, 0, .4, .1), set=dict(SET, amber=mk('indicator', (.55, .16, .01), .25, emit=(1, .35, .02), power=.25), accent2=mk('accent', (.02, .10, .32), .4))))
    objs, d = MODELS[ID[3:]](m); objs = [o for o in objs if o]
    for o in objs: apply_transform(o)
    # 平面切細一點，變形後才是曲面
    for o in objs:
        if o.name.startswith(('body', 'cab.', 'cab', 'windshield', 'bumper', 'glass', 'sign_glass', 'visor', 'grille', 'lamp', 'bar')) and not o.name.startswith('cab_'):
            bm = bmesh.new(); bm.from_mesh(o.data)
            for i in range(-3, 4): bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(i * .3, 0, 0), plane_no=(1, 0, 0))
            bm.to_mesh(o.data); bm.free(); shade(o); weighted(o)
    bend(objs, d); say('造型', ID)
    return m, None


Z = {'ai-van': 1.4, 'ai-minitruck': 1.25, 'ai-truck': 2.3, 'ai-semi': 3.6, 'ai-bus': 3.0}.get(ID, 1)
if __name__ == '__main__': run(build, {'zoom': Z, 'fov': .95, 'lift': .25 * Z, 'fill': [], 'cabin': {}, 'open': lambda: None}, ID)
