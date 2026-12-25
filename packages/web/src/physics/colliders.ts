// 球が当たる形状。どれも「球の中心から面までの距離と法線」を面の式から直接求める
// （ポリゴン化しないので、面の継ぎ目で跳ねる幽霊衝突が起きない）。
import type { SurfaceKind } from "./types";

export interface Material {
  /** 速い衝突での反発係数。遅い衝突では 0 に近づく（BallWorld 側） */
  restitution: number;
  /** クーロン摩擦係数 */
  friction: number;
  /** 転がり抵抗係数（減速 ≒ 係数 × 重力 × 5/7） */
  rolling: number;
  /** 接点まわりの自転（こま回り）にかかる抵抗係数 */
  spin: number;
}

/** 接触の受け口。dist は球の中心から面まで、n は面から球へ向かう単位法線、v は面の速度、w は面の角速度 */
export interface ContactSink {
  add(
    dist: number,
    nx: number,
    ny: number,
    nz: number,
    vx: number,
    vy: number,
    vz: number,
    wx: number,
    wy: number,
    wz: number
  ): void;
  /** 直前の add を、反動で回る 1 自由度の物体（z 軸まわり）に結び付ける。l は dv/dω */
  attach(body: SpinBody, lx: number, ly: number): void;
  /** 直前の add の種類を、コライダー既定のものから差し替える */
  label(surface: SurfaceKind): void;
}

export interface SpinBody {
  /** z 軸まわりの角速度（反時計回りが正） */
  omega: number;
  /** 慣性モーメント（kg m²）。Infinity なら球に押されない */
  readonly inertia: number;
}

/** 時間とともに動くもの。衝突時刻まで戻すことがあるので、過去の時刻でも呼ばれる */
export interface Mover {
  advanceTo(time: number): void;
  /** 1 サブステップに 1 回だけ呼ばれる減衰 */
  damp?(dt: number): void;
}

export interface Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  /** 自分が乗っている動くもの。BallWorld が重複を除いて進める */
  readonly mover?: Mover;
  /** 中心 (x,y,z) から reach 以内の面を sink に報告する */
  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void;
}

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// 回転する枠

export interface RotorFrameOptions {
  angle: number;
  /** 初期角速度（θ の増える向きが正） */
  omega: number;
  /** 十分時間がたったときの角速度。省略すると 0（decay=0 なら一定速） */
  omegaEnd?: number;
  /** 減速の速さ（1/s）。0 なら等速 */
  decay?: number;
}

/** y 軸まわりに回る盤。角度は時刻の式で決まる（球の反動は受けない） */
export class RotorFrame implements Mover {
  angle: number;
  omega: number;
  cos: number;
  sin: number;
  private readonly angle0: number;
  private readonly omega0: number;
  private readonly omegaEnd: number;
  private readonly decay: number;

  constructor({ angle, omega, omegaEnd = 0, decay = 0 }: RotorFrameOptions) {
    this.angle0 = angle;
    this.omega0 = omega;
    this.omegaEnd = omegaEnd;
    this.decay = decay;
    this.angle = angle;
    this.omega = omega;
    this.cos = Math.cos(angle);
    this.sin = Math.sin(angle);
  }

  angleAt(time: number): number {
    if (this.decay === 0) {
      return this.angle0 + this.omega0 * time;
    }
    const faded = (1 - Math.exp(-this.decay * time)) / this.decay;
    return this.angle0 + this.omegaEnd * time + (this.omega0 - this.omegaEnd) * faded;
  }

  advanceTo(time: number): void {
    if (this.decay === 0) {
      this.angle = this.angle0 + this.omega0 * time;
    } else {
      const fade = Math.exp(-this.decay * time);
      const extra = this.omega0 - this.omegaEnd;
      this.omega = this.omegaEnd + extra * fade;
      this.angle = this.angle0 + this.omegaEnd * time + (extra * (1 - fade)) / this.decay;
    }
    this.cos = Math.cos(this.angle);
    this.sin = Math.sin(this.angle);
  }
}

// ---------------------------------------------------------------------------
// 2D の近傍探索と折れ線

/** 2D の格子。セルごとに「そのセルの中から reach 以内にあり得る要素」を前計算し、探索を O(1) にする */
class CellGrid {
  readonly starts: Int32Array;
  readonly items: Int32Array;
  private readonly minU: number;
  private readonly minV: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly invCell: number;

  constructor(
    bounds: { minU: number; maxU: number; minV: number; maxV: number },
    cell: number,
    count: number,
    reach: number,
    distance: (item: number, u: number, v: number) => number
  ) {
    this.minU = bounds.minU - reach;
    this.minV = bounds.minV - reach;
    this.cols = Math.max(1, Math.ceil((bounds.maxU + reach - this.minU) / cell));
    this.rows = Math.max(1, Math.ceil((bounds.maxV + reach - this.minV) / cell));
    this.invCell = 1 / cell;
    this.starts = new Int32Array(this.cols * this.rows + 1);
    const items: number[] = [];
    const limit = reach + cell * Math.SQRT1_2 + 1e-9;
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const u = this.minU + (col + 0.5) * cell;
        const v = this.minV + (row + 0.5) * cell;
        for (let i = 0; i < count; i++) {
          if (distance(i, u, v) <= limit) {
            items.push(i);
          }
        }
        this.starts[row * this.cols + col + 1] = items.length;
      }
    }
    this.items = Int32Array.from(items);
  }

  /** 範囲外なら -1 */
  cellAt(u: number, v: number): number {
    const col = Math.floor((u - this.minU) * this.invCell);
    const row = Math.floor((v - this.minV) * this.invCell);
    return col >= 0 && row >= 0 && col < this.cols && row < this.rows ? row * this.cols + col : -1;
  }
}

/** [u, v] の組。回転面では [半径 r, 高さ y]、盤面の壁では [x, y] */
export type Point2 = readonly [number, number];

const MAX_HITS = 8;

/** 点から折れ線への局所的な最近点をすべて求める（凹んだ角では 2 面に同時に触れる） */
class PolylineIndex {
  hitCount = 0;
  readonly hitU = new Float64Array(MAX_HITS);
  readonly hitV = new Float64Array(MAX_HITS);
  readonly normalU = new Float64Array(MAX_HITS);
  readonly normalV = new Float64Array(MAX_HITS);
  readonly dist = new Float64Array(MAX_HITS);
  private readonly u: Float64Array;
  private readonly v: Float64Array;
  private readonly du: Float64Array;
  private readonly dv: Float64Array;
  private readonly len: Float64Array;
  /** 頂点での傾き dv/du（両隣の区間の傾きの、長さで重み付けした平均） */
  private readonly vertexSlope: Float64Array;
  private readonly segments: number;
  private readonly oriented: boolean;
  private readonly closed: boolean;
  private readonly grid: CellGrid;

