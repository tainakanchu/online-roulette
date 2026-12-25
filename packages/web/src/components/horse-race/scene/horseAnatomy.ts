import * as THREE from "three";
import { computeVertexNormals } from "./vertexNormals";

export const NECK_ANGLE = 0.82;
export const NECK_ROOT = [0.78, 1.58, 0] as const;
export const NECK_LENGTH = 0.98;

/** Project the lip contour onto the straight, before translating the
 * body. A photo finish sees the upper rim of the muzzle, not its centre. */
export function noseProjection(pitch: number, neck: number, head: number) {
  const face = pitch + neck + head;
  const c = Math.cos(face),
    s = Math.sin(face);
  return (
    NECK_ROOT[0] * Math.cos(pitch) -
    NECK_ROOT[1] * Math.sin(pitch) +
    NECK_LENGTH * Math.cos(pitch + neck) +
    Math.max(0.68 * c - 0.064 * s, 0.689 * c - 0.05758507 * s, 0.698 * c - 0.05024521 * s, 0.707 * c - 0.042 * s)
  );
}

// A section across the horse, running from tail to nose (+X). The two profile
// curves control the silhouette independently of the width of the rib cage.
type Section = [x: number, top: number, bottom: number, halfWidth: number];
type Flank = (x: number, y: number) => number;
type SectionAngle = (x: number, top: number, bottom: number, angle: number) => number;

function tangent(before: number, after: number) {
  return before * after > 0 ? (2 * before * after) / (before + after) : 0;
}

// Preserve the original thirds. Give the transition into the bit an
// extra row between chords and follow each turn inside the nostril.
function muzzleSamples(sections: Section[]) {
  const samples: number[] = [];
  for (let i = 0; i + 1 < sections.length; i++) {
    const x = sections[i][0],
      width = sections[i + 1][0] - x;
    const steps = x >= 0.57 && x < 0.707 ? 3 * Math.ceil(width / 0.014) : x >= 0.408 && x < 0.475 ? 6 : 3;
    for (let k = 0; k < steps; k++) samples.push(i + k / steps);
  }
  samples.push(sections.length - 1);
  return samples;
}

