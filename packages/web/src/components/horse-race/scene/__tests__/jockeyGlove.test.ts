import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { sweptForm } from "../horseAnatomy";
import { fitGloveCuff, racingGlove, reinRelease } from "../jockeyGlove";
import { gloveLeather } from "../jockeyGloveLeather";
import { JockeyArticulation } from "../jockeyPose";
import { SLEEVE_SIDES } from "../jockeySilks";

describe("手綱を握る手袋", () => {
  it("勝負服と手袋が同じ馬場水分量と泥はね量を参照する", () => {
    const uSand = { value: new THREE.Vector2() },
      uSpray = { value: 0 };
    const rider = new THREE.Group(),
      rig = new JockeyArticulation(rider, 42);
    const glove = gloveLeather({ uSand, uSpray }, rig, rider);
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof glove.onBeforeCompile>[0];
    glove.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uSand).toBe(uSand);
    expect(shader.uniforms.uSpray).toBe(uSpray);
    expect(shader.uniforms.uRiderFrame.value).toBe(rider.matrixWorld);
    expect(shader.uniforms.uCrest.value).toBe(rig.crest);
    expect(shader.uniforms.uSkull.value).toBe(rig.head.matrix);
    glove.dispose();
  });

  it("肘と手首が異なる方向に動いても袖の端が手首の革帯に収まる", () => {
    const forearm = new THREE.Bone(),
      grip = new THREE.Bone();
    grip.position.set(0.55, 1.98, -0.123);
    grip.rotation.set(0.03, -0.1, -0.08);
    const sleeve = sweptForm(
      Array.from({ length: 6 }, (_, i) => [0.34 + i * 0.03, 2.0, -0.123, 0.036, 0.036]),
      SLEEVE_SIDES
    );
    const count = sleeve.getAttribute("position").count;
    sleeve.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(4 * count), 4));
    const weights = new THREE.BufferAttribute(new Float32Array(4 * count), 4);
    for (let i = 0; i < count; i++) weights.setY(i, 1);
    sleeve.setAttribute("skinWeight", weights);
    fitGloveCuff(sleeve, SLEEVE_SIDES, grip, 1);
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const skin = new THREE.SkinnedMesh(sleeve, material);
    grip.updateMatrixWorld();
    skin.bind(new THREE.Skeleton([forearm, grip]));
    const parts = racingGlove(-1, true);
    const band = new THREE.Mesh(parts[6], material);
    const point = new THREE.Vector3(),
      centre = new THREE.Vector3(),
      ray = new THREE.Raycaster();
    for (const angle of [-0.27, 0.31]) {
      forearm.rotation.z = -angle;
      grip.rotation.z = angle;
      forearm.updateMatrixWorld();
      grip.updateMatrixWorld();
      for (let i = count - 2 * SLEEVE_SIDES; i < count; i++) {
        grip.worldToLocal(skin.getVertexPosition(i, point));
        centre.set(point.x, 0.013, 0);
        const distance = point.distanceTo(centre);
        ray.set(centre, point.sub(centre).normalize());
        const clearance = ray.intersectObject(band)[0].distance - distance;
        expect(clearance).toBeGreaterThan(0);
        expect(clearance).toBeLessThan(0.008);
      }
    }
    parts.forEach(part => part.dispose());
    skin.skeleton.dispose();
    sleeve.dispose();
    material.dispose();
  });

  for (const side of [-1, 1] as const) {
    it(`${side < 0 ? "左" : "右"}手を送り出すと外側の3本が異なる量だけ開き、親指と人差し指で手綱を保持する`, () => {
      const parts = racingGlove(side, false);
      const material = new THREE.MeshBasicMaterial();
      const drawn = reinRelease(0.3, 0.735),
        sent = reinRelease(0.395, 0.902);
      const half = reinRelease(0.381, 0.776);
      expect(drawn).toBe(0);
      expect(sent).toBe(1);
      expect(half).toBeCloseTo(0.5);
      const start = new THREE.Vector3(),
        halfway = start.clone(),
        end = start.clone(),
        turn = start.clone();
      const peak = parts.map(part => {
        const mesh = new THREE.Mesh(part, material);
        const { position, normal } = part.attributes;
        const tilt = part.morphAttributes.normal![0];
        let travel = 0,
          rotation = 0,
          error = 0;
        for (let i = 0; i < position.count; i++) {
          mesh.morphTargetInfluences![0] = drawn;
          mesh.getVertexPosition(i, start);
          mesh.morphTargetInfluences![0] = half;
          mesh.getVertexPosition(i, halfway);
          mesh.morphTargetInfluences![0] = sent;
          mesh.getVertexPosition(i, end);
          travel = Math.max(travel, end.distanceTo(start));
          rotation = Math.max(rotation, turn.fromBufferAttribute(tilt, i).length());
          error = Math.max(error, start.lerp(end, half).distanceTo(halfway));
        }
        expect(tilt.count).toBe(normal.count);
        expect(error).toBeLessThan(0.000001);
        expect(rotation > 0).toBe(travel > 0);
        return travel;
      });
      const [palm, index, middle, ring, pinky, thumb, cuff, tab] = peak;
      expect([palm, index, thumb, cuff, tab]).toEqual([0, 0, 0, 0, 0]);
      expect(middle).toBeGreaterThan(0.003);
      expect(ring).toBeGreaterThan(middle);
      expect(pinky).toBeGreaterThan(ring);
      expect(pinky).toBeLessThan(0.01);
      parts.forEach(part => part.dispose());
      material.dispose();
    });

    it(`${side < 0 ? "左" : "右"}の親指が手綱にかぶさって人差し指に触れ、小指は薬指より浅く折り返す`, () => {
      const parts = racingGlove(side, true);
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const [, index, middle, ring, little, thumb] = parts.map(g => new THREE.Mesh(g, material));
      const ray = new THREE.Raycaster(new THREE.Vector3(-0.01, 0.017, -side * 0.1), new THREE.Vector3(0, 0, side));
      // Follow the bridge from the horse's neck into the thumb pad.
      expect(ray.intersectObject(thumb)[0].distance).toBeLessThan(0.057);
      for (const x of [0.031, 0.035, 0.037]) {
        ray.ray.origin.set(x, 0.022, -side * 0.1);
        const [outside, inside] = ray.intersectObject(thumb);
        const firstFinger = ray.intersectObject(index)[0];
        expect(outside.distance).toBeLessThan(firstFinger.distance);
        expect(inside.distance).toBeGreaterThan(firstFinger.distance);
      }
      // Separate folds should still be visible from the rail.
      const bottom = [middle, ring, little].map(mesh => {
        mesh.geometry.computeBoundingBox();
        return mesh.geometry.boundingBox!.min.y;
      });
      expect(bottom[1] - bottom[0]).toBeGreaterThan(0.001);
      expect(bottom[2] - bottom[1]).toBeGreaterThan(0.003);
      parts.forEach(g => g.dispose());
      material.dispose();
    });

    it(`${side < 0 ? "左" : "右"}の小指と手のひらが接する面で陰影が反転しない`, () => {
      const parts = racingGlove(side, true);
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const palm = new THREE.Mesh(parts[0], material),
        finger = new THREE.Mesh(parts[4], material);
      const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -side));
      // Sweep the outside of the glove from the wrist towards the knuckle.
      for (const release of [0, 0.5, 1])
        for (const y of [-0.006, 0, 0.008, 0.014]) {
          finger.morphTargetInfluences![0] = release;
          let previous: THREE.Intersection | undefined;
          let joined = false;
          for (let mm = -14; mm <= 21; mm++) {
            ray.ray.origin.set(mm / 1000, y, side * 0.1);
            const hit = ray.intersectObjects([palm, finger])[0];
            if (previous?.object === palm && hit.object === finger) {
              expect(previous.normal!.angleTo(hit.normal!)).toBeLessThan(Math.PI / 6);
              joined = true;
            }
            previous = hit;
          }
          expect(joined).toBe(true);
        }
      parts.forEach(g => g.dispose());
      material.dispose();
    });

    it(`${side < 0 ? "左" : "右"}の留め具が手首から甲の両端まで浮かずに沿う`, () => {
      const parts = racingGlove(side, true);
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const [hand, , , , , , cuff, tab] = parts.map(g => new THREE.Mesh(g, material));
      // Check both faces of the fastening across the rolled wrist. A
      // shared bounding box would also pass for an unsupported flap.
      for (const x of [-0.067, -0.058, -0.051, -0.041, -0.033]) {
        for (const z of [-0.014, 0, 0.014]) {
          const roll = 0.32 * THREE.MathUtils.smootherstep(x, -0.067, -0.011);
          const ray = new THREE.Raycaster(
            new THREE.Vector3(x, 0.1, z * side + 0.044 * side * Math.sin(roll)),
            new THREE.Vector3(0, -1, 0)
          );
          const surface = ray.intersectObjects([hand, cuff])[0].distance;
          const hits = ray.intersectObject(tab);
          expect(surface - hits[0].distance).toBeGreaterThan(0);
          expect(surface - hits[0].distance).toBeLessThan(0.006);
          expect(hits[hits.length - 1].distance).toBeGreaterThan(surface);
        }
      }
      parts.forEach(g => g.dispose());
      material.dispose();
    });

    it(`${side < 0 ? "左" : "右"}手のひらが手綱の起点と手首を包み、親指が馬の首側を押さえる`, () => {
      const parts = racingGlove(side, true);
      const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
      const hand = new THREE.Mesh(parts[0], material);
      const ray = new THREE.Raycaster();
      // The grip is the local origin and the wrist rotates around the
      // same point. Check both in the actual palm, not just its bounds.
      for (const centre of [new THREE.Vector3(), new THREE.Vector3(-0.064, 0.012, side * 0.004)]) {
        for (const axis of [1, -1]) {
          ray.set(centre, new THREE.Vector3(0, axis, 0));
          expect(ray.intersectObject(hand)[0].distance).toBeGreaterThan(0.014);
          ray.set(centre, new THREE.Vector3(0, 0, axis));
          expect(ray.intersectObject(hand)[0].distance).toBeGreaterThan(0.02);
        }
      }
      const bounds = parts.map(part =>
        new THREE.Box3().setFromBufferAttribute(part.getAttribute("position") as THREE.BufferAttribute)
      );
      // The fist must read from the rail as well as from head-on. The
      // little finger curls sooner, with its knuckle below the index.
      const [, index, middle, ring, pinky] = bounds;
      expect(index.max.y - pinky.max.y).toBeGreaterThan(0.012);
      expect(middle.max.x).toBeGreaterThan(index.max.x);
      expect(ring.max.x).toBeGreaterThan(pinky.max.x + 0.006);
      expect(pinky.max.x).toBeGreaterThan(bounds[0].max.x + 0.005);
      for (const digit of bounds.slice(1, 5)) {
        expect(digit.intersectsBox(bounds[0])).toBe(true);
        expect(digit.min.y).toBeLessThan(-0.015);
        expect(digit.max.y).toBeGreaterThan(0.025);
      }
      expect(bounds[5].getCenter(new THREE.Vector3()).z * side).toBeLessThan(-0.025);
      for (const part of parts) {
        expect(part.getAttribute("color").count).toEqual(part.getAttribute("position").count);
        part.dispose();
      }
      material.dispose();
    });
  }
});
