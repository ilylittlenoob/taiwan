"""
產生國道兩旁真實景觀的資料 public/levels/highway/scenery/：土地使用、建築輪廓與樓層。
先執行 python3 tools/fetch-scenery.py 下載 Overture Maps（由 OpenStreetMap 整理）。
需要 pip install pyarrow shapely pyproj numpy pillow

座標和國道相同：全島區域座標（公尺，x 向東、z 向南）。每 4 km 一格，只有路線兩側 2.2 km 內：
- x_z.bin  gzip，小端序：
    uint32 ×3      方塊數、輪廓數、輪廓頂點數
    uint8 400×400  土地使用（10 m，代號見 LAND 常數，src/levels/scenery/data.ts 相同）
    uint8 8×8      田地與街廓的方向（500 m 一格，0~255 為 0~90°）
    方塊（2 km 內的建築簡化成轉過角度的長方體）：u16 x、u16 z、u16 寬、u16 深（0.1 m）、u8 角度（0~255 為 0~180°）、u8 種類、u8 樓層
    輪廓（路旁 200 m 內的完整建築）：u8 種類、u8 樓層、u8 頂點數，接著 i16 頂點 x、z（0.1 m，相對於格子左上角）
- far.bin  整個西部 100 m 一格的土地使用（遠景的顏色與夜間的燈光）
- index.json  格子索引

輪廓資料漏掉的房子依門牌補成街屋（規則在 infill_core.py，和城市的 infill.py 相同），用全部 CPU 平行算，約 5 分鐘。
樓層：data/highway-dsm.bin.gz（tools/crop-dsm.mjs 由內政部 DSM 算出）有涵蓋的地方用實測高度，量不到的小房子跟鄰屋；
沒有涵蓋的地方用 OSM 的 building:levels 或 height，再不行依地區與建築大小推估。
"""
import gzip, json, math, os, shutil, sys, time
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely import STRtree
from shapely.geometry import LineString, box
from PIL import Image, ImageDraw
from pyproj import Transformer
from infill_core import fill, read_doors

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'data/overture/highway')
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, 'public/levels/highway/scenery')
T, CELL, N = 4000, 10, 400
NEAR, REACH, CLEAR = 200, 2050, 33   # 完整輪廓、簡化方塊的範圍；中心線兩側這麼近不放建築
GRASS, TOWN, INDUSTRY, PADDY, POND, CANE, BANANA, ORCHARD, FOREST, WATER, GRAVEL, PARK, SCRUB, CEMETERY, DRY, VERGE = range(16)
HOUSE, TOWER, TIN, OFFICE, TEMPLE, SCHOOL, SHOP, SHED = range(8)
t0 = time.time()
log = lambda *a: print(f'[{time.time() - t0:.0f}s]', *a, flush=True)
tm2 = Transformer.from_crs(4326, 3826, always_xy=True)
def project(c):
    x, y = tm2.transform(c[:, 0], c[:, 1])
    return np.column_stack([x - 250000, 2650000 - y])
def rnd(x, z, k=0):
    """位置決定的亂數，重跑結果相同"""
    v = np.sin(np.round(x) * 12.9898 + np.round(z) * 78.233 + k * 37.7) * 43758.5453
    return v - np.floor(v)

def load(name, *cols):
    t = pq.read_table(f'{SRC}/{name}.parquet', columns=['geometry', *cols])
    g = shapely.transform(shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)), project)
    return g, [t[c].to_pylist() for c in cols]

# ── 路線 ──
lines = []
for r in ('n1s', 'n3n'):
    p = np.array(json.load(open(f'{ROOT}/public/levels/highway/{r}.json'))['points'], float)[:, [0, 2]]
    d = np.gradient(p, axis=0); d /= np.linalg.norm(d, axis=1)[:, None]
    p = p + np.column_stack([d[:, 1], -d[:, 0]]) * 10   # 行車方向左側 10 m 是中央分隔
    lines += [LineString(p[i:i + 26]) for i in range(0, len(p) - 1, 25)]
