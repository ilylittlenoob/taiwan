"""
換髮型。短髮：齊瀏海接上另一個範例模型的鮑伯頭。長直髮：AvatarSample_B 後面的長髮束 → 重新排成貼著背垂下來，兩側各一束落在胸前。
坐在座椅上才不會往後飄出去；權重依高度分給頭、頸、脊椎，轉頭時髮尾留在身上。
"""
import os
import numpy as np
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((np.asarray(x, float) - a) / (b - a), 0, 1))
# AvatarSample_B 的髮束編號（glTF 的 primitive）：長髮；左右紮起來的兩束、髮圈、星星與髮夾
LONG = (29, 30, 31, 32, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76)
BACK_A = (*range(10, 19), *range(23, 32), 37, 38, 39, 40, 42, 43, 44)      # AvatarSample_A 後面的短髮
BOB_A = (*BACK_A, 8, 9, 21, 22)      # 接到 B 後面的短髮
ORNAMENT = ('HAIR_03', 'HAIR_04', 'HAIR_06')
TAILS = (27, 28, 38, 39, 40, 41, 42, 43)


def even(im):
    """短髮的髮尾原本淡得很快，接上長髮會變成兩截顏色：下半部拉回接近髮中的顏色"""
    a = np.asarray(im, np.float32).copy(); h = a.shape[0]; mid = np.median(a[int(h * .36):int(h * .42), :, :3], axis=(0, 1)); t = np.linspace(0, 1, h)[:, None, None]
    row = np.median(a[..., :3], axis=1, keepdims=True); w = ss(.30, .55, t); a[..., :3] = np.clip(a[..., :3] - (row - mid) * w * .85, 0, 255); from PIL import Image; return Image.fromarray(a.astype(np.uint8))


def blue(im, scalp=False):
    """染成深藍色，亮的地方偏天藍；scalp＝臉與身體的貼圖，只染畫在頭皮上的頭髮"""
    from PIL import Image
    a = np.asarray(im, np.float32).copy() / 255; c = a[..., :3]; l = c.mean(2); t = np.clip((l - .08) / .62, 0, 1); ramp = np.array([[.030, .070, .200], [.075, .210, .520], [.200, .480, .820], [.720, .900, 1.0]]); at = (0, .32, .62, 1)
    new = np.stack([np.interp(t, at, ramp[:, k]) for k in range(3)], 2)
    if scalp: w = (ss(.02, .06, c[..., 2] - c[..., 0]) * (l < .5))[..., None]; new = c + (np.array([.055, .150, .380]) - c) * w
    a[..., :3] = new; return Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))


def parts(path):
    """每個 primitive 的面數"""
    import json
    raw = open(path, 'rb').read(); j = json.loads(raw[20:20 + int.from_bytes(raw[12:16], 'little')]); m = next(m for m in j['meshes'] if m['name'].startswith('Hair')); return [j['accessors'][p['indices']]['count'] // 3 for p in m['primitives']]


def label(o, path):
    """記下每個面屬於哪一束（匯入時依 primitive 的順序排列）"""
    n = parts(path); assert sum(n) == len(o.data.polygons), (sum(n), len(o.data.polygons)); at = o.data.attributes.new('lock', 'INT', 'FACE'); at.data.foreach_set('value', np.repeat(np.arange(len(n)), n))


def drop(o, bad):
    import bmesh
    bm = bmesh.new(); bm.from_mesh(o.data); k = bm.faces.layers.int['lock']; bmesh.ops.delete(bm, geom=[f for f in bm.faces if bad(f[k], o.data.materials[f.material_index].name)], context='FACES'); bm.to_mesh(o.data); bm.free()


def pick(hair, W, folder, temp, old):
    """
    留下要用的髮束，後面換成另一個範例模型的頭髮：long＝A 的瀏海接 B 的長髮，bob＝B 的齊瀏海接 A 的短髮。
    回傳要重新排列的長髮束編號（借來的加 1000）
    """
    long_ = W['hair'] == 'long'; label(hair, os.path.join(folder, W['file'] + '.vrm')); use, name = (LONG, 'AvatarSample_B') if long_ else (BOB_A, 'AvatarSample_A')
    drop(hair, (lambda k, m: k in BACK_A) if long_ else (lambda k, m: k in TAILS or k in LONG or any(q in m for q in ORNAMENT)))
    src = os.path.join(folder, name + '.vrm'); tmp = os.path.join(temp, f'hair-{os.getpid()}.glb'); open(tmp, 'wb').write(open(src, 'rb').read()); before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=tmp); os.remove(tmp)
    new = [o for o in bpy.data.objects if o not in before]; b = next(o for o in new if o.type == 'MESH' and o.name.startswith('Hair')); arm = next(o for o in new if o.type == 'ARMATURE'); label(b, src); drop(b, lambda k, m: k not in use)
    head = lambda a: a.matrix_world @ a.data.bones['J_Bip_C_Head'].head_local; mw = Matrix.Translation(head(old) - head(arm)) @ b.matrix_world; b.parent = None; b.data.transform(hair.matrix_world.inverted() @ mw); b.matrix_world = hair.matrix_world.copy()
    for q in b.data.attributes['lock'].data: q.value += 1000
    if long_: mat = next(m for m in hair.data.materials if 'HAIR_03' in m.name); b.data.materials.clear(); b.data.materials.append(mat); b.data.polygons.foreach_set('material_index', [0] * len(b.data.polygons))
    for m in list(b.modifiers): b.modifiers.remove(m)
    bpy.ops.object.select_all(action='DESELECT'); hair.select_set(True); b.select_set(True); bpy.context.view_layer.objects.active = hair; bpy.ops.object.join()
    for o in new:
        if o != b: bpy.data.objects.remove(o)
    return tuple(k + 1000 for k in LONG) if long_ else ()


