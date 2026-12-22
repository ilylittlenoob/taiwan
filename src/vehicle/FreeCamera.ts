import { Euler, Vector3, type PerspectiveCamera } from 'three';
import { clamp } from '../core/math';
import type { FreeLook } from '../input/InputManager';

/** 離車子最遠的距離（公尺） */
const LEASH = 80;

/** 照片模式的自由鏡頭 */
export class FreeCamera {
  private readonly at = new Vector3();
  private readonly turn = new Euler(0, 0, 0, 'YXZ');

  start(cam: PerspectiveCamera): void {
    this.at.copy(cam.position);
    this.turn.setFromQuaternion(cam.quaternion, 'YXZ');
    this.turn.z = 0;
  }

  update(dt: number, look: FreeLook, cam: PerspectiveCamera, fov: number, car: Vector3, floor: (p: Vector3) => number): void {
    const zoom = fov / 60; // 望遠時轉動要慢
    this.turn.y -= look.yaw * zoom;
    this.turn.x = clamp(this.turn.x - look.pitch * zoom, -1.5, 1.5);
    const speed = look.fast ? 18 : 4;
    const move = new Vector3(look.x, 0, -look.z).applyEuler(this.turn);
    move.y += look.y;
    this.at.addScaledVector(move, speed * dt);
    const off = this.at.clone().sub(car);
    if (off.length() > LEASH) this.at.copy(car).add(off.setLength(LEASH));
    this.at.y = Math.max(this.at.y, floor(this.at) + 0.15);
    cam.position.copy(this.at);
    cam.quaternion.setFromEuler(this.turn);
    cam.fov = fov;
    cam.updateProjectionMatrix();
  }
}
