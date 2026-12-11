import * as THREE from "three";
import type { JockeyArticulation } from "./jockeyPose";

/** Circumferential samples in the jacket hem and both trouser legs. Keeping
 * these counts equal lets the pelvic panel use the real garment boundaries. */
export const BREECHES_SIDES = 28;

/** A single indexed trouser shell. The lower rim of the pelvis opens into
 * two legs at one shared crotch seam, much like the gusset in riding breeches. */
export function makeBreeches(
  rig: JockeyArticulation, torso: THREE.Mesh, thighs: readonly THREE.BufferGeometry[],
) {
  const sides = BREECHES_SIDES, half = sides / 2;
  const movable: number[] = [];
  const positions: number[] = [], uv: number[] = [], bones: number[] = [], weights: number[] = [], faces: number[] = [];
  const chestBone = rig.bones.indexOf(rig.chest), pelvisBone = rig.bones.indexOf(rig.hips);
  const hip = rig.hips.position;
  const v = new THREE.Vector3();
  function vertex(p: THREE.Vector3, bone: number, second = bone, blend = 0, relax = 1) {
    const id = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    movable.push(relax);
    uv.push(0, 0); // The breeches material uses object-space woven fabric.
    bones.push(bone, second, 0, 0);
    weights.push(1 - blend, blend, 0, 0);
    return id;
  }
  function ring(point: (i: number) => number) {
    return Array.from({length: sides}, (_, i) => point(i));
  }
  function sew(a: number[], b: number[], reverse = false) {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (reverse) faces.push(a[i], b[i], a[j], a[j], b[i], b[j]);
      else faces.push(a[i], a[j], b[i], a[j], b[j], b[i]);
    }
  }
  const at = (index: number) => new THREE.Vector3().fromArray(positions, 3 * index);
  const garment = torso.geometry.getAttribute("position");
  torso.updateMatrix();
  rig.chest.updateMatrix();
  const torsoMatrix = new THREE.Matrix4().multiplyMatrices(rig.chest.matrix, torso.matrix);
  const hem = ring(i => vertex(v.fromBufferAttribute(garment, i).applyMatrix4(torsoMatrix), chestBone, chestBone, 0, 0));
  const insideJacket = ring(i => {
    // An overlap turned under the jacket also hides the subpixel join in a
    // distant broadcast or shadow pass, without changing the outer seam.
    v.fromBufferAttribute(garment, i); v.x *= 0.965; v.z *= 0.965; v.y += 0.017;
    return vertex(v.applyMatrix4(torsoMatrix), chestBone, chestBone, 0, 0);
  });
  sew(insideJacket, hem, true);

  const seatProfile = (i: number) => {
    const a = 2 * Math.PI * i / sides, rear = Math.cos(a), lateral = Math.sin(a);
    return new THREE.Vector3(hip.x + 0.022 - 0.095 * rear + 0.016 * Math.abs(lateral),
      hip.y - 0.032 - 0.056 * rear + 0.018 * Math.abs(lateral), hip.z + 0.158 * lateral);
  };
  // Just below the hem, follow the torso axis before rounding over the hips.
  // Otherwise the outer thigh can double back across the side of the jacket
  // when the rider lies almost horizontal over the withers.
  let last = ring(i => {
    v.fromBufferAttribute(garment, i);
    v.y -= 0.012;
    return vertex(v.applyMatrix4(torsoMatrix), chestBone, chestBone, 0, 0.22);
  });
  sew(hem, last, true);
  const welt = last;
  // Shape the gluteal mass as one continuous ring from the outset. Its back
  // projects behind the waistband while its front tapers toward the groin.
  for (let row = 1; row <= 5; row++) {
    const t = row / 5, curve = Math.sin(Math.PI * t);
    const next = ring(i => {
      const a = 2 * Math.PI * i / sides, rear = Math.cos(a);
      v.lerpVectors(at(welt[i]), seatProfile(i), t);
      v.x -= curve * (0.010 + 0.052 * Math.max(rear, 0));
      v.y += curve * (0.007 + 0.018 * Math.max(rear, 0));
      v.z += curve * 0.013 * Math.sin(a);
      return vertex(v, chestBone, pelvisBone, THREE.MathUtils.smootherstep(t, 0, 1));
    });
    sew(last, next, true);
    last = next;
  }
  const seat = last;
  // Both legs reference these exact vertices. There are no coincident,
  // independently weighted copies to separate when the hips roll into a bend.
  const back = at(seat[0]), front = at(seat[half]);
  const crotch = [seat[0]];
  for (let i = 1; i < half; i++) {
    const t = i / half;
    v.lerpVectors(back, front, t);
    v.y -= 0.102 * Math.sin(t * Math.PI);
    crotch.push(vertex(v, pelvisBone));
  }
  crotch.push(seat[half]);

  for (const [sideIndex, limb] of rig.sides.entries()) {
    const thigh = thighs[sideIndex], leg = rig.bones.indexOf(limb.hip);
    const thighAxis = new THREE.Vector3().subVectors(limb.knee.position, limb.hip.position).normalize();
    const pos = thigh.getAttribute("position"), idx = thigh.getAttribute("skinIndex"), w = thigh.getAttribute("skinWeight");
    let opening = ring(i => {
      const outer = limb.side === 1 ? i <= half : i >= half;
      if (outer) return seat[(half - i + sides) % sides];
      return crotch[Math.abs(i - half)];
    });
    const starts = opening.map(at);
    const ends = starts.map((_, i) => new THREE.Vector3().fromBufferAttribute(pos, i));
    const controls = ends.map(end => end.clone().addScaledVector(thighAxis, -0.095));
    for (let row = 1; row < 6; row++) {
      const t = row / 6, u = 1 - t;
      const next = ring(i => {
        v.copy(starts[i]).multiplyScalar(u * u)
          .addScaledVector(controls[i], 2 * u * t).addScaledVector(ends[i], t * t);
        return vertex(v, pelvisBone, leg, THREE.MathUtils.smootherstep(t, 0, 1));
      });
      sew(opening, next);
      opening = next;
    }
    const offset = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      vertex(v.fromBufferAttribute(pos, i), idx.getX(i), idx.getY(i), w.getY(i),
        1 - THREE.MathUtils.smootherstep(Math.floor(i / sides), 0, 5));
    }
    sew(opening, ring(i => offset + i));
    for (const index of thigh.getIndex()!.array) faces.push(offset + index);
  }
  // Relax only the sewn hip panel and the top of the thigh. Averaging across
  // the shared crotch rounds the gluteal fold into the leg in three dimensions.
  // Hold the jacket seam, tucked overlap, knees and boot cuffs in place.
  const neighbours = movable.map(() => new Set<number>());
  for (let i = 0; i < faces.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = faces[i + k], b = faces[i + (k + 1) % 3];
      neighbours[a].add(b); neighbours[b].add(a);
    }
  }
  const active = movable.flatMap((amount, index) => amount > 0 ? [index] : []);
  const nextPositions = positions.slice();
  for (let iteration = 0; iteration < 24; iteration++) {
    for (const i of active) {
      let x = 0, y = 0, z = 0;
      for (const j of neighbours[i]) {
        x += positions[3 * j]; y += positions[3 * j + 1]; z += positions[3 * j + 2];
      }
      const count = neighbours[i].size, t = 0.52 * movable[i], offset = 3 * i;
      nextPositions[offset] = THREE.MathUtils.lerp(positions[offset], x / count, t);
      nextPositions[offset + 1] = THREE.MathUtils.lerp(positions[offset + 1], y / count, t);
      nextPositions[offset + 2] = THREE.MathUtils.lerp(positions[offset + 2], z / count, t);
    }
    for (const i of active) for (let k = 0; k < 3; k++) positions[3 * i + k] = nextPositions[3 * i + k];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bones, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  g.setIndex(faces);
  g.computeVertexNormals();
  return g;
}
