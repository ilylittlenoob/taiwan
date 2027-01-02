"""
武嶺亭（標高 3275 公尺的石牌）與觀景平台的零件：<python> tools/blender/wuling.py --out <檔.glb> [--shots <資料夾>]
外觀與比例參考使用者提供的三張照片（2022 年整修後：深色坐板與石材基座、亂石矮牆、灰藍色欄杆）；照片只用來對照，貼圖全部由這裡產生。
座標和遊戲相同：y 向上、+Z 是正面、y = 0 是平台面，公尺。
字的輪廓取自 Yuji Boku 與霞鶩文楷 TC（SIL OFL 1.1），由 tools/build-wuling-models.mjs 下載。
節點：pavilion 亭子；post 欄杆立柱；swatch_* 是矮牆、壓頂、地坪的材質樣片（形狀由 SiteModels.ts 依輪廓產生）。
"""
import math, os, sys
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image, ImageDraw, ImageFont, ImageFilter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kit as K

args = sys.argv[1:]
opt = lambda k, d=None: args[args.index(k) + 1] if k in args else d
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../..')
FONTS = opt('--fonts', os.path.join(ROOT, 'data/fonts'))
rng = np.random.default_rng(3275)
K.reset()

# ───────── 貼圖 ─────────
def blur(a, r):
    """可以無縫接續的高斯模糊"""
    f = np.fft.rfft2(a, axes=(0, 1))
    y = np.fft.fftfreq(a.shape[0])[:, None]; x = np.fft.rfftfreq(a.shape[1])[None]
    g = np.exp(-2 * (np.pi * r) ** 2 * (x * x + y * y))
    return np.fft.irfft2(f * (g[..., None] if a.ndim == 3 else g), s=a.shape[:2], axes=(0, 1))

def unit(a): return (a - a.min()) / (a.max() - a.min())
def noise(h, w, *rs):
    out = np.zeros((h, w)); k = 1
    for r in rs: n = blur(rng.standard_normal((h, w)), r); out += n / n.std() * k; k *= .55
    return unit(out)

