"""
找出不開放汽車的路段 → public/levels/<城市>/nocar.json。快速傳送、選地址出發不會把車放在這些路上。
用法：python3 tools/build-nocar.py <城市>（在 bake-city.mjs 之後；路網重做過就要重跑）。需要 pip install pyarrow shapely pyproj numpy

步道、階梯、自行車道、施工中的路在 build-city.py 就沒有收進路網，這裡只處理「一般道路但禁止汽車」的路段。
"""
import json, os, sys
import numpy as np
import pyarrow.parquet as pq
import shapely
import shapely.ops
from pyproj import Transformer
from shapely import wkb, STRtree
from shapely.geometry import LineString

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CITY = sys.argv[1]
OUT = f'{ROOT}/public/levels/{CITY}'
info, roads = json.load(open(f'{OUT}/city.json')), json.load(open(f'{OUT}/roads.json'))
tm2 = Transformer.from_crs('EPSG:4326', '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs', always_xy=True)
CARS = {'car', 'vehicle', 'motor_vehicle'}

def shut(r):
    """各段禁止汽車的範圍 [(起, 迄)]（0～1）"""
    rules = r['access_restrictions'] or []
    ok = any(a['access_type'] != 'denied' and CARS & set((a.get('when') or {}).get('mode') or []) for a in rules)
    out = []
    for a in rules:
        w = {k: v for k, v in (a.get('when') or {}).items() if v}
        if a['access_type'] != 'denied' or set(w) - {'mode'}: continue
        if CARS & set(w.get('mode') or []) or (not w and not ok): out.append(tuple(a.get('between') or (0, 1)))
    return out

bad = []
for r in pq.read_table(f'{ROOT}/data/overture/{CITY}/segment.parquet').to_pylist():
    if r['subtype'] != 'road': continue
    spans = [(0, 1)] if r['class'] == 'unknown' else shut(r)
    if not spans: continue
    g = shapely.transform(wkb.loads(r['geometry']), lambda c: np.column_stack([np.subtract(tm2.transform(c[:, 0], c[:, 1])[0], info['origin']['x']), np.subtract(info['origin']['y'], tm2.transform(c[:, 0], c[:, 1])[1])]))
    bad += [shapely.ops.substring(g, a, b, normalized=True) for a, b in spans if b > a]
tree = STRtree(bad)
out = []
for k, e in enumerate(roads['edges']):
    line = LineString(np.array(e[5], float).reshape(-1, 3)[:, :2] / 10)
    # 整段都貼著禁止汽車的路才算（路口相接的不算）
    pts = [line.interpolate(q, normalized=True) for q in (0.2, 0.4, 0.6, 0.8)]
    near = [min((bad[i].distance(p) for i in tree.query(p, predicate='dwithin', distance=2.5)), default=9) for p in pts]
    if max(near) < 2.5 and line.length > 1: out.append(k)
json.dump({'edges': len(roads['edges']), 'nocar': out}, open(f'{OUT}/nocar.json', 'w'), separators=(',', ':'))
print(CITY, '不開放汽車的路段', len(out), '／', len(roads['edges']))
