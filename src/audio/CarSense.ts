import type RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { clamp } from '../core/math';
import { type RoadPath } from '../levels/RoadPath';
import type { VehicleSim } from '../vehicle/VehicleSim';
import type { CarSound } from './CarAudio';

/** 從物理狀態整理出聲音需要的資訊：懸吊衝擊、碎石、撞擊與刮擦的位置。 */
export class CarSense {
  private readonly lengths = [0, 0, 0, 0];
  private readonly bumps = [0, 0, 0, 0];
  private readonly touch = new Vector3();
  /** 距離上次碰到護欄的秒數 */
  private since = 1;

  /** 每個物理步呼叫 */
  step(car: VehicleSim, dt: number): void {
    this.since += dt;
    car.wheels.forEach((w, i) => {
      // 只算壓縮；離地後落地的第一下也算
      this.bumps[i] = Math.max(this.bumps[i], (this.lengths[i] - w.length) / dt);
      this.lengths[i] = w.length;
    });
  }

  /** 重設位置後呼叫，避免把瞬間移動當成衝擊 */
  reset(car: VehicleSim): void {
    car.wheels.forEach((w, i) => (this.lengths[i] = w.length));
    this.bumps.fill(0);
    this.since = 1;
  }

  /** 碰到護欄：回傳碰撞點的車身座標 */
  contact(car: VehicleSim, barrier: RAPIER.Collider): Vector3 {
    const p = barrier.projectPoint(car.position, true)!.point;
    this.touch.set(p.x, p.y, p.z).sub(car.position).applyQuaternion(new Quaternion().copy(car.rotation).invert());
    this.touch.y = clamp(this.touch.y, -0.2, 0.5);
    this.since = 0;
    return this.touch;
  }

  /** 每個畫面幀讀取一次 */
  read(car: VehicleSim, road: RoadPath, index: number, place: { tunnel: number; cabin: number; wet: number; shoulder?: number | null }): CarSound {
    const p = road.at(index);
    const speed = Math.abs(car.speed);
    const sound: CarSound = {
      rpm: car.rpm, load: car.load, boost: car.boost, speed, tunnel: place.tunnel, cabin: place.cabin,
      scrape: this.since < 0.12 ? car.velocity.length() : 0,
      scrapeAt: this.touch,
      tyres: car.wheels.map((w, i) => {
        const offset = Math.abs((w.contact.x - p.x) * p.rx + (w.contact.z - p.z) * p.rz);
        return {
          slip: w.slip * place.wet, slideSpeed: w.slideSpeed, grounded: w.grounded,
          gravel: clamp(((place.shoulder ?? offset - road.w.lane) - 0.1) / 0.3, 0, 1),
          bump: this.bumps[i],
          x: w.mount.x, y: w.mount.y - w.length, z: w.mount.z,
        };
      }),
    };
    this.bumps.fill(0);
    return sound;
  }
}
