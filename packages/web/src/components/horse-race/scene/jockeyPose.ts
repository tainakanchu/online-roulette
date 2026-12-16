import * as THREE from "three";
import { NECK_ROOT } from "./horseAnatomy";

// Centre of the iron under the ball of the boot, in the horse's body frame.
export const STIRRUP_TREAD = { x: 0.32, y: 1.716, z: 0.328 } as const;
export const SADDLE_SEAT_Y = 1.9;

export interface JockeyPoseInput {
  phase: number;
  speed: number;
  effort: number;
  bodyLift: number;
  bodyPitch: number;
  neckPitch: number;
  raceElapsed?: number;
  /** Keeps the breathing cycle going after the gallop clock stops at the wire. */
  expressionTime?: number;
  runOut?: number;
  /** Positive radians lean into a turn toward the horse's local +Z. */
  turnLean?: number;
}

type Side = -1 | 1;

function joint(owner: THREE.Group, name: string) {
  const bone = new THREE.Bone();
  bone.name = "rider-" + name;
  owner.add(bone);
  return bone;
}

function makeSide(owner: THREE.Group, side: Side) {
  const prefix = side < 0 ? "left-" : "right-";
  const make = (name: string) => joint(owner, prefix + name);
  return {
    side,
    hip: make("hip"),
    knee: make("knee"),
    ankle: make("ankle"),
    tread: make("tread"),
    shoulder: make("shoulder"),
    elbow: make("elbow"),
    grip: make("grip"),
    wrist: new THREE.Vector3(),
  };
}
export type JockeySide = ReturnType<typeof makeSide>;

const xAxis = new THREE.Vector3(1, 0, 0);
const direction = new THREE.Vector3();
const skullBase = new THREE.Vector3(0.073, 0.099, 0);
const { clamp, lerp, smootherstep } = THREE.MathUtils;

/** Solve two fixed lengths after accounting for each segment's travel across the
 * horse. Knees fold forward; elbows fold back. Neither boot nor hand has to slide. */
function hinge(
  start: THREE.Bone,
  hinge: THREE.Bone,
  end: THREE.Vector3,
  upper: number,
  lower: number,
  hingeZ: number,
  fold: 1 | -1,
  hand?: JockeySide,
  guard = 0,
  reserve = 0,
  softReach = 0
) {
  const a = start.position;
  let dx = end.x - a.x,
    dy = end.y - a.y,
    d = Math.max(1e-6, Math.hypot(dx, dy));
  const upperSq = upper * upper - (hingeZ - a.z) ** 2;
  const lowerSq = lower * lower - (end.z - hingeZ) ** 2;
  if (hand) {
    const grip = hand.grip.position;
    // Keep the sleeve forward of the high knee. Reserve just the forearm's
    // projected length. Soften the change of direction on both ends
    // of the stroke, particularly when coming back from a long reach.
    const clearance = hand.knee.position.x + 0.137 + Math.sqrt(lowerSq) - end.x;
    const follow = 0.5 * (clearance + Math.hypot(clearance, 0.018 + 0.3 * softReach)) * guard;
    end.x += follow;
    grip.x += follow;
    dx += follow;
    d = Math.hypot(dx, dy);
    // Slow the reach before full extension so the elbows don't snap
    // straight as the hands go forward or the shoulders rise.
    const limit = Math.sqrt(upperSq) + Math.sqrt(lowerSq) - 0.012 - reserve;
    const edge = limit - softReach;
    if (d > edge) {
      const span = softReach ? edge + softReach * Math.tanh((d - edge) / softReach) : limit;
      const shift = span / d - 1;
      end.x += dx * shift;
      end.y += dy * shift;
      grip.x += dx * shift;
      grip.y += dy * shift;
      dx = end.x - a.x;
      dy = end.y - a.y;
      d = span;
    }
  }
  const along = (upperSq - lowerSq + d * d) / (2 * d);
  const across = fold * Math.sqrt(Math.max(0, upperSq - along * along));
  hinge.position.set(a.x + (along * dx - across * dy) / d, a.y + (along * dy + across * dx) / d, hingeZ);
  start.quaternion.setFromUnitVectors(xAxis, direction.subVectors(hinge.position, a).normalize());
  hinge.quaternion.setFromUnitVectors(xAxis, direction.subVectors(end, hinge.position).normalize());
}