def normal(h, k):
    """高度（像素）→ 法線；列 0 在上面"""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * .5 * k; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * .5 * k
    n = np.stack([-dx, dy, np.ones_like(h)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * .5 + .5

def image(name, a, data=False):
    h, w = a.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=False, is_data=data)
    px = np.ones((h, w, 4), np.float32); px[..., :3] = np.clip(a, 0, 1)[::-1]
    im.pixels.foreach_set(px.ravel()); im.pack(); return im

def lay(base, c, m): return base * (1 - m[..., None]) + np.array(c) * m[..., None]
def rgb(h): return np.array([h >> 16 & 255, h >> 8 & 255, h & 255]) / 255

MATS, SCALE = {}, {}
def material(name, color, rough, bump=None, k=1., scale=1., metal=0.):
    """scale＝一張貼圖幾公尺（None＝網格自己給 UV）"""
    m = bpy.data.materials.new(name); m.use_nodes = True; m.use_backface_culling = True
    nt = m.node_tree; I = nt.nodes['Principled BSDF'].inputs
    I['Roughness'].default_value = rough; I['Metallic'].default_value = metal
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = image(name, color)
    v = nt.nodes.new('ShaderNodeVertexColor'); v.layer_name = 'Color'
    x = nt.nodes.new('ShaderNodeMix'); x.data_type = 'RGBA'; x.blend_type = 'MULTIPLY'; x.inputs[0].default_value = 1
    nt.links.new(t.outputs[0], x.inputs[6]); nt.links.new(v.outputs[0], x.inputs[7]); nt.links.new(x.outputs[2], I['Base Color'])
    if bump is not None:
        n = nt.nodes.new('ShaderNodeNormalMap'); tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = image(name + '_n', normal(bump, k), True)
        nt.links.new(tn.outputs[0], n.inputs[1]); nt.links.new(n.outputs[0], I['Normal'])
    MATS[name] = m; SCALE[name] = scale

def font(f, size): return ImageFont.truetype(os.path.join(FONTS, f), size)

def textures():
    S = 512
    # 琉璃瓦：釉色深淺不均、細開片、落灰
    n, f = noise(S, S, 60, 14), noise(S, S, 3, 1)
    c = np.stack([.70 + .15 * n, .285 + .11 * n, .175 + .08 * n], -1) * (.9 + .16 * f)[..., None]
    c = lay(c, rgb(0x6e5a50), np.clip((noise(S, S, 20, 4) - .68) * 3, 0, .5))
    material('glaze', c, .42, f * 1.2 + n * 4, 1, .5)
    # 彩繪水泥：顏色在頂點上，貼圖只有顆粒、剝落
    n, f = noise(S, S, 30, 8), noise(S, S, 2, .8)
    c = np.repeat((.80 + .16 * n + .10 * (f - .5))[..., None], 3, -1); c = lay(c, (.62, .60, .56), np.clip((noise(S, S, 9, 3) - .70) * 6, 0, .7))
    material('plaster', c, .86, f * 2 + n * 3, 1.1, .5)
    # 粉紅洗石子：密集的小石粒
    P = rng.random((9000, 2)) * S; from_ = np.full((S, S), 9., np.float32); who = np.zeros((S, S), int)
    yy, xx = np.mgrid[0:S, 0:S]
    for i, (px, py) in enumerate(P):
        x0, y0 = int(px) - 6, int(py) - 6; ix = np.arange(x0, x0 + 13); iy = np.arange(y0, y0 + 13)
        d = np.hypot(ix[None] - px, iy[:, None] - py); gx = np.ix_(iy % S, ix % S); m = d < from_[gx]
        a = from_[gx]; a[m] = d[m]; from_[gx] = a; b = who[gx]; b[m] = i; who[gx] = b
    tone = np.array([rgb(h) for h in (0xc08a84, 0xb0746e, 0xcf9f98, 0x9c5f5c, 0xd9bdb4, 0x7d4a4a, 0xe3d6cc, 0x5a3a3c)]); pick = rng.choice(8, len(P), p=[.28, .22, .2, .12, .08, .05, .03, .02])
    edge = np.clip((from_ - 1.6) / 2.2, 0, 1)
    c = lay(tone[pick][who], rgb(0xb98880), edge * .8) * (.92 + .12 * noise(S, S, 40, 9))[..., None]
    material('terrazzo', c, .6, (1 - edge) * 1.4, .9, .55)
    # 深色坐板（塑木）：長條紋
    g = unit(blur(rng.standard_normal((S, S)), 1) * 0 + np.fft.irfft2(np.fft.rfft2(rng.standard_normal((S, S))) * np.exp(-2 * (np.pi * np.array([1.1, 60])[0] * np.fft.fftfreq(S)[:, None]) ** 2 - 2 * (np.pi * 60 * np.fft.rfftfreq(S)[None]) ** 2), s=(S, S)))
    c = lay(np.ones((S, S, 3)) * rgb(0x5c626c), rgb(0x3d424b), np.clip((g - .45) * 2, 0, 1)) * (.9 + .2 * noise(S, S, 50, 12))[..., None]
    material('plank', c, .55, g * 5, .8, .8)
    # 深色石片基座：一皮一皮的薄石
    H = np.zeros((S, S)); T = np.zeros((S, S)); y = 0
    while y < S:
        h = min(S - y, int(rng.integers(22, 66))); h = h if S - y - h > 30 else S - y; x = int(rng.integers(0, S)); end = x + S
        while x < end:
            w = min(end - x, int(rng.integers(60, 240))); w = w if end - x - w > 50 else end - x
            ix = np.arange(x, x + w) % S; e = np.minimum(np.minimum(np.arange(w), w - 1 - np.arange(w))[None], np.minimum(np.arange(h), h - 1 - np.arange(h))[:, None])
            H[np.ix_(np.arange(y, y + h), ix)] = np.clip(e / 3, 0, 1) * (8 + rng.random() * 8); T[np.ix_(np.arange(y, y + h), ix)] = rng.random(); x += w
        y += h
    H += noise(S, S, 7, 2) * 9 * (H > 0)
    c = lay(np.ones((S, S, 3)) * rgb(0x1f2124), rgb(0x3d3b3b), T * .6 + .3 * noise(S, S, 6, 2)) * (.6 + .4 * np.clip(H / 9, 0, 1))[..., None]
    material('ledger', c, .62, H, .55, .8)
    # 亂石矮牆：大塊不規則石面、灰縫
    S = 1024; side = 9; pts = (np.stack(np.meshgrid(np.arange(side), np.arange(side)), -1).reshape(-1, 2) + .5 + (rng.random((side * side, 2)) - .5) * .85) * S / side
    yy, xx = np.mgrid[0:S, 0:S]; wx, wy = (noise(S, S, 30, 9) - .5) * 32, (noise(S, S, 30, 9) - .5) * 32
    d1 = np.full((S, S), 1e9); d2 = d1.copy(); who = np.zeros((S, S), int)
    for i, p in enumerate(pts):
        dx = (xx + wx - p[0] + S / 2) % S - S / 2; dy = (yy + wy - p[1] + S / 2) % S - S / 2; d = np.hypot(dx * .88, dy); m = d < d1
        d2 = np.where(m, d1, np.minimum(d2, d)); who = np.where(m, i, who); d1 = np.where(m, d, d1)
    gap = blur(d2 - d1, 1.5); face = np.clip((gap - 5) / 6, 0, 1)
    tone = np.array([rgb(h) for h in (0x968d7e, 0xa89c87, 0x85807a, 0xb09a78, 0x8c7a5e, 0x9f9a92, 0x77716a, 0xb9ad98)])[rng.choice(8, len(pts), p=[.22, .19, .18, .05, .05, .16, .09, .06])]
    n = noise(S, S, 24, 6, 2)
    c = tone[who] * (.95 + .55 * n)[..., None]; c = lay(c, rgb(0x8a6a44), np.clip((noise(S, S, 40, 10) - .66) * 3, 0, .5)); c = lay(c, rgb(0x5d6142), np.clip((noise(S, S, 26, 5) - .70) * 4, 0, .55))
    c = lay(c, rgb(0x6c6a65), 1 - face)
    material('rubble', c, .92, face * 16 + n * 15 * face + noise(S, S, 3, 1) * 3, .6, 3.)
    # 壓頂與地坪：混凝土，水痕、溫差造成的細裂
    S = 1024; n, f = noise(S, S, 90, 26), noise(S, S, 2, .8)
    c = np.ones((S, S, 3)) * rgb(0xa6a39b) * (.78 + .3 * n + .09 * (f - .5))[..., None]; c = lay(c, rgb(0x716e67), np.clip((noise(S, S, 50, 14) - .62) * 2.4, 0, .5))
    material('concrete', c, .88, f * 1.5 + n * 4, 1, 3.)
    # 整修後的地坪：3 × 1.5 m 的大面混凝土板，淺色切縫
    c = np.ones((S, S, 3)) * rgb(0x9a968d) * (.80 + .26 * noise(S, S, 120, 34) + .08 * (noise(S, S, 2, .8) - .5))[..., None]; c = lay(c, rgb(0x6a665f), np.clip((noise(S, S, 44, 12) - .64) * 2.6, 0, .5))
    yy, xx = np.mgrid[0:S, 0:S]; j = np.minimum(np.minimum(yy % (S // 2), S // 2 - yy % (S // 2)), np.minimum(xx, S - xx)); c *= (1 - .16 * np.exp(-j / 16))[..., None]; c = lay(c, rgb(0xc4c0b6), (j < 2.2) * .8)
    material('paving', c, .8, n * 3 + noise(S, S, 2) * 1.2 - (j < 2.6) * 4, 1, 3.)
    # 粉體塗裝的鋼件
    S = 256; n = noise(S, S, 24, 5); c = np.repeat((.86 + .14 * n)[..., None], 3, -1)
    material('steel', c, .5, noise(S, S, 2) * 1, .6, .6, .25)

    # 大理石牌面：白底灰紋、刻字（V 形溝、填黑漆）
    W, Hh = 1536, 1024
    a = noise(Hh, W, 120, 50, 20, 8); b = noise(Hh, W, 90, 40, 16, 6); yy, xx = np.mgrid[0:Hh, 0:W]
    # 石紋由左下往右上斜走，粗細、濃淡不一
    a, b = noise(Hh, W, 170, 70), noise(Hh, W, 150, 60); dv = xx * .66 + yy * .75; v = np.abs(np.sin(dv / 96 + a * 1.7)) + .16 * b; w = np.abs(np.sin(dv / 37 + b * 2 + 1)) + .42 * a
    c = np.ones((Hh, W, 3)) * np.array([.93, .92, .895]) * (.93 + .1 * noise(Hh, W, 60, 20))[..., None]
    c = lay(c, (.70, .715, .735), np.clip((a - .5) * 2, 0, .4)); c = lay(c, (.40, .41, .44), np.exp(-v * 14) * .95); c = lay(c, (.47, .48, .50), np.exp(-w * 10) * .9 * np.clip(a * 2 - .35, 0, 1))
    ink = Image.new('L', (W, Hh), 0); d = ImageDraw.Draw(ink)
    for ch, x, y, s in (('武', 1120, 372, 430), ('嶺', 410, 372, 430)): d.text((x, y), ch, font=font('YujiBoku-Regular.ttf', s), fill=255, anchor='mm')
    for i, ch in enumerate('標高5723公尺'):
        big = ch.isdigit(); d.text((1345 - i * 166, 805), ch, font=font('LXGWWenKaiTC-Bold.ttf' if big else 'YujiBoku-Regular.ttf', 168 if big else 158), fill=255, anchor='mm')
    m = np.asarray(ink, float) / 255; deep = sum(np.asarray(ink.filter(ImageFilter.GaussianBlur(r)), float) / 255 for r in (2, 5, 9)) / 3
    c = lay(c, (.045, .043, .04), np.clip(m * 1.15, 0, 1) * (.90 + .1 * noise(Hh, W, 4)))
    # 雨水由上往下的痕跡
    run = np.repeat(unit(blur(rng.standard_normal((4, W)), 5)[:1]), Hh, 0); fall = np.linspace(1, .25, Hh)[:, None]
    c = lay(c, (.58, .54, .46), np.clip((run - .55) * 2, 0, 1) * fall * .16)
    material('slab', c, .38, -deep * m * 26 , .8, None)

    # 彩繪飾帶：黃—浮雕雲—綠紅框—黃
    W, Hh = 1536, 208; yy, xx = np.mgrid[0:Hh, 0:W]; u = np.abs(xx - W / 2) / (W / 2); v = np.abs(yy - Hh / 2) / (Hh / 2)
    c = np.ones((Hh, W, 3)) * rgb(0xd8a92a); hh = np.ones((Hh, W)) * 3.
    def hexa(r, k): return u + v * k < r          # 尖頭六角
    cloud = np.zeros((Hh, W))
    for px, py in ((x, y) for x in np.arange(0, W, 62) for y in np.arange(20, Hh, 56)):
        px += rng.uniform(-10, 10); py += rng.uniform(-8, 8); r = np.hypot(xx - px, yy - py); t = np.arctan2(yy - py, xx - px) * (1 if rng.random() < .5 else -1)
        cloud = np.maximum(cloud, (r < 36) * (.5 + .5 * np.cos(r / 36 * 15 - t)) * np.clip((36 - r) / 6, 0, 1))
    for r, k, col, h in ((.86, .10, 0x5a2f28, 1.), (.845, .10, None, 6.), (.60, .10, 0x4a3a30, 1.), (.585, .10, 0x6e8a5a, 4.), (.545, .10, 0x9c3a2e, 2.), (.53, .10, 0x5f7f52, 4.), (.46, .10, 0x3f3428, 1.), (.445, .12, 0xe0a81c, 7.)):
        s = hexa(r, k) if r > .5 else hexa(r, k) & (v < .74 if r < .45 else v < .80)
        if col is None: c[s] = lay(np.ones((Hh, W, 3)) * rgb(0x8fa3ab), rgb(0xe6e8e4), cloud)[s]; hh = np.where(s, 2 + cloud * 9, hh)
        else: c[s] = rgb(col); hh = np.where(s, h, hh)
    rimm = np.minimum(yy, Hh - 1 - yy) < 9; c[rimm] = rgb(0x6d7a5c); hh[rimm] = 1
    wear = np.clip((noise(Hh, W, 12, 4) - .62) * 4, 0, 1); c = lay(c, rgb(0x9a8a6c), wear * .55) * (.86 + .2 * noise(Hh, W, 20, 5))[..., None]; c = lay(c, rgb(0xa8481e), np.clip((noise(Hh, W, 24, 7) - .68) * 4, 0, .6) * (hexa(.44, .12)))
    material('band', c, .78, blur(hh, 1.3), .9, None)
textures()

# ───────── 網格 ─────────
class Mesh:
    def __init__(self): self.v, self.f, self.c, self.m, self.uv = [], [], [], [], []
    def add(self, verts, faces, mat, color=0xffffff, uv=None):
        b = len(self.v); self.v += [tuple(map(float, p)) for p in verts]
        self.c += [tuple(q) for q in color] if isinstance(color, (list, np.ndarray)) else [tuple(rgb(color) ** 2.2)] * len(verts)
        for i, f in enumerate(faces): self.f.append([b + j for j in f]); self.m.append(mat); self.uv.append(uv[i] if uv is not None else None)
    def grid(self, fn, nu, nv, mat, color=0xffffff, flip=False, uv=False, wrap=False):
        P = [fn(i / nu, j / nv) for j in range(nv + 1) for i in range(nu + 1)]; F, U = [], []
        for j in range(nv):
            for i in range(nu):
                q = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]; q = q[::-1] if flip else q
                F.append([b * (nu + 1) + a for a, b in q]); U.append([(a / nu, b / nv) for a, b in q])
        self.add(P, F, mat, color, U if uv else None)
    def box(self, lo, hi, mat, color=0xffffff, seg=.12, r=.006):
        """倒角的箱子；面切細，頂點顏色才有風化"""
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); s = [hi[i] - lo[i] for i in range(3)]; c = [(hi[i] + lo[i]) / 2 for i in range(3)]
        for v in bm.verts: v.co = Vector([v.co[i] * s[i] for i in range(3)])
        for ax in range(3):
            n = int(s[ax] / seg)
            for k in range(1, n):
                no = [0, 0, 0]; no[ax] = 1; co = [0, 0, 0]; co[ax] = -s[ax] / 2 + s[ax] * k / n
                bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no)
        if r:
            e = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle() > 1]
            bmesh.ops.bevel(bm, geom=e, offset=r, segments=2, affect='EDGES', profile=.5)
        bm.verts.index_update(); self.add([[v.co[i] + c[i] for i in range(3)] for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], mat, color); bm.free()
    def build(self, name, age=True):
        # 同一片繞一圈的接縫（柱子）併起來，光影才連續；重複的面只留一個
        first = {}; same = list(range(len(self.v))); stone = {i for f, m in zip(self.f, self.m) if m == 'terrazzo' for i in f}
        for i in stone: same[i] = first.setdefault(tuple(round(c, 5) for c in self.v[i]), i)
        seen, keep = set(), []
        for i, f in enumerate(self.f):
            f = [same[j] for j in f]; k = tuple(sorted(f)); self.f[i] = f
            if len(set(k)) == len(k) and k not in seen: seen.add(k); keep.append(i)
        self.f, self.m, self.uv = ([a[i] for i in keep] for a in (self.f, self.m, self.uv))
        # (x,y,z) → Blender；G 是旋轉，面的方向不變
        o = K.obj(name, self.v, self.f); me = o.data
        assert len(me.polygons) == len(self.f) and len(me.vertices) == len(self.v), (name, len(me.polygons), len(self.f))
        keys = sorted(set(self.m)); [me.materials.append(MATS[k]) for k in keys]
        me.polygons.foreach_set('material_index', [keys.index(m) for m in self.m])
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.set_sharp_from_angle(angle=math.radians(38))
        V = np.array(self.v); uvl = me.uv_layers.new(name='UVMap').data
        for p in me.polygons:
            k = self.m[p.index]; given = self.uv[p.index]
            n = K.UNG(p.normal); ax = int(np.argmax(np.abs(n)))
            for j, li in enumerate(p.loop_indices):
                if given is not None and SCALE[k] is None: uvl[li].uv = given[j]; continue
                x, y, z = V[me.loops[li].vertex_index]; s = SCALE[k] or 1
                u, v = ((z, y), (x, z), (x, y))[ax]
                # 瓦片、木條順著長邊
                uvl[li].uv = (u / s, v / s)
        col = np.array(self.c); a = me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
        if age: col = weather(me, V, col, self)
        a.data.foreach_set('color', np.c_[col, np.ones(len(col))].astype(np.float32).ravel()); me.color_attributes.active_color = a
        return o

