import { MAX_HORSES } from "@tainakanchu/roulette-core";
import * as THREE from "three";
import type { CoursePath } from "../../../utils/trackPath";
import type { HorseModel } from "./horseModel";
import { gradeAt, HEEL, TOE } from "./hoofSupport";
import { UpperBodyPose } from "./limbMotion";
import { standShadeMargin } from "./standCanopy";

type ContactSource = Pick<HorseModel, "root" | "getHoofPosition" | "getUpperBodyPose">;

// Indirect light blocked by the haunches, chest and neck, plus the lower
// leg and shoe of each limb. The shadow map handles direct sunlight.
const CAPACITY = MAX_HORSES * (3 + 4 * 2);
const HALF_BEARING = (TOE - HEEL) / 2;
// Keep the broad shadow one sixth of the shoe length behind the bearing edge.
const ROLL_TRAVEL = (TOE - HEEL) / 3;

export class GroundContact {
  private readonly strength = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY), 1).setUsage(
    THREE.DynamicDrawUsage
  );
  // The turf also uses strength as pressure. Vary the shading profile
  // without changing which feet leave prints or which stems bend.
  private readonly shade = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(
    THREE.DynamicDrawUsage
  );
  private readonly bearing = new THREE.InstancedBufferAttribute(new Float32Array(CAPACITY * 4), 4).setUsage(
    THREE.DynamicDrawUsage
  );
  private overcast = 0;
  private readonly hoof = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly joint = new THREE.Vector3();
  private readonly receiver = new THREE.Vector3();
  private readonly pose = new UpperBodyPose();
  private readonly matrix = new THREE.Matrix4();
  private readonly sample = { x: 0, y: 0, z: 0, dirX: 1, dirZ: 0 };
  readonly mesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry().rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetUnits: -2,
      vertexShader: `
        attribute float strength;
        attribute vec4 shade;
        attribute vec4 bearing;
        varying vec2 p;
        varying vec2 opacity;
        varying vec3 shoe;
        void main() {
          // On the rotated plane UV.y points opposite the local Z axis.
          p = position.xz * 2.0;
          // A diagonal cannon blocks more sky at its lower end. Let
          // the rasterizer interpolate this gradient across the patch.
          opacity = vec2(strength * shade.x * (1.0 - dot(p, shade.zw)), shade.y);
          // The 14 cm sole is much smaller than the soft shadow around
          // it. By toe-off only the leading rim can exclude all skylight.
          shoe.xy = (p - bearing.yz) * mix(vec2(2.95, 2.71), vec2(6.6, 3.93), bearing.w);
          shoe.z = bearing.x;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 p;
        varying vec2 opacity;
        varying vec3 shoe;
        void main() {
          float falloff = max(0.0, 1.0 - dot(p, p));
          float profile = mix(falloff, 1.0, opacity.y);
          // Light reaches under the rib cage from either side. Widen
          // that penumbra without deepening the overlapping centres.
          float blocked = falloff * falloff * (profile + 0.84 * opacity.y * (1.0 - falloff));
          if (shoe.z > 0.0) {
            // Sky wraps around the bevel. Keep the dark core at the
            // bearing edge, then reveal the actual wet sand or grass.
            float core = 1.0 - smoothstep(0.68, 1.86, dot(shoe.xy, shoe.xy));
            blocked = mix(blocked, 0.29 * blocked + 0.71 * core, shoe.z);
          }
          gl_FragColor = vec4(0.004, 0.006, 0.009, opacity.x * blocked);
        }`,
    }),
    CAPACITY
  );

  constructor() {
    this.mesh.geometry.setAttribute("strength", this.strength);
    this.mesh.geometry.setAttribute("shade", this.shade);
    this.mesh.geometry.setAttribute("bearing", this.bearing);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.count = 0;
  }

  begin() {
    this.mesh.count = 0;
  }

  setOvercast(amount: number) {
    this.overcast = THREE.MathUtils.clamp(amount, 0, 1);
  }

  /** Both axes must follow the ground when the limb angles across a slope. */
  ellipse(
    x: number,
    y: number,
    z: number,
    c: number,
    s: number,
    length: number,
    width: number,
    opacity: number,
    grade = 0,
    crossGrade = 0,
    gain = 1,
    spread = 0,
    taper = 0,
    crossTaper = 0
  ) {
    if (this.mesh.count >= CAPACITY) return -1;
    this.matrix.set(
      c * length,
      0,
      s * width,
      x,
      grade * length,
      1,
      crossGrade * width,
      y,
      -s * length,
      0,
      c * width,
      z,
      0,
      0,
      0,
      1
    );
    const index = this.mesh.count++;
    this.mesh.setMatrixAt(index, this.matrix);
    this.strength.setX(index, opacity);
    this.shade.setXYZW(index, gain, spread, taper, crossTaper);
    this.bearing.setXYZW(index, 0, 0, 0, 0);
    return index;
  }

  end() {
    const { count, instanceMatrix } = this.mesh;
    // WebGL takes a length of zero for the entire array.
    if (!count) return;
    for (const data of [instanceMatrix, this.strength, this.shade, this.bearing]) {
      data.clearUpdateRanges();
      data.addUpdateRange(0, count * data.itemSize);
      data.needsUpdate = true;
    }
  }

  // As a blocker rises, the same patch of sky is hidden over a larger
  // area at lower intensity. The dimensions here are full diameters.
  private bodyShade(
    origin: THREE.Vector3,
    c: number,
    s: number,
    grade: number,
    y: number,
    x: number,
    z: number,
    height: number,
    length: number,
    width: number,
    strength: number,
    paddock: boolean
  ) {
    const scale = THREE.MathUtils.clamp(1 + 0.55 * (height - x * grade - 1.6), 0.8, 1.55);
    // A clouded sky lights the track from all directions. Under the
    // rib cage this leaves a wide penumbra rather than two dark spots.
    const p = this.receiver.set(origin.x + c * x + s * z, y + grade * x, origin.z - s * x + c * z);
    // Under the roof the track receives mostly skylight from the open
    // infield (+Z). Each part of the barrel obscures more of that light
    // on the stand side. Average over its footprint as it crosses the lip.
    const roof = paddock ? 0 : THREE.MathUtils.smoothstep(standShadeMargin(p), -1.1, 1.1);
    const sky = this.overcast + (1 - this.overcast) * roof;
    const skew = roof * (0.66 - 0.23 * this.overcast);
    this.ellipse(
      p.x,
      p.y,
      p.z,
      c,
      s,
      length * scale,
      width * scale * (paddock ? 1 : 1.24),
      Math.min(0.48, strength / (scale * scale)),
      grade,
      0,
      paddock ? 1 : 0.77 + 0.23 * sky + 0.19 * roof,
      paddock ? 0 : 0.94,
      -s * skew,
      c * skew
    );
  }

  update(
    horses: readonly ContactSource[],
    path: CoursePath,
    along: readonly number[],
    lateral: readonly number[],
    paddock: boolean
  ) {
    this.begin();
    for (let i = 0; i < horses.length; i++) {
      const horse = horses[i];
      if (!horse.root.visible) continue;
      const { position, rotation } = horse.root;
      const x = along[i],
        z = lateral[i];
      // Match the local tangent of the slope instead of clipping through hills.
      const grade = paddock ? 0 : gradeAt(path, x, z, this.sample);
      const c = Math.cos(rotation.y),
        s = Math.sin(rotation.y);
      const y = position.y + (paddock ? 0.003 : 0.008);
      horse.getUpperBodyPose(this.pose);
      const { chest, croup, poll, muzzle } = this.pose;
      const shade = paddock ? 0.68 : 1;
      // Overlap the two main masses underneath the rib cage. Their heights
      // change independently during recovery and at the break from the gate.
      this.bodyShade(
        position,
        c,
        s,
        grade,
        y,
        0.71 * croup.x + 0.29 * chest.x,
        croup.z,
        croup.y,
        3.12,
        1.83,
        0.33 * shade,
        paddock
      );
      this.bodyShade(
        position,
        c,
        s,
        grade,
        y,
        0.23 * croup.x + 0.77 * chest.x,
        chest.z,
        chest.y,
        3.02,
        1.76,
        0.36 * shade,
        paddock
      );
      this.bodyShade(
        position,
        c,
        s,
        grade,
        y,
        0.34 * chest.x + 0.39 * poll.x + 0.27 * muzzle.x,
        0.5 * (chest.z + muzzle.z),
        0.5 * (poll.y + muzzle.y),
        2.28,
        1.35,
        0.16 * shade,
        paddock
      );
      for (let j = 0; j < 4; j++) {
        this.axis.set(1, 0, 0);
        const p = horse.getHoofPosition(j, this.hoof, this.joint, this.axis);
        // Match the heel/toe pivot in supportHoof. The centre of the sole
        // can already be several cm high while the toe still bears weight.
        const tilt = grade * this.axis.x - this.axis.y;
        const lift = Math.max(0, p.y - grade * p.x - HALF_BEARING * Math.abs(tilt));
        const roll =
          Math.sign(tilt) *
          THREE.MathUtils.smoothstep(Math.abs(tilt), 0.03, 0.26) *
          (1 - THREE.MathUtils.smoothstep(lift, 0.012, 0.1));
        const center = p.x + ROLL_TRAVEL * roll * this.axis.x;
        const across = p.z + ROLL_TRAVEL * roll * this.axis.z;
        // The end of the cannon nearer the ground blocks more sky. Keep
        // that part of the shade close to the foot as the hock moves away.
        const dx = this.joint.x - center,
          dz = this.joint.z - across;
        const span = Math.sqrt(dx * dx + dz * dz);
        const alongX = span > 0 ? dx / span : 1,
          alongZ = span > 0 ? dz / span : 0;
        const jointLift = Math.max(0, this.joint.y - grade * this.joint.x);
        const weight = 0.5 + (0.25 * (lift - jointLift)) / (0.2 + lift + jointLift);
        const mid = center + weight * dx,
          side = across + weight * dz;
        const height = THREE.MathUtils.lerp(lift, jointLift, weight);
        const occluded = ((1 - THREE.MathUtils.smoothstep(height, 0.08, 0.79)) * shade) / (1 + span);
        // Keep a soft pool near the fetlock while it bears weight. It
        // dissipates well before a folded leg reaches the top of its swing.
        const low = 1 - THREE.MathUtils.smoothstep(lift, 0.025, 0.43);
        // Lose the direction as the leg becomes vertical, before its
        // projected axis can reverse from one frame to the next.
        const taper = ((jointLift - lift) / (0.13 + jointLift + lift)) * THREE.MathUtils.smoothstep(span, 0.015, 0.32);
        const patch = this.receiver.set(
          position.x + c * mid + s * side,
          y + grade * mid,
          position.z - s * mid + c * side
        );
        const roof = paddock ? 0 : THREE.MathUtils.smoothstep(standShadeMargin(patch), -0.58, 0.58);
        const sky = this.overcast + (1 - this.overcast) * roof;
        this.ellipse(
          patch.x,
          patch.y,
          patch.z,
          c * alongX + s * alongZ,
          s * alongX - c * alongZ,
          0.4 + 1.38 * span + height,
          0.4 + height,
          0.26 * occluded,
          grade * alongX,
          -grade * alongZ,
          paddock ? 1 : 0.38 + low * (1.12 + 0.49 * sky),
          paddock ? 0 : 0.73,
          paddock ? 0 : taper
        );
        const reach = paddock ? 0.38 : 0.58;
        if (lift >= reach) continue;
        const length = 0.435 - 0.1 * Math.abs(roll) + lift * 1.85;
        const width = 0.35 + lift * 1.65;
        // As the penumbra spreads, the shoe blocks a shrinking solid
        // angle. Beyond one shoe radius the falloff is roughly inverse
        // square, so a high hoof cannot leave a detached dark disc.
        const gap = lift / HALF_BEARING;
        const occlusion = ((paddock ? 0.72 : 0.94) * (1 - lift / reach) ** 2) / (1 + gap + gap * gap);
        // As the foot lifts, the hard contact dissolves into the much
        // wider penumbra. Decouple the light profile from grass pressure.
        const bearing = paddock ? 0 : 1 - THREE.MathUtils.smoothstep(lift, 0.002, 0.058);
        const wrap = paddock ? 1 : 1 + 0.55 * low * (1 - bearing);
        const index = this.ellipse(
          position.x + c * center + s * across,
          y + grade * center,
          position.z - s * center + c * across,
          c,
          s,
          length,
          width,
          occlusion,
          grade,
          0,
          wrap,
          paddock ? 0 : 0.66 * low
        );
        if (index >= 0 && bearing > 0) {
          // The broad patch follows the sole centre partway into the
          // roll. Put its narrow core on the actual heel or toe, including
          // the lateral displacement when the horse turns across a grade.
          const offset = 2 * (HALF_BEARING - ROLL_TRAVEL) * roll;
          this.bearing.setXYZW(
            index,
            bearing,
            (offset * this.axis.x) / length,
            (offset * this.axis.z) / width,
            Math.abs(roll)
          );
        }
      }
    }
    this.end();
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
