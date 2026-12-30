"""
真人比例的角色：MPFB（MakeHuman）產生人體 → 穿上衣服 → 做皮膚的法線與粗糙度貼圖 → 匯出含骨架的 .glb。
先跑 tools/fetch-human.sh 下載素材。
  <python> tools/blender/human.py --lod 0 --out x.glb
  <python> tools/blender/human.py --lod 0 --shots 資料夾 --views body,face,hand,bend [--draft]
骨架用 MPFB 的 default_no_toes（手指、眼皮、眼球、下巴都有骨頭），遊戲靠骨頭名稱（upperarm01.L…）驅動，不可改名。
座標：x 向左（角色的左手邊）、y 向上、z 向前，y = 0 是腳底。
"""
import importlib, os, sys, math, time
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
DATA = os.path.join(ROOT, 'data/human')
os.environ['BLENDER_USER_RESOURCES'] = os.path.join(DATA, 'ub')
import bpy, addon_utils
import numpy as np
from PIL import Image, ImageFilter
from mathutils import Matrix, Vector
sys.path.insert(0, os.path.dirname(__file__))

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
opt = lambda k, d=None: ARGV[ARGV.index(k) + 1] if k in ARGV else d
LOD = int(opt('--lod', 0)); T0 = time.time()
A = os.path.join(DATA, 'assets')
CACHE = os.path.join(DATA, 'cache'); os.makedirs(CACHE, exist_ok=True)
SIZE = [2048, 1024, 512][LOD]
say = lambda *a: print(f'[{time.time() - T0:5.1f}s]', *a, flush=True)

# 角色：體型、膚質、髮型、衣服。之後的自訂選單（morph target）也從這裡長出來
PEOPLE = {
    'ren': dict(
        macro=dict(gender=1.0, age=.50, muscle=.70, weight=.44, proportions=.90, height=.60, cupsize=.5, firmness=.5, race=dict(asian=.66, caucasian=.34, african=.0)),
        # 五官與身材的微調（MakeHuman 的形狀，l- 開頭的左右一起做）
        shape={
            'eyes/l-eye-scale-incr': .30, 'eyes/l-eye-height2-incr': .42, 'eyes/l-eye-corner2-up': .22, 'eyes/l-eye-bag-decr': .5, 'eyes/l-eye-eyefold-up': .2, 'eyes/l-eye-epicanthus-out': .35,
            'nose/nose-scale-horiz-decr': .35, 'nose/nose-nostrils-width-decr': .35, 'nose/nose-width1-decr': .25, 'nose/nose-point-width-decr': .30, 'nose/nose-greek-incr': .22, 'nose/nose-base-up': .15,
            'mouth/mouth-scale-horiz-decr': .12, 'mouth/mouth-angles-up': .28, 'mouth/mouth-lowerlip-volume-incr': .15, 'mouth/mouth-cupidsbow-incr': .2,
            'chin/chin-width-decr': .22, 'chin/chin-prominent-incr': .18, 'chin/chin-bones-incr': .12, 'cheek/l-cheek-bones-incr': .30, 'cheek/l-cheek-volume-decr': .12,
            'head/head-oval': .30, 'head/head-fat-decr': .15, 'head/head-scale-horiz-decr': .16, 'forehead/forehead-scale-vert-decr': .15, 'eyebrows/eyebrows-angle-up': .15,
            'neck/neck-scale-horiz-incr': .12, 'torso/torso-vshape-incr': .42, 'torso/measure-shoulder-dist-incr': .30, 'torso/torso-muscle-pectoral-incr': .18, 'torso/measure-waist-circ-decr': .22, 'stomach/stomach-tone-incr': .5,
        },
        tall=1.75, skin='young_lightskinned_male_diffuse3', hair=opt('--hair', 'short02'), brow=opt('--brow', 'eyebrow009'), part=1, lash='eyelashes01', eye='brown_eye',
        outfit='male_casualsuit06', shoes='shoes02', tee=(.33, .36, .40),
    ),
    # 二十多歲的女性，原創的長相（不是任何真人）。比例照韓國年輕女性的 3D 量測研究：眼距 34、眼寬 27、眼高 11、嘴寬 46 mm，小臉、下臉較短。
    # 改了之後用 --measure 看數字；head-oval 會把顴骨撐寬 2 公分，不要用
    'sora': dict(
        macro=dict(gender=0.0, age=.50, muscle=.50, weight=.40, proportions=1.0, height=.56, cupsize=.42, firmness=.75, race=dict(asian=.80, caucasian=.20, african=.0)),
        shape={
            'head/head-scale-horiz-decr': .50, 'head/head-fat-decr': .35, 'head/head-invertedtriangular': .45, 'head/head-age-decr': .35,
            'eyes/l-eye-scale-incr': .90, 'eyes/l-eye-trans-out': .72, 'eyes/l-eye-height2-incr': .10, 'eyes/l-eye-height1-incr': .15, 'eyes/l-eye-height3-incr': .10, 'eyes/l-eye-bag-decr': .5,
            'nose/nose-scale-horiz-decr': .10, 'nose/nose-point-width-decr': .35, 'nose/nose-volume-decr': .25, 'nose/nose-greek-incr': .15, 'nose/nose-point-up': .15, 'nose/nose-scale-vert-decr': .60, 'nose/nose-trans-up': .15,
            'mouth/mouth-scale-vert-decr': .55, 'mouth/mouth-upperlip-height-decr': .40, 'mouth/mouth-trans-up': .50, 'mouth/mouth-angles-up': .35, 'mouth/mouth-cupidsbow-incr': .35, 'mouth/mouth-laugh-lines-out': .2,
            'chin/chin-bones-decr': .50, 'chin/chin-height-decr': .30, 'chin/chin-jaw-drop-decr': .25, 'cheek/l-cheek-bones-decr': .20, 'cheek/l-cheek-volume-incr': .15,
            'neck/neck-scale-horiz-decr': .50, 'neck/neck-scale-depth-decr': .35, 'neck/neck-scale-vert-incr': .15,
            'breast/nipple-point-decr': 1.0, 'torso/measure-waist-circ-decr': .25, 'stomach/stomach-tone-incr': .5,
        },
        tall=1.66, skin='young_lightskinned_female_diffuse3', hair=None, wig='long01', brow=None, lash=opt('--lash', 'eyelashes01'), eye='brown_eye', outfit='street', shoes='shoes02', white=True,
        makeup=dict(skin=(.875, .715, .630), blush=(.93, .56, .54), lip=(.87, .54, .51), lip_in=(.78, .33, .34), shadow=(.70, .47, .42), brow=(.27, .19, .155), brow_z=.0180, scalp=(.085, .068, .064), iris=.136, iris_in=(.34, .21, .135), iris_out=(.085, .052, .042), part=.010, hair=((.030, .022, .020), (.200, .145, .120))),
    ),
}
PEOPLE['sora-pilot'] = {**PEOPLE['sora'], 'outfit': 'pilot'}      # 同一個人，換成白色駕駛服
WHO = PEOPLE[opt('--who', 'ren')]
if '--plain' in ARGV: WHO['shape'].clear()
for q in filter(None, opt('--shape', '').split(',')): k, v = q.split('='); (WHO['shape'] if '/' in k else WHO['macro']['race'] if k in WHO['macro']['race'] else WHO['macro'])[k] = float(v)      # 試調五官：--shape 'nose/nose-point-up=.4'


