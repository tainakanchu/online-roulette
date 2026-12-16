import { MathUtils, Vector3, type Group } from "three";
import { SOLE_CENTER, SOLE_DEPTH, TOE } from "./hoofSupport";

export const WALK_MAX_SPEED = 4;

// Stride fractions from the first hind strike. A change of lead swaps
// which leg carries each impulse without shifting the trunk's clock.
export const gallopBeat = (front: boolean, lead: number) => (front ? 0.34 : 0) + 0.15 * lead;

// The rider stops driving at the post. The feet keep their footholds until
// the horse drops to a walk, when HorseWalk takes over contact tracking.
export function gallopContactTime(raceTime: number | undefined, courseTime: number | undefined, speed: number) {
  return raceTime ?? (speed >= WALK_MAX_SPEED ? courseTime : undefined) ?? -1;
}

// High-speed Thoroughbreds at 17 m/s spend about 19% (fore) and 21%
// (hind) of the stride in stance. https://sicb.org/abstracts/kinematics-of-high-speed-locomotion-in-the-horse/
export function gallopStance(front: boolean, speed: number) {
  return (front ? 0.19 : 0.21) + 0.092 * (1 - MathUtils.smoothstep(speed, 5, 17));
}

// Bound extension with the hoof target already known. Keep the hock
// behind the advancing fetlock under the belly, brace it under load,
// and open it only when the toe has broken over behind the pelvis.
export function hockBend(forward: number, trailing: number, swing: number, load: number) {
  const underBody = MathUtils.smootherstep(forward, 0.16, 0.91);
  const pushOff = trailing * MathUtils.smoothstep(swing, 0, 0.18);
  return 0.36 + 0.16 * load + 0.173 * underBody - 0.219 * pushOff;
}

// The withers rock slightly even on the straight. Low harmonics of the
// alternating hind and fore supports keep the trunk quieter than the
// individual legs. The amplitude is tuned for this model's ground pivot.
export function gallopRoll(phase: number) {
  return -0.008 * Math.cos(phase - 0.78) + 0.0036 * Math.sin(2 * phase - 1) + 0.002 * Math.sin(3 * phase + 2.93);
}

// A separate femoral frame carries the thigh. The stifle flexes together
// with the hock (reciprocal apparatus) while the hip stays at the pelvis.
// The shoe solver owns the hock. Do not feed this skin motion back into it.
// https://pubmed.ncbi.nlm.nih.gov/9259816/
export function poseThigh(thigh: Group, upper: Group, hock: Group, bindX: number, bindY: number, gallop: number) {
  const dx = upper.position.x - bindX;
  const dy = upper.position.y - bindY;
  // Pelvic excursion is small compared with the sweep of the tibia.
  const hipX = bindX - 0.061 + 0.155 * dx;
  const hipY = bindY + 0.212 + 0.1 * dy;
  const x = upper.position.x - hock.position.y * Math.sin(upper.rotation.z);
  const y = upper.position.y + hock.position.y * Math.cos(upper.rotation.z) * Math.cos(upper.rotation.x);
  const sweep = Math.atan2(x - hipX, hipY - y);
  // When the tucked hock passes under the rump the patella leads
  // towards the flank. Release that lift as the cannon straightens.
  const gathered = MathUtils.smoothstep(hock.rotation.z, 0.77, 1.58) * MathUtils.smoothstep(sweep, -0.73, -0.14);
  const flex = MathUtils.clamp(sweep + 0.44 * hock.rotation.z + 0.124 * gathered - 0.216, -1.02, 0.77);
  const angle = 0.83 * flex;
  const cos = Math.cos(angle),
    sin = Math.sin(angle);
  thigh.position.x = MathUtils.lerp(thigh.position.x, hipX + 0.061 * cos + 0.212 * sin, gallop);
  thigh.position.y = MathUtils.lerp(thigh.position.y, hipY + 0.061 * sin - 0.212 * cos, gallop);
  thigh.rotation.z = MathUtils.lerp(thigh.rotation.z, angle, gallop);
}

