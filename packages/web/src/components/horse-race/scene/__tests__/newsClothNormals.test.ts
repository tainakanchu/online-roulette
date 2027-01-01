import { BufferGeometry, Float32BufferAttribute, InterleavedBuffer, InterleavedBufferAttribute } from "three";
import { expect, it } from "vitest";
import { changedClothNormals, clothNormals } from "../newsClothNormals";

it("布を繰り返し曲げても、面積が違う三角形と潰れた裾の頂点法線がThree.jsと一致する", () => {
  const panel = new BufferGeometry();
  const position = new Float32BufferAttribute([0, 0, 0, 0.02, 0, 0.03, 0, 0.17, 0, -0.4, 0, 0, 0, 0, 0], 3);
  panel.setAttribute("position", position);
  panel.setIndex([0, 1, 2, 2, 3, 0, 4, 0, 3]);
  panel.computeVertexNormals();
  const normal = panel.attributes.normal;
  const update = clothNormals(panel);
  for (const depth of [0.14, -0.03, 0, 0.14]) {
    position.setZ(1, depth);
    const expected = panel.clone();
    expected.computeVertexNormals();
    update();
    expect(panel.attributes.normal).toBe(normal);
    expect(normal.array).toEqual(expected.attributes.normal.array);
    expect(normal.getZ(4)).toBe(0);
  }
});

it("頂点が交互配置の布や非インデックス形状も隣の属性を変更しない", () => {
  const panel = new BufferGeometry();
  const data = new InterleavedBuffer(new Float32Array([0, 0, 0, 7, 1, 0, 0, 8, 0, 1, 0, 9]), 4);
  panel.setAttribute("position", new InterleavedBufferAttribute(data, 3, 0));
  const before = data.array.slice();
  const update = clothNormals(panel);
  update();
  expect(panel.attributes.normal.getZ(1)).toBe(1);
  expect(data.array).toEqual(before);
});

it("型紙と腕と裾の更新印が重なっても最終形だけで法線を作り、押し戻しのない面は書き換えない", () => {
  const panel = new BufferGeometry();
  const position = new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3);
  const normal = new Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3);
  panel.setAttribute("position", position);
  panel.setAttribute("normal", normal);
  panel.setIndex([0, 1, 2]);
  const finish = changedClothNormals(panel);
  finish();
  expect(normal.version).toBe(0);
  for (const z of [-0.3, 0.2, 1]) {
    position.setZ(2, z);
    position.needsUpdate = true;
  }
  finish();
  finish();
  expect(normal.version).toBe(1);
  expect(normal.getY(0)).toBeCloseTo(-Math.SQRT1_2);
  position.setZ(2, 0);
  position.needsUpdate = true;
  finish();
  expect(normal.version).toBe(2);
  expect(normal.getZ(0)).toBe(1);
});
