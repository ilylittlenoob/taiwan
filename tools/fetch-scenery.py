"""
下載國道兩旁景觀用的 Overture Maps 資料到 data/overture/highway/（建築、門牌、土地使用、水域、土地、地表覆蓋）。
建築與門牌只留兩條路線（public/levels/highway/*.json）兩側 2.2 km 內的；其餘是整個西部。
需要 pip install pyarrow numpy pillow pyproj

用法：python3 tools/fetch-scenery.py [種類 ...]
"""
import importlib.util, json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import pyarrow as pa, pyarrow.compute as pc, pyarrow.parquet as pq
from PIL import Image, ImageDraw
from pyproj import Transformer

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'data/overture/highway')
BOX = (120.15, 22.4, 121.85, 25.2)
CELL = 0.002  # 度，約 200 m
spec = importlib.util.spec_from_file_location('overture', os.path.join(ROOT, 'tools/fetch-overture.py'))
ov = importlib.util.module_from_spec(spec); spec.loader.exec_module(ov)


def corridor():
    """兩條路線兩側 2.2 km 的遮罩（經緯度格子）"""
    back = Transformer.from_crs(3826, 4326, always_xy=True)
    w, h = [int((BOX[i + 2] - BOX[i]) / CELL) + 1 for i in (0, 1)]
    img = Image.new('1', (w, h)); d = ImageDraw.Draw(img)
    for r in ('n1s', 'n3n'):
        j = json.load(open(f'{ROOT}/public/levels/highway/{r}.json'))
        p = np.array(j['points'], float)[::20]
        lon, lat = back.transform(p[:, 0] + j['origin']['x'], j['origin']['y'] - p[:, 2])
        for x, y in zip((lon - BOX[0]) / CELL, (lat - BOX[1]) / CELL): d.ellipse([x - 12, y - 11, x + 12, y + 11], fill=1)
    return np.array(img)


def fetch(theme, typ, cols, mask):
    def meta(f):
        pf = pq.ParquetFile(ov.HF(*f)); m = pf.metadata
        ix = {m.schema.column(i).path: i for i in range(m.num_columns)}
        hit = []
        for g in range(m.num_row_groups):
            st = lambda c: m.row_group(g).column(ix['bbox.' + c]).statistics
            x0, x1, y0, y1 = st('xmin').min, st('xmax').max, st('ymin').min, st('ymax').max
            if x0 > BOX[2] or x1 < BOX[0] or y0 > BOX[3] or y1 < BOX[1]: continue
            if mask is not None:
                i0, i1 = [int(np.clip((v - BOX[0]) / CELL, 0, mask.shape[1] - 1)) for v in (x0, x1)]
                j0, j1 = [int(np.clip((v - BOX[1]) / CELL, 0, mask.shape[0] - 1)) for v in (y0, y1)]
                if not mask[j0:j1 + 1, i0:i1 + 1].any(): continue
            hit.append((f, g))
        return hit
    files = ov.ls(theme, typ)
    with ThreadPoolExecutor(32) as ex: jobs = [j for h in ex.map(meta, files) for j in h]
    print(typ, '區段', len(jobs), flush=True)
    def read(j):
        t = pq.ParquetFile(ov.HF(*j[0]), buffer_size=0).read_row_group(j[1], columns=cols)
        b = lambda c: pc.struct_field(t['bbox'], c).to_numpy()
        x0, x1, y0, y1 = b('xmin'), b('xmax'), b('ymin'), b('ymax')
        k = (x0 <= BOX[2]) & (x1 >= BOX[0]) & (y0 <= BOX[3]) & (y1 >= BOX[1])
        if mask is not None:
            i = np.clip(((x0 + x1) / 2 - BOX[0]) / CELL, 0, mask.shape[1] - 1).astype(int)
            q = np.clip(((y0 + y1) / 2 - BOX[1]) / CELL, 0, mask.shape[0] - 1).astype(int)
            k &= mask[q, i]
        return t.filter(pa.array(k))
    with ThreadPoolExecutor(8) as ex: return pa.concat_tables(list(ex.map(read, jobs)), promote_options='permissive')


KINDS = {
    'building': ('buildings', ['geometry', 'bbox', 'height', 'num_floors', 'subtype', 'class']),
    'address': ('addresses', ['geometry', 'bbox', 'street', 'number', 'unit', 'address_levels']),
    'land_use': ('base', ['geometry', 'bbox', 'subtype', 'class', 'names', 'source_tags']),
    'water': ('base', ['geometry', 'bbox', 'subtype', 'class', 'names', 'source_tags']),
    'land': ('base', ['geometry', 'bbox', 'subtype', 'class']),
    'land_cover': ('base', ['geometry', 'bbox', 'subtype', 'cartography']),
}
if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for k in sys.argv[1:] or KINDS:
        theme, cols = KINDS[k]; t0 = time.time()
        r = fetch(theme, k, cols, corridor() if k in ('building', 'address') else None)
        pq.write_table(r, f'{OUT}/{k}.parquet', compression='zstd')
        print(f'{k}：{r.num_rows} 筆，{time.time() - t0:.0f} 秒', flush=True)
