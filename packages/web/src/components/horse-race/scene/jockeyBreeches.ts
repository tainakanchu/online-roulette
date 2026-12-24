import * as THREE from "three";
import type { JockeyArticulation } from "./jockeyPose";
import { computeVertexNormals } from "./vertexNormals";

/** Circumferential samples in the jacket hem and both trouser legs. Keeping
 * these counts equal lets the pelvic panel use the real garment boundaries. */
export const BREECHES_SIDES = 28;

// The waistband sits above the hip on the spine. The pelvis must keep
// its own volume under the tucked jacket even at full forward flexion.
export const JACKET_HEM: [number, number, number, number] = [-0.142, 0.125, -0.078, 0.15];

/** Close over the kneecap, roll out just above the top of the boot,
 * then tuck inside. A ring centred on the joint itself makes a point. */
export function breechesCut(hip: THREE.Vector3, knee: THREE.Vector3, ankle: THREE.Vector3) {
  const bend = new THREE.QuadraticBezierCurve3(knee.clone().lerp(hip, 0.22), knee, knee.clone().lerp(ankle, 0.16));
  const thigh = (t: number, depth: number, width: number) => ({
    centre: hip.clone().lerp(knee, t),
    depth,
    width,
    distal: 0,
  });
  const patella = (t: number, depth: number, width: number) => ({
    centre: bend.getPoint(t),
    depth,
    width,
    distal: THREE.MathUtils.smoothstep(t, -0.08, 1.07),
  });
  return [
    thigh(0.34, 0.112, 0.097),
    thigh(0.48, 0.102, 0.088),
    thigh(0.67, 0.087, 0.076),
    patella(0, 0.077, 0.07),
    patella(0.2, 0.073, 0.067),
    patella(0.4, 0.072, 0.065),
    patella(0.6, 0.072, 0.064),
    patella(0.74, 0.069, 0.063),
    patella(0.88, 0.07, 0.069),
    patella(1, 0.057, 0.058),
    { centre: knee.clone().lerp(ankle, 0.24), depth: 0.051, width: 0.05, distal: 1 },
  ];
}

/** The inside of a tightly bent knee turns through a smaller radius
 * than the leg itself. Bridge that fold without reversing the sweep.
 * Leave the outside of the kneecap and both end rings untouched. */
export function easeKnee(thigh: THREE.BufferGeometry, first: number, last: number) {
  const p = thigh.getAttribute("position");
  const start = new THREE.Vector3(),
    end = new THREE.Vector3(),
    mid = new THREE.Vector3();
  const axis = new THREE.Vector3(),
    target = new THREE.Vector3(),
    point = new THREE.Vector3();
  for (let col = 0; col < BREECHES_SIDES; col++) {
    const inside = -Math.cos((2 * Math.PI * col) / BREECHES_SIDES);
    const blend = THREE.MathUtils.smoothstep(inside, 0.05, 0.68);
    if (!blend) continue;
    const index = (row: number) => BREECHES_SIDES * row + col;
    start.fromBufferAttribute(p, index(first));
    end.fromBufferAttribute(p, index(last));
    axis.subVectors(end, start).normalize();
    mid.fromBufferAttribute(p, index(Math.round((first + last) * 0.5)));
    mid.sub(start);
    mid.addScaledVector(axis, -mid.dot(axis)).clampLength(0, 0.03);
    for (let row = first + 1; row < last; row++) {
      const t = (row - first) / (last - first);
      target.lerpVectors(start, end, t).addScaledVector(mid, 4 * t * (1 - t));
      const i = index(row);
      point.fromBufferAttribute(p, i).lerp(target, blend);
      p.setXYZ(i, point.x, point.y, point.z);
    }
  }
}

/** A single indexed trouser shell. The lower rim of the pelvis opens into
 * two legs at one shared crotch seam, much like the gusset in riding breeches. */
