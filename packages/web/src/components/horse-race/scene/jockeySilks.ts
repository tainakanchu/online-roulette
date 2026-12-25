import * as THREE from "three";
import { contour } from "./horseAnatomy";
import { BREECHES_SIDES, JACKET_HEM } from "./jockeyBreeches";
import { computeVertexNormals } from "./vertexNormals";

// The torso and trousers share a hem. Leave that boundary alone and cut a
// six-by-six patch in each upper side panel. Its perimeter is the armhole.
const centreRow = 18;
const span = 3;
export const SLEEVE_SIDES = 8 * span;
const column = (side: number) => BREECHES_SIDES * (side > 0 ? 0.25 : 0.75);

/** The threads run along columns of the cloth. Share their direction
 * across both triangles of each panel, before duplicating the print seam.
 * A chord over two rows either side follows the arm without tracking
 * every wrinkle. The surface normal will supply those shorter folds. */
export function layWarp(cloth: THREE.BufferGeometry, sides: number, flexed = 0) {
  const { position, normal, uv } = cloth.attributes;
  const thread = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  const pleats = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
  const bent = cloth.morphAttributes.position![flexed],
    bentNormal = cloth.morphAttributes.normal![flexed];
  const a = new THREE.Vector3(),
    b = new THREE.Vector3();
  const p = new THREE.Vector3(),
    n = new THREE.Vector3();
  const last = position.count / sides - 1;
  // A plain elliptical sleeve is convex everywhere. Subtract its broad
  // curvature before measuring the little valleys running along the arm.
  // For an ellipse, the two-column chord dips 4 cos²(π/n) times as far
  // as the one-column chord, including at the wrap of the print.
  const wide = 0.25 / Math.cos(Math.PI / sides) ** 2;
  const weft = new THREE.Vector3();
  // Measure the return under a fold in each cut, not a printed shadow.
  // A long straight warp can turn over the elbow without a crease. Use
  // the local chord length to distinguish that turn from a tight pleat.
  const depth = (i: number, shape: typeof position, normals: typeof normal) => {
    p.fromBufferAttribute(shape, i);
    a.fromBufferAttribute(shape, i - 2 * sides).sub(p);
    b.fromBufferAttribute(shape, i + 2 * sides).sub(p);
    const left = a.length(),
      right = b.length();
    const dip = a.multiplyScalar(right).addScaledVector(b, left).dot(n.fromBufferAttribute(normals, i));
    let relief = (4.2 * dip) / Math.max(0.00012, 2 * left * right);
    if (sides === SLEEVE_SIDES) {
      const col = i % sides,
        base = i - col;
      weft
        .copy(p)
        .multiplyScalar(2 * (wide - 1))
        .add(a.fromBufferAttribute(shape, base + ((col + 1) % sides)))
        .add(b.fromBufferAttribute(shape, base + ((col + sides - 1) % sides)))
        .addScaledVector(a.fromBufferAttribute(shape, base + ((col + 2) % sides)), -wide)
        .addScaledVector(b.fromBufferAttribute(shape, base + ((col + sides - 2) % sides)), -wide);
      relief += THREE.MathUtils.clamp(176 * weft.dot(n), -0.59, 0.69);
    }
    return THREE.MathUtils.clamp(relief, -1, 1);
  };
  for (let i = 0; i < position.count; i++) {
    const row = Math.floor(i / sides);
    a.fromBufferAttribute(position, i - Math.min(row, 2) * sides);
    b.fromBufferAttribute(position, i + Math.min(last - row, 2) * sides)
      .sub(a)
      .normalize();
    thread.setXYZ(i, b.x, b.y, b.z);
    if (row < 2 || row > last - 2) continue;
    const panel = sides === SLEEVE_SIDES ? (0.39 - uv.getY(i)) / 0.386 : (uv.getY(i) - 0.405) / 0.59;
    // Keep the changing relief of the forearm almost to the cuff.
    // The final rings turn under the glove and have their own ribbing.
    const fade =
      sides === SLEEVE_SIDES
        ? THREE.MathUtils.smoothstep(panel, 0.845, 0.9)
        : THREE.MathUtils.smoothstep(panel, 0.42, 0.54);
    const mask = THREE.MathUtils.smoothstep(panel, 0.04, 0.18) * (1 - fade);
    pleats.setXY(i, mask * depth(i, position, normal), mask * depth(i, bent, bentNormal));
  }
  cloth.setAttribute("silkWarp", thread);
  cloth.setAttribute("silkPleat", pleats);
}

