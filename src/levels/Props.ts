import * as THREE from 'three';
import { END_MARGIN } from './RoadCollision';
import { ROAD, type RoadPath } from './RoadPath';
import type { Corridor } from './Corridor';
import type { EdgePlan, RoadProp, Side } from './roadside';

type Draw = (c: CanvasRenderingContext2D, w: number, h: number) => void;

const FONT = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
const BLUE = '#1450a0';
const RED = '#c8161d';

const metal = () => new THREE.MeshStandardMaterial({ color: 0x9aa0a2, metalness: 0.6, roughness: 0.45 });
const orange = () => new THREE.MeshStandardMaterial({ color: 0xf26a0c, roughness: 0.5 });
const mirror = () => new THREE.MeshStandardMaterial({ color: 0xf2f6f8, metalness: 1, roughness: 0.04, envMapIntensity: 1.4 });

/** 把 planProps 的結果變成模型。 */
export function buildProps(road: RoadPath, props: RoadProp[], ground: PropGround = {}): THREE.Group {
  const group = new THREE.Group();
  const cache = new Map<string, THREE.Group>();

  for (const p of props) {
    const key = [p.kind, p.text, p.turn, p.double].join('|');
    const model = cache.get(key) ?? build(p);
    cache.set(key, model);
    const o = model.clone();
    const at = propPlacement(road, p, ground);
    o.position.set(...at.position);
    o.rotation.y = at.yaw;
    group.add(o);
  }

  if (!road.closed) for (const i of [END_MARGIN, road.samples.length - 1 - END_MARGIN]) group.add(barricade(road, i));
  group.traverse((o) => {
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return group;
}

/** 路邊設施的位置與朝向（底部中心）。畫面與關卡掃描共用。 */
export function propPlacement(road: RoadPath, p: RoadProp, { edges, corridor, fixes }: PropGround = {}): { position: [number, number, number]; yaw: number } {
  const s = road.at(p.index);
  // 山側有駁坎時立在駁坎前的路肩上，否則立在護欄外、重新取樣整地後的地面
  const wall = edges?.[p.side].kinds[p.index] === 'wall' && p.kind !== 'summit';
  // 模型正面為 +Z，要朝向來車
  const face = Math.atan2(s.fx, s.fz) + (p.facing === 1 ? Math.PI : 0);
  const off = wall ? ROAD.rail - 0.22 : ROAD.rail + (p.kind === 'summit' ? 2.6 : 0.95);
  const yaw =
    p.kind === 'mirror' ? Math.atan2(-s.rx * p.side, -s.rz * p.side) // 面向彎道內側
    : p.kind === 'summit' ? face + p.side * p.facing * -0.5
    : face + p.side * p.facing * -0.08;
  const position = road.point(p.index, p.side * off, wall ? 0.014 : 0);
  if (!wall && corridor) position[1] = corridor.height(position[0], position[2]);
  position[1] += fixes?.[propKey(p)] ?? 0;
  return { position, yaw };
}

/** 放置路邊設施時參考的路邊規劃與整地高度 */
export interface PropGround {
  edges?: Record<Side, EdgePlan>;
  corridor?: Corridor | null;
  /** 掃描修正的高度（propKey → 公尺） */
  fixes?: Record<string, number>;
}

/** 掃描修正用的鍵 */
export const propKey = (p: RoadProp) => `${p.kind}:${p.index}:${p.side}`;

function build(p: RoadProp): THREE.Group {
  switch (p.kind) {
    case 'mirror':
      return mirrorModel(!!p.double);
    case 'curve':
      return sign(0.95, 0.85, 2.3, curveSign(p.turn ?? 1));
    case 'speed':
      return sign(0.75, 0.75, 2.3, speedSign(p.text ?? ''));
    case 'route':
      return sign(0.8, 0.8, 2.35, routeSign(p.text ?? ''));
    case 'altitude':
      return sign(1.5, 0.75, 2.2, altitudeSign(p.text ?? ''));
    case 'summit':
      return summitModel();
    case 'km':
      return sign(0.5, 0.62, 1.15, kmSign(p.text ?? ''));
    case 'winding':
      return sign(0.95, 0.85, 2.3, warningSign(windingIcon));
    case 'rockfall':
      return sign(0.95, 0.85, 2.3, warningSign(rockIcon));
    case 'ice':
      return noticeModel();
    case 'trail':
      return sign(1.7, 0.5, 2.1, trailSign(p.text ?? ''));
  }
}

const pole = (h: number, r: number, mat: THREE.Material, x = 0) => {
  // 往下多埋一些，臨谷側的地面比路面低
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h + 2.5, 10), mat);
  m.position.set(x, (h - 2.5) / 2, 0);
  return m;
};

