"""
動漫風的角色：VRoid 的官方範例模型（.vrm）→ 換成駕駛動作用的骨架名稱 → 合併貼圖 → 穿上自己做的衣服 → 匯出 .glb。
先跑 tools/fetch-anime.sh 下載模型（授權：可修改、可再散布、可商用，pixiv 的 VRoid Project）。
  <python> tools/blender/anime.py --who sora --lod 0 --out x.glb
座標（Blender）：x 向左（角色的左手邊）、-y 是臉、z 向上，公尺，z = 0 是腳底。
"""
import io, json, math, os, sys, time
from types import SimpleNamespace
import bpy, bmesh
import numpy as np
from PIL import Image
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
sys.path.insert(0, os.path.dirname(__file__))
import outfit as O
import locks

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
ARGV = sys.argv[1:]
opt = lambda k, d=None: ARGV[ARGV.index(k) + 1] if k in ARGV else d
LOD = int(opt('--lod', 0)); SIZE = (2048, 1024, 512)[LOD]; WHO = opt('--who', 'sora'); T0 = time.time()
TEMP = os.path.join(ROOT, 'data/anime/cache'); os.makedirs(TEMP, exist_ok=True)
say = lambda *a: print(f'[{time.time() - T0:5.1f}s]', *a, flush=True)

# 駕駛服的配色（原創）：底、側片、斜帶、滾邊
WINE = dict(base=(.330, .055, .080), side=(.120, .110, .125), sash=(.880, .840, .740), line=(.860, .620, .250))
TEAL = dict(base=(.150, .170, .215), side=(.300, .320, .360), sash=(.090, .620, .640), line=(.930, .760, .220))
# hair：long＝留下自己的瀏海，後面接上 AvatarSample_B 的長髮；bob＝齊瀏海接 AvatarSample_A 的短髮，染成藍色
# tall 是身高（公尺，含頭髮）；outfit 沒寫就穿模型原本的衣服；legs 是腿長的比例（太長坐進車裡膝蓋會頂到方向盤）；smile 是表情
PEOPLE = {
    'sora': dict(file='AvatarSample_A', tall=1.66, hair='long', outfit='street', shoes=(1.9, 1.85, 1.8)),
    'sora-pilot': dict(file='AvatarSample_A', tall=1.66, hair='long', outfit='pilot', suit=WINE, shoes=(2.1, 2.1, 2.2)),
    'sora-knit': dict(file='AvatarSample_A', tall=1.66, hair='long'),
    'mio': dict(file='AvatarSample_B', tall=1.68, hair='bob', outfit='pilot', suit=TEAL),
    'ren': dict(file='AvatarSample_C', tall=1.78, legs=.90),
    # 只當路人（tools/build-crowd.mjs）
    'mei': dict(file='AvatarSample_B', tall=1.62),
    'yui': dict(file='AvatarSample_B', tall=1.60, hair='bob'),
}
# 可以混搭的零件（遊戲裡的「角色」頁）：--who a|b|c 是哪張臉，--piece face|hair-<髮型>|fit-<衣服>。
# a、b 共用同一副女性身體，c 是男性；顏色都在遊戲裡上（src/driver/look.ts），貼圖只存深淺與分區
BASES = {
    'a': dict(file='AvatarSample_A', tall=1.66),
    'b': dict(file='AvatarSample_A', tall=1.66, face='AvatarSample_B'),
    'c': dict(file='AvatarSample_C', tall=1.78, legs=.90),
}
ZONES = dict(base=(0, 0, 0), side=(1, 0, 0), sash=(0, 1, 0), line=(0, 0, 1), zones=True)
PIECE = opt('--piece')
if PIECE:
    W = dict(BASES[WHO]); kind, _, what = PIECE.partition('-')
    if kind == 'hair': W['style'] = what
    if kind == 'fit' and what not in ('own', 'base'): W |= dict(outfit=what) | (dict(suit=ZONES) if what == 'pilot' else {}) | (dict(shoes=(1.9, 1.85, 1.8)) if what == 'street' else {})
