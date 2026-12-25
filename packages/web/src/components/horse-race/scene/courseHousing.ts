import * as THREE from "three";
import {
  boundaryHouses,
  boundaryPoles,
  gardenLanes,
  parkingBays,
  serviceDrop,
  streetPoles,
  vergeGardens,
} from "./courseBoundary";
import { racePlantings } from "./infieldLayout";
import { computeVertexNormals } from "./vertexNormals";

// One sheet for the street seen through the trees behind the start. Each
// cell covers a storey or one roof slope. The mip chain filters the seams
// and tile courses as the view changes from a telephoto to a wide pan.
function streetAtlas() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d")!;
  function rect(color: string, x: number, y: number, w: number, h: number) {
    c.fillStyle = color;
    c.fillRect(x, y, w, h);
  }
  function windowBay(x: number, y: number, w: number, h: number, seed: number) {
    const metal = ["#d1c8b7", "#676463", "#978d7c", "#d3d3ca"][seed % 4];
    // The hood and sill cast different shadows onto the siding.
    rect("rgba(48,33,19,.29)", x + 4, y + 6, w + 6, h + 7);
    rect("#373636", x - 2, y - 2, w + 4, h + 5);
    const glass = c.createLinearGradient(x, y, x + 2, y + h);
    glass.addColorStop(0, "#1d2831");
    glass.addColorStop(0.27, seed % 2 ? "#97b0c4" : "#536a7d");
    glass.addColorStop(0.5, seed % 3 ? "#536162" : "#374344");
    glass.addColorStop(1, "#242829");
    c.fillStyle = glass;
    c.fillRect(x, y, w, h);
    // The sliding lights sit in separate tracks. Reflections of the
    // treeline are offset in each pane, even in light from an overcast sky.
    for (let u = 0; u < w - 1; u += 2) {
      const top = 0.49 + 0.07 * Math.sin(u * 0.29 + seed) + (u < w / 2 ? 0.06 : -0.04);
      rect("#10201d7c", x + u, y + h * top, 2, h * (1 - top));
    }
    rect(seed % 2 ? "#10131659" : "#bac2bc42", x + w / 2, y, w / 2, h);
    if (seed % 5 !== 0) {
      const drawn = Math.floor(w * (0.15 + 0.19 * (seed % 4)));
      rect("rgba(220,213,193,.64)", x, y, drawn, h);
      for (let u = 2; u < drawn; u += 6) rect("#66635d62", x + u, y, 3, h);
    }
    if (seed % 7 === 1) {
      rect("#89857e", x, y, w, h);
      for (let v = 3; v < h; v += 4) rect("#686868", x, y + v, w, 2);
    }
    for (const u of [0, w / 2 - 1, w - 2]) {
      rect("#191a1cb0", x + u + 2, y, 2, h);
      rect(metal, x + u, y, 2, h);
    }
    rect("#1a1e24a5", x - 2, y, w + 5, 6);
    rect(metal, x - 6, y - 5, w + 12, 4);
    rect(metal, x - 3, y + h, w + 6, 2);
  }
  let grain = 9271;
  const weathering = () => (grain = (Math.imul(grain, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let id = 0; id < 32; id++) {
    c.setTransform(1, 0, 0, 1, (id % 4) * 256, Math.floor(id / 4) * 128);
    rect("#fff", 0, 0, 256, 128);
    if (id === 31) continue;
    if (id < 24) {
      // Sliding doors face the balcony. The ends have staggered, smaller
      // windows, pale render and rain streaks below the sills.
      rect(id % 4 ? "#eeeae1" : "#d1ccbf", 0, 0, 256, 128);
      for (let v = 4; v < 128; v += id % 2 ? 8 : 21) rect("#22181420", 0, v, 256, 1);
      for (let u = 7; u < 224; u += 17 + 21 * weathering()) rect("#4537250b", u, 0, 4 + 21 * weathering(), 128);
      if (id < 8) {
        windowBay(26, 27, 84, 92, id + 3);
        windowBay(154, 29, 61 + (id % 3) * 6, id % 2 ? 59 : 85, id);
      } else {
        if (id % 4 !== 1) windowBay(24 + (id % 3) * 14, 31, id % 2 ? 59 : 38, 42 + (id % 3) * 5, id);
        if (id % 4 !== 0 || id === 12) windowBay(144 + (id % 5) * 6, 25, 64, id % 3 ? 48 : 72, id + 2);
        // Narrow service ducts and the hood of an extractor vent.
        if (id % 3 !== 2) {
          rect("#60595595", 120, 0, 7, 128);
          rect("#d3c9b7", 119, 0, 4, 128);
          rect("#514e48", 101, 53, 14, 12);
          rect("#afa99f", 99, 51, 15, 9);
        }
        if (id % 4 === 0 && id !== 12) {
          rect("#60595587", 161, 49, 44, 36);
          rect("#c5c5ba", 157, 44, 42, 32);
          for (let u = 161; u < 188; u += 3) rect("#595c60", u, 47, 2, 25);
          rect("#e6e1d5", 155, 43, 46, 3);
        }
      }
      const edge = c.createLinearGradient(0, 0, 0, 128);
      edge.addColorStop(0, "#10141be5");
      edge.addColorStop(0.14, "#14192392");
      edge.addColorStop(0.21, "#1719234e");
      edge.addColorStop(0.36, "#221d1a0a");
      edge.addColorStop(0.88, "#19181900");
      edge.addColorStop(1, "#29251c47");
      c.fillStyle = edge;
      c.fillRect(0, 0, 256, 128);
    } else if (id < 28) {
      const pitch = [8, 10, 15, 6][id - 24];
      rect("#cfcec9", 0, 0, 256, 128);
      for (let u = 1; u < 256; u += pitch) {
        rect("#32373c73", u, 0, 2, 128);
        rect("#ffffff94", u + 2, 0, 2, 128);
      }
      for (let v = 3; v < 128; v += id === 26 ? 40 : 8) {
        rect("#252427b0", 0, v, 256, 2);
        rect("#ffffffa3", 0, v - 1, 256, 1);
        for (let x = 1; x < 256; x += pitch) {
          rect(weathering() < 0.46 ? "#ffffff22" : "#191c2417", x, v + 2, Math.min(pitch, 256 - x), 5);
        }
      }
      // Slate weathers in groups of courses rather than independent
      // pixels. Mineral deposits collect downslope in the same channels.
      for (let u = 0; u < 256; u += 4 * pitch) {
        const width = Math.min(3 * pitch, 256 - u);
        rect(weathering() < 0.45 ? "#d8d0b924" : "#30343d22", u, 0, width, 128);
        const wash = c.createLinearGradient(0, 39 + 46 * weathering(), 0, 128);
        wash.addColorStop(0, "#24282700");
        wash.addColorStop(1, "#2428274a");
        c.fillStyle = wash;
        c.fillRect(u, 0, width, 128);
      }
    } else if (id === 29 || id === 30) {
      // Balcony fascias with a perforated lower screen or smoked glazing.
      const opaque = id === 29;
      rect(opaque ? "#bab8af" : "#a5b4b8", 0, 0, 256, 128);
      for (let u = 0; u < 256; u += opaque ? 7 : 51) {
        rect(opaque ? "#413f3c" : "#727a7c", u, 0, opaque ? 4 : 5, 128);
        rect("#f1f1eeb0", u + 4, 0, 1, 128);
      }
      rect("#11182294", 0, 0, 256, 14);
      rect("#1a191d59", 0, 106, 256, 22);
    } else {
      rect("#cfcac0", 0, 0, 256, 128);
      for (let v = 6; v < 128; v += 10) rect("#89877f", 0, v, 256, 2);
      rect("#393939", 98, 71, 60, 38);
      for (let v = 74; v < 108; v += 7) rect("#968e7d", 99, v, 58, 3);
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

type Point = [x: number, y: number, z: number];

function streetLines(positions: number[], colors: number[], uv: number[], indices: number[]) {
  const poles = streetPoles();
  const paint = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0),
    across = new THREE.Vector3(1, 0, 0);
  function tube(a: THREE.Vector3, b: THREE.Vector3, radius: number, color: string, endRadius = radius, sides = 6) {
    const axis = b.clone().sub(a).normalize();
    const u = axis
      .clone()
      .cross(Math.abs(axis.y) > 0.9 ? across : up)
      .normalize();
    const v = axis.clone().cross(u);
    const start = positions.length / 3;
    paint.set(color);
    for (let k = 0; k < sides; k++) {
      const angle = (Math.PI * 2 * k) / sides;
      const offset = u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(v, Math.sin(angle));
      for (const point of [a, b]) {
        const r = point === a ? radius : endRadius;
        positions.push(point.x + offset.x * r, point.y + offset.y * r, point.z + offset.z * r);
        colors.push(paint.r, paint.g, paint.b);
        uv.push(0.875, 0.0625);
      }
      const left = start + k * 2,
        right = start + ((k + 1) % sides) * 2;
      indices.push(left, right, left + 1, left + 1, right, right + 1);
    }
  }
  // A bundled circuit is wide enough to hold its contour on a long-lens
  // pan. Avoid drawing individual subpixel strands on top of one another.
  function cable(start: THREE.Vector3, end: THREE.Vector3, sag: number) {
    let a = start;
    for (let k = 1; k <= 6; k++) {
      const t = k / 6;
      const b = start.clone().lerp(end, t);
      b.y -= 4 * sag * t * (1 - t);
      tube(a, b, 0.027, "#474b4e");
      a = b;
    }
  }
  const steel = "#555759",
    alloy = "#a5a69d";
  function connect(source: THREE.Vector3, drop: NonNullable<ReturnType<typeof serviceDrop>>) {
    const entry = new THREE.Vector3(drop.x, drop.y, drop.z);
    cable(source, entry, 0.32);
    tube(entry.clone().addScaledVector(up, -0.11), entry, 0.104, steel);
  }
  for (const [i, p] of poles.entries()) {
    const next = poles[i + 1],
      direction = next ?? poles[i - 1];
    const base = new THREE.Vector3(p.x, 0, p.z);
    const tangent = new THREE.Vector3(direction.x - p.x, 0, direction.z - p.z).normalize();
    const at = (height: number, offset = 0) =>
      base.clone().addScaledVector(up, height).addScaledVector(tangent, offset);
    tube(base, at(p.height), 0.169, "#97948e", 0.104, 9);
    const h = p.cable;
    for (const y of [h - 1.14, h, p.height - 0.32]) tube(at(y - 0.068), at(y + 0.068), 0.151, steel);
    tube(at(h - 0.17, -0.36), at(h - 0.17, 0.36), 0.063, steel);
    if (i % 3 === 1) {
      // A transformer sits off the pole on a bracket with two dark rims.
      tube(at(h + 0.17), at(h + 0.17, 0.86), 0.11, steel);
      tube(at(h + 0.21, 0.49), at(h + 1.12, 0.49), 0.3, alloy, 0.3, 10);
      for (const y of [h + 0.24, h + 1.08]) tube(at(y, 0.49), at(y + 0.09, 0.49), 0.327, steel);
    }
    if (next) cable(at(h), new THREE.Vector3(next.x, next.cable, next.z), 0.48 + (i % 3) * 0.09);
    if (p.drop) connect(at(h - 0.17), p.drop);
  }
  // The front row is fed from the existing line on the racecourse side.
  for (const p of boundaryPoles()) {
    if (p.s < 1260 || p.s > 1510) continue;
    const drop = serviceDrop(p.x, p.z);
    if (!drop) continue;
    const tap = new THREE.Vector3(p.x, p.height - 3.28, p.z);
    tube(tap.clone().addScaledVector(up, -0.09), tap.clone().addScaledVector(up, 0.09), 0.174, steel);
    tube(tap.clone().addScaledVector(up, -0.61), tap.clone().addScaledVector(up, -0.38), 0.167, alloy);
    connect(tap, drop);
  }
}

// The public lanes behind the trees lie on the flat part of the terrain.
// Keep the paving, kerbs and garden walls in the same draw as the houses.
// Leave the copse between the two cul-de-sacs untouched.
function streetPaving(positions: number[], colors: number[], uv: number[], indices: number[]) {
  const trees = racePlantings().filter(p => p.x < 30 && 0.8 * p.z - 0.6 * p.x > 306);
  const houses = boundaryHouses().filter(p => 0.8 * p.z - 0.6 * p.x > 300);
  function panel(p0: Point, p1: Point, p2: Point, p3: Point | null, color: string, shade = 1, tile = 31) {
    const start = positions.length / 3;
    const paint = new THREE.Color(color);
    const corner = ([a, h, b]: Point, light: number, u: number, v: number) => {
      const x = 0.8 * a - 0.6 * b,
        z = 0.6 * a + 0.8 * b;
      positions.push(x, h, z);
      // Bake the ambient shade of the tree line into the lower garden.
      if (b <= 386) {
        let open = 1;
        for (const tree of trees) {
          const canopy = tree.height * 0.46 + 1;
          const r2 = (x - tree.x) ** 2 + (z - tree.z) ** 2;
          open = Math.min(open, r2 / (canopy * canopy));
        }
        if (b < 365 && h < 1.5) {
          // The sunlit lane widens into dark parking aprons under the
          // eaves. Measure distance to each actual wall, not its centre.
          for (const house of houses) {
            const dx = x - house.x,
              dz = z - house.z;
            if (dx * dx + dz * dz > 144) continue;
            const c = Math.cos(house.angle),
              s = Math.sin(house.angle);
            const du = Math.max(0, Math.abs(c * dx - s * dz) - house.width / 2);
            const dv = Math.max(0, Math.abs(s * dx + c * dz) - house.depth / 2);
            open = Math.min(open, (du * du + dv * dv) * 0.066);
          }
        }
        light *= 0.32 + 0.68 * open;
      }
      colors.push(paint.r * light, paint.g * light, paint.b * light);
      if (tile === 31) uv.push(0.875, 0.0625); // White atlas swatch.
      else uv.push(((tile % 4) + 0.02 + 0.96 * u) / 4, 1 - (Math.floor(tile / 4) + 0.96 - 0.92 * v) / 8);
    };
    corner(p0, shade, 0, 0);
    corner(p1, 1, p3 ? 0 : 0.5, 1);
    corner(p2, p3 ? 1 : shade, 1, p3 ? 1 : 0);
    indices.push(start, start + 1, start + 2);
    if (p3) {
      corner(p3, shade, 1, 0);
      indices.push(start, start + 2, start + 3);
    }
  }
  function face(
    u: number,
    end: number,
    v: number,
    y: number,
    back: number,
    top: number,
    color: string,
    shade = 1,
    bend = 0,
    tile = 31
  ) {
    panel([u, y, v], [u, top, back], [end, top, back + bend], [end, y, v + bend], color, shade, tile);
  }
  // The rear lane is largely hidden in a low shot. From the stands
  // most of the visible ground is between the two nearer rows instead.
  for (const lane of gardenLanes) {
    for (let i = 1; i < lane.length; i++) {
      const [a, b] = lane[i - 1],
        [end, far] = lane[i];
      const steps = Math.ceil((end - a) / 2.8);
      const bend = (far - b) / steps;
      for (let j = 0; j < steps; ++j) {
        const u = a + (j * (end - a)) / steps,
          last = a + ((j + 1) * (end - a)) / steps;
        const v = b + j * bend;
        const concrete = Math.sin(u * 0.31) < 0 ? "#605d56" : "#5b605e";
        face(u, last, v - 14, 0.04, v - 7, 0.055, "#555c43", 0.67, bend);
        face(u, last, v - 7, 0.055, v - 1.96, 0.11, concrete, 0.48, bend);
        face(u, last, v - 1.96, 0.11, v - 1.75, 0.06, "#86867f", 0.8, bend);
        face(u, last, v - 1.75, 0.06, v + 1.75, 0.06, "#4d5051", 0.79, bend);
        face(u, last, v + 1.75, 0.06, v + 1.96, 0.11, "#898980", 0.7, bend);
        face(u, last, v + 1.96, 0.11, v + 6, 0.07, concrete, 1.22, bend);
        face(u, last, v + 6, 0.07, v + 10.5, 0.04, "#55583f", 0.79, bend);
      }
    }
  }
  for (const [u, v, width, rise] of parkingBays) {
    const left = u - width / 2,
      right = u + width / 2;
    const foot = v - 2.6,
      back = v + 2.6;
    const eave = 2.07 + 0.69 * rise,
      peak = eave + rise,
      trim = "#414448";
    if (rise > 0.8) {
      // An enclosed garage has a gable vent, a shaded end wall and a
      // projecting bargeboard. The entrance faces away from the course.
      const render = rise > 1 ? "#c9b99e" : "#bfc6c3";
      panel([left, eave, foot], [left, eave, back], [u, peak, back], [u, peak, foot], "#495467", 0.78, 25);
      panel([right, eave, back], [right, eave, foot], [u, peak, foot], [u, peak, back], "#495467", 0.78, 25);
      panel([left, eave, foot], [u, peak, foot], [right, eave, foot], null, render, 0.8, 28);
      for (const [a, b, y, t] of [
        [left, u, eave, peak],
        [u, right, peak, eave],
      ]) {
        const v = foot - 0.08;
        panel([a, y - 0.09, v], [a, y + 0.06, v], [b, t + 0.06, v], [b, t - 0.09, v], "#cccac0");
      }
      face(left + 0.14, right - 0.14, foot + 0.18, 0.02, foot + 0.18, eave, render, 0.59, 0, 10);
      face(left, right, foot, eave - 0.14, foot, eave, trim);
      for (const sign of [-1, 1]) {
        const a = u + sign * (width / 2 - 0.14),
          b = v - sign * 2.42,
          c = v + sign * 2.42;
        panel([a, 0.02, b], [a, eave, b], [a, eave, c], [a, 0.02, c], render, 0.61, 12);
      }
    } else {
      face(left, right, foot, eave, back, peak, rise > 0.4 ? "#637583" : "#837c6d", 0.63, 0, 26);
      face(left, right, foot, eave - 0.17, foot, eave, trim);
      face(left, right, foot + 0.13, 0.13, back, 0.13, "#343737", 0.48);
      for (const post of [left + 0.12, right - 0.22]) {
        face(post, post + 0.1, foot + 0.14, 0.04, foot + 0.14, eave, trim);
        face(post, post + 0.1, back - 0.16, 0.04, back - 0.16, peak - 0.02, trim);
      }
    }
    const wall = 1.28 - 0.46 * rise;
    face(left - 0.59, right + 0.44, foot - 0.21, 0.02, foot - 0.21, wall, "#827e75", 0.33);
    face(left - 0.59, right + 0.44, foot - 0.21, wall, foot, wall, "#a6a598");
    for (const post of [left - 0.55, right + 0.17])
      face(post, post + 0.22, foot - 0.29, 0.02, foot - 0.29, wall + 0.12, "#999389", 0.42);
  }
  for (const [start, end] of [
    [-65, 90],
    [116, 270],
  ]) {
    face(start, end, 386.5, 0.06, 391.5, 0.06, "#404342", 0.52);
    face(start, end, 391.5, 0.06, 392, 0.13, "#78776e");
    face(start, end, 386, 0.13, 386.5, 0.06, "#78776e");
    for (let u = start; u < end; u += 15) {
      const last = Math.min(u + 15, end);
      const concrete = Math.sin(u) < 0 ? "#565550" : "#4c504e";
      // The edge of the driveway is in shade under the eaves. Break
      // the long strip of verge into gardens with deeper shade at the walls.
      face(u, last, 392, 0.13, 406, 0.04, concrete, 1.32);
      for (let a = u; a < last; a += 2.5) {
        const edge = Math.min(a + 2.5, last);
        face(a, edge, 365, 0.04, 371, 0.06, "#545e41", 0.55);
        face(a, edge, 371, 0.06, 378, 0.07, "#485634", 1.25);
        face(a, edge, 378, 0.07, 386, 0.13, "#363b32", 1.95);
      }
      const length = Math.min(u + 9 + Math.sin(0.21 * u), last);
      const height = 1.1 + Math.sin(u) * 0.21;
      face(u, length, 385.7, height, 385.7, 0.12, concrete, 1.5);
      face(u, length, 385.46, height, 385.7, height, "#95958a");
      face(u, length, 385.46, 0.12, 385.46, height, concrete, 0.45);
      for (let post = u; post < length; post += 2.5 + 0.4 * Math.cos(u))
        face(post, post + 0.19, 385.33, 0.12, 385.33, height + 0.06, "#93958b", 0.34);
      // A taller jamb carries a recessed letter slot beside the drive.
      face(length - 0.58, length, 385.28, 0.12, 385.28, height + 0.27, "#a7a499", 0.34);
      face(length - 0.51, length - 0.06, 385.2, height - 0.09, 385.2, height + 0.06, "#333736");
    }
  }
}

// Use one static mesh for the whole street. The gables, eaves and balcony
// returns share the wall atlas and need no per-frame updates.
/** The narrow lane beyond the planting remains visible between trunks.
 * Share the housing atlas and bake the shade along the wall and kerb. */
function gardenEdges(positions: number[], colors: number[], uv: number[], indices: number[]) {
  for (const side of [0, 3]) {
    for (const { x, z, dx, dz, width, entrance, height, road } of vergeGardens(side)) {
      const strip = (
        start: number,
        end: number,
        front: number,
        rear: number,
        low: number,
        high: number,
        tint: string,
        shade: number,
        screen = false
      ) => {
        const color = new THREE.Color(tint);
        const base = positions.length / 3;
        const point = (u: number, v: number, y: number, light: number, a: number, b: number) => {
          positions.push(x + dx * u - dz * v, y, z + dz * u + dx * v);
          colors.push(color.r * light, color.g * light, color.b * light);
          if (screen) uv.push((1.02 + 0.96 * a) / 4, (0.05 + 0.9 * b) / 8);
          else uv.push(0.875, 0.0625);
        };
        point(start, front, low, shade, 0, 0);
        point(start, rear, high, 1, 0, 1);
        point(end, rear, high, 1, 1, 1);
        point(end, front, low, shade, 1, 0);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      const top = height + 0.07;
      strip(0, width, 0, 0, -0.06, height, height > 1.1 ? "#797b75" : "#918d81", 0.23);
      strip(0, width, -0.08, -0.08, height, top, "#abaea7", 0.48);
      strip(0, width, -0.08, 0.28, top, top, "#b4b5ac", 0.9);
      if (height < 1.05) strip(0.15, width - 0.15, 0.08, 0.08, top, top + 0.69, "#8b958f", 0.68, true);
      strip(0, width, -1.5, 0, 0.025, 0.025, "#354132", 1.9);
      strip(width, width + entrance, -1.5, road, 0.023, 0.023, "#86847c", 0.56);
      strip(0, width + entrance, road, road + 5.1, 0.021, 0.021, "#737574", 0.64);
    }
  }
}

export function courseHousingGeometry() {
  const positions: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    triangles: number[] = [];
  const roofColors = ["#484a49", "#714f43", "#81837f", "#495d78", "#5d5d5c", "#41545e", "#89695b"];
  const render = ["#e0d7c8", "#d9cbbd", "#ad9182", "#bbc3c3", "#ece1cd", "#a39c96"];
  const drain = new THREE.Color("#686465"),
    ledge = new THREE.Color("#cac8bd");
  let state = 1067;
  const random = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 4294967296;
  for (const { x, z, angle, width, depth, rise, height, shade } of boundaryHouses()) {
    const cos = Math.cos(angle),
      sin = Math.sin(angle);
    const paint = new THREE.Color(render[Math.floor(random() * render.length)]);
    // Roof colour is independent of the glass screen and awning style.
    const slate = new THREE.Color(
      roofColors[Math.floor((shade + width * 0.35) * roofColors.length) % roofColors.length]
    );
    const soffit = slate.clone().multiplyScalar(0.34);
    const w = width / 2,
      d = depth / 2;
    function panel(tile: number, color: THREE.Color, a: Point, b: Point, c: Point, e?: Point, taper = 0) {
      const base = positions.length / 3;
      function corner([u, y, v]: Point, s: number, t: number) {
        positions.push(x + cos * u + sin * v, y, z - sin * u + cos * v);
        // Retain the darker layer of tiles above the gutter and the cool
        // occlusion at street level after the smaller textures mip away.
        const tiles = tile >= 24 && tile < 28;
        const exposure = tiles ? 0.76 + 0.43 * t : tile < 24 ? 0.43 + 0.57 * THREE.MathUtils.smoothstep(y, 0, 5.1) : 1;
        colors.push(color.r * exposure, color.g * exposure, color.b * (0.06 + 0.94 * exposure));
        uv.push(((tile % 4) + 0.014 + 0.972 * s) / 4, 1 - (Math.floor(tile / 4) + 0.975 - 0.95 * t) / 8);
      }
      corner(a, 0, 0);
      corner(b, 1, 0);
      corner(c, e ? 1 - taper : 0.5, 1);
      triangles.push(base, base + 1, base + 2);
      if (e) {
        corner(e, taper, 1);
        triangles.push(base, base + 2, base + 3);
      }
    }
    function box(
      u: number,
      y: number,
      v: number,
      dx: number,
      dy: number,
      dz: number,
      color: THREE.Color,
      faceTile = 31
    ) {
      const l = u - dx / 2,
        r = u + dx / 2,
        b = y - dy / 2,
        t = y + dy / 2,
        f = v + dz / 2,
        k = v - dz / 2;
      panel(faceTile, faceTile === 31 ? color : ledge, [l, b, f], [r, b, f], [r, t, f], [l, t, f]);
      panel(31, color, [r, b, k], [l, b, k], [l, t, k], [r, t, k]);
      panel(31, color, [r, b, f], [r, b, k], [r, t, k], [r, t, f]);
      panel(31, color, [l, b, k], [l, b, f], [l, t, f], [l, t, k]);
      panel(31, color, [l, t, f], [r, t, f], [r, t, k], [l, t, k]);
      panel(31, color, [l, b, k], [r, b, k], [r, b, f], [l, b, f]);
    }
    const floors = height > 7.65 ? 3 : 2;
    const storey = height / floors;
    const deck = height - storey;
    // Where the top storey steps back the terrace occupies the exposed
    // lower roof, rather than hanging a balcony from the recessed wall.
    const setback = floors === 3 || (shade < 0.3 && width > 7.2) ? 1.2 + 0.7 * shade : 0;
    const front = d - setback;
    const inset = 0.055 + 0.12 * shade;
    for (let i = 0; i < floors; i++) {
      const y = i * storey,
        t = y + storey,
        top = i === floors - 1;
      const face = top ? front : d;
      const facade = paint.clone().multiplyScalar(i === 0 ? 0.72 : top ? 1.0 : 0.85);
      if (i === 0 && shade > 0.41) facade.lerp(slate, 0.14 + 0.31 * (shade - 0.41));
      const end = () => 8 + Math.floor(random() * 16);
      const siding = top && setback ? facade.clone().lerp(slate, 0.34) : facade;
      const door = Math.floor(random() * 8);
      // Keep the reveal in shadow behind the balcony. Concrete piers
      // project enough to retain a dark return at oblique angles.
      const recess = top ? inset : 0;
      panel(
        door,
        top ? facade.clone().multiplyScalar(0.72) : facade,
        [-w, y, face - recess],
        [w, y, face - recess],
        [w, t, face - recess],
        [-w, t, face - recess]
      );
      panel(end(), siding, [w, y, -d], [-w, y, -d], [-w, t, -d], [w, t, -d]);
      panel(end(), siding, [w, y, face], [w, y, -d], [w, t, -d], [w, t, face]);
      panel(end(), siding, [-w, y, -d], [-w, y, face], [-w, t, face], [-w, t, -d]);
    }
    box(0, -0.16, 0, width + 0.19, 1.12, depth + 0.19, drain);
    for (const sign of [-1, 1]) {
      box(sign * (w - 0.14), deck / 2, d + 0.07, 0.092, deck, 0.091, drain);
      box(sign * (w - 0.12), height - storey / 2, front - inset / 2, 0.24, storey, inset + 0.08, paint);
    }
    const flat = height > 8.7 && rise < 1.74;
    const across = depth > width * 1.24 && rise < 2.28;
    const span = w + 0.46,
      run = d + 0.54 - setback / 2,
      center = -setback / 2;
    const peak = height + (flat ? 0.23 : rise);
    const hip = random() < 0.57;
    const a = across ? run : span,
      b = across ? span : run;
    const ridge = hip ? Math.max(0.62, b - a * (0.51 + 0.33 * random())) : b;
    const tile = 24 + Math.floor(random() * 4);
    // Turn the ridge independently of the house. Rotate the eaves, trim
    // and hip caps together and keep them within the clear plot radius.
    function roof(u: number, y: number, v: number): Point {
      return across ? [v, y, center - u] : [u, y, center + v];
    }
    if (flat) {
      box(0, height + 0.03, center, width + 0.22, 0.37, depth - setback + 0.2, paint);
      box(0, peak, center, width + 0.28, 0.08, depth - setback + 0.26, drain);
      box(-w * 0.48, peak + 0.47, center - 0.9, 1.9, 0.91, 1.1, ledge);
    } else {
      for (const sign of [-1, 1]) {
        panel(
          tile,
          slate,
          roof(a * sign, height, b * sign),
          roof(a * sign, height, -b * sign),
          roof(0, peak, -ridge * sign),
          roof(0, peak, ridge * sign),
          (b - ridge) / (2 * b)
        );
        panel(
          hip ? tile : 28,
          hip ? slate : paint,
          roof(-a * sign, height, b * sign),
          roof(a * sign, height, b * sign),
          roof(0, peak, ridge * sign)
        );
        for (const edge of [-1, 1]) {
          const u = a * edge,
            v = b * sign,
            end = ridge * sign;
          const top = peak + 0.065,
            low = height + 0.065;
          const deep = hip ? 0.082 : 0.028;
          const outer = roof(u, low, v),
            inner = roof(0, top, end);
          const eave = roof(u, low - 0.15, v + deep * sign),
            apex = roof(0, top - 0.15, end + deep * sign);
          const trim = hip ? slate : ledge;
          if (edge === sign) panel(31, trim, outer, inner, apex, eave);
          else panel(31, trim, eave, apex, inner, outer);
        }
      }
      box(0, peak, center, across ? 2 * ridge + 0.1 : 0.24, 0.18, across ? 0.24 : 2 * ridge + 0.1, slate);
      // Gutters follow the long eaves. Their return pipes stand proud of
      // the siding just inside the overhang on each corner.
      const metal = drain.clone().lerp(ledge, shade * 0.67);
      for (const sign of [-1, 1]) {
        const [u, , v] = roof(sign * a, height, 0);
        box(u, height - 0.084, v, across ? b * 2 : 0.14, 0.16, across ? 0.14 : b * 2, metal);
        const pipe = across ? w - 0.22 : w + 0.062;
        const face = sign > 0 ? front : -d;
        const side = across ? face + sign * 0.066 : face - sign * 0.28;
        box(pipe * sign, height / 2 - 0.11, side, 0.11, height - 0.14, 0.12, metal);
      }
    }
    box(0, height - 0.105, center, span * 2, 0.24, run * 2, soffit);
    box(0, deck, 0, width + 0.18, 0.13, depth + 0.18, drain);
    if (shade < 0.37) {
      // Rooftop television aerials break the line of the ridges.
      box(0, peak + 0.75, center, 0.057, 1.54, 0.057, drain);
      box(0, peak + 1.38, center, 1.32, 0.048, 0.054, drain);
      for (const u of [-0.55, 0, 0.55]) box(u, peak + 1.42, center, 0.046, 0.045, 0.59 - u * 0.26, drain);
    }
    const balcony = width * (0.41 + 0.23 * random());
    const u = setback ? 0 : -0.38 * width + balcony / 2;
    const screen = random() < 0.47 ? paint : drain;
    const edge = setback ? w : balcony / 2;
    const projection = setback || 0.85;
    const rail = front + projection,
      mid = front + projection / 2;
    box(u, deck, mid, 2 * edge, 0.18, projection + 0.08, ledge);
    box(u, deck + 0.44, rail, 2 * edge, 0.75, 0.11, screen, shade > 0.42 ? 29 : 30);
    box(u, deck + 1.06, rail, 2 * edge + 0.06, 0.066, 0.11, soffit);
    for (const sign of [-1, 1]) {
      box(u + sign * (edge - 0.06), deck + 0.54, mid, 0.12, 1.04, projection, screen);
    }
    // The slender posts are only visible above the fascia.
    for (let p = u - edge + 1.5; p < u + edge - 0.25; p += 1.5) {
      panel(
        31,
        drain,
        [p, deck + 0.8, rail],
        [p + 0.06, deck + 0.8, rail],
        [p + 0.06, deck + 1.04, rail],
        [p, deck + 1.04, rail]
      );
    }
    if (random() < 0.66) {
      box(w * 0.45, height - 0.67, front + 0.24, width * 0.34, 0.09, 0.67, drain);
      box(w * 0.45, height - 0.75, front + 0.12, width * 0.33, 0.11, 0.4, soffit);
    }
  }
  streetPaving(positions, colors, uv, triangles);
  streetLines(positions, colors, uv, triangles);
  gardenEdges(positions, colors, uv, triangles);
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(triangles);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  computeVertexNormals(geometry);
  return geometry;
}

export function createCourseHousing() {
  const geometry = courseHousingGeometry();
  const map = streetAtlas();
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.87, vertexColors: true });
  return {
    mesh: new THREE.Mesh(geometry, material),
    dispose() {
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