def style(hair, ids, rig, solids, say):
    me = hair.data; B = rig.data.bones; z_ = lambda n: B[n].head_local.z; chin, shoulder = z_('head') - .010, z_('upperarm01.L'); waist = z_('spine05') + .08; pit = shoulder - .07
    trees = [BVHTree.FromPolygons([v.co for v in o.data.vertices], [tuple(p.vertices) for p in o.data.polygons]) for o in solids]
    def skin(x, z, back):
        """這個位置最外面的衣服或皮膚"""
        s = 1 if back else -1; hit = [h[0].y for h in (t.ray_cast(Vector((x, s, z)), Vector((0, -s, 0))) for t in trees) if h[0]]; return (max(hit) if back else min(hit)) if hit else None
    k = np.zeros(len(me.polygons), int); me.attributes['lock'].data.foreach_get('value', k); co = np.array([v.co for v in me.vertices]); own = {}
    for p in me.polygons:
        if k[p.index] in ids: own.setdefault(int(k[p.index]), set()).update(p.vertices)
    order = {s: sorted((q for q in own if (co[list(own[q])][:, 0].mean() > 0) == (s > 0)), key=lambda q: abs(co[list(own[q])][:, 0].mean())) for s in (1, -1)}; long_ = set()
    for s, qs in order.items():
        for i, q in enumerate(qs):
            ix = np.array(sorted(own[q])); long_ |= own[q]; c = co[ix].copy(); front = i >= len(qs) - 2; j = i - (len(qs) - 2)
            top, low = c[:, 2].max(), c[:, 2].min(); n = 26; zs = np.linspace(low, top, n); r = (top - low) / n; mid = np.array([c[np.abs(c[:, 2] - z) < r * 1.6][:, :2].mean(0) if (np.abs(c[:, 2] - z) < r * 1.6).any() else (np.nan, np.nan) for z in zs])
            for a in (0, 1): g = ~np.isnan(mid[:, a]); mid[:, a] = np.interp(zs, zs[g], mid[g, a])
            end = (pit - .085 - .03 * j) if front else waist - .02 * (i % 2); L = (chin - end) / (chin - low); zn = np.where(zs < chin, chin - (chin - zs) * L, zs)
            tx = s * ((.066 + .022 * j) if front else .014 + .021 * i); ys = np.array([(lambda h: np.nan if h is None else h)(skin(tx, z, not front)) if z < chin else np.nan for z in zn]); g = ~np.isnan(ys); ys = np.interp(zn, zn[g], ys[g]) if g.any() else np.zeros(n)
            e = 1 if not front else -1; env = np.array([(ys * e)[max(0, a - 1):a + 2].max() * e for a in range(n)])      # 布料凹下去的地方不跟著凹
            if front: env = np.where(zn > shoulder + .01, np.minimum(env, B['neck01'].head_local.y - .02), env)
            for _ in range(5): env[1:-1] = (env[:-2] + 2 * env[1:-1] + env[2:]) / 4
            goal = np.stack([np.full(n, tx), env + e * (.016 + .004 * (i % 3))], 1); w = ss(chin + .015, shoulder + .015, zn)[:, None]; new = mid + (goal - mid) * w
            # 髮束的寬邊轉到和身體平行
            d = c[:, :2] - np.stack([np.interp(c[:, 2], zs, mid[:, a]) for a in (0, 1)], 1); lowr = c[:, 2] < chin; u = np.linalg.svd(d[lowr] - d[lowr].mean(0), full_matrices=False)[2][0]; an = np.arctan2(u[1], u[0]); an = (an + np.pi / 2) % np.pi - np.pi / 2
            W = np.interp(c[:, 2], zs, w[:, 0]); a = -an * W; dx, dy = d[:, 0] * np.cos(a) - d[:, 1] * np.sin(a), d[:, 0] * np.sin(a) + d[:, 1] * np.cos(a); half = max(1e-4, np.percentile(np.abs(dx[lowr]), 95)); fit = 1 + (min(1.3, (.029 if front else .034) / half) - 1) * W; dy *= 1 - .55 * W
            co[ix] = np.stack([np.interp(c[:, 2], zs, new[:, 0]) + dx * fit, np.interp(c[:, 2], zs, new[:, 1]) + dy * fit, np.interp(c[:, 2], zs, zn)], 1)
    me.vertices.foreach_set('co', co.ravel()); me.update()
    if me.has_custom_normals: bpy.context.view_layer.objects.active = hair; bpy.ops.mesh.customdata_custom_splitnormals_clear()
    # 權重：依高度分給頭、頸、脊椎
    chain = ['spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck03', 'head']; H = np.array([z_(n) for n in chain]); H[-1] = chin + .02; g = {n: hair.vertex_groups[n].index for n in chain}
    for i in range(len(co)):
        if i not in long_ and co[i, 2] > chin - .06: continue
        i = int(i); z = co[i, 2]; f = np.clip(np.interp(z, H, np.arange(len(H))), 0, len(H) - 1); a = int(min(f, len(H) - 2)); t = f - a
        for q in list(me.vertices[i].groups): hair.vertex_groups[q.group].remove([i])
        for n, w in ((chain[a], 1 - t), (chain[a + 1], t)):
            if w > .002: hair.vertex_groups[n].add([i], float(w), 'REPLACE')
    say('長髮', len(own), '束')


