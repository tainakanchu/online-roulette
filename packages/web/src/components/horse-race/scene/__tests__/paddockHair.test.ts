import * as THREE from "three";
import { HandlerHair, handlerHairGeometry } from "../paddockHair";

it.each([false, true])("anchors handler hair under the helmet and settles after a gust (tied=%s)", tied => {
  const head = new THREE.Group();
  const hair = new HandlerHair(head, handlerHairGeometry(tied), [], tied);
  const wind = new THREE.Vector3(), sample = () => wind;
  const mesh = hair.mesh, rest = mesh.geometry.getAttribute("position");
  const tip = 18, at = (i: number) => mesh.getVertexPosition(i, new THREE.Vector3());
  const root = at(0);
  hair.update(0, sample);
  wind.z = 8;
  for (let i = 0; i < 120; i++) hair.update(1 / 60, sample);
  const displaced = at(tip);
  expect(displaced.distanceTo(new THREE.Vector3().fromBufferAttribute(rest, tip))).toBeGreaterThan(0.004);
  expect(at(0).distanceTo(root)).toBe(0);
  wind.z = -8;
  hair.update(1 / 120, sample);
  expect(at(tip).distanceTo(displaced)).toBeLessThan(0.001);
  for (let i = 0; i < 120; i++) hair.update(1 / 60, sample);
  expect(at(tip).z).toBeLessThan(displaced.z);
  wind.setScalar(0); head.position.x = 150;
  hair.update(1 / 60, sample);
  expect(mesh.morphTargetInfluences).toEqual([0, 0, 0]);
});