/** The saddle, bit and iron are measured in the same pitched horse-body frame.
 * Directly evaluating the gait phase also reconstructs the pose on a replay cut. */
export class JockeyArticulation {
  readonly hips: THREE.Bone;
  readonly chest: THREE.Bone;
  readonly nape: THREE.Bone;
  readonly head: THREE.Bone;
  readonly sides: readonly [JockeySide, JockeySide];
  readonly hands: readonly [THREE.Vector3, THREE.Vector3];
  readonly crest = new THREE.Vector3();
  readonly bones: THREE.Bone[];
  private readonly balance: number;
  private readonly beat: number;
  private readonly leadingSide: number;
  private readonly chin: number;
  private readonly recovery: number;
  private readonly glanceSide: number;
  private readonly tuckDepth: number;
  private readonly tuckAt: number;
  private readonly lookUpAt: number;
  private readonly armStyle: number;
  private readonly hold: number;

  constructor(owner: THREE.Group, seed: number) {
    this.hips = joint(owner, "hips");
    this.chest = joint(owner, "chest");
    this.nape = joint(owner, "nape");
    this.head = joint(owner, "head");
    this.sides = [makeSide(owner, -1), makeSide(owner, 1)];
    this.hands = [this.sides[0].grip.position, this.sides[1].grip.position];
    this.bones = [this.hips, this.chest, ...this.sides.flatMap(s => [s.hip, s.knee, s.ankle, s.shoulder, s.elbow])];
    this.balance = ((seed >>> 6) % 109) / 108 - 0.5;
    this.beat = ((seed >>> 2) % 71) / 70 - 0.5;
    this.leadingSide = (seed >>> 11) & 1 ? -1 : 1;
    this.chin = ((seed >>> 17) % 47) / 46 - 0.5;
    this.recovery = ((seed >>> 19) % 97) / 96;
    this.glanceSide = (seed >>> 9) & 1 ? -1 : 1;
    this.armStyle = (Math.imul(seed, 0x85ebca6b) >>> 0) / 0x80000000 - 1;
    this.hold = ((seed >>> 4) % 127) / 126;
    this.tuckDepth = smootherstep(0.15 + this.recovery * 0.5 - this.chin * 0.65 + this.beat * 0.46, 0.1, 0.93);
    this.tuckAt = 0.015 + 0.17 * this.hold;
    this.lookUpAt = 0.41 + 0.29 * this.beat + 0.08 * this.recovery;
    this.pose({ phase: 0, speed: 0, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.95 });
  }

