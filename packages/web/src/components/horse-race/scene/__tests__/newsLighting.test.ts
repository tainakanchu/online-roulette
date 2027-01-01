import { Bone, Group, Mesh, type PlaneGeometry, type ShaderMaterial } from "three";
import { expect, it } from "vitest";
import { shoeContacts } from "../newsLighting";

it.each([
  { who: "キャスター", crew: false, height: 0.081 },
  { who: "AD", crew: true, height: 0.095 },
])("$who が横を向いて爪先を残しても、浮いた踵だけ影が薄くなる", ({ crew, height }) => {
  const group = new Group();
  group.position.set(1, 0.08, -0.2);
  group.rotation.y = Math.PI / 3;
  const left = new Bone();
  const right = new Bone();
  left.name = "AnkleL";
  right.name = "AnkleR";
  left.position.set(0.1, height, 0);
  right.position.set(-0.1, height, 0);
  group.add(left, right);

  const shadows = shoeContacts(group, crew);
  shadows.update();
  const feet = group.children.filter((object): object is Mesh<PlaneGeometry, ShaderMaterial> => object instanceof Mesh);
  expect(feet).toHaveLength(2);
  const raised = feet.find(foot => foot.position.x > 0)!;
  const planted = feet.find(foot => foot.position.x < 0)!;
  const gap = (foot: typeof raised) => foot.material.uniforms.height.value;
  expect(gap(raised).length()).toBeCloseTo(0);
  expect(gap(planted).length()).toBeCloseTo(0);

  left.rotation.set(0.2, 0.48, 0, "YXZ");
  left.position.y += 0.02;
  shadows.update();
  expect(raised.rotation.y).toBeCloseTo(0.48);
  expect(gap(raised).x).toBeGreaterThan(0.02);
  expect(gap(raised).y).toBe(0);
  expect(gap(planted).length()).toBeCloseTo(0);
  left.position.y += 0.14;
  shadows.update();
  expect(gap(raised).y).toBeGreaterThan(0.13);
  expect(gap(planted).length()).toBeCloseTo(0);
  shadows.dispose();
});
