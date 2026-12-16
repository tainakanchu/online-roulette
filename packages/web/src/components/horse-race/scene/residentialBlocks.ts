import * as THREE from "three";
import { boundaryHouses } from "./courseBoundary";
import { racePlantings } from "./infieldLayout";

interface Block {
  x: number;
  z: number;
  radius: number;
  yaw: number;
  width: number;
  depth: number;
  height: number;
  floors: number;
  style: number;
  side: number;
  finish: number;
  roof: number;
  pitch: number;
  street?: boolean;
}

// The bank beyond the third turn is visible between the street trees from
// the top of the stand. Lay out short groups of houses along straight lanes
// rather than continuing the curve of the course through the neighbourhood.
function thirdTurnStreets(plots: Block[]) {
  let seed = 4289;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const trees = racePlantings().filter(p => 0.8 * p.z - 0.6 * p.x > 332 && p.x < 50);
  const houses = boundaryHouses();
  const yaw = -Math.atan2(0.6, 0.8);
  for (const row of [362, 380, 398, 421, 442, 462]) {
    for (let u = -76 + 12 * random(); u < 282;) {
      const flat = row >= 398 && random() < (row === 398 ? 0.18 : 0.3);
      const width = flat ? 15 + random() * 10 : 7 + random() * 2.6;
      const depth = flat ? 9 + random() * 3 : 7 + random() * 2.4;
      const radius = Math.hypot(width + 1.4, depth + 2.8) / 2;
      const centre = u + radius;
      u += 2 * radius + 1.5 + random() * 1.6;
      const v = row + 3 * (random() - 0.5);
      const x = 0.8 * centre - 0.6 * v,
        z = 0.6 * centre + 0.8 * v;
      const close = (p: { x: number; z: number; radius: number }) =>
        (p.x - x) ** 2 + (p.z - z) ** 2 < (p.radius + radius + 1.4) ** 2;
      if (plots.some(close) || houses.some(close)) continue;
      if (trees.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < (radius + 0.8) ** 2)) continue;
      const floors = flat ? 3 + Math.floor(random() * 2) : 2;
      const finish = random();
      const pitch = flat ? 0 : 1.32 + 1.05 * random();
      const angle = yaw + (random() - 0.5) * 0.19 + (!flat && random() < 0.36 ? Math.PI / 2 : 0);
      plots.push({
        x,
        z,
        radius,
        width,
        depth,
        yaw: angle,
        floors,
        height: floors * (2.83 + 0.36 * finish),
        style: Math.floor(random() * 3),
        side: random() < 0.5 ? -1 : 1,
        pitch,
        finish,
        roof: Math.floor(random() * 5),
        street: true,
      });
    }
  }
}

// Keep the four streets beyond the tree line, but stagger the two rows.
// Leave clearance for the projecting balcony and the stairwell, including
// on the corners where the streets meet at right angles.
export function distantBlocks() {
  let seed = 1972;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const plots: Block[] = [];
  for (let i = 0; i < 216; i++) {
    const face = i % 4;
    const row = Math.floor(i / 108);
    const along = ((Math.floor(i / 4) % 27) + random() * 0.85 + row * 0.36 - 0.22) / 27;
    const setback = row * 64 + random() * 38;
    const x = face < 2 ? -360 + along * 1010 : face === 2 ? -320 - setback : 618 + setback;
    const z = face < 2 ? (face === 0 ? 576 + setback : -248 - setback) : -185 + along * 754;
    const apartment = random() < 0.34;
    const levels = apartment ? 3 + Math.floor(random() * 5) : 2;
    const width = apartment ? 16 + random() * 19 : 7 + random() * 6;
    const depth = apartment ? 9 + random() * 6 : 7 + random() * 4;
    const yaw = (face >= 2 ? Math.PI * 0.5 : 0) + (random() - 0.5) * 0.44;
    const style = Math.floor(random() * 4);
    const side = random() < 0.5 ? -1 : 1;
    const finish = random();
    const pitch = apartment ? 0 : 1.9 + random();
    const roof = apartment ? 0 : Math.floor(random() * 5);
    const floors = style === 2 ? Math.min(levels, 5) : levels;
    const height = floors * (2.84 + finish * 0.32);
    const radius = Math.hypot(width + 1.4, depth + 2.8) / 2;
    for (const delta of [0, 9, -9, 18, -18]) {
      const u = face < 2 ? x + delta : x,
        v = face < 2 ? z : z + delta;
      if (plots.some(p => Math.hypot(p.x - u, p.z - v) < p.radius + radius + 1.4)) continue;
      plots.push({ x: u, z: v, radius, yaw, width, depth, height, floors, style, side, finish, pitch, roof });
      break;
    }
  }
  thirdTurnStreets(plots);
  return plots;
}

