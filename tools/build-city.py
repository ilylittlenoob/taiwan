"""
產生城市關卡資料 public/levels/<城市>/。用法：python3 tools/build-city.py [城市，預設 hsinchu；設定在 src/city/cities.json] [預覽圖.png]

來源：data/overture/<城市>/（Overture Maps，由 OpenStreetMap 整理；tools/fetch-overture.py 下載）、
data/<城市>-dtm.bin.gz（內政部 20 m DTM 與 DSM，tools/crop-dtm.mjs 裁出）、data/srtm/（SRTM 30 m，只有新竹用，補 DTM 沒有的遠處與海面）、data/osm/highway-points.json（交流道名稱）、public/levels/highway/（國道關卡，算交接里程）。
需要 pip install pyarrow shapely pyproj numpy pillow

輸出（座標公尺，x 向東、z 向南；高度是相對 base 的公分）：
- city.json   範圍、交流道、公開版起點、地名
- data/overture/<城市>/city-roads.json  整理前的路網；接著要跑 node tools/bake-city.mjs 解出高低關係，才會產生 roads.json
- heights.bin 20 m 地形、far.bin 200 m 遠景（uint16）
- skyline.bin 高樓的方塊（還沒載入的格子用）
- t/x_z.json  500 m 一格：4 m 的土地使用格子（RLE）與建築物輪廓、樓層、種類

這裡不處理、也不記錄任何人的住址：家的位置只在遊戲執行時由本機的 config/home.local.json 讀取。
"""
import base64, gzip, heapq, json, math, os, random, re, shutil, sys, time
import numpy as np
import pyarrow.parquet as pq
import shapely
import shapely.ops
from shapely import wkb, STRtree
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union
from PIL import Image, ImageDraw
from pyproj import Transformer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CITY = sys.argv[1] if len(sys.argv) > 1 else 'hsinchu'
REGION = CITY.startswith('region-')   # 玩家下載的區域（tools/fetch-region.mjs）：設定、來源、輸出都在 data/regions/<代號>/
LOCAL = os.path.join(ROOT, 'data/regions', CITY)
CFG = json.load(open(f'{LOCAL}/setup.json')) if REGION else json.load(open(f'{ROOT}/src/city/cities.json'))[CITY]
SRC = f'{LOCAL}/source' if REGION else os.path.join(ROOT, 'data/overture', CITY)
OUT = f'{LOCAL}/level' if REGION else os.path.join(ROOT, 'public/levels', CITY)
RAW = f'{SRC}/city-roads.json'   # 整理前的路網，tools/bake-city.mjs 讀它
TILE, CLS, CELL = 500, 4, 20
tm2 = Transformer.from_crs('EPSG:4326', '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs', always_xy=True)
ORIGIN = tuple(map(float, CFG['origin']))  # TWD97 TM2：這個點是關卡的 (0, 0)
X0, Z0, X1, Z1 = CFG['bounds']
t0 = time.time()
log = lambda *a: print(f'[{time.time() - t0:5.1f}s]', *a, flush=True)
rows = lambda n: pq.read_table(f'{SRC}/{n}.parquet').to_pylist()

def project(g):
    """經緯度 → 關卡座標"""
    return shapely.transform(g, lambda c: np.column_stack([np.subtract(tm2.transform(c[:, 0], c[:, 1])[0], ORIGIN[0]), np.subtract(ORIGIN[1], tm2.transform(c[:, 0], c[:, 1])[1])]))
geom = lambda r: project(wkb.loads(r['geometry']))
name = lambda r: ((r.get('names') or {}).get('primary')) or ''

# ── 地形 ─────────────────────────────────────
def srtm(lat, lon):
    n = f'N{lat}E{lon}'
    return np.frombuffer(gzip.open(f'{ROOT}/data/srtm/{n}.hgt.gz').read(), '>i2').reshape(3601, 3601).astype(np.float32)
dem = np.concatenate([srtm(24, 120)[:, :-1], srtm(24, 121)], axis=1) if CITY in ('hsinchu', 'neon') else None
inv = Transformer.from_crs(tm2.target_crs, 'EPSG:4326', always_xy=True)
def sample_dem(x, z):
    if dem is None: return np.zeros(np.shape(x))   # DTM 涵蓋全島，缺的只有海面
    lon, lat = inv.transform(x + ORIGIN[0], ORIGIN[1] - z)
    u, v = np.clip((lon - 120) * 3600, 0, 7199), np.clip((25 - lat) * 3600, 0, 3599)
    i, j = u.astype(int), v.astype(int)
    a, b = u - i, v - j
    g = lambda jj, ii: np.maximum(dem[jj, ii], 0)
    return (g(j, i) * (1 - a) + g(j, i + 1) * a) * (1 - b) + (g(j + 1, i) * (1 - a) + g(j + 1, i + 1) * a) * b
def blur(h, sigma):
    r = int(math.ceil(sigma * 3))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    for ax in (0, 1):
        p = np.pad(h, [(r, r) if a == ax else (0, 0) for a in (0, 1)], mode='edge')
        h = np.apply_along_axis(lambda m: np.convolve(m, k, 'valid'), ax, p)
    return h
def load_dtm():
    raw = gzip.open(f'{LOCAL}/dtm.bin.gz' if REGION else f'{ROOT}/data/{CITY}-dtm.bin.gz').read()
    k = raw.index(b'\n'); head = json.loads(raw[:k]); o = k + 1; out = {}
    for g in head['grids']:
        n = g['nx'] * g['nz']
        a = np.frombuffer(raw, '<i2', n, o).reshape(g['nz'], g['nx']); o += n * 2
        out[g['name']] = (g['x'] - ORIGIN[0], ORIGIN[1] - g['y'], g['cell'], np.where(a == head['none'], np.nan, a * head['unit']))
    return out
DTM = load_dtm()
def sample(name, x, z):
    """DTM／DSM 的雙線性取樣；沒有資料是 NaN"""
    x0, z0, cell, a = DTM[name]
    u, v = np.clip((x - x0) / cell, 0, a.shape[1] - 1.001), np.clip((z - z0) / cell, 0, a.shape[0] - 1.001)
    i, j = u.astype(int), v.astype(int)
    p, q = u - i, v - j
    w = [((1 - p) * (1 - q), a[j, i]), (p * (1 - q), a[j, i + 1]), ((1 - p) * q, a[j + 1, i]), (p * q, a[j + 1, i + 1])]
    return sum(np.where(f > 1e-6, f * h, 0) for f, h in w)
def patched(name, x, z, reach):
    """沒有 DTM 的地方用 SRTM，交界處 reach 格內漸變"""
    h, s = sample(name, x, z), sample_dem(x, z)
    miss = np.isnan(h)
    if not miss.any(): return h
    d = np.where(miss, s, h)
    # 差額向外擴散，接縫才不會是一道坎
    f = np.where(miss, 0, h - s); w = (~miss).astype(float)
    for _ in range(3): f, w = blur(np.where(miss, f, h - s), reach / 3), blur(np.where(miss, w, 1), reach / 3)
    return np.where(miss, s + f, d)
