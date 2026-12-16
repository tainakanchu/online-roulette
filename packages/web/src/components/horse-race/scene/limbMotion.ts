import * as THREE from "three";
import { MAX_HORSES } from "@tainakanchu/roulette-core";
import type { HorseModel } from "./horseModel";

// Pairs in texture order. Keep this pose independent of matrixWorld updates:
// the simulation can advance more than once between rendered frames.
export class UpperBodyPose {
  readonly croup = new THREE.Vector3();
  readonly chest = new THREE.Vector3();
  readonly poll = new THREE.Vector3();
  readonly muzzle = new THREE.Vector3();
  readonly hips = new THREE.Vector3();
  readonly helmet = new THREE.Vector3();
  readonly switchMiddle = new THREE.Vector3();
  readonly switchEnd = new THREE.Vector3();
  readonly points = [
    this.croup,
    this.chest,
    this.poll,
    this.muzzle,
    this.hips,
    this.helmet,
    this.switchMiddle,
    this.switchEnd,
  ];
}

export class LegPose {
  readonly sole = new THREE.Vector3();
  readonly joint = new THREE.Vector3(); // carpus or hock
  readonly fetlock = new THREE.Vector3();
  readonly root = new THREE.Vector3(); // elbow or stifle
  readonly points = [this.sole, this.fetlock, this.joint, this.root];
}

export type MovingHorse = Pick<HorseModel, "root" | "getLegPose" | "getUpperBodyPose">;
const ROWS = MAX_HORSES * 4;

// Each row contains two root-relative positions in world axes and their
// displacements since the previous draw. The first two sets of rows are
// the paired leg endpoints. The third set holds the upper body and the
// fourth holds the velocity correction for each of the four leg joints.
export class LimbMotion {
  private readonly legs = Array.from({ length: ROWS }, () => new LegPose());
  private readonly upper = Array.from({ length: MAX_HORSES }, () => new UpperBodyPose());
  private readonly data = new Float32Array(ROWS * 4 * 16);
  readonly texture = new THREE.DataTexture(this.data, 4, ROWS * 4, THREE.RGBAFormat, THREE.FloatType);
  private lastInterval = 0;

  pose(index: number, horse: MovingHorse) {
    for (let foot = 0; foot < 4; foot++) {
      const leg = this.legs[4 * index + foot];
      horse.getLegPose(foot, leg);
      for (const point of leg.points) point.applyQuaternion(horse.root.quaternion);
    }
    const pose = this.upper[index];
    horse.getUpperBodyPose(pose);
    for (const point of pose.points) point.applyQuaternion(horse.root.quaternion);
  }

  private record(p: THREE.Vector3, offset: number, continuous: boolean) {
    const data = this.data;
    data[offset + 8] = continuous ? p.x - data[offset] : 0;
    data[offset + 9] = continuous ? p.y - data[offset + 1] : 0;
    data[offset + 10] = continuous ? p.z - data[offset + 2] : 0;
    p.toArray(data, offset);
  }

  expose(count: number, continuous: boolean, elapsed: number) {
    // A difference of positions measures velocity half a frame ago. At
    // breakover that can be the opposite of the hoof's current motion.
    // Fit the last three poses at their actual times. Do not extrapolate
    // through a cut, a pause or an unusually long interval.
    const previous = this.lastInterval;
    const dt = continuous && count > 0 && elapsed > 0 && elapsed < 0.05 ? elapsed : 0;
    this.lastInterval = dt;
    if (!count) return;
    const ratio = previous > 0 ? dt / previous : 0;
    const stable = 1 - THREE.MathUtils.smoothstep(Math.max(dt, previous), 1 / 40, 0.05);
    const factor = (stable * ratio) / (1 + ratio);
    const data = this.data;
    for (let i = 0; i < count * 4; i++) {
      const leg = this.legs[i];
      const body = this.upper[Math.floor(i / 4)].points;
      const offset = i * 16;
      for (let j = 0; j < leg.points.length; j++) {
        const point = leg.points[j];
        const at = offset + (j >= 2 ? ROWS * 16 : 0) + (j % 2) * 4;
        const correction = ROWS * 48 + offset + j * 4;
        for (let k = 0; k < 3; k++) {
          // Subtract positions at the same precision as the pose texture.
          const value = Math.fround(point.getComponent(k));
          const step = continuous ? value - data[at + k] : 0;
          const shift = (step - ratio * data[at + k + 8]) * factor;
          // Never extend an impact by more than a hoof length.
          data[correction + k] = factor > 0 ? THREE.MathUtils.clamp(shift, -0.12, 0.12) : 0;
          data[at + k] = value;
          data[at + k + 8] = step;
        }
      }
      this.record(body[2 * (i % 4)], ROWS * 32 + offset, continuous);
      this.record(body[2 * (i % 4) + 1], ROWS * 32 + offset + 4, continuous);
    }
    this.texture.needsUpdate = true;
  }
}

