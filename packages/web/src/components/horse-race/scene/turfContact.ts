import * as THREE from "three";
import type { GroundContact } from "./groundContact";
import { PatchedMap } from "./patchedMap";

// The translucent contact mesh shades the ground and the grass. Project
// the same footprints into a 32 m patch to flatten stems under the hooves.
// Snap to a world grid so the map cannot swim with the camera.
const SIZE = 512;
const SCALE = 16;
const RECOVERY_SECONDS = 0.44;

export class TurfContact {
  private readonly data = new Uint8Array(SIZE * SIZE);
  // Keep the flat shoe and the final toe load in world space. Refresh
  // stationary prints instead of sampling all runners on one timer.
  private readonly prints = Array.from({ length: 160 }, () => ({
    x: 0,
    z: 0,
    ax: 0,
    az: 0,
    bx: 0,
    bz: 0,
    pressure: 0,
    time: -Infinity,
  }));
  private nextPrint = 0;
  private lastTime = -Infinity;
  private readonly map = new PatchedMap(this.data, SIZE, THREE.RedFormat);
  readonly texture = this.map.texture;
  readonly transform = new THREE.Vector3(0, 0, SCALE / SIZE);

  update(contact: GroundContact, x: number, z: number, time: number) {
    const { mesh } = contact;
    const m = mesh.instanceMatrix.array;
    // On a diagonal turn the whole pack may be on the same side of the
    // centreline. Follow their actual positions, limiting the influence
    // of stragglers far outside the visible grass strip.
    let left = x,
      right = x,
      near = z,
      far = z;
    for (let i = 0; i < mesh.count; i++) {
      const px = m[16 * i + 12],
        pz = m[16 * i + 14];
      left = Math.min(left, px);
      right = Math.max(right, px);
      near = Math.min(near, pz);
      far = Math.max(far, pz);
    }
    x = THREE.MathUtils.clamp((left + right) * 0.5, x - 6, x + 6);
    z = THREE.MathUtils.clamp((near + far) * 0.5, z - 6, z + 6);
    const ox = SIZE / 2 - Math.round(x * SCALE);
    const oz = SIZE / 2 - Math.round(z * SCALE);
    this.transform.set(ox / SIZE, oz / SIZE, SCALE / SIZE);
    const strength = mesh.geometry.getAttribute("strength");
    this.map.clear();
    if (!mesh.count || time < this.lastTime || time - this.lastTime >= RECOVERY_SECONDS) {
      for (const print of this.prints) print.time = -Infinity;
    }
    this.lastTime = time;
    for (const print of this.prints) {
      const age = time - print.time;
      if (age >= RECOVERY_SECONDS) continue;
      const recovery = 1 - THREE.MathUtils.smoothstep(age, 0, RECOVERY_SECONDS);
      // The brushed outer tips rise before the stems crushed beneath the
      // shoe. Only contract a released imprint. A planted hoof still
      // clears the entire original footprint, even on the short chute.
      const rebound = THREE.MathUtils.smoothstep(age, 0, 0.22);
      const length = 1 - 0.24 * rebound,
        width = 1 - 0.36 * rebound;
      this.press(
        ox + print.x,
        oz + print.z,
        print.ax * length,
        print.az * length,
        print.bx * width,
        print.bz * width,
        print.pressure * recovery
      );
    }
    for (let i = 0; i < mesh.count; i++) {
      const j = 16 * i;
      // Project both axes of the tilted ellipse onto the horizontal plane.
      const ax = m[j] * SCALE * 0.5,
        az = m[j + 2] * SCALE * 0.5;
      const bx = m[j + 8] * SCALE * 0.5,
        bz = m[j + 10] * SCALE * 0.5;
      const px = m[j + 12] * SCALE - 0.5,
        pz = m[j + 14] * SCALE - 0.5;
      const pressure = strength.getX(i);
      this.press(ox + px, oz + pz, ax, az, bx, bz, pressure);
      // Barrel occlusion and airborne hooves never leave a lasting bend.
      if (pressure > 0.76) this.remember(px, pz, ax, az, bx, bz, pressure, time);
    }
  }

  upload(renderer: THREE.WebGLRenderer) {
    this.map.upload(renderer);
  }

  private remember(
    x: number,
    z: number,
    ax: number,
    az: number,
    bx: number,
    bz: number,
    pressure: number,
    time: number
  ) {
    // Within half a texel, retain the deepest bend at the original spot.
    // As the heel rises the toe moves beyond this radius and leaves its own print.
    for (const previous of this.prints) {
      if (time - previous.time >= RECOVERY_SECONDS) continue;
      const dx = previous.x - x,
        dz = previous.z - z;
      if (dx * dx + dz * dz < 0.25) {
        const recovery = 1 - THREE.MathUtils.smoothstep(time - previous.time, 0, RECOVERY_SECONDS);
        previous.pressure = Math.max(previous.pressure * recovery, pressure);
        previous.time = time;
        return;
      }
    }
    const print = this.prints[this.nextPrint];
    print.x = x;
    print.z = z;
    print.ax = ax;
    print.az = az;
    print.bx = bx;
    print.bz = bz;
    print.pressure = pressure;
    print.time = time;
    this.nextPrint = (this.nextPrint + 1) % this.prints.length;
  }

  private press(cx: number, cz: number, ax: number, az: number, bx: number, bz: number, pressure: number) {
    // The exact axis-aligned bounds of the ellipse save almost half
    // the texel visits for a diagonal body.
    const dx = Math.sqrt(ax * ax + bx * bx),
      dz = Math.sqrt(az * az + bz * bz);
    const det = ax * bz - az * bx;
    if (Math.abs(det) < 1e-6) return;
    const x0 = Math.max(1, Math.ceil(cx - dx)),
      x1 = Math.min(SIZE - 2, Math.floor(cx + dx));
    const z0 = Math.max(1, Math.ceil(cz - dz)),
      z1 = Math.min(SIZE - 2, Math.floor(cz + dz));
    // Fade the last two metres, leaving an empty texel at the clamped edge.
    const weight = pressure * THREE.MathUtils.smoothstep(Math.min(cx, cz, SIZE - cx, SIZE - cz), 0, SCALE * 2);
    if (weight <= 0) return;
    this.map.cover(x0, z0, x1, z1);
    for (let v = z0; v <= z1; v++) {
      const xTerm = (v - cz) * bx,
        zTerm = (v - cz) * ax;
      for (let u = x0; u <= x1; u++) {
        const a = ((u - cx) * bz - xTerm) / det;
        const b = (zTerm - (u - cx) * az) / det;
        const falloff = 1 - a * a - b * b;
        if (falloff <= 0) continue;
        const pixel = v * SIZE + u;
        // Repeated samples of one shoe must not accumulate into a wider
        // patch or press down the grass underneath a hovering hoof.
        this.data[pixel] = Math.max(this.data[pixel], 255 * weight * falloff);
      }
    }
  }
}
