import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { createCourseWoods } from "../courseWoods";
import { racePlantings } from "../infieldLayout";
import { createCourseUniforms } from "../surfaceCommon";

// One isolated crown and one low shrub. No neighbouring canopy can
// account for an exposure difference between the sides of this tree.
vi.mock("../infieldLayout", () => ({
  racePlantings: vi.fn(() => [
    { x: 0, z: 0, height: 12 },
    { x: 15, z: 0, height: 2, shrub: true },
  ]),
}));

it("grounds the lower roadside growth without changing subsequent trees or adding draws", () => {
  const map = new THREE.Texture();
  const ground = (x: number, z: number) => 0.13 * x + 0.17 * z;
  const shrub = { x: 4, z: 8, height: 4.1, shrub: true };
  const skirt = { x: 4.3, z: 9.4 };
  const tree = { x: 41, z: 12, height: 11 };
  const make = () => createCourseWoods(map, createCourseUniforms(new THREE.Vector3(0, 1, 0)), true, ground);
  vi.mocked(racePlantings)
    .mockReturnValueOnce([shrub, tree])
    .mockReturnValueOnce([{ ...shrub, skirt }, tree]);
  const base = make(),
    verge = make();
  try {
    expect(verge.group.children).toHaveLength(2);
    const [wood, foliage] = verge.group.children as THREE.InstancedMesh[];
    const [trunk, control] = base.group.children as THREE.InstancedMesh[];
    expect(wood.instanceMatrix.array).toEqual(trunk.instanceMatrix.array);
    expect(foliage.count).toBe(control.count + 1);
    expect(foliage.instanceMatrix.array.slice(32)).toEqual(control.instanceMatrix.array.slice(16));
    const shape = foliage.geometry.getAttribute("spray");
    expect(shape.array.slice(8)).toEqual(control.geometry.getAttribute("spray").array.slice(4));
    expect(shape.getY(0)).toBeLessThanOrEqual(-1);
    expect(shape.getY(1)).toBeLessThanOrEqual(-1);
    expect(shape.getX(1)).toBeGreaterThanOrEqual(4); // Lateral spray, no second trunk.
    const lower = new THREE.Matrix4();
    foliage.getMatrixAt(1, lower);
    expect(lower.elements[12]).toBeCloseTo(skirt.x);
    expect(lower.elements[14]).toBeCloseTo(skirt.z);
    expect(lower.elements[13]).toBeLessThan(ground(skirt.x, skirt.z));
    expect(lower.elements[13] + lower.elements[5]).toBeGreaterThan(ground(skirt.x, skirt.z));
  } finally {
    base.dispose();
    verge.dispose();
    map.dispose();
  }
});

it.each([true, false])("connects each street tree fork to its own spray above the hedge (detailed=%s)", detailed => {
  const map = new THREE.Texture();
  const ground = 0.38;
  vi.mocked(racePlantings).mockReturnValueOnce([{ x: 4, z: 9, height: 12, roadside: true }]);
  const stand = createCourseWoods(map, createCourseUniforms(new THREE.Vector3(0, 1, 0)), detailed, () => ground);
  try {
    expect(stand.group.children).toHaveLength(2);
    const [wood, foliage] = stand.group.children as THREE.InstancedMesh[];
    const boughs = detailed ? 3 : 2;
    expect(wood.count).toBe(3 + boughs * 2);
    expect(foliage.count).toBe(1 + boughs);
    const pose = new THREE.Matrix4();
    // The cylindrical meshes overlap by four percent at each end.
    function end(i: number, side: number) {
      wood.getMatrixAt(i, pose);
      return new THREE.Vector3(0, (side * 0.5) / 1.08, 0).applyMatrix4(pose);
    }
    const fork = end(1, 1);
    expect(fork.y).toBeGreaterThan(ground + 3.4);
    for (let i = 0; i <= boughs; i++) {
      const stem = i === 0 ? 2 : 1 + i * 2;
      expect(end(stem, -1).distanceTo(fork)).toBeLessThan(1e-5);
      if (i) expect(end(stem, 1).distanceTo(end(stem + 1, -1))).toBeLessThan(1e-5);
      const tip = end(i === 0 ? stem : stem + 1, 1);
      foliage.getMatrixAt(i, pose);
      const local = tip.applyMatrix4(pose.invert());
      expect(Math.hypot(local.x, local.z)).toBeLessThan(1e-5);
      expect(local.y).toBeGreaterThan(0.1);
      expect(local.y).toBeLessThan(0.5);
    }
  } finally {
    stand.dispose();
    map.dispose();
  }
});

