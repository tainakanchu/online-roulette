import * as THREE from "three";
import { addDetail } from "./newsMaterials";
import { cameraLabels, cameraPrompt, leafVeins } from "./newsSetGraphics";

// 引きのカットでは一本ずつ描くと点滅するため、糸の太さより広い画素では面積比で薄める。
const stitches = /* glsl */ `
  float stitch(float distanceToLine, float along) {
    float px = max(.0001, fwidth(distanceToLine));
    float dash = smoothstep(.18, .33, .5 - .5 * cos(along * 1047.19755));
    float coverage = 1. - smoothstep(.00032, .00055 + .6 * px, abs(distanceToLine));
    float thread = mix(dash, .65, smoothstep(.0012, .0035, fwidth(along)));
    return coverage * thread * min(1., .001 / px);
  }
`;

// 背もたれの座標は tools/blender/news_studio.py の chair_backrest と共通。
// 椅子を引いても縫い目が革の溝に沿うよう、椅子のローカル座標から引く。
const upholstery = /* glsl */ `
  vec3 seat = vDetailPos * .03;
  float t = clamp((seat.y - .45) / .65, 0., 1.);
  float profile = pow(max(0., 1. - pow(abs(2. * t - 1.), 8.)), .125);
  float width = .235 * (.92 + .08 * t);
  float sideSeam = abs(seat.x) - .82 * width * profile;
  float join = abs(mod(seat.y - .61 + .0775, .155) - .0775);
  float backrest = smoothstep(.48, .53, seat.y) * (1. - smoothstep(.237, .249, abs(seat.x)));
  float frontPanel = step(-.25 + .085 * pow(abs(seat.x) / width, 2.), seat.z)
    * (1. - smoothstep(-.012, .001, sideSeam)) * (1. - smoothstep(.949, .993, seat.y));
  float thread = stitch(sideSeam + .005, seat.y) + frontPanel * stitch(join - .005, seat.x);
  float seam = min(abs(sideSeam), mix(1., join, frontPanel));
  float trough = 1. - smoothstep(.0005, .005, seam);
  float welt = 1. - smoothstep(.001, .008, seam);
  float hole = (1. - smoothstep(.0002, .00085, abs(sideSeam + .005))) * (1. - thread);
  detail.a = .5 + 3.6 * (detail.g - .5) + backrest * (.44 * thread - 1.9 * trough - .5 * hole);
  diffuseColor.rgb *= (1. + 1.1 * (detail.g - .5));
  diffuseColor.rgb += vec3(.061, .055, .046) * thread * backrest;
`;

// フード内のハーフミラー。投影用の別カメラは使わず、視線が鏡面で折れ、
// 底面モニターに届く位置をピクセルごとに求める。寸法は camera_shell と共通。
const beamsplitter = /* glsl */ `
  vec3 n = inverseTransformDirection(normal, viewMatrix);
  vec3 forward = normalize(vec3(n.x, 0., n.z));
  vec3 across = cross(vec3(0., 1., 0.), forward);
  vec3 reflected = reflect(-inverseTransformDirection(vViewPosition, viewMatrix), n);
  float travel = (vDetailPos.y - 1.053) / max(.01, -reflected.y);
  vec3 hit = vDetailPos + travel * reflected;
  vec2 panel = vec2(dot(hit, across), dot(hit, forward) - .386) / vec2(.394, .294);
  float incidence = clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
  float fresnel = pow(1. - incidence, 5.);
  float inside = (1. - smoothstep(.47, .50, max(abs(panel.x), abs(panel.y)))) * step(.01, -reflected.y);
  outgoingLight += .77 * texture(uPrompt, panel + .5).rgb * inside;
  outgoingLight += vec3(.004, .012, .016) * (.75 + 2.5 * fresnel);
  diffuseColor.a = min(1., diffuseColor.a + .38 * fresnel);
`;

// カメラ本体の原点からスタジオの中心へ向く鏡筒の共通座標。
const optics = /* glsl */ `
  vec3 aim = vDetailPos - cameraPosition + vViewPosition * mat3(viewMatrix);
  vec3 axis = normalize(vec3(aim.x, 0., aim.z));
  vec3 across = cross(vec3(0., 1., 0.), axis);
  vec2 radial = vec2(dot(vDetailPos, across), vDetailPos.y - 1.2);
`;