# ── 可以混搭的零件 ──
# 髮型：由哪個範例模型的哪幾束組成。BACK_A 是 A 後面的短髮
STYLES = {
    'short': (('AvatarSample_A', lambda k, m: True),),
    'long': (('AvatarSample_A', lambda k, m: k not in BACK_A), ('AvatarSample_B', lambda k, m: k in LONG)),
    'bob': (('AvatarSample_B', lambda k, m: not (k in TAILS or k in LONG or any(q in m for q in ORNAMENT))), ('AvatarSample_A', lambda k, m: k in BOB_A)),
    'tails': (('AvatarSample_B', lambda k, m: k not in LONG), ('AvatarSample_A', lambda k, m: k in BOB_A)),
    'crop': (('AvatarSample_C', lambda k, m: True),),
}
deco = lambda name: any(q in name for q in ORNAMENT) and 'B-' in name


def grey(im):
    """頭髮只留深淺（中間值 0.5），顏色在遊戲裡乘上去；髮尾太淡的漸層拉平"""
    from PIL import Image
    a = np.asarray(even(im), np.float32).copy() / 255; l = a[..., :3] @ np.array([.3, .59, .11], np.float32); on = a[..., 3] > .5; m = np.median(l[on]) if on.any() else .5
    a[..., :3] = np.clip(.5 * np.clip(l / max(m, .02), .25, 2) ** .75, .12, .95)[..., None]; return Image.fromarray((a * 255 + .5).astype(np.uint8))


def scalp(im, face):
    """皮膚貼圖的透明度記下畫在頭皮上的頭髮（1 是皮膚，0.4 是頭髮），遊戲裡換成髮色；順便把那裡塗成中間的深淺"""
    from PIL import Image, ImageFilter
    a = np.asarray(im.convert('RGB'), np.float32) / 255; l = a.mean(2); h, w = l.shape; y, x = np.mgrid[0:h, 0:w] / h
    r = np.abs(x - .5); on = (l < (.36 if face else .57)) & (((y < .56) & ((y < .36) | (r > .3)) | (y < .66) & (r > .38)) if face else ((y > .775) & (r < .22)) | ((y < .11) & (np.abs(r - .235) < .045))); on = np.asarray(Image.fromarray((on * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(w / 700)), np.float32) / 255
    return Image.fromarray((np.dstack([a, 1 - .6 * on]) * 255 + .5).astype(np.uint8))


def load(folder, name, temp):
    """另外匯入一個範例模型：回傳臉、頭髮，以及全部的物件（用完要刪）"""
    src = os.path.join(folder, name + '.vrm'); tmp = os.path.join(temp, f'part-{os.getpid()}.glb'); open(tmp, 'wb').write(open(src, 'rb').read()); before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=tmp); os.remove(tmp)
    new = [o for o in bpy.data.objects if o not in before]; return *(next(o for o in new if o.type == 'MESH' and o.name.startswith(n)) for n in ('Face', 'Hair')), new


