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
    const z = 0.07 * mound(x, y - 0.77, 0.16, 0.20)
      + 0.035 * mound(x, y - 0.73, 0.038, 0.06)
      + 0.055 * mound(x, y - 0.41, 0.43, 0.28)
      + 0.23 * Math.exp(-(((y - 0.045) / 0.095) ** 2));
    positions.setZ(i, z);
  }
  const mouth = new THREE.Vector2(center, male ? 0.678 : 0.669);
  const eyes = male ? new THREE.Vector3(0.421, 0.546, 0.781) : new THREE.Vector3(0.501, 0.618, 0.767);
  const uniforms = {
    face: { value: mouth }, eyes: { value: eyes }, expression: { value: new THREE.Vector4() },
    halfOffset: { value: male ? 0 : 0.5 },
  };
  const material = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.35, toneMapped: false });
  material.alphaToCoverage = true;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'uniform vec4 expression;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float faceWeight = smoothstep(0.51, 0.70, uv.y);
      float nod = expression.z * faceWeight;
      float yaw = expression.w * faceWeight;
      vec3 pivot = vec3(0., 0.14, 0.);
      vec3 q = transformed - pivot;
      q.yz = mat2(cos(nod), sin(nod), -sin(nod), cos(nod)) * q.yz;
      q.xz = mat2(cos(yaw), -sin(yaw), sin(yaw), cos(yaw)) * q.xz;
      transformed = pivot + q;
    `);
    shader.fragmentShader = 'uniform vec2 face; uniform vec3 eyes; uniform vec4 expression; uniform float halfOffset;\n' +
      shader.fragmentShader.replace('#include <map_fragment>', `
        vec2 portrait = vMapUv;
        float lip = max(0., 1. - pow(abs(portrait.x - face.x) / 0.058, 2.));
        float opening = expression.x * 0.009 * lip;
        float lipY = portrait.y - face.y;
        float lower = exp(-pow(abs(lipY) / 0.041, 2.)) * (1. - smoothstep(-opening, 0.001, lipY));
        portrait.y += opening * lower;
        float eyeX = min(abs(portrait.x - eyes.x), abs(portrait.x - eyes.y));
        float eyelid = (1. - smoothstep(0.016, 0.032, eyeX)) * (1. - smoothstep(0.003, 0.015, abs(portrait.y - eyes.z)));
        portrait.y += expression.y * eyelid * 0.018;
        vec4 photo = texture2D(map, vec2(halfOffset + portrait.x * 0.5, portrait.y));
        float inner = smoothstep(0.002, 0.004, opening) * (1. - smoothstep(0., 0.0015, abs(lipY + opening * 0.5) - opening * 0.46));
        photo.rgb = mix(photo.rgb, vec3(0.065, 0.018, 0.016), inner * 0.75);
        diffuseColor *= photo;
      `);
  };
  const object = new THREE.Mesh(mesh, material);
  // Relative to the original seated body's floor origin. Both hands meet the desk top.
  object.position.set(male ? 0.008 : -0.025, 0.737 + height / 2, 0.235);
  return { object, expression: uniforms.expression.value, material };
}