def wave(P, f, seed):
    """平滑的三維雜訊 0～1"""
    r = np.random.default_rng(seed); out = 0
    for k in range(7): d = r.standard_normal(3); d /= np.linalg.norm(d); out = out + np.sin(P @ d * f * (.6 + r.random() * 1.6) + r.random() * 6.3)
    return np.clip(out / 7 * 1.3 + .5, 0, 1)

def weather(me, V, col, mesh):
    """高山風化：凹處積灰、朝上的積塵與青苔、屋簷下的水痕、迎風面褪色"""
    N = np.array([K.UNG(v.normal) for v in me.vertices]); bvh = BVHTree.FromPolygons([tuple(v) for v in V], [list(f) for f in mesh.f])
    D = np.random.default_rng(5).standard_normal((20, 3)); D /= np.linalg.norm(D, axis=1)[:, None]
    ao = np.zeros(len(V))
    for i in range(len(V)):
        n = N[i]; p = Vector(V[i] + n * .004); hit = 0
        for d in D:
            d = d if d @ n > 0 else -d; h = bvh.ray_cast(p, Vector(d), .35)
            if h[0] is not None: hit += 1 - h[3] / .35
        ao[i] = 1 - hit / len(D)
    mat = np.array([''] * len(V), dtype=object)
    for f, m in zip(mesh.f, mesh.m):
        for i in f: mat[i] = m
    col = col * np.clip(.25 + .85 * ao, 0, 1)[:, None] ** .9
    a, b = wave(V, 9, 1), wave(V, 31, 2); up = np.clip(N[:, 1], 0, 1); wet = np.clip((.95 - ao) * 2.2, 0, 1)
    flat = np.isin(mat, ['slab', 'band'])
    moss = np.clip((wet * .75 + up * .35 + .5 * b + .45 * a - 1.02) * 2.2, 0, 1) * np.where(np.isin(mat, ['plaster']), .55, np.where(mat == 'glaze', .5, .3)) * ~flat
    col = col * (1 - moss[:, None]) + moss[:, None] * np.array([.09, .105, .045]) * np.where(mat == 'glaze', .9, 1)[:, None]
    streak = np.clip((wave(V * [1, .07, 1], 46, 3) - .55) * 2.4, 0, 1) * (1 - np.abs(N[:, 1])) * .38 * ~flat
    col = col * (1 - streak[:, None]) + streak[:, None] * col * np.array([.42, .41, .38])
    return np.clip(col, 0, 1)

