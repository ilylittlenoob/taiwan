"""
每個 1 km 區塊屬於哪個縣市（讓產生工具可以只重建一個縣市）→ public/world/counties.json。
需要 data/overture/taiwan/division_area.parquet（Overture 的行政區界）。

  python3 tools/fetch-overture.py taiwan 119.9,21.85,122.1,25.35 divisions/division_area
  python3 tools/world/counties.py
"""
import json, os
import numpy as np, pyarrow.parquet as pq, shapely
from pyproj import Transformer
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
T = pq.read_table(f'{ROOT}/data/overture/taiwan/division_area.parquet', columns=['names', 'subtype', 'class', 'country', 'geometry']).to_pylist()
to = Transformer.from_crs(4326, 3826, always_xy=True)
out = {}
for r in T:
    if r['country'] != 'TW' or r['subtype'] != 'region' or r['class'] != 'land': continue
    g = shapely.transform(shapely.from_wkb(r['geometry']), lambda p: np.column_stack(to.transform(p[:, 0], p[:, 1])))
    g = shapely.intersection(g, shapely.box(143000, 2415000, 356000, 2805000))  # 本島與綠島、蘭嶼、龜山島；更遠的離島不收
    x0, y0, x1, y1 = np.floor(np.array(g.bounds) / 1000).astype(int)
    shapely.prepare(g)
    rows = {}
    for j in range(y0, y1 + 1):
        i = np.arange(x0, x1 + 1)
        hit = i[shapely.intersects(g, shapely.box(i * 1000, j * 1000, i * 1000 + 1000, j * 1000 + 1000))]
        if len(hit):  # 連續的合成 [起, 訖]
            cut = np.flatnonzero(np.diff(hit) > 1)
            rows[int(j)] = [[int(a), int(b)] for a, b in zip(hit[np.concatenate([[0], cut + 1])], hit[np.concatenate([cut, [len(hit) - 1]])])]
    out[r['names']['primary'].replace('台', '臺')] = rows
os.makedirs(f'{ROOT}/public/world', exist_ok=True)
json.dump(out, open(f'{ROOT}/public/world/counties.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print({k: sum(b - a + 1 for v in r.values() for a, b in v) for k, r in out.items()})
