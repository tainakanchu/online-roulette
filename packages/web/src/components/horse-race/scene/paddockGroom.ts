import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { ModelNode } from "./models";

export function createGroomMaterial(faces: THREE.Texture) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGroomFace = { value: faces };
    shader.vertexShader = `
      attribute vec3 faceSample;
      attribute vec2 surfaceFinish;
      varying vec3 vFaceSample;
      varying vec2 vFinish;
      varying vec3 vClothPos;
    ` + shader.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      vFaceSample = faceSample; vFinish = surfaceFinish; vClothPos = position;
    `);
    shader.fragmentShader = `
      uniform sampler2D uGroomFace;
      varying vec3 vFaceSample;
      varying vec2 vFinish;
      varying vec3 vClothPos;
    ` + shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      if (vFaceSample.z > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uGroomFace, vFaceSample.xy).rgb, vFaceSample.z);
      float twill = sin(vClothPos.y * 1800.0 + vClothPos.z * 850.0);
      float weave = 1.0 - smoothstep(0.0002, 0.003, max(fwidth(vClothPos.y), fwidth(vClothPos.z)));
      vec3 cloth = vClothPos / 1.5;
      float waist = exp(-pow(abs(cloth.y - 1.05) / 0.12, 2.0));
      float chest = exp(-pow(abs(cloth.y - 1.29) / 0.11, 2.0)) * smoothstep(0.03, 0.14, abs(cloth.z));
      float drape = sin(cloth.y * 91.0 + cloth.z * 24.0 + sin(cloth.z * 23.0 + cloth.x * 17.0));
      float crease = pow(max(0.0, 0.5 - 0.5 * drape), 4.0) * (0.29 * waist + 0.27 * chest);
      float fiber = sin(cloth.z * 320.0 + cloth.y * 64.0) * sin(cloth.y * 298.0);
      diffuseColor.rgb *= 1.0 + vFinish.y * (0.075 * twill * weave + 0.023 * fiber - crease);
      if (vFinish.y > 0.9 && cloth.x > 0.05) {
        // Left breast pocket and topstitch on the outside of the cotton polo.
        vec2 pocket = abs((cloth.zy - vec2(-0.070, 1.225)) / vec2(0.037, 0.045));
        float edge = max(pocket.x, pocket.y);
        diffuseColor.rgb *= 1.0 - 0.20 * (1.0 - smoothstep(0.04, 0.13, abs(edge - 1.0)));
      }
    `).replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n roughnessFactor = vFinish.x;");
  };
  return material;
}

/** Bake materials, anatomical occlusion, fabric folds and facial projection into a single
 * mesh for each animated pivot. Head, fingers and uniform now share a single draw. */
export function createGroomMesh(node: ModelNode, name: string, material: THREE.Material) {
  const female = name.startsWith("GroomB");
  const scaleY = 1.5 * (female ? 1.60 / 1.72 : 1);
  const pieces: THREE.BufferGeometry[] = [];
  for (const { geometry, materialName, color: originalColor } of node.parts) {
    // The portrait contains the actual eyelids, iris, eyebrows and lips.
    if (["EyeWhite", "Iris", "Pupil", "Brow", "Lips"].includes(materialName)) {
      geometry.dispose();
      continue;
    }
    const position = geometry.getAttribute("position");
    const face = new Float32Array(position.count * 3);
    const rgb = new Float32Array(position.count * 3);
    const finish = new Float32Array(position.count * 2);
    const skin = materialName === "Skin", polo = materialName === "GroomShirt", slacks = materialName === "GroomPants";
    const color = skin ? new THREE.Color("#b48b74") : polo ? new THREE.Color(female ? "#91a4b2" : "#d7d3c1") : originalColor;
    const roughness = materialName === "Helmet" ? 0.32 : materialName === "GroomShoes" ? 0.46 : skin ? 0.79 : 0.86;
    for (let i = 0; i < position.count; i++) {
      const py = (position.getY(i) + node.origin.y) / scaleY;
      const px = (position.getX(i) + node.origin.x) / 1.5;
      const pz = (position.getZ(i) + node.origin.z) / 1.5;
      let shade = 1;
      if (skin) {
        const authoredY = (py - 1.72 * 0.13) / 0.87;
        face[i * 3] = (Number(female) + THREE.MathUtils.clamp(0.5 + pz * (female ? 6.2 : 5.85), 0.09, 0.91)) / 2;
        face[i * 3 + 1] = THREE.MathUtils.clamp(0.528 + (authoredY - 1.574) * 3.10, 0.025, 0.96);
        face[i * 3 + 2] = THREE.MathUtils.smoothstep(py, 1.46, 1.50) * THREE.MathUtils.smoothstep(px, 0.008, 0.050)
          * (1 - THREE.MathUtils.smoothstep(Math.abs(pz), 0.063, 0.083));
        shade -= 0.28 * Math.exp(-(((py - 1.44) / 0.045) ** 2));
      } else if (polo || slacks) {
        const angle = Math.atan2(pz, px);
        const crease = Math.sin(py * 108 + angle * 2 + Math.sin(pz * 20));
        const location = polo ? 1.04 : 0.47;
        const influence = Math.exp(-(((py - location) / 0.13) ** 2));
        const fold = influence * (0.008 * crease + 0.0024 * Math.sin(py * 171 - pz * 9));
        const len = Math.max(0.04, Math.hypot(px, pz));
        position.setX(i, position.getX(i) + fold * px / len);
        position.setZ(i, position.getZ(i) + fold * pz / len);
        const neck = Math.exp(-(((py - 1.394) / 0.026) ** 2)) * (1 - THREE.MathUtils.smoothstep(Math.abs(pz), 0.06, 0.14));
        shade = 0.91 + 0.13 * crease * influence - 0.30 * neck;
      }
      rgb.set([color.r * shade, color.g * shade, color.b * shade], i * 3);
      finish.set([roughness, polo ? 1 : slacks ? 0.54 : 0], i * 2);
    }
    if (polo || slacks) geometry.computeVertexNormals();
    for (const attr of Object.keys(geometry.attributes)) if (!["position", "normal"].includes(attr)) geometry.deleteAttribute(attr);
    geometry.setAttribute("color", new THREE.BufferAttribute(rgb, 3));
    geometry.setAttribute("faceSample", new THREE.BufferAttribute(face, 3));
    geometry.setAttribute("surfaceFinish", new THREE.BufferAttribute(finish, 2));
    pieces.push(geometry);
  }
  const merged = mergeGeometries(pieces)!;
  for (const piece of pieces) piece.dispose();
  if (name.endsWith("LegL") || name.endsWith("LegR")) {
    const position = merged.getAttribute("position"), bendShape = position.clone();
    const knee = -node.origin.y * 0.49;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), dy = position.getY(i) - knee;
      const bend = -0.76 * (1 - THREE.MathUtils.smoothstep(dy, -0.12, 0.12));
      bendShape.setXY(i, x * Math.cos(bend) - dy * Math.sin(bend), knee + x * Math.sin(bend) + dy * Math.cos(bend));
    }
    merged.morphAttributes.position = [bendShape];
  }
  const mesh = new THREE.Mesh(merged, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
