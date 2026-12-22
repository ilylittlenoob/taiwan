import { enclosure, streams } from './acoustics';
import { Group, InstancedMesh, Mesh, Vector3, type Material, type Texture, type WebGLRenderer } from 'three';
import { CameraBlock } from './CameraBlock';
import { cheapen } from '../core/cheapen';
import type { Quality } from '../core/quality';
import { GrassBlades } from './GrassBlades';
import { buildLandmarks, type Landmarks } from './Landmarks';
import { buildProps } from './Props';
import { buildFlatGround, buildRoadMesh } from './RoadMesh';
import { RoadPath } from './RoadPath';
import { planEdges, planProps, type EdgePlan, type Side } from './roadside';
import { shadedIce, TerrainField } from './TerrainField';
import { buildTerrain } from './TerrainMesh';
import { TEST_LEVEL } from './testTrack';
import { buildTunnels } from './Tunnel';
import type { LevelDefinition, LevelMode } from './types';
import { buildVegetation } from './Vegetation';
import { loadWuling, WULING_MODES } from './wuling';

export interface LevelEntry {
  id: string;
  name: string;
  description: string;
  modes: LevelMode[];
  load(): Promise<LevelDefinition>;
}

export const LEVELS: LevelEntry[] = [
  {
    id: 'wuling',
    name: '武嶺（台14甲）',
    description: '鳶峰到武嶺，海拔 2750 爬升到 3275 公尺，全長 7.4 公里。真實道路與地形。',
    modes: WULING_MODES,
    load: loadWuling,
  },
  {
    id: 'test',
    name: '測試環道',
    description: '環形練習場，有髮夾彎、S 彎與一段隧道。',
    modes: TEST_LEVEL.modes,
    load: async () => TEST_LEVEL,
  },
];

/** 由 LevelDefinition 組出道路與場景。road、terrain、ice 不依賴畫質，scene 可重建。 */
export class Level {
  readonly road: RoadPath;
  readonly terrain: TerrainField | null;
  readonly ice: Float32Array;
  /** 沿路的山壁包圍程度 0~1（回聲）與溪溝位置，聲音用 */
  readonly echo: Float32Array;
  readonly streams: [number, number, number][];
  readonly edges: Record<Side, EdgePlan>;
  /** 追尾鏡頭的遮擋判斷 */
  readonly block: CameraBlock;
  readonly root = new Group();
  private landmarks: Landmarks | null = null;
  private readonly seen = new Vector3(1e6, 0, 0);
  private culled: { mesh: InstancedMesh; center: Vector3; from: number; to: number }[] = [];
  private blades: GrassBlades | null = null;
  private release: (() => void) | null = null;

  constructor(readonly def: LevelDefinition) {
    this.road = new RoadPath(def.points, def.closed);
    this.terrain = def.macro ? new TerrainField(this.road, def) : null;
    const side = (s: Side) => planEdges(this.road, this.terrain, s, def.highway);
    this.edges = { [-1]: side(-1), 1: side(1) } as Record<Side, EdgePlan>;
    this.block = new CameraBlock(this.road, this.terrain, this.edges, def.tunnels);
    this.ice = shadedIce(this.road, this.terrain);
    this.echo = enclosure(this.road, this.terrain);
    this.streams = streams(this.road, this.terrain);
  }

  build(q: Quality, gl: WebGLRenderer): void {
    this.clear();
    const { road, terrain, def, ice, root, edges } = this;
    root.add(
      buildRoadMesh(road, edges, ice, !!def.highway, q),
      terrain ? buildTerrain(def, road, terrain, edges, q) : buildFlatGround(road),
      buildProps(road, planProps(road, def, { edges, ice })),
    );
    if (def.tunnels) root.add(buildTunnels(road, def.tunnels));
    if (terrain) {
      const plants = buildVegetation(def, road, terrain, q, gl);
      this.release = plants.dispose;
      root.add(plants.root);
      if (q.blades) root.add((this.blades = new GrassBlades(road, terrain, edges, def.baseAltitude ?? 0, q.blades)).root);
      this.landmarks = buildLandmarks(def, road, q);
      root.add(this.landmarks.root);
    }
    if (q.cheapMaterials) cheapen(root);
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!(o instanceof InstancedMesh) || !o.userData.range) return;
      o.computeBoundingSphere();
      const { radius } = o.boundingSphere!;
      const { from = 0, range, center = o.boundingSphere!.center } = o.userData;
      // 同一段的近、遠模型要用同一個切換距離
      this.culled.push({ mesh: o, center, from, to: from || range < 130 ? range + (range < 60 ? radius : 0) : range + radius });
    });
  }

  /** 遠處的草叢與樹不畫；單車騎士沿路前進。 */
  update(dt: number, camera: Vector3): void {
    for (const c of this.culled) {
      const d = c.center.distanceTo(camera);
      c.mesh.visible = d >= c.from && d < c.to;
    }
    const jump = this.seen.distanceTo(camera) > 20;
    this.seen.copy(camera);
    this.blades?.update(camera, jump);
    this.landmarks?.update(dt);
  }

  /** 在隧道內的程度 0~1，洞口附近漸變 */
  tunnelAt(s: number): number {
    let k = 0;
    for (const [a, b] of this.def.tunnels ?? []) k = Math.max(k, Math.min(1, Math.max(0, Math.min(s - a, b - s) / 6 + 0.4)));
    return k;
  }

  clear(): void {
    this.culled = [];
    this.landmarks = null;
    this.release?.();
    this.release = null;
    this.blades?.dispose();
    this.blades = null;
    this.seen.set(1e6, 0, 0);
    this.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as Material[]) {
        for (const v of Object.values(m)) if (v && typeof v === 'object' && 'isTexture' in v) (v as { dispose(): void }).dispose();
        for (const t of (m.userData.textures as Texture[] | undefined) ?? []) t.dispose();
        m.dispose();
      }
      if (o instanceof InstancedMesh) o.dispose();
    });
    this.root.clear();
  }
}