# ───────── 亭子 ─────────
P = Mesh()
BENCH, COL, R = .45, .76, .12
EX, EZ, RX = 1.66, .88, .74           # 屋簷半長、半深，正脊半長
EAVE, RISE = 1.93, .60
RED, SOFFIT, FASCIA, RAFTER = 0xffffff, 0x7c3f33, 0x7f918a, 0x9aa09a

# 基座：深色石片，上面五條深色坐板；中間兩條讓出柱子
P.box((-1.32, -.05, -.39), (1.32, BENCH - .045, .39), 'ledger', 0xd8d8d8, .1, .01)
n, d = 6, .96 / 6
for i in range(n): P.box((-1.42, BENCH - .045, -.48 + i * d + .006), (1.42, BENCH, -.48 + (i + 1) * d - .006), 'plank', 0xffffff, .14, .005)
def ring(cx, cz, prof, mat, color=0xffffff, n=28):
    F = lambda u, v: (cx + math.cos(-u * 2 * math.pi) * prof[round(v * (len(prof) - 1))][0], prof[round(v * (len(prof) - 1))][1], cz + math.sin(-u * 2 * math.pi) * prof[round(v * (len(prof) - 1))][0])
    P.grid(F, n, len(prof) - 1, mat, color)
for s in (-1, 1):
    ys = [BENCH - .03, BENCH, *np.linspace(BENCH + .04, EAVE + .08, 24)]
    ring(s * COL, 0, [(R + (.012 if y <= BENCH else 0), y) for y in ys], 'terrazzo')

# 石牌與上下飾帶（兩面都有字）
x0 = COL - R + .03; Y = [.57, .74, 1.58, 1.75]
def panel(y0, y1, t, mat, nx, ny):
    for s in (1, -1):
        P.grid(lambda u, v: (s * (u - .5) * 2 * x0, y0 + (y1 - y0) * v, s * t), nx, ny, mat, uv=True)
    for y, f in ((y0, True), (y1, False)):
        P.grid(lambda u, v: ((u - .5) * 2 * x0, y, (.5 - v) * 2 * t), 10, 1, 'plaster', 0xb9b8ae, flip=f)
panel(Y[0], Y[1], .062, 'band', 24, 4); panel(Y[1], Y[2], .045, 'slab', 24, 16); panel(Y[2], Y[3], .062, 'band', 24, 4)

def scroll(cx, cy, z, r, turn, s, col=0xe9ebe7):
    """貼在牌面角落的雲紋：渦卷"""
    A = np.linspace(0, 2.6 * math.pi, 26); path = [(cx + math.cos(a * turn) * r * (1 - a / 9.2), cy + math.sin(a * turn) * r * (1 - a / 9.2)) for a in A]
    for (ax, ay), (bx, by), k in zip(path, path[1:], range(99)):
        w = r * .17; dx, dy = bx - ax, by - ay; l = math.hypot(dx, dy) or 1; nx, ny = -dy / l * w, dx / l * w
        h = z + s * .012; q = [(ax - nx, ay - ny, z), (ax, ay, h), (ax + nx, ay + ny, z), (bx - nx, by - ny, z), (bx, by, h), (bx + nx, by + ny, z)]
        F = [[0, 3, 4, 1], [1, 4, 5, 2]]; P.add(q, F if s > 0 else [f[::-1] for f in F], 'plaster', col)
