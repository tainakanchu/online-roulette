import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  VISION_WIDTH,
  VISION_HEIGHT,
  VISION_CENTER_Y,
  VISION_HOOD_DEPTH,
  VISION_REVEAL_DEPTH,
} from "./visionDimensions";
import { takeNode } from "./models";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { createConcreteMaterial } from "./props";
import { createRustyMetalMaterial } from "./rust";
import type { CourseUniforms } from "./surfaceCommon";

// ターフビジョンの構造物（筐体・枠・柱・キャットウォーク・背面パネル）。
// Blender で作った public/models/turf-vision.glb を、シーン側のマテリアルに差し替えて置く。
// 柱・縁・開口を別々に合わせて、筐体の厚みや保守通路の奥行きを維持する。
const half = VISION_WIDTH / 2;
const sill = VISION_CENTER_Y - VISION_HEIGHT / 2;
const lintel = sill + VISION_HEIGHT;
const rim = 0.55;
// In the GLB the floor grating is at 3.85 m and the aperture starts at 5 m.
const walkway = sill - 1.15;

function housingX(x: number) {
  const u = Math.abs(x);
  return Math.sign(x) * (u <= 18 ? (u * half) / 18 : half + ((u - 18) * rim) / 1.2);
}

function fitHousing(geometry: THREE.BufferGeometry, steel: boolean) {
  // GLB の開口は x = ±18、y = 5..19、左右と上下の枠幅は 1.2 m。
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    // 正面の点検通路は外装の見切り (z=0.23) より前にある。手すりと
    // 床板を枠と同率で縮めると、高さ約1mの手すりが44cmになってしまう。
    // 床を吊る受け梁と吊り棒の下端も同じ量だけ下ろす。
    const deck = steel && y > 3.5 && y < 5 && (z > 0.24 || (y < 3.72 && z > -0.36));
    // 屋上の避雷針・航空障害灯まで枠と同じ比率で縮めると雨樋の陰に隠れる。
    const height = deck
      ? walkway + (y - 3.85)
      : y < 3.8
        ? (y * (sill - rim)) / 3.8
        : y < 5
          ? sill + ((y - 5) * rim) / 1.2
          : y <= 19
            ? sill + ((y - 5) * VISION_HEIGHT) / 14
            : y > 20.3
              ? lintel + (1.3 * rim) / 1.2 + (y - 20.3) * 1.25
              : lintel + ((y - 19) * rim) / 1.2;
    position.setXY(i, housingX(x), height);
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

// 正面のアルミ外装をパネルごとに分ける。縁の影、通風口、点検台もまとめて 1 回で描く。
function serviceHardware(uniforms: CourseUniforms) {
  const parts: { transform: THREE.Matrix4; color: string }[] = [];
  const box = (
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: string,
    pitch = 0,
    roll = 0
  ) => {
    const transform = new THREE.Matrix4().makeScale(w, h, d);
    if (pitch) transform.premultiply(new THREE.Matrix4().makeRotationX(pitch));
    if (roll) transform.premultiply(new THREE.Matrix4().makeRotationZ(roll));
    parts.push({ transform: transform.setPosition(x, y, z), color });
  };
  const brace = (x: number, y: number, z: number, dx: number, dy: number, width: number, color: string) =>
    box(x + dx / 2, y + dy / 2, z, Math.hypot(dx, dy), width, width, color, 0, Math.atan2(dy, dx));
  const seal = "#191c20",
    cap = "#747e81",
    steel = "#a3a9a9",
    enamel = "#305c59";
  const span = VISION_WIDTH + rim * 2;
  const pitch = span / 21;
  const panels = ["#494e51", "#555a5c", "#3e464a", "#4b5154"];
  for (let j = 0; j < 21; j++) {
    const x = -span / 2 + pitch * (j + 0.5);
    const color = panels[Math.floor(2 + 1.98 * Math.sin(0.72 * j + 0.28 * j * j))];
    for (const y of [lintel + rim / 2, sill - rim / 2]) {
      box(x, y, 0.168, pitch - 0.025, 0.43, 0.038, color);
      for (const dx of [-0.89, 0.89]) box(x + dx, y + 0.13, 0.203, 0.035, 0.035, 0.028, cap);
    }
    // 雨除けの折り返し、奥の暗い開口、手前に傾けた通風羽根。
    box(x, lintel + 0.24, 0.195, 1.42, 0.2, 0.018, seal);
    box(x, lintel + 0.348, 0.244, 1.45, 0.03, 0.14, "#676d70", 0.16);
    for (let k = 0; k < 3; k++)
      box(x, lintel + 0.17 + 0.058 * k, 0.224, 1.38, 0.02, 0.066, k === 2 ? "#41494b" : "#576165", 0.4);
    box(x, sill - 0.365, 0.198, 0.36, 0.07, 0.024, seal);
  }
  for (const side of [-1, 1]) {
    const x = side * (half + rim / 2);
    for (let i = 0; i < 8; i++) {
      const y = sill + ((i + 0.5) * VISION_HEIGHT) / 8;
      box(x, y, 0.17, 0.42, VISION_HEIGHT / 8 - 0.032, 0.05, "#42494e");
      box(x + side * 0.12, y + 0.43, 0.203, 0.102, 0.184, 0.034, seal);
      box(x + side * 0.12, y + 0.46, 0.233, 0.066, 0.078, 0.034, cap);
    }
    box(side * (half + 0.045), VISION_CENTER_Y, VISION_REVEAL_DEPTH - 0.11, 0.089, VISION_HEIGHT, 0.22, seal);
    box(side * (half + 0.104), VISION_CENTER_Y, 0.216, 0.028, VISION_HEIGHT, 0.074, "#646d72");
    box(side * (half + 0.495), VISION_CENTER_Y, 0.231, 0.044, VISION_HEIGHT + 0.88, 0.078, cap);
  }
  box(0, lintel + 0.04, VISION_HOOD_DEPTH - 0.18, span - 0.09, 0.08, 0.36, seal);
  box(0, lintel + 0.078, 0.379, span - 0.09, 0.041, 0.042, "#4d5354", 0.22);
  box(0, sill - 0.036, 0.121, span - 0.12, 0.072, 0.26, seal);
  box(0, lintel + rim, 0.17, span + 0.12, 0.081, 0.48, cap);
  box(0, lintel + rim - 0.052, 0.323, span + 0.06, 0.061, 0.12, seal);

  // 屋上点検通路。雨樋の奥に立つ手すりは両端で背面に回り込み、
  // 空調機と手前の配線ラックの間に人の通る幅を残す。
  const roof = lintel + rim + 0.07;
  const rail = "#788487",
    zinc = "#b6bdbb",
    shadow = "#222d31";
  box(0, roof + 0.073, 0.18, span + 0.17, 0.15, 0.43, "#515c5f");
  box(0, roof + 0.154, 0.39, span + 0.2, 0.041, 0.095, zinc);
  box(0, roof - 0.006, 0.41, span + 0.18, 0.061, 0.06, shadow);
  const railEnd = span / 2 - 0.42;
  for (const y of [roof + 0.57, roof + 1.04]) {
    box(0, y, -0.16, railEnd * 2, 0.061, 0.061, rail);
    for (const side of [-1, 1]) box(side * railEnd, y, -1.13, 0.05, 0.05, 1.98, rail);
  }
  for (let i = -12; i <= 12; i++) {
    const x = (i * railEnd) / 12;
    box(x, roof + 0.52, -0.16, 0.051, 1.04, 0.054, rail);
    box(x, roof + 0.13, -0.16, 0.104, 0.26, 0.123, cap);
    if (Math.abs(i) === 12) box(x, roof + 0.52, -2.1, 0.06, 1.04, 0.06, rail);
    if (i % 6 === 0) box(x, roof + 0.48, -0.56, 0.054, 1.21, 0.054, cap, 0.69);
  }
  // 庇の下端、吸気口の奥と羽根を別の面にして、遠景でも影の帯を残す。
  box(-1.13, roof + 0.21, -1.32, 35.6, 0.16, 0.26, "#424d4f");
  // 配線ラックは空調機の裏に回す。配線の立ち上がりと端子箱は
  // 各機器の脇に寄せ、手前の点検通路を空けておく。
  box(-3.0, roof + 0.33, -2.03, 31.8, 0.107, 0.185, cap);
  box(-3.0, roof + 0.39, -2.03, 31.85, 0.041, 0.216, zinc);
  for (const x of [-18.61, -14.78, -5.31, 7.58, 11.46]) {
    box(x, roof + 0.32, -1.68, 0.29, 0.61, 0.56, shadow);
    box(x, roof + 0.51, -1.6, 0.34, 0.42, 0.47, rail);
    box(x, roof + 0.72, -1.6, 0.38, 0.04, 0.54, zinc);
  }
  for (const x of [-12.2, -9.4, -6.6, -2.0, 0.8, 3.6, 6.4, 12.76]) {
    box(x, roof + 0.16, -2.03, 0.091, 0.32, 0.144, cap);
  }
  for (const x of [-17.62, -15.79, -4.3, 8.6, 10.43]) {
    box(x, roof + 0.12, -1.6, 1.72, 0.24, 1.03, shadow);
    box(x, roof + 0.53, -1.6, 1.56, 0.72, 0.95, "#929d9d");
    box(x, roof + 0.84, -1.1, 1.56, 0.1, 0.059, "#5c6667");
    box(x, roof + 0.91, -1.6, 1.64, 0.063, 1.08, zinc);
    box(x - 0.19, roof + 0.51, -1.1, 0.97, 0.49, 0.061, shadow);
    for (let k = 0; k < 4; k++) {
      box(x - 0.19, roof + 0.336 + k * 0.115, -1.05, 0.94, 0.048, 0.093, rail, 0.45);
    }
    box(x + 0.44, roof + 0.52, -1.09, 0.027, 0.56, 0.06, cap);
  }
  for (const side of [-1, 1]) {
    // 袖の角柱と竪樋。バンドを外装の継ぎ目で固定し、集水器から台座まで落とす。
    const x = side * (span / 2 + 0.21);
    box(x, roof / 2, -0.62, 0.42, roof, 1.59, "#37444a");
    box(x + side * 0.18, roof / 2, 0.205, 0.064, roof, 0.11, rail);
    box(x, roof / 2, 0.207, 0.22, roof, 0.079, shadow);
    box(x, roof / 2, 0.31, 0.139, roof, 0.155, "#828d90");
    box(x, roof - 0.082, 0.284, 0.37, 0.37, 0.36, cap);
    box(x, roof + 0.113, 0.29, 0.419, 0.068, 0.4, zinc);
    for (let k = 0; k <= 7; k++) {
      box(x, roof - 0.48 - 1.6 * k, 0.282, 0.29, 0.081, 0.29, "#586565");
    }
  }

  // 柱の奥に設備室の通気面を納める。斜材の手前に壁を立てると、
  // 支柱と奥のルーバーとの距離が失われるので、背面寄りに置く。
  const underside = sill - rim;
  const plinth = "#575e5c",
    recess = "#1d282a";
  box(0, 0.12, -1.11, span + 0.21, 0.54, 2.51, plinth);
  box(0, underside / 2, -2.01, span - 0.16, underside + 0.36, 0.26, recess);
  box(0, underside - 0.12, -0.19, span - 0.06, 0.19, 0.47, seal);
  box(0, walkway - 0.12, 0.69, span, 0.092, 0.93, "#323c3f");
  // Pair the folded toe plates with the actual 17 handrail sockets on
  // the glTF deck. The outer bays are narrower than the middle ones.
  for (let i = -8; i <= 8; i++) {
    const x = housingX(i * 2.4);
    box(x, walkway + 0.048, 1.104, 0.126, 0.28, 0.128, "#565f63");
    box(x, walkway + 0.197, 1.104, 0.108, 0.044, 0.108, steel);
    // Galvanised slip joints at the post tops and ledge clamps. Keep
    // the pipe's actual 0.965 m height and the existing GLB sockets.
    for (const level of [0.485, 0.965]) {
      box(x, walkway + level, 1.1, 0.118, 0.097, 0.092, "#697477");
      box(x, walkway + level, 1.15, 0.036, 0.039, 0.018, zinc);
    }
    if (i === 8) break;
    const dx = housingX((i + 1) * 2.4) - x,
      mid = x + dx / 2;
    box(mid, walkway - 0.018, 1.135, dx - 0.073, 0.217, 0.056, i % 3 ? "#707b7f" : "#7c8587");
    box(mid, walkway - 0.105, 1.167, dx - 0.075, 0.051, 0.031, "#3f494d");
    for (const sign of [-1, 1]) box(mid + sign * (dx / 2 - 0.16), walkway + 0.034, 1.169, 0.042, 0.043, 0.033, zinc);
  }
  // The ledge under the panels catches the sky. Its dark return and the
  // cable tray are recessed behind the handrail, clear of the walkway.
  box(0, underside + 0.024, 0.178, span, 0.068, 0.203, shadow);
  box(0, underside + 0.063, 0.229, span, 0.025, 0.111, zinc);
  box(0, underside - 0.141, 0.079, span, 0.094, 0.1, cap);
  box(0, underside - 0.074, 0.083, span, 0.041, 0.086, shadow);
  // A folded cable tray below the inspection deck follows the thirteen
  // brackets already modelled at 3 m intervals in the original housing.
  const tray = walkway - 0.28;
  for (let i = -6; i <= 6; i++) {
    const x = housingX(i * 3);
    box(x, tray + 0.04, 1.02, 0.143, 0.21, 0.22, "#445154");
    box(x, tray + 0.038, 1.13, 0.065, 0.074, 0.035, cap);
    if (i < 6) {
      const width = housingX((i + 1) * 3) - x;
      const mid = x + width / 2;
      box(mid, tray, 0.94, width, 0.056, 0.28, "#50575a");
      box(mid, tray + 0.05, 0.93, width, 0.059, 0.18, "#21282b");
      box(mid, tray - 0.002, 1.069, width, 0.082, 0.045, "#879091");
    }
    if (Math.abs(i) !== 4 && i !== 1) continue;
    // Seal the junction boxes below the deck. The conduits return
    // to the tray without crossing the walking surface.
    box(x, tray - 0.108, 0.976, 0.52, 0.31, 0.238, "#596264");
    box(x, tray - 0.106, 1.104, 0.49, 0.28, 0.035, "#9c9f9a");
    box(x, tray - 0.118, 1.128, 0.139, 0.067, 0.021, "#b99e5e");
    box(x, tray + 0.052, 0.994, 0.553, 0.048, 0.297, "#717b7c");
    for (const side of [-1, 1]) {
      box(x + side * 0.295, tray - 0.099, 0.98, 0.132, 0.065, 0.067, "#22282c");
      brace(x + side * 0.342, tray - 0.099, 0.98, side * 0.18, 0.14, 0.043, "#22282c");
    }
  }
  for (let i = 0; i < 21; i++) {
    const x = -span / 2 + pitch * (i + 0.5);
    // 内側の影を残し、外側に下がる羽根の先端だけが光を拾う。
    for (let j = 0; j < 6; j++) {
      box(x, underside - 0.26 - 0.23 * j, -1.82, pitch - 0.063, 0.07, 0.23, "#475858", 0.43);
    }
    box(x - pitch / 2 + 0.022, underside / 2, -1.78, 0.06, underside, 0.21, "#394a4c");
    box(x, walkway - 0.32, 0.45, 0.062, 0.071, 1.32, "#596466", -0.25);
    box(x, underside - 0.104, 0.134, 0.068, 0.25, 0.034, steel);
  }
  for (const side of [-1, 1]) {
    const x = side * (span / 2 - 0.16);
    box(x, underside / 2, -1.05, 0.19, underside + 0.08, 2.21, "#3f4b50");
    box(x, underside / 2, 0.05, 0.24, underside, 0.11, cap);
    box(x, 0.49, -0.77, 0.48, 0.29, 1.99, plinth);
  }
  // GLBの4本の柱を抱く梁受け。コンクリートの台座は地表より下まで延ばす。
  for (const column of [-15, -5, 5, 15]) {
    const x = housingX(column);
    box(x, sill - 0.63, -0.58, 1.52, 0.16, 0.58, "#363f42");
    box(x, sill - 0.73, -0.65, 1.18, 0.095, 0.44, "#555f63");
    box(x, 0.19, -1.15, 2.65, 0.81, 2.58, "#85877f");
    box(x, 0.62, -1.15, 2.48, 0.07, 2.46, "#b1aea0");
    // Drainage fall on the concrete cap, a sole plate and the two
    // anchor bolts on each side of the web below the access deck.
    box(x, 0.57, 0.18, 2.44, 0.092, 0.25, "#a9a699", 0.16);
    box(x, 0.692, 0.02, 1.83, 0.11, 0.57, "#2f393f");
    box(x, 0.758, 0.04, 1.74, 0.056, 0.53, cap);
    box(x, 0.983, 0.126, 0.98, 0.39, 0.092, "#3b474b");
    for (const side of [-1, 1]) {
      box(x + side * 0.49, 0.97, 0.168, 0.083, 0.49, 0.25, rail);
      for (const dx of [0.64, 0.81]) {
        box(x + side * dx, 0.83, 0.206, 0.083, 0.105, 0.081, zinc);
      }
    }
    for (const sign of [-1, 1]) box(x + 0.52 * sign, 1.21, -0.69, 0.089, 1.18, 0.22, "#80888a");
    // 梁を受ける柱頭と方杖。張り出した床の裏側に深い影を付ける。
    box(x, underside / 2, -0.46, 1.04, underside, 1.13, "#556166");
    box(x, underside - 0.24, -0.5, 1.48, 0.28, 1.36, "#656e72");
    box(x, underside - 0.39, -0.23, 1.55, 0.077, 0.81, rail);
    box(x, walkway - 0.225, 0.65, 1.87, 0.11, 0.82, shadow);
    box(x, walkway - 0.17, 0.68, 1.93, 0.05, 0.85, rail);
    for (const sign of [-1, 1]) {
      box(x + sign * 0.51, walkway - 0.35, 0.8, 0.086, 0.24, 0.18, "#8c9599");
      brace(x + sign * 0.48, 0.69, 0.36, sign * 1.66, 0.54, 0.159, rail);
      box(x + sign * 2.09, walkway - 0.194, 0.36, 0.43, 0.1, 0.27, shadow);
      box(x + sign * 0.44, 0.54, 0.49, 0.105, 1.08, 0.12, "#758084");
    }
  }
  // 左袖に張り出す保守用の踊り場。手すりは庇の陰と日なたで塗色を分ける。
  const left = -span / 2 - 1.22;
  for (const dx of [-1.03, 1.03]) {
    for (const z of [-2.18, -0.11]) box(left + dx, 4.74, z, 0.129, 9.48, 0.129, enamel);
    box(left + dx, 7.55, 0.12, 0.052, 1, 0.052, steel);
  }
  const landings = [walkway - 0.08, 4.51, 7.04];
  for (const [i, y] of landings.entries()) {
    box(left, y, -1, 2.54, 0.16, 2.57, enamel);
    for (const dy of [0.62, 1.02]) box(left, y + dy, 0.134, 2.37, 0.049, 0.049, steel);
    for (let i = -3; i <= 3; i++) box(left + i * 0.34, y + 0.54, 0.13, 0.031, 1, 0.032, cap);
    brace(left - 1.03, y + 0.04, -1.63, 2.06, (landings[i + 1] ?? 9.44) - y - 0.1, 0.095, "#5c7575");
    box(left, y - 0.12, 0.23, 2.49, 0.104, 0.182, shadow);
  }
  box(left, 9.44, -1, 2.93, 0.17, 3.04, enamel);
  box(left, 9.29, -1, 2.71, 0.13, 2.81, "#22363a");
  box(left, 5.1, -1.96, 2, 8.2, 0.2, "#334846");
  for (const dx of [-0.38, 0.38]) box(left + dx, 3.85, -0.8, 0.052, 7.64, 0.052, cap);
  for (let i = 1; i < 23; i++) box(left, i * 0.305, -0.8, 0.74, 0.039, 0.039, steel);

  // 手すり・梁・板金を同じジオメトリで描く。各部材の下側を暗くして、
  // 遠いカメラでシャドウマップの解像度が足りないときにも接合面の陰を残す。
  const geometry = new THREE.BoxGeometry();
  const { position, normal } = geometry.attributes;
  const shade = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  for (let i = 0; i < position.count; i++) {
    const value = normal.getY(i) < 0 ? 0.48 : position.getY(i) < 0 ? 0.56 : 1;
    shade.setXYZ(i, value, value, value);
  }
  geometry.setAttribute("color", shade);
  const material = new THREE.MeshStandardMaterial({ metalness: 0.26, roughness: 0.49, vertexColors: true });
  // 外装を縦に伝う雨だれと、濡れた金属の光沢。コースのミップ付きノイズを共用する。
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), { uWetness: uniforms.uWetness });
    shader.vertexShader =
      "varying vec3 vSteel;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvSteel = (instanceMatrix * vec4(position, 1.0)).xyz;"
      );
    shader.fragmentShader =
      "varying vec3 vSteel;\nuniform float uWetness;\n" +
      NOISE3D_GLSL +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
        vec4 streak = noise3(vSteel * vec3(0.24, 0.027, 0.24));
        diffuseColor.rgb *= 1.0 + (streak.r - 0.5) * 0.42 - 0.15 * uWetness;
      `
        )
        .replace(
          "#include <opaque_fragment>",
          `
        // Sky visibility falls off under the deck, even outside the
        // shadow camera. Retain the cooler, indirect light in the grilles.
        float overhang = 1.0 - smoothstep(${walkway - 0.12}, ${walkway + 0.05}, vSteel.y);
        float exposureToSky = smoothstep(-1.8, 0.83, vSteel.z);
        float drip = smoothstep(0.51, 0.72, streak.b * 0.61 + streak.g * 0.39);
        outgoingLight *= mix(vec3(1.0), mix(vec3(0.24,0.28,0.33), vec3(0.91,0.92,0.93), exposureToSky), overhang);
        outgoingLight *= 1.0 - 0.29 * drip - 0.48 * (1.0 - smoothstep(0.18, 0.78, vSteel.y));
        #include <opaque_fragment>
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
        roughnessFactor += (streak.g - 0.5) * 0.2 - uWetness * 0.17;
      `
        );
  };
  const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
  parts.forEach(({ transform, color }, i) => {
    mesh.setMatrixAt(i, transform);
    mesh.setColorAt(i, new THREE.Color(color));
  });
  mesh.receiveShadow = mesh.castShadow = true;
  return mesh;
}

/**
 * turf-vision.glb の構造物を作る。ノードが欠けていたら例外にして、呼び出し側で簡易な枠のままにする
 * @returns 原点（画面の中心の真下の地面）を基準にしたグループ。+Z が画面の向く側
 */
export const createVisionStructure = (gltf: GLTF, uniforms: CourseUniforms) => {
  const node = takeNode(gltf, "TurfVisionStructure");
  if (!node?.parts.length) throw new Error("turf-vision.glb: TurfVisionStructure not found");
  const disposables: Array<{ dispose: () => void }> = [];
  const materials = new Map<string, THREE.Material>();
  const material = (name: string) => {
    const cached = materials.get(name);
    if (cached) return cached;
    let created: THREE.Material;
    switch (name) {
      case "FrameDark":
        created = createRustyMetalMaterial({
          paint: "#26282c",
          rust: 0.08,
          scale: 1.2,
          roughness: 0.45,
          metalness: 0.4,
        });
        break;
      case "SteelGrey":
        created = createRustyMetalMaterial({
          paint: "#889296",
          rust: 0.18,
          scale: 1.4,
          roughness: 0.43,
          metalness: 0.46,
        });
        break;
      case "PanelBack":
        created = createRustyMetalMaterial({
          paint: "#bfc2c5",
          rust: 0.1,
          scale: 1.2,
          roughness: 0.55,
          metalness: 0.3,
        });
        break;
      case "Concrete":
        created = createConcreteMaterial(uniforms, { color: "#b9b4ab" });
        break;
      case "Lamp":
        // 航空障害灯。ブルームで少し光って見える明るさ
        created = new THREE.MeshStandardMaterial({ color: "#ff2a1a", emissive: "#ff1a10", emissiveIntensity: 2.5 });
        break;
      default:
        created = new THREE.MeshStandardMaterial({ color: "#808080", roughness: 0.6 });
    }
    materials.set(name, created);
    disposables.push(created);
    return created;
  };

  const group = new THREE.Group();
  for (const part of node.parts) {
    fitHousing(part.geometry, part.materialName === "SteelGrey");
    const mesh = new THREE.Mesh(part.geometry, material(part.materialName));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(part.geometry);
  }
  const hardware = serviceHardware(uniforms);
  group.add(hardware);
  disposables.push(hardware, hardware.material, hardware.geometry);
  return { group, dispose: () => disposables.forEach(d => d.dispose()) };
};
