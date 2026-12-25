// 球 1 個専用のソルバー（何個も同時に動かすときは ballGroup.ts で束ねる）。
//
// 1 サブステップの流れ:
//   A) いまの接触に対する衝突（反発・摩擦）を解く
//   B) 重力を加え、面が支える分と転がり摩擦を解く
//   C) A と B の平均速度で動かす（自由落下では厳密解と一致する）
//   D) 新しくぶつかっていたら、触れた瞬間まで時刻ごと巻き戻す
// D のおかげで、めり込みを押し出す処理がエネルギーを生まない。
import { CONTACT_MARGIN, type Collider, type ContactSink, type Mover, type SpinBody } from "./colliders";
import type { SimEvent, SurfaceKind } from "./types";

export * from "./colliders";

export interface BallWorldOptions {
  radius: number;
  /** 風車を押し返す計算にだけ効く。省略すると鋼球 */
  mass?: number;
  gravity?: number;
  /** 空気抵抗の係数 k（減速 = k v²、単位 1/m） */
  drag?: number;
  colliders: readonly Collider[];
  /** コライダーに結び付いていない動くもの（通常は不要） */
  movers?: readonly Mover[];
  /** 動くものを他の球と共有していて、減衰は BallGroup がまとめてかけるなら true */
  sharedMovers?: boolean;
  /** サブステップの上限（秒） */
  maxStep?: number;
  /** 1 サブステップで進む距離の上限（m）。省略すると半径の 1/10 */
  maxTravel?: number;
  /** この速さ（法線方向 m/s）以上の衝突をイベントにする */
  impactThreshold?: number;
  /** 反発係数が 0 から立ち上がり始める速さと、素材の値に届く速さ */
  restitutionSpeeds?: readonly [number, number];
}

const STEEL_DENSITY = 7800;
const MAX_CONTACTS = 12;
/** これ以下のすき間は接触とみなす */
const TOUCH = 1e-7;
/** 巻き戻しで合わせる精度 */
const HIT = 2e-6;
/** 法線速度 / 接線速度がこれ以下の継続接触は、衝突ではなく面の曲がりとして扱う */
const SMOOTH_RATIO = 0.05;
/** 同じ種類の衝突がこの間隔より近ければ 1 つにまとめる */
const IMPACT_MERGE = 0.004;
const MAX_REWINDS = 200;

export class BallWorld implements ContactSink {
  readonly radius: number;
  readonly mass: number;
  readonly gravity: number;
  readonly drag: number;
  time = 0;
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  wx = 0;
  wy = 0;
  wz = 0;
  qx = 0;
  qy = 0;
  qz = 0;
  qw = 1;
  /** 衝突はここへ自動で積まれる。スロットの出入りは呼び出し側が積む */
  readonly events: SimEvent[] = [];
  /** 実行したサブステップ数（計測用） */
  substeps = 0;

  private readonly colliders: readonly Collider[];
  private readonly movers: readonly Mover[];
  private readonly sharedMovers: boolean;
  private readonly maxStep: number;
  private readonly maxTravel: number;
  private readonly impactThreshold: number;
  private readonly slowSpeed: number;
  private readonly fastSpeed: number;

