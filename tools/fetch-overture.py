"""
下載 Overture Maps（由 OpenStreetMap 整理，ODbL）某個範圍的資料到 data/overture/<名稱>/。
只讀和範圍相交的 parquet 區段，不會下載整個檔案。需要 pip install pyarrow。

用法：python3 tools/fetch-overture.py 名稱 西,南,東,北 [主題/種類 ...]
範例：python3 tools/fetch-overture.py hsinchu 120.90,24.68,121.13,24.87
"""
import sys, os, time, urllib.parse
import pyarrow.fs as fs, pyarrow.parquet as pq, pyarrow as pa, pyarrow.compute as pc
from concurrent.futures import ThreadPoolExecutor
import urllib.request,re,io
REL='release/2026-12-16.0'; H='https://overturemaps-us-west-2.s3.amazonaws.com/'
def ls(theme,typ):
    out=[];tok=''
    while True:
        x=urllib.request.urlopen(H+f'?list-type=2&prefix={REL}/theme%3D{theme}/type%3D{typ}/'+(('&continuation-token='+urllib.parse.quote(tok,safe='')) if tok else ''),timeout=60).read().decode()
        out+=[(k,int(s)) for k,s in re.findall(r'<Key>([^<]*)</Key>.*?<Size>(\d+)</Size>',x) if k.endswith('.parquet')]
        m=re.search(r'<NextContinuationToken>([^<]*)',x)
        if not m: return out
        tok=m[1]
class HF(io.RawIOBase):
    def __init__(s,k,n): s.k=k;s.n=n;s.p=0
    def readable(s):return True
    def seekable(s):return True
    def seek(s,o,w=0): s.p=o if w==0 else s.p+o if w==1 else s.n+o; return s.p
    def tell(s):return s.p
    def read(s,n=-1):
        if n<0:n=s.n-s.p
        if n==0:return b''
        for t in range(5):
            try:
                r=urllib.request.Request(H+urllib.parse.quote(s.k),headers={'Range':f'bytes={s.p}-{s.p+n-1}'});d=urllib.request.urlopen(r,timeout=120).read();break
            except Exception as e:
                if t==4: raise
                time.sleep(1+t)
        s.p+=len(d);return d
    def readinto(s,b): d=s.read(len(b)); b[:len(d)]=d; return len(d)
def fetch(theme,typ,box,cols=None):
    x0,y0,x1,y1=box; files=ls(theme,typ)
    def meta(f):
        pf=pq.ParquetFile(HF(*f)); m=pf.metadata; ix={m.schema.column(i).path:i for i in range(m.num_columns)}
        hit=[]
        for g in range(m.num_row_groups):
            rg=m.row_group(g); st=lambda c:rg.column(ix['bbox.'+c]).statistics
            if st('xmin').min<=x1 and st('xmax').max>=x0 and st('ymin').min<=y1 and st('ymax').max>=y0: hit.append(g)
        return f,hit
    with ThreadPoolExecutor(24) as ex: hits=[h for h in ex.map(meta,files) if h[1]]
    jobs=[(f,g) for f,gs in hits for g in gs]
    print(typ,'files',len(files),'row groups',len(jobs),flush=True)
    def rd(j):
        t=pq.ParquetFile(HF(*j[0]),buffer_size=0).read_row_group(j[1],columns=cols)
        b=pc.struct_field; bb=t['bbox']
        k=pc.and_(pc.and_(pc.less_equal(b(bb,'xmin'),x1),pc.greater_equal(b(bb,'xmax'),x0)),pc.and_(pc.less_equal(b(bb,'ymin'),y1),pc.greater_equal(b(bb,'ymax'),y0)))
        return t.filter(k)
    with ThreadPoolExecutor(8) as ex: ts=list(ex.map(rd,jobs))
    return pa.concat_tables(ts,promote_options='permissive')
TYPES = ['transportation/segment', 'base/land_use', 'base/water', 'base/infrastructure', 'base/land', 'places/place', 'buildings/building']
if __name__ == '__main__':
    name, box = sys.argv[1], tuple(map(float, sys.argv[2].split(',')))
    out = os.path.join(os.path.dirname(__file__), '..', 'data', 'overture', name)
    os.makedirs(out, exist_ok=True)
    for t in sys.argv[3:] or TYPES:
        theme, typ = t.split('/')
        t0 = time.time()
        r = fetch(theme, typ, box)
        pq.write_table(r, f'{out}/{typ}.parquet', compression='zstd')
        print(f'{typ}：{r.num_rows} 筆，{time.time() - t0:.0f} 秒', flush=True)
