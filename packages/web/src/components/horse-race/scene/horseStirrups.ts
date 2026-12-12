import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { piping } from "./horseAnatomy";

const clamp = THREE.MathUtils.clamp;
const DOWN = new THREE.Vector3(0, -1, 0);
const EYE_HEIGHT = 0.128;
const REST_SEAT = new THREE.Vector3(0.02, 1.86, 0);

/** Two independent pendulums in the accelerating saddle frame. Angles are in radians. */
export class HorseStirrups {
  readonly group = new THREE.Group();
  private readonly irons: THREE.InstancedMesh;
  private readonly leathers: THREE.InstancedMesh;
  private readonly sides = [-1, 1].map(side => {
    const anchor = new THREE.Vector3(0.16, 1.766, side * 0.342);
    const sole = new THREE.Vector3(0.198, -0.467, side * 0.417);
    const rest = sole.clone().add(REST_SEAT).sub(anchor);
    return { side, anchor, sole, rest, length: rest.clone().addScaledVector(DOWN, -EYE_HEIGHT).length(),
      swing: 0, swingRate: 0, roll: 0, rollRate: 0, lastX: 0, lastY: 0, vx: 0, vy: 0 };
  });
  private readonly pose = new THREE.Object3D();
  private readonly tread = new THREE.Vector3();
  private readonly eye = new THREE.Vector3();
  private readonly middle = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly swingRotation = new THREE.Euler(0, 0, 0, "ZXY");
  private lastDt = 0;
  private lastSpeed = 0;
  private heading = 0;
  private hasVelocity = false;

