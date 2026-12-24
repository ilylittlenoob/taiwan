"""
把輪廓資料漏掉的房子補進街區：public/levels/<城市>/t/*.json 與 skyline.bin。用法：python3 tools/infill.py [城市，預設 hsinchu]
在 build-city.py、bake-city.mjs 之後執行（讀整理後的 roads.json，路網不會變）。可以重跑：每格的 n 是原本的棟數，之後的都是這裡補的。

來源輪廓（OSM 與衛星辨識）漏掉三、四成的房子，但門牌幾乎是完整的，DSM − DTM 也量得到那裡有東西：
  1. 沒有落在建築裡的門牌，沿著同一條街連成一排，每戶的面寬是到鄰居的一半，前後退到道路、別的房子或後排的一半為止
  2. 單獨的門牌依 DSM 的範圍放大成廠房、公寓、大樓
  3. 街區與工業區裡，DSM 上又大又平、沒有輪廓也沒有門牌的屋頂
需要 pyarrow shapely pyproj numpy scipy（和 build-city.py 相同，另加 scipy）
"""
import base64, gzip, json, math, os, random, re, sys, time, unicodedata
import numpy as np
import pyarrow.parquet as pq
import shapely
from pyproj import Transformer
from scipy.spatial import cKDTree

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CITY = sys.argv[1] if len(sys.argv) > 1 else 'hsinchu'
CFG = json.load(open(f'{ROOT}/src/city/cities.json'))[CITY]
OUT = f'{ROOT}/public/levels/{CITY}'
TILE, CLS = 500, 4
X0, Z0, X1, Z1 = CFG['bounds']
ORIGIN = tuple(map(float, CFG['origin']))
GRASS, TOWN, INDUSTRY, WATER, SCRUB, RAIL = 0, 1, 2, 8, 12, 15   # 和 build-city.py 相同
HOUSE, TOWER, TIN, OFFICE, TEMPLE, SCHOOL, SHOP, SHED = range(8)
FLOOR = [3.2, 3.1, 5, 4.2, 5, 3.6, 3.8, 2.8]
t0 = time.time()
log = lambda *a: print(f'[{time.time() - t0:5.1f}s]', *a, flush=True)

# ── 讀現有的街區 ──
def unrle(s):
    b = np.frombuffer(base64.b64decode(s), np.uint8)
    return np.repeat(b >> 4, (b & 15) + 1)
def rle(a):
    cut = np.nonzero(np.diff(a))[0] + 1
    st = np.concatenate([[0], cut]); ln = np.diff(np.concatenate([st, [len(a)]]))
    out = bytearray()
    for v, n in zip(a[st].tolist(), ln.tolist()):
        while n > 0: m = min(n, 16); out.append(v << 4 | (m - 1)); n -= m
    return base64.b64encode(bytes(out)).decode()
NI, NJ, N = (X1 - X0) // TILE, (Z1 - Z0) // TILE, TILE // CLS
cls = np.zeros((NJ * N, NI * N), np.uint8)
tiles, rings, info = {}, [], []
for i in range(NI):
    for j in range(NJ):
        t = tiles[i, j] = json.load(open(f'{OUT}/t/{i}_{j}.json'))
        t['b'] = t['b'][:t.get('n', len(t['b']))]
        cls[j * N:(j + 1) * N, i * N:(i + 1) * N] = unrle(t['c']).reshape(N, N)
        for b in t['b']:
            rings.append(np.asarray(b[2:], float).reshape(-1, 2) / 10 + [X0 + i * TILE, Z0 + j * TILE])
houses = shapely.make_valid(np.array([shapely.Polygon(r) for r in rings]))
def class_at(x, z): return int(cls[min(NJ * N - 1, max(0, int((z - Z0) / CLS))), min(NI * N - 1, max(0, int((x - X0) / CLS)))])
log('原有建築', len(houses))

