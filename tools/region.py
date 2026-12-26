"""
Overpass 的 JSON → 和 Overture 相同欄位的 parquet，讓 build-city.py 可以直接用。由 tools/fetch-region.mjs 呼叫。
用法：python3 tools/region.py data/regions/<代號>

步道、階梯、自行車道、行人徒步區、農用道路、施工中與禁止汽車的路在這裡就不收。
"""
import json, math, os, sys
import pyarrow as pa
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import LineString, Point, Polygon, MultiPolygon
from shapely.ops import linemerge, polygonize

DIR = sys.argv[1]
osm = json.load(open(f'{DIR}/osm.json', encoding='utf8'))['elements']
setup = json.load(open(f'{DIR}/setup.json', encoding='utf8'))
os.makedirs(f'{DIR}/source', exist_ok=True)
CLASSES = {'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'service'}
NO = {'no', 'forestry', 'agricultural', 'emergency', 'bus', 'psv'}
out = {k: [] for k in ('segment', 'building', 'infrastructure', 'land', 'land_use', 'water', 'place')}
pts = lambda g: [(p['lon'], p['lat']) for p in g if p]

def shape(e):
    """面（way 或多邊形關係）；不是封閉的回傳線"""
    if e['type'] == 'way':
        p = pts(e.get('geometry') or [])
        if len(p) > 3 and p[0] == p[-1]: g = Polygon(p)
        elif len(p) > 1: g = LineString(p)
        else: return None
    else:
        rings = [LineString(pts(m['geometry'])) for m in e.get('members', []) if m.get('role') != 'inner' and len(m.get('geometry') or []) > 1]
        q = list(polygonize(linemerge(rings) if len(rings) > 1 else rings))
        if not q: return None
        g = MultiPolygon(q) if len(q) > 1 else q[0]
    return g if g.is_valid else g.buffer(0)

def number(v):
    try: return float(str(v).split(';')[0].replace('m', '').strip())
    except ValueError: return None

def cars(t):
    """汽車可以走"""
    for k in ('motorcar', 'motor_vehicle', 'vehicle', 'access'):
        if k in t: return t[k] not in NO
    return True

names = lambda t: {'primary': t.get('name:zh') or t.get('name') or ''}
used, roads = {}, []
for e in osm:
    t = e.get('tags') or {}
    h = t.get('highway', '')
    if e['type'] == 'way' and h.removesuffix('_link') in CLASSES and cars(t) and t.get('area') != 'yes' and 'construction' not in t and len(e.get('geometry') or []) > 1:
        roads.append(e)
        for n in e['nodes']: used[n] = used.get(n, 0) + 1
for e in roads:
    t = e['tags']; p = pts(e['geometry']); ids = e['nodes']
    c = t['highway'].removesuffix('_link')
    k = math.cos(math.radians(p[0][1]))
    s = [0.0]
    for a, b in zip(p, p[1:]): s.append(s[-1] + math.hypot((b[0] - a[0]) * k, b[1] - a[1]))
    if s[-1] <= 0: continue
    flags = [f for f, on in (('is_link', t['highway'].endswith('_link')), ('is_bridge', t.get('bridge', 'no') != 'no'), ('is_tunnel', t.get('tunnel', 'no') not in ('no', 'building_passage')), ('is_indoor', t.get('indoor') == 'yes')) if on]
    one = t.get('oneway', 'yes' if t.get('junction') in ('roundabout', 'circular') or c == 'motorway' else 'no')
    deny = {'yes': 'backward', '1': 'backward', 'true': 'backward', '-1': 'forward', 'reverse': 'forward'}.get(one)
    out['segment'].append({
        'subtype': 'road', 'class': c, 'subclass': {'driveway': 'driveway', 'parking_aisle': 'parking_aisle', 'drive-through': 'drive_through'}.get(t.get('service')),
        'road_flags': [{'values': flags, 'between': None}] if flags else None, 'rail_flags': None,
        'access_restrictions': [{'access_type': 'denied', 'when': {'heading': deny, 'mode': None, 'during': None}}] if deny else None,
        'routes': [{'ref': t['ref'], 'name': ''}] if t.get('ref') else None, 'names': names(t), 'geometry': wkb.dumps(LineString(p)),
        'connectors': [{'connector_id': str(n), 'at': q / s[-1]} for i, (n, q) in enumerate(zip(ids, s)) if i in (0, len(ids) - 1) or used[n] > 1],
    })
for e in osm:
    t = e.get('tags') or {}
    if e['type'] == 'node':
        g = wkb.dumps(Point(e['lon'], e['lat']))
        if t.get('highway') == 'traffic_signals': out['infrastructure'].append({'class': 'traffic_signals', 'geometry': g})
        k = 'convenience_store' if t.get('shop') == 'convenience' else {'restaurant': 'restaurant', 'cafe': 'cafe', 'fast_food': 'fast_food_restaurant'}.get(t.get('amenity'))
        if k: out['place'].append({'basic_category': k, 'confidence': 1.0, 'geometry': g})
        continue
    if t.get('railway') in ('rail', 'narrow_gauge') and e['type'] == 'way' and t.get('service') is None:
        g = shape(e)
        if g is not None: out['segment'].append({'subtype': 'rail', 'class': 'narrow_gauge', 'subclass': None, 'road_flags': None, 'rail_flags': [{'values': ['is_tunnel'], 'between': None}] if t.get('tunnel') == 'yes' else None, 'access_restrictions': None, 'routes': None, 'names': names(t), 'geometry': wkb.dumps(g if g.geom_type == 'LineString' else LineString(g.exterior.coords)), 'connectors': []})
        continue
    if not ({'building', 'landuse', 'natural', 'leisure', 'waterway', 'amenity'} & set(t)): continue
    g = shape(e)
    if g is None or g.is_empty: continue
    raw = wkb.dumps(g)
    if t.get('building', 'no') != 'no':
        if g.geom_type not in ('Polygon', 'MultiPolygon'): continue
        x0, y0, x1, y1 = g.bounds
        floors = number(t.get('building:levels'))
        out['building'].append({'class': None if t['building'] == 'yes' else t['building'], 'num_floors': int(floors) if floors else None, 'height': number(t.get('height')), 'is_underground': t.get('location') == 'underground',
                                'bbox': {'xmin': x0, 'ymin': y0, 'xmax': x1, 'ymax': y1}, 'geometry': raw})
    elif t.get('waterway') in ('river', 'stream', 'canal', 'ditch', 'drain') or t.get('natural') == 'water' or t.get('landuse') in ('reservoir', 'basin') or t.get('waterway') == 'riverbank':
        out['water'].append({'class': t.get('waterway') if g.geom_type == 'LineString' else t.get('water') or 'lake', 'geometry': raw})
    elif 'landuse' in t: out['land_use'].append({'class': {'farmyard': 'farmland', 'village_green': 'grass'}.get(t['landuse'], t['landuse']), 'geometry': raw})
    elif 'natural' in t: out['land'].append({'class': t['natural'], 'geometry': raw})
    elif t.get('leisure') or t.get('amenity') in ('school', 'university', 'college', 'hospital', 'grave_yard'): out['land_use'].append({'class': t.get('leisure') or t['amenity'], 'geometry': raw})
if not roads: raise SystemExit('這附近沒有開車可以走的路')
B = pa.binary()
FIELD = {
    'segment': [('subtype', pa.string()), ('class', pa.string()), ('subclass', pa.string()), ('road_flags', pa.list_(pa.struct([('values', pa.list_(pa.string())), ('between', pa.list_(pa.float64()))]))), ('rail_flags', pa.list_(pa.struct([('values', pa.list_(pa.string())), ('between', pa.list_(pa.float64()))]))),
                ('access_restrictions', pa.list_(pa.struct([('access_type', pa.string()), ('when', pa.struct([('heading', pa.string()), ('mode', pa.list_(pa.string())), ('during', pa.string())]))]))), ('routes', pa.list_(pa.struct([('ref', pa.string()), ('name', pa.string())]))),
                ('names', pa.struct([('primary', pa.string())])), ('geometry', B), ('connectors', pa.list_(pa.struct([('connector_id', pa.string()), ('at', pa.float64())])))],
    'building': [('class', pa.string()), ('num_floors', pa.int32()), ('height', pa.float64()), ('is_underground', pa.bool_()), ('bbox', pa.struct([(k, pa.float64()) for k in ('xmin', 'ymin', 'xmax', 'ymax')])), ('geometry', B)],
    'place': [('basic_category', pa.string()), ('confidence', pa.float64()), ('geometry', B)],
}
for k, rows in out.items(): pq.write_table(pa.Table.from_pylist(rows, schema=pa.schema(FIELD.get(k, [('class', pa.string()), ('geometry', B)]))), f'{DIR}/source/{k}.parquet')
# 名稱與地名：離中心最近的聚落
lat, lng = setup['start']
towns = sorted((math.hypot((e['lon'] - lng) * 0.91, e['lat'] - lat), e['tags']['name'], e['lat'], e['lon'], e['tags']['place']) for e in osm if e['type'] == 'node' and (e.get('tags') or {}).get('place') in ('city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'hamlet') and e['tags'].get('name'))
seen = set()
setup['places'] = [[n, a, b] for _, n, a, b, _ in towns if not (n in seen or seen.add(n))][:8]
if towns: setup['name'] = next((t for t in towns if t[4] in ('city', 'town')), towns[0])[1]
# 遊戲的車庫（虛構）放遠一點，玩家選的地點旁邊才是原本的樣子
def far(e):
    p = e['geometry'][len(e['geometry']) // 2]
    return abs(math.hypot((p['lon'] - lng) * 101500, (p['lat'] - lat) * 110700) - 1300)
quiet = [e for e in roads if e['tags']['highway'] in ('residential', 'unclassified', 'tertiary')] or roads
p = min(quiet, key=far)['geometry']
setup['start'] = [p[len(p) // 2]['lat'], p[len(p) // 2]['lon']]
json.dump(setup, open(f'{DIR}/setup.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
print('道路', len(roads), '建築', len(out['building']))