PAD = 500
gx = np.arange(X0 - PAD, X1 + PAD + 1, CELL)
gz = np.arange(Z0 - PAD, Z1 + PAD + 1, CELL)
# 實測地面只輕微平滑（去掉 LiDAR 的零星雜點），路堤、堤防、溪床都保留
H = blur(patched('near', *np.meshgrid(gx, gz), 12), 0.7)
UNIT = 0.02  # heights.bin 一單位的公尺數
BASE = float(math.floor(H.min()) - 5)
log('地形', H.shape, '海拔', round(float(H.min())), '～', round(float(H.max())))
def ground(x, z):
    """二次 B-spline 內插（和遊戲的 CityGround.base 相同），坡度連續"""
    x, z = np.asarray(x, float), np.asarray(z, float)
    u, v = np.clip((x - gx[0]) / CELL, 1, len(gx) - 2.001), np.clip((z - gz[0]) / CELL, 1, len(gz) - 2.001)
    i, j = np.floor(u + 0.5).astype(int), np.floor(v + 0.5).astype(int)
    a, b = u - i, v - j
    w = lambda t: (0.5 * (0.5 - t) ** 2, 0.75 - t * t, 0.5 * (0.5 + t) ** 2)
    out = 0
    for dj, wj in zip((-1, 0, 1), w(b)):
        for di, wi in zip((-1, 0, 1), w(a)):
            out = out + H[np.clip(j + dj, 0, len(gz) - 1), np.clip(i + di, 0, len(gx) - 1)] * wi * wj
    return out

# ── 路網 ─────────────────────────────────────
CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'link']
# 半寬（公尺）：雙向、單行。HALF 是下限；兩旁的房子退得比較遠時放寬到 WIDE
HALF = {'motorway': (11, 7), 'trunk': (8.5, 5.6), 'primary': (8.5, 6), 'secondary': (7, 5), 'tertiary': (5, 4), 'residential': (3.5, 3), 'service': (2.6, 2.4), 'link': (4.6, 3.6)}
WIDE = {'motorway': (11, 7.4), 'trunk': (10, 7), 'primary': (11, 7.6), 'secondary': (8.6, 6.4), 'tertiary': (6.6, 5.2), 'residential': (5, 4.2), 'service': (3.5, 3.2), 'link': (5, 4)}
ALIAS = {'unclassified': 'residential', 'living_street': 'service', 'unknown': 'service'}
seg = []
for r in rows('segment'):
    c = ALIAS.get(r['class'], r['class'])
    if r['subtype'] != 'road' or c not in CLASSES: continue
    flags = r['road_flags'] or []
    fl = {v for f in flags for v in f['values']}
    if fl & {'is_under_construction', 'is_abandoned', 'is_indoor'}: continue
    if r['class'] in ('service', 'unknown') and r.get('subclass') in ('driveway', 'parking_aisle', 'drive_through'): continue
    if 'is_link' in fl: c = 'link'
    g = geom(r)
    if not g.intersects(box(X0, Z0, X1, Z1)): continue
    back = fwd = False
    for a in r['access_restrictions'] or []:
        w = a.get('when') or {}
        if a['access_type'] == 'denied' and not w.get('mode') and not w.get('during'):
            if w.get('heading') == 'backward': back = True
            if w.get('heading') == 'forward': fwd = True
    pts = np.asarray(g.coords)[:, :2]
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(pts, axis=0).T))])
    if s[-1] < 0.5: continue
    span = lambda key: [((f.get('between') or [0, 1])[0] * s[-1], (f.get('between') or [0, 1])[1] * s[-1]) for f in flags if key in f['values']]
    seg.append(dict(c=c, name=name(r), pts=pts, s=s, one=back or fwd, rev=fwd and not back, bridge=span('is_bridge'), tunnel=span('is_tunnel'),
                    route=[(q.get('ref'), q.get('name') or '') for q in r.get('routes') or []], conn=sorted((k['at'] * s[-1], k['connector_id']) for k in r['connectors'])))
log('路段', len(seg))

# 立體交叉但資料沒標橋（國道、快速道路和街道平面相交而不共點，或下方是涵洞）：上面那條在交叉處前後 18 m 當成橋
RANK = {'motorway': 5, 'trunk': 4, 'link': 3}
glines = [LineString(g['pts']) for g in seg]
gtree = STRtree(glines)
covered = lambda spans, q: any(u - 2 <= q <= v + 2 for u, v in spans)
fixed = 0
for u, v in zip(*gtree.query(glines, predicate='crosses')):
    if u >= v: continue
    g, h = seg[u], seg[v]
    ids = {c for _, c in g['conn']} & {c for _, c in h['conn']}
    joints = [glines[u].interpolate(q) for q, c in g['conn'] if c in ids]
    x = shapely.intersection(glines[u], glines[v])
    for c in getattr(x, 'geoms', [x]):
        if c.geom_type != 'Point' or any(c.distance(j) < 1 for j in joints): continue
        qg, qh = glines[u].project(c), glines[v].project(c)
        if covered(g['bridge'], qg) or covered(h['bridge'], qh): continue
        tg, th = covered(g['tunnel'], qg), covered(h['tunnel'], qh)
        if tg == th and max(RANK.get(g['c'], 0), RANK.get(h['c'], 0)) == 0: continue
        up, q = (h, qh) if tg and not th else (g, qg) if th and not tg else (g, qg) if RANK.get(g['c'], 0) >= RANK.get(h['c'], 0) else (h, qh)
        up['bridge'].append((max(0, q - 18), min(up['s'][-1], q + 18)))
        fixed += 1