export function panel(w: number, h: number, draw: Draw): THREE.Group {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = Math.round((512 * h) / w);
  const c = canvas.getContext('2d')!;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  draw(c, canvas.width, canvas.height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  // 背面用同樣外形的灰色鋁板
  const back = document.createElement('canvas');
  back.width = canvas.width;
  back.height = canvas.height;
  const b = back.getContext('2d')!;
  b.drawImage(canvas, 0, 0);
  b.globalCompositeOperation = 'source-in';
  b.fillStyle = '#8d9395';
  b.fillRect(0, 0, back.width, back.height);
  const backMap = new THREE.CanvasTexture(back);
  backMap.colorSpace = THREE.SRGBColorSpace;

  const geo = new THREE.PlaneGeometry(w, h);
  const g = new THREE.Group();
  const front = new THREE.Mesh(
    geo,
    // 反光貼紙：略微自發光，背光時仍看得清楚
    new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.5, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.22 }),
  );
  const rear = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: backMap, alphaTest: 0.5, roughness: 0.5, metalness: 0.4 }));
  rear.rotation.y = Math.PI;
  rear.position.z = -0.02;
  g.add(front, rear);
  return g;
}

function sign(w: number, h: number, y: number, draw: Draw): THREE.Group {
  const g = new THREE.Group();
  const face = panel(w, h, draw);
  face.position.set(0, y, 0.06);
  g.add(pole(y + h * 0.35, 0.035, metal()), face);
  return g;
}

/** 台灣警告標誌：白底紅邊三角形、黑色圖案 */
const warningSign = (icon: Draw): Draw => (c, w, h) => {
  const tri = (inset: number) => {
    c.beginPath();
    c.moveTo(w / 2, inset * 1.6);
    c.lineTo(w - inset * 1.35, h - inset);
    c.lineTo(inset * 1.35, h - inset);
    c.closePath();
  };
  tri(16);
  c.fillStyle = c.strokeStyle = RED;
  c.lineWidth = 26;
  c.fill();
  c.stroke();
  tri(62);
  c.fillStyle = '#fff';
  c.fill();
  c.translate(w / 2, 0);
  c.strokeStyle = c.fillStyle = '#111';
  c.lineWidth = 36;
  icon(c, w, h);
};

const windingIcon: Draw = (c, _w, h) => {
  c.lineWidth = 32;
  c.beginPath();
  c.moveTo(0, h - 88);
  c.bezierCurveTo(-95, h * 0.68, 95, h * 0.62, 0, h * 0.47);
  c.quadraticCurveTo(-34, h * 0.41, -8, h * 0.34);
  c.stroke();
};

const rockIcon: Draw = (c, _w, h) => {
  // 左側陡坡與滾落的石頭
  c.beginPath();
  c.moveTo(-120, h - 86);
  c.lineTo(-62, h * 0.47);
  c.lineTo(-30, h * 0.52);
  c.lineTo(-22, h * 0.66);
  c.lineTo(2, h * 0.72);
  c.lineTo(12, h - 86);
  c.fill();
  for (const [x, y, r] of [[10, 0.46, 17], [44, 0.6, 21], [74, 0.72, 18], [100, 0.8, 15]]) {
    c.beginPath();
    c.arc(x, h * y, r, 0, Math.PI * 2);
    c.fill();
  }
};

