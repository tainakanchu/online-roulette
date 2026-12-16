import * as THREE from "three";
import { CROWD_LIGHT_VERTEX } from "./crowdLight";
import { spectatorCount, standingCount, wardrobe } from "./standWardrobe";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { COURSE_UNIFORMS_GLSL, NOISE_GLSL, SKY_GLSL, type CourseUniforms } from "./surfaceCommon";

// スタンドまわりのシェーダー（座席の段・観客・背後のガラス張りの建物・屋根）。
// 汚れやムラは共有の 3D テクスチャ（noise3）をワールド座標で引き、
// 座席や窓の並びのような規則的な模様だけを座標から計算する（hash21 は座席・窓ごとの乱数に使う）。

const worldVaryingVertex = (name: string) => /* glsl */ `
  #include <begin_vertex>
  #ifdef USE_INSTANCING
    v${name}World = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
  #else
    v${name}World = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #endif
  v${name}Normal = normalize(mat3(modelMatrix) * objectNormal);
`;

// ----- 座席の段 -----

// A 52 cm seating tier spans three ordinary steps along the aisle.
export const STEPS_PER_ROW = 3;

export interface SeatOptions {
  /** スタンドの x の始まり（座席・ブロックの基準） */
  start: number;
  /** 最前列の段の中心 z */
  front: number;
  bottom: number;
  rowDepth: number;
  rowRise: number;
  /** 座席の間隔（観客の間隔と同じ） */
  seatSpacing: number;
  /** ブロックの長さと、ブロックの間の通路の幅 */
  blockLength: number;
  aisleWidth: number;
}

const SEAT_FRAGMENT = /* glsl */ `
  {
    vec3 p = vStandWorld;
    vec3 n = normalize(vStandNormal);
    float along = p.x - uSeatStart;
    float block = floor(along / uBlockLength);
    float isAisle = step(along - block * uBlockLength, uAisleWidth);
    // 背もたれのくぼみ、折り畳み座面の影と艶。通路を除いて段の奥に陰が落ちる。
    vec3 seatColor = mix(vec3(0.035, 0.106, 0.114), vec3(0.063, 0.17, 0.118), hash21(vec2(block, uSeatBottom)));
    float cell = fract(along / uSeatSpacing);
    float edge = abs(cell - 0.5);
    seatColor *= 0.78 + 0.23 * hash21(vec2(floor(along / uSeatSpacing), floor(p.z))) + 0.29 * smoothstep(0.18, 0.39, edge);
    float seatX = (1.0 - smoothstep(0.39, 0.44, edge)) * (1.0 - isAisle);
    // 段の前端からの位置（整数部が列、小数部が段の中の奥行き 0 = 前端）
    float rowCoord = (uSeatFront + uRowDepth * 0.5 - p.z) / uRowDepth;

    // コンクリートの汚れと、縦に引き伸ばして引いた雨だれ
    float stain = noise3(p * 0.12).r * 0.6 + noise3(p * 0.9).g * 0.4;
    float drip = noise3(vec3(p.x * 0.7, p.y * 0.05, p.z * 0.7)).g;
    vec3 color = diffuseColor.rgb * (0.78 + 0.35 * stain) * (1.0 - 0.15 * smoothstep(0.55, 0.8, drip));
    color *= mix(0.31, 0.86, isAisle);
    if (isAisle > 0.5) {
      // Returning light from the stair above fades at the inside corner.
      // Keep the worn paint wrapped around the leading edge of the tread.
      float steps = ${STEPS_PER_ROW}.0;
      float down = fract((p.y-uSeatBottom)*steps/uRowRise);
      float depth = fract(rowCoord*steps + 0.018);
      float facing = n.y > 0.5 ? depth : 1.0-down;
      float edgeDistance = facing * (n.y > 0.5 ? uRowDepth : uRowRise) / steps;
      float side = abs(along - block*uBlockLength - 0.5*uAisleWidth);
      vec2 grain = noise3(p * vec3(5.2,8.9,7.7)).rg;
      float strip = 1.0-smoothstep(0.014,0.031,edgeDistance + 0.014*(grain.x-0.5));
      float footfall = 1.0-smoothstep(0.055,0.26,abs(side-0.32));
      float wear = 0.34*footfall*grain.y;
      color *= (0.84 + 0.28*grain.x) * (1.0 - 0.47*smoothstep(0.62,1.0,facing));
      color = mix(color,vec3(0.071,0.081,0.076),strip*(0.91-wear));
      color *= 0.70 + 0.30*smoothstep(0.0,0.13,side);
      color *= 1.0 - 0.39*smoothstep(0.39,0.64,side);
    } else if (n.y > 0.5) {
      // 段の上: 座面
      float d = fract(rowCoord);
      float pan = smoothstep(0.3, 0.34, d) * (1.0 - smoothstep(0.92, 0.96, d));
      color = mix(color, seatColor * 0.85, pan * seatX) * (1.0 - 0.5 * smoothstep(0.46, 1.0, d));
    } else if (n.z > 0.5) {
      // 段の立ち上がりは一つ前の列の背もたれ
      float row = floor(rowCoord + 0.5);
      float yl = fract((p.y - uSeatBottom) / uRowRise);
      float crown = yl + 0.18 * smoothstep(0.25, 0.45, edge);
      float back = (1.0 - smoothstep(0.81, 0.86, crown)) * step(0.5, row) * seatX;
      color = mix(color, seatColor * (0.71 + 0.52 * smoothstep(0.64, 0.82, crown)), back);
      color *= 0.52 + 0.48 * smoothstep(0.0, 0.45, yl);
    }
    diffuseColor.rgb = color * (1.0 - 0.48 * smoothstep(1.8, 14.0, uSeatBottom + rowCoord));
  }
`;

