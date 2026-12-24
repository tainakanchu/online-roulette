import * as THREE from "three";
import { portraitLandmarks as faces } from "./portraitLandmarks";
import { retainStaffPortraits } from "./staffPortraits";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { coats, jacketPanels } from "./paddockSpectators";
import { raceViewerShape, stance, viewerFoot } from "./raceViewerShape";
import { createSceneryShade } from "./sceneryShade";
import { STANDS, standShadeMargin } from "./standCanopy";
import { CROWD_LIGHT_VERTEX } from "./crowdLight";
import { cullInstances } from "./instanceCulling";
import {
  assignRaceLooks,
  gestures,
  portraitsPerSheet,
  sampleRaceViewer,
  spaceReaders,
  type Gesture,
  type RaceViewer,
} from "./spectatorMotion";
import type { CrowdUniforms } from "./stands";
import type { CourseUniforms } from "./surfaceCommon";
import { loadRacePhoto } from "./racePhotos";

const outerwear = [
  ...coats,
  "#a27a42",
  "#52685f",
  "#3c536d",
  "#694b3e",
  "#735767",
  "#657788",
  "#9e5944",
  "#4f5a51",
  "#a79c89",
  "#444446",
  "#75898b",
];
// In a wide shot a spectator can cover only one MSAA sample. Evaluating
// the cheek, fabric or lighting at the pixel centre then extrapolates far
// outside the triangle, turning a tiny face into a negative HDR highlight.
const varying = /* glsl */ `
  centroid varying vec4 vColor;
  centroid varying vec4 vFace;
  varying vec4 vPortrait;
  varying vec4 vOutfit;
  centroid varying vec4 vCloth;
  varying vec4 vMood;
  varying vec3 vLandmarks;
  varying vec4 vTraits;
  centroid varying vec3 vLight;
`;

type RaceCrowd = CrowdUniforms & Pick<CourseUniforms, "uSunDir" | "uCloudCover"> & { uField: { value: THREE.Vector2 } };

