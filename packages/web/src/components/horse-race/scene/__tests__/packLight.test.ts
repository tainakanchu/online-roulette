import { expect, it } from "vitest";
import { Group } from "three";
import { JockeyArticulation } from "../jockeyPose";
import { PackLight } from "../packLight";

function runner(x: number, z: number, yaw = 0) {
  const field = new Group(),
    body = new Group(),
    head = new Group();
  field.rotation.y = yaw;
  body.position.set(x, 0, z);
  head.position.set(1.18, 2.02, 0);
  head.rotation.z = -0.77;
  field.add(body);
  body.add(head);
  field.updateMatrixWorld();
  const light = new PackLight();
  light.place(body, head);
  return { light, body, head };
}

it("keeps both flanks shaded between two runners and resets when the field separates", () => {
  const { light, body, head } = runner(0, 0);
  light.block(runner(0, 1.12).light);
  expect(light.lobes[5].z).toBeGreaterThan(0.3);
  expect(light.lobes[1].w).toBe(0);
  const left = light.lobes[5].clone();
  light.block(runner(0, -1.12).light);
  expect(light.lobes[1].z).toBeCloseTo(-left.z);
  expect(light.lobes[5]).toEqual(left);
  light.place(body, head);
  light.block(light);
  light.block(runner(0, -3.4).light);
  light.block(runner(8, 0).light);
  expect(light.lobes.every(v => v.lengthSq() === 0)).toBe(true);
});

it("moves the obstruction from the muzzle to the quarters when passing on a bend", () => {
  const sample = (x: number, yaw: number) => {
    const { light } = runner(0, 0, yaw);
    light.block(runner(x, 0.93, yaw).light);
    return light.lobes;
  };
  const behind = sample(1.96, 0);
  const turning = sample(1.96, Math.PI / 2);
  expect(behind[7].w).toBeGreaterThan(behind[4].w * 5);
  expect(turning[7].w).toBeCloseTo(behind[7].w);
  expect(turning[7].x).toBeCloseTo(behind[7].z);
  const ahead = sample(-1.96, Math.PI / 2);
  expect(ahead[4].w).toBeGreaterThan(ahead[7].w * 5);
});

it("samples the posed head and fades through the centre of the wake", () => {
  const { light, body, head } = runner(0, 0);
  const shadow = (z: number) => {
    body.updateMatrixWorld();
    light.place(body, head);
    light.block(runner(2.84, z).light);
    return light.lobes[3].w + light.lobes[7].w;
  };
  expect(shadow(0.001)).toBeCloseTo(shadow(-0.001), 5);
  const extended = shadow(0);
  head.position.x -= 0.28;
  expect(shadow(0)).toBeLessThan(extended);
});

it("returns a neighbour's linear coat colour only to the facing side and clears it on a cut", () => {
  const { light, body, head } = runner(0, 0);
  const neighbour = runner(0, 1.12);
  neighbour.light.setColours("#ff0000", { cloth: "#ffffff", sleeve: "#ffffff" });
  light.block(neighbour.light);
  const near = light.returnLight[5];
  expect(near.x).toBeGreaterThan(0.3);
  expect(near.x).toBeCloseTo(light.lobes[5].w);
  expect(near.y + near.z).toBe(0);
  expect(light.returnLight[1].length()).toBe(0);
  light.place(body, head);
  expect(light.returnLight.every(v => v.lengthSq() === 0)).toBe(true);
});

it("follows the rider's shoulders through the drive and drops the silks in the paddock", () => {
  const { light, body, head } = runner(0, 0);
  const neighbour = runner(0.38, 1.05);
  neighbour.light.setColours("#000000", { cloth: "#00ff00", sleeve: "#0000ff" });
  const rig = new JockeyArticulation(neighbour.body, 15);
  const sample = (reach?: number) => {
    rig.hips.position.set(-0.12, 1.97, 0);
    rig.sides.forEach(({ shoulder }, i) => shoulder.position.set(reach ?? 0, 2.04, i ? -0.15 : 0.15));
    neighbour.light.place(
      neighbour.body,
      neighbour.head,
      reach === undefined
        ? undefined
        : {
            hips: rig.hips.position,
            sides: rig.sides,
          }
    );
    light.place(body, head);
    light.block(neighbour.light);
    return light.returnLight[6].clone();
  };
  const before = sample(0.14),
    after = sample(0.69);
  expect(after.y).toBeGreaterThan(before.y);
  expect(after.z / (after.y + after.z)).toBeCloseTo(0.36);
  expect(after.x).toBe(0);
  expect(sample().length()).toBe(0);
  expect(sample(0.14)).toEqual(before);
});
