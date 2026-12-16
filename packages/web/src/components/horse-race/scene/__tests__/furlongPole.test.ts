import { expect, it } from "vitest";
import * as THREE from "three";
import { racePathFor } from "../../../../utils/trackPath";
import { furlongGeometry, furlongLayout } from "../furlongPole";

it("includes the start on the outer 1200, changes colour after merging and stays on one lap", () => {
  const sprint = furlongLayout(racePathFor("turf", 1200), "turf", 1200);
  expect(sprint.map(p => p.remaining)).toEqual([200, 400, 600, 800, 1000, 1200]);
  expect(sprint.map(p => p.face)).toEqual(["turf", "turf", "turf", "outer", "outer", "outer"]);
  expect(furlongLayout(racePathFor("turf", 3200), "turf", 3200).map(p => p.face)).toEqual(Array(8).fill("turf"));
  expect(furlongLayout(racePathFor("dirt", 1200), "dirt", 1200).map(p => p.face)).toEqual(Array(6).fill("dirt"));
});

it.each(["turf", "outer", "dirt"] as const)("keeps the rim on the pole and both %s faces readable", face => {
  const cell = { offset: new THREE.Vector2(0.25, 0.625), repeat: new THREE.Vector2(0.125, 0.125) };
  const geometry = furlongGeometry(face, cell);
  const { position, uv, normal } = geometry.attributes;
  const count = [0, 0];
  let highest = 0,
    widest = 0,
    foot = 0,
    corner = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i);
    highest = Math.max(highest, y);
    if (y < 0.5) foot = Math.max(foot, Math.abs(x));
    if (y > 3.1) widest = Math.max(widest, Math.abs(x));
    if (uv.getY(i) < cell.offset.y) continue;
    const side = Math.sign(position.getZ(i));
    count[Number(side > 0)]++;
    corner = Math.max(corner, Math.min(Math.abs(x), Math.abs(y - 3.66)));
    expect(normal.getZ(i) * side).toBeCloseTo(1);
    expect(uv.getX(i)).toBeCloseTo(0.3125 + (side * x * 0.47 * 0.125) / 0.549, 5);
    expect(uv.getY(i)).toBeCloseTo(0.6875 + ((y - 3.66) * 0.47 * 0.125) / 0.549, 5);
  }
  expect(Math.min(...count)).toBeGreaterThan(12);
  expect(highest).toBeGreaterThan(4.2);
  expect(widest).toBeGreaterThan(0.55);
  expect(foot).toBeLessThan(0.25);
  if (face === "dirt") expect(corner).toBeGreaterThan(0.5);
  else expect(corner).toBeLessThan(0.4);
  geometry.dispose();
});
