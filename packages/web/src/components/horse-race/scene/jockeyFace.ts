import * as THREE from "three";
import { contour } from "./horseAnatomy";
import { computeVertexNormals } from "./vertexNormals";

// The rear meridians are also used to fit the hair below the helmet.
export const FACE_SIDES = 72;

/** Front relief and pigment on a single face keep the mouth, nostrils and eye
 * sockets attached to the skull even when viewed from the other rail. */
export function faceShape(features: THREE.Vector3) {
  const g = contour(
    [
      [-0.108, -0.044, -0.053, 0.005],
      [-0.106, -0.022, -0.061, 0.019],
      [-0.101, 0.022, -0.077, 0.034],
      [-0.092, 0.051, -0.085, 0.051],
      [-0.08, 0.069, -0.086, 0.064],
      [-0.068, 0.083, -0.086, 0.073],
      [-0.06, 0.09, -0.089, 0.076],
      [-0.053, 0.095, -0.091, 0.078],
      [-0.046, 0.098, -0.092, 0.08],
      [-0.033, 0.101, -0.093, 0.083],
      [-0.025, 0.102, -0.093, 0.085],
      [-0.017, 0.103, -0.092, 0.087],
      [-0.009, 0.104, -0.091, 0.089],
      [0.001, 0.103, -0.089, 0.09],
      [0.017, 0.102, -0.088, 0.091],
      [0.032, 0.106, -0.087, 0.09],
      [0.05, 0.106, -0.09, 0.086],
      [0.073, 0.089, -0.088, 0.082],
      [0.1, 0.071, -0.068, 0.066],
      // Concentrate the same number of meridians over the nose and lips.
      // The front of the skull is at pi before rotating into the rider frame.
    ],
    FACE_SIDES,
    undefined,
    (_x, _top, _bottom, a) => a + 0.54 * Math.sin(a),
    false,
    sections =>
      sections.flatMap(([y], i) => {
        if (i === sections.length - 1) return [i];
        // Sample both rolls of the lips and the recess between them. The
        // outer corners sit a few millimetres lower than the centre.
        const steps = y >= -0.06 && y < -0.046 ? 5 : y >= -0.033 && y < -0.009 ? 6 : 3;
        return Array.from({ length: steps }, (_, j) => i + j / steps);
      })
  ).rotateZ(Math.PI / 2);
  const pos = g.getAttribute("position"),
    colors: number[] = [];
  const breath = pos.clone(),
    effort = pos.clone();
  // Keep the original section coordinates for pigment. Width, chin height
  // and nose projection change the geometry; the painted features must move
  // with it, including the inner corners of the nostrils and the lower lip.
  const landmarks = g.getAttribute("uv");
  const lipLine = new THREE.Float32BufferAttribute(pos.count, 1);
  const color = new THREE.Color(),
    flesh = new THREE.Color("#c68f7e"),
    lips = new THREE.Color("#875149"),
    stubble = new THREE.Color("#997c73");
  const { x: boneWidth, y: mouthSet, z: projection } = features;
  const feature = (y: number, z: number, cy: number, cz: number, sy: number, sz: number) =>
    Math.exp(-(((y - cy) / sy) ** 2 + ((z - cz) / sz) ** 2));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = Math.abs(pos.getZ(i));
    landmarks.setXY(i, y, pos.getZ(i));
    const front = THREE.MathUtils.smoothstep(x, 0.02, 0.083);
    const side = Math.sign(pos.getZ(i));
    const tipY = -0.016 - 0.0024 * projection;
    const noseTip = feature(y, z, tipY, 0, 0.0135, 0.0122 + boneWidth * 0.0016);
    const bridge = feature(y, z, 0.006, 0, 0.032, 0.013 + 0.002 * boneWidth);
    const wing = feature(y, z, -0.018, 0.017 + 0.002 * boneWidth, 0.01, 0.0078);
    const socket = feature(y, z, 0.026, 0.045, 0.014, 0.021);
    const cheek = feature(y - 0.33 * (z - 0.056), z, -0.012, 0.056, 0.029, 0.026);
    // The two peaks of the bow frame a shallower central dip. Keep the
    // lower lip full in the middle, narrowing at the tucked corners.
    const bow = 1 - THREE.MathUtils.smoothstep(z, 0, 0.009);
    const mouthWidth = 0.026 + boneWidth * 0.002 + projection * 0.0025;
    const reach = THREE.MathUtils.smoothstep(z, 0.008, mouthWidth);
    const lipHeight =
      -0.052 -
      (0.0031 + 0.0011 * projection - 0.0011 * side * mouthSet) * reach -
      0.00072 * bow +
      0.00034 * Math.exp(-(((z - 0.009) / 0.005) ** 2));
    // Carry the seam into the fragment shader. The painted opening and
    // the jaw hinge then stay together as either side of the lip moves.
    lipLine.setX(i, lipHeight);
    const upperLip = feature(y, z, lipHeight + 0.0048 - 0.0008 * bow, 0.008, 0.0045, 0.018);
    const lowerLip = feature(y, z, lipHeight - 0.0057, 0, 0.0069, 0.02);
    const mouth = feature(y, z, lipHeight, 0, 0.0029, 0.031);
    const nostrilX = 0.014 + 0.002 * boneWidth;
    const nostril = feature(y - 0.22 * (z - nostrilX), z, -0.024 - 0.002 * projection, nostrilX, 0.0036, 0.006);
    // Wrap from the outside of the nostril around the corner of the
    // mouth. Carry most of the volume on the cheek side of the fold.
    const depth = THREE.MathUtils.clamp(-y - 0.018, 0, 0.048);
    const fold = 0.023 + 0.002 * boneWidth + depth * (0.78 + 0.12 * mouthSet - 8.8 * depth);
    const smileLine = feature(y, z, -0.034, fold, 0.018, 0.007 + 0.11 * depth);
    const cushion = feature(y, z, -0.031, fold + 0.01, 0.018, 0.014);
    const jaw = feature(y, z, -0.084, 0.012, 0.013, 0.034);
    const underLip = feature(y, z, lipHeight - 0.015, 0, 0.0067, 0.018);
    const corner = feature(y, z, lipHeight, mouthWidth + 0.002, 0.008, 0.01);
    const philtrum = feature(y, z, -0.035, 0, 0.01, 0.005);
    const hollow = feature(y - 0.52 * (z - 0.06), z, -0.043, 0.06, 0.023, 0.024);
    // The rounded tip and the wings are separated by an oblique groove.
    // Leave the nasal spine below the tip visible in profile.
    const columella = feature(y, z, -0.026 - 0.002 * projection, 0, 0.0064, 0.0055);
    const dome = feature(y, z, tipY - 0.001, 0.0056, 0.0086, 0.0066);
    const sulcus = feature(y, z - 0.27 * (y + 0.018), -0.019, 0.025 + 0.002 * boneWidth, 0.009, 0.004);
    const nose =
      (0.0114 + 0.0026 * projection) * noseTip +
      (0.0141 + 0.002 * projection) * bridge +
      (0.0084 + 0.0012 * boneWidth) * wing +
      0.0036 * columella -
      0.0024 * nostril -
      0.0006 * philtrum +
      0.0029 * dome -
      0.001 * sulcus;
    const maxilla = feature(y, z, -0.043, 0, 0.02, 0.025);
    const midFace =
      (0.0053 + 0.0034 * mouthSet) * maxilla -
      0.009 * socket +
      (0.0067 + 0.0024 * boneWidth) * cheek -
      (0.00145 - 0.0005 * mouthSet) * smileLine +
      (0.0019 + 0.001 * boneWidth) * cushion -
      (0.0032 + 0.0019 * mouthSet) * hollow;
    // Round the slope into the chin. The crease beneath the lip is
    // shallow even when the lower lip protrudes during an exhale.
    const chin =
      (0.0081 + projection * 0.0033) * jaw +
      (0.0044 - 0.0013 * mouthSet) * upperLip +
      (0.0061 + 0.0012 * mouthSet) * lowerLip -
      0.0014 * mouth -
      0.0006 * underLip -
      0.0024 * corner;
    // Round the chin through to the underside, leaving the strap's
    // contact point behind it fixed across the range of jaw shapes.
    const pad = feature(y, z, -0.088, 0, 0.016, 0.033) * THREE.MathUtils.smoothstep(x, 0.027, 0.06);
    pos.setX(i, x + front * (nose + midFace + chin) + pad * (0.004 + 0.002 * mouthSet - 0.001 * projection));
    const lower = THREE.MathUtils.smoothstep(-y, 0.012, 0.076);
    const jawline = THREE.MathUtils.smoothstep(-y, 0.051, 0.1);
    // The underside rises back towards the earlobe. Vary the angle of
    // the mandible independently of the pointed or broad chin in front.
    const rise = 1 - THREE.MathUtils.smoothstep(x, -0.058, 0.052);
    // The cheekbone runs back towards the ear under the goggle seal.
    // Give the side plane its own relief instead of displacing only the
    // frontal profile. Taper to zero before the ear and chin webbing.
    const sidePlane = THREE.MathUtils.smoothstep(z, 0.033, 0.069) * THREE.MathUtils.smoothstep(x, 0.008, 0.036);
    const malar = feature(y + 0.21 * (x - 0.047), x, -0.021, 0.047, 0.014, 0.033);
    const buccal = feature(y + 0.46 * (x - 0.042), x, -0.04, 0.042, 0.021, 0.029);
    // Keep the angle of the jaw behind the softer plane of the cheek.
    // Its width tapers into the chin, clear of the ear and the webbing.
    const angle = feature(y, x, -0.061, 0.018, 0.018, 0.028);
    const volume =
      sidePlane *
      ((0.0021 + 0.0009 * boneWidth) * malar - (0.0017 + 0.0011 * mouthSet) * buccal + 0.0031 * boneWidth * angle);
    // A soft pad at the corners of the jaw and the plane beneath the
    // cheekbone differ from the smaller, mobile muscles beside the nose.
    const jawPad = feature(y, x, -0.073, 0.039, 0.018, 0.027) * sidePlane;
    const chinWidth = feature(y, z, -0.086, 0.033, 0.016, 0.025) * front;
    const noseBias = 0.0015 * mouthSet * (noseTip + 0.55 * bridge);
    const nostrilRim = wing * (0.0012 + 0.0017 * boneWidth) - 0.0009 * sulcus;
    const asymmetry = 0.0019 * mouthSet * malar * sidePlane + front * noseBias;
    pos.setZ(
      i,
      pos.getZ(i) *
        (1 +
          0.092 * boneWidth * lower -
          (0.036 + 0.022 * mouthSet) * hollow -
          (0.085 - 0.067 * boneWidth) * front * jawline) +
        asymmetry +
        side *
          (volume + front * nostrilRim + (0.0018 + 0.003 * boneWidth) * jawPad + 0.0025 * (1 - projection) * chinWidth)
    );
    pos.setY(
      i,
      y +
        front *
          (0.0025 * mouthSet * lower -
            0.007 * projection * jawline +
            0.0011 * wing -
            0.0012 * columella +
            0.0016 * nostril) +
        rise * jawline * (0.01 - 0.003 * mouthSet)
    );
    // Separate the lower lip at the fitted mouth line, rolling the chin
    // slightly back. Let the movement die out at the hinge under the ear.
    const hinge = THREE.MathUtils.smoothstep(x, -0.024, 0.078);
    const part =
      hinge *
      THREE.MathUtils.smoothstep(lipHeight - y, -0.003, 0.006) *
      (1 - 0.42 * THREE.MathUtils.smoothstep(z, 0.013, 0.052));
    // Flare the alae as air comes in. The lower lip rolls forward a
    // little on the descending jaw, narrowing the mouth at the corners.
    const flare = front * wing * (1 + 0.24 * side * projection);
    // As the jaw drops, stretch the cheek behind the corner and draw
    // it in. This surface is visible even in a near-profile tracking shot.
    const draw = sidePlane * (0.74 * buccal + 0.39 * angle) * (1 + 0.15 * side * mouthSet);
    // The lips draw slightly apart on the side away from the clenched
    // cheek. Preserve the hinge at the jaw and the height of the brow.
    const release = part * (1 + 0.24 * side * mouthSet * THREE.MathUtils.smoothstep(z, 0.008, 0.028));
    breath.setXYZ(
      i,
      pos.getX(i) - release * (0.0033 - 0.0025 * lowerLip) + 0.0008 * flare - 0.0016 * draw,
      pos.getY(i) - 0.0112 * release + 0.0014 * flare + 0.0011 * front * upperLip - 0.0031 * draw,
      pos.getZ(i) + side * (0.0017 * flare - 0.0018 * corner * front - 0.0036 * draw)
    );
    // Breathing and clenching can coincide. Lift the cheek towards the
    // lower rim, draw the corners back and tighten the jaw below the ear.
    const lift = feature(y - 0.38 * (z - 0.046), z, -0.033, 0.046, 0.021, 0.024) * front * (1 + 0.23 * side * mouthSet);
    const pull = corner * front * (1 - 0.32 * side * mouthSet);
    const clench = feature(y, x, -0.047, 0.016, 0.021, 0.028);
    const masseter = clench * (1 + 0.26 * side * mouthSet) + 0.36 * jawPad;
    // Clenching shortens the centre of the lips, but the muscle running
    // up alongside the nose pulls one side of the upper lip higher.
    const tension = front * feature(y, z, -0.04, 0.016, 0.015, 0.01) * (1 + 0.65 * side * mouthSet);
    const press = front * (0.0009 * lowerLip - 0.0006 * upperLip);
    effort.setXYZ(
      i,
      pos.getX(i) - 0.0044 * pull - 0.0015 * lift + 0.0012 * lowerLip * front + 0.0012 * tension,
      pos.getY(i) +
        0.0057 * lift -
        (0.0018 + 0.0021 * side * mouthSet) * pull +
        0.0029 * malar * sidePlane +
        0.0023 * tension +
        press,
      pos.getZ(i) +
        side * (0.002 * lift + 0.0031 * pull + 0.0042 * masseter - 0.0014 * hollow * front + 0.0017 * sidePlane * malar)
    );
    color.copy(flesh).lerp(stubble, front * THREE.MathUtils.smoothstep(-y, 0.042, 0.105) * 0.48);
    color.lerp(lips, front * Math.min(1, upperLip * 0.62 + lowerLip * 0.55 + mouth));
    color.multiplyScalar(1 - front * (0.15 * socket + nostril * 0.35 + mouth * 0.21 + smileLine * 0.065));
    colors.push(color.r, color.g, color.b);
  }
  // Baking normals for both poses makes the highlights follow the moving
  // lip and cheek, including when seen from the shaded side of the track.
  g.setAttribute("lipLine", lipLine);
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const poses = [breath, effort];
  g.morphAttributes.position = poses;
  g.morphAttributes.normal = poses.map(p => {
    g.setAttribute("position", p);
    computeVertexNormals(g);
    return g.getAttribute("normal").clone();
  });
  g.setAttribute("position", pos);
  computeVertexNormals(g);
  return g;
}

