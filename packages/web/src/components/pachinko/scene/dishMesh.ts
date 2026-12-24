import * as THREE from "three";
import { getColorBrightness } from "@tainakanchu/roulette-core";
import { RotorFrame } from "../../../physics/ball";
import { createLabelAtlas, createLabelMaterial, disposeObject3D, type LabelAtlas } from "../../ball-game/stageKit";
import {
  BALL_RADIUS,
  BOWL_RADIUS,
  bowlHeight,
  CUP_FLOOR_Y,
  DISH,
  DISH_ENTRY_ANGLE,
  HUB_RADIUS,
  RIM_HEIGHT,
  RIM_RADIUS,
} from "../geometry";
import { createDishColliders } from "../simulate";

// クルーン。面の高さは当たり判定（HoledDish.heightAt）に問い合わせて作るので、球と見た目がずれない。
// 角度の向き: 物理の方位 θ は x = r cosθ, z = r sinθ、皿の回転角 a は three の rotation.y = -a。

/** 縁の上面の高さ（皿の原点から） */
export const RIM_TOP = bowlHeight(BOWL_RADIUS) + RIM_HEIGHT;
const PLATE_RADIUS = 0.2;
const PLATE_WIDTH = 0.088;
const PLATE_HEIGHT = 0.034;
const PLATE_TILT = (-52 * Math.PI) / 180;
export const RING_INNER = RIM_RADIUS + 0.004;
export const RING_OUTER = 0.246;

export interface DishSlot {
  label: string;
  color: string;
}

const TAU = Math.PI * 2;

type HeightAt = (r: number, theta: number) => number;

class SurfaceBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];

  constructor(
    private readonly heightAt: HeightAt,
    private readonly extent: number
  ) {}

  vertex(r: number, theta: number): number {
    const d = 2e-4;
    const y = this.heightAt(r, theta);
    const slopeR = (this.heightAt(r + d, theta) - this.heightAt(r - d, theta)) / (2 * d);
    const slopeT = (this.heightAt(r, theta + d / r) - this.heightAt(r, theta - d / r)) / (2 * d);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const inv = 1 / Math.hypot(slopeR, slopeT, 1);
    this.positions.push(r * c, y, r * s);
    this.normals.push((-slopeR * c + slopeT * s) * inv, inv, (-slopeR * s - slopeT * c) * inv);
    this.uvs.push(0.5 + (r * c) / this.extent / 2, 0.5 - (r * s) / this.extent / 2);
    return this.positions.length / 3 - 1;
  }

  quad(a: number, b: number, c: number, d: number) {
    this.indices.push(a, b, c, a, c, d);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    return geometry;
  }
}

/** 穴を抜いた帯の内側と外側の半径 */
const BAND = 0.013;

/**
 * 穴のあいた皿の曲面。穴の並ぶ帯だけは、穴の縁と扇形の枠を放射状に結んだ網にする。
 * 枠の上の点を内外の帯の頂点と一致させるので、継ぎ目に隙間ができない。
 */