  constructor(private readonly seat: THREE.Group, private readonly boots: THREE.Group[], leather: THREE.Material, steel: THREE.Material) {
    const bow = piping([[0, 0, -0.067], [0, 0.067, -0.062], [0, 0.111, -0.037],
      [0, EYE_HEIGHT, 0], [0, 0.111, 0.037], [0, 0.067, 0.062], [0, 0, 0.067]], 0.008, 8);
    const tread = new THREE.BoxGeometry(0.076, 0.016, 0.147).translate(0, -0.008, 0);
    this.irons = new THREE.InstancedMesh(mergeGeometries([bow, tread])!, steel, 2);
    bow.dispose();
    tread.dispose();
    this.leathers = new THREE.InstancedMesh(new THREE.BoxGeometry(0.031, 1, 0.009), leather, 4);
    this.irons.name = "Stirrup irons";
    this.leathers.name = "Stirrup leathers";
    for (const mesh of [this.irons, this.leathers]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.16, 1.56, 0), 0.85);
      mesh.receiveShadow = mesh.castShadow = true;
      this.group.add(mesh);
    }
    this.poseTack();
  }

  update(dt: number, speed: number, heading: number, body: THREE.Object3D, leftShoulder: number, rightShoulder: number, cut: boolean) {
    const paused = dt <= 0 && !cut;
    if (paused) return;
    const pitch = body.rotation.z;
    const cos = Math.cos(pitch), sin = Math.sin(pitch);
    const reset = cut || this.lastDt === 0 || dt <= 0 || dt > 0.15;
    const bearing = heading - this.heading;
    const forward = reset ? 0 : (speed - this.lastSpeed) / dt;
    const corner = reset ? 0 : -speed * Math.atan2(Math.sin(bearing), Math.cos(bearing)) / dt;
    const mounted = this.seat.visible;
    const steps = reset ? 0 : Math.ceil(dt * 120);
    const h = steps > 0 ? dt / steps : 0;
    for (const leg of this.sides) {
      // The leather lies against the moving shoulder below its fixed saddle bar.
      const shoulder = leg.side < 0 ? leftShoulder : rightShoulder;
      const x = leg.anchor.x * cos - leg.anchor.y * sin + 0.24 * shoulder;
      const y = body.position.y + leg.anchor.x * sin + leg.anchor.y * cos;
      const vx = reset ? 0 : (x - leg.lastX) / dt;
      const vy = reset ? 0 : (y - leg.lastY) / dt;
      const sampleTime = 0.5 * (dt + this.lastDt);
      const ax = clamp(forward + (this.hasVelocity && !reset ? (vx - leg.vx) / sampleTime : 0), -22, 22);
      const gravity = clamp(9.81 + (this.hasVelocity && !reset ? (vy - leg.vy) / sampleTime : 0), 1, 26);
      const length = leg.rest.length();
      if (reset) leg.swing = leg.roll = leg.swingRate = leg.rollRate = 0;
      for (let i = 0; i < steps; i++) {
        const angle = pitch + leg.swing + Math.atan2(leg.rest.x, -leg.rest.y);
        const torque = (-gravity * Math.sin(angle) - ax * Math.cos(angle)) / length;
        const stiffness = mounted ? 390 : 10, damping = mounted ? 34 : 3.7;
        leg.swingRate += (torque - stiffness * leg.swing - damping * leg.swingRate) * h;
        leg.rollRate += (clamp(corner, -10, 10) / length - (gravity / length + stiffness) * leg.roll - damping * leg.rollRate) * h;
        const swing = leg.swing + leg.swingRate * h, roll = leg.roll + leg.rollRate * h;
        leg.swing = clamp(swing, mounted ? -0.09 : -0.68, mounted ? 0.09 : 0.68);
        // The barrel limits inward travel before the iron cuts into the flank.
        const outward = clamp(-leg.side * roll, -0.035, mounted ? 0.045 : 0.23);
        leg.roll = -leg.side * outward;
        if (leg.swing !== swing) leg.swingRate = 0;
        if (leg.roll !== roll) leg.rollRate = 0;
      }
      leg.lastX = x; leg.lastY = y; leg.vx = vx; leg.vy = vy;
    }
    this.hasVelocity = !reset;
    this.heading = heading; this.lastSpeed = speed; this.lastDt = dt > 0 ? dt : 0;
    this.poseTack();
  }

  /** Also called after a late celebration pose, without advancing simulation time. */
  poseTack() {
    this.seat.updateMatrix();
    this.sides.forEach((leg, index) => {
      const boot = this.boots[index];
      if (this.seat.visible) {
        boot.rotation.set(clamp(leg.roll, -0.045, 0.045), 0, clamp(leg.swing, -0.09, 0.09));
        const knee = this.middle.copy(boot.pivot!).applyMatrix4(this.seat.matrix);
        // When the rider reaches past the withers the knee moves forward.
        // Flex it until the eye is within reach of the same unextended leather.
        for (let i = 0; i < 5; i++) {
          boot.updateMatrix();
          this.eye.copy(leg.sole).y += EYE_HEIGHT;
          this.eye.applyMatrix4(boot.matrix).applyMatrix4(this.seat.matrix);
          this.direction.subVectors(this.eye, leg.anchor);
          const error = this.direction.lengthSq() - leg.length ** 2;
          if (error <= 0.00002) break;
          const slope = 2 * (this.direction.y * (this.eye.x - knee.x) - this.direction.x * (this.eye.y - knee.y));
          if (Math.abs(slope) < 0.0001) break;
          boot.rotation.z -= clamp(error / slope, -0.35, 0.35);
        }
        boot.updateMatrix();
        this.tread.copy(leg.sole).applyMatrix4(boot.matrix).applyMatrix4(this.seat.matrix);
        this.pose.quaternion.copy(this.seat.quaternion).multiply(boot.quaternion);
      } else {
        this.swingRotation.set(leg.roll, 0, leg.swing);
        this.pose.quaternion.setFromEuler(this.swingRotation);
        this.tread.copy(leg.rest).applyQuaternion(this.pose.quaternion).add(leg.anchor);
        this.pose.rotateY(leg.side * 1.05);
      }
      this.eye.set(0, EYE_HEIGHT, 0).applyQuaternion(this.pose.quaternion).add(this.tread);
      this.pose.position.copy(this.tread);
      this.pose.scale.setScalar(1);
      this.pose.updateMatrix();
      this.irons.setMatrixAt(index, this.pose.matrix);
      // A pair of equal spans folds when the boot unloads the strap.
      this.direction.subVectors(this.eye, leg.anchor);
      const slack = 0.5 * Math.sqrt(Math.max(0, leg.length ** 2 - this.direction.lengthSq()));
      this.middle.lerpVectors(leg.anchor, this.eye, 0.5);
      this.direction.set(this.direction.y, -this.direction.x, 0).normalize();
      this.middle.addScaledVector(this.direction, slack);
      this.strap(index * 2, leg.anchor, this.middle);
      this.strap(index * 2 + 1, this.middle, this.eye);
    });
    this.irons.instanceMatrix.needsUpdate = this.leathers.instanceMatrix.needsUpdate = true;
  }

  private strap(index: number, from: THREE.Vector3, to: THREE.Vector3) {
    this.direction.subVectors(to, from);
    this.pose.position.lerpVectors(from, to, 0.5);
    this.pose.scale.set(1, this.direction.length(), 1);
    this.pose.quaternion.setFromUnitVectors(DOWN, this.direction.normalize());
    this.pose.updateMatrix();
    this.leathers.setMatrixAt(index, this.pose.matrix);
  }

  dispose() {
    for (const mesh of [this.irons, this.leathers]) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
  }
}
