import type { Pass } from 'postprocessing';
import type { Mesh, Object3D, WebGLRenderer } from 'three';

/** 量整幀的 GPU 時間，用來分辨「畫不動」和「螢幕或瀏覽器本來就只給 30 Hz」。 */
export class FrameTimer {
  /** 平滑後的毫秒數；null 為瀏覽器不支援 */
  ms: number | null = null;
  private readonly gl: WebGL2RenderingContext;
  private readonly ok: boolean;
  private busy = false;

  constructor(renderer: WebGLRenderer) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.ok = !!this.gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }

  run(draw: () => void): void {
    const gl = this.gl;
    if (!this.ok || this.busy) return draw();
    const query = gl.createQuery()!;
    this.busy = true;
    gl.beginQuery(TIME_ELAPSED, query);
    draw();
    gl.endQuery(TIME_ELAPSED);
    const poll = () => {
      if (gl.isContextLost()) return;
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return void setTimeout(poll, 8);
      const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
      if (!gl.getParameter(DISJOINT)) this.ms = this.ms === null ? ms : this.ms + (ms - this.ms) * 0.15;
      gl.deleteQuery(query);
      this.busy = false;
    };
    setTimeout(poll, 8);
  }
}

const TIME_ELAPSED = 0x88bf;
const DISJOINT = 0x8fbb;

/** 用 EXT_disjoint_timer_query 量每個後製 pass 的 GPU 時間。瀏覽器不支援時結果為空。 */
export class PassTimers {
  enabled = false;
  private readonly average = new Map<string, number>();
  private busy = false;
  private turn = 0;
  private passes = 0;
  private list: readonly Pass[] = [];
  private gl: WebGL2RenderingContext | null = null;
  private group = 0;

  constructor(renderer: WebGLRenderer, passes: readonly Pass[], private readonly scene: Object3D) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!gl.getExtension('EXT_disjoint_timer_query_webgl2')) return;
    this.gl = gl;
    this.passes = passes.length;
    this.list = passes;
    passes.forEach((pass, index) => {
      const effects = (pass as unknown as { effects?: { name: string }[] }).effects;
      const name = effects?.map((e) => e.name.replace('Effect', '')).join('+') || (pass.name ?? '').replace('Pass', '') || 'N8AO';
      const render = pass.render.bind(pass);
      pass.render = (...args) => {
        // 一次只量一個 pass，輪流進行；查詢不能巢狀
        if (!this.enabled || this.busy || this.turn % (this.passes + 1) !== index) return render(...args);
        const query = gl.createQuery()!;
        this.busy = true;
        gl.beginQuery(TIME_ELAPSED, query);
        render(...args);
        gl.endQuery(TIME_ELAPSED);
        const poll = () => {
          if (gl.isContextLost()) return;
          if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return void setTimeout(poll, 8);
          if (!gl.getParameter(DISJOINT)) {
            const ms = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
            const old = this.average.get(name) ?? ms;
            this.average.set(name, old + (ms - old) * 0.2);
          }
          gl.deleteQuery(query);
          this.turn++;
          this.busy = false;
        };
        setTimeout(poll, 8);
      };
    });
  }

  /**
   * 每幀繪製前呼叫。輪到場景時挑一組標了 userData.timer 的物件，
   * 逐一量它們在主畫面的繪製時間再加總，得到草葉、樹、路面各自的成本。
   */
  begin(): void {
    const gl = this.gl;
    if (gl && this.enabled && !this.busy) while (this.list[this.turn % (this.passes + 1)]?.enabled === false) this.turn++; // 這次沒有用到的步驟
    if (!gl || !this.enabled || this.busy || this.turn % (this.passes + 1) !== this.passes) return;
    const groups = new Map<string, Mesh[]>();
    this.scene.traverseVisible((o) => {
      const name = o.userData.timer as string | undefined;
      if (!name) return;
      const list = groups.get(name);
      if (list) list.push(o as Mesh);
      else groups.set(name, [o as Mesh]);
    });
    const names = [...groups.keys()];
    for (const key of this.average.keys()) if (key.startsWith('·') && !groups.has(key.slice(1))) this.average.delete(key);
    if (!names.length) return void this.turn++;
    const name = names[this.group++ % names.length];
    const queries: WebGLQuery[] = [];
    this.busy = true;
    for (const mesh of groups.get(name)!) {
      const { onBeforeRender, onAfterRender } = mesh;
      let query: WebGLQuery | null = null;
      mesh.onBeforeRender = () => {
        if (!query) gl.beginQuery(TIME_ELAPSED, (query = gl.createQuery()!));
      };
      mesh.onAfterRender = () => {
        if (!query || queries.includes(query)) return;
        gl.endQuery(TIME_ELAPSED);
        queries.push(query);
        mesh.onBeforeRender = onBeforeRender;
        mesh.onAfterRender = onAfterRender;
      };
      // 鏡頭外的物件不會畫到，下一輪之前還原
      setTimeout(() => {
        mesh.onBeforeRender = onBeforeRender;
        mesh.onAfterRender = onAfterRender;
      }, 0);
    }
    const poll = () => {
      if (gl.isContextLost()) return;
      if (queries.length && !gl.getQueryParameter(queries[queries.length - 1], gl.QUERY_RESULT_AVAILABLE)) return void setTimeout(poll, 8);
      if (!gl.getParameter(DISJOINT)) {
        const ms = queries.reduce<number>((s, q) => s + gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6, 0);
        const key = `·${name}`;
        const old = this.average.get(key) ?? ms;
        this.average.set(key, old + (ms - old) * 0.3);
      }
      for (const q of queries) gl.deleteQuery(q);
      this.turn++;
      this.busy = false;
    };
    setTimeout(poll, 8);
  }

  /** 名稱以「·」開頭的是場景繪製（Render）裡面的細項，不可和其他項目相加 */
  get results(): [string, number][] {
    return [...this.average];
  }
}
