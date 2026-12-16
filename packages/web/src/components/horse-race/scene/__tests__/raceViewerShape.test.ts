import { expect, it } from "vitest";
import { Vector3 } from "three";
import { raceViewerShape, stance, viewerFoot } from "../raceViewerShape";
import { gestures } from "../spectatorMotion";

it.each([true, false])("keeps the shadow of the camera and newspaper on the coat (detailed=%s)", detailed => {
  // Cameras lift to the face and papers lower towards the waist.
  for (const gesture of ["camera", "paper"] as const) {
    const geometry = raceViewerShape(gesture, detailed);
    const { position, surface } = geometry.attributes;
    const waist: number[] = [],
      chest: number[] = [];
    for (let i = 0; i < surface.count; i++) {
      if (surface.getW(i) !== 1) continue;
      const rest = surface.getX(i),
        raised = surface.getY(i);
      expect(Math.min(rest, raised)).toBeGreaterThan(0);
      expect(Math.max(rest, raised)).toBeLessThanOrEqual(1);
      if (position.getZ(i) < 0.09 || Math.abs(position.getX(i)) > 0.11) continue;
      const y = position.getY(i);
      if (y > 1 && y < 1.1) waist.push(raised - rest);
      if (y > 1.2 && y < 1.26) chest.push(raised - rest);
    }
    expect(waist.length).toBeGreaterThan(0);
    expect(chest.length).toBeGreaterThan(0);
    expect(gesture === "camera" ? Math.min(...waist) : Math.min(...chest)).toBeGreaterThan(0.1);
    if (gesture === "paper") expect(Math.max(...waist)).toBeLessThan(-0.1);
    geometry.dispose();
  }
});

it.each(["cap", "coat", "camera"] as const)("keeps the fingers against the raised %s device", gesture => {
  const geometry = raceViewerShape(gesture, true);
  const position = geometry.getAttribute("position");
  const lift = geometry.getAttribute("lift");
  const surface = geometry.getAttribute("surface");
  for (const phase of [0, 0.5, 1]) {
    // The phone moves up and out. A camera's supporting hand follows
    // the lower-left quadrant of the barrel, not its front element.
    const camera = gesture === "camera";
    const points: Vector3[] = [];
    for (let i = 0; i < position.count; i++) {
      if (surface.getW(i) !== 9 || surface.getY(i) !== -2) continue;
      const tip = new Vector3()
        .fromBufferAttribute(position, i)
        .addScaledVector(new Vector3().fromBufferAttribute(lift, i), phase);
      if (camera) {
        if (tip.z < 0.36 + 0.035 * phase) continue;
        const radius = Math.hypot(tip.x, tip.y - 1.177 - 0.371 * phase);
        expect(Math.abs(radius - 0.044)).toBeLessThan(0.01);
      } else {
        if (tip.z < 0.34 + 0.099 * phase) continue;
        expect(Math.abs(tip.x - (gesture === "cap" ? 0 : 0.063))).toBeLessThan(0.043);
        expect(tip.z - 0.099 * phase).toBeLessThan(0.359);
      }
      points.push(tip);
    }
    expect(points.length).toBeGreaterThanOrEqual(4);
  }
  geometry.dispose();
});

it.each(gestures)("keeps rounded fingertips on %s viewers throughout the lower rows", gesture => {
  for (const detailed of [true, false]) {
    const geometry = raceViewerShape(gesture, detailed);
    const surface = geometry.getAttribute("surface");
    const position = geometry.getAttribute("position");
    const tips: number[] = [];
    for (let i = 0; i < surface.count; i++) {
      if (surface.getW(i) === 9 && surface.getY(i) === -2) tips.push(i);
    }
    const sides = tips.length / 10;
    if (detailed) expect(sides).toBeGreaterThanOrEqual(6);
    else expect(sides).toBe(5);
    for (let i = 0; i < tips.length; i += sides) {
      const diameter = (a: number) =>
        new Vector3()
          .fromBufferAttribute(position, a)
          .distanceTo(new Vector3().fromBufferAttribute(position, a + Math.floor(sides / 2)));
      expect(diameter(tips[i])).toBeLessThan(0.008);
      expect(diameter(tips[i] - 2 * sides)).toBeGreaterThan(0.013);
    }
    geometry.dispose();
  }
});

