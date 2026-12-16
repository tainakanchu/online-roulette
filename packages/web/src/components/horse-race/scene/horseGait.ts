import { MathUtils, type Object3D } from "three";
import { SOLE_CENTER, SOLE_DEPTH } from "./hoofSupport";
import { gallopBeat, gallopStance } from "./horseGallop";

// Express the gallop in horse-local metres and radians. The rider, limbs and
// live tail follow the same body pose that a cut into a replay reconstructs.
// Frequency has a base term and a velocity term. Its exact integral
// depends only on elapsed race time and distance, not on render rate or
// a replay's starting frame. Preserve the small differences between horses.
const baseRate = 1.57;
const cyclesPerMetre = 0.046;
const nominalSeed = 2046; // middle of the cadence distribution
const frequencyScale = (seed: number) => 0.977 + ((seed >>> 0) % 4093) * (0.046 / 4093);
// Spread the stride phase over the whole cycle, so runners that left the
// stalls together are not all on the same lead foot at the same moment.
const phaseOffset = (seed: number) => (Math.imul((seed >>> 0) ^ 0x5bd1e995, 0x9e3779b1) >>> 0) / 4294967296;

export const gallopCadence = (speedFraction: number, seed: number) =>
  (baseRate + cyclesPerMetre * 16 * speedFraction) * frequencyScale(seed);

export const gallopPhase = (seconds: number, distance: number, seed: number) =>
  2 * Math.PI * (0.47 + phaseOffset(seed) + (baseRate * seconds + cyclesPerMetre * distance) * frequencyScale(seed));

// Integrated vertical impulses, evaluated in stride time so a cut does
// not need any preceding frames. Each hoof contributes a half-sine force
// over stance, normalised to a unit impulse. Subtracting constant gravity
// makes the response periodic. The integration constants give zero mean
// velocity and displacement over one full cycle.
function supportMotion(stride: number, start: number, stance: number) {
  const beat = stride - start;
  const t = beat - Math.floor(beat);
  const mean = 1 / 12 - stance / 4 + stance * stance * (0.25 - 1 / (Math.PI * Math.PI));
  const position =
    t < stance ? t * (stance - t) - (stance / Math.PI) * Math.sin((Math.PI * t) / stance) : (t - stance) * (1 - t);
  return 0.5 * position - mean;
}

function pairMotion(phase: number, speedFraction: number, front: boolean) {
  const stride = phase / TAU;
  const stance = gallopStance(front, speedFraction * 16);
  return (
    0.5 * (supportMotion(stride, gallopBeat(front, 0), stance) + supportMotion(stride, gallopBeat(front, 1), stance))
  );
}

// A faster cadence reduces the vertical excursion but increases the
// transfer of pitch from the hind push to the forehand. The measured
// withers and the rigid trunk pivot here have different ranges of motion.
// https://pubmed.ncbi.nlm.nih.gov/16985191/
export function gallopElevation(
  phase: number,
  speedFraction: number,
  seed = nominalSeed,
  cadence = gallopCadence(speedFraction, seed)
) {
  const hind = pairMotion(phase, speedFraction, false);
  const fore = pairMotion(phase, speedFraction, true);
  const weight = 0.49 + (((seed >>> 11) % 71) * 0.04) / 70;
  const run = MathUtils.smootherstep(speedFraction, 0.16, 0.65);
  return -0.063 + (MathUtils.lerp(hind, fore, weight) * 9.81 * run) / (cadence * cadence);
}

export function gallopPitch(phase: number, speedFraction: number, seed = nominalSeed) {
  const hind = pairMotion(phase, speedFraction, false);
  const fore = pairMotion(phase, speedFraction, true);
  const reach = MathUtils.smoothstep(speedFraction, 0.25, 1.12);
  const balance = 0.97 + ((seed >>> 19) % 61) * 0.001;
  return (fore - hind) * balance * (0.57 + 0.79 * reach) * MathUtils.smootherstep(speedFraction, 0.1, 0.49);
}

// The poll moves down and forward as the horse reaches. The jaw opens
// the angle to the neck, so the nose follows rather than diving in an arc.
export const RACE_NECK = 0.556;
export const RACE_FACE = -0.724;

/** Both ears sweep back under drive. One occasionally swivels out,
 * independently of the stride. Use the unwrapped phase for replay cuts. */
