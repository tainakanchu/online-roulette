import { expect, it } from "vitest";
import * as THREE from "three";
import { COURSE_SECTIONS, FINISH_S, TURF_HALF_WIDTH } from "../../../../utils/trackPath";
import { sceneryGroundY } from "../environment";
import { isSheltered, RUNNER_HEIGHT, RUNNER_RADIUS, RunnerSight, SHADOW_REACH } from "../runnerSight";
import { LIP_PENUMBRA, standShadeMargin, SUN_DIRECTION } from "../standCanopy";

// The cap of a rider standing in the irons with a raised fist.
const RUNNER_TOP = 3.1;

function lens(x: number, y: number, z: number, aim: THREE.Vector3, fov = 12) {
  const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.45, 3000);
  camera.position.set(x, y, z);
  camera.lookAt(aim);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

it("never leaves out a runner whose body or shadow touches the picture", () => {
  const sight = new RunnerSight();
  const root = new THREE.Vector3(),
    aim = new THREE.Vector3(),
    body = new THREE.Vector3(),
    point = new THREE.Vector3();
  let seen = 0,
    shadowOnly = 0,
    skipped = 0;
  for (let i = 0; i < 600; i++) {
    // Low and high tripods around the field, from long lenses to a wide shot.
    const angle = i * 2.4,
      distance = 14 + ((i * 37) % 90);
    aim.set(((i * 7) % 5) - 2, 1.5, ((i * 11) % 7) - 3);
    const camera = lens(
      distance * Math.cos(angle),
      2 + ((i * 13) % 30),
      distance * Math.sin(angle),
      aim,
      3 + ((i * 17) % 40)
    );
    root.set(((i * 29) % 61) - 30, ((i * 3) % 5) * 0.2, ((i * 19) % 41) - 20);
    let inPicture = false,
      shadowInPicture = false;
    for (let k = 0; k < 160; k++) {
      const turn = k * 2.399;
      body.set(2.36 * Math.cos(turn), (RUNNER_TOP * k) / 159, 2.36 * Math.sin(turn)).add(root);
      for (let t = 0; body.y - t * SUN_DIRECTION.y > root.y - 0.6; t += 0.2) {
        point.copy(body).addScaledVector(SUN_DIRECTION, -t).project(camera);
        if (Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) > 1) continue;
        shadowInPicture = true;
        if (t === 0) inPicture = true;
        break;
      }
    }
    sight.begin();
    sight.watch(camera);
    if (inPicture) expect(sight.sees(root)).toBe(true);
    if (shadowInPicture) expect(sight.seesShadow(root)).toBe(true);
    if (sight.sees(root)) seen++;
    else if (sight.seesShadow(root)) shadowOnly++;
    else skipped++;
  }
  expect(seen).toBeGreaterThan(100);
  expect(shadowOnly).toBeGreaterThan(20);
  expect(skipped).toBeGreaterThan(100);
});

it("adds up the cameras of one frame and forgets them in the next", () => {
  const sight = new RunnerSight();
  const here = new THREE.Vector3(0, 0, 0),
    there = new THREE.Vector3(200, 0, 0);
  const main = lens(0, 5, 40, here),
    video = lens(200, 5, 40, there);
  sight.begin();
  sight.watch(main);
  expect([sight.sees(here), sight.sees(there)]).toEqual([true, false]);
  sight.watch(video);
  expect([sight.sees(here), sight.sees(there)]).toEqual([true, true]);
  // The camera cuts away. The sight follows its new position, not the drawn one.
  main.position.set(200, 5, 40);
  main.lookAt(there);
  sight.begin();
  sight.watch(main);
  expect([sight.sees(here), sight.sees(there)]).toEqual([false, true]);
  sight.begin(true);
  expect([sight.sees(here), sight.seesShadow(there)]).toEqual([true, true]);
  sight.begin();
  expect([sight.sees(here), sight.seesShadow(here)]).toEqual([false, false]);
});

it("follows the shadow of a cap down to the lowest bank around the course", () => {
  let longest = 0;
  for (const { path, start, end, halfWidth } of COURSE_SECTIONS) {
    for (let s = start; s <= end; s += 6) {
      for (const lateral of [-halfWidth, 0, halfWidth]) {
        const p = path.pointAt(s, lateral);
        let t = 0;
        while (
          p.y + RUNNER_TOP - t * SUN_DIRECTION.y >
          sceneryGroundY(p.x - t * SUN_DIRECTION.x, p.z - t * SUN_DIRECTION.z)
        )
          t += 0.1;
        longest = Math.max(longest, t);
      }
    }
  }
  expect(longest).toBeGreaterThan(RUNNER_TOP / SUN_DIRECTION.y);
  expect(longest).toBeLessThan(SHADOW_REACH - 0.5);
  expect(RUNNER_HEIGHT + RUNNER_RADIUS).toBeGreaterThan(RUNNER_TOP + 0.5);
});

it("calls a runner sheltered only if neither it nor anything behind it gets a ray of sun", () => {
  const root = new THREE.Vector3(),
    point = new THREE.Vector3();
  let sheltered = 0,
    sunny = 0;
  for (let x = 20; x < 350; x += 5.5)
    for (let z = -30; z < 60; z += 2.3) {
      root.set(x, sceneryGroundY(x, z), z);
      if (!isSheltered(root)) {
        sunny++;
        continue;
      }
      sheltered++;
      let least = Infinity;
      for (let i = 0; i < 60; i++) {
        // Evenly over the sphere around the runner, and from there along the rays of the sun.
        const y = 1 - (2 * i + 1) / 60,
          turn = i * 2.399;
        for (const t of [0, SHADOW_REACH / 2, SHADOW_REACH]) {
          point.set(Math.sqrt(1 - y * y) * Math.cos(turn), y, Math.sqrt(1 - y * y) * Math.sin(turn));
          point.multiplyScalar(RUNNER_RADIUS).add(root).addScaledVector(SUN_DIRECTION, -t);
          point.y += RUNNER_HEIGHT;
          least = Math.min(least, standShadeMargin(point));
        }
      }
      expect(least).toBeGreaterThan(LIP_PENUMBRA);
    }
  expect(sheltered).toBeGreaterThan(200);
  expect(sunny).toBeGreaterThan(1000);
  // The race on turf ends in the shade, the one on dirt in the sun.
  expect(isSheltered(root.set(FINISH_S, 0, TURF_HALF_WIDTH - 6))).toBe(true);
  expect(isSheltered(root.set(FINISH_S, 0, 42))).toBe(false);
});