def service(mod, name): return getattr(importlib.import_module('bl_ext.user_default.mpfb.' + mod), name)


# ── 貼圖 ──
def load(path): return np.asarray(Image.open(path).convert('RGBA'), np.float32) / 255
def blur(a, r): return np.asarray(Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)), np.float32) / 255
def fblur(a, r):
    """浮點數的模糊（三次方框），高度場用"""
    for _ in range(3):
        for ax in (0, 1):
            c = np.cumsum(np.concatenate([np.repeat(np.take(a, [0], ax), r + 1, ax), a, np.repeat(np.take(a, [-1], ax), r, ax)], ax), ax)
            n = a.shape[ax]; a = (np.take(c, np.arange(2 * r + 1, n + 2 * r + 1), ax) - np.take(c, np.arange(0, n), ax)) / (2 * r + 1)
    return a


def save(a, name, size=SIZE, quality=88):
    name = f"{opt('--who', 'ren')}{opt('--tag', '')}-{name}"
    im = Image.fromarray(np.clip(a * 255 + .5, 0, 255).astype(np.uint8)); im = im.resize((min(size, im.width),) * 2, Image.LANCZOS) if im.width > size else im
    p = os.path.join(CACHE, f'{name}-{LOD}.png'); im.save(p); return p


def normal_from(h, k):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    n = np.dstack([-gx, gy, np.ones_like(h)]); n /= np.linalg.norm(n, axis=2, keepdims=True); return n * .5 + .5


