import * as THREE from "three";
import { NAKAYAMA_OUTER, type CoursePath } from "../../../utils/trackPath";
import type { TrackSurface } from "../../../utils/raceCourse";
import { createFurlongNumberAtlas, type FurlongFace } from "./courseSignTextures";
import { drawAsGround } from "./drawOrder";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { centroidColors } from "./centroidColors";
import { computeVertexNormals } from "./vertexNormals";

/** The outer course first has its own measurements at the eight pole.
 * The last 600 metres are shared. The dirt chute is blue even over turf. */
export function furlongLayout(path: CoursePath, surface: TrackSurface, distance: number) {
  const markers: { remaining: number; face: FurlongFace }[] = [];
  for (let remaining = 200; remaining <= distance && remaining < path.circumference; remaining += 200) {
    const outer = path.circumference === NAKAYAMA_OUTER.circumference && remaining > 600;
    markers.push({ remaining, face: surface === "dirt" ? "dirt" : outer ? "outer" : "turf" });
  }
  return markers;
}

const cream = new THREE.Color("#faf9f6");
const red = new THREE.Color("#bd1730");
const blue = new THREE.Color("#158ac6");
const green = new THREE.Color("#356a51");
const zinc = new THREE.Color("#8d8e80");
const foot = new THREE.Color("#485745");
const white = new THREE.Color(1, 1, 1);
const boardHeight = 3.66,
  boardRadius = 0.565;
type Cell = ReturnType<ReturnType<typeof createFurlongNumberAtlas>["cellUv"]>;

/** One indexed mesh per station. The two signs face opposite directions
 * but read left to right from either side of the track. */
