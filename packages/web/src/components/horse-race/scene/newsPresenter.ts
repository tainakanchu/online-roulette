import * as THREE from "three";
import type { AnchorRole } from "./newsAnchors";

/** A front-camera digital double. The portrait is mapped onto a cheek, nose, shoulder and forearm relief. */
export function createPresenter(atlas: THREE.Texture, role: AnchorRole) {
  const male = role === "main";
  const height = male ? 0.73 : 0.71;
  const mesh = new THREE.PlaneGeometry(height * 0.75, height, 64, 80);
  const positions = mesh.getAttribute("position");
  const uv = mesh.getAttribute("uv");
  const center = male ? 0.481 : 0.554;
  const mound = (x: number, y: number, wx: number, wy: number) => Math.exp(-((x / wx) ** 2) - (y / wy) ** 2);
  for (let i = 0; i < positions.count; i++) {
    const x = uv.getX(i) - center;
    const y = uv.getY(i);
    const z =
      0.07 * mound(x, y - 0.77, 0.16, 0.2) +
      0.035 * mound(x, y - 0.73, 0.038, 0.06) +
      0.055 * mound(x, y - 0.41, 0.43, 0.28) +
      0.23 * Math.exp(-(((y - 0.045) / 0.095) ** 2));
    positions.setZ(i, z);
  }
  const mouth = new THREE.Vector2(center, male ? 0.678 : 0.669);
  // presenters.webp の片側 768 × 1024、左上原点。両目の目尻と目頭を画面の左から測った座標。
  const leftEye = male ? new THREE.Vector4(295, 229, 349, 231) : new THREE.Vector4(356, 245, 406, 247);
  const rightEye = male ? new THREE.Vector4(394, 232, 446, 232) : new THREE.Vector4(451, 247, 500, 245);
  const uniforms = {
    face: { value: mouth },
    leftEye: { value: leftEye },
    rightEye: { value: rightEye },
    expression: { value: new THREE.Vector4() },
    halfOffset: { value: male ? 0 : 0.5 },
  };
  const material = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.35, toneMapped: false });
  material.alphaToCoverage = true;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader =
      "uniform vec4 expression;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      float faceWeight = smoothstep(0.51, 0.70, uv.y);
      float nod = expression.z * faceWeight;
      float yaw = expression.w * faceWeight;
      vec3 pivot = vec3(0., 0.14, 0.);
      vec3 q = transformed - pivot;
      q.yz = mat2(cos(nod), sin(nod), -sin(nod), cos(nod)) * q.yz;
      q.xz = mat2(cos(yaw), -sin(yaw), sin(yaw), cos(yaw)) * q.xz;
      transformed = pivot + q;
    `
      );
    shader.fragmentShader =
      "uniform vec2 face; uniform vec4 leftEye; uniform vec4 rightEye; uniform vec4 expression; uniform float halfOffset;\n" +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
        vec2 portrait = vMapUv;
        float lip = max(0., 1. - pow(abs(portrait.x - face.x) / 0.058, 2.));
        float opening = expression.x * 0.009 * lip;
        float lipY = portrait.y - face.y;
        float lower = exp(-pow(abs(lipY) / 0.041, 2.)) * (1. - smoothstep(-opening, 0.001, lipY));
        portrait.y += opening * lower;
        vec2 photoUv = vec2(halfOffset + portrait.x * 0.5, portrait.y);
        vec4 photo = texture2D(map, photoUv);
        // 瞳の画像を変位させると閉じ際に座標が折り返す。上まぶたの皮膚だけを
        // まつげの位置まで伸ばし、まだ覆われていない虹彩と下まぶたを残す。
        vec2 pixel = vec2(portrait.x, 1. - portrait.y) * vec2(768., 1024.);
        vec4 eye = pixel.x < 0.5 * (leftEye.z + rightEye.x) ? leftEye : rightEye;
        float t = clamp((pixel.x - eye.x) / (eye.z - eye.x), 0., 1.);
        float arch = 4. * t * (1. - t);
        float corners = mix(eye.y, eye.w, t);
        float upper = corners - 15. * arch;
        float lash = mix(upper, corners + 4.8 * arch, expression.y);
        float side = smoothstep(0., 0.30, arch);
        float blend = side * smoothstep(0., 0.28, expression.y);
        float crease = upper - 12.;
        float lid = clamp((pixel.y - crease) / (lash - crease), 0., 1.);
        float skinY = mix(crease, upper - 4., lid);
        vec2 skinUv = vec2(photoUv.x, 1. - skinY / 1024.);
        vec2 dx = vec2(2. / 1536., 0.);
        vec3 skin = texture2D(map, skinUv).rgb * .5
          + .25 * (texture2D(map, skinUv + dx).rgb + texture2D(map, skinUv - dx).rgb);
        float aa = max(0.65, fwidth(pixel.y) * 0.5);
        float cover = 1. - smoothstep(-aa, aa, pixel.y - lash);
        float lashes = 1. - smoothstep(0.25, 1.35 + aa, abs(pixel.y - lash));
        photo.rgb = mix(photo.rgb, skin, blend * cover * smoothstep(0., 0.32, lid));
        photo.rgb *= 1. - 0.74 * blend * lashes;
        float inner = smoothstep(0.002, 0.004, opening) * (1. - smoothstep(0., 0.0015, abs(lipY + opening * 0.5) - opening * 0.46));
        photo.rgb = mix(photo.rgb, vec3(0.065, 0.018, 0.016), inner * 0.75);
        // Keep the soft edge of the hair under MSAA. Add a narrow cool
        // rim on the wall side and the contact shadow below the cuffs.
        float edge = 1.0 - smoothstep(0.0, 0.042, portrait.y);
        float rim = smoothstep(0.28, 0.85, portrait.y) * (1.0 - photo.a);
        photo.rgb = photo.rgb * (1.0 - 0.32 * edge) + vec3(0.03, 0.066, 0.11) * rim;
        diffuseColor *= photo;
      `
      );
  };
  const object = new THREE.Mesh(mesh, material);
  // Relative to the original seated body's floor origin. Both hands meet the desk top.
  object.position.set(male ? 0.008 : -0.025, 0.737 + height / 2, 0.235);
  return { object, expression: uniforms.expression.value, material };
}