/** 座席の段（箱を積んだスタンド）のマテリアル。地の色はコンクリート */
export const createSeatMaterial = (options: SeatOptions) => {
  const material = new THREE.MeshStandardMaterial({ color: "#c9c4bb", roughness: 0.9 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), {
      uSeatStart: { value: options.start },
      uSeatFront: { value: options.front },
      uSeatBottom: { value: options.bottom },
      uRowDepth: { value: options.rowDepth },
      uRowRise: { value: options.rowRise },
      uSeatSpacing: { value: options.seatSpacing },
      uBlockLength: { value: options.blockLength },
      uAisleWidth: { value: options.aisleWidth },
    });
    shader.vertexShader =
      "varying vec3 vStandWorld;\nvarying vec3 vStandNormal;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", worldVaryingVertex("Stand"));
    shader.fragmentShader =
      "varying vec3 vStandWorld;\nvarying vec3 vStandNormal;\nuniform float uSeatStart;\nuniform float uSeatFront;\nuniform float uSeatBottom;\nuniform float uRowDepth;\nuniform float uRowRise;\nuniform float uSeatSpacing;\nuniform float uBlockLength;\nuniform float uAisleWidth;\n" +
      NOISE_GLSL +
      NOISE3D_GLSL +
      shader.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n" + SEAT_FRAGMENT);
  };
  return material;
};

// ----- 観客 -----

// The gently bowed mesh keeps its volume at oblique angles. Feet stay planted,
// while the upper body can lean and the shoulder can rise at a ticket release.
export function createSpectatorGeometry(terrace = false) {
  const geometry = new THREE.PlaneGeometry(0.79, 1.56, terrace ? 4 : 2, 4);
  geometry.translate(0, -0.22, 0);
  return geometry;
}

/** Keep distinctive gestures further apart than quiet poses, even when there
 * are more people than tiles in three adjacent rows. Only used during setup. */