  constructor(points: readonly Point2[], reach: number, oriented: boolean) {
    const clean = points.filter(
      (p, i) => i === 0 || Math.hypot(p[0] - points[i - 1][0], p[1] - points[i - 1][1]) > 1e-9
    );
    if (clean.length < 2) {
      throw new Error("polyline needs at least two distinct points");
    }
    const n = clean.length - 1;
    this.segments = n;
    this.oriented = oriented;
    this.closed = Math.hypot(clean[0][0] - clean[n][0], clean[0][1] - clean[n][1]) < 1e-9;
    this.u = Float64Array.from(clean, p => p[0]);
    this.v = Float64Array.from(clean, p => p[1]);
    this.du = new Float64Array(n);
    this.dv = new Float64Array(n);
    this.len = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const du = this.u[i + 1] - this.u[i];
      const dv = this.v[i + 1] - this.v[i];
      this.len[i] = Math.hypot(du, dv);
      this.du[i] = du / this.len[i];
      this.dv[i] = dv / this.len[i];
    }
    this.vertexSlope = Float64Array.from(clean, (_, i) => {
      const before = Math.max(0, i - 1);
      const after = Math.min(n - 1, i);
      const wb = this.u[before + 1] - this.u[before];
      const wa = this.u[after + 1] - this.u[after];
      return (
        ((this.v[before + 1] - this.v[before]) * (wa / wb) + (this.v[after + 1] - this.v[after]) * (wb / wa)) /
        (wa + wb)
      );
    });
    this.grid = new CellGrid(
      {
        minU: Math.min(...this.u),
        maxU: Math.max(...this.u),
        minV: Math.min(...this.v),
        maxV: Math.max(...this.v),
      },
      reach * 0.5,
      n,
      reach,
      (i, u, v) => {
        const t = Math.min(this.len[i], Math.max(0, (u - this.u[i]) * this.du[i] + (v - this.v[i]) * this.dv[i]));
        const eu = u - this.u[i] - this.du[i] * t;
        const ev = v - this.v[i] - this.dv[i] * t;
        return Math.sqrt(eu * eu + ev * ev);
      }
    );
  }

  find(pu: number, pv: number, reach: number): number {
    this.hitCount = 0;
    const cell = this.grid.cellAt(pu, pv);
    if (cell < 0) {
      return 0;
    }
    const { items, starts } = this.grid;
    const { u, v, du, dv, len, segments } = this;
    const end = starts[cell + 1];
    for (let k = starts[cell]; k < end; k++) {
      const i = items[k];
      const eu = pu - u[i];
      const ev = pv - v[i];
      const t = eu * du[i] + ev * dv[i];
      if (t >= 0 && t <= len[i]) {
        const s = ev * du[i] - eu * dv[i];
        if (s < reach && s > -reach) {
          // 向きのある面では、裏へ回った球も表へ押し戻す
          const flip = s < 0 && !this.oriented ? -1 : 1;
          this.push(u[i] + du[i] * t, v[i] + dv[i] * t, -dv[i] * flip, du[i] * flip, s * flip);
        }
        continue;
      }
      // 頂点は、両隣のどちらの面からも外れているとき（凸の角）だけ 1 回報告する
      let vertex: number;
      if (t > len[i]) {
        vertex = i + 1;
        const next = i + 1 < segments ? i + 1 : this.closed ? 0 : -1;
        if (next >= 0 && (pu - u[next]) * du[next] + (pv - v[next]) * dv[next] >= 0) {
          continue;
        }
      } else {
        if (i > 0 || this.closed) {
          continue;
        }
        vertex = 0;
      }
      const cu = pu - u[vertex];
      const cv = pv - v[vertex];
      const d = Math.sqrt(cu * cu + cv * cv);
      if (d >= reach || d < 1e-12) {
        continue;
      }
      if (this.oriented && cv * du[i] - cu * dv[i] < 0) {
        const next = i + 1 < segments ? i + 1 : i;
        if (cv * du[next] - cu * dv[next] < 0) {
          continue;
        }
      }
      this.push(u[vertex], v[vertex], cu / d, cv / d, d);
    }
    return this.hitCount;
  }

  /** u の増える向きに 1 価な折れ線として見た高さ */
  heightAt(pu: number): number {
    const i = this.segmentAt(pu);
    return this.v[i] + (this.dv[i] / this.du[i]) * (pu - this.u[i]);
  }

  slopeAt(pu: number): number {
    const i = this.segmentAt(pu);
    return this.dv[i] / this.du[i];
  }

  // 折れ線の頂点を通る、傾きの途切れない曲線（3 次エルミート補間）。等間隔に刻んだ放物線なら元の曲線に一致する

  smoothHeightAt(pu: number): number {
    const i = this.segmentAt(pu);
    const w = this.u[i + 1] - this.u[i];
    const t = (pu - this.u[i]) / w;
    const rise = this.v[i + 1] - this.v[i];
    const a = this.vertexSlope[i] * w - rise;
    const b = rise - this.vertexSlope[i + 1] * w;
    return this.v[i] + t * rise + t * (1 - t) * (a * (1 - t) + b * t);
  }

  smoothSlopeAt(pu: number): number {
    const i = this.segmentAt(pu);
    const w = this.u[i + 1] - this.u[i];
    const t = (pu - this.u[i]) / w;
    const rise = this.v[i + 1] - this.v[i];
    const a = this.vertexSlope[i] * w - rise;
    const b = rise - this.vertexSlope[i + 1] * w;
    return (rise + (1 - 2 * t) * (a * (1 - t) + b * t) + t * (1 - t) * (b - a)) / w;
  }

  /** 上の曲線の 2 階微分の、区間ごとの平均 */
  bendAt(pu: number): number {
    const i = this.segmentAt(pu);
    return (this.vertexSlope[i + 1] - this.vertexSlope[i]) / (this.u[i + 1] - this.u[i]);
  }

  private segmentAt(pu: number): number {
    const { u, segments } = this;
    let lo = 0;
    let hi = segments - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (u[mid] <= pu) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo;
  }

  private push(hu: number, hv: number, nu: number, nv: number, d: number): void {
    const k = this.hitCount;
    if (k === MAX_HITS) {
      return;
    }
    this.hitU[k] = hu;
    this.hitV[k] = hv;
    this.normalU[k] = nu;
    this.normalV[k] = nv;
    this.dist[k] = d;
    this.hitCount = k + 1;
  }
}

/** 探索半径の余裕。BallWorld は半径 + CONTACT_MARGIN までの面を集める */
export const CONTACT_MARGIN = 1e-5;

interface BaseOptions {
  surface: SurfaceKind;
  material: Material;
  /** 当たる球の半径（近傍探索の前計算に使う） */
  ballRadius: number;
}

// ---------------------------------------------------------------------------
// 回転面

export interface RevolutionOptions extends BaseOptions {
  /** [r, y] の折れ線。LatheGeometry に渡すものと同じでよい */
  profile: readonly Point2[];
  /** true なら、進行方向の左側（内→外の順に並べたとき上側）だけを表とする */
  oriented?: boolean;
  frame?: RotorFrame;
}

