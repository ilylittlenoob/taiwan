import { citySetup } from '../city/landmarks';
import { normal, type Place } from '../city/search';
import { toLatLng, type Atlas, type EN } from './atlas';
import type { Finder } from './Finder';
import type { GeoHit, Geocoder } from './geocode';

/** 遊戲內建的門牌與地點（六個城市、國道、台14甲）：不連網，而且比 OSM 的門牌完整 */
export class LocalGeocoder implements Geocoder {
  readonly credit = '各縣市門牌資料（OpenAddresses／Overture）';

  constructor(
    private readonly finder: Finder,
    private readonly atlas: Atlas,
  ) {}

  async search(text: string): Promise<GeoHit[]> {
    await this.atlas.ready();
    const q = normal(text);
    const list = await this.finder.search(text, null);
    const hits = list.flatMap((p) => this.hit(p, q) ?? []);
    // 只有部分字相同的地點留兩個就好，讓線上查詢的結果排得進來
    let loose = 0;
    // 武嶺到宜蘭沿線的地點
    for (const p of q.length > 1 ? this.atlas.trip!.places : []) {
      if (!normal(p.name).includes(q) || hits.some((h) => h.name === p.name)) continue;
      const [lat, lng] = toLatLng(this.atlas.tripAt(p.s));
      hits.unshift({ name: p.name, note: '武嶺 → 宜蘭', lat, lng, level: normal(p.name) === q ? 'exact' : 'place' });
    }
    return hits.filter((h) => h.level !== 'place' || ++loose <= 2).slice(0, 5);
  }

  private hit(p: Place, q: string): GeoHit | null {
    const to = p.to;
    if (!to) return null;
    let at: EN;
    let special: boolean | undefined;
    const home = 'home' in to;
    if ('home' in to) {
      if (to.city !== 'hsinchu' || !this.atlas.home) return null;
      at = this.atlas.home;
    } else if ('at' in to) {
      const [x, y] = citySetup(to.city).origin;
      at = [x + to.at[0], y - to.at[1]];
    } else if ('mountain' in to) {
      const { road, origin } = this.atlas.mountain!;
      const s = road.at(road.nearestS(to.mountain));
      at = [origin[0] + s.x, origin[1] - s.z];
    } else {
      const service = this.atlas.routes.find((r) => r.route === to.route)?.services.some((v) => v.s === to.s);
      at = service ? this.atlas.service(to.route, to.s) : this.atlas.on(to.route, to.s).at;
      special = !service || undefined;
    }
    const plate = /\d+(之\d+)?號$/.test(normal(p.name));
    const gap = p.note?.includes('沒有');
    const level = home || normal(p.name) === q ? 'exact' : plate ? (gap ? 'near' : 'exact') : /\d+(之\d+)?號/.test(q) ? 'road' : 'place';
    const [lat, lng] = toLatLng(at);
    return { name: p.name, note: p.note, lat, lng, level, home: home || undefined, special };
  }
}
