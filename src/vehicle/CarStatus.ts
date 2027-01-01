import { clamp } from '../core/math';
import type { CarSpec } from './cars';
import type { VehicleSim } from './VehicleSim';

/** 汽油密度 g/L、每度電耗油 g/kWh */
const FUEL_DENSITY = 745;
const BSFC = 285;
export const TANK = 50;

/** 車機「車輛」頁的數值：油耗、水溫、油溫、胎溫。只供顯示，不影響操控。 */
export class CarStatus {
  /** 剩餘油量（公升） */
  fuel = TANK * 0.82;
  /** 油量最低降到多少；國道開啟油量系統時為 0（真的會沒油） */
  floor = TANK * 0.1;
  /** 累計用油（公升）與里程（公尺） */
  used = 0;
  distance = 0;
  /** 平滑後的瞬間油耗，公升／小時 */
  rate = 0;
  /** 冷卻水與機油，攝氏 */
  coolant = 62;
  oil = 54;
  readonly tyres = [24, 24, 24, 24];

  /** 剩餘油量的比例 */
  get level(): number {
    return this.fuel / TANK;
  }

  /** 平均油耗 L/100km；開不到 200 公尺時沒有意義 */
  get average(): number | null {
    return this.distance > 200 ? (this.used / this.distance) * 1e5 : null;
  }

  /** 瞬間油耗 L/100km；怠速時為 null */
  instant(speed: number): number | null {
    return Math.abs(speed) > 1.5 ? this.rate / (Math.abs(speed) * 0.036) : null;
  }

  /** 剩餘可行駛公里 */
  get range(): number {
    return (this.fuel / (this.average ?? 9)) * 100;
  }

  update(dt: number, car: VehicleSim, spec: CarSpec, ambient: number): void {
    const v = Math.abs(car.speed);
    const omega = (car.rpm * Math.PI) / 30;
    const kw = Math.max(0, car.power.engineNm * omega) / 1000;
    const peak = Math.max(...spec.engine.curve.map((p) => p[1]));
    // 泵氣與摩擦損失隨轉速增加；帶檔滑行時斷油
    const coasting = car.load < 0.02 && car.rpm > spec.engine.idle * 1.6;
    const grams = coasting ? 0 : (kw * BSFC) / 3600 + (car.rpm / 1000) * peak * 0.00075;
    const litres = (grams / FUEL_DENSITY) * dt;
    this.used += litres;
    this.fuel = Math.max(this.floor, this.fuel - litres);
    this.distance += v * dt;
    this.rate += ((grams / FUEL_DENSITY) * 3600 - this.rate) * (1 - Math.exp(-dt * 2));

    // 節溫器讓水溫維持在 90 度左右，長時間重負載才會升高
    const heat = kw * 0.9 + 3;
    const open = clamp((this.coolant - 84) / 8, 0.04, 1.6);
    this.coolant += ((heat - open * (0.42 + v * 0.03) * (this.coolant - ambient) * 0.32) / 32) * dt;
    this.oil += ((this.coolant + 6 + kw * 0.09 + car.rpm * 0.0011 - this.oil) / 70) * dt;

    car.wheels.forEach((w, i) => {
      if (spec.warmup) return void (this.tyres[i] = car.tyreHeat[i]); // 真的會影響抓地的胎溫
      const slide = w.load * w.slideSpeed * 1.1; // 瓦
      const roll = w.load * v * 0.012;
      // 只算胎面表層，熱得快也涼得快
      const cool = (this.tyres[i] - ambient) * (9 + v * 1.1);
      this.tyres[i] = clamp(this.tyres[i] + ((slide * 0.5 + roll - cool) / 4500) * dt, ambient, 180);
    });
  }
}