else: W = PEOPLE[WHO]


# ── 貼圖 ──
def picture(mat):
    """材質的底色貼圖"""
    b = next(n for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image and not n.image.colorspace_settings.is_data and max(n.image.size) > 8)
    im = Image.open(io.BytesIO(b.image.packed_file.data)).convert('RGBA')
    if 'M00_008_03_Tops' in mat.name: n = im.width; q = lambda *a: tuple(int(v * n) for v in a); im.paste(im.crop(q(.420, .155, .475, .192)).transpose(Image.FLIP_LEFT_RIGHT), q(.525, .155))      # 領子上的標誌蓋掉
    if PIECE and 'HAIR' in mat.name and not locks.deco(mat.name): return locks.grey(im)
    if PIECE and 'SKIN' in mat.name: return locks.scalp(im, 'Face' in mat.name)
    if W.get('hair') == 'long' and 'Hair' in mat.name: im = locks.even(im)
    if W.get('hair') == 'bob' and ('Hair' in mat.name or 'SKIN' in mat.name): im = locks.blue(im, 'SKIN' in mat.name)
    return im


def fblur(a, r):
    for _ in range(3):
        for ax in (0, 1):
            c = np.cumsum(np.concatenate([np.repeat(np.take(a, [0], ax), r + 1, ax), a, np.repeat(np.take(a, [-1], ax), r, ax)], ax), ax)
            n = a.shape[ax]; a = (np.take(c, np.arange(2 * r + 1, n + 2 * r + 1), ax) - np.take(c, np.arange(0, n), ax)) / (2 * r + 1)
    return a


def bleed(im):
    """透明處的底色往外擴，縮小之後邊緣才不會泛白或泛黑"""
    a = np.asarray(im, np.float32) / 255; w = a[..., 3:] > .5
    if w.all(): return im
    c = a[..., :3] * w; k = w.astype(np.float32); out = a.copy()
    for r in (2, 8, 32):
        d = fblur(np.dstack([c, k]), r); m = (~w[..., 0]) & (d[..., 3] > 1e-3); out[m, :3] = np.clip(d[m, :3] / d[m, 3:], 0, 1); c, k, w = out[..., :3] * (w | m[..., None]), (w | m[..., None]).astype(np.float32), w | m[..., None]
    return Image.fromarray((out * 255 + .5).astype(np.uint8))


def save(im, name, size):
    if not isinstance(im, Image.Image): im = Image.fromarray(np.clip(np.asarray(im) * 255 + .5, 0, 255).astype(np.uint8))
    if im.width > size: im = im.resize((size, size), Image.LANCZOS)
    p = os.path.join(TEMP, f'{WHO}-{PIECE or ""}-{name}-{LOD}.png'); im.save(p); return p


def material(name, path, alpha=None, color=None):
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; b = t.nodes['Principled BSDF']; b.inputs['Roughness'].default_value = 1
    if color: b.inputs['Base Color'].default_value = (*color, 1); return m
    q = t.nodes.new('ShaderNodeTexImage'); q.image = bpy.data.images.load(path); t.links.new(q.outputs['Color'], b.inputs['Base Color'])
    if alpha == 'mask': g = t.nodes.new('ShaderNodeMath'); g.operation = 'GREATER_THAN'; g.inputs[1].default_value = .5; t.links.new(q.outputs['Alpha'], g.inputs[0]); t.links.new(g.outputs[0], b.inputs['Alpha'])
    if alpha == 'blend': t.links.new(q.outputs['Alpha'], b.inputs['Alpha'])
    return m