// One mipmapped print for both banks. The outside spread carries
// general race columns rather than predictions for the active race.
function formGuide() {
  const canvas = document.createElement("canvas");
  canvas.width = 768;
  canvas.height = 344;
  const ctx = canvas.getContext("2d")!;
  const ink = "#29262b",
    red = "#ad1f28";
  ctx.fillStyle = "#fffef8";
  ctx.fillRect(0, 0, 768, 344);
  ctx.textAlign = "center";
  for (const page of [0, 1]) {
    const x = 14 + page * 384;
    ctx.fillStyle = red;
    ctx.fillRect(x, 11, 356, 37);
    ctx.font = "bold 27px serif";
    ctx.fillStyle = "#fff";
    ctx.fillText(page ? "競 馬 速 報" : "中 山 競 馬", x + 178, 39);
    ctx.fillStyle = ink;
    ctx.font = "bold 17px serif";
    ctx.fillText(page ? "直線の攻防　末脚に注目" : "展開予想　先行争いが鍵", x + 178, 70);
    const labels = ["本命", "対抗", "単穴", "連下", "注意", "展開", "脚質", "調教", "馬場", "実績"];
    for (let i = 0; i < 10; i++) {
      const left = x + 35.6 * i;
      ctx.fillStyle = i % 2 ? "#f5f3ee" : "#e3e1da";
      ctx.fillRect(left, 80, 35.6, 246);
      ctx.strokeStyle = "#686366";
      ctx.strokeRect(left, 80, 35.6, 246);
      ctx.fillStyle = ink;
      ctx.font = "bold 14px serif";
      ctx.fillText(labels[i], left + 18, 97);
      for (let j = 0; j < 10; j++) {
        const y = 103 + j * 22;
        ctx.fillStyle = "#918e88";
        ctx.fillRect(left, y, 35.6, 1);
        ctx.fillStyle = j === (3 * i + page) % 10 ? red : ink;
        const mark = ["◎", "○", "▲", "△", "×", "注", "―", "△", "―", "☆"][(j + i * 3 + page) % 10];
        ctx.fillText(mark, left + 18, y + 16);
      }
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function makeViewerMaterial(
  atlas: THREE.Texture,
  portraits: THREE.Texture,
  supporters: THREE.Texture,
  uniforms: RaceCrowd
) {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  const guide = formGuide();
  material.addEventListener("dispose", () => guide.dispose());
  material.onBeforeCompile = shader => {
    shader.uniforms.uGuide = { value: guide };
    shader.uniforms.uPeople = { value: atlas };
    shader.uniforms.uPortraits = { value: portraits };
    shader.uniforms.uSupporterFaces = { value: supporters };
    shader.uniforms.uFaces = { value: faces.map(([x, y, radius, lip]) => new THREE.Vector4(x, y, radius, lip)) };
    shader.uniforms.uSunDir = uniforms.uSunDir;
    shader.uniforms.uCloudCover = uniforms.uCloudCover;
    Object.assign(shader.uniforms, noise3DUniform());
    shader.vertexShader =
      CROWD_LIGHT_VERTEX +
      varying +
      /* glsl */ `
      uniform vec4 uFaces[${faces.length}];
      attribute vec4 surface;
      attribute vec3 lift;
      attribute vec4 outfit;
      attribute vec4 style;
      attribute vec4 pose;
      attribute vec4 mood;
      uniform vec3 uSunDir;
      uniform float uCloudCover;
    ` +
      shader.vertexShader
        .replace("#include <color_pars_vertex>", "")
        .replace(
          "#include <color_vertex>",
          /* glsl */ `
        float part = surface.w;
        bool lock = part == 13.0;
        bool hair = part == 4.0 || lock;
        bool face = part == 3.0;
        bool footwear = part == 0.0 && position.y < 0.14;
        bool jacket = part == 1.0 || part == 7.0;
        // Reuse one channel for the portrait and the accessory to leave
        // room for neighbourhood lighting on 16-attribute WebGL devices.
        float index = floor(style.w / 4.0);
        float id = mod(index, ${portraitsPerSheet}.0);
        float accessory = floor(style.w) - index * 4.0;
        bool cap = accessory == 1.0;
        bool fist = accessory == 2.0;
        bool clapping = accessory == 3.0;
        bool grey = id == 0.0 || id == 5.0 || id == 12.0;
        bool longHair = id == 1.0 || id == 4.0 || id == 6.0 || id == 8.0 || id == 11.0 || id == 14.0;
        // Independent seeds for haircut, complexion and frames. They stay
        // attached to the same person through head turns, pans and seeks.
        vec3 traits = fract(vec3(style.x,style.y,style.x+style.y) * vec3(13.7,7.73,28.3));
        vTraits = vec4(traits, cap ? 1.0 : 0.0);
        vec3 tint = vec3(1.0);
        if (jacket) tint = instanceColor;
        if (hair) {
          vec3 base = mix(vec3(0.012,0.009,0.011), vec3(0.148,0.063,0.029), pow(traits.y, 2.6));
          float silver = grey ? 0.11 + 0.46 * traits.z : 0.0;
          tint = mix(base, vec3(0.33,0.32,0.30), silver);
        }
        if (face || part == 9.0 || part == 12.0 || (part == 0.0 && position.y > 1.51)) {
          tint = mix(vec3(0.84,0.72,0.68), vec3(1.12,1.15,1.19), traits.y);
        }
        if (part == 2.0) {
          vec3 denim = mix(vec3(0.018,0.024,0.038), vec3(0.20,0.306,0.404), traits.z);
          vec3 chino = mix(vec3(0.18,0.126,0.095),vec3(0.62,0.56,0.45),traits.y);
          vec3 wool = mix(vec3(0.032,0.029,0.033), vec3(0.40,0.37,0.33),traits.y);
          tint = mix(denim, wool, smoothstep(0.42,0.57,traits.x));
          tint = mix(tint, chino, smoothstep(0.68,0.83,traits.x));
        }
        if (part == 6.0) tint = mix(vec3(0.033), instanceColor * 0.58, style.x);
        if (part == 14.0) tint = mix(vec3(0.16), instanceColor, 0.65);
        if (part == 5.0) {
          vec3 wool = mix(vec3(0.049,0.101,0.157), vec3(0.39,0.059,0.062), traits.y);
          tint = mix(wool,vec3(0.97,0.89,0.78),smoothstep(0.31,0.97,traits.z));
        }
        vColor = vec4((part == 7.0 ? color.rrr : color) * tint, 1.0);
        if (part == 5.0) vColor.rgb *= 1.0 + 4.9 * (1.0-smoothstep(0.04,0.53,color.r));
        if (footwear) {
          float sneaker = step(0.62, fract(style.y * 5.4));
          vec3 leather = mix(vec3(0.018,0.019,0.024), vec3(0.134,0.064,0.039), traits.y);
          vec3 canvas = mix(vec3(0.056,0.084,0.124), vec3(0.59,0.58,0.55), traits.z);
          vColor.xyz = mix(leather, canvas, sneaker);
        }
        vFace = vec4(surface.x, surface.y, surface.z, part);
        vec4 landmarks = uFaces[int(index)];
        vPortrait = vec4(landmarks.xyz, index);
        float chin = (floor(id * 0.25) + 1.0) * 313.5 - 7.0;
        float faceScale = (chin - vPortrait.y) / 1.04;
        vLandmarks = vec3((landmarks.w - vPortrait.y) / faceScale, faceScale, smoothstep(0.16,0.39,pose.y));
        vMood = vec4(mood.xyz, pose.x);
        vCloth = vec4(position, style.z);
        vOutfit = outfit;
      `
        )
        .replace(
          "#include <begin_vertex>",
          /* glsl */ `
        #include <begin_vertex>
        // Keep hands, paper, lens and cuff on the same motion path. Do not
        // turn them about the neck even when a fist is above the forehead.
        bool head = face || hair || part == 6.0 || (part == 0.0 && position.y > 1.51);
        bool neck = part == 12.0;
        bool arm = part == 7.0 || part == 9.0;
        float forearm = part == 7.0 ? color.g : 1.0;
        float upperArm = part == 7.0 ? color.b : 1.0;
        float reachArm = fist && arm && position.x < 0.0 ? mood.w : pose.z;
        if (!head && !neck) transformed += lift * reachArm;
        vec3 n = part == 7.0 ? mix(normal, surface.xyz, reachArm) : normal;
        if (part == 7.0) {
          float seam = smoothstep(1.334,1.389,position.y) * (1.0-upperArm);
          transformed.x *= 1.0 - 0.15 * seam;
          transformed.y -= 0.024 * seam;
          // A continuous sleeve coordinate follows the two joints even
          // when the wrist crosses the shoulder on its way overhead.
          float along = upperArm * 0.43 + forearm * 0.57;
          float elbow = 1.0 - smoothstep(0.01,0.26,abs(along-0.54));
          float outside = normal.x * sign(position.x);
          vFace.xyz = vec3(along, outside, reachArm);
          // Recover volume lost by interpolating two differently oriented
          // sections, especially when the elbow swings through chest height.
          float radius = max(0.35,length(n));
          float ease = (0.003 + 0.006 * traits.x) * sin(15.0 * along + outside + traits.y);
          transformed += n * ((0.061 * (1.0-radius) + ease - 0.006 * elbow) / radius)
            * (1.0-smoothstep(0.80,0.97,along));
        }
        if (part == 5.0 || part == 14.0) {
          float neckline = smoothstep(1.33,1.45,position.y);
          transformed.y += neckline * (0.033 * traits.y - 0.017 - 0.013 * surface.z + 0.008 * surface.x);
          transformed.x *= 0.90 + 0.25 * traits.x;
          if (part == 14.0) {
            // Low collars fold to the sides. Standing collars rise up
            // behind the jaw and cast a deeper shadow on the opening.
            float high = smoothstep(0.21,0.76,traits.x);
            transformed.y += neckline * (0.047*high - 0.026);
            transformed.z -= 0.064 * (1.0-high);
            transformed.x *= 1.12 - 0.25 * high;
            vColor.rgb *= 0.56 + 0.57 * high;
          }
        }
        if (part == 11.0 || part == 16.0) {
          // Only the front group extends. The ring held by the supporting
          // hand stays put, even on the longer telephoto lenses.
          float zoom = smoothstep(0.43,0.531,position.z);
          transformed.z += zoom * (style.y * 0.113 - 0.035);
          transformed.xy += zoom * (style.x - 0.5) * 0.33 * (position.xy - vec2(0.0,1.177));
          float ivory = step(0.62,style.x);
          float enamel = step(0.339,position.z) * (1.0-step(0.487,position.z));
          vColor.rgb = mix(vColor.rgb, vec3(0.47,0.445,0.395), ivory * enamel);
        }
        float panRatio = fract(style.w);
        bool camera = panRatio > 0.92;
        // The hips shift over the loaded foot as the field passes.
        // A photographer bends both knees to steady the telephoto lens.
        float balance = fract(19.3 * style.x + 11.1 * style.y) - 0.5;
        float load = clamp(1.68 * balance + 0.58 * pose.x + 0.19 * (pose.w - mood.z), -1.0, 1.0);
        float crouch = max(0.0,pose.w) + (camera ? 0.15 * pose.z + mood.w : 0.0);
        if (part == 1.0) {
          float hem = 1.0 - smoothstep(0.84,1.12,position.y);
          float overcoat = smoothstep(0.28,0.86,traits.y);
          transformed.y -= hem * (0.033 + 0.102 * overcoat + 0.075 * position.x * load);
          transformed.x *= 1.0 + hem * (0.088 * overcoat + 0.046 * traits.x);
          transformed.z += hem * (0.028 * surface.z + 0.064 * crouch);
          float shoulder = smoothstep(1.07,1.34,position.y) * (1.0-smoothstep(1.34,1.39,position.y));
          float raiseArm = fist ? mix(mood.w,pose.z,smoothstep(-0.095,0.095,position.x)) : pose.z;
          transformed.y += shoulder * abs(position.x) * (0.12 * raiseArm - 0.063);
          transformed.z += shoulder * surface.z * (0.015 * traits.z - 0.032 * raiseArm);
        }
        if (part == 2.0 || footwear) {
          // Stagger the feet without moving the hems off the shoes. The
          // softer knee follows the forward lean, the other supports it.
          // A wide trouser cuff can cross the centreline. Its inner edge
          // must still move with the same ankle as the rest of the leg.
          float side = footwear ? sign(position.x) : surface.y;
          float ankle = 1.0 - smoothstep(0.15,0.81,position.y);
          transformed.x += ankle * side * (style.x * ${stance.spread} - 0.018);
          transformed.z += ankle * side * (style.y * ${stance.stagger} - 0.245);
          float knee = 1.0 - smoothstep(0.02,0.322,abs(position.y-0.48));
          float soft = max(0.0, -side * load);
          // Shift the hips over the straighter leg. Let the unloaded knee
          // flex in front of the shin, turning in or out with the stance.
          float flex = 0.163 * crouch + (0.069 + 0.071 * traits.y) * soft;
          transformed.x += knee * side * (0.052 * crouch + (0.065 * traits.x - 0.057) * soft);
          transformed.z += knee * flex;
          transformed.y -= knee * (0.025 * soft + 0.058 * flex);
          if (!footwear) {
            // A loose hem falls over the shoe, while a narrow cuff
            // pulls away at the calf. Retain the same waistband.
            float cut = (0.028 * traits.x - 0.016) * ankle;
            vCloth.w = min(1.0, 4.3 * flex);
            transformed.xz += surface.xz * vec2(cut, cut + 0.009 * knee);
            transformed.y += 0.014 * ankle * (traits.y - 0.5 + 0.29 * surface.z);
            n.y += n.z * flex * clamp((position.y - 0.48) * 20.0, -3.6, 3.6) * knee;
          }
          // Tuck the waistband under the coat when a knee comes forward.
          transformed.xz *= 1.0 - 0.19 * smoothstep(0.60,0.82,position.y);
          if (footwear) {
            float toe = side * (0.009 + ${stance.splay} * style.x);
            transformed.x += toe * surface.z;
            transformed.z -= 0.44 * toe * surface.x;
            transformed.y -= smoothstep(0.04,0.065,position.y) * 0.016 * max(0.0,surface.z);
          }
        }
        // Bettors interrupt a clap to toss their tickets. Bend the right
        // sleeve at the elbow and carry the palm and fingers together.
        if (clapping && mood.w > 0.0 && position.x > 0.0 && arm) {
          transformed += mood.w * mix(vec3(0.05,0.441,0.046) * upperArm, vec3(0.16,0.557,-0.139), forearm);
        }
        if (arm && (clapping || fist)) {
          vec2 shoulder = vec2(1.336,0.025);
          float pitch;
          float side = sign(position.x);
          if (clapping) {
            // Both palms share an oblique striking plane. One hand
            // receives the other, then follows a short way on impact.
            // Keep the wrist and its cuff together when tilting the pair.
            float reach = forearm * (1.0 - mood.w);
            float lead = (traits.z < 0.5 ? -0.28 : 0.28) + 1.44 * (traits.z - 0.5);
            float strike = pose.z - 0.5;
            float slant = lead * reach * (0.61 + 0.17 * strike);
            mat2 bank = mat2(cos(slant),sin(slant),-sin(slant),cos(slant));
            vec2 centre = vec2(0.0,1.30+0.067*pose.z);
            transformed.xy = centre + bank * (transformed.xy - centre);
            n.xy = bank * n.xy;
            float twist = (0.39 - 0.78 * style.x) * reach;
            mat2 rotatePalms = mat2(cos(twist),sin(twist),-sin(twist),cos(twist));
            vec2 plane = vec2(0.0,0.378);
            transformed.xz = plane + rotatePalms * (transformed.xz - plane);
            n.xz = rotatePalms * n.xz;
            transformed.x += reach * lead * (0.063 + 0.073 * strike);
            pitch = (0.49 - 0.74 * traits.x - 0.25 * mood.z - 0.47 * pose.w) * (1.0 - mood.w);
          } else {
            // Each fist has its own resting bend. Let the free hand
            // hang lower while the other arm braces for a shout.
            float other = side < 0.0 ? pose.z : mood.w;
            float loose = side < 0.0 ? traits.z : traits.x;
            float low = 1.0 - smoothstep(0.0,0.85,reachArm);
            vec3 wrist = vec3(side*0.225,1.347,0.327) + vec3(side*0.133,0.529,-0.142)*reachArm;
            if (part == 9.0 && surface.y < -1.0) {
              // Relax the last two knuckles before the arm comes down.
              // Keep the finger roots in the palm and the thumb across
              // them. The short thumb never reaches the upper knuckles.
              float tip = smoothstep(0.15,0.96,-surface.y-1.0);
              float ease = tip * low * (0.44+0.56*loose);
              float thumb = 1.0-smoothstep(1.391,1.409,position.y);
              transformed.y += 0.033 * ease * (1.0-thumb);
              transformed.z += 0.022 * ease;
              transformed.x -= 0.014 * ease * thumb * side;
            }
            // Rotate the hand and cuff as one about the wrist, without
            // opening a gap or twisting individual fingers at the seam.
            float angle = side * (0.035 + 0.49 * loose - 0.23 * low) * forearm;
            mat2 roll = mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
            transformed.xy = wrist.xy + roll * (transformed.xy - wrist.xy);
            n.xy = roll * n.xy;
            float inward = side * forearm * (0.38 + 1.17 * loose) * (1.0 - 0.26 * reachArm);
            vec2 axis = normalize(vec2(1.0,inward));
            mat2 curl = mat2(axis,vec2(-axis.y,axis.x));
            transformed.xz = wrist.xz + curl * (transformed.xz - wrist.xz);
            n.xz = curl * n.xz;
            float flex = forearm * low * (0.36 + 1.05 * loose + 0.21 * other - 0.11 * mood.y);
            mat2 fold = mat2(cos(flex),sin(flex),-sin(flex),cos(flex));
            vec2 elbow = vec2(1.082,0.156) + vec2(0.49,0.045) * reachArm;
            transformed.yz = elbow + fold * (transformed.yz - elbow);
            n.yz = fold * n.yz;
            // Let the elbow travel in an arc past the shoulder instead
            // of shortening the upper arm halfway up the straight chord.
            float arc = 4.0 * reachArm * (1.0 - reachArm);
            transformed.z += arc * upperArm * (0.115 - 0.027 * forearm);
            float tuck = mix(0.031 * upperArm,-0.056 - 0.085 * traits.y,forearm);
            transformed.x += side * (tuck * (1.0-reachArm) - 0.056 * reachArm * upperArm
              - (0.036 + 0.089 * loose) * arc * forearm);
            pitch = (0.034 + 0.18 * style.y + 0.06 * side) * (1.0 - reachArm);
          }
          pitch *= upperArm;
          mat2 swing = mat2(cos(pitch),sin(pitch),-sin(pitch),cos(pitch));
          transformed.yz = shoulder + swing * (transformed.yz - shoulder);
          n.yz = swing * n.yz;
        }
        if (hair) {
          float headZ = surface.y;
          if (!longHair) {
            // Follow an ellipsoid from nape to crown. The opening is
            // high at the forehead, lower at the temples and tucked
            // against the skin at the first ring to avoid a hard ledge.
            bool clipped = index >= ${portraitsPerSheet}.0 && (id == 2.0 || id == 10.0 || id == 15.0);
            float crop = clipped ? 1.0 : grey ? 0.67 + 0.33 * traits.x : traits.x;
            float wave = sin(surface.x * 8.9 + surface.z * 4.2 + style.y * 9.0);
            // The photographed fringe reaches higher than the top of
            // the forehead mesh. Reveal it over the forehead and fade
            // the hair into the temple, dipping in front of each ear.
            float front = smoothstep(0.18,0.85,surface.z);
            float ear = 1.0 - smoothstep(0.04,0.31,abs(surface.z+0.071));
            float nape = 1.0 - smoothstep(-0.86,-0.14,surface.z);
            float edge = mix(-0.19,0.36+0.13*crop,front) + 0.052 * wave;
            edge += 0.27*ear - (0.67-0.08*crop)*nape;
            edge += front * (style.y - 0.5) * surface.x * 0.52;
            float t = clamp((position.y - 1.484) / 0.234,0.0,1.0);
            float root = 1.0 - smoothstep(0.0,0.33,t);
            float taper = (0.39+0.61*nape) * root;
            float latitude = mix(edge,1.51,t);
            float radius = cos(latitude) * (1.0 - 0.059*root);
            vec2 radial = surface.xz * radius;
            float tuft = (0.006 - 0.004 * crop) * wave * (1.0-t*t);
            transformed.x = (0.107 + tuft - 0.008*crop - 0.025*taper) * radial.x + (style.y-0.5)*0.021*t;
            transformed.y = 1.587 + (0.119 - 0.011*crop + tuft) * sin(latitude);
            transformed.y += (0.004 + 0.009*(style.y-0.5)*surface.x)*sin(t*3.14159);
            transformed.z = headZ - 0.009 + (0.128 + tuft) * radial.y - min(0.0,radial.y)*0.009*(1.0-t);
            transformed.z += 0.017*nape*root - 0.014*front*root;
            n = normalize(vec3(radial.x, sin(latitude), radial.y));
            vColor.rgb = tint;
            // Lay the same tapered locks against the cropped scalp.
            // Limit the radius of the tips so they cannot hang free in
            // profile, or turn the fringe into a projecting brim.
            if (lock) {
              vec3 centre = vec3(0.0,1.587,headZ-0.009);
              vec3 radii = vec3(0.106-0.008*crop,0.119-0.011*crop,0.125);
              vec3 offset = (position-centre)/radii;
              offset.y = offset.y*0.72+0.17;
              n = normalize(offset);
              float atEar = 1.0 - smoothstep(0.07,0.37,abs(n.z+0.03));
              float atBrow = smoothstep(0.55,0.9,n.z);
              float atTemple = 1.0 - smoothstep(-0.14,0.27,n.y);
              float lengthScale = 1.0 - atTemple*(0.16+0.24*atEar) - 0.093*atBrow;
              float reach = min(length(offset),lengthScale+0.018*wave);
              transformed = centre + radii*n*reach;
              if (clipped || cap || grey) transformed = centre;
            }
            vCloth.w = 1.0;
          } else {
            vCloth.w = 0.0;
            float ends = 1.0 - smoothstep(1.47,1.63,position.y);
            float wave = sin(style.y * 14.0 + position.z * 51.0 + 19.0 * position.x);
            float drop = 0.031 + 0.114 * traits.x + 0.017 * wave;
            if (id == 8.0 || id == 1.0 || id == 11.0) drop *= 0.38;
            if (id == 14.0 || id == 4.0) drop *= 1.18;
            float front = smoothstep(0.046,0.103,position.z-headZ);
            float parting = front * (1.0-smoothstep(1.62,1.7,position.y));
            float crown = smoothstep(1.64,1.71,position.y);
            float lift = 0.016 + 0.015 * traits.x - 0.16 * abs(position.x);
            transformed.y += parting * lift - drop * ends - 0.006 * crown;
            transformed.y += 0.014 * (traits.x - 0.5) + position.x * (0.20 * style.y - 0.1);
            transformed.x *= 1.005 + ends * 0.043 + 0.039 * style.y;
            transformed.x += (style.y - 0.5) * crown * 0.029;
            transformed.z += 0.018 * ends - parting * 0.014;
            if (lock) {
              // Keep the parting open at the temples. Separate the
              // tapered tips towards the shoulders, behind the ear.
              float sweep = smoothstep(0.0,0.061,position.z-headZ+0.02);
              float curl = smoothstep(1.64,1.68,position.y);
              transformed.x += ends * 0.007 * sin(58.0 * position.y + style.x * 15.0);
              transformed.x += 0.003 * wave - sign(position.x) * 0.009 * sweep * (1.0-curl);
              transformed.z += ends * (0.003 + 0.015 * wave) - 0.037*sweep*(1.0-curl);
              float temple = 1.0-smoothstep(1.561,1.646,position.y);
              transformed.x *= 1.0 - 0.10*temple*sweep;
              transformed.y += 0.019*ends;
              transformed.x *= 1.0 - 0.11 * crown;
              transformed.y -= 0.007 * crown;
            }
            // Keep loose hair out of the eyes and off the glasses.
            float brow = front * (1.0 - smoothstep(0.057,0.083,abs(transformed.x)));
            transformed.y += brow * max(0.0,1.64 + 0.008 * traits.z - transformed.y);
          }
          vFace.xyz = vec3(transformed.x / 0.098, (1.595 - transformed.y) / 0.101,
            (transformed.z - headZ) / 0.11);
          if (cap) {
            float crown = smoothstep(1.603,1.662,transformed.y);
            transformed.x *= 1.0 - 0.17 * crown;
            transformed.z = mix(transformed.z,headZ,0.17*crown);
            transformed.y -= 0.023 * crown;
          }
        }
        if (part == 0.0 && position.y > 1.51) {
          // Match the ears to the skin of the same portrait. Keep the
          // helix beneath longer hair instead of poking through a lock.
          transformed.x *= longHair ? 0.85 : 1.0 - 0.045 * smoothstep(1.572,1.601,position.y);
          vColor.rgb *= 0.54 + 0.34 * abs(surface.x) + 0.12 * smoothstep(1.55,1.59, position.y);
        }
        if (face) {
          // The jaw opens about the ears. Keep the cheekbone at eye level.
          float jaw = (1.0 - smoothstep(1.49, 1.558, position.y)) * mood.y;
          float hinge = smoothstep(-0.83,0.84,surface.z);
          transformed.y -= 0.019 * jaw * hinge;
          transformed.z -= 0.006 * jaw;
          float cheek = smoothstep(0.29,0.7,abs(surface.x)) * hinge * (1.0 - smoothstep(0.01,0.05,abs(position.y-1.563)));
          transformed.y += 0.005 * cheek * mood.z;
          transformed.z += 0.003 * cheek * mood.z;
          float jawWidth = 1.0 - smoothstep(1.505,1.571,position.y);
          transformed.x *= 0.96 + 0.09 * style.x + jawWidth * (traits.z - 0.5) * 0.29;
        }
        // A long lens has a large vertical span. Twist every vertex of a
        // held object with its grip, irrespective of its unraised height.
        bool held = arm || lift.y != 0.0;
        if (held && !fist && panRatio < 0.40) {
          // A reader relaxes one arm as the field comes level. Roll both
          // hands about the fold so the fingertips stay on the page.
          float roll = forearm * ((0.23 + pose.z * 0.33) * (traits.x - 0.5) + 0.038 * pose.x);
          vec2 centre = vec2(0.0,1.239-0.145*pose.z);
          mat2 bank = mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
          transformed.xy = centre + bank * (transformed.xy - centre);
          n.xy = bank * n.xy;
        }
        if (camera && held) {
          if (part == 9.0) vCloth.w = -1.0;
          float reach = smoothstep(0.016,0.29,lift.y);
          // Lift the finder to the right eye. A slight roll follows
          // the shoulder as the photographer pans with the field.
          float raise = reach * pose.z;
          float roll = raise * (0.078 * pose.x + 0.083 * (traits.y - 0.5));
          vec2 pivot = vec2(0.0,1.177+0.371*pose.z);
          mat2 bank = mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
          transformed.xy = pivot + bank * (transformed.xy-pivot);
          n.xy = bank * n.xy;
          transformed.x -= 0.029 * raise;
          transformed.y += raise * (-0.011 + 0.010 * traits.y);
          transformed.z -= raise * 0.016;
        }
        float pelvis = smoothstep(0.15,0.81,position.y);
        float upper = held ? 1.0 : smoothstep(0.79, 1.28, position.y);
        if (head || neck) {
          // Coat width varies more than skull width. Limit the inherited
          // stretch, keeping the ears, hairline and cap on the same head.
          float build = length(instanceMatrix[0].xyz) / length(instanceMatrix[1].xyz);
          transformed.x *= 0.968 / mix(1.0, build, 0.76);
        }
        if (neck) {
          float girth = (longHair ? 0.91 : 0.99) + 0.09 * (traits.x - 0.5);
          transformed.x *= girth;
          transformed.z += 0.031 * (girth - 1.0) * surface.z;
          // The shadow sits on the neck, rising towards each ear.
          // Drop its forward edge when the wearer lowers the chin.
          vCloth.z = 1.452 + 0.035 * (1.0-surface.z) - surface.z * (0.018 * mood.y + 0.076 * pose.y);
        }
        if (head) {
          // Keep the eye on the camera finder. Leave room for the chin
          // to tilt over the scarf on readers and phone users.
          float rest = camera ? 1.457 : 1.462;
          transformed.y = rest + (transformed.y - 1.49) * (1.006 + 0.086 * traits.y);
        }
        float follow = head ? 1.0 : 0.0;
        if (neck) follow = smoothstep(1.405, 1.493, position.y);
        if (hair) follow *= smoothstep(1.31, 1.53, transformed.y);
        if ((clapping || fist) && follow > 0.0) {
          // Counterbalance the active arm. Roll the hair, face and
          // ears together about the neck without tipping the collar.
          float balanceHead = fist ? 0.106 * (pose.z - mood.w) : 0.14 * (traits.z - 0.5) * mood.z;
          float angle = follow * (balanceHead + 0.048 * pose.x + 0.107 * (traits.y - 0.5));
          mat2 bank = mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
          transformed.xy = vec2(0.0,1.465) + bank * (transformed.xy - vec2(0.0,1.465));
          n.xy = bank * n.xy;
        }
        float turn = pose.x * mix(0.13 * pelvis + (panRatio - 0.13) * upper, 1.0, follow);
        float tilt = pose.y * follow;
        mat2 nod = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt));
        mat2 pan = mat2(cos(turn), -sin(turn), sin(turn), cos(turn));
        vec2 pivot = vec2(1.495, lift.x + 0.021);
        transformed.yz = nod * (transformed.yz - pivot) + pivot;
        n.yz = nod * n.yz;
        // Hinge at the waist. Carry the head, arms and equipment together
        // with the shoulder centre so a raised lens stays level at the eye.
        vec2 shoulder = vec2(1.336,0.055);
        vec2 waist = vec2(0.844,0.0);
        mat2 bend = mat2(cos(pose.w),sin(pose.w),-sin(pose.w),cos(pose.w));
        vec2 carry = waist + bend * (shoulder - waist) - shoulder;
        bool bag = part == 0.0 && position.z < 0.0 && position.y < 1.39 && !footwear;
        if (part == 1.0 || part == 5.0 || bag) {
          // Ease the spine back to level at the shoulder seams. The
          // backpack stays against the middle of the wearer's back.
          float straighten = smoothstep(1.22,1.38,position.y);
          transformed.yz = mix(waist + bend * (transformed.yz - waist), transformed.yz + carry, straighten);
          n.yz = mix(bend * n.yz, n.yz, straighten);
        } else if (part != 2.0 && !footwear) {
          transformed.yz += carry;
          // The low-detail terrace mesh has a continuous skirt of hair.
          // Its tips drape down the back even as the head leans forward.
          if (hair) {
            float ends = 1.0 - smoothstep(1.20,1.47,transformed.y);
            transformed.z = mix(transformed.z, min(-0.074+carry.y,transformed.z), ends);
          }
        }
        transformed.xz = pan * (transformed.xz - vec2(0.0, 0.055)) + vec2(0.0, 0.055);
        if (follow > 0.0) {
          // A leaning viewer carries the neck forward with the shoulders.
          // Turn the skull about that displaced joint. Turning the whole
          // displacement with the head pulled the jaw away from the collar.
          float shoulders = pose.x * panRatio;
          vec2 spine = vec2(sin(shoulders),cos(shoulders));
          transformed.xz += (spine - pan[1]) * (carry.y + lift.x - shoulder.y);
        }
        float hip = (0.076 + 0.075 * style.x) * load;
        float sway = 0.058 * pose.x - 0.084 * load + (traits.y - 0.5) * 0.112;
        transformed.x += pelvis * hip + upper * sway;
        float hands = fist ? max(pose.z,mood.w) : clapping ? mood.w : 0.0;
        float rise = mood.z * (0.031 + 0.041 * mood.y) + 0.053 * hands;
        transformed.y += pelvis * (rise - 0.166 * crouch - 0.025 * abs(load));
        if (fist && arm) {
          // On the apron a forward lean can carry the lowered hand
          // through the top rail. Draw the whole forearm back as the
          // palm descends, keeping every finger in the cuff's frame.
          float rail = ${STANDS.front + 6.35} - instanceMatrix[3].z;
          float close = smoothstep(0.0,0.39,rail) * (1.0-smoothstep(0.58,0.95,rail));
          float retract = close * (1.0-smoothstep(0.0,0.49,reachArm));
          transformed.z -= retract * (0.068 + 0.24 * crouch) * forearm;
        }
        n.xz = pan * n.xz;
        mat3 body = mat3(instanceMatrix);
        // The crowd instances do not scale equally across and up. Normals
        // transform with the inverse transpose of the non-uniform scale.
        n = normalize(body * (n / vec3(dot(body[0],body[0]),dot(body[1],body[1]),dot(body[2],body[2]))));
        float clear = 1.0 - uCloudCover;
        float height = transformed.y / 1.68;
        float sun = max(dot(n, uSunDir), 0.0) * (0.18 + 1.08 * clear) * openSun(height);
        float ambient = (0.60 - clear*0.10 + 0.37 * n.y) * openSky(n.xz,height);
        // Under the canopy the open strip of sky above the track lights
        // the outward cheek and shoulder as the body turns with the field.
        if (body[2].z > 0.0) ambient *= 0.81 + dot(n.xz, vec2(-0.16,0.38));
        float rim = (0.08 + 0.09 * clear) * smoothstep(1.35,1.68,position.y) * openSun(height);
        vLight = (vec3(0.89,0.94,1.03) * ambient + vec3(1.22,1.08,0.92) * (sun + rim))
          * (0.54 + 0.55 * smoothstep(0.09,1.24,position.y));
        if (part == 1.0) {
          // The two arms on a cheering spectator can rise separately.
          float raised = fist ? mix(mood.w, pose.z, smoothstep(-0.05,0.05,position.x)) : pose.z;
          vLight *= mix(surface.x, surface.y, clamp(raised,0.0,1.0));
        } else if (part == 7.0) {
          // The palm screens the cuff from the open sky. Roll into
          // shadow beneath the bent forearm, keeping its upper edge lit
          // even in front of a jacket cut from the same fabric.
          vLight *= 1.0 - 0.34 * forearm * smoothstep(0.14,0.84,-n.y)
            - 0.31 * forearm * (1.0-smoothstep(0.53,0.94,color.r));
        }
        if (part == 2.0 || footwear) {
          // Light from the pale apron reaches the exposed calf and the
          // instep, but not the part beneath the heel or between the legs.
          float bounce = 1.0 - smoothstep(0.24,0.84,position.y);
          vLight += vec3(0.12,0.116,0.105) * bounce * smoothstep(0.006,0.081,position.y);
        }
        // The light reaching an upturned collar is blocked by the jaw,
        // even when the face has turned away from the shoulders.
        if (jacket || part == 5.0 || part == 14.0 || part == 12.0) {
          vec2 gap = transformed.xz - vec2(hip + sway,0.055)
            - pan * vec2(0.0,0.048 + carry.y);
          float below = smoothstep(1.16, 1.46, position.y);
          float shadow = 1.0 - smoothstep(0.037,0.231,length(gap));
          vLight *= 1.0 - (part == 12.0 ? 0.20 : 0.56) * shadow * below;
        }
      `
        );
    shader.fragmentShader =
      NOISE3D_GLSL +
      varying +
      /* glsl */ `
      uniform sampler2D uPeople;
      uniform sampler2D uGuide;
      uniform sampler2D uPortraits;
      uniform sampler2D uSupporterFaces;
      float portraitTile() {
        return mod(floor(vPortrait.w + 0.5), ${portraitsPerSheet}.0);
      }
      vec4 samplePortrait(vec2 uv) {
        vec2 px = vPortrait.xy + uv * vec2(vPortrait.z, vLandmarks.y);
        // The upper edge of the hair is the top of the tile. Clamp
        // there so the next portrait never bleeds onto the crown.
        float tile = portraitTile();
        vec2 corner = vec2(mod(tile, 4.0), floor(tile * 0.25)) * 313.5;
        px = clamp(px, corner + 5.0, corner + 307.0);
        vec2 st = vec2(px.x/1254.0, 1.0-px.y/1254.0);
        return vPortrait.w < ${portraitsPerSheet - 0.5} ? texture2D(uPortraits, st) : texture2D(uSupporterFaces, st);
      }
    ` +
      shader.fragmentShader.replace("#include <color_pars_fragment>", "").replace(
        "#include <color_fragment>",
        /* glsl */ `
        #include <color_fragment>
        float part = floor(vFace.w + 0.5);
        if (part == 3.0) {
          // Eye, cheek and lip coordinates are local to each portrait. Move
          // the lip corners first, then part the lips and reveal the teeth.
          vec2 p = vFace.xy;
          p.x *= 1.06 - 0.36 * smoothstep(0.41, 1.0, p.y);
          float id = portraitTile();
          bool smiling = id == 7.0 || id == 10.0 || id == 11.0 || id == 14.0;
          float lip = vLandmarks.x;
          float mouth = 1.0 - smoothstep(0.25, 0.47, abs(p.x));
          float corner = vMood.z * abs(p.x) * (0.115 + 0.08 * p.x);
          float opening = mouth * vMood.y;
          float line = p.y - lip + corner - 0.041 * opening;
          if (smiling) {
            // Compress the photographed mouth between shouts. Stretch
            // only the soft tissue between the lips, nose and chin.
            float radius = mix(0.078,0.177,vMood.y);
            float extent = abs(line);
            float stretch = min(extent / radius, max(0.0,(0.31 - extent) / (0.31 - radius)));
            float shift = (0.176 - radius) * sign(line) * stretch;
            p.y += mouth * (shift + (corner - 0.041 * opening) * (1.0-smoothstep(0.1,0.3,extent)));
          } else {
            p.y += (corner - 0.067 * opening * smoothstep(-0.02, 0.12, line))
              * (1.0 - smoothstep(0.11, 0.32, abs(line))) * mouth;
          }
          float iris = abs(p.x) - 47.5 / vPortrait.z;
          float eyelid = 1.0 - smoothstep(0.053, 0.119, abs(p.y));
          float eye = 1.0 - smoothstep(0.136, 0.246, abs(iris));
          // The gaze follows the pan, but leave the corners of the
          // eyes and eyebrows stationary.
          p.x -= 0.021 * vMood.w * eye * eyelid;
          p.y -= 0.037 * vLandmarks.z * eye * eyelid;
          // Raised cheeks narrow the lower lid. Between calls the brow
          // settles independently from the blink.
          p.y += eye * (0.032 * vMood.z * smoothstep(-0.03,0.08,p.y) * eyelid
            + 0.043 * vMood.y * (1.0 - smoothstep(0.02,0.15,abs(p.y + 0.20))));
          // Taper the sides towards the temple and sample the cheek
          // around the jaw. This avoids a hard skin-colour seam as a fan
          // turns from the home straight to the post.
          float cheek = 1.0 - smoothstep(0.21, 0.69, vFace.z);
          // In a shouting portrait the lower lip can extend past 0.90.
          // Let the UV reach the chin rather than smearing lip colour down it.
          vec2 uv = vec2(p.x * (1.0 + 0.066 * cheek), min(p.y,1.017));
          // Sample the cheek before the ear or background edge of the
          // portrait. The actual ears are separate meshes on the skull.
          uv.x *= 1.0 - 0.16 * smoothstep(0.62,1.0,abs(p.x)) * smoothstep(-0.22,0.18,p.y);
          uv.y -= 0.19 * smoothstep(0.21,0.54,-p.y);
          uv.y = mix(uv.y, 0.22, 0.31 * cheek);
          vec4 photo = samplePortrait(uv);
          // Sweep the lid over the iris instead of fading the pupil
          // through a flat patch of skin. The lash follows a curved rim.
          float lid = mix(-0.094,0.034,vMood.x) + (0.85 - 1.51 * vMood.x) * iris * iris;
          float closed = p.y - lid;
          float pixel = clamp(fwidth(closed),0.006,0.18);
          float cover = 1.0 - smoothstep(-pixel,0.019 + pixel,closed);
          float blink = smoothstep(0.0,0.26,vMood.x) * max(cover,smoothstep(0.74,1.0,vMood.x));
          float lash = (1.0 - smoothstep(0.009,0.027 + pixel,abs(closed))) * min(1.0,0.063/pixel);
          // As the jaw narrows, move the sample away from the nose
          // towards the cheek so nostrils never streak down the chin.
          float chin = smoothstep(0.88,1.04,p.y);
          vec2 tissue = vec2(abs(uv.x) * 0.92,0.208 + clamp(uv.y,-0.15,0.34) * 0.36);
          vec3 skin = samplePortrait(mix(tissue,vec2(0.56,0.42)+0.081*uv,smoothstep(0.31,0.68,p.y))).rgb;
          // A shaded upper eyelid is darker than the sunlit cheek. Keep
          // the lash line visible when the eye is only a few pixels wide.
          vec3 lidSkin = min(skin * vec3(0.71,0.62,0.61),photo.rgb + vec3(0.11,0.073,0.054));
          photo.rgb = mix(photo.rgb, lidSkin * (1.0 - 0.89 * lash), blink * eye * eyelid);
          photo.rgb = mix(photo.rgb, skin, 0.79 * chin);
          photo.rgb *= 1.0 - 0.27 * cheek - 0.16 * chin;
          float gap = opening * (0.078 + 0.046 * vTraits.x) * (1.0 - smoothstep(0.02,0.36,abs(p.x)));
          float inside = (1.0 - smoothstep(gap, gap+0.014, abs(line))) * smoothstep(0.001, 0.024, gap);
          vec3 lips = mix(vec3(0.039,0.012,0.014), vec3(0.35,0.28,0.24), smoothstep(0.028,0.057,-line));
          photo.rgb = mix(photo.rgb, lips, inside * (smiling ? 0.0 : 0.75));
          // Shadows from the fringe and visor follow the brow. Keep the
          // portrait's catchlights behind a thin rim and reflections.
          float visor = (1.0 - smoothstep(-0.24,0.12,p.y)) * vTraits.w;
          float roots = 1.0 - smoothstep(-0.71,-0.20,p.y - 0.21 * abs(p.x));
          photo.rgb *= mix(vec3(0.86,0.75,0.7),vec3(1.10,1.13,1.17),vTraits.y)
            * (1.0 - 0.32 * visor - 0.54 * roots);
          vec2 lens = vec2(abs(p.x)-0.419, p.y-0.019);
          float rounded = vTraits.x < 0.5 ? 0.076 : 0.163;
          vec2 cornerUV = abs(lens) - vec2(0.321, 0.179) + rounded;
          float frame = length(max(cornerUV, vec2(0.0))) + min(0.0, max(cornerUV.x, cornerUV.y)) - rounded;
          float aa = clamp(fwidth(frame), 0.008, 0.17);
          float glasses = step(0.83,vTraits.z) * smoothstep(0.18,0.56,vFace.z);
          float glass = (1.0-smoothstep(-aa, aa, frame)) * glasses;
          float reflected = 1.0-smoothstep(-0.15,0.16,lens.y+0.18*p.x);
          photo.rgb = mix(photo.rgb, photo.rgb * 0.84 + vec3(0.039,0.060,0.078) * reflected, glass);
          float bridge = max(abs(lens.y+0.067), max(0.0, abs(p.x)-0.12));
          float rim = min(abs(frame),bridge);
          float stroke = 0.010 + 0.009 * vTraits.y;
          float ink = (1.0 - smoothstep(max(0.0,stroke-aa),stroke+aa,rim)) * min(1.0,stroke/aa);
          photo.rgb = mix(photo.rgb,vec3(0.018,0.014,0.017),ink * glasses);
          float mask = smoothstep(-0.09,0.53,vFace.z) * (1.0 - smoothstep(0.84,1.14,p.y));
          vec3 temple = mix(diffuseColor.rgb,skin,0.74);
          float behind = 1.0 - smoothstep(-0.55,-0.01,vFace.z);
          float rootsSide = smoothstep(1.555,1.618,vCloth.y+0.031*behind);
          float silver = float(id == 0.0 || id == 5.0 || id == 12.0);
          temple = mix(temple,mix(vec3(0.028,0.018,0.015),vec3(0.244,0.221,0.203),silver),rootsSide);
          diffuseColor.rgb = mix(temple, photo.rgb * 1.04, photo.a * mask);
          // Carry the shadow of the ear and sideburn down to the jaw.
          float angle = 1.0 - smoothstep(-0.11,0.65,vFace.z);
          float jaw = smoothstep(0.66,1.03,vFace.y + 0.26 * angle);
          diffuseColor.rgb *= 1.0 - 0.12 * angle - 0.16 * jaw;
        } else if (part == 4.0 || part == 13.0) {
          // Sweep out from an uneven parting at the crown. Use the
          // same coordinates on the fringe, side locks and nape.
          float parting = (vTraits.x - 0.5) * 0.53;
          float side = smoothstep(-0.15,0.15,vFace.x-parting)*2.0-1.0;
          float bend = smoothstep(-1.14,-0.31,vFace.y);
          float sweep = vFace.x - 0.31 * side * bend;
          float wave = sin(5.0 * vFace.y + 2.8*vFace.z + 7.7*vTraits.z);
          vec2 coif = vec2(sweep, vFace.z) + vec2(0.028,0.039)*wave;
          vec3 strand = vec3(coif * 2.31, vFace.y * 0.12) + vTraits.xyz;
          vec2 fibres = noise3(strand).rg;
          float shine = (0.43 + 0.77*fibres.x + 0.67*fibres.y)
            * (0.79 + 0.34 * smoothstep(-0.37,0.77,-vFace.y));
          // Pick up the natural variation around the real hairline.
          // Reject any forehead pixels rather than tinting the fringe.
          float front = smoothstep(0.26,0.86,vFace.z);
          float sheetTop = (floor(portraitTile() * 0.25) * 313.5 + 7.0 - vPortrait.y) / vLandmarks.y;
          float crown = smoothstep(0.55,1.18,-vFace.y);
          // Keep sampling along the individual strands, even above
          // the cropped top of a portrait. A clamped row looks striped.
          vec2 hair = vec2(mix(sweep,1.12*vFace.x,front)+0.041*wave,
            sheetTop + 0.072*crown + 0.023*(1.0+wave));
          hair.x = clamp(hair.x,-0.91,0.91);
          vec3 strands = samplePortrait(hair).rgb;
          float roots = 1.0 - smoothstep(0.052,0.15,strands.r - strands.b);
          diffuseColor.rgb = mix(diffuseColor.rgb,strands,(0.29+0.38*front) * roots) * shine;
          // Project the same texture on both sides of the hairline:
          // the exposed wisps now come from the wearer's own forehead.
          if (vFace.z > 0.22 && vFace.y > -0.87) {
            float closeCut = step(0.5, vCloth.w);
            float root = -vFace.y + 0.053 * (fibres.g - 0.5) + 0.026 * wave;
            float y = -root - 0.15 * smoothstep(0.21,0.54,root);
            vec2 brow = vec2(clamp(1.13*vFace.x,-1.0,1.0),max(sheetTop,min(-0.28,y)));
            vec3 hairline = samplePortrait(brow).rgb;
            float fade = smoothstep(0.22,0.72,vFace.z) * (1.0 - smoothstep(0.53,0.81,root));
            // Use the same complexion and root shadow on the two meshes.
            // Fade the longer fringe towards the parting, clear of the ears.
            fade *= mix(1.0 - smoothstep(0.13,0.69,abs(vFace.x-parting)),1.0,closeCut);
            float shadow = 1.0 - smoothstep(0.20,0.71,root + 0.21*abs(vFace.x)) * 0.54;
            vec3 tone = mix(vec3(0.86,0.75,0.7),vec3(1.10,1.13,1.17),vTraits.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, hairline * tone * shadow * 1.04,fade);
          }
          float glint = smoothstep(0.49,0.84,fibres.g);
          float band = 1.0 - smoothstep(0.06,0.50,abs(vFace.y+0.62+wave*0.17));
          float partLine = 1.0 - smoothstep(0.01,0.15,abs(vFace.x-parting+wave*0.093));
          diffuseColor.rgb *= 1.0 - 0.21*partLine*crown;
          diffuseColor.rgb += vec3(0.034,0.039,0.047) * (glint+0.34*fibres.x) * (0.15+0.69*band);
        } else if (part == 5.0 || part == 6.0 || part == 14.0) {
          vec2 knit = noise3(vCloth.xyz * vec3(3.1,16.2,3.9)).rg;
          if (part == 5.0) {
            float wale = vCloth.x * 85.0 + 1.5 * sin(vCloth.y * 22.0) + 5.0 * knit.r;
            float rib = 1.0 - smoothstep(0.0,0.20,abs(fract(wale)-0.5));
            diffuseColor.rgb *= 1.0 - 0.24 * rib * (1.0 - smoothstep(0.28,0.82,fwidth(wale)));
            vec2 check = vec2(vCloth.x+vCloth.z*0.41,vCloth.y-vCloth.x*0.32)*21.0;
            vec2 stripe = (1.0-smoothstep(vec2(0.03),vec2(0.15),abs(fract(check)-0.5)))
              * (1.0-smoothstep(vec2(0.1),vec2(0.6),fwidth(check)));
            diffuseColor.rgb *= 1.0 - 0.31 * (stripe.x+stripe.y) * step(0.44,vTraits.x);
          } else if (part == 6.0) {
            // Brushed cotton, with a double row of stitching around the
            // bill. Let the seams disappear in distant stand shots.
            bool bill = vFace.y < -2.5;
            float c = vFace.z / max(0.001,length(vFace.xz));
            float panel = abs(c*(4.0*c*c-3.0));
            float seam = bill ? abs(vFace.z-0.81) : min(panel,abs(vCloth.y-1.641)*42.0);
            float width = clamp(fwidth(seam),0.015,0.62);
            float fold = 1.0 - smoothstep(0.0,0.045 + width,seam);
            float stitch = 1.0 - smoothstep(0.0,0.026 + width,abs(seam-0.096));
            float yarn = bill ? vCloth.x : vCloth.y;
            float thread = 0.7 + 0.3*cos(1478.0*yarn);
            diffuseColor.rgb *= 1.0 + (0.46*thread*stitch - 0.48*fold)*min(1.0,0.061/width);
            diffuseColor.rgb *= bill ? 0.67 - 0.37*vFace.x : 1.0;
          }
          diffuseColor.rgb *= 0.43 + 0.76 * knit.r + 0.31 * knit.g;
          diffuseColor.rgb *= 1.0 - 0.32 * smoothstep(1.42,1.49,vCloth.y) * (1.0 - smoothstep(1.5,1.58,vCloth.y));
        } else if (part == 1.0 || part == 7.0) {
          bool sleeve = part == 7.0;
          vec2 folds = noise3(vCloth.xyz * vec3(1.93,3.77,1.5) + vTraits.xyz).rg;
          vec2 cloth = vec2(clamp(vCloth.x / 0.44, -0.47, 0.47), clamp((1.4-vCloth.y)/0.61, 0.0, 1.0));
          if (sleeve) cloth = vec2(vFace.y * 0.45,vFace.x);
          cloth += (folds - 0.5) * 0.023;
          vec2 pixel = vOutfit.xy + cloth * vOutfit.zw;
          vec2 clothUV = vec2(pixel.x/1024.0,1.0-pixel.y/2048.0);
          vec3 luma = vec3(0.27,0.64,0.09);
          float weave = dot(texture2D(uPeople, clothUV).rgb,luma);
          float broad = dot(textureLod(uPeople, clothUV, 3.75).rgb,luma);
          float detail = clamp((weave-broad)/(broad+0.021),-0.49,0.6);
          float across = sleeve ? vFace.y * 0.067 : abs(vCloth.x);
          float along = sleeve ? 1.364 - 0.58 * vFace.x : vCloth.y;
          float puff = smoothstep(0.36,0.75,vTraits.x);
          float elbow = sleeve ? 1.0-smoothstep(0.0,0.21,abs(vFace.x-0.53)) : 0.0;
          // Offset the compressed line and the highlight on either side
          // of each filled panel. Filter before repeating at long range.
          float channel = along * (7.2 + 3.7*vTraits.z) + across * (0.19 + 1.33*vTraits.y)
            + 0.11 * (folds.x - 0.5) + elbow * (0.28*vFace.z - 0.16);
          float clear = 1.0 - smoothstep(0.10,0.49,fwidth(channel));
          float seam = fract(channel)-0.5;
          float valley = 1.0 - smoothstep(0.014,0.116,abs(seam));
          float roll = 1.0 - smoothstep(0.017,0.237,abs(seam + 0.14));
          float panel = 0.21 * roll - 0.51 * valley - 0.17 * sin(seam * 6.283);
          // Longer diagonal folds stretch from the armpit; denser ones
          // gather at the elbow and below the rib cage.
          float strain = sleeve ? 0.22 + 0.73 * elbow + 0.24 * vFace.z
            : 0.38 + 0.47 * smoothstep(0.08,0.21,across);
          float fold = along * (12.3 + 3.6*vTraits.y) + across * (sleeve ? 3.9 : 6.1)
            + 0.50 * sin(along * 14.3 + 3.5*vTraits.z) + 0.41 * folds.x;
          float crest = fract(fold)-0.5;
          float wrinkle = 0.18 * (1.0-smoothstep(0.0,0.23,abs(crest+0.15)))
            - 0.35 * (1.0-smoothstep(0.0,0.14,abs(crest)));
          float visible = 1.0-smoothstep(0.12,0.58,fwidth(fold));
          diffuseColor.rgb *= (0.72 + 0.14 * detail + 0.13 * min(1.0, weave * vCloth.w));
          diffuseColor.rgb *= (0.83 + 0.34 * folds.y) * (1.0 + puff * clear * panel)
            * (1.0 + visible * strain * wrinkle);
          if (sleeve) {
            float piping = 1.0 - smoothstep(0.005,0.014,abs(across-0.041));
            diffuseColor.rgb *= 1.0 - 0.18 * piping * clear - 0.21 * elbow * (0.5-0.5*vFace.y);
          }
          if (part == 1.0) {
            // The open edges follow the local fabric, exposing a separate
            // knit layer. A soft contact shadow sits under each lapel.
            float width = (0.031 + 0.055 * vTraits.y) * smoothstep(0.73,1.35,vCloth.y);
            float centre = vCloth.x + 0.005 * (folds.x - 0.5) + 0.003 * sin(22.0*vCloth.y+vTraits.z*6.28);
            float edge = abs(centre) - width;
            float front = smoothstep(0.044,0.123,vCloth.z);
            float open = front * (1.0 - smoothstep(0.26,0.34,vTraits.x));
            float lining = smoothstep(1.21,1.38,vCloth.y) * (1.0-smoothstep(0.045,0.16,abs(centre)));
            diffuseColor.rgb *= 1.0 - 0.69 * lining;
            float zip = abs(centre) - open * width;
            float tape = 1.0 - smoothstep(0.009,0.014,abs(zip));
            float coil = 1.0 - smoothstep(0.002,0.006,abs(zip));
            float teeth = 0.65 + 0.27 * cos(790.0*vCloth.y) * (1.0-smoothstep(0.001,0.005,fwidth(vCloth.y)));
            diffuseColor.rgb *= 1.0 - front * (0.35*tape + 0.42*coil);
            diffuseColor.rgb += vec3(0.09,0.102,0.11) * coil * teeth * front;
            vec2 tab = vec2(centre,vCloth.y-1.248-0.059*vTraits.y);
            float slider = 1.0 - smoothstep(0.007,0.011,max(abs(tab.x),abs(tab.y)*0.47));
            diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.126,0.139,0.155)
              * (0.33+1.91*smoothstep(-0.008,0.008,tab.x)),slider * (front-open));
            vec3 knit = mix(vec3(0.038,0.043,0.057),vec3(0.81,0.75,0.63),smoothstep(0.24,0.78,vTraits.z));
            knit *= 1.0 - 0.68 * smoothstep(1.25,1.37,vCloth.y);
            knit *= (0.49 + 0.68 * folds.y) * (0.49 + 0.51 * smoothstep(-0.021,0.0,-edge));
            diffuseColor.rgb = mix(diffuseColor.rgb, knit, open * (1.0 - smoothstep(-0.003,0.003,edge)));
            diffuseColor.rgb *= 1.0 - 0.61 * open * (1.0-smoothstep(0.0,0.008,abs(edge)));
            vec2 pocket = vec2(abs(vCloth.x)-0.121,vCloth.y-1.012);
            float welt = pocket.x - pocket.y*0.54 + 0.015*(folds.x-0.5);
            float cut = (1.0-smoothstep(0.053,0.071,abs(pocket.y))) * smoothstep(0.03,0.09,vCloth.z);
            float piping = smoothstep(0.003,0.013,abs(welt));
            diffuseColor.rgb *= 1.0 - 0.64 * cut * (1.0-piping);
            diffuseColor.rgb *= 1.0 + 0.31 * cut * (1.0-smoothstep(0.0,0.011,abs(welt+0.012)));
            float strap = abs(vCloth.x - (vCloth.y-1.176) * (0.61+0.16*vTraits.y) + 0.009 * (folds.y-0.5));
            float leather = step(0.81,vTraits.z) * step(0.0,vCloth.z);
            diffuseColor.rgb *= 1.0 - 0.43 * leather * (1.0-smoothstep(0.014,0.041,strap));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.056,0.042,0.035) * (0.64+folds.y),
              leather * (1.0-smoothstep(0.014,0.022,strap)));
          }
          float underArm = smoothstep(0.11,0.21,abs(vCloth.x)) * (1.0 - smoothstep(0.44,0.75,abs(vCloth.y-1.09)));
          diffuseColor.rgb *= 1.0 - 0.16 * underArm;
        } else if (part == 12.0) {
          // Continue the cheek colour onto the neck. A soft diagonal
          // ridge runs from behind each ear to the top of the sternum.
          float height = smoothstep(1.394,1.506,vCloth.y);
          float side = vFace.z - 0.67 + 0.79 * height;
          float muscle = 1.0 - smoothstep(0.05,0.30,abs(side));
          float shadow = 1.0 - smoothstep(0.03,0.36,abs(side-0.25));
          float throat = smoothstep(0.59,1.0,vFace.z);
          float jaw = smoothstep(-0.047,0.014,vCloth.y - vCloth.z);
          float collar = 1.0 - smoothstep(1.392,1.444,vCloth.y);
          vec3 complexion = samplePortrait(vec2(0.58+0.085*vFace.x,0.42-0.11*height+0.05*vFace.z)).rgb;
          vec3 tone = mix(vec3(0.84,0.72,0.68),vec3(1.12,1.15,1.19),vTraits.y);
          diffuseColor.rgb = mix(diffuseColor.rgb,complexion * tone,0.74)
            * (0.93 + 0.13*muscle - 0.11*shadow + 0.06*throat) * (1.0 - 0.57*jaw - 0.32*collar);
        } else if (part == 9.0) {
          float skin = 0.92 + 0.16 * noise3(vCloth.xyz * 29.0).r;
          diffuseColor.rgb *= vec3(1.025,0.991,1.038) * skin;
          if (vCloth.w < 0.0) {
            // The supporting hand is shaded beneath the barrel. The
            // other fingertips curl into the shadow of the grip.
            float radial = length(vCloth.xy-vec2(0.0,1.177));
            float contact = 1.0 - smoothstep(0.042,0.062,radial);
            float grip = 1.0 - smoothstep(0.31,0.342,vCloth.z);
            diffuseColor.rgb *= (0.74 + 0.19 * smoothstep(1.127,1.206,vCloth.y))
              * (1.0 - 0.45 * max(contact,grip));
          }
          if (vFace.y < 0.0) {
            // Follow the fingers along the grip. The two fine joint
            // creases fade out before they become subpixel stripes.
            float u = -vFace.y - 1.0;
            float detail = 1.0 - smoothstep(0.044,0.21,fwidth(u));
            float crease = min(abs(u-0.478),abs(u-0.742));
            float nail = smoothstep(0.52,0.8,vFace.z) * smoothstep(0.77,0.83,u)
              * (1.0 - smoothstep(0.95,1.0,u));
            float bend = 1.0 - smoothstep(0.008,0.036,crease);
            diffuseColor.rgb *= 0.72 + 0.29 * smoothstep(-0.57,0.73,vFace.z);
            diffuseColor.rgb *= 1.0 - 0.21 * detail * bend;
            diffuseColor.rgb += vec3(0.096,0.074,0.068) * nail * detail;
          } else {
            diffuseColor.rgb *= 0.64 + 0.34 * smoothstep(-0.75,0.91,vFace.z);
          }
        } else if (part == 2.0) {
          vec2 grain = noise3(vCloth.xyz * vec3(3.0,9.0,3.0) + vTraits.xyz).rg;
          float hem = 1.0 - smoothstep(0.14,0.32,vCloth.y);
          float knee = 1.0 - smoothstep(0.014,0.151,abs(vCloth.y - 0.452));
          // The relaxed leg bunches on either side of the knee while
          // the fabric over the kneecap itself pulls smooth.
          float flex = knee * vCloth.w;
          float fold = 82.0 * vCloth.y + 5.7*grain.g + 3.6*vFace.x*vFace.y + 3.1*flex;
          float crease = 0.5 + 0.5 * sin(fold);
          float visible = 1.0 - smoothstep(0.012,0.065,fwidth(vCloth.y));
          float outseam = smoothstep(0.89,0.98,vFace.x * vFace.y);
          float tension = flex * smoothstep(0.35, 0.91, vFace.z);
          diffuseColor.rgb *= 0.74 + 0.53 * grain.g + 0.14 * (grain.r - 0.5) + 0.17 * tension;
          float bunch = 0.48 * hem + 0.33 * knee + 0.37 * flex - 0.56 * tension;
          diffuseColor.rgb *= 1.0 - visible * (0.18 * outseam + bunch * crease * crease);
          diffuseColor.rgb *= 0.77 + 0.23 * smoothstep(-0.94,-0.12,vFace.x*vFace.y);
          diffuseColor.rgb *= 1.0 - 0.39 * smoothstep(0.62,0.82,vCloth.y);
        } else if (part == 0.0 && vCloth.y > 1.51) {
          vec2 ear = vFace.zy;
          ear.x += 0.27 * ear.y;
          float shell = length(ear);
          float hollow = length((ear - vec2(0.09,-0.1)) * vec2(0.96,1.25));
          float edge = 1.0 - smoothstep(0.025,0.20,abs(shell-0.69));
          vec2 atlasEar = vec2(vFace.x * (111.0 - 9.0 * ear.x) / vPortrait.z,
            (35.0 - 39.0 * ear.y) / vLandmarks.y);
          vec3 skin = samplePortrait(atlasEar).rgb;
          float concha = 1.0-smoothstep(0.13,0.47,hollow);
          diffuseColor.rgb = mix(diffuseColor.rgb,skin,0.72*smoothstep(0.03,0.15,skin.r - skin.b));
          diffuseColor.rgb *= vec3(1.0,0.92,0.89) *
            (1.03 - 0.26 * edge - 0.47 * concha - 0.19 * smoothstep(0.47,1.0,abs(ear.y)));
        } else if (part == 0.0 && vCloth.y < 0.14) {
          float welt = 1.0 - smoothstep(0.023,0.036,vCloth.y);
          float rubber = smoothstep(0.09,0.23,vColor.g);
          vec3 sole = mix(vec3(0.027,0.025,0.024), vec3(0.54,0.51,0.45), rubber);
          float toe = smoothstep(0.49,0.97,vFace.z);
          float vamp = smoothstep(0.049,0.066,vCloth.y) * (1.0-smoothstep(0.076,0.095,vCloth.y));
          float seam = 1.0 - smoothstep(0.0,0.007,abs(vCloth.y - 0.031 - 0.009*toe));
          float tab = smoothstep(0.55,0.91,vFace.z) * (1.0 - smoothstep(0.21,0.46,abs(vFace.x)));
          tab *= smoothstep(0.066,0.080,vCloth.y);
          float lace = 0.5 + 0.5 * cos(640.0*vCloth.y + 5.1*abs(vFace.x));
          float fine = 1.0 - smoothstep(0.002,0.008,fwidth(vCloth.y));
          diffuseColor.rgb += vec3(0.071,0.075,0.076) * toe * vamp;
          diffuseColor.rgb *= 1.0 - 0.38 * tab * vamp;
          diffuseColor.rgb += vec3(0.023 + 0.19 * rubber) * tab * vamp * lace * lace * fine;
          diffuseColor.rgb = mix(diffuseColor.rgb, sole, welt);
          diffuseColor.rgb *= 1.0 - 0.47 * smoothstep(0.068,0.112,vCloth.y) - 0.43 * seam * fine;
        } else if (part == 8.0) {
          vec2 page = vec2(0.5 + vCloth.x/0.392,(vCloth.y-1.157)/0.175);
          float crease = 1.0 - smoothstep(0.0,0.071,abs(page.x - 0.5));
          float grip = smoothstep(0.325,0.471,abs(page.x-0.5)) * (1.0-smoothstep(0.13,0.37,abs(page.y-0.57)));
          vec3 printInk = texture2D(uGuide,page).rgb;
          float red = smoothstep(0.09,0.36,printInk.r-printInk.b);
          printInk = mix(printInk, printInk.bgr, red * step(0.58,vTraits.y));
          diffuseColor.rgb *= printInk * (1.0 - 0.23*crease - 0.27*grip);
        } else if (part == 10.0) {
          float centre = vTraits.w > 0.5 ? 0.0 : 0.063;
          vec2 p = vCloth.xy - vec2(centre,1.255);
          float depth = vCloth.z - 0.04*p.y;
          float back = smoothstep(0.343,0.346,depth);
          float screen = 1.0 - smoothstep(0.334,0.337,depth);
          float metal = 1.0 - screen - back;
          vec3 finish = mix(vec3(0.38,0.54,0.72),vec3(1.63,1.38,1.26),vTraits.y);
          diffuseColor.rgb *= finish * (0.16*screen + back + 1.51*metal);
          diffuseColor.rgb += vec3(0.048,0.061,0.078) * smoothstep(-0.06,0.1,p.y + 0.6*p.x);
          // Two small optical elements, softened below one screen pixel.
          vec2 lens = p - vec2(-0.025,0.052);
          lens.y = abs(lens.y) - 0.009;
          float r = length(lens);
          float aa = max(0.0004,0.48*length(fwidth(p)));
          float rim = 1.0 - smoothstep(0.007-aa,0.008+aa,r);
          float glass = 1.0 - smoothstep(0.005-aa,0.006+aa,r);
          float spot = 1.0 - smoothstep(0.0005,0.002+aa,length(lens-vec2(0.002,0.002)));
          vec3 optics = mix(vec3(0.16,0.17,0.19),vec3(0.006,0.012,0.022),glass)
            + vec3(0.13,0.23,0.32) * spot * min(1.0,0.001/aa);
          diffuseColor.rgb = mix(diffuseColor.rgb, optics, rim * back * min(1.0,0.006/aa));
        } else if (part == 15.0) {
          // A textured rubber grip and the seam under the top plate.
          float rubber = 1.0 - smoothstep(-0.061,-0.037,vCloth.x);
          float seam = 1.0 - smoothstep(0.001,0.003,abs(vCloth.y-1.201));
          float stipple = noise3(vCloth.xyz*12.1).g;
          diffuseColor.rgb *= (0.81 + 0.54 * stipple * rubber) * (1.0 - 0.79 * seam);
          diffuseColor.rgb += vec3(0.028,0.031,0.037) * smoothstep(1.205,1.22,vCloth.y);
        } else if (part == 11.0) {
          float depth = vCloth.z;
          float rubber = smoothstep(0.348,0.354,depth) * (1.0-smoothstep(0.418,0.422,depth));
          float groove = 0.5 + 0.5 * cos(depth * 1590.0);
          float rib = mix(0.5,groove,1.0-smoothstep(0.001,0.004,fwidth(depth)));
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.011,0.014,0.02)*(0.69+rib),rubber);
          float collar = 1.0 - smoothstep(0.001,0.003,abs(depth-0.333));
          float stripe = 1.0 - smoothstep(0.001,0.003,abs(depth-0.461));
          diffuseColor.rgb += collar*vec3(0.27,0.29,0.31) + stripe*vec3(0.39,0.053,0.031);
          float hood = smoothstep(0.484,0.491,depth);
          diffuseColor.rgb *= 1.0 - 0.63 * hood;
          diffuseColor.rgb += vec3(0.037,0.04,0.046) * smoothstep(0.546,0.55,depth);
          diffuseColor.rgb *= 1.0-0.51*(1.0-smoothstep(0.001,0.004,abs(depth-0.501)));
        } else if (part == 16.0) {
          // The hood occludes the edge of a recessed glass element.
          // Reflect the sky, dark terrace and a second coated surface.
          vec2 lens = vFace.xz;
          float radius = length(lens);
          float horizon = lens.y + 0.12 - 0.31*radius*radius + 0.11*vMood.w*lens.x;
          float sky = 1.0-smoothstep(-0.13,0.06,horizon);
          vec3 glass = mix(vec3(0.006,0.009,0.016),vec3(0.052,0.102,0.151),sky);
          float rail = 1.0-smoothstep(0.016,0.081,abs(horizon-0.21));
          glass += vec3(0.028,0.036,0.058) * rail * smoothstep(-0.54,0.46,lens.x);
          vec2 glint = vec2(0.22+0.23*vMood.w,0.28);
          glass += vec3(0.46,0.58,0.69) * (1.0-smoothstep(0.015,0.17,length(lens+glint)));
          glass += vec3(0.074,0.139,0.13) * (1.0-smoothstep(0.02,0.117,length(lens-0.61*glint)));
          glass += vec3(0.022,0.018,0.047) * (1.0-smoothstep(0.012,0.074,abs(radius-0.72)));
          diffuseColor.rgb = glass * (1.0-0.94*smoothstep(0.53,0.98,radius));
        }
        diffuseColor.rgb *= vLight;
      `
      );
  };
  return material;
}

export function createRaceViewers(
  viewers: RaceViewer[],
  atlas: THREE.Texture,
  uniforms: RaceCrowd,
  apronY: number,
  infield: RaceViewer[] = []
) {
  const group = new THREE.Group();
  const resources: { dispose(): void }[] = [];
  const portraits = retainStaffPortraits();
  const supporters = loadRacePhoto("stand-supporter-faces");
  supporters.colorSpace = THREE.SRGBColorSpace;
  supporters.anisotropy = 4;
  resources.push(portraits, supporters);
  const material = makeViewerMaterial(atlas, portraits.map, supporters, uniforms);
  const shadow = createSceneryShade((viewers.length + infield.length) * 3, 0.78);
  const shade = new THREE.Object3D();
  const shape = new THREE.Object3D(),
    tint = new THREE.Color();
  const motion: THREE.InstancedBufferAttribute[] = [];
  // Only the viewers in the frame are posed, as a camera comes to draw them.
  // Hold the moment of the update until then: the clock of the finish moves
  // on in between, and a second camera must find everyone in the same pose.
  const moment = { time: 0, leadX: 0, leadZ: 0, excitement: 0, finish: 0 };
  const batches: THREE.InstancedMesh[] = [];
  const infieldBatches: THREE.InstancedMesh[] = [];
  let seed = 1806,
    count = 0;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  // Bake the sleeve normals just once per gesture and detail level.
  // Sections share the immutable vertex buffers, keeping their own
  // per-person attributes and bounds. All are retired with this group.
  const shapes = new Map<string, THREE.BufferGeometry>();
  // Tight spatial batches let Three skip most of the front row when the
  // camera pans to one section. Simpler meshes behind the rail keep the
  // same animated head and gestures at a lower cost.
  function sector(people: RaceViewer[], style: Gesture, looks: ReturnType<typeof assignRaceLooks>) {
    if (!people.length) return;
    const detailed = people[0].infield || people[0].terraceY === undefined;
    const key = style + (detailed ? "-rail" : "-terrace");
    let source = shapes.get(key);
    if (!source) {
      source = raceViewerShape(style, detailed);
      shapes.set(key, source);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(source.getIndex());
    for (const [name, attribute] of Object.entries(source.attributes)) geometry.setAttribute(name, attribute);
    const mesh = new THREE.InstancedMesh(geometry, material, people.length);
    mesh.name = "Trackside spectators: " + style;
    const attribute = (name: string) => {
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(people.length * 4), 4);
      geometry.setAttribute(name, attr);
      return attr;
    };
    const fabric = attribute("outfit"),
      variant = attribute("style");
    const pose = attribute("pose").setUsage(THREE.DynamicDrawUsage);
    const mood = attribute("mood").setUsage(THREE.DynamicDrawUsage);
    people.forEach((viewer, i) => {
      const floor = viewer.terraceY ?? apronY;
      const apron = !viewer.infield && floor === apronY;
      // A lower viewpoint at the rail and taller fans watching through
      // the gaps behind it break up the horizontal line of heads. Keep
      // the same floor for every shoe and its contact shadow.
      const rear = 1 - THREE.MathUtils.smoothstep(viewer.z - STANDS.front, 2.8, 5.6);
      const height = apron ? 0.865 + 0.077 * rear + 0.195 * random() : (viewer.infield ? 0.95 : 0.91) + 0.16 * random();
      const width = height * (0.83 + 0.24 * random());
      shape.position.set(viewer.x, floor - 0.01 * height, viewer.z);
      shape.rotation.y = viewer.yaw;
      shape.scale.set(width, height, width);
      shape.updateMatrix();
      mesh.setMatrixAt(i, shape.matrix);
      const look = looks.get(viewer)!;
      mesh.setColorAt(i, tint.set(outerwear[look.coat]));
      const cloth = jacketPanels[Math.floor(random() * jacketPanels.length)];
      fabric.setXYZW(i, cloth[0], cloth[1], cloth[2], cloth[3]);
      const pan =
        style === "camera" ? 0.96 : style === "cap" || style === "coat" ? 0.82 : style === "clap" ? 0.48 : 0.35;
      const accessory = style === "cap" ? 1 : style === "cheer" ? 2 : style === "clap" ? 3 : 0;
      const build = random(),
        stride = random();
      variant.setXYZW(i, build, stride, cloth[4], 4 * look.face + accessory + pan);
      // Beneath the canopy only diffuse sky is blocked. Keep that
      // shadow at the ankles instead of projecting a detached ellipse.
      const shelter = apron ? THREE.MathUtils.smoothstep(standShadeMargin(shape.position), -0.46, 0.46) : 0;
      const reach = viewer.infield || apron ? height : 0.33;
      const offset = reach * (1 - 0.93 * shelter);
      shade.position.set(viewer.x + 0.53 * offset, floor + 0.004, viewer.z + 0.49 * offset);
      shade.scale.set((1.06 + 0.42 * shelter) * width, 1, (2.42 - shelter) * reach);
      shade.rotation.y = 0.824;
      shade.updateMatrix();
      shadow.setMatrixAt(count++, shade.matrix);
      const foot = viewerFoot(style, detailed, build, stride);
      for (const side of [-1, 1]) {
        shade.position.set(side * foot.x, 0, side * foot.z + 0.049).applyMatrix4(shape.matrix);
        shade.position.y = floor + 0.005;
        shade.rotation.y = viewer.yaw + side * foot.yaw;
        shade.scale.set(0.45 * width, 1, 0.7 * width);
        shade.updateMatrix();
        shadow.setMatrixAt(count++, shade.matrix);
      }
    });
    motion.push(pose, mood);
    mesh.computeBoundingSphere();
    mesh.boundingSphere!.radius += 0.65;
    // A photographer's lens swings up to 0.59 m clear of the resting pose.
    cullInstances(mesh, 0.8, i => {
      sampleRaceViewer(
        people[i],
        moment.time,
        moment.leadX,
        moment.leadZ,
        moment.excitement,
        moment.finish,
        pose.array as Float32Array,
        mood.array as Float32Array,
        i * 4
      );
    });
    group.add(mesh);
    (people[0].infield ? infieldBatches : batches).push(mesh);
    resources.push(geometry, mesh);
  }
  // Share geometry and textures across the course. Keep the two sides'
  // bounds, nearest neighbours, and lighting grids independent.
  for (const crowd of [spaceReaders(viewers), infield]) {
    const looks = assignRaceLooks(crowd, outerwear, random);
    for (const style of gestures) {
      const sections = new Map<number, RaceViewer[]>();
      for (const viewer of crowd) {
        if (viewer.gesture !== style) continue;
        const slot = viewer.terraceY === undefined ? Math.floor(viewer.x / 54) : -1 - Math.floor(viewer.x / 24);
        const section = sections.get(slot);
        if (section) section.push(viewer);
        else sections.set(slot, [viewer]);
      }
      for (const people of sections.values()) sector(people, style, looks);
    }
  }
  group.add(shadow);
  resources.push(material, shadow);
  return {
    group,
    batches,
    infieldBatches,
    update() {
      const { uTime, uField, uAmp, uFinishSeconds } = uniforms;
      moment.time = uTime.value;
      moment.leadX = uField.value.x;
      moment.leadZ = uField.value.y;
      moment.excitement = uAmp.value * 8.9;
      moment.finish = uFinishSeconds.value;
      for (const attribute of motion) attribute.needsUpdate = true;
    },
    dispose() {
      for (const resource of resources) resource.dispose();
    },
  };
}