log('補上的跨越橋', fixed)
# 橋的起訖點不在節點上時切開，長路段裡的短橋才不會被當成平面道路
for k, g in enumerate(seg):
    ends = [q for b in g['bridge'] if b[1] - b[0] > 8 for q in b]
    for n, q in enumerate(ends):
        if all(abs(q - a) > 6 for a, _ in g['conn']): g['conn'].append((q, f'b{k}_{n}'))
    g['conn'].sort(key=lambda c: c[0])
    # 路段跟著中點所在的區塊載入，太長的話車子開到時那一塊還沒載入：每 300 m 左右切一刀
    for (a, _), (b, _) in list(zip(g['conn'], g['conn'][1:])):
        n = int((b - a) // 300)
        g['conn'] += [(a + (b - a) * q / (n + 1), f'l{k}_{a:.0f}_{q}') for q in range(1, n + 1)]
    g['conn'].sort(key=lambda c: c[0])

node_id, nodes, edges = {}, [], []
def node(cid, p):
    if cid not in node_id:
        node_id[cid] = len(nodes)
        nodes.append([float(p[0]), float(p[1])])
    return node_id[cid]
for g in seg:
    at = lambda q: np.array([np.interp(q, g['s'], g['pts'][:, k]) for k in (0, 1)])
    for (a, ca), (b, cb) in zip(g['conn'], g['conn'][1:]):
        if b - a < 0.4: continue
        inside = [p for p, q in zip(g['pts'], g['s']) if a + 0.3 < q < b - 0.3]
        line = shapely.simplify(LineString([at(a), *inside, at(b)]), 0.35)
        pts = np.asarray(line.coords)
        mid = (a + b) / 2
        on = lambda spans: any(u - 0.5 <= mid <= v + 0.5 for u, v in spans)
        if on(g['tunnel']) and (g['c'] == 'motorway' or b - a > 400): continue
        bridge = on(g['bridge'])
        # 橋的起訖不一定在節點上：涵蓋一半以上就算橋
        cover = sum(max(0, min(v, b) - max(u, a)) for u, v in g['bridge']) / (b - a)
        e = dict(a=node(ca, at(a)), b=node(cb, at(b)), pts=pts, c=g['c'], one=g['one'], name=g['name'], bridge=bridge and cover > 0.5, route=g['route'], tun=on(g['tunnel']))
        if g['rev']: e['a'], e['b'], e['pts'] = e['b'], e['a'], pts[::-1]
        if e['a'] != e['b'] or len(pts) > 2: edges.append(e)
# 穿山隧道：相連的隧道路段整組看，中間的地面比洞口高 9 m 以上才是；平地的地下道照平面道路處理。海底隧道不做
touch = {}
for k, e in enumerate(edges):
    for n in (e['a'], e['b']): touch.setdefault(n, []).append(k)
done, hills, holes = set(), [], set()
for k0, e0 in enumerate(edges):
    if not e0['tun'] or k0 in done: continue
    group, stack, mouth, top = [], [k0], set(), -1e9
    done.add(k0)
    while stack:
        k = stack.pop(); group.append(k); e = edges[k]
        q = shapely.segmentize(LineString(e['pts']), 10)
        top = max(top, float(ground(*np.asarray(q.coords).T).max()))
        for n in (e['a'], e['b']):
            for m in touch[n]:
                if not edges[m]['tun']: mouth.add(n)
                elif m not in done: done.add(m); stack.append(m)
    ends = [float(ground(*nodes[n])) for n in mouth]
    if top <= max(ends, default=-1e9) + 9 and not any('過港' in edges[k]['name'] for k in group): continue
    if len(mouth) < 2 or any('過港' in edges[k]['name'] for k in group): holes |= set(group)
    else: hills.append([edges[k] for k in group])
log('穿山隧道', len(hills), sorted({e['name'] for g in hills for e in g}), '拿掉', sorted({edges[k]['name'] for k in holes}))
for e in edges: e['tun'] = False
edges = [e for k, e in enumerate(edges) if k not in holes]
# 同一個路口在資料裡斷成兩點（差不到 0.6 m），或設定檔指定的兩點：接起來，高度才會一致
if CITY != 'hsinchu':
    P = np.array(nodes)
    flat = {n for e in edges if not e['bridge'] for n in (e['a'], e['b'])}
    near = shapely.points(P)
    pairs = [(int(a), int(b)) for a, b in STRtree(near).query(near, predicate='dwithin', distance=0.6).T if a < b and a in flat and b in flat]
    for x1, z1, x2, z2 in CFG.get('merge', []):
        gap = [np.hypot(*(P - q).T) for q in ([x1, z1], [x2, z2])]
        k, d = [int(g.argmin()) for g in gap], [g.min() for g in gap]
        if max(d) > 3 or k[0] == k[1]: raise SystemExit(f'merge 找不到節點（{x1}, {z1}）')
        pairs.append(tuple(k))
    alias = {}
    def root(n):
        while n in alias: n = alias[n]
        return n
    for a, b in pairs:
        a, b = root(a), root(b)
        if a != b: alias[b] = a
    for e in edges:
        for key, i in (('a', 0), ('b', -1)):
            n = root(e[key])
            if n != e[key]:
                e[key] = n; e['pts'] = np.array(e['pts'], float); e['pts'][i] = P[n]
    edges = [e for e in edges if e['a'] != e['b'] or LineString(e['pts']).length > 8]
    log('接起來的節點', len(alias))
P = np.array(nodes)
log('節點', len(nodes), '路段', len(edges))

# 只留最大的連通塊（孤立的停車場通道不要）
adj = [[] for _ in nodes]
for k, e in enumerate(edges):
    adj[e['a']].append(k); adj[e['b']].append(k)
seen, best = [False] * len(nodes), []
for s0 in range(len(nodes)):
    if seen[s0]: continue
    comp, stack = [], [s0]
    seen[s0] = True
    while stack:
        n = stack.pop(); comp.append(n)
        for k in adj[n]:
            for m in (edges[k]['a'], edges[k]['b']):
                if not seen[m]: seen[m] = True; stack.append(m)
    if len(comp) > len(best): best = comp
keep = set(best)
edges = [e for e in edges if e['a'] in keep]
log('連通', len(keep), '節點', len(edges), '路段')

half_width = lambda e: HALF[e['c']][1 if e['one'] else 0]
# 高度：沿線每 ≤12 m 一點。平面道路貼地；橋由兩端拉直，跨越處至少高 5.6 m，並以 6% 坡度漸變回地面
def densify(pts, step=12):
    out = [pts[0]]
    for p, q in zip(pts, pts[1:]):
        n = max(1, math.ceil(math.hypot(*(q - p)) / step))
        out += [p + (q - p) * k / n for k in range(1, n + 1)]
    return np.array(out)
V, vid = [], {}   # 頂點
def vert(p, key=None):
    if key is not None and key in vid: return vid[key]
    V.append(p)
    if key is not None: vid[key] = len(V) - 1
    return len(V) - 1
for e in edges:
    d = densify(e['pts'])
    e['v'] = [vert(d[0], e['a']), *[vert(p) for p in d[1:-1]], vert(d[-1], e['b'])]
V = np.array(V)
G = ground(V[:, 0], V[:, 1])
links = [[] for _ in V]
# 隧道裡的高度：洞口之間依距離內插（圖上的調和函數，等坡、岔路也平順）
wild = G.copy()   # 沒動過的山
bore = np.zeros(len(V), bool)
for g in hills:
    g = [e for e in g if 'v' in e and e['a'] in keep]
    if not g: continue
    inner = {i for e in g for i in e['v']}
    other = {i for e in edges if not any(e is q for q in g) for i in (e['v'][0], e['v'][-1])}
    pin = inner & other
    if len(pin) < 1: continue
    idx = {i: n for n, i in enumerate(sorted(inner))}
    A = np.zeros((len(idx), len(idx))); B = np.zeros(len(idx))
    for e in g:
        for i, j in zip(e['v'], e['v'][1:]):
            w = 1 / max(0.1, float(math.hypot(*(V[i] - V[j]))))
            a, b = idx[i], idx[j]
            A[a, a] += w; A[b, b] += w; A[a, b] -= w; A[b, a] -= w
    for i in pin: A[idx[i]] = 0; A[idx[i], idx[i]] = 1; B[idx[i]] = G[i]
    y = np.linalg.solve(A, B)
    for i, n in idx.items():
        if i not in pin: G[i] = min(G[i], y[n]); bore[i] = True
    for e in g: e['tun'] = True
onb, plain = np.zeros(len(V), bool), np.zeros(len(V), bool)
for e in edges:
    for i, j in zip(e['v'], e['v'][1:]):
        d = float(math.hypot(*(V[i] - V[j]))) or 0.1
        links[i].append((j, d)); links[j].append((i, d))
    (onb if e['bridge'] else plain)[e['v']] = True
free = onb & ~plain
Y = G.copy()
def relax(mask, floor, it):
    idx = [i for i in np.nonzero(mask)[0]]
    nb = [(np.array([j for j, _ in links[i]]), np.array([1 / d for _, d in links[i]])) for i in idx]
    for _ in range(it):
        for i, (j, w) in zip(idx, nb):
            Y[i] = max(floor[i], (Y[j] * w).sum() / w.sum())
relax(free, np.full(len(V), -1e9), 250)
# 立體交叉：橋與其他道路平面相交而不共點
segs, owner = [], []
for k, e in enumerate(edges):
    for i, j in zip(e['v'], e['v'][1:]): segs.append(LineString([V[i], V[j]])); owner.append((k, i, j))
tree = STRtree(segs)
# 地下道：不跟著附近的橋墊高，離兩端越遠挖得越深（10%，最深 4.8 m）
under = np.zeros(len(V), bool)
for e in edges:
    if '地下道' in (e['name'] or '') and not e['bridge']: under[e['v']] = True
for e in edges:
    if '地下道' not in (e['name'] or ''): under[e['v']] = False
deep = np.where(under, np.inf, 0.0)
heap = [(0.0, i) for i in range(len(V)) if not under[i] and any(under[j] for j, _ in links[i])]
heapq.heapify(heap)
while heap:
    d0, i = heapq.heappop(heap)
    if d0 > deep[i]: continue
    for j, d in links[i]:
        if under[j] and d0 + d < deep[j]: deep[j] = d0 + d; heapq.heappush(heap, (d0 + d, j))
deep = np.where(np.isfinite(deep), deep, 0)
dig = np.where(under, np.minimum(4.8, deep * 0.1), 0)
req = {}
# 兩座橋相疊時誰在上：國道、快速道路，其次是高架道與陸橋，再來是比較長的橋
deck = lambda e: (WEIGHT.get(e['c'], 0), any(w in (e['name'] or '') for w in ('高架', '陸橋', '大橋')), round(LineString(e['pts']).length))
bi = [q for q, (k, _, _) in enumerate(owner) if edges[k]['bridge']]
pairs = tree.query([segs[q] for q in bi], predicate='crosses')
WEIGHT = {'motorway': 5, 'trunk': 4, 'link': 3}
# DTM 保留路堤：從箱涵穿過去的路，路堤底下那一段改用兩側地面的高度，不要爬上路堤
gate_, heap = {}, []
for u, v in zip(*pairs):
    (k, i, j), (k2, i2, j2) = owner[bi[u]], owner[v]
    if edges[k2]['bridge'] or {edges[k]['a'], edges[k]['b']} & {edges[k2]['a'], edges[k2]['b']}: continue
    reach = 26 + half_width(edges[k])
    for q in (i2, j2): heap.append((0.0, q, reach))
heapq.heapify(heap)
while heap:
    d0, i, reach = heapq.heappop(heap)
    if d0 >= gate_.get(i, 1e9) or d0 > reach: continue
    gate_[i] = d0
    for j, d in links[i]:
        if plain[j]: heapq.heappush(heap, (d0 + d, j, reach))
G0 = G.copy()
mask = np.zeros(len(V), bool); mask[list(gate_)] = True
keepY = Y.copy(); Y[:] = G
relax(mask, np.full(len(V), -1e9), 200)
G = np.minimum(G, Y); Y = np.where(free, keepY, G)
log('箱涵：下方道路降低超過 1 m 的頂點', int((G0 - G > 1).sum()), '最多', round(float((G0 - G).max()), 1), 'm')
for u, v in zip(*pairs):
    (k, i, j), (k2, i2, j2) = owner[bi[u]], owner[v]
    e, f = edges[k], edges[k2]
    if {e['a'], e['b']} & {f['a'], f['b']}: continue
    if f['bridge']:
        # 兩座橋相疊：國道、快速道路在上
        if (*deck(e), k) < (*deck(f), k2): continue
        clear = 6.2 + max(0, 5.6)
    else: clear = 5.8
    # 下方是已經挖深的地下道：上面的路幾乎不用抬高
    if under[i2] and under[j2]: clear = 5.2
    h = max(G[i2] - dig[i2], G[j2] - dig[j2]) + clear
    for q in (i, j): req[q] = max(req.get(q, -1e9), h)
# 長高架橋（國道、快速道路）整段維持 7 m 以上
for e in edges:
    if e['bridge'] and e['c'] in ('motorway', 'trunk'):
        for i in e['v'][1:-1]:
            if len(e['v']) > 12: req[i] = max(req.get(i, -1e9), G[i] + 7)
lift = np.full(len(V), -1e9)
heap = []
for i, h in req.items():
    if h > lift[i]: lift[i] = h; heapq.heappush(heap, (-h, i))
while heap:
    h, i = heapq.heappop(heap)
    if -h < lift[i]: continue
    for j, d in links[i]:
        if under[j]: continue
        n = -h - 0.065 * d
        if n > lift[j] and n > G[j]: lift[j] = n; heapq.heappush(heap, (-n, j))
up = lift > Y
Y = np.maximum(Y, lift)
soft = up | free
fl = np.where(up, lift - 0.4, np.where(plain, G, G - 3))
relax(soft & ~under, fl, 40)
Y[under] = G[under] - dig[under]
# 橋台旁的邊坡在 DTM 裡比路面低：橋頭 70 m 內的凹折填平，路才不會先下沉再上橋
near_, heap = {}, [(0.0, i) for i in np.nonzero(onb)[0]]
while heap:
    d0, i = heapq.heappop(heap)
    if d0 >= near_.get(i, 1e9) or d0 > 70: continue
    near_[i] = d0
    for j, d in links[i]: heapq.heappush(heap, (d0 + d, j))
dips = [(i, *links[i][0], *links[i][1]) for i in near_ if len(links[i]) == 2 and not under[i] and i not in gate_]
before = Y.copy()
for _ in range(300):
    for i, j, d, k, l in dips:
        d, l = max(d, 4), max(l, 4)
        w = 1 / d + 1 / l
        kink = (Y[j] - Y[i]) / d + (Y[k] - Y[i]) / l
        if kink > 0.025: Y[i] += (kink - 0.025) / w * 0.8
log('橋頭填平超過 0.3 m 的頂點', int((Y - before > 0.3).sum()), '最多', round(float((Y - before).max()), 1), 'm')
log('橋上頂點', int(free.sum()), '墊高', int(up.sum()), '最高離地', round(float((Y - G).max()), 1), 'm')
# 覆土 8 m 以上的部分才是隧道，兩頭是路塹；在交界處切開
parts = []
for e in edges:
    if not e['tun']: parts.append(e); continue
    v = e['v']
    deep_ = [wild[i] - Y[i] >= 8 for i in v]
    seg_ = [a and b for a, b in zip(deep_, deep_[1:])]
    runs = []
    for q, d in enumerate(seg_):
        if runs and runs[-1][0] == d: runs[-1][2] = q + 1
        else: runs.append([d, q, q + 1])
    # 太短的隧道段、隧道中間太短的路塹不分開
    for q in runs:
        l = sum(math.hypot(*(V[v[k]] - V[v[k + 1]])) for k in range(q[1], q[2]))
        if q[0] and l < 24 and max(wild[v[k]] - Y[v[k]] for k in range(q[1], q[2] + 1)) < 13: q[0] = False
    merged = []
    for q in runs:
        if merged and merged[-1][0] == q[0]: merged[-1][2] = q[2]
        else: merged.append(q)
    at = [e['a']]
    for d, a, b in merged[:-1]:
        nodes.append([float(c) for c in V[v[b]]]); at.append(len(nodes) - 1); keep.add(len(nodes) - 1)
    at.append(e['b'])
    for q, (d, a, b) in enumerate(merged):
        parts.append({**e, 'a': at[q], 'b': at[q + 1], 'v': v[a:b + 1], 'pts': np.array([V[i] for i in v[a:b + 1]]), 'tun': d})
edges = parts
P = np.array(nodes)
log('隧道', round(sum(LineString(e['pts']).length for e in edges if e['tun'])), 'm，路塹最深', round(max([wild[i] - Y[i] for e in edges if not e['tun'] and not e['bridge'] for i in e['v'] if bore[i]], default=0), 1), 'm')
grade = np.array([abs(Y[i] - Y[j]) / max(d, 3) for i in range(len(V)) for j, d in links[i]])
log('坡度 > 15%：', int((grade > 0.15).sum()), '/', len(grade))

# 國道主線：和國道關卡交接（國1 南下、國3 北上）
hw = {}
for r, ref, way in () if REGION else (('n1s', '1', '南'), ('n3n', '3', '北')):
    d = json.load(open(f'{ROOT}/public/levels/highway/{r}.json'))
    q = np.array(d['points'], float)
    q = np.column_stack([q[:, 0] + d['origin']['x'] - ORIGIN[0], ORIGIN[1] - (d['origin']['y'] - q[:, 2])])
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q, axis=0).T))])
    hw[r] = (ref, way, q, s, d['exits'])