export function contour(
  sections: Section[],
  sides = 20,
  flank?: Flank,
  sectionAngle?: SectionAngle,
  metricLowerProfile = false,
  refine?: (sections: Section[]) => number[]
) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const samples = refine?.(sections);
  const intervals = samples ? samples.length - 1 : (sections.length - 1) * 3;
  for (let row = 0; row <= intervals; row++) {
    const station = samples?.[row] ?? row / 3;
    const i = Math.min(Math.floor(station), sections.length - 2);
    const t = station - i;
    const a = sections[i],
      b = sections[i + 1];
    const prev = sections[Math.max(i - 1, 0)],
      next = sections[Math.min(i + 2, sections.length - 1)];
    const interpolate = (column: number, at = t) => {
      const d = b[column] - a[column];
      // Closely spaced sections around the chin need the same physical
      // slope on both sides of each knot. Leave the authored upper outline
      // alone: its samples define the photo finish plane as the head nods.
      const metric = metricLowerProfile && column !== 1;
      const span = b[0] - a[0];
      const left = metric && prev !== a ? span / (a[0] - prev[0]) : 1;
      const right = metric && b !== next ? span / (next[0] - b[0]) : 1;
      const m0 = tangent(left * (a[column] - prev[column]), d);
      const m1 = tangent(d, right * (next[column] - b[column]));
      return a[column] + at * (m0 + at * (3 * d - 2 * m0 - m1 + at * (m0 + m1 - 2 * d)));
    };
    const x = THREE.MathUtils.lerp(a[0], b[0], t);
    // New vertices lie on the existing upper chords. Sampling the
    // cubic here could put a new leading point beyond the finish plane.
    const k = Math.min(2, Math.floor(3 * t));
    const top = refine
      ? THREE.MathUtils.lerp(interpolate(1, k / 3), interpolate(1, (k + 1) / 3), 3 * t - k)
      : interpolate(1);
    const bottom = interpolate(2),
      width = interpolate(3);
    for (let j = 0; j < sides; j++) {
      const step = (j * 2 * Math.PI) / sides;
      const angle = sectionAngle ? sectionAngle(x, top, bottom, step) : step;
      const y = THREE.MathUtils.lerp(bottom, top, (1 + Math.cos(angle)) / 2);
      const z = Math.sin(angle) * (width + (flank?.(x, y) ?? 0));
      positions.push(x, y, z);
      uvs.push(row / intervals, j / sides);
      if (row < intervals) {
        const v = row * sides + j;
        const w = row * sides + ((j + 1) % sides);
        indices.push(v, w, v + sides, w, w + sides, v + sides);
      }
    }
  }
  // These end caps lie inside the adjacent joint, except at the nose and toe.
  for (let j = 1; j + 1 < sides; j++) {
    indices.push(0, j + 1, j, intervals * sides, intervals * sides + j, intervals * sides + j + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  computeVertexNormals(geometry);
  return geometry;
}

function muscle(x: number, y: number, cx: number, cy: number, width: number, depth: number, slope: number) {
  return Math.exp(-(((x - cx) / width) ** 2 + ((y - cy - (x - cx) * slope) / depth) ** 2));
}

export const barrel = () =>
  contour(
    [
      [-1.04, 1.59, 1.43, 0.045],
      [-0.97, 1.7, 1.19, 0.24],
      [-0.81, 1.83, 1.01, 0.335],
      [-0.62, 1.88, 1.04, 0.345],
      [-0.43, 1.84, 1.12, 0.31],
      [-0.23, 1.8, 1.05, 0.305],
      [0.03, 1.8, 0.98, 0.345],
      [0.25, 1.83, 0.955, 0.36],
      [0.49, 1.93, 0.95, 0.332],
      [0.63, 1.94, 0.96, 0.315],
      [0.81, 1.82, 1.02, 0.285],
      [0.93, 1.62, 1.1, 0.21],
      [0.98, 1.48, 1.23, 0.08],
    ],
    42,
    (x, y) =>
      0.07 * muscle(x, y, -0.73, 1.41, 0.23, 0.26, 0.55) + // gluteus
      0.035 * muscle(x, y, -0.83, 1.29, 0.13, 0.21, -1.5) + // thigh
      0.076 * muscle(x, y, 0.55, 1.53, 0.19, 0.16, -1.6) + // scapula
      0.048 * muscle(x, y, 0.63, 1.26, 0.19, 0.16, 0.62) -
      0.018 * muscle(x, y, -0.27, 1.34, 0.18, 0.12, 0.65)
  );

export const NECK_SECTIONS: Section[] = [
  [-0.29, 0.205, -0.24, 0.205],
  [-0.12, 0.285, -0.34, 0.253],
  [0.12, 0.315, -0.29, 0.229],
  [0.38, 0.285, -0.225, 0.185],
  [0.66, 0.225, -0.142, 0.14],
  [0.84, 0.165, -0.11, 0.105],
  [0.99, 0.1, -0.083, 0.081],
];
export const neckShape = () =>
  contour(NECK_SECTIONS, 30, (x, y) => 0.025 * muscle(x, y, 0.3, -0.035, 0.35, 0.05, 0.19));

export const HEAD_SIDES = 56;
// The palpebral fissure rises relative to the long axis of the skull.
// Keep the sculpt, lid, lashes and iris in the same orbital frame.
export const EYE = { x: 0.232, y: 0.069, angle: 0.28 } as const;
// In the orbital frame +x points towards the tear duct. The lateral
// canthus is rounded, while the nasal corner tapers. Both the lash roots
// and the moving outline in horseEyeOptics use this profile.
// https://catalogimages.wiley.com/images/db/pdf/9781119047742.excerpt.pdf#page=2
export const LID = { arch: 0.938, bowl: 0.921, tilt: 0.047, round: 0.29, lateral: 0.47, shut: -0.63 } as const;
export function lidProfile(u: number) {
  const span = Math.max(0, 1 - u * u);
  const curve = (LID.round - LID.lateral * u) * u * u;
  return {
    upper: span * (LID.arch + curve - LID.tilt * u),
    lower: span * (-LID.bowl - curve - LID.tilt * u),
    closed: span * LID.shut,
  };
}
export const EYE_FRAME = `mat2(${Math.cos(EYE.angle)}, -${Math.sin(EYE.angle)}, ${Math.sin(EYE.angle)}, ${Math.cos(EYE.angle)})`;
// Local coordinates shared by the sculpt, moving wing and shaded cavity.
export const NOSTRIL = { x: 0.645, y: 0.013, slope: -0.19, rx: 0.055, ry: 0.036 } as const;

function proportion(seed: number, offset: number) {
  return ((seed >>> offset) & 255) / 127.5 - 1;
}

// Fit the alar cartilage independently of the width of the nasal bone.
// The hollow, its moving rim and the dark opening all use this frame.
export function nostrilShape(seed: number) {
  const sweep = proportion(seed, 18),
    length = proportion(seed, 9),
    height = proportion(seed, 4);
  return {
    x: NOSTRIL.x + 0.004 * length,
    y: NOSTRIL.y + 0.0015 * sweep,
    slope: NOSTRIL.slope + 0.14 * sweep,
    rx: NOSTRIL.rx - 0.004 + 0.005 * length,
    ry: NOSTRIL.ry - 0.002 - 0.0055 * sweep + 0.001 * height,
    fold: 0.34 + 0.16 * length,
  };
}

// The upper edge curls into the opening. The thicker outside wall
// sweeps towards the lip, leaving the rear corner at an oblique angle.
// Keep this rest shape in sync with nostrilAt in the muzzle material.
function alarProfile(x: number, y: number, frame: ReturnType<typeof nostrilShape>) {
  const dx = x - frame.x;
  const u = dx / frame.rx,
    v = (y - frame.y - dx * frame.slope) / frame.ry;
  const roll = Math.exp(-6.4 * (u - 0.14) ** 2) * THREE.MathUtils.smoothstep(v, -0.39, 0.51);
  const across = u + 0.12 * (v - Math.sqrt(v * v + 0.04));
  const up = v * (1 + 0.09 * THREE.MathUtils.clamp(u, -1, 1)) + frame.fold * roll;
  return Math.hypot(across, up);
}

// The tapered end of the alar cartilage, in radii of the same airway
// used by the lining material. It folds down towards the upper lip.
function medialFold(u: number, v: number) {
  if (u <= -0.04 || u >= 0.96) return 0;
  const fold = v - 0.12 + 0.22 * u + 0.38 * u * u;
  const tip = THREE.MathUtils.smoothstep(u, -0.04, 0.39) * (1 - THREE.MathUtils.smoothstep(u, 0.68, 0.96));
  return tip * Math.exp(-((fold / 0.34) ** 2));
}

// The upper lip is two soft pads, with a groove between them. The front of
// the lip rolls back towards the mouth. Keep the nose bridge fixed, since
// its upper profile defines the finish regardless of nostril dilation.
function shapeMuzzle(head: THREE.BufferGeometry, seed: number) {
  const p = head.getAttribute("position");
  const breadth = proportion(seed, 18);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    if (x < 0.548) continue;
    const lateral = Math.abs(z);
    const pad = Math.exp(-(((lateral - 0.032) / 0.028) ** 2 + ((y + 0.045) / 0.037) ** 2));
    const groove = Math.exp(-((lateral / 0.015) ** 2));
    const lip = THREE.MathUtils.smoothstep(x, 0.661, 0.722) * (1 - THREE.MathUtils.smoothstep(y, -0.105, 0.041));
    // Narrow the central column between the nostrils, opening the airway
    // towards the front instead of drilling a round hole into each side.
    const column = Math.exp(-(((x - 0.684) / 0.043) ** 2 + ((y - 0.004) / 0.04) ** 2));
    const wing = Math.exp(-(((x - 0.611) / 0.027) ** 2 + ((y - 0.006) / 0.043) ** 2));
    const hollow = Math.exp(-(((x - 0.573) / 0.022) ** 2 + ((y - 0.057) / 0.035) ** 2));
    const edge = THREE.MathUtils.smoothstep(lateral, 0.028, 0.088);
    // The front of the upper lip rounds away from the paired pads. The
    // soft tissue beneath the lower lip tucks in before the chin bulges.
    const chin = muscle(x, y, 0.605, -0.126, 0.037, 0.026, -0.15);
    const tuck = muscle(x, y, 0.654, -0.111, 0.018, 0.017, 0.48);
    p.setX(i, x - lip * (0.004 * groove + 0.0025 * (1 - pad)));
    // The lower lip ends in a shallow notch below the overhanging
    // upper pad. Keep the entire turn below the rim of the nostril.
    const notch = muscle(x, y, 0.709, -0.087, 0.007, 0.016, 0.78);
    p.setY(i, y + 0.005 * notch * (1 - THREE.MathUtils.smoothstep(lateral, 0.012, 0.045)));
    // The thick outer wing overhangs the narrower upper lip. Recess
    // the sidewall underneath it, leaving room for the bit at the back.
    const waist = muscle(x, y, 0.648, -0.063, 0.073, 0.026, -0.23);
    // Carry a broad nasal bone into a fuller column between the openings.
    // Change only the width, and fade out behind the timing landmarks.
    const flare =
      muscle(x, y, 0.655, -0.004, 0.056, 0.049, -0.33) *
      THREE.MathUtils.smoothstep(y, -0.053, -0.015) *
      THREE.MathUtils.smoothstep(x, 0.565, 0.611) *
      (1 - THREE.MathUtils.smoothstep(x, 0.68, 0.706));
    p.setZ(
      i,
      z +
        Math.sign(z) *
          edge *
          (0.012 * wing -
            0.023 * column -
            0.008 * hollow +
            0.009 * breadth * flare +
            0.006 * pad * lip +
            0.009 * chin -
            0.028 * tuck -
            0.022 * waist)
    );
  }
  muzzleNormals(head);
}