export function gallopEarTurn(phase: number, seed: number, side: number, effort: number, runOut: number, straight = 0) {
  const carriage = ((seed >>> 4) % 131) / 130;
  const offset = (seed % 937) * 0.069;
  // The jockey's drive depends on rank. Even a trailing horse listens
  // back and then pricks an ear again over several strides in the stretch.
  const focus =
    straight > 0 ? straight * (1 - runOut) * (0.67 - 0.15 * Math.cos(0.082 * phase + offset + 0.33 * side)) : 0;
  const intent = Math.max(effort, focus);
  const listen = MathUtils.smootherstep(Math.cos(phase * (0.115 + 0.013 * side) + offset + side), 0.42, 0.99);
  const pitch = 0.19 + 0.37 * carriage + 0.42 * intent + 0.047 * Math.sin(phase - 0.49);
  const turn = pitch * (1 - 0.8 * runOut) + listen * (0.24 - 0.38 * intent);
  // At full drive the ears listen back towards the rider, but the two
  // cups need not lie equally flat. Release as the horse takes a pull.
  const drive = MathUtils.smootherstep(intent, 0.28, 0.96) * (1 - runOut);
  return MathUtils.clamp(MathUtils.lerp(turn, 0.98 - 0.065 * listen, 0.7 * drive), 0, 1);
}

// Set the long axis first, then swivel the cup about it. With a fixed
// XYZ Euler the ears used to fold towards the midline under drive.
export function poseEar(ear: Object3D, seed: number, side: number, turn: number, gallop: number) {
  const spread = ((seed >>> 9) % 71) / 70;
  const pitch = ((seed >>> 17) % 59) / 58;
  const length = ((seed >>> 4) % 41) / 40;
  const bias = ((seed >>> 12) % 23) / 22 - 0.5;
  // Sweep the ears either side of the crest, not into the mane. Their
  // roots are fixed to the skull so the pinnae follow the nod of the poll.
  // https://www.jra.go.jp/datafile/seiseki/g1/sprint/result/photo/2024-1.jpg
  const pin = gallop * MathUtils.smootherstep(turn, 0.5, 0.98);
  const upright = 0.49 + 0.24 * pitch + 0.18 * side * bias + (0.19 + 0.88 * gallop) * turn;
  // A shorter ear also has a shallower base inside the skull. Limit
  // its backwards tilt so the buried end stays under the skin.
  const folded = 1.847 + 0.088 * length + 0.045 * pitch + 0.028 * side * bias + 0.32 * (turn - 1);
  const rake = MathUtils.lerp(upright, folded, pin);
  const out = 0.128 + 0.084 * spread + turn * (0.215 - 0.125 * gallop) + 0.228 * pin;
  const swivel = 0.19 + 0.22 * spread + turn * (1.48 + 0.74 * gallop);
  ear.position.set(0.012, 0.132, side * 0.086);
  ear.scale.set(1, 0.91 + 0.16 * length, 0.89 + 0.15 * pitch);
  ear.rotation.set(side * out, -side * swivel, rake, "ZXY");
  ear.updateMatrix();
}

export class GallopCarriage {
  neck = RACE_NECK;
  head = RACE_FACE - RACE_NECK;
  neckYaw = 0;
  headYaw = 0;
  headRoll = 0;
  private readonly height: number;
  private readonly poll: number;
  private readonly delay: number;
  private readonly offset: number;

  constructor(seed: number) {
    this.height = (((seed >>> 8) % 113) / 112 - 0.5) * 0.112;
    this.poll = (((seed >>> 16) % 97) / 96 - 0.5) * 0.092;
    this.delay = (((seed >>> 5) % 89) / 88 - 0.5) * 0.42;
    this.offset = (seed % 937) * 0.069;
  }

  pose(phase: number, fraction: number, effort: number, runOut: number, pitch = gallopPitch(phase, fraction)) {
    const p = phase - this.delay;
    const race = MathUtils.smootherstep(fraction, 0.22, 1);
    const extend = effort * race;
    const drive = race * MathUtils.smootherstep(effort, 0.25, 0.96) * (1 - runOut);
    const settle = MathUtils.lerp(0.88, RACE_NECK + this.height, race);
    // In a sprint the poll drops towards the leading forefoot contact.
    // The jaw opens as the neck extends, so the muzzle reaches forwards
    // instead of swinging down with the shoulder. Preserve the rider's
    // stride clock and the independent high and low carriage of each horse.
    // https://media.isbweb.org/images/documents/2025/archive_matterials_challis/jyvaskyla1995/abstracts_part_i.pdf#page=165
    const sweep = p + 0.42 * drive;
    const lift = Math.cos(sweep - 0.91);
    const reach = race * (1 - runOut) * (1 - lift) * 0.5;
    this.neck =
      settle +
      runOut * (0.084 + race * 0.069) -
      extend * 0.044 -
      0.042 * reach +
      fraction * ((0.073 + 0.025 * extend) * lift - 0.021 * Math.cos(sweep * 2 + 0.09)) -
      drive * (0.06 + 0.24 * this.height + 0.009 * lift);
    // The neck absorbs part of the rotation of the trunk. The poll
    // compensates further so the line of sight stays comparatively still.
    this.neck -= (0.79 - 0.32 * race + 0.08 * drive) * pitch;
    const face =
      RACE_FACE +
      this.poll +
      extend * 0.052 -
      0.4 * pitch +
      drive * (0.012 - 0.068 * lift) -
      fraction * (0.031 * Math.cos(p - 0.41) + 0.045 * Math.sin(p - 0.86));
    this.head = face - this.neck;
  }