# ── 道路（整理後的寬度），鐵路、地標 ──
R = json.load(open(f'{OUT}/roads.json'))
a_, b_, w_ = [], [], []
for k, e in enumerate(R['edges']):
    if e[3] & 4: continue   # 隧道上面可以有房子
    p = np.asarray(e[5], float).reshape(-1, 3)[:, :2] / 10
    w = R.get('widths', {}).get(str(k))
    w = np.asarray(w, float) / 100 if w and len(w) == len(p) else np.full(len(p), R['halves'][k] / 100)
    a_.append(p[:-1]); b_.append(p[1:]); w_.append(np.maximum(w[:-1], w[1:]) + (3 if e[3] & 2 else 1))
a_, b_, w_ = map(np.concatenate, (a_, b_, w_))
lines = shapely.linestrings(np.stack([a_, b_], 1))
roads = shapely.buffer(lines, w_, quad_segs=3)
rail = [shapely.LineString(np.asarray(q, float).reshape(-1, 2)).buffer(9) for q in json.load(open(f'{OUT}/rails.json')) if len(q) >= 4]
marks = [shapely.Point(l['at']).buffer(l['skip']) for l in CFG['landmarks']]
fixed = np.concatenate([houses, roads, np.array(rail + marks, object)])
tree, rtree, htree = shapely.STRtree(fixed), shapely.STRtree(lines), shapely.STRtree(houses)
log('道路線段', len(lines))

# ── 實測高度 ──
raw = gzip.open(f'{ROOT}/data/{CITY}-dtm.bin.gz').read()
k = raw.index(b'\n'); head = json.loads(raw[:k]); o = k + 1; G = {}
for g in head['grids']:
    n = g['nx'] * g['nz']
    q = np.frombuffer(raw, '<i2', n, o).reshape(g['nz'], g['nx']); o += n * 2
    G[g['name']] = (g['x'] - ORIGIN[0], ORIGIN[1] - g['y'], g['cell'], np.where(q == head['none'], np.nan, q * head['unit']))
SX, SZ, SC, surf = G['surface']
tall = surf - G['near'][3]
def heights(g, pad=0.0):
    """落在輪廓（外擴 pad）內的實測高度"""
    if pad: g = g.buffer(pad, quad_segs=1)
    x0, z0, x1, z1 = g.bounds
    i, j = np.meshgrid(np.arange(math.ceil((x0 - SX) / SC), math.floor((x1 - SX) / SC) + 1), np.arange(math.ceil((z0 - SZ) / SC), math.floor((z1 - SZ) / SC) + 1))
    i, j = i.ravel(), j.ravel()
    ok = (i >= 0) & (j >= 0) & (i < tall.shape[1]) & (j < tall.shape[0])
    i, j = i[ok], j[ok]
    if not len(i): return np.zeros(0)
    ok = shapely.contains_xy(g, SX + i * SC, SZ + j * SC)
    v = tall[j[ok], i[ok]]
    return v[np.isfinite(v)]

# ── 門牌：同一個位置的各樓層併成一點 ──
tm2 = Transformer.from_crs('EPSG:4326', '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs', always_xy=True)
t = pq.read_table(f'{ROOT}/data/overture/{CITY}/address.parquet', columns=['geometry', 'street', 'number', 'unit', 'address_levels'])
c = shapely.get_coordinates(shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)))
x, y = tm2.transform(c[:, 0], c[:, 1])
xy = np.column_stack([x - ORIGIN[0], ORIGIN[1] - y])
NUM = {c: n for n, c in enumerate('一二三四五六七八九', 1)}
def storey(u):
    """「十二樓之３」→ 12"""
    m = re.match(r'^([一二三四五六七八九十]+|\d+)[樓F]', u or '')
    if not m: return 1
    s = m[1]
    if s.isdigit(): return int(s)
    if '十' not in s: return NUM.get(s[0], 1)
    a, b = s.split('十', 1)
    return NUM.get(a, 1) * 10 + NUM.get(b, 0)