// Fractions of the free swing. Horizontal excursion is in half-stance
// lengths, vertical clearance in metres. The trailing forefoot folds under
// the chest while the hind foot sweeps forward in a lower, flatter arc.
type SwingKey = [
  time: number,
  reach: number,
  velocity: number,
  height: number,
  rise: number,
  angle: number,
  spin: number,
];
const fore: SwingKey[] = [
  [0, -1, 0, 0, 0, 0, 0],
  [0.116, -1.39, 0, 0.17, 2.13, -1.94, -7.8],
  [0.3, -0.78, 4.7, 0.514, 1.72, -2.27, 0],
  [0.455, 0.01, 5.82, 0.674, 0, -2.12, 2.44],
  [0.614, 1.036, 6.07, 0.533, -1.23, -0.984, 9.68],
  [0.752, 1.65, 2.27, 0.418, -0.71, 0.15, 2.1],
  [0.812, 1.73, 0, 0.364, -1.38, 0.197, 0],
  [1, 1, 0, 0, 0, 0, 0],
];
const hind: SwingKey[] = [
  [0, -1, 0, 0, 0, 0, 0],
  [0.219, -1.64, 0, 0.214, 0.91, -1.36, 4.2],
  [0.335, -1.48, 3.96, 0.289, 0, -1.14, 0.64],
  [0.457, -0.816, 7.5, 0.306, 0.37, -0.93, 3.52],
  [0.568, 0.03, 7.34, 0.352, -0.07, -0.265, 6.21],
  [0.675, 0.82, 5.94, 0.317, -0.588, 0.184, 1.61],
  [0.811, 1.35, 0, 0.183, -1.17, 0.156, -1.1],
  [1, 1, 0, 0, 0, 0, 0],
];

function hermite(t: number, dt: number, a: number, b: number, va: number, vb: number) {
  return MathUtils.lerp(a, b, t * t * (3 - 2 * t)) + dt * t * (1 - t) * ((1 - t) * va - t * vb);
}

// Horan et al. measured heel lift to 90° of rotation at 1,000 fps.
// Approximate the limb and speed trends around 40 km/h, holding the
// endpoints outside the measured speed range. https://doi.org/10.3390/ani11092588
function breakover(
  front: boolean,
  lead: number,
  speed: number,
  cadence: number,
  cycle: number,
  stance: number,
  recovery: SwingKey
) {
  const pace = MathUtils.clamp(speed * 3.6, 24, 56) - 40;
  const ms = (front ? 30 : 28.5) - 1.5 * lead - pace * (front ? 0.28 : 0.38);
  // Toe-off occurs partway through the turn. Keep angular velocity
  // continuous both there and as the hoof starts to fold under the body.
  const duration = ms * 0.001 * cadence;
  const vertical = 0.58 * duration;
  const elapsed = cycle - stance;
  const spin = -0.51 / duration;
  if (elapsed <= vertical) {
    const u = Math.max(0, 1 + (elapsed - vertical) / duration);
    return hermite(u, duration, 0, -Math.PI / 2, 0, spin);
  }
  const dt = recovery[0] * (1 - stance) - vertical;
  return hermite((elapsed - vertical) / dt, dt, -Math.PI / 2, recovery[5], spin, recovery[6] / (1 - stance));
}

/** A horse reuses one target for all four legs. All outputs are determined
 * by the current stride, including when a replay starts in mid-suspension. */
export class GallopLeg {
  readonly target = new Vector3();
  toeX = 0;
  lateral = 0;
  flexion = 0;
  carpalBend = 0;
  load = 0;
  swing = 0;