def atlas(o, name, mats, size, alpha):
    """幾個材質的貼圖拼成一張，少畫幾次"""
    me = o.data; uv = me.uv_layers.active.data; n = math.ceil(math.sqrt(len(mats))); cell = 1024; sheet = Image.new('RGBA', (n * cell, n * cell)); at = {}
    for i, m in enumerate(mats): im = bleed(picture(m).resize((cell, cell), Image.LANCZOS)); sheet.paste(im, (i % n * cell, i // n * cell)); at[me.materials.find(m.name)] = (i % n, n - 1 - i // n)
    new = material(name, save(sheet, name, size), alpha); me.materials.append(new); k = len(me.materials) - 1
    for p in me.polygons:
        if p.material_index in at:
            x, y = at[p.material_index]; p.material_index = k
            for l in p.loop_indices: u = uv[l].uv; uv[l].uv = ((x + min(.998, max(.002, u.x))) / n, (y + min(.998, max(.002, u.y))) / n)
    return new


# ── 骨架 ──
FINGER = dict(Thumb=1, Index=2, Middle=3, Ring=4, Little=5)


def rebuild(old, objs, fit):
    """換成駕駛動作用的骨架：手臂、腿各分兩節（扭轉時皮膚才不會擰在一起），頭髮與裙子的骨頭併進身體"""
    H = {b.name: fit(old.matrix_world @ b.head_local) for b in old.data.bones}; B = lambda n: H['J_Bip_' + n]
    P, pa = {}, {}
    def add(n, at, parent): P[n] = Vector(at); pa[n] = parent
    add('root', B('C_Hips'), None); add('spine05', B('C_Hips').lerp(B('C_Spine'), .6), 'root'); add('spine04', B('C_Spine'), 'spine05'); add('spine03', B('C_Chest'), 'spine04'); add('spine02', B('C_Chest').lerp(B('C_UpperChest'), .5), 'spine03'); add('spine01', B('C_UpperChest'), 'spine02')
    for i in range(3): add(f'neck0{i + 1}', B('C_Neck').lerp(B('C_Head'), i / 3), f'neck0{i}' if i else 'spine01')
    add('head', B('C_Head'), 'neck03'); rename = {'C_Hips': 'root', 'C_Spine': 'spine04', 'C_Chest': 'spine03', 'C_UpperChest': 'spine01', 'C_Head': 'head'}; split = {'C_Neck': ('neck01', 'neck02', 'neck03')}
    for s in 'LR':
        b = lambda n: B(f'{s}_{n}'); add('pelvis.' + s, B('C_Hips').lerp(b('UpperLeg'), .5), 'root')
        for new, a, c, up in (('upperleg', 'UpperLeg', 'LowerLeg', 'pelvis.' + s), ('lowerleg', 'LowerLeg', 'Foot', f'upperleg02.{s}'), ):
            add(f'{new}01.{s}', b(a), up); add(f'{new}02.{s}', b(a).lerp(b(c), .5), f'{new}01.{s}'); split[f'{s}_{a}'] = (f'{new}01.{s}', f'{new}02.{s}')
        add('foot.' + s, b('Foot'), 'lowerleg02.' + s); add('toe1-1.' + s, b('ToeBase'), 'foot.' + s)
        add('clavicle.' + s, b('Shoulder'), 'spine01'); add('shoulder01.' + s, b('Shoulder').lerp(b('UpperArm'), .7), 'clavicle.' + s)
        for new, a, c, up in (('upperarm', 'UpperArm', 'LowerArm', 'shoulder01.' + s), ('lowerarm', 'LowerArm', 'Hand', f'upperarm02.{s}')):
            add(f'{new}01.{s}', b(a), up); add(f'{new}02.{s}', b(a).lerp(b(c), .5), f'{new}01.{s}'); split[f'{s}_{a}'] = (f'{new}01.{s}', f'{new}02.{s}')
        add('wrist.' + s, b('Hand'), 'lowerarm02.' + s); add('eye.' + s, H[f'J_Adj_{s}_FaceEye'], 'head')
        rename |= {s + '_Foot': 'foot.' + s, s + '_ToeBase': 'toe1-1.' + s, s + '_Shoulder': 'clavicle.' + s, s + '_Hand': 'wrist.' + s}
        for f, i in FINGER.items():
            for k in (1, 2, 3): add(f'finger{i}-{k}.{s}', b(f'{f}{k}'), f'finger{i}-{k - 1}.{s}' if k > 1 else 'wrist.' + s); rename[f'{s}_{f}{k}'] = f'finger{i}-{k}.{s}'
    # 舊骨頭 → 新骨頭（找最近的主要骨頭）
    def owner(b):
        while b:
            if b.name.startswith('J_Bip_') and (b.name[6:] in rename or b.name[6:] in split): return b.name[6:]
            if 'FaceEye' in b.name: return 'eye.' + ('L' if '_L_' in b.name else 'R')
            b = b.parent
        return 'C_Hips'
    own = {b.name: owner(b) for b in old.data.bones}
    for o in objs:
        co = np.array([v.co for v in o.data.vertices]); G = {g.index: own.get(g.name, 'C_Hips') for g in o.vertex_groups}; acc = {}
        for v in o.data.vertices:
            for g in v.groups:
                if g.weight <= 0: continue
                n = G[g.group]
                if n in split:
                    a, c = P[split[n][0]], (P[split[n][-1]] - P[split[n][0]]) * (len(split[n]) / (len(split[n]) - 1)); t = float((Vector(co[v.index]) - a).dot(c) / c.length_squared) * len(split[n]) - .5; i = max(0, min(len(split[n]) - 1, math.floor(t))); f = max(0, min(1, (t - i - .2) / .6)); j = min(i + 1, len(split[n]) - 1); parts = ((split[n][i], 1 - f), (split[n][j], f))
                else: parts = ((rename.get(n, n), 1),)
                for m, w in parts:
                    if w > 0: d = acc.setdefault(v.index, {}); d[m] = d.get(m, 0) + g.weight * w
        o.vertex_groups.clear(); vg = {n: o.vertex_groups.new(name=n) for n in P}
        for i, d in acc.items():
            top = sorted(d.items(), key=lambda q: -q[1])[:4]; s = sum(w for _, w in top)
            for n, w in top: vg[n].add([i], w / s, 'REPLACE')
    arm = bpy.data.armatures.new('human_rig'); rig = bpy.data.objects.new('human_rig', arm); bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode='EDIT')
    for n, p in P.items(): e = arm.edit_bones.new(n); e.head = p; e.tail = p + Vector((0, 0, .03))
    for n, q in pa.items():
        if q: arm.edit_bones[n].parent = arm.edit_bones[q]
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in objs:
        for m in list(o.modifiers): o.modifiers.remove(m)
        o.parent = rig; o.matrix_parent_inverse = Matrix.Identity(4); md = o.modifiers.new('rig', 'ARMATURE'); md.object = rig
    return rig


def tuck(body, *clothes):
    """衣服蓋住的皮膚往裡刪，手腳動的時候才不會穿出衣服"""
    trees = [BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in clothes]
    bm = bmesh.new(); bm.from_mesh(body.data); bm.normal_update(); bm.verts.ensure_lookup_table(); hid = {v.index for v in bm.verts if any(t.ray_cast(v.co - v.normal * .003, v.normal, .10)[0] for t in trees)}; cover = set(hid)
    for _ in range(2): hid = {i for i in hid if all(e.other_vert(bm.verts[i]).index in hid for e in bm.verts[i].link_edges)}
    for i in cover - hid:
        v = bm.verts[i]
        if all(e.other_vert(v).index in cover for e in v.link_edges): v.co -= v.normal * .004
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in hid], context='VERTS'); bm.to_mesh(body.data); bm.free(); say('蓋住的皮膚刪掉', len(hid))


