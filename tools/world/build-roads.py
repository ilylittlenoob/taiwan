"""
全島單一路網：data/overture/taiwan/segment.parquet → data/world/roads.npz（不提交）與 public/world/roads/main.bin。

  python3 tools/fetch-overture.py taiwan 119.9,21.85,122.1,25.35 transportation/segment
  python3 tools/world/build-roads.py

座標是 TWD97 TM2（EPSG:3826）。路段在 Overture 的 connector 切開，節點全島共用一套編號，所以跨縣市、跨區塊都接得起來；
只是通過、屬性又相同的節點會併掉。main.bin 是國道、快速道路、省道、縣道、鄉道與匝道，導航與全台地圖直接用；
巷弄留在 roads.npz，由各區的產生工具取用。
main.bin（deflate）：uint32 標頭長度、標頭 JSON、之後依序是各陣列，格式見 src/world/network.ts。
"""
import json, os, struct, sys, time, zlib
import numpy as np
import pyarrow as pa, pyarrow.parquet as pq, pyarrow.compute as pc
import shapely
from pyproj import Transformer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
SRC = f'{ROOT}/data/overture/taiwan/segment.parquet'
# 和城市關卡同一套等級：0 國道、1 快速道路、2 省道、3 縣道、4 鄉道與主要街道、5 一般街道、6 小巷、7 匝道
CLASS = {'motorway': 0, 'trunk': 1, 'primary': 2, 'secondary': 3, 'tertiary': 4, 'residential': 5, 'unclassified': 5, 'living_street': 6, 'service': 6}
MAIN = (0, 1, 2, 3, 4, 7)
SKIP = ('parking_aisle', 'driveway', 'alley', 'drive_through', 'emergency_access')
ISLAND = (143000, 2415000, 356000, 2805000)  # 只留台灣本島：東、北的範圍
T0 = time.time()
log = lambda *a: print(f'[{time.time() - T0:4.0f}s]', *a, flush=True)

t = pq.read_table(SRC, columns=['geometry', 'class', 'subtype', 'subclass', 'connectors', 'routes', 'road_flags', 'names', 'access_restrictions'])
t = t.filter(pc.and_(pc.equal(t['subtype'], 'road'), pc.is_in(t['class'], pa.array(list(CLASS)))))
sub = t['subclass'].to_pylist()
t = t.filter(pa.array([s not in SKIP for s in sub]))
log('道路', t.num_rows)
geo = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
xy, at = shapely.get_coordinates(geo, return_index=True)
first = np.searchsorted(at, np.arange(len(geo) + 1))
x, y = Transformer.from_crs(4326, 3826, always_xy=True).transform(xy[:, 0], xy[:, 1])
xy = np.column_stack([x, y])
cols = {k: t[k].to_pylist() for k in ('class', 'subclass', 'connectors', 'routes', 'road_flags', 'names', 'access_restrictions')}
log('座標轉換完成')

def oneway(rules):
    f = b = False
    for r in rules or []:
        w = r.get('when') or {}
        if r['access_type'] != 'denied' or w.get('mode') or w.get('using') or w.get('during') or w.get('vehicle') or w.get('recognized'): continue
        if w.get('heading') == 'backward': b = True
        if w.get('heading') == 'forward': f = True
    return 1 if b and not f else -1 if f and not b else 0

def spans(flags, kind):
    return [tuple(f['between'] or (0, 1)) for f in flags or [] if kind in f['values']]

names, name_id = [''], {'': 0}
def intern(s):
    if s not in name_id: name_id[s] = len(names); names.append(s)
    return name_id[s]

def refs_of(routes):
    """省道編號：國道 N1、省道 14甲…，同一段可能有好幾個"""
    out = []
    for r in routes or []:
        v, n = (r.get('ref') or '').strip(), (r.get('network') or '')
        if v: out.append({'TW:freeway': '國', 'TW:provincial': '台', 'TW:expressway': '台'}.get(n, '') + v)
    return ';'.join(sorted(set(out)))

nodes = {}
E = []  # [a, b, 等級, 旗標, 路名, 編號, 座標]
for i in range(len(geo)):
    p = xy[first[i]:first[i + 1]]
    if not (ISLAND[0] < p[0, 0] < ISLAND[2] and ISLAND[1] < p[0, 1] < ISLAND[3]): continue
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
    L = d[-1]
    if L < 0.05: continue
    c = CLASS[cols['class'][i]]
    if cols['subclass'][i] == 'link': c = 7
    way = oneway(cols['access_restrictions'][i])
    bridge, tunnel = spans(cols['road_flags'][i], 'is_bridge'), spans(cols['road_flags'][i], 'is_tunnel')
    nm = intern((cols['names'][i] or {}).get('primary') or ''); rf = intern(refs_of(cols['routes'][i]))
    con = sorted((min(1.0, max(0.0, k['at'])), k['connector_id']) for k in cols['connectors'][i])
    # 橋與隧道的起訖也要切開：節點用座標命名
    cut = {round(a, 7): cid for a, cid in con}
    for a in {round(v, 7) for s in bridge + tunnel for v in s}:
        if not any(abs(a - q) * L < 1 for q in cut): cut[a] = f'{i}@{a}'
    cut = sorted(cut.items())
    for (a, na), (b, nb) in zip(cut, cut[1:]):
        if (b - a) * L < 0.05: continue
        sa, sb = a * L, b * L
        m = (d > sa + 0.02) & (d < sb - 0.02)
        ends = [[np.interp(v, d, p[:, 0]), np.interp(v, d, p[:, 1])] for v in (sa, sb)]
        q = np.vstack([ends[0], p[m], ends[1]])
        mid = (a + b) / 2
        inside = lambda sp: any(u <= mid <= v for u, v in sp)
        f = (1 if way else 0) | (2 if inside(bridge) else 0) | (4 if inside(tunnel) else 0)
        ia, ib = (nodes.setdefault(k, len(nodes)) for k in (na, nb))
        if way < 0: ia, ib, q = ib, ia, q[::-1]
        E.append([ia, ib, c, f, nm, rf, q])
