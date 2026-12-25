import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { computeVertexNormals } from "./vertexNormals";

const { smoothstep } = THREE.MathUtils;
const rows = 24,
  sides = 40;

// Local tangent frame (column-major) and second derivatives of the
// forehead within 6 cm of the right ear pivot. Mirror z for the left.
export const EAR_SOCKET = {
  frame: [0.835, 0.551, 0, 0.347, -0.525, 0.777, -0.428, 0.649, 0.629],
  curvature: [3.7, -1.35, -1.35, 7.31],
} as const;

function section(t: number, u: number, front: boolean) {
  const span = Math.sin(Math.PI * t),
    open = smoothstep(t, 0.18, 0.48);
  const socket = 1 - smoothstep(t, 0.12, 0.38);
  const width = 0.029 * (1 - t) + 0.023 * span ** 0.84 + 0.006 * Math.sqrt(1 - t);
  const arch = 0.53 * (1 - t) + 0.78 * span ** 0.75;
  const bowl = Math.sqrt(Math.max(0, 1 - u * u));
  const rim = Math.exp(-(((Math.abs(u) - 0.83) / 0.145) ** 2));
  // A muscular tube at the poll opens into a thin, rolled leaf. Both
  // faces follow the same curve. They meet at the margins and apex.
  const fold = open * (0.008 * rim - 0.029 * bowl * bowl);
  const wall = bowl * (0.027 - open * (0.022 - 0.002 * rim));
  const keel = Math.exp(-(((u + 0.17 - 0.38 * t) / 0.25) ** 2));
  const spine = front ? 0 : 0.008 * keel * bowl * open;
  // Flare the base into the poll and taper the buried end, so the
  // flat cap cannot rotate out through the skin when the ears pin back.
  const taper = 0.18 + 0.82 * smoothstep(t, 0, 0.042);
  const x =
    -0.017 * t * t +
    0.011 * span +
    0.009 * u * span +
    (arch + 0.28 * socket) * taper * (fold + (front ? wall : -wall) - spine);
  const z = (width + 0.004 * socket) * taper * u + 0.008 * t * t - 0.008 * span;
  return { x, y: 0.211 * t - 0.041, z, rim, keel, open };
}

/** One continuous cartilage shell and the hairs rooted in it. Feed the
 * existing two ear instances so all detail follows their swivel. */
