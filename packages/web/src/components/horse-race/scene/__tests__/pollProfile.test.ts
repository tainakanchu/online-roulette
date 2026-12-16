import { expect, it, vi } from "vitest";
import { textureImage } from "./textureImage";
import * as THREE from "three";
import { fitCoatUV } from "../coatProjection";
import { NECK_ANGLE, NECK_LENGTH, NECK_ROOT, neckShape } from "../horseAnatomy";
import { shapeRacehorse } from "../horseMuscles";
import { pollProfile } from "../pollProfile";

function skin() {
  const mesh = neckShape()
    .rotateZ(NECK_ANGLE)
    .translate(...NECK_ROOT);
  const count = mesh.getAttribute("position").count;
  mesh.setAttribute("skinIndex", new THREE.Uint8BufferAttribute(count * 4, 4));
  mesh.setAttribute("skinWeight", new THREE.Float32BufferAttribute(count * 4, 4));
  return fitCoatUV(shapeRacehorse(mesh));
}

it("頬と重なる首の実測幅、毛流れの座標、面の傾きを同じ位置で復元できる", () => {
  const mesh = skin();
  const map = pollProfile(mesh);
  const { data, width: size } = textureImage(map);
  const point = new THREE.Vector3(),
    normal = new THREE.Vector3(),
    recovered = new THREE.Vector3();
  const origin = new THREE.Vector3(...NECK_ROOT),
    z = new THREE.Vector3(0, 0, 1);
  const { position, normal: normals, neckProjection } = mesh.attributes;
  let checked = 0,
    widthError = 0,
    uvError = 0,
    agreement = 1;
  for (let i = 0; i < position.count; ++i) {
    point.fromBufferAttribute(position, i).sub(origin).applyAxisAngle(z, -NECK_ANGLE);
    if (Math.abs(point.z) < 0.085 || point.x < 0.56 || point.x > 0.94 || Math.abs(point.y) > 0.13) continue;
    const col = Math.floor((1 + (point.x - NECK_LENGTH) / 0.5) * size);
    const row = Math.floor((0.5 + point.y / 0.5) * size);
    const offset = (col + row * size) * 4;
    widthError = Math.max(widthError, Math.abs((data[offset + 3] / 255) * 0.25 - Math.abs(point.z)));
    recovered.fromArray(data, offset).divideScalar(127.5).subScalar(1).normalize();
    recovered.z *= Math.sign(point.z);
    normal.fromBufferAttribute(normals, i).applyAxisAngle(z, -NECK_ANGLE);
    agreement = Math.min(agreement, normal.dot(recovered));
    for (let k = 0; k < 3; ++k) {
      const value = data[offset + size * size * 4 + k] / 255;
      uvError = Math.max(uvError, Math.abs(value - neckProjection.getComponent(i, k)));
    }
    ++checked;
  }
  expect(checked).toBeGreaterThan(50);
  expect(widthError).toBeLessThan(0.006);
  expect(agreement).toBeGreaterThan(0.97);
  expect(uvError).toBeLessThan(0.03);
  mesh.dispose();
});

it("顎を丸める位置を首のメッシュの下端から5mm以内に保つ", () => {
  const mesh = skin();
  const { data, width: size } = textureImage(pollProfile(mesh));
  const p = mesh.getAttribute("position");
  const point = new THREE.Vector3(),
    root = new THREE.Vector3(...NECK_ROOT),
    z = new THREE.Vector3(0, 0, 1);
  let checked = 0;
  for (let i = 0; i < p.count; i++) {
    point.fromBufferAttribute(p, i).sub(root).applyAxisAngle(z, -NECK_ANGLE);
    if (point.y >= 0 || Math.abs(point.z) > 0.001 || point.x < 0.58 || point.x > 0.89) continue;
    const col = Math.floor((1 + (point.x - NECK_LENGTH) / 0.5) * size);
    const bottom = (-data[(size * size + col) * 4 + 3] / 255) * 0.25;
    expect(Math.abs(bottom - point.y)).toBeLessThan(0.005);
    checked++;
  }
  expect(checked).toBeGreaterThan(3);
  mesh.dispose();
});

it("同じ形状を使う馬の間で共有し、形状の破棄時に対応するテクスチャだけを解放する", () => {
  const indexed = skin(),
    flat = indexed.toNonIndexed();
  const first = pollProfile(indexed),
    other = pollProfile(flat);
  expect(pollProfile(indexed)).toBe(first);
  expect(first).not.toBe(other);
  const expected = textureImage(other).data;
  expect(textureImage(first).data.every((v, i) => v === expected[i])).toBe(true);
  const dispose = vi.fn();
  first.addEventListener("dispose", dispose);
  flat.dispose();
  expect(dispose).not.toHaveBeenCalled();
  indexed.dispose();
  expect(dispose).toHaveBeenCalledTimes(1);
});