spots = {}
for (x, z), street, number, unit, lv in zip(np.round(xy, 1).tolist(), t['street'].to_pylist(), t['number'].to_pylist(), t['unit'].to_pylist(), t['address_levels'].to_pylist()):
    if not (X0 + 12 < x < X1 - 12 and Z0 + 12 < z < Z1 - 12): continue
    s = unicodedata.normalize('NFKC', (street or '') + (number or ''))
    d = re.findall(r'\d+', re.split(r'巷|弄|段|H-|G-', s)[-1])
    q = spots.setdefault((x, z), [(lv[1]['value'] if lv and len(lv) > 1 else '') + (street or ''), int(d[0]) if d else 0, 0, 0])
    q[2] += 1; q[3] = max(q[3], storey(unicodedata.normalize('NFKC', unit or '')))
P = np.array(list(spots)); meta = list(spots.values())
# 相距不到 1.5 m 的當成同一個門口
seen = np.zeros(len(P), bool); keep = []
kd = cKDTree(P)
for i, near in enumerate(kd.query_ball_point(P, 1.5)):
    if seen[i]: continue
    seen[near] = True; keep.append(i)
    meta[i][2] = sum(meta[q][2] for q in near); meta[i][3] = max(meta[q][3] for q in near)
P = P[keep]; meta = [meta[i] for i in keep]
kd = cKDTree(P)
covered = np.zeros(len(P), bool)
covered[np.unique(htree.query(shapely.points(P), predicate='dwithin', distance=1.2)[0])] = True
log('門口', len(P), '已經有房子', f'{covered.mean():.0%}')

# ── 同一條街的門牌連成一排：近的先連，每個點最多兩個鄰居而且要夠直；單雙號多半在路的兩側，算遠一點 ──
sid = {}
S = np.array([sid.setdefault(m[0], len(sid)) for m in meta]); odd = np.array([m[1] % 2 for m in meta])
pr = kd.query_pairs(13, output_type='ndarray')
pr = pr[S[pr[:, 0]] == S[pr[:, 1]]]
d = np.hypot(*(P[pr[:, 0]] - P[pr[:, 1]]).T) * np.where(odd[pr[:, 0]] == odd[pr[:, 1]], 1, 1.6)
pr = pr[(d < 13)][np.argsort(d[d < 13], kind='stable')]
link = [[] for _ in P]; up = list(range(len(P)))
def top(k):
    while up[k] != k: up[k] = up[up[k]]; k = up[k]
    return k
def straight(i, j):
    for m in link[i]:
        u, v = P[m] - P[i], P[j] - P[i]
        if u @ v > -0.9 * math.hypot(*u) * math.hypot(*v): return False
    return True
for i, j in pr.tolist():
    if len(link[i]) < 2 and len(link[j]) < 2 and top(i) != top(j) and straight(i, j) and straight(j, i):
        link[i].append(j); link[j].append(i); up[top(i)] = top(j)
runs, used = [], np.zeros(len(P), bool)
for i in range(len(P)):
    if used[i] or len(link[i]) > 1: continue
    chain, a = [], i
    while a is not None:
        used[a] = True; chain.append(a)
        a = next((m for m in link[a] if not used[m]), None)
    # 切成直線段：離兩端連線超過 1 m 就斷開
    while chain:
        n = len(chain)
        while n > 2:
            u = P[chain[n - 1]] - P[chain[0]]; q = P[chain[1:n - 1]] - P[chain[0]]
            if np.abs(q[:, 0] * u[1] - q[:, 1] * u[0]).max() < 1.0 * math.hypot(*u): break
            n -= 1
        runs.append(chain[:n]); chain = chain[n:]
log('排', len(runs))