  // Keep the eyes steadier than the withers, with slight flexion into
  // the bend. Angles are tuned to this rig, not measured racing angles.
  // https://pmc.ncbi.nlm.nih.gov/articles/PMC2768006/
  balance(phase: number, bank: number, roll: number, freedom: number) {
    const stride = phase - this.delay;
    const line = 0.017 * Math.sin(0.113 * stride + this.offset) + 0.008 * Math.sin(0.049 * stride - this.offset);
    // Positive bank leans towards +Z. The horse faces +X, so a turn
    // in that direction has negative yaw. The poll trails the shoulder.
    this.neckYaw = freedom * (line - 0.22 * bank + 0.012 * Math.sin(stride - 0.79));
    const yaw = freedom * (0.47 * line - 0.12 * bank - 0.011 * Math.sin(stride - 1.12));
    const counter = -freedom * (0.27 * bank + 0.61 * roll);
    // The skull is a child of the inclined neck. Transform the two
    // small rotations into that frame before applying the jaw pitch.
    const c = Math.cos(this.neck),
      s = Math.sin(this.neck);
    this.headRoll = c * counter + s * yaw;
    this.headYaw = c * yaw - s * counter;
  }
}

const TAU = 2 * Math.PI;
const { clamp, lerp, smoothstep } = MathUtils;

// Measured walk timing: https://doi.org/10.3390/ani12213053
// Two or three feet carry the load. As both forefeet touch the ground
// the withers dip and the head is high. The pelvis follows the hind pair.
export class HorseWalk {
  readonly stride: number;
  readonly foreBeat: number;
  readonly feet = Array.from({ length: 4 }, () => ({
    reach: 0,
    lift: 0,
    pitch: 0,
    lateral: 0,
    driftX: 0,
    driftZ: 0,
    cycle: 1,
  }));
  readonly ears = [0, 0];
  active = false;
  rise = 0;
  pitch = 0;
  neckPitch = 0;
  neckYaw = 0;
  headPitch = 0;
  headYaw = 0;
  private readonly carriage: number;
  private readonly delay: number;
  private prevX = 0;
  private prevZ = 0;
  private prevYaw = 0;
  private travel = 0;
  private forward = 0;
  private sideways = 0;
  private turn = 0;
  private weight = 1;
  private stopping = 0;

  constructor(seed: number) {
    this.stride = 1.77 + (seed % 17) * 0.009;
    this.foreBeat = 0.242 + (seed % 9) * 0.002;
    this.carriage = (((seed >>> 6) % 17) - 8) / 8;
    this.delay = (seed % 137) * 0.13;
  }

  advance(dt: number, speed: number, position: { x: number; z: number }, yaw: number) {
    const dx = position.x - this.prevX,
      dz = position.z - this.prevZ;
    const distance = Math.hypot(dx, dz);
    // The ring's follow speed is damped. Use actual travel for footfalls,
    // excluding the first frame and cuts to a different part of the ring.
    const follow = this.active && distance <= 4 * dt + 1e-6;
    this.travel = follow ? distance : speed * dt;
    this.forward = follow ? dx * Math.cos(yaw) - dz * Math.sin(yaw) : this.travel;
    this.sideways = follow ? dx * Math.sin(yaw) + dz * Math.cos(yaw) : 0;
    this.turn = follow ? yaw - this.prevYaw : 0;
    if (!follow) for (const foot of this.feet) foot.cycle = 1;
    this.prevX = position.x;
    this.prevZ = position.z;
    this.prevYaw = yaw;
    this.active = true;
    if (!follow || distance > 1e-6) this.stopping = 0;
    else if (speed > 0.85 || this.stopping > 0) this.stopping += dt;
    this.weight = this.stopping ? 1 - smoothstep(this.stopping, 0, 0.49) : smoothstep(speed, 0.05, 0.85);
    return (TAU * this.travel) / this.stride;
  }