  // 接触バッファ
  private count = 0;
  private current = 0;
  private readonly gap = new Float64Array(MAX_CONTACTS);
  private readonly nx = new Float64Array(MAX_CONTACTS);
  private readonly ny = new Float64Array(MAX_CONTACTS);
  private readonly nz = new Float64Array(MAX_CONTACTS);
  private readonly svx = new Float64Array(MAX_CONTACTS);
  private readonly svy = new Float64Array(MAX_CONTACTS);
  private readonly svz = new Float64Array(MAX_CONTACTS);
  private readonly swx = new Float64Array(MAX_CONTACTS);
  private readonly swy = new Float64Array(MAX_CONTACTS);
  private readonly swz = new Float64Array(MAX_CONTACTS);
  private readonly lx = new Float64Array(MAX_CONTACTS);
  private readonly ly = new Float64Array(MAX_CONTACTS);
  private readonly invBody = new Float64Array(MAX_CONTACTS);
  private readonly bodies: (SpinBody | null)[] = Array.from({ length: MAX_CONTACTS }, () => null);
  private readonly owner = new Int32Array(MAX_CONTACTS);
  private readonly labels: SurfaceKind[] = Array.from({ length: MAX_CONTACTS }, () => "wall");
  private readonly target = new Float64Array(MAX_CONTACTS);
  private readonly jn = new Float64Array(MAX_CONTACTS);
  private readonly jx = new Float64Array(MAX_CONTACTS);
  private readonly jy = new Float64Array(MAX_CONTACTS);
  private readonly jz = new Float64Array(MAX_CONTACTS);
  private readonly sticking = new Uint8Array(MAX_CONTACTS);
  /** 直前のサブステップで触れていたコライダー */
  private readonly touched: Uint8Array;
  private readonly friction: Float64Array;
  private readonly restitution: Float64Array;
  private readonly rolling: Float64Array;
  private readonly spin: Float64Array;

  constructor({
    radius,
    mass = (4 / 3) * Math.PI * radius ** 3 * STEEL_DENSITY,
    gravity = 9.81,
    drag = 0,
    colliders,
    movers = [],
    sharedMovers = false,
    maxStep = 1 / 4000,
    maxTravel = radius * 0.1,
    impactThreshold = 0.05,
    restitutionSpeeds = [0.03, 0.2],
  }: BallWorldOptions) {
    this.radius = radius;
    this.mass = mass;
    this.gravity = gravity;
    this.drag = drag;
    this.colliders = colliders;
    this.movers = [...new Set([...movers, ...colliders.flatMap(c => (c.mover ? [c.mover] : []))])];
    this.sharedMovers = sharedMovers;
    this.maxStep = maxStep;
    this.maxTravel = maxTravel;
    this.impactThreshold = impactThreshold;
    [this.slowSpeed, this.fastSpeed] = restitutionSpeeds;
    this.touched = new Uint8Array(colliders.length);
    this.friction = Float64Array.from(colliders, c => c.material.friction);
    this.restitution = Float64Array.from(colliders, c => c.material.restitution);
    this.rolling = Float64Array.from(colliders, c => c.material.rolling);
    this.spin = Float64Array.from(colliders, c => c.material.spin);
  }

  setPosition(x: number, y: number, z: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  setVelocity(x: number, y: number, z: number): this {
    this.vx = x;
    this.vy = y;
    this.vz = z;
    return this;
  }

  setSpin(x: number, y: number, z: number): this {
    this.wx = x;
    this.wy = y;
    this.wz = z;
    return this;
  }

  get speed(): number {
    return Math.sqrt(this.vx * this.vx + this.vy * this.vy + this.vz * this.vz);
  }

  /** 単位質量あたりの力学的エネルギー（並進 + 回転 + 位置） */
  get energy(): number {
    const v = this.vx * this.vx + this.vy * this.vy + this.vz * this.vz;
    const w = this.wx * this.wx + this.wy * this.wy + this.wz * this.wz;
    return 0.5 * v + 0.2 * this.radius * this.radius * w + this.gravity * this.y;
  }

  /** NaN や暴走の検出。false なら試行ごと捨ててやり直す */
  get finite(): boolean {
    return Number.isFinite(this.x + this.y + this.z + this.vx + this.vy + this.vz + this.wx + this.wy + this.wz);
  }

  /** advance の直後に、この種類の面に触れているか */
  touching(surface: SurfaceKind): boolean {
    for (let i = 0; i < this.count; i++) {
      if (this.labels[i] === surface) {
        return true;
      }
    }
    return false;
  }

  // --- ContactSink ---------------------------------------------------------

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
  ): void {
    // あふれたら最後の枠を上書きする（attach / label の対象がずれないように）
    const i = this.count < MAX_CONTACTS ? this.count++ : MAX_CONTACTS - 1;
    this.gap[i] = dist - this.radius;
    this.nx[i] = nx;
    this.ny[i] = ny;
    this.nz[i] = nz;
    this.svx[i] = vx;
    this.svy[i] = vy;
    this.svz[i] = vz;
    this.swx[i] = wx;
    this.swy[i] = wy;
    this.swz[i] = wz;
    this.invBody[i] = 0;
    this.bodies[i] = null;
    this.owner[i] = this.current;
    this.labels[i] = this.colliders[this.current].surface;
  }