it.each(["cheer", "clap", "paper"] as const)("bends entire %s sleeve rings and locks the cuff to the palm", gesture => {
  for (const detailed of [false, true]) {
    const geometry = raceViewerShape(gesture, detailed);
    const { surface, color } = geometry.attributes;
    const sleeve = Array.from({ length: surface.count }, (_, i) => i).filter(i => surface.getW(i) === 7);
    const sides = detailed ? 11 : gesture === "paper" ? 9 : 6;
    const rings = detailed ? 15 : 12;
    expect(sleeve.length).toBe(2 * rings * sides);
    for (let offset = 0; offset < sleeve.length; offset += sides) {
      const ring = (offset / sides) % rings;
      const weights = sleeve.slice(offset, offset + sides).map(i => [color.getY(i), color.getZ(i)]);
      expect(weights.every(([u, v]) => u === weights[0][0] && v === weights[0][1])).toBe(true);
      if (ring < 2) expect(weights[0]).toEqual([0, 0]);
      if (ring >= 2 && ring <= rings - 6) {
        // Intermediate bicep and elbow sections must turn progressively.
        const previous = sleeve[offset - sides];
        expect(weights[0][0]).toBeGreaterThan(color.getY(previous));
        expect(weights[0][1]).toBeGreaterThanOrEqual(color.getZ(previous));
      }
      if (ring >= rings - 6) expect(weights[0]).toEqual([1, 1]);
    }
    geometry.dispose();
  }
});

it.each(gestures)("keeps both %s shoes on their own contact patches with the toes turned out", gesture => {
  for (const detailed of [true, false]) {
    const geometry = raceViewerShape(gesture, detailed);
    const { position, surface } = geometry.attributes;
    for (const side of [-1, 1]) {
      const sole = Array.from({ length: position.count }, (_, i) => i).filter(
        i => surface.getW(i) === 0 && side * position.getX(i) > 0 && position.getY(i) < 0.021
      );
      const heights = sole.map(i => position.getY(i));
      expect(Math.min(...heights)).toBeCloseTo(0.01, 6);
      expect(Math.max(...heights)).toBeGreaterThan(0.015);
      for (const build of [0, 1])
        for (const stride of [0, 1]) {
          const foot = viewerFoot(gesture, detailed, build, stride);
          const toe = 0.009 + stance.splay * build;
          const x = sole.map(i => position.getX(i) * side + build * stance.spread - 0.018 + toe * surface.getZ(i));
          const z = sole.map(
            i => position.getZ(i) + side * (stride * stance.stagger - 0.245 - 0.44 * toe * surface.getX(i))
          );
          const mean = (v: number[]) => v.reduce((a, b) => a + b) / v.length;
          expect(mean(x)).toBeCloseTo(foot.x, 4);
          expect(mean(z)).toBeCloseTo(side * foot.z + 0.049, 4);
        }
    }
    geometry.dispose();
  }
});

it.each(gestures)("attaches every %s trouser triangle to a single foot, including across the midline", gesture => {
  const geometry = raceViewerShape(gesture, true);
  const { position, surface } = geometry.attributes;
  const triangles = geometry.getIndex()!;
  const feet = new Set<number>();
  for (let i = 0; i < triangles.count; i += 3) {
    const a = triangles.getX(i);
    if (surface.getW(a) !== 2) continue;
    const leg = surface.getY(a);
    feet.add(leg);
    expect(surface.getY(triangles.getX(i + 1))).toBe(leg);
    expect(surface.getY(triangles.getX(i + 2))).toBe(leg);
    if (Math.abs(position.getX(a)) > 0.04) expect(Math.sign(position.getX(a))).toBe(leg);
  }
  expect(feet).toEqual(new Set([-1, 1]));
  geometry.dispose();
});

