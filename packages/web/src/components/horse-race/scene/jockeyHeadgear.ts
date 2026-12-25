import * as THREE from "three";
import { FACE_SIDES } from "./jockeyFace";
import type { JockeyPoseInput } from "./jockeyPose";
import { computeVertexNormals } from "./vertexNormals";

/** Jaw opening, cheek tension, lid closure and gaze. The race clock can seek
 * backwards in a replay so no part of the expression depends on the last frame. */
export function poseRiderFace(out: THREE.Vector4, seed: number, input: JockeyPoseInput) {
  const { phase, raceElapsed, speed, effort, turnLean = 0, runOut = 0 } = input;
  const { clamp, smoothstep } = THREE.MathUtils;
  const drive = smoothstep(speed, 2.5, 15);
  const push = drive * clamp(effort, 0, 1) * (1 - runOut);
  const offset = ((seed >>> 11) % 193) / 193;
  const habit = ((seed >>> 3) % 103) / 102;
  const time = raceElapsed ?? input.expressionTime ?? phase * 0.077;
  // A longer exhale on the drive, followed by a shorter intake. Some
  // riders clench their jaw, others breathe through parted lips.
  // Vary the duration of successive breaths a little. Modulate the
  // phase, not the rate times elapsed time, so a change of speed never
  // skips a breath late in a long race.
  const cycle = time * (3.57 + 1.46 * offset) + 6.28 * habit + 0.32 * Math.sin(time * 1.19 + offset * 6.28);
  const exhale = smoothstep(Math.sin(cycle + 0.32 * Math.sin(cycle)), -0.81, 0.98);
  // Ease the jaw open on the run-out. A rider who ran with clenched
  // teeth still needs air as the horse slows below galloping speed.
  const recover = smoothstep(runOut, 0, 0.65);
  const pant = smoothstep(speed, 0.6, 7) * (0.32 + 0.17 * habit + 0.51 * exhale);
  // A rider who braces the jaw presses the lips together between
  // breaths. Others draw a quick second breath during the drive.
  const brace = smoothstep(1 - habit, 0.14, 0.88);
  const intake = smoothstep(Math.sin(2 * cycle - 0.78), 0.32, 0.95) * (1 - exhale);
  const pursed = brace * (1 - exhale);
  const racing =
    drive * (0.048 + 0.19 * habit + (0.34 + 0.22 * habit) * exhale) +
    push * (0.095 + 0.082 * habit + 0.17 * intake) -
    drive * 0.121 * pursed;
  // Brace on loading the stirrups, then let the lower jaw settle back
  // as the head rises. A held breath tightens the cheeks as the lips
  // close. Keep this separate from the pant on the run-out.
  const pressure = push * smoothstep(Math.sin(phase - 0.62), -0.5, 0.94);
  const seal = pursed * drive * (0.17 * (1 - push) + 0.078 * pressure);
  const opening = THREE.MathUtils.lerp(clamp(racing - seal, 0, 1), pant, recover);
  const strain =
    (1 - 0.61 * recover) * drive * (0.12 + 0.13 * (1 - habit) + 0.06 * (1 - exhale)) +
    push * (0.28 + 0.18 * brace + 0.1 * pursed) +
    (1 - recover) * (0.21 * pressure + 0.73 * seal);
  // Fast upper-lid descent, slower return. The eyes lead the head
  // slightly into the bend.
  const period = 3.8 + habit * 2.24;
  const blink = THREE.MathUtils.euclideanModulo(time + offset * period, period);
  const closure = smoothstep(blink, 0, 0.074) * (1 - smoothstep(blink, 0.092, 0.204));
  const gaze = clamp(5 * turnLean + 0.18 * Math.sin(cycle * 0.49), -1, 1);
  return out.set(opening, Math.min(1, strain), closure, gaze);
}

/** The seal, chinstrap and ear sit within millimetres of the skin. Bake
 * contact from their actual fitted shapes, independent of shadow-map size.
 * Both sides have the same fit, even for a wider or lower-set jaw. */
