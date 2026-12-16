import { expect, it } from "vitest";
import * as THREE from "three";
import { faceShape } from "../jockeyFace";
import {
  croppedHair,
  fitRiderContact,
  goggleBand,
  goggleStud,
  helmetCover,
  helmetElastic,
  poseRiderFace,
} from "../jockeyHeadgear";

const racing = { phase: 3, speed: 16, effort: 1, bodyLift: 0, bodyPitch: 0, neckPitch: 0.9, raceElapsed: 1.7 };

function skull(width = 0) {
  const face = new THREE.Mesh(faceShape(new THREE.Vector3(width, -width, 0)), new THREE.MeshBasicMaterial());
  face.position.set(0.429, 0.54, 0);
  face.rotation.z = -0.12;
  face.updateMatrixWorld();
  return face;
}

it("tucks the cropped hair beneath the strap and into the nape without a gap down the middle", () => {
  const lengths: number[] = [];
  const face = skull();
  for (const seed of [0, 126, 3303216448]) {
    const hair = croppedHair(seed, face);
    const { position, normal, uv } = hair.attributes;
    const cols = hair.parameters.widthSegments + 1;
    let lowest = Infinity;
    for (let i = 0; i < position.count; i++) {
      expect(uv.getX(i)).toBeGreaterThanOrEqual(2);
      if (i < cols) expect(position.getY(i)).toBeGreaterThan(0.574);
      if (i % cols !== (cols - 1) / 2) continue;
      expect(Math.abs(position.getZ(i))).toBeLessThan(0.006);
      expect(normal.getX(i)).toBeLessThan(0);
      expect(position.getY(i)).toBeLessThan(lowest);
      lowest = position.getY(i);
    }
    lengths.push(lowest);
    hair.dispose();
  }
  expect(lengths[0] - lengths[1]).toBeGreaterThan(0.012);
  face.geometry.dispose();
  face.material.dispose();
});

it.each([-1, 1])("tapers the last millimetres of hair into the fitted skull at jaw width %i", width => {
  const face = skull(width);
  const ray = new THREE.Raycaster(),
    point = new THREE.Vector3(),
    toward = new THREE.Vector3();
  for (const seed of [0, 126]) {
    const hair = croppedHair(seed, face);
    const { widthSegments: columns, heightSegments: rows } = hair.parameters;
    const height = (row: number, column: number) => {
      point.fromBufferAttribute(hair.attributes.position, row * (columns + 1) + column);
      toward.subVectors(face.position, point).setY(0).normalize();
      ray.set(point.addScaledVector(toward, -0.035), toward);
      return ray.intersectObject(face)[0].distance - 0.035;
    };
    for (const column of [columns / 4, columns / 2, (columns * 3) / 4]) {
      const body = height(rows / 2, column),
        tip = height(rows, column);
      expect(body).toBeGreaterThan(0.003);
      expect(body).toBeLessThan(0.016);
      expect(tip).toBeGreaterThan(-0.007);
      expect(tip).toBeLessThan(-0.001);
    }
    hair.dispose();
  }
  face.geometry.dispose();
  face.material.dispose();
});

it("braces the jaw under load, independently of the slower breath and blink", () => {
  const at = (phase: number, runOut = 0) =>
    poseRiderFace(new THREE.Vector4(), 0, {
      ...racing,
      raceElapsed: 1.14,
      phase,
      runOut,
    });
  const supported = 0.62 + Math.PI / 2;
  const braced = at(supported),
    released = at(supported + Math.PI);
  expect(braced.x).toBeLessThan(released.x);
  expect(braced.y).toBeGreaterThan(released.y);
  expect(braced.z).toBe(released.z);
  expect(braced.w).toBe(released.w);
  expect(at(supported, 1)).toEqual(at(supported + Math.PI, 1));
  expect(at(supported + 2 * Math.PI)).toEqual(braced);
});

it("keeps the expression tied to the rider and replay time, including the final drive", () => {
  const out = new THREE.Vector4();
  const drive = poseRiderFace(out, 597, racing).clone();
  expect(poseRiderFace(out, 597, { ...racing, runOut: 1 }).y).toBeLessThan(drive.y);
  expect(poseRiderFace(out, 13, racing).x).not.toBeCloseTo(drive.x);
  expect(poseRiderFace(out, 597, { ...racing, raceElapsed: -2, speed: 0 }).x).toBe(0);
  expect(poseRiderFace(out, 597, racing)).toEqual(drive);
});