const createBowlGeometry = (holes: number, heightAt: HeightAt): THREE.BufferGeometry => {
  const surface = new SurfaceBuilder(heightAt, BOWL_RADIUS);
  const { ringRadius: ring, holeRadius } = DISH;
  const perSector = Math.round(128 / holes / 2) * 2;
  const segments = perSector * holes;
  const inner = ring - BAND;
  const outer = ring + BAND;

  const lathe = (from: number, to: number, steps: number) => {
    const rows = Array.from({ length: steps + 1 }, (_, j) => {
      const r = from + ((to - from) * j) / steps;
      return Array.from({ length: segments + 1 }, (_, i) => surface.vertex(r, -Math.PI / holes + (i * TAU) / segments));
    });
    for (let j = 0; j < steps; j++) {
      for (let i = 0; i < segments; i++) {
        surface.quad(rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
      }
    }
  };
  lathe(HUB_RADIUS - 0.0085, inner, 16);
  lathe(outer, BOWL_RADIUS, 24);

  const sideSteps = 10;
  const half = Math.PI / holes;
  const outline: [r: number, theta: number][] = [];
  for (let i = 0; i < perSector; i++) outline.push([outer, -half + (i * 2 * half) / perSector]);
  for (let i = 0; i < sideSteps; i++) outline.push([outer + ((inner - outer) * i) / sideSteps, half]);
  for (let i = 0; i < perSector; i++) outline.push([inner, half - (i * 2 * half) / perSector]);
  for (let i = 0; i < sideSteps; i++) outline.push([inner + ((outer - inner) * i) / sideSteps, -half]);
  const layers = 9;
  for (let hole = 0; hole < holes; hole++) {
    const center = (hole * TAU) / holes;
    const columns = outline.map(([r, theta]) => {
      const u = r * Math.cos(theta);
      const s = r * Math.sin(theta);
      const length = Math.hypot(u - ring, s);
      const eu = ring + (holeRadius * (u - ring)) / length;
      const es = (holeRadius * s) / length;
      return Array.from({ length: layers + 1 }, (_, j) => {
        const f = (j / layers) ** 1.6;
        const pu = eu + (u - eu) * f;
        const ps = es + (s - es) * f;
        return surface.vertex(Math.hypot(pu, ps), center + Math.atan2(ps, pu));
      });
    });
    columns.forEach((column, i) => {
      const next = columns[(i + 1) % columns.length];
      for (let j = 0; j < layers; j++) surface.quad(column[j], next[j], next[j + 1], column[j + 1]);
    });
  }
  return surface.build();
};

/** 穴の筒（縁の高さから受け皿の底まで） */
const createWellGeometry = (holes: number, heightAt: HeightAt): THREE.BufferGeometry => {
  const { ringRadius: ring, holeRadius } = DISH;
  const steps = 40;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let hole = 0; hole < holes; hole++) {
    const center = (hole * TAU) / holes;
    const first = positions.length / 3;
    for (let i = 0; i <= steps; i++) {
      const phi = (i / steps) * TAU;
      const u = ring + holeRadius * Math.cos(phi);
      const s = holeRadius * Math.sin(phi);
      const x = u * Math.cos(center) - s * Math.sin(center);
      const z = u * Math.sin(center) + s * Math.cos(center);
      positions.push(x, heightAt(Math.hypot(u, s), center + Math.atan2(s, u)), z, x, CUP_FLOOR_Y, z);
      const nx = -Math.cos(phi + center);
      const nz = -Math.sin(phi + center);
      normals.push(nx, 0, nz, nx, 0, nz);
      if (i < steps) {
        const a = first + i * 2;
        indices.push(a, a + 1, a + 3, a, a + 3, a + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
};

const mix = (color: string, other: string, amount: number) =>
  `#${new THREE.Color(color).lerp(new THREE.Color(other), amount).getHexString()}`;

/** 皿の絵。穴ごとに色分けした扇と、穴を囲むネオン */
const paintBowl = (canvas: HTMLCanvasElement, slots: readonly DishSlot[]) => {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  const c = canvas.width / 2;
  const unit = c / BOWL_RADIUS;
  const half = Math.PI / slots.length;
  ctx.setTransform(1, 0, 0, 1, c, c);
  ctx.globalCompositeOperation = "source-over";
  slots.forEach(({ color }, i) => {
    const angle = (i * TAU) / slots.length;
    const fill = ctx.createRadialGradient(0, 0, HUB_RADIUS * unit, 0, 0, c);
    fill.addColorStop(0, mix(color, "#0a0420", 0.9));
    fill.addColorStop(0.42, mix(color, "#0d0524", 0.76));
    fill.addColorStop(1, mix(color, "#16063a", 0.48));
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, c * 1.02, angle - half - 0.004, angle + half + 0.004);
    ctx.fill();
  });
  // 金の仕切り線と同心円
  ctx.lineCap = "round";
  slots.forEach((_, i) => {
    const angle = ((i + 0.5) * TAU) / slots.length;
    ctx.strokeStyle = "rgba(255, 214, 120, 0.75)";
    ctx.lineWidth = 0.0011 * unit;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * HUB_RADIUS * unit, Math.sin(angle) * HUB_RADIUS * unit);
    ctx.lineTo(Math.cos(angle) * c, Math.sin(angle) * c);
    ctx.stroke();
  });
  for (const [radius, width, alpha] of [
    [0.03, 0.0012, 0.8],
    [0.092, 0.0007, 0.45],
    [0.115, 0.0007, 0.35],
    [0.1385, 0.0016, 0.85],
  ]) {
    ctx.strokeStyle = `rgba(255, 214, 120, ${alpha})`;
    ctx.lineWidth = width * unit;
    ctx.beginPath();
    ctx.arc(0, 0, radius * unit, 0, TAU);
    ctx.stroke();
  }
  // 穴から名札のほうへ伸びる矢羽根
  slots.forEach(({ color }, i) => {
    ctx.save();
    ctx.rotate((i * TAU) / slots.length);
    for (let k = 0; k < 4; k++) {
      const x = (0.088 + k * 0.0125) * unit;
      ctx.strokeStyle = mix(color, "#ffffff", 0.45);
      ctx.globalAlpha = 0.85 - k * 0.17;
      ctx.lineWidth = 0.002 * unit;
      ctx.beginPath();
      ctx.moveTo(x + 0.004 * unit, -0.0055 * unit);
      ctx.lineTo(x, 0);
      ctx.lineTo(x + 0.004 * unit, 0.0055 * unit);
      ctx.stroke();
    }
    ctx.restore();
  });
  slots.forEach(({ color }, i) => {
    const angle = (i * TAU) / slots.length;
    const x = Math.cos(angle) * DISH.ringRadius * unit;
    const y = Math.sin(angle) * DISH.ringRadius * unit;
    const radius = DISH.holeRadius * unit;
    const glow = ctx.createRadialGradient(x, y, radius, x, y, radius * 2.5);
    glow.addColorStop(0, `${mix(color, "#ffffff", 0.25)}dd`);
    glow.addColorStop(0.35, `${color}66`);
    glow.addColorStop(1, `${color}00`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius * 2.5, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#fff4cf";
    ctx.lineWidth = 0.0016 * unit;
    ctx.beginPath();
    ctx.arc(x, y, radius + 0.0009 * unit, 0, TAU);
    ctx.stroke();
  });
};

/** 名札の載る輪の絵 */
const paintRing = (canvas: HTMLCanvasElement, slots: readonly DishSlot[]) => {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  const c = canvas.width / 2;
  const half = Math.PI / slots.length;
  ctx.setTransform(1, 0, 0, 1, c, c);
  slots.forEach(({ color }, i) => {
    const angle = (i * TAU) / slots.length;
    const fill = ctx.createRadialGradient(0, 0, c * (RING_INNER / RING_OUTER), 0, 0, c);
    fill.addColorStop(0, mix(color, "#1a0838", 0.42));
    fill.addColorStop(1, mix(color, "#1a0838", 0.86));
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, c * 1.02, angle - half - 0.004, angle + half + 0.004);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 220, 130, 0.9)";
    ctx.lineWidth = c / 90;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle + half) * c * 1.02, Math.sin(angle + half) * c * 1.02);
    ctx.stroke();
  });
};

