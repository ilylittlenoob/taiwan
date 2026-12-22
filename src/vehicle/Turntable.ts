import * as THREE from 'three';

const HEIGHT = 0.16;

/** 車庫展示台：放在起點車道上的圓形轉盤 */
export class Turntable {
  readonly root = new THREE.Group();
  /** 台面高度 */
  static readonly HEIGHT = HEIGHT;

  constructor() {
    const top = new THREE.MeshStandardMaterial({ color: 0x2b3034, roughness: 0.35, metalness: 0.4 });
    const side = new THREE.MeshStandardMaterial({ color: 0x15181a, roughness: 0.6 });
    const glow = new THREE.MeshStandardMaterial({ color: 0xffb52e, emissive: 0xffa51e, emissiveIntensity: 1.2, roughness: 0.5 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(2.75, 2.85, 0.6, 72).translate(0, HEIGHT - 0.3, 0), [side, top, side]);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.72, 0.018, 8, 96).rotateX(Math.PI / 2).translate(0, HEIGHT + 0.004, 0), glow);
    disc.receiveShadow = disc.castShadow = true;
    this.root.add(disc, ring);
    this.root.visible = false;
  }
}
