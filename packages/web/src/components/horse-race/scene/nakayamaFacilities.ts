import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PADDOCK, STANDS } from "./nakayamaLayout";

import type { NakayamaTextures } from "./nakayamaTextures";

type Point = [x: number, z: number];

// 地理院の建築物外周に合わせた本館の背面。パドックを囲む部分は実際に歩ける観覧段の外で止める。
const hall: Point[] = [
  [5, -72], [320, -72], [320, -88], [283, -103], [263, -123], [243, -94],
  [162, -95], [146, -110], [140, -137], [5, -102],
];
const plaza: Point[] = [
  [166, 129], [183, 117], [218, 111], [243, 113], [270, 121], [301, 143],
  [323, 171], [334, 198], [334, 237], [291, 230], [291, 210], [284, 191],
  [296, 184], [277, 159], [257, 146], [234, 140], [199, 143], [179, 153],
];
const gate: Point[] = [[141, -213], [151, -170], [65, -151], [14, -143], [5, -183]];

export function createNakayamaFacilities(textures: NakayamaTextures) {
  const group = new THREE.Group();
  const parts = new Map<THREE.Texture | null, THREE.BufferGeometry[]>();
  const white = "#e1e2da", steel = "#667676", mint = "#94b1a5", dark = "#304242";
  const { concrete, glass, paving, metal, asphalt } = textures;
  type Finish = string | THREE.Texture;

  // 区画ごとの継ぎ目が目立たないよう、壁・屋根ごとにワールド座標で投影する。
  function piece(geometry: THREE.BufferGeometry, finish: Finish, curved = false) {
    const map = typeof finish === "string" ? null : finish;
    const rgb = new THREE.Color(typeof finish === "string" ? finish : "#ffffff");
    const { position, normal, uv } = geometry.attributes;
    const colors = new THREE.Float32BufferAttribute(new Float32Array(position.count * 3), 3);
    for (let i = 0; i < position.count; i++) {
      colors.setXYZ(i, rgb.r, rgb.g, rgb.b);
      if (!map) continue;
      const x = position.getX(i), z = position.getZ(i);
      const horizontal = Math.abs(normal.getY(i)) > 0.5;
      const u = curved ? uv.getX(i) * 9 : (x * normal.getZ(i) - z * normal.getX(i)) / 8;
      if (horizontal) uv.setXY(i, x / 7, -z / 7);
      else uv.setXY(i, u, (position.getY(i) - 0.55) / 4.2);
    }
    geometry.setAttribute("color", colors);
    const batch = parts.get(map) ?? [];
    batch.push(geometry);
    parts.set(map, batch);
  }
  function slab(points: Point[], bottom: number, height: number, color: Finish) {
    const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
    const volume = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
    piece(volume.rotateX(-Math.PI / 2).translate(0, bottom, 0), color);
  }
  const cube = new THREE.BoxGeometry();
  const unit = cube.toNonIndexed();
  cube.dispose();
  function box(x: number, y: number, z: number, w: number, h: number, d: number, color: Finish, yaw = 0) {
    piece(unit.clone().scale(w, h, d).rotateY(yaw).translate(x, y, z), color);
  }
  function beam(a: Point, b: Point, y: number, h: number, d: number, color: Finish) {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    box(a[0] + dx / 2, y, a[1] + dz / 2, Math.hypot(dx, dz) + 0.08, h, d, color, Math.atan2(-dz, dx));
  }
  function colonnade(path: Point[], y: number, height: number, spacing: number, width: number) {
    path.forEach(([x, z], i) => {
      const [u, v] = path[(i + 1) % path.length];
      const n = Math.ceil(Math.hypot(x - u, z - v) / spacing);
      for (let j = 0; j < n; j++) {
        box(x + (u - x) * j / n, y + height / 2, z + (v - z) * j / n, width, height, width, white);
      }
    });
  }

  // 本館とイベントホール。観客席側のモデルとつなぎ、南端の円筒形階段室と屋上の採光窓を残す。
  slab(hall, -0.15, 16.9, glass);
  colonnade(hall, 0, 16.8, 4.3, 0.48);
  for (const y of [0, 4.1, 8.3, 12.5, 16.7]) {
    slab(hall, y, 0.72, y > 16 ? metal : white);
    hall.forEach((p, i) => beam(p, hall[(i + 1) % hall.length], y + 0.41, 0.64, 1.2, white));
  }
  for (let x = STANDS.start + 12; x < STANDS.end - 6; x += 14) {
    box(x, 25.7, -65, 11.7, 0.45, 10, steel);
    box(x, 26.0, -65, 11.4, 0.32, 8.8, "#647784");
    for (let k = -4; k <= 4; k += 2) box(x + k, 26.2, -65, 0.11, 0.12, 9.1, white);
    box(x, 18.2, -83, 8.0, 1.6, 3.0, concrete);
    box(x, 18.3, -84.55, 7.3, 0.94, 0.08, steel);
  }
  for (const y of [0, 4.2, 8.4, 12.6, 16.8]) {
    piece(new THREE.CylinderGeometry(12, 12, 4.2, 32).toNonIndexed().translate(8, y + 2.1, -96), glass, true);
    piece(new THREE.CylinderGeometry(12.5, 12.5, 1.2, 32).toNonIndexed().translate(8, y + 3.9, -96), white);
  }

  // 本館南寄りの外階段と吹き抜け。パドックの掲示板の脇からも見える。
  for (const x of [149, 154]) {
    for (const z of [-122, -116]) box(x, 8.4, z, 0.52, 16.8, 0.52, white);
  }
  for (const y of [0, 4.1, 8.3, 12.5, 16.7]) {
    box(151.5, y, -119, 5.7, 0.34, 6.4, white);
    const belowRoof = y < 16;
    if (belowRoof) {
      for (let i = 0; i < 20; i++) box(149 + i * 0.25, y + i * 0.21, -119, 0.29, 0.18, 3.2, steel);
    }
  }
  beam([151, -145], [180, -151], 1.04, 2.2, 1.3, "#425932");
  beam([197, -153], [240, -160], 1.04, 2.2, 1.3, "#435e38");

  // 門の真裏で県道が横切るので、装鞍所からの馬道の奥は覆いで見切る。
  const entryX = PADDOCK.x - 22 * PADDOCK.scale, entryZ = PADDOCK.z - 45 * PADDOCK.scale;
  box(entryX, 0, entryZ - 2, 5, 0.09, 4, paving);
  box(entryX, 1.95, entryZ - 4, 5, 4, 0.25, "#202b28");
  box(entryX, 4.02, entryZ - 2, 5.5, 0.31, 4.3, dark);
  for (const side of [-1, 1]) {
    box(entryX + side * 2.35, 1.95, entryZ - 2, 0.32, 4, 4, "#626c62");
    box(entryX + side * 4.3, 1.11, entryZ - 0.74, 4, 2.25, 1.4, "#405735");
  }

  // 正門から検量室へ向かう広場とグランプリロード。手前に地下馬道の出口を残す。
  slab([[253, -95], [252, -168], [334, -186], [388, -94], [367, -39], [317, -35]], -0.2, 0.24, paving);
  beam([254, -124], [337, -111], 0.06, 0.03, 7, "#ad785b");
  beam([337, -111], [354, -32], 0.06, 0.03, 7, "#ad785b");
  box(391, 4.1, -48, 44, 8.6, 34, glass, -0.26);
  box(391, 8.5, -48, 47, 0.55, 36, "#788782", -0.26);
  box(391, 9.7, -48, 28, 2.1, 14, steel, -0.26);
  beam([284, -163], [249, -117], 5.3, 0.55, 6, white);

  // 県道の向かいの中央門。柱間からけやき公苑とバス乗り場が見える大屋根。
  slab(gate, -0.18, 0.25, paving);
  slab(gate, 8.3, 0.65, metal);
  colonnade(gate, 0, 8.3, 11, 0.65);
  for (let i = 0; i <= 14; i++) {
    const x = 11 + i * 9.5, z = -164 - x * 0.22;
    box(x, 9.06, z, 0.38, 0.28, 40, "#c3cecb", 0.217);
    box(x, 7.9, z, 0.6, 0.86, 40, steel, 0.217);
    box(x + 4, 3, z, 5.5, 6, 5, glass, 0.217);
  }
  for (const z of [-144, -178]) {
    beam([-61, z + 14], [9, z - 2], 4.1, 0.48, 4.4, white);
    for (let x = -58; x <= 7; x += 8) box(x, 2.05, z - x * 0.22, 0.3, 4.1, 0.3, steel);
  }
  // バスターミナルと厩舎地区の作業路。県道は北へ進むにつれ直線から離れる。
  slab([[-69, -134], [11, -151], [5, -183], [-78, -167]], -0.16, 0.19, asphalt);
  for (let x = -52; x < 0; x += 14) {
    box(x, 1.36, -149 - x * 0.22, 10.4, 2.7, 2.5, "#d8dacc", 0.217);
    box(x, 1.94, -149 - x * 0.22, 10.46, 0.98, 2.58, "#304655", 0.217);
    box(x, 0.8, -149 - x * 0.22, 10.48, 0.22, 2.6, "#477365", 0.217);
  }
  slab([[-191, -431], [-124, -437], [-68, -412], [92, -374], [101, -327],
    [-74, -280], [-176, -263]], -0.16, 0.18, "#a7a08d");
  // 厩舎の並びと平行に走る引き運動用の小馬場。長軸は県道沿いの建物と揃える。
  for (const [radius, height, color] of [[14, 0.06, "#a46953"], [10, 0.1, "#49624a"]] as const) {
    piece(new THREE.CylinderGeometry(radius, radius, 0.14, 36).toNonIndexed()
      .scale(2.05, 1, 1).rotateY(0.225).translate(23, height, -265), color);
  }
  beam([83, -246], [233, -279], 0.04, 0.07, 4, "#9e806d");
  beam([160, -175], [145, -242], 0.04, 0.07, 4, paving);
  beam([186, -186], [172, -249], 0.04, 0.07, 3.5, paving);
  beam([237, -197], [224, -259], 0.04, 0.07, 3.5, paving);

  // 馬場内投票所の白い弧状屋根と隣接する低層棟。内側は広場に開いた回廊。
  slab([[154, 131], [178, 103], [232, 100], [329, 126], [347, 174], [342, 240],
    [289, 241], [272, 178], [224, 161], [185, 175]], -0.15, 0.24, "#aba79c");
  slab([[193, 163], [267, 163], [286, 219], [267, 237], [184, 234]], -0.14, 0.25, "#a29a73");
  const path: Point[] = [[150, 85], [169, 161], [149, 237], [34, 246], [-64, 241], [-96, 217],
    [-113, 161], [-95, 118], [-55, 94], [94, 95], [150, 85]];
  for (let i = 1; i < path.length; i++) {
    beam(path[i - 1], path[i], 0.05, 0.08, 6, asphalt);
  }
  for (const z of [163, 175, 187]) beam([188, z], [213, z + 26], 0.13, 0.06, 2, paving);
  slab(plaza, -0.15, 5.8, glass);
  colonnade(plaza, 0, 6.7, 5, 0.48);
  slab(plaza, 6.6, 0.7, metal);
  plaza.forEach((p, i) => beam(p, plaza[(i + 1) % plaza.length], 6.9, 1.05, 1.6, white));
  const rib = (p: Point): Point => [224 + (p[0] - 224) * 0.79, 224 + (p[1] - 224) * 0.79];
  for (let i = 0; i < 9; i++) {
    const a = plaza[i], b = plaza[i + 1];
    beam(a, b, 0.75, 1.45, 1.15, concrete);
    beam(a, b, 4.25, 0.4, 1.3, mint);
    beam(a, b, 5.6, 0.4, 2.7, steel);
    beam(a, rib(a), 7.35, 0.18, 0.28, concrete);
  }
  const northWing: Point[] = [[249, 88], [327, 135], [326, 150], [240, 101]];
  slab(northWing, -0.2, 5.4, concrete);
  slab(northWing, 5.2, 0.58, metal);
  beam([246, 96], [319, 140], 5.9, 0.9, 2.2, steel);
  for (let x = 248; x < 323; x += 5) box(x, 2.4, 89 + (x - 249) * 0.6, 2.8, 3.4, 2.5, dark, -0.54);
  // うまキッズひろば側に見える小さな周回路と膜屋根。
  for (const [radius, height, color] of [[12, 0.1, "#404749"], [8.5, 0.14, "#849257"]] as const) {
    piece(new THREE.CylinderGeometry(radius, radius, 0.15, 40).toNonIndexed()
      .scale(2.15, 1, 1).translate(251, height, 233), color);
  }
  for (const x of [210, 219, 228]) {
    box(x, 2, 209, 0.42, 4, 0.42, steel);
    piece(new THREE.CylinderGeometry(0.3, 5.8, 2.4, 14).toNonIndexed().translate(x, 4.8, 209), white);
  }
  slab([[68, 157], [117, 180], [130, 241], [27, 250], [5, 205]], -0.18, 0.26, paving);
  box(45, 2.85, 206, 44, 6, 36, glass, 0.04);
  box(45, 5.95, 206, 46, 0.5, 38, mint, 0.04);
  for (const z of [147, 155, 163]) box(28, 2.1, z, 26, 4.4, 6.6, "#c6c8bc", -0.1);

  unit.dispose();
  const resources: { dispose(): void }[] = [];
  for (const [map, batch] of parts) {
    const geometry = mergeGeometries(batch);
    batch.forEach(part => part.dispose());
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true, map, roughness: map === glass ? 0.28 : map === metal ? 0.46 : 0.82,
      metalness: map === metal ? 0.22 : 0,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    resources.push(geometry, material);
  }
  return { group, dispose: () => resources.forEach(resource => resource.dispose()) };
}
