"""
下載 OSM 的車道數、速限、轉向車道、轉向限制、停與讓的標誌，轉成關卡座標 → data/osm/lanes-<城市>.json（不提交）。
之後由 tools/build-lanes.mjs 對到路網上。需要 pip install pyproj。

用法：python3 tools/fetch-lanes.py <城市> …
"""
import sys, os, json, time, urllib.request, urllib.parse
from pyproj import Transformer
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
CRS = '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +units=m +no_defs'
to = Transformer.from_crs('EPSG:4326', CRS, always_xy=True)
back = Transformer.from_crs(CRS, 'EPSG:4326', always_xy=True)
HOSTS = ['https://overpass.kumi.systems/api/interpreter', 'https://overpass-api.de/api/interpreter']
TAGS = ['highway', 'name', 'oneway', 'lanes', 'lanes:forward', 'lanes:backward', 'maxspeed', 'turn:lanes', 'turn:lanes:forward', 'turn:lanes:backward', 'bridge', 'tunnel', 'layer']

def ask(q):
    # 伺服器常常忙線：每一塊下載成功就先存著，重跑時接著下載
    import hashlib, tempfile
    f = os.path.join(tempfile.gettempdir(), 'lanes-' + hashlib.md5(q.encode()).hexdigest() + '.json')
    if os.path.exists(f): return json.load(open(f))
    out = load(q)
    json.dump(out, open(f, 'w'))
    return out

def load(q):
    for t in range(60):
        try:
            r = urllib.request.Request(HOSTS[t % 6 == 5], urllib.parse.urlencode({'data': q}).encode(), {'User-Agent': 'taiwan-roads-tool'})
            return json.load(urllib.request.urlopen(r, timeout=120))['elements']
        except Exception as e:
            time.sleep(min(20, 4 + t))
    raise SystemExit('下載失敗')

def boxes(c):
    x0, z0, x1, z1 = c['bounds']; ox, oy = c['origin']; n = 3
    for i in range(n):
        for j in range(n):
            a = [x0 + (x1 - x0) * (i + k) / n for k in (0, 1)]; b = [z0 + (z1 - z0) * (j + k) / n for k in (0, 1)]
            p = [back.transform(x + ox, oy - z) for x in a for z in b]
            yield f"{min(q[1] for q in p):.5f},{min(q[0] for q in p):.5f},{max(q[1] for q in p):.5f},{max(q[0] for q in p):.5f}"

cities = json.load(open('src/city/cities.json'))
for city in sys.argv[1:]:
    c = cities[city]; ox, oy = c['origin']
    def at(lon, lat):
        x, y = to.transform(lon, lat); return [round(x - ox, 1), round(oy - y, 1)]
    ways, bans, signs = {}, {}, {}
    for box in boxes(c):
        for e in ask(f'''[out:json][timeout:240];
(way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$"][lanes]({box});
 way[highway~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street)(_link)?$"][maxspeed]({box}););out tags geom;
node[highway~"^(stop|give_way)$"]({box});out tags;node[highway~"^(stop|give_way)$"]({box});out skel;
relation[type=restriction]({box});out body geom;'''):
            if e['type'] == 'way': ways[e['id']] = {**{k: e['tags'][k] for k in TAGS if k in e['tags']}, 'p': [at(g['lon'], g['lat']) for g in e['geometry']]}
            elif e['type'] == 'node' and 'lat' in e: signs[e['id']] = at(e['lon'], e['lat'])
            elif e['type'] == 'relation':
                t = e['tags'].get('restriction', ''); m = {k: [q for q in e['members'] if q['role'] == k] for k in ('from', 'via', 'to')}
                if not t or any(len(v) != 1 for v in m.values()) or m['via'][0]['type'] != 'node': continue
                v = m['via'][0]
                # 接在路口的那一端往外 15 m 左右的點，用來認是哪一條路
                def leg(w):
                    g = [at(q['lon'], q['lat']) for q in w.get('geometry', []) if q]
                    if len(g) < 2: return None
                    n = at(v['lon'], v['lat'])
                    if (g[0][0] - n[0]) ** 2 + (g[0][1] - n[1]) ** 2 > (g[-1][0] - n[0]) ** 2 + (g[-1][1] - n[1]) ** 2: g.reverse()
                    return g[:3]
                f, o = leg(m['from'][0]), leg(m['to'][0])
                if f and o: bans[e['id']] = [t, at(v['lon'], v['lat']), f, o]
    json.dump({'ways': list(ways.values()), 'bans': list(bans.values()), 'signs': list(signs.values())}, open(f'data/osm/lanes-{city}.json', 'w'), ensure_ascii=False, separators=(',', ':'))
    print(city, len(ways), '條路', len(bans), '個轉向限制', len(signs), '個停讓標誌', flush=True)
