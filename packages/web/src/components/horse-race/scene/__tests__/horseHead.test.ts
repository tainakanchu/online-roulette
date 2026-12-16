import { expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  corneaDepth,
  EYE,
  faceFringe,
  HEAD_SIDES,
  headShape,
  headSurface,
  horseEye,
  jawRelease,
  lidProfile,
  mouthLine,
  NECK_ANGLE,
  NECK_ROOT,
  neckShape,
  NOSTRIL,
  nostrilFlare,
  nostrilShape,
} from "../horseAnatomy";
import { shapeRacehorse } from "../horseMuscles";
import { BIT_RING, fitBridle, Reins } from "../horseTack";

vi.mock("three/examples/jsm/utils/BufferGeometryUtils.js", () => ({}));

it.each([0, 47, 3303216448, 0xffffffff])(
  "keeps the jaw full below the eye and the short bridge narrower than the muzzle, seed %i",
  seed => {
    const head = headShape(seed),
      face = headSurface(head);
    const depth = (x: number) => face.rim(x, 0).y - face.rim(x, Math.PI).y;
    const tip = head.getAttribute("position").getX(head.getAttribute("position").count - 1);
    expect(tip - EYE.x).toBeLessThan(0.5);
    expect(depth(EYE.x)).toBeGreaterThan(0.37);
    expect(depth(0.309)).toBeGreaterThan(0.325);
    expect(depth(0.408)).toBeGreaterThan(depth(0.475));
    expect(depth(0.475)).toBeGreaterThan(depth(0.526));
    expect(depth(0.46)).toBeGreaterThan(0.221);
    expect(depth(0.61)).toBeGreaterThan(depth(0.46));
    expect(face.flank(EYE.x, 0)).toBeGreaterThan(face.flank(0.61, 0));
    expect(face.flank(0.61, 0)).toBeGreaterThan(face.flank(0.46, 0));
    head.dispose();
  }
);

it.each([0, 0xffffffff])("頬下の咬筋に丸みがあり、下顎は鼻革の手前で細くなる（%i）", seed => {
  const head = headShape(seed),
    face = headSurface(head);
  const width = (y: number) => face.flank(0.202, y);
  expect(width(-0.104) - width(-0.047)).toBeGreaterThan(0.01);
  expect(width(-0.104) - width(-0.16)).toBeGreaterThan(0.015);
  const underside = (x: number) => face.rim(x, Math.PI).y;
  expect(underside(0.475) - underside(0.357)).toBeGreaterThan(0.065);
  expect(underside(0.357) - underside(EYE.x)).toBeGreaterThan(0.04);
  head.dispose();
});

it.each([0, 255 << 4, 255 << 21, 0xffffffff])("下顎の左右に厚みがあり、頬から口角まで折れ目がない（%i）", seed => {
  const head = headShape(seed),
    face = headSurface(head);
  const p = head.getAttribute("position");
  // Ten millimetres above the lowest point, the jaw is still broad
  // behind the cheekpiece. Its two branches narrow towards the bit.
  const breadth = (x: number) => face.flank(x, face.rim(x, Math.PI).y + 0.01);
  expect(breadth(0.255)).toBeGreaterThan(0.057);
  expect(breadth(0.36)).toBeGreaterThan(0.048);
  expect(breadth(0.46)).toBeLessThan(breadth(0.36));
  const slope = (i: number) => Math.atan2(p.getY(i) - p.getY(i - HEAD_SIDES), p.getX(i) - p.getX(i - HEAD_SIDES));
  let turn = 0;
  for (let i = HEAD_SIDES / 2; i < p.count; i += HEAD_SIDES) {
    if (p.getX(i) < 0.23 || p.getX(i) > 0.5) continue;
    turn = Math.max(turn, Math.abs(slope(i + HEAD_SIDES) - slope(i)));
  }
  expect(turn).toBeLessThan(0.11);
  head.dispose();
});

it.each([0, 0xffffffff])("頬骨の下にくぼみがあり、左右の咬筋に同じ角度で光が当たる（%i）", seed => {
  const head = headShape(seed),
    face = headSurface(head);
  const p = head.getAttribute("position"),
    n = head.getAttribute("normal");
  // The facial crest runs forward and down to a ledge over the cheek.
  expect(face.flank(0.31, -0.025) - face.flank(0.31, -0.065)).toBeGreaterThan(0.01);
  expect(face.flank(0.245, -0.004) - face.flank(0.245, -0.052)).toBeGreaterThan(0.005);
  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  let agreement = 1;
  for (let row = 0; row < p.count; row += HEAD_SIDES) {
    if (p.getX(row) < 0.07 || p.getX(row) > 0.45) continue;
    for (let j = 1; j < HEAD_SIDES / 2; ++j) {
      a.fromBufferAttribute(n, row + j);
      b.fromBufferAttribute(n, row + HEAD_SIDES - j);
      b.z *= -1;
      agreement = Math.min(agreement, a.dot(b));
    }
  }
  expect(agreement).toBeGreaterThan(0.9999);
  head.dispose();
});