export function fitRiderContact(face: THREE.Mesh, fittings: THREE.Mesh[]) {
  face.updateMatrix();
  const positions = face.geometry.getAttribute("position");
  const contact = new THREE.Float32BufferAttribute(positions.count, 1);
  const point = new THREE.Vector3();
  const radius = 0.023;
  for (const fitting of fittings) {
    fitting.updateMatrix();
    const surface = fitting.geometry.getAttribute("position");
    const samples: THREE.Vector3[] = [];
    for (let i = 0; i < surface.count; i++) {
      samples.push(new THREE.Vector3().fromBufferAttribute(surface, i).applyMatrix4(fitting.matrix));
    }
    const bounds = new THREE.Box3().setFromPoints(samples).expandByScalar(radius);
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(face.matrix);
      point.z = Math.abs(point.z);
      if (!bounds.containsPoint(point)) continue;
      let d2 = radius * radius;
      for (const sample of samples) d2 = Math.min(d2, sample.distanceToSquared(point));
      const shadow = 1 - THREE.MathUtils.smoothstep(Math.sqrt(d2), 0.002, radius);
      contact.setX(i, Math.max(contact.getX(i), shadow));
    }
  }
  face.geometry.setAttribute("contact", contact);
}

/** One close crop runs from behind one ear to the other. Sink the tips
 * into the neck and the roots under the elastic, without a join at the
 * back of the skull. The UV margin distinguishes hair from ear cartilage
 * in the common skin batch. */
export function croppedHair(seed: number, face: THREE.Mesh) {
  // The rigid back of the head has a different taper on each rider.
  // Trace its two neighbouring meridians at each height, including the
  // pitch of the skull. The tips can now sink just under the skin
  // without a sawtooth where a second ellipsoid intersects the head.
  face.updateMatrix();
  const scalp = face.geometry.getAttribute("position").clone().applyMatrix4(face.matrix);
  const surface = face.geometry
    .getAttribute("normal")
    .clone()
    .applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(face.matrix));
  const sample = (column: number, y: number, field: typeof scalp, out: THREE.Vector3) => {
    let upper = ((column + FACE_SIDES) % FACE_SIDES) + FACE_SIDES;
    while (upper + FACE_SIDES < scalp.count && scalp.getY(upper) < y) upper += FACE_SIDES;
    const lower = upper - FACE_SIDES;
    const f = (y - scalp.getY(lower)) / (scalp.getY(upper) - scalp.getY(lower));
    out.set(
      THREE.MathUtils.lerp(field.getX(lower), field.getX(upper), f),
      THREE.MathUtils.lerp(field.getY(lower), field.getY(upper), f),
      THREE.MathUtils.lerp(field.getZ(lower), field.getZ(upper), f)
    );
  };
  const crop = new THREE.PlaneGeometry(1, 1, 108, 10);
  const { position, uv } = crop.attributes;
  const meridians = new Float32Array(position.count);
  const length = ((seed >>> 0) % 127) / 126;
  const curl = (((seed >>> 4) % 251) / 251) * Math.PI * 2;
  const start = new THREE.Vector3(),
    end = new THREE.Vector3(),
    n = new THREE.Vector3();
  const trace = (column: number, y: number, field: typeof scalp) => {
    const left = Math.floor(column);
    sample(left, y, field, start);
    sample(left + 1, y, field, end);
    return start.lerp(end, column - left);
  };
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i),
      t = 1 - uv.getY(i);
    const a = (u - 0.5) * 2.68;
    const ear = THREE.MathUtils.smoothstep(Math.abs(a), 0.6, 1.34);
    const wave = Math.sin(curl + 3.2 * a);
    const lock = Math.sin(21 * a + curl + 0.91 * wave + t) + 0.63 * Math.sin(47 * a + t * 1.6);
    const curlBack = 0.42 * Math.sin(Math.PI * t) * (wave + 0.36 * Math.sin(curl + 9 * a));
    const column = (u - 0.5) * 20 + 0.31 * wave * t + curlBack;
    const edge = THREE.MathUtils.smoothstep(t, 0.53, 1);
    const tip = 0.503 - 0.028 * length + (0.015 + 0.017 * length) * ear + 0.0056 * wave + 0.0027 * lock;
    const y = THREE.MathUtils.lerp(0.588 - 0.012 * ear, tip, t);
    const point = trace(column, y, scalp);
    const comb = Math.sin(Math.PI * t) * (0.0025 + 0.004 * length + 0.0014 * lock);
    const roots = 0.012 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.56));
    const depth = (0.0049 + roots + comb) * (1 - 0.71 * ear) - 0.0076 * edge;
    position.setXYZ(i, point.x - depth * Math.cos(a), y, point.z + depth * Math.sin(a));
    meridians[i] = column;
    uv.setX(i, 2 + u);
  }
  computeVertexNormals(crop);
  // The ends lie flat against the scalp. A normal computed across the
  // submerged row would darken the entire hairline like a rigid rim.
  const normal = crop.attributes.normal;
  for (let i = 0; i < normal.count; i++) {
    const trim = 1 - THREE.MathUtils.smoothstep(uv.getY(i), 0.18, 0.43);
    if (!trim) continue;
    const underlying = trace(meridians[i], position.getY(i), surface).normalize();
    n.fromBufferAttribute(normal, i).lerp(underlying, trim).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return crop;
}