gates = []
for k, e in enumerate(edges):
    if e['c'] != 'motorway': continue
    p, d = e['pts'][0], e['pts'][-1] - e['pts'][0]
    for r, (ref, way, q, s, ex) in hw.items():
        if not any(x[0] == ref for x in e['route']): continue
        i = int(np.argmin(np.hypot(*(q - p).T)))
        j = min(i + 5, len(q) - 1)
        t = q[j] - q[max(0, j - 10)]
        if np.hypot(*(q[i] - p)) < 25 and (t @ d) > 0.7 * np.hypot(*t) * np.hypot(*d):
            # 路線快到終點的地方不交接，一上國道就結束了
            if s[-1] - s[i] < 6000: continue
            near = min(ex, key=lambda x: abs(x['s'] - s[i]) if '交流道' in (x.get('name') or '') else 1e9)
            e['gate'] = [r, round(float(s[i])), near['name']]
log('國道交接路段', sum('gate' in e for e in edges), {e['gate'][2] for e in edges if 'gate' in e})

# ── 號誌 ──
infra = rows('infrastructure')
used = sorted(keep)
major = np.zeros(len(nodes), int)
for e in edges:
    for n in (e['a'], e['b']): major[n] += 1
sig = set()
ptree = STRtree([Point(P[n]) for n in used])
for r in infra:
    if r['class'] != 'traffic_signals': continue
    p = geom(r)
    c = [used[i] for i in ptree.query(p, predicate='dwithin', distance=28)]
    c = [n for n in c if major[n] >= 3]
    if c: sig.add(min(c, key=lambda n: Point(P[n]).distance(p)))
