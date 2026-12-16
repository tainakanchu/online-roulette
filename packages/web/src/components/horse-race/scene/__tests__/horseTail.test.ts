import { expect, it } from "vitest";
import * as THREE from "three";
import { barrel } from "../horseAnatomy";
import { gallopCadence, gallopElevation, gallopPitch } from "../horseGait";
import { HorseTail } from "../horseTail";

it("starts the short hairs under the croup and fans them out on both sides of the dock", () => {
  const map = new THREE.Texture();
  const tail = new HorseTail(93, "#271b14", map);
  const { mesh } = tail;
  const { fibre, position } = mesh.geometry.attributes;
  const rump = new THREE.Mesh(barrel(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  // Each ribbon is a connected strip of triangles. Identify the short
  // ones by their length, independent of their ordering and UV layout.
  const index = mesh.geometry.getIndex()!;
  const strips: [number, number][] = [];
  for (let i = 0; i < index.count; i += 6) {
    const start = index.getX(i);
    if (fibre.getY(start) <= 0) continue;
    const end = index.getX(i + 5) - 1;
    const previous = strips.at(-1);
    if (previous && start === previous[1]) previous[1] = end;
    else strips.push([start, end]);
  }
  const short = strips.filter(([, end]) => position.getX(end) > -0.5);
  expect(short.length).toBeGreaterThan(0);
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(1, 0, 0));
  const point = (i: number) => mesh.localToWorld(mesh.getVertexPosition(i, new THREE.Vector3()));
  for (const speed of [0, 17]) {
    tail.update(0, speed, 1.4, 3, true);
    mesh.updateMatrixWorld(true);
    const spread = new THREE.Box3();
    for (const [start, end] of short) {
      const root = point(start);
      ray.ray.origin.set(-2, root.y, root.z);
      expect(ray.intersectObject(rump)[0].point.x).toBeLessThan(root.x);
      spread.expandByPoint(point(start + 2 * Math.floor((end - start) / 4)));
    }
    expect(spread.max.z).toBeGreaterThan(0.07);
    expect(spread.min.z).toBeLessThan(-0.07);
  }
  tail.dispose();
  mesh.geometry.dispose();
  rump.geometry.dispose();
  rump.material.dispose();
  map.dispose();
});

it("pairs fine and broad locks at one root and lets their ends part under a gallop", () => {
  const map = new THREE.Texture();
  const tail = new HorseTail(93, "#271b14", map);
  const { mesh } = tail;
  const { fibre, uv, position } = mesh.geometry.attributes;
  expect(fibre.count).toBe(position.count);
  expect(mesh.material.forceSinglePass).toBe(true);
  expect(mesh.material.depthWrite).toBe(true);
  const roots: number[] = [];
  for (let i = 0; i < fibre.count; i++) {
    if (fibre.getY(i) > 0 && fibre.getX(i) < 0 && uv.getY(i) === 1) roots.push(i);
  }
  expect(roots.length).toBeGreaterThan(0);
  expect(roots.length % 2).toBe(0);
  const centre = (i: number) =>
    mesh.getVertexPosition(i, new THREE.Vector3()).lerp(mesh.getVertexPosition(i + 1, new THREE.Vector3()), 0.5);
  for (const speed of [0, 17]) {
    tail.update(0, speed, 0.7, 4, true);
    mesh.updateMatrixWorld(true);
    let split = 0;
    for (let k = 0; k < roots.length; k += 2) {
      const main = roots[k],
        fine = roots[k + 1],
        end = roots[k + 2] ?? position.count;
      expect(fibre.getY(main)).toBeLessThan(fibre.getY(fine));
      expect(centre(main).distanceTo(centre(fine))).toBeLessThan(1e-5);
      if (centre(fine - 2).distanceTo(centre(end - 2)) > 0.02) split++;
    }
    expect(split).toBeGreaterThan(roots.length / 4);
  }
  tail.dispose();
  mesh.geometry.dispose();
  map.dispose();
});

it("keeps the dock inside the rump and lets the switch hang at a walk and stream behind at a gallop", () => {
  const tail = new HorseTail(47, "#28211b", new THREE.Texture());
  const rump = new THREE.Mesh(barrel(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const bones = tail.mesh.skeleton.bones;
  const dock = bones[0].getWorldPosition(new THREE.Vector3());
  const throughDock = new THREE.Raycaster(new THREE.Vector3(-3, dock.y, dock.z + 0.0001), new THREE.Vector3(1, 0, 0));
  const intersections = throughDock.intersectObject(rump);
  expect(intersections[0].point.x).toBeLessThan(dock.x);
  expect(intersections[intersections.length - 1].point.x).toBeGreaterThan(dock.x);

  const tip = () => bones[bones.length - 1].getWorldPosition(new THREE.Vector3()).sub(dock);
  const length = bones.reduce((total, bone) => total + bone.position.length(), 0);
  const positions = () => bones.map(bone => bone.getWorldPosition(new THREE.Vector3()));
  const update = (speed: number) => {
    for (let i = 0; i < 120; i++) {
      tail.update(1 / 60, speed, i * 0.12, i / 60);
    }
    const joints = positions();
    const segments = joints.slice(1).map((point, i) => point.clone().sub(joints[i]));
    expect(joints[0].distanceTo(dock)).toBeLessThan(1e-6);
    expect(segments.reduce((sum, segment) => sum + segment.length(), 0)).toBeCloseTo(length, 6);
    const directions = segments.map(segment => segment.normalize());
    for (let i = 1; i < directions.length; i++) {
      expect(directions[i - 1].dot(directions[i])).toBeGreaterThan(0.65);
    }
    return tip();
  };
  const halted = update(0),
    walking = update(1.5);
  expect(-halted.y).toBeGreaterThan(3 * Math.abs(halted.x));
  expect(-walking.y).toBeGreaterThan(3 * Math.abs(walking.x));
  tail.setWind(new THREE.Vector3(-2, 0, 4), Math.PI / 6);
  const galloping = update(17);
  expect(walking.x - galloping.x).toBeGreaterThan(0.5);
  expect(galloping.y - walking.y).toBeGreaterThan(0.2);
  expect(galloping.y).toBeLessThan(0);
  // A cut back to the result and then into the replay has no intervening gait frames.
  tail.update(0, 0, 0, 0, true);
  expect(-tip().y).toBeGreaterThan(3 * Math.abs(tip().x));
  tail.update(0, 17, 0, 0, true);
  expect(tip().x).toBeLessThan(-0.8);
});

it("全力走の一完歩を通じて尾根は腰の傾斜に沿い、途中から毛束が横に広がってなびく", () => {
  const map = new THREE.Texture();
  const tail = new HorseTail(3303216448, "#342822", map);
  const { mesh } = tail;
  const { fibre, uv } = mesh.geometry.attributes;
  const locks: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < fibre.count; i++) {
    // Sample the broad locks halfway down each strip, ignoring the core and flyaways.
    if (fibre.getX(i) < 0 && fibre.getY(i) > 0 && fibre.getY(i) < 1 && uv.getY(i) === 0.5) locks.push(i);
    if (fibre.getY(i) > 0 && uv.getY(i) === 0) ends.push(i);
  }
  expect(locks.length).toBeGreaterThan(0);
  expect(ends.length).toBeGreaterThan(0);
  const point = new THREE.Vector3();
  const tipsInView = () => ends.every(i => mesh.boundingSphere!.containsPoint(mesh.getVertexPosition(i, point)));
  const spread = () => {
    const centres = locks.map(i => (mesh.getVertexPosition(i, point).z + mesh.getVertexPosition(i + 1, point).z) / 2);
    return Math.max(...centres) - Math.min(...centres);
  };
  tail.update(0, 1.5, 0, 0, true);
  mesh.updateMatrixWorld(true);
  expect(tipsInView()).toBe(true);
  const walking = spread();
  const angles: number[] = [],
    widths: number[] = [];
  for (let i = 0; i < 24; i++) {
    tail.update(0, 17, (2 * Math.PI * i) / 24, 10, true);
    mesh.updateMatrixWorld(true);
    expect(tipsInView()).toBe(true);
    const joints = mesh.skeleton.bones.map(bone => bone.getWorldPosition(new THREE.Vector3()));
    const pitch = (a: number, b: number) => Math.atan2(joints[a].y - joints[b].y, joints[a].x - joints[b].x);
    const dock = pitch(0, 2);
    expect(dock).toBeGreaterThan(Math.PI / 8);
    expect(dock).toBeLessThan(Math.PI / 3);
    angles.push(pitch(4, 8));
    widths.push(spread());
  }
  expect(Math.min(...angles)).toBeLessThan(0);
  expect(Math.max(...angles)).toBeGreaterThan(0.2);
  expect(Math.min(...widths)).toBeGreaterThan(walking + 0.025);
  tail.dispose();
  mesh.geometry.dispose();
  map.dispose();
});

it.each([0.98, 1.02])("直線で歩調が変わっても、リプレイの最初のコマで尻尾に伝わる腰の動きが一致する（%s倍）", rate => {
  const seed = 3303216448;
  const speed = 18,
    fraction = speed / 16;
  const cadence = rate * gallopCadence(fraction, seed);
  const map = new THREE.Texture();
  const tail = new HorseTail(seed, "#342822", map);
  const phase = (age: number) => 913.1 - age * cadence * 2 * Math.PI;
  const height = (p: number) =>
    0.021 + tail.attachmentHeight(gallopElevation(p, fraction, seed, cadence), gallopPitch(p, fraction, seed));
  const ages = [0.014, 0.062, 0.117, 0.159];
  for (let i = 45; i >= 0; i--) {
    const p = phase(i / 120);
    tail.update(1 / 120, speed, p, 65 - i / 120, false, height(p), cadence);
  }
  const live = ages.map(age => tail["delayedHeave"](age));
  tail.update(0, 0, 0, 0, true);
  tail.update(0, speed, phase(0), 65, true, height(phase(0)), cadence);
  ages.forEach((age, i) => expect(tail["delayedHeave"](age)).toBeCloseTo(live[i], 6));
  tail.dispose();
  map.dispose();
});

it("moves the skinned hair with its horse on a replay cut, including the first frame after the cut", () => {
  const horse = new THREE.Group();
  const tail = new HorseTail(73, "#342822", new THREE.Texture());
  horse.add(tail.mesh);
  tail.update(1 / 30, 16, 2, 50);
  const vertices = () => {
    horse.updateMatrixWorld(true);
    const result = [];
    for (let i = 0; i < tail.mesh.geometry.getAttribute("position").count; i += 31) {
      const at = tail.mesh.getVertexPosition(i, new THREE.Vector3());
      result.push(horse.worldToLocal(tail.mesh.localToWorld(at)));
    }
    return result;
  };
  const before = vertices();
  horse.position.set(-360, 4, 187);
  horse.rotation.y = -2.7;
  const after = vertices();
  // Skin weights are floats. Keep any world-coordinate rounding below 0.1 mm.
  expect(Math.max(...after.map((point, i) => point.distanceTo(before[i])))).toBeLessThan(0.0001);
});

it("shows bending along the rendered switch across several steady strides at broadcast and high frame rates", () => {
  const span = (values: number[]) => Math.max(...values) - Math.min(...values);
  function measure(fps: number, heave = 0.09) {
    const tail = new HorseTail(47, "#28211b", new THREE.Texture());
    const mesh = tail.mesh,
      position = mesh.geometry.getAttribute("position");
    const bindX = Array.from({ length: position.count }, (_, i) => position.getX(i));
    const end = Math.min(...bindX);
    const stations = [0.08, 0.5, 0.94].map(t =>
      bindX.reduce((best, x, i) => (Math.abs(x - t * end) < Math.abs(bindX[best] - t * end) ? i : best), 0)
    );
    const tipHeights: number[] = [],
      dockHeights: number[] = [],
      bends: number[] = [];
    for (let frame = 1; frame <= 4 * fps; frame++) {
      const time = frame / fps,
        phase = 2 * Math.PI * 2.34 * time;
      // Drive the attachment through a known stride, as HorseModel does after
      // posing the hindquarters. A level attachment isolates the hair flutter.
      tail.update(1 / fps, 17, phase, time, false, heave * Math.sin(phase));
      mesh.updateMatrixWorld(true);
      if (time < 1) continue;
      const [dock, middle, tip] = stations.map(i => mesh.getVertexPosition(i, new THREE.Vector3()));
      tipHeights.push(tip.y);
      dockHeights.push(dock.y);
      bends.push(middle.clone().sub(dock).angleTo(tip.clone().sub(middle)));
    }
    return { tip: span(tipHeights), dock: span(dockHeights), bend: span(bends) };
  }
  const broadcast = measure(30),
    highRate = measure(120);
  for (const motion of [broadcast, highRate]) {
    // Body-space measurements exclude camera movement and the horse's bounce.
    expect(motion.tip).toBeGreaterThan(0.14);
    expect(motion.tip).toBeLessThan(0.65);
    expect(motion.dock).toBeLessThan(0.05);
    expect(motion.bend).toBeGreaterThan(0.14);
  }
  expect(Math.abs(broadcast.tip - highRate.tip)).toBeLessThan(0.05);
  expect(broadcast.tip - measure(30, 0).tip).toBeGreaterThan(0.14);
});