it("額と頬の個体差が大きくても正面から眼窩の縁が見え、鼻梁の断面が折り返さない", () => {
  for (let variant = 0; variant < 16; ++variant) {
    const seed =
      (variant & 1 ? 255 << 4 : 0) |
      (variant & 2 ? 255 << 13 : 0) |
      (variant & 4 ? 255 << 21 : 0) |
      (variant & 8 ? 7 << 29 : 0);
    const head = headShape(seed),
      s = headSurface(head);
    const p = head.getAttribute("position");
    let step = Infinity;
    for (let i = 0; i < p.count; ++i) {
      if (i % HEAD_SIDES < HEAD_SIDES / 2) step = Math.min(step, p.getY(i) - p.getY(i + 1));
    }
    // The brow projects outside the temple. Moving the eye without the
    // surrounding bone would leave the cornea separated from the lids.
    const brow = s.flank(EYE.x, EYE.y + 0.026);
    expect(brow - s.flank(0.12, EYE.y + 0.026)).toBeGreaterThan(0.02);
    expect(Math.abs(brow - s.flank(EYE.x, EYE.y))).toBeLessThan(0.02);
    expect(s.flank(0.36, 0.094)).toBeGreaterThan(s.flank(0.36, 0) * 0.78);
    expect(step).toBeGreaterThan(0);
    head.dispose();
  }
});

it("keeps both reflected horizons tangent to the cornea across the whole aperture", () => {
  const head = headShape(47),
    face = headSurface(head);
  const c = Math.cos(EYE.angle),
    s = Math.sin(EYE.angle),
    delta = 0.0001;
  for (const side of [-1, 1]) {
    const eye = horseEye(face, side);
    const { position, normal } = eye.attributes;
    let error = 0;
    for (let i = 0; i < position.count; i++) {
      const dx = position.getX(i) - EYE.x,
        dy = position.getY(i) - EYE.y;
      const x = c * dx + s * dy,
        y = c * dy - s * dx;
      const du = (side * (corneaDepth(0, x + delta, y) - corneaDepth(0, x - delta, y))) / (2 * delta);
      const dv = (side * (corneaDepth(0, x, y + delta) - corneaDepth(0, x, y - delta))) / (2 * delta);
      const n = new THREE.Vector3().fromBufferAttribute(normal, i);
      error = Math.max(
        error,
        Math.abs(n.length() - 1),
        Math.abs(n.dot(new THREE.Vector3(c, s, du))),
        Math.abs(n.dot(new THREE.Vector3(-s, c, dv)))
      );
    }
    expect(error).toBeLessThan(0.000001);
    eye.dispose();
  }
  head.dispose();
});

it("目尻に丸みを残して目頭を絞り、瞬きの間も上下のまぶたが角膜の外にはみ出さない", () => {
  const height = (u: number) => lidProfile(u).upper - lidProfile(u).lower;
  expect(height(0) * 0.02).toBeGreaterThan(0.036);
  expect(height(-0.75)).toBeGreaterThan(1.3 * height(0.75));
  for (let index = -50; index <= 50; index++) {
    const u = index / 50;
    const { upper, lower, closed } = lidProfile(u);
    expect(upper).toBeGreaterThanOrEqual(closed);
    expect(lower).toBeLessThanOrEqual(closed);
    expect(Math.hypot(u, Math.max(upper, -lower))).toBeLessThanOrEqual(1);
  }
});

it.each([0, 47, 3303216448, 0xffffffff])("両眼の角膜はまぶたの開口部を覆い、外周は眼窩の下に収まる %i", seed => {
  const head = headShape(seed),
    surface = headSurface(head);
  for (const side of [-1, 1]) {
    const eye = horseEye(surface, side);
    const { position, normal, uv } = eye.attributes;
    let clearance = Infinity,
      inset = Infinity;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i),
        y = position.getY(i);
      const depth = side * position.getZ(i) - surface.flank(x, y);
      const u = ((x - EYE.x) * Math.cos(EYE.angle) + (y - EYE.y) * Math.sin(EYE.angle)) / 0.036;
      const v = ((y - EYE.y) * Math.cos(EYE.angle) - (x - EYE.x) * Math.sin(EYE.angle)) / 0.02;
      const { upper, lower } = lidProfile(u);
      if (v < upper && v > lower) {
        clearance = Math.min(clearance, depth);
        expect(side * normal.getZ(i)).toBeGreaterThan(0.4);
      }
      if (Math.hypot(u, v) > 1.3) inset = Math.min(inset, -depth);
      expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
    }
    expect(clearance).toBeGreaterThan(0.002);
    expect(inset).toBeGreaterThan(0.002);
    eye.dispose();
  }
  head.dispose();
});

it("瞬きのときに左右のまつ毛は上まぶたから閉じ位置に沿い、ひげは動かない", () => {
  const head = headShape(47),
    surface = headSurface(head);
  const fringe = faceFringe(head, surface);
  const points = fringe.getAttribute("position"),
    uv = fringe.getAttribute("uv");
  const sides = new Set<number>();
  let whiskers = 0;
  for (let i = 0; i < points.count; i += 5) {
    const x = (points.getX(i) + points.getX(i + 1)) * 0.5,
      y = points.getY(i);
    const drop = -1 - uv.getX(i);
    expect(uv.getX(i + 4)).toBe(uv.getX(i));
    if (x > 0.4) {
      expect(drop).toBe(0);
      whiskers++;
    } else {
      sides.add(Math.sign(points.getZ(i)));
      const dx = x - EYE.x,
        dy = y - EYE.y;
      const u = (dx * Math.cos(EYE.angle) + dy * Math.sin(EYE.angle)) / 0.036;
      const open = dy * Math.cos(EYE.angle) - dx * Math.sin(EYE.angle);
      expect(u).toBeLessThan(0.46);
      expect(open).toBeCloseTo(0.02 * lidProfile(u).upper, 6);
      const z = corneaDepth(surface.flank(EYE.x, EYE.y), u * 0.036, open);
      expect(Math.abs(points.getZ(i))).toBeCloseTo(z - 0.0009, 6);
      const closed = open - drop;
      expect(closed).toBeCloseTo(-0.0126 * (1 - u ** 2), 6);
    }
  }
  expect(sides.size).toBe(2);
  expect(whiskers).toBeGreaterThan(0);
  head.dispose();
  fringe.dispose();
});