/** 折れ線を y 軸まわりに回した面。中心軸をまたいで反対側の面には当たらない（軸の近くの細い筒には使えない） */
export class RevolutionSurface implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  readonly mover?: RotorFrame;
  private readonly index: PolylineIndex;

  constructor({ surface, material, ballRadius, profile, oriented = false, frame }: RevolutionOptions) {
    this.surface = surface;
    this.material = material;
    this.mover = frame;
    this.index = new PolylineIndex(profile, ballRadius + CONTACT_MARGIN * 2, oriented);
  }

  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    const r = Math.sqrt(x * x + z * z);
    const index = this.index;
    const count = index.find(r, y, reach);
    if (count === 0) {
      return;
    }
    const cx = r > 1e-12 ? x / r : 1;
    const cz = r > 1e-12 ? z / r : 0;
    const omega = this.mover ? this.mover.omega : 0;
    for (let i = 0; i < count; i++) {
      const nr = index.normalU[i];
      const v = omega * index.hitU[i];
      sink.add(index.dist[i], nr * cx, index.normalV[i], nr * cz, -v * cz, 0, v * cx, 0, -omega, 0);
    }
  }
}

export interface HoledDishOptions extends BaseOptions {
  /** [r, y] の折れ線。穴とうねりのある範囲では r が増える順であること */
  profile: readonly Point2[];
  frame?: RotorFrame;
  holes: {
    count: number;
    /** 穴の中心までの距離 */
    ringRadius: number;
    /** 穴の半径（真上から見て円） */
    radius: number;
    /** 0 番の穴の、盤に固定した角度。穴 i は phase + i * 2π / count */
    phase?: number;
    /** 穴の筒の深さ。省略すると半径の 4 倍 */
    depth?: number;
    /** 縁だけ別の種類で報告する（既定 "rim"） */
    rimSurface?: SurfaceKind;
  };
  /** 穴と穴の間を盛り上げる count 回対称のうねり。穴の間で球が止まれなくなる */
  ripple?: {
    /** 穴の間の盛り上がり（m） */
    height: number;
    /** 盛り上がりの中心の半径と、0 になるまでの幅 */
    ringRadius: number;
    halfWidth: number;
  };
  /**
   * 穴のまわりの、すり鉢状の座ぐり。どの穴も同じ形。外周ではなめらかに皿へつながり、縁に近いほど急になる。
   * 傾きが大きいので、あるときは面までの最近点を正確に解く
   */
  countersink?: {
    /** 穴の中心から座ぐりの外周まで。隣の座ぐりとは重ならないこと */
    radius: number;
    /** 穴の縁での深さ（m） */
    depth: number;
    /**
     * 断面の形。0 なら縁に近いほど急な放物線、1 なら縁で水平になる S 字。既定 0。
     * 縁の手前が平らなほど、速い球は穴を飛び越えやすい
     */
    flatness?: number;
  };
}

