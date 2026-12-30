import * as THREE from 'three';
import type { BodySize } from './Driver';
import type { Rig } from './rig';

/** 找出角色的身體網格 */
export function skinned(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) out.push(o as THREE.SkinnedMesh);
  });
  return out;
}

/** 由網格量出手指粗細與手掌厚度：換角色（或匯入的模型）時手指仍然剛好貼在方向盤上 */
export function measure(root: THREE.Object3D, rig: Rig): BodySize {
  const near = new Map<string, THREE.Vector3[]>();
  const inv = root.matrixWorld.clone().invert();
  for (const m of skinned(root)) {
    const { position, skinIndex, skinWeight } = m.geometry.attributes;
    const to = inv.clone().multiply(m.matrixWorld);
    for (let i = 0; i < position.count; i++) {
      let best = 0;
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
      const name = m.skeleton.bones[skinIndex.getComponent(i, best)].name;
      if (!/^(finger|metacarpal|wrist)/.test(name)) continue;
      const v = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(to).multiplyScalar(rig.scale);
      if (near.has(name)) near.get(name)!.push(v);
      else near.set(name, [v]);
    }
  }
  const mid = (a: number[], q: number) => a.sort((x, y) => x - y)[Math.floor(a.length * q)];
  const line = new THREE.Line3();
  const c = new THREE.Vector3();
  const radius = (s: string) =>
    [1, 2, 3, 4, 5].map((f) =>
      [1, 2, 3].map((n) => {
        const a = rig.restAt(`finger${f}-${n}${s}`);
        const b = n < 3 ? rig.restAt(`finger${f}-${n + 1}${s}`).clone() : a.clone().multiplyScalar(1.86).addScaledVector(rig.restAt(`finger${f}-2${s}`), -0.86);
        line.set(a, b);
        const d = (near.get(`finger${f}-${n}${s}`) ?? []).filter((v) => {
          const t = line.closestPointToPointParameter(v, false);
          return t > 0.1 && t < 0.9;
        }).map((v) => line.closestPointToPoint(v, false, c).distanceTo(v));
        return d.length ? mid(d, 0.6) : 0.008 * rig.scale;
      }),
    );
  const [L, R] = [radius('L'), radius('R')];
  // 掌心：手指根部那一帶的皮膚比關節多突出多少
  const k = [2, 3, 4, 5].map((i) => rig.restAt(`finger${i}-1L`));
  const knuckle = k[0].clone().add(k[1]).add(k[2]).add(k[3]).multiplyScalar(0.25);
  const D = knuckle.clone().sub(rig.restAt('wristL')).normalize();
  const A = k[0].clone().sub(k[3]);
  A.addScaledVector(D, -A.dot(D)).normalize();
  const N = new THREE.Vector3().crossVectors(D, A);
  const d: number[] = [];
  for (const [name, vs] of near)
    if (/^(metacarpal|finger[2-5]-1).*L$/.test(name))
      for (const v of vs) {
        const p = v.clone().sub(knuckle);
        if (Math.abs(p.dot(D)) < 0.012 && p.dot(N) > 0) d.push(p.dot(N));
      }
  return { radius: { L, R }, palm: d.length ? mid(d, 0.75) : 0.014 * rig.scale };
}

/** 骨架依層級排序；匯入的模型要有同樣名稱的骨頭 */
export function bonesOf(root: THREE.Object3D): THREE.Bone[] {
  const out: THREE.Bone[] = [];
  root.traverse((o) => {
    if ((o as THREE.Bone).isBone) out.push(o as THREE.Bone);
  });
  return out;
}
