"""
導航用的門牌與地點索引：public/levels/<城市>/address.txt、places.txt。用法：python3 tools/build-address.py [城市，預設 hsinchu]
先執行 python3 tools/fetch-overture.py hsinchu 120.90,24.68,121.13,24.87 addresses/address places/place
（門牌：新竹市、新竹縣政府，由 OpenAddresses／Overture 整理，CC BY 4.0；地點：Overture，CDLA-Permissive-2.0）。需要 pyarrow shapely pyproj numpy

address.txt：「#縣市 鄉鎮」（新竹只有「#鄉鎮」）之後每行一條路「路名<Tab>x,z<Tab>號,dx,dz;號,dx,dz…」，數字是 36 進位的公尺，座標同 city.json；「1-12」是 1 之 12。
places.txt：每行「名稱<Tab>x,z」，十進位公尺。
build-city.py 會重建整個資料夾，之後要再跑這支。
"""
import json, os, re, sys, unicodedata
import numpy as np
import pyarrow.parquet as pq
import shapely
from pyproj import Transformer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CITY = sys.argv[1] if len(sys.argv) > 1 else 'hsinchu'
SRC, OUT = f'{ROOT}/data/overture/{CITY}', f'{ROOT}/public/levels/{CITY}'
info = json.load(open(f'{OUT}/city.json'))
X0, Z0, X1, Z1 = info['bounds']
tm2 = Transformer.from_crs(4326, 3826, always_xy=True)
def points(t):
    c = shapely.get_coordinates(shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False)))
    x, y = tm2.transform(c[:, 0], c[:, 1])
    return np.round(x - info['origin']['x']).astype(int), np.round(info['origin']['y'] - y).astype(int)
inside = lambda x, z: X0 + 100 < x < X1 - 100 and Z0 + 100 < z < Z1 - 100
def b36(n):
    s, n, d = '-' if n < 0 else '', abs(int(n)), ''
    while True:
        n, r = divmod(n, 36); d = '0123456789abcdefghijklmnopqrstuvwxyz'[r] + d
        if not n: return s + d

# 新竹縣的原始資料裡「巷、弄、號」變成 G-、H-、I-（字碼轉換遺留）
CODE = {'G-': '巷', 'H-': '弄', 'I-': '號'}
def clean(s):
    s = re.sub(r'[GHI]-', lambda m: CODE[m[0]], unicodedata.normalize('NFKC', s or ''))
    return re.sub(r'\s+', '', s).replace('臺', '台')

t = pq.read_table(f'{SRC}/address.parquet')
xs, zs = points(t)
towns, bad = {}, 0
for street, number, levels, x, z in zip(t['street'].to_pylist(), t['number'].to_pylist(), t['address_levels'].to_pylist(), xs.tolist(), zs.tolist()):
    if not inside(x, z): continue
    m = re.match(r'^(.+?)(\d+(?:之\d+)*)(?:號|$)', clean(street) + clean(number))
    if not m or len(levels) < 2: bad += 1; continue
    town = clean(levels[1]['value']).replace('頭份鎮', '頭份市')
    # 新竹以外寫成「縣市 區」：一張地圖裡有好幾個縣市
    if CITY != 'hsinchu': town = f"{clean(levels[0]['value'])} {town}"
    towns.setdefault(town, {}).setdefault(m[1], {}).setdefault(m[2].replace('之', '-'), (x, z))
lines, total = [], 0
key = lambda n: [int(v) for v in n.split('-')]
for town in sorted(towns):
    lines.append('#' + town)
    for street in sorted(towns[town]):
        q = towns[town][street]; px, pz = next(iter(q.values())); total += len(q)
        lines.append(f'{street}\t{b36(px)},{b36(pz)}\t' + ';'.join(f'{n},{b36(q[n][0] - px)},{b36(q[n][1] - pz)}' for n in sorted(q, key=key)))
open(f'{OUT}/address.txt', 'w').write('\n'.join(lines) + '\n')
print('門牌', total, '路名', len(lines) - len(towns), '看不懂', bad, f'{os.path.getsize(OUT + "/address.txt") / 1e6:.1f} MB')

t = pq.read_table(f'{SRC}/place.parquet', columns=['geometry', 'names', 'confidence'])
xs, zs = points(t)
seen, rows = set(), []
for n, c, x, z in sorted(zip(t['names'].to_pylist(), t['confidence'].to_pylist(), xs.tolist(), zs.tolist()), key=lambda r: -(r[1] or 0)):
    name = re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', (n or {}).get('primary') or '')).strip().replace('臺', '台')
    k = (name, x // 150, z // 150)
    if (c or 0) < .6 or not 2 <= len(name) <= 24 or not inside(x, z) or k in seen: continue
    seen.add(k); rows.append(f'{name}\t{x},{z}')
open(f'{OUT}/places.txt', 'w').write('\n'.join(rows) + '\n')
print('地點', len(rows), f'{os.path.getsize(OUT + "/places.txt") / 1e6:.1f} MB')