// Two quadrature shapes carry a shallow travelling wave from the shoulder
// blades towards the tucked waist. Use replay time through the run-out.
export function fillJacket(
  weights: number[],
  speed: number,
  time: number,
  seed: number,
  wind?: THREE.Vector3,
  yaw = 0
) {
  // Project the wind into the moving saddle frame. Keep the running clock
  // independent of gusts so a small change of airspeed cannot skip a wave.
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const along = wind ? wind.x * c - wind.z * s : 0;
  const cross = wind ? wind.x * s + wind.z * c : 0;
  const relative = Math.hypot(speed - along, cross);
  const pressure = THREE.MathUtils.smoothstep(relative, 3, 17);
  const phase = 26 * time + (seed % 73) + 0.52 * Math.sin(6.7 * time + (seed % 41));
  weights[1] = pressure * Math.sin(phase);
  weights[2] = pressure * Math.cos(phase);
  weights[3] = (pressure * cross) / Math.max(3, relative);
}

export function armholeVertex(side: number, i: number) {
  const d = Math.min(i, SLEEVE_SIDES - i);
  const dx = Math.min(d, span, 4 * span - d) * (i < 4 * span ? -1 : 1);
  const dy = THREE.MathUtils.clamp(2 * span - d, -span, span);
  return (centreRow + dy) * BREECHES_SIDES + column(side) + dx;
}

export function cutArmholes(torso: THREE.BufferGeometry) {
  const triangles: number[] = [];
  const index = torso.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    const row = Math.floor(Math.min(a, b, c) / BREECHES_SIDES);
    const x = Math.min(a % BREECHES_SIDES, b % BREECHES_SIDES, c % BREECHES_SIDES) + 0.5;
    if (Math.abs(row + 0.5 - centreRow) < span && (Math.abs(x - column(1)) < span || Math.abs(x - column(-1)) < span))
      continue;
    triangles.push(a, b, c);
  }
  torso.setIndex(triangles);

  // Sample the original curved surface along an oval instead of pulling a
  // sleeve around four sharp corners. Keep both shoulders symmetrical.
  const pos = torso.getAttribute("position");
  const uncut = pos.clone();
  const v = new THREE.Vector3(),
    neighbour = new THREE.Vector3();
  for (const side of [-1, 1]) {
    for (let i = 0; i < SLEEVE_SIDES; i++) {
      const angle = (2 * Math.PI * i) / SLEEVE_SIDES;
      const x = column(side) - span * Math.sin(angle) - 0.44 * side;
      // The arm socket lies nearer the collar. A round opening left a
      // loose crescent hanging below the back of the deltoid on extension.
      const up = Math.cos(angle);
      const y = centreRow + span * up + 0.42 * Math.min(0, up) ** 2;
      v.setScalar(0);
      for (let r = Math.floor(y); r <= Math.floor(y) + 1; r++) {
        for (let j = Math.floor(x); j <= Math.floor(x) + 1; j++) {
          const blend = (1 - Math.abs(j - x)) * (1 - Math.abs(r - y));
          v.addScaledVector(neighbour.fromBufferAttribute(uncut, r * BREECHES_SIDES + j), blend);
        }
      }
      pos.setXYZ(armholeVertex(side, i), v.x, v.y, v.z);
    }
  }
}

/** Form the jacket on a crouched back. The hem is tucked into the
 * breeches and the armholes must stay matched as the reach changes.
 * Keep the last three intervals for the shoulders and the collar. */
