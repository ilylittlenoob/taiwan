import { layoutHome } from '../city/home';
import { loadCity } from '../city/load';
import { exitFrom, type ExitPlan, type RouteGoal } from '../levels/cities';

/** 國道上先算好從哪裡下去：要載入整座城市的街道，放在 worker 才不會讓畫面停一下 */
export interface ScoutRequest {
  base: string;
  /** 車庫的位置；null 是公開的起點 */
  garage: [number, number] | null;
  route: string;
  after: number;
  goal: RouteGoal | 'home';
}
export type ScoutReply = { plan: ExitPlan | null } | { error: string };

self.onmessage = async (e: MessageEvent<ScoutRequest>) => {
  const { base, garage, route, after, goal } = e.data;
  let reply: ScoutReply;
  try {
    const city = await loadCity(base);
    reply = { plan: exitFrom(city, layoutHome(city, ...(garage ?? city.info.home)), route, after, goal) };
  } catch (err) {
    reply = { error: String(err) };
  }
  (self as unknown as Worker).postMessage(reply);
};