export function earShell(coat: string) {
  const positions: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    index: number[] = [];
  const base = new THREE.Color(coat),
    dark = new THREE.Color("#160f12"),
    c = new THREE.Color();
  const hair = new THREE.Color("#bcaa93"),
    lining = new THREE.Color("#4f3532");
  const fringe: number[] = [];
  const add = (x: number, y: number, z: number, u: number, t: number, strand = -1) => {
    positions.push(x, y, z);
    fringe.push(Math.round(127 * strand));
    uv.push(u, t);
    colors.push(c.r, c.g, c.b);
  };
  for (let row = 0; row < rows; row++) {
    const t = row / rows,
      tip = smoothstep(t, 0.57, 0.95);
    const leaf = smoothstep(t, 0.22, 0.48);
    for (let col = 0; col < sides; col++) {
      const angle = (col * Math.PI * 2) / sides;
      const u = Math.sin(angle),
        front = Math.cos(angle) > 0;
      const { x, y, z, rim, keel, open } = section(t, u, front);
      const edge = smoothstep(Math.abs(u), 0.65, 0.98);
      c.copy(base);
      if (front) {
        const hollow = open * (1 - smoothstep(Math.abs(u), 0.31, 0.82));
        c.lerp(lining, 0.94 * hollow).lerp(dark, 0.77 * hollow);
        c.lerp(hair, 0.14 * rim * open * (1 - tip));
      } else {
        c.multiplyScalar(1 + leaf * (-0.22 + 0.38 * keel - 0.14 * rim));
      }
      c.lerp(dark, (0.71 * edge + (1 - edge) * 0.88 * tip) * leaf);
      add(x, y, z, u, t);
      const a = row * sides + col,
        next = row * sides + ((col + 1) % sides);
      if (row < rows - 1) index.push(a, a + sides, next, next, a + sides, next + sides);
      else index.push(a, rows * sides, next);
      if (row === 0) index.push(a, next, rows * sides + 1);
    }
  }
  c.copy(base).lerp(dark, 0.88);
  add(-0.017, 0.17, 0.008, 0, 1);
  c.copy(base);
  add(0, -0.045, 0, 0, 0);

  // Hair follows the rim for a few millimetres before curling across
  // the cup. A shorter fringe catches the sun on the back silhouette.
  let seed = 82;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (const side of [-1, 1])
    for (let i = 0; i < 116; i++) {
      const inner = i < 82,
        t = 0.29 + 0.62 * rand();
      const u = side * (inner ? 0.46 + 0.35 * rand() : 0.948 + 0.05 * rand());
      const length = (inner ? 0.012 + 0.029 * rand() : 0.003 + 0.007 * rand()) * (1 - t * t);
      const splay = inner ? -0.36 - 0.38 * rand() : 0.25 + 0.2 * rand();
      const width = (inner ? 0.0007 : 0.00045) * (0.7 + rand() * 0.6);
      const at = positions.length / 3,
        pale = rand() ** 2;
      const twist = (rand() - 0.5) * Math.PI;
      c.copy(base).lerp(inner ? lining : dark, (inner ? 0.85 : 0.6) * smoothstep(t, 0.24, 0.58));
      for (const step of [0, 0.52, 1]) {
        const v = t + (step * length) / 0.211;
        const drift = section(v, u, inner);
        const x = drift.x + (inner ? 1 : -1) * length * step * (0.36 - 0.46 * step);
        const z = drift.z + side * length * splay * step;
        c.lerp(hair, step * (0.085 + 0.26 * pale) * (inner ? 1 : 0.28));
        if (step === 1) add(x, drift.y, z, u, v, step);
        else {
          const w = width * (1 - step);
          const dx = Math.sin(twist) * w,
            dz = Math.cos(twist) * w;
          add(x - dx, drift.y, z - dz, u, v, step);
          add(x + dx, drift.y, z + dz, u, v, step);
        }
      }
      index.push(at, at + 2, at + 1, at + 1, at + 2, at + 3, at + 2, at + 4, at + 3);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("fringe", new THREE.Int8BufferAttribute(fringe, 1, true));
  g.setIndex(index);
  computeVertexNormals(g);
  return g;
}

export function earMaterial(fur: THREE.IUniform<THREE.DataTexture>) {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.76,
    side: THREE.DoubleSide,
    transparent: true,
    forceSinglePass: true,
  });
  material.onBeforeCompile = shader => {
    centroidColors(shader);
    shader.uniforms.uEarFur = fur;
    const varying = `
      centroid varying vec2 vPinna;
      varying vec3 vEarAxis;
      centroid varying float vEarRoot;
      centroid varying float vFringe;
    `;
    shader.vertexShader =
      "attribute float fringe;\n" +
      varying +
      shader.vertexShader
        .replace(
          "#include <normal_vertex>",
          `
      vec3 rootShift = vec3(0.0);
      vFringe = fringe;
      vPinna = uv;
      vEarAxis = normalize(mat3(modelViewMatrix) * instanceMatrix[1].xyz);
      vEarRoot = 0.0;
      if (uv.y < 0.54) {
        // Signed height over the scalp changes as the ear swivels.
        mat3 axes = mat3(instanceMatrix);
        vec3 side = vec3(1.0, 1.0, sign(instanceMatrix[3].z));
        mat3 socket = mat3(${EAR_SOCKET.frame});
        mat2 curvature = mat2(${EAR_SOCKET.curvature});
        vec3 p = (side * (axes * position)) * socket;
        vec2 slope = curvature * p.xy;
        float height = p.z + 0.5 * dot(slope, p.xy);
        // Spread the last centimetre laterally and flatten it against
        // the skull instead of ending the tube in a hard contact line.
        float root = 1.0 - smoothstep(0.34, 0.54, uv.y);
        float spread = root * (1.0 - smoothstep(-0.009, 0.018, height));
        vec2 dr = 0.007 * spread * p.xy / max(length(p.xy), 0.025);
        float rise = -0.83 * height * root * (1.0 - smoothstep(0.0, 0.031, abs(height)));
        rise -= dot(dr, slope + 0.5 * curvature * dr);
        vec3 shift = side * (socket * vec3(dr, rise));
        // Undo the non-uniform instance scale before adding the shift.
        rootShift = (shift * axes) / vec3(dot(axes[0], axes[0]), dot(axes[1], axes[1]), dot(axes[2], axes[2]));
        slope += curvature * dr;
        vec3 scalp = normalMatrix * (side * (socket * vec3(slope, 1.0)));
        vEarRoot = (1.0 - smoothstep(0.006, 0.035, height)) * root;
        transformedNormal = mix(transformedNormal, scalp, vEarRoot);
      }
      #include <normal_vertex>
    `
        )
        .replace(
          "#include <begin_vertex>",
          `
      #include <begin_vertex>
      transformed += rootShift;
    `
        );
    shader.fragmentShader =
      varying +
      "uniform sampler2D uEarFur;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        vec2 earUV = vec2(vPinna.y + 0.07 * vPinna.x * vPinna.x,
          0.32 * vPinna.x + 0.048 * sin(vPinna.y * 5.0) - 0.10 * vPinna.x * vPinna.y);
        vec2 down = texture2D(uEarFur, earUV).rg - 0.5;
        vec2 locks = vec2(0.45 * earUV.x, earUV.y * (0.44 + 0.74 * vPinna.y));
        down += 0.72 * (texture2D(uEarFur, locks + 0.36).rg - 0.5);
        diffuseColor.rgb *= 1.0 - 0.095 * vEarRoot;
        diffuseColor.rgb *= 1.0 + (0.87 * down.g + 0.27 * down.r) * (1.0 - 0.72 * vEarRoot);
        // The solid cup is drawn before the fine hairs in this instance.
        // Let the lit tips taper into it rather than flashing white as
        // the ear swivels across a pixel.
        if (vFringe >= 0.0) {
          diffuseColor.a = mix(0.63, 0.16, vFringe);
          diffuseColor.rgb *= 0.74;
        }
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        normal = normalize(normal + (0.35 - 0.25 * vEarRoot) * down.r * cross(normal, vEarAxis));
      `
        )
        .replace(
          "#include <opaque_fragment>",
          `
        vec3 earEye = normalize(vViewPosition);
        float grazing = pow(1.0 - clamp(dot(normal, earEye), 0.0, 1.0), 3.0);
        float edge = smoothstep(0.71, 0.99, abs(vPinna.x));
        float thin = smoothstep(0.24, 0.63, vPinna.y) * (0.24 + 0.76 * edge);
        float fuzz = grazing * (0.81 + down.g) * smoothstep(0.11, 0.49, vPinna.y);
        // Continue the broad, cool reflection of the sky across the
        // joint, softening it as the longer ear hairs turn upright.
        vec3 skyRay = inverseTransformDirection(reflect(-earEye, normal), viewMatrix);
        float openSky = smoothstep(-0.35, 0.4, skyRay.y);
        float sheen = 0.012 + 0.013 * openSky + 0.021 * grazing;
        outgoingLight += vec3(0.90, 0.94, 1.0) * sheen
          * (0.34 - 0.08 * vEarRoot) * (1.0 + 0.54 * down.g + 0.21 * down.r);
        outgoingLight += vec3(0.014, 0.012, 0.010) * fuzz;
        #if NUM_DIR_LIGHTS > 0
          vec3 sun = directionalLights[0].direction;
          float through = smoothstep(0.03, 0.84, -dot(normal, sun)) * thin;
          float forward = max(0.0, -dot(earEye, sun));
          outgoingLight += directionalLights[0].color * (vec3(0.037, 0.010, 0.005) * through
            + vec3(0.022, 0.017, 0.012) * forward * fuzz);
        #endif
        #include <opaque_fragment>
      `
        );
  };
  return material;
}