export function createCrowdVariants(separatePoses = false) {
  type Spot = { x: number; y: number; z: number; tile: number; mirror: number };
  const cells = new Map<number, Spot[]>();
  const distance = new Float32Array(spectatorCount),
    reverse = new Uint8Array(spectatorCount);
  // Near-identical silhouettes exist on both sheets. At race-camera
  // distances two men bent over the paper read as the very same person.
  const twin = new Int8Array(spectatorCount).fill(-1);
  if (separatePoses) {
    for (const [a, b] of [
      [6, 17],
      [16, 23],
      [7, 18],
      [14, 27],
      [8, 25],
      [12, 20],
      [4, 15],
    ]) {
      twin[a] = b;
      twin[b] = a;
    }
  }
  const values: number[] = [];
  return {
    add(x: number, y: number, z: number, seed: number, exposure: number, seated = 0) {
      const count = seated >= 0.32 ? spectatorCount : standingCount;
      distance.fill(25);
      const key = Math.floor(x / 5) + Math.floor(z / 5) * 2048;
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          const neighbors = cells.get(key + a + b * 2048);
          if (!neighbors) continue;
          for (const n of neighbors) {
            const d = (n.x - x) ** 2 + (n.y - y) ** 2 + (n.z - z) ** 2 * 0.62;
            const related = twin[n.tile];
            if (related >= 0 && 1.85 * d < distance[related]) {
              distance[related] = 1.85 * d;
              reverse[related] = 1 - n.mirror;
            }
            if (d >= distance[n.tile]) continue;
            distance[n.tile] = d;
            reverse[n.tile] = 1 - n.mirror;
          }
        }
      }
      let tile = 0,
        best = -1;
      for (let i = 0; i < count; i++) {
        // Step through both sheets with a stride coprime to the total.
        const id = (Math.floor(seed * count) + 11 * i) % count;
        const gesture = id === 4 || id === 11 || id === 13 || id === 15 || id === 28 || id === 31;
        const prominent = id === 6 || id === 10 || id === 21 || id === 27;
        const score = distance[id] * (gesture ? 0.34 : prominent ? 0.52 : 1);
        if (score > best) {
          best = score;
          tile = id;
        }
        if (best >= 13) break;
      }
      const mirror = distance[tile] < 25 ? reverse[tile] : Number(seed < 0.5);
      const spot = { x, y, z, tile, mirror };
      const cell = cells.get(key);
      if (cell) cell.push(spot);
      else cells.set(key, [spot]);
      // The last four portraits end at the lap. Only a full-length
      // spectator can stand up without exposing a cropped lower edge.
      values.push(tile, exposure, mirror, tile < standingCount ? seated : 0);
    },
    attribute: () => new THREE.InstancedBufferAttribute(new Float32Array(values), 4),
  };
}

export interface CrowdUniforms {
  uTime: { value: number };
  uAmp: { value: number };
  uFinishSeconds: { value: number };
  uField?: { value: THREE.Vector2 };
}