/** Fit a six-panel cover to the shell. The small amount of slack above
 * the elastic changes with each fit, but the button and rim stay put. */
export function helmetCover(seed = 0) {
  const { smoothstep } = THREE.MathUtils;
  const sides = 96,
    rows = 15;
  const shell = new THREE.SphereGeometry(1, sides, rows, 0, 2 * Math.PI, 0, 1.654);
  const p = shell.getAttribute("position");
  const bias = (((seed >>> 10) % 257) / 257) * Math.PI * 2;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const a = Math.atan2(z, x);
    const crown = smoothstep(y, 0.12, 1);
    const rim = smoothstep(y, 0.025, 0.144);
    // Thin nylon pulls diagonally at the sides of the bill. Uneven
    // intervals keep the silhouette from reading like a fluted shell.
    const pull = 13 * a + 1.15 * Math.sin(4 * a + bias + 2 * y) + y * (1.3 + 3 * Math.sin(a));
    const slack = rim * (1 - smoothstep(y, 0.16, 0.72)) * (0.72 + 0.28 * Math.cos(5 * a - bias));
    const pucker = (0.5 + 0.5 * Math.cos(pull)) ** 3;
    const lip = (0.5 + 0.5 * Math.cos(pull - 1.85)) ** 2;
    const fold = Math.cos(3 * a) ** 12;
    const seam = (0.017 * fold - 0.032 * fold ** 6) * (1 - crown);
    // The sides are steeper than a sphere. Round the back over the
    // nape and ease the cloth back under the elastic, including at the peak.
    const rise = Math.max(0, y) * (1 - y);
    const radius = 1 + 0.255 * rise - 0.023 * (1 - rim) + slack * (0.016 * lip - 0.027 * pucker) + seam;
    p.setXYZ(
      i,
      x * radius * 0.132 - 0.026 * rise,
      0.139 * y +
        0.015 * x * (1 - 0.85 * crown) -
        0.005 * z * z +
        0.039 * rise +
        slack * (0.0018 * lip - 0.0022 * pucker),
      z * radius * (0.119 + 0.004 * rise)
    );
  }
  computeVertexNormals(shell);
  // SphereGeometry splits the UVs along the back and at the pole. Blend
  // the duplicate vertices so they do not cast a false line of specular.
  const n = shell.getAttribute("normal");
  const normal = new THREE.Vector3(),
    other = new THREE.Vector3();
  for (let i = 0; i <= sides; i++) n.setXYZ(i, 0, 1, 0);
  for (let i = sides + 1; i < p.count; i += sides + 1) {
    normal
      .fromBufferAttribute(n, i)
      .add(other.fromBufferAttribute(n, i + sides))
      .normalize();
    n.setXYZ(i, normal.x, normal.y, normal.z);
    n.setXYZ(i + sides, normal.x, normal.y, normal.z);
  }
  return shell;
}

/** A flat elastic, with turned edges, follows the pitched bottom of the
 * cover. A closed loop avoids a vertical join right above the peak. */
