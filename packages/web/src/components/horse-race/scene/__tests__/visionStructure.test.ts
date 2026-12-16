import { expect, it, vi } from "vitest";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { takeNode } from "../models";
import { createCourseUniforms } from "../surfaceCommon";
import { VISION_CENTER_Y, VISION_HEIGHT, VISION_WIDTH } from "../visionDimensions";
import { createVisionStructure } from "../visionStructure";

vi.mock("../models", () => ({ takeNode: vi.fn() }));

it("preserves the height of the inspection rail and drops its deck and brackets with the opening", () => {
  // Samples from the original glTF – the outer trim sits just behind the handrail returns.
  const sockets = Array.from({ length: 17 }, (_, i) => [(i - 8) * 2.4, 3.85, 1.1]);
  const brackets = Array.from({ length: 13 }, (_, i) => [(i - 6) * 3, 3.64, 1.02]);
  const geometry = new THREE.BufferGeometry();
  const points = new THREE.Float32BufferAttribute(
    [
      0,
      3.85,
      1.1,
      0,
      4.815,
      1.1,
      0,
      4.815,
      0.25,
      0,
      3.64,
      -0.33,
      0,
      3.64,
      1.19,
      0,
      3.86,
      0.23,
      ...sockets.flat(),
      ...brackets.flat(),
    ],
    3
  );
  geometry.setAttribute("position", points);
  vi.mocked(takeNode).mockReturnValue({
    origin: new THREE.Vector3(),
    parts: [{ geometry, materialName: "SteelGrey", color: new THREE.Color() }],
  });
  const structure = createVisionStructure({} as GLTF, createCourseUniforms(new THREE.Vector3(0, 1, 0)));
  try {
    const sill = VISION_CENTER_Y - VISION_HEIGHT / 2;
    expect(points.getY(1) - points.getY(0)).toBeCloseTo(0.965, 5);
    expect(points.getY(1)).toBeCloseTo(points.getY(2), 5);
    expect(points.getY(1)).toBeLessThan(sill - 0.15);
    expect(points.getY(3)).toBeCloseTo(points.getY(4), 5);
    expect(points.getY(3)).toBeCloseTo(points.getY(0) - 0.21, 5);
    expect(points.getY(5)).toBeGreaterThan(sill - 0.55);
    // The two short outer bays need the same compression as the trim.
    // Check actual contact at the foot and both rails on every upright.
    const hardware = structure.group.children.find(o => o instanceof THREE.InstancedMesh)!;
    const matrix = new THREE.Matrix4();
    const unit = new THREE.Box3().setFromBufferAttribute(hardware.geometry.attributes.position);
    const joins = sockets.flatMap((_, i) =>
      [0, 4.335 - 3.85, 4.815 - 3.85].map(dy => {
        const post = new THREE.Vector3().fromBufferAttribute(points, i + 6);
        post.y += dy;
        return post;
      })
    );
    // Each hanger must meet both the bracket and the cable tray below.
    const anchors = brackets.map((_, i) => new THREE.Vector3().fromBufferAttribute(points, i + 6 + sockets.length));
    const hangers: THREE.Box3[] = [],
      spans: THREE.Box3[] = [];
    for (let i = 0; i < hardware.count; i++) {
      hardware.getMatrixAt(i, matrix);
      const bounds = unit.clone().applyMatrix4(matrix);
      if (bounds.max.x - bounds.min.x > 0.2) {
        if (bounds.max.y < points.getY(3)) spans.push(bounds);
        continue;
      }
      const index = joins.findIndex(point => bounds.containsPoint(point));
      if (index !== -1) joins.splice(index, 1);
      const bracket = anchors.findIndex(point => bounds.containsPoint(point));
      if (bracket !== -1) {
        hangers.push(bounds);
        anchors.splice(bracket, 1);
      }
    }
    expect(joins).toEqual([]);
    expect(anchors).toEqual([]);
    hangers.sort((a, b) => a.min.x - b.min.x);
    for (let i = 1; i < hangers.length; i++) {
      expect(spans.some(span => span.intersectsBox(hangers[i - 1]) && span.intersectsBox(hangers[i]))).toBe(true);
    }
  } finally {
    structure.dispose();
  }
});

it("keeps the entire display clear and batches the maintenance structure in one draw", () => {
  const uniforms = createCourseUniforms(new THREE.Vector3(0, 1, 0));
  // turf_vision.py の灯体と同じ高さ。枠の縮尺変更で雨樋に埋まらないことも確認する。
  const lamp = new THREE.BoxGeometry(0.21, 0.22, 0.21).translate(18.5, 20.55, -0.15);
  vi.mocked(takeNode).mockReturnValue({
    origin: new THREE.Vector3(),
    parts: [{ geometry: lamp, materialName: "Lamp", color: new THREE.Color() }],
  });
  const structure = createVisionStructure({} as GLTF, uniforms);
  try {
    const batches = structure.group.children.filter(o => o instanceof THREE.InstancedMesh);
    expect(batches).toHaveLength(1);
    const hardware = batches[0];
    expect(hardware.castShadow).toBe(true);
    expect(hardware.receiveShadow).toBe(true);
    const matrix = new THREE.Matrix4();
    const unit = new THREE.Box3().setFromBufferAttribute(hardware.geometry.attributes.position);
    // 発光面の左右と上下は金物に接している。境界での浮動小数点誤差のみ許容する。
    const screen = new THREE.Box3(
      new THREE.Vector3(-VISION_WIDTH / 2, VISION_CENTER_Y - VISION_HEIGHT / 2, 0),
      new THREE.Vector3(VISION_WIDTH / 2, VISION_CENTER_Y + VISION_HEIGHT / 2, 2)
    ).expandByScalar(-0.0001);
    const covered = [];
    const plinths: THREE.Box3[] = [],
      supports: THREE.Box3[] = [];
    let gutterTop = 0;
    for (let i = 0; i < hardware.count; i++) {
      hardware.getMatrixAt(i, matrix);
      const bounds = unit.clone().applyMatrix4(matrix);
      if (bounds.intersectsBox(screen)) covered.push(i);
      const width = bounds.max.x - bounds.min.x;
      if (width < 3 && width > 2 && bounds.min.y < 0 && bounds.max.y > 0.5) plinths.push(bounds);
      if (width > 0.8 && width < 1.3 && bounds.min.y < 0.1 && bounds.max.y > screen.min.y - 0.7) supports.push(bounds);
      if (bounds.min.z >= 0 && bounds.max.x - bounds.min.x > VISION_WIDTH) {
        gutterTop = Math.max(gutterTop, bounds.max.y);
      }
    }
    expect(covered).toEqual([]);
    expect(plinths).toHaveLength(4);
    expect(supports).toHaveLength(4);
    for (const pier of supports) {
      expect(plinths.filter(base => base.intersectsBox(pier))).toHaveLength(1);
    }
    expect(gutterTop).toBeGreaterThan(screen.max.y);
    expect(lamp.boundingBox!.max.y - gutterTop).toBeGreaterThan(0.15);
    hardware.computeBoundingBox();
    expect(hardware.boundingBox!.min.y).toBeLessThanOrEqual(0);
    expect(hardware.boundingBox!.max.y).toBeGreaterThan(screen.max.y + 1.5);
  } finally {
    structure.dispose();
  }
});
