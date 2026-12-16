import * as THREE from "three";
import { createCameraOperator, MAX_CAMERA_TILT } from "./cameraOperator";

type Point = [number, number, number];

// Bake the tripod and the moving camera as two draws. Dimensions in metres
// relative to the pan bearing on the deck in course_props.py.
function cameraParts() {
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const color = new THREE.Color();
  function add(shape: THREE.BufferGeometry, paint: number, center: Point) {
    const base = positions.length / 3;
    const p = shape.getAttribute("position"),
      n = shape.getAttribute("normal");
    color.setHex(paint);
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i) + center[0], p.getY(i) + center[1], p.getZ(i) + center[2]);
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      colors.push(color.r, color.g, color.b);
    }
    for (const i of shape.index!.array) indices.push(base + i);
    shape.dispose();
  }
  function finish() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    positions.length = normals.length = colors.length = indices.length = 0;
    return geometry;
  }
  function box(center: Point, size: Point, paint: number) {
    add(new THREE.BoxGeometry(...size), paint, center);
  }
  function rod(from: Point, to: Point, radius: number, paint: number) {
    const start = new THREE.Vector3(...from),
      end = new THREE.Vector3(...to);
    const cylinder = new THREE.CylinderGeometry(radius, radius, start.distanceTo(end), 10);
    const middle = start.clone().lerp(end, 0.5);
    cylinder.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize())
    );
    add(cylinder, paint, middle.toArray());
  }
  const rubber = 0x101419,
    black = 0x212932,
    slate = 0x47525a,
    steel = 0xadb7bc;
  const ivory = 0xd6d8d1,
    red = 0xb82521;
  // Non-slip deck insert. Bake the occlusion at the fixed feet into this
  // surface so it stays visible beyond the field's moving shadow map.
  const feet = Array.from({ length: 3 }, (_, i) => [
    0.48 * Math.cos((i * Math.PI * 2) / 3),
    0.48 * Math.sin((i * Math.PI * 2) / 3),
  ]);
  const mat = new THREE.PlaneGeometry(1.78, 1.4, 20, 16).rotateX(-Math.PI / 2);
  const offset = colors.length;
  add(mat, 0x686f74, [-0.25, -1.005, -0.17]);
  for (let k = offset; k < colors.length; k += 3) {
    const x = positions[k],
      z = positions[k + 2];
    const nearest = Math.min(...feet.map(([fx, fz]) => (x - fx) ** 2 + (z - fz) ** 2));
    const shade = 1 - 0.78 * Math.exp(-nearest / 0.012) - 0.33 * Math.exp(-(x * x + (z + 0.43) ** 2) / 0.19);
    for (let c = 0; c < 3; c++) colors[k + c] *= Math.max(0.15, shade);
  }
  for (const [x, z] of feet) {
    rod([x, -1.01, z], [x, -0.97, z], 0.048, rubber);
    rod([x, -0.98, z], [0, -0.03, 0], 0.026, steel);
    rod([x * 0.64, -0.65, z * 0.64], [0, -0.03, 0], 0.036, black);
    rod([x * 0.65, -0.66, z * 0.65], [x * 0.61, -0.62, z * 0.61], 0.044, slate);
  }
  // The three fixed spreader braces are part of the steelwork in the GLB.
  rod([0, -0.536, 0], [0, -0.06, 0], 0.026, black);
  rod([0, -0.118, 0], [0, 0, 0], 0.112, black);
  rod([0, -0.033, 0], [0, -0.02, 0], 0.115, red);
  const tripod = finish();

  rod([0, 0, 0], [0, 0.06, 0], 0.108, slate);
  box([0, 0.076, 0], [0.265, 0.055, 0.38], rubber);
  box([0, 0.233, -0.144], [0.252, 0.268, 0.368], black);
  box([0, 0.243, -0.33], [0.204, 0.215, 0.062], slate);
  box([0, 0.39, -0.205], [0.091, 0.047, 0.08], red);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) box([side * 0.127, 0.27, i * 0.021 - 0.269], [0.008, 0.123, 0.011], rubber);
    box([side * 0.128, 0.161, -0.19], [0.01, 0.026, 0.175], steel);
  }
  // Long zoom, light casing, flared shade with a dark inner return, glass
  // recessed behind the front lip. +Z is the optical axis towards the track.
  box([0, 0.24, 0.232], [0.364, 0.328, 0.42], ivory);
  box([0, 0.24, 0.065], [0.37, 0.335, 0.047], slate);
  box([0, 0.24, 0.417], [0.367, 0.33, 0.015], black);
  box([0, 0.413, 0.198], [0.203, 0.018, 0.32], steel);
  // Top handle, side access covers and latches on the box zoom.
  for (const z of [0.105, 0.29]) box([0, 0.451, z], [0.049, 0.063, 0.04], slate);
  box([0, 0.482, 0.198], [0.053, 0.03, 0.228], black);
  for (const side of [-1, 1]) {
    box([0.183 * side, 0.265, 0.244], [0.014, 0.19, 0.26], 0xb4b9b3);
    box([0.19 * side, 0.292, 0.181], [0.016, 0.043, 0.101], slate);
    box([0.184 * side, 0.129, 0.356], [0.019, 0.05, 0.035], black);
  }
  const lens = (profile: number[][], paint: number) => {
    const rings = profile.map(([r, z]) => new THREE.Vector2(r, z));
    add(new THREE.LatheGeometry(rings, 24).rotateX(Math.PI / 2), paint, [0, 0.24, 0]);
  };
  lens(
    [
      [0.153, 0.44],
      [0.153, 0.51],
      [0.183, 0.56],
      [0.183, 0.716],
      [0.168, 0.716],
      [0.162, 0.543],
      [0, 0.543],
    ],
    rubber
  );
  lens(
    [
      [0.184, 0.568],
      [0.184, 0.59],
    ],
    slate
  );
  lens(
    [
      [0.184, 0.686],
      [0.184, 0.697],
    ],
    black
  );
  lens(
    [
      [0.146, 0.545],
      [0.131, 0.562],
      [0.08, 0.58],
      [0, 0.587],
    ],
    0x31535e
  );
  // A faint sky reflection across the upper edge of the recessed element.
  const arc = new THREE.RingGeometry(0.106, 0.124, 12, 1, 0.59, 1.74);
  add(arc, 0x648487, [0, 0.24, 0.576]);
  lens(
    [
      [0.083, 0.581],
      [0, 0.589],
    ],
    0x0c1923
  );

  // Finder offset to the shooting eye, pan bar reaching the opposite hand.
  rod([-0.07, 0.34, -0.076], [-0.23, 0.45, -0.076], 0.034, slate);
  box([-0.23, 0.45, -0.112], [0.14, 0.124, 0.235], black);
  rod([-0.23, 0.45, -0.2], [-0.23, 0.45, -0.31], 0.048, slate);
  rod([-0.23, 0.45, -0.294], [-0.23, 0.45, -0.33], 0.063, rubber);
  rod([0.09, 0.062, -0.08], [0.35, -0.08, -0.6], 0.016, steel);
  rod([0.308, -0.057, -0.516], [0.381, -0.097, -0.662], 0.028, rubber);
  return { tripod, camera: finish() };
}

