import { createCrowdMaterial, createSpectatorGeometry, type LitCrowd } from "./stands";
import { paddockLooks } from "./paddockLooks";
import * as THREE from "three";
import { createSceneryShade } from "./sceneryShade";
import type { StadiumShape } from "../../../utils/paddock";
import { addTerraceSpectators, coats } from "./paddockSpectators";
import { cullPatches } from "./instanceCulling";
import { NOISE_GLSL } from "./surfaceCommon";

// Four existing 2 m deep concrete steps, with radial access aisles and a
// return rail on the exposed end. Keep the horse entrance clear on the bend.
function terrace(shape: StadiumShape, viewers: PaddockViewer[], random: () => number) {
  const h = shape.straightHalf,
    start = shape.radius + 6;
  const apex = start + 8,
    aisles = [-h * 0.49, h * 0.19, h * 0.76];
  const radial = [Math.PI * 0.245, Math.PI * 0.76];
  // The concrete terminates at z = ±3.55 on either side of the exit.
  const gate = (r: number) => Math.acos(3.67 / r);
  const pipes: THREE.Matrix4[] = [];
  const pose = new THREE.Object3D(),
    up = new THREE.Vector3(0, 1, 0),
    delta = new THREE.Vector3();
  function pipe(a: THREE.Vector3, b: THREE.Vector3, radius = 0.034) {
    delta.subVectors(b, a);
    pose.position.lerpVectors(a, b, 0.5);
    pose.scale.set(radius, delta.length() + 0.025, radius);
    pose.quaternion.setFromUnitVectors(up, delta.normalize());
    pose.updateMatrix();
    pipes.push(pose.matrix.clone());
  }
  const point = (at: number, r: number, y: number) => {
    if (at <= 0) return new THREE.Vector3(-h - at, y, -r);
    return new THREE.Vector3(-h - Math.sin(at) * r, y, -Math.cos(at) * r);
  };
  for (let step = 0; step < 4; step++) {
    const rise = 0.45 * (step + 1);
    for (let line = 0; line < 2; line++) {
      const radius = start + step * 2 + (line ? 1.52 : 0.64);
      for (let station = -2 * h + 0.6; station < Math.PI * radius - 0.57; station += 0.62 + random() * 0.22) {
        const at = station < 0 ? station : station / radius;
        const p = point(at, radius + (random() - 0.5) * 0.34, rise);
        if (
          Math.abs(p.z) < 4.25 ||
          aisles.some(x => Math.abs(p.x - x) < 0.83) ||
          radial.some(a => Math.abs(at - a) * radius < 0.81)
        )
          continue;
        // Groups have a little room between them. The second row steps into
        // those gaps, leaving sight lines to the ring and space for cameras.
        const cluster = Math.sin(station * 1.24 + step * 1.83) * Math.cos(station * 0.33);
        const gap = line ? 0.44 + 0.28 * cluster : 0.115 - 0.14 * cluster;
        const opening = random();
        // On the west bend the camera sees all eight rows between the
        // rails. Leave room to pass behind the groups in the front row.
        const bend = THREE.MathUtils.smoothstep(at, 0.21, 0.59);
        if (opening < gap + (line ? 0.25 : 0.11) * bend) continue;
        const light = (line ? 0.66 : 1.0) * (1 - 0.085 * step);
        viewers.push([p.x, rise, p.z, Math.PI / 2 + Math.max(at, 0), light, line]);
      }
    }
  }
  // Curved stainless handrails, with the same breaks as the underlying step mesh.
  for (const [radius, base] of [
    [start + 0.07, 0.45],
    [apex - 0.07, 1.8],
  ]) {
    for (const [from, to] of [
      [-2 * h, gate(radius) * radius],
      [(Math.PI - gate(radius)) * radius, Math.PI * radius],
    ]) {
      const count = Math.ceil((to - from) / 1.8);
      const at = (i: number) => {
        const station = THREE.MathUtils.lerp(from, to, i / count);
        return station <= 0 ? station : station / radius;
      };
      for (let i = 0; i <= count; i++) {
        const a = at(i);
        pipe(point(a, radius, base), point(a, radius, base + 1.06), 0.028);
        if (i === count) break;
        for (const height of [0.48, 1.06])
          pipe(point(a, radius, base + height), point(at(i + 1), radius, base + height));
      }
    }
  }
  // Meet both horizontal rails at the edges of the treads. The ends of the
  // west arc used to expose a bare drop and a handrail with no final post.
  const returns = [
    ...aisles.map(x => () => -h - x),
    () => -2 * h,
    ...radial.map(a => () => a),
    gate,
    (r: number) => Math.PI - gate(r),
    () => Math.PI,
  ];
  for (const angle of returns) {
    const pt = (d: number, y: number) => point(angle(start + d), start + d, y);
    const level = (d: number) => 0.45 + (1.35 * (d - 0.07)) / 7.86;
    for (let row = 0; row < 4; row++) {
      const d = 1 + row * 2;
      pipe(pt(d, 0.45 * (row + 1)), pt(d, level(d) + 1.06), 0.028);
    }
    for (const height of [0.48, 1.06]) pipe(pt(0.07, 0.45 + height), pt(7.93, 1.8 + height));
  }
  const metal = new THREE.MeshStandardMaterial({ color: "#a4adad", roughness: 0.32, metalness: 0.51 });
  const rails = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 7, 1, true), metal, pipes.length);
  pipes.forEach((matrix, i) => rails.setMatrixAt(i, matrix));
  rails.receiveShadow = true;
  return rails;
}