  sample(front: boolean, leading: boolean | number, cycle: number, speed: number, cadence: number, grade: number) {
    // The reach and knee fold exchange roles continuously in free swing.
    const lead = Number(leading);
    const stance = gallopStance(front, speed);
    const half = (speed * stance) / (2 * cadence);
    const effort = MathUtils.smoothstep(speed, 3, 15);
    const bias = ((2 * lead - 1) * 0.055 + (front ? 0.04 : -0.024)) * effort;
    const t = (this.swing = Math.max(0, (cycle - stance) / (1 - stance)));
    const keys = front ? fore : hind;
    let x: number, lift: number;
    let pitch = t < keys[1][0] ? breakover(front, lead, speed, cadence, cycle, stance, keys[1]) : 0;
    if (cycle <= stance) {
      const contact = cycle / stance;
      // Under load the cannon continues rotating over the planted toe.
      // Let the pastern begin unloading just before mid-stance so the
      // combined angle peaks near mid-stance, not at heel lift. Preserve
      // zero slope at both ends of support and do not change toe travel.
      // The hind toes continue to push as the pelvis passes the foot.
      const lead = front ? 0.1 : 0.2 - 0.26 * MathUtils.smoothstep(contact, 0.42, 0.78);
      const transfer = contact + effort * lead * contact * (1 - contact);
      this.load = Math.sin(Math.PI * transfer) ** 2;
      x = half * (1 - 2 * contact);
      lift = 0;
    } else {
      this.load = 0;
      let i = 1;
      while (i < keys.length - 1 && t >= keys[i][0]) i++;
      const a = keys[i - 1],
        b = keys[i],
        dt = b[0] - a[0],
        u = (t - a[0]) / dt;
      // Match ground velocity at both ends, even as the duty factor changes.
      const v = (-2 * (1 - stance)) / stance;
      x = half * hermite(u, dt, a[1], b[1], i === 1 ? v : a[2], i === keys.length - 1 ? v : b[2]);
      lift = (0.62 + 0.38 * effort) * hermite(u, dt, a[3], b[3], a[4], b[4]);
      if (i > 1) pitch = hermite(u, dt, a[5], b[5], a[6], b[6]);
    }
    if (front) {
      // The leading carpus folds further and slightly later. Keep the
      // forefeet apart in suspension without changing their tracks or
      // breakover. Scale the asymmetry to this rig, not to canter angles.
      // https://doi.org/10.1111/evj.12160
      const gather = MathUtils.smoothstep(t, 0.08, 0.39) * (1 - MathUtils.smoothstep(t, 0.5, 1));
      const delay = 0.062 * (2 * MathUtils.smoothstep(t, 0.2, 0.71) - 1);
      const fold = MathUtils.lerp(0.21 + delay, 0.11 - delay, lead);
      lift *= 1 - gather * (fold + 0.16 * (1 - effort));
      // Two distinct extension peaks: at reach, then under load. The
      // two-link solve needs a small positive angle to stay on one side
      // of dead centre. Blend through touchdown and release with zero slope.
      // https://doi.org/10.1111/j.2042-3306.1994.tb04869.x
      const impact = 0.162,
        release = 0.13;
      if (cycle <= stance) {
        const contact = cycle / stance;
        this.carpalBend =
          impact -
          (impact - 0.026) * MathUtils.smoothstep(contact, 0, 0.3) +
          (release - 0.026) * MathUtils.smoothstep(contact, 0.3, 1);
      } else {
        this.carpalBend =
          release -
          (release - 0.061) * MathUtils.smoothstep(t, 0, 0.78) +
          (impact - 0.061) * MathUtils.smoothstep(t, 0.78, 1);
      }
    }
    // Lock the toe to the course as the heel peels away. Include slope
    // in the rolling radius so the contact point stays fixed downhill.
    const tilt = Math.atan(grade);
    const pivot = TOE * Math.cos(tilt) + SOLE_DEPTH * Math.sin(tilt);
    const roll = pivot - TOE * Math.cos(tilt + pitch) - SOLE_DEPTH * Math.sin(tilt + pitch);
    this.toeX = x + bias + pivot;
    this.target.set(x + bias + roll * (1 - MathUtils.smoothstep(t, 0, 0.24)), lift, pitch);
    // Galloping tracks are narrower than the shoulders. The hind feet
    // swing round the folded forefeet before coming back under the trunk.
    const pass = MathUtils.smoothstep(t, 0.18, 0.43) * (1 - MathUtils.smoothstep(t, 0.72, 0.96));
    this.lateral = (front ? -0.115 + 0.014 * pass : -0.094 + 0.165 * pass) * MathUtils.smoothstep(speed, 2, 7);
    // The last forefoot to land reaches farther. Its shallower incoming
    // cannon needs more rotation to settle over the toe on this rig.
    // Leading forelimb angle during support: Butcher & Ashley-Ross, Fig. 2.
    // https://doi.org/10.1016/S0021-9290(01)00223-8
    const compression = front ? 0.8 + 0.05 * lead : 0.8;
    this.flexion = this.load * compression * (0.6 + 0.4 * effort);
    return stance;
  }