export function createTrackCamera(index: number) {
  const group = new THREE.Group(),
    pan = new THREE.Group();
  group.position.set(0.25, 3.01, 0.17);
  const operator = createCameraOperator(index);
  const { tripod, camera } = cameraParts();
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.47, metalness: 0.14 });
  const base = new THREE.Mesh(tripod, material),
    head = new THREE.Mesh(camera, material);
  base.receiveShadow = base.castShadow = head.receiveShadow = head.castShadow = true;
  group.add(base, pan);
  pan.add(head, operator.mesh);
  const local = new THREE.Vector3();
  let ready = false;
  return {
    group,
    aim(target: THREE.Vector3, dt: number) {
      group.worldToLocal(local.copy(target));
      // Hold the approach angle while the field is on the opposite straight.
      const yaw = local.z > 0 ? THREE.MathUtils.clamp(Math.atan2(local.x, local.z), -0.75, 0.75) : 0.75;
      const pitch = THREE.MathUtils.clamp(Math.atan2(0.24 - local.y, Math.hypot(local.x, local.z)), 0, MAX_CAMERA_TILT);
      const follow = ready && dt > 0 ? 1 - Math.exp(-dt * 10) : 1;
      pan.rotation.y += (yaw - pan.rotation.y) * follow;
      head.rotation.x += (pitch - head.rotation.x) * follow;
      operator.tilt(head.rotation.x);
      ready = true;
    },
    dispose() {
      operator.dispose();
      tripod.dispose();
      camera.dispose();
      material.dispose();
    },
  };
}