it.each([0, 0xffffffff])("鼻翼より細い上唇に左右のひげが沿い、下顎のひげと分かれる（%i）", seed => {
  const head = headShape(seed),
    face = headSurface(head);
  const wing = face.flank(0.616, -0.012);
  expect(wing - face.flank(0.68, -0.061)).toBeGreaterThan(0.022);
  expect(NOSTRIL.y - mouthLine(0.681)).toBeGreaterThan(0.1);

  const fringe = faceFringe(head, face),
    p = fringe.getAttribute("position");
  for (const side of [-1, 1]) {
    const upper: number[] = [],
      lower: number[] = [];
    let minWidth = Infinity,
      maxFloat = 0;
    for (let i = 0; i < p.count; i += 5) {
      const x = (p.getX(i) + p.getX(i + 1)) / 2,
        z = side * p.getZ(i);
      if (x < 0.54 || z < 0) continue;
      const y = (p.getY(i) + p.getY(i + 1)) / 2;
      maxFloat = Math.max(maxFloat, z - face.flank(x, y));
      minWidth = Math.min(minWidth, side * p.getZ(i + 4) - z);
      (y > mouthLine(x) ? upper : lower).push(x);
    }
    expect(Math.max(...upper) - Math.min(...upper)).toBeGreaterThan(0.083);
    expect(Math.max(...lower) - Math.min(...lower)).toBeGreaterThan(0.06);
    expect(maxFloat).toBeLessThan(0.002);
    expect(minWidth).toBeGreaterThan(0.008);
  }
  head.dispose();
  fringe.dispose();
});

it("varies the cheek, brow and bridge independently without moving the upper lip", () => {
  const profile = (seed: number) => {
    const geometry = headShape(seed),
      face = headSurface(geometry);
    const dimensions = [face.flank(0.149, 0), face.rim(EYE.x, 0).y, face.flank(0.408, 0), face.rim(0.707, 0).y];
    geometry.dispose();
    return dimensions;
  };
  const base = profile(0);
  [4, 13, 21].forEach((shift, index) => {
    profile(255 << shift).forEach((measurement, i) => {
      if (i === index) expect(measurement - base[i]).toBeGreaterThan(0.008);
      else if (i === 3) expect(measurement).toBeCloseTo(base[i], 6);
      // At the transition between brow and cheek the contour is blended.
      else expect(Math.abs(measurement - base[i])).toBeLessThan(0.002);
    });
  });
});

it("鼻翼の開きが同じでも顎の緩みが変わり、巻き戻すと同じ表情に戻る", () => {
  const sample = (t: number, speed: number, seed = 3303216448) => jawRelease(seed, t, 0.8, speed, 1);
  for (const gallop of [0, 1]) {
    const values = Array.from({ length: 64 }, (_, i) => sample(i * 0.42, gallop));
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThanOrEqual(1);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.22);
    expect(sample(0.84, gallop)).toBe(values[2]);
    expect(sample(0.84, gallop, 47)).not.toBe(values[2]);
  }
});

it.each([0, 3303216448, 0xffffffff])("下顎が開いても鼻とハミは動かず、ひげはそれぞれの唇に追従する（%i）", seed => {
  const head = headShape(seed),
    p = head.getAttribute("position");
  const jaw = head.morphAttributes.position![1],
    turn = head.morphAttributes.normal![1];
  const n = head.getAttribute("normal"),
    delta = new THREE.Vector3(),
    rest = new THREE.Vector3();
  let still = 0,
    angle = 1,
    cheek = 0,
    drop = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i);
    delta.fromBufferAttribute(jaw, i);
    if (y >= mouthLine(x) || (x > 0.47 && x <= BIT_RING.x)) still = Math.max(still, delta.length());
    if (x < 0.38) cheek = Math.max(cheek, Math.abs(delta.z));
    drop = Math.max(drop, -delta.y);
    rest.fromBufferAttribute(n, i);
    angle = Math.min(angle, rest.dot(delta.fromBufferAttribute(turn, i).add(rest)));
  }
  expect(still).toBe(0);
  expect(angle).toBeGreaterThan(0.93);
  expect(angle).toBeLessThan(0.99);
  expect(cheek).toBeGreaterThan(0.003);
  expect(drop).toBeGreaterThan(0.012);
  expect(drop).toBeLessThan(0.015);
  const fringe = faceFringe(head, headSurface(head)),
    roots = fringe.getAttribute("position");
  let lower = 0,
    upper = 0,
    stretch = 0,
    crossover = 0;
  for (const name of ["lipPull", "chinDrop"]) {
    const shift = fringe.getAttribute(name);
    for (let i = 0; i < shift.count; i += 5) {
      const chin = roots.getX(i) > 0.5 && roots.getY(i) < mouthLine(roots.getX(i));
      rest.fromBufferAttribute(shift, i);
      if (chin !== (name === "chinDrop") || roots.getX(i) < 0.5) crossover = Math.max(crossover, rest.length());
      if (chin) lower = Math.max(lower, -rest.y);
      else upper = Math.max(upper, rest.length());
      for (let j = i + 1; j < i + 5; j++)
        stretch = Math.max(stretch, delta.fromBufferAttribute(shift, j).distanceTo(rest));
    }
  }
  expect(stretch).toBe(0);
  expect(crossover).toBe(0);
  expect(upper).toBeGreaterThan(0.0005);
  expect(lower).toBeGreaterThan(0.011);
  fringe.dispose();
  head.dispose();
});