/** 同じ形の穴が等間隔に並んだ回転面（クルーン） */
export class HoledDish implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  readonly mover?: RotorFrame;
  readonly holeCount: number;
  readonly holeRingRadius: number;
  readonly holeRadius: number;
  readonly holePhase: number;
  private readonly depth: number;
  private readonly rimSurface: SurfaceKind;
  private readonly rippleHeight: number;
  private readonly rippleRing: number;
  private readonly rippleWidth: number;
  private readonly index: PolylineIndex;
  private readonly holeCos: Float64Array;
  private readonly holeSin: Float64Array;
  private readonly sinkRadius: number;
  private readonly sinkDepth: number;
  private readonly sinkFlatness: number;
  /** うねりか座ぐりのある半径の範囲。座ぐりがあるとき、この中は最近点を解いて調べる */
  private readonly fieldFrom: number;
  private readonly fieldTo: number;
  // heightLocal・rippleAt・sinkAt の戻り値の置き場（割り当てを避ける）
  private slopeR = 0;
  private slopeT = 0;
  private sinkSlope = 0;
  private sinkBend = 0;

  constructor({ surface, material, ballRadius, profile, frame, holes, ripple, countersink }: HoledDishOptions) {
    this.surface = surface;
    this.material = material;
    this.mover = frame;
    this.holeCount = holes.count;
    this.holeRingRadius = holes.ringRadius;
    this.holeRadius = holes.radius;
    this.holePhase = holes.phase ?? 0;
    this.depth = holes.depth ?? holes.radius * 4;
    this.rimSurface = holes.rimSurface ?? "rim";
    this.rippleHeight = ripple?.height ?? 0;
    this.rippleRing = ripple?.ringRadius ?? 0;
    this.rippleWidth = ripple?.halfWidth ?? 1;
    this.sinkRadius = countersink?.radius ?? 0;
    this.sinkDepth = countersink?.depth ?? 0;
    this.sinkFlatness = countersink?.flatness ?? 0;
    if (countersink) {
      if (
        countersink.radius <= holes.radius ||
        countersink.radius > holes.ringRadius * Math.sin(Math.PI / holes.count)
      ) {
        throw new Error("countersinks must be wider than the holes and must not overlap");
      }
      // 縁の手前のくぼみが球より急に曲がると、2 か所で触れて弾み続ける
      const hollow = (countersink.depth * (8 * this.sinkFlatness - 2)) / (countersink.radius - holes.radius) ** 2;
      if (hollow * ballRadius > 0.5) {
        throw new Error("countersink curves too tightly for the ball");
      }
    }
    this.fieldFrom = Math.min(
      holes.ringRadius - this.sinkRadius,
      ripple ? this.rippleRing - this.rippleWidth : Infinity
    );
    this.fieldTo = Math.max(holes.ringRadius + this.sinkRadius, ripple ? this.rippleRing + this.rippleWidth : 0);
    // うねりの分だけ折れ線から離れた所でも触れる
    this.index = new PolylineIndex(profile, ballRadius + this.rippleHeight + CONTACT_MARGIN * 2, false);
    this.holeCos = Float64Array.from({ length: holes.count }, (_, i) =>
      Math.cos(this.holePhase + (i * TAU) / holes.count)
    );
    this.holeSin = Float64Array.from({ length: holes.count }, (_, i) =>
      Math.sin(this.holePhase + (i * TAU) / holes.count)
    );
  }

  /** 盤に固定した角度での面の高さ（穴は無視）。メッシュを同じ形で作るのに使う */
  heightAt(r: number, thetaLocal: number): number {
    const pitch = TAU / this.holeCount;
    const delta = thetaLocal - this.holePhase;
    return this.heightLocal(r, delta - Math.round(delta / pitch) * pitch);
  }

  /** ワールド座標から見て一番近い穴の番号 */
  nearestHole(x: number, z: number): number {
    const local = Math.atan2(z, x) - (this.mover ? this.mover.angle : 0) - this.holePhase;
    const k = Math.round((local * this.holeCount) / TAU) % this.holeCount;
    return k < 0 ? k + this.holeCount : k;
  }

  /** 一番近い穴の中心軸からの水平距離 */
  distanceToHole(x: number, z: number): number {
    const k = this.nearestHole(x, z);
    const cos = this.mover ? this.mover.cos : 1;
    const sin = this.mover ? this.mover.sin : 0;
    const hx = this.holeCos[k] * cos - this.holeSin[k] * sin;
    const hz = this.holeSin[k] * cos + this.holeCos[k] * sin;
    return Math.hypot(x - hx * this.holeRingRadius, z - hz * this.holeRingRadius);
  }

  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    const r = Math.sqrt(x * x + z * z);
    const { index, holeRingRadius: ring, holeRadius } = this;
    const nearRing = r > ring - holeRadius && r < ring + holeRadius;
    const count = index.find(r, y, reach + this.rippleHeight);
    if (count === 0 && !nearRing) {
      return;
    }
    const cx = r > 1e-12 ? x / r : 1;
    const cz = r > 1e-12 ? z / r : 0;
    const omega = this.mover ? this.mover.omega : 0;

    // 盤の座標へ移してから、一番近い穴を基準にした座標 (u: 外向き, s: 周方向) にする
    const cos = this.mover ? this.mover.cos : 1;
    const sin = this.mover ? this.mover.sin : 0;
    const lx = cx * cos + cz * sin;
    const lz = cz * cos - cx * sin;
    let k = Math.round(((Math.atan2(lz, lx) - this.holePhase) * this.holeCount) / TAU) % this.holeCount;
    if (k < 0) {
      k += this.holeCount;
    }
    const hc = this.holeCos[k];
    const hs = this.holeSin[k];
    const cd = lx * hc + lz * hs;
    const sd = lz * hc - lx * hs;
    const holeSq = holeRadius * holeRadius;

    let overHole = false;
    if (nearRing) {
      const du = r * cd - ring;
      const ds = r * sd;
      const offsetSq = du * du + ds * ds;
      if (offsetSq < holeSq) {
        const offset = Math.sqrt(offsetSq);
        // 外向きの縁より低ければ筒の中。縁の高さは縁上の点で測る
        const ex = offset > 1e-9 ? du / offset : 1;
        const es = offset > 1e-9 ? ds / offset : 0;
        const eu = ring + holeRadius * ex;
        const ev = holeRadius * es;
        const edge = this.heightLocal(Math.sqrt(eu * eu + ev * ev), Math.atan2(ev, eu));
        if (y <= edge) {
          if (y > edge - this.depth && holeRadius - offset < reach) {
            this.emitLocal(sink, holeRadius - offset, -ex, 0, -es, eu, ev, hc, hs, cos, sin, omega);
            sink.label(this.rimSurface);
          }
          return;
        }
      }
    }

    const solved =
      this.sinkRadius > 0 && r > this.fieldFrom - reach && r < this.fieldTo + reach
        ? this.queryField(r * cd, y, r * sd, reach, sink, hc, hs, cos, sin, omega)
        : false;
    for (let i = 0; i < count; i++) {
      const rc = index.hitU[i];
      // 座ぐりの底では球の中心が折れ線より下に来て法線が裏返るので、向きは絶対値で見る
      if (solved && rc > this.fieldFrom - 1e-4 && rc < this.fieldTo + 1e-4 && Math.abs(index.normalV[i]) > 0.1) {
        continue;
      }
      const du = rc * cd - ring;
      const ds = rc * sd;
      if (du * du + ds * ds < holeSq) {
        overHole = true;
        continue;
      }
      let nr = index.normalU[i];
      let ny = index.normalV[i];
      let nt = 0;
      let dist = index.dist[i];
      const q = (rc - this.rippleRing) / this.rippleWidth;
      if (this.rippleHeight > 0 && ny > 0.1 && q > -1 && q < 1) {
        const lift = this.rippleAt(rc, Math.atan2(sd, cd));
        dist -= lift * ny;
        const gr = nr / ny - this.slopeR;
        const gt = -this.slopeT / rc;
        const inv = 1 / Math.sqrt(gr * gr + 1 + gt * gt);
        nr = gr * inv;
        ny = inv;
        nt = gt * inv;
      }
      if (dist < reach) {
        const v = omega * rc;
        sink.add(dist, nr * cx - nt * cz, ny, nr * cz + nt * cx, -v * cz, 0, v * cx, 0, -omega, 0);
      }
    }
    if (overHole) {
      this.queryRim(r * cd, y, r * sd, reach, sink, hc, hs, cos, sin, omega);
    }
  }

  /**
   * 座ぐりのある範囲の面との接触。面上の最近点 Q は P - Q = (y - h)(-∇h, 1) を満たすので、ニュートン法で解く。
   * 最近点が範囲の中にあれば true（折れ線の側では調べない）
   */
  private queryField(
    u: number,
    y: number,
    s: number,
    reach: number,
    sink: ContactSink,
    hc: number,
    hs: number,
    cos: number,
    sin: number,
    omega: number
  ): boolean {
    let a = u;
    let b = s;
    let gap = 0;
    let gu = 0;
    let gs = 0;
    for (let it = 0; it < 12; it++) {
      const r = Math.sqrt(a * a + b * b);
      gap = y - this.heightLocal(r, Math.atan2(b, a));
      const ca = a / r;
      const cb = b / r;
      const turn = this.slopeT / r;
      gu = this.slopeR * ca - turn * cb;
      gs = this.slopeR * cb + turn * ca;
      if (it === 0 && gap > 3 * reach) {
        // はるか上。届かないことだけわかればよい
        return r > this.fieldFrom && r < this.fieldTo;
      }
      const fu = a - u - gap * gu;
      const fs = b - s - gap * gs;
      if (fu * fu + fs * fs < 1e-20) {
        break;
      }
      // 曲がりは、大きい座ぐりと皿の断面の分だけを入れる（うねりの分は無視しても速く収束する）
      const du = a - this.holeRingRadius;
      const d = Math.sqrt(du * du + b * b);
      const eu = d > 1e-9 ? du / d : 1;
      const es = d > 1e-9 ? b / d : 0;
      this.sinkAt(d);
      const across = d > 1e-9 ? this.sinkSlope / d : this.sinkBend;
      const along = this.sinkBend - across;
      const bend = this.index.bendAt(r);
      const juu = 1 + gu * gu - gap * (across + along * eu * eu + bend * ca * ca);
      const jus = gu * gs - gap * (along * eu * es + bend * ca * cb);
      const jss = 1 + gs * gs - gap * (across + along * es * es + bend * cb * cb);
      const det = juu * jss - jus * jus;
      if (det > 0.05) {
        a -= (jss * fu - jus * fs) / det;
        b -= (juu * fs - jus * fu) / det;
      } else {
        a -= 0.5 * fu;
        b -= 0.5 * fs;
      }
    }
    const foot = Math.sqrt(a * a + b * b);
    if (foot <= this.fieldFrom || foot >= this.fieldTo) {
      return false;
    }
    const du = a - this.holeRingRadius;
    if (du * du + b * b < this.holeRadius * this.holeRadius) {
      this.queryRim(u, y, s, reach, sink, hc, hs, cos, sin, omega);
      return true;
    }
    const size = Math.sqrt(1 + gu * gu + gs * gs);
    if (gap * size < reach) {
      this.emitLocal(sink, gap * size, -gu / size, 1 / size, -gs / size, a, b, hc, hs, cos, sin, omega);
    }
    return true;
  }

  /** 穴の上にいる球と、縁の曲線との最近点。面の最近点が縁を越えた瞬間と連続につながる */
  private queryRim(
    u: number,
    y: number,
    s: number,
    reach: number,
    sink: ContactSink,
    hc: number,
    hs: number,
    cos: number,
    sin: number,
    omega: number
  ): void {
    const { holeRingRadius: ring, holeRadius: rho } = this;
    let phi = Math.atan2(s, u - ring);
    let qu = 0;
    let qs = 0;
    let qy = 0;
    for (let it = 0; it < 4; it++) {
      const c = Math.cos(phi);
      const n = Math.sin(phi);
      qu = ring + rho * c;
      qs = rho * n;
      const qr = Math.sqrt(qu * qu + qs * qs);
      qy = this.heightLocal(qr, Math.atan2(qs, qu));
      if (it === 3) {
        break;
      }
      const tu = -rho * n;
      const ts = rho * c;
      const ty = (this.slopeR * (qu * tu + qs * ts)) / qr + (this.slopeT * (qu * ts - qs * tu)) / (qr * qr);
      const gradient = (u - qu) * tu + (s - qs) * ts + (y - qy) * ty;
      const curvature = Math.max(0.1 * rho * rho, ty * ty + rho * ((u - ring) * c + s * n));
      const step = Math.min(0.5, Math.max(-0.5, gradient / curvature));
      if (Math.abs(step) < 1e-7) {
        break;
      }
      phi += step;
    }
    this.emitRim(sink, u, y, s, qu, qy, qs, reach, hc, hs, cos, sin, omega);
    if (reach > rho) {
      // 穴より大きい球は縁の輪に乗れる。1 点では支えられないので 3 点で受ける
      for (let side = -1; side <= 1; side += 2) {
        const p = phi + (side * TAU) / 3;
        const pu = ring + rho * Math.cos(p);
        const ps = rho * Math.sin(p);
        const py = this.heightLocal(Math.sqrt(pu * pu + ps * ps), Math.atan2(ps, pu));
        this.emitRim(sink, u, y, s, pu, py, ps, reach, hc, hs, cos, sin, omega);
      }
    }
  }

  private emitRim(
    sink: ContactSink,
    u: number,
    y: number,
    s: number,
    qu: number,
    qy: number,
    qs: number,
    reach: number,
    hc: number,
    hs: number,
    cos: number,
    sin: number,
    omega: number
  ): void {
    const du = u - qu;
    const dy = y - qy;
    const ds = s - qs;
    const d = Math.sqrt(du * du + dy * dy + ds * ds);
    if (d < reach && d > 1e-12) {
      this.emitLocal(sink, d, du / d, dy / d, ds / d, qu, qs, hc, hs, cos, sin, omega);
      sink.label(this.rimSurface);
    }
  }

  /** 穴を基準にした座標の接触をワールドへ回して報告する */
  private emitLocal(
    sink: ContactSink,
    dist: number,
    nu: number,
    ny: number,
    ns: number,
    pu: number,
    ps: number,
    hc: number,
    hs: number,
    cos: number,
    sin: number,
    omega: number
  ): void {
    const wc = hc * cos - hs * sin;
    const ws = hs * cos + hc * sin;
    const px = pu * wc - ps * ws;
    const pz = pu * ws + ps * wc;
    sink.add(dist, nu * wc - ns * ws, ny, nu * ws + ns * wc, -omega * pz, 0, omega * px, 0, -omega, 0);
  }

  /** delta は一番近い穴からの角度 */
  private heightLocal(r: number, delta: number): number {
    const lift = this.rippleAt(r, delta);
    if (this.sinkRadius > 0 && r > this.fieldFrom && r < this.fieldTo) {
      const c = Math.cos(delta);
      const n = Math.sin(delta);
      const du = r * c - this.holeRingRadius;
      const ds = r * n;
      const d = Math.sqrt(du * du + ds * ds);
      const sunk = this.sinkAt(d);
      if (d > 1e-9) {
        const gu = (this.sinkSlope * du) / d;
        const gs = (this.sinkSlope * ds) / d;
        this.slopeR += gu * c + gs * n;
        this.slopeT += r * (gs * c - gu * n);
      }
      this.slopeR += this.index.smoothSlopeAt(r);
      return this.index.smoothHeightAt(r) + lift + sunk;
    }
    this.slopeR += this.index.slopeAt(r);
    return this.index.heightAt(r) + lift;
  }

  /** 穴の中心から d だけ離れた所の座ぐりの高さ（0 以下）。穴の中は、縁となめらかにつながる放物面とみなす */
  private sinkAt(d: number): number {
    const { sinkRadius, sinkDepth, sinkFlatness: m, holeRadius } = this;
    if (d >= sinkRadius) {
      this.sinkSlope = 0;
      this.sinkBend = 0;
      return 0;
    }
    const width = sinkRadius - holeRadius;
    if (d < holeRadius) {
      this.sinkBend = (2 * (1 - m) * sinkDepth) / (width * holeRadius);
      this.sinkSlope = this.sinkBend * d;
      return -sinkDepth - 0.5 * this.sinkBend * (holeRadius * holeRadius - d * d);
    }
    const t = (sinkRadius - d) / width;
    this.sinkSlope = (sinkDepth * t * (2 + 4 * m - 6 * m * t)) / width;
    this.sinkBend = (-sinkDepth * (2 + 4 * m - 12 * m * t)) / (width * width);
    return -sinkDepth * t * t * (1 + 2 * m - 2 * m * t);
  }

  private rippleAt(r: number, delta: number): number {
    const q = (r - this.rippleRing) / this.rippleWidth;
    if (this.rippleHeight === 0 || q <= -1 || q >= 1) {
      this.slopeR = 0;
      this.slopeT = 0;
      return 0;
    }
    const window = 0.5 + 0.5 * Math.cos(Math.PI * q);
    const angle = this.holeCount * delta;
    const wave = 0.5 - 0.5 * Math.cos(angle);
    this.slopeR = ((this.rippleHeight * wave * -0.5 * Math.PI) / this.rippleWidth) * Math.sin(Math.PI * q);
    this.slopeT = this.rippleHeight * window * 0.5 * this.holeCount * Math.sin(angle);
    return this.rippleHeight * window * wave;
  }
}