export function helmetElastic() {
  const p: number[] = [],
    uv: number[] = [],
    index: number[] = [];
  // Roll the underside back into the padding. A vertical ring leaves
  // daylight between the cover and the lining on a low rear view.
  const section = [
    [-0.0045, -0.021],
    [-0.01, -0.013],
    [-0.009, -0.003],
    [-0.008, 0.001],
    [-0.007, 0.0035],
    [-0.005, 0.004],
    [-0.003, 0.0035],
    [0.003, 0.0035],
    [0.005, 0.004],
    [0.0065, 0.002],
    [0.007, -0.006],
  ];
  const sides = 96;
  for (let i = 0; i < sides; i++) {
    const angle = (i * Math.PI * 2) / sides,
      x = Math.cos(angle),
      z = Math.sin(angle);
    for (const [height, radius] of section) {
      const a = p.length / 3,
        b = (a + section.length) % (sides * section.length);
      p.push((0.132 + radius) * x, height + 0.013 * x - 0.005 * z * z, (0.119 + radius) * z);
      uv.push(i / sides, height / 0.018 + 0.5);
      if (a % section.length < section.length - 1) index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const band = new THREE.BufferGeometry().setIndex(index);
  band.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
  band.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  computeVertexNormals(band);
  return band;
}

type StrapCut = [x: number, y: number, z: number, halfWidth: number, halfDepth: number];

/** Roll a flat strap around the head. The elastic stays upright even at
 * the nape where the path runs directly across the rider. The narrower
 * chin straps keep their width along the jaw as they turn underneath. */
export function riderWebbing(cut: StrapCut[], elastic = false) {
  const path = new THREE.CatmullRomCurve3(cut.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const section = [
    [1, 0, 0.45],
    [0.92, 0.87, 1.46],
    [0.73, 0.83, 0.36],
    [0.57, 0.98, 1.12],
    [0, 1, 0.83],
  ];
  // Folded edges, a darker stitched channel and a gently crowned face.
  const face = [
    ...section,
    ...section
      .slice(1, -1)
      .reverse()
      .map(([x, y, c]) => [-x, y, c]),
  ];
  const profile = [...face, ...face.map(([x, y, c]) => [-x, -y, c])];
  const sides = profile.length;
  const positions: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const center = new THREE.Vector3(),
    tangent = new THREE.Vector3(),
    width = new THREE.Vector3();
  const depth = new THREE.Vector3(),
    point = new THREE.Vector3();
  const tint = new THREE.Color(elastic ? "#282729" : "#252226");
  const rows = 3 * (cut.length - 1);
  for (let row = 0; row <= rows; row++) {
    path.getPoint(row / rows, center);
    path.getTangent(row / rows, tangent);
    width
      .set(elastic ? 0 : 1, elastic ? 1 : 0, 0)
      .projectOnPlane(tangent)
      .normalize();
    depth.crossVectors(tangent, width);
    const j = Math.min(Math.floor(row / 3), cut.length - 2);
    const w = THREE.MathUtils.lerp(cut[j][3], cut[j + 1][3], row / 3 - j);
    const d = THREE.MathUtils.lerp(cut[j][4], cut[j + 1][4], row / 3 - j);
    for (let i = 0; i < sides; i++) {
      const [u, v, shade] = profile[i];
      point
        .copy(center)
        .addScaledVector(width, w * u)
        .addScaledVector(depth, d * v);
      positions.push(point.x, point.y, point.z);
      colors.push(tint.r * shade, tint.g * shade, tint.b * shade);
      uv.push(row / rows, u);
      if (row === rows) continue;
      const a = row * sides + i,
        b = row * sides + ((i + 1) % sides);
      indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  const band = new THREE.BufferGeometry().setIndex(indices);
  band.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  band.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  band.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  computeVertexNormals(band);
  return band;
}

export function goggleBand() {
  const half: StrapCut[] = [
    [0.488, 0.563, 0.085, 0.014, 0.005],
    [0.465, 0.566, 0.099, 0.014, 0.005],
    [0.426, 0.57, 0.102, 0.012, 0.003],
    [0.374, 0.572, 0.092, 0.011, 0.003],
    [0.34, 0.575, 0.079, 0.01, 0.003],
    [0.324, 0.578, 0.064, 0.01, 0.003],
    [0.313, 0.579, 0.039, 0.01, 0.003],
  ];
  const other = half
    .slice()
    .reverse()
    .map(([x, y, z, w, d]): StrapCut => [x, y, -z, w, d]);
  return riderWebbing([...half, [0.31, 0.579, 0, 0.01, 0.003], ...other], true);
}

/** A recessed stud with a burnished rim. It shares the vertex-tinted
 * material of the boot shaft rather than picking up the racing colours. */
export function goggleStud(radius: number) {
  const stud = new THREE.SphereGeometry(1, 16, 10);
  const p = stud.getAttribute("position"),
    colour = new THREE.Color("#b6a996");
  const dye = new THREE.Float32BufferAttribute(p.count * 3, 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const d = Math.hypot(x, y);
    const seat = THREE.MathUtils.smoothstep(d, 0.13, 0.45);
    const polish = 0.15 + 0.85 * seat * (1 - 0.55 * THREE.MathUtils.smoothstep(d, 0.72, 1));
    dye.setXYZ(i, polish * colour.r, polish * colour.g, polish * colour.b);
    p.setXYZ(i, radius * x, radius * y, radius * z * (0.11 + 0.52 * seat));
  }
  stud.setAttribute("color", dye);
  computeVertexNormals(stud);
  return stud;
}

/** Curve both the lens and its continuous rubber seal back towards the
 * temple. Relieve the inner corners above the bridge of the nose. */
export function racingGoggle(side: number, fit = 0) {
  // Spread the grid across a single moulded sheet. Its gentle curvature
  // keeps the skyline from pinching into a bright line along the seal.
  const lens = new THREE.PlaneGeometry(2, 2, 24, 18).rotateY(Math.PI / 2);
  const grid = lens.getAttribute("position");
  for (let i = 0; i < grid.count; i++) {
    const y = grid.getY(i),
      z = grid.getZ(i);
    grid.setXYZ(i, 0, 0.032 * y * Math.sqrt(1 - (z * z) / 2), 0.052 * z * Math.sqrt(1 - (y * y) / 2));
  }
  // A rolled ventilation eyelet at the temple. Follow the compound curve
  // of the glass and use the same tinted batch as the strap fasteners.
  const vent = new THREE.TorusGeometry(0.0063, 0.00155, 8, 24)
    .rotateY(Math.PI / 2)
    .translate(0.0012, -0.0065, 0.029 * side);
  const metal = new THREE.Color("#a89871").lerp(new THREE.Color("#b7bec2"), 0.5 + 0.5 * fit);
  const dye = new THREE.Float32BufferAttribute(vent.getAttribute("position").count * 3, 3);
  for (let i = 0; i < dye.count; i++) {
    const polish = 0.54 + 0.46 * vent.getAttribute("normal").getX(i);
    dye.setXYZ(i, metal.r * polish, metal.g * polish, metal.b * polish);
  }
  vent.setAttribute("color", dye);
  const gasket = new THREE.TorusGeometry(0.041, 0.0048, 8, 44).scale(1.26, 0.795, 1).rotateY(Math.PI / 2);
  for (const g of [lens, gasket, vent]) {
    const p = g.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const u = (side * p.getZ(i)) / 0.052;
      const y = p.getY(i);
      const bridge = 0.013 * THREE.MathUtils.smoothstep(-u, 0.26, 0.87) * THREE.MathUtils.smoothstep(-y, -0.005, 0.018);
      // Fit a shallow or deep lower cup over the rider's cheek. Warp
      // all three surfaces together, leaving the bridge and studs fixed.
      const cup =
        THREE.MathUtils.smoothstep(-y, -0.009, 0.029) *
        (1 - THREE.MathUtils.smoothstep(Math.abs(u - 0.17), 0.18, 0.77));
      const rim = 1 + 0.21 * u * u - 0.084 * u + 0.109 * fit * cup;
      const depth = g === gasket ? 0 : 0.002 + 0.011 * (1 - u * u - (y / 0.032) ** 2);
      p.setXYZ(i, p.getX(i) + depth - 0.008 * u * u, y * rim + 0.004 * u + bridge, p.getZ(i));
    }
    computeVertexNormals(g);
  }
  return { lens, gasket, vent };
}