const createCanvasTexture = (size: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return { canvas, texture };
};

/** 1 台のクルーン。穴の数が変わるときは作り直し、名前だけの変更は setSlots で差し替える */
export class DishView {
  readonly object = new THREE.Group();
  angle = 0;
  private readonly spinner = new THREE.Group();
  private readonly plates: THREE.Group[] = [];
  private readonly faces: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly lamps: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly bowlPaint;
  private readonly ringPaint;
  private readonly heights: number[];
  private atlas: LabelAtlas | null = null;
  private slots: readonly DishSlot[] = [];
  private highlighted: number | null = null;
  private time = 0;

  constructor(
    readonly holes: number,
    compact: boolean
  ) {
    const { dish } = createDishColliders(holes, new RotorFrame({ angle: 0, omega: 0 }));
    const heightAt: HeightAt = (r, theta) => dish.heightAt(r, theta);
    this.bowlPaint = createCanvasTexture(compact ? 1024 : 2048);
    this.ringPaint = createCanvasTexture(1024);
    const gold = new THREE.MeshStandardMaterial({ color: "#f7c65a", metalness: 1, roughness: 0.22 });

    const bowl = new THREE.Mesh(
      createBowlGeometry(holes, heightAt),
      new THREE.MeshPhysicalMaterial({
        map: this.bowlPaint.texture,
        emissiveMap: this.bowlPaint.texture,
        emissive: "#ffffff",
        emissiveIntensity: 0.22,
        roughness: 0.42,
        metalness: 0.1,
        envMapIntensity: 0.6,
        clearcoat: 0.6,
        clearcoatRoughness: 0.18,
        side: THREE.DoubleSide,
      })
    );
    bowl.receiveShadow = true;
    const wells = new THREE.Mesh(
      createWellGeometry(holes, heightAt),
      new THREE.MeshStandardMaterial({ color: "#caa24a", metalness: 1, roughness: 0.35, side: THREE.DoubleSide })
    );
    this.spinner.add(bowl, wells);

    for (let i = 0; i < holes; i++) {
      const angle = (i * TAU) / holes;
      const lamp = new THREE.Mesh(
        new THREE.CircleGeometry(DISH.holeRadius, 28),
        new THREE.MeshBasicMaterial({ toneMapped: false })
      );
      lamp.rotation.x = -Math.PI / 2;
      lamp.position.set(Math.cos(angle) * DISH.ringRadius, CUP_FLOOR_Y, Math.sin(angle) * DISH.ringRadius);
      this.lamps.push(lamp);
      this.spinner.add(lamp);
    }

    // 中央の飾り。球が触れるのは皿の一部（円錐のふもと）までで、これはその内側にある
    const top = heightAt(HUB_RADIUS - 0.009, 0);
    const knob = new THREE.Mesh(
      new THREE.LatheGeometry(
        [
          [HUB_RADIUS - 0.0082, 0],
          [0.015, 0.004],
          [0.008, 0.008],
          [0.004, 0.014],
          [0.0045, 0.019],
          [0.0068, 0.0225],
          [0.0066, 0.026],
          [0.004, 0.0292],
          [0, 0.03],
        ].map(([r, y]) => new THREE.Vector2(r, y)),
        40
      ),
      gold
    );
    knob.position.y = top;
    knob.castShadow = true;
    this.spinner.add(knob);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(RING_INNER, RING_OUTER, 96, 1),
      new THREE.MeshStandardMaterial({
        map: this.ringPaint.texture,
        emissiveMap: this.ringPaint.texture,
        emissive: "#ffffff",
        emissiveIntensity: 0.2,
        roughness: 0.5,
        metalness: 0.2,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = RIM_TOP;
    ring.receiveShadow = true;
    this.spinner.add(ring);
    this.object.add(this.spinner);

    this.buildFixedRim(gold);

    // 名札は輪と一緒に回るが、文字がいつも読めるように向きは正面に固定する
    const frameGeometry = new THREE.BoxGeometry(PLATE_WIDTH + 0.005, PLATE_HEIGHT + 0.005, 0.004);
    const blank = new THREE.MeshBasicMaterial();
    this.heights = Array.from({ length: holes }, () => 1);
    for (let i = 0; i < holes; i++) {
      const plate = new THREE.Group();
      const frame = new THREE.Mesh(frameGeometry, gold);
      frame.position.z = -0.0022;
      frame.castShadow = true;
      const face = new THREE.Mesh(new THREE.PlaneGeometry(PLATE_WIDTH, PLATE_HEIGHT), blank);
      face.position.z = 0.0004;
      this.faces.push(face);
      plate.add(frame, face);
      plate.rotation.x = PLATE_TILT;
      this.plates.push(plate);
      this.object.add(plate);
    }
  }

  /** 回らない縁と、球の出てくる口。縁は模様のない金属なので、当たり判定が皿と一緒に回っていても見分けはつかない */
  private buildFixedRim(gold: THREE.Material) {
    const chrome = new THREE.MeshStandardMaterial({
      color: "#dfe5f2",
      metalness: 1,
      roughness: 0.18,
      side: THREE.DoubleSide,
    });
    const edge = bowlHeight(BOWL_RADIUS);
    const wall: THREE.Vector2[] = [new THREE.Vector2(BOWL_RADIUS - 0.00005, edge - 0.002)];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      wall.push(
        new THREE.Vector2(
          BOWL_RADIUS + (RIM_RADIUS - BOWL_RADIUS) * Math.sin((t * Math.PI) / 2),
          edge + RIM_HEIGHT * t ** 1.8
        )
      );
    }
    wall.push(new THREE.Vector2(RIM_RADIUS + 0.002, RIM_TOP + 0.0016), new THREE.Vector2(RING_INNER + 0.001, RIM_TOP));
    const rim = new THREE.Mesh(new THREE.LatheGeometry(wall, 128), chrome);
    rim.castShadow = rim.receiveShadow = true;
    this.object.add(rim);

    // 球の出口。内壁とぴったり同じ面に開ける（下半分は皿に隠れる）ので、回ってきた球とは重ならない
    const port = new THREE.Group();
    const opening = new THREE.Mesh(
      new THREE.CircleGeometry(BALL_RADIUS * 1.5, 32),
      new THREE.MeshBasicMaterial({ color: "#05010c" })
    );
    const collar = new THREE.Mesh(new THREE.TorusGeometry(BALL_RADIUS * 1.55, 0.0011, 12, 40), gold);
    port.add(opening, collar);
    // 球は斜めに飛び出すので、横に広い
    port.scale.x = 1.5;
    const radius = 0.1457;
    port.position.set(radius * Math.cos(DISH_ENTRY_ANGLE), edge + 0.0045, radius * Math.sin(DISH_ENTRY_ANGLE));
    port.rotation.y = -DISH_ENTRY_ANGLE - Math.PI / 2;
    this.object.add(port);
  }

  setSlots(slots: readonly DishSlot[]) {
    if (slots.length !== this.holes) throw new Error("slot count must match the holes");
    this.slots = slots;
    paintBowl(this.bowlPaint.canvas, slots);
    paintRing(this.ringPaint.canvas, slots);
    this.bowlPaint.texture.needsUpdate = true;
    this.ringPaint.texture.needsUpdate = true;
    this.atlas?.dispose();
    this.atlas = createLabelAtlas(
      slots.map(slot => slot.label),
      {
        cellWidth: 352,
        cellHeight: Math.round((352 * PLATE_HEIGHT) / PLATE_WIDTH),
        style: i => ({
          color: getColorBrightness(slots[i].color) > 128 ? "#1a0f2e" : "#ffffff",
          background: slots[i].color,
          maxLines: 2,
          minFontRatio: 0.3,
        }),
      }
    );
    const material = createLabelMaterial(this.atlas.texture);
    material.transparent = false;
    material.depthWrite = true;
    this.faces.forEach((face, i) => {
      face.geometry.dispose();
      if (i === 0) face.material.dispose();
      face.geometry = this.atlas!.createPlane(i, PLATE_WIDTH, PLATE_HEIGHT);
      face.material = material;
    });
    this.lamps.forEach((lamp, i) => lamp.material.color.set(slots[i].color));
  }

  highlight(slot: number | null) {
    this.highlighted = slot;
  }

  setAngle(angle: number) {
    this.angle = angle;
  }

  update(delta: number) {
    this.time += delta;
    this.spinner.rotation.y = -this.angle;
    this.plates.forEach((plate, i) => {
      const theta = this.angle + (i * TAU) / this.holes;
      const goal = this.highlighted === i ? 1.28 : 1;
      this.heights[i] += (goal - this.heights[i]) * (1 - Math.exp(-delta * 10));
      const scale = this.heights[i];
      plate.position.set(
        Math.cos(theta) * PLATE_RADIUS,
        RIM_TOP + 0.0165 * scale + (scale - 1) * 0.03,
        Math.sin(theta) * PLATE_RADIUS
      );
      plate.scale.setScalar(scale);
      const pulse = this.highlighted === i ? 0.75 + 0.25 * Math.sin(this.time * 9) : 0.5;
      const lamp = this.lamps[i].material.color;
      if (this.slots[i]) lamp.set(this.slots[i].color).multiplyScalar(pulse);
    });
  }

  /** 皿の座標での穴の中心（今の向き） */
  holePosition(slot: number, out: THREE.Vector3): THREE.Vector3 {
    const theta = this.angle + (slot * TAU) / this.holes;
    return out.set(Math.cos(theta) * DISH.ringRadius, 0, Math.sin(theta) * DISH.ringRadius);
  }

  dispose() {
    this.atlas?.dispose();
    disposeObject3D(this.object);
  }
}

/** 球が皿へ出てくる位置と向き（皿の座標） */
export const dishEntry = (tilt = -0.7) => {
  const c = Math.cos(DISH_ENTRY_ANGLE);
  const s = Math.sin(DISH_ENTRY_ANGLE);
  const outward = Math.sin(tilt);
  const along = Math.cos(tilt);
  return {
    position: new THREE.Vector3(
      DISH.entryRadius * c,
      bowlHeight(DISH.entryRadius) + BALL_RADIUS * 1.15,
      DISH.entryRadius * s
    ),
    direction: new THREE.Vector3(outward * c - along * s, 0, outward * s + along * c),
  };
};
