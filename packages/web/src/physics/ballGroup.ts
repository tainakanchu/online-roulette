// 同じ大きさの球を何個も同時に動かす。
//
// 球ごとの BallWorld を短い同じ刻みで順に進め、刻みの終わりに球どうしの衝突を解く。
// 風車のように共有する動くものは、減衰を刻みごとに 1 回だけかける（球の数だけ重くならないように）。
import type { BallWorld } from "./ball";
import type { Mover } from "./colliders";

export interface BallGroupOptions {
  /** 刻み（秒）。球どうしはこの間隔でしか調べない */
  step?: number;
  restitution: number;
  friction: number;
  /** 球が共有する動くもの。球の側は sharedMovers: true で作る */
  movers?: readonly Mover[];
  /** この速さ（m/s）以上の球どうしの衝突をイベントにする */
  impactThreshold?: number;
}

/** 反発係数が 0 から立ち上がり始める速さと、素材の値に届く速さ（BallWorld の既定と同じ） */
const SLOW = 0.03;
const FAST = 0.2;

export class BallGroup {
  time = 0;
  readonly balls: BallWorld[] = [];
  private readonly step: number;
  private readonly restitution: number;
  private readonly friction: number;
  private readonly movers: readonly Mover[];
  private readonly impactThreshold: number;

  constructor({ step = 1 / 2400, restitution, friction, movers = [], impactThreshold = 0.05 }: BallGroupOptions) {
    this.step = step;
    this.restitution = restitution;
    this.friction = friction;
    this.movers = movers;
    this.impactThreshold = impactThreshold;
  }

  /** 球の時計は、いまの時刻に合わせる（イベントの時刻も全体の時計になる） */
  add(ball: BallWorld): void {
    const [first] = this.balls;
    if (first && (first.radius !== ball.radius || first.mass !== ball.mass)) {
      throw new Error("balls in a group must have the same size and mass");
    }
    ball.time = this.time;
    this.balls.push(ball);
  }

  remove(ball: BallWorld): void {
    const index = this.balls.indexOf(ball);
    if (index >= 0) this.balls.splice(index, 1);
  }

  advance(duration: number): void {
    const { balls, movers } = this;
    const steps = Math.max(1, Math.ceil(duration / this.step - 1e-9));
    const start = this.time;
    for (let k = 1; k <= steps; k++) {
      const end = start + (duration * k) / steps;
      const h = end - this.time;
      // 共有する動くものは球ごとに刻みの頭へ戻る。前の球が与えた回転は戻しても残るので、反動は全部足される
      for (const ball of balls) ball.advance(end - ball.time);
      for (const mover of movers) {
        mover.advanceTo(end);
        mover.damp?.(h);
      }
      this.time = end;
      for (let i = 0; i < balls.length; i++) {
        for (let j = i + 1; j < balls.length; j++) this.collide(balls[i], balls[j], h);
      }
    }
  }

  /** 同じ質量なので、力積も押し離す量も等しく逆向き。運動量・重心・位置エネルギーの和は変わらない */
  private collide(a: BallWorld, b: BallWorld, h: number): void {
    const r = a.radius;
    let dx = a.x - b.x;
    let dy = a.y - b.y;
    let dz = a.z - b.z;
    const sq = dx * dx + dy * dy + dz * dz;
    if (!(sq < 4 * r * r) || sq < 1e-24) return;
    const d = Math.sqrt(sq);
    const nx = dx / d;
    const ny = dy / d;
    const nz = dz / d;
    const vx = a.vx - b.vx;
    const vy = a.vy - b.vy;
    const vz = a.vz - b.vz;
    const vn = vx * nx + vy * ny + vz * nz;
    if (vn < 0) {
      const f = Math.min(1, Math.max(0, (-vn - SLOW) / (FAST - SLOW)));
      const jn = (-vn * (1 + this.restitution * f * f * (3 - 2 * f))) / 2;
      // 接点での滑り速度。両方の自転が効く
      const wx = a.wx + b.wx;
      const wy = a.wy + b.wy;
      const wz = a.wz + b.wz;
      const tx = vx - vn * nx - r * (wy * nz - wz * ny);
      const ty = vy - vn * ny - r * (wz * nx - wx * nz);
      const tz = vz - vn * nz - r * (wx * ny - wy * nx);
      const slip = Math.sqrt(tx * tx + ty * ty + tz * tz);
      const k = slip > 1e-12 ? Math.min(1 / 7, (this.friction * jn) / slip) : 0;
      const jx = jn * nx - k * tx;
      const jy = jn * ny - k * ty;
      const jz = jn * nz - k * tz;
      a.vx += jx;
      a.vy += jy;
      a.vz += jz;
      b.vx -= jx;
      b.vy -= jy;
      b.vz -= jz;
      const s = 2.5 / r;
      const sx = (ny * jz - nz * jy) * s;
      const sy = (nz * jx - nx * jz) * s;
      const sz = (nx * jy - ny * jx) * s;
      a.wx -= sx;
      a.wy -= sy;
      a.wz -= sz;
      b.wx -= sx;
      b.wy -= sy;
      b.wz -= sz;
      if (-vn >= this.impactThreshold) a.emitImpact("ball", -vn);
      if (-vn > SLOW) {
        // 触れた瞬間から刻みの終わりまでを、跳ね返った後の速度で動いたことにする
        const late = Math.min(h, (2 * r - d) / -vn);
        this.shift(a, b, jx * late, jy * late, jz * late);
        dx = a.x - b.x;
        dy = a.y - b.y;
        dz = a.z - b.z;
      }
    }
    const left = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (left < 2 * r) {
      const push = (2 * r - left) / (2 * left);
      this.shift(a, b, dx * push, dy * push, dz * push);
    }
  }

  private shift(a: BallWorld, b: BallWorld, x: number, y: number, z: number): void {
    a.x += x;
    a.y += y;
    a.z += z;
    b.x -= x;
    b.y -= y;
    b.z -= z;
  }
}
