import * as THREE from "three";
import { raceSurfaceAt, type CoursePath } from "../../../utils/trackPath";
import { gradeAt } from "./hoofSupport";
import type { HorseModel } from "./horseModel";
import { LegPose, type MovingHorse, UpperBodyPose } from "./limbMotion";
import { PatchedMap } from "./patchedMap";

const SIZE = 512;
const FADE_DISTANCE = 10;
type Runner = MovingHorse & Pick<HorseModel, "hoofLandings" | "getFootprint">;

// Visibility of the *reflected* sky on wet sand. A small world-space mask
// suffices for a rough water film. Only the dirt shader knows where there is
// water, so these shapes never darken dry clods or the grass at the start.
export class WetMirror {
  // R is the view-dependent silhouette. G stays at the actual impact
  // point, so panning past a footfall cannot drag the water along.
  private readonly pixels = new Uint8Array(2 * SIZE * SIZE);
  private readonly map = new PatchedMap(this.pixels, SIZE, THREE.RGFormat);
  readonly texture = this.map.texture;
  private wakes = new WeakMap<Runner, { along: number; feet: THREE.Vector3[] }>();
  readonly transform = new THREE.Vector3();
  readonly eye = new THREE.Vector3();
  private readonly sample = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  private readonly leg = new LegPose();
  private readonly body = new UpperBodyPose();
  private readonly normal = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly ground = new THREE.Vector3();

  clear() {
    if (this.transform.z > 0) this.wakes = new WeakMap();
    this.transform.set(0, 0, 0);
  }

  update(
    horses: readonly Runner[],
    camera: THREE.Vector3,
    path: CoursePath,
    along: readonly number[],
    lateral: readonly number[]
  ) {
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (let i = 0; i < horses.length; i++) {
      const { visible, position } = horses[i].root;
      if (!visible || raceSurfaceAt("dirt", path, along[i], lateral[i]) === "turf") {
        this.wakes.delete(horses[i]);
        continue;
      }
      minX = Math.min(minX, position.x);
      maxX = Math.max(maxX, position.x);
      minZ = Math.min(minZ, position.z);
      maxZ = Math.max(maxZ, position.z);
    }
    if (minX > maxX) return this.clear();

    // Fit the full field plus grazing reflections at both ends. Snap the
    // moving origin to the texel grid rather than following the camera.
    const scale = Math.min(20, SIZE / (Math.max(maxX - minX, maxZ - minZ) + 20));
    this.transform.set(
      (SIZE / 2 - Math.round((minX + maxX) * 0.5 * scale)) / SIZE,
      (SIZE / 2 - Math.round((minZ + maxZ) * 0.5 * scale)) / SIZE,
      scale / SIZE
    );
    this.eye.copy(camera);
    this.map.clear();
    for (let i = 0; i < horses.length; i++) {
      const horse = horses[i];
      if (!horse.root.visible || raceSurfaceAt("dirt", path, along[i], lateral[i]) === "turf") continue;
      this.ground.copy(horse.root.position);
      this.view.subVectors(camera, this.ground);
      const slope = gradeAt(path, along[i], lateral[i], this.sample);
      this.disturb(horse, path, along[i], lateral[i], scale);
      this.normal.set(-slope * this.sample.dirX, 1, -slope * this.sample.dirZ).normalize();
      const height = this.view.dot(this.normal);
      if (height <= 0) continue;
      for (let j = 0; j < 4; j++) {
        horse.getLegPose(j, this.leg);
        const { sole, fetlock, joint, root } = this.leg;
        for (const p of this.leg.points) this.project(p, horse.root.quaternion, height);
        this.stroke(sole, fetlock, 0.113);
        this.stroke(fetlock, joint, 0.091);
        this.stroke(joint, root, 0.14);
      }
      horse.getUpperBodyPose(this.body);
      const { croup, chest, poll, muzzle, hips, helmet, switchMiddle, switchEnd } = this.body;
      for (const point of this.body.points) this.project(point, horse.root.quaternion, height);
      this.stroke(croup, chest, 0.54);
      this.stroke(chest, poll, 0.29);
      this.stroke(poll, muzzle, 0.16);
      // This pass runs on the track with the jockey mounted. Use the
      // same pose as motion blur, including the tail's independently
      // swinging tip. The low-angle fade still applies to each segment.
      this.stroke(hips, helmet, 0.192);
      this.stroke(croup, switchMiddle, 0.097);
      this.stroke(switchMiddle, switchEnd, 0.055);
    }
  }

  upload(renderer: THREE.WebGLRenderer) {
    this.map.upload(renderer);
  }