// The two sides of a tight fold share very different triangle areas.
// Use the tangents along and around each ring instead of letting the
// diagonal of the triangulation bias the highlight to one side.
function muzzleNormals(head: THREE.BufferGeometry) {
  computeVertexNormals(head);
  const p = head.getAttribute("position"),
    n = head.getAttribute("normal");
  const along = new THREE.Vector3(),
    around = new THREE.Vector3(),
    tmp = new THREE.Vector3(),
    span = new THREE.Vector3();
  for (let row = HEAD_SIDES; row < p.count - HEAD_SIDES; row += HEAD_SIDES) {
    const blend = THREE.MathUtils.smoothstep(p.getX(row), -0.048, 0.022);
    if (!blend) continue;
    const roll = THREE.MathUtils.smoothstep(p.getX(row), 0.678, 0.702);
    for (let j = 0; j < HEAD_SIDES; j++) {
      const i = row + j;
      around
        .fromBufferAttribute(p, row + ((j + 1) % HEAD_SIDES))
        .sub(tmp.fromBufferAttribute(p, row + ((j + HEAD_SIDES - 1) % HEAD_SIDES)));
      // Let the light roll from the bridge onto the upper lip. The
      // outline itself has to retain the sharp timing landmarks.
      const tip =
        roll *
        (1 - THREE.MathUtils.smoothstep(Math.abs(p.getZ(i)), 0.034, 0.066)) *
        THREE.MathUtils.smoothstep(p.getY(i), -0.016, 0.018);
      along.fromBufferAttribute(p, i + HEAD_SIDES).sub(tmp.fromBufferAttribute(p, i - HEAD_SIDES));
      if (tip > 0 && i + 3 * HEAD_SIDES < p.count) {
        span.fromBufferAttribute(p, i + 3 * HEAD_SIDES).sub(tmp.fromBufferAttribute(p, i - 3 * HEAD_SIDES));
        along.normalize().lerp(span.normalize(), tip);
      }
      tmp.fromBufferAttribute(n, i).lerp(around.cross(along).normalize(), blend).normalize();
      n.setXYZ(i, tmp.x, tmp.y, tmp.z);
    }
  }
}

/** Lift the muscular rear wing and roll the thinner front edge inwards.
 * Author both normals and positions in the same frame. This also moves
 * the silhouette in the shadow and photo-finish passes. */
function fitNostrils(head: THREE.BufferGeometry, seed: number, frame: ReturnType<typeof nostrilShape>) {
  const position = head.getAttribute("position");
  const expanded = position.clone();
  const { x, y, slope, rx, ry } = frame;
  const bias = (((seed >>> 12) % 157) / 157 - 0.5) * 0.19;
  for (let i = 0; i < position.count; i++) {
    const dx = position.getX(i) - x,
      h = position.getY(i),
      z = position.getZ(i);
    if (Math.abs(dx) > 0.108 || h < -0.06) continue;
    const u = dx / rx,
      v = (h - y - dx * slope) / ry;
    const r = alarProfile(x + dx, h, frame);
    // The central ridge of the upper lip is stationary, including all
    // vertices that can define the leading point as the head pitches.
    const side = Math.sign(z);
    const weight =
      (1 - THREE.MathUtils.smoothstep(r, 1.02, 1.88)) *
      THREE.MathUtils.smoothstep(Math.abs(z), 0.039, 0.078) *
      THREE.MathUtils.smoothstep(h, -0.057, -0.021) *
      (1 - THREE.MathUtils.smoothstep(x + dx, 0.693, 0.71)) *
      (1 + side * bias);
    // Draw the upper lip back under the rear wing. Keep its crease
    // planted on the bit and the crest of the nose completely still.
    const pull =
      muscle(position.getX(i), h, 0.595, -0.036, 0.035, 0.018, 0.19) *
      THREE.MathUtils.smoothstep(h, -0.06, -0.045) *
      THREE.MathUtils.smoothstep(Math.abs(z), 0.05, 0.088) *
      THREE.MathUtils.smoothstep(position.getX(i), 0.548, 0.582);
    if (!weight && !pull) continue;
    const wing = THREE.MathUtils.smoothstep(-u, -0.82, 0.75);
    const arch = Math.exp(-(((u - 0.1) / 0.59) ** 2 + ((v - 0.48) / 0.54) ** 2));
    const flare = THREE.MathUtils.smoothstep(-v, -0.61, 0.57);
    const rim = THREE.MathUtils.smoothstep(r, 0.34, 1.11);
    // Leave room for the thinner rings at the bridge. A hard inhale
    // must not turn the moving top of the wing inside out.
    const clearance = position.getY(i - (i % HEAD_SIDES)) - h;
    // As the air passage widens the curled end retracts up and away
    // from the sill. Keep the fold attached to the moving arch.
    const retract = medialFold(u, v) * (0.002 + 0.006 * frame.fold);
    const lift =
      weight * (0.009 * v + 0.004 * wing + retract + (0.007 + 0.019 * frame.fold + side * bias * 0.024) * arch);
    // Spread the outer wall while the edge nearest the bridge peels
    // up and inwards. The two sides have slightly different leverage.
    expanded.setXYZ(
      i,
      x + dx + weight * (0.01 * Math.min(0, u) + 0.002 * Math.max(0, u) + 0.003 * flare * rim) - 0.003 * pull,
      h + Math.min(lift + 0.002 * pull, 0.27 * clearance),
      z +
        side * (weight * (rim * (0.007 + 0.012 * wing + 0.014 * flare) - 0.011 - 0.005 * arch - retract) - 0.004 * pull)
    );
  }
  addFacePose(head, expanded);
}

function addFacePose(head: THREE.BufferGeometry, expanded: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) {
  const position = head.getAttribute("position"),
    normal = head.getAttribute("normal");
  head.setAttribute("position", expanded).setAttribute("normal", normal.clone());
  muzzleNormals(head);
  const tilted = head.getAttribute("normal");
  for (let i = 0; i < position.count; i++) {
    expanded.setXYZ(
      i,
      expanded.getX(i) - position.getX(i),
      expanded.getY(i) - position.getY(i),
      expanded.getZ(i) - position.getZ(i)
    );
    tilted.setXYZ(i, tilted.getX(i) - normal.getX(i), tilted.getY(i) - normal.getY(i), tilted.getZ(i) - normal.getZ(i));
  }
  head.setAttribute("position", position).setAttribute("normal", normal);
  head.morphTargetsRelative = true;
  (head.morphAttributes.position ??= []).push(expanded);
  (head.morphAttributes.normal ??= []).push(tilted);
}

/** Both lips are part of the head. The crease starts at the bit, curves up
 * slightly, then turns down around the end of the chin. */
const lipBends = [
  [0.006, 0.54, 0.59],
  [-0.014, 0.59, 0.678],
  [0.009, 0.678, 0.718],
];
export function mouthLine(x: number) {
  return lipBends.reduce((y, [dy, a, b]) => y + dy * THREE.MathUtils.smoothstep(x, a, b), -0.081);
}

