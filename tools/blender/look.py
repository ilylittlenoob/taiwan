"""渲染檢查圖：棚燈、相機角度"""
import math, bpy
from mathutils import Vector
from kit import G

VIEWS = {  # 相機位置、看向哪裡、焦距
    'front34': ((3.6, 1.25, 5.0), (0, 0.5, 0.35), 62), 'front': ((0, 0.75, 7.6), (0, 0.55, 0), 75), 'side': ((8.2, 0.9, 0), (0, 0.55, 0), 72),
    'rear34': ((3.7, 1.35, -5.1), (0, 0.55, -0.3), 62), 'rear': ((0, 0.9, -7.6), (0, 0.55, 0), 75), 'top': ((0.01, 9.5, 0), (0, 0, 0), 72),
    'low': ((-2.9, 0.38, 4.3), (0.1, 0.5, 0.6), 45), 'high': ((-3.6, 3.3, -4.2), (0, 0.4, -0.2), 60),
}


def studio(dark=False, strength=1.0):
    s = bpy.context.scene
    w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.012, 0.016, 0.022, 1) if dark else (0.05, 0.055, 0.06, 1)
    def area(at, to, size, power, color=(1, 1, 1)):
        l = bpy.data.lights.new('a', 'AREA'); l.shape = 'RECTANGLE'; l.size, l.size_y = size; l.energy = power * strength; l.color = color
        o = bpy.data.objects.new('a', l); o.visible_camera = o.visible_transmission = False; s.collection.objects.link(o); o.location = G(at)
        o.rotation_euler = (Vector(G(to)) - Vector(G(at))).to_track_quat('-Z', 'Y').to_euler(); return o
    k = 0.35 if dark else 1
    area((0, 4.5, 0), (0, 0, 0), (1.6, 7), 420 * k); area((5, 2.6, 1), (0, 0.5, 0), (0.6, 7), 260 * k); area((-5, 2.6, 1), (0, 0.5, 0), (0.6, 7), 260 * k)
    area((0, 2.6, 6.5), (0, 0.4, 0), (5, 0.5), 160 * k); area((0, 2.6, -6.5), (0, 0.4, 0), (5, 0.5), 160 * k)
    me = bpy.data.meshes.new('floor'); me.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
    f = bpy.data.objects.new('floor', me); s.collection.objects.link(f)
    m = bpy.data.materials.new('floor'); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.05, 0.055, 0.06, 1); b.inputs['Roughness'].default_value = 0.35; me.materials.append(m)


def shoot(path, at, to, lens=60, size=(1280, 720), samples=48, exposure=0):
    s = bpy.context.scene
    c = bpy.data.objects.get('cam') or bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    if c.name not in s.collection.objects: s.collection.objects.link(c)
    s.camera = c; c.data.lens = lens; c.data.clip_start = 0.01; c.location = G(at)
    c.rotation_euler = (Vector(G(to)) - Vector(G(at))).to_track_quat('-Z', 'Y').to_euler()
    s.render.engine = 'CYCLES'; s.cycles.samples = samples; s.cycles.use_denoising = True; s.cycles.max_bounces = 8; s.cycles.transparent_max_bounces = 64
    s.render.resolution_x, s.render.resolution_y = size
    s.view_settings.exposure = exposure
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)
