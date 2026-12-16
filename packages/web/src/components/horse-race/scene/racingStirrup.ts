import * as THREE from "three";
import { contour, sweptForm } from "./horseAnatomy";
import { STIRRUP_TREAD } from "./jockeyPose";

// Build in the boot's frame, with the ball of the foot at the origin.
// sweptForm runs in XY. Turn its section so that station X is now
// across the horse and the broad face of the iron points forwards.
type Station = [across: number, up: number, aft: number, thickness: number, width: number];
const sides = 8;
const bow = (profile: Station[]) => sweptForm(profile, sides).rotateY(-Math.PI / 2);

export function racingStirrup() {
  // The tread follows the sole. The bow hangs much closer to upright:
  // leaning it back by the same angle as the boot puts the eye and
  // leather inside the rider's shin as the ankle flexes.
  const eyeOffset = 0.046;
  const branches = bow([
    [-0.058, -0.004, 0, 0.004, 0.015],
    [-0.058, 0.015, -0.006, 0.004, 0.008],
    [-0.052, 0.052, -0.026, 0.0035, 0.006],
    [-0.033, 0.086, -0.041, 0.0036, 0.007],
    [-0.013, 0.096, -eyeOffset, 0.004, 0.012],
    [0.012, 0.096, -eyeOffset, 0.004, 0.012],
    [0.033, 0.086, -0.041, 0.0036, 0.007],
    [0.052, 0.052, -0.026, 0.0035, 0.006],
    [0.058, 0.015, -0.006, 0.004, 0.008],
    [0.058, -0.004, 0, 0.004, 0.015],
  ]);
  const eye = sweptForm(
    [
      [-0.009, 0.096, 0, 0.003, 0.004],
      [-0.016, 0.101, 0, 0.003, 0.004],
      [-0.016, 0.11, 0, 0.003, 0.004],
      [-0.01, 0.112, 0, 0.003, 0.004],
      [0.01, 0.112, 0, 0.003, 0.004],
      [0.016, 0.11, 0, 0.003, 0.004],
      [0.016, 0.101, 0, 0.003, 0.004],
      [0.009, 0.096, 0, 0.003, 0.004],
    ],
    6
  ).translate(eyeOffset, 0, 0);

  // Both leaves of the leather disappear under the front skirt of
  // the saddle. Run down the front of the shin and double back around
  // the upper bar of the eye, clear of the shaft of the boot.
  const strap = bow([
    [-0.213, 0.132, 0.055, 0.003, 0.014],
    [-0.165, 0.127, 0.012, 0.003, 0.014],
    [-0.125, 0.119, -0.041, 0.003, 0.014],
    [-0.07, 0.111, -0.055, 0.0026, 0.014],
    [-0.019, 0.108, -eyeOffset, 0.0024, 0.012],
    [0, 0.107, -eyeOffset, 0.0022, 0.012],
    [0.0056, 0.111, -eyeOffset, 0.0022, 0.012],
    [0.004, 0.116, -eyeOffset, 0.0022, 0.012],
    [-0.003, 0.1175, -eyeOffset, 0.0022, 0.012],
    [-0.02, 0.117, -eyeOffset, 0.0024, 0.012],
    [-0.07, 0.119, -0.057, 0.0026, 0.014],
    [-0.125, 0.127, -0.043, 0.003, 0.014],
    [-0.165, 0.135, 0.01, 0.003, 0.014],
    [-0.213, 0.14, 0.055, 0.003, 0.014],
  ]);
  // Keep stitch spacing constant through the tight fold around the eye.
  const { uv, position } = strap.attributes;
  const previous = new THREE.Vector3(),
    center = new THREE.Vector3(),
    opposite = new THREE.Vector3();
  let distance = 0;
  for (let i = 0; i < uv.count; i += sides) {
    center.fromBufferAttribute(position, i).lerp(opposite.fromBufferAttribute(position, i + sides / 2), 0.5);
    if (i) distance += center.distanceTo(previous);
    previous.copy(center);
    for (let k = 0; k < sides; k++) {
      uv.setXY(i + k, 5 + distance, Math.sin(2 * Math.PI * uv.getX(i + k)));
    }
  }
  const tread = contour(
    [
      [-0.022, -0.002, -0.006, 0.052],
      [-0.019, 0, -0.009, 0.06],
      [-0.015, 0, -0.009, 0.062],
      [0.015, 0, -0.009, 0.062],
      [0.019, 0, -0.009, 0.06],
      [0.022, -0.002, -0.006, 0.052],
    ],
    16
  );
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.035, 0.28, "YXZ"));
  const { x, y, z } = STIRRUP_TREAD;
  for (const part of [branches, eye, tread, strap]) part.applyQuaternion(rotation).translate(x, y, z);
  return { branches, eye, tread, strap };
}