export const LIMB_TRAVEL = /* glsl */ `
  uniform highp sampler2D uLimbs;

  vec3 anchor(int row, int column) {
    return texelFetch(uLimbs, ivec2(column, row), 0).xyz;
  }

  float segmentT(vec3 p, vec3 a, vec3 b) {
    vec3 ab = b - a;
    return clamp(dot(p - a, ab) / max(0.001, dot(ab, ab)), 0.0, 1.0);
  }

  // The rider counterbalances the pitch of the back. The poll and muzzle
  // also have distinct velocities as the neck stretches at full gallop.
  vec3 upperTravel(int runner, vec3 p, float along) {
    int row = ${ROWS * 2} + 4 * runner;
    vec3 croup = anchor(row, 0), chest = anchor(row, 1);
    vec3 back = mix(anchor(row, 2), anchor(row, 3), segmentT(p, croup, chest));
    if (along < -0.92) {
      vec3 mid = anchor(row + 3, 0);
      vec3 tip = mix(anchor(row + 3, 2), anchor(row + 3, 3),
                     segmentT(p, mid, anchor(row + 3, 1)));
      return mix(back, tip, smoothstep(0.08, 1.0, segmentT(p, croup, mid)));
    }
    if (along > 0.55) {
      vec3 poll = anchor(row + 1, 0);
      vec3 head = mix(anchor(row + 1, 2), anchor(row + 1, 3),
                      segmentT(p, poll, anchor(row + 1, 1)));
      float neck = max(segmentT(p, chest, poll), smoothstep(0.85, 1.51, along));
      back = mix(back, head, neck * smoothstep(0.55, 0.87, along));
    }
    if (p.y > 1.69 && along < 1.09) {
      vec3 hip = anchor(row + 2, 0), helmet = anchor(row + 2, 1);
      float t = segmentT(p, hip, helmet);
      float weight = (1.0 - smoothstep(0.11, 0.42, length(p - mix(hip, helmet, t))))
                   * smoothstep(1.69, 1.96, p.y);
      back = mix(back, mix(anchor(row + 2, 2), anchor(row + 2, 3), t), weight);
    }
    return back;
  }

  // Choose a bone in 3D. At breakover, the shoe can stay almost still
  // while the fetlock is already moving forward. In suspension the
  // forearm and cannon can be nearly parallel and travel opposite ways.
  void nearestBone(vec3 p, vec3 a, vec3 b, int row, int bone,
                   inout float nearest, inout ivec2 hit, inout float along) {
    float t = segmentT(p, a, b);
    vec3 d = p - mix(a, b, t);
    float d2 = dot(d, d);
    if (d2 < nearest) {
      nearest = d2;
      along = t;
      hit = ivec2(row, bone);
    }
  }
  vec3 jointTravel(int row, int point) {
    return anchor(row + (point / 2) * ${ROWS}, 2 + point % 2);
  }

  vec3 limbTravel(int runner, vec3 p, inout float distal, inout vec3 correction) {
    ivec2 hit = ivec2(-1);
    float nearest = 0.043;
    float along = 0.0;
    for (int foot = 0; foot < 4; ++foot) {
      int index = 4 * runner + foot;
      vec3 joint = anchor(${ROWS} + index, 0);
      vec3 delta = p - joint;
      if (dot(delta, delta) > 1.0) continue;
      vec3 fetlock = anchor(index, 1);
      nearestBone(p, anchor(index, 0), fetlock, index, 0, nearest, hit, along);
      nearestBone(p, fetlock, joint, index, 1, nearest, hit, along);
      nearestBone(p, joint, anchor(${ROWS} + index, 1), index, 2, nearest, hit, along);
    }
    if (hit.x < 0) return vec3(0.0);
    vec3 a = jointTravel(hit.x, hit.y);
    vec3 b = jointTravel(hit.x, hit.y + 1);
    float contact = 1.0 - smoothstep(0.011, 0.043, nearest);
    int acceleration = ${ROWS * 3} + hit.x;
    correction = mix(anchor(acceleration, hit.y), anchor(acceleration, hit.y + 1), along) * contact;
    // The cannon sweeps with the shoe. At the carpus/hock (2) retain
    // most of that exposure, then ease into the trunk's shutter by 3.
    distal = contact * (1.0 - smoothstep(1.72, 2.96, float(hit.y) + along));
    return mix(a, b, along) * contact;
  }
`;