it("keeps each airway in its own raised rim as the cartilage varies", () => {
  const openings = [0, 3303216448, 2799717662, 0xffffffff].map(seed => {
    const { x, y, rx, ry } = nostrilShape(seed);
    const head = headShape(seed),
      face = headSurface(head);
    const inlet = face.flank(x, y);
    expect(face.flank(x, y - ry) - inlet).toBeGreaterThan(0.035);
    expect(face.flank(x, y + 0.78 * ry) - inlet).toBeGreaterThan(0.01);
    head.dispose();
    return ry / rx;
  });
  expect(Math.max(...openings) - Math.min(...openings)).toBeGreaterThan(0.12);
});

it.each([0, 3303216448, 4077630024, 0xffffffff])("左右の鼻翼の内ひだが吸気で上方と奥へ退く（%i）", seed => {
  const { x, y, rx, ry, slope } = nostrilShape(seed);
  const head = headShape(seed),
    p = head.getAttribute("position");
  const flare = head.morphAttributes.position![0];
  // The lip-side wall curls into the opening between the floor and the
  // dorsal recess. Sample both flanks in this horse's own nasal frame.
  const wall = headSurface(head);
  const side = x + 0.49 * rx;
  const centre = y + 0.49 * rx * slope;
  const shelf = wall.flank(side, centre - 0.08 * ry);
  expect(shelf - wall.flank(side, centre + 0.22 * ry)).toBeGreaterThan(0.001);
  expect(wall.flank(side, centre - 0.7 * ry) - shelf).toBeGreaterThan(0.01);
  const retreat = [0, 0];
  for (let i = 0; i < p.count; i++) {
    const dx = p.getX(i) - x,
      u = dx / rx,
      v = (p.getY(i) - y - slope * dx) / ry;
    if (u < 0.3 || u > 0.57 || Math.abs(v + 0.06) > 0.16) continue;
    const k = p.getZ(i) > 0 ? 1 : 0;
    retreat[k] = Math.max(retreat[k], Math.min(flare.getY(i), (1 - 2 * k) * flare.getZ(i)));
  }
  expect(Math.min(...retreat)).toBeGreaterThan(0.0015);
  head.dispose();
});

it("lets each horse flare once per stride, resuming the same breath after a seek", () => {
  const breath = (seed: number, phase: number) => nostrilFlare(seed, 56, phase, 1, 1);
  const peaks = [3303216448, 2799717662].map(seed => {
    const samples = Array.from({ length: 60 }, (_, i) => breath(seed, (2 * Math.PI * i) / 60));
    const peak = Math.max(...samples);
    expect(peak).toBeLessThanOrEqual(1);
    expect(Math.min(...samples)).toBeGreaterThan(0);
    expect(peak - Math.min(...samples)).toBeGreaterThan(0.48);
    expect(breath(seed, 2 * Math.PI)).toBeCloseTo(samples[0], 8);
    expect(breath(seed, 0)).toBe(samples[0]);
    expect(nostrilFlare(seed, 2, 0, 0, 0)).not.toBeCloseTo(nostrilFlare(seed, 3, 0, 0, 0));
    return samples.indexOf(peak);
  });
  expect(Math.abs(peaks[0] - peaks[1])).toBeGreaterThan(1);
});

it.each([0, 3303216448, 2799717662, 0xffffffff])(
  "keeps the same leading nose contour through a gallop at the finish (%i)",
  seed => {
    const head = headShape(seed),
      p = head.getAttribute("position");
    const flare = head.morphAttributes.position![0];
    // Old leading edge, in the head frame. Sample actual vertices rather
    // than the tip of the centreline: the highest lip is not the foremost.
    const outline = [
      [0.68, 0.064],
      [0.689, 0.05758507],
      [0.698, 0.05024521],
      [0.707, 0.042],
    ];
    for (let i = 0; i <= 70; i++) {
      const angle = 0.4 + i * 0.01;
      const forward = (x: number, y: number) => x * Math.cos(angle) + y * Math.sin(angle);
      let furthest = -Infinity;
      let inhaling = -Infinity;
      for (let j = 0; j < p.count; j++) {
        furthest = Math.max(furthest, forward(p.getX(j), p.getY(j)));
        inhaling = Math.max(inhaling, forward(p.getX(j) + flare.getX(j), p.getY(j) + flare.getY(j)));
      }
      expect(furthest).toBeCloseTo(Math.max(...outline.map(([x, y]) => forward(x, y))), 6);
      expect(inhaling).toBeCloseTo(furthest, 6);
    }
    head.dispose();
  }
);

it.each([0, 3303216448, 0xffffffff])("息を吸うと鼻翼が立ち上がり、鼻梁とハミは動かない（%i）", seed => {
  const head = headShape(seed),
    p = head.getAttribute("position"),
    n = head.getAttribute("normal");
  const movement = head.morphAttributes.position![0],
    turn = head.morphAttributes.normal![0];
  const normal = new THREE.Vector3(),
    tilted = new THREE.Vector3();
  const outward = [0, 0];
  let fixed = 0,
    minDot = 1;
  for (let j = 0; j < p.count; j++) {
    const side = p.getZ(j) < 0 ? 0 : 1;
    outward[side] = Math.max(outward[side], Math.sign(p.getZ(j)) * movement.getZ(j));
    if (p.getX(j) <= BIT_RING.x || Math.abs(p.getZ(j)) < 0.036) {
      fixed = Math.max(fixed, normal.fromBufferAttribute(movement, j).length());
    }
    normal.fromBufferAttribute(n, j);
    tilted.fromBufferAttribute(turn, j).add(normal);
    minDot = Math.min(minDot, normal.dot(tilted));
  }
  expect(fixed).toBe(0);
  expect(Math.min(...outward)).toBeGreaterThan(0.012);
  expect(minDot).toBeGreaterThan(0.4);
  expect(minDot).toBeLessThan(0.95);
  head.dispose();
});