// The lower lip yields around the bit. Ease the skin under the cheek
// without displacing the leather, the mouthpiece or the leading lip.
function fitLowerJaw(head: THREE.BufferGeometry, seed: number) {
  const p = head.getAttribute("position").clone();
  const sideBias = (((seed >>> 11) % 109) / 108 - 0.5) * 0.006;
  const { smoothstep } = THREE.MathUtils;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const split = y - mouthLine(x);
    if (split >= 0 || x < 0.085) continue;
    // The corner around the iron stays fixed. The pad rotates back
    // beneath the nose, with a little extra give along its free margin.
    const release = smoothstep(x, 0.552, 0.659) * smoothstep(-split, 0, 0.021);
    const pad = muscle(x, split, 0.635, -0.019, 0.049, 0.012, 0.0);
    const side = Math.sign(z);
    const chin = smoothstep(Math.abs(z), 0.021, 0.077);
    const under = smoothstep(-split, 0.01, 0.074);
    const tendon = muscle(x, y, 0.285, -0.139, 0.108, 0.029, 0.24);
    const muscleBelly = muscle(x, y, 0.184, -0.153, 0.07, 0.067, -0.22);
    const cheek = smoothstep(x, 0.1, 0.15) * (1 - smoothstep(x, 0.34, 0.47)) * under;
    p.setXYZ(
      i,
      x - release * (0.0047 - 0.0026 * pad),
      y - (0.012 + 0.0021 * pad) * release - 0.0031 * cheek,
      z +
        release * (sideBias + 0.0036 * side * pad * chin) +
        side * chin * cheek * (0.0029 * tendon - 0.0054 * muscleBelly)
    );
  }
  addFacePose(head, p);
}

/** One breath per stride at speed. The upper wing lags the impact and
 * stays lifted through the longer part of a hard breath. At a walk the
 * slower, independent rhythm continues even with the feet at rest. */
export function nostrilFlare(seed: number, seconds: number, phase: number, gallop: number, effort: number) {
  const response = proportion(seed, 9),
    lag = proportion(seed, 18);
  const rest = 0.13 + 0.105 * Math.sin(seconds * (1.91 + 0.26 * response) + Math.PI * lag);
  const cycle = phase - 0.76 - 0.32 * lag;
  const lift = Math.sin(cycle + (0.17 + 0.13 * response) * Math.cos(cycle));
  const racing = 0.57 + 0.056 * response + 0.12 * effort + 0.25 * lift;
  return THREE.MathUtils.lerp(rest, racing, gallop);
}

/** The nostrils follow the stride. Short releases of the bit have their
 * own rhythm. Sample from the race clock so a replay can seek directly
 * to any stride without integrating a jaw spring from the start. */
export function jawRelease(seed: number, seconds: number, phase: number, gallop: number, effort: number) {
  const habit = ((seed >>> 16) % 131) / 130;
  const offset = (seed % 233) * ((Math.PI * 2) / 233);
  const cycle = seconds * (3.62 + 2.02 * habit) + offset + 0.71 * Math.sin(1.87 * seconds - offset);
  const pulse = (0.5 + 0.5 * Math.sin(cycle)) ** 3;
  const amplitude = 0.46 + 0.31 * Math.sin(1.19 * seconds + offset) + 0.15 * habit;
  const give = 0.5 + 0.5 * Math.sin(phase + 0.47 + habit);
  return (
    0.067 + pulse * amplitude * (0.8 - 0.32 * gallop) + gallop * (0.12 + 0.088 * effort + give * (0.1 + 0.17 * effort))
  );
}

// The fragment shader uses the same unposed landmarks as the mesh.
export const MOUTH_GLSL = /* glsl */ `
  float lipDistance(vec3 p) {
    return p.y + 0.081 ${lipBends.map(([dy, a, b]) => `- (${dy}) * smoothstep(${a}, ${b}, p.x)`).join("\n")};
  }
`;

// Redistribute vertices on the existing rings. Keep a row in the crease
// and one on either lip even where the jaw narrows toward the chin.
const lipSection: SectionAngle = (x, top, bottom, angle) => {
  if (x <= 0.505 || x >= 0.707) return angle;
  const weight = THREE.MathUtils.smoothstep(x, 0.505, 0.54) * (1 - THREE.MathUtils.smoothstep(x, 0.69, 0.707));
  const split = Math.acos(THREE.MathUtils.clamp((2 * (mouthLine(x) - bottom)) / (top - bottom) - 1, -1, 1));
  const a = Math.min(angle, 2 * Math.PI - angle);
  const ordinal = (a * HEAD_SIDES) / (2 * Math.PI);
  const band = 0.12;
  // Concentrate samples where the wall rolls over the nostril, keeping
  // the mouth crease and the row on the bridge in their original places.
  const bend = THREE.MathUtils.smoothstep(x, 0.55, 0.6);
  const wing = (u: number) => (split - band) * (u + 1.34 * u * (1 - u) * (0.72 - u) * bend);
  let target =
    ordinal < 18
      ? wing(ordinal / 18)
      : ordinal <= 22
        ? split + ((ordinal - 20) * band) / 2
        : THREE.MathUtils.lerp(split + band, Math.PI, (ordinal - 22) / 6);
  // Keep one row on the outside of the moving wing. Letting the crest
  // jump from ring to ring leaves a sawtooth edge on a deep inhalation.
  if (ordinal > 10 && ordinal < 18 && x > 0.55 && x < 0.676) {
    const crest = 0.011 - 0.041 * THREE.MathUtils.smoothstep(x, 0.55, 0.666);
    const at = Math.acos((2 * (crest - bottom)) / (top - bottom) - 1);
    target +=
      (at - wing(14 / 18)) *
      (1 - ((ordinal - 14) / 4) ** 2) ** 2 *
      THREE.MathUtils.smoothstep(x, 0.55, 0.576) *
      (1 - THREE.MathUtils.smoothstep(x, 0.642, 0.676));
  }
  return angle + weight * (target - a) * (angle < Math.PI ? 1 : -1);
};