export function residentialBlocks(facade: THREE.Material, plots = distantBlocks()) {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const roofMaterial = new THREE.MeshStandardMaterial({ roughness: 0.87 });
  const gable = new THREE.Shape();
  gable.moveTo(-0.5, 0);
  gable.lineTo(0.5, 0);
  gable.lineTo(0, 1);
  gable.closePath();
  const roofShape = new THREE.ExtrudeGeometry(gable, { depth: 1, bevelEnabled: false });
  roofShape.translate(0, 0, -0.5);
  const flats = plots.filter(p => p.floors > 2).length;
  // A block can have a setback and a glazed stairwell. All elevations
  // share one atlas and one draw, even at oblique camera angles.
  const capacity = plots.length + 2 * flats;
  const frontage = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  box.setAttribute("frontage", frontage);
  const walls = new THREE.InstancedMesh(box, facade, capacity);
  const roofs = new THREE.InstancedMesh(roofShape, roofMaterial, plots.length - flats);
  // Slabs, uprights, roof caps, a stairwell, plant and a TV aerial.
  // Give the undersides and the lower edge of the concrete a little
  // occlusion even beyond the distance covered by the shadow camera.
  const concrete = new THREE.BoxGeometry(1, 1, 1);
  const vertex = concrete.getAttribute("position");
  const tones: number[] = [];
  for (let i = 0; i < vertex.count; ++i) {
    const shade = vertex.getY(i) < 0 ? 0.53 : 0.92;
    tones.push(shade, shade, shade);
  }
  concrete.setAttribute("color", new THREE.Float32BufferAttribute(tones, 3));
  const trimMaterial = new THREE.MeshStandardMaterial({ roughness: 0.91, vertexColors: true });
  const homes = plots.filter(p => p.street && p.floors === 2).length;
  const penthouses = new THREE.InstancedMesh(concrete, trimMaterial, 32 * flats + 7 * homes);
  const transform = new THREE.Object3D();
  const roofColors = ["#585e60", "#666f72", "#7c716b", "#626865", "#6c7782"];
  const cladding = ["#e7daca", "#deded9", "#c6beb1", "#bd8e79"];
  const parapets = ["#c9b196", "#c7c6bb", "#ded4bd", "#9c7059"];
  const shadow = new THREE.Color("#474546"),
    tin = new THREE.Color("#9a9b97");
  const steel = new THREE.Color("#494f51");
  let roofCount = 0;
  let wallCount = 0;
  let penthouseCount = 0;
  for (const { x, z, yaw, height, floors, width, depth, style, side, finish, pitch, roof, street } of plots) {
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw);
    transform.rotation.y = yaw;
    const part = (u: number, y: number, w: number, h: number, d: number, v = 0) => {
      transform.position.set(x + cos * u + sin * v, y, z - sin * u + cos * v);
      transform.scale.set(w, h, d);
      transform.updateMatrix();
      return transform.matrix;
    };
    const paint = new THREE.Color(cladding[style]).multiplyScalar(0.74 + 0.47 * finish);
    const storey = height / floors;
    const bays = (w: number) => Math.max(1, Math.round(w / (2.66 + 0.86 * finish)));
    const body = (u: number, floor: number, w: number, levels: number, d: number, row = 0) => {
      const h = levels * storey;
      walls.setMatrixAt(wallCount, part(u, floor * storey + h / 2, w, h, d));
      frontage.setXYZW(wallCount, bays(w), levels, row, Math.floor(8 * finish) + floor);
      walls.setColorAt(wallCount++, row === 7 ? tin : paint);
    };
    const detail = (u: number, y: number, w: number, h: number, d: number, color: THREE.Color, v = 0) => {
      penthouses.setMatrixAt(penthouseCount, part(u, y, w, h, d, v));
      penthouses.setColorAt(penthouseCount++, color);
    };
    if (floors === 2) {
      body(0, 0, width, floors, depth, 5);
      roofs.setMatrixAt(roofCount, part(0, height, width + 0.8, pitch, depth + 1.0));
      roofs.setColorAt(roofCount++, new THREE.Color(roofColors[roof]));
      if (street) {
        // In the gaps under the eaves the stand camera sees low boundary
        // walls, dark foundations and the return of an upper balcony.
        detail(0, height - 0.11, width + 0.81, 0.23, depth + 1.01, shadow);
        detail(0, 0.08, width + 1.1, 0.36, depth + 2.23, steel);
        const wallHeight = 0.96 + finish * 0.36;
        const gate = -depth / 2 - 1.04;
        detail(width * 0.08, wallHeight / 2, width * 0.88, wallHeight, 0.16, tin, gate);
        detail(width * 0.08, wallHeight, width * 0.9, 0.12, 0.25, shadow, gate);
        detail(-width * 0.36, wallHeight / 2, 0.27, wallHeight + 0.24, 0.32, paint, gate);
        const span = width * (0.48 + finish * 0.27);
        const u = side * (width - span) * 0.39;
        detail(u, storey, span, 0.23, 1.03, shadow, -depth / 2 - 0.45);
        detail(u, storey + 0.47, span, 0.86, 0.15, finish < 0.44 ? steel : paint, -depth / 2 - 0.89);
      }
      continue;
    }

    // The top one or two levels can step back to leave an open terrace.
    // End the slab at the corresponding wall, including the exposed deck.
    const step = style === 3 ? 2 : style === 0 ? 1 : 0;
    const base = floors - step;
    const cut = step ? width * (0.18 + 0.26 * finish) : 0;
    const shift = (side * cut) / 2;
    const upperWidth = width - cut,
      upperDepth = depth - step * 0.68;
    body(0, 0, width, base, depth);
    if (step) body(shift, base, upperWidth, step, upperDepth);
    const trim = new THREE.Color(parapets[style]).multiplyScalar(0.74 + 0.36 * finish);
    const slab = trim.clone().lerp(paint, 0.32);
    // Project the balconies over the recessed sliding doors and run
    // party walls between neighbouring flats, every two window bays.
    const apron = style === 3 ? 0.97 : 0.49 + 0.32 * finish;
    for (let i = 1; i < floors; i++) {
      const top = i > base;
      const h = step && i === base ? 1.02 : apron;
      detail(
        top ? shift : 0,
        i * storey - 0.16 + h / 2,
        (top ? upperWidth : width) - 0.46,
        h,
        (top ? upperDepth : depth) + 1.68,
        slab
      );
    }
    const piers = (u: number, lower: number, w: number, h: number, d: number) => {
      const count = bays(w);
      for (let j = 0; j <= count; ++j) {
        const corner = j === 0 || j === count;
        if (!corner && j % 2 !== 0) continue;
        // Leave the service windows visible on the gable ends.
        const pos = u + (j / count - 0.5) * (corner ? w - 0.92 : w);
        detail(pos, lower + h / 2, corner ? 0.46 : 0.19, h, d + 2.04, corner ? paint : trim);
      }
    };
    piers(0, 0, width, base * storey, depth);
    if (step) piers(shift, base * storey, upperWidth, step * storey, upperDepth);
    detail(shift, height - 0.31, upperWidth + 0.38, 0.26, upperDepth + 2.24, shadow);
    const coping = trim.clone().lerp(steel, 0.62);
    detail(shift, height - 0.04, upperWidth + 0.54, 0.37, upperDepth + 2.46, coping);

    // Recessed lift rooms alternate with projecting stairwells and plain
    // rooflines. The landing windows run down both long elevations.
    if (style === 1 || style === 3) {
      const tower = side * width * (step ? 0.18 : floors > 5 ? 0.32 : -0.25);
      const top = height + (style === 1 && floors > 5 ? 2.7 : 0.83);
      const span = 3.4 + 1.4 * finish;
      // Build an actual opening. At 600 m a pane overlaid just a few
      // centimetres in front of the wall flickers on a long-lens pan.
      const landing = tower + side * 0.33;
      const reveal = 1.65;
      for (const sign of [-1, 1]) {
        const edge = tower + (sign * span) / 2;
        const jamb = landing + (sign * reveal) / 2;
        detail((edge + jamb) / 2, top / 2, Math.abs(edge - jamb), top, depth + 3.45, slab);
      }
      detail(landing, (top + height) / 2, reveal, top - height, depth + 3.45, slab);
      body(landing, 0, reveal, floors, depth + 3.06, 7);
      detail(tower, top - 0.2, span + 0.18, 0.26, depth + 3.62, shadow);
      detail(tower, top, span + 0.36, 0.19, depth + 3.78, coping);
      detail(tower - side * (span / 2 - 0.28), top / 2, 0.17, top, depth + 3.89, tin);
      if (top - height > 1.2) detail(tower, top - 1.38, 1.36, 0.6, depth + 3.94, steel);
    } else if (style === 0) {
      detail(shift, height + 1.12, 4.2, 2.1, depth * 0.52, paint);
    }

    // Small utility housings, exhaust stacks and shared TV aerials cut
    // the silhouette of the existing blocks without adding more storeys.
    const vent = shift - side * upperWidth * 0.23;
    const top = height + 0.1;
    const ventWidth = 1.52 + 1.63 * finish;
    detail(vent, top + 0.42, ventWidth, 0.88, 2.25, tin, 1.35);
    detail(vent, top + 0.92, ventWidth + 0.18, 0.14, 2.56, steel, 1.35);
    detail(vent + 0.23 * ventWidth, top + 0.48, 0.53, 0.48, 2.73, steel, 1.35);
    detail(vent - 0.28 * ventWidth, top + 1.24, 0.33, 0.54, 0.38, steel, 1.35);
    if (finish > 0.34 && (style !== 1 || floors > 5)) {
      const pole = shift - side * upperWidth * 0.34;
      const mast = 1.68 + 1.87 * finish;
      detail(pole, top + 0.2, 0.57, 0.47, 0.57, tin, -2.1);
      detail(pole, top + mast / 2, 0.09, mast, 0.09, steel, -2.1);
      detail(pole, top + mast - 0.18, 1.47, 0.075, 0.13, steel, -2.1);
      detail(pole, top + mast - 0.54, 0.91, 0.084, 0.09, tin, -2.1);
    }
  }
  walls.count = wallCount;
  roofs.count = roofCount;
  penthouses.count = penthouseCount;
  return {
    walls,
    roofs,
    penthouses,
    dispose() {
      for (const resource of [walls, roofs, penthouses, box, roofShape, roofMaterial, concrete, trimMaterial])
        resource.dispose();
    },
  };
}