  private disturb(horse: Runner, path: CoursePath, along: number, lateral: number, scale: number) {
    let wake = this.wakes.get(horse);
    if (!wake || along < wake.along) {
      wake = { along, feet: Array.from({ length: 4 }, () => new THREE.Vector3(0, -Infinity, 0)) };
      this.wakes.set(horse, wake);
    }
    wake.along = along;
    for (let i = 0; i < 4; i++) {
      const hit = wake.feet[i];
      if (horse.hoofLandings & (1 << i)) {
        // Use the fixed imprint that also emits the kickback. A hind foot
        // can still be on grass while the body is over the dirt.
        horse.getFootprint(i, hit).applyQuaternion(horse.root.quaternion);
        const { dirX, dirZ } = this.sample;
        const surface = raceSurfaceAt(
          "dirt",
          path,
          along + hit.x * dirX + hit.z * dirZ,
          lateral + hit.z * dirX - hit.x * dirZ
        );
        hit.add(this.ground);
        hit.y = surface === "dirt" ? along : -Infinity;
      }
      // Fade during the next few metres of the stride, including in
      // slow replay. Re-rendering a still never advances the front.
      const age = (along - hit.y) / 4.8;
      if (age >= 1) continue;
      const cx = (hit.x * this.transform.z + this.transform.x) * SIZE - 0.5;
      const cz = (hit.z * this.transform.z + this.transform.y) * SIZE - 0.5;
      const radius = (0.16 + age * (0.53 - 0.23 * age)) * scale;
      const r = Math.max(1.4, radius);
      const amplitude = 255 * (radius / r) * (1 - THREE.MathUtils.smoothstep(age, 0.12, 1));
      const x0 = Math.max(1, Math.ceil(cx - r));
      const z0 = Math.max(1, Math.ceil(cz - r));
      const x1 = Math.min(SIZE - 2, Math.floor(cx + r));
      const z1 = Math.min(SIZE - 2, Math.floor(cz + r));
      this.map.cover(x0, z0, x1, z1);
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const d = ((x - cx) ** 2 + (z - cz) ** 2) / (r * r);
          const pixel = 2 * (z * SIZE + x) + 1;
          this.pixels[pixel] = Math.max(this.pixels[pixel], amplitude * (1 - d));
        }
      }
    }
  }

  // Mirror each joint across the local tangent plane, then intersect the
  // ray from that virtual point to the camera with the same plane.
  private project(p: THREE.Vector3, rotation: THREE.Quaternion, height: number) {
    p.applyQuaternion(rotation);
    const lift = Math.max(0, p.dot(this.normal));
    const x = p.x,
      z = p.z;
    p.addScaledVector(this.normal, -2 * lift).lerp(this.view, lift / (height + lift));
    const spread = Math.hypot(p.x - x, p.z - z) + lift;
    p.set(
      ((p.x + this.ground.x) * this.transform.z + this.transform.x) * SIZE - 0.5,
      spread,
      ((p.z + this.ground.z) * this.transform.z + this.transform.y) * SIZE - 0.5
    );
  }

  private stroke(from: THREE.Vector3, to: THREE.Vector3, radius: number): void {
    // At a low angle the fetlock can project tens of metres away even
    // when the sole touches the ground. Clip only the far end, keeping
    // a sharp contact that broadens continuously along the limb.
    if (from.y > to.y) return this.stroke(to, from, radius);
    if (from.y >= FADE_DISTANCE) return;
    const fraction = to.y <= FADE_DISTANCE ? 1 : (FADE_DISTANCE - from.y) / (to.y - from.y);
    const spread = Math.min(to.y, FADE_DISTANCE) - from.y;
    // A distant runner can make one hoof narrower than a texel. Conserve
    // coverage as the footprint widens instead of producing black blocks.
    const texels = this.transform.z * SIZE;
    const width = radius * texels,
      blur = 0.035 * texels;
    const r = Math.max(1.3, width + blur * (from.y + spread));
    const dx = (to.x - from.x) * fraction,
      dz = (to.z - from.z) * fraction;
    const inv = 1 / Math.max(1e-6, dx * dx + dz * dz);
    const x0 = Math.max(1, Math.ceil(from.x + Math.min(0, dx) - r));
    const x1 = Math.min(SIZE - 2, Math.floor(from.x + Math.max(0, dx) + r));
    const z0 = Math.max(1, Math.ceil(from.z + Math.min(0, dz) - r));
    const z1 = Math.min(SIZE - 2, Math.floor(from.z + Math.max(0, dz) + r));
    this.map.cover(x0, z0, x1, z1);
    // In a diagonal head-on shot the projected leg may be over a
    // hundred texels long. Clip each row to the capsule's widest strip.
    const diagonal = Math.abs(dz) > r && Math.abs(dx) > r;
    const drift = diagonal ? dx / dz : 0;
    const span = diagonal ? r * Math.sqrt(1 + drift * drift) : Math.abs(dx) + r;
    for (let z = z0; z <= z1; z++) {
      const centre = from.x + (z - from.z) * drift;
      const end = Math.min(x1, Math.floor(centre + span));
      for (let x = Math.max(x0, Math.ceil(centre - span)); x <= end; x++) {
        const t = THREE.MathUtils.clamp(((x - from.x) * dx + (z - from.z) * dz) * inv, 0, 1);
        const u = x - from.x - t * dx,
          v = z - from.z - t * dz;
        const distance = from.y + t * spread;
        const w = Math.max(1.3, width + blur * distance);
        const d2 = u * u + v * v;
        if (d2 >= w * w) continue;
        const weight = 1 - d2 / (w * w);
        const strength = ((255 * width) / w) * (1 - THREE.MathUtils.smoothstep(distance, 3, FADE_DISTANCE));
        const pixel = 2 * (z * SIZE + x);
        this.pixels[pixel] = Math.max(this.pixels[pixel], strength * weight);
      }
    }
  }

  dispose() {
    this.texture.dispose();
  }
}
