import { MathUtils, Quaternion, Vector3 } from "three";

export interface NewsWind {
  /** 平均風速 (m/s)。正面から人物を見て左から 0°、正面から 90°。 */
  speed: number;
  direction: number;
  gusts: boolean;
}

export const stillAir: NewsWind = { speed: 0, direction: 0, gusts: false };
export const studioAir: NewsWind = { speed: 0.6, direction: 15, gusts: true };

export type SurfaceKind = "torso" | "blouse" | "sleeve" | "hair" | "tie" | "leg" | "front" | "skirt";

interface Sample {
  rest: Vector3;
  position: Vector3;
  previous: Vector3;
  airForce: Vector3;
}
interface Face {
  row: number;
  a: Sample;
  b: Sample;
  c: Sample;
  center: Vector3;
}

// 面密度は裏地を含むジャケット、袖、毛束の外周、シルクの順。kg/m²。
const density = {
  skirt: 0.23,
  front: 0.34,
  torso: 0.34,
  blouse: 0.17,
  sleeve: 0.26,
  hair: 0.125,
  tie: 0.135,
  leg: 0.29,
};
const airDensity = 1.2;

// 面積と向きに応じた空気力を3頂点へ分配する。布が風に追いつくと圧力も下がる。
// https://cseweb.ucsd.edu/classes/wi18/cse169-a/slides/CSE169_11.pdf
export class AirSurface {
  private readonly faces: Face[] = [];
  private readonly mass: Float64Array;
  private readonly edge = new Vector3();
  private readonly normal = new Vector3();
  private readonly relative = new Vector3();
  private readonly velocity = new Vector3();
  private readonly axis = new Vector3();

  constructor(
    private readonly points: Sample[],
    columns: number,
    private readonly kind: SurfaceKind
  ) {
    this.mass = new Float64Array(points.length);
    const add = (i: number, j: number, k: number) => {
      const a = points[i],
        b = points[j],
        c = points[k];
      const mass = (this.area(a.rest, b.rest, c.rest) * density[kind]) / 3;
      this.mass[i] += mass;
      this.mass[j] += mass;
      this.mass[k] += mass;
      const center = a.rest
        .clone()
        .add(b.rest)
        .add(c.rest)
        .multiplyScalar(1 / 3);
      this.faces.push({ a, b, c, center, row: Math.floor(i / columns) });
    };
    for (let i = 0; i < points.length - columns; i++) {
      const isEdge = i % columns === columns - 1;
      if (isEdge && (kind === "tie" || kind === "front")) continue;
      const next = isEdge ? i + 1 - columns : i + 1;
      add(i, next, i + columns);
      add(next, next + columns, i + columns);
    }
  }

  private area(a: Vector3, b: Vector3, c: Vector3) {
    this.normal.subVectors(b, a).cross(this.edge.subVectors(c, a));
    const twice = this.normal.length();
    this.normal.multiplyScalar(1 / Math.max(twice, 1e-10));
    return 0.5 * twice;
  }

  // 力を加える前に全粒子の相対速度を読む。積分済みの頂点が混じると
  // 同じ布でも三角形の走査順で風下が変わってしまう。
  sample(wind: NewsWind, time: number, step: number, inverse: Quaternion, rows?: Quaternion[]) {
    const { normal, relative, velocity, axis } = this;
    const speed = MathUtils.clamp(wind.speed, 0, 12);
    const angle = MathUtils.degToRad(wind.direction);
    const x = Math.cos(angle),
      z = -Math.sin(angle);
    axis.set(x, 0, z).applyQuaternion(inverse);
    for (const p of this.points) p.airForce.setScalar(0);
    if (!speed) return;
    const fabric = this.kind !== "hair";
    const blouse = this.kind === "blouse";
    const drag = this.kind === "tie" ? 0.17 : fabric ? 0.065 : 0.26;
    let current = -1;
    for (const { a, b, c, center, row } of this.faces) {
      // 肘を曲げた先まで肩の逆回転を使うと、前腕だけ風下が変わる。
      const changed = rows && row !== current;
      if (changed) {
        current = row;
        axis.set(x, 0, z).applyQuaternion(rows[row]);
      }
      const area = this.area(a.position, b.position, c.position);
      relative.copy(axis);
      if (wind.gusts) {
        // 移流する渦。風上の袖、胸、風下の袖で圧力の山が同時にならない。
        const phase = time - center.dot(axis) / Math.max(1, speed * 0.52);
        const swell = 0.28 * Math.sin(phase * 5.1 + center.y * 4) + 0.17 * Math.sin(11.4 * phase + center.z * 8);
        const swirl = 0.115 * Math.sin(18 * phase + center.y * 19 + center.x * 7);
        relative.multiplyScalar(1 + swell + swirl);
        relative.y += 0.12 * Math.cos(10 * phase - center.z * 11) + swirl;
        relative.x -= axis.z * swirl;
        relative.z += axis.x * swirl;
      }
      velocity.subVectors(a.position, a.previous).add(b.position).sub(b.previous).add(c.position).sub(c.previous);
      relative.multiplyScalar(speed).addScaledVector(velocity, -1 / (3 * step));
      const magnitude = relative.length();
      let through = normal.dot(relative);
      if (blouse) {
        // 閉じた身頃の格子法線は内向き。風下は胴体が風を遮り、側面では
        // 回り込む気流の負圧で浮く。単純な抗力だけだと横風で前後が潰れる。
        const across = 1 - Math.min(1, Math.abs(through) / Math.max(1e-6, magnitude));
        through = Math.max(through, 0.32 * through) - 0.3 * magnitude * across * across;
      }
      const pressure = (0.5 * airDensity * area * magnitude) / 3;
      const force = normal
        .multiplyScalar(through * (1 - drag))
        .addScaledVector(relative, drag)
        .multiplyScalar(pressure);
      a.airForce.add(force);
      b.airForce.add(force);
      c.airForce.add(force);
    }
    // 面積が変わっても質量は裁断時のまま。退化した面の逆質量はゼロ。
    for (let i = 0; i < this.points.length; i++) {
      const m = this.mass[i];
      this.points[i].airForce.multiplyScalar(m > 1e-9 ? (step * step) / m : 0).clampLength(0, blouse ? 0.011 : 0.007);
    }
  }
}