# ── 蓋房子 ──
made, cells = [], {}   # 補上的房子與 24 m 的格子
def nearby(g):
    x0, z0, x1, z1 = g.bounds
    return {k for i in range(int(x0 // 24), int(x1 // 24) + 1) for j in range(int(z0 // 24), int(z1 // 24) + 1) for k in cells.get((i, j), ())}
def add(g, kind, levels):
    k = len(made); made.append((g, kind, levels))
    x0, z0, x1, z1 = g.bounds
    for i in range(int(x0 // 24), int(x1 // 24) + 1):
        for j in range(int(z0 // 24), int(z1 // 24) + 1): cells.setdefault((i, j), []).append(k)
def quad(o, u, v, s0, s1, d0, d1):
    """原點 o、沿街 u、朝前 v：沿街 s0～s1、前後 d0～d1 的矩形"""
    return shapely.Polygon([o + u * s0 + v * d0, o + u * s1 + v * d0, o + u * s1 + v * d1, o + u * s0 + v * d1])
def blockers(g):
    return [fixed[k] for k in tree.query(g, predicate='intersects')] + [made[k][0] for k in nearby(g) if made[k][0].intersects(g)]
def free(o, u, v, s0, s1, back, front):
    """這個面寬往前、往後各有多少空地：回傳離門牌最近的一段"""
    g = quad(o, u, v, s0 + 0.25, s1 - 0.25, -back, front)
    ban = []
    for b in blockers(g):
        q = shapely.get_coordinates(b.intersection(g))
        if len(q): d = (q - o) @ v; ban.append((d.min(), d.max()))
    at, best = -back, None
    for a, b in sorted(ban) + [(front, front)]:
        if a - at > 4.5:
            off = max(0.0, at - 0, 0 - a)   # 門牌到這段空地的距離
            if off < 5 and (best is None or off < best[0]): best = (off, at, a)
        at = max(at, b)
    return best and best[1:]
def toward(m, u):
    """最近的平行道路在哪一側；沒有就回傳 None。順便給路的方向"""
    q = rtree.query(shapely.Point(m).buffer(26), predicate='intersects')
    best = None
    for k in q:
        a, b = a_[k], b_[k]; l = math.hypot(*(b - a)) or 1; t = (b - a) / l
        s = min(l, max(0, (m - a) @ t)); w = a + t * s - m; d = math.hypot(*w)
        if u is not None and abs(t @ u) < 0.75: continue
        if best is None or d < best[0]: best = (d, w, t)
    return best
def lay(g, floors, support, small):
    """種類與樓層；DSM 是空的就回傳 None"""
    v = heights(g, 3)
    if not len(v): v = heights(g, 12)
    c = g.centroid
    hit = v[v > 2.3]
    if len(hit): h = float(np.percentile(hit, 55))
    elif not support: return None
    else: h = max(6.4, floors * 3.2)
    if floors > 5: h = max(h, floors * 3.1)
    a, land = g.area, class_at(c.x, c.y)
    if land == INDUSTRY and a > 160: kind = OFFICE if h > 13 else TIN
    elif h > 21: kind = TOWER
    elif a > 500: kind = TIN if h < 9 else SHOP
    else: kind = HOUSE
    # DSM 會量到旁邊的樹：小房子最多五層，街區以外最多三層
    if small and floors <= 5: h = min(h, 16 if land in (TOWN, INDUSTRY) else 9.6)
    return kind, int(min(45, max(1, round(h / FLOOR[kind]))))
SIZES = [(46, 34), (36, 26), (28, 20), (20, 15)]
def slab(m, u, v, alone):
    """依 DSM 的範圍放大：整塊都有高度、差不多高，而且空著"""
    for w, d in SIZES:
        for o in ((0, -d * 0.35), (0, 0), (-w * 0.3, -d * 0.35), (w * 0.3, -d * 0.35), (0, d * 0.35)) if alone else ((0, 0),):
            q = m + u * o[0] + v * o[1]
            g = quad(q, u, v, -w / 2, w / 2, -d / 2, d / 2)
            h = heights(g)
            if len(h) < (2 if alone else 3) or h.min() < 3 or np.ptp(h) > (max(1.6, h.mean() * 0.2) if alone else 1.1): continue
            if alone and len(kd.query_ball_point(q, math.hypot(w, d) / 2)) > 3: continue
            if blockers(g): continue
            return g
    return None
rnd = random.Random(7)
count = dict(排屋=0, 獨棟=0, 大型=0, 屋頂=0, 放不下=0, 沒有實測=0)
for run in sorted(runs, key=lambda r: -len(r)):
    if all(covered[i] for i in run): continue
    q = P[run]; n = len(run)
    if n > 1: u = q[-1] - q[0]; u = u / math.hypot(*u); m = q.mean(0)
    else: u, m = None, q[0]
    r = toward(m, u)
    if u is None:
        if r is None: u = np.array([1.0, 0.0])
        else: u = r[2]
    v = np.array([-u[1], u[0]])
    sure = True
    if r is not None and r[0] > 1: v = v if v @ r[1] > 0 else -v
    else:
        # 沒有畫出來的巷子：同一條街的對號在對面，那一側是門口
        o = [k for k in kd.query_ball_point(m, 18) if S[k] == S[run[0]] and odd[k] != odd[run[0]] and k not in run]
        if o: w = P[o].mean(0) - m; v = v if v @ w > 0 else -v
        else: sure = False
    if n <= 2 and not covered[run[0]]:
        g = slab(m, u, v, True)
        if g is not None:
            f = lay(g, max(meta[i][3] for i in run), False, False)
            if f: add(g, *f); count['大型'] += 1; continue
    s = (q - m) @ u; e = float(np.mean((q - m) @ v))
    gap = float(np.clip(np.median(np.diff(s)), 3.6, 9)) if n > 1 else 9
    lots, s0 = [], None
    for k in range(n):
        lo = s[k] - gap / 2 if k == 0 else max((s[k - 1] + s[k]) / 2, s[k] - 6)
        hi = s[k] + gap / 2 if k == n - 1 else min((s[k] + s[k + 1]) / 2, s[k] + 6)
        if not covered[run[k]] and hi - lo > 2: lots.append((lo, hi, run[k]))
    # 相連的二到五戶蓋成一棟
    groups = []
    for l in lots:
        if groups and groups[-1][-1][1] > l[0] - 0.4 and len(groups[-1]) < size: groups[-1].append(l)
        else: groups.append([l]); size = rnd.choice((2, 3, 3, 4, 5))
    base = m + v * e
    while groups:
        grp = groups.pop(0)
        s0, s1 = grp[0][0], grp[-1][1]
        mid = base + u * (s0 + s1) / 2
        back, front = 11.5, 4.5
        # 別排的門牌：一人一半，前面留巷子
        own = {l[2] for l in grp} | set(run)
        for k in kd.query_ball_point(mid, 20 + (s1 - s0) / 2):
            if k in own or covered[k]: continue
            w = P[k] - base; a, d = w @ u, w @ v
            if not s0 - 1 < a < s1 + 1 or abs(d) < 3: continue
            if d < 0: back = min(back, max(3.5, -d / 2))
            else: front = min(front, max(1.2, d / 2 - 2))
        if not sure: front = back = min(6.5, back)
        f = free(base, u, v, s0, s1, back, front)
        if f is None or f[1] - f[0] < 4.5:
            if len(grp) > 1: groups = [[l] for l in grp] + groups
            else: count['放不下'] += 1
            continue
        d0, d1 = f[0] + (0.3 if f[0] > -back else 0), f[1] - (0.2 if f[1] < front else 0)
        g = quad(base, u, v, s0, s1, d0, d1)
        # 靠邊的一點點重疊：縮到不碰為止
        hit = [b for b in blockers(g.buffer(-0.02)) if b.intersection(g).area > 0.35 * (d1 - d0)]
        if hit:
            if len(grp) > 1: groups = [[l] for l in grp] + groups; continue
            g = quad(base, u, v, s0 + 0.6, s1 - 0.6, d0 + 0.3, d1 - 0.3)
            if s1 - s0 < 3.4 or any(b.intersection(g).area > 0.4 for b in blockers(g)): count['放不下'] += 1; continue
        c = g.centroid
        if class_at(c.x, c.y) in (WATER, RAIL): continue
        t_ = lay(g, max(meta[l[2]][3] for l in grp), n >= 4, True)
        if t_ is None: count['沒有實測'] += len(grp); continue
        add(g, *t_); count['排屋' if n > 1 else '獨棟'] += 1
log('門牌補上', count)

# ── 沒有門牌的大屋頂：廠房、倉庫、學校 ──
jj, ii = np.nonzero(np.nan_to_num(tall) > 3.5)
X, Z = SX + ii * SC, SZ + jj * SC
ok = (X > X0 + 40) & (X < X1 - 40) & (Z > Z0 + 40) & (Z < Z1 - 40)
X, Z = X[ok], Z[ok]
land = cls[((Z - Z0) / CLS).astype(int), ((X - X0) / CLS).astype(int)]
ok = np.isin(land, (TOWN, INDUSTRY))
X, Z = X[ok], Z[ok]
pts = shapely.points(X, Z)
ok = np.ones(len(X), bool); ok[np.unique(tree.query(pts, predicate='dwithin', distance=6)[0])] = False
for x, z in zip(X[ok].tolist(), Z[ok].tolist()):
    p = shapely.Point(x, z)
    if any(made[k][0].distance(p) < 6 for k in nearby(p.buffer(6))): continue
    m = np.array([x, z]); r = toward(m, None)
    u = r[2] if r else np.array([1.0, 0.0])
    g = slab(m, u, np.array([-u[1], u[0]]), False)
    if g is None: continue
    f = lay(g, 1, False, False)
    if f: add(g, *f); count['屋頂'] += 1
log('全部補上', len(made), count)

# ── 輸出 ──
for t in tiles.values(): t['n'] = len(t['b'])
sky = np.fromfile(f'{OUT}/skyline.bin', '<i2').reshape(-1, 8)
city = json.load(open(f'{OUT}/city.json'))
sky = sky[:city.get('skylineBase', len(sky))]
city['skylineBase'] = len(sky)
more = []
town = cls.copy()
for g, kind, levels in made:
    c = g.centroid
    i, j = int((c.x - X0) // TILE), int((c.y - Z0) // TILE)
    ring = shapely.get_coordinates(shapely.geometry.polygon.orient(g))[:-1]
    tiles[i, j]['b'].append([kind, levels, *np.round((ring - [X0 + i * TILE, Z0 + j * TILE]) * 10).astype(int).ravel().tolist()])
    if levels * FLOOR[kind] >= (16 if CITY == 'hsinchu' else 23):
        a, b = ring[1] - ring[0], ring[2] - ring[1]
        more.append([c.x * 2, c.y * 2, np.hypot(*a) * 10, np.hypot(*b) * 10, math.atan2(a[1], a[0]) * 1e4, levels, kind, i * 64 + j])
    # 房子四周原本當成草地的，是街區
    u, w = int((c.x - X0) / CLS), int((c.y - Z0) / CLS)
    s = town[max(0, w - 3):w + 4, max(0, u - 3):u + 4]; s[(s == GRASS) | (s == SCRUB)] = TOWN
np.concatenate([sky, np.round(np.array(more or np.zeros((0, 8)))).astype('<i2')]).tofile(f'{OUT}/skyline.bin')
note = '補上的房子：各縣市門牌（OpenAddresses／Overture，CC BY 4.0）的位置、內政部 DSM 的高度'
if note not in city['source']: city['source'].append(note)
json.dump(city, open(f'{OUT}/city.json', 'w'), ensure_ascii=False, indent=1)
for (i, j), t in tiles.items():
    t['c'] = rle(town[j * N:(j + 1) * N, i * N:(i + 1) * N].ravel())
    json.dump(t, open(f'{OUT}/t/{i}_{j}.json', 'w'), separators=(',', ':'))
left = np.ones(len(P), bool); left[covered] = False
if made: left[np.unique(shapely.STRtree([m[0] for m in made]).query(shapely.points(P), predicate='dwithin', distance=6)[0])] = False
log('天際線多', len(more), f'棟；門牌附近沒有房子：{(~covered).mean():.1%} → {left.mean():.1%}；', f"街區 {sum(os.path.getsize(f'{OUT}/t/{f}') for f in os.listdir(OUT + '/t')) / 1e6:.1f} MB")
