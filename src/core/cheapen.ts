import * as THREE from 'three';
import { weathered, type Surface } from '../env/atmosphere';

/** 把 PBR 材質換成 MeshLambertMaterial，用於低畫質。保留貼圖、頂點色、自發光與天氣反應。 */
export function cheapen(root: THREE.Object3D, done = new Map<THREE.Material, THREE.Material>()): void {
  const swap = (m: THREE.Material): THREE.Material => {
    if (!(m instanceof THREE.MeshStandardMaterial)) return m;
    // 分段載入時同一份共用材質會遇到很多次
    const known = done.get(m);
    if (known) return known;
    const l = new THREE.MeshLambertMaterial({
      name: m.name,
      color: m.color,
      map: m.map,
      vertexColors: m.vertexColors,
      emissive: m.emissive,
      emissiveMap: m.emissiveMap,
      emissiveIntensity: m.emissiveIntensity,
      transparent: m.transparent,
      opacity: m.opacity,
      alphaTest: m.alphaTest,
      side: m.side,
      depthWrite: m.depthWrite,
      polygonOffset: m.polygonOffset,
      polygonOffsetFactor: m.polygonOffsetFactor,
      polygonOffsetUnits: m.polygonOffsetUnits,
    });
    // 金屬沒有環境反射會變黑，改用偏亮的底色
    if (m.metalness > 0.7) l.color.lerp(new THREE.Color(0xb8bec2), 0.4);
    // 黑色塑膠與橡膠平常靠環境反射看出形狀，沒有反射時稍微提亮，不會是一團全黑
    else if (l.color.r + l.color.g + l.color.b < 0.06) l.color.addScalar(0.016);
    const kind = m.userData.surface as Surface | undefined;
    if (kind) weathered(l, kind);
    // 材質另外加的 shader（例如國道的土地使用）
    (m.userData.patch as ((to: THREE.Material) => void) | undefined)?.(l);
    done.set(m, l);
    m.dispose();
    return l;
  };
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.material = Array.isArray(o.material) ? o.material.map(swap) : swap(o.material as THREE.Material);
  });
}
