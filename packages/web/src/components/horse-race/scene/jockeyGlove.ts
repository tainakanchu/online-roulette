import * as THREE from "three";
import { contour, sweptForm } from "./horseAnatomy";
import { computeVertexNormals } from "./vertexNormals";

const DIGIT_SIDES = 16;

// Positions in millimetres across a clenched hand, before wrist roll.
// The middle knuckle leads. The two outside fingers bend progressively
// closer to the palm, on opposite sides of the incoming strap.
const fingers = [
  { base: [2, 31, -27], proximal: [33, 18, -29], distal: [30, -4, -27], pad: [14, -12, -22], radius: 11.3, give: 0 },
  { base: [6, 36, -9], proximal: [37, 16, -8], distal: [30, -9, -9], pad: [12, -16, -8], radius: 11.5, give: 0.094 },
  { base: [-1, 33, 10], proximal: [29, 13, 10], distal: [23, -8, 8], pad: [6, -14, 6], radius: 10.6, give: 0.144 },
  { base: [-8, 29, 24], proximal: [18, 16, 28], distal: [14, -4, 24], pad: [0, -10, 16], radius: 9.0, give: 0.184 },
] as const;

// Both measurements are in metres in the horse frame. A rider can
// straighten an arm simply by sitting up. Blend the shoulder-to-wrist
// span with the grip's forward travel to isolate the actual send.
export function reinRelease(span: number, forward: number) {
  return THREE.MathUtils.smoothstep(0.5 * (span + forward), 0.52, 0.637);
}

type Panel = "palm" | "thumb" | "tab" | "cuff" | number;

function easeGrip(g: THREE.BufferGeometry, part: Panel) {
  const { position, normal } = g.attributes;
  const shift = new THREE.Float32BufferAttribute(position.count * 3, 3);
  const turn = new THREE.Float32BufferAttribute(position.count * 3, 3);
  // The index finger holds the rein bridge under the thumb throughout.
  if (typeof part === "number" && fingers[part].give > 0) {
    const { proximal, give } = fingers[part];
    // Rotate about the bent knuckle, with the smaller fingers uncurling
    // farther. Blend into the back of the hand before the webbing.
    const pivot = (position.count / DIGIT_SIDES - 1) / 2;
    const cx = proximal[0] / 1000,
      cy = proximal[1] / 1000;
    for (let row = 1; row <= pivot * 2; row++) {
      const bend = give * THREE.MathUtils.smoothstep(row / pivot, 0.56, 1.24);
      const c = Math.cos(bend) - 1,
        s = Math.sin(bend);
      for (let k = row * DIGIT_SIDES; k < (row + 1) * DIGIT_SIDES; k++) {
        const x = position.getX(k) - cx,
          y = position.getY(k) - cy;
        const nx = normal.getX(k),
          ny = normal.getY(k);
        shift.setXY(k, c * x - s * y, s * x + c * y);
        turn.setXY(k, c * nx - s * ny, s * nx + c * ny);
      }
    }
  }
  g.morphTargetsRelative = true;
  g.morphAttributes.position = [shift];
  g.morphAttributes.normal = [turn];
}

/** Carry the knitted edge under the glove binding. The forearm and grip
 * turn independently. The last rings follow the grip while the folds
 * above the cuff still follow the elbow, even on a long reach. */
export function fitGloveCuff(sleeve: THREE.BufferGeometry, sides: number, grip: THREE.Bone, joint: number) {
  const { position, skinIndex, skinWeight } = sleeve.attributes;
  const point = new THREE.Vector3(),
    fitted = new THREE.Vector3();
  grip.updateMatrix();
  for (let i = position.count - sides * 12; i < position.count; i++) {
    const fromEdge = Math.floor((position.count - i - 1) / sides);
    const amount = 1 - THREE.MathUtils.smootherstep(fromEdge, 4, 12);
    const turn = ((i % sides) * 2 * Math.PI) / sides;
    const radius = 0.031 + 0.006 * THREE.MathUtils.smoothstep(fromEdge, 0, 4);
    const x = -0.069 - 0.0026 * fromEdge;
    fitted.set(x, 0.013 + radius * Math.cos(turn), radius * Math.sin(turn)).applyMatrix4(grip.matrix);
    point.fromBufferAttribute(position, i).lerp(fitted, amount);
    position.setXYZ(i, point.x, point.y, point.z);
    skinIndex.setZ(i, joint);
    skinWeight.setXYZW(i, 0, 1 - amount, amount, 0);
  }
}

function handRelief(x: number, z: number) {
  return THREE.MathUtils.smoothstep(x, -0.059, 0) * (0.0019 * (1 - Math.cos(311 * z)) - 0.07 * z);
}