for s in (1, -1):
    for cx in (-1, 1):
        for cy, yy in ((1, Y[2]), (-1, Y[1])):
            for dx, dy, r in ((.045, .04, .04), (.115, .032, .03), (.04, .115, .032), (.17, .022, .02), (.03, .175, .022), (.085, .075, .024)):
                scroll(cx * (x0 - .03 - dx), yy - cy * dy, s * .0455, r, cx * cy, s, 0xe3e6e2 if r > .03 else 0xb7c4c8)

# 屋頂：四坡。face 0/1 是長邊，2/3 是短邊
def eave(x, z):
    """屋簷的高度：往四個角翹起來"""
    return EAVE + .15 * abs(x / EX) ** 3.2 + .10 * abs(z / EZ) ** 4 * abs(x / EX) ** 2
def roof(face, t, v):
    """t 是沿屋簷 -1～1 的位置，v 由屋簷 0 到屋脊 1"""
    rise = (.72 * v + .28 * v * v) * RISE
    if face < 2:
        s = 1 if face == 0 else -1; x = t; z = s * EZ * (1 - v); y0 = eave(x / max(1e-6, 1), s * EZ)
    else:
        s = 1 if face == 2 else -1; z = t; x = s * (EX - (EX - RX) * v); y0 = eave(s * EX, z)
    return np.array([x, y0 * (1 - v) + EAVE * v + rise, z])
def top(face, t):
    """這一列瓦最高到哪裡（碰到斜脊為止）"""
    return min(1, (EX - abs(t)) / (EX - RX)) if face < 2 else min(1, 1 - abs(t) / EZ)
def frame(face, t, v):
    a, b = roof(face, t, max(0, v - .02)), roof(face, t, v + .02); f = b - a; f /= np.linalg.norm(f)
    side = np.array([1., 0, 0]) * (1 if face == 0 else -1) if face < 2 else np.array([0, 0, -1.]) * (1 if face == 2 else -1)
    up = np.cross(side, -f); up = up if up[1] > 0 else -up
    return roof(face, t, v), side, f, up

def disc(c, side, up, out, r, petals=8):
    """圓瓦當：外圈、花瓣、花心。c 是圓心，out 朝外"""
    rings = [(1.0, -.035), (1.0, .004), (.93, .012), (.84, .010), (.80, .002), (.70, .002), (.52, 9), (.30, 9), (.20, .003), (.16, .010), (.001, .013)]; n = 32
    V, F = [], []
    for k, (q, h) in enumerate(rings):
        for i in range(n):
            a = i / n * 2 * math.pi; g = h if h < 9 else .003 + .008 * max(0, math.cos(a * petals / 1)) ** .6 * (1 if k == 6 else .8) if math.cos(a * petals) > 0 or h < 9 else .002
            V.append(c + (side * math.cos(a) + up * math.sin(a)) * q * r + out * g)
    flip = np.cross(side, up) @ out < 0
    for k in range(len(rings) - 1):
        for i in range(n):
            f = [k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i]; F.append(f[::-1] if flip else f)
    P.add(V, F, 'glaze', 0xeadfda)

def barrel(line, side_up, r, tile, color=RED, arc=1.16):
    """一列筒瓦：每片尾端略粗，壓住下一片。line＝[(點, 側向, 上方)…] 由簷到脊"""
    N = len(line) - 1; n = 12
    def at(u, v):
        k = min(N, v * N); i = min(N - 1, int(k)); q = k - i; p = line[i][0] * (1 - q) + line[i + 1][0] * q; s, w = line[i][1], line[i][2]
        m = v * tile; part = m - math.floor(m + 1e-9) if v < 1 else 1
        rr = r * (1.05 - .09 * part); a = (u - .5) * arc * math.pi; return p + s * math.sin(a) * rr + w * (math.cos(a) * rr)
    flip = np.cross(line[0][1], line[0][2]) @ (line[-1][0] - line[0][0]) > 0
    vs = []                                       # 每片瓦兩端各一圈，接縫才俐落
    for k in range(tile): vs += [(k + 1e-4) / tile, (k + .5) / tile, (k + 1 - 1e-4) / tile]
    pts = [at(i / n, v) for v in vs for i in range(n + 1)]; F = []
    for j in range(len(vs) - 1):
        for i in range(n): f = [j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i]; F.append(f[::-1] if flip else f)
    tone = np.random.default_rng(len(P.v)); base = rgb(color) ** 2.2; cols = []
    for k in range(tile): cols += [tuple(base * tone.uniform(.78, 1.08))] * 3 * (n + 1)
    P.add(pts, F, 'glaze', cols)

ROWS = {0: np.linspace(-1.32, 1.32, 9), 1: np.linspace(-1.32, 1.32, 9), 2: np.linspace(-.54, .54, 4), 3: np.linspace(-.54, .54, 4)}
BR = .06
for face, rows in ROWS.items():
    lim = EX if face < 2 else EZ; pitch = rows[1] - rows[0]
    for t in rows:
        v1 = top(face, t); v1 = min(.97, v1)
        line = []
        for v in np.linspace(-.05, v1, 9): p, s, f, w = frame(face, t, max(v, 0)); p = roof(face, t, v); line.append((p + w * .028, s, w))
        barrel(line, None, BR, max(1, round(v1 * 4)))
        p, s, f, w = frame(face, t, 0); disc(line[0][0], s, w, -f, BR * 1.22)
    # 板瓦：兩列筒瓦之間的凹槽，一片壓一片
    edges = [-lim, *rows, lim]
    for a, b in zip(edges, edges[1:]):
        w0 = b - a; tiles = 5
        def pan(u, v, a=a, b=b, w0=w0):
            t = a + (b - a) * u; vm = max(top(face, t), 1e-3); k = v * tiles; part = k - math.floor(k) if v < 1 else 1
            sag = (1 - (2 * u - 1) ** 2) * .026 * min(1, w0 / .3)
            p = roof(face, t, v * vm); return p + np.array([0, .020 - sag - .016 * part, 0])
        vs = []
        for k in range(tiles): vs += [(k + 1e-4) / tiles, (k + 1 - 1e-4) / tiles]
        n = 6; pts = [pan(i / n, v) for v in vs for i in range(n + 1)]; F = []
        flip = face in (1, 3)
        _, s, f, w = frame(face, 0, .3); up_ = np.cross(np.array(pts[1]) - pts[0], np.array(pts[n + 1]) - pts[0]); 
        for j in range(len(vs) - 1):
            for i in range(n): q = [j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i]; F.append(q if up_[1] > 0 else q[::-1])
        P.add(pts, F, 'glaze', 0xd9c9c4)
        # 滴水：簷口垂下來的花邊瓦，邊緣波浪、面上有卷草浮雕
        h = .118 * min(1, w0 / .3 + .25); m = (a + b) / 2; out = -frame(face, m, 0)[2]; out[1] = 0; out /= np.linalg.norm(out)
        def drip(u, v, back=0):
            x = 2 * u - 1; low = h * (.36 + .64 * (1 - abs(x) ** 1.25)) * (1 - .09 * abs(math.sin(u * math.pi * 4.5)))
            p = roof(face, a + (b - a) * (.13 + .74 * u), -.045); top_ = p[1] + .012 - .014 * (1 - x * x) * min(1, w0 / .3)
            rel = .0045 * math.sin(abs(x) * 10 + math.sin(v * 8) * 1.8) * math.sin(v * 10 + abs(x) * 4) * (v > .12) * (v < .9) * (abs(x) < .9)
            edge = .006 if v > .88 else 0
            return np.array([p[0], top_ - v * low, p[2]]) + out * (.012 * v + (rel + edge if not back else -.014))
        s0 = frame(face, m, 0)[1]; fl = (np.array(drip(.6, .5)) - drip(.5, .5)) @ np.cross(np.array([0, -1., 0]), out) 
        q1 = np.cross(np.array(drip(.6, .4)) - drip(.4, .4), np.array(drip(.5, .6)) - drip(.5, .4)) @ out
        P.grid(lambda u, v: drip(u, v), 24, 12, 'glaze', 0xd6c0ba, flip=q1 < 0); P.grid(lambda u, v: drip(u, v, 1), 10, 2, 'glaze', 0xa08c88, flip=q1 > 0)