it.each([0, 0xffffffff])("吸気で鼻翼の外側が広がり、鼻梁側は折り返さず内側へ立ち上がる（%i）", seed => {
  const head = headShape(seed),
    p = head.getAttribute("position"),
    d = head.morphAttributes.position![0];
  const spread = [-1, 1].map(side => {
    let tightest = Infinity,
      outer = 0,
      inner = 0;
    for (let row = 0; row < p.count; row += HEAD_SIDES) {
      if (Math.abs(p.getX(row) - NOSTRIL.x) > NOSTRIL.rx) continue;
      let previous = p.getY(row);
      for (let j = 1; j < HEAD_SIDES / 2; j++) {
        const i = row + ((HEAD_SIDES + j * side) % HEAD_SIDES);
        const height = p.getY(i) + d.getY(i);
        tightest = Math.min(tightest, previous - height);
        previous = height;
        const axis = NOSTRIL.y + (p.getX(i) - NOSTRIL.x) * NOSTRIL.slope;
        if (p.getY(i) < axis) outer = Math.max(outer, side * d.getZ(i));
        if (p.getY(i) > axis + 0.016 && d.getY(i) > 0) inner = Math.max(inner, -side * d.getZ(i));
      }
    }
    expect(tightest).toBeGreaterThan(0);
    expect(inner).toBeGreaterThan(0.005);
    expect(outer).toBeGreaterThan(0.015);
    return outer;
  });
  expect(Math.abs(spread[0] - spread[1])).toBeGreaterThan(0.001);
  head.dispose();
});

it("鼻翼の下で上唇が斜め後ろに引かれても口角は動かない", () => {
  const head = headShape(47),
    p = head.getAttribute("position");
  const d = head.morphAttributes.position![0];
  const pull = [0, 0];
  let fixed = 0;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      side = Math.sign(p.getZ(i));
    if (x <= 0.57 || x >= 0.61) continue;
    if (y < -0.06) fixed = Math.max(fixed, Math.hypot(d.getX(i), d.getY(i), d.getZ(i)));
    if (y < -0.053 || y > -0.035) continue;
    const index = side > 0 ? 1 : 0;
    pull[index] = Math.max(pull[index], Math.min(-d.getX(i), d.getY(i), -side * d.getZ(i)));
  }
  expect(Math.min(...pull)).toBeGreaterThan(0.0015);
  expect(fixed).toBe(0);
  head.dispose();
});

it.each([0, 0xffffffff])("鼻翼の両側に同じ丸みがあり、吸気で上唇の頂点が前後に入れ替わらない（%i）", seed => {
  const head = headShape(seed),
    { position: p, normal: n } = head.attributes;
  const inhale = head.morphAttributes.position![0];
  const left = new THREE.Vector3(),
    right = new THREE.Vector3();
  let spacing = Infinity,
    gap = 0,
    agreement = 1;
  for (let i = HEAD_SIDES; i < p.count; i++) {
    const x = p.getX(i),
      before = i - HEAD_SIDES;
    if (x < 0.57) continue;
    spacing = Math.min(spacing, x + inhale.getX(i) - p.getX(before) - inhale.getX(before));
    const dx = x - NOSTRIL.x,
      dy = p.getY(i) - NOSTRIL.y - dx * NOSTRIL.slope;
    const radius = Math.hypot(dx / NOSTRIL.rx, dy / NOSTRIL.ry);
    if (radius < 0.72 || radius > 1.35) continue;
    gap = Math.max(gap, x - p.getX(before));
    const column = i % HEAD_SIDES;
    left.fromBufferAttribute(n, i);
    right.fromBufferAttribute(n, i - column + ((HEAD_SIDES - column) % HEAD_SIDES));
    right.z *= -1;
    agreement = Math.min(agreement, left.dot(right));
  }
  expect(spacing).toBeGreaterThan(0);
  expect(gap).toBeGreaterThan(0);
  expect(gap).toBeLessThan(0.005);
  expect(agreement).toBeGreaterThan(0.9999);
  head.dispose();
});

it.each([0, 3101127333, 0xffffffff])(
  "keeps both lip pads ahead of the midline and all profile rows ordered (%i)",
  seed => {
    const head = headShape(seed),
      p = head.getAttribute("position");
    let separation = Infinity;
    for (let i = HEAD_SIDES; i < p.count; i += HEAD_SIDES) {
      separation = Math.min(separation, p.getX(i) - p.getX(i - HEAD_SIDES));
    }
    expect(separation).toBeGreaterThan(0);
    // The two pads project beyond the groove under the nose, but neither
    // may become the leading point at any gallop pitch.
    const end = p.count - HEAD_SIDES;
    const mid = p.getX(end + HEAD_SIDES / 2);
    const pad = p.getX(end + HEAD_SIDES / 4);
    expect(pad - mid).toBeGreaterThan(0.002);
    expect(p.getX(end + (3 * HEAD_SIDES) / 4)).toBeCloseTo(pad, 6);
    expect(pad).toBeLessThanOrEqual(0.722);
    head.dispose();
  }
);