// Short poll to eye, broad masseter under the orbit, a lifted throat and
// a distinct chin. Keep the bridge of the nose at the race's timing plane.
export function headShape(seed = 0) {
  // The cheek, forehead and nasal bone vary independently. Preserve the
  // bit position and the upper lip used by the timing camera.
  const cheek = proportion(seed, 4) * 0.008;
  const brow = proportion(seed, 13) * 0.007;
  const nose = proportion(seed, 21) * 0.005;
  const orbit = 0.021 + proportion(seed, 24) * 0.003;
  const airway = nostrilShape(seed);
  const arch = proportion(seed, 18) * 0.008;
  const head = contour(
    [
      [-0.09, 0.054, -0.09, 0.043],
      [-0.048, 0.132, -0.173, 0.11],
      [0.022, 0.171, -0.211, 0.147],
      [0.104, 0.186 + brow, -0.248 - cheek, 0.169 + cheek],
      // Roll the angle of the mandible into a shallow arc in front of
      // the masseter. Taper individual cheek depth along the same arc.
      [0.165, 0.186 + brow, -0.269 - cheek, 0.175 + cheek],
      [EYE.x, 0.177 + brow, -0.258 - cheek, 0.17 + cheek],
      [0.268, 0.171 + brow, -0.245 - cheek * 0.92, 0.161 + cheek],
      [0.309, 0.159, -0.225 - cheek * 0.73, 0.149 + cheek],
      [0.357, 0.143 + nose + arch * 0.32, -0.197 - cheek * 0.4, 0.136 + nose],
      [0.408, 0.121 + nose + arch * 0.57, -0.161 - cheek * 0.12, 0.119 + nose],
      [0.475, 0.106 + nose * 0.4, -0.127, 0.103 + nose],
      [0.526, 0.101, -0.118, 0.099],
      [0.57, 0.098, -0.139, 0.106],
      [0.588, 0.094, -0.151, 0.113 + nose * 0.23],
      [0.605, 0.089, -0.158, 0.117 + nose * 0.55],
      [0.622, 0.084, -0.1585, 0.119 + nose * 0.82],
      [0.64, 0.079, -0.153, 0.116 + nose],
      [0.68, 0.064, -0.126, 0.093 + nose],
      // Taper the soft tissue behind the nostril. The mouth closes under
      // the rolled front of the lip, short of the small terminal cap.
      [0.707, 0.042, -0.089, 0.066],
      [0.718, 0.01, -0.075, 0.047],
      [0.722, -0.038, -0.062, 0.022],
    ],
    HEAD_SIDES,
    (x, y) => {
      // The raised alar fold wraps around the hollow, above a soft upper lip.
      const nostril = alarProfile(x, y, airway);
      // The medial wing curls into the opening. Behind it the passage
      // recedes towards the cheek, leaving a shallower shelf on the
      // lip side. Carve the flanks only, preserving the finish outline.
      const u = (x - airway.x) / airway.rx;
      const v = (y - airway.y - (x - airway.x) * airway.slope) / airway.ry;
      const wall = THREE.MathUtils.smoothstep(0.75 * u - v, -0.26, 0.57);
      const curl = (0.009 + 0.016 * airway.fold) * medialFold(u, v);
      const split = y - mouthLine(x);
      const lips = THREE.MathUtils.smoothstep(x, 0.513, 0.55) * (1 - THREE.MathUtils.smoothstep(x, 0.693, 0.713));
      // Broad frontal plane between the eyes, transitioning to the two
      // slimmer nasal bones. A shallow channel runs behind each ala.
      // The orbital rim stands outside the temple, not buried in the
      // masseter. The curved ridge runs forwards to the tear duct and
      // drops away under the eye before the long crest of the cheek.
      const rim =
        orbit * muscle(x, y, 0.222, 0.081, 0.09, 0.074, 0.035) +
        0.007 * muscle(x, y, 0.236, 0.115, 0.075, 0.043, 0.11) -
        0.006 * muscle(x, y, 0.136, 0.08, 0.053, 0.049, 0.16) -
        0.006 * muscle(x, y, 0.302, 0.064, 0.041, 0.044, -0.37);
      // The zygomatic arch runs forward below the eye to the facial
      // crest. The masseter fans back from it to the angle of the jaw.
      // https://vanat.ahc.umn.edu/ungDissect/Lab18/Lab18.html
      const crest =
        0.012 * muscle(x, y, 0.212, -0.002, 0.145, 0.034, -0.21) +
        0.007 * muscle(x, y, 0.323, -0.019, 0.055, 0.029, -0.08) -
        0.008 * muscle(x, y, 0.276, -0.067, 0.067, 0.036, -0.22);
      // A fuller masseter carries the angle of the jaw further forward.
      // Leave the orbit above it and the bit beyond the cheekpiece fixed.
      const jaw =
        (0.032 + 0.42 * cheek) * muscle(x, y, 0.159 + 0.78 * cheek, -0.111, 0.122, 0.083, 0.32) +
        0.0055 * muscle(x, y, 0.187, -0.116, 0.08, 0.04, 0.35) +
        0.012 * muscle(x, y, 0.128, -0.164, 0.085, 0.054, 0.38) -
        0.013 * muscle(x, y, 0.193, -0.048, 0.122, 0.064, -0.22) -
        0.006 * muscle(x, y, 0.294, -0.13, 0.057, 0.061, 0.34) +
        0.008 * muscle(x, y, 0.222, -0.191, 0.092, 0.044, 0.41);
      return (
        rim +
        crest +
        jaw +
        0.027 * muscle(x, y, 0.177, 0.147, 0.167, 0.039, -0.091) +
        (0.03 + arch * 0.32) * muscle(x, y, 0.355, 0.106 + arch * 0.63, 0.126, 0.037, -0.21) +
        0.011 * muscle(x, y, 0.346, -0.11, 0.1, 0.052, 0.33) -
        0.006 * muscle(x, y, 0.459, 0.073, 0.112, 0.02, -0.17) +
        0.012 * muscle(x, y, 0.385, 0.003, 0.137, 0.025, 0.13) -
        0.006 * muscle(x, y, 0.42, 0.041, 0.081, 0.022, -0.16) +
        0.006 * muscle(x, y, 0.429, -0.078, 0.136, 0.034, 0.08) -
        0.004 * muscle(x, y, 0.425, -0.046, 0.133, 0.026, -0.1) +
        0.007 * muscle(x, y, 0.561, 0.025, 0.074, 0.043, -0.32) -
        0.013 * muscle(x, y, 0.592, 0.057, 0.085, 0.025, 0.14) +
        0.012 * muscle(x, y, 0.668, -0.05, 0.056, 0.021, -0.03) +
        (0.015 - 0.004 * wall) * Math.exp(-(((nostril - 1.08) / 0.41) ** 2)) -
        (0.057 - 0.009 * wall) * Math.exp(-1.54 * nostril ** 2) +
        curl +
        0.01 * muscle(x, y, 0.67, -0.006, 0.024, 0.016, -0.34) +
        0.01 * muscle(x, y, 0.614, 0.053, 0.028, 0.016, -0.19) +
        0.01 * muscle(x, y, 0.651, 0.024, 0.041, 0.014, -0.36) -
        0.011 * muscle(x, y, 0.58, 0.025, 0.021, 0.016, -0.55) -
        0.008 * muscle(x, y, 0.635, 0.059, 0.055, 0.016, -0.28) +
        lips *
          (0.008 * Math.exp(-(((split - 0.012) / 0.013) ** 2)) +
            0.014 * Math.exp(-(((split + 0.012) / 0.014) ** 2)) -
            0.016 * Math.exp(-((split / 0.0067) ** 2))) +
        0.021 * muscle(x, y, EYE.x - 0.006, EYE.y + 0.032, 0.068, 0.028, 0.18) +
        0.009 * muscle(x, y, EYE.x + 0.005, EYE.y - 0.028, 0.057, 0.015, Math.tan(EYE.angle)) -
        0.012 * muscle(x, y, EYE.x, EYE.y, 0.044, 0.018, Math.tan(EYE.angle)) -
        0.012 * muscle(x, y, 0.321, 0.033, 0.078, 0.04, -0.3)
      );
    },
    lipSection,
    true,
    muzzleSamples
  );
  // Flatten the bridge in cross-section. A shallow channel separates
  // the two nasal bones; the centreline and the entire muzzle stay put.
  const p = head.getAttribute("position");
  const { smoothstep } = THREE.MathUtils;
  for (let row = 0; row < p.count; row += HEAD_SIDES) {
    const x = p.getX(row),
      top = p.getY(row);
    const spread = smoothstep(x, 0.03, 0.2) * (1 - smoothstep(x, 0.423, 0.559));
    if (spread === 0) continue;
    const bottom = p.getY(row + HEAD_SIDES / 2);
    const jaw = smoothstep(x, 0.074, 0.215) * (1 - smoothstep(x, 0.396, 0.508));
    for (let j = row; j < row + HEAD_SIDES; j++) {
      // The two branches of the jaw carry the lower cheek out to each
      // side. Flatten the underside without moving its centre or the bit.
      const rise = p.getY(j) - bottom;
      const roll = 0.55 * rise * jaw * (1 - smoothstep(rise, 0.005, 0.09));
      const drop = top - p.getY(j);
      const lift = drop * 0.45 * (1 - smoothstep(drop, 0.008, 0.069));
      const ridge = 0.0015 * smoothstep(drop, 0, 0.004) * muscle(Math.abs(p.getZ(j)), drop, 0.037, 0, 0.015, 0.024, 0);
      p.setY(j, p.getY(j) + spread * (lift + ridge) - roll);
    }
  }
  shapeMuzzle(head, seed);
  fitNostrils(head, seed, airway);
  fitLowerJaw(head, seed);
  return head;
}