// Paddock and course can coexist during the transition. Keep one copy of
// each atlas until both materials have been released.
function loadCrowdSheet(name: string) {
  const sheet = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}textures/race/${name}.webp`);
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.anisotropy = 4;
  return sheet;
}
let sheets: { map: THREE.Texture; supporters: THREE.Texture; uses: number } | undefined;

export type LitCrowd = CrowdUniforms & Pick<CourseUniforms, "uSunDir" | "uCloudCover">;
export const createCrowdMaterial = (uniforms: LitCrowd) => {
  const atlas = (sheets ??= {
    map: loadCrowdSheet("spectators"),
    supporters: loadCrowdSheet("stand-supporters"),
    uses: 0,
  });
  atlas.uses++;
  const material = new THREE.MeshBasicMaterial({ map: atlas.map, alphaTest: 0.32, side: THREE.DoubleSide });
  material.customProgramCacheKey = () => (uniforms.uField ? "grandstand" : "paddock-gallery");
  function release() {
    material.removeEventListener("dispose", release);
    if (--atlas.uses > 0) return;
    atlas.map.dispose();
    atlas.supporters.dispose();
    sheets = undefined;
  }
  material.addEventListener("dispose", release);
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    Object.assign(shader.uniforms, wardrobe);
    shader.uniforms.uSupporters = { value: atlas.supporters };
    const crowdVarying = /* glsl */ `
      ${uniforms.uField ? "#define TRACK_FIELD" : ""}
      centroid varying vec3 vPortrait;
      centroid varying vec4 vObjects;
      varying vec3 vClothingTint;
      centroid varying vec2 vFigure;
      varying float vExposure;
      varying float vSupporter;
      varying vec2 vRelief;
    `;
    shader.vertexShader =
      crowdVarying +
      CROWD_LIGHT_VERTEX +
      /* glsl */ `
      attribute float aPhase;
      attribute float aEnergy;
      #ifndef TRACK_FIELD
        attribute float aThrowAt;
      #endif
      attribute vec4 aVariant;
      uniform float uTime;
      uniform float uAmp;
      uniform float uFinishSeconds;
      uniform vec3 uSunDir;
      uniform float uCloudCover;
      #ifdef TRACK_FIELD
        uniform vec2 uField;
      #endif
      uniform vec4 uPortrait[${spectatorCount}], uHands[${spectatorCount}], uHeld[${spectatorCount}];
      uniform float uHem[${spectatorCount}];
      vec2 toRegion(vec2 pixel, vec4 box) {
        return (pixel - box.xy) / box.zw;
      }
    ` +
      shader.vertexShader
        .replace(
          "#include <uv_vertex>",
          /* glsl */ `
        #include <uv_vertex>
        float id = aVariant.x;
        float photoU = mix(uv.x, 1.0 - uv.x, aVariant.z);
        float height = uv.y;
        #ifdef TRACK_FIELD
          // Use the existing five rows of vertices for feet, hips,
          // shoulders, eyes and crown. Remap geometry and UV together
          // to give the head its own turn without stretching the coat.
          height = uv.y == 0.25 ? 0.42 : uv.y == 0.5 ? 0.71 : uv.y == 0.75 ? 0.872 : uv.y;
        #endif
        vMapUv = (vec2(mod(id, 4.0), 3.0 - floor(id * 0.25)) + 0.007 + vec2(photoU, height) * 0.986) * 0.25;
        // Seated viewers are sunk into the solid steps. Keep the
        // shoulders and eyes at the same scale as the standing rows,
        // letting the bottom of the coat disappear into the seat.
        vSupporter = step(16.0, id);
        float photoWidth = 1.0;
        if (id >= 16.0) {
          vec2 range = id < 20.0 ? vec2(8.0,507.0) : id < 24.0 ? vec2(518.0,1013.0) : vec2(1023.0,1458.0);
          photoWidth = 433.0 / (range.y - range.x);
          vMapUv.x = (mod(id, 4.0) + mix(0.012, 0.988, photoU)) * 0.25;
          float row = mix(range.y, range.x, height);
          if (id >= ${standingCount}.0) {
            photoWidth = 433.0 / 486.0;
            row = height == 0.0 ? 1771.0 : 1461.0 + (1.0 - height) * 486.0;
          }
          vMapUv.y = 1.0 - row / 1774.0;
        } else {
          vMapUv.y = (3.0 - floor(id * 0.25) + 0.0215 + 0.973 * height) * 0.25;
        }
        if (id == 10.0 || id == 3.0) vSupporter = -1.0;
        // Preserve the face, hands and props on the paddock terraces as
        // well as the track. Both use the same two full-length sheets.
        vec2 pixel = vec2(vMapUv.x, 1.0 - vMapUv.y) * (id < 16.0 ? 1024.0 : 887.0) * vec2(1.0, 2.0);
        int person = int(id);
        vPortrait = vec3(toRegion(pixel, uPortrait[person]), uHem[person] - pixel.y);
        vPortrait.xy *= vec2(1.0 - 2.0 * aVariant.z, -1.0);
        vObjects = vec4(toRegion(pixel, uHands[person]), toRegion(pixel, uHeld[person]));
        vFigure = vec2(uv.x,height);
        vExposure = aVariant.y;
        vClothingTint = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vClothingTint = vec3(0.24) + 1.38 * sqrt(instanceColor);
        #endif
      `
        )
        .replace(
          "#include <project_vertex>",
          /* glsl */ `
        mat4 world = modelMatrix * instanceMatrix;
        vec3 origin = world[3].xyz;
        vec2 sight = normalize(cameraPosition.xz - origin.xz + vec2(0.0001, 0.0));
        // Retain some of the spectator's facing direction when the camera pans.
        vec2 facing = normalize(world[2].xz);
        vec2 across = vec2(facing.y, -facing.x);
        float top = smoothstep(0.06, 0.82, height);
        float width = (0.83 + 0.17 * abs(dot(facing, sight))) * length(world[0].xyz) * photoWidth;
        vec3 p = origin;
        float scan = sin(uTime * (0.42 + 0.18 * aEnergy) + aPhase * 1.7);
        float sway = sin(uTime * (0.61 + 0.32 * aEnergy) + aPhase);
        vec2 sunshine = uSunDir.xz * (1.0 - 0.81*uCloudCover);
        #ifdef TRACK_FIELD
          // Lean into the approach, then turn with the field. Different
          // spectators pick up different horses in the pack.
          vec2 target = uField - origin.xz - vec2(3.5 + 11.0 * aEnergy + 1.5 * sin(3.27*aPhase), 0.0);
          // Infield spectators face the other way and watch the home
          // straight across the full width of both tracks.
          float range = facing.y < 0.0
            ? length(vec3(target.x, 0.22 * target.y, 3.1 * max(0.0, 50.0 + target.y)))
            : length(target);
          float attention = 1.0 - smoothstep(34.0,133.0,range);
          // People get up at different distances and sit back down after
          // their runner passes. Feet start below the tread and stop at it.
          if (aVariant.w > 0.0) {
            float cue = 22.0 + 48.0 * fract(4.13 * aPhase) + 23.0 * aEnergy;
            float rise = (1.0 - smoothstep(cue - 13.0, cue + 5.0, abs(target.x)))
              * attention * smoothstep(0.64, 0.85, aEnergy);
            p.y += aVariant.w * rise;
            p.xz += facing * top * (0.42 * rise * (1.0 - rise));
            vExposure *= 1.0 + 0.18 * rise;
          }
          float urge = attention * (0.52 + 0.48 * aEnergy);
          float follow = dot(across,target) / max(13.0,length(target));
          scan = mix(0.41 * scan, follow, urge);
          p.xz += top * (across * (0.026 * sway + 0.038 * scan) + facing * (0.111 * urge));
          // A call rises through a section with the runner. Fans
          // standing to cheer react more strongly than seated readers.
          bool vocal = id == 7.0 || id == 11.0 || id == 14.0 || id == 16.0 || id == 18.0 ||
            id == 23.0 || id == 27.0 || id == 28.0 || id == 31.0;
          float wave = 1.0 - smoothstep(5.0,33.0,abs(target.x - 7.0 * sway));
          float call = sin(uTime * (6.1 + 3.2 * aEnergy) + aPhase + sway);
          float shout = vocal ? wave * (0.52 + 0.48 * call) : 0.0;
          float leanOut = (fract(aPhase * 4.35) - 0.5) * (0.19 + 0.08 * wave);
          p.xz += top * across * (leanOut + 0.058 * shout * sway);
          p.y += top * urge * (0.033 + uAmp * call * 0.19 + 0.091 * shout);
          vExposure *= 0.91 + 0.26 * fract(5.0 * aEnergy) + 0.15 * dot(facing, sunshine);
          vClothingTint *= 0.48 + 0.77 * fract(aPhase * 13.7);
          // A range of dark navy and charcoal outerwear punctuated
          // by brighter coats. Keep the face and hands in natural light.
          vClothingTint = mix(vClothingTint,vec3(0.25,0.32,0.43),
            0.71 * smoothstep(0.44,0.87,fract(aPhase * 23.6)));
        #else
          float release = uFinishSeconds - aThrowAt;
          float cheer = smoothstep(-0.38, -0.04, release) * (1.0 - smoothstep(0.14, 0.84, release));
          float arm = smoothstep(0.5, 0.91, photoU) * smoothstep(0.46, 0.7, uv.y);
          p.xz += across * top * sway * (0.043 + 0.13 * uAmp);
          p.y += top * (max(sway, 0.0) * uAmp * aEnergy * 0.23 + cheer * (0.075 + arm * 0.22));
          vClothingTint *= 0.51 + 0.78 * aVariant.w;
          vExposure *= 0.93 + 0.18 * dot(facing, sunshine);
        #endif
        vec2 axis = normalize(sight + facing * 0.52 + across * (0.12 * scan));
        vec2 right = vec2(axis.y, -axis.x);
        vRelief = vec2(dot(right,sunshine), fract(aPhase*39.1));
        float lean = top * (0.12 + 0.09 * sin(aPhase * 3.0) + 0.085 * scan);
        p.xz += right * position.x * width;
        p.xz += facing * lean + across * top * 0.027 * scan;
        p.y -= lean * lean * 0.55;
        // Shoulders recede on either side of the chest. Let the head
        // lead the turn in depth, independent of the fixed feet.
        float acrossChest = clamp((uv.x - 0.5) * 3.2, -1.0, 1.0);
        float chest = 1.0 - acrossChest * acrossChest;
        float head = smoothstep(0.73, 0.94, height);
        #ifdef TRACK_FIELD
          vec2 turn = mix(axis, facing + across * scan, 0.26 * attention);
          float shoulders = smoothstep(0.33,0.73,height) * (1.0 - head);
          float tilt = 0.041*sway + 0.077*urge*call - 0.42*leanOut;
          p.xz += right * (0.047 * scan * head + position.x * shoulders * 0.076);
          // A few rows of transparent pixels precede the sole in both
          // atlases. Let the tread trim that margin at the ankle.
          p.y += (height - uv.y) * 1.56 * length(world[1].xyz) + head * tilt * (uv.x - 0.5)
            - 0.009 * (1.0 - smoothstep(0.0,0.16,height));
          vExposure *= 0.76 + 0.24*smoothstep(0.46,1.0,height);
        #else
          vec2 turn = facing + across * scan;
          // The transparent band below the shoes is at most three
          // atlas pixels. Seat the sole against the concrete tread.
          p.y -= 0.011 * (1.0 - smoothstep(0.0,0.18,height));
        #endif
        p.xz += top * (axis * (0.136 * chest) + head * turn * 0.049);
        vec2 n = normalize(axis * (1.0 - 0.62*abs(acrossChest)) + right * acrossChest);
        float direct = openSun(height);
        vExposure *= openSky(n,height) * (1.0 - (1.0-direct) * (1.0-uCloudCover) * 0.42);
        vRelief.x *= direct;
        p.y += position.y * length(world[1].xyz);
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      `
        );
    shader.fragmentShader =
      crowdVarying +
      "uniform sampler2D uSupporters;\n" +
      shader.fragmentShader
        .replace(
          "#include <map_fragment>",
          `
        diffuseColor *= vSupporter > 0.5 ? texture2D(uSupporters, vMapUv) : texture2D(map, vMapUv);
      `
        )
        .replace(
          "#include <color_fragment>",
          /* glsl */ `
        // Retain the photographed face, shoes and cloth folds while varying the coats.
        vec2 face = vPortrait.xy;
        float head = 1.0 - smoothstep(0.74,1.2,length(face));
        float fabric = smoothstep(0.14, 0.36, vFigure.y) * (1.0 - smoothstep(0.77, 0.91, vFigure.y));
        // Warm coats share the red/blue ratio of skin. Protect the
        // hands, papers and cameras by position instead of hue.
        float props = min(dot(vObjects.xy,vObjects.xy), dot(vObjects.zw,vObjects.zw));
        float jacket = smoothstep(-8.0,12.0,vPortrait.z);
        // Separate a yellow sleeve at the edge of a hand or paper.
        // Both skin and grey newsprint have a much weaker green/blue
        // contrast than warm wool relative to their red/green contrast.
        vec3 c = diffuseColor.rgb;
        float cuff = smoothstep(0.025,0.11, (c.g - c.b) - 0.86 * (c.r - c.g));
        float protect = (1.0 - smoothstep(0.59,1.14,props)) * (1.0 - cuff);
        fabric = max(fabric * 0.45, jacket) * (1.0 - head) * (1.0 - protect);
        float lightness = dot(diffuseColor.rgb, vec3(0.27, 0.63, 0.10));
        vec3 coat = mix(diffuseColor.rgb, vec3(lightness), 0.78) * vClothingTint;
        float cap = step(vSupporter, -0.5) * smoothstep(0.916, 0.953, vFigure.y);
        float bright = smoothstep(0.39, 0.64, lightness);
        vec3 textile = max(vec3(0.16), vClothingTint);
        vec3 dye = mix(vec3(1.0), textile, 0.71) * (0.46 + 0.54 * textile);
        // Lift dyed wool out of shadow without tinting white form guides.
        float wool = smoothstep(0.003,0.045,lightness) * (1.0 - smoothstep(0.08,0.36,lightness));
        coat += textile * textile * (0.063 * wool);
        // Keep the photographed creases while allowing pale and
        // mustard jackets to take a different dye in the next block.
        coat = mix(coat, mix(vec3(lightness), diffuseColor.rgb, 0.17) * dye, bright);
        diffuseColor.rgb *= mix(vec3(1.0), dye * 0.78, cap);
        diffuseColor.rgb = mix(diffuseColor.rgb, coat, fabric);
        float falloff = 0.48 + 0.52 * smoothstep(0.08, 0.88, vFigure.y);
        vec3 skylight = mix(vec3(0.76, 0.88, 1.02), vec3(1.0, 0.99, 0.96), vExposure);
        // Round the face separately from the shoulders. The cheek catching
        // the sun switches sides as the camera pans across the stand.
        float across = mix((vFigure.x-0.5)*2.7,face.x,head);
        float rim = smoothstep(0.1,0.9,across*vRelief.x) * smoothstep(0.57,0.94,vFigure.y);
        float chin = (1.0-smoothstep(0.5,1.2,length(face+vec2(0.0,1.02))));
        float bounce = 1.03 + 0.19*across*vRelief.x - 0.16*across*across - 0.32*chin;
        diffuseColor.rgb *= mix(vec3(1.0),mix(vec3(0.81,0.73,0.68),vec3(1.14,1.13,1.11),vRelief.y),head);
        diffuseColor.rgb *= skylight * vExposure * falloff * (bounce + 0.29 * rim);
      `
        );
  };
  return material;
};

// ----- 背後のガラス張りの建物 -----

const FACADE_FRAGMENT = /* glsl */ `
  vec3 facadeN = normalize(vFacadeNormal);
  // 壁面の横方向の座標（正面は x、側面は z）
  float facadeU = abs(facadeN.z) > 0.5 ? vFacadeWorld.x : vFacadeWorld.z;
  float floorCoord = vFacadeWorld.y / 3.4;
  float floorFrac = fract(floorCoord);
  float bayFrac = fract(facadeU / 2.2);
  // 各階の床の帯（スパンドレル）と縦の方立て
  float edgeY = max(0.018, fwidth(floorCoord) * 0.52);
  float edgeX = max(0.012, fwidth(facadeU / 2.2) * 0.52);
  float slab = 1.0 - smoothstep(0.080 - edgeY, 0.080 + edgeY, abs(floorFrac - 0.08));
  float mullion = 1.0 - smoothstep(0.038 - edgeX, 0.038 + edgeX, min(bayFrac, 1.0 - bayFrac));
  float frame = max(slab, mullion) * (1.0 - step(0.5, facadeN.y));
  float facadeGlass = (1.0 - frame) * (1.0 - step(0.5, facadeN.y));
  vec2 facadeCell = vec2(floor(facadeU / 2.2), floor(floorCoord));
  // 連続する区画ごとに照度を変え、天井灯をガラス越しに見せる。
  float suite = hash21(vec2(floor(facadeCell.x / 3.0), facadeCell.y));
  float fixture = smoothstep(0.71, 0.74, floorFrac) * (1.0 - smoothstep(0.78, 0.81, floorFrac))
    * (1.0 - smoothstep(0.28, 0.32, abs(bayFrac - 0.5)));
  float facadeLit = step(suite, 0.64) * (0.36 + 0.64 * hash21(facadeCell + 7.0))
    * (0.09 * smoothstep(0.28, 0.86, floorFrac) + fixture * 0.96);
  // 床の帯・方立ての汚れ
  float facadeDirt = noise3(vFacadeWorld * 0.08).r * 0.6 + noise3(vFacadeWorld * 0.6).g * 0.4;
  vec3 frameTint = mix(vec3(0.11, 0.14, 0.14), vec3(0.42, 0.43, 0.42), slab);
  diffuseColor.rgb = mix(vec3(0.04, 0.06, 0.08), frameTint * (0.75 + 0.35 * facadeDirt), frame);
  // 屋上
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.3, 0.29), step(0.5, facadeN.y));
`;

const FACADE_OUTPUT = /* glsl */ `
  {
    vec3 viewDir = normalize(vFacadeWorld - cameraPosition);
    float fresnel = 0.062 + 0.938 * pow(1.0 - clamp(dot(-viewDir, facadeN), 0.0, 1.0), 5.0);
    // ガラスには空が映り、明かりのついた窓は中が透けて見える。ガラスごとのわずかな歪みで映り込みを揺らす
    vec3 wobble = (noise3(vFacadeWorld * 0.05).rgb - 0.5) * 0.06;
    vec3 ray = reflect(viewDir, normalize(facadeN + wobble));
    // The projecting roof fills the upper reflection in each sloped pane.
    // The silvered lower edge catches the sky above the opposite trees.
    float soffit = smoothstep(0.02, 0.42, ray.y) * smoothstep(16.0, 24.0, vFacadeWorld.y);
    vec3 reflected = skyColor(ray) * fresnel * (1.0 - 0.79 * soffit);
    reflected += vec3(0.011, 0.023, 0.024) * (0.66 + 0.39 * suite + 0.31 * floorFrac);
    // A second, recessed layer of blinds shifts behind each pane at oblique
    // angles. Suppress slats once narrower than a pair of screen pixels.
    float blind = (vFacadeWorld.y + 1.4 * viewDir.y) * 8.0;
    float slat = (1.0 - smoothstep(0.16, 0.55, fwidth(blind))) * cos(6.2831853 * blind);
    float drawn = step(0.67, suite) * smoothstep(0.18 + 0.64 * hash21(facadeCell), 0.96, floorFrac);
    vec3 interior = vec3(1.0, 0.81, 0.58) * facadeLit * (1.0 - drawn);
    interior += drawn * vec3(0.091,0.097,0.086) * (1.0 + 0.29 * slat);
    reflected *= 0.39 + 0.36 * hash21(facadeCell) + 0.30 * (1.0 - floorFrac);
    // A band of reflected daylight carries across several adjacent
    // suites. Avoid a flat grid of uniformly blue glass on long shots.
    float gallery = smoothstep(15.0,18.0,vFacadeWorld.y);
    float returnLight = smoothstep(-0.11,0.31,ray.y + 0.21 * sin(0.072*facadeU + 1.3*floorCoord));
    reflected += vec3(0.098,0.136,0.16) * returnLight * (0.21 + 0.79*suite) * (1.0 - 0.67*soffit);
    reflected *= 1.0 - 0.24 * gallery * smoothstep(0.37,0.94,floorFrac);
    outgoingLight = mix(outgoingLight, reflected + interior * (1.0 - fresnel), facadeGlass);
  }