// A thin tab wrapping around the cuff and onto the back of the hand.
// Lay it out before wrist roll, in the same local frame as the palm.
function fasteningTab(side: number) {
  const tab = new THREE.BoxGeometry(1, 1, 1, 16, 1, 16);
  const p = tab.getAttribute("position"),
    uv = tab.getAttribute("uv");
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5,
      v = p.getZ(i) * 2;
    const x = -0.071 + 0.043 * u + 0.003 * v ** 4 * (1 - 2 * u);
    const z = v * (0.021 - 0.004 * THREE.MathUtils.smoothstep(u, 0.78, 1));
    const cuff = 1 - THREE.MathUtils.smoothstep(x, -0.062, -0.053);
    const top = 0.045 + 0.003 * cuff - 14 * z * z;
    const tendon = handRelief(x, side * z);
    const margin = Math.min(u * 2, (1 - u) * 2, 1 - Math.abs(v));
    const thickness = margin < 0.01 ? 0.0011 : 0.0022;
    const upper = p.getY(i) > 0;
    p.setXYZ(i, x, top + tendon + (upper ? thickness : -0.005), z);
    uv.setXY(i, margin, upper ? 1 : 0);
  }
  return tab;
}

/** The rein runs forward through the grip origin. Its bridge crosses
 * inward at y=17 mm between the thumb pad and the first finger. */