// ---------------------------------------------------------------------------
// 仕切り

export interface RadialFretsOptions {
  surface?: SurfaceKind;
  material: Material;
  frame?: RotorFrame;
  count: number;
  /** 0 番の仕切りの、盤に固定した角度。仕切り i は phase + i * 2π / count */
  phase?: number;
  /** 内端・外端の半径と、丸い上端の中心線の高さ（実際のてっぺんは + halfThickness） */
  inner: Point2;
  outer: Point2;
  halfThickness: number;
}

/** 盤の中心から放射状に立つ、上端の丸い薄い仕切り */
export class RadialFrets implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  readonly mover?: RotorFrame;
  readonly count: number;
  readonly phase: number;
  private readonly inR: number;
  private readonly inY: number;
  private readonly outR: number;
  private readonly topDr: number;
  private readonly topDy: number;
  private readonly topLen: number;
  private readonly maxY: number;
  private readonly half: number;
  private readonly fretCos: Float64Array;
  private readonly fretSin: Float64Array;

  constructor({
    surface = "fret",
    material,
    frame,
    count,
    phase = 0,
    inner,
    outer,
    halfThickness,
  }: RadialFretsOptions) {
    this.surface = surface;
    this.material = material;
    this.mover = frame;
    this.count = count;
    this.phase = phase;
    this.inR = inner[0];
    this.inY = inner[1];
    this.outR = outer[0];
    this.topLen = Math.hypot(outer[0] - inner[0], outer[1] - inner[1]);
    this.topDr = (outer[0] - inner[0]) / this.topLen;
    this.topDy = (outer[1] - inner[1]) / this.topLen;
    this.maxY = Math.max(inner[1], outer[1]);
    this.half = halfThickness;
    this.fretCos = Float64Array.from({ length: count }, (_, i) => Math.cos(phase + (i * TAU) / count));
    this.fretSin = Float64Array.from({ length: count }, (_, i) => Math.sin(phase + (i * TAU) / count));
  }

  /** ワールド座標がどのポケットの上か。ポケット i は仕切り i と i+1 の間 */
  slotAt(x: number, z: number): number {
    const local = Math.atan2(z, x) - (this.mover ? this.mover.angle : 0) - this.phase;
    const k = Math.floor((local * this.count) / TAU) % this.count;
    return k < 0 ? k + this.count : k;
  }

  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    const range = reach + this.half;
    if (y > this.maxY + range) {
      return;
    }
    const rSq = x * x + z * z;
    const far = this.outR + range;
    const near = this.inR - range;
    if (rSq > far * far || (near > 0 && rSq < near * near)) {
      return;
    }
    const cos = this.mover ? this.mover.cos : 1;
    const sin = this.mover ? this.mover.sin : 0;
    const lx = x * cos + z * sin;
    const lz = z * cos - x * sin;
    const position = ((Math.atan2(lz, lx) - this.phase) * this.count) / TAU;
    const k = Math.floor(position);
    this.queryFret(k, lx, y, lz, reach, sink, cos, sin);
    if (this.count > 1) {
      this.queryFret(k + 1, lx, y, lz, reach, sink, cos, sin);
    }
  }

  private queryFret(
    index: number,
    lx: number,
    y: number,
    lz: number,
    reach: number,
    sink: ContactSink,
    cos: number,
    sin: number
  ): void {
    let k = index % this.count;
    if (k < 0) {
      k += this.count;
    }
    const fc = this.fretCos[k];
    const fs = this.fretSin[k];
    const s = lz * fc - lx * fs;
    const range = reach + this.half;
    if (s > range || s < -range) {
      return;
    }
    const u = lx * fc + lz * fs;
    // 仕切りの板（厚み 0）の最近点。板は上端の線より下すべて
    let pu = u < this.inR ? this.inR : u > this.outR ? this.outR : u;
    let py = y;
    if (y > this.inY + ((pu - this.inR) * this.topDy) / this.topDr) {
      let t = (u - this.inR) * this.topDr + (y - this.inY) * this.topDy;
      t = t < 0 ? 0 : t > this.topLen ? this.topLen : t;
      pu = this.inR + this.topDr * t;
      py = this.inY + this.topDy * t;
    }
    const du = u - pu;
    const dy = y - py;
    const d = Math.sqrt(du * du + dy * dy + s * s);
    if (d >= range || d < 1e-12) {
      return;
    }
    const wc = fc * cos - fs * sin;
    const ws = fs * cos + fc * sin;
    const nu = du / d;
    const ns = s / d;
    const omega = this.mover ? this.mover.omega : 0;
    const cu = pu + nu * this.half;
    const cs = ns * this.half;
    const px = cu * wc - cs * ws;
    const pz = cu * ws + cs * wc;
    sink.add(d - this.half, nu * wc - ns * ws, dy / d, nu * ws + ns * wc, -omega * pz, 0, omega * px, 0, -omega, 0);
  }
}