it("keeps breathing and blinking continuous across the line as the gallop clock disengages", () => {
  const out = new THREE.Vector4();
  for (let i = 0; i < 240; i++) {
    const time = 69 + i / 60;
    const before = poseRiderFace(out, 597, { ...racing, raceElapsed: time }).clone();
    poseRiderFace(out, 597, { ...racing, raceElapsed: undefined, expressionTime: time });
    expect(out).toEqual(before);
  }
});

it("releases the jaw and breathes deeper while slowing on the run-out", () => {
  const out = new THREE.Vector4();
  let low = 1,
    high = 0;
  for (let i = 0; i < 150; i++) {
    poseRiderFace(out, 13, {
      ...racing,
      speed: 7,
      effort: 0,
      raceElapsed: undefined,
      expressionTime: 73 + i / 60,
      runOut: 1,
    });
    low = Math.min(low, out.x);
    high = Math.max(high, out.x);
    expect(out.y).toBeLessThan(0.1);
  }
  expect(low).toBeGreaterThan(0.3);
  expect(high - low).toBeGreaterThan(0.4);
  expect(high).toBeLessThanOrEqual(1);
});

it("lets some riders press their lips together while others breathe through the drive", () => {
  const out = new THREE.Vector4();
  function range(seed: number) {
    let tightest = 1,
      mostOpen = 0,
      peakStrain = 0;
    for (let i = 0; i < 300; i++) {
      poseRiderFace(out, seed, { ...racing, raceElapsed: 53 + i / 60, phase: 0.24 * i });
      tightest = Math.min(tightest, out.x);
      mostOpen = Math.max(mostOpen, out.x);
      peakStrain = Math.max(peakStrain, out.y);
    }
    expect(tightest).toBeGreaterThanOrEqual(0);
    expect(mostOpen).toBeLessThanOrEqual(1);
    expect(peakStrain).toBeLessThanOrEqual(1);
    return { tightest, mostOpen, peakStrain };
  }
  const braced = range(0),
    breathing = range(102 * 8);
  expect(braced.tightest).toBeLessThan(0.04);
  expect(breathing.tightest).toBeGreaterThan(0.36);
  expect(breathing.mostOpen).toBeGreaterThan(0.93);
  expect(braced.peakStrain).toBeGreaterThan(breathing.peakStrain);
});

it("blinks briefly and continues to breathe without requiring a change in the stride", () => {
  const out = new THREE.Vector4();
  let closed = 0,
    parting = 0,
    narrow = 1;
  for (let i = 0; i < 600; i++) {
    poseRiderFace(out, 597, { ...racing, raceElapsed: i / 60 });
    closed += Number(out.z > 0.95);
    narrow = Math.min(narrow, out.x);
    parting = Math.max(parting, out.x);
  }
  expect(closed).toBeGreaterThan(0);
  expect(closed).toBeLessThan(15);
  expect(parting - narrow).toBeGreaterThan(0.2);
});

it("shades the skin symmetrically only near the fitted headgear in head space", () => {
  const face = new THREE.Mesh(new THREE.BufferGeometry());
  face.geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([0.08, 0, 0.05, 0.08, 0, -0.05, 0, 0, 0.05], 3)
  );
  face.position.set(0.4, 0.54, 0);
  face.rotation.z = Math.PI / 2;
  const rim = new THREE.Mesh(new THREE.SphereGeometry(0.003, 8, 6));
  rim.position.set(0.4, 0.62, 0.054);
  fitRiderContact(face, [rim]);
  expect(Array.from(face.geometry.getAttribute("contact").array)).toEqual([1, 1, 0]);
  face.geometry.dispose();
  rim.geometry.dispose();
});

it("lets the cover gather differently without shifting the button or exposing cloth below the elastic", () => {
  const shell = helmetCover(34765),
    other = helmetCover(164 << 10);
  const { position, uv } = shell.attributes;
  const p = new THREE.Vector3(),
    q = new THREE.Vector3();
  let gather = 0,
    fixed = 0,
    underBand = 0;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const delta = q.fromBufferAttribute(other.attributes.position, i).distanceTo(p);
    if (uv.getY(i) < 0.07) underBand = Math.max(underBand, Math.hypot(p.x / 0.132, p.z / 0.119));
    if (uv.getY(i) > 0.75 || uv.getY(i) < 0.05) fixed = Math.max(fixed, delta);
    else gather = Math.max(gather, delta);
  }
  expect(underBand).toBeLessThan(1);
  expect(fixed).toBe(0);
  expect(gather).toBeGreaterThan(0.002);
  expect(gather).toBeLessThan(0.008);
  shell.dispose();
  other.dispose();
});