  pose(phase: number, time: number) {
    const t = time + this.delay;
    const fore = 2 * (phase - TAU * (this.foreBeat + 0.063));
    const hind = 2 * (phase - TAU * 0.047);
    const withers = -0.023 * Math.cos(fore) * this.weight;
    const pelvis = -0.026 * Math.cos(hind) * this.weight;
    this.rise = lerp(0.015 * Math.sin(time * 2 + phase), 0.004, this.weight) + 0.5 * (withers + pelvis);
    this.pitch = (withers - pelvis) / 1.26;
    // The poll extends ahead of the shoulder on the downbeat. The muzzle
    // follows a fraction later, keeping gentle contact with the lead rope.
    const nod = Math.cos(fore - 0.08) + 0.087 * Math.sin(2 * fore);
    const lift = (0.101 + 0.01 * Math.sin(0.82 * t)) * nod * this.weight;
    const look = 0.018 * Math.sin(0.93 * t) + 0.012 * Math.sin(1.43 * t);
    const neck = 0.869 + 0.027 * this.carriage + 0.018 * Math.sin(0.72 * t) + lift;
    const face =
      -0.79 + 0.026 * this.carriage + 0.034 * Math.cos(fore - 0.58) * this.weight + 0.021 * Math.sin(0.89 * t);
    this.neckPitch = lerp(0.95 + 0.06 * Math.sin(time * 0.9 + phase), neck, this.weight) - this.pitch;
    this.headPitch = lerp(-1.65, face - neck, this.weight);
    this.neckYaw = (look + 0.024 * Math.sin(phase + 0.21)) * this.weight;
    this.headYaw = (look * 0.6 - 0.018 * Math.sin(phase - 0.48)) * this.weight;
    // One ear turns to listen, then returns forward. Its partner has an
    // independent, slower rhythm rather than twitching with each footfall.
    this.ears[0] = smoothstep(Math.cos(t * 1.51 + Math.sin(0.46 * t)), 0.68, 0.985) * this.weight;
    this.ears[1] = smoothstep(Math.cos(t * 1.13 + 2.12 + Math.sin(0.64 * t)), 0.73, 0.99) * this.weight;
  }

  foot(index: number, phase: number, hipX: number, hipZ: number) {
    const foot = this.feet[index],
      front = index >= 2;
    // Left hind, left fore, right hind, right fore. Front feet bear weight
    // for slightly longer. The hind hoof reaches underneath the barrel.
    const cycle = MathUtils.euclideanModulo(phase / TAU - (index % 2) * 0.5 - (front ? this.foreBeat : 0), 1);
    const stance = front ? 0.626 : 0.594;
    const swing = clamp((cycle - stance) / (1 - stance), 0, 1);
    const arc = Math.sin(Math.PI * swing);
    // Let the forefoot clear the print before the hind foot steps into it.
    const progress = smoothstep(swing, 0, 1) + (front ? 0.022 : -0.025) * arc * arc;
    const flat = this.stride * (stance * 0.5 - cycle + progress) + (front ? 0.048 : -0.017);
    if (cycle < foot.cycle) {
      foot.driftX = foot.driftZ = 0;
    } else if (cycle <= stance) {
      // Preserve the planted point on a bend in the new local frame. Bound
      // the correction during the turn out of the narrow entry lane.
      const x = hipX + flat + this.travel + foot.driftX,
        z = hipZ + foot.driftZ;
      const c = Math.cos(this.turn),
        s = Math.sin(this.turn);
      foot.driftX = clamp(x * c - z * s - this.forward - hipX - flat, -0.06, 0.06);
      foot.driftZ = clamp(x * s + z * c - this.sideways - hipZ, -0.085, 0.085);
    }
    foot.cycle = cycle;
    // At the mounting call the ring stops before the last swing is over.
    // Set the free feet down first, then step the supporting pair in.
    const start = cycle >= 0.5 ? 0 : 0.245;
    const weight = this.stopping ? 1 - smoothstep(this.stopping, start, start + 0.245) : this.weight;
    const lastStep = this.stopping ? 0.27 * weight * (1 - weight) : 0;
    // Roll from the heel onto the sole, then off the toe in the last fifth
    // of stance. The ankle moves around the planted point, not vice versa.
    const heel = 0.042 * (1 - smoothstep(cycle, 0, 0.036) + smoothstep(swing, 0.72, 0.94));
    const toe = 0.31 * smoothstep(cycle, stance * 0.8, stance) * (1 - smoothstep(swing, 0.15, 0.78));
    const fold = (front ? 0.61 : 0.47) * smoothstep(swing, 0, 0.29) * (1 - smoothstep(swing, 0.29, 0.81));
    const pitch = (foot.pitch = (heel - toe - fold) * weight);
    const pivot = SOLE_CENTER + (pitch <= 0 ? 0.069 : -0.069);
    const roll = pivot * (1 - Math.cos(pitch)) - SOLE_DEPTH * Math.sin(pitch);
    const reach = flat + foot.driftX * (1 - progress);
    foot.reach = lerp(front ? 0.025 : -0.04, reach, weight) + roll;
    foot.lateral = foot.driftZ * (1 - progress) * weight;
    foot.lift = (front ? 0.127 : 0.108) * arc ** 1.38 * (1 + 0.28 * Math.cos(Math.PI * swing)) * weight + lastStep;
    return foot;
  }
}