it.each([true, false])("connects the trunk to the root flare without a gap or a step (detailed=%s)", detailed => {
  const map = new THREE.Texture();
  const ground = 1.73;
  const stand = createCourseWoods(map, createCourseUniforms(new THREE.Vector3(1, 1, 0)), detailed, () => ground);
  try {
    const wood = stand.group.children[0] as THREE.InstancedMesh<THREE.CylinderGeometry>;
    const flare = new THREE.Matrix4(),
      trunk = new THREE.Matrix4();
    wood.getMatrixAt(0, flare);
    wood.getMatrixAt(1, trunk);
    const top = new THREE.Vector3(0, 0.5, 0);
    const foot = top.clone().negate();
    const soil = wood.geometry.getAttribute("soilLevel");
    expect(soil.count).toBe(wood.count);
    expect(soil.getX(0)).toBeCloseTo(ground);
    expect(soil.getX(1)).toBe(soil.getX(0));
    expect(foot.clone().applyMatrix4(flare).y).toBeLessThan(soil.getX(0));
    expect(top.clone().applyMatrix4(flare).y).toBeGreaterThan(soil.getX(0));
    expect(top.applyMatrix4(flare).y).toBeGreaterThan(foot.applyMatrix4(trunk).y);
    const { radiusTop, radiusBottom } = wood.geometry.parameters;
    const diameter = (matrix: THREE.Matrix4, r: number) =>
      2 * r * new THREE.Vector3().setFromMatrixColumn(matrix, 0).length();
    const ratio = diameter(flare, radiusTop) / diameter(trunk, radiusBottom);
    expect(ratio).toBeGreaterThan(0.92);
    expect(ratio).toBeLessThan(1.08);
  } finally {
    stand.dispose();
    map.dispose();
  }
});

it.each([true, false])("shades the far side of each fork without moving the branches (detailed=%s)", detailed => {
  const map = new THREE.Texture();
  const make = (sunX: number) =>
    createCourseWoods(map, createCourseUniforms(new THREE.Vector3(sunX, 1, 0)), detailed, () => 0);
  const east = make(1),
    west = make(-1);
  try {
    const forks = detailed ? 3 : 2;
    expect(east.group.children).toHaveLength(2);
    const [wood, leaves] = east.group.children as THREE.InstancedMesh[];
    const reversed = west.group.children[1] as THREE.InstancedMesh;
    expect(wood.count).toBe(2 + forks);
    expect(leaves.count).toBe(2 + forks);
    expect(leaves.instanceMatrix.array).toEqual(reversed.instanceMatrix.array);
    const growth = leaves.geometry.getAttribute("spray");
    const light = leaves.geometry.getAttribute("canopySun");
    const reverseLight = reversed.geometry.getAttribute("canopySun");
    let contrast = 0;
    for (let i = 1; i <= forks; i++) {
      const branchX = leaves.instanceMatrix.array[i * 16 + 12];
      const change = light.getX(i) - reverseLight.getX(i);
      expect(change * branchX).toBeGreaterThanOrEqual(0);
      expect(light.getY(i)).toBeGreaterThanOrEqual(light.getX(i));
      expect(growth.getY(i)).toBeGreaterThan(0);
      contrast = Math.max(contrast, Math.abs(change));
    }
    expect(contrast).toBeGreaterThan(0.3);
    expect(growth.getY(forks + 1)).toBeLessThan(0);
  } finally {
    east.dispose();
    west.dispose();
    map.dispose();
  }
});