export function cutJacket(seed: number) {
  const jacket = contour(
    [
      // Continue the curve of the pelvis over the lumbar spine and
      // round it into the shoulder blades. Keep the abdomen off the knees.
      JACKET_HEM,
      [-0.123, 0.13, -0.081, 0.151],
      [-0.094, 0.136, -0.085, 0.146],
      [-0.054, 0.144, -0.096, 0.144],
      [0.007, 0.156, -0.109, 0.154],
      [0.065, 0.16, -0.117, 0.16],
      [0.15, 0.139, -0.111, 0.165],
      [0.19, 0.105, -0.097, 0.138],
      [0.235, 0.059, -0.068, 0.072],
    ],
    BREECHES_SIDES
  ).rotateZ(Math.PI / 2);
  const { position, normal, uv } = jacket.attributes;
  const loose = position.clone(),
    leeward = position.clone();
  const waves = [position.clone(), position.clone()];
  const { smoothstep } = THREE.MathUtils;
  const phase = (seed % 73) * 0.086;
  const bump = (d: number, width: number) => Math.exp(-((d / width) ** 2));
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    const around = (i % BREECHES_SIDES) / BREECHES_SIDES;
    const height = THREE.MathUtils.clamp((y - JACKET_HEM[0]) / (0.235 - JACKET_HEM[0]), 0, 1);
    uv.setXY(i, around, 0.405 + 0.59 * height);
    const waist = smoothstep(y, -0.14, -0.113) * bump(y + 0.091, 0.052);
    const back = smoothstep(-x, -0.01, 0.11);
    const flank = smoothstep(Math.abs(z), 0.063, 0.142);
    const blades = back * bump(y - 0.1, 0.102) * bump(Math.abs(z) - 0.086, 0.063);
    // The yoke rides over the shoulder blade, filling the hollow behind
    // the sleeve cap. Let the free fold below it run out at that seam.
    const yoke = flank * bump(y - 0.149, 0.069) * smoothstep(-x, -0.026, 0.085);
    const spine = back * bump(y - 0.072, 0.108) * bump(z, 0.032);
    // Short gathers above the belt. The seam stops them crossing the
    // abdomen, where the cloth is pulled taut against the thigh.
    const gather = waist * (back + 0.73 * flank);
    const fold = y + 0.103 - 0.01 * Math.sin(28 * z + phase) + 0.13 * x;
    const belt = gather * (1 - 0.64 * back) * (0.008 + 0.006 * bump(fold, 0.018) - 0.003 * bump(fold - 0.023, 0.015));
    // A pair of diagonal folds run from the back of each sleeve to
    // the opposite flank. The deeper return sits below the raised edge.
    const bias = y - 0.53 * z + 0.012 * Math.sin(21 * z + phase);
    const cross = y + 0.43 * z - 0.059;
    const cloth = (0.72 * back + flank) * smoothstep(y, -0.122, -0.06) * (1 - smoothstep(y, 0.055, 0.169));
    const ridge =
      0.008 * bump(bias, 0.024) -
      0.005 * bump(bias + 0.029, 0.017) +
      0.006 * bump(cross, 0.028) -
      0.003 * bump(cross - 0.028, 0.014);
    // A shallow roll at the rear of the sleeve falls diagonally into the
    // doubled layer over the waistband. Keep the leading shoulder taut.
    const flankLine = y - 0.01 + 0.51 * x + 0.014 * Math.cos(26 * z + phase);
    const drape = 0.015 * bump(flankLine, 0.032) - 0.007 * bump(flankLine + 0.039, 0.02);
    // A bias-cut panel pulls towards the rear armhole on each side.
    // Its raised edge stops at the tuck instead of crossing the back.
    const dart = y + 0.07 + 0.58 * x + 0.012 * Math.sin(21 * z + phase);
    const fullness = flank * smoothstep(y, -0.12, -0.068) * (1 - smoothstep(y, -0.001, 0.073));
    const lap = 0.012 * bump(dart, 0.025) - 0.006 * bump(dart - 0.027, 0.018);
    const depth =
      0.016 * blades +
      0.013 * yoke -
      0.008 * spine +
      1.21 * belt +
      cloth * (ridge + flank * drape * (1 - yoke)) +
      fullness * lap;
    const px = x + normal.getX(i) * depth,
      py = y + normal.getY(i) * depth,
      pz = z + normal.getZ(i) * depth;
    position.setXYZ(i, px, py, pz);
    // Ease the fabric as the hands come back. The motion vanishes
    // below the lowest row of the armholes, before cutting them.
    const give =
      (1 - smoothstep(y, 0.006, 0.065)) *
      (gather * 0.004 * Math.sin(107 * fold) +
        cloth * (0.003 + 0.008 * bump(bias + 0.016, 0.026) - 0.005 * bump(cross, 0.022)) +
        fullness * (0.005 * bump(dart - 0.012, 0.02) - 0.003 * bump(dart + 0.018, 0.014)));
    loose.setXYZ(i, px + normal.getX(i) * give, py + normal.getY(i) * give, pz + normal.getZ(i) * give);
  }
  cutArmholes(jacket);
  // Carry the newly cut shoulder rings into the flexed shape as well.
  for (const side of [-1, 1]) {
    for (let i = 0; i < SLEEVE_SIDES; i++) {
      const j = armholeVertex(side, i);
      loose.setXYZ(j, position.getX(j), position.getY(j), position.getZ(j));
    }
  }
  computeVertexNormals(jacket);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i);
    const billow = smoothstep(-x, -0.018, 0.097) * smoothstep(y, -0.139, -0.073) * (1 - smoothstep(y, 0.004, 0.058));
    const wave = 52 * y + 21 * z + 1.1 * Math.sin(27 * z + phase);
    const height = 0.0075 * billow * (0.73 + 0.27 * Math.cos(29 * x - 19 * z));
    // Pressure flattens the windward panel and lifts the opposite side.
    // The same envelope pins the hem, shoulder seams and collar in place.
    const drift = billow * (0.009 + 0.005 * Math.sin(wave * 0.67)) * normal.getZ(i);
    leeward.setXYZ(i, x + normal.getX(i) * drift, y + normal.getY(i) * drift, z + normal.getZ(i) * drift);
    for (let k = 0; k < waves.length; k++) {
      const lift = height * (k === 0 ? Math.cos(wave) : Math.sin(wave));
      waves[k].setXYZ(i, x + normal.getX(i) * lift, y + normal.getY(i) * lift, z + normal.getZ(i) * lift);
    }
  }
  jacket.morphAttributes.position = [loose, ...waves, leeward];
  jacket.morphAttributes.normal = jacket.morphAttributes.position.map(shape => {
    jacket.setAttribute("position", shape);
    computeVertexNormals(jacket);
    return normal.clone();
  });
  jacket.setAttribute("position", position);
  computeVertexNormals(jacket);
  layWarp(jacket, BREECHES_SIDES);
  return jacket;
}