def box(face):
    """臉的皮膚的範圍（世界座標），用來對齊兩個頭"""
    i = {face.data.materials.find(m.name) for m in face.data.materials if '_Face_00_SKIN' in m.name}; p = np.array([face.matrix_world @ face.data.vertices[v].co for q in face.data.polygons if q.material_index in i for v in q.vertices]); return p.min(0), p.max(0)


def onto(a, b):
    """把 a 的範圍對到 b 的矩陣"""
    s = (b[1] - b[0]) / (a[1] - a[0]); return Matrix.Translation(Vector((b[0] + b[1]) / 2)) @ Matrix.Diagonal((*s, 1)) @ Matrix.Translation(-Vector((a[0] + a[1]) / 2))


def swap_face(face, old, folder, name, temp):
    """換成另一個範例模型的臉（網格的編號相同）；脖子附近接回原本的位置"""
    f, _, new = load(folder, name, temp); M = face.matrix_world.inverted() @ onto(box(f), box(face)) @ f.matrix_world; ks, kf = face.data.shape_keys.key_blocks, f.data.shape_keys.key_blocks; n = len(face.data.vertices); assert n == len(f.data.vertices)
    a = np.array([v.co for v in ks[0].data]); b = np.array([M @ v.co for v in kf[0].data]); wz = np.array([(face.matrix_world @ Vector(p)).z for p in a]); i = {face.data.materials.find(m.name) for m in face.data.materials if '_Face_00_SKIN' in m.name}; lo = wz.min(); w = ss(lo + .012, lo + .060, wz)[:, None]
    base = a + (b - a) * w; R = np.array(M.to_3x3())
    for p, q in zip(ks, kf): p.data.foreach_set('co', (base + (np.array([v.co for v in q.data]) - np.array([v.co for v in kf[0].data])) @ R.T * w).ravel())
    face.data.vertices.foreach_set('co', base.ravel())
    src = {m.name.split('.')[0]: m for m in f.data.materials}
    for i, m in enumerate(face.data.materials): face.data.materials[i] = src[m.name.split('.')[0]]
    for o in new: bpy.data.objects.remove(o)


def gather(hair, face, W, folder, temp):
    """把髮型用到的髮束從各個範例模型收集過來，對齊到這顆頭"""
    import bmesh
    goal = box(face); got = []
    for name, keep in STYLES[W['style']]:
        f, h, new = load(folder, name, temp); label(h, os.path.join(folder, name + '.vrm')); M = onto(box(f), goal) @ h.matrix_world
        drop(h, lambda k, m: not keep(k, m)); h.parent = None; h.data.transform(hair.matrix_world.inverted() @ M); h.matrix_world = hair.matrix_world.copy();
        for m in h.data.materials: m.name = f'{name[-1]}-{m.name}'
        if W['style'] == 'long' and got: mat = next(m for m in got[0].data.materials if 'HAIR_03' in m.name); h.data.materials.clear(); h.data.materials.append(mat); h.data.polygons.foreach_set('material_index', [0] * len(h.data.polygons))      # 長髮和瀏海用同一張貼圖，顏色才一致
        for q in h.data.attributes['lock'].data: q.value += 1000 if name == 'AvatarSample_B' else 0
        for m in list(h.modifiers): h.modifiers.remove(m)
        for o in new:
            if o != h: bpy.data.objects.remove(o)
        got.append(h)
    bm = bmesh.new(); bm.to_mesh(hair.data); bm.free(); hair.data.materials.clear(); hair.data.attributes.new('lock', 'INT', 'FACE') if 'lock' not in hair.data.attributes else None
    bpy.ops.object.select_all(action='DESELECT'); hair.select_set(True)
    for h in got: h.select_set(True)
    bpy.context.view_layer.objects.active = hair; bpy.ops.object.join(); return tuple(k + 1000 for k in LONG) if W['style'] == 'long' else ()