def split_off(o, mats, name):
    """把某些材質的面分成另一個物件"""
    bpy.ops.object.select_all(action='DESELECT'); bpy.context.view_layer.objects.active = o; o.select_set(True); ids = {o.data.materials.find(m.name) for m in mats}
    for v in o.data.vertices: v.select = False
    for e in o.data.edges: e.select = False
    for p in o.data.polygons: p.select = p.material_index in ids
    before = set(bpy.data.objects); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.separate(type='SELECTED'); bpy.ops.object.mode_set(mode='OBJECT'); n = (set(bpy.data.objects) - before).pop(); n.name = n.data.name = name; return n


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True); src = os.path.join(ROOT, 'data/anime', W['file'] + '.vrm'); tmp = os.path.join(TEMP, f'{WHO}-{PIECE or ""}-{LOD}.glb')
    open(tmp, 'wb').write(open(src, 'rb').read()); bpy.ops.import_scene.gltf(filepath=tmp); os.remove(tmp)
    old = next(o for o in bpy.data.objects if o.type == 'ARMATURE'); body, face, hair = [next(o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith(n)) for n in ('Body', 'Face', 'Hair')]; objs = [body, face, hair]
    low, top = (f(p.z for p in [o.matrix_world @ v.co for o in objs for v in o.data.vertices]) for f in (min, max))      # 身高照原本的頭髮算，換髮型不會變
    folder = os.path.join(ROOT, 'data/anime')
    if W.get('face'): locks.swap_face(face, old, folder, W['face'], TEMP); src = os.path.join(folder, W['face'] + '.vrm')
    extra_hair = locks.pick(hair, W, folder, TEMP, old) if W.get('hair') else locks.gather(hair, face, W, folder, TEMP) if W.get('style') else None
    # 表情：只留閉眼（眨眼用），微笑直接烘進臉
    raw = open(src, 'rb').read(); names = next(q['extras']['targetNames'] for m in json.loads(raw[20:20 + int.from_bytes(raw[12:16], 'little')])['meshes'] for q in m['primitives'] if q.get('targets'))
    ks = face.data.shape_keys.key_blocks; find = lambda s: ks[1 + next(i for i, n in enumerate(names) if n.endswith(s))]; base = np.array([v.co for v in ks[0].data]); smile = base.copy()
    for n, w in W.get('smile', {'Fcl_MTH_Fun': .45}).items(): smile += (np.array([v.co for v in find(n).data]) - base) * w
    shut = np.array([v.co for v in find('Fcl_EYE_Close').data]) - base; bpy.context.view_layer.objects.active = face; face.shape_key_clear(); face.data.vertices.foreach_set('co', smile.ravel())
    # 轉成面向 -y、腳底在 0、指定的身高
    if not PIECE: pts = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]; low, top = min(p.z for p in pts), max(p.z for p in pts)
    k = W['tall'] / (top - low); MX = Matrix.Scale(k, 4) @ Matrix.Rotation(math.pi, 4, 'Z') @ Matrix.Translation((0, 0, -low)); say('原本身高', round(top - low, 3))
    turn = (MX @ face.matrix_world).to_3x3(); shut = np.array([turn @ Vector(d) for d in shut])
    for o in objs: m = MX @ o.matrix_world; o.parent = None; o.matrix_world = Matrix.Identity(4); o.data.transform(m)
    old.matrix_world = MX @ old.matrix_world; f = W.get('legs', 1); hip = (old.matrix_world @ old.data.bones['J_Bip_L_UpperLeg'].head_local).z; g = W['tall'] / (W['tall'] - hip * (1 - f))
    fit = lambda p: Vector((p.x * g, p.y * g, (p.z * f if p.z < hip else p.z - hip * (1 - f)) * g))
    for o in objs:
        for v in o.data.vertices: v.co = fit(v.co)
    rig = rebuild(old, objs, fit)
    for o in list(bpy.data.objects):
        if o not in (*objs, rig): bpy.data.objects.remove(o)
    face.shape_key_add(name='basis'); s = face.shape_key_add(name='blink'); s.data.foreach_set('co', (np.array([v.co for v in face.data.vertices]) + shut).ravel()); s.value = 0
    # 臉：眼白、虹膜、嘴一張；眼線、睫毛、眉毛、反光一張（半透明）
    f = {m.name: m for m in face.data.materials}; pick = lambda *k: [m for q in k for n, m in f.items() if q in n]
    extra = pick('EyeExtra'); gone = {face.data.materials.find(m.name) for m in extra}; atlas(face, 'eye', pick('EyeWhite', 'EyeIris', 'FaceMouth'), SIZE // 2, 'mask'); atlas(face, 'lash', pick('Eyeline', 'Eyelash', 'FaceBrow', 'EyeHighlight'), SIZE // 2, 'blend')
    fs = pick('Face_00_SKIN')[0]; face.data.materials.append(material('skin_head', save(picture(fs) if PIECE else picture(fs).convert('RGB'), 'face', SIZE // 2), 'blend' if PIECE else None)); i, j = face.data.materials.find(fs.name), len(face.data.materials) - 1
    for p in face.data.polygons: p.material_index = j if p.material_index == i else p.material_index
    bm = bmesh.new(); bm.from_mesh(face.data); bmesh.ops.delete(bm, geom=[q for q in bm.faces if q.material_index in gone], context='FACES'); bm.to_mesh(face.data); bm.free()
    used = [hair.data.materials[i] for i in sorted({p.material_index for p in hair.data.polygons})]; trim = [m for m in used if PIECE and locks.deco(m.name)]
    atlas(hair, 'hair', [m for m in used if m not in trim], SIZE, 'mask')
    if trim: atlas(hair, 'deco', trim, SIZE // 4, 'mask')
    # 身體與衣服（貼圖接縫的點是分開的，先焊起來，剪裁和抹平才連續）
    bm = bmesh.new(); bm.from_mesh(body.data); bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=.00012); bm.to_mesh(body.data); bm.free()
    if body.data.has_custom_normals: bpy.context.view_layer.objects.active = body; bpy.ops.mesh.customdata_custom_splitnormals_clear()
    b = {('skin' if 'SKIN' in m.name else 'shoe' if 'Shoes' in m.name else m.name): m for m in body.data.materials}; own = [m for n, m in b.items() if n not in ('skin', 'shoe')]; skin_im = picture(b['skin']) if PIECE else picture(b['skin']).convert('RGB')
    shoes = split_off(body, [b['shoe']], 'human_shoes'); cloth = split_off(body, own, 'human_outfit'); body.data.materials.clear(); sh = np.asarray(picture(b['shoe']), np.float32) / 255
    if 'shoes' in W: l_ = sh[..., :3].mean(2, keepdims=True); sh = np.dstack([np.clip(.62 + l_ * np.array(W['shoes']) * .32, 0, .95), sh[..., 3]])      # 深色皮鞋改成白色
    shoes.data.materials.clear(); shoes.data.materials.append(material('shoe', save(bleed(Image.fromarray((sh * 255).astype(np.uint8))), 'shoe', SIZE // 4), 'mask')); shoes.data.polygons.foreach_set('material_index', [0] * len(shoes.data.polygons))
    if W.get('outfit'):
        bpy.data.objects.remove(cloth); bpy.context.view_layer.objects.active = body
        full = body.copy(); full.data = body.data.copy(); bpy.context.scene.collection.objects.link(full); bpy.context.view_layer.objects.active = full; md = full.modifiers.new('sub', 'SUBSURF'); md.levels = 2 if LOD == 0 else 1; bpy.ops.object.modifier_move_to_index(modifier='sub', index=0); bpy.ops.object.modifier_apply(modifier='sub')
        def dress(o, name, rgb, bump, rough):
            sh_ = np.clip(1 + fblur((bump - fblur(bump.astype(np.float32), 24)).astype(np.float32), 2) * (2 if name == 'jeans' else 4), .78, 1.10)[..., None]      # 皺摺直接畫成深淺，不靠光影
            if rgb.shape[-1] == 4: rgb[..., 3:] = np.clip(rgb[..., 3:] * sh_, .3, 1); sh_ = 1
            o.data.materials.clear(); o.data.materials.append(material(name, save(np.clip(rgb * sh_, 0, 1), name, SIZE if name in ('jeans', 'suit') else SIZE // 2), 'blend' if rgb.shape[-1] == 4 else None)); say('衣服', name)
        marks = O.Marks(rig, full); H = SimpleNamespace(fblur=fblur); cloth = O.MAKE[W['outfit']](marks, full, rig, H, 2048, dress, shoes, **({'look': W['suit']} if 'suit' in W else {}))
        if W['outfit'] == 'pilot' and not PIECE:      # 手套直接畫在手上
            glove = np.array(W['suit']['side'], np.float32); uv = full.data.uv_layers.active.data; hs = [p for p in full.data.polygons if abs(p.center.x) > marks.elbow[0]]; P, hit = O.bake(full, hs, {i: tuple(uv[i].uv) for p in hs for i in p.loop_indices}, 1024, []); a = np.asarray(skin_im.resize((2048, 2048)), np.float32) / 255; _, on = O.gloves(marks, P, hit, np.zeros((1024, 1024, 3), np.float32)); on = np.asarray(Image.fromarray(on.astype(np.float32)).resize((2048, 2048), Image.BILINEAR))[..., None]; lum = a.mean(2, keepdims=True); skin_im = Image.fromarray((np.clip(a * (1 - on) + glove * np.clip(lum / .9, .6, 1.05) * on, 0, 1) * 255).astype(np.uint8))
        bpy.data.objects.remove(full); cover = [cloth, shoes]
    elif PIECE == 'fit-base':      # 只有皮膚與鞋子：衣服在遊戲裡由這個網格長出來（src/driver/wardrobe）
        bpy.data.objects.remove(cloth); cloth = None
    else: atlas(cloth, 'cloth', own, SIZE, 'mask'); cover = [cloth, shoes]
    body.data.materials.append(material('skin', save(skin_im, 'skin', SIZE), 'blend' if PIECE else None)); body.data.polygons.foreach_set('material_index', [0] * len(body.data.polygons))
    if W.get('outfit'): tuck(body, *cover)
    if extra_hair: locks.style(hair, extra_hair, rig, [cloth, body], say)
    if PIECE: say('膚色', np.round(np.median(np.asarray(skin_im if kind == 'fit' else picture(fs), np.float32)[..., :3].reshape(-1, 3), 0) / 255, 3))
    for o, n in ((body, 'body'), (face, 'face'), (hair, 'hair')): o.name = o.data.name = 'human_' + n
    for o in [q for q in (body, face, hair, cloth, shoes) if q]:
        used = sorted({p.material_index for p in o.data.polygons}); mats = [o.data.materials[i] for i in used]; idx = [used.index(p.material_index) for p in o.data.polygons]; o.data.materials.clear()
        for m in mats: o.data.materials.append(m)
        o.data.polygons.foreach_set('material_index', idx); o.data.polygons.foreach_set('use_smooth', [True] * len(o.data.polygons))
    say('面數', {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in (body, face, hair, cloth, shoes) if o})


build()
if PIECE:      # 只留這個零件
    for n in ('body', 'outfit', 'shoes') if kind != 'fit' else ():
        bpy.data.objects.remove(bpy.data.objects['human_' + n])
    for n in {'face': ('hair',), 'hair': ('face',), 'fit': ('face', 'hair')}[kind]: bpy.data.objects.remove(bpy.data.objects['human_' + n])
bpy.ops.export_scene.gltf(filepath=os.path.abspath(opt('--out')), export_format='GLB', export_yup=True, export_apply=False, export_skins=True, export_influence_nb=4, export_animations=False, export_image_format='WEBP', export_image_quality=90, export_tangents=False, export_cameras=False, export_lights=False, export_attributes=False, export_def_bones=False, export_morph=True, export_morph_normal=False); say('匯出')
