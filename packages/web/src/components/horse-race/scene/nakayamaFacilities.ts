import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { STANDS } from "./nakayamaLayout";

import type { NakayamaTextures } from "./nakayamaTextures";
import { cullByFootprint } from "./viewCulling";

type Point = [x: number, z: number];

// 地理院の建築物外周に合わせた本館の背面。パドックを囲む部分は実際に歩ける観覧段の外で止める。
const hall: Point[] = [
  [5, -66],
  [320, -66],
  [320, -88],
  [283, -103],
  [273, -94],
  [103, -94],
  [91, -113],
  [5, -102],
];
const gate: Point[] = [
  [92, -203],
  [102, -160],
  [65, -151],
  [14, -143],
  [5, -183],
];

export function createNakayamaFacilities(textures: NakayamaTextures) {
  const group = new THREE.Group();
  const parts = new Map<THREE.Texture | null, THREE.BufferGeometry[]>();
  const white = "#e1e2da",
    steel = "#667676";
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
      const x = position.getX(i),
        z = position.getZ(i);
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
    const dx = b[0] - a[0],
      dz = b[1] - a[1];
    box(a[0] + dx / 2, y, a[1] + dz / 2, Math.hypot(dx, dz) + 0.08, h, d, color, Math.atan2(-dz, dx));
  }
  function colonnade(path: Point[], y: number, height: number, spacing: number, width: number) {
    path.forEach(([x, z], i) => {
      const [u, v] = path[(i + 1) % path.length];
      const n = Math.ceil(Math.hypot(x - u, z - v) / spacing);
      for (let j = 0; j < n; j++) {
        box(x + ((u - x) * j) / n, y + height / 2, z + ((v - z) * j) / n, width, height, width, white);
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
  // The trackside gallery is hidden in the paddock. Anchor the skylights
  // on the event hall's own roof so they remain supported in both views.
  const roof = 16.7 + 0.72;
  for (let x = STANDS.start + 12; x < STANDS.end - 6; x += 14) {
    box(x, roof + 0.2, -74, 11.7, 0.45, 10, steel);
    box(x, roof + 0.55, -74, 11.4, 0.32, 8.8, "#647784");
    for (let k = -4; k <= 4; k += 2) box(x + k, roof + 0.75, -74, 0.11, 0.12, 9.1, white);
    box(x, 18.2, -83, 8.0, 1.6, 3.0, concrete);
    box(x, 18.3, -84.55, 7.3, 0.94, 0.08, steel);
  }
  for (const y of [0, 4.2, 8.4, 12.6, 16.8]) {
    piece(new THREE.CylinderGeometry(12, 12, 4.2, 32).toNonIndexed().translate(8, y + 2.1, -96), glass, true);
    piece(new THREE.CylinderGeometry(12.5, 12.5, 1.2, 32).toNonIndexed().translate(8, y + 3.9, -96), white);
  }

  // 正門から検量室へ向かう広場とグランプリロード。手前に地下馬道の出口を残す。
  slab(
    [
      [269, -95],
      [269, -168],
      [334, -186],
      [388, -94],
      [367, -39],
      [317, -35],
    ],
    -0.2,
    0.24,
    paving
  );
  beam([269, -124], [337, -111], 0.06, 0.03, 7, "#ad785b");
  beam([337, -111], [354, -32], 0.06, 0.03, 7, "#ad785b");
  box(391, 4.1, -48, 44, 8.6, 34, glass, -0.26);
  box(391, 8.5, -48, 47, 0.55, 36, "#788782", -0.26);
  box(391, 9.7, -48, 28, 2.1, 14, steel, -0.26);

  // 県道の向かいの中央門。柱間からけやき公苑とバス乗り場が見える大屋根。
  slab(gate, -0.18, 0.25, paving);
  slab(gate, 8.3, 0.65, metal);
  colonnade(gate, 0, 8.3, 11, 0.65);
  for (let i = 0; i <= 9; i++) {
    const x = 11 + i * 9.5,
      z = -164 - x * 0.22;
    box(x, 9.06, z, 0.38, 0.28, 40, "#c3cecb", 0.217);
    box(x, 7.9, z, 0.6, 0.86, 40, steel, 0.217);
    box(x + 4, 3, z, 5.5, 6, 5, glass, 0.217);
  }
  for (const z of [-144, -178]) {
    beam([-61, z + 14], [9, z - 2], 4.1, 0.48, 4.4, white);
    for (let x = -58; x <= 7; x += 8) box(x, 2.05, z - x * 0.22, 0.3, 4.1, 0.3, steel);
  }
  // バスターミナルと厩舎地区の作業路。県道は北へ進むにつれ直線から離れる。
  slab(
    [
      [-69, -134],
      [11, -151],
      [5, -183],
      [-78, -167],
    ],
    -0.16,
    0.19,
    asphalt
  );
  for (let x = -52; x < 0; x += 14) {
    box(x, 1.36, -149 - x * 0.22, 10.4, 2.7, 2.5, "#d8dacc", 0.217);
    box(x, 1.94, -149 - x * 0.22, 10.46, 0.98, 2.58, "#304655", 0.217);
    box(x, 0.8, -149 - x * 0.22, 10.48, 0.22, 2.6, "#477365", 0.217);
  }
  slab(
    [
      [-191, -431],
      [-124, -437],
      [-68, -412],
      [92, -374],
      [101, -327],
      [-74, -280],
      [-176, -263],
    ],
    -0.16,
    0.18,
    "#a7a08d"
  );
  // 厩舎の並びと平行に走る引き運動用の小馬場。長軸は県道沿いの建物と揃える。
  for (const [radius, height, color] of [
    [14, 0.06, "#a46953"],
    [10, 0.1, "#49624a"],
  ] as const) {
    piece(
      new THREE.CylinderGeometry(radius, radius, 0.14, 36)
        .toNonIndexed()
        .scale(2.05, 1, 1)
        .rotateY(0.225)
        .translate(23, height, -265),
      color
    );
  }
  beam([83, -246], [233, -279], 0.04, 0.07, 4, "#9e806d");
  // The detailed paddock and the infield pavilion have their own paths,
  // foundations and colonnades. Stop the access roads at the rear gate.
  beam([160, -201], [145, -242], 0.04, 0.07, 4, paving);
  beam([186, -201], [172, -249], 0.04, 0.07, 3.5, paving);
  beam([237, -201], [224, -259], 0.04, 0.07, 3.5, paving);

  // うまキッズひろば側に見える小さな周回路と膜屋根。
  for (const [radius, height, color] of [
    [12, 0.1, "#404749"],
    [8.5, 0.14, "#849257"],
  ] as const) {
    piece(
      new THREE.CylinderGeometry(radius, radius, 0.15, 40).toNonIndexed().scale(2.15, 1, 1).translate(251, height, 233),
      color
    );
  }
  for (const x of [210, 219, 228]) {
    box(x, 2, 209, 0.42, 4, 0.42, steel);
    piece(new THREE.CylinderGeometry(0.3, 5.8, 2.4, 14).toNonIndexed().translate(x, 4.8, 209), white);
  }

  unit.dispose();
  const resources: { dispose(): void }[] = [];
  for (const [map, batch] of parts) {
    const geometry = mergeGeometries(batch);
    batch.forEach(part => part.dispose());
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map,
      roughness: map === glass ? 0.28 : map === metal ? 0.46 : 0.82,
      metalness: map === metal ? 0.22 : 0,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    cullByFootprint(mesh);
    group.add(mesh);
    resources.push(geometry, material);
  }
  return { group, dispose: () => resources.forEach(resource => resource.dispose()) };
}
