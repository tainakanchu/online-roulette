import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ModelNode } from "./models";
import { contour, piping, sweptForm } from "./horseAnatomy";
import { GroomGait } from "./paddockGait";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { computeVertexNormals } from "./vertexNormals";

type Point = [number, number, number];
const { clamp, lerp, smoothstep } = THREE.MathUtils;

export function createGroomMaterial(faces: THREE.Texture, shirt: number) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform());
    shader.uniforms.uGroomFace = { value: faces };
    shader.uniforms.uGroomShirt = { value: new THREE.Color(shirt) };
    shader.vertexShader =
      `
      attribute vec3 faceSample;
      attribute vec2 surfaceFinish;
      varying vec3 vFaceSample;
      varying vec2 vFinish;
      varying vec3 vClothPos;
    ` +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vFaceSample = faceSample; vFinish = surfaceFinish; vClothPos = position;
    `
      );
    shader.fragmentShader =
      NOISE3D_GLSL +
      `
      uniform sampler2D uGroomFace;
      uniform vec3 uGroomShirt;
      varying vec3 vFaceSample;
      varying vec2 vFinish;
      varying vec3 vClothPos;
    ` +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
      #include <color_fragment>
      vec3 p = vClothPos;
      float detail = 1.0 - smoothstep(0.001, 0.0035, length(fwidth(p)));
      float relief = 0.0;
      if (vFinish.y < -1.5) {
        // Tapered locks break up the outline. Fine fibres catch the light
        // along the head, without moving through the hair on head turns.
        float lock = noise3(p * vec3(12.0, 0.65, 12.0)).g - 0.5;
        diffuseColor.rgb *= 1.0 + 0.83 * lock;
        relief = 0.00058 * detail * lock;
      } else if (vFinish.y < -0.5) {
        // Keep pore and whisker detail in rest space, fading it on long lenses.
        vec3 portrait = texture2D(uGroomFace, vFaceSample.xy).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, portrait, vFaceSample.z);
        vec2 skin = noise3(p * 8.5).rg - 0.5;
        relief = 0.00012 * detail * skin.g;
        diffuseColor.rgb *= 1.0 + 0.12 * skin.r + 0.065 * detail * skin.g;
      } else if (vFinish.y > 0.0) {
        if (vFinish.y > 0.9) diffuseColor.rgb *= uGroomShirt;
        float twill = noise3(p * vec3(7.0, 15.0, 7.0)).g - 0.5;
        float stress = 1.0 - smoothstep(0.0, 0.15,
          min(min(abs(p.y - 1.00), abs(p.y - 0.48)), min(abs(p.y - 1.25), abs(p.y - 0.15))));
        vec3 cut = vec3(p.x, 4.5 * p.y + 1.7 * p.z + 0.12 * sin(9.0 * p.x + 18.0 * p.z), p.z);
        float folds = noise3(cut * 1.84).r;
        float crease = (0.5 - folds) * (0.26 + 0.74 * stress) * vFinish.y;
        diffuseColor.rgb *= 1.0 - 0.53 * crease + 0.20 * detail * twill;
        relief = 0.00011 * detail * twill - 0.0046 * crease;
      }
    `
        )
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n roughnessFactor = vFinish.x;")
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 tx = cross(dy, normal), ty = cross(normal, dx);
        float det = dot(dx, tx);
        normal = normalize(max(abs(det), 1e-12) * normal - sign(det) * (dFdx(relief) * tx + dFdy(relief) * ty));
      `
        );
  };
  return material;
}

type Finish = [color: string, roughness: number, fabric?: number];
type Influence = [bone: THREE.Bone, weight: (x: number, y: number, z: number, t: number) => number];
const bell = (distance: number, width: number) => Math.exp(-((distance / width) ** 2));
const leather: Finish = ["#362c29", 0.46];
const black: Finish = ["#181d24", 0.51];
const iron: Finish = ["#aaaca7", 0.28];

/** Author garments once in the same neutral pose as the rig. All entrants
 * of a given build reuse the resulting buffers, including the skin weights. */
class Tailor {
  readonly pieces: THREE.BufferGeometry[] = [];
  readonly rig = new GroomGait();
  readonly skin: Finish;
  readonly shirt: Finish;
  readonly trim: Finish;
  readonly trousers: Finish;
  constructor(readonly female: boolean) {
    this.skin = [female ? "#cf987b" : "#b47b60", 0.71, -1];
    this.shirt = [female ? "#91abc2" : "#e0ddcf", 0.79, 1];
    this.trim = [female ? "#c8d6e2" : "#eee9dc", 0.68, 0.55];
    this.trousers = [female ? "#273548" : "#333844", 0.78, 0.72];
  }

  add(g: THREE.BufferGeometry, bone: THREE.Bone, finish: Finish, ...blends: Influence[]) {
    const p = g.getAttribute("position"),
      uv = g.getAttribute("uv");
    const color = new THREE.Color(finish[0]);
    const values = new Float32Array(p.count * 3);
    const faces = new Float32Array(p.count * 3);
    const surface = new Float32Array(p.count * 2);
    const ids = new Uint16Array(p.count * 4),
      weights = new Float32Array(p.count * 4);
    const a = this.rig.bones.indexOf(bone);
    const joints = blends.map(([other]) => this.rig.bones.indexOf(other));
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      // A trouser panel blends from pelvis to thigh to shin. The
      // primary joint carries the weight left over by its neighbours.
      ids[i * 4] = a;
      let remaining = 1;
      for (let j = 0; j < blends.length; j++) {
        const w = blends[j][1](x, y, z, 1 - uv.getY(i));
        ids[i * 4 + j + 1] = joints[j];
        weights[i * 4 + j + 1] = w;
        remaining -= w;
      }
      weights[i * 4] = Math.max(0, remaining);
      surface[i * 2] = finish[1];
      surface[i * 2 + 1] = finish[2] ?? 0;
      let shade = 1;
      if (finish === this.skin) {
        if (y > 1.458) {
          const plate = this.female ? 1 : 0;
          const h = (y - 1.72 * 0.13) / 0.87;
          faces[i * 3] = (plate + clamp(0.523 + z * (this.female ? 6.18 : 5.85), 0.11, 0.89)) / 2;
          faces[i * 3 + 1] = clamp((this.female ? 0.516 : 0.528) + (h - 1.574) * 3.1, 0.025, 0.96);
          faces[i * 3 + 2] =
            smoothstep(y, 1.46, 1.492) * smoothstep(x, 0.023, 0.057) * (1 - smoothstep(Math.abs(z), 0.047, 0.073));
        }
        shade = 1 - 0.39 * bell(y - 1.447, 0.055) - 0.17 * bell(y - 1.607, 0.023);
        if (bone !== this.rig.head && bone !== this.rig.chest) {
          shade *= 1 - 0.27 * bell(y - 1.205, 0.04);
        }
      } else if (finish[2]) {
        const armpit = smoothstep(Math.abs(z), 0.118, 0.182) * Math.exp(-(((y - 1.236) / 0.07) ** 2));
        shade = 1 - 0.34 * armpit - 0.25 * bell(y - 0.96, 0.024);
        if (finish === this.trousers) {
          const inside = 1 - smoothstep(Math.abs(z), 0.01, 0.08);
          shade *= 1 - 0.3 * inside * bell(y - 0.74, 0.16) - 0.3 * bell(y - 0.92, 0.017);
        }
      }
      values[i * 3] = color.r * shade;
      values[i * 3 + 1] = color.g * shade;
      values[i * 3 + 2] = color.b * shade;
    }
    for (const attr of Object.keys(g.attributes)) if (attr !== "position" && attr !== "normal") g.deleteAttribute(attr);
    g.setAttribute("color", new THREE.BufferAttribute(values, 3));
    g.setAttribute("faceSample", new THREE.BufferAttribute(faces, 3));
    g.setAttribute("surfaceFinish", new THREE.BufferAttribute(surface, 2));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(ids, 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
    this.pieces.push(g);
  }
}

function head(tailor: Tailor, node: ModelNode) {
  const { female, rig, skin } = tailor;
  const add = (g: THREE.BufferGeometry, finish: Finish) => tailor.add(g, rig.head, finish);
  // Keep the original facial grid, helmet and ponytail. The shoulder and
  // chin belong to different bones, so cut the neck below the jawline.
  for (const { geometry: g, materialName } of node.parts) {
    if (!["Skin", "HairM", "Helmet"].includes(materialName)) {
      g.dispose();
      continue;
    }
    g.scale(1 / 1.5, (female ? 1.72 / 1.6 : 1) / 1.5, 1 / 1.5);
    if (materialName === "Skin") {
      const p = g.getAttribute("position"),
        index = g.index!;
      const triangles: number[] = [];
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i),
          b = index.getX(i + 1),
          c = index.getX(i + 2);
        if (Math.min(p.getY(a), p.getY(b), p.getY(c)) >= 1.458) triangles.push(a, b, c);
      }
      g.setIndex(triangles);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i),
          y = p.getY(i),
          z = p.getZ(i);
        const h = (y - 1.72 * 0.13) / 0.87;
        const nose = Math.exp(-(((h - 1.525) / 0.031) ** 2 + (z / 0.02) ** 2));
        p.setX(i, x - 0.016 * nose * smoothstep(x, 0.066, 0.093));
      }
      computeVertexNormals(g);
    }
    add(g, materialName === "Skin" ? skin : materialName === "HairM" ? ["#211918", 0.64, -2] : ["#202631", 0.39]);
  }
  const hair: Finish = [female ? "#2f201c" : "#211d1c", 0.66, -2];
  const width = female ? 0.94 : 1;
  // Sculpted hair cap around the nape, with layered locks behind both ears.
  add(
    contour(
      [
        [1.475, 0.056, 0.032, 0.018],
        [1.492, 0.066, 0.016, 0.05],
        [1.538, 0.079, 0.009, 0.07],
        [1.595, 0.092, -0.006, 0.087],
        [1.626, 0.088, -0.016, 0.085],
      ],
      24
    )
      .rotateZ(Math.PI / 2)
      .scale(1, 1, width),
    hair
  );
  for (const side of [-1, 1]) {
    const point = (x: number, y: number, z: number): Point => [x, y, side * width * z];
    for (let i = 0; i < 6; i++) {
      const a = i * 0.012;
      add(
        sweptForm(
          [
            [0.007 - a, 1.628, side * width * (0.084 - a * 0.35), 0.013, 0.006],
            [-a, 1.575, side * width * (0.085 - a * 0.43), 0.013, 0.006],
            [-0.019 - a * 0.7, 1.544 - 0.009 * i, side * width * (0.078 - 0.7 * a), 0.002, 0.001],
          ],
          6
        ),
        hair
      );
    }
    // Wisps at the temple soften the edge of the hair cap on head turns.
    for (let i = 0; i < 7; i++) {
      const d = i / 6;
      add(
        sweptForm(
          [
            [-0.018 - d * 0.05, 1.599, side * width * (0.076 - 0.022 * d), 0.008, 0.006],
            [-0.022 - d * 0.046, 1.559 - 0.021 * d, side * width * (0.078 - 0.031 * d), 0.008, 0.004],
            [
              -0.027 - d * 0.035,
              1.533 - 0.031 * d - 0.004 * Math.cos(19 * d),
              side * width * (0.069 - 0.035 * d),
              0.001,
              0.001,
            ],
          ],
          6
        ),
        hair
      );
    }
    add(
      piping(
        [
          point(0.02, 1.615, 0.09),
          point(0.029, 1.562, 0.088),
          point(0.023, 1.504, 0.08),
          point(0.037, 1.473, 0.054),
          point(0.052, 1.458, 0.03),
          point(0.057, 1.453, 0),
        ],
        0.005,
        6
      ),
      black
    );
    add(new THREE.SphereGeometry(1, 14, 10).scale(0.014, 0.021, 0.009).translate(0.002, 1.564, side * width * 0.084), [
      female ? "#b97458" : "#894d38",
      0.79,
    ]);
    add(
      piping(
        [
          point(0.014, 1.557, 0.086),
          point(0.015, 1.576, 0.091),
          point(0.009, 1.586, 0.093),
          point(-0.008, 1.583, 0.092),
          point(-0.01, 1.563, 0.092),
          point(0.001, 1.546, 0.089),
          point(0.006, 1.544, 0.082),
        ],
        0.003,
        8
      ),
      skin
    );
    add(
      piping(
        [point(0.01, 1.563, 0.091), point(0.004, 1.572, 0.093), point(0.0, 1.564, 0.093), point(0.003, 1.553, 0.09)],
        0.0031,
        8
      ),
      [female ? "#ba8066" : "#985d47", 0.73]
    );
    add(
      piping(
        [
          point(0.023, 1.608, 0.092),
          point(-0.018, 1.614, 0.1),
          point(-0.073, 1.615, 0.081),
          point(-0.114, 1.616, 0.028),
        ],
        0.0055
      ),
      black
    );
    const panel: Point[] = [];
    for (let i = 0; i <= 12; i++) {
      const a = (Math.PI * i) / 12;
      panel.push(point((-0.011 + 0.091 * Math.cos(a)) * (female ? 0.96 : 1), 1.619 + 0.086 * Math.sin(a), 0.052));
    }
    add(piping(panel, 0.0015, 4), black);
  }
}

function torso(tailor: Tailor) {
  const { rig, female, shirt, trim, skin } = tailor;
  const add = (g: THREE.BufferGeometry, finish: Finish) => tailor.add(g, rig.chest, finish);
  const width = female ? 0.92 : 1;
  const loft = (sections: [number, number, number, number][], sides = 26) =>
    contour(sections, sides)
      .rotateZ(Math.PI / 2)
      .scale(1, 1, width);
  tailor.add(
    loft([
      [0.92, 0.109, -0.109, 0.177],
      [0.928, 0.112, -0.112, 0.18],
      [0.953, 0.112, -0.112, 0.18],
      [0.961, 0.107, -0.107, 0.176],
    ]),
    rig.pelvis,
    leather
  );
  tailor.add(
    piping(
      [
        [0.113, 0.928, -0.024],
        [0.113, 0.952, -0.024],
        [0.113, 0.952, 0.024],
        [0.113, 0.928, 0.024],
        [0.113, 0.928, -0.024],
      ],
      0.0033,
      6
    ),
    rig.pelvis,
    iron
  );
  for (const s of [-1, 1]) {
    for (const [x, z] of [
      [0.094, 0.098],
      [-0.08, 0.129],
    ]) {
      const y = 0.937;
      tailor.add(
        piping(
          [
            [x * 0.95, y - 0.022, z * s * width],
            [x, y, z * s * width],
            [x * 0.95, y + 0.026, z * s * width],
          ],
          0.006,
          5
        ),
        rig.pelvis,
        tailor.trousers
      );
    }
  }
  const body = loft(
    [
      [0.941, 0.098, -0.1, 0.162],
      [0.964, 0.115, -0.119, 0.177],
      [0.982, 0.123, -0.128, 0.181],
      [1.018, 0.12, -0.124, 0.173],
      [1.048, 0.116, -0.115, 0.169],
      [1.117, 0.111, -0.117, female ? 0.155 : 0.171],
      [1.194, 0.114, -0.123, 0.179],
      [1.24, 0.116, female ? -0.14 : -0.127, 0.185],
      [1.283, 0.113, -0.116, 0.199],
      [1.335, 0.099, -0.097, 0.198],
      [1.36, 0.085, -0.079, 0.178],
      [1.386, 0.071, -0.062, 0.11],
      [1.411, 0.059, -0.057, 0.065],
    ],
    36
  );
  const p = body.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    const waist = bell(y - 1.015, 0.08);
    const pull = bell(y - 1.202, 0.073) * smoothstep(Math.abs(z), 0.048, 0.151);
    const fold =
      Math.sin(108 * y + 8 * x + 19 * z + Math.cos(27 * z)) * (0.0015 + 0.006 * waist) +
      0.004 * pull * Math.sin(121 * y - 50 * Math.abs(z) + 31 * x) +
      0.002 * waist * Math.sin(76 * z + 19 * y);
    p.setXYZ(i, x * (1 + 7 * fold), y, z * (1 + 4 * fold));
  }
  computeVertexNormals(body);
  tailor.add(body, rig.pelvis, shirt, [rig.chest, (_, y) => smoothstep(y, 0.955, 1.21)]);
  // Neck, folded collar, placket and an actual sewn breast pocket.
  tailor.add(
    loft(
      [
        [1.358, 0.073, -0.066, 0.073],
        [1.416, 0.06, -0.057, 0.062],
        [1.46, 0.057, -0.055, 0.058],
        [1.509, 0.047, -0.047, 0.055],
      ],
      18
    ),
    rig.chest,
    skin,
    [rig.head, (_, y) => smoothstep(y, 1.402, 1.493)]
  );
  add(
    loft(
      [
        [1.381, 0.07, -0.063, 0.089],
        [1.396, 0.079, -0.07, 0.092],
        [1.406, 0.075, -0.067, 0.081],
        [1.423, 0.065, -0.063, 0.068],
      ],
      22
    ),
    trim
  );
  for (const s of [-1, 1]) {
    // Fold the facing back into the collar band and shirt. A flat panel
    // leaves daylight under the neckline, especially on the narrower build.
    const side = s * width;
    const lapel = new THREE.BufferGeometry();
    lapel.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(
        [
          0.068,
          1.416,
          0.012 * side,
          0.038,
          1.421,
          0.057 * side,
          0.061,
          1.376,
          0.086 * side,
          0.097,
          1.329,
          0.073 * side,
          0.084,
          1.359,
          0.025 * side,
          0.057,
          1.418,
          0.012 * side,
          0.028,
          1.421,
          0.057 * side,
          0.049,
          1.377,
          0.086 * side,
          0.089,
          1.332,
          0.073 * side,
          0.073,
          1.36,
          0.025 * side,
        ],
        3
      )
    );
    const indices = [0, 1, 2, 0, 2, 4, 4, 2, 3];
    for (let i = 0; i < 5; i++) {
      const j = (i + 1) % 5;
      indices.push(j, i, i + 5, j, i + 5, j + 5);
    }
    lapel.setIndex(s > 0 ? indices : indices.reverse());
    computeVertexNormals(lapel);
    add(lapel, trim);
  }
  add(
    contour(
      [
        [1.274, -0.114, -0.122, 0.011],
        [1.307, -0.103, -0.113, 0.012],
        [1.356, -0.076, -0.088, 0.012],
        [1.392, -0.06, -0.068, 0.013],
      ],
      10
    ).rotateZ(Math.PI / 2),
    shirt
  );
  for (const [x, y] of [
    [0.119, 1.282],
    [0.107, 1.32],
    [0.085, 1.36],
  ]) {
    add(new THREE.SphereGeometry(0.0037, 8, 6).translate(x, y, 0), iron);
  }
  const pocket = new THREE.PlaneGeometry(1, 1, 7, 5);
  const q = pocket.getAttribute("position");
  for (let i = 0; i < q.count; i++) {
    const u = q.getX(i),
      v = q.getY(i);
    const y = 1.23 + v * 0.091,
      z = (-0.072 - u * 0.078) * width;
    const x = (female ? 0.145 : 0.133) - (female ? 8 : 3) * (1.235 - y) ** 2;
    q.setXYZ(i, x * Math.sqrt(1 - (z / (0.19 * width)) ** 2), y, z);
  }
  computeVertexNormals(pocket);
  add(pocket, shirt);
  const seam: Point[] = [];
  for (let i = 0; i < 8; i++) seam.push([q.getX(i), q.getY(i), q.getZ(i)]);
  add(piping(seam, 0.0014, 4), trim);
}

type Station = [x: number, y: number, z: number, depth: number, width: number];

function station(a: THREE.Bone, b: THREE.Bone, t: number, depth: number, width: number): Station {
  const p = a.position.clone().lerp(b.position, t);
  return [p.x, p.y, p.z, depth, width];
}

/** Cut one continuous panel from belt to hem. Above the inseam each leg
 * wraps half the hips. Matching edges stay on the pelvis during the stride.
 * Below it the two panels open into separate, freely bending trouser legs. */
function trouserLeg(tailor: Tailor, side: number) {
  const { rig, female, trousers } = tailor;
  const { thigh, shin, shoe } = side < 0 ? rig.left : rig.right;
  const fit = female ? 0.92 : 1;
  const sections: Station[] = [];
  const hip = [
    [0.945, 0.105, 0.168],
    [0.909, 0.107, 0.178],
    [0.855, 0.118, 0.187],
    [0.787, 0.11, 0.182],
  ];
  for (const [y, d, w] of hip) sections.push([0, y, 0.093 * side, d, w]);
  for (const [t, d, w] of [
    [0.44, 0.096, 0.084],
    [0.62, 0.086, 0.074],
    [0.8, 0.077, 0.068],
    [0.92, 0.072, 0.065],
    [1, 0.072, 0.064],
  ])
    sections.push(station(thigh, shin, t, d, w * fit));
  for (const [t, d, w] of [
    [0.08, 0.068, 0.062],
    [0.17, 0.067, 0.061],
    [0.31, 0.068, 0.06],
    [0.55, 0.061, 0.056],
    [0.72, 0.058, 0.053],
    [0.81, 0.061, 0.056],
    [0.9, 0.058, 0.053],
    [0.957, 0.06, 0.054],
    [0.979, 0.058, 0.053],
  ])
    sections.push(station(shin, shoe, t, d, w * fit));

  const sides = 24,
    outerCols = 16,
    gusset = sides - outerCols;
  const panel = sweptForm(sections, sides),
    p = panel.getAttribute("position");
  const seat = (hip.length - 1) * 3;
  const visible: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const row = Math.floor(i / sides),
      k = i % sides;
    // From the fly to the back seam, use 16 of the 24 columns.
    // The last eight meet across the gusset, below the seat.
    const col = (k * side + sides + 2) % sides;
    const outside = side > 0 ? col < outerCols : col > 0 && col <= outerCols;
    if (i + sides < p.count && (row >= seat || outside)) {
      const j = row * sides + ((k + 1) % sides);
      visible.push(i, j, i + sides, j, j + sides, i + sides);
    }
    const angle = (k * Math.PI * 2) / sides,
      c = Math.cos(angle),
      s = Math.sin(angle) * side;
    if (row <= seat) {
      const n = Math.min(Math.floor(row / 3), hip.length - 2),
        f = row / 3 - n;
      const [y, d, w] = hip[n].map((v, j) => lerp(v, hip[n + 1][j], f));
      const a = (Math.PI * col) / outerCols;
      const open = smoothstep(row, 3, seat);
      const crossed = col === 0 || col >= outerCols;
      const x = col > outerCols ? ((col - outerCols) * 2) / gusset - 1 : Math.cos(a);
      const z = crossed ? 0 : w * fit * Math.sin(a);
      const round = smoothstep(Math.abs(z), 0, 0.08);
      p.setXYZ(
        i,
        lerp(x * d, 0.022 + x * d * (0.69 + 0.49 * round), open),
        y + open * (0.015 * c * round - 0.012 * (1 - round)),
        z * side
      );
    } else if (row < seat + 3) {
      const a = seat * sides + k,
        b = (seat + 3) * sides + k;
      const f = (row - seat) / 3;
      p.setXYZ(i, lerp(p.getX(a), p.getX(b), f), lerp(p.getY(a), p.getY(b), f), lerp(p.getZ(a), p.getZ(b), f));
    }
    const y = p.getY(i);
    const fold =
      0.0046 * bell(y - shin.position.y, 0.078) * (0.68 - 0.32 * c) * Math.sin(y * 119 - 2.6 * s + side) +
      0.004 * bell(y - 0.154, 0.052) * Math.sin(y * 137 + 2 * c - s) +
      0.0028 * bell(y - 0.78, 0.078) * Math.sin(y * 94 - 3 * s + c);
    const press = 0.0027 * bell(s, 0.16) * smoothstep(row, seat, seat + 5);
    const ripple = fold * smoothstep(Math.abs(p.getZ(i)), 0, 0.04) + press;
    p.setXYZ(i, p.getX(i) + c * ripple, y, p.getZ(i) + s * side * ripple);
  }
  panel.setIndex(visible);
  computeVertexNormals(panel);
  const cuff = (y: number) => 0.44 * (1 - smoothstep(y - shoe.position.y, 0.018, 0.082));
  tailor.add(
    panel,
    thigh,
    trousers,
    // Let tension dissipate gradually down the inner thigh. At the centre
    // seam both trouser panels follow only the pelvis, with no leg swing.
    [
      rig.pelvis,
      (_, y, z) => 1 - smoothstep(0.94 - y, 0.013, 0.177) * smoothstep(Math.hypot(z, Math.max(0, 0.775 - y)), 0, 0.141),
    ],
    [shin, (_, y) => smoothstep(shin.position.y - y, -0.096, 0.093) * (1 - cuff(y))],
    [shoe, (_, y) => cuff(y)]
  );
}

function limbs(tailor: Tailor, side: number) {
  const { rig, shirt, trim, skin } = tailor;
  const { shin, shoe, sleeve, forearm, glove } = side < 0 ? rig.left : rig.right;
  trouserLeg(tailor, side);
  const local = (g: THREE.BufferGeometry, bone: THREE.Bone, finish: Finish, ...blends: Influence[]) =>
    tailor.add(g.applyQuaternion(bone.quaternion).translate(...bone.position.toArray()), bone, finish, ...blends);
  // Ground the actual outsole at the gait's heel and toe pivots. The
  // leather around the ankle can flex independently of the rigid rubber.
  local(
    contour(
      [
        [-0.064, -0.035, -0.078, 0.023],
        [-0.051, -0.033, -0.078, 0.046],
        [0.003, -0.04, -0.078, 0.049],
        [0.036, -0.047, -0.071, 0.048],
        [0.089, -0.051, -0.078, 0.055],
        [0.139, -0.05, -0.078, 0.056],
        [0.173, -0.047, -0.078, 0.042],
        [0.187, -0.046, -0.078, 0.012],
      ],
      16
    ),
    shoe,
    black
  );
  local(
    contour(
      [
        [-0.063, -0.034, -0.042, 0.024],
        [-0.05, -0.035, -0.044, 0.047],
        [0.028, -0.042, -0.052, 0.05],
        [0.1, -0.048, -0.056, 0.055],
        [0.147, -0.047, -0.055, 0.054],
        [0.177, -0.045, -0.054, 0.034],
        [0.186, -0.045, -0.053, 0.014],
      ],
      10
    ),
    shoe,
    ["#423730", 0.54]
  );
  const ankle: Influence = [shin, (_, y) => 0.64 * smoothstep(y - shoe.position.y, 0.006, 0.045)];
  local(
    contour(
      [
        [-0.065, 0.013, -0.044, 0.022],
        [-0.051, 0.04, -0.057, 0.047],
        [0.018, 0.052, -0.057, 0.051],
        [0.068, 0.005, -0.062, 0.054],
        [0.127, -0.015, -0.06, 0.055],
        [0.164, -0.019, -0.056, 0.042],
        [0.186, -0.037, -0.053, 0.015],
      ],
      16
    ),
    shoe,
    ["#302a28", 0.41],
    ankle
  );
  for (let i = 0; i < 4; i++) {
    const x = 0.049 + 0.013 * i,
      y = [0.027, 0.013, 0.005, -0.001][i];
    const dz = i % 2 ? 0.03 : -0.03;
    local(
      piping(
        [
          [x - 0.005, y - 0.011, -dz],
          [x, y, 0],
          [x + 0.005, y - 0.015, dz],
        ],
        0.002
      ),
      shoe,
      black,
      ankle
    );
  }

  // Keep the shoulder crown on the yoke, moving the sleeve progressively
  // onto the humerus. The cuff turns back under the cloth to meet the arm.
  const upper = (t: number, d: number, w: number) => station(sleeve, forearm, t, d, w);
  const lower = (t: number, d: number, w: number) => station(forearm, glove, t, d, w);
  const sleeveForm = sweptForm(
    [
      upper(-0.069, 0.007, 0.008),
      upper(-0.052, 0.028, 0.029),
      upper(-0.027, 0.047, 0.043),
      upper(0.02, 0.061, 0.057),
      upper(0.103, 0.068, 0.064),
      upper(0.21, 0.068, 0.064),
      upper(0.33, 0.063, 0.061),
      upper(0.403, 0.063, 0.059),
      upper(0.47, 0.06, 0.058),
    ],
    24
  );
  const panel = sleeveForm.getAttribute("position");
  const uv = sleeveForm.getAttribute("uv");
  for (let i = 0; i < panel.count; i++) {
    const x = panel.getX(i),
      y = panel.getY(i),
      z = panel.getZ(i);
    const a = 2 * Math.PI * uv.getX(i),
      t = 1 - uv.getY(i);
    const crown = 1 - smoothstep(t, 0, 0.45);
    const fold = 0.0024 * Math.sin(4 * a + 6 * t) * Math.sin(Math.PI * t);
    panel.setXYZ(i, x + fold * Math.cos(a), y - 0.005 * crown, z + fold * Math.sin(a) - side * 0.031 * crown);
  }
  computeVertexNormals(sleeveForm);
  tailor.add(sleeveForm, rig.chest, shirt, [sleeve, (_, __, ___, t) => smoothstep(t, 0.08, 0.63)]);
  tailor.add(
    sweptForm(
      [
        upper(0.436, 0.063, 0.062),
        upper(0.45, 0.064, 0.063),
        upper(0.512, 0.062, 0.06),
        upper(0.522, 0.059, 0.058),
        upper(0.518, 0.045, 0.042),
      ],
      20
    ),
    sleeve,
    trim
  );
  if (side < 0)
    tailor.add(sweptForm([upper(0.232, 0.071, 0.069), upper(0.34, 0.068, 0.066)], 20), sleeve, ["#198556", 0.69, 0.42]);

  // A rounded elbow with a hollow inside the bend and a fuller extensor
  // on the outside. Spread its rotation over the whole rounded section.
  const turn = new THREE.QuadraticBezierCurve3(
    forearm.position.clone().lerp(sleeve.position, 0.26),
    forearm.position,
    forearm.position.clone().lerp(glove.position, 0.295)
  );
  const elbow = (t: number, d: number, w: number): Station => {
    const p = turn.getPoint(t);
    return [p.x, p.y, p.z, d, w];
  };
  const arm = sweptForm(
    [
      upper(0.38, 0.051, 0.045),
      upper(0.56, 0.049, 0.044),
      upper(0.66, 0.047, 0.042),
      elbow(0, 0.043, 0.039),
      elbow(0.25, 0.038, 0.036),
      elbow(0.5, 0.037, 0.036),
      elbow(0.75, 0.037, 0.037),
      elbow(1, 0.041, 0.038),
      lower(0.41, 0.04, 0.036),
      lower(0.57, 0.034, 0.032),
      lower(0.76, 0.027, 0.028),
      lower(0.92, 0.024, 0.026),
      lower(1, 0.023, 0.025),
    ],
    20
  );
  const armPos = arm.getAttribute("position"),
    armUV = arm.getAttribute("uv");
  const normal = arm.getAttribute("normal");
  for (let i = 0; i < armPos.count; i++) {
    const t = (1 - armUV.getY(i)) * 12;
    const outer = Math.max(0, -Math.cos(armUV.getX(i) * 2 * Math.PI));
    const prominence = 0.009 * outer ** 2 * bell(t - 4.9, 0.81);
    armPos.setXYZ(
      i,
      armPos.getX(i) + normal.getX(i) * prominence,
      armPos.getY(i) + normal.getY(i) * prominence,
      armPos.getZ(i) + normal.getZ(i) * prominence
    );
  }
  computeVertexNormals(arm);
  tailor.add(arm, sleeve, skin, [forearm, (_, __, ___, t) => smoothstep(t * 12, 2, 8)]);
  tailor.add(
    sweptForm(
      [lower(0.82, 0.028, 0.03), lower(0.84, 0.03, 0.032), lower(0.95, 0.027, 0.029), lower(1.04, 0.027, 0.028)],
      16
    ),
    forearm,
    leather,
    [glove, (_, __, ___, t) => smoothstep(t, 0.4, 1) * 0.75]
  );
  local(
    contour(
      [
        [-0.016, 0.02, -0.02, 0.025],
        [0.022, 0.031, -0.028, 0.03],
        [0.048, 0.031, -0.033, 0.03],
        [0.063, 0.021, -0.026, 0.029],
      ],
      14
    ),
    glove,
    leather
  );
  // Stagger the knuckles and tuck the shorter fingers towards the palm.
  for (let i = 0; i < 4; i++) {
    const y = 0.024 - 0.016 * i,
      x = [0.09, 0.094, 0.089, 0.081][i];
    const radius = [0.009, 0.009, 0.0085, 0.0076][i];
    local(
      piping(
        [
          [0.035, y * 0.76, side * 0.019],
          [x - 0.029, y, side * 0.025],
          [x - 0.008, y - 0.003, side * 0.019],
          [x, y - 0.005, side * 0.001],
          [x - 0.005, y - 0.003, -side * 0.015],
          [x - 0.027, y, -side * 0.02],
        ],
        radius,
        8
      ),
      glove,
      leather
    );
  }
  local(
    piping(
      [
        [0.019, 0.014, -side * 0.016],
        [0.041, 0.028, -side * 0.024],
        [0.065, 0.022, -side * 0.027],
        [0.08, 0.009, -side * 0.021],
      ],
      0.012,
      8
    ),
    glove,
    leather
  );
}

export function createGroomGeometry(node: ModelNode, female: boolean) {
  const tailor = new Tailor(female);
  head(tailor, node);
  torso(tailor);
  limbs(tailor, -1);
  limbs(tailor, 1);
  const geometry = mergeGeometries(tailor.pieces)!;
  tailor.pieces.forEach(g => g.dispose());
  return geometry;
}