`;

/** 背後の建物（箱）。窓のグリッド・空の映り込み・窓明かり */
export const createFacadeMaterial = (uniforms: CourseUniforms) => {
  const material = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.6, metalness: 0.1 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, noise3DUniform());
    shader.vertexShader =
      "varying vec3 vFacadeWorld;\nvarying vec3 vFacadeNormal;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", worldVaryingVertex("Facade"));
    shader.fragmentShader =
      "varying vec3 vFacadeWorld;\nvarying vec3 vFacadeNormal;\n" +
      COURSE_UNIFORMS_GLSL +
      NOISE_GLSL +
      NOISE3D_GLSL +
      SKY_GLSL +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + FACADE_FRAGMENT)
        .replace("#include <opaque_fragment>", FACADE_OUTPUT + "\n#include <opaque_fragment>");
  };
  return material;
};

// ----- 屋根 -----

const ROOF_FRAGMENT = /* glsl */ `
  float roofUnder = step(normalize(vRoofNormal).y, -0.5);
  {
    vec3 n = normalize(vRoofNormal);
    vec3 p = vRoofWorld;
    vec3 color = diffuseColor.rgb;
    if (n.y < -0.5) {
      // 屋根の裏: 大梁（x 方向に 4 単位ごと）と母屋（z 方向に 1.5 単位ごと）、その間の天井板
      float beam = smoothstep(0.90, 0.96, abs(fract(p.x / 4.0) - 0.5) * 2.0);
      float purlin = smoothstep(0.92, 0.96, abs(fract(p.z / 1.5) - 0.5) * 2.0);
      float shade = 0.53 + 0.47 * smoothstep(uCanopyDepth.x, uCanopyDepth.y, p.z);
      color *= shade * (0.21 + 0.16 * noise3(p * 0.15).r);
      color = mix(color, vec3(0.075, 0.086, 0.1), max(beam, purlin * 0.7));
    } else if (n.y > 0.5) {
      // 屋根の上: 金属板の継ぎ目と、低い側へ流れる雨だれの汚れ
      float seam = smoothstep(0.94, 0.98, abs(fract(p.x / 0.9) - 0.5) * 2.0);
      float streak = noise3(vec3(p.x * 0.6, p.y, p.z * 0.04)).g;
      color *= (0.85 + 0.15 * streak) * (1.0 - seam * 0.15);
    }
    diffuseColor.rgb = color;
  }
`;

/** 屋根（薄い箱）。裏側の鉄骨と上面の金属板 */
export const createRoofMaterial = (back: number, front: number) => {
  const material = new THREE.MeshStandardMaterial({ color: "#eeeeee", roughness: 0.5, metalness: 0.2 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform(), { uCanopyDepth: { value: new THREE.Vector2(back, front) } });
    shader.vertexShader =
      "varying vec3 vRoofWorld;\nvarying vec3 vRoofNormal;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", worldVaryingVertex("Roof"));
    shader.fragmentShader =
      "uniform vec2 uCanopyDepth;\nvarying vec3 vRoofWorld;\nvarying vec3 vRoofNormal;\n" +
      NOISE3D_GLSL +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + ROOF_FRAGMENT)
        // 屋根の裏には日が当たらないので、走路や観客席からの照り返しの分だけ明るくする
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * 0.18 * roofUnder;"
        );
  };
  return material;
};