/** Sample actual vertices of the symmetric sculpt at assembly time. A band
 * follows the circumference, a cheek strap follows width at a fixed height. */
export function headSurface(head: THREE.BufferGeometry) {
  const p = head.getAttribute("position"),
    last = p.count - HEAD_SIDES;
  function slice(x: number) {
    let row = 0;
    while (row + HEAD_SIDES < last && x > p.getX(row + HEAD_SIDES)) row += HEAD_SIDES;
    const u = THREE.MathUtils.inverseLerp(p.getX(row), p.getX(row + HEAD_SIDES), x);
    const height = (j: number) => THREE.MathUtils.lerp(p.getY(row + j), p.getY(row + HEAD_SIDES + j), u);
    const width = (j: number) => THREE.MathUtils.lerp(p.getZ(row + j), p.getZ(row + HEAD_SIDES + j), u);
    return { height, width };
  }
  function flank(x: number, y: number) {
    const { height, width } = slice(x);
    if (y <= height(HEAD_SIDES / 2) || y >= height(0)) return 0;
    let j = 0;
    while (j + 1 < HEAD_SIDES / 2 && height(j + 1) > y) j++;
    return THREE.MathUtils.mapLinear(y, height(j), height(j + 1), width(j), width(j + 1));
  }
  function rim(x: number, a: number) {
    const { height, width } = slice(x);
    const index = (Math.acos(Math.cos(a)) * HEAD_SIDES) / (2 * Math.PI);
    const j = Math.min(Math.floor(index), HEAD_SIDES / 2 - 1);
    const y = THREE.MathUtils.lerp(height(j), height(j + 1), index - j);
    const z = THREE.MathUtils.lerp(width(j), width(j + 1), index - j) * Math.sign(Math.sin(a));
    return { y, z };
  }
  return { flank, rim };
}

// Curvature in the local frame of the eyelids. The exposed arc is smooth
// even where the underlying cheek is triangulated. At the orbital rim it
// rolls under the skin instead of exposing the back of an ellipsoid.
export const EYE_SLOPE = 0.083,
  EYE_CURVE = 18.5;
const CORNEA_RAKE = 0.285,
  CORNEA_CURVE_X = 12.35;
export function corneaDepth(orbit: number, x: number, y: number) {
  return orbit + 0.0195 - CORNEA_RAKE * x + EYE_SLOPE * y - CORNEA_CURVE_X * x * x - EYE_CURVE * y * y;
}

export function horseEye(surface: ReturnType<typeof headSurface>, side: number) {
  const c = Math.cos(EYE.angle),
    s = Math.sin(EYE.angle);
  const orbit = surface.flank(EYE.x, EYE.y);
  const points: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  function vertex(x: number, y: number, radius: number) {
    const px = EYE.x + x * c - y * s,
      py = EYE.y + x * s + y * c;
    const z = corneaDepth(orbit, x, y);
    // Tuck the rim into the face just beyond the wet edge. The
    // photographed outer skin continues the fold over the socket.
    const depth =
      radius <= 1.02
        ? z
        : THREE.MathUtils.lerp(z, surface.flank(px, py) - 0.0025, THREE.MathUtils.smoothstep(radius, 1.02, 1.21));
    points.push(px, py, side * depth);
    uv.push(0.5 + x * 10, 0.5 + y * 17);
    // Use the cornea's gradient all the way under the lid. Averaging
    // triangles at the rolled rim otherwise bends reflected straight lines.
    const nx = CORNEA_RAKE + 2 * CORNEA_CURVE_X * x,
      ny = 2 * EYE_CURVE * y - EYE_SLOPE;
    const inv = 1 / Math.hypot(nx, ny, 1);
    normals.push((c * nx - s * ny) * inv, (s * nx + c * ny) * inv, side * inv);
  }
  vertex(0, 0, 0);
  const segments = 36;
  for (const radius of [0.16, 0.32, 0.48, 0.64, 0.78, 0.88, 0.96, 1.02, 1.08, 1.14, 1.21, 1.33]) {
    const row = points.length / 3;
    for (let j = 0; j < segments; ++j) {
      const a = (side * j * Math.PI * 2) / segments;
      const x = 0.036 * radius * Math.cos(a),
        y = 0.02 * radius * Math.sin(a);
      vertex(x, y, radius);
      const i = row + j,
        next = row + ((j + 1) % segments);
      if (row === 1) indices.push(0, i, next);
      else indices.push(i - segments, i, next, next, next - segments, i - segments);
    }
  }
  const eye = new THREE.BufferGeometry();
  eye.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  eye.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  eye.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  // The eyes and fringe share a single draw. Only the whiskers move with the lips.
  eye.setAttribute("lipPull", new THREE.Float32BufferAttribute(points.length, 3));
  eye.setAttribute("chinDrop", new THREE.Float32BufferAttribute(points.length, 3));
  eye.setIndex(indices);
  return eye;
}

/** Batch the lashes and whiskers with the eyes. Negative U stores the
 * distance down to the closed lid, V the fraction from root to tip. */