it.each([0, 0xffffffff])("鼻翼の下で唇が細くなり、口の合わせ目は上唇の先端より手前で閉じる（%i）", seed => {
  const head = headShape(seed),
    face = headSurface(head);
  const upperLip = (x: number) => face.flank(x, mouthLine(x) + 0.012);
  expect(face.flank(0.625, -0.024) - upperLip(0.625)).toBeGreaterThan(0.01);
  expect(upperLip(0.68) - upperLip(0.7)).toBeGreaterThan(0.01);
  const p = head.getAttribute("position");
  const end = p.count - HEAD_SIDES;
  const chin = end + HEAD_SIDES / 2;
  expect(p.getY(chin) - mouthLine(p.getX(chin))).toBeGreaterThan(0.01);
  expect(p.getY(end) - p.getY(chin)).toBeLessThan(0.033);
  head.dispose();
});

it("rounds the underside of the chin across the unevenly spaced lip sections", () => {
  const head = headShape(),
    p = head.getAttribute("position");
  const slopes: number[] = [];
  for (let i = HEAD_SIDES / 2; i < p.count; i += HEAD_SIDES) {
    if (p.getX(i) < 0.565 || p.getX(i) > 0.695) continue;
    const prev = i - HEAD_SIDES;
    slopes.push(Math.atan2(p.getY(i) - p.getY(prev), p.getX(i) - p.getX(prev)));
  }
  expect(slopes[0]).toBeLessThan(-0.4);
  expect(slopes[slopes.length - 1]).toBeGreaterThan(1);
  for (let i = 1; i < slopes.length; i++) {
    // Around the chin pad, no adjoining facets should turn a sharp corner.
    expect(Math.abs(slopes[i] - slopes[i - 1])).toBeLessThan(0.23);
  }
  head.dispose();
});

it.each([0, 3303216448, 0xffffffff])(
  "keeps a rounded chin under the lower lip and an open nostril inside its rim (%i)",
  seed => {
    const head = headShape(seed),
      face = headSurface(head);
    // In a section below the lip, the chin swells in front of the bit
    // before narrowing at the fold. The upper pad continues past that fold.
    const chin = face.flank(0.605, -0.113),
      fold = face.flank(0.653, -0.113);
    expect(chin - face.flank(0.57, -0.113)).toBeGreaterThan(0.018);
    expect(chin - fold).toBeGreaterThan(0.024);
    expect(face.flank(0.653, -0.04) - fold).toBeGreaterThan(0.049);
    // Both sides of the alar rim stand proud of the recessed airway.
    const { x, y } = NOSTRIL;
    const inlet = face.flank(x, y);
    expect(face.flank(x, y - 0.033) - inlet).toBeGreaterThan(0.032);
    expect(face.flank(x, y + 0.024) - inlet).toBeGreaterThan(0.009);
    head.dispose();
  }
);

it("keeps both lips continuous around the bit without a separate seam mesh", () => {
  for (const seed of [0, 0xffffffff]) {
    const head = headShape(seed),
      surface = headSurface(head);
    const p = head.getAttribute("position");
    let spacing = Infinity;
    for (let row = 0; row < p.count; row += HEAD_SIDES) {
      for (let i = row; i < row + HEAD_SIDES / 2; i++) {
        spacing = Math.min(spacing, p.getY(i) - p.getY(i + 1));
      }
    }
    // No folded triangles. Keep the width sampler for the bridle invertible.
    expect(spacing).toBeGreaterThan(0);
    expect(mouthLine(BIT_RING.x)).toBe(BIT_RING.y);
    for (const x of [0.57, 0.605, 0.64, 0.68]) {
      const split = mouthLine(x),
        crease = surface.flank(x, split);
      expect(surface.flank(x, split + 0.009)).toBeGreaterThan(crease + 0.005);
      expect(surface.flank(x, split - 0.009)).toBeGreaterThan(crease + 0.002);
    }
    head.dispose();
  }
});

it("fits both sides of the brow, cheek and nose straps to the mesh between rows", () => {
  const head = headShape(),
    face = headSurface(head);
  for (const x of [0.064, 0.113, 0.265, 0.469, 0.489, 0.516]) {
    for (let j = 0; j < HEAD_SIDES / 2; j++) {
      const a = ((j + 0.37) * 2 * Math.PI) / HEAD_SIDES;
      const right = face.rim(x, a),
        left = face.rim(x, -a);
      expect(right.z).toBeGreaterThan(0);
      expect(right.z).toBeCloseTo(-left.z, 6);
      expect(right.z).toBeCloseTo(face.flank(x, right.y), 6);
    }
  }
  head.dispose();
});

it("gives the throat a continuous line into the cheek without moving the mane", () => {
  const geometry = neckShape()
    .rotateZ(NECK_ANGLE)
    .translate(...NECK_ROOT);
  const p = geometry.getAttribute("position"),
    before = p.clone();
  geometry.setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(geometry);
  const delta = new THREE.Vector3(),
    pos = new THREE.Vector3();
  let last = 0;
  for (let j = 0; j < p.count; j += 30) {
    const displacement = (i: number) =>
      delta.fromBufferAttribute(p, i).sub(pos.fromBufferAttribute(before, i)).length();
    const throat = displacement(j + 15);
    expect(displacement(j)).toBeLessThan(0.004);
    expect(Math.abs(throat - last)).toBeLessThan(0.027);
    last = throat;
  }
  expect(last).toBeGreaterThan(0.064);
  // In the neck's own frame the windpipe rises away from the chest,
  // rounds out below the jaw and turns back inside the cheek at the poll.
  geometry.translate(-NECK_ROOT[0], -NECK_ROOT[1], 0).rotateZ(-NECK_ANGLE);
  const underside = (along: number) => {
    for (let i = 15; i < p.count; i += 30) {
      if (Math.abs(p.getX(i) - along) < 0.001) return p.getY(i);
    }
    throw new Error(`Missing neck section at ${along}`);
  };
  const hollow = underside(0.66),
    jaw = underside(0.84);
  expect(hollow).toBeGreaterThan(underside(0.38) + 0.05);
  expect(jaw).toBeLessThan(hollow - 0.035);
  expect(underside(0.99)).toBeGreaterThan(jaw + 0.03);
  geometry.dispose();
});