it.each([true, false])("keeps the thighs inside the coat through the full hem drop (detailed=%s)", detailed => {
  const geometry = raceViewerShape("coat", detailed);
  const { position, surface } = geometry.attributes;
  const triangles = geometry.getIndex()!;
  const jacket: Vector3[] = [];
  for (let i = 0; i < position.count; i++) {
    if (surface.getW(i) === 1) jacket.push(new Vector3().fromBufferAttribute(position, i));
  }
  const hem = Math.min(...jacket.map(v => v.y));
  const rim = jacket.filter(v => v.y === hem);
  const halfWidth = Math.max(...rim.map(v => v.x));
  const front = Math.max(...rim.map(v => v.z)),
    back = Math.min(...rim.map(v => v.z));
  for (const drop of [0, 0.075, 0.15]) {
    let reach = 0;
    for (let i = 0; i < triangles.count; i += 3) {
      if (surface.getW(triangles.getX(i)) !== 2) continue;
      for (let k = 0; k < 3; k++) {
        const a = new Vector3().fromBufferAttribute(position, triangles.getX(i + k));
        const b = new Vector3().fromBufferAttribute(position, triangles.getX(i + ((k + 1) % 3)));
        if (a.y >= hem - drop || b.y < hem - drop) continue;
        const p = a.lerp(b, (hem - drop - a.y) / (b.y - a.y));
        reach = Math.max(reach, Math.hypot(p.x / halfWidth, (2 * p.z - front - back) / (front - back)));
      }
    }
    expect(reach).toBeGreaterThan(0);
    expect(reach).toBeLessThan(0.9);
  }
  geometry.dispose();
});

it.each([true, false])("keeps the spare hand attached below the cuff as the phone rises (detailed=%s)", detailed => {
  const geometry = raceViewerShape("coat", detailed);
  const { position, lift, surface } = geometry.attributes;
  const cuff: Vector3[] = [],
    hand: Vector3[] = [],
    tips: Vector3[] = [];
  for (let i = 0; i < position.count; i++) {
    const part = surface.getW(i);
    if ((part !== 7 && part !== 9) || position.getX(i) >= 0) continue;
    const point = new Vector3().fromBufferAttribute(position, i);
    (part === 7 ? cuff : hand).push(point);
    if (part === 9 && surface.getY(i) === -2) tips.push(point);
    expect(new Vector3().fromBufferAttribute(lift, i).length()).toBeLessThan(1e-6);
  }
  expect(tips.length).toBe(5 * (detailed ? 7 : 5));
  const edge = Math.min(...cuff.map(v => v.y));
  expect(Math.max(...tips.map(v => v.y))).toBeLessThan(edge - 0.04);
  expect(Math.max(...hand.map(v => v.y))).toBeGreaterThan(edge);
  const gap = Math.min(...cuff.filter(v => v.y < edge + 0.03).flatMap(v => hand.map(h => v.distanceTo(h))));
  expect(gap).toBeLessThan(0.012);
  geometry.dispose();
});

it.each(["cap", "coat"] as const)("holds both faces of the %s phone throughout the lift", gesture => {
  for (const detailed of [true, false]) {
    const geometry = raceViewerShape(gesture, detailed);
    const { position, lift, surface } = geometry.attributes;
    for (const phase of [0, 0.5, 1]) {
      const depths: number[] = [],
        pads: number[] = [];
      const centre = gesture === "cap" ? 0 : 0.063;
      for (let i = 0; i < position.count; i++) {
        const part = surface.getW(i);
        if (part !== 10 && !(part === 9 && surface.getY(i) === -2)) continue;
        if (gesture === "coat" && part === 9 && position.getX(i) < 0) continue;
        const p = new Vector3()
          .fromBufferAttribute(position, i)
          .addScaledVector(new Vector3().fromBufferAttribute(lift, i), phase);
        expect(Math.abs(p.x - centre)).toBeLessThan(0.043);
        const depth = p.z - 0.04 * (p.y - 1.255);
        (part === 10 ? depths : pads).push(depth);
      }
      const front = Math.min(...depths),
        back = Math.max(...depths);
      expect(back - front).toBeCloseTo(0.012, 5);
      const thumbs = pads.filter(d => Math.abs(d - front) < 0.006);
      const fingers = pads.filter(d => Math.abs(d - back) < 0.006);
      expect(thumbs.length).toBe((gesture === "cap" ? 2 : 1) * (detailed ? 7 : 5));
      expect(fingers.length).toBe(4 * thumbs.length);
    }
    geometry.dispose();
  }
});