const curveSign = (turn: 1 | -1): Draw => warningSign((c, _w, h) => {
  c.scale(turn, 1);
  c.beginPath();
  c.moveTo(-34, h - 92);
  c.lineTo(-34, h * 0.63);
  c.quadraticCurveTo(-34, h * 0.49, 18, h * 0.49);
  c.stroke();
  c.beginPath();
  c.moveTo(14, h * 0.49 - 42);
  c.lineTo(72, h * 0.49);
  c.lineTo(14, h * 0.49 + 42);
  c.fill();
});

const speedSign = (text: string): Draw => (c, w, h) => {
  c.beginPath();
  c.arc(w / 2, h / 2, w / 2 - 6, 0, Math.PI * 2);
  c.fillStyle = RED;
  c.fill();
  c.beginPath();
  c.arc(w / 2, h / 2, w / 2 - 62, 0, Math.PI * 2);
  c.fillStyle = '#fff';
  c.fill();
  c.fillStyle = '#111';
  c.font = `700 250px ${FONT}`;
  c.fillText(text, w / 2, h / 2 + 14);
};

/** 省道路線編號：藍底白字盾形 */
const routeSign = (text: string): Draw => (c, w, h) => {
  const shield = (i: number) => {
    c.beginPath();
    c.moveTo(i, h * 0.16 + i * 0.6);
    c.quadraticCurveTo(w * 0.28, h * 0.12 + i, w / 2, h * 0.02 + i);
    c.quadraticCurveTo(w * 0.72, h * 0.12 + i, w - i, h * 0.16 + i * 0.6);
    c.bezierCurveTo(w - i, h * 0.62, w * 0.78, h * 0.86 - i * 0.4, w / 2, h * 0.98 - i);
    c.bezierCurveTo(w * 0.22, h * 0.86 - i * 0.4, i, h * 0.62, i, h * 0.16 + i * 0.6);
    c.closePath();
  };
  shield(4);
  c.fillStyle = '#fff';
  c.fill();
  shield(24);
  c.fillStyle = BLUE;
  c.fill();
  c.fillStyle = '#fff';
  c.font = `700 ${text.length > 2 ? 170 : 240}px ${FONT}`;
  c.fillText(text, w / 2, h * 0.49);
};

/** 省道里程牌：藍底，每公里一面 */
const kmSign = (km: string): Draw => (c, w, h) => {
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  c.fillStyle = BLUE;
  c.fillRect(16, 16, w - 32, h - 32);
  c.fillStyle = '#fff';
  c.font = `700 104px ${FONT}`;
  c.fillText('台14甲', w / 2, h * 0.24);
  c.font = `700 270px ${FONT}`;
  c.fillText(km, w / 2, h * 0.64);
};

const trailSign = (text: string): Draw => (c, w, h) => {
  c.fillStyle = '#5b3a20';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#f6ecd4';
  c.font = `700 54px ${FONT}`;
  c.fillText(`↑ ${text}`, w / 2, h / 2 + 3);
};

/** 「路面易結冰」：警告三角形加黃底告示 */
function noticeModel(): THREE.Group {
  const g = sign(0.95, 0.85, 2.55, warningSign((c, _w, h) => {
    c.fillRect(-13, h * 0.42, 26, h * 0.27);
    c.beginPath();
    c.arc(0, h * 0.77, 18, 0, Math.PI * 2);
    c.fill();
  }));
  const text = panel(1.1, 0.42, (c, w, h) => {
    c.fillStyle = '#f5c518';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#111';
    c.font = `700 88px ${FONT}`;
    c.fillText('路面易結冰', w / 2, h / 2 + 4);
  });
  text.position.set(0, 1.85, 0.06);
  g.add(text);
  return g;
}

const altitudeSign = (text: string): Draw => (c, w, h) => {
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  c.fillStyle = BLUE;
  c.fillRect(10, 10, w - 20, h - 20);
  c.fillStyle = '#fff';
  c.font = `500 66px ${FONT}`;
  c.fillText('海　拔', w / 2, h * 0.27);
  c.font = `700 118px ${FONT}`;
  c.fillText(`${text} m`, w / 2, h * 0.66);
};