def skin_maps():
    """膚質照片 → 顏色、法線（毛孔、指甲邊緣、關節皺褶）、粗糙度"""
    rgb = load(os.path.join(A, 'skins/textures', WHO['skin'] + '.png'))[..., :3]
    lum = rgb @ np.array([.3, .59, .11], np.float32)
    # 照片裡暗的細紋就是凹下去的：去掉大範圍的明暗，只留皺褶與毛孔
    fold = np.clip(fblur(lum, 1) - fblur(lum, 9), -.10, .06)
    fine = np.clip(lum - fblur(lum, 2), -.05, .04)
    rng = np.random.default_rng(7); n = lum.shape[0]
    pore = rng.random((n, n), np.float32); pore = fblur(pore, 1); pore = (pore - pore.mean()) / pore.std()
    pore = -np.clip(pore - .55, 0, 2)          # 一顆顆的小凹點
    T = os.path.join(DATA, 'ub/extensions/user_default/mpfb/data/textures')
    def mask(f):
        m = np.asarray(Image.open(os.path.join(T, f)).convert('L').resize((n, n), Image.BILINEAR), np.float32) / 255; return m if m.mean() < .5 else 1 - m
    nail, lips, face = mask('mpfb_fingernails.jpg'), mask('mpfb_lips.jpg'), mask('mpfb_face.jpg')
    k = (1 - .5 * fblur(face, 6))       # 臉上淡一點，手背和關節保留
    nm = normal_from((fold * 1.0 + fine * .8) * k + pore * .008, 5.5)
    rough = np.full((n, n), .56, np.float32) - face * .07 + np.clip(-fold, 0, .1) * 1.6 - pore * .02
    rough = rough * (1 - nail) + .24 * nail; rough = rough * (1 - lips) + .38 * lips
    rgb = rgb * np.array([1.0, .965, .91]) ** .8
    orm = np.dstack([np.ones_like(rough), rough, np.zeros_like(rough)])
    return save(rgb, 'skin'), save(nm, 'skin_n'), save(orm, 'skin_orm', SIZE // 2)


def cloth_maps():
    d = os.path.join(A, 'clothes', WHO['outfit'], WHO['outfit']); rgb = load(d + '_diffuse.png')[..., :3]; n = rgb.shape[0]
    top = int(n * .425)      # 上半張是上衣：蓋掉標誌，換成素色
    tee = rgb[:top]; lum = tee.min(2); base = np.median(lum); shade_ = np.clip(lum / base, .5, 1.1)
    for x0, y0, x1, y1 in ((.195, .110, .295, .165), (.440, .120, .625, .205), (.735, .150, .755, .180)): shade_[int(y0 * n):int(y1 * n), int(x0 * n):int(x1 * n)] = 1
    yy, xx = np.mgrid[0:top, 0:n]
    knit = 1 + .05 * np.sin(xx * 2 * math.pi / 4) * np.cos(yy * 2 * math.pi / 6)       # 針織的細紋
    rng = np.random.default_rng(3); heather = 1 + .10 * (rng.random((top, n)) - .5)      # 麻花灰的深淺紗線
    rgb[:top] = (shade_ * knit * heather)[..., None] * np.array(WHO['tee'])
    rgb[top:] *= np.array([.62, .64, .70])        # 牛仔褲染深一點
    rgb[int(n * .955):, int(n * .83):] = rgb[top + 10, 10]
    nm = load(d + '_normal.png')[..., :3]
    return save(rgb, 'cloth', min(SIZE, 2048)), save(nm, 'cloth_n', min(SIZE, 1024))


def tinted(path, name, size, tint=None, sat=1.0, alpha=True, gain=1.0, white=False):
    a = load(path).copy()
    if white: l_ = a[..., :3].mean(2); a[..., :3] = (np.clip(.74 + (blur(np.dstack([l_] * 3), 3)[..., 0] / max(np.median(l_), .02) - 1) * .12, .45, .92) / gain)[..., None]      # 深色皮鞋改成白色
    lum = a[..., :3] @ np.array([.3, .59, .11]); a[..., :3] = lum[..., None] + (a[..., :3] - lum[..., None]) * sat
    if tint is not None: a[..., :3] *= np.array(tint)
    a[..., :3] *= gain
    if alpha:       # 透明處的底色向外擴，縮小後邊緣才不會泛白
        w = blur(a[..., 3], 6)[..., None] + 1e-3; c = blur(a[..., :3] * a[..., 3:], 6) / w; k = (a[..., 3:] < .1); a[..., :3] = np.where(k, np.clip(c, 0, 1), a[..., :3])
    return save(a if alpha else a[..., :3], name, size)


def material(name, color=None, normal=None, orm=None, rough=.6, alpha=False, flat=None, strength=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; b = t.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = rough
    def tex(p, data=False):
        q = t.nodes.new('ShaderNodeTexImage'); q.image = bpy.data.images.load(p); q.image.colorspace_settings.name = 'Non-Color' if data else 'sRGB'; return q
    if color:
        q = tex(color); t.links.new(q.outputs['Color'], b.inputs['Base Color'])
        if alpha:
            # 硬邊透明：匯出成 alphaMode MASK，頭髮前後才排序正確
            g = t.nodes.new('ShaderNodeMath'); g.operation = 'GREATER_THAN'; g.inputs[1].default_value = .32; t.links.new(q.outputs['Alpha'], g.inputs[0]); t.links.new(g.outputs[0], b.inputs['Alpha'])
    if flat: b.inputs['Base Color'].default_value = (*flat, 1)
    if normal: q = tex(normal, True); g = t.nodes.new('ShaderNodeNormalMap'); g.inputs['Strength'].default_value = strength; t.links.new(q.outputs['Color'], g.inputs['Color']); t.links.new(g.outputs['Normal'], b.inputs['Normal'])
    if orm: q = tex(orm, True); s = t.nodes.new('ShaderNodeSeparateColor'); t.links.new(q.outputs['Color'], s.inputs['Color']); t.links.new(s.outputs['Green'], b.inputs['Roughness'])
    return m


# ── 建模 ──
def obj_from_npz(folder):
    """MakeHuman 發行的素材只留編譯過的 .npz，轉回 MPFB 要的 .obj"""
    base = os.path.basename(folder); p = os.path.join(folder, base + '.obj')
    if not os.path.exists(p):
        z = np.load(os.path.join(folder, base + '.npz')); out = []
        out += [f'v {a:.5f} {b:.5f} {c:.5f}' for a, b, c in z['coord']] + [f'vt {a:.6f} {b:.6f}' for a, b in z['texco']]
        for f, t in zip(z['fvert'], z['fuvs']):
            q = [f'{a + 1}/{b + 1}' for a, b in zip(f, t)]; out.append('f ' + ' '.join(q[:3] if f[3] == f[0] else q))
        open(p, 'w').write('\n'.join(out) + '\n')
    return os.path.join(folder, base + '.mhclo')


def tuck(body, *clothes):
    """衣服蓋住的皮膚往裡刪：離露出來的邊緣兩圈以上、而且外面 5 公分內有布料，抬手時皮膚才不會穿出衣服"""
    from mathutils.bvhtree import BVHTree
    import bmesh
    trees = [BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in clothes]
    bm = bmesh.new(); bm.from_mesh(body.data); bm.normal_update()
    hid = {v.index for v in bm.verts if any(t.ray_cast(v.co - v.normal * .004, v.normal, .05)[0] for t in trees)}
    cover = set(hid)
    for _ in range(3 if LOD == 0 else 2): hid = {i for i in hid if all(e.other_vert(bm.verts[i]).index in hid for e in bm.verts[i].link_edges)} if bm.verts.ensure_lookup_table() is None else hid
    for i in cover - hid:       # 留著但在布料底下的皮膚往裡縮一點，肩膀動的時候才不會冒出來
        v = bm.verts[i]
        if all(e.other_vert(v).index in cover for e in v.link_edges): v.co -= v.normal * .006
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in hid], context='VERTS'); bm.to_mesh(body.data); bm.free(); say('蓋住的皮膚刪掉', len(hid))