export function faceFringe(head: THREE.BufferGeometry, surface: ReturnType<typeof headSurface>) {
  const pos = head.getAttribute("position");
  const roots: { first: number; edge: number; next: number; t: number }[] = [];
  const orbit = surface.flank(EYE.x, EYE.y);
  const points: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  let seed = 109;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function hair(x: number, y: number, z: number, dx: number, dy: number, dz: number, width: number, drop = 0) {
    const i = points.length / 3;
    // Follow the projected tangent so a nearly horizontal whisker
    // still has a visible tapered edge in profile.
    const rise = drop ? 0 : (width * dx) / Math.hypot(dx, dy);
    points.push(
      x - width,
      y - rise,
      z,
      x + width,
      y + rise,
      z,
      x + dx * 0.55 - width * 0.58,
      y + dy * 0.36 - rise * 0.58,
      z + dz * 0.53,
      x + dx * 0.55 + width * 0.58,
      y + dy * 0.36 + rise * 0.58,
      z + dz * 0.53,
      x + dx,
      y + dy,
      z + dz
    );
    for (const t of [0, 0, 0.5, 0.5, 1]) uv.push(-1 - drop, t);
    for (const [a, b, c] of [
      [0, 1, 2],
      [2, 1, 3],
      [2, 3, 4],
    ]) {
      if (dy * z < 0) indices.push(i + a, i + c, i + b);
      else indices.push(i + a, i + b, i + c);
    }
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 37; i++) {
      // The dense lashes stop short of the medial third of the lid.
      const u = ((i + rand()) / 37) * 1.42 - 0.97;
      const { upper, closed } = lidProfile(u);
      const span = 1 - u * u,
        lid = upper * 0.02;
      const x = EYE.x + u * 0.036 * Math.cos(EYE.angle) - lid * Math.sin(EYE.angle);
      const y = EYE.y + u * 0.036 * Math.sin(EYE.angle) + lid * Math.cos(EYE.angle);
      hair(
        x,
        y,
        side * (corneaDepth(orbit, u * 0.036, lid) - 0.0009),
        0.009 * u + 0.003,
        0.001 + rand() * 0.007,
        side * (0.008 + 0.023 * span * rand()),
        0.00028 + 0.00037 * rand(),
        lid - closed * 0.02
      );
    }
    // Place the roots by distance along the lips. Sampling by row
    // count would clump the hairs where the nostril has extra rings.
    let ring = 0;
    for (let i = 0; i < 52; i++) {
      const upper = i < 32;
      if (i === 32) ring = 0;
      const along = upper ? (i + rand()) / 32 : (i - 32 + rand()) / 20;
      const station = upper ? 0.608 + along * 0.1 : 0.582 + along * 0.076;
      const height = upper ? mouthLine(station) + 0.01 + rand() * 0.016 : -0.108 - rand() * 0.031;
      // Anchor on an actual edge, including where the pads curl back
      // towards the centre and their x differs from the bridge.
      while (pos.getX(ring + HEAD_SIDES) < station) ring += HEAD_SIDES;
      let j = ring;
      while (j + 1 < ring + HEAD_SIDES / 2 && pos.getY(j + 1) > height) j++;
      const t = THREE.MathUtils.inverseLerp(pos.getY(j), pos.getY(j + 1), height);
      const x = THREE.MathUtils.lerp(pos.getX(j), pos.getX(j + 1), t);
      const z = THREE.MathUtils.lerp(pos.getZ(j), pos.getZ(j + 1), t) - 0.0015;
      const length = 0.013 + rand() ** 2 * (upper ? 0.044 : 0.031);
      const rake = upper ? 0.13 + 0.67 * along : 0.22;
      // The other lip has a different breath bias and the chin can
      // move off centre. Mirror the edge indices, not the deformation.
      const edge = side > 0 ? j : ring + HEAD_SIDES - (j - ring);
      roots.push({ first: points.length / 3, edge, next: edge + side, t });
      hair(
        x,
        height,
        side * z,
        length * (rake + 0.53 * (rand() - 0.5)),
        -length * (0.25 + 0.63 * rand()),
        length * side * (0.67 + 0.31 * rand()),
        0.00029 + 0.0002 * rand()
      );
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  // Use the very edge supporting the root. Testing the tip's own height
  // would bend long upper whiskers down as they cross the mouth line.
  for (const [index, name] of ["lipPull", "chinDrop"].entries()) {
    const delta = new THREE.Float32BufferAttribute(points.length, 3);
    const pose = head.morphAttributes.position![index];
    const a = new THREE.Vector3(),
      b = new THREE.Vector3();
    for (const { first, edge, next, t } of roots) {
      a.fromBufferAttribute(pose, edge).lerp(b.fromBufferAttribute(pose, next), t);
      for (let k = first; k < first + 5; k++) delta.setXYZ(k, a.x, a.y, a.z);
    }
    g.setAttribute(name, delta);
  }
  g.setIndex(indices);
  computeVertexNormals(g);
  return g;
}

/** Limb stations are measured down the leg; their top/bottom values here
 * describe the forward and rear contour respectively before rotation. */
export function upperLeg(front: boolean) {
  const sections: Section[] = front
    ? [
        [-0.15, 0.11, -0.11, 0.1],
        [0.02, 0.155, -0.135, 0.13],
        [0.22, 0.095, -0.165, 0.093],
        [0.37, 0.088, -0.083, 0.069],
        [0.53, 0.061, -0.044, 0.05],
        [0.64, 0.06, -0.06, 0.056],
        [0.69, 0.04, -0.039, 0.042],
      ]
    : [
        [-0.18, 0.13, -0.165, 0.13],
        [0.02, 0.174, -0.167, 0.147],
        [0.18, 0.22, -0.13, 0.125],
        [0.3, 0.163, -0.142, 0.106],
        [0.45, 0.085, -0.122, 0.072],
        [0.59, 0.052, -0.105, 0.054],
        [0.645, 0.065, -0.09, 0.053],
        [0.69, 0.03, -0.044, 0.03],
      ];
  return contour(sections, 18).rotateZ(-Math.PI / 2);
}

export const cannon = () =>
  contour(
    [
      [-0.05, 0.044, -0.048, 0.044],
      [0.01, 0.059, -0.065, 0.057],
      [0.1, 0.038, -0.063, 0.041],
      [0.28, 0.032, -0.056, 0.034],
      [0.42, 0.04, -0.045, 0.04],
      [0.485, 0.053, -0.065, 0.054],
      [0.52, 0.033, -0.048, 0.04],
    ],
    16
  ).rotateZ(-Math.PI / 2);

export const pastern = () =>
  contour(
    [
      [-0.025, 0.045, -0.055, 0.045],
      [0.013, 0.055, -0.064, 0.051],
      [0.078, 0.082, -0.032, 0.043],
      [0.119, 0.098, -0.014, 0.049],
    ],
    14
  ).rotateZ(-Math.PI / 2);

export function oval(x: number, y: number, z: number) {
  return new THREE.SphereGeometry(1, 20, 12).scale(x, y, z);
}

type Point = [x: number, y: number, z: number];
export function piping(points: Point[], radius: number, sides = 5) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(curve, points.length * 3, radius, sides, false);
}

