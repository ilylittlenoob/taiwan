"""
把輪廓資料漏掉的房子補進街區：public/levels/<城市>/t/*.json 與 skyline.bin。用法：python3 tools/infill.py [城市，預設 hsinchu]
在 build-city.py、bake-city.mjs 之後執行（讀整理後的 roads.json，路網不會變）。可以重跑：每格的 n 是原本的棟數，之後的都是這裡補的。

來源輪廓（OSM 與衛星辨識）漏掉三、四成的房子，但門牌幾乎是完整的，DSM − DTM 也量得到那裡有東西：
  1. 沒有落在建築裡的門牌，沿著同一條街連成一排，每戶的面寬是到鄰居的一半，前後退到道路、別的房子或後排的一半為止
  2. 單獨的門牌依 DSM 的範圍放大成廠房、公寓、大樓
  3. 街區與工業區裡，DSM 上又大又平、沒有輪廓也沒有門牌的屋頂
需要 pyarrow shapely pyproj numpy scipy（和 build-city.py 相同，另加 scipy）
"""
import base64, gzip, json, math, os, sys, time
import numpy as np
import pyarrow.parquet as pq
import shapely
from pyproj import Transformer
from infill_core import FLOOR, fill, read_doors

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CITY = sys.argv[1] if len(sys.argv) > 1 else 'hsinchu'
CFG = json.load(open(f'{ROOT}/src/city/cities.json'))[CITY]
OUT = f'{ROOT}/public/levels/{CITY}'
TILE, CLS = 500, 4
X0, Z0, X1, Z1 = CFG['bounds']
ORIGIN = tuple(map(float, CFG['origin']))
GRASS, TOWN, INDUSTRY, WATER, SCRUB, RAIL = 0, 1, 2, 8, 12, 15   # 和 build-city.py 相同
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
# ── 門牌：同一個位置的各樓層併成一點 ──
tm2 = Transformer.from_crs('EPSG:4326', '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs', always_xy=True)
t = pq.read_table(f'{ROOT}/data/overture/{CITY}/address.parquet', columns=['geometry', 'street', 'number', 'unit', 'address_levels'])
c = shapely.get_coordinates(shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)))
x, y = tm2.transform(c[:, 0], c[:, 1])
xy = np.column_stack([x - ORIGIN[0], ORIGIN[1] - y])
xy = np.round(xy, 1)
ok = (xy[:, 0] > X0 + 12) & (xy[:, 0] < X1 - 12) & (xy[:, 1] > Z0 + 12) & (xy[:, 1] < Z1 - 12)
spots = read_doors(xy[ok], *([v for v, k in zip(t[c].to_pylist(), ok) if k] for c in ('street', 'number', 'unit', 'address_levels')))
def class_many(x, z): return cls[np.clip(((z - Z0) / CLS).astype(int), 0, NJ * N - 1), np.clip(((x - X0) / CLS).astype(int), 0, NI * N - 1)]
made, count, (P, covered) = fill(spots, houses, np.concatenate([roads, np.array(rail + marks, object)]), a_, b_, (SX, SZ, SC, tall), class_many, (TOWN, INDUSTRY, (WATER, RAIL)), (X0, Z0, X1, Z1), log)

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
    if levels * FLOOR[kind] >= (16 if CITY in ('hsinchu', 'neon') else 23):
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
