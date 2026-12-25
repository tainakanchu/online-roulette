import * as THREE from "three";
import {
  BUMPER,
  EXIT_HALF_WIDTH,
  FIELD_RADIUS,
  GATE,
  INNER_WALL,
  NAIL_BASE_Z,
  NAIL_RADIUS,
  type NailLayout,
  NAILS,
  OUTER_WALL,
  POCKET,
  POCKET_CUPS,
  POCKETS,
  RAIL_END_ANGLE,
  RAIL_HALF,
  RAIL_RADIUS,
  SHUTTER_ROOF,
  shutterDepth,
  WINDMILL,
  WINDMILLS,
} from "../geometry";
import type { Point2 } from "../../../physics/ball";
import { LedString } from "./glow";

// 釘の盤面。当たり判定と同じ寸法（geometry.ts）から作る。盤面の座標のまま組み、傾けるのは呼び出し側。

const BACK_Z = NAIL_BASE_Z;
const FRONT_Z = 0.008;
export const PANEL_HALF_WIDTH = 0.205;
const CUP_GLOW = 0.8;
const PANEL_TOP = 0.2;
const PANEL_BOTTOM = -0.205;
/** アウト口の口金の上端 */
const MOUTH_TOP = -0.1665;

const roundedRect = (path: THREE.Path, left: number, bottom: number, right: number, top: number, radius: number) => {
  path.moveTo(left + radius, bottom);
  path.lineTo(right - radius, bottom);
  path.quadraticCurveTo(right, bottom, right, bottom + radius);
  path.lineTo(right, top - radius);
  path.quadraticCurveTo(right, top, right - radius, top);
  path.lineTo(left + radius, top);
  path.quadraticCurveTo(left, top, left, top - radius);
  path.lineTo(left, bottom + radius);
  path.quadraticCurveTo(left, bottom, left + radius, bottom);
};

