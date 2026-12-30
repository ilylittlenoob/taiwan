"""
把整台車（或一個人、一台機車）烤成一個網格：看不到的面拿掉、材質寫進每個頂點、縫隙與車底的陰影也寫進頂點。
輸出是每個三角形三個角的原始資料，減面與打包在 tools/build-traffic.mjs。
"""
import json, math
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SKIP = {'lamp_glass'}
LAMP = {'drl_white': 1, 'drl_cyan': 1, 'headlight_lens': 1, 'tail_light': 2, 'indicator': 3, 'led_sign': 4}


def shading(o, mat):
    n = mat.name.split('.')[0] if mat else 'none'
    p = mat.node_tree.nodes.get('Principled BSDF') if mat and mat.node_tree else None
    col = list(p.inputs['Base Color'].default_value[:3]) if p else [.5] * 3
    rough = p.inputs['Roughness'].default_value if p else .6; metal = p.inputs['Metallic'].default_value if p else 0
    paint = n.startswith('paint_'); lamp = LAMP.get(n, 0)
    if o.name.startswith('taxi_sign'): lamp = 5
    if paint: col = [1, 1, 1]; rough = .26; metal = .12
    if n == 'glass': col = [.016, .019, .022]; rough = .06; metal = 0
    if n == 'carbon': col = [.02, .02, .021]
    return col, paint, rough, metal, lamp


def rays(n):
    """半球上平均分布的方向（法線是 +Z）"""
    g = math.pi * (3 - math.sqrt(5)); return [(math.cos(i * g) * math.sqrt((i + .5) / n), math.sin(i * g) * math.sqrt((i + .5) / n), math.sqrt(1 - (i + .5) / n)) for i in range(n)]


def export(path, n=20, meta=None, objs=None, reach=1.2):
    dg = bpy.context.evaluated_depsgraph_get()
    P, N, C, M = [], [], [], []
    for o in objs or bpy.context.scene.objects:
        if o.type != 'MESH' or o.hide_render: continue
        e = o.evaluated_get(dg); me = e.to_mesh(); me.calc_loop_triangles()
        if not me.loop_triangles: e.to_mesh_clear(); continue
        W = np.array(o.matrix_world); R = np.linalg.inv(W[:3, :3]).T; flip = np.linalg.det(W[:3, :3]) < 0
        co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3) @ W[:3, :3].T + W[:3, 3]
        li = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('loops', li)
        vi = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('vertices', vi)
        mi = np.empty(len(me.loop_triangles), np.int32); me.loop_triangles.foreach_get('material_index', mi)
        no = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get('vector', no); no = no.reshape(-1, 3) @ R.T
        no /= np.maximum(1e-9, np.linalg.norm(no, axis=1, keepdims=True))
        p, q = co[vi].reshape(-1, 3, 3), no[li].reshape(-1, 3, 3)
        if flip: p, q = p[:, ::-1], q[:, ::-1]
        mats = [s.material for s in o.material_slots] or [None]; keep = np.ones(len(p), bool); c = np.zeros((len(p), 4)); m = np.zeros((len(p), 3))
        for k, mt in enumerate(mats):
            on = mi == k
            if mt and mt.name.split('.')[0] in SKIP: keep &= ~on; continue
            col, paint, rough, metal, lamp = shading(o, mt); c[on] = [*col, 1 if paint else 0]; m[on] = [rough, metal, lamp]
        P.append(p[keep]); N.append(q[keep]); C.append(c[keep]); M.append(m[keep]); e.to_mesh_clear()
    P, N, C, M = (np.concatenate(a) for a in (P, N, C, M))
    fn = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]); area = np.linalg.norm(fn, axis=1); ok = area > 1e-9; P, N, C, M, fn, area = P[ok], N[ok], C[ok], M[ok], fn[ok], area[ok]; fn /= area[:, None]
    tree = BVHTree.FromPolygons(P.reshape(-1, 3).tolist(), np.arange(len(P) * 3).reshape(-1, 3).tolist())
    dirs = rays(n); see = np.zeros(len(P)); hid = np.zeros(len(P), bool); cast = tree.ray_cast

    def look(at, nz, tx, ty):
        s = 0; far = 0
        for a, b, d in dirs:
            v = tx * a + ty * b + nz * d; hit = cast(at, v)[3]
            if hit is None: far += 1; s += .45 if v.z < -.15 else 1
            elif hit > reach: s += .7
        return -1 if not far and s < .8 else s / n
    # 大片的三角形三個角各看一次：只看中心的話，中心剛好被飾條擋住就整片消失
    corner = np.array([[.8, .1, .1], [.1, .8, .1], [.1, .1, .8]])
    # 整片的鈑金（三個角都躲在車窗、保險桿後面也要看得出中間露出來）：均勻取 21 點
    grid = np.array([[(a + 1 / 3) / 6, (b + 1 / 3) / 6, 1 - (a + b + 2 / 3) / 6] for a in range(6) for b in range(6 - a)])
    for i in range(len(P)):
        nz = Vector(fn[i]); tx = nz.orthogonal().normalized(); ty = nz.cross(tx)
        spots = grid @ P[i] if area[i] > .06 else corner @ P[i] if area[i] > .0008 else P[i].mean(0, keepdims=True)
        v = [look(Vector(q) + nz * .0008, nz, tx, ty) for q in spots]; hid[i] = max(v) < 0; v = [x for x in v if x > 0]
        see[i] = sum(v) / len(v) if v else 0      # 一片三角形取平均，不然大片的面會有污漬
    print('看不到', int(hid.sum()), '/', len(P), flush=True); see = np.repeat(see[:, None], 3, 1)
    keep = ~hid; P, N, C, M, see, fn, area = P[keep], N[keep], C[keep], M[keep], see[keep], fn[keep], area[keep]
    # 同一個平面、同一種材質的面用同一個陰影（依面積平均）：平板切成細長三角形，各算各的會變成一條一條的
    flat = np.concatenate([fn * 40, (P[:, 0] * fn).sum(1, keepdims=True) * 150, C * 20, M * 20], 1); _, g = np.unique(np.round(flat).astype(np.int64), axis=0, return_inverse=True); g = g.ravel()
    size = np.bincount(g, area); mean = (np.bincount(g, area * see[:, 0]) / size)[g]; big = size[g] > .06; see[big] = mean[big, None]
    glass = (M[:, 0] < .07) & (C[:, :3].max(1) < .03); see[glass] = np.maximum(see[glass], .9)      # 玻璃只有反光，不受遮蔽
    # 陰影：同一個位置、法線相近的角取平均，面與面之間才平滑
    key = np.round(np.concatenate([P.reshape(-1, 3) * 500, N.reshape(-1, 3) * 3], 1)).astype(np.int64); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel(); w = see.ravel()
    ao = (np.bincount(inv, w) / np.bincount(inv))[inv]
    out = np.concatenate([P.reshape(-1, 3)[:, [0, 2, 1]] * [1, 1, -1], N.reshape(-1, 3)[:, [0, 2, 1]] * [1, 1, -1], np.repeat(C, 3, 0), np.repeat(M, 3, 0), ao[:, None]], 1).astype(np.float32)
    out.tofile(path); json.dump(meta or {}, open(path + '.json', 'w'))
