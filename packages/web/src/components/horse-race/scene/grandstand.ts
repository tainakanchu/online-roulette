import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  createCrowdVariants,
  createSpectatorGeometry,
  createCrowdMaterial,
  createFacadeMaterial,
  createRoofMaterial,
  createSeatMaterial,
  STEPS_PER_ROW,
} from "./stands";
import { pavilionSpectators } from "./pavilionSpectators";
import { cullStaticBatch } from "./staticBatch";
import { cullPatches } from "./instanceCulling";
import { createRaceViewers } from "./raceSpectators";
import { addCrowdShadows, bakeCrowdLight } from "./crowdLight";
import { receiveStandShadow, ROOF, STANDS, standShadeMargin } from "./standCanopy";
import { apronSpot, gestures, type RaceViewer } from "./spectatorMotion";
import { createConcreteMaterial } from "./props";
import { createRustyMetalMaterial } from "./rust";
import type { CourseUniforms } from "./surfaceCommon";
import type { TicketThrow } from "./ticketShower";
import { computeVertexNormals } from "./vertexNormals";

const galleryHeight = 26.9;

// The lip's shadow on the track stops at the apron. Behind it, sunlight
// reaches a stair tread only if it clears the glazed galleries. Project
// onto their front wall, keeping the exposed end of the stand in sunlight.
export function shelterTerraces(material: THREE.Material, sun: THREE.Vector3) {
  if (sun.z >= -1e-5) return;
  const prepare = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  const wall = new THREE.Vector4(STANDS.start, STANDS.end, ROOF.back, galleryHeight);
  const slope = new THREE.Vector2(sun.x, sun.y).divideScalar(-sun.z);
  material.customProgramCacheKey = () => key + "-terraces";
  material.onBeforeCompile = function (shader, renderer) {
    prepare.call(this, shader, renderer);
    shader.uniforms.uGalleryWall = { value: wall };
    shader.uniforms.uGallerySlope = { value: slope };
    shader.fragmentShader =
      "uniform vec4 uGalleryWall;\nuniform vec2 uGallerySlope;\n" +
      shader.fragmentShader.replace(
        "#include <lights_fragment_end>",
        /* glsl */ `
        #include <lights_fragment_end>
        vec3 deck = cameraPosition - vViewPosition * mat3(viewMatrix);
        float reach = deck.z - uGalleryWall.z;
        vec2 hit = deck.xy + reach * uGallerySlope;
        float side = min(hit.x - uGalleryWall.x, uGalleryWall.y - hit.x);
        float cover = min(side, min(reach, uGalleryWall.w - hit.y));
        float sunlit = 1.0 - smoothstep(-0.46, 0.46, cover);
        reflectedLight.directDiffuse *= sunlit;
        reflectedLight.directSpecular *= sunlit;
      `
      );
  };
}

// The crowd's direct-light channel stores the height of the shadow in
// units of a person's height. Add the gallery and canopy to the existing
// neighbour shadows once, without darkening the diffuse sky between coats.
export function shelterSpectators(sun: THREE.Vector3, portraits: THREE.InstancedMesh, models: THREE.InstancedMesh[]) {
  if (sun.z >= -1e-5) return;
  const head = new THREE.Vector3(),
    matrix = new THREE.Matrix4();
  for (const mesh of [portraits, ...models]) {
    const light = mesh.geometry.getAttribute("crowdLight");
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      head.setFromMatrixPosition(matrix);
      const height = matrix.elements[5] * (mesh === portraits ? 1.56 : 1.68);
      head.y += height - (mesh === portraits ? matrix.elements[5] : 0);
      const reach = (head.z - ROOF.back) / -sun.z;
      const x = head.x + reach * sun.x;
      let shadow = light.getW(i);
      if (reach > 0 && x > STANDS.start && x < STANDS.end) {
        shadow = Math.max(shadow, 1 + (galleryHeight - head.y - reach * sun.y) / height);
      }
      if (standShadeMargin(head) > 0) shadow = Math.max(shadow, 1.32);
      light.setW(i, shadow);
    }
  }
}