const zoomRing =
  optics +
  /* glsl */ `
  float z = dot(vDetailPos, axis);
  float a = atan(radial.y, radial.x);
  float grip = max(step(.153, z) * step(z, .19), step(.221, z) * step(z, .26));
  float grooves = cos(88. * a) * grip * (1. - smoothstep(.019, .04, fwidth(a)));
  float tick = smoothstep(.974, .998, cos(60. * a));
  float scale = step(.286, z) * step(length(radial), .080 + .002 * step(.86, cos(12. * a)));
  diffuseColor.rgb *= 1. - .38 * grip + .2 * grooves;
  diffuseColor.rgb += vec3(.27, .26, .24) * tick * scale;
  detail.a = .5 + .22 * grooves;
`;

const iris =
  optics +
  /* glsl */ `
  vec3 eye = inverseTransformDirection(vViewPosition, viewMatrix);
  vec2 pupil = radial - .026 * vec2(dot(eye, across), eye.y);
  float aperture = smoothstep(.031, .033, length(pupil));
  diffuseColor.rgb *= .14 + .86 * aperture;
  diffuseColor.rgb += vec3(.004, .029, .024) * aperture * (1. - smoothstep(.049, .055, length(pupil)));
`;

// 屋内の葉には、裏面に届くスタジオの環境光とフィルの一部が透ける。
// 屈折用にもう一度スタジオ全体を描く必要はない。
const leafLight = /* glsl */ `
  vec3 backlight = vec3(0.);
  #ifdef USE_LIGHT_PROBES
    backlight += max(vec3(0.), getLightProbeIrradiance(lightProbe, -normal));
  #endif
  #if NUM_DIR_LIGHTS > 0
    for (int i = 0; i < NUM_DIR_LIGHTS; ++i) {
      backlight += directionalLights[i].color * max(0., -dot(normal, directionalLights[i].direction));
    }
  #endif
  outgoingLight += diffuseColor.rgb * RECIPROCAL_PI * vec3(.32, .56, .14) * backlight;
`;

// 140 度に 16 区画の曲面壁。黒い吸音板の継ぎ目を柱と揃え、
// 柱脇の細長い光源からの距離に応じて布の表面だけに反射光を足す。
const acousticPanel = /* glsl */ `
  vec3 wall = vDetailPos * .18;
  const float bay = 1.6340645;
  float x = mod(-10.7 * atan(wall.x, wall.z) + .5 * bay, bay) - .5 * bay;
  float seam = abs(mod(x + bay * .125, bay * .25) - bay * .125);
  float trough = 1. - smoothstep(.002, .008 + fwidth(x), seam);
  float channels = .5 + .5 * cos(x * 353.74);
  float ribs = mix(0., channels * channels, 1. - smoothstep(.005, .010, fwidth(x)));
  float felt = .8 + 5. * (detail.g - .5) - .33 * ribs;
  detail.a = .48 * felt - trough;
  diffuseColor.rgb *= felt;
`;

const acousticSpill = /* glsl */ `
  float gap = length(vec2(x - .12, max(0., abs(wall.y - 2.7) - 1.5)));
  vec3 glow = vec3(.018, .041, .061) / (1. + 49. * gap * gap);
  outgoingLight = (outgoingLight + felt * glow) * (1. - .78 * trough);
`;