  pose({
    phase,
    speed,
    effort,
    bodyLift,
    bodyPitch,
    neckPitch,
    raceElapsed,
    runOut = 0,
    turnLean = 0,
  }: JockeyPoseInput) {
    const p = phase + this.beat * 0.32;
    const gallop = smootherstep(speed, 2.8, 10.8);
    const racing = raceElapsed === undefined ? gallop : 1;
    // After crossing, some riders check the hold at the crest before
    // looking across. Others keep their eyes ahead. All cues use this
    // horse's distance past the wire so seeking does not repeat a nod.
    const tuck =
      gallop *
      smootherstep(runOut, 0.5 * this.tuckAt, this.tuckAt + 0.21) *
      (1 - smootherstep(runOut, this.lookUpAt, this.lookUpAt + 0.28));
    // Leave the shoulder forward for another stride as the irons take
    // the weight. Opening the hip angle remains monotone in distance.
    const rise = runOut * (1 - 0.94 * this.tuckDepth * (1 - runOut));
    const ease = rise * (1 + (this.recovery - 0.5) * 1.6 * (1 - rise));
    // Opening the hip angle is not sitting down. While the horse is still
    // galloping, load the irons first and bring the pelvis forward as the
    // shoulders come back. Only settle into the saddle at lower speeds.
    const stand = gallop * ease;
    const ride = racing * (1 - (0.47 + 0.46 * this.recovery) * ease);
    const drive = clamp(effort, 0, 1) * ride;
    const t = raceElapsed ?? Infinity;
    // Brace above the irons in the stalls. The rider starts folding only
    // when the hind feet push, before the neck reaches out of the doors.
    const ready = 1 - smootherstep(t, 0.045, 0.34);
    // Recover over the irons on the first landing. The forehand rises
    // twice before settling into the lower travelling position.
    const recover = smootherstep(t, 0.39, 0.68) * (1 - smootherstep(t, 1.02, 1.92));
    const gather = Math.exp(-(((t - 0.14) / 0.15) ** 2));
    const breakaway = Math.exp(-(((t - 0.39) / 0.2) ** 2));
    const firstLanding = Math.exp(-(((t - 0.65) / 0.15) ** 2));
    const cycle = gallop * (raceElapsed === undefined ? 1 : smootherstep(t, 0.56, 1.05));
    const lean = clamp(turnLean, -0.16, 0.16);
    const reach = cycle * Math.sin(p + 0.55);
    // In the drive the rider folds as the neck reaches forward, then
    // recovers with it. Use the horse's actual crest angle so neither the
    // chin nor the hands pump upwards when the poll is at its lowest.
    const press = cycle * smootherstep(drive, 0.21 + 0.09 * this.hold, 0.77 + 0.23 * this.hold);
    // Follow the nod around the lower carriage of a horse under drive.
    // Its sustained reach should not pin the rider's chin to the hands.
    const nod = clamp((neckPitch - 0.55 + 0.06 * press) * 6.0, -1, 1);
    // A rider takes a fresh hold after a few strides. Ease the elbows
    // back for this beat, then let the hands travel again. Use unwrapped
    // stride phase so seeking to a replay needs no animation state.
    const gatherReins = smootherstep(Math.sin(p * (0.19 + 0.13 * this.hold) + 2 * Math.PI * this.chin), 0.15, 1);
    const stroke = p - 0.52 + cycle * ((0.41 + 1.22 * press) * (0.5 - this.hold) - 0.48 * press * gatherReins);
    const extension = Math.sin(stroke);
    const take = (1 - extension) * 0.5;
    const style = this.armStyle;
    // Some riders stand higher in the irons while others fold low and
    // reach further. Vary the push over several strides, independently
    // of the instant at which this horse happens to reach the line.
    const surge = Math.sin(p * 0.4 + 29 * this.balance);
    const push = press * (0.5 - this.hold + 0.46 * surge);
    const reserve = press * (0.082 - 0.021 * style + 0.041 * gatherReins);
    const guard = smootherstep(ride, 0.76, 0.99) * cycle;
    // A rider sends one fist forward a little ahead of the other. On a
    // bend the rider shortens the inside rein as the horse turns. The
    // shoulders, not the whole pelvis, follow that asymmetric contact.
    const impulse = Math.sin(stroke + this.beat * 0.35);
    const weight = ride * this.leadingSide * cycle * (0.14 + 0.68 * drive);
    const lead = ride * (this.leadingSide * cycle * 0.12 - 2.35 * lean) + weight * impulse;
    // As the rider drives, the shoulder comes through before the fist.
    // Let a fresh hold interrupt this movement: the elbow folds instead
    // of rocking the whole chest with undiminished force on every stride.
    const fullGallop = cycle * smootherstep(speed, 11, 15);
    const driving = fullGallop * smootherstep(drive, 0.25, 0.69);
    const release = (1 - gatherReins) * (0.78 + 0.22 * surge);
    const shoulderBeat = Math.sin(stroke + 0.72 + 0.3 * this.hold + 0.16 * style);
    const shoulderLead = lead + weight * driving * ((0.58 + 0.62 * release) * shoulderBeat - impulse);
    // Faster on the send, slower to take the contact back. Keep the
    // stroke locked to the horse even after a cut into the replay.
    const handBeat = stroke + driving * release * 0.24 * extension;
    const scanAt = this.lookUpAt + 0.12 * this.tuckDepth;
    const glance =
      smootherstep(runOut, scanAt, scanAt + 0.22) *
      (1 - smootherstep(runOut, 0.76 + 0.19 * this.hold, 1.0 + 0.12 * this.tuckDepth));
    const check =
      cycle *
      (ease * 0.087 * Math.sin(0.17 * p + this.beat * 5.0) + glance * this.glanceSide * (0.17 + this.recovery * 0.32));
    // A rider adjusts their hold over several strides. The shoulders
    // turn only part of the way with a glance during the run-out.
    const breath = cycle * Math.sin(0.16 * p + this.beat * 6.1);
    const adjust = ride * (1 - press) * (0.026 * breath + 0.044 * this.beat);
    const hip = this.hips.position;
    // The stirrups rise with the saddle. The knees and ankles shorten on the
    // upstroke, leaving the rider's mass comparatively quiet above the irons.
    // After the break, counter the rotation about the seat with the
    // length of the folded thigh. Sliding by the full leg length pushes
    // the knee behind the ankle as the horse loads the leading forefoot.
    const shift = bodyPitch * (0.78 - 0.39 * cycle);
    hip.set(
      -0.018 -
        0.048 * racing +
        stand * (0.105 + 0.038 * this.recovery) +
        this.balance * 0.029 -
        0.045 * gather +
        0.074 * breakaway +
        shift +
        0.017 * reach +
        press * (0.022 + 0.019 * extension - 0.016 * gatherReins),
      SADDLE_SEAT_Y +
        0.178 +
        0.152 * racing +
        0.064 * stand -
        0.68 * bodyLift -
        0.04 * gather -
        0.017 * drive +
        0.012 * cycle * Math.sin(2 * p + 0.9) -
        0.028 * push,
      lean * 0.2 + 0.008 * cycle * Math.sin(p + 0.72)
    );
    this.hips.rotation.set(lean * 0.43, 0, 0.025 * reach - 0.039 * drive);
    this.chest.position.copy(hip);
    // Elevation above the horizontal; a drive opens and closes the hip angle,
    // not the angle of the whole rider about the saddle.
    const tilt =
      lerp(0.99, 0.162, ride) -
      0.3 * stand +
      this.balance * (0.055 + 0.095 * ride) +
      ready * (0.37 + 0.14 * this.beat) +
      recover * (0.155 + 0.085 * this.beat) -
      0.078 * drive -
      0.108 * breakaway +
      0.043 * firstLanding -
      (0.76 - 0.27 * stand) * bodyPitch +
      cycle * (0.032 + 0.078 * drive) * Math.sin(p - 1.12) * (1 - press) +
      0.058 * style * cycle * ride -
      0.062 * push +
      press * (-0.171 + 0.097 * nod + 0.039 * Math.cos(p - 1.0) + (0.082 * gatherReins - 0.035 * extension) * take) +
      adjust;
    // As the reins come back the elbows absorb the stroke. Ease into the
    // limits of the racing crouch instead of snapping the torso upright.
    // Start taking the contact back at the shoulder just before the hand.
    // A rider with a short hold absorbs the return at the elbow; a longer
    // stroke opens the hip angle a little more. Keep the lowest tuck and
    // the upper limit of the crouch as the ends of the available travel.
    const contact = fullGallop * ride * (0.25 + 0.75 * smootherstep(drive, 0.2, 0.55));
    const catchRein = contact * (0.5 - 0.5 * Math.sin(stroke + 0.66 + 0.4 * style - 0.33 * this.beat));
    const lift = catchRein * (0.043 + 0.098 * this.hold + 0.09 * gatherReins);
    const pitch = tilt + lift - 0.063 * (contact - catchRein);
    const back = lerp(pitch, -0.096 + 0.176 * Math.tanh((pitch + 0.096) / 0.176), press);
    // Rotate about the rider's spine before folding it forward. A yaw in the
    // horse's frame would swing both shoulders past the grip on the inside.
    const twist = this.leadingSide * catchRein * (0.037 + 0.064 * this.hold) * (1 + driving * (0.55 * release - 0.36));
    this.chest.rotation.set(
      lean * 0.94,
      (0.059 + 0.039 * press) * shoulderLead - twist + 0.24 * check,
      back - Math.PI / 2,
      "XZY"
    );
    // The neck reaches out of the collar, while the skull pivots at its base to
    // keep the eyes on the course even as the shoulders fold towards the mane.
    this.nape.position.set(0.015, 0.567, 0).applyQuaternion(this.chest.quaternion).add(hip);
    // When the collar drops close to the withers, extend the neck to
    // see over the fists without unfolding the rest of the back.
    const liftNape = 0.13 * driving * smootherstep(2.235 - this.nape.position.y, 0, 0.114);
    // Share the dip between the collar and the base of the skull.
    // Delay it until the rider takes up the reins. The height of the
    // collar changes twice per stride and would make the chin chatter.
    const lower = tuck * (0.07 + 0.65 * this.tuckDepth) * (1 - 0.85 * press);
    this.nape.rotation.set(
      lean * 0.48,
      0,
      -0.04 - 0.48 * ride - 0.085 * drive - 0.76 * bodyPitch - 0.238 * press + 0.18 * ready + liftNape - 0.42 * lower
    );
    // Keep the eyes ahead as one shoulder comes up. Each rider raises
    // their chin by a different amount when taking the next hold.
    const sight = catchRein * (0.056 + 0.127 * this.chin) + driving * take * (0.016 + 0.05 * release);
    this.head.rotation.set(
      lean * 0.28 - 0.02 * lead + 0.27 * twist,
      -lean * 0.34 + check + 0.045 * breath,
      -0.045 -
        0.095 * ride -
        0.82 * bodyPitch +
        this.chin * (0.16 * ride - 0.055 * press + 0.29 * ease) +
        cycle * (0.018 + 0.014 * drive) * Math.sin(p - 1.8) -
        press * (0.044 - 0.014 * nod) +
        sight +
        0.22 * liftNape -
        lower
    );
    this.placeHead();

    // At the top of the horse's stride the rider folds against the wider
    // section of the shoulder. Only the ball of each foot is fixed in its iron.
    const compression = smootherstep(2.25 - hip.y, 0, 0.13);
    const kneeWidth = lerp(0.275, 0.181 + 0.04 * smootherstep(2.3 - hip.y, 0, 0.14) + 0.027 * stand, racing);
    // As the torso rises, the elbows clear the high knees and the rider
    // gathers the reins. Both movements settle again in the upright seat.
    const rising = 4 * ride * (1 - ride);
    const elbowWidth =
      lerp(0.18, 0.216 + 0.068 * compression, ride) +
      0.115 * rising +
      0.022 * style * cycle * ride +
      press * (0.011 + 0.047 * take) -
      0.014 * push;
    const neckCos = Math.cos(neckPitch),
      neckSin = Math.sin(neckPitch);
    // Centre of the tapered neck volume that blocks the sky beneath
    // the cuffs. Follow the same pitch as the contact with the mane.
    this.crest.set(NECK_ROOT[0] + 0.47 * neckCos - 0.06 * neckSin, NECK_ROOT[1] + 0.47 * neckSin + 0.06 * neckCos, 0);
    // Rest the underside of the curled fingers on the withers. The
    // grip centre is one finger joint above that contact, even when the
    // horse drops its head. Forward of it the grip follows the crest.
    const crestX = NECK_ROOT[0] + 0.396 * neckCos - 0.284 * neckSin;
    const crestY = NECK_ROOT[1] + 0.396 * neckSin + 0.298 * neckCos;
    // Ease the fists down to the base of the mane as the rider checks
    // the hold. Ride the crest a little longer with the leading hand.
    // Solve both arm lengths again from these targets before attaching
    // the reins, even when the horse lifts its head underneath them.
    const brace = tuck * this.tuckDepth * (1 - press);
    for (const limb of this.sides) {
      const s = limb.side;
      limb.hip.position
        .set(0, 0, s * 0.115)
        .applyQuaternion(this.hips.quaternion)
        .add(hip);
      const footPitch = 0.09 + 0.2 * racing + 0.055 * cycle * Math.sin(p - 0.85) + 0.055 * breakaway;
      limb.tread.position.set(STIRRUP_TREAD.x, STIRRUP_TREAD.y, s * STIRRUP_TREAD.z);
      limb.tread.rotation.set(0, s * 0.035 * racing, footPitch, "YXZ");
      limb.ankle.position.set(-0.128, 0.072, 0).applyQuaternion(limb.tread.quaternion).add(limb.tread.position);
      limb.ankle.quaternion.copy(limb.tread.quaternion);
      hinge(limb.hip, limb.knee, limb.ankle.position, 0.421, 0.368, s * kneeWidth + lean * 0.055, 1);

      // The shoulder blades slide around the rib cage. Move the arm's
      // socket in chest space, keeping the belt and neck planted.
      const glide = driving * (0.013 * release * shoulderBeat + s * 0.009 * shoulderLead);
      limb.shoulder.position
        .set(0.006, 0.474 + glide, s * 0.146)
        .applyQuaternion(this.chest.quaternion)
        .add(hip);
      // Low hands follow the base of the rocking neck. The rider's forearm
      // opens on the drive, then takes the contact back through a bent elbow.
      // Short strokes stay close to the withers. A longer release follows
      // the crest, with the outside elbow lifting as the hand comes back.
      const send =
        0.49 +
        0.26 * breakaway -
        0.08 * press +
        cycle * 0.125 * style -
        press * (0.175 * gatherReins + 0.095 * this.hold * take) +
        cycle * (0.18 + 0.23 * drive - 0.12 * press) * Math.sin(handBeat + s * this.beat * 0.18) +
        driving * (0.15 * release * (1 - take) + 0.055 * gatherReins * take) +
        s * 0.076 * lead +
        0.74 * adjust +
        0.1 * push;
      const draw = press * take * (0.022 + 0.035 * this.hold + 0.02 * gatherReins);
      // On the run-out the rider can brace against the withers. Take the
      // reins back to the lap only when settling down into a walk.
      limb.grip.position.set(
        lerp(0.51 + 0.169 * stand, lerp(0.7 + 0.016 * this.balance, crestX, send), ride) - 0.035 * press,
        lerp(2.205 - 0.174 * stand, lerp(1.995, crestY, send), ride) +
          0.08 * rising * (1 - stand) -
          s * 0.008 * lead +
          0.066 * ready +
          draw,
        s * lerp(0.18 - 0.049 * stand, 0.123, ride) + 0.06 * lean
      );
      if (brace > 0) {
        const hold = brace * (0.74 + 0.13 * this.leadingSide * s);
        const hand = limb.grip.position;
        hand.x = lerp(hand.x, NECK_ROOT[0] + 0.304 * neckCos - 0.348 * neckSin, hold);
        hand.y = lerp(hand.y, NECK_ROOT[1] + 0.304 * neckSin + 0.348 * neckCos, hold);
      }
      limb.grip.rotation.set(0.1 * lead, s * 0.1, -0.11 + 0.11 * reach - 0.06 * drive + 2.4 * draw);
      limb.wrist
        .set(-0.064, 0.012, s * 0.004)
        .applyQuaternion(limb.grip.quaternion)
        .add(limb.grip.position);
      // During the rise the elbow passes over the kneecap. Let it
      // clear on the outside before drawing the hands back to the body.
      const width = s * limb.knee.position.z + 0.119;
      const open = smootherstep(ride, 0, 0.105) * (1 - smootherstep(ride, 0.73, 0.99));
      const room = Math.min(width, s * limb.wrist.z + 0.23, s * limb.shoulder.position.z + 0.24);
      const elbow = elbowWidth + lean * 0.16 * s;
      const clearance = smootherstep(limb.shoulder.position.y - limb.knee.position.y, 0.325, 0.45);
      const spread = lerp(elbow, Math.max(elbow, room), open);
      hinge(
        limb.shoulder,
        limb.elbow,
        limb.wrist,
        0.274,
        0.253,
        s * lerp(spread, 0.208, stand * clearance),
        -1,
        limb,
        guard,
        reserve,
        0.13 * stand + 0.072 * driving
      );
    }
  }

