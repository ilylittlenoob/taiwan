import { clamp } from '../core/math';

/**
 * AI 駕駛的判斷（純計算）：市區、山路、國道共用。
 * 跟車 IDM、換車道 MOBIL、彎道速度、碰撞時間（TTC）的反應。
 */

/** 一般人舒服的煞車力道（m/s²） */
export const COMFORT = 2.6;
/** 各種車在乾路面上的煞車極限（m/s²）；路面濕滑時再乘上抓地力 */
export const BRAKE_LIMIT = { car: 8, suv: 7.8, truck: 6, semi: 5.2, bus: 6, scooter: 6.8 } as const;
/** 過彎時能接受的側向加速度 */
export const CORNER = { car: 2.6, suv: 2.3, truck: 1.5, semi: 1.3, bus: 1.5, scooter: 2.8 } as const;

/** IDM 加速度：v 本身速度、v0 期望速度、gap 到前車的淨距離、dv 和前車的速度差（正為接近中） */
export function idm(v: number, v0: number, gap: number, dv: number, a: number, b = 2.5, s0 = 2.5, T = 1.4): number {
  const star = s0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(a * b)));
  return a * (1 - (v / Math.max(v0, 0.1)) ** 4 - (star / Math.max(gap, 0.1)) ** 2);
}

/** MOBIL 需要的加速度：自己與後車在換之前、換之後的 IDM 加速度 */
export interface LaneChange {
  now: number;
  then: number;
  /** 新車道的後車 */
  followerNow: number;
  followerThen: number;
  /** 原車道的後車 */
  oldNow?: number;
  oldThen?: number;
}
/** 禮讓程度、最少要有的好處、後車最多被迫煞多少 */
const POLITE = 0.25;
const GAIN = 0.25;
const SAFE = -2.5;
/** MOBIL：換過去划不划算，而且安不安全。bias 是額外的傾向（靠右、要轉彎） */
export function mobil(c: LaneChange, bias = 0): boolean {
  if (c.followerThen < SAFE || c.then < SAFE) return false;
  return c.then - c.now + POLITE * (c.followerThen - c.followerNow + (c.oldThen ?? 0) - (c.oldNow ?? 0)) + bias > GAIN;
}

/** 彎道的車速：半徑 r（公尺）、可接受的側向加速度 */
export const cornerSpeed = (r: number, lateral: number) => Math.sqrt(Math.max(0.5, r) * lateral);
/** 前面 d 公尺處要降到 v1：現在最多開多快 */
export const approachSpeed = (v1: number, d: number, b = 2) => Math.sqrt(v1 * v1 + 2 * b * Math.max(0, d));

/** 碰撞時間的門檻（秒）：鬆油門、煞車、緊急煞車 */
export const TTC = { ease: 4, brake: 2.5, panic: 1.5 } as const;
/** 依碰撞時間決定的加速度上限；distance 是到碰撞點的距離，limit 是煞車極限 */
export function avoid(ttc: number, v: number, distance: number, limit: number): number {
  if (ttc >= TTC.ease) return Infinity;
  if (ttc >= TTC.brake) return -0.6;
  const need = (v * v) / (2 * Math.max(0.4, distance - 1));
  if (ttc >= TTC.panic) return -clamp(need, 3, limit);
  return -limit;
}

/** 有長寬的東西：中心、朝向、半長、半寬 */
export interface Box {
  x: number;
  z: number;
  yaw: number;
  hl: number;
  hw: number;
}

/** 兩個長方形之間有沒有重疊（pad：多留幾公尺） */
export function overlaps(a: Box, b: Box, pad = 0): boolean {
  const [dx, dz] = [b.x - a.x, b.z - a.z];
  const r = a.hl + a.hw + b.hl + b.hw + pad;
  if (dx * dx + dz * dz > r * r) return false;
  for (const [p, q] of [[a, b], [b, a]] as const) {
    const [s, c] = [Math.sin(p.yaw), Math.cos(p.yaw)];
    const [ds, dc] = [Math.abs(Math.sin(q.yaw - p.yaw)), Math.abs(Math.cos(q.yaw - p.yaw))];
    if (Math.abs(dx * s + dz * c) > p.hl + q.hl * dc + q.hw * ds + pad) return false;
    if (Math.abs(dx * c - dz * s) > p.hw + q.hl * ds + q.hw * dc + pad) return false;
  }
  return true;
}