def strand_maps():
    """一片髮片上的髮絲：四種寬窄不同的髮束，髮梢變細變疏"""
    from random import Random
    r = Random(7); W, H = 512, 512; al = np.zeros((H, W), np.float32); co = np.zeros((H, W), np.float32); y = np.linspace(0, 1, H)      # y=0 髮根
    for c in range(4):
        for _ in range(34):
            x0 = r.gauss(.5, .19); end = r.uniform(.62, 1.0) - abs(x0 - .5) * .55; tilt = (x0 - .5) * -.42 + r.gauss(0, .05); w = r.uniform(.7, 1.7); t = r.uniform(.35, 1)
            for j in range(int(end * H)):
                k = j / (end * H); x = (c + .06 + .88 * min(max(x0 + tilt * k * k, 0), 1)) * W / 4; ww = w * (1 - k ** 3 * .75)
                for i in range(int(x - ww), int(x + ww) + 2):
                    if c * W // 4 <= i < (c + 1) * W // 4:
                        v = max(0, min(1, ww - abs(i - x) + .5))
                        if v > al[j, i]: al[j, i] = v; co[j, i] = t
    a = np.dstack([(np.array([.085, .070, .064], np.float32) + np.array([.105, .084, .070], np.float32) * co[..., None]), al])
    for _ in range(24): m = a[..., 3:] > .1; s_ = sum(np.roll(np.roll(a[..., :3] * m, i, 0), j, 1) for i, j in ((0, 1), (0, -1), (1, 0), (-1, 0))); n = sum(np.roll(np.roll(m.astype(np.float32), i, 0), j, 1) for i, j in ((0, 1), (0, -1), (1, 0), (-1, 0))); a[..., :3] = np.where(m, a[..., :3], np.where(n > 0, s_ / np.maximum(n, 1), a[..., :3]))
    return save(a[::-1], 'strand', 512)


def strands(cap, body, rig, count, seg):
    """髮片：順著髮流貼著頭髮的外形走，髮梢微微翹起。cap 是打底的髮型（決定整體輪廓）"""
    from mathutils.bvhtree import BVHTree
    from random import Random
    r = Random(11); co = [v.co.copy() for v in cap.data.vertices]; fs = [tuple(p.vertices) for p in cap.data.polygons]; tree = BVHTree.FromPolygons(co, fs)
    lo = Vector([min(v[i] for v in co) for i in range(3)]); hi = Vector([max(v[i] for v in co) for i in range(3)]); mid = (lo + hi) / 2
    crown = Vector((mid.x + .012, mid.y + (hi.y - lo.y) * .22, hi.z))      # 髮旋：頭頂偏後（Blender 座標，-y 是臉）
    skin = BVHTree.FromPolygons([v.co for v in body.data.vertices], [tuple(p.vertices) for p in body.data.polygons])
    areas = [p.area for p in cap.data.polygons]; tot = sum(areas); cum = np.cumsum(areas) / tot; out_v, out_f, out_n, uvs = [], [], [], []
    part = WHO['part']
    tex = load(os.path.join(A, 'hair', WHO['hair'], WHO['hair'] + '_diffuse.png'))[..., 3]; uvl = cap.data.uv_layers.active.data
    def flow(p):
        d = p - crown; front = max(0, min(1, (crown.y - p.y) / (crown.y - lo.y))); top = max(0, min(1, (p.z - (hi.z - .075)) / .06))
        radial = Vector((d.x, d.y, d.z * .4 - .055)).normalized(); swept = Vector((-.62 * part, -.70, -.42)).normalized()
        return radial.lerp(swept, front * top * .75)
    for n in range(count):
        f = cap.data.polygons[int(np.searchsorted(cum, r.random()))]; a, b, c = [co[i] for i in f.vertices[:3]]; ta, tb, tc = [uvl[i].uv for i in f.loop_indices[:3]]; u, v = sorted((r.random(), r.random())); p = a * u + b * (v - u) + c * (1 - v); w_ = ta * u + tb * (v - u) + tc * (1 - v)
        if tex[int((1 - w_.y % 1) * (tex.shape[0] - 1)), int(w_.x % 1 * (tex.shape[1] - 1))] < .5: continue       # 底下的髮型在這裡是透明的
        q = tree.find_nearest(p + (p - Vector((mid.x, mid.y, mid.z))).normalized() * .03)
        if not q[0]: continue
        p = q[0]
        if p.z < lo.z + .022: continue
        high = max(0, min(1, (p.z - lo.z) / (hi.z - lo.z))); L = (.020 + .042 * high ** 1.5) * r.uniform(.75, 1.2); W = r.uniform(.0062, .0115) * (.7 + .5 * high); lift = r.uniform(.0015, .0065) * (.25 + high); turn = r.gauss(0, .16); k0 = len(out_v); col = r.randrange(4); wave = r.uniform(-.10, .10)
        for s in range(seg + 1):
            t = s / seg; nr = tree.find_nearest(p); N = nr[1]; off = (nr[0] - p).length > .0022
            if (nr[0] - mid).dot(N) < 0: N = -N
            d = flow(p); d = (d - N * d.dot(N)).normalized(); side = N.cross(d); d = (d + side * (turn + wave * math.sin(t * 3))).normalized(); side = N.cross(d).normalized()
            if off: d = Vector((d.x * .35, .25 if p.y < crown.y - .05 else 0, -1)).normalized(); side = N.cross(d).normalized()       # 離開髮際線的髮梢自然往下垂
            if off and abs(p.x - mid.x) > .052 and p.y > mid.y - .055: break       # 不蓋住耳朵
            sk = skin.find_nearest(p)
            if off and sk[0] and (p - sk[0]).dot(sk[1]) < .003: p = sk[0] + sk[1] * .003
            base = (p if off else nr[0]) + N * (-.0012 + .0028 * math.sin(min(1, t * 1.5) * math.pi / 2) + lift * t * t); w = W * (1 - .45 * t * t) / 2
            for e in (-1, 1):
                out_v.append(base + side * w * e - N * abs(e) * .0010); nn = (N + side * e * .45 + d * (.25 * t)).normalized(); out_n.append(nn); uvs.append(((col + (.5 + e * .48)) / 4, 1 - (.02 + .96 * t)))
            if s: i = k0 + s * 2; out_f.append((i - 2, i - 1, i + 1, i))
            p = (p if off else nr[0]) + d * L / seg
    me = bpy.data.meshes.new('human_strands'); me.from_pydata(out_v, [], out_f); uv = me.uv_layers.new(name='UVMap')
    for l in me.loops: uv.data[l.index].uv = uvs[l.vertex_index]
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.normals_split_custom_set_from_vertices(out_n)
    o = bpy.data.objects.new('human_strands', me); bpy.context.scene.collection.objects.link(o); o.parent = rig; g = o.vertex_groups.new(name='head'); g.add(range(len(out_v)), 1, 'REPLACE'); md = o.modifiers.new('rig', 'ARMATURE'); md.object = rig
    return o