export function furlongGeometry(face: FurlongFace, cell: Cell) {
  const positions: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    indices: number[] = [];
  const stripe = face === "dirt" ? blue : red;
  const vertex = (x: number, y: number, z: number, color: THREE.Color, light = 1, u = 0.99, v = 0.01) => {
    positions.push(x, y, z);
    colors.push(color.r * light, color.g * light, color.b * light);
    uv.push(u, v);
  };
  // Use the same outline for the printed sheet and the folded housing.
  // The white dirt signs have a short radius at the four corners.
  const sides = face === "dirt" ? 20 : 56;
  const outline = Array.from({ length: sides }, (_, i) => {
    const angle = (2 * Math.PI * i) / sides;
    if (face !== "dirt") return [Math.cos(angle), Math.sin(angle)];
    const corner = Math.floor(i / 5);
    const a = ((corner + (i % 5) / 4) * Math.PI) / 2;
    return [
      (corner === 0 || corner === 3 ? 0.93 : -0.93) + 0.07 * Math.cos(a),
      (corner < 2 ? 0.93 : -0.93) + 0.07 * Math.sin(a),
    ];
  });
  // Profiles are turned around the pole or the axis of the sign. Duplicate
  // the stripe boundaries to avoid red bleeding across the white paint.
  function profile(points: [number, number, THREE.Color, number?][], sides: number, disc = false) {
    const start = positions.length / 3;
    for (let row = 0; row < points.length; row++) {
      const [h, r, paint, dim] = points[row];
      for (let i = 0; i < sides; i++) {
        const a = (i * Math.PI * 2) / sides;
        if (disc) vertex(r * outline[i][0], boardHeight + r * outline[i][1], h, paint, dim);
        else vertex(r * Math.cos(a), h, -r * Math.sin(a), paint, dim);
        if (row > 0) {
          const p = start + row * sides + i,
            q = start + row * sides + ((i + 1) % sides);
          indices.push(p - sides, q - sides, p, p, q - sides, q);
        }
      }
    }
  }
  // White pedestal over a dark green receiver. The lower sleeve sinks
  // below the verge even on the crossfall at the fourth bend.
  profile(
    [
      [-0.24, 0.238, foot],
      [0.036, 0.235, green, 0.54],
      [0.077, 0.218, green],
      [0.084, 0.169, green],
      [0.096, 0.164, cream, 0.69],
      [0.37, 0.164, cream],
      [0.38, 0.149, cream],
      [0.384, 0.131, zinc],
    ],
    20
  );
  const band = (h: number) =>
    profile(
      [
        [h - 0.027, 0.131, foot],
        [h - 0.023, 0.141, green, 0.46],
        [h + 0.013, 0.141, green],
        [h + 0.022, 0.138, zinc],
        [h + 0.023, 0.129, green],
      ],
      20
    );
  const rise = boardHeight - boardRadius;
  for (let i = 0; i < 6; i++) {
    const low = 0.377 + ((rise - 0.377) * i) / 6;
    const high = 0.377 + ((rise - 0.377) * (i + 1)) / 6;
    const paint = i % 2 ? stripe : cream;
    profile(
      [
        [low, 0.131, paint, i ? 1 : 0.67],
        [high, 0.131, paint, i === 5 ? 0.62 : 1],
      ],
      20
    );
  }
  band(0.401);
  band(1.53);
  band(rise - 0.013);
  const rim = face === "outer" ? stripe : cream;
  profile(
    [
      [-0.089, 0.549, rim, 0.66],
      [-0.087, 0.557, rim],
      [-0.08, boardRadius, rim],
      [-0.057, boardRadius, rim],
      [-0.045, 0.558, rim, 0.5],
      [0.045, 0.558, rim, 0.5],
      [0.057, boardRadius, rim],
      [0.08, boardRadius, rim],
      [0.087, 0.557, rim],
      [0.089, 0.549, rim, 0.66],
    ],
    sides,
    true
  );
  for (const side of [-1, 1]) {
    const start = positions.length / 3;
    for (let i = 0; i < sides; i++) {
      const [x, y] = outline[(sides + side * i) % sides];
      vertex(
        x * 0.549,
        boardHeight + y * 0.549,
        side * 0.089,
        white,
        1,
        cell.offset.x + (0.5 + side * 0.47 * x) * cell.repeat.x,
        cell.offset.y + (0.5 + 0.47 * y) * cell.repeat.y
      );
      if (i > 1) indices.push(start, start + i - 1, start + i);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  computeVertexNormals(geometry);
  return geometry;
}

export class FurlongPoles {
  private readonly atlas = createFurlongNumberAtlas();
  private readonly paint = new THREE.MeshStandardMaterial({
    map: this.atlas.texture,
    vertexColors: true,
    roughness: 0.54,
    metalness: 0.035,
  });
  private readonly geometries = new Map<string, THREE.BufferGeometry>();

  constructor() {
    this.paint.onBeforeCompile = shader => {
      centroidColors(shader);
      Object.assign(shader.uniforms, noise3DUniform());
      const frame = "centroid varying vec3 vEnamel;\n";
      shader.vertexShader =
        frame +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
        #include <begin_vertex>
        vEnamel = position;
        vEnamel.xz += fract(modelMatrix[3].xz * 0.041);
      `
        );
      shader.fragmentShader =
        NOISE3D_GLSL +
        frame +
        shader.fragmentShader.replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        vec3 fleck = noise3(vEnamel * vec3(1.37, 0.39, 1.37)).rgb;
        float streak = smoothstep(0.56, 0.81, fleck.x);
        float sleeve = min(abs(vEnamel.y - 0.401), abs(vEnamel.y - 1.53));
        float run = 1.0 - smoothstep(0.018, 0.062 + 0.106 * streak, sleeve);
        float boot = 1.0 - smoothstep(0.014, 0.29 + 0.19 * streak, vEnamel.y);
        float soil = smoothstep(0.60, 0.79, fleck.y) * (1.0 - smoothstep(0.27, 1.47, vEnamel.y));
        diffuseColor.rgb *= 0.99 - 0.105 * streak - 0.26 * run - 0.32 * boot;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.60, 0.48, 0.34), max(soil, boot));
      `
        );
    };
  }

  pole(remaining: number, face: FurlongFace) {
    const key = face + remaining;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = furlongGeometry(face, this.atlas.cellUv(remaining, face));
      // Of two triangles at equal depth drawAsGround keeps the first, not the last. Begin with the last triangle.
      const { array } = geometry.index!;
      geometry.setIndex(Array.from(array, (_, i) => array[array.length - 3 - i + 2 * (i % 3)]));
      this.geometries.set(key, geometry);
    }
    const pole = new THREE.Mesh(geometry, this.paint);
    pole.name = "Furlong " + key;
    pole.receiveShadow = pole.castShadow = true;
    // The paint is older than the ground, so the verge used to win where the two meet.
    drawAsGround(pole);
    return pole;
  }

  dispose() {
    this.atlas.dispose();
    this.paint.dispose();
    for (const geometry of this.geometries.values()) geometry.dispose();
    this.geometries.clear();
  }
}
