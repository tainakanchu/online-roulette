import * as THREE from "three";

export const MAX_CAMERA_TILT = 0.082;

type Section = [x: number, y: number, z: number, width: number, depth: number, color?: number];

/** All coordinates are relative to the pan axis in course_props.py.
 * The operator turns with the head, looking down +Z through the offset finder. */
export function createCameraOperator(index: number) {
  const jacket = [0x294361, 0x30465a, 0x243859][index % 3];
  const skin = [0xc28b69, 0xd9a27c, 0xbf8962][index % 3];
  const panel = 0x172a42,
    trim = 0x9cbbca,
    pants = 0x333c47,
    fold = 0x232933;
  const hair = 0x221c1c,
    rubber = 0x14191e,
    shell = 0x35424b;
  const vertices: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const tint = new THREE.Color();

  // Horizontal tailoring sections keep hems, face and soles level. Transport
  // the section frame around the bent elbows and headset to avoid pinching.
  function form(color: number, rings: Section[], sides = 8, follow = false, yaw = 0) {
    const start = vertices.length / 3;
    const across = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const depth = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const tangent = new THREE.Vector3();
    for (let i = 0; i < rings.length; i++) {
      const [x, y, z, rx, rz, shade] = rings[i];
      tint.setHex(shade ?? color);
      if (follow) {
        const prev = rings[Math.max(i - 1, 0)],
          next = rings[Math.min(i + 1, rings.length - 1)];
        tangent.set(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]).normalize();
        depth.crossVectors(tangent, across).normalize();
        across.crossVectors(depth, tangent);
      }
      for (let j = 0; j < sides; j++) {
        const angle = (j * 2 * Math.PI) / sides;
        const a = rx * Math.cos(angle),
          b = rz * Math.sin(angle);
        vertices.push(x + a * across.x + b * depth.x, y + a * across.y + b * depth.y, z + a * across.z + b * depth.z);
        colors.push(tint.r, tint.g, tint.b);
        if (i > 0) {
          const row = start + (i - 1) * sides,
            u = row + j,
            v = row + ((j + 1) % sides);
          indices.push(u, v, u + sides, v, v + sides, u + sides);
        }
      }
    }
    const end = start + (rings.length - 1) * sides;
    for (let j = 1; j < sides - 1; j++) {
      indices.push(start, start + j + 1, start + j, end, end + j, end + j + 1);
    }
  }

  // Wide staggered stance. The nearer shoe steps outside the rear tripod
  // strut, and the other is set back to balance the lean into the eyecup.
  for (const left of [true, false]) {
    const foot = left ? -0.294 : 0.16,
      heel = left ? -0.548 : -0.604;
    const yaw = left ? -0.81 : 0.88;
    const sole = (y: number, advance: number, width: number, length: number, shade?: number): Section => [
      foot + advance * Math.sin(yaw),
      y,
      heel + advance * Math.cos(yaw),
      width,
      length,
      shade,
    ];
    const knee = left ? -0.233 : 0.117,
      bend = left ? -0.39 : -0.469;
    const hip = left ? -0.129 : 0.073;
    form(
      rubber,
      [
        sole(-1.01, 0.05, 0.055, 0.13),
        sole(-0.991, 0.05, 0.06, 0.133, 0x92989b),
        sole(-0.981, 0.05, 0.06, 0.133, 0x798188),
        sole(-0.972, 0.05, 0.061, 0.132),
        sole(-0.951, 0.041, 0.059, 0.117),
        sole(-0.913, 0, 0.053, 0.071),
        sole(-0.888, 0, 0.049, 0.062),
      ],
      10,
      false,
      yaw
    );
    form(pants, [
      [foot, -0.92, heel, 0.066, 0.069, fold],
      [foot, -0.893, heel, 0.067, 0.072],
      [foot, -0.853, heel, 0.066, 0.072, fold],
      [(foot + knee) / 2, -0.712, (heel + bend) / 2, 0.076, 0.085],
      [knee, -0.569, bend - 0.027, 0.073, 0.082, fold],
      [knee, -0.539, bend, 0.086, 0.088],
      [knee, -0.493, bend, 0.083, 0.092],
      [(knee + hip) / 2, -0.328, (bend - 0.53) / 2, 0.101, 0.107],
      [hip, -0.172, -0.542, 0.111, 0.119],
      [hip, -0.083, -0.542, 0.09, 0.109, fold],
    ]);
  }
  form(
    pants,
    [
      [-0.031, -0.197, -0.548, 0.144, 0.101],
      [-0.031, -0.152, -0.55, 0.198, 0.129],
      [-0.044, -0.051, -0.538, 0.177, 0.115, fold],
    ],
    12
  );

  // Gathered hem, loose weather shell, reflective seam across the yoke.
  form(
    jacket,
    [
      [-0.033, -0.141, -0.544, 0.193, 0.138, panel],
      [-0.039, -0.106, -0.541, 0.201, 0.145, panel],
      [-0.055, -0.081, -0.54, 0.217, 0.153],
      [-0.063, -0.041, -0.543, 0.202, 0.139],
      [-0.075, 0.005, -0.537, 0.194, 0.132, panel],
      [-0.096, 0.055, -0.535, 0.194, 0.142],
      [-0.14, 0.19, -0.518, 0.227, 0.152],
      [-0.142, 0.195, -0.517, 0.228, 0.153, trim],
      [-0.145, 0.208, -0.516, 0.229, 0.152, trim],
      [-0.146, 0.214, -0.514, 0.229, 0.151, panel],
      [-0.148, 0.258, -0.512, 0.214, 0.134, panel],
      [-0.172, 0.301, -0.505, 0.149, 0.115],
      [-0.186, 0.316, -0.498, 0.096, 0.089],
    ],
    14
  );
  form(
    panel,
    [
      [-0.173, 0.285, -0.512, 0.114, 0.111],
      [-0.19, 0.306, -0.513, 0.131, 0.119, jacket],
      [-0.204, 0.346, -0.503, 0.107, 0.108],
      [-0.208, 0.352, -0.498, 0.09, 0.093],
    ],
    10
  );

  // One continuous sleeve per arm. The far elbow comes back to work the
  // pan handle while the near hand reaches forward to the focus controls.
  const sleeveStart = vertices.length;
  form(
    jacket,
    [
      [-0.262, 0.237, -0.508, 0.07, 0.079, panel],
      [-0.332, 0.223, -0.483, 0.078, 0.095],
      [-0.384, 0.164, -0.426, 0.084, 0.082],
      [-0.411, 0.111, -0.371, 0.069, 0.071, panel],
      [-0.421, 0.078, -0.309, 0.079, 0.08],
      [-0.395, 0.083, -0.24, 0.068, 0.074],
      [-0.35, 0.116, -0.142, 0.067, 0.062],
      [-0.293, 0.149, -0.041, 0.052, 0.05],
      [-0.287, 0.152, -0.033, 0.043, 0.043, panel],
      [-0.268, 0.16, -0.007, 0.041, 0.042, panel],
    ],
    10,
    true
  );
  form(
    jacket,
    [
      [0.007, 0.224, -0.522, 0.071, 0.079, panel],
      [0.064, 0.182, -0.561, 0.087, 0.097],
      [0.093, 0.073, -0.642, 0.074, 0.076],
      [0.123, -0.01, -0.691, 0.067, 0.068, panel],
      [0.164, -0.062, -0.695, 0.074, 0.077],
      [0.215, -0.071, -0.669, 0.063, 0.066],
      [0.273, -0.076, -0.633, 0.049, 0.05],
      [0.281, -0.077, -0.63, 0.042, 0.041, panel],
      [0.305, -0.079, -0.616, 0.039, 0.041, panel],
    ],
    10,
    true
  );
  form(
    skin,
    [
      [-0.283, 0.152, -0.022, 0.033, 0.034],
      [-0.238, 0.17, 0.018, 0.031, 0.048],
      [-0.216, 0.181, 0.052, 0.024, 0.045],
      [-0.2, 0.193, 0.082, 0.013, 0.032],
    ],
    8,
    true
  );
  form(
    skin,
    [
      [0.292, -0.079, -0.621, 0.03, 0.032],
      [0.332, -0.08, -0.604, 0.038, 0.045],
      [0.367, -0.082, -0.597, 0.039, 0.043],
      [0.386, -0.08, -0.599, 0.022, 0.027],
    ],
    8,
    true
  );
  // Thumbs oppose the grip. Keep the fingertips flush with the focus panel.
  form(
    skin,
    [
      [0.302, -0.064, -0.62, 0.016, 0.021],
      [0.325, -0.046, -0.613, 0.016, 0.019],
      [0.358, -0.043, -0.591, 0.014, 0.015],
      [0.366, -0.052, -0.58, 0.009, 0.012],
    ],
    6,
    true
  );
  form(
    skin,
    [
      [-0.254, 0.184, 0.016, 0.021, 0.019],
      [-0.229, 0.204, 0.012, 0.016, 0.016],
      [-0.202, 0.219, 0.013, 0.014, 0.014],
      [-0.192, 0.219, 0.017, 0.008, 0.011],
    ],
    6,
    true
  );

  // Cheek and brow frame the right eye against the viewfinder. Hair runs
  // down the nape, leaving the face visible from the side of the lens.
  const neckStart = vertices.length;
  form(skin, [
    [-0.214, 0.31, -0.484, 0.061, 0.07],
    [-0.243, 0.374, -0.46, 0.067, 0.074],
  ]);
  form(
    skin,
    [
      [-0.262, 0.341, -0.398, 0.039, 0.045],
      [-0.262, 0.366, -0.414, 0.061, 0.07],
      [-0.262, 0.416, -0.425, 0.079, 0.091],
      [-0.262, 0.45, -0.423, 0.078, 0.099],
      [-0.262, 0.477, -0.431, 0.081, 0.101],
      [-0.262, 0.518, -0.442, 0.073, 0.08],
    ],
    12
  );
  form(
    skin,
    [
      [-0.262, 0.402, -0.336, 0.014, 0.011, 0x834f3c],
      [-0.262, 0.413, -0.328, 0.018, 0.019],
      [-0.262, 0.436, -0.331, 0.012, 0.014],
      [-0.262, 0.459, -0.334, 0.013, 0.012],
    ],
    6
  );
  for (const x of [-0.294, -0.23]) {
    form(
      hair,
      [
        [x, 0.447, -0.338, 0.01, 0.005],
        [x, 0.451, -0.337, 0.016, 0.007],
        [x, 0.454, -0.338, 0.012, 0.004],
      ],
      6
    );
    form(
      hair,
      [
        [x, 0.461, -0.339, 0.021, 0.008],
        [x, 0.469, -0.34, 0.019, 0.008],
      ],
      6
    );
  }
  form(
    0x864b40,
    [
      [-0.262, 0.376, -0.347, 0.021, 0.004],
      [-0.262, 0.383, -0.345, 0.022, 0.006],
    ],
    6
  );
  form(
    hair,
    [
      [-0.258, 0.363, -0.49, 0.062, 0.045],
      [-0.262, 0.426, -0.478, 0.085, 0.071],
      [-0.262, 0.477, -0.447, 0.092, 0.102],
      [-0.262, 0.506, -0.44, 0.085, 0.107],
      [-0.262, 0.542, -0.442, 0.064, 0.078],
      [-0.262, 0.556, -0.444, 0.029, 0.041],
    ],
    12
  );
  for (const x of [-0.358, -0.166]) {
    form(rubber, [
      [x, 0.388, -0.45, 0.017, 0.022],
      [x, 0.41, -0.45, 0.028, 0.044],
      [x, 0.458, -0.45, 0.029, 0.046, shell],
      [x, 0.485, -0.45, 0.017, 0.028],
    ]);
  }
  form(
    shell,
    [
      [-0.363, 0.45, -0.453, 0.009, 0.017],
      [-0.355, 0.512, -0.453, 0.009, 0.017],
      [-0.317, 0.556, -0.453, 0.009, 0.017],
      [-0.262, 0.566, -0.453, 0.009, 0.017],
      [-0.207, 0.556, -0.453, 0.009, 0.017],
      [-0.169, 0.512, -0.453, 0.009, 0.017],
      [-0.161, 0.45, -0.453, 0.009, 0.017],
    ],
    6,
    true
  );
  form(
    rubber,
    [
      [-0.374, 0.425, -0.439, 0.005, 0.005],
      [-0.373, 0.39, -0.365, 0.005, 0.005],
      [-0.332, 0.381, -0.334, 0.005, 0.005],
      [-0.323, 0.381, -0.331, 0.013, 0.013],
      [-0.299, 0.381, -0.33, 0.012, 0.012],
    ],
    6,
    true
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  // Follow the small tilt of the camera head without lifting the boots.
  // One relative morph lets the GPU blend from the shoulders through the
  // sleeves and from the collar to the eye. At full tilt the grip rises 5 cm.
  const fullTilt = MAX_CAMERA_TILT;
  const c = Math.cos(fullTilt) - 1,
    s = Math.sin(fullTilt);
  const offset = new Float32Array(vertices.length);
  for (let i = sleeveStart; i < vertices.length; i += 3) {
    const x = vertices[i],
      y = vertices[i + 1],
      z = vertices[i + 2];
    const weight =
      i >= neckStart
        ? THREE.MathUtils.smoothstep(y, 0.31, 0.37)
        : x < 0
          ? THREE.MathUtils.smoothstep(z, -0.32, -0.04)
          : THREE.MathUtils.smoothstep(x, 0.14, 0.29);
    offset[i + 1] = weight * (y * c - z * s);
    offset[i + 2] = weight * (y * s + z * c);
  }
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = [new THREE.BufferAttribute(offset, 3)];
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "Camera operator";
  mesh.receiveShadow = mesh.castShadow = true;
  return {
    mesh,
    tilt(pitch: number) {
      mesh.morphTargetInfluences![0] = THREE.MathUtils.clamp(pitch / fullTilt, 0, 1);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