// ---------------------------------------------------------------------------
// ディフレクター

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Spindle {
  center: Vec3;
  /** 長軸の向き（正規化は不要） */
  axis: Vec3;
  halfLength: number;
  /** 長軸に直交する最大の半径。halfLength 以下 */
  halfWidth: number;
}

/** 紡錘形（円弧を弦のまわりに回した形）の突起。斜面に半分埋めてディフレクターにする。16 個程度まで */
export class Spindles implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  private readonly data: Float64Array;
  private readonly count: number;

  constructor({
    surface = "deflector",
    material,
    items,
  }: {
    surface?: SurfaceKind;
    material: Material;
    items: readonly Spindle[];
  }) {
    this.surface = surface;
    this.material = material;
    this.count = items.length;
    this.data = new Float64Array(items.length * 8);
    items.forEach(({ center, axis, halfLength, halfWidth }, i) => {
      const len = Math.hypot(axis.x, axis.y, axis.z);
      const arc = (halfLength * halfLength + halfWidth * halfWidth) / (2 * halfWidth);
      this.data.set([center.x, center.y, center.z, axis.x / len, axis.y / len, axis.z / len, halfLength, arc], i * 8);
    });
  }

  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    const { data, count } = this;
    for (let o = 0; o < count * 8; o += 8) {
      const ex = x - data[o];
      const ey = y - data[o + 1];
      const ez = z - data[o + 2];
      const half = data[o + 6];
      const bound = half + reach;
      const sq = ex * ex + ey * ey + ez * ez;
      if (sq > bound * bound) {
        continue;
      }
      const ax = data[o + 3];
      const ay = data[o + 4];
      const az = data[o + 5];
      const u = ex * ax + ey * ay + ez * az;
      const w = Math.sqrt(Math.max(0, sq - u * u));
      const arc = data[o + 7];
      // 断面の円弧の中心は、長軸をはさんで反対側の深さ sink にある
      const depth = Math.sqrt(Math.max(0, arc * arc - half * half));
      const au = u;
      const aw = w + depth;
      let nu: number;
      let nw: number;
      let dist: number;
      // 円弧の扇の外なら先端の点が最近点
      if (Math.abs(au) * depth > half * aw) {
        nu = u - (u > 0 ? half : -half);
        nw = w;
        dist = Math.sqrt(nu * nu + nw * nw);
        nu /= dist || 1;
        nw /= dist || 1;
      } else {
        const d = Math.sqrt(au * au + aw * aw);
        nu = au / d;
        nw = aw / d;
        dist = d - arc;
      }
      if (dist >= reach) {
        continue;
      }
      const inv = w > 1e-12 ? 1 / w : 0;
      sink.add(
        dist,
        ax * nu + (ex - ax * u) * inv * nw,
        ay * nu + (ey - ay * u) * inv * nw,
        az * nu + (ez - az * u) * inv * nw,
        0,
        0,
        0,
        0,
        0,
        0
      );
    }
  }
}