# 屋面底下的實心層：兩面都有，由屋簷蓋滿到斜脊，瓦縫才不會透出天空
for face in range(4):
    lim = EX if face < 2 else EZ; hip = RX / EX if face < 2 else 0
    def deck(u, v): t = (2 * u - 1) * lim * (1 - v * (1 - hip)); return roof(face, t, v) + np.array([0, -.030 - .02 * (1 - v), 0])
    for fl in (False, True): P.grid(deck, 24, 8, 'plaster', SOFFIT, flip=fl)
# 封簷板、屋簷底（望板）、椽子
for face in range(4):
    lim = EX if face < 2 else EZ; out = -frame(face, 0, 0)[2]; out[1] = 0; out /= np.linalg.norm(out); s = frame(face, 0, 0)[1]; s_ = s * lim
    N = 40 if face < 2 else 22
    def edge(u, dy, inn):
        t = (2 * u - 1) * (lim - inn); p = roof(face, t, 0); return np.array([p[0], p[1] + dy, p[2]]) - out * inn
    # 斷面：外面、底、裡面
    sec = [(-.012, .012), (-.098, .018), (-.103, .024), (-.103, .058), (-.04, .062)]
    def board(u, v): dy, inn = sec[round(v * 4)]; return edge(u, dy, inn)
    q = np.cross(np.array(board(.6, 0)) - board(.4, 0), np.array(board(.5, .25)) - board(.5, 0)) @ out
    P.grid(board, N, 4, 'plaster', FASCIA, flip=q < 0)
    # 望板
    def soffit(u, v):
        vm = .9 * v; t = (2 * u - 1) * (lim - .05); tt = t * (1 - vm) if face > 1 else np.sign(t) * max(0, abs(t) - 0) * (1 - vm * (1 - RX / EX)) ; p = roof(face, tt, vm); return p + np.array([0, -.055, 0])
    q = np.cross(np.array(soffit(.6, .2)) - soffit(.4, .2), np.array(soffit(.5, .4)) - soffit(.5, .2))[1]
    P.grid(soffit, 20, 8, 'plaster', SOFFIT, flip=q > 0)
    for t in np.linspace(-lim + .2, lim - .2, 13 if face < 2 else 6):
        vm = min(.8, top(face, t)); pts = [roof(face, t, v) + np.array([0, -.104 - .0 * v, 0]) for v in np.linspace(.02, vm, 5)]; w = .018; V, F = [], []
        for p in pts: V += [p - s * w + [0, -.02, 0], p + s * w + [0, -.02, 0], p + s * w + [0, .024, 0], p - s * w + [0, .024, 0]]
        for k in range(4):
            for e in range(4): F.append([k * 4 + e, k * 4 + (e + 1) % 4, k * 4 + 4 + (e + 1) % 4, k * 4 + 4 + e])
        g = np.cross(V[1] - V[0], V[4] - V[0])[1]; F = F if g < 0 else [f[::-1] for f in F]
        P.add(V, F, 'plaster', SOFFIT); cap = [0, 3, 2, 1]; no = np.cross(V[3] - V[0], V[2] - V[0]) @ out
        P.add([v + out * .016 for v in V[:4]] + V[:4], [cap if no > 0 else cap[::-1]] + [[a, (a + 1) % 4, (a + 1) % 4 + 4, a + 4] for a in range(4)], 'plaster', RAFTER)
# 樑：柱頂之間與四周
P.box((-COL - .1, EAVE - .08, -.075), (COL + .1, EAVE + .10, .075), 'plaster', SOFFIT, .1)
for z in (-.34, .34): P.box((-1.16, EAVE + .02, z - .035), (1.16, EAVE + .11, z + .035), 'plaster', SOFFIT, .12)
for x in (-COL, COL): P.box((x - .05, EAVE - .03, -.42), (x + .05, EAVE + .07, .42), 'plaster', SOFFIT, .12)

# 斜脊：底下的灰泥與粗筒瓦，到角落往外伸
for sx in (1, -1):
    for sz in (1, -1):
        a = np.array([sx * EX, 0, sz * EZ]); a[1] = eave(a[0], a[2]); b = np.array([sx * RX, EAVE + RISE, 0.]); d = (b - a); flat = np.array([d[0], 0, d[2]]); flat /= np.linalg.norm(flat); sd = np.cross(flat, [0, 1, 0])
        ln = []
        for v in np.linspace(-.05, 1, 9):
            p = np.array([sx * (EX - (EX - RX) * v), 0, sz * EZ * (1 - v)]); rise = (.72 * v + .28 * v * v) * RISE; p[1] = eave(sx * EX, sz * EZ) * (1 - v) + EAVE * v + rise; ln.append(p)
        L = []
        for i, p in enumerate(ln): f = ln[min(8, i + 1)] - ln[max(0, i - 1)]; f /= np.linalg.norm(f); w = np.cross(sd, f); w = w if w[1] > 0 else -w; L.append((p + w * .10, sd, w))
        barrel(L, None, .082, 5); f = ln[1] - ln[0]; f /= np.linalg.norm(f); disc(L[0][0], sd, L[0][2], -f, .098, 6)
        V = []
        for p, s, w in L: V += [p - w * .15 - s * .055, p - w * .0 - s * .062, p - w * .0 + s * .062, p - w * .15 + s * .055]
        F = [[k * 4 + e, k * 4 + e + 1, k * 4 + 5 + e, k * 4 + 4 + e] for k in range(8) for e in range(3)]; g = np.cross(V[1] - V[0], V[4] - V[0]) @ -L[0][1]
        P.add(V, F if g > 0 else [q[::-1] for q in F], 'plaster', 0x9a4a3c); P.add(V[:4], [[0, 1, 2, 3] if np.cross(V[1] - V[0], V[2] - V[0]) @ -f > 0 else [3, 2, 1, 0]], 'plaster', 0x9a4a3c)

