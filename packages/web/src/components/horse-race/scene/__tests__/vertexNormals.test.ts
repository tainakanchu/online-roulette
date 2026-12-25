import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { headShape } from "../horseAnatomy";
import { faceShape } from "../jockeyFace";
import { racingGlove } from "../jockeyGlove";
import { cutJacket } from "../jockeySilks";
import { raceViewerShape } from "../raceViewerShape";
import { computeVertexNormals } from "../vertexNormals";

/** Compare the bits: the sign of a zero must match as well. */
const bits = ({ array }: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  const { buffer, byteOffset, length } = array as Float32Array;
  return new Uint32Array(buffer, byteOffset, length);
};

function expectSameNormals(geometry: THREE.BufferGeometry) {
  const expected = geometry.clone(),
    actual = geometry.clone();
  expected.computeVertexNormals();
  const three = vi.spyOn(actual, "computeVertexNormals");
  computeVertexNormals(actual);
  expect(three).not.toHaveBeenCalled();
  const [a, b] = [expected, actual].map(g => g.getAttribute("normal") as THREE.BufferAttribute);
  expect(b.count).toBe(a.count);
  expect(b.version).toBe(a.version);
  expect(bits(b)).toEqual(bits(a));
}

it.each<[string, () => THREE.BufferGeometry]>([
  ["horse's head", () => headShape(47)],
  ["jockey's face", () => faceShape(new THREE.Vector3(0.3, -0.2, 0.5))],
  ["jacket", () => cutJacket(3303216448)],
  ["spectator", () => raceViewerShape("cheer", true)],
  ["distant spectator", () => raceViewerShape("camera", false)],
])("matches three on the %s", (_, build) => {
  const geometry = build();
  expectSameNormals(geometry);
  // Builders also ask before the attribute exists, and for unindexed cloth.
  geometry.deleteAttribute("normal");
  expectSameNormals(geometry);
  expectSameNormals(geometry.toNonIndexed());
});

it("matches three on every part of the glove", () => {
  racingGlove(1, true).forEach(expectSameNormals);
});

it("matches three on 32-bit indices, collapsed triangles and corners no triangle uses", () => {
  const knot = new THREE.TorusKnotGeometry(1, 0.3, 300, 24);
  knot.setIndex(new THREE.BufferAttribute(Uint32Array.from(knot.index!.array), 1));
  expectSameNormals(knot);
  const patch = new THREE.BufferGeometry();
  const points = [0, 0, 0, 1, 0, 0.1, 0, 1, 0.3, 1, 1, -0.2, 5, 5, 5];
  patch.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  patch.setIndex([0, 1, 2, 1, 1, 3, 2, 1, 3, 3, 0, 3, 2, 2, 2]);
  expectSameNormals(patch);
});

it("leaves packed and interleaved attributes to three", () => {
  const packed = new THREE.PlaneGeometry(1, 1, 2, 2);
  packed.setAttribute("normal", new THREE.Int16BufferAttribute(new Int16Array(27), 3, true));
  const expected = packed.clone();
  expected.computeVertexNormals();
  computeVertexNormals(packed);
  expect(packed.getAttribute("normal").array).toEqual(expected.getAttribute("normal").array);

  const interleaved = new THREE.BufferGeometry();
  const buffer = new THREE.InterleavedBuffer(new Float32Array([0, 0, 0, 9, 1, 0, 0, 9, 0, 1, 0, 9]), 4);
  interleaved.setAttribute("position", new THREE.InterleavedBufferAttribute(buffer, 3, 0));
  computeVertexNormals(interleaved);
  expect(Array.from(interleaved.getAttribute("normal").array)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
});
