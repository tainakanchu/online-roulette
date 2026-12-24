import * as THREE from "three";
import { addDetail } from "./newsMaterials";
import { getNoise3D } from "./noise3d";
import { boundaryHouses } from "./courseBoundary";
import { createCourseHousing } from "./courseHousing";
import { PADDOCK_AREA } from "./nakayamaLayout";
import { distantBlocks, residentialBlocks } from "./residentialBlocks";
import { residentialFacade } from "./residentialFacade";
import district from "./nakayama.json";
import type { NakayamaTextures } from "./nakayamaTextures";
import { cullByFootprint, cullStretches } from "./viewCulling";

// 建物ごとに縦横比が違うため、面の寸法から窓の間隔と階数を求める。
const wallUV = `
  float bays = max(1., round((abs(normal.z) > .5 ? dims.x : dims.z) / 3.25));
  float shift = step(.5, fract(instanceMatrix[3].x * .31));
  vMapUv = uv * vec2(bays, max(1., round(dims.y / 3.))) * .5 + vec2(.5 * shift, 0.);
  if (abs(normal.y) > .5) vMapUv = vec2(.01);
`;
const roofUV = `
  vMapUv = vec2(position.x * dims.x, -abs(position.z) * length(vec2(dims.z, 2. * dims.y))) / 4.;
  if (abs(normal.x) > .9) vMapUv = vec2(.17, .4);
`;
const groundUV = "vMapUv = (instanceMatrix * vec4(position, 1.)).xz / 6.;";

function instanceMaterial(map: THREE.Texture, uv: string, gain = 1, roughness = 0.84) {
  const material = new THREE.MeshStandardMaterial({ map, roughness });
  material.color.setScalar(gain);
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <uv_vertex>",
      `
      #include <uv_vertex>
      vec3 dims = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      ${uv}
    `
    );
  };
  material.customProgramCacheKey = () => uv;
  return material;
}

// 写真上の大きな駐車場から、道路と建物にかからない区画を抽出した。中心 X/Z、幅、奥行き、回転角。
const parking = [
  [235, -324, 59, 49, 0.14],
  [245, -431, 42, 74, 0.15],
  [412, -295, 49, 79, 0.08],
  [-404, -139, 118, 40, -0.03],
  [-312, -140, 30, 28, -0.03],
  [-397, -1, 51, 54, -0.09],
];

