import {
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  MathUtils,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
} from "three";
import { expect, it } from "vitest";
import { layerContact } from "../newsContact";

function outfit(inner: number[][], outer: number[][], interleaved = false) {
  const body = new Group();
  const pelvis = new Bone(),
    torso = new Bone();
  torso.name = "Torso";
  torso.position.y = 0.6;
  body.add(pelvis);
  pelvis.add(torso);
  body.updateMatrixWorld();
  const skeleton = new Skeleton([pelvis, torso]);
  const panel = (name: string, vertices: number[][], weight: number) => {
    const geometry = new BufferGeometry();
    const position = interleaved
      ? new InterleavedBufferAttribute(
          new InterleavedBuffer(new Float32Array(vertices.flatMap(v => [7, ...v])), 4),
          3,
          1
        )
      : new Float32BufferAttribute(vertices.flat(), 3);
    geometry.setAttribute("position", position);
    geometry.setAttribute("restPosition", new Float32BufferAttribute(vertices.flat(), 3));
    geometry.setAttribute("uv1", new Float32BufferAttribute(new Float32Array(vertices.length * 2), 2));
    geometry.setAttribute(
      "skinIndex",
      new Uint16BufferAttribute(
        vertices.flatMap(() => [0, 1, 0, 0]),
        4
      )
    );
    geometry.setAttribute(
      "skinWeight",
      new Float32BufferAttribute(
        vertices.flatMap(() => [1 - weight, weight, 0, 0]),
        4
      )
    );
    geometry.setIndex(vertices.map((_, i) => i));
    geometry.computeVertexNormals();
    const mesh = new SkinnedMesh(geometry);
    mesh.name = name;
    mesh.bind(skeleton);
    body.add(mesh);
    return position;
  };
  const lining = panel("BaseLayer", inner, 1);
  const shirt = panel("StaffShirt", outer, 0.5);
  return { torso, lining, shirt, resolve: layerContact(body, "AD", pelvis, new Vector3()) };
}

it("腰前の角度が一周する位置でも内側の布に接触し、離れると古い半径を使わない", () => {
  const r = 0.078,
    angle = 0.012,
    z = r * Math.cos(angle);
  const point = (r: number, theta: number, y: number) => [r * Math.sin(theta), y, 0.026 + r * Math.cos(theta)];
  const { lining, shirt, resolve } = outfit(
    [point(0.089, -0.02, 0.0175), point(0.089, -0.01, 0.018), point(0.089, -0.02, 0.0185)],
    [point(r, angle, 0.018), point(r, Math.PI / 2, 0.018), point(r, angle, 0.4)]
  );
  const outside = shirt.array.slice(3);
  resolve();
  const push = (0.089 + 0.005 - r) * (1 - MathUtils.smoothstep(z, 0.014, 0.093));
  expect(shirt.getZ(0)).toBeCloseTo(0.026 + (r + push) * Math.cos(angle), 7);
  expect(shirt.getX(0)).toBeCloseTo((r + push) * Math.sin(angle), 7);
  expect(shirt.array.slice(3)).toEqual(outside);
  for (let i = 0; i < 3; i++) lining.setZ(i, 0.075);
  const first = shirt.array.slice();
  resolve();
  expect(shirt.array).toEqual(first);
});

it.each([false, true])("胴体の回旋時も表裏それぞれへの押し戻しを型紙へ移す（交互配置 %s）", interleaved => {
  const surface = (z: number) => [
    [-0.1, 0.25, z],
    [0.1, 0.25, z],
    [0, 0.4, z],
  ];
  const { torso, shirt, resolve } = outfit(
    [...surface(0.09), ...surface(-0.08)],
    [
      [0.02, 0.295, 0.082],
      [-0.02, 0.295, -0.07],
      [0, 0.31, 0.12],
    ],
    interleaved
  );
  const yaw = 0.1;
  torso.rotation.y = yaw;
  resolve();
  for (const [i, x, z, target] of [
    [0, 0.02, 0.082, 0.0905],
    [1, -0.02, -0.07, -0.0805],
  ]) {
    const depth = (z + x * Math.sin(yaw) + z * Math.cos(yaw)) / 2;
    const push = target - depth + Math.sign(target) * 0.0005;
    expect(shirt.getX(i)).toBeCloseTo(x + Math.tan(yaw / 2) * push, 7);
    expect(shirt.getZ(i)).toBeCloseTo(z + push, 7);
  }
  expect(shirt.getZ(2)).toBeCloseTo(0.12, 7);
  if (interleaved) expect(shirt.array[4]).toBe(7);
});

it.each([false, true])("負荷調整中も現在の腕に沿わせ、前回の接触量だけを一度足す（交互配置 %s）", interleaved => {
  const surface = (z: number) => [
    [-0.1, 0.25, z],
    [0.1, 0.25, z],
    [0, 0.4, z],
  ];
  const { lining, shirt, resolve } = outfit(
    [...surface(0.09), ...surface(-0.08)],
    [
      [0.02, 0.295, 0.082],
      [-0.02, 0.295, -0.07],
      [0, 0.31, 0.12],
    ],
    interleaved
  );
  let bend = 0.001;
  const fit = () => shirt.setY(2, shirt.getY(2) + bend);
  resolve("sample", fit);
  const contact = shirt.getZ(0);
  expect(contact).toBeGreaterThan(0.09);
  for (let i = 0; i < 3; ++i) lining.setZ(i, 0.073);
  bend = -0.019;
  resolve("follow", fit);
  expect(shirt.getY(2)).toBeCloseTo(0.291, 6);
  expect(shirt.getZ(0)).toBeCloseTo(contact, 7);
  if (interleaved) expect(shirt.array[4]).toBe(7);
  shirt.setZ(0, 0.082);
  resolve("full");
  expect(shirt.getZ(0)).toBeCloseTo(0.082, 7);
});