log('路段', len(E), '節點', len(nodes))

def merge(E):
    """只是通過的節點（兩段屬性相同、單行方向一致）併掉。主要道路和巷弄的接口要留著"""
    inc = {}
    for k, e in enumerate(E):
        inc.setdefault(e[0], []).append(k); inc.setdefault(e[1], []).append(k)
    for n, ks in inc.items():
        if len(ks) != 2 or ks[0] == ks[1]: continue
        a, b = E[ks[0]], E[ks[1]]
        if a is None or b is None or a[2:6] != b[2:6]: continue
        if a[3] & 1:
            if a[0] == n and b[1] == n: ks = ks[::-1]; a, b = b, a
            elif not (a[1] == n and b[0] == n): continue
        elif a[1] != n: a = [a[1], a[0], *a[2:6], a[6][::-1]]
        if b[0] != n: b = [b[1], b[0], *b[2:6], b[6][::-1]]
        if a[0] == b[1]: continue  # 繞一圈的不併
        new = [a[0], b[1], *a[2:6], np.vstack([a[6], b[6][1:]])]
        E[ks[0]], E[ks[1]] = new, None
        inc[b[1]] = [ks[0] if k == ks[1] else k for k in inc[b[1]]]
        inc[a[0]] = [ks[0] if k == ks[1] else k for k in inc[a[0]]]
    return [e for e in E if e is not None]
E = merge(E)
log('合併後', len(E))

def pack(E):
    remap = {}
    for e in E:
        for n in e[:2]: remap.setdefault(n, len(remap))
    return dict(a=np.array([remap[e[0]] for e in E], np.uint32), b=np.array([remap[e[1]] for e in E], np.uint32), cls=np.array([e[2] for e in E], np.uint8),
                flag=np.array([e[3] for e in E], np.uint8), name=np.array([e[4] for e in E], np.uint32), ref=np.array([e[5] for e in E], np.uint32),
                n=np.array([len(e[6]) for e in E], np.uint32), pts=np.vstack([e[6] for e in E]), nodes=len(remap))

os.makedirs(f'{ROOT}/data/world', exist_ok=True); os.makedirs(f'{ROOT}/public/world/roads', exist_ok=True)
all_ = pack(E)
np.savez_compressed(f'{ROOT}/data/world/roads.npz', names=np.array(names), **all_)
M = merge([list(e) for e in E if e[2] in MAIN])
for e in M:  # 導航與地圖用：誤差 0.5 m 以內的點拿掉
    e[6] = shapely.get_coordinates(shapely.simplify(shapely.linestrings(e[6]), 0.5))
m = pack(M)
used = np.unique(np.concatenate([m['name'], m['ref']])); back = np.zeros(len(names), np.uint32); back[used] = np.arange(len(used))
q = np.round(m['pts'] * 10).astype(np.int64)  # 0.1 m
start = np.concatenate([[0], np.cumsum(m['n'].astype(np.int64))[:-1]]).astype(np.int64)
delta = np.diff(q, axis=0, prepend=q[:1]); delta[start] = 0
# 每步超過 int16 的（3.2 km 以上的直線）補中間點太麻煩，直接用 int32；deflate 之後差不多大
head = json.dumps({'source': '© OpenStreetMap contributors（ODbL），Overture Maps Foundation', 'crs': 'EPSG:3826', 'edges': len(M), 'nodes': m['nodes'], 'points': len(q), 'names': [names[i] for i in used]}, ensure_ascii=False).encode()
head += b' ' * (-(len(head) + 4) % 4)
body = [m['a'], m['b'], back[m['name']], back[m['ref']], m['n'], q[start].astype(np.int32), delta[:, 0].astype(np.int32), delta[:, 1].astype(np.int32), m['cls'], m['flag']]
raw = struct.pack('<I', len(head)) + head + b''.join(v.astype(v.dtype.newbyteorder('<')).tobytes() for v in body)
z = zlib.compressobj(9, zlib.DEFLATED, -15); out = z.compress(raw) + z.flush()
open(f'{ROOT}/public/world/roads/main.bin', 'wb').write(out)
log(f'main.bin：{len(M)} 段、{m["nodes"]} 節點、{len(q)} 點，{len(out) / 1e6:.1f} MB')