  attach(body: SpinBody, lx: number, ly: number): void {
    const i = this.count - 1;
    this.bodies[i] = body;
    this.invBody[i] = this.mass / body.inertia;
    this.lx[i] = lx;
    this.ly[i] = ly;
  }

  label(surface: SurfaceKind): void {
    this.labels[this.count - 1] = surface;
  }

  // --- 時間発展 ------------------------------------------------------------

  /** duration 秒だけ進める。記録間隔ごとに呼ぶ */
  advance(duration: number): void {
    const end = this.time + duration;
    this.seekMovers(this.time);
    this.gather();
    let touch = TOUCH;
    let rewinds = 0;
    const { maxStep, maxTravel, gravity: g, drag, movers } = this;

    while (this.time < end - 1e-12) {
      const speed = this.speed;
      let h = Math.min(end - this.time, maxStep);
      if (speed * h > maxTravel) {
        h = maxTravel / speed;
      }
      this.substeps += 1;

      if (this.count > 0) {
        this.collide(touch);
      }
      const ax = this.vx;
      const ay = this.vy;
      const az = this.vz;
      const awx = this.wx;
      const awy = this.wy;
      const awz = this.wz;
      if (drag > 0) {
        const f = Math.max(0, 1 - drag * speed * h);
        this.vx *= f;
        this.vy *= f;
        this.vz *= f;
      }
      this.vy -= g * h;
      if (this.count > 0) {
        this.support(touch);
      }
      if (!this.sharedMovers) {
        for (let i = 0; i < movers.length; i++) {
          movers[i].damp?.(h);
        }
      }
      this.markTouched(touch);

      const x0 = this.x;
      const y0 = this.y;
      const z0 = this.z;
      const t0 = this.time;
      this.x = x0 + 0.5 * h * (ax + this.vx);
      this.y = y0 + 0.5 * h * (ay + this.vy);
      this.z = z0 + 0.5 * h * (az + this.vz);
      this.time = t0 + h;
      this.seekMovers(this.time);
      this.gather();
      touch = TOUCH;

      if (this.count > 0 && rewinds < MAX_REWINDS) {
        const back = this.rewindTime();
        if (back > 0 && back < h - 1e-9) {
          rewinds += 1;
          const dvx = this.vx - ax;
          const dvy = this.vy - ay;
          const dvz = this.vz - az;
          const dwx = this.wx - awx;
          const dwy = this.wy - awy;
          const dwz = this.wz - awz;
          let s = h - back;
          // 斜めにかすめると 1 回の線形近似では手前で止まるので、触れるまで詰める
          for (let it = 0; it < 5; it++) {
            const f = s / h;
            this.vx = ax + dvx * f;
            this.vy = ay + dvy * f;
            this.vz = az + dvz * f;
            this.wx = awx + dwx * f;
            this.wy = awy + dwy * f;
            this.wz = awz + dwz * f;
            this.x = x0 + 0.5 * s * (ax + this.vx);
            this.y = y0 + 0.5 * s * (ay + this.vy);
            this.z = z0 + 0.5 * s * (az + this.vz);
            this.time = t0 + s;
            this.seekMovers(this.time);
            this.gather();
            const correction = it < 4 ? this.timeToTouch() : 0;
            if (correction === 0 || s + correction <= 0 || s + correction >= h) {
              break;
            }
            s += correction;
          }
          h = s;
          touch = HIT;
        }
      }
      if (this.count > 0) {
        this.separate();
      }
      this.rotate(h);
    }

    const inv = 1 / Math.sqrt(this.qx * this.qx + this.qy * this.qy + this.qz * this.qz + this.qw * this.qw);
    this.qx *= inv;
    this.qy *= inv;
    this.qz *= inv;
    this.qw *= inv;
  }