export const newsSetMaterial = (
  name: string,
  physical: (params: THREE.MeshPhysicalMaterialParameters) => THREE.MeshPhysicalMaterial,
  grain: THREE.Data3DTexture,
  track: (map: THREE.CanvasTexture) => THREE.Texture
): THREE.Material | null => {
  switch (name) {
    case "Acoustic":
      return addDetail(physical({ roughness: 0.86 }), {
        texture: grain,
        space: "world",
        period: 0.18,
        color: acousticPanel,
        lighting: acousticSpill,
        bump: 0.0027,
      });
    case "PromptPanel":
      return physical({
        roughness: 0.29,
        clearcoat: 0.17,
        clearcoatRoughness: 0.28,
        specularIntensity: 0.5,
        envMapIntensity: 0.8,
        emissive: "#8fa7c0",
        emissiveMap: track(cameraPrompt()),
      });
    case "Prompter":
      return addDetail(
        physical({
          color: "#25333f",
          roughness: 0.075,
          metalness: 0.15,
          clearcoat: 0.28,
          clearcoatRoughness: 0.06,
          transparent: true,
          opacity: 0.23,
          depthWrite: false,
          envMapIntensity: 2.35,
        }),
        {
          texture: grain,
          space: "object",
          period: 1,
          declarations: "uniform sampler2D uPrompt;",
          uniforms: { uPrompt: { value: track(cameraPrompt()) } },
          lighting: beamsplitter,
        }
      );
    case "LensBarrel":
      return addDetail(physical({ roughness: 0.32, metalness: 0.45 }), {
        texture: grain,
        space: "object",
        period: 1,
        color: zoomRing,
        roughness: "roughnessFactor += grip * .31;",
        bump: 0.0008,
      });
    case "Objective":
      return addDetail(
        physical({
          roughness: 0.055,
          clearcoat: 0.86,
          clearcoatRoughness: 0.066,
          metalness: 0.21,
          iridescence: 0.48,
          iridescenceIOR: 1.33,
          iridescenceThicknessRange: [245, 380],
          envMapIntensity: 3.8,
        }),
        {
          texture: grain,
          space: "object",
          period: 1,
          color: iris,
        }
      );
    case "CameraLens":
      return physical({
        roughness: 0.08,
        clearcoat: 0.9,
        clearcoatRoughness: 0.04,
        metalness: 0.28,
        envMapIntensity: 2.5,
      });
    case "CameraLabel":
      return physical({ roughness: 0.7, map: track(cameraLabels()) });
    case "Tally":
      return addDetail(physical({ roughness: 0.32, clearcoat: 0.62, emissive: "#2c0202" }), {
        texture: grain,
        period: 1,
        space: "object",
        // AD を背にした中央のカメラだけを点灯。拡散板越しに発光素子の粒がわずかに透ける。
        lighting: `vec3 rig = cameraPosition - vViewPosition * mat3(viewMatrix) - vDetailPos;
          float activeLamp = 1. - step(.7, abs(rig.x));
          float diode = .91 + .09 * cos(vDetailPos.x * 785.398) * (1. - smoothstep(.001, .004, fwidth(vDetailPos.x)));
          outgoingLight += vec3(5.5, .047, .018) * activeLamp * diode;`,
      });
    case "CameraBody":
      return addDetail(physical({ roughness: 0.46, metalness: 0.24 }), {
        texture: grain,
        period: 0.019,
        space: "object",
        color: `detail.a = .5 + 3. * (detail.g - .5);
          diffuseColor.rgb *= 1. + .92 * (detail.g - .5);`,
        roughness: `roughnessFactor += 1.7 * (detail.g - .5);`,
        bump: 0.0002,
      });
    case "Tablet":
      return physical({ roughness: 0.34, metalness: 0.68, clearcoat: 0.16 });
    case "Moss": {
      const moss = physical({ color: "#4d3622", roughness: 0.93 });
      // 土の格子に焼き込んだ株元の遮蔽と起伏を、拡散反射と鏡面反射の両方に用いる。
      moss.defines = { ...moss.defines, USE_UV: "" };
      return addDetail(moss, {
        texture: grain,
        period: 0.102,
        space: "world",
        color: `float chips = detail.g - .5;
          float soil = texture(uDetail, .33 * vDetailPos).b - .2;
          detail.a = .5 + 14. * chips + 4. * soil;
          diffuseColor.rgb *= clamp(1. + 29. * chips + 8. * soil, .18, 2.3);
          diffuseColor.rgb += vec3(.094, .076, .037) * smoothstep(.019, .034, chips);`,
        lighting: "outgoingLight *= vUv.x * (.66 + .48 * vUv.y);",
        bump: 0.0062,
      });
    }
    case "Leaf": {
      const veins = track(leafVeins());
      return addDetail(
        physical({
          color: "#fff",
          map: veins,
          bumpMap: veins,
          bumpScale: 0.0056,
          roughness: 0.39,
          clearcoat: 0.36,
          clearcoatRoughness: 0.29,
          envMapIntensity: 1.92,
          side: THREE.DoubleSide,
        }),
        {
          texture: grain,
          space: "world",
          period: 0.078,
          color: `float edge = abs(fract(vMapUv.x * 4.) - .5) * 2.;
            float pigment = texture(uDetail, vDetailPos * .21).b - .2;
            diffuseColor.rgb *= 1. + 3.4 * (detail.g - .5) + 3.6 * pigment;
            diffuseColor.rg *= 1. + vec2(.32, .09) * smoothstep(.73, .94, edge);`,
          roughness: "roughnessFactor += 1.4 * (detail.g - .5) + .08 * edge;",
          lighting: leafLight,
        }
      );
    }
    case "ChairLeather":
      return addDetail(physical({ roughness: 0.61, clearcoat: 0.08, clearcoatRoughness: 0.56 }), {
        texture: grain,
        period: 0.03,
        space: "object",
        declarations: stitches,
        color: upholstery,
        roughness: `roughnessFactor += 2.8 * (.5 - detail.g) + .9 * (detail.b - .2) + backrest * .17 * trough;`,
        lighting: "outgoingLight *= 1. - backrest * (.43 * trough + .20 * welt + .24 * hole);",
        bump: 0.0006,
      });
    default:
      return null;
  }
};