it.each([true, false])("curves the visor around the brow and anchors the neck below it (detailed=%s)", detailed => {
  const geometry = raceViewerShape("cap", detailed);
  const { position, surface } = geometry.attributes;
  const centre: number[] = [],
    edges: number[] = [],
    neck: number[] = [];
  for (let i = 0; i < position.count; i++) {
    if (surface.getW(i) === 12) neck.push(position.getY(i));
    if (surface.getW(i) !== 6 || surface.getY(i) !== -3) continue;
    const x = Math.abs(position.getX(i));
    if (x < 0.005) centre.push(position.getY(i));
    if (x > 0.09) edges.push(position.getY(i));
  }
  expect(centre.length).toBeGreaterThan(0);
  expect(edges.length).toBeGreaterThan(0);
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  expect(mean(centre) - mean(edges)).toBeGreaterThan(0.01);
  expect(Math.min(...neck)).toBeLessThan(1.42);
  expect(Math.max(...neck)).toBeGreaterThan(1.5);
  geometry.dispose();
});

it.each([true, false])(
  "keeps the shutter under the index finger and the lens inside the hood (detailed=%s)",
  detailed => {
    const geometry = raceViewerShape("camera", detailed);
    const position = geometry.getAttribute("position");
    const lift = geometry.getAttribute("lift");
    const surface = geometry.getAttribute("surface");
    for (const phase of [0, 0.5, 1]) {
      const parts = Array.from({ length: 17 }, () => [] as Vector3[]);
      for (let i = 0; i < position.count; i++) {
        const part = surface.getW(i);
        if (part === 9 && surface.getY(i) !== -2) continue;
        parts[part].push(
          new Vector3()
            .fromBufferAttribute(position, i)
            .addScaledVector(new Vector3().fromBufferAttribute(lift, i), phase)
        );
      }
      const buttons = parts[15].filter(p => p.x < -0.05 && p.y > 1.217 + phase * 0.371);
      const gap = Math.min(...buttons.flatMap(p => parts[9].map(tip => tip.distanceTo(p))));
      expect(gap).toBeLessThan(0.017);
      const glass = parts[16],
        edge = Math.max(...parts[11].map(p => p.z));
      expect(glass.length).toBeGreaterThanOrEqual(40);
      expect(edge - Math.max(...glass.map(p => p.z))).toBeCloseTo(0.023, 4);
    }
    geometry.dispose();
  }
);

it.each([true, false])("keeps portrait coordinates aligned with the nose and jaw (detailed=%s)", detailed => {
  const geometry = raceViewerShape("cheer", detailed);
  const position = geometry.getAttribute("position");
  const surface = geometry.getAttribute("surface");
  let nose = -Infinity,
    brow = -Infinity,
    chin = Infinity;
  for (let i = 0; i < position.count; i++) {
    if (surface.getW(i) !== 3) continue;
    const y = position.getY(i);
    expect(surface.getY(i)).toBeCloseTo((1.595 - y) / 0.101, 5);
    if (surface.getZ(i) < 0.99) continue;
    if (y > 1.54 && y < 1.57) nose = Math.max(nose, position.getZ(i));
    if (y > 1.59) brow = Math.max(brow, position.getZ(i));
    chin = Math.min(chin, y);
  }
  expect(nose - brow).toBeGreaterThan(0.017);
  expect(nose - brow).toBeLessThan(0.035);
  expect(chin).toBeCloseTo(1.49, 2);
});

