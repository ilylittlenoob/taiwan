import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Gradually, type Step } from '../src/core/pause';
import { mergeStatic } from '../src/levels/mergeStatic';

const triangles = (root: THREE.Object3D) => {
  let n = 0;
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) n += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
  });
  return n;
};

describe('行駛順暢', () => {
  it('靜態零件合併後三角形與範圍不變，左右翻轉的零件面仍朝外', () => {
    const root = new THREE.Group();
    const metal = () => new THREE.MeshStandardMaterial({ color: 0x9aa0a2 });
    for (let i = 0; i < 20; i++) {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3, 0.4), metal());
      pole.scale.x = i % 2 ? -1 : 1;
      g.add(pole);
      g.position.set(i * 5, 0, 0);
      root.add(g);
    }
    const alone = new THREE.Mesh(new THREE.BoxGeometry(), metal());
    alone.userData.keep = true;
    root.add(alone);
    const [before, box] = [triangles(root), new THREE.Box3().setFromObject(root)];
    mergeStatic(root);
    expect(triangles(root)).toBe(before);
    // 合併後的座標是單精度，會有極小的捨入
    const after = new THREE.Box3().setFromObject(root);
    expect(after.min.distanceTo(box.min) + after.max.distanceTo(box.max)).toBeLessThan(1e-5);
    const meshes = root.children.filter((o) => o instanceof THREE.Mesh) as THREE.Mesh[];
    expect(meshes.length).toBe(2);
    expect(meshes).toContain(alone);
    // 每個三角形的面向要和法線同一邊
    const { position: p, normal } = meshes.find((m) => m !== alone)!.geometry.attributes;
    const [a, b, c, n] = [0, 1, 2, 3].map(() => new THREE.Vector3());
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i);
      b.fromBufferAttribute(p, i + 1).sub(a);
      c.fromBufferAttribute(p, i + 2).sub(a);
      expect(b.cross(c).dot(n.fromBufferAttribute(normal, i))).toBeGreaterThan(0);
    }
  });

  it('分步工作依序做完；yield true 就等下一幀', () => {
    const done: string[] = [];
    function* job(name: string): Generator<Step> {
      done.push(`${name}1`);
      yield true;
      done.push(`${name}2`);
    }
    const work = new Gradually();
    work.add(job('甲'));
    work.add(job('乙'));
    work.run(50);
    expect(done).toEqual(['甲1']);
    work.run(50);
    expect(done).toEqual(['甲1', '甲2', '乙1']);
    work.run(50);
    expect(done).toEqual(['甲1', '甲2', '乙1', '乙2']);
    expect(work.busy).toBe(false);
  });
});
