import * as THREE from "three";

// ニューススタジオの材質の共通部品。
// - 3D テクスチャ（newsMaterialTextures.ts）を座標から引いて、色の明暗・粗さ・凹凸を足す（UV を使わない）
// - 艶のある床に、スタジオを上下反転して描いた映り込みを重ねる（環境マップだけでは LED ビジョンや照明が床に映らない）

export interface DetailOptions {
  texture: THREE.Data3DTexture;
  /** テクスチャ 1 周期の長さ（m） */
  period: number;
  /**
   * どの座標で引くか。world は動かない物（床・デスク）、object は動く物（キャスターの服・髪・肌）。
   * 頭部は object、物理変形する布・毛髪は rest で変形前の座標を使う
   */
  space: "world" | "object" | "rest";
  /** 裾の接触処理で既に法線を更新した面には再度曲げを加えない。 */
  dynamicNormals?: boolean;
  /** テクスチャの軸の入れ替え（例: "yxz" で木目を横向きに） */
  swizzle?: string;
  /** diffuseColor を変える GLSL。vec4 detail（各チャンネル 0..1）が使える */
  color?: string;
  /** roughnessFactor を変える GLSL。vec4 detail が使える */
  roughness?: string;
  /** 鏡面と拡散の両方が近くの物に遮られる場合、ライティング後の outgoingLight を変える GLSL */
  lighting?: string;
  /** 高さ（detail.a）による凹凸の強さ。0 で凹凸なし */
  bump?: number;
  /** 色や粗さの GLSL で使う追加の uniform（例: 馬場の濡れ具合 uWetness） */
  uniforms?: Record<string, THREE.IUniform>;
  /** 追加の uniform の GLSL の宣言 */
  declarations?: string;
}

/**
 * MeshStandardMaterial / MeshPhysicalMaterial に 3D テクスチャの質感を足す。
 * Why not: UV で 2D テクスチャを貼ると、Blender のモデルに UV 展開が要り、継ぎ目も出る。座標から引けば UV も継ぎ目もいらない
 */
