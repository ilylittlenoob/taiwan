import { createServer } from 'vite';
const s = await createServer({ server:{middlewareMode:true}, appType:'custom', logLevel:'error' });
const { MODEL_LIST, MODELS, modelGeometry } = await s.ssrLoadModule('/src/traffic/models.ts');
const THREE = await s.ssrLoadModule('three');
for (const id of MODEL_LIST) {
  const g = modelGeometry(id), p = g.attributes.position, sp = MODELS[id];
  const k=(i)=>[p.getX(i),p.getY(i),p.getZ(i)].map(v=>Math.round(v*2000)).join();
  const e=new Map(); let vol=0,deg=0;
  for(let i=0;i<p.count;i+=3){const K=[k(i),k(i+1),k(i+2)]; if(new Set(K).size<3){deg++;continue}
    for(let j=0;j<3;j++){const a=K[j],b=K[(j+1)%3]; e.set(a+'|'+b,(e.get(a+'|'+b)??0)+1)}}
  let open=0,dup=0; for(const [x,n] of e){const [a,b]=x.split('|'); const m=e.get(b+'|'+a)??0; if(m<n)open+=n-m; if(n>1)dup++}
  // 從正後方射線
  const mat=new THREE.MeshBasicMaterial({side:THREE.DoubleSide}); const mesh=new THREE.Mesh(g,mat); const rc=new THREE.Raycaster();
  let back=0,front=0,miss=0; const ys={};
  for(const [name,dir] of [['後',[0,0,1]],['斜後上',[0.25,-0.35,1]],['側',[-1,0,0]],['前',[0,0,-1]],['上',[0,-1,0]]]){ let b=0,f=0; const bad=[];
   const d=new THREE.Vector3(...dir).normalize();
   for(let u=-0.95;u<=0.95;u+=0.05)for(let h=0.02;h<1;h+=0.03){ 
    const t= name==='側'?new THREE.Vector3(0,h*sp.height,u*sp.length/2): name==='上'?new THREE.Vector3(u*sp.width/2,0.5,(h-0.5)*sp.length):new THREE.Vector3(u*sp.width/2,h*sp.height,(name==='前'?1:-1)*(sp.length/2));
    rc.set(t.clone().addScaledVector(d,-12),d); const hit=rc.intersectObject(mesh)[0]; if(!hit)continue;
    if(hit.face.normal.dot(d)>0){b++; if(bad.length<3)bad.push(hit.point.toArray().map(v=>v.toFixed(2)).join(','))}else f++; }
   ys[name]=`${f}/${b}${bad.length?' ['+bad.join(' ')+']':''}`; }
  // 尾燈位置處車身最後面
  const hx=sp.width/2-0.25, L=sp.length; rc.set(new THREE.Vector3(hx,sp.tail,-L/2-3),new THREE.Vector3(0,0,1)); const h=rc.intersectObject(mesh)[0];
  console.log(id,'開放邊',open,'重複邊',dup,'退化',deg,'正/背',JSON.stringify(ys),'尾燈處車身 z-車尾',h?(h.point.z+L/2).toFixed(3):'無');
}
await s.close();