  private seekMovers(time: number): void {
    const movers = this.movers;
    for (let i = 0; i < movers.length; i++) {
      movers[i].advanceTo(time);
    }
  }

  private gather(): void {
    this.count = 0;
    const { colliders, x, y, z } = this;
    const reach = this.radius + CONTACT_MARGIN;
    for (let i = 0; i < colliders.length; i++) {
      this.current = i;
      colliders[i].query(x, y, z, reach, this);
    }
  }

  private markTouched(touch: number): void {
    this.touched.fill(0);
    for (let i = 0; i < this.count; i++) {
      if (this.gap[i] <= touch) {
        this.touched[this.owner[i]] = 1;
      }
    }
  }

  /** 面に対する法線速度（近づくと負） */
  private normalSpeed(i: number): number {
    return (
      (this.vx - this.svx[i]) * this.nx[i] + (this.vy - this.svy[i]) * this.ny[i] + (this.vz - this.svz[i]) * this.nz[i]
    );
  }

  /** 転がり・滑りの途中で面の向きがわずかに変わっただけか */
  private isSmooth(i: number, vn: number): boolean {
    if (this.touched[this.owner[i]] === 0) {
      return false;
    }
    const x = this.vx - this.svx[i];
    const y = this.vy - this.svy[i];
    const z = this.vz - this.svz[i];
    return vn * vn < SMOOTH_RATIO * SMOOTH_RATIO * (x * x + y * y + z * z);
  }