function mirrorModel(double: boolean): THREE.Group {
  const g = new THREE.Group();
  const paint = orange();
  g.add(pole(2.9, 0.05, paint));
  for (const a of double ? [-0.62, 0.62] : [0]) {
    const head = new THREE.Group();
    const r = double ? 0.42 : 0.5;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.045, 12, 40), paint);
    // 凸面鏡：球面的一小塊
    const R = r * 2.2;
    const cap = Math.asin(r / R);
    const glass = new THREE.Mesh(new THREE.SphereGeometry(R, 40, 12, 0, Math.PI * 2, 0, cap), mirror());
    glass.rotation.x = Math.PI / 2;
    glass.position.z = -R * Math.cos(cap);
    const back = new THREE.Mesh(new THREE.CircleGeometry(r, 32), paint);
    back.rotation.y = Math.PI;
    back.position.z = -0.01;
    const hood = new THREE.Mesh(new THREE.CylinderGeometry(r + 0.05, r + 0.05, 0.22, 28, 1, true, Math.PI * 0.68, Math.PI * 0.64), paint.clone());
    (hood.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
    hood.rotation.x = Math.PI / 2;
    hood.position.z = 0.1;
    head.add(rim, glass, back, hood);
    head.position.set(Math.sin(a) * 0.72, 2.6, 0.12);
    head.rotation.set(0.1, a, 0, 'YXZ');
    g.add(head);
  }
  return g;
}

function summitModel(): THREE.Group {
  const wood = new THREE.MeshStandardMaterial({ color: 0x5b3a20, roughness: 0.85 });
  const g = new THREE.Group();
  const face = panel(3.4, 1.5, (c, w, h) => {
    c.fillStyle = '#4a2d17';
    c.fillRect(0, 0, w, h);
    c.strokeStyle = '#e9dcc0';
    c.lineWidth = 5;
    c.strokeRect(14, 14, w - 28, h - 28);
    c.fillStyle = '#f6ecd4';
    c.font = `700 104px ${FONT}`;
    c.fillText('武　嶺', w / 2, h * 0.39);
    c.font = `500 36px ${FONT}`;
    c.fillText('海拔 3275 公尺', w / 2, h * 0.77);
  });
  face.position.set(0, 2.1, 0.12);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.14, 0.3), wood);
  beam.position.set(0, 2.95, 0);
  g.add(pole(3, 0.1, wood, -1.6), pole(3, 0.1, wood, 1.6), beam, face);
  return g;
}

/** 道路端點的橘白拒馬 */
function barricade(road: RoadPath, index: number): THREE.Group {
  const p = road.at(index);
  const g = new THREE.Group();
  const legs = metal();
  const stripes: Draw = (c, w, h) => {
    c.fillStyle = '#f4f4f0';
    c.fillRect(0, 0, w, h);
    c.fillStyle = '#f0640a';
    for (let x = -h; x < w; x += 90) {
      c.beginPath();
      c.moveTo(x, h);
      c.lineTo(x + h, 0);
      c.lineTo(x + h + 45, 0);
      c.lineTo(x + 45, h);
      c.fill();
    }
  };
  for (const x of [-3.5, 0, 3.5]) {
    for (const y of [0.95, 0.55]) {
      for (const turn of [0, Math.PI]) {
        const board = panel(2.6, 0.28, stripes);
        board.position.set(x, y, turn ? -0.03 : 0.03); // 前後錯開，背板才不會擋住另一面
        board.rotation.y = turn;
        g.add(board);
      }
    }
    for (const dx of [-1.1, 1.1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.1, 0.06), legs);
      leg.position.set(x + dx, 0.55, 0);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.7), legs);
      foot.position.set(x + dx, 0.03, 0);
      g.add(leg, foot);
    }
  }
  g.position.set(p.x, p.y, p.z);
  g.rotation.y = Math.atan2(p.fx, p.fz);
  return g;
}
