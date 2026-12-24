import * as THREE from "three";
import { layWarp, SLEEVE_SIDES } from "./jockeySilks";
import { computeVertexNormals } from "./vertexNormals";

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

// Ease the one-row kinks between neighbouring darts. Work on each shape
// once, before computing normals. The rows are not equally spaced at the
// elbow, so use the cut length to place the point along the thread.
function easeSleeve(position: Attribute, uv: Attribute) {
  const sides = SLEEVE_SIDES;
  const source = position.clone();
  const point = new THREE.Vector3(),
    warp = new THREE.Vector3(),
    adjacent = new THREE.Vector3();
  for (let i = sides * 3; i < position.count - sides; i++) {
    const t = THREE.MathUtils.smoothstep(uv.getY(i), 0.04, 0.062);
    if (!t) continue;
    const before = uv.getY(i - sides),
      after = uv.getY(i + sides);
    const fraction = (before - uv.getY(i)) / Math.max(1e-6, before - after);
    warp.fromBufferAttribute(source, i - sides).lerp(adjacent.fromBufferAttribute(source, i + sides), fraction);
    const left = i % sides === 0 ? i + sides - 1 : i - 1;
    const right = (i + 1) % sides === 0 ? i + 1 - sides : i + 1;
    point
      .fromBufferAttribute(source, i)
      .multiplyScalar(1 - 0.64 * t)
      .addScaledVector(warp, 0.39 * t)
      .addScaledVector(adjacent.fromBufferAttribute(source, left), 0.125 * t)
      .addScaledVector(adjacent.fromBufferAttribute(source, right), 0.125 * t);
    // On the short side of the bend, neighbouring rows of a swept
    // ellipse can reverse order as the hand comes back. Let the cloth
    // bridge the inside corner instead of following every cross section.
    const along = (0.39 - uv.getY(i)) / 0.386;
    const crook =
      THREE.MathUtils.smoothstep(Math.cos(uv.getX(i) * Math.PI * 2), 0.08, 0.79) *
      (1 - THREE.MathUtils.smoothstep(Math.abs(along - 0.61), 0.025, 0.089));
    if (crook && i + 3 * sides < position.count) {
      const prior = i - 3 * sides,
        next = i + 3 * sides;
      const f = (uv.getY(prior) - uv.getY(i)) / Math.max(1e-6, uv.getY(prior) - uv.getY(next));
      warp.fromBufferAttribute(source, prior).lerp(adjacent.fromBufferAttribute(source, next), f);
      point.lerp(warp, 0.68 * crook);
    }
    position.setXYZ(i, point.x, point.y, point.z);
  }
}

/** Continue the upper arm's gathered shape around the bent elbow. The silk
 * stretches over the point of the elbow and folds on the inside. The print
 * coordinates measure distance along the sleeve from the shoulder seam. */