  /** After the post: turn the trunk and head on top of the riding pose. Radians, in the chest's own Euler axes. */
  bendTorso(roll: number, yaw: number, pitch: number) {
    chestDelta.copy(this.chest.quaternion).invert();
    this.chest.rotation.x += roll;
    this.chest.rotation.y += yaw;
    this.chest.rotation.z += pitch;
    this.nape.position.set(0.015, 0.567, 0).applyQuaternion(this.chest.quaternion).add(this.hips.position);
    this.placeHead();
    chestDelta.premultiply(this.chest.quaternion);
    for (const limb of this.sides) {
      // Retain the shoulder glide and the hand already holding the reins.
      limb.shoulder.position.sub(this.hips.position).applyQuaternion(chestDelta).add(this.hips.position);
      this.reach(limb.side, limb.grip.position, 0);
    }
  }

  turnHead(yaw: number, nod: number) {
    this.head.rotation.y += yaw;
    this.head.rotation.z += nod;
    this.placeHead();
  }

  private placeHead() {
    this.head.position
      .copy(skullBase)
      .applyQuaternion(this.nape.quaternion)
      .add(this.nape.position)
      .sub(direction.copy(skullBase).applyQuaternion(this.head.quaternion));
  }

  /** Move one hand towards a point in the rider's own frame (horse body), keeping both arm lengths. */
  reach(side: Side, target: THREE.Vector3, amount: number, elbowLift = 0) {
    const limb = this.sides[side < 0 ? 0 : 1];
    const upper = 0.274,
      lower = 0.253,
      s = limb.side;
    const a = limb.shoulder.position;
    limb.grip.position.lerp(target, amount);
    limb.wrist
      .set(-0.064, 0.012, s * 0.004)
      .applyQuaternion(limb.grip.quaternion)
      .add(limb.grip.position);
    const axis = reachAxis.subVectors(limb.wrist, a);
    const length = axis.length();
    const d = clamp(length, upper - lower + 0.001, upper + lower - 0.001);
    if (length > 1e-6) axis.divideScalar(length);
    else axis.set(0, -1, 0);
    if (length !== d) {
      // Keep the wrist inside the reach of two fixed-length segments.
      limb.grip.position.addScaledVector(axis, d - length);
      limb.wrist.copy(a).addScaledVector(axis, d);
    }
    // The elbow drops below and outside the line from shoulder to hand.
    // Start with the elbow from the riding pose, so a small gesture
    // does not snap the elbow to the other side of the shoulder.
    reachPole.subVectors(limb.elbow.position, a).normalize();
    reachPole.lerp(direction.set(-0.32, -0.65 + elbowLift, s * 0.74), amount);
    reachPole.addScaledVector(axis, -reachPole.dot(axis));
    if (reachPole.lengthSq() < 1e-10) {
      reachPole.set(0, Math.abs(axis.y) < 0.9 ? -1 : 0, Math.abs(axis.y) < 0.9 ? 0 : s);
      reachPole.addScaledVector(axis, -reachPole.dot(axis));
    }
    reachPole.normalize();
    const along = (upper * upper - lower * lower + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, upper * upper - along * along));
    limb.elbow.position.copy(a).addScaledVector(axis, along).addScaledVector(reachPole, out);
    limb.shoulder.quaternion.setFromUnitVectors(xAxis, direction.subVectors(limb.elbow.position, a).normalize());
    limb.elbow.quaternion.setFromUnitVectors(xAxis, direction.subVectors(limb.wrist, limb.elbow.position).normalize());
  }
}

const reachAxis = new THREE.Vector3();
const reachPole = new THREE.Vector3();
const chestDelta = new THREE.Quaternion();