// The viewing decks follow the back straight of the parade ring, curve round
// the west end and terminate at the open plaza facing the paddock board.
export function createPaddockGallery(random: () => number, shape: StadiumShape) {
  const group = new THREE.Group();
  const concrete = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.84 });
  const glass = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.19,
    metalness: 0.12,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  // The recessed panes reflect the long balcony opposite them. Offset the
  // reflected floor bands and the lights behind the glass as the camera pans.
  glass.onBeforeCompile = shader => {
    shader.vertexShader =
      "varying vec3 vPane;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n vPane = position;");
    shader.fragmentShader =
      "varying vec3 vPane;\n" +
      NOISE_GLSL +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        /* glsl */ `
        vec3 ray = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
        float along = vPane.x + vPane.z + 4.2 * (ray.x + ray.z);
        float storey = fract((vPane.y + ray.y * 12.5) / 4.45);
        float slab = smoothstep(0.1, 0.15, storey) * (1.0 - smoothstep(0.25, 0.31, storey));
        float crowd = valueNoise(vec2(along * 2.6, vPane.y * 1.3));
        float shade = smoothstep(0.29, 0.31, storey) * (1.0 - smoothstep(0.40, 0.61, storey - 0.16 * crowd));
        float luminaire = smoothstep(0.55, 0.58, storey) * (1.0 - smoothstep(0.59, 0.62, storey));
        float lit = smoothstep(0.32, 0.56, valueNoise(vec2(along * 0.46, floor(vPane.y / 4.45))));
        outgoingLight = outgoingLight * (0.63 - 0.28 * shade) + slab * vec3(0.043, 0.057, 0.062);
        outgoingLight += lit * vec3(1.0, 0.77, 0.46) * (luminaire * 0.22 + 0.019);
        #include <opaque_fragment>
      `
      );
  };
  const lights = new THREE.MeshBasicMaterial({ vertexColors: true });
  const unit = new THREE.BoxGeometry();
  type Batch = { points: number[]; indices: number[]; normals: number[]; colors: number[] };
  const batch = (): Batch => ({ points: [], indices: [], normals: [], colors: [] });
  const shell = batch(),
    windows = batch(),
    fittings = batch();
  const unitPosition = unit.getAttribute("position"),
    unitNormal = unit.getAttribute("normal");
  const unitIndex = unit.index!;
  const color = new THREE.Color();
  const facade: THREE.Vector2[] = [];
  for (let x = 65; x >= -27; x -= 5.75) facade.push(new THREE.Vector2(x, 40));
  for (let k = 1; k <= 18; k++) {
    const angle = (k * Math.PI) / 18;
    facade.push(new THREE.Vector2(-27 - 40 * Math.sin(angle), 40 * Math.cos(angle)));
  }
  for (let x = -21.25; x <= 18; x += 5.75) facade.push(new THREE.Vector2(x, -40));
  const viewers: PaddockViewer[] = [];
  for (let i = 1; i < facade.length; i++) {
    const a = facade[i - 1],
      b = facade[i],
      w = a.distanceTo(b);
    const ux = (b.x - a.x) / w,
      uz = (b.y - a.y) / w;
    const cx = (a.x + b.x) / 2,
      cz = (a.y + b.y) / 2;
    // v points into the building, away from the ring.
    const vx = uz,
      vz = -ux;
    // The outer edge of each curved bay is longer than its front. Stretch the
    // back and the individual panes to meet at the radial joints.
    const flare = cx < -27 ? (2 * Math.tan(Math.PI / 36)) / w : 0;
    const box = (
      along: number,
      y: number,
      back: number,
      width: number,
      height: number,
      depth: number,
      tint: string,
      dest = shell
    ) => {
      const base = dest.points.length / 3;
      color.set(tint);
      for (let v = 0; v < unitPosition.count; v++) {
        const z = back - unitPosition.getZ(v) * depth;
        const x = (along + unitPosition.getX(v) * width) * (1 + z * flare);
        const nx = unitNormal.getX(v),
          nz = -unitNormal.getZ(v),
          ny = unitNormal.getY(v);
        dest.points.push(cx + x * ux + z * vx, y + height * unitPosition.getY(v), cz + x * uz + z * vz);
        dest.normals.push(ux * nx + vx * nz, ny, uz * nx + vz * nz);
        // Diffuse skylight falls off under the cantilever. Leave the front fascia
        // sunlit, with a darker soffit and a reflection gradient across each pane.
        const recess = THREE.MathUtils.smoothstep(z - Math.floor(y / 4.45) * 1.15, 0.7, 6.0);
        const shade =
          dest === fittings
            ? 1.0
            : dest === windows
              ? 0.24 + (unitPosition.getY(v) + 0.5) * 0.68
              : (1 - 0.57 * recess) * (ny < -0.5 ? 0.43 : 1);
        dest.colors.push(color.r * shade, color.g * shade, color.b * shade);
      }
      for (let k = 0; k < unitIndex.count; k++) dest.indices.push(base + unitIndex.getX(k));
    };
    // The five-metre walk-in lane occupies a single bay, between x=19.5 and 24.5.
    const portal = cz > 35 && Math.abs(cx - 22) < w / 2;
    // The gallery recedes upwards so spectators at all three balustrades can see the ring.
    for (let floor = 0; floor < 3; floor++) {
      const y = floor * 4.45 + 0.12,
        setback = floor * 1.15;
      box(0, y + 0.14, setback + 3.3, w + 0.04, 0.3, 7.1, "#9a9893");
      box(0, y + 4.11, setback + 3.2, w, 0.3, 6.4, "#686e69");
      box(0, y + 4.22, setback, w, 0.24, 0.23, "#c6c8bd");
      box(0, y + 3.97, setback + 0.18, w, 0.16, 0.33, "#284844");
      for (const along of [-w * 0.25, w * 0.25]) {
        box(along, y + 3.91, setback + 2.67, 1.68, 0.1, 0.25, "#5e6363");
        box(along, y + 3.845, setback + 2.67, 1.6, 0.046, 0.21, "#fff0cf", fittings);
      }
      if (floor === 0 && portal) {
        for (const side of [-1, 1]) {
          box(side * (w / 2 - 0.085), y + 2.07, 0.65, 0.17, 3.82, 1.3, "#43585b");
          box(side * (w / 2 - 0.11), y + 3.67, 0.65, 0.18, 0.09, 1.32, "#e8dfbd");
        }
        continue;
      }
      box(0, y + 0.56, setback, w, 0.72, 0.4, "#c0bdb3");
      box(0, y + 0.34, setback - 0.21, w, 0.14, 0.06, "#344c4b");
      box(0, y + 0.97, setback - 0.02, w + 0.04, 0.09, 0.49, "#ebe7da");
      box(0, y + 1.29, setback - 0.05, w + 0.04, 0.052, 0.08, "#a1aaa8");
      box(0, y + 1.19, setback - 0.05, w + 0.04, 0.028, 0.052, "#435456");
      box(-w * 0.5, y + 2.28, setback + 1.45, 0.43, 4.45, 0.57, "#d0cabe");
      box(-w * 0.5, y + 0.94, setback + 1.45, 0.51, 1.31, 0.65, "#505958");
      box(-w * 0.5, y + 3.64, setback + 1.45, 0.54, 0.65, 0.68, "#728080");
      box(-w * 0.5, y + 3.37, setback + 1.45, 0.56, 0.09, 0.7, "#d4d2c2");
      box(0, y + 2.29, setback + 5.74, w + 0.05, 4.25, 0.3, "#2f3b40");
      box(0, y + 3.36, setback + 5.4, w, 0.08, 0.18, "#758186");
      for (let col = 0; col < 4; col++) {
        const offset = -w / 2 + ((col + 0.5) * w) / 4;
        const tint = ["#688081", "#526c72", "#71898b", "#607b82"][Math.floor(random() * 4)];
        box(offset, y + 2.02, setback + 5.48, w / 4 - 0.08, 2.67, 0.07, tint, windows);
        box(offset, y + 3.6, setback + 5.48, w / 4 - 0.08, 0.29, 0.07, "#495958", windows);
        box(offset, y + 0.64, setback - 0.216, w / 4 - 0.04, 0.43, 0.048, "#acb7af");
        box(offset, y + 1.11, setback + 0.01, 0.04, 0.33, 0.04, "#a6a5a0");
      }
      // Turn the handrails at the exposed ends of each viewing deck.
      const entranceEdge = floor === 0 && cz > 35 && Math.abs(cx - 22) < w * 1.5;
      if (i === 1 || i === facade.length - 1 || entranceEdge) {
        const end = (entranceEdge ? Math.sign(cx - 22) : i === 1 ? -1 : 1) * (w / 2 - 0.06);
        box(end, y + 0.59, setback + 2.72, 0.12, 0.67, 5.5, "#aeb5b0");
        box(end, y + 1.29, setback + 2.72, 0.08, 0.052, 5.5, "#818c8c");
        for (let d = 0; d < 5.5; d += 1.32) box(end, y + 1.08, setback + d, 0.05, 0.38, 0.05, "#818c8c");
      }
      for (let row = 0; row < (cz < -18 ? 2 : 3); row++) {
        for (let at = -w / 2 + 0.42; at < w / 2 - 0.23; at += 0.58 + random() * 0.14) {
          if (random() < 0.065 + row * 0.155) continue;
          const d = setback + 0.54 + row * 1.05 + random() * 0.31;
          const x = at * (1 + flare * d);
          viewers.push([
            cx + ux * x + vx * d,
            y + 0.29,
            cz + uz * x + vz * d,
            Math.atan2(ux, uz),
            [0.92, 0.56, 0.31][row],
          ]);
        }
      }
    }
    box(0, 13.5, 5.7, w + 0.45, 0.47, 9.1, "#d9d9d0");
    box(0, 13.88, 1.36, w + 0.4, 0.56, 0.42, "#e2e2d9");
    box(0, 14.18, 1.33, w + 0.43, 0.09, 0.49, "#aeb5b2");
  }
  unit.dispose();
  for (const [data, material] of [
    [shell, concrete],
    [windows, glass],
    [fittings, lights],
  ] as const) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(data.points, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(data.normals, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(data.colors, 3));
    g.setIndex(data.indices);
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    mesh.castShadow = material === concrete;
    group.add(mesh);
  }
  const rails = terrace(shape, viewers, random);
  group.add(rails);
  return { group, viewers, materials: [concrete, glass, lights, rails, rails.material] };
}