it("centres each of the six stitched joins in the recessed cloth", () => {
  const shell = helmetCover();
  const { position, uv } = shell.attributes;
  const { widthSegments: sides, heightSegments, thetaLength } = shell.parameters;
  // Measure above the gathers and undo the taper and offset of the oval.
  const row = Math.round(0.4 * heightSegments);
  const y = Math.cos((thetaLength * row) / heightSegments),
    rise = y * (1 - y);
  const index = (column: number) => row * (sides + 1) + ((column + sides) % sides);
  const radius = (column: number) =>
    Math.hypot(
      (position.getX(index(column)) + 0.026 * rise) / 0.132,
      position.getZ(index(column)) / (0.119 + 0.004 * rise)
    );
  for (let panel = 0; panel < 6; panel++) {
    const column = (panel * sides) / 6;
    expect(Math.sin(6 * Math.PI * uv.getX(index(column)))).toBeCloseTo(0, 5);
    expect(radius(column)).toBeLessThan(Math.min(radius(column - 1), radius(column + 1)));
  }
  shell.dispose();
});

it("lights both sides of the cover's rear UV split as one surface", () => {
  const shell = helmetCover(34765);
  const { position, normal } = shell.attributes;
  const stride = shell.parameters.widthSegments + 1;
  const start = new THREE.Vector3(),
    end = new THREE.Vector3();
  for (let i = 0; i < position.count; i += stride) {
    for (const attribute of [position, normal]) {
      start.fromBufferAttribute(attribute, i);
      end.fromBufferAttribute(attribute, i + stride - 1);
      expect(start.distanceTo(end)).toBeLessThan(1e-6);
    }
    expect(start.length()).toBeCloseTo(1);
  }
  shell.dispose();
});

it("keeps the woven band joined across the peak and facing outwards", () => {
  const band = helmetElastic();
  const positions = band.getAttribute("position");
  const normal = band.getAttribute("normal");
  const point = new THREE.Vector3(),
    outward = new THREE.Vector3();
  let front = 0;
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i);
    if (point.x < 0.135 || Math.abs(point.z) > 0.001) continue;
    expect(outward.fromBufferAttribute(normal, i).x).toBeGreaterThan(0);
    front++;
  }
  expect(front).toBeGreaterThan(1);
  band.dispose();
});

it("turns the bottom of the helmet band into the padding all around the head", () => {
  const band = helmetElastic();
  const { position, uv } = band.attributes;
  let extent = 0;
  for (let i = 0; i < position.count; i++) {
    // Both surfaces share the same tilt about the brow. Measure in the
    // unpitched helmet frame against the ellipsoid beneath the cover.
    if (i > 0 && uv.getX(i) === uv.getX(i - 1)) continue;
    const x = (position.getX(i) + 0.004) / 0.124;
    const y = (position.getY(i) + 0.003) / 0.036;
    const z = position.getZ(i) / 0.113;
    extent = Math.max(extent, Math.hypot(x, y, z));
  }
  expect(extent).toBeGreaterThan(0.9);
  expect(extent).toBeLessThan(1);
  band.dispose();
});

it("keeps the goggle band upright through a continuous bend at the nape", () => {
  const band = goggleBand();
  const { position, normal, uv, color } = band.attributes;
  expect(color.count).toBe(position.count);
  const back = new THREE.Box3(),
    n = new THREE.Vector3();
  let behind = 0;
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getZ(i)) > 1e-6) continue;
    back.expandByPoint(new THREE.Vector3().fromBufferAttribute(position, i));
    if (Math.abs(uv.getY(i)) > 0.01) continue;
    n.fromBufferAttribute(normal, i);
    expect(Math.abs(n.x)).toBeGreaterThan(0.97);
    behind++;
  }
  const span = back.getSize(new THREE.Vector3());
  expect(behind).toBe(2);
  expect(span.y).toBeCloseTo(0.02, 4);
  expect(span.x).toBeCloseTo(0.006, 4);
  band.dispose();
});

it("keeps the goggle hardware in its own tint when batched", () => {
  const stud = goggleStud(0.006);
  const colours = stud.getAttribute("color");
  expect(colours.count).toBe(stud.getAttribute("position").count);
  expect(Math.min(...colours.array)).toBeGreaterThan(0);
  expect(Math.max(...colours.array)).toBeLessThan(1);
  stud.dispose();
});