tree = STRtree(lines)
def to_road(g):
    idx, dist = tree.query_nearest(g, return_distance=True, all_matches=False)
    out = np.empty(len(g)); out[idx[0]] = dist
    return out
gx, gz = np.meshgrid(np.arange(-90000, 90000, 500) + 250, np.arange(-190000, 260000, 500) + 250)
near = to_road(shapely.points(gx.ravel(), gz.ravel())) < REACH + 360
tiles = sorted({(int(x // T), int(z // T)) for x, z in zip(gx.ravel()[near], gz.ravel()[near])})
log('路線', len(lines), '格子', len(tiles))

# ── 土地使用 ──
KIND = {'residential': TOWN, 'commercial': TOWN, 'retail': TOWN, 'industrial': INDUSTRY, 'works': INDUSTRY, 'railway': INDUSTRY, 'orchard': ORCHARD, 'vineyard': ORCHARD, 'plant_nursery': ORCHARD, 'greenhouse_horticulture': DRY, 'allotments': DRY,
        'meadow': SCRUB, 'cemetery': CEMETERY, 'grave_yard': CEMETERY, 'park': PARK, 'garden': PARK, 'grass': GRASS, 'recreation_ground': PARK, 'golf_course': PARK, 'fairway': PARK, 'pitch': PARK, 'track': PARK, 'village_green': PARK,
        'school': TOWN, 'university': PARK, 'college': PARK, 'hospital': TOWN, 'construction': SCRUB, 'brownfield': SCRUB, 'greenfield': SCRUB, 'military': PARK, 'base': PARK, 'quarry': GRAVEL, 'farmyard': TOWN, 'plaza': TOWN,
        'forest': FOREST, 'wood': FOREST, 'scrub': SCRUB, 'grassland': SCRUB, 'wetland': SCRUB, 'shingle': GRAVEL, 'sand': GRAVEL, 'beach': GRAVEL, 'aquaculture': POND}
CROPS = {'rice': PADDY, '甘蔗': CANE, 'sugarcane': CANE, 'tea': ORCHARD, 'vegetable': DRY, 'vegetables': DRY, 'corn': DRY, 'pineapple': DRY, 'banana': BANANA, 'banana_plants': BANANA, 'pineapple_plants': DRY}
# 高樓多的地區：緯度、經度、半徑、公寓大樓最低與最高樓層、多大比例的大型建築是大樓
CITY = [(25.045, 121.52, 5500, 7, 20, .8), (25.06, 121.61, 2500, 8, 18, .7), (25.06, 121.49, 3500, 8, 24, .75), (25.0, 121.47, 5000, 9, 26, .75), (24.975, 121.54, 2500, 9, 24, .7), (24.955, 121.35, 2500, 12, 25, .7),
        (25.075, 121.375, 3500, 12, 24, .7), (25.0, 121.30, 4000, 9, 24, .65), (24.96, 121.22, 4000, 8, 20, .6), (24.91, 121.15, 2000, 7, 14, .5), (24.86, 121.21, 2000, 7, 14, .5), (24.81, 121.03, 3500, 11, 25, .7), (24.80, 120.97, 3000, 8, 20, .6), (24.78, 121.00, 2500, 7, 16, .5),
        (24.69, 120.90, 2500, 7, 16, .5), (24.56, 120.82, 1500, 6, 12, .4), (24.25, 120.72, 2500, 8, 18, .5), (24.165, 120.645, 3200, 16, 38, .85), (24.15, 120.68, 4500, 9, 24, .65), (24.12, 120.65, 3000, 12, 26, .65), (24.18, 120.60, 3000, 8, 18, .5), (24.24, 120.56, 2500, 6, 14, .4),
        (24.08, 120.54, 3000, 7, 15, .5), (23.96, 120.57, 2000, 6, 13, .45), (23.91, 120.685, 2000, 6, 13, .4), (23.71, 120.54, 1500, 6, 12, .4), (23.48, 120.45, 3500, 7, 18, .5), (23.31, 120.31, 1500, 6, 12, .35), (23.02, 120.24, 4500, 8, 20, .55), (22.99, 120.21, 4500, 8, 22, .55),
        (22.80, 120.30, 2000, 7, 16, .45), (22.725, 120.32, 3000, 9, 20, .6), (22.68, 120.31, 3500, 14, 32, .75), (22.63, 120.31, 4500, 11, 30, .75), (22.61, 120.35, 3000, 9, 20, .6), (22.67, 120.49, 2500, 7, 16, .45), (22.55, 120.54, 1800, 5, 10, .35)]
TOWNS = [(*project(np.array([[lo, la]]))[0], r) for la, lo, r, *_, p in CITY if p >= .5]
def lat_of(z): return 23.95 - z / 110800   # 只用來分農業區
def farm(kx, kz):
    """沒有標示作物的農地：依緯度分區，同一片大約 260 m 種一樣的"""
    x, z = (kx * .94 - kz * .34) * 260, (kx * .34 + kz * .94) * 260
    la = lat_of(z); q = rnd(kx, kz)
    if any(math.hypot(x - a, z - b) < r * .8 for a, b, r in TOWNS): return DRY if q < .45 else SCRUB   # 市區裡的農地多半是菜園與空地
    if la > 24.2: t = ((.9, PADDY), (1, DRY))
    elif la > 23.55: t = ((.74, PADDY), (.8, CANE), (1, DRY))
    elif la > 22.95: t = ((.5, PADDY), (.7, CANE), (.74, BANANA), (1, DRY))
    else: t = ((.36, PADDY), (.42, CANE), (.62, BANANA), (.84, ORCHARD), (1, DRY))
    return next(v for p, v in t if q <= p)
polys, vals, order = [], [], []
def add(g, v, rank):
    polys.append(g); vals.append(v); order.append(rank)
COVER = {'forest': FOREST, 'crop': -1, 'urban': TOWN, 'shrub': SCRUB, 'grass': GRASS, 'wetland': SCRUB, 'barren': GRAVEL, 'mangrove': FOREST}
isp = lambda g: shapely.get_type_id(g) in (3, 6)
g, (sub,) = load('land_cover', 'subtype')
for q, s in zip(g, sub):
    if isp(q) and s in COVER and s != 'barren': add(q, COVER[s], (0, 0 if s == 'crop' else 1, 0))
for name in ('land', 'land_use'):
    cols = ['class'] + (['source_tags'] if name == 'land_use' else [])
    g, c = load(name, *cols)
    area = shapely.area(g)
    for i, (q, k) in enumerate(zip(g, c[0])):
        if not isp(q): continue
        tags = dict(c[1][i] or []) if name == 'land_use' else {}
        crop = CROPS.get(tags.get('crop') or tags.get('trees') or tags.get('produce') or '')
        v = crop if crop is not None else -1 if k == 'farmland' else KIND.get(k)
        if v is not None: add(q, v, (1, 0, -area[i]))
g, (cl,) = load('water', 'class')
area = shapely.area(g)
WIDTH = {'river': 14, 'canal': 8, 'drain': 5, 'ditch': 4, 'stream': 6}
for q, k, a in zip(g, cl, area):
    if isp(q):
        if k in ('ocean', 'swimming_pool', 'reflecting_pool', 'cape', 'bay'): continue
        c = q.representative_point() if a > 0 else None
        if k == 'river' and a > 2e4:
            add(q, GRAVEL, (2, 0, -a)); add(q.buffer(-45), WATER, (2, 1, 0))   # 平時水面只佔河床一部分
        else: add(q, POND if c is not None and k in ('pond', 'fishpond', 'salt_pond', 'water') and lat_of(c.y) < 23.75 and a > 900 else WATER, (3, 0, 0))
    elif shapely.get_type_id(q) in (1, 5) and k in WIDTH and q.length > 60: add(q.buffer(WIDTH[k] / 2, quad_segs=1), WATER, (3, 1, 0))
rank = sorted(range(len(polys)), key=lambda i: order[i])
polys = np.array(polys, dtype=object)[rank]; vals = np.array(vals)[rank]
log('土地', len(polys))
ptree = STRtree(polys)

def paint(x0, z0, cell, nx, nz, ids):
    img = Image.new('L', (nx, nz), 255); draw = ImageDraw.Draw(img)
    for i in ids:
        v = int(vals[i]); v = 254 if v < 0 else v
        for p in getattr(polys[i], 'geoms', [polys[i]]):
            if p.is_empty or p.geom_type != 'Polygon': continue
            px = lambda r: list(map(tuple, (np.asarray(r.coords)[:, :2] - [x0, z0]) / cell - 0.5))
            if len(p.interiors) == 0: draw.polygon(px(p.exterior), fill=v); continue
            m = Image.new('1', img.size, 0); md = ImageDraw.Draw(m); md.polygon(px(p.exterior), fill=1)
            for h in p.interiors: md.polygon(px(h), fill=0)
            img.paste(v, mask=m)
    a = np.asarray(img).copy()
    zz, xx = np.nonzero(a == 254)
    if len(xx):
        wx, wz = x0 + (xx + 0.5) * cell, z0 + (zz + 0.5) * cell
        kx, kz = np.floor((wx * .94 + wz * .34) / 260).astype(int), np.floor((wz * .94 - wx * .34) / 260).astype(int)
        memo = {}
        a[zz, xx] = [memo.setdefault(k, farm(*k)) if k not in memo else memo[k] for k in zip(kx.tolist(), kz.tolist())]
    a[a == 255] = GRASS
    return a

# ── 建築 ──
g, (h, nf, sub, cl) = load('building', 'height', 'num_floors', 'subtype', 'class')
multi = shapely.get_type_id(g) == 6
g[multi] = [max(q.geoms, key=lambda p: p.area) for q in g[multi]]
ok = shapely.get_type_id(g) == 3
g = g[ok]; h, nf, sub, cl = [[v for v, k in zip(c, ok) if k] for c in (h, nf, sub, cl)]
area = shapely.area(g)
dist = to_road(g)
rect = shapely.oriented_envelope(g)
corner = shapely.get_coordinates(rect).reshape(-1, 5, 2) if (shapely.get_num_coordinates(rect) == 5).all() else None
if corner is None:
    good = shapely.get_num_coordinates(rect) == 5
    g, area, dist, rect = g[good], area[good], dist[good], rect[good]
    h, nf, sub, cl = [[v for v, k in zip(c, good) if k] for c in (h, nf, sub, cl)]
    corner = shapely.get_coordinates(rect).reshape(-1, 5, 2)
center = corner[:, :4].mean(1)
e1, e2 = corner[:, 1] - corner[:, 0], corner[:, 2] - corner[:, 1]
wide, deep = np.linalg.norm(e1, axis=1), np.linalg.norm(e2, axis=1)
angle = np.degrees(np.arctan2(e1[:, 1], e1[:, 0])) % 180
# 遠的小房子不放：看不到，省資料
keep = (dist > CLEAR) & (dist < REACH) & (area > np.where(dist < NEAR, 12, np.where(dist < 700, 28, np.where(dist < 1300, 60, 110))))
log('建築', len(g), '保留', int(keep.sum()), '路旁完整', int((keep & (dist < NEAR)).sum()))

low, high, big = np.full(len(g), 4), np.full(len(g), 8), np.full(len(g), .12)
for la, lo, r, a, b, p in reversed(CITY):
    x, z = project(np.array([[lo, la]]))[0]
    m = np.hypot(center[:, 0] - x, center[:, 1] - z) < r
    low[m], high[m], big[m] = a, b, p
BUILD = {'apartments': TOWER, 'house': HOUSE, 'detached': HOUSE, 'residential': HOUSE, 'terrace': HOUSE, 'semidetached_house': HOUSE, 'industrial': TIN, 'warehouse': TIN, 'temple': TEMPLE, 'shrine': TEMPLE, 'school': SCHOOL, 'university': SCHOOL, 'college': SCHOOL, 'kindergarten': SCHOOL, 'library': SCHOOL,
         'office': OFFICE, 'commercial': SHOP, 'retail': SHOP, 'hospital': OFFICE, 'hotel': TOWER, 'dormitory': TOWER, 'public': OFFICE, 'government': OFFICE, 'train_station': SHOP, 'parking': SCHOOL, 'shelter': SHED, 'toilets': SHED, 'roof': SHED, 'garage': SHED, 'carport': SHED, 'shed': SHED, 'greenhouse': SHED, 'farm_auxiliary': SHED, 'storage_tank': SHED}
Q1, Q2 = rnd(center[:, 0], center[:, 1]), rnd(center[:, 0], center[:, 1], 1)
def infer(i, land):
    a, q, p = area[i], Q1[i], Q2[i]
    kind = BUILD.get(cl[i] or '') if cl[i] else TEMPLE if sub[i] == 'religious' else TIN if sub[i] == 'industrial' else OFFICE if sub[i] == 'civic' else SCHOOL if sub[i] == 'education' else None
    town = land in (TOWN, PARK)
    if kind is None or (kind == HOUSE and a > 420 and sub[i] == 'residential' and big[i] > .3):
        if land == INDUSTRY: kind = OFFICE if q < .3 and a < 6000 else TIN
        elif a < 26: kind = SHED
        elif not town and a > 380: kind = TIN
        elif a > 320 and a < 3200 and p < big[i]: kind = TOWER
        elif a > 1500: kind = SHOP if big[i] > .3 else TIN
        else: kind = HOUSE
    if kind == TOWER and a > 5000: kind = SHOP
    if nf[i]: return kind, int(min(85, max(1, nf[i])))
    if h[i]: return kind, int(min(85, max(1, round(h[i] / 3.3))))
    if kind == TOWER: return kind, int(low[i] + (q ** 1.5) * (high[i] - low[i]))
    if kind in (SHED, TEMPLE): return kind, 1
    if kind == TIN: return kind, 1 + (a > 500) + (a > 3000 and q > .5)
    if kind == SCHOOL: return kind, 3 + (q > .6)
    if kind == OFFICE: return kind, 3 + int(q * (7 if big[i] > .5 else 4))
    if kind == SHOP: return kind, 2 + int(q * (5 if big[i] > .5 else 3))
    if not town: return kind, 1 + (q > .35) + (q > .8)
    return kind, (3 if big[i] > .4 else 2) + int(q * 3)

# ── 實測高度 ──
FLOOR = [3.2, 3.1, 5, 4.2, 5, 3.6, 3.8, 2.8]  # 和 src/city/tile.ts 相同
DSM = {}
if os.path.exists(f'{ROOT}/data/highway-dsm.bin.gz'):
    head, body = gzip.open(f'{ROOT}/data/highway-dsm.bin.gz').read().split(b'\n', 1)
    n = json.loads(head)['n']
    for k, key in enumerate(json.loads(head)['keys']): DSM[tuple(map(int, key.split('_')))] = np.frombuffer(body, np.uint8, n * n, k * n * n).reshape(n, n)
def measured(i):
    """屋頂高度（公尺）與量到的點數"""
    x0_, z0_, x1_, z1_ = shapely.bounds(g[i])
    if (int(center[i, 0] // T), int(center[i, 1] // T)) not in DSM: return None
    a, b = np.meshgrid(np.arange(math.ceil(x0_ / 20), math.floor(x1_ / 20) + 1), np.arange(math.ceil(z0_ / 20), math.floor(z1_ / 20) + 1))
    a, b = a.ravel(), b.ravel()
    if not len(a): return None
    core = shapely.buffer(g[i], -1.2)
    ok = shapely.contains_xy(g[i] if shapely.is_empty(core) else core, a * 20, b * 20)
    v = [t[q % 200, p % 200] for p, q in zip(a[ok].tolist(), b[ok].tolist()) if (t := DSM.get((p // 200, q // 200))) is not None]
    v = [q / 2 for q in v if q != 255]
    if not v: return None
    top = float(np.percentile(v, 65))
    return (top, len(v)) if top > 2.2 else None
rows = np.nonzero(keep)[0]
roof = {i: m for i in rows.tolist() if (m := measured(i))} if DSM else {}
small = [i for i in roof if area[i] < 350]
near_small = STRtree(shapely.points(center[small])) if small else None
def refit(i, kind, lv):
    """用實測或鄰屋的高度決定種類與樓層（規則和 build-city.py 相同）"""
    m, known = roof.get(i), bool(nf[i] or h[i])
    if kind in (SHED, TEMPLE) or near_small is None: return kind, lv, '推估'
    around = None
    if m is None:
        if known or kind not in (HOUSE, SHOP) or area[i] > 350: return kind, lv, '推估'
        q = near_small.query(shapely.points(center[i]), predicate='dwithin', distance=45)
        if not len(q): return kind, lv, '推估'
        q = sorted(q, key=lambda k: math.hypot(*(center[small[k]] - center[i])))[:5]
        around = float(np.median([roof[small[k]][0] for k in q]))
    elif known and m[1] < 3: return kind, lv, '推估'
    top = m[0] if m else around
    if kind == TIN and top > 15: kind = OFFICE
    if kind == HOUSE and top > 21: kind = TOWER
    if kind == TOWER and top < 17: kind = HOUSE if area[i] < 900 else SHOP
    return kind, int(min(85, max(1, round(top / FLOOR[kind])))), '實測' if m else '鄰屋'
use = dict(實測=0, 鄰屋=0, 推估=0)
if DSM: log('實測高度', len(roof), '棟；涵蓋', len(DSM), '格')

# ── 門牌：依格子分開，漏掉的房子在每一格裡各自補 ──
t = pq.read_table(f'{SRC}/address.parquet', columns=['geometry', 'street', 'number', 'unit', 'address_levels'])
c = np.round(project(shapely.get_coordinates(shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)))), 1)
key = np.floor(c / T).astype(int)
order = np.lexsort((key[:, 1], key[:, 0])); t = t.take(order); c = c[order]; key = key[order]
cut = np.concatenate([[0], np.nonzero(np.any(np.diff(key, axis=0), axis=1))[0] + 1, [len(c)]])
DOORS = {tuple(key[a].tolist()): (a, b) for a, b in zip(cut[:-1], cut[1:])}
gtree = STRtree(g)
log('門牌', len(c))
MARGIN = 80
def missing(at, land):
    """這一格補上的房子：[(輪廓, 種類, 樓層)]"""
    if at not in DOORS: return [], None
    a, b = DOORS[at]; q = t.slice(a, b - a)
    x0, z0 = at[0] * T, at[1] * T
    spots = read_doors(c[a:b], *(q[k].to_pylist() for k in ('street', 'number', 'unit', 'address_levels')))
    zone = box(x0 - MARGIN, z0 - MARGIN, x0 + T + MARGIN, z0 + T + MARGIN)
    road = [shapely.buffer(lines[k], CLEAR) for k in tree.query(zone)]
    # 實測高度：四周各多一塊
    m = 10
    tall = np.full((200 + 2 * m, 200 + 2 * m), np.nan)
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            s = DSM.get((at[0] + i, at[1] + j))
            if s is None: continue
            v = np.where(s == 255, np.nan, s / 2.0)
            u0, u1, w0, w1 = max(0, m + i * 200), min(200 + 2 * m, m + i * 200 + 200), max(0, m + j * 200), min(200 + 2 * m, m + j * 200 + 200)
            tall[w0:w1, u0:u1] = v[w0 - m - j * 200:w1 - m - j * 200, u0 - m - i * 200:u1 - m - i * 200]
    many = lambda x, z: land[np.clip(((z - z0) / CELL).astype(int), 0, N - 1), np.clip(((x - x0) / CELL).astype(int), 0, N - 1)]
    made, count, (P, had) = fill(spots, g[np.sort(gtree.query(zone))], np.array(road, object), np.zeros((0, 2)), np.zeros((0, 2)), (x0 - m * 20, z0 - m * 20, 20, tall), many, (TOWN, INDUSTRY, (WATER, POND)), (x0, z0, x0 + T, z0 + T))
    near = np.zeros(len(P), bool)
    if made: near[np.unique(STRtree([v[0] for v in made]).query(shapely.points(P), predicate='dwithin', distance=6)[0])] = True
    return made, (len(P), int(had.sum()), int((had | near).sum()))

shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
where = {}
for i in np.nonzero(keep)[0]: where.setdefault((int(center[i, 0] // T), int(center[i, 1] // T)), []).append(i)
def build(at):
    ti, tj = at
    floors, use, data = [], dict(實測=0, 鄰屋=0, 推估=0), None
    x0, z0 = ti * T, tj * T
    land = paint(x0, z0, CELL, N, N, sorted(ptree.query(box(x0, z0, x0 + T, z0 + T))))
    mine = where.get((ti, tj), [])
    added, doors = missing(at, land)
    # 太遠的小房子不放（和下面 keep 的規則相同）
    if added:
        ds = to_road(np.array([v[0] for v in added], object))
        added = [(v, float(d)) for v, d in zip(added, ds) if CLEAR < d < REACH and v[0].area > (12 if d < NEAR else 28 if d < 700 else 60 if d < 1300 else 110)]
    # 沒有標示、但房子密集的地方是街區
    dense = Image.new('L', (N, N), 0); dd = ImageDraw.Draw(dense)
    for u, v in [(center[i] - [x0, z0]) / CELL for i in mine] + [((v[0].centroid.x - x0) / CELL, (v[0].centroid.y - z0) / CELL) for v, _ in added]:
        dd.ellipse([u - 2.5, v - 2.5, u + 2.5, v + 2.5], fill=1)
    land[(np.asarray(dense) == 1) & np.isin(land, (GRASS, SCRUB, FOREST, DRY))] = TOWN
    # 路旁 26 m 是邊坡的草
    v = Image.new('L', (N, N), 0); dv = ImageDraw.Draw(v)
    for k in tree.query(box(x0 - 50, z0 - 50, x0 + T + 50, z0 + T + 50)):
        dv.line(list(map(tuple, (np.asarray(lines[k].coords) - [x0, z0]) / CELL)), fill=1, width=6)
    land[np.asarray(v) == 1] = VERGE
    # 街廓與田地的方向：500 m 內建築外框方向的平均
    ang = np.zeros((8, 8), np.uint8)
    if mine:
        m = np.array(mine); w = np.sqrt(area[m]); a4 = np.radians(angle[m] * 4)
        bi, bj = np.clip((center[m, 0] - x0) // 500, 0, 7).astype(int), np.clip((center[m, 1] - z0) // 500, 0, 7).astype(int)
        cs = np.zeros((8, 8, 2)); np.add.at(cs, (bj, bi), np.column_stack([np.cos(a4), np.sin(a4)]) * w[:, None])
        whole = cs.sum((0, 1)); cs[np.hypot(cs[..., 0], cs[..., 1]) < 20] = whole
        ang = np.round((np.degrees(np.arctan2(cs[..., 1], cs[..., 0])) / 4 % 90) / 90 * 256).astype(int) % 256
    boxes, heads, verts = [], [], []
    for i in mine:
        cx, cz = center[i] - [x0, z0]
        kind, lv = infer(i, land[int(cz // CELL), int(cx // CELL)])
        kind, lv, how = refit(i, kind, lv); use[how] += 1
        floors.append((kind, lv))
        ring = None
        if dist[i] < NEAR:
            s = shapely.simplify(shapely.Polygon(shapely.get_exterior_ring(g[i])), 0.6)
            if s.geom_type == 'Polygon' and s.is_valid and 4 <= len(s.exterior.coords) <= 200: ring = np.asarray(s.exterior.coords)[:-1]
        if ring is not None:
            heads.append((kind, lv, len(ring))); verts.append(np.round((ring - [x0, z0]) * 10).astype(np.int16))
        else: boxes.append((round(cx * 10), round(cz * 10), min(65535, round(wide[i] * 10)), min(65535, round(deep[i] * 10)), int(angle[i] / 180 * 256) % 256, kind, lv))
    for (s, kind, lv), d in added:
        ring = shapely.get_coordinates(shapely.geometry.polygon.orient(s))[:-1]
        floors.append((kind, lv))
        if d < NEAR: heads.append((kind, lv, len(ring))); verts.append(np.round((ring - [x0, z0]) * 10).astype(np.int16)); continue
        u, w = ring[1] - ring[0], ring[2] - ring[1]
        cx, cz = ring.mean(0) - [x0, z0]
        if not (0 <= cx < T and 0 <= cz < T): continue
        boxes.append((round(cx * 10), round(cz * 10), round(math.hypot(*u) * 10), round(math.hypot(*w) * 10), int(math.degrees(math.atan2(u[1], u[0])) % 180 / 180 * 256) % 256, kind, lv))
    B = np.array(boxes, dtype=np.int64).reshape(-1, 7); H = np.array(heads, dtype=np.uint8).reshape(-1, 3)
    B = B[np.lexsort((B[:, 0] // 2500, B[:, 1] // 2500))]
    V = np.concatenate(verts) if verts else np.zeros((0, 2), np.int16)
    raw = np.array([len(B), len(H), len(V)], '<u4').tobytes() + land.astype(np.uint8).tobytes() + ang.astype(np.uint8).tobytes()
    raw += b''.join(B[:, k].astype('<u2').tobytes() for k in range(4)) + b''.join(B[:, k].astype(np.uint8).tobytes() for k in range(4, 7))
    raw += b''.join(H[:, k].tobytes() for k in range(3)) + V[:, 0].astype('<i2').tobytes() + V[:, 1].astype('<i2').tobytes()
    data = gzip.compress(raw, 9, mtime=0)
    open(f'{OUT}/{ti}_{tj}.bin', 'wb').write(data)
    return len(data), np.bincount(land.ravel(), minlength=16), floors, use, len(mine), len(added), doors
total, stat, floors, use, old, new, doors = 0, np.zeros(16, int), [], dict(實測=0, 鄰屋=0, 推估=0), 0, 0, np.zeros(3, int)
import multiprocessing
only = [tuple(map(int, k.split('_'))) for k in os.environ['ONLY'].split(',')] if 'ONLY' in os.environ else tiles   # 開發用：只算幾格
only = sorted(only, key=lambda k: -np.diff(DOORS.get(k, (0, 0)))[0])
with ProcessPoolExecutor(os.cpu_count(), mp_context=multiprocessing.get_context('fork')) as ex:
    for n, (a, b, c_, d, e, f, h_) in enumerate(ex.map(build, only)):
        total += a; stat += b; floors += c_; old += e; new += f
        for k in use: use[k] += d[k]
        if h_: doors += h_
        if n % 40 == 39: log(f'{n + 1}/{len(only)}')
log('原有建築', old, '補上', new, f'；門牌附近沒有房子：{1 - doors[1] / doors[0]:.1%} → {1 - doors[2] / doors[0]:.1%}')
log('樓層來源', use)
log('格子', len(tiles), f'{total / 1e6:.1f} MB', '土地 %', (stat / stat.sum() * 100).round(1).tolist())
F = np.array(floors)
for k in range(8): print('  種類', k, int((F[:, 0] == k).sum()), '平均樓層', F[F[:, 0] == k][:, 1].mean().round(1), '最高', F[F[:, 0] == k][:, 1].max())

# ── 遠景：整個西部 100 m ──
fx, fz, fw, fh = -88000, -128000, 1760, 3040
big_ = np.nonzero(shapely.area(polys) > 6000)[0]
far = paint(fx, fz, 100, fw, fh, big_)
open(f'{OUT}/far.bin', 'wb').write(gzip.compress(far.astype(np.uint8).tobytes(), 9, mtime=0))
json.dump({'source': ['Overture Maps Foundation（OpenStreetMap 貢獻者，ODbL；門牌 OpenAddresses／各縣市政府，CC BY 4.0；建築輪廓含 Zenodo 8174931，CC BY 4.0；地表覆蓋 ESA WorldCover，CC BY 4.0）'], 'size': T, 'cell': CELL, 'keys': [f'{i}_{j}' for i, j in tiles],
           'far': {'x': fx, 'z': fz, 'cell': 100, 'nx': fw, 'nz': fh}}, open(f'{OUT}/index.json', 'w'), ensure_ascii=False, separators=(',', ':'))
log('遠景', os.path.getsize(f'{OUT}/far.bin') // 1000, 'KB')