export function createNeighborhood(textures: NakayamaTextures) {
  const group = new THREE.Group();
  // Keep the high-detail homes at the course and third turn. In the
  // distance use the surveyed streets instead of a second, random grid.
  // The main board frames a narrow strip of skyline across the backstretch.
  const plots = distantBlocks().filter(p => p.street || (p.z > 570 && p.x > 190 && p.x < 400));
  const reserved = [...boundaryHouses(), ...plots];
  const { material, map } = residentialFacade();
  const blocks = residentialBlocks(material, plots);
  const housing = createCourseHousing();
  group.add(blocks.walls, blocks.roofs, blocks.penthouses, housing.mesh);

  // The paddock slab and paths are full size. Check the oriented bounds
  // of mapped buildings and road segments before placing their geometry.
  function occupied(x: number, z: number, width: number, depth: number, yaw: number) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const w = width / 2,
      d = depth / 2;
    const pad = PADDOCK_AREA;
    if (
      Math.abs(x - pad.x) < pad.halfX + Math.abs(c * w) + Math.abs(s * d) &&
      Math.abs(z - pad.z) < pad.halfZ + Math.abs(s * w) + Math.abs(c * d)
    )
      return true;
    return reserved.some(p => {
      const dx = p.x - x,
        dz = p.z - z;
      const a = Math.max(0, Math.abs(c * dx - s * dz) - w);
      const b = Math.max(0, Math.abs(s * dx + c * dz) - d);
      return a * a + b * b < p.radius * p.radius;
    });
  }
  const house = instanceMaterial(textures.house, wallUV, 1.25);
  const apartment = instanceMaterial(textures.balcony, wallUV, 1.35);
  const tile = instanceMaterial(textures.tile, roofUV, 7.5, 0.56);
  const metal = instanceMaterial(textures.metal, roofUV, 1.65, 0.46);
  const asphalt = instanceMaterial(textures.asphalt, groundUV);
  const paving = instanceMaterial(textures.paving, groundUV);
  const concrete = instanceMaterial(textures.concrete, groundUV, 1.4);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const roofMaterial = addDetail(new THREE.MeshStandardMaterial({ roughness: 0.87 }), {
    texture: getNoise3D(),
    period: 8,
    space: "world",
    color: "diffuseColor.rgb *= 0.68 + 0.58 * detail.r + 0.10 * detail.g;",
    roughness: "roughnessFactor -= 0.14 * detail.r;",
  });
  const gable = new THREE.Shape();
  gable.moveTo(-0.5, 0);
  gable.lineTo(0.5, 0);
  gable.lineTo(0, 1);
  gable.closePath();
  const roofShape = new THREE.ExtrudeGeometry(gable, { depth: 1, bevelEnabled: false });
  roofShape.translate(0, 0, -0.5);
  // 地図の長辺がローカル X。切妻の棟も同じ向きに通す。
  roofShape.rotateY(Math.PI / 2);
  const resources: { dispose(): void }[] = [
    blocks,
    housing,
    material,
    map,
    box,
    roofShape,
    house,
    apartment,
    tile,
    metal,
    asphalt,
    paving,
    concrete,
    roofMaterial,
  ];
  const pose = new THREE.Object3D(),
    color = new THREE.Color();
  function batch(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number, cast = true) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0;
    mesh.receiveShadow = true;
    mesh.castShadow = cast;
    group.add(mesh);
    resources.push(mesh);
    return (
      x: number,
      y: number,
      z: number,
      width: number,
      height: number,
      depth: number,
      yaw: number,
      paint: string
    ) => {
      pose.position.set(x, y, z);
      pose.scale.set(width, height, depth);
      pose.rotation.y = yaw;
      pose.updateMatrix();
      mesh.setMatrixAt(mesh.count, pose.matrix);
      mesh.setColorAt(mesh.count++, color.set(paint));
    };
  }

  const count = district.buildings.length;
  const home = batch(box, house, count),
    flats = batch(box, apartment, count);
  const tileRoof = batch(roofShape, tile, count);
  const metalRoof = batch(roofShape, metal, count);
  const trim = batch(box, roofMaterial, count * 2);
  const lot = batch(box, concrete, count, false);
  const tiles = ["#465260", "#535454", "#757573", "#694c41", "#727e88", "#444747", "#455c65"];
  const walls = ["#f5ebd8", "#e7e8e6", "#c8b8a6", "#fbfbf5", "#b4b7b9", "#b49984"];
  for (const [x, z, width, depth, degrees, code] of district.buildings) {
    const yaw = THREE.MathUtils.degToRad(degrees);
    if (occupied(x, z, width + 1, depth + 1, yaw)) continue;
    const key = Math.abs(Math.round(x * 197 + z * 349));
    const canopy = code === 3111 || code === 3112;
    const multi = code === 3102;
    const stable = z < -260 && z > -430 && x > -190 && x < 92 && width > 23 && depth < 12;
    const floors = multi ? 3 + (key % 4) : stable || width * depth < 45 || canopy ? 1 : 2;
    const height = canopy ? 4 : floors * 3;
    // 路地との境に土間を少し残す。道路面より低く、隣の敷地と重なっても同色にする。
    lot(x, -0.05, z, width + 3.6, 0.1, depth + 2.8, yaw, "#a29f92");
    const wall = multi ? flats : home;
    wall(x, height / 2 - 0.1, z, width, height + 0.2, depth, yaw, stable ? "#e4dfd0" : walls[key % walls.length]);
    const pitched = !multi && !canopy && depth < 17;
    if (pitched) {
      const gableRoof = stable || width > 23 ? metalRoof : tileRoof;
      gableRoof(
        x,
        height,
        z,
        width + 0.7,
        Math.min(depth * 0.25, 3),
        depth + 0.8,
        yaw,
        stable ? "#898982" : tiles[key % tiles.length]
      );
      trim(x, height, z, width + 0.75, 0.22, depth + 0.84, yaw, "#474a47");
      continue;
    }
    trim(x, height, z, width + 0.45, 0.42, depth + 0.55, yaw, "#a6aaa7");
    if (multi) {
      const shift = width * 0.24;
      trim(
        x + Math.cos(yaw) * shift,
        height + 1.1,
        z - Math.sin(yaw) * shift,
        width * 0.24,
        2.2,
        depth * 0.38,
        yaw,
        "#bfbcb5"
      );
    }
  }

  const segments = district.roads.reduce((sum, road) => sum + (road.length - 3) / 2, 0);
  const road = batch(box, asphalt, segments + parking.length, false);
  const sidewalk = batch(box, paving, segments * 2, false);
  const spaces = parking.reduce((sum, [, , w, d]) => sum + Math.ceil(w / 3) * Math.ceil(d / 14), 0);
  const park = batch(box, roofMaterial, spaces * 4, false);
  for (const [x, z, w, d, angle] of parking) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    road(x, -0.04, z, w, 0.15, d, angle, "#ffffff");
    for (let u = -w / 2 + 1; u < w / 2 - 2; u += 3) {
      for (let v = -d / 2 + 5; v < d / 2 - 2; v += 14) {
        const px = x + c * u + s * v,
          pz = z - s * u + c * v;
        park(px, 0.05, pz, 0.13, 0.025, 5, angle, "#e1e2da");
        const occupied = Math.sin(u * 53 + v) > 0.33;
        if (!occupied) continue;
        const paint = tiles[Math.abs(Math.round(px)) % tiles.length];
        const body = Math.cos(pz) > 0 ? paint : "#e1e2da";
        const cx = px + c * 1.5,
          cz = pz - s * 1.5;
        park(cx, 0.51, cz, 1.78, 0.86, 4.3, angle, body);
        park(cx, 1.14, cz, 1.68, 0.64, 2.8, angle, "#304242");
        park(cx, 1.5, cz, 1.65, 0.1, 2.45, angle, body);
      }
    }
  }

  const street = batch(box, roofMaterial, segments, false);
  for (const [width, ...points] of district.roads) {
    for (let i = 2; i < points.length; i += 2) {
      const dx = points[i] - points[i - 2],
        dz = points[i + 1] - points[i - 1];
      const x = points[i] - dx / 2,
        z = points[i + 1] - dz / 2;
      const len = Math.hypot(dx, dz),
        angle = Math.atan2(-dz, dx);
      if (occupied(x, z, len + 1, width, angle)) continue;
      road(x, -0.08, z, len + 1, 0.2, width, angle, "#ffffff");
      const mainRoad = width >= 10;
      if (!mainRoad) continue;
      street(x, 0.03, z, len, 0.015, 0.15, angle, "#d9994a");
      for (const side of [-1, 1]) {
        const offset = side * (width / 2 - 0.85);
        sidewalk(
          x + Math.sin(angle) * offset,
          0.072,
          z + Math.cos(angle) * offset,
          len + 0.5,
          0.14,
          1.7,
          angle,
          "#ffffff"
        );
      }
    }
  }
  for (const mesh of group.children as THREE.Mesh[]) {
    // The surveyed streets are stored in no particular order. Their houses only
    // need to be left out when a view shows none of them, in particular the light.
    if (mesh === housing.mesh) cullStretches(mesh);
    else cullByFootprint(mesh);
  }
  return { group, dispose: () => resources.forEach(resource => resource.dispose()) };
}
