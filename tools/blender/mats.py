"""材質：名稱對應遊戲裡的規則（buildCar.ts、glbCar.ts）；貼圖用 numpy 畫，內嵌在 .glb"""
import bpy, numpy as np

SIZE = 512
rng = np.random.default_rng(2087)


def _image(name, a, data=False):
    h, w = a.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=False, is_data=data)
    out = np.ones((h, w, 4), np.float32); out[..., :3] = a if a.ndim == 3 else a[..., None]
    im.pixels.foreach_set(out[::-1].ravel()); im.pack()
    return im


def _normal(h, k):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    n = np.dstack([-dx, dy, np.ones_like(h)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * .5 + .5


def _blur(a, r):
    f = np.fft.fft2(a); y = np.fft.fftfreq(a.shape[0])[:, None]; x = np.fft.fftfreq(a.shape[1])[None]
    return np.real(np.fft.ifft2(f * np.exp(-2 * (np.pi * r) ** 2 * (x * x + y * y))))


def leather():
    """皮革：可重複的 Voronoi 皺紋"""
    n = 900; p = rng.random((n, 2)) * SIZE
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]
    d1 = np.full((SIZE, SIZE), 1e9); d2 = d1.copy()
    for q in p:
        dx = np.abs(xx - q[0]); dx = np.minimum(dx, SIZE - dx); dy = np.abs(yy - q[1]); dy = np.minimum(dy, SIZE - dy)
        d = dx * dx + dy * dy
        m = d < d1; d2 = np.where(m, d1, np.minimum(d2, d)); d1 = np.where(m, d, d1)
    h = np.clip((np.sqrt(d2) - np.sqrt(d1)) / 5, 0, 1) ** .6 + _blur(rng.random((SIZE, SIZE)), 1.2) * .5
    return _normal(_blur(h, .8), 1.6)


def suede():
    return _normal(_blur(rng.random((SIZE, SIZE)), .8), 3.0)


def carbon():
    """2×2 斜紋碳纖維"""
    n = 16; c = SIZE // n
    col = np.zeros((SIZE, SIZE)); h = np.zeros((SIZE, SIZE))
    t = (np.arange(c) + .5) / c * 2 - 1
    bump = np.sqrt(1 - t * t * .8)
    fine = .85 + .15 * np.sin(np.arange(c) * 2 * np.pi / 4)
    for j in range(n):
        for i in range(n):
            warp = (i + j) % 4 < 2
            s = np.s_[j * c:(j + 1) * c, i * c:(i + 1) * c]
            col[s] = (.050 if warp else .022) * (fine[None, :] if warp else fine[:, None])
            h[s] = bump[None, :] if warp else bump[:, None]
    return col, _normal(h, 2.2)


def brushed():
    a = rng.random((SIZE, SIZE)); f = np.fft.fft(a, axis=1); x = np.fft.fftfreq(SIZE)
    a = np.real(np.fft.ifft(f * np.exp(-2 * (np.pi * 40 * x) ** 2), axis=1)); a = (a - a.mean()) / a.std()
    return _normal(a, .22), np.clip(.36 + a * .05, .1, .8)


def make(name, color=(.05, .05, .05), rough=.5, metal=0, coat=0, coat_rough=.05, emit=None, power=0, alpha=1, normal=None, nk=1, base=None, scale=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']; I = b.inputs
    I['Base Color'].default_value = (*color, 1); I['Roughness'].default_value = rough; I['Metallic'].default_value = metal
    I['Coat Weight'].default_value = coat; I['Coat Roughness'].default_value = coat_rough
    if emit: I['Emission Color'].default_value = (*emit, 1); I['Emission Strength'].default_value = power
    if alpha < 1: I['Alpha'].default_value = alpha; m.surface_render_method = 'BLENDED'
    m.use_backface_culling = alpha == 1
    m['tile'] = scale or 0
    def tex(im):
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = im; return t.outputs[0]
    if base is not None: nt.links.new(tex(base), I['Base Color'])
    if normal is not None:
        n = nt.nodes.new('ShaderNodeNormalMap'); n.inputs[0].default_value = nk
        nt.links.new(tex(normal), n.inputs[1]); nt.links.new(n.outputs[0], I['Normal'])
    return m


def plaid(colors):
    """格紋布：經緯交錯的斜紋；colors＝(底色, 寬條, 細條)"""
    a, b, c = (np.array(q, float) for q in colors); t = np.arange(SIZE) % 256
    band = np.where(((t > 40) & (t < 104))[:, None], b, a); band = np.where((((t > 150) & (t < 160)) | ((t > 176) & (t < 186)))[:, None], c, band)
    yy, xx = np.mgrid[0:SIZE, 0:SIZE]; w = ((xx + yy) // 4 % 2)[..., None]
    img = np.where(w == 0, band[None, :, :], band[:, None, :]) * (.86 + .14 * np.sin(xx * np.pi / 2) * np.sin(yy * np.pi / 2))[..., None]
    h = np.abs(np.sin(xx * np.pi / 4)) * np.abs(np.sin(yy * np.pi / 4))
    return img, _normal(h, 1.2)


def worn(color):
    """磨損皮革：受力處露出淺色的底，有細刮痕"""
    n = _blur(rng.random((SIZE, SIZE)), 22); n = (n - n.min()) / (n.max() - n.min()); f = _blur(rng.random((SIZE, SIZE)), 1.6); f = (f - f.min()) / (f.max() - f.min())
    k = np.clip((n * .7 + f * .5 - .60) * 3.4, 0, 1)
    for _ in range(70):
        x, y, a, l = rng.random() * SIZE, rng.random() * SIZE, rng.random() * np.pi, 20 + rng.random() * 70
        for t in np.linspace(0, l, int(l * 1.5)): k[int(y + np.sin(a) * t) % SIZE, int(x + np.cos(a) * t) % SIZE] = max(.55, k[int(y + np.sin(a) * t) % SIZE, int(x + np.cos(a) * t) % SIZE])
    c = np.array(color)[None, None]; return np.sqrt(np.clip(c * (1 - k[..., None]) + (c * 3.4 + .03) * k[..., None], 0, 1))


class Mats:
    def __init__(self, theme=None):
        T = theme or {}
        L = _image('leather_n', leather(), True); S = _image('suede_n', suede(), True)
        c, cn = carbon(); C = _image('carbon_c', np.sqrt(c) * .92); CN = _image('carbon_n', cn, True)
        bn, _ = brushed(); B = _image('brushed_n', bn, True)
        cy = T.get('neon', (.03, .72, 1))
        # 外觀
        self.paint = make('paint_upper', (.0058, .0062, .0074), .5, .15, .18, .4)
        self.accent = make('paint_lower', (.006, .006, .007), .16, .2, 1, .04)
        self.carbon = make('carbon', (.03, .03, .03), .34, .1, 1, .06, normal=CN, nk=.5, base=C, scale=.075)
        self.trim = make('trim', (.012, .012, .013), .62)
        self.liner = make('liner', (.009, .009, .010), .9)
        self.glass = make('glass', (.012, .018, .022), .02, 0, alpha=.42)
        self.lampglass = make('lamp_glass', (.02, .03, .035), .02, 0, alpha=.22)
        self.drl = make(T.get('drl', 'drl_cyan'), tuple(.4 * c for c in cy), .3, emit=cy, power=6)
        self.lens = make('headlight_lens', (.75, .82, .86), .08, .2, emit=(.86, .94, 1), power=.01)
        self.tail = make('tail_light', (.25, .004, .006), .25, emit=(1, .012, .02), power=1.2)
        self.reverse = make('reverse_light', (.6, .6, .6), .3, emit=(1, 1, 1), power=.01)
        self.amber = make('indicator', (.5, .14, .01), .3, emit=(1, .35, .02), power=.15)
        self.grille = make('grille', (.022, .023, .025), .42, .7)
        self.metal = make('brushed', (.42, .44, .46), .34, 1, normal=B, nk=.6, scale=.2)
        self.gun = make('gunmetal', (.075, .08, .088), .3, 1)
        self.dark = make('wheel_dark', (.014, .015, .017), .38, .8, .5, .1)
        self.rubber = make('tyre', (.011, .011, .012), .86)
        self.disc = make('brake_disc', (.16, .16, .17), .4, .7, emit=(1, .16, .02), power=.001)
        self.disc2 = make('brake_disc_rear', (.16, .16, .17), .4, .7, emit=(1, .16, .02), power=.001)
        self.caliper = make('caliper', (.01, .30, .42), .35, .3, .8, .05)
        # 內裝
        self.leather = make('leather', (.019, .020, .023), .55, normal=L, nk=.7, scale=.11)
        self.leather2 = make('leather_grey', (.085, .092, .10), .55, normal=L, nk=.7, scale=.11)
        self.suede = make('suede', (.014, .0145, .016), .96, normal=S, nk=.7, scale=.05)
        self.plastic = make('interior', (.016, .017, .019), .72, normal=S, nk=.25, scale=.03)
        self.stitch = make('stitch', (.02, .45, .62), .7)
        self.strap = make('strap', (.008, .035, .046), .8, normal=S, nk=.5, scale=.03)
        self.knob = make('knob', (.028, .03, .033), .38, .3)
        self.label = make('label', (.55, .85, .95), .5, emit=(.35, .85, 1), power=.9)
        self.warn = make('label_amber', (.8, .4, .05), .5, emit=(1, .42, .04), power=.9)
        self.ambient = make('ambient', tuple(.4 * c for c in T.get('ambient', cy)), .4, emit=T.get('ambient', cy), power=2.2)
        self.pano = make('pano_screen', (.004, .005, .006), .16, emit=(0, 0, 0), power=0)
        self.unit = make('unit_dark', (.004, .005, .006), .16)
        self.yokescreen = make('yoke_screen', (.004, .005, .006), .16)

        if not T: return
        # ── 其他車款的配色 ──
        def swap(k, new):   # 舊材質要拿掉，不然新的會被改名成 xxx.001，遊戲就認不得
            old = getattr(self, k, None); name = new.name.split('.')[0]; setattr(self, k, new)
            if old: bpy.data.materials.remove(old)
            new.name = name
        for k, kw in T.get('set', {}).items(): swap(k, make(**kw))
        self.gloss = self.accent; self.gloss.name = 'gloss_black'
        self.second = make('paint_lower', *T['second'])
        if 'plaid' in T:
            p, pn = plaid(T['plaid']); self.cloth = make('plaid', (.5, .5, .5), .92, normal=_image('plaid_n', pn, True), nk=.5, base=_image('plaid_c', p), scale=.22)
        if 'worn' in T: swap('leather', make('leather', T['worn'], .6, normal=L, nk=.8, base=_image('worn_c', worn(T['worn'])), scale=.34))