/** A single band of skin continues from the collar around the jaw. Project
 * both moving surfaces into the neck's coordinates after the expression
 * morphs so they share a tangent, pigment and sheen where they meet. */
export function connectJaw(
  face: THREE.Object3D,
  portrait: THREE.Material,
  nape: THREE.Bone,
  skin: THREE.MeshStandardMaterial
) {
  const surface = "centroid varying vec4 vCollar; centroid varying vec3 vCollarNormal;\n";
  for (const part of [portrait, skin]) {
    const jaw = part !== skin;
    // Hair is batched in the face's parent group, the neck is in the
    // nape bone's own frame. Take the relative pose at each draw.
    const local = jaw ? face : face.parent!;
    const transform = new THREE.Matrix4();
    const frame = {
      get value() {
        return transform.copy(nape.matrixWorld).invert().multiply(local.matrixWorld);
      },
    };
    const prepare = part.onBeforeCompile;
    part.customProgramCacheKey = () => (jaw ? "jockey-jaw" : "jockey-nape");
    part.onBeforeCompile = (shader, renderer) => {
      prepare.call(part, shader, renderer);
      shader.uniforms.uCollarTone = { value: skin.color };
      shader.uniforms.uInCollar = frame;
      shader.vertexShader =
        surface +
        "uniform mat4 uInCollar;\n" +
        shader.vertexShader.replace(
          "#include <project_vertex>",
          `
          {
            bool hair = ${jaw ? "false" : "vHair.x > 0.5"};
            bool above = ${jaw ? "true" : "hair"};
            // Follow the skin beneath the hair and lay the last few
            // millimetres of each lock nearly parallel to the neck.
            float lift = hair ? mix(-0.003, 0.006, smoothstep(0.005, 0.32, uv.y)) : 0.0;
            vec3 root = transformed - normal * lift;
            vec3 p = above ? (uInCollar * vec4(root, 1.0)).xyz : root;
            float rise = dot(p.xy, vec2(0.58, 0.815));
            float front = dot(p.xy, vec2(0.815, -0.58));
            float radius = length(vec2(front, 0.96 * p.z));
            float roll = smoothstep(0.018, 0.046, rise) * (1.0 - smoothstep(0.089, 0.122, rise));
            float join = roll * (1.0 - smoothstep(0.070, 0.086, radius));
            // Ease both profiles onto a common arc. Keep a small difference
            // in their slopes so there are no coplanar faces when turning.
            vec3 tube = vec3(front * vec2(0.815, -0.58), p.z);
            float curve = 0.060 + 0.016 * smoothstep(0.036, 0.100, rise);
            float fit = join * smoothstep(0.044, 0.057, radius);
            vec3 move = tube * (fit * 0.91 * (curve - radius) / max(radius, 0.001));
            p += move;
            transformed -= normal * lift * (0.59 * (1.0 - smoothstep(0.08, 0.33, uv.y)));
            transformed += above ? move * mat3(uInCollar) : move;
            vCollar = vec4(p, hair ? join * (1.0 - smoothstep(0.06, 0.29, uv.y)) : join);
            // The lower normals follow the throat and the upper ones
            // turn towards the back of the skull.
            vec3 skull = vec3(p.xy - vec2(0.073, 0.099), 1.37 * p.z);
            vec3 outward = mix(tube, skull, 0.82 * smoothstep(0.002, 0.088, rise));
            vCollarNormal = normalMatrix * (above ? outward * mat3(uInCollar) : outward);
          }
          #include <project_vertex>
        `
        );
      shader.fragmentShader =
        surface +
        "uniform vec3 uCollarTone;\n" +
        shader.fragmentShader.replace(
          "#include <lights_physical_fragment>",
          `
          if (vCollar.w > 0.0) {
            float rise = dot(vCollar.xy, vec2(0.58, 0.815));
            float front = dot(vCollar.xy, vec2(0.815, -0.58));
            float shade = mix(0.61, 0.40, smoothstep(-0.048, 0.044, front));
            float muscle = (front - 0.042 + 0.50 * rise) / 0.017;
            float ridge = (0.48 + 0.52 * uExpression.y) * smoothstep(0.013, 0.056, abs(vCollar.z));
            shade *= 1.0 + ridge * (0.24 * exp(-muscle * muscle) - 0.25 * exp(-pow2(muscle - 1.29)));
            vec3 pigment = uCollarTone * shade * (0.885 + 0.23 * noise3(vCollar.xyz * 7.2).g);
            diffuseColor.rgb = mix(diffuseColor.rgb, pigment, vCollar.w);
            roughnessFactor = mix(roughnessFactor, 0.79, vCollar.w);
            normal = normalize(mix(normal, normalize(vCollarNormal), vCollar.w));
          }
          #include <lights_physical_fragment>
        `
        );
    };
  }
}
