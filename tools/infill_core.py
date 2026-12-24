"""
補房子的核心（tools/infill.py 的城市街區、tools/build-scenery.py 的國道兩旁共用）：
沒有落在建築裡的門牌沿著街道排成街屋，DSM − DTM 量高度；街區裡又大又平、沒有輪廓的屋頂做成廠房。
"""
import math, random, re, unicodedata
import numpy as np
import shapely
from scipy.spatial import cKDTree

HOUSE, TOWER, TIN, OFFICE, TEMPLE, SCHOOL, SHOP, SHED = range(8)
FLOOR = [3.2, 3.1, 5, 4.2, 5, 3.6, 3.8, 2.8]   # 和 src/city/tile.ts 相同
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
def read_doors(xy, streets, numbers, units, levels):
    """同一個位置的各樓層併成一點：{(x, z): [街名, 號碼, 筆數, 最高樓層]}"""
    spots = {}
    for (x, z), street, number, unit, lv in zip(np.round(xy, 1).tolist(), streets, numbers, units, levels):
        s = unicodedata.normalize('NFKC', (street or '') + (number or ''))
        d = re.findall(r'\d+', re.split(r'巷|弄|段|H-|G-', s)[-1])
        q = spots.setdefault((x, z), [(lv[1]['value'] if lv and len(lv) > 1 else '') + (street or ''), int(d[0]) if d else 0, 0, 0])
        q[2] += 1; q[3] = max(q[3], storey(unicodedata.normalize('NFKC', unit or '')))
    return spots


def fill(spots, houses, extra, a_, b_, grid, class_many, codes, area, log=lambda *a: None):
    """
    spots：read_doors 的門牌；houses：已有的建築；extra：其他不可碰到的東西（道路、鐵路、地標）；a_、b_：道路線段的兩端（可以是空的）
    grid：(SX, SZ, SC, tall) 實測高度；class_many(x, z)：土地代號；codes：街區、工業區、不可蓋的代號；area：大屋頂只在這個範圍裡找
    回傳 [(輪廓, 種類, 樓層)]、統計、(門口, 是否已有房子)
    """
    SX, SZ, SC, tall = grid
    TOWN, INDUSTRY, BAN = codes
    X0, Z0, X1, Z1 = area
    fixed = np.concatenate([houses, extra])
    tree, htree = shapely.STRtree(fixed), shapely.STRtree(houses)
    rtree = shapely.STRtree(shapely.linestrings(np.stack([a_, b_], 1)) if len(a_) else [])
    class_at = lambda x, z: int(class_many(np.array([x]), np.array([z]))[0])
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

    P = np.array(list(spots), float).reshape(-1, 2); meta = list(spots.values())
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
            if class_at(c.x, c.y) in BAN: continue
            t_ = lay(g, max(meta[l[2]][3] for l in grp), n >= 4, True)
            if t_ is None: count['沒有實測'] += len(grp); continue
            add(g, *t_); count['排屋' if n > 1 else '獨棟'] += 1
    log('門牌補上', count)

    # ── 沒有門牌的大屋頂：廠房、倉庫、學校 ──
    jj, ii = np.nonzero(np.nan_to_num(tall) > 3.5)
    X, Z = SX + ii * SC, SZ + jj * SC
    ok = (X > X0 + 40) & (X < X1 - 40) & (Z > Z0 + 40) & (Z < Z1 - 40)
    X, Z = X[ok], Z[ok]
    land = class_many(X, Z)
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

    return made, count, (P, covered)