export interface DeflectorRingOptions {
  count: number;
  /** 斜面上の中心の [r, y] と、そこでの斜面の傾き dy/dr */
  at: Point2;
  slope: number;
  halfLength: number;
  halfWidth: number;
  /** 斜面からの出っ張り。halfWidth 以下 */
  height: number;
  phase?: number;
}

/** 回転面の斜面に、縦向き（斜面に沿う）と横向き（周方向）を交互に並べる */
export const createDeflectorRing = ({
  count,
  at: [r, y],
  slope,
  halfLength,
  halfWidth,
  height,
  phase = 0,
}: DeflectorRingOptions): Spindle[] =>
  Array.from({ length: count }, (_, i) => {
    const theta = phase + (i * TAU) / count;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const len = Math.hypot(1, slope);
    // 斜面の法線方向へ沈める
    const offset = height - halfWidth;
    const cr = r - (slope / len) * offset;
    const cy = y + offset / len;
    const axis = i % 2 === 0 ? { x: c / len, y: slope / len, z: s / len } : { x: -s, y: 0, z: c };
    return { center: { x: cr * c, y: cy, z: cr * s }, axis, halfLength, halfWidth };
  });

// ---------------------------------------------------------------------------
// 平面・カプセル

/** 片面の平面。法線側が表で、裏に入った球も表へ戻す */
export class Plane implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  private readonly nx: number;
  private readonly ny: number;
  private readonly nz: number;
  private readonly offset: number;

  constructor({
    surface = "wall",
    material,
    point,
    normal,
  }: {
    surface?: SurfaceKind;
    material: Material;
    point: Vec3;
    normal: Vec3;
  }) {
    const len = Math.hypot(normal.x, normal.y, normal.z);
    this.surface = surface;
    this.material = material;
    this.nx = normal.x / len;
    this.ny = normal.y / len;
    this.nz = normal.z / len;
    this.offset = point.x * this.nx + point.y * this.ny + point.z * this.nz;
  }

  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    const dist = x * this.nx + y * this.ny + z * this.nz - this.offset;
    if (dist < reach) {
      sink.add(dist, this.nx, this.ny, this.nz, 0, 0, 0, 0, 0, 0);
    }
  }
}

export interface Capsule {
  from: Vec3;
  to: Vec3;
  radius: number;
}

/** 任意の向きのカプセル。総当たりなので少数向け。釘は PinField を使う */
export class Capsules implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  private readonly data: Float64Array;

  constructor({
    surface = "wall",
    material,
    items,
  }: {
    surface?: SurfaceKind;
    material: Material;
    items: readonly Capsule[];
  }) {
    this.surface = surface;
    this.material = material;
    this.data = new Float64Array(items.length * 8);
    items.forEach(({ from, to, radius }, i) => {
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const dz = to.z - from.z;
      const lenSq = dx * dx + dy * dy + dz * dz;
      this.data.set([from.x, from.y, from.z, dx, dy, dz, lenSq > 0 ? 1 / lenSq : 0, radius], i * 8);
    });
  }

  query(x: number, y: number, z: number, reach: number, sink: ContactSink): void {
    const d = this.data;
    for (let o = 0; o < d.length; o += 8) {
      let ex = x - d[o];
      let ey = y - d[o + 1];
      let ez = z - d[o + 2];
      const t = Math.min(1, Math.max(0, (ex * d[o + 3] + ey * d[o + 4] + ez * d[o + 5]) * d[o + 6]));
      ex -= d[o + 3] * t;
      ey -= d[o + 4] * t;
      ez -= d[o + 5] * t;
      const range = reach + d[o + 7];
      const sq = ex * ex + ey * ey + ez * ez;
      if (sq < range * range && sq > 1e-24) {
        const len = Math.sqrt(sq);
        sink.add(len - d[o + 7], ex / len, ey / len, ez / len, 0, 0, 0, 0, 0, 0);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 盤面（xy 平面の図形を z 方向へ無限に伸ばしたもの）

export interface Pin {
  x: number;
  y: number;
  radius: number;
}

/** z 方向の円柱の群れ（釘） */
export class PinField implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  private readonly px: Float64Array;
  private readonly py: Float64Array;
  private readonly pr: Float64Array;
  private readonly grid: CellGrid;

  constructor({
    surface = "nail",
    material,
    pins,
    ballRadius,
  }: Omit<BaseOptions, "surface"> & { surface?: SurfaceKind; pins: readonly Pin[] }) {
    this.surface = surface;
    this.material = material;
    this.px = Float64Array.from(pins, p => p.x);
    this.py = Float64Array.from(pins, p => p.y);
    this.pr = Float64Array.from(pins, p => p.radius);
    const reach = ballRadius + CONTACT_MARGIN * 2;
    const maxRadius = pins.reduce((max, p) => Math.max(max, p.radius), 0);
    this.grid = new CellGrid(
      {
        minU: pins.reduce((min, p) => Math.min(min, p.x), pins.length > 0 ? Infinity : 0) - maxRadius,
        maxU: pins.reduce((max, p) => Math.max(max, p.x), pins.length > 0 ? -Infinity : 0) + maxRadius,
        minV: pins.reduce((min, p) => Math.min(min, p.y), pins.length > 0 ? Infinity : 0) - maxRadius,
        maxV: pins.reduce((max, p) => Math.max(max, p.y), pins.length > 0 ? -Infinity : 0) + maxRadius,
      },
      reach,
      pins.length,
      reach,
      (i, u, v) => {
        // 釘の数 × セル数だけ呼ぶので、遅い Math.hypot は使わない
        const du = u - this.px[i];
        const dv = v - this.py[i];
        return Math.sqrt(du * du + dv * dv) - this.pr[i];
      }
    );
  }

  query(x: number, y: number, _z: number, reach: number, sink: ContactSink): void {
    const cell = this.grid.cellAt(x, y);
    if (cell < 0) {
      return;
    }
    const { items, starts } = this.grid;
    const end = starts[cell + 1];
    for (let k = starts[cell]; k < end; k++) {
      const i = items[k];
      const dx = x - this.px[i];
      const dy = y - this.py[i];
      const range = reach + this.pr[i];
      const sq = dx * dx + dy * dy;
      if (sq < range * range && sq > 1e-24) {
        const d = Math.sqrt(sq);
        sink.add(d - this.pr[i], dx / d, dy / d, 0, 0, 0, 0, 0, 0, 0);
      }
    }
  }
}

/** xy 平面の折れ線の壁。1 本につながった線は継ぎ目で引っかからない */
export class WallChain implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  private readonly index: PolylineIndex;
  private readonly half: number;

  constructor({
    surface = "wall",
    material,
    points,
    ballRadius,
    halfThickness = 0,
    oriented = false,
  }: Omit<BaseOptions, "surface"> & {
    surface?: SurfaceKind;
    points: readonly Point2[];
    halfThickness?: number;
    /** true なら点を並べた向きの左側だけを表とする */
    oriented?: boolean;
  }) {
    this.surface = surface;
    this.material = material;
    this.half = halfThickness;
    this.index = new PolylineIndex(points, ballRadius + halfThickness + CONTACT_MARGIN * 2, oriented);
  }

  query(x: number, y: number, _z: number, reach: number, sink: ContactSink): void {
    const index = this.index;
    const count = index.find(x, y, reach + this.half);
    for (let i = 0; i < count; i++) {
      sink.add(index.dist[i] - this.half, index.normalU[i], index.normalV[i], 0, 0, 0, 0, 0, 0, 0);
    }
  }
}

/** xy 平面の円弧の壁（天井のレール）。内側からも外側からも当たる */
export class WallArc implements Collider {
  readonly surface: SurfaceKind;
  readonly material: Material;
  private readonly cx: number;
  private readonly cy: number;
  private readonly radius: number;
  private readonly mid: number;
  private readonly span: number;
  private readonly half: number;

  constructor({
    surface = "wall",
    material,
    center,
    radius,
    from,
    to,
    halfThickness = 0,
  }: {
    surface?: SurfaceKind;
    material: Material;
    center: Point2;
    radius: number;
    /** 反時計回りに from から to まで（ラジアン、from < to） */
    from: number;
    to: number;
    halfThickness?: number;
  }) {
    this.surface = surface;
    this.material = material;
    this.cx = center[0];
    this.cy = center[1];
    this.radius = radius;
    this.mid = (from + to) / 2;
    this.span = (to - from) / 2;
    this.half = halfThickness;
  }

  query(x: number, y: number, _z: number, reach: number, sink: ContactSink): void {
    const dx = x - this.cx;
    const dy = y - this.cy;
    const range = reach + this.half;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > this.radius + range || d < this.radius - range || d < 1e-12) {
      return;
    }
    let angle = Math.atan2(dy, dx) - this.mid;
    angle -= Math.round(angle / TAU) * TAU;
    if (angle >= -this.span && angle <= this.span) {
      const side = d < this.radius ? -1 : 1;
      sink.add((d - this.radius) * side - this.half, (dx / d) * side, (dy / d) * side, 0, 0, 0, 0, 0, 0, 0);
      return;
    }
    const end = this.mid + (angle > 0 ? this.span : -this.span);
    const ex = dx - Math.cos(end) * this.radius;
    const ey = dy - Math.sin(end) * this.radius;
    const e = Math.sqrt(ex * ex + ey * ey);
    if (e < range && e > 1e-12) {
      sink.add(e - this.half, ex / e, ey / e, 0, 0, 0, 0, 0, 0, 0);
    }
  }
}