export function racingGlove(side: -1 | 1, white: boolean) {
  const hide = new THREE.Color(white ? "#d2d1cb" : "#373639");
  const palm = new THREE.Color(white ? "#84796b" : "#181616");
  const trim = new THREE.Color(white ? "#b8b6af" : "#4a4542");
  const pieces: THREE.BufferGeometry[] = [];
  const tint = new THREE.Color();
  function panel(g: THREE.BufferGeometry, color: THREE.Color, part: Panel) {
    const p = g.getAttribute("position"),
      uv = g.getAttribute("uv");
    const pigment: number[] = [];
    const dorsal = new THREE.Vector3(),
      underside = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      // The exposed outside of the fist is one continuous piece of
      // leather. Roll the palm lining under it, away from the side seam.
      const outsideHand = THREE.MathUtils.smoothstep(side * p.getZ(i), 0.016, 0.033);
      const cavity = THREE.MathUtils.smoothstep(0.014 - p.getY(i) - outsideHand * 0.01, 0, 0.032);
      tint.copy(color).lerp(palm, cavity * 0.74);
      const inward = THREE.MathUtils.smoothstep(-side * p.getZ(i), 0.002, 0.042);
      tint.multiplyScalar(1 - 0.23 * inward - 0.27 * cavity);
      if (typeof part === "number" || part === "thumb") {
        // Press a flat sewn panel over each finger. Displace only the
        // outer half of the sweep, leaving the rein contact untouched.
        if (i % DIGIT_SIDES === 0) {
          dorsal
            .fromBufferAttribute(p, i)
            .sub(underside.fromBufferAttribute(p, i + DIGIT_SIDES / 2))
            .multiplyScalar(0.5);
        }
        const angle = uv.getX(i) * 2 * Math.PI;
        const edge = side * Math.sin(angle),
          back = Math.max(0, Math.cos(angle));
        const outside = (part === 3 && edge > 0) || (part === 0 && edge < 0);
        const along = 1 - uv.getY(i);
        // Seam allowances bunch at the sides of a joint, while the leather
        // is stretched smooth over the crown of each bent knuckle.
        const joint =
          along + edge * (part === 1 || part === 3 ? -0.035 : 0.027) + (part === "thumb" ? -0.086 : 0.031 * (part - 1));
        const crease =
          (Math.exp(-(((joint - 0.335) / 0.033) ** 2)) + Math.exp(-(((joint - 0.625) / 0.023) ** 2))) *
          (1 - 0.64 * back ** 3);
        const seam = Math.exp(-(((back - 0.707) / 0.095) ** 2));
        const dent = 0.98 * back ** 0.62 - back - 0.022 * seam - 0.075 * crease * back;
        p.setXYZ(i, p.getX(i) + dent * dorsal.x, p.getY(i) + dent * dorsal.y, p.getZ(i) + dent * dorsal.z);
        // The back of the glove is continuous over the knuckles. Carry
        // the side gussets and their contact shadows only past the web.
        const split = THREE.MathUtils.smoothstep(along, 0.25, 0.48);
        const web = THREE.MathUtils.smoothstep(along, 0.19, 0.31) * (1 - THREE.MathUtils.smoothstep(along, 0.4, 0.58));
        const thumbContact = (part === 0 && edge < 0) || (part === "thumb" && edge > 0);
        tint.multiplyScalar(
          (1 - (outside ? 0.08 : 0.46) * split * edge ** 4) *
            (1 - (outside ? 0 : 0.59) * web * edge ** 2) *
            (1 - (thumbContact ? 0.52 : 0) * THREE.MathUtils.smoothstep(along, 0.24, 0.43) * edge ** 2) *
            (1 - 0.12 * split * seam) *
            (1 - 0.25 * crease)
        );
        // The cosine is continuous across the swept shell's wrap column.
        // Negative codes outside [-1,1] distinguish the panels below.
        uv.setXY(i, THREE.MathUtils.lerp(0.91, Math.cos(angle), split), (part === "thumb" ? 2 : 0) + joint);
      }
      const x = p.getX(i),
        y = p.getY(i),
        z = side * p.getZ(i);
      if (part === "palm") {
        uv.setXY(i, -2, 0);
        const seam = Math.exp(-(((-0.003 - 0.24 * x - y) / 0.0026) ** 2));
        const welt = Math.exp(-(((x + 0.055) / 0.003) ** 2));
        const fold = Math.max(0, Math.cos(311 * z)) ** 4;
        const pinch = x - 0.63 * y - 4.6 * y * y;
        const wrinkle =
          Math.exp(-(((pinch + 0.024) / 0.004) ** 2)) + 0.72 * Math.exp(-(((pinch + 0.008 + 0.36 * y) / 0.0028) ** 2));
        const tension = THREE.MathUtils.smoothstep(z, 0.023, 0.035) * THREE.MathUtils.smoothstep(x, -0.058, -0.031);
        // Continue the outside edge of the hand into the little finger.
        // Without this pad the rolled knuckle reads as a separate hook.
        const pad = Math.exp(-(((x - 0.011) / 0.013) ** 2 + ((y - 0.009) / 0.018) ** 2));
        p.setZ(i, side * (z + tension * (0.0062 * pad - 0.00094 * wrinkle - 0.00042 * seam)));
        tint.multiplyScalar(
          (1 - 0.39 * seam - 0.31 * welt) *
            (1 - 0.42 * fold * THREE.MathUtils.smoothstep(x, -0.041, 0)) *
            (1 - 0.14 * tension * wrinkle)
        );
      } else if (part === "tab") {
        const margin = uv.getX(i);
        uv.setXY(i, -3, margin);
        // Bound edge, line of topstitching and the woven centre.
        if (uv.getY(i) > 0 && margin > 0.01) {
          tint.lerp(hide, margin < 0.17 ? 0.89 : 0.6);
        } else tint.multiplyScalar(0.82);
      } else if (part === "cuff") {
        uv.setXY(i, -4, 0);
        tint.multiplyScalar(x > -0.055 || x < -0.074 ? 0.42 : 1);
      }
      tint.multiplyScalar(0.95 + 0.09 * Math.sin(859 * x + 461 * y) * Math.cos(735 * z - 241 * y));
      // Roll the knuckles out over the rein, preserving the grip origin
      // and the exact wrist that joins the sleeve in the animated rig.
      const roll = 0.32 * THREE.MathUtils.smootherstep(x, -0.067, -0.011) * THREE.MathUtils.smoothstep(y, -0.02, 0.018);
      const lateral = side * p.getZ(i);
      p.setY(i, y * Math.cos(roll) - lateral * Math.sin(roll));
      p.setZ(i, side * (lateral * Math.cos(roll) + y * Math.sin(roll)));
      pigment.push(tint.r, tint.g, tint.b);
    }
    computeVertexNormals(g);
    if (part === "palm" || typeof part === "number") {
      // The backs of all four fingers meet the same leather panel.
      // Blend the tangent across the join, clear of the moving folds.
      const normals = g.getAttribute("normal");
      const current = new THREE.Vector3(),
        panelNormal = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          z = p.getZ(i);
        if (part === "palm" && x < -0.036) continue;
        current.fromBufferAttribute(normals, i);
        if (typeof part === "number") {
          // Round the side of the padding where adjacent fingers
          // squeeze it flat. Keep the exposed edges of the fist intact.
          const k = i % DIGIT_SIDES;
          if (k === 0) {
            dorsal
              .fromBufferAttribute(p, i)
              .sub(underside.fromBufferAttribute(p, i + DIGIT_SIDES / 2))
              .normalize();
          }
          const outer = side * (k - DIGIT_SIDES / 2) < 0;
          if (part !== (outer ? 3 : 0)) {
            const gusset = 1 - THREE.MathUtils.smoothstep(Math.abs(uv.getX(i)), 0, 0.74);
            current.lerp(dorsal, 0.37 * gusset).normalize();
          }
        }
        const top =
          THREE.MathUtils.smoothstep(y, 0.02, 0.033) *
          (1 - THREE.MathUtils.smoothstep(Math.abs(x + 0.011), 0.004, 0.017)) *
          THREE.MathUtils.smoothstep(current.y, 0, 0.59);
        if (top) {
          panelNormal.set(-0.07, 1, 24 * z).normalize();
          current.lerp(panelNormal, 0.77 * top).normalize();
        }
        if (part === "palm" || part === 3) {
          const panel =
            THREE.MathUtils.smoothstep(side * z, 0.013, 0.029) *
            THREE.MathUtils.smoothstep(x, -0.036, -0.005) *
            (1 - THREE.MathUtils.smoothstep(x, 0.015, 0.027)) *
            (1 - THREE.MathUtils.smoothstep(Math.abs(y), 0.013, 0.026));
          panelNormal.set(19 * x, 36 * y - 0.02, side).normalize();
          const facing = THREE.MathUtils.smoothstep(current.z * side, -0.66, -0.1);
          current.lerp(panelNormal, 0.89 * panel * facing).normalize();
        }
        normals.setXYZ(i, current.x, current.y, current.z);
      }
    }
    easeGrip(g, part);
    g.setAttribute("color", new THREE.Float32BufferAttribute(pigment, 3));
    pieces.push(g);
  }

  // The palm tapers inside the finger roots, leaving the knuckles proud.
  const hand = contour(
    [
      [-0.081, 0.044, -0.012, 0.03],
      [-0.062, 0.046, -0.019, 0.033],
      [-0.042, 0.045, -0.017, 0.035],
      [-0.027, 0.044, -0.018, 0.039],
      [-0.017, 0.043, -0.019, 0.041],
      [-0.009, 0.04, -0.019, 0.04],
      [0.001, 0.035, -0.018, 0.038],
      [0.01, 0.028, -0.014, 0.034],
      [0.017, 0.019, -0.008, 0.028],
      [0.019, 0.012, 0.001, 0.013],
    ],
    36
  );
  const p = hand.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const z = side * p.getZ(i);
    p.setY(i, p.getY(i) + handRelief(p.getX(i), z) * THREE.MathUtils.smoothstep(p.getY(i), 0.016, 0.035));
  }
  panel(hand, hide, "palm");

  // Leave a flatter panel over each phalanx between the padded joints.
  // Tuck the fingertip under the palm, releasing the shortest one first.
  for (let i = 0; i < fingers.length; i++) {
    const {
      base: [bx, by, bz],
      proximal: [x, y, z],
      distal: [dx, dy, dz],
      pad: [px, py, pz],
      radius: r,
    } = fingers[i];
    const station = (
      a: number,
      b: number,
      c: number,
      depth: number,
      width: number
    ): [number, number, number, number, number] => [
      a / 1000,
      b / 1000,
      (side * c) / 1000,
      (r * depth) / 1000,
      (r * width) / 1000,
    ];
    panel(
      sweptForm(
        [
          station(-35, 22, bz * 0.65, 0.93, 1),
          station(bx - 15, by - 4, bz * 0.81, 1, 1.04),
          station(bx, by, bz, 1, 1.18),
          station((bx + x) / 2, (by + y) / 2 + 1.8, (bz + z) / 2, 0.88, 1.04),
          station(x, y, z, 1.08, 1.06),
          station((x + dx) / 2 + 1.4, (y + dy) / 2, (z + dz) / 2, 0.85, 1),
          station(dx, dy, dz, 0.93, 0.96),
          station(px, py, pz, 0.83, 0.9),
          station(px - 17, -7, pz * 0.77, 0.67, 0.72),
        ],
        DIGIT_SIDES
      ),
      hide,
      i
    );
  }
  // Press the bridge against the inside of the index finger. The thumb
  // crosses its leading edge and closes onto the padded first joint.
  panel(
    sweptForm(
      [
        [-0.05, 0.016, -0.022 * side, 0.018, 0.014],
        [-0.03, 0.019, -0.036 * side, 0.017, 0.014],
        [-0.006, 0.018, -0.044 * side, 0.016, 0.014],
        [0.017, 0.019, -0.048 * side, 0.014, 0.012],
        [0.031, 0.021, -0.044 * side, 0.012, 0.011],
        [0.037, 0.014, -0.037 * side, 0.01, 0.009],
        [0.036, 0.006, -0.027 * side, 0.004, 0.004],
      ],
      DIGIT_SIDES
    ),
    hide,
    "thumb"
  );

  // Bound elastic with a short fastening tab on the back of the hand.
  panel(
    contour(
      [
        [-0.08, 0.046, -0.019, 0.036],
        [-0.077, 0.048, -0.022, 0.038],
        [-0.058, 0.048, -0.022, 0.038],
        [-0.053, 0.046, -0.02, 0.035],
      ],
      20
    ),
    trim,
    "cuff"
  );
  panel(fasteningTab(side), trim, "tab");
  return pieces;
}
