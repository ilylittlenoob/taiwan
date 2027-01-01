import * as THREE from 'three';

const V = THREE.Vector3;
const Q = THREE.Quaternion;
type V3 = THREE.Vector3;
type Quat = THREE.Quaternion;

/**
 * 角色骨架的姿勢解算（純計算，不需要畫面）。
 * 每根骨頭記「相對於建模姿勢轉了多少」（turn，角色座標的旋轉），沒有指定的骨頭跟著父骨頭走。
 * 這樣就不必管各骨頭自己的軸向，換一副骨架也能用。
 * 角色座標：x 往左、y 往上、z 往前，公尺，y = 0 是腳底。
 */
export class Rig {
  readonly names: string[] = [];
  private readonly index = new Map<string, number>();
  private readonly parent: number[] = [];
  private readonly rest: V3[] = [];
  private readonly restRot: Quat[] = [];
  private readonly turns: Quat[] = [];
  private readonly given: boolean[] = [];
  private readonly at: V3[] = [];
  /** 大袖子垂下來的布：左邊 1、右邊 -1、其他 0 */
  private readonly drape: number[] = [];
  /** 根骨頭的父節點（骨架外層）相對於角色座標 */
  private readonly frame = new THREE.Matrix4();
  private readonly frameRot = new Q();
  /** 根骨頭移到哪裡 */
  readonly origin = new V();

  constructor(
    private readonly bones: THREE.Bone[],
    /** 骨架外面那層節點（角色座標的原點） */
    space: THREE.Object3D,
    /** 身高縮放：1 是建模時的身高 */
    readonly scale = 1,
    /** 建模時的身高（公尺） */
    readonly tall = 1.75,
  ) {
    space.updateWorldMatrix(true, true);
    const toRoot = space.matrixWorld.clone().invert();
    const m = new THREE.Matrix4();
    const s = new V();
    bones.forEach((b, i) => {
      this.names.push(b.name);
      this.index.set(b.name, i);
      m.multiplyMatrices(toRoot, b.matrixWorld);
      const [p, q] = [new V(), new Q()];
      m.decompose(p, q, s);
      this.rest.push(p.multiplyScalar(scale));
      this.restRot.push(q);
      this.turns.push(new Q());
      this.given.push(false);
      this.drape.push(b.name === 'drapeL' ? 1 : b.name === 'drapeR' ? -1 : 0);
      this.at.push(p.clone());
    });
    bones.forEach((b, i) => {
      this.parent[i] = b.parent ? bones.indexOf(b.parent as THREE.Bone) : -1;
      if (this.parent[i] >= i) throw new Error('骨架順序錯誤');
    });
    if (bones[0].parent) this.frame.multiplyMatrices(toRoot, bones[0].parent.matrixWorld);
    this.frame.decompose(new V(), this.frameRot, s);
    this.frame.invert();
    this.frameRot.invert();
    this.origin.copy(this.rest[0]);
  }

  has(name: string): boolean {
    return this.index.has(name);
  }

  private i(name: string): number {
    const i = this.index.get(name);
    if (i === undefined) throw new Error(`骨架缺少 ${name}`);
    return i;
  }

  /** 建模姿勢的關節位置 */
  restAt(name: string): V3 {
    return this.rest[this.i(name)];
  }

  /** 指定骨頭相對於建模姿勢的旋轉 */
  set(name: string, turn: Quat): void {
    const i = this.i(name);
    this.turns[i].copy(turn);
    this.given[i] = true;
  }

  /** 目前（上一次 solve 後）的關節位置與旋轉 */
  pos(name: string): V3 {
    return this.at[this.i(name)];
  }

  turn(name: string): Quat {
    return this.turns[this.i(name)];
  }

  /** 大袖子不跟著手臂轉，永遠往下垂；手臂放下時布面轉到身體側面 */
  private hang(i: number, p: number): void {
    const side = this.drape[i];
    const d = new V(side, 0, 0).applyQuaternion(this.turns[p]);
    d.set(d.x, 0, d.z + 0.5).normalize();
    this.turns[i].setFromAxisAngle(d.set(0, 1, 0), Math.atan2(-d.z * side, d.x * side));
  }

  /** 由根往下算出全部關節。upto 給名字時只算到那裡為止的祖先鏈 */
  solve(): void {
    const v = new V();
    for (let i = 0; i < this.bones.length; i++) {
      const p = this.parent[i];
      if (p < 0) this.at[i].copy(this.origin);
      else {
        if (this.drape[i]) this.hang(i, p);
        else if (!this.given[i]) this.turns[i].copy(this.turns[p]);
        this.at[i].copy(this.at[p]).add(v.copy(this.rest[i]).sub(this.rest[p]).applyQuaternion(this.turns[p]));
      }
    }
  }

  /** 把算好的姿勢寫回 three 的骨頭，並清掉指定，準備下一幀 */
  apply(): void {
    const [a, b] = [new Q(), new Q()];
    for (let i = 0; i < this.bones.length; i++) {
      const p = this.parent[i];
      b.copy(this.turns[i]).multiply(this.restRot[i]);
      if (p < 0) {
        this.bones[i].quaternion.copy(this.frameRot).multiply(b);
        this.bones[i].position.copy(this.at[i]).divideScalar(this.scale).applyMatrix4(this.frame);
      } else this.bones[i].quaternion.copy(a.copy(this.turns[p]).multiply(this.restRot[p]).invert().multiply(b));
      this.given[i] = false;
    }
  }
}

/** 由兩個方向（主軸、次軸）建立的旋轉：把 (d0, s0) 轉到 (d1, s1) */
export function frameTurn(d0: V3, s0: V3, d1: V3, s1: V3): Quat {
  return basis(d1, s1).multiply(basis(d0, s0).invert());
}

export function basis(d: V3, s: V3): Quat {
  const x = d.clone().normalize();
  const y = s.clone().addScaledVector(x, -s.dot(x)).normalize();
  return new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new V().crossVectors(x, y)));
}

/** 繞著 axis 的扭轉角（弧度，±π） */
export function twistOf(q: Quat, axis: V3): number {
  const d = q.x * axis.x + q.y * axis.y + q.z * axis.z;
  let a = 2 * Math.atan2(d, q.w);
  if (a > Math.PI) a -= 2 * Math.PI;
  if (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/** 兩節肢體：根部、末端的目標、兩段長度、彎曲時中間關節朝哪邊凸出 → 中間關節的位置。搆不到時伸直 */
export function twoBone(root: V3, target: V3, a: number, b: number, pole: V3): { mid: V3; end: V3; short: number } {
  const d = target.clone().sub(root);
  const want = d.length();
  const len = Math.min(want, (a + b) * 0.9985);
  d.divideScalar(want || 1);
  const x = (a * a - b * b + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  const p = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
  return { mid: root.clone().addScaledVector(d, x).addScaledVector(p, h), end: root.clone().addScaledVector(d, len), short: want - len };
}
