import * as THREE from "three";
import { barrel } from "../horseAnatomy";
import { HorseTail } from "../horseTail";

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
  const halted = update(0), walking = update(1.5);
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
    const mesh = tail.mesh, position = mesh.geometry.getAttribute("position");
    const bindX = Array.from({ length: position.count }, (_, i) => position.getX(i));
    const end = Math.min(...bindX);
    const stations = [0.08, 0.50, 0.94].map(t => bindX.reduce((best, x, i) =>
      Math.abs(x - t * end) < Math.abs(bindX[best] - t * end) ? i : best, 0));
    const tipHeights: number[] = [], dockHeights: number[] = [], bends: number[] = [];
    for (let frame = 1; frame <= 4 * fps; frame++) {
      const time = frame / fps, phase = 2 * Math.PI * 2.34 * time;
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
  const broadcast = measure(30), highRate = measure(120);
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