// The public side of the course: open terraces below the glazed galleries and a
// projecting canopy. The occupied apron is also the source of the ticket throws.
// Gives way between its parts, as it takes long. `own` keeps what has to be
// disposed, even if the scene is closed before the rest is built.
export function* createGrandstand(
  finishX: number,
  uniforms: CourseUniforms,
  groundAt: (x: number, z: number) => number,
  own: <T extends { dispose(): void }>(item: T) => T
) {
  const { start, end, front } = STANDS;
  const group = new THREE.Group();
  const concrete = own(createConcreteMaterial(uniforms, { color: "#c5c2b5", joints: true, jointSpacing: 3 }));
  const metal = own(
    createRustyMetalMaterial({ paint: "#afb5b0", rust: 0.12, scale: 1.4, metalness: 0.42, roughness: 0.55 })
  );
  const fascia = own(
    createRustyMetalMaterial({ paint: "#d9e1d8", rust: 0.07, scale: 2.3, metalness: 0.1, roughness: 0.55 })
  );
  const shade = own(
    createRustyMetalMaterial({ paint: "#485859", rust: 0.1, scale: 1.7, metalness: 0.15, roughness: 0.8 })
  );
  const glass = own(createFacadeMaterial(uniforms));
  const width = end - start;
  const center = (end + start) / 2;
  const back = ROOF.back;
  const roof = own(createRoofMaterial(back, front));

  // Batch fixed pieces by finish so mullions, columns and handrails cost one draw per material.
  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  function box(
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    pitch = 0,
    canopy = false
  ) {
    const geometry = new THREE.BoxGeometry(w, h, d, canopy ? Math.ceil(w / 5) : 1).rotateX(pitch).translate(x, y, z);
    // The lip of the cantilever sweeps forwards at the middle. Deform the
    // entire assembly, including the soffit lights and the webs, as one.
    if (canopy) {
      const positions = geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i++) {
        const u = (positions.getX(i) - center) / ROOF.span;
        const v = Math.max(0, (positions.getZ(i) - back) / ROOF.depth);
        const arc = (1 - u * u) * v;
        positions.setY(i, positions.getY(i) + ROOF.height + ROOF.rise * arc);
        positions.setZ(i, positions.getZ(i) + ROOF.sweep * arc);
      }
      computeVertexNormals(geometry);
    }
    const batch = batches.get(mat);
    if (batch) batch.push(geometry);
    else batches.set(mat, [geometry]);
  }
  // A level apron crosses the rising ground past the winning post. Keep
  // its paving, footings, shoes and soft shadows on the same datum.
  let apronY = 0.01;
  for (let x = start - 4; x <= end + 4; x += 2) {
    for (const z of [front + 2, front + 5.5, front + 8.5]) {
      apronY = Math.max(apronY, groundAt(x, z) + 0.034);
    }
  }
  box(concrete, center, apronY - 1.28, front + 4, width + 8, 2.56, 9);
  const rowDepth = 1.02,
    rowRise = 0.52,
    spacing = 0.72;
  const blockLength = 18,
    aisleWidth = 1.25;
  const tread = rowDepth / STEPS_PER_ROW,
    riser = rowRise / STEPS_PER_ROW;
  const terraces = [
    { front, bottom: 0, rows: 13 },
    { front: front - 14, bottom: 8.4, rows: 9 },
  ];
  for (const deck of terraces) {
    const seats = own(
      createSeatMaterial({
        start,
        front: deck.front,
        bottom: deck.bottom,
        rowDepth,
        rowRise,
        seatSpacing: spacing,
        blockLength,
        aisleWidth,
      })
    );
    for (let r = 0; r < deck.rows; r++) {
      const h = (r + 1) * rowRise;
      box(seats, center, deck.bottom + h / 2, deck.front - r * rowDepth, width, h, rowDepth + 0.01);
      // The first tread is the terrace itself. The intermediates stop
      // flush against the front of the next row of seats.
      if (r === deck.rows - 1) continue;
      const lip = deck.front - (r - 0.5) * rowDepth;
      for (let x = start + aisleWidth / 2; x < end; x += blockLength) {
        for (let step = 1; step < STEPS_PER_ROW; step++) {
          const height = step * riser;
          box(seats, x, deck.bottom + h + height / 2, lip - (step + 0.5) * tread, aisleWidth, height, tread);
        }
      }
    }
    box(fascia, center, deck.bottom + 0.16, deck.front + 0.6, width + 0.4, 0.45, 0.24);
    box(shade, center, deck.bottom + 0.42, deck.front + 0.58, width + 0.4, 0.07, 0.29);
    box(metal, center, deck.bottom + 1.28, deck.front + 0.6, width, 0.065, 0.075);
    for (let x = start + 1; x < end; x += 2.35) {
      box(metal, x, deck.bottom + 0.74, deck.front + 0.6, 0.055, 1.06, 0.065);
    }
  }
  // The deep, stepped corporate boxes turn the corners around stair cores.
  // Separate the inset floors with shadow gaps under the balcony slabs.
  box(glass, center, galleryHeight / 2, back - 9.4, width, galleryHeight, 18.8);
  for (const y of [7.7, 13.6, 18.2, 22.6, 26.8]) {
    box(fascia, center, y, back + 0.6, width + 1.1, 0.52, 2.4);
    box(shade, center, y - 0.36, back + 0.75, width, 0.18, 1.7);
  }
  box(glass, center, 20.55, back + 1.2, width - 9, 3.9, 3, 0.12);
  box(glass, center, 24.75, back + 0.6, width - 14, 3.85, 2.4, 0.12);
  box(shade, center, 22.18, back + 2.42, width - 8, 0.36, 1.8);
  box(fascia, center, 22.65, back + 2.67, width - 8, 0.63, 2.1);
  box(fascia, center, 18.04, back + 3.42, width - 7, 0.57, 1.62);
  box(shade, center, 17.46, back + 2.49, width - 7, 0.64, 2.87);
  box(roof, center, 27.03, back - 9.6, width + 1, 0.43, 19.8);
  for (const sign of [-1, 1]) {
    const core = center + sign * (width / 2 - 5.2);
    box(concrete, core, 14.1, back - 12, 11, 28.2, 15);
    box(fascia, core, 28.25, back - 12, 11.5, 0.36, 15.5);
    for (let y = 3.7; y < 28; y += 4.2) {
      box(shade, core + sign * 5.52, y, back - 10, 0.22, 1.6, 8.3);
      box(fascia, core + sign * 5.68, y - 0.89, back - 10, 0.55, 0.19, 8.6);
    }
    // Lower annexes and their recessed terraces extend past each end.
    const side = center + sign * (width / 2 + 14);
    box(glass, side, 7.6, back - 11, 28, 15.2, 23);
    box(concrete, side - sign * 4.1, 8.55, back - 14, 20, 17.1, 14);
    for (const y of [4.7, 8.4, 12, 15.2]) {
      box(shade, side, y - 0.6, back - 10.3, 28.5, 0.41, 23);
      box(fascia, side, y, back - 10.1, 29.3, 0.84, 24.7);
    }
    for (let i = 0; i < 6; i++) {
      box(fascia, side + i * 5.4 - 13.5, 7.54, back + 1.2, 0.56, 15, 0.6);
    }
    // Set the services behind a parapet. The plant room, louvres and
    // stair head do not follow the glazing grid of the floors below.
    box(metal, side, 15.92, back + 1.14, 28.6, 0.67, 0.14);
    box(concrete, side - sign * 6.2, 17.26, back - 7.2, 8.2, 2.84, 6.1);
    box(fascia, side - sign * 6.2, 18.76, back - 7.2, 8.8, 0.22, 6.6);
    for (const y of [16.82, 17.29, 17.76]) {
      box(shade, side - sign * 6.2, y, back - 4.1, 6.5, 0.27, 0.22);
    }
    for (const offset of [2, 6, 10]) {
      const u = side + sign * offset;
      box(shade, u, 16.02, back - 8.3, 2.92, 0.62, 3.4);
      box(metal, u, 16.64, back - 8.3, 3.1, 1.04, 3.6);
    }
  }
  // Glazed commentary rooms sit above the roof near the finish line.
  for (const [offset, span, h] of [
    [-96, 42, 3.6],
    [-43, 60, 4.4],
    [0, 21, 5.5],
  ]) {
    const x = finishX + offset;
    box(shade, x, 27.72, back - 6.1, span, 1.2, 10);
    box(glass, x, 27.9 + h / 2, back - 6.1, span - 0.8, h, 9.6);
    box(fascia, x, 27.98 + h, back - 5.7, span + 1.3, 0.5, 11.6);
    if (!offset) {
      // Camera deck straddling the judge's line, visible above the long eave.
      box(shade, x, 34.01, back - 3.6, 8.3, 1.37, 5.6);
      box(fascia, x, 34.85, back - 3.5, 9.1, 0.3, 6.2);
    }
    for (let dx = 0.6; dx < span; dx += 5.5) box(metal, x + dx - span / 2, 28 + h / 2, back - 1.26, 0.25, h, 0.48);
  }
  for (const [x, y] of [
    [start + 5, 28.3],
    [finishX - 90, 31.65],
    [finishX - 6, 33.5],
    [finishX + 7, 33.5],
    [end - 5, 28.3],
  ]) {
    box(metal, x, y + 2.9, back - 7, 0.18, 6.2, 0.18);
    box(fascia, x, y + 4.7, back - 7, 1.1, 0.1, 0.24);
  }
  // The canopy edge is thin. Tapered trusses can be read against the dark soffit.
  box(roof, center, 23.6, back + 10, width + 3, 0.54, 26, -0.085, true);
  box(fascia, center, 24.63, back + 22.95, width + 3, 0.78, 0.35, 0, true);
  box(shade, center, 24.07, back + 22.87, width + 3, 0.32, 0.49, 0, true);
  const lip = ROOF.lip;
  box(metal, center, lip.y, back + lip.z, width + 3.1, lip.height, lip.depth, 0, true);
  box(shade, center, 23.95, back + 21.63, width + 2.5, 0.63, 1.42, 0, true);
  // A recessed press gallery overlooks the line. A shallow overhang
  // shades the glass while a narrow strip of trim catches the sun.
  const press = finishX - 16;
  box(shade, press, 20.43, back + 3.74, 42, 4.0, 2.68);
  box(glass, press, 20.64, back + 5, 41, 2.93, 1.12, 0.14);
  box(fascia, press, 22.42, back + 4.29, 43, 0.51, 3.93);
  box(fascia, press, 18.36, back + 4.35, 42.65, 0.64, 3.54);
  for (let offset = -20; offset <= 20; offset += 4) {
    box(metal, press + offset, 20.56, back + 5.56, 0.17, 3.12, 0.23, 0.14);
  }
  // Narrow service catwalk outside the press gallery, with a shadow gap
  // behind the fascia and a double rail that runs between the mullions.
  box(shade, center, 18.28, back + 2.25, width - 8, 0.24, 1.55);
  for (const y of [18.93, 19.49]) box(metal, center, y, back + 2.96, width - 8, 0.053, 0.07);
  for (let x = start + 4; x < end - 4; x += 2.25) {
    box(metal, x, 18.9, back + 2.96, 0.066, 1.18, 0.07);
    box(shade, x, 20.55, back + 2.73, 0.095, 3.76, 0.17, 0.12);
  }
  for (let x = start + 3; x < end; x += 9) {
    const pier = (x - start - 3) % 36 === 0;
    box(pier ? fascia : metal, x, 18.6, back + 3.08, pier ? 0.56 : 0.29, 15.9, 0.46);
    if (pier) box(shade, x, 19.63, back + 2.51, 0.96, 11.5, 0.68);
    box(shade, x, 22.72, back + 11, 0.3, 0.46, 22.8, -0.14, true);
    // Exposed diagonal web in the cantilever and a bank of downlights.
    box(shade, x, 21.78, back + 11, 0.22, 0.18, 22.8, -0.14, true);
    for (let k = 0; k < 12; k++) {
      box(metal, x, 20.83 + k * 0.256, back + 1.02 + k * 1.82, 0.12, 0.13, 2.09, k % 2 ? 0.33 : -0.58, true);
    }
    box(shade, x, 23.8, back + 21.51, 2.76, 0.48, 0.68, 0.41, true);
    for (const dx of [-0.9, 0, 0.9]) box(fascia, x + dx, 23.65, back + 21.84, 0.73, 0.31, 0.11, 0.41, true);
    for (let section = 0; section < 4; section++) {
      box(metal, x, 22.05 + section * 0.7, back + 3 + section * 5, 0.13, 0.14, 5.3, -0.23, true);
    }
  }
  // Lower-level concourse behind the front seating, with recessed entry bays.
  for (let x = start + 3; x < end; x += 18) {
    box(concrete, x, 4.15, front - 14, 0.65, 8.3, 1.3);
    box(shade, x + 4, 7.35, front - 13.8, 3.5, 1.4, 0.42);
  }
  // Uprights and paired rails break the occupied terraces into circulation aisles.
  for (const deck of terraces) {
    const depth = (deck.rows - 1) * rowDepth;
    const rise = (deck.rows - 1) * rowRise;
    const railHeight = rowRise + riser + 0.84;
    for (let x = start + aisleWidth / 2; x < end; x += blockLength) {
      box(
        metal,
        x,
        deck.bottom + railHeight + rise / 2,
        deck.front - depth / 2,
        0.065,
        0.07,
        Math.hypot(depth, rise),
        Math.atan2(rise, depth)
      );
      for (let row = 0; row < deck.rows; row += 4) {
        const y = deck.bottom + row * rowRise,
          z = deck.front - row * rowDepth;
        // The final landing has no intermediate steps.
        const base = y + rowRise + (row === deck.rows - 1 ? 0 : riser);
        const post = y + railHeight - base;
        box(metal, x, base + post / 2, z, 0.05, post, 0.05);
        box(shade, x, base + 0.016, z, 0.13, 0.032, 0.14);
      }
    }
  }
  const apronRail = front + 6.35;
  box(metal, center, apronY + 1.04, apronRail, width + 1, 0.065, 0.065);
  box(shade, center, apronY + 0.994, apronRail - 0.009, width + 1, 0.038, 0.064);
  box(shade, center, apronY + 0.07, apronRail, width + 1, 0.062, 0.064);
  // A dark drain and a weathered kerb separate the paving from the turf.
  box(shade, center, apronY, apronRail + 0.32, width + 2, 0.018, 0.25);
  box(metal, center, apronY + 0.045, apronRail + 0.54, width + 2, 0.09, 0.14);
  const pickets: number[] = [],
    faces: number[] = [];
  for (let x = start; x <= end; x += 2.45) {
    box(metal, x, apronY + 0.54, apronRail, 0.055, 1.08, 0.065);
    box(shade, x, apronY + 0.089, apronRail, 0.105, 0.18, 0.106);
    box(metal, x, apronY + 0.018, apronRail, 0.183, 0.036, 0.173);
    // A folded strip per upright gives both visible edges a highlight.
    // Batch the strips directly instead of allocating a box for each bar.
    for (let i = 1; i < 12; i++) {
      const u = x + (2.45 * i) / 12;
      if (u >= end) break;
      const v = pickets.length / 3;
      for (const y of [apronY + 0.096, apronY + 0.98]) {
        pickets.push(u - 0.011, y, apronRail - 0.026, u, y, apronRail - 0.01, u + 0.011, y, apronRail - 0.026);
      }
      faces.push(v, v + 1, v + 3, v + 1, v + 4, v + 3, v + 1, v + 2, v + 4, v + 2, v + 5, v + 4);
    }
  }
  const infill = new THREE.BufferGeometry();
  infill.setAttribute("position", new THREE.Float32BufferAttribute(pickets, 3));
  infill.setAttribute("uv", new THREE.BufferAttribute(new Float32Array((pickets.length / 3) * 2), 2));
  infill.setIndex(faces);
  computeVertexNormals(infill);
  batches.get(shade)!.push(infill);
  yield;
  for (const [mat, parts] of batches) {
    const geometry = own(mergeGeometries(parts));
    parts.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Seats, aisle steps and handrails share the same occluder. The
    // apron and pickets also fall under the canopy in front of the seats.
    if (mat !== glass && mat !== roof) shelterTerraces(mat, uniforms.uSunDir.value);
    if (mat === concrete || mat === metal || mat === shade) receiveStandShadow(mesh, uniforms);
    group.add(mesh);
  }
  yield;

  const person = own(createSpectatorGeometry(true));
  const crowdUniforms = {
    uSunDir: uniforms.uSunDir,
    uCloudCover: uniforms.uCloudCover,
    uTime: { value: 0 },
    uAmp: { value: 0.02 },
    uFinishSeconds: { value: -100 },
    uField: { value: new THREE.Vector2() },
  };
  const crowdMaterial = own(createCrowdMaterial(crowdUniforms));
  const positions: THREE.Matrix4[] = [],
    colors: THREE.Color[] = [];
  const variants = createCrowdVariants(true);
  const phases: number[] = [],
    energies: number[] = [],
    throwers: TicketThrow[] = [];
  const palette = [
    "#526687",
    "#46474a",
    "#917960",
    "#a74b5c",
    "#cf9c50",
    "#507c9c",
    "#77896a",
    "#e9dbc9",
    "#ba664a",
    "#79b0c0",
    "#ebe9dd",
    "#95a7b3",
    "#b2a99b",
    "#e3b0a6",
    "#c9b689",
    "#dee0d7",
    "#aac4ca",
  ];
  const pose = new THREE.Object3D();
  const nearby: RaceViewer[] = [];
  function fan(x: number, y: number, z: number, exposure: number, at = 1000, seated = 0) {
    const h = 0.98 + Math.random() * 0.2;
    pose.position.set(x, y + h, z);
    pose.rotation.y = (Math.random() - 0.5) * 1.25;
    pose.scale.set(h * (0.84 + Math.random() * 0.3), h, h);
    pose.updateMatrix();
    const coat = palette[Math.floor(Math.random() * palette.length)];
    const seed = Math.random();
    const energy = Math.random();
    // The long lens sees through gaps between the rail and the lower
    // steps. Give those standing spectators real profiles, moving hands
    // and eyes. Use the existing draws so the rest of the stand stays put.
    const byFinish = x > finishX - 37 && z > front - 4.5;
    const inView = z > front + 4 || seed < (z > front ? 0.52 : 0.23);
    const throws = at < 100;
    if (throws || (byFinish && !seated && inView)) {
      // The split above must not also synchronise that section's movements.
      const phase = ((seed * 19) % 1) * Math.PI * 2;
      const gesture = throws ? (seed < 0.61 ? "clap" : "cheer") : gestures[Math.floor(seed * 157) % gestures.length];
      nearby.push({
        // A ticket thrower at the front rail needs the same fingers and
        // silhouette as the person immediately beside them.
        x,
        z,
        terraceY: y === apronY && z > front + 4 ? undefined : y,
        energy,
        phase,
        yaw: pose.rotation.y * 1.29,
        gesture,
        throwAt: at,
      });
      if (throws) throwers.push({ x: x + 0.32, y: y + 1.87, z: z + 0.22, at });
      return;
    }
    positions.push(pose.matrix.clone());
    colors.push(new THREE.Color(coat));
    variants.add(x, y, z, seed, exposure * (0.89 + 0.22 * seed), seated);
    phases.push(seed * Math.PI * 2);
    energies.push(0.3 + energy);
  }
  for (const deck of terraces) {
    for (let row = 0; row < deck.rows; row++) {
      for (let along = spacing / 2; along < width; along += spacing) {
        if (along % blockLength < aisleWidth || Math.random() > 0.9) continue;
        // Leave a camera bay beside the aisle. The finish lens pans left to
        // pick up the leaders 68 m out before following them across the line.
        const off = start + along - finishX;
        if (!deck.bottom && row >= deck.rows - 3 && off > -8 && off < 2.4) continue;
        const jitter = (Math.random() - 0.5) * 0.19;
        const seated = Math.random() < 0.62 ? 0.24 + 0.2 * Math.random() : 0;
        fan(
          start + along + jitter + (row % 2) * 0.13,
          deck.bottom + rowRise * (row + 1) - seated,
          deck.front - row * rowDepth + (Math.random() - 0.5) * 0.35,
          (deck.bottom ? 0.49 : 1.07) - row * 0.031,
          1000,
          seated
        );
      }
    }
  }
  const apronStart = positions.length;
  const foreground: RaceViewer[] = [];
  for (let line = 0; line < 3; line++) {
    for (let x = start + 1; x < end - 1; x += 0.71) {
      if (Math.random() < 0.15) continue;
      const off = x - finishX;
      const throws = off > -64 && off < 45 && Math.random() < 0.43;
      const release = -1.15 + Math.random() * 3.45 + Math.abs(off) * 0.004;
      const spot = apronSpot(x, line, Math.random(), Math.random());
      const px = spot.x,
        z = front + spot.z;
      const previous = foreground.at(-1)?.gesture;
      if (line === 2 && (!throws || previous !== "cheer") && Math.random() < (throws ? 0.52 : 0.83)) {
        let style = Math.floor(Math.random() * gestures.length);
        if (gestures[style] === previous) style = (style + 1) % gestures.length;
        foreground.push({
          x: px,
          z,
          gesture: throws ? "cheer" : gestures[style],
          throwAt: throws ? release : 1000,
          phase: Math.random() * Math.PI * 2,
          energy: Math.random(),
          yaw: (Math.random() - 0.5) * 1.48,
        });
        if (throws) throwers.push({ x: px + 0.32, y: apronY + 1.87, z: z + 0.22, at: release });
      } else {
        fan(px, apronY, z, 0.86 + 0.09 * line, throws ? release : 1000);
      }
    }
  }
  person.setAttribute("aPhase", new THREE.InstancedBufferAttribute(new Float32Array(phases), 1));
  person.setAttribute("aVariant", variants.attribute());
  person.setAttribute("aEnergy", new THREE.InstancedBufferAttribute(new Float32Array(energies), 1));
  const people = own(new THREE.InstancedMesh(person, crowdMaterial, positions.length));
  positions.forEach((m, i) => {
    people.setMatrixAt(i, m);
    people.setColorAt(i, colors[i]);
  });
  addCrowdShadows(people, apronStart);
  const { models, portraits } = pavilionSpectators(groundAt);
  yield;
  const frontRow = yield* createRaceViewers(
    [...foreground, ...nearby],
    crowdMaterial.map!,
    crowdUniforms,
    apronY,
    own,
    models
  );
  bakeCrowdLight(uniforms.uSunDir.value, people, frontRow.batches);
  shelterSpectators(uniforms.uSunDir.value, people, frontRow.batches);
  // Row after row, nearly everyone is stored ahead of the last person in the
  // frame. Trimming the end, as for the infield below, would save little.
  cullPatches(people, 36, 1.1);
  group.add(people, frontRow.group);

  // Keep the infield spectators in their own, independently culled batch.
  // A view from the stand toward the infield need not submit the grandstand.
  const terrace = own(createSpectatorGeometry(true));
  const visitors = createCrowdVariants();
  const upstairs: THREE.Matrix4[] = [];
  const shades: THREE.Color[] = [],
    times: number[] = [],
    motion: number[] = [];
  for (const v of portraits) {
    pose.position.set(v.x, v.y + v.height, v.z);
    pose.rotation.y = v.yaw;
    pose.scale.set(v.width, v.height, v.height);
    pose.updateMatrix();
    upstairs.push(pose.matrix.clone());
    shades.push(new THREE.Color(palette[Math.floor(v.tint * palette.length)]));
    visitors.add(v.x, v.y, v.z, v.variant, v.exposure);
    times.push(v.phase);
    motion.push(v.energy);
  }
  terrace.setAttribute("aPhase", new THREE.InstancedBufferAttribute(new Float32Array(times), 1));
  terrace.setAttribute("aVariant", visitors.attribute());
  terrace.setAttribute("aEnergy", new THREE.InstancedBufferAttribute(new Float32Array(motion), 1));
  const audience = own(new THREE.InstancedMesh(terrace, crowdMaterial, upstairs.length));
  upstairs.forEach((m, i) => {
    audience.setMatrixAt(i, m);
    audience.setColorAt(i, shades[i]);
  });
  addCrowdShadows(audience, 0);
  bakeCrowdLight(uniforms.uSunDir.value, audience, frontRow.infieldBatches);
  cullStaticBatch(audience, 1.1);
  group.add(audience);
  return {
    group,
    crowdUniforms,
    throwers,
    update: frontRow.update,
  };
}