it.each([-1, 1])("喉を持ち上げても頸静脈溝の法線が踏み込み時の皮膚の傾きと一致する（%i）", side => {
  const delta = 0.0002;
  const points: number[] = [];
  // Two small patches, one on each bank of the groove as it rises to the jaw.
  for (const [along, height] of [
    [0.64, -0.11],
    [0.72, -0.05],
  ]) {
    const centre = new THREE.Vector3(along, height, side * 0.121)
      .applyAxisAngle(new THREE.Vector3(0, 0, 1), NECK_ANGLE)
      .add(new THREE.Vector3(...NECK_ROOT));
    for (const [x, y] of [
      [0, 0],
      [-delta, 0],
      [delta, 0],
      [0, -delta],
      [0, delta],
    ]) {
      points.push(centre.x + x, centre.y + y, centre.z);
    }
  }
  const p = new THREE.Float32BufferAttribute(points, 3),
    n = new THREE.Float32BufferAttribute(points.length, 3);
  for (let i = 0; i < p.count; i++) n.setZ(i, side);
  const geometry = new THREE.BufferGeometry()
    .setAttribute("position", p)
    .setAttribute("normal", n)
    .setAttribute("skinIndex", new THREE.Uint8BufferAttribute(p.count * 4, 4))
    .setAttribute("skinWeight", new THREE.Float32BufferAttribute(p.count * 4, 4));
  shapeRacehorse(geometry);
  const leg = side < 0 ? 2 : 3;
  for (const load of [0, 1]) {
    const point = (i: number) =>
      new THREE.Vector3()
        .fromBufferAttribute(p, i)
        .addScaledVector(new THREE.Vector3().fromBufferAttribute(geometry.morphAttributes.position![leg], i), load);
    for (const i of [0, 5]) {
      const expected = point(i + 2)
        .sub(point(i + 1))
        .cross(point(i + 4).sub(point(i + 3)))
        .normalize()
        .multiplyScalar(side);
      const normal = new THREE.Vector3()
        .fromBufferAttribute(n, i)
        .addScaledVector(new THREE.Vector3().fromBufferAttribute(geometry.morphAttributes.normal![leg], i), load);
      expect(normal.distanceTo(expected)).toBeLessThan(0.001);
    }
  }
  geometry.dispose();
});

it.each([0, 0xffffffff])("joins both ends of the throatlash below the jaw, seed %i", seed => {
  const head = new THREE.Group(),
    shape = headShape(seed),
    face = headSurface(shape);
  const materials = [
    new THREE.MeshBasicMaterial(),
    new THREE.MeshBasicMaterial(),
    new THREE.MeshBasicMaterial(),
  ] as const;
  fitBridle(head, face, (g, m) => new THREE.Mesh(g, m), ...materials);
  const clearances: number[] = [];
  for (const part of head.children) {
    if (!(part instanceof THREE.Mesh)) continue;
    const position = part.geometry.getAttribute("position");
    if (part.material === materials[0]) {
      let clearance = Infinity,
        near = Infinity,
        far = -Infinity;
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i),
          y = position.getY(i),
          z = position.getZ(i);
        if (x < 0.18 || x > 0.23 || y > -0.2) continue;
        near = Math.min(near, z);
        far = Math.max(far, z);
        if (Math.abs(z) > 0.01) continue;
        clearance = Math.min(clearance, face.rim(x, Math.PI).y - y);
      }
      if (Number.isFinite(clearance)) {
        // Each half crosses the centreline even on the broadest jaw.
        expect(near).toBeLessThan(-0.001);
        expect(far).toBeGreaterThan(0.001);
        clearances.push(clearance);
      }
    }
    part.geometry.dispose();
  }
  expect(clearances).toHaveLength(2);
  expect(Math.min(...clearances)).toBeGreaterThan(0.003);
  expect(Math.max(...clearances)).toBeLessThan(0.02);
  for (const material of materials) material.dispose();
  shape.dispose();
});

it.each([0, 0xffffffff, 255 << 21, 255 << 13])("頬革の両縁が頬骨に埋まらず、離れすぎない（%i）", seed => {
  const head = new THREE.Group(),
    shape = headShape(seed),
    face = headSurface(shape);
  const materials = [
    new THREE.MeshBasicMaterial(),
    new THREE.MeshBasicMaterial(),
    new THREE.MeshBasicMaterial(),
  ] as const;
  fitBridle(head, face, (g, m) => new THREE.Mesh(g, m), ...materials);
  const sides = new Set<number>();
  let inner = Infinity,
    outer = -Infinity;
  for (const part of head.children) {
    if (!(part instanceof THREE.Mesh)) continue;
    const p = part.geometry.getAttribute("position"),
      uv = part.geometry.getAttribute("uv");
    // The cheekpiece uses U = 6 + x, including the adjustment holes.
    if (part.material === materials[0] && uv) {
      for (let i = 0; i < p.count; i++) {
        if (uv.getX(i) < 6.12 || uv.getX(i) > 6.45) continue;
        const x = p.getX(i),
          z = p.getZ(i);
        const gap = Math.abs(z) - face.flank(x, p.getY(i));
        inner = Math.min(inner, gap);
        outer = Math.max(outer, gap);
        sides.add(Math.sign(z));
      }
    }
    part.geometry.dispose();
  }
  expect(sides.size).toBe(2);
  expect(inner).toBeGreaterThan(0);
  expect(outer).toBeLessThan(0.015);
  for (const material of materials) material.dispose();
  shape.dispose();
});