export type PaddockViewer = readonly [
  x: number,
  y: number,
  z: number,
  angle: number,
  exposure?: number,
  terraceRow?: number,
];

/** Distant galleries use the grandstand atlas. The near terrace has fully modelled figures. */
export function createPaddockViewers(spots: PaddockViewer[], random: () => number, uniforms: LitCrowd) {
  const viewers: PaddockViewer[] = [],
    near: PaddockViewer[] = [];
  for (const spot of spots) {
    const [x, , z] = spot;
    if (z < -18 && x > -34) near.push(spot);
    else viewers.push(spot);
  }
  const material = createCrowdMaterial(uniforms);
  const geometry = createSpectatorGeometry(true);
  const mesh = new THREE.InstancedMesh(geometry, material, viewers.length);
  const phases = new Float32Array(viewers.length);
  const energies = new Float32Array(viewers.length);
  const transform = new THREE.Object3D();
  const color = new THREE.Color();
  const variants = new THREE.InstancedBufferAttribute(new Float32Array(viewers.length * 4), 4);
  const seeds = new Float32Array(viewers.length);
  viewers.forEach(([x, y, z, angle, exposure = 1], i) => {
    const height = (1.55 + random() * 0.34) / 1.56;
    transform.position.set(x, y + height, z);
    transform.rotation.y = angle - Math.PI / 2 + (random() - 0.5) * 0.73;
    transform.scale.set(height * (0.86 + random() * 0.24), height, height);
    transform.updateMatrix();
    mesh.setMatrixAt(i, transform.matrix);
    seeds[i] = random();
    variants.setW(i, random());
    variants.setY(i, exposure * (0.82 + random() * 0.27));
    phases[i] = random() * Math.PI * 2;
    energies[i] = random() * 0.35 + 0.18;
  });
  paddockLooks(viewers, seeds, coats.length).forEach(({ tile, mirror, coat }, i) => {
    variants.setX(i, tile);
    variants.setZ(i, mirror);
    mesh.setColorAt(i, color.set(coats[coat]));
  });
  geometry.setAttribute("aPhase", new THREE.InstancedBufferAttribute(phases, 1));
  geometry.setAttribute("aVariant", variants);
  geometry.setAttribute("aEnergy", new THREE.InstancedBufferAttribute(energies, 1));
  geometry.setAttribute("aThrowAt", new THREE.InstancedBufferAttribute(new Float32Array(viewers.length).fill(1000), 1));
  // A small dark core at the shoes and broader occlusion towards the back
  // of the tread. Don't carry the penumbra past a step or through the curb.
  const shade = createSceneryShade(viewers.length * 2, 0.6);
  viewers.forEach(([x, y, z, angle, , row], i) => {
    mesh.getMatrixAt(i, transform.matrix);
    const size = transform.matrix.elements[5];
    transform.position.set(x, y + 0.005, z);
    transform.rotation.y = angle - Math.PI / 2;
    transform.scale.set(0.83 * size, 1, 0.44);
    transform.updateMatrix();
    shade.setMatrixAt(2 * i, transform.matrix);
    const depth = row === 0 ? 0.27 : 0;
    transform.position.set(x + depth * Math.cos(angle), y + 0.005, z - depth * Math.sin(angle));
    transform.scale.set(1.17 * size, 1, row === 1 ? 0.62 : 1.25);
    transform.updateMatrix();
    shade.setMatrixAt(2 * i + 1, transform.matrix);
  });
  mesh.add(shade);
  mesh.addEventListener("dispose", () => shade.dispose());
  const update = addTerraceSpectators(mesh, near, uniforms, random);
  cullPatches(mesh, 36, 1.1);
  return { mesh, material, update };
}