it.each([true, false])("curves the underside of the jaw back into the throat (detailed=%s)", detailed => {
  const geometry = raceViewerShape("clap", detailed);
  const { position, surface } = geometry.attributes;
  let floor = -Infinity,
    width = 0,
    throat = -Infinity,
    lobe = 0;
  for (let i = 0; i < position.count; i++) {
    const part = surface.getW(i),
      y = position.getY(i);
    if (part === 3 && y < 1.494) {
      floor = Math.max(floor, position.getZ(i));
      width = Math.max(width, Math.abs(position.getX(i)));
    }
    if (part === 12 && y > 1.438 && y < 1.47) throat = Math.max(throat, position.getZ(i));
    if (part === 0 && y > 1.51 && y < 1.55) lobe = Math.max(lobe, Math.abs(position.getX(i)));
  }
  expect(width).toBeGreaterThan(0.012);
  expect(width).toBeLessThan(0.027);
  expect(floor - throat).toBeGreaterThan(0.011);
  expect(floor - throat).toBeLessThan(0.04);
  expect(lobe).toBeGreaterThan(0.074);
  expect(lobe).toBeLessThan(0.089);
  geometry.dispose();
});

it.each([true, false])("tucks the back of the jaw inside the nape beneath short hair (detailed=%s)", detailed => {
  const geometry = raceViewerShape("cheer", detailed);
  const { position, surface } = geometry.attributes;
  let jaw = Infinity,
    nape = Infinity;
  for (let i = 0; i < position.count; i++) {
    if (surface.getZ(i) > -0.9) continue;
    const y = position.getY(i),
      part = surface.getW(i);
    if (part === 3 && y > 1.505 && y < 1.533) jaw = Math.min(jaw, position.getZ(i));
    if (part === 12 && y > 1.47) nape = Math.min(nape, position.getZ(i));
  }
  // Keep enough overlap to turn the head without exposing a ledge,
  // but still let the skull round out behind the ear.
  expect(jaw - nape).toBeGreaterThan(0.01);
  expect(jaw - nape).toBeLessThan(0.03);
  geometry.dispose();
});

it.each(["coat", "paper"] as const)("wraps the terrace %s scarf below the jaw and over the chest", gesture => {
  const geometry = raceViewerShape(gesture, false);
  const { surface, position } = geometry.attributes;
  const sides = new Set<number>();
  let ends = 0,
    collar = -Infinity,
    jacket = -Infinity;
  for (let i = 0; i < position.count; i++) {
    const part = surface.getW(i),
      y = position.getY(i);
    if (part === 1) jacket = Math.max(jacket, y);
    if (part !== 5) continue;
    if (y < 1.16) ends++;
    if (y > 1.4 && Math.abs(position.getX(i)) > 0.06) sides.add(Math.sign(position.getX(i)));
    collar = Math.max(collar, y);
  }
  expect(sides.size).toBe(2);
  expect(collar).toBeGreaterThan(jacket);
  expect(collar).toBeLessThan(1.47);
  expect(ends).toBeGreaterThan(0);
  geometry.dispose();
});

it.each(gestures)("anchors the %s haircut to the skull as the wearer leans forward", gesture => {
  for (const detailed of [true, false]) {
    const geometry = raceViewerShape(gesture, detailed);
    const surface = geometry.getAttribute("surface");
    const position = geometry.getAttribute("position");
    const centres = new Set<number>();
    let brow = -Infinity,
      side = 0,
      locks = 0;
    for (let i = 0; i < position.count; i++) {
      const part = surface.getW(i);
      if (part === 3 && Math.abs(position.getY(i) - 1.596) < 0.001 && surface.getZ(i) > 0.99) {
        brow = position.getZ(i);
      } else if (part === 4 || part === 13) {
        centres.add(surface.getY(i));
        if (part === 13) locks++;
      } else if (part === 0 && position.getY(i) > 1.51 && Math.abs(position.getX(i)) > 0.075) {
        if (surface.getX(i) !== Math.sign(position.getX(i))) throw new Error("Mirrored ear");
        side += surface.getX(i);
      }
    }
    expect(centres.size).toBe(1);
    expect(brow - [...centres][0]).toBeCloseTo(0.106, 2);
    expect(side).toBe(0);
    expect(locks > 0).toBe(detailed);
    geometry.dispose();
  }
});