export function drapedCloth(side: number) {
  const g = new THREE.PlaneGeometry(1, 1, 26, 19);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    // Four rows wrap over the spine. Reserve the unprinted strip of the
    // texture for this return so numbers remain on the visible flank.
    const u = p.getX(i),
      row = 19 * (p.getY(i) + 0.5);
    const v = Math.min(row / 15, 1),
      top = Math.max(0, (row - 15) / 4);
    g.attributes.uv.setY(i, v * 0.962 + 0.038 * top);
    const x = -0.201 + u * 0.712 * side + 0.045 * (1 - v);
    const profile = THREE.MathUtils.smoothstep(x, -0.48, 0.18);
    // Follow the rise and width of the gluteal muscle. A cylindrical
    // panel cuts through the croup and loses its rear binding at a gallop.
    const haunch = THREE.MathUtils.smoothstep(-x, 0.305, 0.582);
    const mid = 1.439 - 0.045 * profile + 0.016 * haunch;
    const height = 1.836 - mid - 0.023 * Math.cos(u * 3) + 0.055 * haunch;
    const radius = 0.333 + 0.035 * profile + 0.025 * Math.abs(u) + 0.046 * haunch;
    const arc = v * 1.29 - 0.04 + top * (Math.PI / 2 - 1.25);
    const bias = 0.0029 * Math.sin(27 * x + 5 * v + side) * (1 - v);
    // Tension runs from each saddle flap back to the free corner. Give the
    // diagonal folds actual relief so they catch daylight as the skirt lifts.
    const free = (1 - THREE.MathUtils.smoothstep(v, 0.55, 0.95)) * THREE.MathUtils.smoothstep(-x, -0.13, 0.32);
    const pleat = (v + x * 0.84 + side * 0.04 + 0.06 * Math.sin(x * 8 + v * 3)) * 19.5;
    const tuck = free * (0.0024 + 0.0022 * Math.sin(pleat)) * (1 + 0.48 * Math.cos(11 * x + v));
    const corner = THREE.MathUtils.smoothstep(Math.abs(u), 0.44, 0.5) * (1 - THREE.MathUtils.smoothstep(v, 0, 0.13));
    const y = mid + height * Math.sin(arc) + bias + 0.012 * corner + 0.52 * tuck;
    const width =
      radius * Math.cos(arc) + (1 - top) * (0.01 + 0.006 * Math.sin(8 * u + 2 * v) + bias) + tuck + 0.004 * corner;
    p.setXYZ(i, x, y, side * width);
  }
  computeVertexNormals(g);
  return g;
}

// Wind lifts only the free skirt. Bake a travelling ripple in quadrature
// with matching normals so both the sun and the cast shadow see the fold.
export function looseHem(panel: THREE.BufferGeometry) {
  const { position, normal, uv } = panel.attributes;
  panel.morphTargetsRelative = true;
  panel.morphAttributes.position = [];
  panel.morphAttributes.normal = [];
  const shape = panel.clone();
  const p = shape.attributes.position;
  for (let mode = 0; mode < 3; mode++) {
    for (let i = 0; i < p.count; i++) {
      const x = position.getX(i),
        y = position.getY(i),
        z = position.getZ(i);
      const side = Math.sign(z),
        v = uv.getY(i);
      // The free edge trails the pressure wave coming from the rider's
      // boot. Change its wavelength across the bias and let the loose
      // corner curl upward before the gust actually lifts the skirt.
      const reach = THREE.MathUtils.smoothstep(-x, -0.073, 0.46);
      const hem = 1 - THREE.MathUtils.smoothstep(v, 0, 0.29);
      const free = (1 - THREE.MathUtils.smoothstep(v, 0.047, 0.63)) * reach;
      const phase = x * (26 + 8 * v) + 3.4 * v + 0.7 * Math.sin(x * 8 + side) + side * 0.71;
      const wave = mode === 1 ? Math.cos(phase) : Math.sin(phase);
      const lead = mode === 1 ? -Math.sin(phase) : Math.cos(phase);
      const lift = free * (mode === 0 ? 1 : (0.56 + 0.24 * hem) * wave);
      const curl = free * hem * (mode === 0 ? 0.01 : 0.008 * wave + 0.006 * lead);
      p.setXYZ(i, x - 0.002 * lift, y + 0.003 * lift + curl, z + 0.016 * side * lift);
    }
    computeVertexNormals(shape);
    const delta = (posed: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, base: typeof position) =>
      new THREE.Float32BufferAttribute(
        Float32Array.from(posed.array, (value, i) => value - base.array[i]),
        3
      );
    panel.morphAttributes.position.push(delta(p, position));
    panel.morphAttributes.normal.push(delta(shape.attributes.normal, normal));
  }
  shape.dispose();
  return panel;
}

export function maneTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const rand = (x: number) => THREE.MathUtils.euclideanModulo(Math.sin(x * 27.13) * 43691.378, 1);
  const gradient = ctx.createLinearGradient(0, 0, 0, 227);
  gradient.addColorStop(0, "#beb7b3");
  gradient.addColorStop(0.44, "#9b9490");
  gradient.addColorStop(0.9, "rgba(121,115,112,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < 3400; i++) {
    const x = rand(1 + i) * 1050,
      seed = rand(i + 8003),
      part = Math.sin(x * 0.044);
    const end = 172 + 48 * seed + 19 * part + 13 * Math.sin(x * 0.17);
    const drift = 7 * Math.sin(x * 0.029) + 6 * rand(i + 993) - 3;
    const value = Math.round(94 + 126 * rand(i + 758));
    ctx.beginPath();
    ctx.moveTo(x, -2);
    ctx.bezierCurveTo(x + drift * 0.4, 83, x + drift + 2 * part, end - 49, x + drift * 1.3 - 5.5, end);
    ctx.strokeStyle = `rgb(${value},${value - 3},${value - 6})`;
    ctx.lineWidth = 0.65 + seed;
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A varying elliptical section swept along a curved centreline. Used for
 * articulated clothing, where intersecting cylinders would leave hard seams. */
export function sweptForm(stations: [number, number, number, number, number][], sides = 14) {
  const path = new THREE.CatmullRomCurve3(stations.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const segments = (stations.length - 1) * 3;
  const vertices: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const along = new THREE.Vector3(),
    normal = new THREE.Vector3(),
    across = new THREE.Vector3(),
    center = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    path.getPoint(t, center);
    path.getTangent(t, along);
    normal.set(-along.y, along.x, 0).normalize();
    across.crossVectors(along, normal).normalize();
    const j = Math.min(Math.floor(i / 3), stations.length - 2),
      f = i / 3 - j;
    const depth = THREE.MathUtils.lerp(stations[j][3], stations[j + 1][3], f);
    const width = THREE.MathUtils.lerp(stations[j][4], stations[j + 1][4], f);
    for (let k = 0; k < sides; k++) {
      const a = (k * Math.PI * 2) / sides,
        u = depth * Math.cos(a),
        v = width * Math.sin(a);
      vertices.push(
        center.x + normal.x * u + across.x * v,
        center.y + normal.y * u + across.y * v,
        center.z + normal.z * u + across.z * v
      );
      uv.push(k / sides, 1 - t);
      if (i < segments) {
        const h = i * sides + k,
          next = i * sides + ((k + 1) % sides);
        indices.push(h, next, h + sides, next, next + sides, h + sides);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  computeVertexNormals(g);
  return g;
}