export const addDetail = <T extends THREE.MeshStandardMaterial>(material: T, options: DetailOptions): T => {
  const swizzle = options.swizzle ?? "xyz";
  const bump = options.bump ?? 0;
  const useRest = options.space === "rest";
  material.onBeforeCompile = shader => {
    shader.uniforms.uDetail = { value: options.texture };
    // メートルを小数第4位で丸めると、50µm 未満の凹凸がすべて消える。
    if (bump > 0) shader.uniforms.uDetailHeight = { value: bump };
    if (options.uniforms) Object.assign(shader.uniforms, options.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        ${useRest ? "attribute vec3 restPosition; varying vec3 vRestView;" : ""}
        varying vec3 vDetailPos;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vec3 detailSource = ${useRest ? "restPosition" : "transformed"};
        ${
          options.space === "world"
            ? `
        #ifdef USE_INSTANCING
          detailSource = (instanceMatrix * vec4(detailSource, 1.0)).xyz;
        #endif
        detailSource = (modelMatrix * vec4(detailSource, 1.0)).xyz;`
            : ""
        }
        ${
          useRest
            ? `
        vec4 fitted = vec4(restPosition,1.);
        #ifdef USE_SKINNING
          fitted = skinMatrix * fitted;
        #endif
        vRestView = (modelViewMatrix * fitted).xyz;`
            : ""
        }
        vDetailPos = detailSource.${swizzle} * ${(1 / options.period).toFixed(6)};`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform highp sampler3D uDetail;
        ${bump > 0 ? "uniform float uDetailHeight;" : ""}
        ${useRest ? "varying vec3 vRestView;" : ""}
        varying vec3 vDetailPos;
        ${options.declarations ?? ""}
        // 高さの勾配から法線を傾ける（three.js の bumpmap と同じ求め方。UV がいらない）
        vec3 detailBump(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDir) {
          vec3 sigmaX = dFdx(surfPos);
          vec3 sigmaY = dFdy(surfPos);
          vec3 r1 = cross(sigmaY, surfNorm);
          vec3 r2 = cross(surfNorm, sigmaX);
          float det = dot(sigmaX, r1) * faceDir;
          vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
          return normalize(abs(det) * surfNorm - grad);
        }`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec4 detail = texture(uDetail, vDetailPos);
        ${options.color ?? ""}`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        ${options.roughness ?? ""}`
      );
    if (options.lighting) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `${options.lighting}
         #include <opaque_fragment>`
      );
    }
    if (bump > 0) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        {
          ${
            useRest && !options.dynamicNormals
              ? `
          // 補間した法線の滑らかさを残し、布と毛束の動きによる面の傾きだけを加える。
          vec3 restFace = cross(dFdx(vRestView), dFdy(vRestView));
          vec3 deformed = cross(dFdx(vViewPosition), dFdy(vViewPosition));
          vec3 bend = deformed / max(1e-15,length(deformed)) - restFace / max(1e-15,length(restFace));
          normal = normalize(normal + bend / max(1.,length(bend)*2.));`
              : ""
          }
          float h = detail.a;
          vec2 dHdxy = vec2(dFdx(h), dFdy(h)) * uDetailHeight;
          normal = detailBump(-vViewPosition, normal, dHdxy, faceDirection);
        }`
      );
    }
  };
  material.customProgramCacheKey = () =>
    `detail:${options.space}:${options.dynamicNormals}:${swizzle}:${bump > 0}:${options.period}:${options.declarations ?? ""}:${options.color ?? ""}:${options.roughness ?? ""}:${options.lighting ?? ""}`;
  return material;
};

const reflectionClipBias = 0.003;

/**
 * 水平面への映り込み。カメラを床または天板で上下反転した位置からスタジオを描き、投影して重ねる
 * （three.js の Reflector と同じ求め方。床の材質は照明の効く MeshPhysicalMaterial のまま使いたいので、描く部分だけ自前にする）
 */
export class PlanarReflection {
  readonly target: THREE.WebGLRenderTarget;
  readonly textureMatrix = new THREE.Matrix4();
  /** 床のシェーダーに渡す値（大きさが変わっても同じオブジェクトを書き換える） */
  readonly uniforms: {
    uReflection: { value: THREE.Texture };
    uReflectionMatrix: { value: THREE.Matrix4 };
    uReflectionHeight: { value: number };
    uMirrorDepth: { value: THREE.DepthTexture };
    uMirrorScale: { value: number };
  };
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  private readonly plane = new THREE.Plane();
  private readonly clipPlane = new THREE.Vector4();
  private readonly q = new THREE.Vector4();
  private readonly cameraPosition = new THREE.Vector3();
  private readonly rotation = new THREE.Matrix4();
  private readonly lookAt = new THREE.Vector3();
  private readonly view = new THREE.Vector3();
  private readonly target3 = new THREE.Vector3();
  private readonly normal = new THREE.Vector3(0, 1, 0);
  private readonly point = new THREE.Vector3();

  /** @param height 床の高さ */
  constructor(private readonly height: number) {
    // 深度も同じ反射パスから取得し、足元専用の再描画は増やさない。
    const depthTexture = new THREE.DepthTexture(1, 1);
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 2, depthTexture });
    // 離れた9点を直接平均すると発光帯が3本ずつ映るため、縮小画像間で補間する。
    this.target.texture.generateMipmaps = true;
    this.target.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.point.set(0, height, 0);
    this.uniforms = {
      uReflection: { value: this.target.texture },
      uReflectionMatrix: { value: this.textureMatrix },
      uReflectionHeight: { value: -1 },
      uMirrorDepth: { value: depthTexture },
      uMirrorScale: { value: 1 },
    };
  }

  setSize(width: number, height: number) {
    // 映り込みはぼかして使うので半分の解像度で足りる
    const w = Math.max(1, Math.round(width / 2));
    const h = Math.max(1, Math.round(height / 2));
    this.target.setSize(w, h);
    this.clear();
  }

  clear() {
    this.uniforms.uReflectionHeight.value = -1;
  }

  /** 自己参照を避けるため、投影先はすべて隠す。 */
  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    hidden: THREE.Object3D[],
    height = this.height
  ) {
    this.clear();
    this.point.y = height;
    this.cameraPosition.setFromMatrixPosition(camera.matrixWorld);
    this.view.subVectors(this.point, this.cameraPosition);
    // 床の下から見ているときは映らない
    if (this.view.dot(this.normal) > 0) return;
    this.view.reflect(this.normal).negate().add(this.point);
    this.rotation.extractRotation(camera.matrixWorld);
    this.lookAt.set(0, 0, -1).applyMatrix4(this.rotation).add(this.cameraPosition);
    this.target3.subVectors(this.point, this.lookAt).reflect(this.normal).negate().add(this.point);

    const mirror = this.mirrorCamera;
    mirror.position.copy(this.view);
    mirror.up.set(0, 1, 0).applyMatrix4(this.rotation).reflect(this.normal);
    mirror.lookAt(this.target3);
    mirror.far = camera.far;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);

    this.textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.textureMatrix.multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);

    // 床より下のものを描かないよう、投影行列の近い面を床の面にする（斜めのクリップ面）
    this.plane.setFromNormalAndCoplanarPoint(this.normal, this.point).applyMatrix4(mirror.matrixWorldInverse);
    this.clipPlane.set(this.plane.normal.x, this.plane.normal.y, this.plane.normal.z, this.plane.constant);
    const projection = mirror.projectionMatrix;
    const e = projection.elements;
    this.q.set(
      (Math.sign(this.clipPlane.x) + e[8]) / e[0],
      (Math.sign(this.clipPlane.y) + e[9]) / e[5],
      -1,
      (1 + e[10]) / e[14]
    );
    this.uniforms.uMirrorScale.value = this.clipPlane.dot(this.q);
    this.clipPlane.multiplyScalar(2 / this.uniforms.uMirrorScale.value);
    e[2] = this.clipPlane.x;
    e[6] = this.clipPlane.y;
    e[10] = this.clipPlane.z + 1 - reflectionClipBias;
    e[14] = this.clipPlane.w;

    const previousTarget = renderer.getRenderTarget();
    const previousShadow = renderer.shadowMap.autoUpdate;
    const visible = hidden.filter(object => object.visible);
    try {
      renderer.shadowMap.autoUpdate = false;
      for (const object of visible) object.visible = false;
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(scene, mirror);
      this.uniforms.uReflectionHeight.value = height;
    } finally {
      for (const object of visible) object.visible = true;
      renderer.setRenderTarget(previousTarget);
      renderer.shadowMap.autoUpdate = previousShadow;
    }
  }

  dispose() {
    this.target.dispose();
  }
}

// 反射カメラの近面は床と平行な斜めのクリップ面。通常の near/far からの復元では、
// カメラを引くと足元の反射までぼける。射影時の係数と床上の同じ画素の w で距離を近似する。
const floorReflection = /* glsl */ `
          float depth = texture2D(uMirrorDepth,uv).r - ${reflectionClipBias / 2};
          float gap = depth*uMirrorScale*vReflectionUv.w;
          vec3 nearby = textureLod(uReflection,uv,lod*.45).rgb;
          // デスク下の LED も床に近い。発光部まで鮮明にすると靴を横切る白線になる。
          float emitter = smoothstep(.31,.9,max(max(nearby.r,nearby.g),nearby.b));
          float contact = (1.-smoothstep(.045,.46,gap))*(1.-emitter);
          mirror = mix(mirror,nearby,contact);
          weight = mix(weight,gloss*1.42,contact);
          // 脚の上に浮くスポット光だけを圧縮する。RGB ごとに圧縮すると青い反射の芯が白くなる。
          float peak = max(max(outgoingLight.r,outgoingLight.g),outgoingLight.b);
          vec3 radiance = mix(outgoingLight,vec3(peak),.61);
          vec3 glare = max(radiance-.16,vec3(0.));
          outgoingLight *= (min(radiance,vec3(.16))+glare/(1.+glare*2.3))/max(radiance,vec3(.0001));
          mirror /= 1.+.17*mirror;`;

// 明るい映り込みで天板の接触影を塗り戻さない。
const deskReflection = /* glsl */ `
          weight*=smoothstep(.817,.819,desk.y);
          mirror*=deskVisibility;`;

/**
 * そのカットで使う面にだけ映り込みを重ねる。粗い所ほどぼかし、斜めから見るほど強く映す（フレネル）
 * @param strength 映り込みの強さ（磨いた石の床で 0.5 前後）
 */
export const addPlanarReflection = <T extends THREE.MeshStandardMaterial>(
  material: T,
  reflection: PlanarReflection,
  strength: number,
  height: number,
  desktop = false
): T => {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, reflection.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform mat4 uReflectionMatrix;
        varying vec4 vReflectionUv;`
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vReflectionUv = uReflectionMatrix * modelMatrix * vec4(transformed, 1.0);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform sampler2D uReflection;
        uniform float uReflectionHeight;
        ${desktop ? "" : "uniform highp sampler2D uMirrorDepth; uniform float uMirrorScale;"}
        varying vec4 vReflectionUv;`
      )
      .replace(
        "#include <opaque_fragment>",
        `if (abs(uReflectionHeight-${height.toFixed(3)}) < .0001) {
          vec2 uv = vReflectionUv.xy/vReflectionUv.w + (normal-nonPerturbedNormal).xy*.024;
          float diameter = float(textureSize(uReflection,0).y)*roughnessFactor;
          float lod = log2(max(1.,diameter*${desktop ? ".049" : ".038"}));
          vec3 mirror = textureLod(uReflection,uv,lod).rgb;
          float facing = 1.-saturate(dot(normalize(vViewPosition),normal));
          float gloss = 1.-smoothstep(.15,.7,roughnessFactor);
          float fresnel = ${desktop ? ".049+.951*pow(facing,5.)" : ".23+.77*pow(facing,3.)"};
          float weight = fresnel*gloss;
          ${desktop ? deskReflection : floorReflection}
          outgoingLight = mix(outgoingLight,mirror,saturate(weight*${strength.toFixed(3)}));
        }
        #include <opaque_fragment>`
      );
  };
  const previousKey = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => `${previousKey()}:reflection:${height}:${strength}:${desktop}`;
  return material;
};
