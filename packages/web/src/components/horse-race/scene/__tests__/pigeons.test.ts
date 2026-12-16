import { expect, it, vi } from "vitest";
import * as THREE from "three";
import { DISTANCE_STEP, MAX_DISTANCE, MIN_DISTANCE } from "@tainakanchu/roulette-core";
import { FINISH_S, racePathFor } from "../../../../utils/trackPath";
import { Pigeons } from "../pigeons";

vi.mock("../models", () => ({}));
vi.mock("../environment", async () => ({
  FINISH_X: (await vi.importActual<typeof import("../../../../utils/trackPath")>("../../../../utils/trackPath"))
    .FINISH_S,
}));

it.each(["turf", "dirt"] as const)("%sの全距離で、3群とも馬群が最初に通る前に飛び立つ", surface => {
  const flock = new Pigeons({
    parts: new Map(),
    headJoint: new THREE.Vector3(),
    shoulderLeft: new THREE.Vector3(),
    shoulderRight: new THREE.Vector3(),
    tailJoint: new THREE.Vector3(),
  });
  for (let meters = MIN_DISTANCE; meters <= MAX_DISTANCE; meters += DISTANCE_STEP) {
    const path = racePathFor(surface, meters);
    const start = FINISH_S - meters;
    flock.reset(start, path);
    const birds = flock["pigeons"];
    expect(new Set(birds.map(b => b.home.toArray().join(","))).size).toBe(3);
    // 走路上の距離は周回しても増え続ける。実際にゲートや馬の足元にいるかをワールド座標で調べる。
    const gate = path.pointAt(start);
    expect(Math.min(...birds.map(b => Math.hypot(b.position.x - gate.x, b.position.z - gate.z)))).toBeGreaterThan(40);
    const end = start + Math.min(meters, path.circumference);
    for (let s = start; s <= end; s += 10) {
      flock.update(0.5, s);
      const horse = path.pointAt(s);
      for (const b of birds) {
        if (Math.hypot(b.home.x - horse.x, b.home.z - horse.z) < 15) {
          expect(b.state).not.toBe("ground");
        }
      }
    }
    expect(birds.every(b => b.state !== "ground")).toBe(true);
  }
  flock.dispose();
});