it.each(gestures)("turns the %s viewer about one neck joint inside the collar and skull", gesture => {
  for (const detailed of [true, false]) {
    const geometry = raceViewerShape(gesture, detailed);
    const { position, surface, lift } = geometry.attributes;
    const pivots = new Set<number>();
    let centre = 0,
      width = 0,
      front = -Infinity,
      back = Infinity,
      nape = 0;
    for (let i = 0; i < position.count; i++) {
      const part = surface.getW(i),
        y = position.getY(i);
      if ((part === 0 && y > 1.51) || [3, 4, 6, 12, 13].includes(part)) pivots.add(lift.getX(i));
      if (part === 4) centre = surface.getY(i);
      if (part !== 12) continue;
      if (surface.getZ(i) < -0.9) nape = Math.max(nape, y);
      if (y < 1.43 || y > 1.47) continue;
      width = Math.max(width, Math.abs(position.getX(i)));
      front = Math.max(front, position.getZ(i));
      back = Math.min(back, position.getZ(i));
    }
    expect(pivots.size).toBe(1);
    const pivot = [...pivots][0];
    expect(centre - pivot).toBeCloseTo(0.023, 4);
    expect(Math.abs(pivot - (front + back) / 2)).toBeLessThan(0.005);
    expect(front - back).toBeGreaterThan(0.11);
    expect(width).toBeGreaterThan(0.055);
    expect(width).toBeLessThan(0.066);
    expect(nape).toBeGreaterThan(1.522);
    geometry.dispose();
  }
});

it.each(gestures)("lights the %s sleeves using the normals of the raised pose", gesture => {
  const geometry = raceViewerShape(gesture, true);
  const position = geometry.getAttribute("position");
  const surface = geometry.getAttribute("surface");
  const lift = geometry.getAttribute("lift");
  const resting = geometry.getAttribute("normal").clone();
  for (let i = 0; i < position.count; i++) {
    position.setXYZ(
      i,
      position.getX(i) + lift.getX(i),
      position.getY(i) + lift.getY(i),
      position.getZ(i) + lift.getZ(i)
    );
  }
  geometry.computeVertexNormals();
  const raised = geometry.getAttribute("normal");
  const reference = new Vector3(),
    packed = new Vector3();
  let changed = 0,
    maxError = 0;
  for (let i = 0; i < position.count; i++) {
    if (surface.getW(i) !== 7) continue;
    packed.fromBufferAttribute(surface, i);
    reference.fromBufferAttribute(raised, i);
    maxError = Math.max(maxError, packed.distanceTo(reference));
    if (packed.dot(reference.fromBufferAttribute(resting, i)) < 0.99) changed++;
  }
  expect(changed).toBeGreaterThan(10);
  expect(maxError).toBeLessThan(0.0001);
});

it.each([true, false])("mirrors both raised fists and keeps their wrists inside the cuffs (detailed=%s)", detailed => {
  const geometry = raceViewerShape("cheer", detailed);
  const { position, surface, lift } = geometry.attributes;
  for (const fraction of [0, 0.5, 1]) {
    const heights: number[] = [];
    for (const side of [-1, 1]) {
      const hands: Vector3[] = [],
        sleeves: Vector3[] = [];
      for (let i = 0; i < position.count; i++) {
        const part = surface.getW(i);
        if ((part !== 7 && part !== 9) || position.getX(i) * side < 0) continue;
        const p = new Vector3()
          .fromBufferAttribute(position, i)
          .addScaledVector(new Vector3().fromBufferAttribute(lift, i), fraction);
        (part === 9 ? hands : sleeves).push(p);
      }
      const gap = Math.min(...sleeves.map(p => Math.min(...hands.map(h => h.distanceTo(p)))));
      expect(gap).toBeLessThan(0.025);
      heights.push(Math.max(...hands.map(h => h.y)));
    }
    expect(heights[0]).toBeCloseTo(heights[1], 5);
    expect(heights[0]).toBeCloseTo(1.448 + 0.529 * fraction, 1);
  }
  geometry.dispose();
});