export interface WindmillOptions {
  surface?: SurfaceKind;
  material: Material;
  center: Point2;
  blades: number;
  /** 羽根の先端（丸み込み）までの距離 */
  radius: number;
  hubRadius: number;
  /** 羽根の太さの半分 */
  halfThickness: number;
  angle?: number;
  omega?: number;
  /** 慣性モーメント（kg m²）。省略すると球に押されず一定の速さで回る */
  inertia?: number;
  /** 軸の粘性抵抗（1/s） */
  damping?: number;
}

/** z 軸まわりに回る風車。角度は反時計回りが正（three.js の rotation.z と同じ） */
export class Windmill implements Collider, Mover, SpinBody {
  readonly surface: SurfaceKind;
  readonly material: Material;
  readonly mover: Mover;
  readonly inertia: number;
  angle: number;
  omega: number;
  private time = 0;
  private readonly cx: number;
  private readonly cy: number;
  private readonly blades: number;
  private readonly length: number;
  private readonly radius: number;
  private readonly hub: number;
  private readonly half: number;
  private readonly damping: number;

  constructor({
    surface = "windmill",
    material,
    center,
    blades,
    radius,
    hubRadius,
    halfThickness,
    angle = 0,
    omega = 0,
    inertia = Infinity,
    damping = 0,
  }: WindmillOptions) {
    this.surface = surface;
    this.material = material;
    this.mover = this;
    this.cx = center[0];
    this.cy = center[1];
    this.blades = blades;
    this.radius = radius;
    this.length = radius - halfThickness;
    this.hub = hubRadius;
    this.half = halfThickness;
    this.angle = angle;
    this.omega = omega;
    this.inertia = inertia;
    this.damping = damping;
  }

  advanceTo(time: number): void {
    this.angle += this.omega * (time - this.time);
    this.time = time;
  }

  damp(dt: number): void {
    if (this.damping > 0) {
      this.omega *= Math.max(0, 1 - this.damping * dt);
    }
  }

  query(x: number, y: number, _z: number, reach: number, sink: ContactSink): void {
    const dx = x - this.cx;
    const dy = y - this.cy;
    const sq = dx * dx + dy * dy;
    const bound = this.radius + reach;
    if (sq > bound * bound || sq < 1e-24) {
      return;
    }
    const d = Math.sqrt(sq);
    if (d - this.hub < reach) {
      this.emit(sink, d - this.hub, dx / d, dy / d, (dx / d) * this.hub, (dy / d) * this.hub);
    }
    const pitch = TAU / this.blades;
    const k = Math.floor((Math.atan2(dy, dx) - this.angle) / pitch);
    this.queryBlade(this.angle + k * pitch, dx, dy, reach, sink);
    if (this.blades > 1) {
      this.queryBlade(this.angle + (k + 1) * pitch, dx, dy, reach, sink);
    }
  }

  private queryBlade(angle: number, dx: number, dy: number, reach: number, sink: ContactSink): void {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const along = dx * c + dy * s;
    // 根元はハブの中なので、ハブ側の端は報告しない
    if (along <= this.hub * 0.5) {
      return;
    }
    const t = Math.min(this.length, along);
    const ex = dx - c * t;
    const ey = dy - s * t;
    const e = Math.sqrt(ex * ex + ey * ey);
    if (e < reach + this.half && e > 1e-12) {
      const nx = ex / e;
      const ny = ey / e;
      this.emit(sink, e - this.half, nx, ny, c * t + nx * this.half, s * t + ny * this.half);
    }
  }

  private emit(sink: ContactSink, dist: number, nx: number, ny: number, px: number, py: number): void {
    sink.add(dist, nx, ny, 0, -this.omega * py, this.omega * px, 0, 0, 0, this.omega);
    if (this.inertia !== Infinity) {
      sink.attach(this, -py, px);
    }
  }
}
