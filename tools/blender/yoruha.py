"""
夜刃 Yoruha：原創的超低楔形電動四驅跑車。
用法（兩種都可以）：
  blender -b -P tools/blender/yoruha.py -- [選項]
  python tools/blender/yoruha.py [選項]          （先 pip install bpy）
選項：
  --lod 0..3        精細度（0 = 玩家近看，3 = 手機）
  --out 檔案.glb    匯出
  --blend 檔案      另存 .blend，可以用 Blender 打開看
  --shots 資料夾 [--views a,b] [--draft] [--dark]   渲染檢查圖
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *
from yoruha_ext import *
import yoruha_parts as P, look
from mats import Mats


def box_uv(o):
    """有貼圖的材質：依面的方向投影，單位是公尺 ÷ 貼圖大小"""
    me = o.data
    tile = [s.get('tile', 0) if s else 0 for s in me.materials]
    if not any(tile) or me.uv_layers: return
    uv = me.uv_layers.new(name='UVMap').data
    for p in me.polygons:
        t = tile[p.material_index] or 1
        n = [abs(c) for c in p.normal]; a = n.index(max(n))
        i, j = [(1, 2), (0, 2), (0, 1)][a]
        for l in p.loop_indices:
            c = me.vertices[me.loops[l].vertex_index].co; uv[l].uv = (c[i] / t, c[j] / t)


def build():
    reset(); m = Mats()
    b = exterior(m)
    doors = {'L': [], 'R': []}
    loose = P.lamps(m, b) + P.openings(m, b) + P.aero(m, b)
    P.wing(m, b); P.mirrors(m, b, doors); P.wipers(m, b); P.calipers(m); P.wheels(m)
    say('外觀零件')
    if '--no-cabin' not in ARGV:
        import yoruha_cabin
        yoruha_cabin.build(m, b, doors); say('內裝')
    # 外觀零件依材質合併，減少繪製次數
    groups = {}
    for o in loose + b.wells: groups.setdefault(o.data.materials[0].name, []).append(o)
    for k, g in groups.items(): join('ext_' + k, g)
    # 剪刀門：軸心在前葉子板後方
    for k, s in (('L', 1), ('R', -1)):
        node = empty(f'door_{k}_hinge', (s * .86, .60, .74))
        groups = {}
        for o in doors[k]:
            kind = o.name.split('_')[0]
            groups.setdefault(('mirror_' if kind == 'mirror' else 'door_in_') + o.data.materials[0].name, []).append(o)
        for o in [b.parts[f'door_{k}'], b.parts[f'door_glass_{k}'], *(join(f'{n}_{k}', g) for n, g in groups.items())]:
            apply_transform(o); o.data.transform(Matrix.Translation(-node.location))
            o.parent = node
    for o in bpy.context.scene.objects:
        if o.type == 'MESH': box_uv(o)
    return m, b


def shots(folder, views, draft):
    os.makedirs(folder, exist_ok=True)
    dark = '--dark' in ARGV
    look.studio(dark)
    cabin = {'cabin': ((.36, .925, -.22), (.16, .66, .62), 15), 'cabin_wide': ((-.42, .93, -.42), (.12, .58, .5), 17), 'cabin_seat': ((-.10, .86, .33), (.10, .42, -.5), 18), 'cabin_detail': ((.10, .72, .02), (0, .56, .34), 24)}
    size, n = ((960, 540), 20) if draft else ((1920, 1080), 64)
    if '--open' in ARGV:
        for k in 'LR': bpy.data.objects[f'door_{k}_hinge'].rotation_euler = (math.radians(-58), 0, 0)
        bpy.data.objects['wing'].location.z += .13; bpy.data.objects['wing'].rotation_euler.x = math.radians(9)
    glass = bpy.data.materials['glass'].node_tree.nodes['Principled BSDF'].inputs['Alpha']
    for v in views:
        glass.default_value = .1 if v in cabin else .42
        at = cabin.get(v) or look.VIEWS[v]
        if v in cabin:
            l = bpy.data.objects.get('fill')
            if not l:
                d = bpy.data.lights.new('fill', 'POINT'); d.energy = .7; d.color = (.35, .85, 1); d.shadow_soft_size = .3; l = bpy.data.objects.new('fill', d); bpy.context.scene.collection.objects.link(l); l.location = G((0, .95, -.1))
        look.shoot(os.path.join(folder, v + '.png'), *at, size=size, samples=n, exposure=.9 if v in cabin else 0); say('渲染', v)


def export(path):
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(path), export_format='GLB', export_apply=True, export_yup=True, export_image_format='WEBP', export_image_quality=88, export_cameras=False, export_lights=False, export_attributes=False)
    say('匯出', path, os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    build(); say('三角形', tris())
    if '--stats' in ARGV:
        c = {}
        for o in bpy.context.scene.objects:
            if o.type == 'MESH': k = o.name.split('.')[0]; c[k] = c.get(k, 0) + tris([o])
        print(sorted(c.items(), key=lambda x: -x[1])[:28])
    if opt('--blend'): bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(opt('--blend')))
    if opt('--out'): export(opt('--out'))
    if opt('--shots'): shots(opt('--shots'), opt('--views', ','.join(look.VIEWS)).split(','), '--draft' in ARGV)