log('號誌路口', len(sig))

# ── 土地使用格子 ──
brow = rows('building')
NX, NZ = (X1 - X0) // CLS, (Z1 - Z0) // CLS
img = Image.new('L', (NX, NZ), 0)
draw = ImageDraw.Draw(img)
GRASS, TOWN, INDUSTRY, PADDY, FLOODED, RIDGE, ORCHARD, FOREST, WATER, GRAVEL, PARK, COURT, SCRUB, CEMETERY, STUBBLE, RAIL = range(16)
px = lambda c: [((x - X0) / CLS, (z - Z0) / CLS) for x, z in c]
def fill(g, v):
    for p in getattr(g, 'geoms', [g]):
        if p.geom_type != 'Polygon' or p.is_empty: continue
        if not p.interiors: draw.polygon(px(p.exterior.coords), fill=v); continue
        m = Image.new('1', img.size, 0); md = ImageDraw.Draw(m); md.polygon(px(p.exterior.coords), fill=1)
        for h in p.interiors: md.polygon(px(h.coords), fill=0)
        img.paste(v, mask=m)
def paddies(g, seed):
    """田塊：沿多邊形長邊切成約 28×70 m 的水田，中間是田埂。季節錯開：綠、放水、收割後"""
    r = random.Random(seed)
    for p in getattr(g, 'geoms', [g]):
        if p.geom_type != 'Polygon' or p.area < 400: fill(p, PADDY); continue
        mr = np.asarray(p.minimum_rotated_rectangle.exterior.coords)
        a, b = mr[1] - mr[0], mr[2] - mr[1]
        if np.hypot(*a) < np.hypot(*b): a, b = b, a
        la, lb = np.hypot(*a), np.hypot(*b)
        o = mr[0] if np.allclose(mr[1] - mr[0], a) else mr[1]
        na, nb = max(1, round(la / 70)), max(1, round(lb / 30))
        fill(p, RIDGE)
        inner = p.buffer(-3)
        base = r.random()
        for i in range(na):
            for j in range(nb):
                if na * nb > 4000: break
                q = [o + a * u / na + b * v / nb for u, v in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                k = base * 0.6 + r.random() * 0.4
                f = Polygon(q).buffer(-2.2).intersection(inner)
                if not f.is_empty: fill(f, PADDY if k < 0.55 else FLOODED if k < 0.78 else STUBBLE)
LAND = {'residential': TOWN, 'commercial': TOWN, 'retail': TOWN, 'industrial': INDUSTRY, 'railway': RAIL, 'orchard': ORCHARD, 'vineyard': ORCHARD, 'plant_nursery': ORCHARD, 'meadow': SCRUB,
        'cemetery': CEMETERY, 'grave_yard': CEMETERY, 'park': PARK, 'garden': PARK, 'grass': PARK, 'recreation_ground': PARK, 'golf_course': PARK, 'fairway': PARK, 'pitch': COURT, 'track': COURT,
        'school': TOWN, 'university': PARK, 'college': PARK, 'hospital': TOWN, 'construction': SCRUB, 'brownfield': SCRUB, 'military': PARK, 'forest': FOREST, 'wood': FOREST, 'scrub': SCRUB,
        'grassland': SCRUB, 'wetland': SCRUB, 'shingle': GRAVEL, 'sand': GRAVEL, 'beach': GRAVEL}
polys = []
for n in ('land', 'land_use'):
    for r in rows(n):
        g = geom(r)
        if g.geom_type in ('Polygon', 'MultiPolygon'): polys.append((g.area, r['class'], g))
# 丘陵上沒有標示的地方多半是次生林；平地是草地與菜園
hj, hi = np.meshgrid(np.arange(NZ), np.arange(NX), indexing='ij')
step = 4
sub = np.stack(np.gradient(H, CELL))
# 看一整片的平均坡度：國道路堤、堤防的窄邊坡不是森林
slope = blur(np.hypot(*sub), 4)
sj = np.clip(((Z0 + hj * CLS - gz[0]) / CELL).astype(int), 0, len(gz) - 1); si = np.clip(((X0 + hi * CLS - gx[0]) / CELL).astype(int), 0, len(gx) - 1)
img = Image.fromarray(np.where(slope[sj, si] > 0.09, FOREST, GRASS).astype(np.uint8)); draw = ImageDraw.Draw(img)
del hj, hi, sj, si
for area, c, g in sorted(polys, key=lambda p: -p[0]):
    if c == 'farmland': paddies(g, int(area))
    elif c in LAND: fill(g, LAND[c])
for r in rows('water'):
    g = geom(r)
    if g.geom_type in ('Polygon', 'MultiPolygon'):
        if r['class'] == 'ocean' and CITY in ('hsinchu', 'neon'): continue
        # 頭前溪、鳳山溪平時水面只佔河床一部分，其餘是礫石灘
        if r['class'] == 'river' and g.area > 2e4 and CFG.get('gravel'): fill(g, GRAVEL); fill(g.buffer(-28), WATER)
        else: fill(g, WATER)
    elif g.geom_type == 'LineString' and r['class'] in ('river', 'stream', 'canal', 'ditch', 'drain'):
        w = {'river': 9, 'stream': 1, 'canal': 2}.get(r['class'], 1)
        draw.line(px(g.coords), fill=WATER, width=w)
def surface(r):
    """鐵路在地面以上的部分：地下化的路段（臺北、桃園高鐵、高雄）不畫"""
    g, out = geom(r), [(0.0, 1.0)]
    for f in r['rail_flags'] or []:
        if 'is_tunnel' not in f['values']: continue
        u, v = f.get('between') or (0, 1)
        out = [q for a, b in out for q in ((a, min(b, u)), (max(a, v), b)) if q[1] - q[0] > 1e-3]
    return [shapely.ops.substring(g, a, b, normalized=True) for a, b in out]
rails = [g for r in rows('segment') if r['subtype'] == 'rail' and r['class'] in ('standard_gauge', 'narrow_gauge') for g in surface(r) if g.geom_type == 'LineString']
for g in rails: draw.line(px(g.coords), fill=RAIL, width=2)
cls = np.asarray(img).copy()
# 沒有標示土地使用、但房子密集的地方是街區
dense = Image.new('L', (NX, NZ), 0); dd = ImageDraw.Draw(dense)
for r in brow:
    b = r['bbox']
    if (b['xmax'] - b['xmin']) < 0.003:
        x, z = tm2.transform((b['xmin'] + b['xmax']) / 2, (b['ymin'] + b['ymax']) / 2)
        u, v = (x - ORIGIN[0] - X0) / CLS, (ORIGIN[1] - z - Z0) / CLS
        dd.ellipse([u - 5, v - 5, u + 5, v + 5], fill=1)
dense = np.asarray(dense)
cls[(dense == 1) & (cls == GRASS)] = TOWN
log('土地使用', dict(zip(*[x.tolist() for x in np.unique(cls, return_counts=True)])))
class_at = lambda x, z: int(cls[min(NZ - 1, max(0, int((z - Z0) / CLS))), min(NX - 1, max(0, int((x - X0) / CLS)))])

# ── 建築 ──
def region(x, z):
    """依地區推估樓層用"""
    if CITY not in ('hsinchu', 'neon'): return ''
    d = lambda lat, lon: math.hypot(x - (tm2.transform(lon, lat)[0] - ORIGIN[0]), z - (ORIGIN[1] - tm2.transform(lon, lat)[1]))
    if d(24.8080, 121.0400) < 1500: return 'hsr'
    if d(24.8270, 121.0130) < 1800: return 'zhubei'
    if d(24.8040, 120.9690) < 1500: return 'downtown'
    if d(24.7790, 121.0090) < 2000: return 'park'
    if d(24.7365, 121.0900) < 1300: return 'zhudong'
    return ''
HOUSE, TOWER, TIN, OFFICE, TEMPLE, SCHOOL, SHOP, SHED = range(8)
KIND = {'apartments': TOWER, 'house': HOUSE, 'detached': HOUSE, 'residential': HOUSE, 'industrial': OFFICE, 'warehouse': TIN, 'temple': TEMPLE, 'shrine': TEMPLE, 'school': SCHOOL, 'university': SCHOOL,
        'college': SCHOOL, 'kindergarten': SCHOOL, 'library': SCHOOL, 'office': OFFICE, 'commercial': SHOP, 'retail': SHOP, 'hospital': OFFICE, 'hotel': TOWER, 'dormitory': TOWER, 'public': OFFICE, 'shelter': SHED,
        'transformer_tower': SHED, 'toilets': SHED, 'roof': SHED, 'garage': SHED, 'carport': SHED, 'shed': SHED, 'greenhouse': SHED, 'farm_auxiliary': SHED}
def infer(r, g, x, z):
    c, k = r['class'], class_at(x, z)
    a = g.area
    q = random.Random(int(x * 31 + z * 17)).random()
    reg = region(x, z)
    kind = KIND.get(c)
    if kind is None:
        if k == INDUSTRY: kind = OFFICE if a > 1500 and reg == 'park' else TIN
        elif a < 28: kind = SHED
        elif a > 700 and k in (PADDY, FLOODED, RIDGE, STUBBLE, GRASS, SCRUB, ORCHARD, FOREST): kind = TIN
        elif a > 350 and reg in ('hsr', 'zhubei', 'downtown', 'park'): kind = TOWER if a < 2600 else SHOP
        else: kind = HOUSE
    if r['num_floors']: return kind, int(min(45, max(1, r['num_floors'])))
    if r['height']: return kind, int(max(1, round(r['height'] / 3.2)))
    if kind == SHED: return kind, 1
    if kind == TEMPLE: return kind, 1
    if kind == TIN: return kind, 2 if a > 600 else 1
    if kind == SCHOOL: return kind, 3 + (q > 0.6)
    if kind == OFFICE: return kind, 3 + int(q * (6 if reg == 'park' else 3))
    if kind == SHOP: return kind, 2 + int(q * 4)
    if kind == TOWER:
        lo, hi = {'hsr': (14, 26), 'zhubei': (9, 20), 'downtown': (7, 16), 'park': (6, 13), 'zhudong': (5, 12)}.get(reg, (5, 10))
        return kind, lo + int(q * (hi - lo))
    if a < 45: return kind, 1 + (q > 0.5)
    return kind, {'downtown': 3 + int(q * 3), 'hsr': 4 + int(q * 2), 'zhubei': 3 + int(q * 3), 'zhudong': 3 + int(q * 2)}.get(reg, 2 + int(q * 3))

# 實測高度：DSM − DTM 落在輪廓內的 20 m 格點。小房子多半沒有格點，跟著旁邊量得到的房子
FLOOR = [3.2, 3.1, 5, 4.2, 5, 3.6, 3.8, 2.8]  # 和 src/city/tile.ts 相同
sx, sz, sc, surf = DTM['surface']
tall = surf - DTM['near'][3]
def measured(g):
    x0_, z0_, x1_, z1_ = g.bounds
    i, j = np.meshgrid(np.arange(math.ceil((x0_ - sx) / sc), math.floor((x1_ - sx) / sc) + 1), np.arange(math.ceil((z0_ - sz) / sc), math.floor((z1_ - sz) / sc) + 1))
    i, j = i.ravel(), j.ravel()
    if not len(i): return None
    core = g.buffer(-1.2)
    ok = shapely.contains_xy(core if not core.is_empty else g, sx + i * sc, sz + j * sc)
    v = tall[j[ok], i[ok]]
    v = v[np.isfinite(v)]
    if not len(v): return None
    h = float(np.percentile(v, 65))
    return (h, len(v)) if h > 2.2 else None
def refit(kind, levels, known, m, around, a):
    """用實測（m：高度、點數）或鄰屋的高度（around）決定種類與樓層"""
    if kind in (SHED, TEMPLE): return kind, levels
    if m is None and (known or around is None or kind not in (HOUSE, SHOP) or a > 350): return kind, levels
    if m is not None and known and m[1] < 3: return kind, levels
    h = m[0] if m is not None else around
    if kind == TIN and h > 15: kind = OFFICE
    if kind == HOUSE and h > 21: kind = TOWER
    if kind == TOWER and h < 17: kind = HOUSE if a < 900 else SHOP
    return kind, int(min(60, max(1, round(h / FLOOR[kind]))))

# 路寬：量路兩旁到房子的距離，同一條街（同名、同等級、直直接下去）取同樣的寬度
walls = [g for g in (geom(r) for r in brow if not r['is_underground']) if g.geom_type in ('Polygon', 'MultiPolygon') and g.area >= 9]
wt = STRtree(walls)
room = []
for e in edges:
    l = LineString(e['pts'])
    n = max(1, int(l.length // 8))
    q = [l.interpolate((k + 0.5) / n, normalized=True) for k in range(n)]
    pair, d = wt.query_nearest(q, max_distance=14, return_distance=True, all_matches=False)
    d_ = np.full(n, 14.0)
    d_[pair[0]] = d
    room.append((float(np.percentile(d_, 20)) - 0.9, l.length))
up_ = list(range(len(edges)))
def top_(k):
    while up_[k] != k: up_[k] = up_[up_[k]]; k = up_[k]
    return k
ends_ = {}
for k, e in enumerate(edges):
    p = np.asarray(e['pts'])
    for q, a, b in ((e['a'], p[0], p[1]), (e['b'], p[-1], p[-2])):
        ends_.setdefault(q, []).append((k, (b - a) / (math.hypot(*(b - a)) or 1)))
for l in ends_.values():
    for x in range(len(l)):
        for y in range(x):
            (k, u), (m, v) = l[x], l[y]
            if (edges[k]['c'], edges[k]['one'], edges[k]['name']) == (edges[m]['c'], edges[m]['one'], edges[m]['name']) and float(u @ v) < -0.85: up_[top_(k)] = top_(m)
streets_ = {}
for k in range(len(edges)): streets_.setdefault(top_(k), []).append(k)
for g in streets_.values():
    # 依長度加權，三成的路段比這個還窄
    o = sorted(g, key=lambda k: room[k][0]); w_ = np.cumsum([room[k][1] for k in o])
    typical = room[o[int(np.searchsorted(w_, w_[-1] * 0.3))]][0]
    for k in g:
        c, one = edges[k]['c'], 1 if edges[k]['one'] else 0
        want = typical if edges[k]['bridge'] or edges[k]['tun'] else min(typical, room[k][0] + 0.8)
        if edges[k]['bridge'] or edges[k]['tun']: want = min(want, (HALF[c][one] + WIDE[c][one]) / 2)
        edges[k]['half'] = round(min(WIDE[c][one], max(HALF[c][one], want)), 1)
for c in HALF:
    for one in (0, 1):
        v = [e['half'] for e in edges if e['c'] == c and bool(e['one']) == bool(one)]
        if v: log('半寬', c, '單行' if one else '雙向', len(v), '段，平均', round(float(np.mean(v)), 1))
half = lambda e: e['half']
rt = STRtree([LineString(e['pts']) if not e['tun'] else LineString([[1e6, 1e6], [1e6 + 1, 1e6]]) for e in edges])   # 隧道上面的房子不動
tiles = {}
found, skyline = [], []
# 地標的位置不放一般建築（cities.json）
MARKS = [(*l['at'], l['skip']) for l in CFG['landmarks']]
lost = lambda x, z: any(math.hypot(x - a, z - b) < s for a, b, s in MARKS)
dropped = cut = 0
for r in brow:
    if r['is_underground']: continue
    g = geom(r)
    if g.geom_type == 'MultiPolygon': g = max(g.geoms, key=lambda p: p.area)
    if g.geom_type != 'Polygon' or g.area < 9: continue
    g = Polygon(g.exterior).simplify(0.5)
    if not g.is_valid: g = g.buffer(0)
    if g.geom_type != 'Polygon' or g.is_empty: continue
    c = g.representative_point()
    if not (X0 <= c.x < X1 and Z0 <= c.y < Z1): continue
    near = rt.query(g, predicate='dwithin', distance=14)
    if len(near):
        road = [LineString(edges[k]['pts']).buffer(half(edges[k]) + 0.8, quad_segs=2) for k in near if not (edges[k]['bridge'] and g.area > 0 and False)]
        d = g.difference(unary_union(road)) if any(g.intersects(b) for b in road) else g
        if d is not g:
            if d.geom_type == 'MultiPolygon': d = max(d.geoms, key=lambda p: p.area)
            if d.is_empty or d.geom_type != 'Polygon' or d.area < 0.45 * g.area or d.area < 9: dropped += 1; continue
            d = Polygon(d.exterior).simplify(0.4)
            if d.buffer(-1).is_empty: dropped += 1; continue
            g = d; cut += 1
    found.append((g, c, *infer(r, g, c.x, c.y), bool(r['num_floors'] or r['height']), measured(g)))
small = [(c.x, c.y, m[0]) for g, c, _, _, _, m in found if m and g.area < 350]
near_small = STRtree([Point(p[:2]) for p in small])
use = dict(實測=0, 鄰屋=0, 推估=0)
for g, c, kind, levels, known, m in found:
    around = None
    if m is None:
        q = near_small.query(c, predicate='dwithin', distance=45)
        if len(q):
            q = sorted(q, key=lambda k: math.hypot(small[k][0] - c.x, small[k][1] - c.y))[:5]
            around = float(np.median([small[k][2] for k in q]))
    use['實測' if m else '鄰屋' if around else '推估'] += 1
    kind, levels = refit(kind, levels, known, m, around, g.area)
    i, j = int((c.x - X0) // TILE), int((c.y - Z0) // TILE)
    ring = np.asarray(shapely.geometry.polygon.orient(g).exterior.coords)[:-1]
    if len(ring) < 3: continue
    ox, oz = X0 + i * TILE, Z0 + j * TILE
    if levels * FLOOR[kind] >= (16 if CITY in ('hsinchu', 'neon') else 23) and kind != TEMPLE and not lost(c.x, c.y):
        mr = np.asarray(g.minimum_rotated_rectangle.exterior.coords)
        a, b = mr[1] - mr[0], mr[2] - mr[1]
        k = math.sqrt(g.area / max(1, np.hypot(*a) * np.hypot(*b)))   # L 形的樓：方塊縮成相同面積
        m_ = (mr[0] + mr[2]) / 2
        skyline.append([m_[0] * 2, m_[1] * 2, np.hypot(*a) * k * 10, np.hypot(*b) * k * 10, math.atan2(a[1], a[0]) * 1e4, levels, kind, i * 64 + j])
    tiles.setdefault((i, j), []).append([kind, levels, *np.round((ring - [ox, oz]) * 10).astype(int).ravel().tolist()])
log('樓高來源', use)
log('建築', sum(map(len, tiles.values())), '切掉佔到路的', cut, '移除', dropped)

# 便利商店、市場、廟：只用種類與位置，不用真實店名
marks = {}
for r in rows('place'):
    c = r.get('basic_category') or ''
    k = 1 if 'convenience' in c else 2 if c in ('restaurant', 'casual_eatery', 'cafe', 'coffee_shop', 'food_and_drink', 'fast_food_restaurant', 'breakfast_restaurant') else 0
    if not k or (r.get('confidence') or 0) < 0.6: continue
    p = geom(r)
    if X0 <= p.x < X1 and Z0 <= p.y < Z1:
        i, j = int((p.x - X0) // TILE), int((p.y - Z0) // TILE)
        marks.setdefault((i, j), []).append([k, round((p.x - X0 - i * TILE) * 10), round((p.y - Z0 - j * TILE) * 10)])

# ── 輸出 ──
# 門牌與地點索引由 tools/build-address.py 產生，留著不刪
keep = {f: open(f'{OUT}/{f}', 'rb').read() for f in ('address.txt', 'places.txt') if os.path.exists(f'{OUT}/{f}')}
shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(f'{OUT}/t')
for f, b in keep.items(): open(f'{OUT}/{f}', 'wb').write(b)
np.round(np.array(skyline)).astype('<i2').tofile(f'{OUT}/skyline.bin')
log('天際線', len(skyline), '棟；地標', len(MARKS))
def rle(a):
    a = a.ravel(); cut_ = np.nonzero(np.diff(a))[0] + 1
    st = np.concatenate([[0], cut_]); ln = np.diff(np.concatenate([st, [len(a)]]))
    out = bytearray()
    for v, n in zip(a[st].tolist(), ln.tolist()):
        while n > 0: m = min(n, 16); out.append(v << 4 | (m - 1)); n -= m
    return base64.b64encode(bytes(out)).decode()
n = TILE // CLS
nb = [(X1 - X0) // TILE, (Z1 - Z0) // TILE]
for i in range(nb[0]):
    for j in range(nb[1]):
        json.dump({'c': rle(cls[j * n:(j + 1) * n, i * n:(i + 1) * n]), 'b': tiles.get((i, j), []), 'm': marks.get((i, j), [])}, open(f'{OUT}/t/{i}_{j}.json', 'w'), separators=(',', ':'))
remap, nlist, names, nidx = {}, [], [], {}
for e in edges:
    for q in (e['a'], e['b']):
        if q not in remap: remap[q] = len(nlist); nlist.append(q)
    if e['name'] and e['name'] not in nidx: nidx[e['name']] = len(names); names.append(e['name'])
el = []
for e in edges:
    # 高度在簡化後的頂點之外也有起伏：保留 ≤12 m 的點，但平直、等坡的合併掉
    xyz = np.column_stack([V[e['v']], Y[e['v']] * 6])
    q = np.asarray(shapely.simplify(LineString(xyz), 0.0).coords) if len(xyz) == 2 else None
    keepi = [0]
    k = 0
    while k < len(xyz) - 1:
        m = min(len(xyz) - 1, k + 8)
        while m > k + 1:
            t = np.linspace(0, 1, m - k + 1)[:, None]
            if np.abs(xyz[k:m + 1] - (xyz[k] * (1 - t) + xyz[m] * t)).max() < 0.4 and math.hypot(*(xyz[m] - xyz[k])[:2]) < 60: break
            m -= 1
        keepi.append(m); k = m
    p = V[e['v']][keepi]; y = Y[e['v']][keepi]
    f = (1 if e['one'] else 0) | (2 if e['bridge'] else 0) | (4 if e['tun'] else 0)
    rec = [remap[e['a']], remap[e['b']], CLASSES.index(e['c']), f, nidx.get(e['name'], -1), np.round(np.column_stack([p * 10, (y - BASE) * 100])).astype(int).ravel().tolist()]
    if 'gate' in e: rec.append(e['gate'])
    el.append(rec)
json.dump({'classes': CLASSES, 'half': [HALF[c] for c in CLASSES], 'names': names, 'halves': [round(e['half'] * 100) for e in edges], 'nodes': len(nlist), 'signals': sorted(remap[q] for q in sig if q in remap), 'edges': el}, open(RAW, 'w'), ensure_ascii=False, separators=(',', ':'))
np.round((H - BASE) / UNIT).astype('<u2').tofile(f'{OUT}/heights.bin')
fx, fz = np.arange(X0 - 20000, X1 + 20001, 200), np.arange(Z0 - 20000, Z1 + 20001, 200)
F = blur(patched('far', *np.meshgrid(fx, fz), 10), 0.6)
np.round(np.maximum(F, 0) * 10).astype('<u2').tofile(f'{OUT}/far.bin')
# 每 100 m 一格最多的土地使用，遠處的地面顏色用
K = 100 // CLS
blk = cls[:NZ // K * K, :NX // K * K].reshape(NZ // K, K, NX // K, K).swapaxes(1, 2).reshape(NZ // K, NX // K, K * K)
np.stack([(blk == c).sum(-1) for c in range(16)], -1).argmax(-1).astype(np.uint8).tofile(f'{OUT}/cover.bin')
json.dump([[round(v, 1) for v in np.asarray(g.simplify(1).coords).ravel().tolist()] for g in rails if g.intersects(box(X0, Z0, X1, Z1))], open(f'{OUT}/rails.json', 'w'), separators=(',', ':'))
PLACES = CFG['places']
loc = lambda la, lo: [round(tm2.transform(lo, la)[0] - ORIGIN[0]), round(ORIGIN[1] - tm2.transform(lo, la)[1])]
json.dump({'source': ['Overture Maps Foundation（OpenStreetMap 貢獻者，ODbL；建築輪廓含 Zenodo 8174931，CC BY 4.0）', '內政部 20 公尺網格數值地形模型 DTM、DSM（2026 年版，政府資料開放授權）', *(['SRTM（NASA）'] if dem is not None else [])], 'id': CITY, 'origin': {'x': ORIGIN[0], 'y': ORIGIN[1]}, 'base': BASE, 'bounds': [X0, Z0, X1, Z1], 'tile': TILE, 'classCell': CLS,
           'heights': {'x': int(gx[0]), 'z': int(gz[0]), 'cell': CELL, 'nx': len(gx), 'nz': len(gz), 'unit': UNIT}, 'far': {'x': int(fx[0]), 'z': int(fz[0]), 'cell': 200, 'nx': len(fx), 'nz': len(fz)},
           'home': loc(*CFG['start']), 'places': [{'name': n_, 'at': loc(a, b)} for n_, a, b in PLACES], **({'flat': True} if CFG.get('flat') else {})}, open(f'{OUT}/city.json', 'w'), ensure_ascii=False, indent=1)
size = sum(os.path.getsize(os.path.join(d, f)) for d, _, fs in os.walk(OUT) for f in fs)
log(f'輸出 {size / 1e6:.1f} MB；路網 {RAW}，接著執行 node tools/bake-city.mjs {CITY}')
Image.fromarray((cls * 16).astype(np.uint8)).resize((NX // 5, NZ // 5)).save(sys.argv[2]) if len(sys.argv) > 2 else None
