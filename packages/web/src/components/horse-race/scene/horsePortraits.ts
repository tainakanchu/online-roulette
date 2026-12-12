import * as THREE from "three";
import { createManeAtlas } from "./maneAtlas";
import { createBreechesTexture } from "./textures";
import { createShoeLeatherDetail } from "./paddockGroomTextures";

/** All runners share the mane and portrait maps. The coat renders while the photographs load. */
let users = 0;
let plates: { horse: THREE.Texture; rider: THREE.Texture; mane: THREE.Texture; breeches: THREE.Texture; leather: THREE.Data3DTexture } | undefined;
export function acquirePortraits() {
  if (!plates) {
    const loader = new THREE.TextureLoader();
    const get = (name: string) => {
      const map = loader.load(`${import.meta.env.BASE_URL}textures/race/${name}.webp`);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      return map;
    };
    plates = { horse: get("thoroughbred-head"), rider: get("paddock-grooms"), mane: createManeAtlas(),
      breeches: createBreechesTexture(), leather: createShoeLeatherDetail() };
  }
  users++;
  return { ...plates, dispose() {
    if (--users === 0) {
      if (plates) Object.values(plates).forEach(texture => texture.dispose());
      plates = undefined;
    }
  } };
}

// Local X stations on the sculpt with the corresponding photographic outline,
// and an interior anatomical landmark (eye, cheekbone, nostril or lip).
const PROFILE = [
  [-0.14, 0.002, 0.42, 0.93, 0.012, 0.66], [-0.075, 0.085, 0.269, 0.95, 0.03, 0.54],
  [0.018, 0.214, 0.183, 0.988, 0.046, 0.47], [0.128, 0.350, 0.213, 0.981, 0.057, 0.411],
  [0.24, 0.477, 0.292, 0.964, 0.03, 0.49], [0.39, 0.653, 0.354, 0.950, 0.006, 0.54],
  [0.51, 0.774, 0.376, 0.916, 0.0, 0.533], [0.624, 0.924, 0.426, 0.913, 0.006, 0.566],
  [0.68, 0.958, 0.456, 0.889, -0.015, 0.623], [0.722, 0.995, 0.593, 0.797, -0.045, 0.731],
];

/** Project the same face plate onto both sides. UVs follow the model's actual
 * cross-sections so that the eye, nostril cavity and lips sit on their relief. */
export function fitHeadPortrait(geometry: THREE.BufferGeometry, sides: number) {
  const uv = geometry.getAttribute("uv"), position = geometry.getAttribute("position");
  let index = 1;
  for (let first = 0; first < position.count; first += sides) {
    const x = position.getX(first), top = position.getY(first), bottom = position.getY(first + sides / 2);
    while (index < PROFILE.length - 1 && x > PROFILE[index][0]) index++;
    const a = PROFILE[index - 1], b = PROFILE[index];
    const t = THREE.MathUtils.clamp((x - a[0]) / (b[0] - a[0]), 0, 1);
    const field = (i: number) => THREE.MathUtils.lerp(a[i], b[i], t);
    const u = field(1), brow = field(2), jaw = field(3), relief = field(4), mid = field(5);
    for (let j = 0; j < sides; j++) {
      const y = position.getY(first + j);
      const v = y >= relief ? THREE.MathUtils.lerp(mid, brow, (y - relief) / Math.max(0.001, top - relief))
        : THREE.MathUtils.lerp(jaw, mid, (y - bottom) / Math.max(0.001, relief - bottom));
      uv.setXY(first + j, u, 1 - v);
    }
  }
  return geometry;
}

export function createRiderFace(map: THREE.Texture, portrait: number) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.79 });
  mat.onBeforeCompile = shader => {
    shader.uniforms.uPortrait = { value: map };
    shader.uniforms.uHalf = { value: portrait };
    shader.vertexShader = "varying vec3 vSkull;\n" + shader.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\n vSkull = position;");
    shader.fragmentShader = "uniform sampler2D uPortrait; uniform float uHalf; varying vec3 vSkull;\n" + shader.fragmentShader.replace(
      "#include <color_fragment>", `
        #include <color_fragment>
        vec2 photoUv = vec2((uHalf + clamp(0.5 + vSkull.z * 4.80, 0.08, 0.92)) * 0.5, clamp(0.528 + (vSkull.y - 0.027) * 3.80, 0.015, 0.975));
        vec4 facial = texture2D(uPortrait, photoUv);
        float cheeks = smoothstep(0.009, 0.067, vSkull.x) * (1.0 - smoothstep(0.066, 0.087, abs(vSkull.z)));
        diffuseColor.rgb = mix(diffuseColor.rgb, facial.rgb, cheeks * step(0.01, dot(facial.rgb, vec3(1.0))));
      `);
  };
  return mat;
}