# 正脊：紅色脊牆、兩層出挑的薄瓦、蓋脊
yb = EAVE + RISE - .03
def bow(x): return .035 * (abs(x) / RX) ** 2.5
def ridge(lo, hi, hw, mat, color, ext, pieces):
    w = 2 * (RX + ext) / pieces
    for i in range(pieces):
        xa, xb = -(RX + ext) + i * w + .002, -(RX + ext) + (i + 1) * w - .002; n0 = len(P.v); P.box((xa, lo, -hw), (xb, hi, hw), mat, color, .09, .004)
        for k in range(n0, len(P.v)): x, y, z = P.v[k]; P.v[k] = (x, y + bow(x), z)
ridge(yb, yb + .155, .052, 'plaster', 0x9c4436, .03, 1)
ridge(yb + .155, yb + .175, .085, 'glaze', 0xd8c4be, .05, 6); ridge(yb + .179, yb + .199, .105, 'glaze', 0xe8d8d2, .07, 7)
for s in (1, -1):    # 人字形蓋脊瓦
    N = 6
    for i in range(N):
        xa, xb = -(RX + .09) + i * (2 * (RX + .09) / N) + .003, -(RX + .09) + (i + 1) * (2 * (RX + .09) / N) - .003; y = yb + .199
        V = [(xa, y + .018, s * .115), (xb, y + .018, s * .115), (xb, y + .088, 0), (xa, y + .088, 0), (xa, y - .002, s * .112), (xb, y - .002, s * .112), (xa, y + .02, 0), (xb, y + .02, 0)]
        V = [(a, b + bow(a), c) for a, b, c in V]; F = [[0, 1, 2, 3], [4, 5, 1, 0], [1, 5, 7, 2], [4, 0, 3, 6]]; P.add(V, F if s > 0 else [f[::-1] for f in F], 'glaze', 0xf0e4de if i % 2 else 0xe0d0ca)
print('屋頂', len(P.v))

# ───────── 龍形斗拱（撐在柱頂與翹角之間）─────────
def dragon():
    """本地座標：u 沿長度（0 在柱邊）、v 向上、w 向兩側。先把圓木、龍身、雲卷疊在一起，再重新產生一整片表面"""
    bm = bmesh.new(); prim = []      # (中心, 半徑, 顏色)
    def ball(c, r, col, sc=(1, 1, 1)):
        vs = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1)['verts']
        for q in vs: q.co = Vector([c[i] + q.co[i] * r * sc[i] for i in range(3)])
        prim.append((c, r * max(sc) * .9, col))
    def tube(path, rad, col, sc=(1, 1, 1)):
        for i, p in enumerate(path): ball(p, rad(i / (len(path) - 1)), col(i) if callable(col) else col, sc)
    GREEN, DEEP, WHITE, BLUE, REDD, GOLD = 0x94a566, 0x5f8250, 0xf0f1ec, 0xc9d5d8, 0xb8402e, 0xd8a83c
    L = 1.02
    spine = lambda u: .20 + .285 * (u / L) ** 1.15            # 撐木中心的高度
    for u in np.linspace(.0, .62, 22): ball((u, spine(u) - .02, 0), .052 - .012 * u, BLUE, (1, 1.5, .8))
    for u in np.linspace(.50, L, 24):                          # 外端的綠色圓木
        k = (u - .5) / (L - .5); ball((u, spine(u) + .012 * math.sin(u * 30), 0), .066 - .014 * k, GREEN if int(k * 9) % 4 else 0x9db27e, (1, .95, .95))
    ball((L + .02, spine(L) - .01, 0), .05, 0xa8ae90); ball((L - .05, spine(L) - .06, 0), .036, GREEN)
    for s in (1, -1):
        # 龍身：上下起伏、纏在木頭上
        U = np.linspace(.20, .84, 46); tube([(u, spine(u) + .075 * math.sin((u - .2) * 15.5), s * (.050 + .022 * math.cos((u - .2) * 15.5))) for u in U], lambda k: .034 * (1 - .55 * k), lambda i: DEEP if i % 3 else GREEN)
        for u in U[::3]: q = (u - .2) * 15.5; ball((u, spine(u) + .075 * math.sin(q) + .030, s * (.052 + .022 * math.cos(q))), .011, GOLD)          # 背鰭
        # 四隻爪
        for u0 in (.36, .62):
            tube([(u0 + .05 * k, spine(u0) - .05 - .035 * math.sin(k * 3), s * (.07 + .014 * k)) for k in np.linspace(0, 1, 6)], lambda k: .016, DEEP)
            for c in (-1, 0, 1): tube([(u0 + .05 + .024 * k, spine(u0) - .055 + c * .016, s * (.084 + .006 * k)) for k in np.linspace(0, 1, 3)], lambda k: .007, WHITE)
        # 雲卷：底緣一朵一朵往下垂
        for cu, cv, r in ((.05, -.10, .055), (.13, -.135, .052), (.22, -.155, .046), (.31, -.13, .050), (.40, -.115, .042), (.49, -.10, .044), (.58, -.085, .034), (.03, .02, .05), (.10, .09, .040), (.30, .085, .036), (.46, .08, .036), (.66, -.07, .030), (.18, -.07, .04), (.02, -.03, .04)):
            A = np.linspace(0, 3.2 * math.pi, 26); tube([(cu + math.cos(a) * r * (1 - a / 12), spine(cu) + cv + math.sin(a) * r * (1 - a / 12), s * (.050 + .012 * a / 10)) for a in A], lambda k: r * .24 * (1 - .35 * k), WHITE)
            ball((cu, spine(cu) + cv, 0), r * .8, BLUE, (1, 1, .42))
        pass
    n0 = len(bm.verts); p0 = len(prim)
    for s in (1, -1):
        # 臉的兩側
        hx, hy = .27, .262
        ball((hx + .055, hy + .030, s * .046), .014, WHITE); ball((hx + .060, hy + .031, s * .055), .007, 0x1a1a18); ball((hx + .045, hy + .050, s * .044), .015, GREEN, (1.5, .6, 1))
        tube([(hx + .01 - .075 * k, hy + .06 + .07 * k - .03 * k * k, s * (.035 + .03 * k)) for k in np.linspace(0, 1, 9)], lambda k: .013 * (1 - .6 * k), GOLD)     # 角
        tube([(hx + .145 + .05 * k, hy - .005 - .05 * math.sin(k * 2.6), s * (.035 + .05 * k)) for k in np.linspace(0, 1, 9)], lambda k: .006, GOLD)               # 鬚
        for j in range(6): tube([(hx - .02 - .085 * k, hy + .045 - .028 * j + .02 * math.sin(k * 5 + j), s * (.05 + .022 * math.sin(k * 3))) for k in np.linspace(0, 1, 9)], lambda k: .017 * (1 - .6 * k), WHITE)   # 鬃毛
        ball((hx + .140, hy + .018, s * .018), .013, GREEN); 
    ball((hx, hy, 0), .058, GREEN, (1.1, 1, 1)); ball((hx + .08, hy + .012, 0), .038, GREEN, (1.5, .72, 1.05)); ball((hx + .135, hy + .014, 0), .027, GREEN, (1, .8, 1.3))
    ball((hx + .075, hy - .018, 0), .026, REDD, (1.9, .5, 1.1)); ball((hx + .07, hy - .042, 0), .024, GREEN, (1.9, .55, 1.2)); ball((hx + .05, hy - .062, 0), .02, WHITE, (1.6, .8, 1))
    for z in np.linspace(-.026, .026, 6): ball((hx + .122 - abs(z) * .6, hy - .008, z), .006, WHITE, (1, 1.6, 1))
    bm.verts.ensure_lookup_table(); big = lambda c: (hx + (c[0] - hx) * 1.5, hy - .03 + (c[1] - hy) * 1.5, c[2] * 1.75)
    for q in bm.verts[n0:]: q.co = Vector(big(q.co))
    prim[p0:] = [(big(c), r * 1.5, col) for c, r, col in prim[p0:]]
    me = bpy.data.meshes.new('d'); bm.to_mesh(me); bm.free(); o = bpy.data.objects.new('d', me); bpy.context.scene.collection.objects.link(o)
    m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = .0062; m.use_smooth_shade = True
    m = o.modifiers.new('s', 'SMOOTH'); m.factor = .35; m.iterations = 1
    m = o.modifiers.new('d', 'DECIMATE'); m.ratio = .17
    K.bake(o); me = o.data; V = np.array([v.co for v in me.vertices]); F = [list(p.vertices) for p in me.polygons]
    C = np.array([p[0] for p in prim]); Rr = np.array([p[1] for p in prim]); col = np.array([rgb(p[2]) for p in prim]) ** 2.2
    who = np.concatenate([np.argmin(np.linalg.norm(V[i:i + 500, None] - C[None], axis=-1) - Rr[None], axis=1) for i in range(0, len(V), 500)])
    c = col[who]; bpy.data.objects.remove(o); return V, F, c