export function makeBreeches(
  rig: JockeyArticulation,
  torso: THREE.Mesh,
  thighs: readonly THREE.BufferGeometry[],
  seed = 0
) {
  const sides = BREECHES_SIDES,
    half = sides / 2;
  const movable: number[] = [];
  const positions: number[] = [],
    uv: number[] = [],
    bones: number[] = [],
    weights: number[] = [],
    faces: number[] = [];
  const chestBone = rig.bones.indexOf(rig.chest),
    pelvisBone = rig.bones.indexOf(rig.hips);
  const hip = rig.hips.position;
  const v = new THREE.Vector3();
  function vertex(p: THREE.Vector3, bone: number, second = bone, blend = 0, relax = 1) {
    const id = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    movable.push(relax);
    uv.push(0, 0);
    bones.push(bone, second, 0, 0);
    weights.push(1 - blend, blend, 0, 0);
    return id;
  }
  function ring(point: (i: number) => number) {
    return Array.from({ length: sides }, (_, i) => point(i));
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
  const hem = ring(i =>
    vertex(v.fromBufferAttribute(garment, i).applyMatrix4(torsoMatrix), chestBone, chestBone, 0, 0)
  );
  const insideJacket = ring(i => {
    // An overlap turned under the jacket also hides the subpixel join in a
    // distant broadcast or shadow pass, without changing the outer seam.
    v.fromBufferAttribute(garment, i);
    v.x *= 0.965;
    v.z *= 0.965;
    v.y += 0.017;
    return vertex(v.applyMatrix4(torsoMatrix), chestBone, chestBone, 0, 0);
  });
  sew(insideJacket, hem, true);

  const seatProfile = (i: number) => {
    const a = (2 * Math.PI * i) / sides,
      rear = Math.cos(a),
      lateral = Math.sin(a);
    // The outseam runs high over the greater trochanter. Turn the panel
    // into the thigh here, well before the lower fold under the seat.
    return new THREE.Vector3(
      hip.x + 0.003 - 0.115 * rear + 0.037 * lateral * lateral,
      hip.y - 0.046 - 0.063 * rear + 0.061 * lateral * lateral,
      hip.z + 0.21 * lateral
    );
  };
  // Just below the hem, follow the torso axis before rounding over the hips.
  // Otherwise the outer thigh can double back across the side of the jacket
  // when the rider lies almost horizontal over the withers.
  let last = ring(i => {
    v.fromBufferAttribute(garment, i);
    v.y -= 0.014;
    v.x *= 1.018;
    v.z *= 1.035;
    return vertex(v.applyMatrix4(torsoMatrix), chestBone, chestBone, 0, 0.1);
  });
  sew(hem, last, true);
  const welt = last;
  const seatRows = [hem, welt];
  // Shape the gluteal mass as one continuous ring from the outset. Its back
  // projects behind the waistband while its front tapers toward the groin.
  // Put more cross sections where the back turns down over the seat.
  // Keep both the jacket and the two leg openings at their sewn size.
  const fullness = Math.sin(seed % 59);
  const rows = 13;
  for (let row = 1; row <= rows; row++) {
    const arc = row / rows;
    const t = arc + 0.033 * Math.sin(2 * Math.PI * arc),
      curve = Math.sin(Math.PI * t);
    const next = ring(i => {
      const a = (2 * Math.PI * i) / sides,
        c = Math.cos(a);
      // Roll smoothly from the back into each side. A clamped cosine
      // leaves a visible ridge directly above the outseam.
      const rear = 0.48 * (c + Math.sqrt(c * c + 0.16));
      v.lerpVectors(at(welt[i]), seatProfile(i), t);
      // Let the back descend below the band before rounding into the
      // thigh. Keep more material over each hip than over the centre seam.
      const hipPad = Math.sin(2 * a) ** 2 * rear;
      v.x -= curve * (0.016 + (0.089 + 0.003 * fullness) * rear + 0.01 * hipPad) * (1.05 - 0.1 * t);
      // Keep the fullest part below the sacrum. The rear panel rises
      // continuously to the tuck instead of forming a shelf behind it.
      v.y += curve * (0.01 + (0.041 - 0.012 * t) * rear - 0.012 * (1 - c * c));
      v.z += curve * (0.018 + 0.003 * fullness - 0.015 * c) * Math.sin(a);
      // Extend the back panel over the turning lumbar spine. At the
      // front, let the hip take over early so it clears the folded thigh.
      const pelvicWeight = THREE.MathUtils.lerp(
        1 - (1 - t) ** 2.4,
        1 - (1 - t * t) ** 3.8,
        0.74 * THREE.MathUtils.smoothstep(c, 0.01, 0.79)
      );
      return vertex(v, chestBone, pelvisBone, pelvicWeight, 0.6);
    });
    sew(last, next, true);
    seatRows.push(next);
    last = next;
  }
  const seat = last;
  // Both legs reference these exact vertices. There are no coincident,
  // independently weighted copies to separate when the hips roll into a bend.
  const back = at(seat[0]),
    front = at(seat[half]);
  const crotch = [seat[0]];
  for (let i = 1; i < half; i++) {
    const t = i / half;
    v.lerpVectors(back, front, t);
    v.y -= 0.102 * Math.sin(t * Math.PI);
    crotch.push(vertex(v, pelvisBone));
  }
  crotch.push(seat[half]);

  const legs: { start: number; end: number }[] = [];
  for (const [sideIndex, limb] of rig.sides.entries()) {
    const thigh = thighs[sideIndex],
      leg = rig.bones.indexOf(limb.hip);
    const thighAxis = new THREE.Vector3().subVectors(limb.knee.position, limb.hip.position).normalize();
    const pos = thigh.getAttribute("position"),
      idx = thigh.getAttribute("skinIndex"),
      w = thigh.getAttribute("skinWeight");
    let opening = ring(i => {
      const outer = limb.side === 1 ? i <= half : i >= half;
      if (outer) return seat[(half - i + sides) % sides];
      return crotch[Math.abs(i - half)];
    });
    const starts = opening.map(at);
    const ends = starts.map((_, i) => new THREE.Vector3().fromBufferAttribute(pos, i));
    const controls = ends.map((end, i) => {
      const a = (2 * Math.PI * i) / sides;
      const outer = Math.max(0, limb.side * Math.sin(a));
      const point = end.clone().addScaledVector(thighAxis, -0.07);
      // Ease forward over the hip bone. In the fold the outside panel
      // spans the two masses instead of pinching back into the groin.
      point.z += limb.side * (0.024 + 0.021 * Math.cos(a)) * outer;
      return point;
    });
    for (let row = 1; row < 6; row++) {
      const t = row / 6,
        u = 1 - t;
      const next = ring(i => {
        v.copy(starts[i])
          .multiplyScalar(u * u)
          .addScaledVector(controls[i], 2 * u * t)
          .addScaledVector(ends[i], t * t);
        return vertex(v, pelvisBone, leg, THREE.MathUtils.smootherstep(t, 0, 1));
      });
      sew(opening, next);
      opening = next;
    }
    const offset = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      vertex(
        v.fromBufferAttribute(pos, i),
        idx.getX(i),
        idx.getY(i),
        w.getY(i),
        1 - THREE.MathUtils.smootherstep(Math.floor(i / sides), 0, 5)
      );
    }
    sew(
      opening,
      ring(i => offset + i)
    );
    legs.push({ start: offset, end: offset + pos.count - sides });
    for (const index of thigh.getIndex()!.array) faces.push(offset + index);
  }
  // Relax only the sewn hip panel and the top of the thigh. Averaging across
  // the shared crotch rounds the gluteal fold into the leg in three dimensions.
  // Hold the jacket seam, tucked overlap, knees and boot cuffs in place.
  const neighbours = movable.map(() => new Set<number>());
  for (let i = 0; i < faces.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = faces[i + k],
        b = faces[i + ((k + 1) % 3)];
      neighbours[a].add(b);
      neighbours[b].add(a);
    }
  }
  const active = movable.flatMap((amount, index) => (amount > 0 ? [index] : []));
  const nextPositions = positions.slice();
  for (let iteration = 0; iteration < 12; iteration++) {
    for (const i of active) {
      let x = 0,
        y = 0,
        z = 0;
      for (const j of neighbours[i]) {
        x += positions[3 * j];
        y += positions[3 * j + 1];
        z += positions[3 * j + 2];
      }
      const count = neighbours[i].size,
        t = 0.52 * movable[i],
        offset = 3 * i;
      nextPositions[offset] = THREE.MathUtils.lerp(positions[offset], x / count, t);
      nextPositions[offset + 1] = THREE.MathUtils.lerp(positions[offset + 1], y / count, t);
      nextPositions[offset + 2] = THREE.MathUtils.lerp(positions[offset + 2], z / count, t);
    }
    for (const i of active) for (let k = 0; k < 3; k++) positions[3 * i + k] = nextPositions[3 * i + k];
  }
  // Flat pattern coordinates in metres. The outseam is tangent to the
  // thigh, not to the world, and stays stitched through the flexed pose.
  const axes = rig.sides.map(limb =>
    new THREE.Vector2(
      limb.knee.position.x - limb.hip.position.x,
      limb.knee.position.y - limb.hip.position.y
    ).normalize()
  );
  const cuts = axes.map((_, which) => ({
    bias: Math.sin((seed % 113) + which * 0.68),
    ease: Math.sin((seed % 59) - which * 0.57),
  }));
  // Signed distances to the outseam, hip dart and thigh fold in metres,
  // plus how much fabric was left to gather. Share the same pattern
  // with the shader to keep the narrow highlights on the shaped cloth.
  const pattern = new THREE.Int16BufferAttribute((positions.length / 3) * 4, 4, true);
  for (let i = 0; i < positions.length / 3; i++) {
    const which = positions[3 * i + 2] < 0 ? 0 : 1;
    const origin = rig.sides[which].hip.position;
    const dx = positions[3 * i] - origin.x,
      dy = positions[3 * i + 1] - origin.y;
    const axis = axes[which];
    const along = dx * axis.x + dy * axis.y;
    const across = dy * axis.x - dx * axis.y;
    // Each leg takes up a little more or less slack along the bias.
    // Warp the cutting pattern once, before both shaping and shading it,
    // so the hip and knee folds stay attached to their raised edges.
    const { bias, ease } = cuts[which];
    const biasCut =
      (0.025 * bias + 0.31 * ease * across) * (1 - THREE.MathUtils.smoothstep(Math.abs(across), 0.055, 0.123));
    uv[2 * i] = along + biasCut * (1 - 2 * THREE.MathUtils.smoothstep(along, 0.1, 0.29));
    uv[2 * i + 1] = across;
    const rise = 1 - THREE.MathUtils.smoothstep(along, -0.025, 0.18);
    const seam =
      across - 0.013 - bias * 0.009 - (0.063 + 0.014 * ease) * rise + 0.008 * Math.sin(13 * along + bias * 0.8);
    const dart =
      along - 0.088 - 0.023 * bias + (0.52 + 0.24 * ease) * across - 0.015 * Math.sin(23 * across + 1.2 * bias);
    const fan = along - 0.156 + 0.026 * ease + (0.87 - 0.31 * bias) * across + 0.01 * Math.sin(22 * across + ease);
    pattern.setXYZW(i, seam, dart, fan, ease);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("breechPattern", pattern);
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(bones, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  g.setIndex(faces);
  computeVertexNormals(g);
  tailorBreeches(g, seatRows, insideJacket, legs);
  return g;
}

/** Work on the joined shell after relaxation so a crease can cross the
 * hip seam. Keep the overlap and the hem itself locked to the jacket. */
function tailorBreeches(
  g: THREE.BufferGeometry,
  seatRows: number[][],
  overlap: number[],
  legs: { start: number; end: number }[]
) {
  const { position, normal, uv, breechPattern } = g.attributes;
  const band = new Float32Array(position.count).fill(0.36);
  const p = new THREE.Vector3(),
    prev = new THREE.Vector3();
  for (let col = 0; col < BREECHES_SIDES; col++) {
    const hem = seatRows[0][col];
    band[hem] = 0;
    band[overlap[col]] = -0.02;
    prev.fromBufferAttribute(position, hem);
    for (let row = 1; row < seatRows.length; row++) {
      const i = seatRows[row][col];
      p.fromBufferAttribute(position, i);
      band[i] = band[seatRows[row - 1][col]] + p.distanceTo(prev);
      prev.copy(p);
    }
  }
  g.setAttribute("hemDistance", new THREE.BufferAttribute(band, 1));
  // Measure along the bent leg from the boot. Carry the signed distance
  // to each fold and the amount of loose cloth in the same attribute,
  // so shading can follow the actual pleats through flexion.
  const cuff = new THREE.Float32BufferAttribute(position.count * 4, 4);
  for (let i = 0; i < position.count; i++) cuff.setXYZW(i, 0.24, 0.16, 0.12, 0);
  for (const leg of legs) {
    for (let col = 0; col < BREECHES_SIDES; col++) {
      let distance = 0;
      const end = leg.end + col;
      // Column zero runs over the patella. The panel is taut there.
      // Behind the knee two diagonal pleats converge as the panel
      // shortens, then soften in the hollow behind the joint.
      const rear = -Math.cos((2 * Math.PI * col) / BREECHES_SIDES);
      const ease = breechPattern.getW(end);
      const slack =
        THREE.MathUtils.smoothstep(rear, -0.48, 0.24) * (1 - 0.48 * THREE.MathUtils.smoothstep(rear, 0.48, 1));
      const lower = 0.064 + 0.009 * ease + (0.021 - 0.006 * ease) * rear;
      const upper = 0.118 - 0.008 * ease - (0.018 - 0.005 * ease) * rear;
      prev.fromBufferAttribute(position, end);
      for (let i = end; i >= leg.start && distance < 0.24; i -= BREECHES_SIDES) {
        p.fromBufferAttribute(position, i);
        distance = Math.min(0.24, distance + p.distanceTo(prev));
        const pinch =
          slack *
          THREE.MathUtils.smoothstep(distance, 0.018, 0.043) *
          (1 - THREE.MathUtils.smoothstep(distance, 0.14, 0.186));
        cuff.setXYZW(i, distance, distance - lower, distance - upper, pinch);
        // The flat thigh pattern doubles back as it rounds the knee.
        // Turn the outseam around that curve on the leg's own section,
        // ending just forward of the side of the boot on both legs.
        const calfSeam = -rear * 0.067 - 0.004 - 0.053 * distance;
        breechPattern.setX(
          i,
          THREE.MathUtils.lerp(calfSeam, breechPattern.getX(i), THREE.MathUtils.smootherstep(distance, 0.079, 0.202))
        );
        prev.copy(p);
      }
    }
  }
  g.setAttribute("cuffDistance", cuff);
  const bump = (d: number, width: number) => Math.exp(-((d / width) ** 2));
  const smooth = THREE.MathUtils.smoothstep;
  const pressed = [position.clone(), position.clone()];
  for (let i = 0; i < position.count; i++) {
    if (band[i] <= 0) continue;
    p.fromBufferAttribute(position, i);
    const a = uv.getX(i),
      b = uv.getY(i);
    const outer = smooth(Math.abs(p.z), 0.114, 0.2);
    const taut = smooth(band[i], 0.022, 0.098);
    // The turned waistband is just proud of the cloth. A shallow
    // diagonal fold sits below it where the rider leans forward.
    const welt = 0.0027 * bump(band[i] - 0.019, 0.014);
    const yoke = band[i] - 0.104 + 0.21 * Math.abs(p.z);
    const shape = 0.0016 * bump(yoke, 0.024) - 0.0017 * bump(yoke - 0.032, 0.023);
    const crease = breechPattern.getY(i),
      ease = breechPattern.getW(i);
    const hip =
      (0.0038 * bump(crease, 0.021) - 0.0029 * bump(crease - 0.023, 0.015)) *
      (0.78 + 0.32 * ease) *
      bump(b - 0.049, 0.051);
    // Stretch over the outer quadriceps and gather above the boot.
    // Let the folds fall away around the point of the knee.
    const thigh = bump(a - 0.207, 0.081) * (0.006 * bump(b - 0.052, 0.042) - 0.003 * bump(b + 0.031, 0.037));
    const fold = a - 0.327 + b * 0.55 + 0.53 * Math.abs(b);
    const knee =
      (0.0041 * bump(fold, 0.02) - 0.0027 * bump(fold + 0.023, 0.013)) *
      (1 - smooth(a, 0.35, 0.395)) *
      smooth(b, -0.065, -0.025) *
      (1 - smooth(b, 0.025, 0.08));
    // The lower fold rolls down over the boot while the upper fold
    // turns towards the thigh. Keep both ridges off the taut front.
    const lower = cuff.getY(i),
      upper = cuff.getZ(i);
    const gathered =
      cuff.getW(i) *
      (0.0041 * bump(lower + 0.016, 0.015) -
        0.0018 * bump(lower, 0.012) +
        (0.81 + 0.19 * ease) * (0.0026 * bump(upper - 0.013, 0.014) - 0.0016 * bump(upper, 0.011)));
    const fan = breechPattern.getZ(i);
    const pinch =
      bump(b - 0.06, 0.044) * (0.75 - 0.35 * ease) * (0.0045 * bump(fan, 0.022) - 0.0027 * bump(fan + 0.021, 0.014));
    const hemFold =
      bump(b + 0.042, 0.043) * (0.0049 * bump(crease + 0.024, 0.021) - 0.0037 * bump(crease + 0.006, 0.012));
    // The turned centre seam holds the two sides of the seat slightly
    // lower than the cloth stretching over each hip. Keep the top taut.
    const rear = bump(a + 0.086, 0.082) * bump(b + 0.014, 0.086);
    const seat = rear * (0.009 * bump(Math.abs(p.z) - 0.086, 0.061) - 0.005 * bump(p.z, 0.041));
    const tuck = band[i] - 0.18 + (0.29 + 0.06 * ease) * Math.abs(p.z);
    const waist =
      bump(Math.abs(p.z) - 0.155, 0.057) *
      (1 - smooth(a, 0.02, 0.1)) *
      (0.0038 * bump(tuck, 0.02) - 0.0021 * bump(tuck + 0.023, 0.017));
    // Bias folds sweep back from the outseam under the seat, dying
    // out over the taut front. Distances match the shader's pattern.
    const drag = a - 0.191 + (0.52 + 0.21 * ease) * b + 0.014 * ease - 1.8 * b * b;
    const across = bump(b + 0.026, 0.061) * (1 - smooth(a, 0.264, 0.324));
    const biasFold = across * (0.0042 * bump(drag, 0.026) - 0.0027 * bump(drag - 0.027, 0.018));
    // Cut a return into the underside of the thigh. Only the tip
    // reaches the outseam, leaving the centre panel taut over the quad.
    const split = drag - 0.061 + 0.65 * (b + 0.043);
    const returnFold = bump(b + 0.062, 0.036) * (0.0043 * bump(split, 0.019) - 0.0032 * bump(split + 0.02, 0.012));
    // The folded seam stands above the stretched panel. A softer
    // turn of cloth overlaps the boot, anchored underneath its rim.
    const seam = breechPattern.getX(i);
    const binding =
      smooth(a, -0.066, 0.005) *
      smooth(cuff.getX(i), 0.018, 0.051) *
      (0.0023 * bump(seam - 0.002, 0.011) - 0.0013 * bump(seam + 0.012, 0.01));
    // Short darts rise from the side seam over the quad. They flatten
    // towards the crest of the thigh where the fabric is in tension.
    const dart = a - 0.223 + (0.39 + 0.19 * ease) * seam + 1.7 * seam * seam;
    const front = bump(seam - 0.042, 0.031) * smooth(seam, 0.002, 0.022);
    const stretch = front * (0.0041 * bump(dart, 0.024) - 0.0026 * bump(dart + 0.025, 0.016));
    // A broad, shallower return from the rear waistband pulls towards
    // the lifted thigh. Keep it off the centre seam and the seat itself.
    const draw = tuck - 0.059 + (0.33 + 0.14 * ease) * (Math.abs(p.z) - 0.13);
    const sidePanel = bump(Math.abs(p.z) - 0.134, 0.05) * (1 - smooth(a, -0.036, 0.028));
    const hipRoll = sidePanel * (0.0035 * bump(draw, 0.022) - 0.0021 * bump(draw - 0.021, 0.016));
    const roll = cuff.getX(i) - 0.048 + 0.082 * seam - ease * 0.003;
    const lip =
      (0.0063 * bump(roll, 0.011) - 0.0021 * bump(roll - 0.017, 0.009)) * (0.69 + 0.31 * bump(seam + 0.013, 0.046));
    const grip = bump(a - 0.086, 0.087) * bump(b + 0.066, 0.045);
    const underSeat = grip * (0.005 * bump(crease + 0.084, 0.024) - 0.004 * bump(crease + 0.058, 0.018));
    // A deep crouch returns slack to the side of the thigh and knee.
    // Pin the overlap, patella and boot opening in both shapes.
    const slack =
      taut *
      smooth(cuff.getX(i), 0.006, 0.038) *
      (gathered +
        hipRoll +
        outer * (hip + hemFold + pinch + knee + biasFold + underSeat + returnFold + 0.29 * lip + stretch));
    const height =
      welt +
      smooth(band[i], 0.018, 0.052) * shape +
      taut * (seat + waist + outer * (thigh + binding + lip)) +
      0.86 * slack;
    p.addScaledVector(prev.fromBufferAttribute(normal, i), height);
    position.setXYZ(i, p.x, p.y, p.z);
    const side = p.z < 0 ? 0 : 1;
    pressed[1 - side].setXYZ(i, p.x, p.y, p.z);
    p.addScaledVector(prev, 0.81 * slack);
    pressed[side].setXYZ(i, p.x, p.y, p.z);
  }
  // A rider can load one iron through the turn. Only that leg's
  // folds change, including the normals and the cast shadow.
  g.morphAttributes.position = pressed;
  g.morphAttributes.normal = pressed.map(shape => {
    g.setAttribute("position", shape);
    computeVertexNormals(g);
    return normal.clone();
  });
  g.setAttribute("position", position);
  computeVertexNormals(g);
}
