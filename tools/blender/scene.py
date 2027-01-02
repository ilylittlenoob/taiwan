"""
景點建模共用的工具（wuling.py、qingjing.py）：程式產生的貼圖、有風化頂點顏色的網格。
座標和遊戲相同：y 向上、+Z 是正面，公尺。
"""
import math, os, sys
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import ImageFont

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
        if age: col = (age if callable(age) else weather)(me, V, col, self)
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

# ───────── 輸出與試拍 ─────────
def export(path):
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(path), export_format='GLB', export_yup=True, export_apply=False, export_image_format='WEBP', export_image_quality=88, export_cameras=False, export_lights=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_animations=False, export_tangents=False)

def studio(size):
    """午後的天光與太陽；回傳場景，接著用 shoot 拍"""
    sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = int(opt('--samples', '24')); sc.cycles.use_denoising = True; sc.view_settings.view_transform = 'AgX'; sc.render.resolution_x, sc.render.resolution_y = size
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.62, .72, .85, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .8
    l = bpy.data.lights.new('s', 'SUN'); l.energy = 3.2; l.angle = .02; so = bpy.data.objects.new('s', l); sc.collection.objects.link(so); so.rotation_euler = Vector(K.G((-.55, -.62, -.6))).to_track_quat('-Z', 'Y').to_euler()
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera = cam; cam.data.lens_unit = 'FOV'
    return sc

def shoot(sc, eye, to, fov, path):
    cam = sc.camera; cam.location = K.G(eye); cam.data.angle = math.radians(fov); cam.rotation_euler = (Vector(K.G(to)) - Vector(K.G(eye))).to_track_quat('-Z', 'Y').to_euler(); sc.render.filepath = path; bpy.ops.render.render(write_still=True)
