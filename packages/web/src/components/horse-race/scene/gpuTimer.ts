import type * as THREE from "three";

// 自動で画質を調整するための、GPU の見分けと計測。

/** GPU の名前。Chrome と Safari は RENDERER に決まった名前を返し、本当の名前は拡張で教える */
export function gpuName(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const name: string = gl.getParameter(gl.RENDERER);
  // Firefox は RENDERER に本当の名前を入れていて、拡張を使うとコンソールに警告を出す
  if (name !== "WebKit WebGL") return name;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : name;
}

// EXT_disjoint_timer_query_webgl2 の定数
const TIME_ELAPSED = 0x88bf;
const GPU_DISJOINT = 0x8fbb;

/**
 * 1 フレームの描画に GPU がかけた時間を測る。結果は数フレーム遅れて出るので、頼む計測は一度に 1 つだけにする。
 * 測れないブラウザ（Safari など）では、何も頼まず何も返さない
 */
export class GpuTimer {
  private query: WebGLQuery | null = null;
  private state: "idle" | "running" | "waiting" = "idle";
  private turn = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  private get gl() {
    return this.renderer.getContext() as WebGL2RenderingContext;
  }

  begin() {
    if (this.state !== "idle" || !this.renderer.extensions.has("EXT_disjoint_timer_query_webgl2")) return;
    // ビジョンの中継映像は数フレームに 1 度しか描かない。いつも同じ番のフレームを測らないよう、間をずらす
    if (++this.turn % 3 === 0) return;
    this.query ??= this.gl.createQuery();
    if (!this.query) return;
    this.gl.beginQuery(TIME_ELAPSED, this.query);
    this.state = "running";
  }

  end() {
    if (this.state !== "running") return;
    this.gl.endQuery(TIME_ELAPSED);
    this.state = "waiting";
  }

  /** 前に頼んだ計測の結果（ms）。まだ出ていないときと、信用できないときは undefined */
  read(): number | undefined {
    if (this.state !== "waiting" || !this.query) return undefined;
    const { gl } = this;
    const available: boolean | null = gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE);
    if (available === false) return undefined;
    this.state = "idle";
    if (available === null) {
      // コンテキストが失われると、復帰しても前の計測の結果は出ない
      this.query = null;
      return undefined;
    }
    // クロックの切り替えなどをまたいだ計測は、GPU が自ら無効と知らせる
    if (gl.getParameter(GPU_DISJOINT)) return undefined;
    return gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
  }

  dispose() {
    this.gl.deleteQuery(this.query);
  }
}