  /** 新しい衝突のうち一番早いものが、何秒前に起きたか。なければ 0 */
  private rewindTime(): number {
    let back = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.gap[i] >= -HIT) {
        continue;
      }
      const vn = this.normalSpeed(i);
      if (vn > -this.slowSpeed || this.isSmooth(i, vn)) {
        continue;
      }
      back = Math.max(back, this.gap[i] / vn);
    }
    return back;
  }

  /** 巻き戻した位置から、次に触れるまでの時間（まだめり込んでいれば負）。十分近ければ 0 */
  private timeToTouch(): number {
    let best = Infinity;
    for (let i = 0; i < this.count; i++) {
      const vn = this.normalSpeed(i);
      if (vn > -this.slowSpeed || this.isSmooth(i, vn)) {
        continue;
      }
      best = Math.min(best, Math.abs(this.gap[i]) <= HIT ? 0 : -this.gap[i] / vn);
    }
    return best === Infinity ? 0 : best;
  }

  /** A) 衝突。重力を加える前の速度で解くので、置いてあるだけの球は弾まない */
  private collide(touch: number): void {
    const { count, target } = this;
    let approaching = false;
    let smooth = true;
    let fixed = true;
    for (let i = 0; i < count; i++) {
      target[i] = 0;
      if (this.gap[i] > touch) {
        continue;
      }
      const vn = this.normalSpeed(i);
      if (this.svx[i] !== 0 || this.svy[i] !== 0 || this.svz[i] !== 0 || this.invBody[i] !== 0) {
        fixed = false;
      }
      if (vn >= -1e-9) {
        continue;
      }
      approaching = true;
      if (this.isSmooth(i, vn)) {
        const surfaceNormal = this.svx[i] * this.nx[i] + this.svy[i] * this.ny[i] + this.svz[i] * this.nz[i];
        if (Math.abs(surfaceNormal) > 1e-6 || this.invBody[i] !== 0) {
          smooth = false;
        }
        continue;
      }
      smooth = false;
      const slow = this.slowSpeed;
      const f = Math.min(1, Math.max(0, (-vn - slow) / (this.fastSpeed - slow)));
      target[i] = -vn * this.restitution[this.owner[i]] * f * f * (3 - 2 * f);
      if (-vn >= this.impactThreshold) {
        this.emitImpact(this.labels[i], -vn);
      }
    }
    if (!approaching) {
      return;
    }

    const before = this.vx * this.vx + this.vy * this.vy + this.vz * this.vz;
    if (smooth) {
      // 曲がった面に沿う運動は向きだけが変わる。離散化で縮んだ速さを戻す
      this.solve(touch, true, false);
      const after = this.vx * this.vx + this.vy * this.vy + this.vz * this.vz;
      if (after > 0.9 * before) {
        const f = Math.sqrt(before / after);
        this.vx *= f;
        this.vy *= f;
        this.vz *= f;
      }
      this.solve(touch, false, true);
      return;
    }
    const inertia = 0.4 * this.radius * this.radius;
    const total = before + inertia * (this.wx * this.wx + this.wy * this.wy + this.wz * this.wz);
    this.solve(touch, true, true);
    if (fixed && count > 1) {
      // 反発する面を 2 つ同時に解くと、まれに速くなり得る。静止した面だけなら必ず抑える
      const after =
        this.vx * this.vx +
        this.vy * this.vy +
        this.vz * this.vz +
        inertia * (this.wx * this.wx + this.wy * this.wy + this.wz * this.wz);
      if (after > total) {
        const f = Math.sqrt(total / after);
        this.vx *= f;
        this.vy *= f;
        this.vz *= f;
        this.wx *= f;
        this.wy *= f;
        this.wz *= f;
      }
    }
  }

  /** B) 重力を加えた後。面に沿う加速と転がり抵抗 */
  private support(touch: number): void {
    this.target.fill(0, 0, this.count);
    this.solve(touch, true, true);
  }

  /** 接触インパルスを解く。球は単位質量として扱う */
  private solve(touch: number, normals: boolean, tangents: boolean): void {
    const { count, gap, nx, ny, nz, svx, svy, svz, jn, jx, jy, jz, target, invBody, lx, ly, owner } = this;
    const r = this.radius;
    let active = 0;
    let coupled = false;
    for (let i = 0; i < count; i++) {
      if (gap[i] <= touch) {
        active += 1;
        coupled ||= invBody[i] !== 0;
        if (normals) {
          jn[i] = 0;
        }
        jx[i] = 0;
        jy[i] = 0;
        jz[i] = 0;
        this.sticking[i] = 1;
      }
    }
    if (active === 0) {
      return;
    }
    let { vx, vy, vz, wx, wy, wz } = this;
    const iterations = active === 1 && !coupled ? 1 : 16;
    for (let it = 0; it < iterations; it++) {
      let change = 0;
      for (let i = 0; i < count; i++) {
        if (gap[i] > touch) {
          continue;
        }
        const ax = nx[i];
        const ay = ny[i];
        const az = nz[i];
        const inv = invBody[i];
        if (normals) {
          const vn = (vx - svx[i]) * ax + (vy - svy[i]) * ay + (vz - svz[i]) * az;
          const lever = inv === 0 ? 0 : lx[i] * ax + ly[i] * ay;
          const next = Math.max(0, jn[i] + (target[i] - vn) / (1 + inv * lever * lever));
          const dj = next - jn[i];
          if (dj !== 0) {
            jn[i] = next;
            vx += ax * dj;
            vy += ay * dj;
            vz += az * dj;
            change = Math.max(change, Math.abs(dj));
            if (inv !== 0) {
              this.spinBody(i, -inv * lever * dj);
            }
          }
        }
        if (tangents && (jn[i] > 0 || jx[i] !== 0 || jy[i] !== 0 || jz[i] !== 0)) {
          // 接点での滑り速度 = v + ω × (-r n) - 面の速度
          let tx = vx - svx[i] - r * (wy * az - wz * ay);
          let ty = vy - svy[i] - r * (wz * ax - wx * az);
          let tz = vz - svz[i] - r * (wx * ay - wy * ax);
          const tn = tx * ax + ty * ay + tz * az;
          tx -= tn * ax;
          ty -= tn * ay;
          tz -= tn * az;
          let k = 2 / 7;
          if (inv !== 0) {
            const sq = tx * tx + ty * ty + tz * tz;
            const lever = lx[i] * tx + ly[i] * ty;
            k = sq > 1e-24 ? 1 / (3.5 + (inv * lever * lever) / sq) : k;
          }
          let nextX = jx[i] - tx * k;
          let nextY = jy[i] - ty * k;
          let nextZ = jz[i] - tz * k;
          const limit = this.friction[owner[i]] * jn[i];
          const size = Math.sqrt(nextX * nextX + nextY * nextY + nextZ * nextZ);
          if (size > limit) {
            const f = limit / size;
            nextX *= f;
            nextY *= f;
            nextZ *= f;
            this.sticking[i] = 0;
          } else {
            this.sticking[i] = 1;
          }
          const dx = nextX - jx[i];
          const dy = nextY - jy[i];
          const dz = nextZ - jz[i];
          jx[i] = nextX;
          jy[i] = nextY;
          jz[i] = nextZ;
          vx += dx;
          vy += dy;
          vz += dz;
          const s = 2.5 / r;
          wx -= (ay * dz - az * dy) * s;
          wy -= (az * dx - ax * dz) * s;
          wz -= (ax * dy - ay * dx) * s;
          change = Math.max(change, Math.abs(dx) + Math.abs(dy) + Math.abs(dz));
          if (inv !== 0) {
            this.spinBody(i, -inv * (lx[i] * dx + ly[i] * dy));
          }
        }
      }
      if (change < 1e-9) {
        break;
      }
    }
    this.vx = vx;
    this.vy = vy;
    this.vz = vz;
    this.wx = wx;
    this.wy = wy;
    this.wz = wz;
    if (tangents) {
      for (let i = 0; i < count; i++) {
        if (gap[i] <= touch && jn[i] > 0) {
          this.resistRolling(i, active > 1);
        }
      }
    }
  }

  /** 風車などが押し返されて回る分を、面の速度に反映する */
  private spinBody(i: number, delta: number): void {
    const body = this.bodies[i];
    if (!body) {
      return;
    }
    body.omega += delta;
    for (let k = 0; k < this.count; k++) {
      if (this.bodies[k] === body) {
        this.svx[k] += delta * this.lx[k];
        this.svy[k] += delta * this.ly[k];
      }
    }
  }

  /** 転がり抵抗。面と一緒に動く座標で、転がりの関係を保ったまま v と ω を縮める */
  private resistRolling(i: number, wedged: boolean): void {
    const { radius: r } = this;
    const nx = this.nx[i];
    const ny = this.ny[i];
    const nz = this.nz[i];
    const swx = this.swx[i];
    const swy = this.swy[i];
    const swz = this.swz[i];
    const material = this.owner[i];
    const jn = this.jn[i];
    const cap = this.rolling[material] * jn;
    // 面に対する自転を、法線まわり（こま回り）と転がりに分ける
    let wx = this.wx - swx;
    let wy = this.wy - swy;
    let wz = this.wz - swz;
    const wn = wx * nx + wy * ny + wz * nz;
    wx -= wn * nx;
    wy -= wn * ny;
    wz -= wn * nz;
    const spinCap = (2.5 * this.spin[material] * jn) / r;
    const spinCut = Math.min(Math.abs(wn), spinCap) * (wn > 0 ? 1 : -1);

    let rollCut = 0;
    const rollSpeed = Math.sqrt(wx * wx + wy * wy + wz * wz) * r;
    if (this.sticking[i] === 1) {
      const cut = (5 / 7) * cap;
      rollCut = rollSpeed > cut ? cut / rollSpeed : 1;
      // 球の中心の位置での面の速度を引く
      const ux = this.vx - this.svx[i] - r * (swy * nz - swz * ny);
      const uy = this.vy - this.svy[i] - r * (swz * nx - swx * nz);
      const uz = this.vz - this.svz[i] - r * (swx * ny - swy * nx);
      const un = wedged ? 0 : ux * nx + uy * ny + uz * nz;
      this.vx -= (ux - un * nx) * rollCut;
      this.vy -= (uy - un * ny) * rollCut;
      this.vz -= (uz - un * nz) * rollCut;
    } else if (rollSpeed > 0) {
      rollCut = Math.min(1, (2.5 * cap) / rollSpeed);
    }
    this.wx -= wx * rollCut + nx * spinCut;
    this.wy -= wy * rollCut + ny * spinCut;
    this.wz -= wz * rollCut + nz * spinCut;
  }

  /** 残っためり込みを押し出す。持ち上がった分の位置エネルギーは速さで精算する */
  private separate(): void {
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let fixed = true;
    const passes = this.count > 1 ? 3 : 1;
    for (let pass = 0; pass < passes; pass++) {
      for (let i = 0; i < this.count; i++) {
        const depth = this.gap[i] + dx * this.nx[i] + dy * this.ny[i] + dz * this.nz[i];
        if (depth < 0) {
          dx -= depth * this.nx[i];
          dy -= depth * this.ny[i];
          dz -= depth * this.nz[i];
          if (this.svx[i] !== 0 || this.svy[i] !== 0 || this.svz[i] !== 0) {
            fixed = false;
          }
        }
      }
    }
    if (dx === 0 && dy === 0 && dz === 0) {
      return;
    }
    const lift = this.gravity * dy;
    const v = this.vx * this.vx + this.vy * this.vy + this.vz * this.vz;
    // 真横への押し出しで止まっている球は 0/0 になるので除く
    if (lift !== 0 && Math.abs(lift) <= 0.25 * v) {
      const f = Math.sqrt(1 - (2 * lift) / v);
      this.vx *= f;
      this.vy *= f;
      this.vz *= f;
    } else if (lift > 0 && fixed) {
      // 速さで払えない分は少しずつ（最初から重なって置かれた場合など）
      const f = Math.min(1, (this.gravity * 1e-8) / lift);
      dx *= f;
      dy *= f;
      dz *= f;
    }
    this.x += dx;
    this.y += dy;
    this.z += dz;
    for (let i = 0; i < this.count; i++) {
      this.gap[i] += dx * this.nx[i] + dy * this.ny[i] + dz * this.nz[i];
    }
  }

  private rotate(h: number): void {
    const { qx, qy, qz, qw } = this;
    const ax = this.wx * h * 0.5;
    const ay = this.wy * h * 0.5;
    const az = this.wz * h * 0.5;
    this.qx = qx + ax * qw + ay * qz - az * qy;
    this.qy = qy + ay * qw + az * qx - ax * qz;
    this.qz = qz + az * qw + ax * qy - ay * qx;
    this.qw = qw - ax * qx - ay * qy - az * qz;
  }

  /** 衝突をイベントに残す。近い時刻の同じ種類は 1 つにまとめる */
  emitImpact(surface: SurfaceKind, speed: number): void {
    const { events, time } = this;
    for (let i = events.length - 1; i >= 0 && time - events[i].time < IMPACT_MERGE; i--) {
      const event = events[i];
      if (event.type === "impact" && event.surface === surface) {
        event.speed = Math.max(event.speed, speed);
        return;
      }
    }
    events.push({ type: "impact", time, surface, speed });
  }
}