it("wraps both cheekpieces through the upper bit rings even with the reins removed", () => {
  const head = new THREE.Group(),
    shape = headShape(),
    surface = headSurface(shape);
  const materials = [
    new THREE.MeshBasicMaterial(),
    new THREE.MeshBasicMaterial(),
    new THREE.MeshBasicMaterial(),
  ] as const;
  fitBridle(head, surface, (g, m) => new THREE.Mesh(g, m), ...materials);
  const point = new THREE.Vector3(),
    inset = BIT_RING.radius * Math.SQRT1_2;
  for (const side of [-1, 1]) {
    const upper = new THREE.Vector3(BIT_RING.x - inset, BIT_RING.y + inset, BIT_RING.z * side);
    let inside = Infinity,
      outside = Infinity;
    for (const part of head.children) {
      if (!(part instanceof THREE.Mesh) || part.material !== materials[0]) continue;
      part.updateMatrix();
      const p = part.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        point.fromBufferAttribute(p, i).applyMatrix4(part.matrix);
        const gap = point.distanceTo(upper);
        if (side * point.z < BIT_RING.z) inside = Math.min(gap, inside);
        else outside = Math.min(gap, outside);
      }
    }
    expect(inside).toBeLessThan(0.009);
    expect(outside).toBeLessThan(0.009);
  }
  for (const part of head.children) if (part instanceof THREE.Mesh) part.geometry.dispose();
  for (const material of materials) material.dispose();
  shape.dispose();
});

it("wraps both reins around the moving bit rings throughout head flexion", () => {
  const leather = new THREE.MeshBasicMaterial(),
    reins = new Reins(leather);
  const neck = new THREE.Group(),
    head = new THREE.Group();
  neck.position.set(...NECK_ROOT);
  head.position.x = 0.98;
  neck.add(head);
  const p = reins.mesh.geometry.getAttribute("position"),
    v = new THREE.Vector3();
  for (const pitch of [-1.73, -1.5, -1.21]) {
    neck.rotation.z = NECK_ANGLE;
    head.rotation.z = pitch;
    reins.pose(neck, head, [new THREE.Vector3(1.02, 2.1, -0.15), new THREE.Vector3(1.02, 2.1, 0.15)]);
    for (const side of [-1, 1]) {
      const centre = head.localToWorld(new THREE.Vector3(BIT_RING.x, BIT_RING.y, BIT_RING.z * side));
      let nearest = Infinity;
      for (let i = 0; i < p.count; i++) {
        const distance = v.fromBufferAttribute(p, i).distanceTo(centre);
        nearest = Math.min(nearest, distance);
      }
      expect(nearest).toBeLessThan(BIT_RING.radius);
      expect(nearest).toBeGreaterThan(0.01);
    }
  }
  reins.mesh.geometry.dispose();
  leather.dispose();
});

it("keeps the grips in the rider's hands as the flat reins give, twist and regain contact", () => {
  const leather = new THREE.MeshBasicMaterial(),
    reins = new Reins(leather);
  const neck = new THREE.Group(),
    head = new THREE.Group();
  neck.position.set(...NECK_ROOT);
  neck.rotation.z = 0.62;
  head.position.x = 0.98;
  head.rotation.z = -1.42;
  const hands = [new THREE.Vector3(0.81, 2, -0.124), new THREE.Vector3(0.81, 2, 0.124)] as const;
  const g = reins.mesh.geometry;
  const p = g.getAttribute("position"),
    normal = g.getAttribute("normal"),
    uv = g.getAttribute("uv");
  const v = new THREE.Vector3();
  const centre = (side: number, u: number) => {
    const points = new THREE.Box3();
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(uv.getX(i) - u) < 0.0001 && Math.sign(p.getZ(i)) === side) {
        points.expandByPoint(v.fromBufferAttribute(p, i));
      }
    }
    return points.getCenter(new THREE.Vector3());
  };
  const pose = (phase: number, runOut = 0) => {
    reins.pose(neck, head, hands, { phase, runOut, speed: 16 });
    expect(centre(-1, 3.22).distanceTo(hands[0])).toBeLessThan(0.0001);
    expect(centre(1, 3.22).distanceTo(hands[1])).toBeLessThan(0.0001);
    return centre(1, 2.61);
  };
  const contact = pose(0);
  const normals = normal.array.slice();
  expect(pose(Math.PI).distanceTo(contact)).toBeGreaterThan(0.005);
  expect(normal.array).not.toEqual(normals);
  expect(pose(0, 1).y).toBeLessThan(contact.y - 0.02);
  expect(pose(0)).toEqual(contact);
  expect(normal.array).toEqual(normals);
  let normalError = 0;
  for (let i = 0; i < normal.count; i++) {
    normalError = Math.max(normalError, Math.abs(v.fromBufferAttribute(normal, i).length() - 1));
  }
  expect(normalError).toBeLessThan(0.001);
  g.dispose();
  leather.dispose();
});