/** 盤面の絵。釘と球が主役なので、中心に寄るほど暗く落ち着かせる */
const paintBoardArt = (size: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  const c = size / 2;
  ctx.translate(c, c);
  const unit = c / FIELD_RADIUS;

  const base = ctx.createRadialGradient(0, -0.02 * unit, 0, 0, 0, c);
  base.addColorStop(0, "#5a1470");
  base.addColorStop(0.45, "#35106a");
  base.addColorStop(1, "#12073a");
  ctx.fillStyle = base;
  ctx.fillRect(-c, -c, size, size);

  // 放射状の光
  const rays = 32;
  const centerY = -0.034 * unit;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    const half = Math.PI / rays / 1.9;
    const glow = ctx.createRadialGradient(0, centerY, 0, 0, centerY, c * 1.35);
    glow.addColorStop(0, "rgba(255,70,150,0.42)");
    glow.addColorStop(0.55, "rgba(255,120,60,0.17)");
    glow.addColorStop(1, "rgba(255,190,60,0.05)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.arc(0, centerY, c * 1.5, a - half, a + half);
    ctx.fill();
  }

  // 下半分に青海波
  ctx.lineWidth = size / 700;
  const wave = 0.027 * unit;
  for (let row = 0; row < 9; row++) {
    for (let col = -9; col <= 9; col++) {
      const x = (col + (row % 2) / 2) * wave * 2;
      const y = 0.012 * unit + row * wave * 0.72;
      for (let k = 3; k >= 1; k--) {
        ctx.beginPath();
        ctx.arc(x, y + wave, (wave * k) / 3, Math.PI, 0);
        if (k === 3) {
          ctx.fillStyle = `rgba(${28 + row * 5}, 12, ${86 + row * 6}, 0.92)`;
          ctx.fill();
        }
        ctx.strokeStyle = `rgba(255, 205, 110, ${k === 3 ? 0.26 : 0.1})`;
        ctx.stroke();
      }
    }
  }

  // 入賞口へ降りそそぐ光。球の行き先を絵でも示す
  for (const { x, y } of POCKETS) {
    const px = x * unit;
    const py = -y * unit;
    const reach = 0.062 * unit;
    const mouth = POCKET.halfWidth * 0.9 * unit;
    const beam = ctx.createLinearGradient(0, py, 0, py - reach);
    beam.addColorStop(0, "rgba(255, 200, 92, 0.62)");
    beam.addColorStop(0.45, "rgba(255, 150, 60, 0.28)");
    beam.addColorStop(1, "rgba(255, 90, 140, 0)");
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(px - mouth, py);
    ctx.lineTo(px - mouth * 3.1, py - reach);
    ctx.lineTo(px + mouth * 3.1, py - reach);
    ctx.lineTo(px + mouth, py);
    ctx.fill();
    const halo = ctx.createRadialGradient(px, py + 0.008 * unit, 0, px, py + 0.008 * unit, 0.03 * unit);
    halo.addColorStop(0, "rgba(255, 220, 140, 0.6)");
    halo.addColorStop(0.4, "rgba(255, 150, 60, 0.3)");
    halo.addColorStop(1, "rgba(255, 120, 60, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(px - 0.03 * unit, py - 0.022 * unit, 0.06 * unit, 0.06 * unit);
  }
  // 口に入らなかった球の行き先は、暗く沈める
  const pit = ctx.createRadialGradient(0, 0.158 * unit, 0, 0, 0.158 * unit, 0.06 * unit);
  pit.addColorStop(0, "rgba(2, 0, 10, 0.95)");
  pit.addColorStop(1, "rgba(2, 0, 10, 0)");

  ctx.fillStyle = pit;
  ctx.fillRect(-0.08 * unit, 0.09 * unit, 0.16 * unit, 0.09 * unit);

  // 風車の間のメダル
  const medalY = -0.034 * unit;
  const medal = 0.035 * unit;
  const disc = ctx.createRadialGradient(0, medalY - medal * 0.3, medal * 0.1, 0, medalY, medal);
  disc.addColorStop(0, "#c2185b");
  disc.addColorStop(1, "#4a0a4e");
  ctx.fillStyle = disc;
  ctx.beginPath();
  ctx.arc(0, medalY, medal, 0, Math.PI * 2);
  ctx.fill();
  for (const [scale, width] of [
    [1, 5],
    [0.88, 1.6],
  ]) {
    ctx.lineWidth = (width * size) / 1024;
    ctx.strokeStyle = "#f6c453";
    ctx.beginPath();
    ctx.arc(0, medalY, medal * scale, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${medal * 1.25}px Fredoka, system-ui, sans-serif`;
  const gold = ctx.createLinearGradient(0, medalY - medal * 0.5, 0, medalY + medal * 0.5);
  gold.addColorStop(0, "#fff3b8");
  gold.addColorStop(0.5, "#ffc93d");
  gold.addColorStop(1, "#c77a12");
  ctx.lineJoin = "round";
  ctx.lineWidth = medal * 0.16;
  ctx.strokeStyle = "#3a0836";
  ctx.strokeText("7", 0, medalY + medal * 0.06);
  ctx.fillStyle = gold;
  ctx.fillText("7", 0, medalY + medal * 0.06);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
};

/** 枠と台の前面に貼る、麻の葉の地紋。UV に実寸（m）を使う面へそのまま貼れるよう、1 枚を period 四方で繰り返す */
export const createPatternTexture = (from: string, to: string, period: number) => {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.fillStyle = from;
  ctx.fillRect(0, 0, size, size);
  const cell = size / 4;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const x = (col + 0.5) * cell;
      const y = (row + 0.5) * cell;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, cell * 0.7);
      glow.addColorStop(0, to);
      glow.addColorStop(1, `${to}00`);
      ctx.fillStyle = glow;
      ctx.fillRect(x - cell / 2, y - cell / 2, cell, cell);
      ctx.strokeStyle = "rgba(255, 200, 110, 0.42)";
      ctx.lineWidth = size / 220;
      ctx.beginPath();
      const half = cell / 2;
      for (const [dx, dy] of [
        [half, half],
        [half, -half],
        [-half, half],
        [-half, -half],
      ]) {
        ctx.moveTo(x, y);
        ctx.lineTo(x + dx, y + dy);
        ctx.moveTo(x + dx, y + dy);
        ctx.lineTo(x + dx * 0.35, y);
        ctx.moveTo(x + dx, y + dy);
        ctx.lineTo(x, y + dy * 0.35);
      }
      ctx.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.setScalar(1 / period);
  texture.anisotropy = 4;
  return texture;
};

/** 折れ線に厚みと高さを付けた帯（レール）。thickness は中心線から片側への厚み */
const ribbon = (points: readonly Point2[], half: number, back: number, front: number) => {
  const offset = (side: number) =>
    points.map(([x, y], i) => {
      const [ax, ay] = points[Math.max(0, i - 1)];
      const [bx, by] = points[Math.min(points.length - 1, i + 1)];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      return new THREE.Vector2(x - ((by - ay) / len) * half * side, y + ((bx - ax) / len) * half * side);
    });
  const shape = new THREE.Shape([...offset(1), ...offset(-1).reverse()]);
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: front - back, bevelEnabled: false });
  geometry.translate(0, 0, back);
  return geometry;
};

const createNails = () => {
  // 頭の丸い釘。[半径, 高さ] を z 方向に立てる
  const length = FRONT_Z - BACK_Z;
  const profile = [
    [NAIL_RADIUS, 0],
    [NAIL_RADIUS, length - 0.0012],
    [NAIL_RADIUS * 2.1, length - 0.0011],
    [NAIL_RADIUS * 1.85, length - 0.0003],
    [0, length],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const geometry = new THREE.LatheGeometry(profile, 10);
  geometry.rotateX(Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: "#ffe2a4",
    emissive: "#ffb84d",
    emissiveIntensity: 0.28,
    metalness: 1,
    roughness: 0.24,
  });
  const nails = new THREE.InstancedMesh(geometry, material, NAILS.length);
  nails.castShadow = true;
  const matrix = new THREE.Matrix4();
  const base = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 0, 1);
  const one = new THREE.Vector3(1, 1, 1);
  /** 根元は動かさず、球の高さ（z = 0）で layout の位置を通るように傾ける */
  const lean = (layout: NailLayout, from: NailLayout = layout, progress = 1) => {
    NAILS.forEach(({ x, y }, i) => {
      // 上の段から順に動かす。行き過ぎて揺れながら収まるので、小さい画面でも動いたことがわかる
      const delay = (0.35 * (FIELD_RADIUS - y)) / (2 * FIELD_RADIUS);
      const t = Math.min(1, Math.max(0, (progress - delay) / 0.65));
      const mix = 1 - Math.cos(t * Math.PI * 3.5 + (t * Math.PI) / 2) * (1 - t) ** 1.6;
      const wag = progress < 1 && t > 0 ? 0.0028 * Math.sin(t * 26 + i * 2.4) * (1 - t) : 0;
      direction
        .set(
          from[i].x + (layout[i].x - from[i].x) * mix - x + wag,
          from[i].y + (layout[i].y - from[i].y) * mix - y,
          -NAIL_BASE_Z
        )
        .normalize();
      matrix.compose(base.set(x, y, NAIL_BASE_Z), rotation.setFromUnitVectors(up, direction), one);
      nails.setMatrixAt(i, matrix);
    });
    nails.instanceMatrix.needsUpdate = true;
    nails.computeBoundingSphere();
  };
  lean(NAILS);
  return { nails, lean };
};

const createWindmill = (color: string) => {
  const group = new THREE.Group();
  const blade = new THREE.BoxGeometry(WINDMILL.radius, WINDMILL.halfThickness * 2, 0.009);
  blade.translate(WINDMILL.radius / 2, 0, 0);
  const material = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.75,
    roughness: 0.6,
    envMapIntensity: 0.4,
  });
  for (let i = 0; i < WINDMILL.blades; i++) {
    const mesh = new THREE.Mesh(blade, material);
    mesh.rotation.z = (i / WINDMILL.blades) * Math.PI * 2;
    mesh.castShadow = true;
    group.add(mesh);
  }
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(WINDMILL.hubRadius, WINDMILL.hubRadius, 0.0125, 20),
    new THREE.MeshStandardMaterial({ color: "#ffd98c", metalness: 1, roughness: 0.2 })
  );
  hub.rotation.x = Math.PI / 2;
  group.add(hub);
  return group;
};

const paintSign = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  const back = ctx.createLinearGradient(0, 0, 1024, 0);
  back.addColorStop(0, "#7a0f5c");
  back.addColorStop(0.5, "#e01e63");
  back.addColorStop(1, "#7a0f5c");
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, 1024, 128);
  ctx.font = "800 92px Fredoka, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 16;
  ctx.strokeStyle = "#3d0530";
  const gold = ctx.createLinearGradient(0, 20, 0, 108);
  gold.addColorStop(0, "#fffbe0");
  gold.addColorStop(0.55, "#ffd23f");
  gold.addColorStop(1, "#ff9a1f");
  ctx.strokeText("★ LUCKY DROP ★", 512, 70);
  ctx.fillStyle = gold;
  ctx.fillText("★ LUCKY DROP ★", 512, 70);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
};

/** アウト口の刻印と、球の落ちる向きの矢印 */
const paintOut = () => {
  const canvas = document.createElement("canvas");
  canvas.width = 384;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.fillStyle = ctx.strokeStyle = "#3a0a28";
  ctx.font = "800 92px Fredoka, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("OUT", 192, 70);
  for (const x of [44, 340]) {
    ctx.beginPath();
    ctx.moveTo(x - 24, 48);
    ctx.lineTo(x + 24, 48);
    ctx.lineTo(x, 88);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
};

export interface BoardView {
  object: THREE.Group;
  windmills: readonly THREE.Object3D[];
  leds: LedString;
  /** 戻り止めの弁（球が通るまで開いている） */
  setGate(closed: boolean): void;
  /** 釘を layout の傾きにする。from を渡すと、そこから progress（0〜1）だけ移った途中の姿 */
  setNails(layout: NailLayout, from?: NailLayout, progress?: number): void;
  /** 入賞口のふた。elapsed は入賞からの秒数（開いたままなら null）、entered は入賞した口の番号 */
  setShutters(elapsed: number | null, entered: number): void;
  /** 入賞した口だけを光らせ、ほかを暗くする。null でどれも同じ明るさ */
  lightPocket(entered: number | null): void;
}

export const createBoard = (compact: boolean): BoardView => {
  const object = new THREE.Group();
  const add = <T extends THREE.Object3D>(child: T) => {
    object.add(child);
    return child;
  };
  const gold = new THREE.MeshStandardMaterial({ color: "#f7c65a", metalness: 1, roughness: 0.24 });
  const chrome = new THREE.MeshStandardMaterial({ color: "#e8ecf5", metalness: 1, roughness: 0.16 });

  const back = add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(FIELD_RADIUS * 2, FIELD_RADIUS * 2),
      new THREE.MeshStandardMaterial({
        map: paintBoardArt(compact ? 1024 : 2048),
        roughness: 0.9,
        metalness: 0,
        envMapIntensity: 0.45,
      })
    )
  );
  back.position.z = BACK_Z;
  back.receiveShadow = true;

  // 盤面を囲む枠。内側の輪郭が、そのまま球の当たる外側の壁になる
  const frame = new THREE.Shape();
  roundedRect(frame, -PANEL_HALF_WIDTH, PANEL_BOTTOM, PANEL_HALF_WIDTH, PANEL_TOP, 0.03);
  const funnelStart = INNER_WALL.findIndex(([x, y]) => Math.atan2(y, x) < 0 && Math.hypot(x, y) < RAIL_RADIUS - 1e-6);
  // 出口の先は口金の裏に隠れる。そこまで伸ばすと、縁が口金の表に筋になって透ける
  const field = [...OUTER_WALL, ...INNER_WALL.slice(funnelStart - 1)].map(([x, y]): Point2 => [
    x,
    Math.max(y, MOUTH_TOP - 0.002),
  ]);
  frame.holes.push(new THREE.Path(field.map(([x, y]) => new THREE.Vector2(x, y))));
  const bezelGeometry = new THREE.ExtrudeGeometry(frame, {
    depth: FRONT_Z - BACK_Z + 0.02,
    bevelEnabled: false,
    curveSegments: 24,
  });
  bezelGeometry.translate(0, 0, BACK_Z - 0.02);
  const bezel = add(
    new THREE.Mesh(bezelGeometry, [
      new THREE.MeshStandardMaterial({
        map: createPatternTexture("#3f0626", "#860e3e", 0.11),
        roughness: 0.8,
        envMapIntensity: 0.3,
      }),
      gold,
    ])
  );
  bezel.castShadow = bezel.receiveShadow = true;
  // 輪郭の金の縁取り
  const trim = add(new THREE.Mesh(ribbon(field, 0.0011, FRONT_Z - 0.001, FRONT_Z + 0.0012), gold));
  trim.castShadow = true;

  const railEnd = INNER_WALL.findIndex(([x, y]) => Math.atan2(y, x) < 0 && Math.hypot(x, y) < RAIL_RADIUS - 1e-6);
  const rail = add(new THREE.Mesh(ribbon(INNER_WALL.slice(0, railEnd), RAIL_HALF, BACK_Z, FRONT_Z - 0.001), chrome));
  rail.castShadow = true;

  const gatePivot = add(new THREE.Group());
  const [gx, gy] = GATE[0];
  const [ex, ey] = GATE[1];
  const gateLength = Math.hypot(ex - gx, ey - gy);
  const flap = new THREE.Mesh(new THREE.BoxGeometry(gateLength, RAIL_HALF * 2, 0.012), chrome);
  flap.position.x = gateLength / 2;
  gatePivot.position.set(gx, gy, 0);
  gatePivot.add(flap);
  const closedAngle = Math.atan2(ey - gy, ex - gx);
  // 開いている間は、内レールの延長のように寝かせておく
  const openAngle = RAIL_END_ANGLE - Math.PI / 2;

  const { nails, lean } = createNails();
  add(nails);

  // 入賞口。底は開いていて、入った球は透明な樋へ抜ける
  const cups = POCKET_CUPS.map(cup => {
    const material = new THREE.MeshStandardMaterial({
      color: "#ffd23f",
      emissive: "#ff9a1f",
      emissiveIntensity: CUP_GLOW,
      roughness: 0.4,
    });
    for (const wall of [cup.slice(0, 2), cup.slice(-2)]) {
      const mesh = add(new THREE.Mesh(ribbon(wall, POCKET.wallHalf, BACK_Z, FRONT_Z + 0.001), material));
      mesh.castShadow = true;
    }
    return material;
  });
  const roofGeometry = ribbon(SHUTTER_ROOF, POCKET.wallHalf, BACK_Z, FRONT_Z - 0.002);
  const shutters = POCKETS.map(() => add(new THREE.Mesh(roofGeometry, chrome)));

  const bumper = add(
    new THREE.Mesh(
      new THREE.CylinderGeometry(BUMPER.radius, BUMPER.radius, 0.012, 24),
      new THREE.MeshStandardMaterial({ color: "#ff3d6e", roughness: 0.6, emissive: "#ff1744", emissiveIntensity: 0.25 })
    )
  );
  bumper.rotation.x = Math.PI / 2;
  bumper.position.set(BUMPER.x, BUMPER.y, 0);

  const windmills = WINDMILLS.map(({ x, y }, i) => {
    const windmill = add(createWindmill(["#0aa5e8", "#0aa5e8", "#f0307a"][i]));
    windmill.position.set(x, y, 0);
    return windmill;
  });

  // 出口の口金。球はここから管に入って見えなくなる
  const mouth = new THREE.Shape();
  roundedRect(mouth, -EXIT_HALF_WIDTH * 2.4, -0.203, EXIT_HALF_WIDTH * 2.4, MOUTH_TOP, 0.006);
  const mouthGeometry = new THREE.ExtrudeGeometry(mouth, {
    depth: 0.004,
    bevelEnabled: true,
    bevelSize: 0.0014,
    bevelThickness: 0.0014,
    bevelSegments: 3,
  });
  mouthGeometry.translate(0, 0, 0.0095);
  const cover = add(new THREE.Mesh(mouthGeometry, gold));
  cover.castShadow = true;
  const out = add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(EXIT_HALF_WIDTH * 3.4, 0.0165),
      new THREE.MeshBasicMaterial({ map: paintOut(), transparent: true, toneMapped: false })
    )
  );
  out.position.set(0, -0.184, 0.0153);

  const sign = add(
    new THREE.Mesh(
      new THREE.BoxGeometry(PANEL_HALF_WIDTH * 1.72, 0.045, 0.02),
      [0, 1, 2, 3, 5].reduce<THREE.Material[]>(
        (materials, side) => {
          materials[side] = gold;
          return materials;
        },
        Array.from({ length: 6 }, (_, i) =>
          i === 4 ? new THREE.MeshBasicMaterial({ map: paintSign(), toneMapped: false }) : gold
        )
      )
    )
  );
  sign.position.set(0, PANEL_TOP + 0.022, 0);
  sign.castShadow = true;

  // 枠の電飾
  const lights: THREE.Vector3[] = [];
  const outline = new THREE.Path();
  const inset = 0.011;
  roundedRect(
    outline,
    -PANEL_HALF_WIDTH + inset,
    PANEL_BOTTOM + inset,
    PANEL_HALF_WIDTH - inset,
    PANEL_TOP - inset,
    0.024
  );
  outline.closePath();
  const count = 52;
  outline
    .getSpacedPoints(count)
    .slice(0, count)
    .forEach(({ x, y }) => lights.push(new THREE.Vector3(x, y, FRONT_Z + 0.001)));
  const leds = new LedString(lights, 0.0032);
  add(leds.object);

  return {
    object,
    windmills,
    leds,
    setGate(closed) {
      gatePivot.rotation.z = closed ? closedAngle : openAngle;
    },
    setNails: lean,
    lightPocket(entered) {
      cups.forEach((material, i) => {
        material.emissiveIntensity = entered === null ? CUP_GLOW : i === entered ? 2.4 : 0.08;
        material.color.set(entered === null || i === entered ? "#ffd23f" : "#7a5a2a");
      });
    },
    setShutters(elapsed, entered) {
      shutters.forEach((shutter, i) => {
        shutter.visible = elapsed !== null;
        shutter.position.set(POCKETS[i].x, POCKETS[i].y - shutterDepth(elapsed ?? 0, i === entered), 0);
      });
    },
  };
};
