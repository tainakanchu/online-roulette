import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { NECK_ROOT, NECK_SECTIONS } from "../horseAnatomy";
import { GallopCarriage, gallopElevation, gallopPitch } from "../horseGait";
import { JockeyArticulation, SADDLE_SEAT_Y, STIRRUP_TREAD, type JockeyPoseInput } from "../jockeyPose";

const span = (values: number[]) => Math.max(...values) - Math.min(...values);
const v = new THREE.Vector3();

describe("騎手の支持とバランス", () => {
  it("ゲートで鐙に立ち、蹴り出しに合わせて馬の首に伏せる", () => {
    for (const seed of [0, 47, 0x7fffffff]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const height = (raceElapsed: number) => {
        rider.pose({ phase: 0, speed: 0, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.94, raceElapsed });
        expect(rider.hips.position.y - SADDLE_SEAT_Y).toBeGreaterThan(0.25);
        for (const side of rider.sides) {
          expect(side.tread.position.y).toBe(STIRRUP_TREAD.y);
          expect(side.elbow.position.distanceTo(side.wrist)).toBeCloseTo(0.253, 4);
        }
        return rider.head.position.y;
      };
      const waiting = height(-1),
        opening = height(0);
      expect(Math.abs(opening - waiting)).toBeLessThan(0.02);
      let last = opening;
      for (let frame = 1; frame <= 24; frame++) {
        const next = height(frame / 60);
        expect(Math.abs(next - last)).toBeLessThan(0.03);
        last = next;
      }
      expect(waiting - last).toBeGreaterThan(0.2);
    }
  });

  it("巡航では鐙から足を離さず、膝と股関節で鞍の上下動を吸収する", () => {
    const horse = new THREE.Group();
    const rider = new JockeyArticulation(horse, 47);
    const seat: number[] = [],
      hip: number[] = [],
      head: number[] = [],
      kneeAngle: number[] = [];
    for (let frame = 0; frame < 60; frame++) {
      const phase = (frame / 60) * Math.PI * 2;
      horse.position.y = gallopElevation(phase, 1);
      horse.rotation.z = gallopPitch(phase, 1);
      rider.pose({
        phase,
        speed: 17,
        effort: 0.2,
        bodyLift: horse.position.y,
        bodyPitch: horse.rotation.z,
        neckPitch: 0.74 + 0.12 * Math.sin(phase + 1.8),
        raceElapsed: 10,
      });
      horse.updateMatrixWorld(true);
      seat.push(horse.localToWorld(v.set(-0.1, SADDLE_SEAT_Y, 0)).y);
      hip.push(rider.hips.getWorldPosition(v).y);
      head.push(rider.head.getWorldPosition(v).y);
      expect(rider.hips.position.y - SADDLE_SEAT_Y).toBeGreaterThan(0.16);
      for (const side of rider.sides) {
        expect(side.tread.position.toArray()).toEqual([STIRRUP_TREAD.x, STIRRUP_TREAD.y, side.side * STIRRUP_TREAD.z]);
        expect(side.hip.position.distanceTo(side.knee.position)).toBeCloseTo(0.421, 4);
        expect(side.knee.position.distanceTo(side.ankle.position)).toBeCloseTo(0.368, 4);
        expect(side.knee.position.x).toBeGreaterThan(side.ankle.position.x);
      }
      const left = rider.sides[0];
      kneeAngle.push(
        v.subVectors(left.hip.position, left.knee.position).angleTo(left.ankle.position.clone().sub(left.knee.position))
      );
    }
    expect(span(kneeAngle)).toBeGreaterThan(THREE.MathUtils.degToRad(7));
    expect(span(hip)).toBeLessThan(0.7 * span(seat));
    expect(span(head)).toBeLessThan(0.9 * span(seat));
  });

  it("コーナーの内側に体重を移し、両足の支点と肘から手までのつながりを保つ", () => {
    const rider = new JockeyArticulation(new THREE.Group(), 47);
    const input: JockeyPoseInput = {
      phase: 2.4,
      speed: 16,
      effort: 0.6,
      bodyLift: 0.025,
      bodyPitch: 0.04,
      neckPitch: 0.78,
      raceElapsed: 20,
    };
    const positions = [-0.14, 0, 0.14].map(turnLean => {
      rider.pose({ ...input, turnLean });
      for (const side of rider.sides) {
        expect(side.elbow.position.distanceTo(side.shoulder.position)).toBeCloseTo(0.274, 4);
        expect(side.elbow.position.distanceTo(side.wrist)).toBeCloseTo(0.253, 4);
        expect(side.elbow.position.x).toBeLessThan(side.grip.position.x);
        expect(side.tread.position.z).toBe(side.side * STIRRUP_TREAD.z);
      }
      return rider.hips.position.z;
    });
    expect(positions[0]).toBeLessThan(positions[1]);
    expect(positions[2]).toBeGreaterThan(positions[1]);
  });

  it("疾走中は上体を低く保ち、両手を肘の内側に収める", () => {
    const zAxis = new THREE.Vector3(0, 0, 1);
    for (const seed of [47, 1442, 3303216448]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      for (const effort of [0.2, 1]) {
        const angles: number[] = [];
        for (let step = 0; step < 32; step++) {
          const phase = (step * Math.PI) / 16;
          const pitch = gallopPitch(phase, 1);
          rider.pose({
            phase,
            speed: 17,
            effort,
            bodyLift: gallopElevation(phase, 1),
            bodyPitch: pitch,
            neckPitch: 0.74 + 0.12 * Math.sin(phase + 1.8),
            raceElapsed: 18,
          });
          const back = v.set(0, 1, 0).applyQuaternion(rider.chest.quaternion).applyAxisAngle(zAxis, pitch);
          angles.push(Math.atan2(back.y, back.x));
          const gaze = v.set(1, 0, 0).applyQuaternion(rider.head.quaternion).applyAxisAngle(zAxis, pitch);
          expect(gaze.x).toBeGreaterThan(0.96);
          for (const leg of rider.sides) {
            expect(Math.abs(leg.grip.position.z)).toBeLessThan(Math.abs(leg.shoulder.position.z));
            expect(Math.abs(leg.shoulder.position.z)).toBeLessThan(Math.abs(leg.elbow.position.z));
          }
        }
        const meanAngle = angles.reduce((sum, angle) => sum + angle, 0) / angles.length;
        expect(meanAngle).toBeLessThan(THREE.MathUtils.degToRad(14));
      }
    }
  });

  it("発馬・巡航・追い込みで膝を馬体に沿わせ、踵を鐙より低く保つ", () => {
    const rider = new JockeyArticulation(new THREE.Group(), 1442);
    for (const [elapsed, fraction, effort] of [
      [0.39, 0.4, 1],
      [12, 1, 0.2],
      [58, 1, 1],
    ]) {
      for (const turnLean of [-0.15, 0, 0.15]) {
        for (let i = 0; i < 32; i++) {
          const phase = (i * Math.PI) / 16;
          rider.pose({
            phase,
            speed: 17 * fraction,
            effort,
            turnLean,
            raceElapsed: elapsed,
            bodyLift: gallopElevation(phase, fraction),
            bodyPitch: gallopPitch(phase, fraction),
            neckPitch: 0.74 + 0.12 * Math.sin(phase + 1.8),
          });
          const [left, right] = rider.sides;
          expect(right.tread.position.z - left.tread.position.z).toBeLessThan(0.7);
          expect(right.knee.position.z - left.knee.position.z).toBeLessThan(0.46);
          for (const leg of rider.sides) {
            const k = leg.knee.position,
              a = leg.ankle.position;
            const spread = leg.side * (a.z - k.z);
            expect(spread).toBeGreaterThan(0);
            expect(Math.atan2(spread, k.y - a.y)).toBeLessThan(THREE.MathUtils.degToRad(30));
            expect(k.distanceTo(leg.elbow.position)).toBeGreaterThan(0.115);
            // The ball of the boot is at the origin of the tread joint.
            const heel = v.set(-0.173, 0.002, 0).applyQuaternion(leg.tread.quaternion);
            expect(heel.y).toBeLessThan(-0.03);
          }
        }
      }
    }
  });

  it("追い出しでは肩と拳を交互に送り、背中をひねっても両拳は肩幅の内側を保つ", () => {
    for (const seed of [47, 1442, 3303216448]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const roll: number[] = [],
        send: number[] = [];
      const carriage = new GallopCarriage(seed);
      for (let frame = 0; frame < 48; frame++) {
        const phase = (frame * Math.PI) / 24;
        carriage.pose(phase, 1, 1, 0);
        rider.pose({
          phase,
          speed: 17,
          effort: 1,
          bodyLift: gallopElevation(phase, 1),
          bodyPitch: gallopPitch(phase, 1),
          neckPitch: carriage.neck,
          raceElapsed: 60,
        });
        const [l, r] = rider.sides;
        roll.push(l.shoulder.position.y - r.shoulder.position.y);
        send.push(l.grip.position.x - r.grip.position.x);
        expect(l.grip.position.z).toBeGreaterThan(l.shoulder.position.z);
        expect(r.grip.position.z).toBeLessThan(r.shoulder.position.z);
        for (const side of rider.sides) {
          expect(side.elbow.position.distanceTo(side.wrist)).toBeCloseTo(0.253, 4);
          expect(side.tread.position.z).toBe(side.side * STIRRUP_TREAD.z);
        }
      }
      expect(span(roll)).toBeGreaterThan(0.015);
      expect(Math.min(...send)).toBeLessThan(-0.003);
      expect(Math.max(...send)).toBeGreaterThan(0.003);
      expect(span(send)).toBeLessThan(0.09);
    }
  });

  it("追い出しでは肩が先に入り、手綱を取り直す歩では肩の揺れも小さくなる", () => {
    for (const seed of [4077630024, 3303216448]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      const roll: number[] = [],
        send: number[] = [];
      const steps = 32;
      let leading = 0;
      for (let stride = 0; stride < 12; stride++) {
        const shoulders: number[] = [],
          glide: number[] = [],
          hands: number[] = [];
        for (let frame = 0; frame < steps; frame++) {
          const phase = 2 * Math.PI * (stride + frame / steps);
          carriage.pose(phase, 1, 1, 0);
          rider.pose({
            phase,
            speed: 17,
            effort: 1,
            raceElapsed: 60,
            neckPitch: carriage.neck,
            bodyLift: gallopElevation(phase, 1),
            bodyPitch: gallopPitch(phase, 1),
          });
          const [l, r] = rider.sides;
          shoulders.push(l.shoulder.position.y - r.shoulder.position.y);
          // Measure both shoulders from the belt so that pitching the
          // back with the horse cannot count as reaching with the arms.
          glide.push(
            v.addVectors(l.shoulder.position, r.shoulder.position).multiplyScalar(0.5).distanceTo(rider.chest.position)
          );
          hands.push((l.grip.position.x + r.grip.position.x) * 0.5);
        }
        roll.push(span(shoulders));
        send.push(Math.max(...hands));
        const delay = (hands.indexOf(Math.max(...hands)) - glide.indexOf(Math.max(...glide)) + steps) % steps;
        if (span(glide) > 0.012 && delay > 0 && delay <= steps / 4) leading++;
      }
      expect(leading).toBeGreaterThanOrEqual(5);
      expect(span(roll)).toBeGreaterThan(0.018);
      expect(send[roll.indexOf(Math.max(...roll))] - send[roll.indexOf(Math.min(...roll))]).toBeGreaterThan(0.025);
    }
  });

  it("同じ強さで追っても、手綱を引き戻すときの左右の肩の高低差と顎の動きが騎手ごとに異なる", () => {
    const riders = [2475652791, 4077630024, 2799717662].map(seed => {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      const gaze: number[] = [];
      let shoulderDrop = 0;
      for (let i = 0; i < 48; i++) {
        const phase = (Math.PI * i) / 24,
          pitch = gallopPitch(phase, 1);
        carriage.pose(phase, 1, 1, 0);
        rider.pose({
          phase,
          speed: 17,
          effort: 1,
          raceElapsed: 60,
          neckPitch: carriage.neck,
          bodyLift: gallopElevation(phase, 1),
          bodyPitch: pitch,
        });
        const [l, r] = rider.sides;
        if ((l.grip.position.x + r.grip.position.x) * 0.5 < 0.78) {
          shoulderDrop = Math.max(shoulderDrop, Math.abs(l.shoulder.position.y - r.shoulder.position.y));
        }
        gaze.push(rider.head.rotation.z + pitch);
      }
      return { shoulderDrop, chinMotion: span(gaze) };
    });
    expect(span(riders.map(r => r.shoulderDrop))).toBeGreaterThan(0.008);
    expect(span(riders.map(r => r.chinMotion))).toBeGreaterThan(THREE.MathUtils.degToRad(3));
  });

  it("追い込むと馬の首に沿って伏せ、拳を送り切っても肘が伸びず、引いても膝に触れない", () => {
    const pitchAtCruise: number[] = [];
    for (const seed of [3303216448, 4115619848, 4077630024]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      const faceHeight: number[] = [],
        elbows: number[] = [];
      rider.pose({ phase: 0, speed: 17, effort: 0.2, bodyLift: 0, bodyPitch: 0, neckPitch: 0.63, raceElapsed: 15 });
      pitchAtCruise.push(rider.head.rotation.z);
      for (let i = 0; i < 48; i++) {
        const phase = (Math.PI * i) / 24;
        carriage.pose(phase, 1, 1, 0);
        rider.pose({
          phase,
          speed: 17,
          effort: 1,
          bodyLift: gallopElevation(phase, 1),
          bodyPitch: gallopPitch(phase, 1),
          neckPitch: carriage.neck,
          raceElapsed: 60,
        });
        const centre = v.set(0.086, 0.115, 0).applyQuaternion(rider.head.quaternion).add(rider.head.position);
        faceHeight.push(centre.y - rider.hips.position.y);
        for (const side of rider.sides) {
          const elbow = side.elbow.position;
          const angle = v.subVectors(side.shoulder.position, elbow).angleTo(side.wrist.clone().sub(elbow));
          elbows.push(THREE.MathUtils.radToDeg(angle));
          expect(elbow.distanceTo(side.knee.position)).toBeGreaterThan(0.115);
        }
      }
      expect(Math.max(...faceHeight)).toBeLessThan(0.07);
      expect(Math.max(...elbows)).toBeLessThan(110);
      expect(span(elbows)).toBeGreaterThan(15);
    }
    expect(span(pitchAtCruise)).toBeGreaterThan(0.08);
  });

  it("同じ踏み込みでも腰の高さと前傾を変え、拳を引くときも上体を低く保つ", () => {
    for (const seed of [0, 1955037782, 4077630024]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      const seats: number[] = [],
        backs: number[] = [];
      for (let i = 0; i < 8 * 24; i++) {
        const phase = (Math.PI * i) / 12;
        carriage.pose(phase, 1, 1, 0);
        rider.pose({
          phase,
          speed: 17,
          effort: 1,
          raceElapsed: 60,
          neckPitch: carriage.neck,
          bodyLift: gallopElevation(phase, 1),
          bodyPitch: gallopPitch(phase, 1),
        });
        const face = v.set(0.086, 0.115, 0).applyQuaternion(rider.head.quaternion).add(rider.head.position);
        expect(face.y - rider.hips.position.y).toBeLessThan(0.07);
        expect(face.y - rider.hips.position.y).toBeGreaterThan(-0.15);
        if (i % 24 === 0) {
          seats.push(rider.hips.position.y);
          backs.push(rider.chest.rotation.z);
        }
      }
      expect(span(seats)).toBeGreaterThan(0.018);
      expect(span(backs)).toBeGreaterThan(0.018);
    }
  });

  it("巡航では一定の手綱を保ち、追い出すと騎手ごとに異なる歩で拳を引き直す", () => {
    const holds = [4115619848, 4077630024, 3303216448].map(seed => {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      const strokes = (effort: number) =>
        Array.from({ length: 5 }, (_, stride) => {
          let furthest = 0;
          for (let frame = 0; frame < 24; frame++) {
            const phase = 2 * Math.PI * (stride + frame / 24);
            carriage.pose(phase, 1, effort, 0);
            rider.pose({
              phase,
              speed: 17,
              effort,
              raceElapsed: 55,
              neckPitch: carriage.neck,
              bodyLift: gallopElevation(phase, 1),
              bodyPitch: gallopPitch(phase, 1),
            });
            furthest = Math.max(furthest, rider.hands[0].x);
            for (const side of rider.sides) {
              expect(side.elbow.position.distanceTo(side.knee.position)).toBeGreaterThan(0.115);
              expect(side.shoulder.position.distanceTo(side.elbow.position)).toBeCloseTo(0.274, 4);
              expect(side.elbow.position.distanceTo(side.wrist)).toBeCloseTo(0.253, 4);
            }
          }
          return furthest;
        });
      expect(span(strokes(0.2))).toBeLessThan(0.012);
      const driving = strokes(1);
      expect(span(driving)).toBeGreaterThan(0.03);
      return driving.indexOf(Math.min(...driving));
    });
    expect(new Set(holds).size).toBeGreaterThan(1);
  });

  it("入線後は馬ごとに手綱を取る時期が異なり、鐙を踏んだまま上体を起こす", () => {
    const backs = [3303216448, 4077630024, 1442007589, 4115619848].map(seed => {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const angle = (runOut: number) => {
        rider.pose({ phase: 1.4, speed: 16, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.71, runOut });
        for (const side of rider.sides) {
          expect(side.tread.position.y).toBe(STIRRUP_TREAD.y);
          expect(side.elbow.position.distanceTo(side.wrist)).toBeCloseTo(0.253, 4);
        }
        return rider.chest.rotation.z;
      };
      let last = angle(0);
      for (let i = 1; i <= 50; i++) {
        const next = angle(i / 50);
        expect(next).toBeGreaterThan(last);
        expect(next - last).toBeLessThan(0.04);
        last = next;
      }
      return angle(0.88);
    });
    expect(span(backs)).toBeGreaterThan(THREE.MathUtils.degToRad(12));
  });

  it("入線後、首筋へ視線を落としてから周囲を見る騎手と、前を向いたままの騎手がいる", () => {
    const sample = (seed: number) => {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const pose = (runOut: number) => {
        rider.pose({ phase: 1.6, speed: 16, effort: 1 - runOut, bodyLift: 0, bodyPitch: 0, neckPitch: 0.6, runOut });
        return {
          pitch: rider.head.rotation.z,
          yaw: rider.head.rotation.y,
          back: rider.chest.rotation.z,
          grip: rider.hands[0].clone(),
        };
      };
      const atWire = pose(0),
        low = pose(0.5),
        rise = pose(0.87);
      expect(pose(0.5)).toEqual(low);
      expect(pose(0)).toEqual(atWire);
      return { atWire, low, rise };
    };
    const { atWire, low, rise } = sample(3303216448);
    expect(atWire.pitch - low.pitch).toBeGreaterThan(0.45);
    expect(Math.abs(low.yaw)).toBeLessThan(0.12);
    expect(rise.pitch - low.pitch).toBeGreaterThan(0.45);
    expect(Math.abs(rise.yaw)).toBeGreaterThan(0.28);
    expect(rise.back - low.back).toBeGreaterThan(0.21);
    expect(sample(4077630024).low.pitch - low.pitch).toBeGreaterThan(0.54);
  });

  it("入線後に顎が一歩ごとに跳ねず、馬の首や両拳に食い込まない", () => {
    const root = new THREE.Vector3(...NECK_ROOT);
    const axis = new THREE.Vector3(0, 0, 1);
    const crest = Math.max(...NECK_SECTIONS.map(section => section[1]));
    for (const seed of [3303216448, 4115619848, 4077630024]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      let last = 0,
        velocity = 0,
        change = 0,
        clearance = Infinity,
        hand = Infinity;
      for (let i = 0; i <= 240; i++) {
        const runOut = THREE.MathUtils.smootherstep(i, 0, 240);
        const phase = 0.231 * i,
          pitch = gallopPitch(phase, 1);
        carriage.pose(phase, 1, 1 - runOut, runOut);
        rider.pose({
          phase,
          speed: 16,
          effort: 1 - runOut,
          runOut,
          neckPitch: carriage.neck,
          bodyLift: gallopElevation(phase, 1),
          bodyPitch: pitch,
        });
        const angle = rider.head.rotation.z + pitch;
        if (i > 1) change = Math.max(change, Math.abs(angle - last - velocity));
        velocity = angle - last;
        last = angle;
        const chin = v.set(0.172, 0.012, 0).applyQuaternion(rider.head.quaternion).add(rider.head.position);
        for (const grip of rider.hands) hand = Math.min(hand, chin.distanceTo(grip));
        clearance = Math.min(clearance, chin.sub(root).applyAxisAngle(axis, -carriage.neck).y - crest);
      }
      expect(change).toBeLessThan(0.015);
      expect(clearance).toBeGreaterThan(0.07);
      expect(hand).toBeGreaterThan(0.11);
    }
  });

  it("入線後も駆けている間は膝より腰を高く保ち、減速してから鞍に戻る", () => {
    const axis = new THREE.Vector3(0, 0, 1);
    for (const seed of [3303216448, 4077630024, 2799717662]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      for (const [runOut, speed] of [
        [0.75, 16],
        [0.95, 12],
        [1, 11],
      ]) {
        const fraction = speed / 16;
        for (let i = 0; i < 24; i++) {
          const phase = (Math.PI * i) / 12,
            pitch = gallopPitch(phase, fraction);
          carriage.pose(phase, fraction, 1 - runOut, runOut);
          rider.pose({
            phase,
            speed,
            effort: 1 - runOut,
            runOut,
            neckPitch: carriage.neck,
            bodyLift: gallopElevation(phase, fraction),
            bodyPitch: pitch,
          });
          for (const { hip, knee, ankle, tread, shoulder, grip } of rider.sides) {
            // Measure the silhouette after pitching the horse. The shoulder
            // and pelvis straddle the iron, with the thigh sloping down.
            expect(v.subVectors(hip.position, knee.position).applyAxisAngle(axis, pitch).y).toBeGreaterThan(0.16);
            expect(hip.position.x).toBeLessThan(tread.position.x);
            expect(shoulder.position.x).toBeGreaterThan(tread.position.x);
            expect(Math.abs(knee.position.z)).toBeLessThan(0.23);
            expect(knee.position.distanceTo(ankle.position)).toBeCloseTo(0.368, 4);
            expect(v.set(-0.173, 0.002, 0).applyQuaternion(tread.quaternion).y).toBeLessThan(-0.03);
            expect(grip.position.y).toBeLessThan(rider.hips.position.y);
          }
        }
      }
      const walking = { phase: 0, speed: 2, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.94 };
      rider.pose({ ...walking, runOut: 1 });
      const settled = rider.hips.position.clone();
      rider.pose(walking);
      expect(rider.hips.position.toArray()).toEqual(settled.toArray());
    }
  });

  it.each([
    { action: "腰を上げて拳を低く保つ間", effort: 0.4, runOut: 0.6, steps: 24, strides: 2 },
    { action: "直線で強く追う間", effort: 1, runOut: 0, steps: 32, strides: 8 },
  ])("$action、腕が伸びきるところで肘や拳が跳ねない", ({ effort, runOut, steps, strides }) => {
    for (const seed of [3303216448, 4077630024]) {
      const rider = new JockeyArticulation(new THREE.Group(), seed);
      const carriage = new GallopCarriage(seed);
      const joints = Array.from({ length: steps * strides }, (_, i) => {
        const phase = (2 * Math.PI * i) / steps;
        carriage.pose(phase, 1, effort, runOut);
        rider.pose({
          phase,
          speed: 16,
          effort,
          runOut,
          neckPitch: carriage.neck,
          bodyLift: gallopElevation(phase, 1),
          bodyPitch: gallopPitch(phase, 1),
        });
        return rider.sides.flatMap(side => [side.elbow.position.clone(), side.grip.position.clone()]);
      });
      let largest = 0;
      for (let i = 1; i < joints.length - 1; i++) {
        joints[i].forEach((point, j) => {
          const midpoint = v.lerpVectors(joints[i - 1][j], joints[i + 1][j], 0.5);
          largest = Math.max(largest, point.distanceTo(midpoint));
        });
      }
      expect(largest).toBeLessThan(0.01);
    }
  });

  it("向きを変えて手綱を引くときも、肘が膝の外側を通る", () => {
    let nearest = Infinity;
    for (const k of [14, 39, 72]) {
      const rider = new JockeyArticulation(new THREE.Group(), Math.imul(k + 31, 2982308561) >>> 0);
      for (const turnLean of [-0.14, 0, 0.14])
        for (let i = 0; i < 32; i++) {
          const phase = (i * Math.PI) / 16;
          for (const runOut of [0.2, 0.55, 0.75, 0.84, 0.98]) {
            rider.pose({
              phase,
              speed: 16,
              effort: ((k % 6) / 5) * (1 - runOut),
              bodyLift: gallopElevation(phase, 1),
              bodyPitch: gallopPitch(phase, 1),
              neckPitch: 0.68,
              turnLean,
              runOut,
            });
            for (const side of rider.sides)
              nearest = Math.min(nearest, side.elbow.position.distanceTo(side.knee.position));
          }
        }
    }
    expect(nearest).toBeGreaterThan(0.1);
  });

  it("入線後に馬の首や隣の騎手へ手を伸ばしても、腕の長さと鐙の位置を保つ", () => {
    const rider = new JockeyArticulation(new THREE.Group(), 47);
    const frame = { phase: 1, speed: 8, effort: 0, bodyLift: 0, bodyPitch: 0, neckPitch: 0.86, runOut: 0.55 };
    rider.pose(frame);
    const head = rider.head.position.clone();
    const hand = rider.hands[0].clone();
    for (const side of [-1, 1] as const) {
      for (const amount of [0.05, 0.5, 1]) {
        rider.pose(frame);
        rider.bendTorso(side * 0.2 * amount, -side * 0.34 * amount, 0.23 * amount);
        rider.turnHead(-side * 0.49 * amount, 0);
        rider.reach(side, v.set(0.5, 2.1, side * 0.63), amount);
        for (const limb of rider.sides) {
          expect(limb.shoulder.position.distanceTo(limb.elbow.position)).toBeCloseTo(0.274, 5);
          expect(limb.elbow.position.distanceTo(limb.wrist)).toBeCloseTo(0.253, 5);
          expect(limb.tread.position.y).toBe(STIRRUP_TREAD.y);
        }
      }
    }
    rider.pose(frame);
    expect(rider.head.position.distanceTo(head)).toBeLessThan(1e-6);
    expect(rider.hands[0].distanceTo(hand)).toBeLessThan(1e-6);
  });

  it("発馬で拳を前に送り、入線後は徐々に上体を起こす。リプレイでも同じ姿勢に戻る", () => {
    const rider = new JockeyArticulation(new THREE.Group(), 723);
    const frame: JockeyPoseInput = {
      phase: 2,
      speed: 17,
      effort: 0.85,
      bodyLift: 0.03,
      bodyPitch: 0.04,
      neckPitch: 0.78,
      raceElapsed: 25,
    };
    const backAngle = () => {
      const up = v.set(0, 1, 0).applyQuaternion(rider.chest.quaternion);
      return Math.atan2(up.y, up.x);
    };
    rider.pose({ ...frame, speed: 0, raceElapsed: -1 });
    const waitingGrip = rider.hands[0].x;
    rider.pose({ ...frame, speed: 3, raceElapsed: 0.39 });
    expect(rider.hands[0].x).toBeGreaterThan(waitingGrip);

    rider.pose(frame);
    const racingBack = backAngle();
    const racingGrip = rider.hands[0].clone();
    rider.pose({ ...frame, raceElapsed: undefined, runOut: 0 });
    expect(backAngle()).toBeCloseTo(racingBack, 6);
    rider.pose({ ...frame, raceElapsed: undefined, runOut: 0.5 });
    const easingBack = backAngle();
    rider.pose({ ...frame, speed: 3, raceElapsed: undefined, runOut: 1 });
    expect(backAngle()).toBeGreaterThan(easingBack);
    expect(easingBack).toBeGreaterThan(racingBack);

    rider.pose(frame);
    expect(rider.hands[0].toArray()).toEqual(racingGrip.toArray());
    expect(backAngle()).toBeCloseTo(racingBack, 6);
  });
});