/** Form a sleeve cap between the armhole and the upper arm. Both the cut and
 * its first ring follow the chest exactly. The arm takes up the weight below
 * the shoulder so the print can stretch without opening a gap at the seam. */
export function sewSleeve(torso: THREE.Mesh, sleeve: THREE.BufferGeometry, chest: THREE.Bone, side: number, seed = 0) {
  torso.updateMatrix();
  chest.updateMatrix();
  const body = torso.geometry.getAttribute("position");
  const bodyNormal = torso.geometry.getAttribute("normal");
  const bodyFrame = new THREE.Matrix3().getNormalMatrix(
    new THREE.Matrix4().multiplyMatrices(chest.matrix, torso.matrix)
  );
  const arm = sleeve.getAttribute("position");
  const end = 4 * 3; // Three rows per interval, ending 29% along the humerus.
  const start = new THREE.Vector3(),
    control = new THREE.Vector3(),
    target = new THREE.Vector3();
  const tangent = new THREE.Vector3(),
    p = new THREE.Vector3(),
    crown = new THREE.Vector3();
  for (let i = 0; i < SLEEVE_SIDES; i++) {
    const angle = (2 * Math.PI * i) / SLEEVE_SIDES;
    const outer = side * Math.sin(angle),
      up = Math.cos(angle);
    const j = armholeVertex(side, i);
    start.fromBufferAttribute(body, j).applyMatrix4(torso.matrix).applyMatrix4(chest.matrix);
    const rear = THREE.MathUtils.smoothstep(-up, -0.25, 0.89) * THREE.MathUtils.smoothstep(outer, 0.06, 0.78);
    control
      .set(
        0.004 - 0.124 * outer - 0.014 * Math.max(0, outer),
        0.482 + 0.097 * up - 0.021 * rear,
        side * (0.19 + 0.064 * outer + 0.016 * up)
      )
      .applyMatrix4(chest.matrix);
    target.fromBufferAttribute(arm, end * SLEEVE_SIDES + i);
    // The inside of the cap must not turn back towards the shoulder.
    // Keep the crown over the deltoid but guide the underarm directly
    // into the next sleeve ring, using its tangent for the last handle.
    const outside = THREE.MathUtils.smoothstep(outer, -0.8, 0.26);
    tangent.fromBufferAttribute(arm, (end + 1) * SLEEVE_SIDES + i).sub(target);
    tangent.multiplyScalar(-1.48 - 2.77 * outside).add(target);
    tangent.add(
      p
        .set(0.004, -0.031 * rear, 0.01 * side)
        .applyQuaternion(chest.quaternion)
        .multiplyScalar(outside)
    );
    // Two separate handles keep the upper cut nearly tangent to the
    // jacket and the lower cut tangent to the humerus. A single handle
    // produced a round cap with a hollow where it met the rider's back.
    crown.fromBufferAttribute(bodyNormal, j).applyNormalMatrix(bodyFrame);
    control.lerp(start, 0.06);
    const lift = p.subVectors(control, start).dot(crown);
    const crownEase = 0.24 + 0.51 * THREE.MathUtils.smoothstep(up, 0.38, 1);
    control.addScaledVector(crown, -crownEase * Math.max(0, lift) * outside);
    control.lerp(p.lerpVectors(start, tangent, 0.55), 1 - outside);
    for (let row = 0; row < end; row++) {
      const t = row / end,
        u = 1 - t;
      p.copy(start)
        .multiplyScalar(u ** 3)
        .addScaledVector(control, 3 * t * u * u)
        .addScaledVector(tangent, 3 * u * t * t)
        .addScaledVector(target, t ** 3);
      // Turn the seam allowance back inside the sleeve. Light catches
      // the raised side of the fold without opening the armhole.
      const welt = (row === 1 ? 0.0016 : row === 2 ? -0.0007 : 0) * (0.74 + 0.26 * up);
      p.z += side * welt;
      arm.setXYZ(row * SLEEVE_SIDES + i, p.x, p.y, p.z);
    }
  }
  computeVertexNormals(sleeve);
  // The sleeve head is cut slightly longer than the armhole. Take up
  // that length in shallow pleats opening towards the outer deltoid.
  // Keep the sewn edge and the more tightly cut underarm smooth.
  const normal = sleeve.getAttribute("normal");
  const bias = 0.4 * Math.sin((seed % 71) + side);
  for (let row = 1; row < end; row++) {
    const t = row / end;
    for (let col = 0; col < SLEEVE_SIDES; col++) {
      const a = (2 * Math.PI * col) / SLEEVE_SIDES;
      const outer = THREE.MathUtils.smoothstep(side * Math.sin(a), -0.49, 0.58);
      const phase = 5 * a + side * (3.3 * t + 0.72 * Math.sin(3 * a) + bias);
      const draw = 0.5 + 0.5 * Math.cos(phase);
      // The upper half of the cap takes a little extra cloth at the seam.
      // A narrow return tapers diagonally into the front of the shoulder.
      const pull = t - 0.45 + 0.34 * Math.cos(a) + 0.045 * bias;
      const fold = Math.exp(-((pull / 0.17) ** 2)) - 0.75 * Math.exp(-(((pull - 0.17) / 0.12) ** 2));
      const depth = (0.011 * draw ** 3 - 0.0054 * Math.sin(phase) + 0.0054 * fold) * outer * Math.sin(t * Math.PI);
      const i = row * SLEEVE_SIDES + col;
      p.fromBufferAttribute(arm, i).addScaledVector(tangent.fromBufferAttribute(normal, i), depth);
      arm.setXYZ(i, p.x, p.y, p.z);
    }
  }
  computeVertexNormals(sleeve);
}

