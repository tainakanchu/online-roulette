import * as THREE from "three";
import { HandlerHair } from "./paddockHair";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { BUMP_GLSL } from "./surfaceCommon";

export function createGroomMaterial(faces: THREE.Texture, surfaces: {
  knit: THREE.Data3DTexture; twill: THREE.Data3DTexture; helmet: THREE.Data3DTexture; leather: THREE.Data3DTexture;
}) {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGroomFace = { value: faces };
    shader.uniforms.uKnit = { value: surfaces.knit };
    shader.uniforms.uTwill = { value: surfaces.twill };
    shader.uniforms.uHelmet = { value: surfaces.helmet };
    shader.uniforms.uLeather = { value: surfaces.leather };
    shader.vertexShader = `
      attribute vec3 _facesample;
      attribute vec3 _surfacefinish;
      varying vec3 vFaceSample;
      varying vec3 vFinish;
      varying vec3 vClothPos;
    ` + shader.vertexShader.replace("#include <begin_vertex>", `
      #include <begin_vertex>
      vFaceSample = _facesample; vFinish = _surfacefinish; vClothPos = position * 1.5;
    `);
    shader.fragmentShader = `
      uniform sampler2D uGroomFace;
      uniform highp sampler3D uKnit, uTwill, uHelmet, uLeather;
      varying vec3 vFaceSample;
      varying vec3 vFinish;
      varying vec3 vClothPos;
      ${BUMP_GLSL}
    ` + shader.fragmentShader.replace("#include <color_fragment>", `
      #include <color_fragment>
      if (vFinish.y == 0.0 && vFaceSample.z > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(uGroomFace, vFaceSample.xy).rgb, vFaceSample.z);
      float surfaceHeight = 0.0, surfaceRoughness = vFinish.x;
      if (vFinish.y > 0.0) {
        vec4 yarn;
        if (vFinish.y > 0.9) yarn = texture(uKnit, vClothPos / 0.082);
        else yarn = texture(uTwill, vClothPos / 0.095);
        diffuseColor.rgb *= 1.0 + 0.95 * (yarn.r - 0.5) + 0.27 * (yarn.g - 0.5);
        surfaceRoughness = clamp(0.18 + 0.79 * yarn.b, 0.55, 0.92);
        surfaceHeight = 0.0007 * (yarn.a - 0.5);
      } else if (vFinish.z > 1.5) {
        vec4 shell = texture(uHelmet, vClothPos / 0.30);
        diffuseColor.rgb *= 1.0 + 0.54 * (shell.g - 0.35) + 0.45 * shell.r;
        surfaceRoughness = clamp(0.35 + 0.64 * shell.b, 0.38, 0.74);
        surfaceHeight = 0.00045 * (shell.a - 0.5);
      } else if (vFinish.z > 0.5) {
        vec4 leather = texture(uLeather, vClothPos / 0.18);
        diffuseColor.rgb *= 1.0 + 1.8 * (leather.r - 0.5) - 0.3 * leather.g;
        surfaceRoughness = leather.b;
        surfaceHeight = 0.0028 * (leather.a - 0.5);
      }
      vec3 cloth = vFaceSample;
      float waist = exp(-pow(abs(cloth.y - 1.05) / 0.12, 2.0));
      float chest = exp(-pow(abs(cloth.y - 1.29) / 0.11, 2.0)) * smoothstep(0.03, 0.14, abs(cloth.z));
      float drape = sin(cloth.y * 91.0 + cloth.z * 24.0 + sin(cloth.z * 23.0 + cloth.x * 17.0));
      float crease = pow(max(0.0, 0.5 - 0.5 * drape), 4.0) * (0.095 * waist + 0.060 * chest);
      diffuseColor.rgb *= 1.0 - vFinish.y * crease;
      if (vFinish.y > 0.9 && cloth.x > 0.05) {
        // Left breast pocket and topstitch on the outside of the cotton polo.
        vec2 pocket = (cloth.zy - vec2(-0.075, 1.225)) / vec2(0.037, 0.043);
        float edge = max(abs(pocket.x), max(pocket.y, -pocket.y - 0.28 + 0.28 * abs(pocket.x)));
        float seam = 1.0 - smoothstep(0.03, 0.10 + fwidth(edge), abs(edge - 1.0));
        float welt = (1.0 - smoothstep(0.05, 0.14, abs(pocket.y - 0.86))) * (1.0 - smoothstep(0.9, 1.0, abs(pocket.x)));
        diffuseColor.rgb *= 1.0 - 0.18 * seam - 0.13 * welt;
      }
    `).replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n roughnessFactor = surfaceRoughness;")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n normal = bumpNormal(-vViewPosition, normal, surfaceHeight);");
  };
  return material;
}

export class Groom {
  readonly group = new THREE.Group();
  readonly hand: THREE.Object3D;
  private readonly hair: HandlerHair;
  private readonly skin: THREE.SkinnedMesh;
  private readonly mixer: THREE.AnimationMixer;
  private readonly walking: THREE.AnimationAction;
  private readonly idle: THREE.AnimationAction;
  private readonly stride: number;
  private phase: number;
  private amount = 0;

  constructor(asset: GLTF, material: THREE.Material, index: number, hairGeometry: THREE.BufferGeometry,
    hairMaterials: THREE.Material[], private readonly windAt: (p: THREE.Vector3) => THREE.Vector3) {
    const model = clone(asset.scene);
    const rig = model.children[0];
    this.group.scale.setScalar(rig.userData.displayScale);
    this.stride = rig.userData.strideMeters * rig.userData.displayScale;
    this.phase = (index * 0.37) % 1;
    this.hand = model.getObjectByName("LeadGrip")!;
    this.skin = model.getObjectByName("Handler") as THREE.SkinnedMesh;
    this.skin.material = material;
    this.skin.castShadow = this.skin.receiveShadow = true;
    this.skin.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.83, 0), 1.14);
    this.group.add(model);
    this.hair = new HandlerHair(model.getObjectByName("Head")!, hairGeometry, hairMaterials, rig.name === "PaddockGroomB");
    this.mixer = new THREE.AnimationMixer(model);
    this.walking = this.mixer.clipAction(THREE.AnimationClip.findByName(asset.animations, "Walk")!).play();
    this.idle = this.mixer.clipAction(THREE.AnimationClip.findByName(asset.animations, "Idle")!).play();
    this.idle.time = this.phase * this.idle.getClip().duration;
    this.walk(0, 0);
  }

  walk(distance: number, dt: number) {
    this.phase = (this.phase + distance / this.stride) % 1;
    const moving = dt > 0 && distance > 0.01 * dt;
    this.amount = THREE.MathUtils.damp(this.amount, moving ? 1 : 0, 9, dt);
    this.walking.time = this.phase * this.walking.getClip().duration;
    this.walking.setEffectiveWeight(this.amount);
    this.idle.time = (this.idle.time + dt) % this.idle.getClip().duration;
    this.idle.setEffectiveWeight(1 - this.amount);
    this.mixer.update(0);
    this.hair.update(dt, this.windAt);
  }

  dispose() {
    this.hair.mesh.removeFromParent();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    this.skin.skeleton.dispose();
  }
}
