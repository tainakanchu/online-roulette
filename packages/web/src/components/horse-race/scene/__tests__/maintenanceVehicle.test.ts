import { expect, it } from "vitest";
import * as THREE from "three";
import type { ModelNode } from "../models";
import { fitMaintenanceVehicle, maintenanceContacts } from "../maintenanceVehicle";

it.each(["HarrowTractor", "WaterTruck"] as const)(
  "%sは駐車範囲内で車軸の真下に影を落とし、部材ごとに描画を増やさない",
  name => {
    const tractor = name === "HarrowTractor";
    const part = (materialName: string) => ({
      materialName,
      geometry: new THREE.BoxGeometry(),
      color: new THREE.Color(),
    });
    const tire = part("Tire");
    const node: ModelNode = {
      origin: new THREE.Vector3(),
      parts: [tire, part("PaintGreen"), part("SteelGrey"), ...(tractor ? [] : [part("Glass")])],
    };
    fitMaintenanceVehicle(name, node);
    expect(node.parts.map(p => p.materialName).sort()).toEqual(
      tractor ? ["CabGlass", "Coachwork", "Tire"] : ["Coachwork", "Glass", "Tire"]
    );
    expect(node.parts).toContain(tire);
    const body = node.parts.find(p => p.materialName === "Coachwork")!.geometry;
    expect(body.getAttribute("position").count).toEqual(body.getAttribute("normal").count);
    expect(body.getAttribute("position").count).toEqual(body.getAttribute("color").count);
    expect(body.index!.count / 3).toBeLessThan(6500);
    for (const { geometry } of node.parts) {
      geometry.computeBoundingBox();
      const { min, max } = geometry.boundingBox!;
      expect(Math.max(Math.abs(min.x), max.x)).toBeLessThanOrEqual(tractor ? 4.55 : 4.52);
      expect(Math.max(Math.abs(min.z), max.z)).toBeLessThanOrEqual(tractor ? 3.3 : 1.86);
    }
    const contacts = maintenanceContacts(name);
    expect(contacts).toHaveLength(tractor ? 4 : 6);
    const mesh = new THREE.Mesh(body);
    for (const { x, z } of contacts) {
      const y = tractor ? (x < 1 ? 1.029 : 0.689) : 0.74;
      const side = Math.sign(z);
      const ray = new THREE.Raycaster(new THREE.Vector3(x, y, side * 3.4), new THREE.Vector3(0, 0, -side));
      const [hub] = ray.intersectObject(mesh);
      const width = tractor && x < 1 ? 0.6 : 0.38;
      expect(Math.abs(hub.point.z)).toBeCloseTo(Math.abs(z) + width / 2 + 0.112, 3);
    }
  }
);