/** Gather a little extra cloth on the outside of the upper arm as the
 * elbow bends. Bake both silhouettes before splitting the print seam, so
 * normals and shadows follow the cloth and the armhole stays sewn shut. */
export function gatherSleeve(sleeve: THREE.BufferGeometry, side: number, seed: number) {
  const { position, normal, uv } = sleeve.attributes;
  const bent = sleeve.clone();
  const target = bent.attributes.position;
  const phase = (seed % 29) * 0.13;
  const p = new THREE.Vector3(),
    n = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const s = (0.39 - uv.getY(i)) / 0.386;
    if (s <= 0.16 || s >= 0.56) continue;
    const a = 2 * Math.PI * uv.getX(i);
    const exposed = THREE.MathUtils.smoothstep(side * Math.sin(a), -0.47, 0.62);
    const loose = exposed * THREE.MathUtils.smoothstep(s, 0.16, 0.27) * (1 - THREE.MathUtils.smoothstep(s, 0.32, 0.56));
    const fold = 32 * s + 1.8 * Math.cos(a + 6 * s) + phase;
    // Leave a short diagonal ridge below the shoulder, where the cloth
    // comes free of the seam before being pulled tight over the biceps.
    const bias = s - 0.31 - 0.053 * Math.cos(a) + 0.016 * Math.sin(phase + 2.0 * a);
    const edge = Math.exp(-((bias / 0.032) ** 2));
    const dart = Math.exp(-(((bias + 0.042) / 0.024) ** 2));
    n.fromBufferAttribute(normal, i);
    // The loose panel bridges the biceps, then turns inward as it reaches
    // the elbow. The two ridges converge on the underarm seam.
    const pleat = s - 0.402 + 0.061 * Math.cos(a) + 0.009 * Math.sin(2 * a + phase);
    const tuck = Math.exp(-((pleat / 0.02) ** 2));
    const roll = Math.exp(-(((pleat + 0.028) / 0.024) ** 2));
    // A lengthwise fold runs between the two darts. Its leading edge
    // rolls outward as the elbow comes back under the rider.
    const grain = Math.cos(a) + 1.95 * (s - 0.32) + 0.12 * Math.sin(phase);
    const bow = Math.exp(-((grain / 0.31) ** 2));
    const trough = Math.exp(-(((grain - 0.33) / 0.24) ** 2));
    // A second, shorter fold fans away behind the deltoid. The elbow
    // drawing back takes tension off its tip but lifts its rolled edge.
    const spur = Math.cos(a) + 0.62 - 1.52 * (s - 0.26) + 0.076 * Math.cos(phase + side);
    const returnEdge = Math.exp(-((spur / 0.24) ** 2)) - 0.64 * Math.exp(-(((spur - 0.23) / 0.19) ** 2));
    p.fromBufferAttribute(position, i).addScaledVector(
      n,
      loose *
        (0.009 +
          0.001 * Math.cos(fold) +
          0.009 * edge -
          0.004 * dart +
          0.006 * roll -
          0.005 * tuck +
          0.01 * bow -
          0.006 * trough +
          0.007 * returnEdge)
    );
    position.setXYZ(i, p.x, p.y, p.z);
    // A bent arm shortens the span. Relax the long ridge on the biceps
    // and return the spare length to the two diagonal folds.
    const slack =
      0.3 + 0.5 * edge - 0.5 * dart + 0.6 * roll - 0.5 * tuck - 0.4 * bow + 0.2 * trough + 0.39 * returnEdge;
    // The two folds share at most a centimetre of ease where they meet.
    p.addScaledVector(n, 0.01 * loose * Math.tanh(slack));
    target.setXYZ(i, p.x, p.y, p.z);
  }
  computeVertexNormals(sleeve);
  computeVertexNormals(bent);
  sleeve.morphAttributes.position = [target];
  sleeve.morphAttributes.normal = [bent.attributes.normal];
  bent.dispose();
}