export function shapeElbow(sleeve: THREE.BufferGeometry, side: -1 | 1) {
  const { position, normal, uv } = sleeve.attributes;
  const [bent] = sleeve.morphAttributes.position!;
  const [bentNormal] = sleeve.morphAttributes.normal!;
  const point = new THREE.Vector3(),
    n = new THREE.Vector3();
  const { smoothstep } = THREE.MathUtils;
  const fold = (d: number) => 0.009 * Math.exp(-((d / 0.026) ** 2)) - 0.005 * Math.exp(-(((d - 0.031) / 0.018) ** 2));
  for (let i = 0; i < position.count; i++) {
    const along = (0.39 - uv.getY(i)) / 0.386;
    const span = smoothstep(along, 0.36, 0.51) * (1 - smoothstep(along, 0.68, 0.88));
    const forearm = smoothstep(along, 0.695, 0.79) * (1 - smoothstep(along, 0.842, 0.904));
    const cuff = smoothstep(along, 0.856, 0.914) * (1 - smoothstep(along, 0.921, 0.938));
    if (!span && !forearm && !cuff) continue;
    const a = uv.getX(i) * 2 * Math.PI;
    const across = side * Math.sin(a);
    const acrossBend = Math.cos(a);
    const inside = smoothstep(acrossBend, -0.86, 0.72);
    // The folds fan from the crook across the side of the sleeve, becoming
    // wider and shallower towards the ulna. Keep its point rounded.
    const phase = (along - 0.596) * (53 + inside * 26) + 2.4 * across;
    const tuck = (0.5 + 0.5 * Math.cos(phase)) ** 3;
    const ridge = (0.5 + 0.5 * Math.cos(phase + 1.87)) ** 2;
    // The rounded centreline clears the crook, but passes in front of
    // the olecranon. Keep the point of the elbow just under the taut
    // back panel, with the fuller part of the forearm below it.
    const pointOfElbow =
      smoothstep(-acrossBend, 0.13, 0.94) * Math.exp(-(((along - 0.612 + 0.016 * across) / 0.077) ** 2));
    const radius = Math.exp(-(((along - 0.722 + 0.04 * acrossBend) / 0.071) ** 2));
    // Even with the reins extended the rider keeps a bend in each arm.
    // Carry two folded edges out of the crook, on opposite biases. Avoid
    // adding bulk on the innermost ring, where neighbouring rows meet.
    const elbow = along - 0.597;
    const upper = elbow + 0.082 - 0.059 * acrossBend;
    const lower = elbow - 0.064 + 0.045 * acrossBend;
    const sidePanel = across * across;
    // Lift the outer panel clear of the arm. Leave the seam facing
    // the ribcage snug when the elbow passes close to the knee.
    const outer = smoothstep(across, -0.35, 0.62);
    const gathered = (0.4 + 0.6 * outer) * (fold(upper) + fold(-lower));
    let drape = 0,
      gather = 0;
    if (forearm) {
      // Follow the muscle running diagonally from elbow to thumb. Its
      // rounded belly narrows to a flatter tendon at the wrist.
      const radial = acrossBend + 1.9 * (along - 0.765);
      const tendon = Math.exp(-(((radial - 0.17) / 0.38) ** 2)) - 0.56 * Math.exp(-(((radial + 0.29) / 0.29) ** 2));
      const roll = along - 0.79 - 0.057 * acrossBend + 0.014 * across;
      const wrist = along - 0.861 + 0.046 * acrossBend;
      const returnEdge = fold(-0.87 * wrist) * smoothstep(across, -0.3, 0.75);
      drape = forearm * (outer * (0.0038 * tendon + 0.63 * fold(0.79 * roll)) + 0.34 * returnEdge);
      // On the draw, the long ridge goes slack and the diagonal return
      // near the cuff lifts. Both shapes meet before the glove binding.
      gather = forearm * (0.73 * returnEdge - 0.0024 * outer * tendon);
    }
    if (cuff) {
      // The elastic holds the final gathers even on an outstretched arm.
      const fan = 7 * a - 7.4 * along + Math.sin(2 * a + 7 * along);
      drape += cuff * (0.0014 * Math.cos(fan - 1.26) - 0.0011 * Math.cos(fan));
    }
    // Slack caught by the inside of the hinge doubles back over the
    // pronated forearm. Its narrow end disappears below the elbow.
    const bias = along - 0.71 + 0.074 * acrossBend - 0.013 * across;
    const returnFold = 0.55 * fold(bias) * smoothstep(across, 0, 0.82);
    const crook = smoothstep(acrossBend, 0.15, 0.8) * Math.exp(-((elbow / 0.062) ** 2));
    // Carry the flatter side panels over the ends of the humerus.
    // Tight folds on either side should not pinch the whole joint.
    const hinge = sidePanel * Math.exp(-(((along - 0.607) / 0.057) ** 2));
    const slack =
      span *
        ((0.28 + 0.72 * sidePanel) * (0.0027 + gathered + 0.0013 * Math.cos(phase)) +
          (0.003 + 0.003 * radius) * outer +
          returnFold +
          0.0095 * pointOfElbow +
          0.006 * hinge -
          0.004 * crook) +
      drape;
    point.fromBufferAttribute(position, i).addScaledVector(n.fromBufferAttribute(normal, i), slack);
    position.setXYZ(i, point.x, point.y, point.z);
    const press = 0.008 * pointOfElbow + inside * (0.005 * ridge - 0.004 * tuck);
    const compression = Math.tanh((gathered + returnFold) / 0.008);
    const displacement =
      slack + span * THREE.MathUtils.lerp(press, 0.001 + 0.008 * compression, sidePanel * outer) + gather;
    point.fromBufferAttribute(bent, i).addScaledVector(n.fromBufferAttribute(bentNormal, i), displacement);
    bent.setXYZ(i, point.x, point.y, point.z);
  }
  easeSleeve(position, uv);
  easeSleeve(bent, uv);
  computeVertexNormals(sleeve);
  const shape = new THREE.BufferGeometry();
  shape.setIndex(sleeve.index);
  shape.setAttribute("position", bent);
  computeVertexNormals(shape);
  const flexed = shape.getAttribute("normal");
  // A single draw combines both sleeves. Each target leaves the opposite
  // sleeve in its rest pose, so the two elbows can take up slack separately.
  sleeve.morphAttributes.position = side < 0 ? [bent, position] : [position, bent];
  sleeve.morphAttributes.normal = side < 0 ? [flexed, normal] : [normal, flexed];
  layWarp(sleeve, SLEEVE_SIDES, side < 0 ? 0 : 1);
  shape.dispose();
}