  blendLaunch(target: Vector3, weight: number, grade: number) {
    this.target.lerp(target, weight);
    const pitch = this.target.z + Math.atan(grade);
    this.toeX = this.target.x + TOE * Math.cos(pitch) + SOLE_DEPTH * Math.sin(pitch);
  }
}

/** The course coordinate measures travel on the reference line. On a bend a
 * horse covers a different arc, and changes direction over even one stance.
 * Plant the toe in world space, then release the offset during recovery. */
export class GallopContacts {
  private readonly prints = Array.from({ length: 4 }, () => ({
    x: 0,
    z: 0,
    dx: 0,
    dz: 0,
    planted: false,
    launch: false,
    hold: 0,
  }));
  private x = 0;
  private z = 0;
  private cos = 1;
  private sin = 0;
  private continuous = false;
  private launch = false;
  /** Bits for the hooves which first carried weight on this frame. */
  landings = 0;

  advance(position: Vector3, yaw: number, travel: number, launch = false) {
    this.landings = 0;
    const delta = Math.hypot(position.x - this.x, position.z - this.z);
    // The smoothed speed lags the first strides out of the stalls.
    // Allow acceleration but reject a seek, even into the same stance.
    this.launch = launch;
    this.continuous =
      travel > 0 && (launch ? delta < 0.08 + 2.3 * travel : delta > 0.6 * travel && delta < 1.4 * travel);
    this.x = position.x;
    this.z = position.z;
    this.cos = Math.cos(yaw);
    this.sin = Math.sin(yaw);
  }

  // A frame may land several centimetres past release. Reconstruct the
  // centre of the imprint from the planted toe, not the airborne shoe.
  footprint(index: number, out: Vector3) {
    const print = this.prints[index];
    if (!this.continuous || !print.hold) return;
    const dx = print.x - this.x,
      dz = print.z - this.z;
    return out.set(dx * this.cos - dz * this.sin + SOLE_CENTER - TOE, 0, dx * this.sin + dz * this.cos);
  }

  correct(index: number, hipX: number, hipZ: number, leg: GallopLeg) {
    const print = this.prints[index];
    const grounded = this.launch ? leg.target.y < 0.001 : leg.swing === 0;
    if (grounded) {
      if (this.continuous && !print.planted) this.landings |= 1 << index;
      const toe = hipX + leg.toeX;
      print.hold = 1;
      if (!this.continuous || !print.planted) {
        print.launch = this.launch;
        print.dx = print.dz = 0;
        print.x = this.x + toe * this.cos + hipZ * this.sin;
        print.z = this.z + hipZ * this.cos - toe * this.sin;
      } else {
        const x = print.x - this.x,
          z = print.z - this.z;
        const reach = print.launch ? 0.75 : 0.19;
        print.dx = MathUtils.clamp(x * this.cos - z * this.sin - toe, -reach, reach);
        print.dz = MathUtils.clamp(x * this.sin + z * this.cos - hipZ, -0.12, 0.12);
      }
    } else {
      // The breakaway has its own keyframes. Release by actual clearance
      // until it has blended into the repeating swing.
      const release = print.launch
        ? MathUtils.smootherstep(leg.target.y, 0, 0.24)
        : MathUtils.smootherstep(leg.swing, 0, 0.34);
      print.hold = this.continuous ? Math.min(print.hold, 1 - release) : 0;
    }
    print.planted = grounded;
    leg.target.x += print.dx * print.hold;
    return print.dz * print.hold;
  }
}

// The coronet is shared by the skin of the pastern and the rigid hoof.
// Rotating the hoof back around that point lets the fetlock sink under
// load without tilting the sole, stretching the cannon or moving the toe.
export function articulateHoof(flexion: number, offset: Vector3) {
  const x = 0.041,
    y = -0.087;
  const c = Math.cos(flexion),
    s = Math.sin(flexion);
  return offset.set(x * (1 - c) - y * s, y * (1 - c) + x * s, 0);
}