def pretty(h, rig, parts, M):
    """頭部換成自己的高解析貼圖，化妝，長出頭髮"""
    import beauty as B; from types import SimpleNamespace; from mathutils.bvhtree import BVHTree
    H = SimpleNamespace(load=load, fblur=fblur, save=save); F = B.Face(h, rig); ('--plain' in ARGV) or B.sculpt(F, h, [(parts['lash'], False), (parts['eyes'], True)], {**dict(eye=.06, eye_x=.12, lip_x=.0, lip_z=.18, lip_y=.0, smooth=14, short=.0, chin=.0, jaw=.0), **{k: type({'smooth': 1}.get(k, 1.0))(v) for k, v in (q.split('=') for q in opt('--sculpt', '').split(',') if q)}}); F = B.Face(h, rig); me = h.data; uvl = me.uv_layers.active.data; say('量測', B.measure(F, h, parts['eyes']))
    if '--measure' in ARGV: raise SystemExit
    cen = lambda p: sum((uvl[i].uv for i in p.loop_indices), Vector((0, 0))) / len(p.loop_indices)
    isl = [p for p in me.polygons if p.material_index == 1 and .60 < cen(p).x and .28 < cen(p).y < .90]
    uv0 = {i: uvl[i].uv.copy() for p in isl for i in p.loop_indices}; lo = np.array([min(q.x for q in uv0.values()), min(q.y for q in uv0.values())]) - .004; hi = np.array([max(q.x for q in uv0.values()), max(q.y for q in uv0.values())]) + .004
    uv = {i: ((q.x - lo[0]) / (hi[0] - lo[0]), (q.y - lo[1]) / (hi[1] - lo[1])) for i, q in uv0.items()}
    # 全身的膚色
    rgb = load(os.path.join(A, 'skins/textures', WHO['skin'] + '.png'))[..., :3]; full = B.tone(rgb, M, H); say('膚色')
    T = os.path.join(DATA, 'ub/extensions/user_default/mpfb/data/textures'); nl = np.asarray(Image.open(os.path.join(T, 'mpfb_fingernails.jpg')).convert('L').resize((full.shape[0],) * 2, Image.BILINEAR), np.float32) / 255; nl = nl if nl.mean() < .5 else 1 - nl
    full = full * (1 - nl[..., None] * .55) + np.array([.93, .66, .63]) * nl[..., None] * .55
    skin = bpy.data.materials['skin']; col = next(q for q in skin.node_tree.nodes if q.type == 'TEX_IMAGE' and not q.image.colorspace_settings.is_data); col.image = bpy.data.images.load(save(full, 'skin'))
    # 衣服：由身體長出來。駕駛服的手套直接畫在手上
    O = importlib.import_module('outfit'); marks = O.Marks(rig, h); O.plain(h, rig)
    def dress(o, name, rgb, bump, rough):
        nm = save(normal_from(bump * rgb.shape[0] / 2048, 5.5), name + '_n', min(SIZE, 1024)); r = None
        if not np.isscalar(rough): r = save(np.dstack([np.ones_like(rough), rough, np.zeros_like(rough)]), name + '_orm', 512)
        o.data.materials.clear(); o.data.materials.append(material(name, save(np.clip(rgb, 0, 1), name), nm, r, rough=rough if np.isscalar(rough) else .5)); say('衣服', name)
    ids = [p.index for p in isl]; parts['outfit'] = O.MAKE[WHO['outfit']](marks, h, rig, B, H, SIZE, dress, parts['shoes'])
    me = h.data; uvl = me.uv_layers.active.data; isl = [me.polygons[i] for i in ids]      # 合併物件之後，舊的參照會失效
    if WHO['outfit'] == 'pilot':
        hs = [p for p in me.polygons if abs(p.center.x) > marks.elbow[0]]; ng = 1024; P, hit = B.bake(h, hs, {i: tuple(uvl[i].uv) for p in hs for i in p.loop_indices}, ng, []); _, on = O.gloves(marks, P, hit, np.zeros((ng, ng, 3), np.float32)); on = np.asarray(Image.fromarray(on.astype(np.float32)).resize((full.shape[0],) * 2, Image.BILINEAR))[..., None]
        full = full * (1 - on) + np.array([.86, .865, .885]) * on * np.clip(1 + (full.mean(2, keepdims=True) / np.array(M['skin']).mean() - 1) * .5, .8, 1.05); col.image = bpy.data.images.load(save(full, 'skin')); col.image.reload()
    # 頭：裁出那一塊放大
    N = SIZE; n = full.shape[0]; box = (int(lo[0] * n), int((1 - hi[1]) * n), int(hi[0] * n), int((1 - lo[1]) * n)); crop = lambda a: np.dstack([np.asarray(Image.fromarray(a[..., i].astype(np.float32)).resize((N, N), Image.BICUBIC, box=box)) for i in range(a.shape[2])])
    base = np.clip(crop(full), 0, 1).astype(np.float32); li = h.vertex_groups['lips'].index; lw = np.array([sum(g.weight for g in v.groups if g.group == li) for v in me.vertices], np.float32)
    P, hit = B.bake(h, isl, uv, N, [lw]); say('臉的位置圖'); tree = BVHTree.FromPolygons([v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons])
    lines = B.lash_lines(F, parts['lash'], tree); B.upper_only(parts['lash'], lines); out, rough, bump = B.paint(F, P, hit, base, lines, M, N); rng = np.random.default_rng(4); pore = fblur(rng.random((N, N), np.float32), 1); pore = np.clip((pore - pore.mean()) / pore.std() - .6, 0, 2)
    nm = normal_from(bump - pore * .0045 * N / 2048, 5.5); orm = np.dstack([np.ones_like(rough), rough, np.zeros_like(rough)]); say('化妝')
    inner = bpy.data.materials['skin_head'].copy(); inner.name = 'skin_mouth'; bpy.data.materials.remove(bpy.data.materials['skin_head']); face = material('skin_head', save(out, 'face'), save(nm, 'face_n'), save(orm, 'face_orm', N // 2)); me.materials[1] = face; me.materials.append(inner); q = next(q for q in inner.node_tree.nodes if q.type == 'TEX_IMAGE' and not q.image.colorspace_settings.is_data); q.image = bpy.data.images.load(save(rgb, 'mouth', 512))
    ids = {p.index for p in isl}
    for p in me.polygons:
        if p.index in ids:
            for i in p.loop_indices: uvl[i].uv = uv[i]
        elif p.material_index == 1: p.material_index = 2 if abs(p.center.x) < .028 and F.chin + .012 < p.center.z < F.lip.z + .04 and F.lip.y + .004 < p.center.y < F.ey + .09 else 0
    parts['eyes'].data.materials.append(material('eye', save(B.eye_map(H, os.path.join(A, 'eyes/materials', WHO['eye'] + '.png'), M, parts['eyes'], F), 'eye', 512), rough=.05))
    if '--bald' in ARGV: return parts.pop('hair') and F       # 只看臉的時候省時間
    # 頭髮：髮型的貼圖換成自己的髮絲（顏色、法線），亮帶保留一點
    w = parts['hair']; d_ = load(os.path.join(A, 'hair', WHO['wig'], WHO['wig'] + '_diffuse.png')); d_ = np.asarray(Image.fromarray((d_ * 255).astype(np.uint8)).resize((N, N), Image.LANCZOS), np.float32) / 255
    st = B.streaks(N); l_ = fblur(d_[..., :3].mean(2), N // 60); root = np.linspace(0, 1, N)[:, None]; a, b = [np.array(c) for c in M['hair']]; t = np.clip(st * .75 + l_ / max(l_.max(), .01) * .30 - .10, 0, 1)
    hair = np.dstack([a + (b - a) * t[..., None], d_[..., 3]]); w.data.materials.append(material('hair', save(hair, 'hair'), save(normal_from(st * .55, 5.5), 'hair_n', min(SIZE, 1024)), rough=.46, alpha=True))
    if LOD < 2:
        bpy.context.view_layer.objects.active = w; md = w.modifiers.new('sub', 'SUBSURF'); md.levels = md.render_levels = 1; md.boundary_smooth = 'PRESERVE_CORNERS'; bpy.ops.object.modifier_move_to_index(modifier='sub', index=0); bpy.ops.object.modifier_apply(modifier='sub')
    al, co = B.long_strands(H); parts['strands'] = B.long_hair(F, h, [parts['outfit']], rig, w, dict(M, wide=(1, 1.3, 2.0)[LOD]), (520, 260, 90)[LOD], (18, 11, 7)[LOD]); parts['strands'].data.materials.append(material('hair_strand', save(np.clip(np.dstack([a + (b - a) * (.15 + .95 * co[..., None]), al]), 0, 1), 'strand', 1024), rough=.46, alpha=True)); say('長髮')
    return F


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    out = sys.stdout; addon_utils.enable('bl_ext.user_default.mpfb', default_set=True)
    HS = service('services.humanservice', 'HumanService')
    h = HS.create_human(macro_detail_dict=WHO['macro'], scale=.1)
    TS = service('services.targetservice', 'TargetService'); T = os.path.join(os.environ['BLENDER_USER_RESOURCES'], 'extensions/user_default/mpfb/data/targets')
    for k, w in WHO['shape'].items():
        for f in ([k, k.replace('/l-', '/r-')] if '/l-' in k else [k]): TS.load_target(h, next(p for p in (os.path.join(T, f + e) for e in ('.target.gz', '.target', '.ptarget.gz')) if os.path.exists(p)), weight=w, name=f.replace('/', '-'))
    rig = HS.add_builtin_rig(h, 'default_no_toes')      # 體型調好才裝骨架，關節才會在肉裡面
    M = WHO.get('makeup')
    kit = dict(eyes=('eyes/low-poly', 'Eyes'), lash=('eyelashes/' + WHO['lash'], 'Eyelashes'), **(dict(hair=('hair/' + WHO['wig'], 'Hair')) if WHO.get('wig') else {}), **(dict(brow=('eyebrows/' + WHO['brow'], 'Eyebrows'), hair=('hair/' + WHO['hair'], 'Hair')) if WHO['hair'] else {}), **({} if M else dict(outfit=('clothes/' + WHO['outfit'], 'Clothes'))), shoes=('clothes/' + WHO['shoes'], 'Clothes'))
    parts = {k: HS.add_mhclo_asset(obj_from_npz(os.path.join(A, p)), h, asset_type=t, subdiv_levels=0, import_weights=False, import_subrig=False) for k, (p, t) in kit.items()}
    parts['body'] = h; say('人體', len(h.data.vertices))
    # 形狀定案：混合鍵烘進網格，只留身體（輔助網格與衣服蓋住的皮膚都刪掉）
    for k, o in parts.items():
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o
        if o.data.shape_keys: bpy.ops.object.shape_key_remove(all=True, apply_mix=True)
        for md in list(o.modifiers):
            if md.type == 'MASK': bpy.ops.object.modifier_apply(modifier=md.name)
            elif md.type != 'ARMATURE': o.modifiers.remove(md)
        me = o.data; me.materials.clear(); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        o.name = me.name = 'human_' + k
    # 身高：整個人連骨架等比縮放到指定的高度
    top = max((h.matrix_world @ v.co).z for v in h.data.vertices); low = min((o.matrix_world @ v.co).z for o in (h, parts['shoes']) for v in o.data.vertices)
    s = WHO['tall'] / (top - low); say('原本身高', round(top - low, 3))
    MX = Matrix.Scale(s, 4) @ Matrix.Translation((0, 0, -low))
    for o in [rig, *parts.values()]:
        if o.parent and o.parent is not rig: o.parent = rig
        o.data.transform(MX @ o.matrix_world) if o.type == 'MESH' else None
    rig.data.transform(MX @ rig.matrix_world); rig.matrix_world = Matrix.Identity(4)
    for o in parts.values(): o.matrix_parent_inverse = Matrix.Identity(4); o.matrix_basis = Matrix.Identity(4)
    rig.name = 'human_rig'
    # 材質
    if LOD == 0:      # 近看的手、手臂、臉再細分一次
        bpy.context.view_layer.objects.active = h; md = h.modifiers.new('sub', 'SUBSURF'); md.levels = md.render_levels = 1
        bpy.ops.object.modifier_move_to_index(modifier='sub', index=0); bpy.ops.object.modifier_apply(modifier='sub')
    sk = skin_maps(); skin = material('skin', *sk); face = material('skin_head', *sk)
    head = {g.index for g in h.vertex_groups if g.name in HEAD_BONES}
    onhead = np.array([sum(g.weight for g in v.groups if g.group in head) > .5 for v in h.data.vertices])
    h.data.materials.append(skin); h.data.materials.append(face)
    for p in h.data.polygons: p.material_index = int(onhead[list(p.vertices)].all())
    g = lambda k, m: parts[k].data.materials.append(m)
    if M: pretty(h, rig, parts, M)
    else: g('outfit', material('cloth', *cloth_maps(), rough=.86))
    tuck(h, parts['outfit'], parts['shoes'])
    g('shoes', material('shoe', tinted(os.path.join(A, 'clothes', WHO['shoes'], WHO['shoes'] + '_diffuse.png'), 'shoe', SIZE // 2, sat=.1, gain=.38, alpha=False, **(dict(white=True) if M else {})), rough=.5))
    if WHO['hair']: g('hair', material('hair', tinted(os.path.join(A, 'hair', WHO['hair'], WHO['hair'] + '_diffuse.png'), 'hair', SIZE, sat=.2, gain=.22), rough=.95, alpha=True))
    if WHO['hair']: g('brow', material('brow', tinted(os.path.join(A, 'eyebrows', WHO['brow'], WHO['brow'] + '.png'), 'brow', 512, sat=.3, gain=.6), rough=.8, alpha=True))
    lash = next(os.path.join(r, f) for r, _, fs in os.walk(os.path.join(A, 'eyelashes', WHO['lash'])) for f in fs if f.endswith('.png'))
    g('lash', material('lash', tinted(lash, 'lash', 512, sat=0, gain=.3), rough=.8, alpha=True))
    if not M: g('eyes', material('eye', tinted(os.path.join(A, 'eyes/materials', WHO['eye'] + '.png'), 'eye', 512, alpha=False, sat=.42, gain=1.35), rough=.08))
    if LOD < 2 and WHO['hair']: parts['strands'] = strands(parts['hair'], h, rig, (1700, 650)[LOD], (6, 4)[LOD]); g('strands', material('hair_strand', strand_maps(), rough=.68, alpha=True))
    # 骨頭權重：每點最多四根
    for o in parts.values():
        names = {b.name for b in rig.data.bones}
        for vg in [q for q in o.vertex_groups if q.name not in names]: o.vertex_groups.remove(vg)
        bpy.context.view_layer.objects.active = o; bpy.ops.object.vertex_group_limit_total(group_select_mode='ALL', limit=4); bpy.ops.object.vertex_group_normalize_all(group_select_mode='ALL', lock_active=False)
        # 沒有權重的點（嘴裡有幾個）跟著最近的鄰居，不然會留在原地拉成長刺
        bare = [v for v in o.data.vertices if sum(g.weight for g in v.groups) < .01]; full = [v for v in o.data.vertices if sum(g.weight for g in v.groups) >= .01]
        for v in bare:
            n = min(full, key=lambda q: (q.co - v.co).length_squared)
            for q in n.groups: o.vertex_groups[q.group].add([v.index], q.weight, 'REPLACE')
        for md in o.modifiers:
            if md.type == 'ARMATURE': md.object = rig; md.use_deform_preserve_volume = False
    for m in [m for m in bpy.data.materials if m.users == 0]: bpy.data.materials.remove(m)
    say('面數', {k: len(o.data.loop_triangles) or sum(len(p.vertices) - 2 for p in o.data.polygons) for k, o in parts.items()})
    return rig, parts


HEAD_BONES = {'head', 'jaw', 'neck03', 'special01', 'special03', 'special04', *(f'{b}.{s}' for s in 'LR' for b in ('special05', 'special06', 'eye', 'levator02', 'levator03', 'levator04', 'levator05', 'levator06', 'oculi01', 'oculi02', 'orbicularis03', 'orbicularis04', 'oris03', 'oris04', 'oris06', 'oris07', 'risorius02', 'risorius03', 'temporalis01', 'temporalis02', 'tongue05', 'tongue06', 'tongue07')), 'oris01', 'oris02', 'oris05', 'oris06', *(f'tongue0{i}' for i in range(5))}

VIEWS = {  # 相機、看向哪裡、焦距
    'body': ((1.5, 1.35, 4.2), (0, .9, 0), 60), 'back': ((-1.5, 1.35, -4.2), (0, .9, 0), 60), 'face': ((.28, 1.68, .95), (0, 1.62, .03), 75), 'side': ((1.0, 1.66, .15), (0, 1.62, .03), 75),
    'front': None, 'full': None, 'fullback': None, 'q': None, 'prof': None, 'bust': None, 'hand': None, 'bend': ((1.3, 1.5, 1.5), (.35, 1.2, .1), 55),
}


def pose(rig, rot):
    for n, (ax, deg) in rot.items():
        b = rig.pose.bones[n]; b.rotation_mode = 'QUATERNION'
        ax = b.bone.matrix_local.to_3x3().inverted() @ Vector(ax)      # 給的是模型座標（Blender）
        from mathutils import Quaternion
        b.rotation_quaternion = Quaternion(ax, math.radians(deg))


def main():
    rig, parts = build()
    if opt('--blend'): bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(opt('--blend')))
    if opt('--out'):
        bpy.ops.export_scene.gltf(filepath=os.path.abspath(opt('--out')), export_format='GLB', export_yup=True, export_apply=False, export_skins=True, export_influence_nb=4, export_animations=False, export_image_format='WEBP', export_image_quality=86, export_tangents=False, export_cameras=False, export_lights=False, export_attributes=False, export_def_bones=False, export_morph=False)
        say('匯出')
    if not opt('--shots'): return
    import look
    folder = opt('--shots'); os.makedirs(folder, exist_ok=True); look.studio(strength=.42)
    if WHO.get('makeup'): bpy.context.scene.view_settings.view_transform = 'Standard'
    if WHO.get('makeup'):       # 柔和的正面光，看得清楚五官
        l = bpy.data.lights.new('key', 'AREA'); l.size = 1.2; l.energy = 15; k_ = bpy.data.lights.new('fill', 'AREA'); k_.size = 2.4; k_.energy = 13; f_ = bpy.data.objects.new('fill', k_); f_.visible_glossy = False; bpy.context.scene.collection.objects.link(f_); f_.location = (-.3, -2.6, 1.15); f_.rotation_euler = (Vector((0, 0, 1.45)) - f_.location).to_track_quat('-Z', 'Y').to_euler(); o = bpy.data.objects.new('key', l); bpy.context.scene.collection.objects.link(o); o.location = (.7, -2.2, 2.3); o.rotation_euler = (Vector((0, 0, 1.5)) - o.location).to_track_quat('-Z', 'Y').to_euler()
    size, n = ((960, 960), 12) if '--draft' in ARGV else ((1600, 1600), 64)
    for v in opt('--views', 'body,face').split(','):
        at = VIEWS[v]; e = rig.data.bones['eye.L'].head_local.z - .022
        at = {'front': ((0, e + .01, 1.25), (0, e, .03), 135), 'full': ((1.35, 1.25, 4.3), (0, .82, 0), 68), 'fullback': ((-1.6, 1.25, -4.2), (0, .82, 0), 68), 'q': ((.62, e + .03, 1.08), (0, e, .02), 135), 'prof': ((1.25, e, .10), (0, e, .02), 100), 'bust': ((.35, e - .02, 1.9), (0, e - .16, 0), 80)}.get(v, at)
        if v == 'hand':
            w = rig.matrix_world @ rig.pose.bones['finger3-1.L'].head; c = (w.x, w.z, -w.y); at = ((c[0] + .16, c[1] + .38, c[2] + .28), c, 75)
        if v == 'bend': pose(rig, {'lowerarm01.L': ((.5, 0, .85), -95), 'upperarm01.L': ((1, 0, 0), -55), 'wrist.L': ((1, 0, 0), 35)})
        look.shoot(os.path.join(folder, v + '.png'), *at, size=size, samples=n, exposure=0 if WHO.get('makeup') else .2); say('渲染', v)


main()