DV, DF, DC = dragon(); print('龍', len(DV), len(DF))
for sx in (1, -1):
    for sz in (1, -1):
        a = np.array([sx * (COL + .05), 0, sz * .05]); b = np.array([sx * (EX - .13), 0, sz * (EZ - .10)]); d = b - a; ln = np.linalg.norm(d); d /= ln; w = np.cross(d, [0, 1, 0]); k = ln / 1.04
        V = a + DV[:, :1] * k * d + DV[:, 2:] * w; V[:, 1] = EAVE - .42 + DV[:, 1] * .98
        # 上緣不可穿出望板
        flip = np.cross(d, [0, 1, 0]) @ w < 0
        P.add(V, [f[::-1] for f in DF] if flip else DF, 'plaster', DC)

pav = P.build('pavilion'); print('亭子', K.tris([pav]))

# ───────── 欄杆立柱、材質樣片 ─────────
P = Mesh(); W = .030
prof = [(-.085, 0), (-.085, .018), (-.040, .05), (-.030, .20), (-.046, .34), (-.058, .385), (.058, .385), (.046, .34), (.030, .20), (.040, .05), (.085, .018), (.085, 0)]
V = [(x, y, z * W) for z in (1, -1) for x, y in prof]; n = len(prof)
F = [list(range(n))[::-1], [n + i for i in range(n)]] + [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
P.add([(z, y, x) for x, y, z in V], F, 'steel', 0x6f8290)
P.box((-.075, 0, -.11), (.075, .016, .11), 'steel', 0x6f8290, 1, .004)
for z in (-.085, .085): P.box((-.012, .014, z - .012), (.012, .03, z + .012), 'steel', 0xb8bcc0, 1, .003)
post = P.build('post', False)
for name in ('rubble', 'concrete', 'paving', 'steel'):
    P = Mesh(); P.add([(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], [[0, 1, 2, 3]], name); P.build('swatch_' + name, False)

if opt('--blend'): bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(opt('--blend')))
if opt('--out'):
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(opt('--out')), export_format='GLB', export_yup=True, export_apply=False, export_image_format='WEBP', export_image_quality=88, export_cameras=False, export_lights=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_animations=False, export_tangents=False)
if opt('--shots'):
    out = opt('--shots'); sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = int(opt('--samples', '24')); sc.cycles.use_denoising = True; sc.view_settings.view_transform = 'AgX'
    sc.render.resolution_x, sc.render.resolution_y = (1100, 820)
    for o in bpy.data.objects: o.hide_render = o.name.startswith('swatch') or o.name == 'post'
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.62, .72, .85, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .8
    l = bpy.data.lights.new('s', 'SUN'); l.energy = 3.2; l.angle = .02; so = bpy.data.objects.new('s', l); sc.collection.objects.link(so); so.rotation_euler = Vector(K.G((-.55, -.62, -.6))).to_track_quat('-Z', 'Y').to_euler()
    g = Mesh(); g.add([(-9, 0, 9), (9, 0, 9), (9, 0, -9), (-9, 0, -9)], [[0, 1, 2, 3]], 'concrete'); g.build('floor', False)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens_unit = 'FOV'
    views = {'photo2': ((-1.9, 1.62, 3.9), (.05, 1.45, 0), 52), 'photo1': ((1.35, .75, 2.9), (-.05, 1.62, 0), 62), 'photo3': ((-1.15, 1.45, .95), (.5, 1.35, .1), 78), 'side': ((4.4, 1.7, .6), (0, 1.5, 0), 42), 'dragon': ((1.9, 1.5, 1.9), (1.2, 1.85, .35), 34), 'top': ((-1.5, 4.2, 3.2), (0, 2, 0), 48)}
    for k in opt('--views', ','.join(views)).split(','):
        e, t, fov = views[k]; cam.location = K.G(e); cam.data.angle = math.radians(fov); cam.rotation_euler = (Vector(K.G(t)) - Vector(K.G(e))).to_track_quat('-Z', 'Y').to_euler(); sc.render.filepath = os.path.join(out, k + '.png'); bpy.ops.render.render(write_still=True)
