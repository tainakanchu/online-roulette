import * as THREE from "three";
import { gallopElevation, gallopPitch } from "../horseGait";
import { JockeyArticulation, SADDLE_SEAT_Y, STIRRUP_TREAD, type JockeyPoseInput } from "../jockeyPose";

const span = (values: number[]) => Math.max(...values) - Math.min(...values);
const v = new THREE.Vector3();

describe("騎手の支持とバランス", () => {
  it("巡航では鐙から足を離さず、膝と股関節で鞍の上下動を吸収する", () => {
    const horse = new THREE.Group();
    const rider = new JockeyArticulation(horse, 47);
    const seat: number[] = [], hip: number[] = [], head: number[] = [], kneeAngle: number[] = [];
    for (let frame = 0; frame < 60; frame++) {
      const phase = frame / 60 * Math.PI * 2;
      horse.position.y = gallopElevation(phase, 1);
      horse.rotation.z = gallopPitch(phase, 1);
      rider.pose({ phase, speed: 17, effort: 0.2, bodyLift: horse.position.y,
        bodyPitch: horse.rotation.z, neckPitch: 0.74 + 0.12 * Math.sin(phase + 1.8), raceElapsed: 10 });
      horse.updateMatrixWorld(true);
      seat.push(horse.localToWorld(v.set(-0.1, SADDLE_SEAT_Y, 0)).y);
      hip.push(rider.hips.getWorldPosition(v).y);
      head.push(rider.head.getWorldPosition(v).y);
      expect(rider.hips.position.y - SADDLE_SEAT_Y).toBeGreaterThan(0.16);
      for (const side of rider.sides) {
        expect(side.tread.position.toArray()).toEqual([STIRRUP_TREAD.x, STIRRUP_TREAD.y, side.side * STIRRUP_TREAD.z]);
        expect(side.hip.position.distanceTo(side.knee.position)).toBeCloseTo(0.50, 4);
        expect(side.knee.position.distanceTo(side.ankle.position)).toBeCloseTo(0.445, 4);
        expect(side.knee.position.x).toBeGreaterThan(side.ankle.position.x);
      }
      const left = rider.sides[0];
      kneeAngle.push(v.subVectors(left.hip.position, left.knee.position)
        .angleTo(left.ankle.position.clone().sub(left.knee.position)));
    }
    expect(span(kneeAngle)).toBeGreaterThan(THREE.MathUtils.degToRad(7));
    expect(span(hip)).toBeLessThan(0.7 * span(seat));
    expect(span(head)).toBeLessThan(0.9 * span(seat));
  });

  it("コーナーの内側に体重を移し、両足の支点と肘から手までのつながりを保つ", () => {
    const rider = new JockeyArticulation(new THREE.Group(), 47);
    const input: JockeyPoseInput = { phase: 2.4, speed: 16, effort: 0.6, bodyLift: 0.025,
      bodyPitch: 0.04, neckPitch: 0.78, raceElapsed: 20 };
    const positions = [-0.14, 0, 0.14].map(turnLean => {
      rider.pose({ ...input, turnLean });
      for (const side of rider.sides) {
        expect(side.elbow.position.distanceTo(side.shoulder.position)).toBeCloseTo(0.295, 4);
        expect(side.elbow.position.distanceTo(side.wrist)).toBeCloseTo(0.310, 4);
        expect(side.elbow.position.x).toBeLessThan(side.grip.position.x);
        expect(side.tread.position.z).toBe(side.side * STIRRUP_TREAD.z);
      }
      return rider.hips.position.z;
    });
    expect(positions[0]).toBeLessThan(positions[1]);
    expect(positions[2]).toBeGreaterThan(positions[1]);
  });

  it("発馬で拳を前に送り、入線後は徐々に上体を起こす。リプレイでも同じ姿勢に戻る", () => {
    const rider = new JockeyArticulation(new THREE.Group(), 723);
    const frame: JockeyPoseInput = {
      phase: 2, speed: 17, effort: 0.85, bodyLift: 0.03,
      bodyPitch: 0.04, neckPitch: 0.78, raceElapsed: 25,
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
