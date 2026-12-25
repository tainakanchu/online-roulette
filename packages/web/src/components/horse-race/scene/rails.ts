import * as THREE from "three";
import type { TrackSurface } from "../../../utils/raceCourse";
import { centroidColors } from "./centroidColors";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { createRailStay, innerPostRadius, railEnamel, railStayProfile, railStayTransforms } from "./railStays";
import { takeNode } from "./models";
import { RailShadow } from "./railShadow";
import { cullStaticBatch } from "./staticBatch";
import { BUMP_GLSL, COURSE_UNIFORMS_GLSL, type CourseUniforms } from "./surfaceCommon";
import { createVolumeTexture } from "./volumeTexture";

// 柵（ラチ）。Blender で作った 1 区間（長さ 3、支柱 1 本 + 手すり）を、コースに沿ってインスタンス描画で並べる。
// 泥はねはワールド座標で、塗装の細かな擦り傷や凹凸は部材のローカル座標で、共通の 3D テクスチャを引く。
//   R: 汚れ・雨だれ  G: 泥はね  B: 擦り傷・小さな欠け  A: 表面の高さ

// Three metres per tile is also the spacing of the posts. Turn the
// volume about gravity so mud does not recur at the same spot on each
// straight section. Rain still drains down, even on a sloping run.
const bearing = Math.PI * (3 - Math.sqrt(5));
const railTextureFrame = new THREE.Matrix3()
  .set(Math.cos(bearing), 0, -Math.sin(bearing), 0, 1, 0, Math.sin(bearing), 0, Math.cos(bearing))
  .multiplyScalar(1 / 3);
export const RAIL_POST_COLOR = railEnamel(false);
const innerPostColor = railEnamel(true);
// Local axes of the inner/outer rail modules in rails.glb. The outer
// module carries a second, lower beam.
const LOWER_AXIS = 0.55;
// The sand turns can sit 57 cm below the turf at a shared joint.
// Bury both pieces past that grade and the sloping verge.
export const RAIL_POST_DEPTH = 0.78;

// The opaque scene renders into RGBA16F. Reserve one extra unit in A
// for rail coverage, including fractional coverage at resolved MSAA edges.
// CinematicBlurPass consumes it before the lens pass writes eye depth.
const RAIL_OUTPUT = "#include <opaque_fragment>\ngl_FragColor.a = 2.0;";

// Retaining saddle around the joint. Shape the rolled ends against the
// actual pipe in the mesh's local frame, including on shortened segments.
function railHardware(uniforms: CourseUniforms, top: number, inner: boolean) {
  const material = new THREE.MeshStandardMaterial({ color: railEnamel(inner), roughness: 0.53, metalness: 0.08 });
  material.onBeforeCompile = shader => {
    const frame = "centroid varying vec4 vSaddle;\n";
    shader.uniforms.uWetness = uniforms.uWetness;
    shader.uniforms.uSaddleCover = { value: new THREE.Color(inner ? "#d5d6ca" : "#8ba08e") };
    shader.uniforms.uSaddleHeight = { value: new THREE.Vector2(top, LOWER_AXIS) };
    shader.vertexShader =
      frame +
      "uniform vec2 uSaddleHeight;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      // The mounting plate is buried. Keep the two exposed collars at
      // the same local scale as the seam and gasket on the rail.
      float axis = position.y < 0.72 ? uSaddleHeight.y : uSaddleHeight.x;
      vSaddle = vec4(position.x, position.y - axis, normal.yz);
    `
      );
    shader.fragmentShader =
      frame +
      "uniform float uWetness; uniform vec3 uSaddleCover;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        float s = abs(vSaddle.x);
        float aa = max(0.001, fwidth(vSaddle.x));
        float resolved = 1.0 - smoothstep(0.010, 0.048, aa);
        float edging = 1.0 - smoothstep(0.003, 0.009 + 0.35 * aa, abs(s - 0.038));
        float recess = 1.0 - smoothstep(0.0, 0.005 + 0.35 * aa, abs(s - 0.026));
        // A flush circular fixing sits between the rolled edges. Filter
        // both the dark washer and the head over the projected footprint.
        float radius = length(vSaddle.xy);
        float pixel = max(aa, fwidth(vSaddle.y));
        float visible = (1.0 - smoothstep(0.006,0.031,pixel)) * smoothstep(0.47,0.88,abs(vSaddle.w));
        float washer = visible * (1.0 - smoothstep(0.011,0.015 + 0.45 * pixel,radius));
        float head = visible * (1.0 - smoothstep(0.006,0.009 + 0.34 * pixel,radius));
        // The protective cap wraps over the crown. Only expose the
        // fastening below it, so the white run reads through in a pan.
        float wrap = smoothstep(-0.031, 0.012, vSaddle.y) * (1.0 - washer);
        diffuseColor.rgb = mix(diffuseColor.rgb, uSaddleCover, wrap);
        float zinc = mix(0.16, edging, resolved) * (1.0 - 0.72 * wrap);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.30, 0.26), zinc);
        diffuseColor.rgb *= (1.0 - 0.54 * recess * resolved) * (0.83 + 0.48 * vSaddle.z);
        diffuseColor.rgb *= 1.0 - 0.76 * washer;
        diffuseColor.rgb += vec3(0.24,0.25,0.22) * head * (0.78 + 0.43 * clamp(vSaddle.y*111.0,-1.0,1.0));
        zinc += head;
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        roughnessFactor += 0.12 * recess - 0.09 * zinc - 0.08 * uWetness + 0.11 * wrap;
      `
        )
        .replace(
          "#include <metalnessmap_fragment>",
          `
        #include <metalnessmap_fragment>
        metalnessFactor += 0.49 * zinc;
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        // The highlights roll along the bevel as the camera passes.
        vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
        vec3 tangent = dx * dFdy(vSaddle.x) - dy * dFdx(vSaddle.x);
        vec3 across = cross(normal, tangent);
        float bevel = (s - 0.038) * 86.0 * edging * sign(vSaddle.x) * resolved;
        normal = normalize(normal + bevel * across / max(0.000001, length(across)));
      `
        )
        .replace("#include <opaque_fragment>", RAIL_OUTPUT);
  };
  return material;
}

// The enamel reflects a narrow strip of sky at grazing angles. The
// face of each pipe mostly sees the grass on the opposite side.
const POST_BOUNCE = /* glsl */ `
  vec3 postBounce(float rayY, float age, float clearance, float grazing) {
    // Close to the socket, the reflected hemisphere fills with leaves
    // and earth. Only the exposed part of the tube catches the sky.
    vec3 verge = vec3(0.168, 0.192, 0.074);
    vec3 sky = mix(verge, uSkyHorizon * vec3(0.74, 0.78, 0.60), smoothstep(-0.12, 0.56, rayY) * clearance);
    float rim = grazing * grazing;
    // Diffuse bounce from the grass still reaches the shaded face.
    // It falls off under the collar and at the soil line.
    vec3 grass = verge * uSkyHorizon.g * (0.164 + 0.071 * age) * (1.0 - 0.41 * uWetness);
    return grass * clearance + sky * (0.018 + 0.026 * age + 0.017 * uWetness) * (0.62 + 1.28 * rim);
  }
`;

function createStayMaterials(uniforms: CourseUniforms, atlas: THREE.Texture, detail: THREE.Data3DTexture) {
  const paint = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.64,
    metalness: 0.06,
    alphaToCoverage: true,
  });
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  // Cut out the same leaves in the shadow map to keep each clump from casting a solid rectangle.
  for (const material of [paint, depth])
    material.onBeforeCompile = shader => {
      if (material === paint) {
        centroidColors(shader);
        shader.uniforms.uSkyHorizon = uniforms.uSkyHorizon;
        shader.uniforms.uRailDetail = { value: detail };
        const surface = "centroid varying vec3 vStayPoint;\n";
        shader.vertexShader =
          surface +
          shader.vertexShader.replace(
            "#include <project_vertex>",
            `
        vStayPoint = position * vec3(2.83, 2.08, 2.61) + vec3(3.43, 1.28, 2.76) * vVerge.w;
        #include <project_vertex>
      `
          );
        shader.fragmentShader =
          "uniform vec3 uSkyHorizon; uniform float uWetness;\n" +
          surface +
          "uniform sampler3D uRailDetail;\n" +
          POST_BOUNCE +
          shader.fragmentShader.replace(
            "#include <color_fragment>",
            `
            #include <color_fragment>
            if (vVerge.z < -1.5) {
              // Broken sod picks up the straw colour towards the rim.
              vec3 flecks = texture(uRailDetail, vStayPoint * 2.21).rgb;
              float straw = smoothstep(0.17, 0.62, -vVerge.y - flecks.g);
              float scuff = smoothstep(0.044, 0.156, flecks.r + 0.36 * flecks.b);
              diffuseColor.rgb *= mix(vec3(0.61,0.52,0.51), vec3(0.92,0.99,1.05), straw);
              diffuseColor.rgb *= (1.16 - 0.57 * scuff) * (1.0 - 0.41 * uWetness);
              diffuseColor.a = 1.0 - straw * (0.96 - 0.71 * scuff);
            } else if (vVerge.z < 0.5) {
              // The same enamel as the upright, with exposed zinc at the
              // edges of chips and a darker return inside the socket.
              vec3 paint = texture(uRailDetail, vStayPoint).rgb;
              float scratch = smoothstep(0.16, 0.54, paint.b);
              float run = smoothstep(0.044, 0.16, paint.r);
              float dirt = smoothstep(0.12, 0.44, paint.g) * (1.0 - smoothstep(0.08, 0.56, vVerge.x));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.21, 0.22, 0.19), 0.52 * scratch);
              diffuseColor.rgb *= 1.0 - 0.41 * run;
              diffuseColor.rgb *= mix(vec3(1.0), vec3(0.72, 0.46, 0.37), dirt);
              if (vVerge.z < -0.5) {
                // A narrow gasket under the rolled flange. Its edge
                // catches light only when it spans a few pixels.
                float span = fwidth(vVerge.x);
                float visible = 1.0 - smoothstep(0.006, 0.019, span);
                float groove = 1.0 - smoothstep(0.002, 0.006 + span, abs(vVerge.x - 0.061));
                float edge = smoothstep(0.066, 0.083, vVerge.x);
                diffuseColor.rgb *= 1.0 - 0.56 * groove * visible;
                diffuseColor.rgb += vec3(0.043, 0.048, 0.041) * edge * (1.0 - run) * visible;
              }
            }
          `
          );
      }
      shader.uniforms.uBladeAtlas = { value: atlas };
      shader.uniforms.uWetness = uniforms.uWetness;
      shader.vertexShader =
        "attribute float verge; centroid varying vec4 vVerge; uniform float uWetness;\n" +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
        #include <begin_vertex>
        float age = fract(sin(dot(instanceMatrix[3].xz, vec2(13.13, 53.7))) * 361.77);
        vVerge = vec4(position.y, uv.x, -uv.y, age);
        float scaleY = max(0.25, instanceMatrix[1].y);
        if (verge > 0.5) {
          // Different tufts on both sides of the brace and on successive posts.
          float tuft = floor(8.0 * fract(age + 0.61803 * verge));
          vec2 cell = vec2(mod(tuft, 2.0), floor(tuft * 0.5));
          vVerge.xyz = vec3((cell + uv) * vec2(0.5, 0.25), 1.0);
          // Keep the roots below the socket on the crossfall. Let the
          // ends lean away from the post by different amounts on each
          // side, in both the colour pass and its matching depth pass.
          float seed = fract(age * 5.34 + verge * 0.271);
          float growth = 0.44 + 0.42 * age + 0.54 * seed;
          transformed.x += 0.052 * (fract(seed * 7.37) - 0.5) * uv.y;
          transformed.z += 0.024 * (fract(seed * 3.14) - 0.5) * uv.y;
          transformed.y *= mix(1.0, growth, uv.y) / scaleY;
          #ifdef USE_COLOR
            vColor.rgb *= (0.65 + 0.34 * seed) * (1.0 - 0.32 * uWetness);
          #endif
        } else if (uv.y > 1.5) {
          transformed.y = (position.y - 0.009 * age) / scaleY;
        } else {
          // The earth covers a different amount of each buried sleeve.
          if (uv.y > 0.5) transformed.y = (position.y - 0.027 * age) / scaleY;
          #ifdef USE_COLOR
            vColor.rgb *= 0.38 + 0.62 * smoothstep(-0.03, 0.10, position.y);
            vColor.rgb *= (0.78 + 0.5 * age) * (1.0 - 0.15 * uWetness);
          #endif
        }
      `
        );
      shader.fragmentShader =
        "centroid varying vec4 vVerge; uniform sampler2D uBladeAtlas;\n" +
        shader.fragmentShader
          .replace(
            "#include <map_fragment>",
            `
        #include <map_fragment>
        if (vVerge.z > 0.5) {
          vec4 leaf = texture2D(uBladeAtlas, vVerge.xy);
          // The atlas stores mean coverage in its mip chain. Retain the
          // blades where still resolvable but fade the last two pixels
          // before one rectangular clump could span an entire sample.
          float footprint = length(fwidth(vVerge.xy));
          float filtered = smoothstep(0.014, 0.085, footprint);
          float coverage = leaf.a * (1.0 - smoothstep(0.11, 0.30, footprint));
          if (coverage < 0.22 - 0.11 * filtered) discard;
          diffuseColor.a = smoothstep(0.19 - 0.13 * filtered, 0.77 - 0.24 * filtered, coverage);
          vec2 fibre = leaf.rg / leaf.a;
          diffuseColor.rgb *= (0.51 + 0.85 * fibre.r) * mix(vec3(1.0), vec3(1.43, 1.04, 0.75), fibre.g);
        }`
          )
          .replace(
            "#include <opaque_fragment>",
            `
        if (vVerge.z > 0.5 || vVerge.z < -1.5) {
          // Leaves share a draw with painted steel, but not its bright
          // grazing reflection under a low sun.
          outgoingLight -= totalSpecular * 0.83;
        } else {
          // Confine the damp discolouration to the foot, not the
          // full length between the two rings of the diagonal.
          float clean = smoothstep(0.045, 0.37 + 0.21 * vVerge.w, vVerge.x);
          float collar = smoothstep(0.81, 0.98, vVerge.y);
          vec3 sight = normalize(vViewPosition);
          vec3 ray = reflect(-sight, normal);
          float edge = 1.0 - clamp(dot(sight, normal), 0.0, 1.0);
          vec3 bounce = postBounce(dot(ray, viewMatrix[1].xyz), vVerge.w, clean, edge);
          outgoingLight -= totalSpecular * (0.38 - 0.22 * edge);
          outgoingLight *= mix(vec3(0.63, 0.52, 0.29), vec3(0.81, 0.83, 0.72), clean);
          outgoingLight += bounce * clean;
          outgoingLight *= 1.0 - 0.52 * collar;
        }
        #include <opaque_fragment>
        if (vVerge.z < 0.5 && vVerge.z > -1.5) gl_FragColor.a = 2.0;`
          );
    };
  return { paint, depth };
}

const RAIL_VERTEX = /* glsl */ `
  #include <begin_vertex>
  #ifdef USE_INSTANCING
    mat4 railModel = modelMatrix * instanceMatrix;
  #else
    mat4 railModel = modelMatrix;
  #endif
  vRailHeight = position.y;
  vRailAlong = position.x;
  vRailAcross = position.z;
  vBeam = step(0.001, aTube.y);
  if (aTube.y != 0.0) {
    // Below one pixel a white tube otherwise breaks into a dotted line when
    // the camera pans. Conserve its contrast as the footprint is widened.
    vec4 mv = viewMatrix * railModel * vec4(position, 1.0);
    float depth = projectionMatrix[3][3] == 0.0 ? max(0.0, -mv.z) : 1.0;
    float pixel = 2.0 * depth / (uRailViewport * projectionMatrix[1][1]);
    float r = abs(aTube.y);
    float radius = clamp(0.52 * pixel, r, r + 0.095);
    if (aTube.y > 0.0) {
      transformed.yz += (position.yz - vec2(aTube.x, 0.0)) * (radius / r - 1.0);
    } else {
      // Keep the upright legible through a long-lens pan too.
      transformed.xz += objectNormal.xz * (radius - r);
    }
    vRailCoverage = r / radius;
  } else {
    vRailCoverage = 1.0;
  }
  vRailWorld = (railModel * vec4(transformed, 1.0)).xyz;
  // A module can be shortened or sheared on a grade. Its curved tube
  // still reflects the sky perpendicular to the actual tube surface.
  vRailNormal = normalize(transpose(inverse(mat3(railModel))) * objectNormal);
  vRailAge = fract(sin(dot(railModel[3].xz, vec2(13.13, 53.7))) * 361.77);
`;

const RAIL_COLOR = /* glsl */ `
  vec3 railCoord = uRailFrame * vRailWorld;
  vec4 railDetail = texture(uRailDetail, railCoord);
  // Sample again in each fitting's frame at paint scale, with a different
  // origin for each module. A post now spans about ten texels instead of two.
  vec3 enamelCoord = vec3(vRailAlong, vRailHeight, vRailAcross) * vec3(1.67,1.29,2.13);
  enamelCoord.z += vRailAlong * 0.21;
  vec4 enamel = texture(uRailDetail, enamelCoord + vec3(2.73,0.95,3.14) * vRailAge);
  float streak = smoothstep(0.018,0.176,enamel.r);
  float chalk = streak - 0.43;
  // 泥はねは低い所ほど多く、馬場が渋るほど増える
  float railLow = 1.0 - smoothstep(0.08, 0.82, vRailHeight);
  float railMud = smoothstep(0.15, 0.5, railDetail.g) * (0.3 + 0.7 * railLow) * (0.6 + 0.8 * uWetness);
  float railGrime = max(smoothstep(0.11,0.46,railDetail.r),smoothstep(0.13,0.39,enamel.r));
  float railScuff = smoothstep(0.16,0.49,enamel.b);
  vec3 tubeNormal = normalize(vRailNormal);
  float underside = 0.5 - 0.5 * tubeNormal.y;
  // Green uprights, white safety tubes. Let the undersides pick up some
  // green from below and shade the collars where each tube meets its post.
  float toClamp = min(abs(vRailAlong), abs(3.0 - vRailAlong));
  float underCap = smoothstep(0.18, 0.87, underside);
  float joint = (1.0 - smoothstep(0.047, 0.125 + 0.154 * underside, toClamp)) * vBeam * (0.16 + 0.84 * underCap);
  // The gasket and a flange on either side of the coupler need to
  // disappear before a distant pan can turn them into flashing dots.
  float seamWidth = max(0.003, 0.5 * fwidth(vRailAlong));
  float jointDetail = vBeam * (1.0 - smoothstep(0.045, 0.114, seamWidth));
  float gasket = railBand(toClamp - 0.055, 0.007, seamWidth) * jointDetail * (0.46 + 0.54 * underCap);
  float flange = railBand(toClamp - 0.073, 0.006, seamWidth) * jointDetail;
  // Occlusion belongs to the socket, not the entire lower half of the
  // upright. Above the soil stain the green tube sees the grass again.
  float foot = (1.0 - smoothstep(0.055, 0.20 + 0.12 * vRailAge, vRailHeight)) * (1.0 - vBeam);
  float sleeve = (1.0 - vBeam) * (1.0 - uBrace.y) * (1.0 - smoothstep(0.54, 0.74, vRailHeight));
  float wear = 0.68 + railDetail.b * 0.22 + 0.56 * vRailAge - 0.42 * chalk;
  // Faded green above the buried sleeve, where damp moss collects.
  float tarnish = smoothstep(0.11, 0.22, vRailHeight) * (1.0 - smoothstep(0.24, 0.44, vRailHeight));
  wear *= 1.0 - 0.36 * tarnish;
  // Fewer sky directions reach the crook and the underside of the
  // brace collar. The inner post curves backwards; the outer one also
  // carries a lower rail. Both coordinates follow the local grade.
  float postShade = smoothstep(0.77, 1.02, vRailHeight);
  float braceBelow = vRailHeight - (uBrace.x - 0.062);
  postShade += 0.77 * (1.0 - smoothstep(0.0, 0.11, abs(braceBelow)));
  postShade += uBrace.y * 0.94 * (1.0 - smoothstep(0.0, 0.15, abs(vRailHeight - 0.51)));
  postShade = min(1.0, postShade) * (1.0 - vBeam);
  vec3 paint = mix(uPostColor * wear * (1.0 - 0.45 * postShade), diffuseColor.rgb, vBeam);
  // Rain runs out from under the clamp, leaving a dull strip against
  // the greener paint of the upright. Keep the crown of the rail cleaner.
  float runOff = (1.0 - vBeam) * (1.0 - smoothstep(0.01,0.31,abs(braceBelow)));
  float chalking = (0.084 + 0.145 * underside) * vBeam + 0.24 * runOff;
  paint *= 1.0 - chalk * chalking;
  // The low frequencies of the streak texture survive even when each
  // pipe covers only a few pixels. Mineral deposits build up on the
  // sheltered side of a clamp, then streak down the side facing the track.
  float deposit = smoothstep(0.038, 0.133, railDetail.r);
  float film = texture(uRailDetail, railCoord * vec3(0.39, 0.88, 0.31)).r;
  float patina = smoothstep(0.054, 0.118, film);
  float trackFace = smoothstep(-0.045,0.045,vRailAcross);
  float skirt = smoothstep(0.15,0.77,underside);
  float stain = deposit * (0.52 + 0.28 * skirt + 0.20 * trackFace);
  float weathering = vRailAge * (0.30 + 0.22 * underside) + 0.53 * stain + 0.38 * patina;
  float bleed = (1.0 - smoothstep(0.056, 0.19 + 0.28 * deposit, toClamp))
    * (0.23 + 0.77 * skirt) * (0.26 + 0.74 * vRailAge) * vBeam;
  paint *= mix(vec3(1.0), uBeamTint * mix(vec3(1.0), vec3(0.61,0.56,0.43), weathering), vBeam);
  paint *= vec3(1.0) - vec3(0.18,0.24,0.33) * bleed;
  paint *= 1.0 - (1.0 - vBeam) * 0.34 * patina;
  float undersideRail = 1.0 - smoothstep(0.60, 0.74, vRailHeight);
  paint *= mix(vec3(1.0), vec3(0.63, 0.68, 0.61), undersideRail * vBeam);
  // The sleeve itself is fitted to the ground with the stay. Mud wicked
  // up the paint leaves an irregular edge above it, not a second lip at
  // a fixed height relative to the rail.
  float aa = 0.003 + 0.55 * fwidth(vRailHeight);
  float tide = 0.048 + 0.085 * deposit + 0.095 * patina + 0.056 * uWetness;
  float residue = (1.0 - smoothstep(tide-0.043-aa, tide+0.061+aa, vRailHeight)) * (1.0-vBeam);
  // Dust sits in the turned edges of the green sleeve. The wider
  // front stays chalky above the mud line, even on a shaded bend.
  float sleeveEdge = smoothstep(0.045, 0.063 + 0.74 * seamWidth, abs(vRailAlong));
  paint *= 1.0 - sleeve * sleeveEdge * (0.13 + 0.23 * patina);
  paint = mix(paint, vec3(0.080,0.088,0.036), residue * 0.76);
  vec3 railColor = paint * (1.0 - (0.09 + underside * 0.14) * railGrime);
  railColor *= 1.0 - (0.26 + 0.23 * underside) * joint - 0.43 * gasket + 0.23 * flange - 0.29 * foot;
  railColor *= mix(vec3(1.0), vec3(0.34, 0.46, 0.35) + 0.23 * vBeam, underside * underside);
  railColor *= 1.0 - vBeam * (0.08 + 0.10 * underside);
  railColor = mix(railColor, vec3(0.22, 0.15, 0.09), clamp(railMud, 0.0, 0.9));
  // 擦れて塗装の下の灰色の地が見える
  railColor = mix(railColor, vec3(0.28, 0.29, 0.27), railScuff * (0.19 + 0.48 * vBeam));
  diffuseColor.rgb = railColor * (0.72 + 0.28 * vRailCoverage);
`;

const RAIL_ROUGHNESS = /* glsl */ `
  roughnessFactor = clamp(roughnessFactor + 0.13 * (1.0 - vBeam) + 0.18 * sleeve + 0.11 * railGrime + 0.36 * railMud
    + 0.09 * vRailAge + 0.18 * chalk + 0.14 * joint + 0.14 * stain - 0.11 * uWetness, 0.23, 1.0);
`;

const RAIL_REFLECTION = /* glsl */ `
  // A soft sky reflection rolls over the crown of the painted pipe.
  // Broaden it as the tube recedes and let grime break up the sheen.
  vec3 viewRay = normalize(vRailWorld - cameraPosition);
  vec3 skyRay = reflect(viewRay, tubeNormal);
  // Use only the geometric normal for the footprint. The relief normal
  // already includes derivatives and cannot itself be differentiated.
  float skyWidth = 0.18 + 0.36 * fwidth(reflect(viewRay, normalize(vRailNormal)).y);
  float skyBand = 1.0 - smoothstep(0.0, skyWidth, abs(skyRay.y - 0.39));
  float gloss = (1.0 - roughnessFactor) * (1.0 - 0.65 * railGrime) * (1.0 - 0.65 * joint);
  // The bright horizon runs along the crown; the shadowed third reflects
  // the darker turf. Keep the reflection off the gasket and the sockets.
  float horizon = smoothstep(-skyWidth, skyWidth, skyRay.y);
  // On the upright the shadow of the sleeve extends past the immediate
  // contact patch. Let the lower post reflect the darker grass beneath it.
  outgoingLight -= totalSpecular * (1.0 - vBeam) * (0.23 + 0.14 * sleeve);
  outgoingLight *= 1.0 - 0.28 * postShade - (0.18 - 0.13 * sleeve) * foot - 0.13 * runOff;
  outgoingLight *= 1.0 - vBeam * (0.037 + 0.12 * joint + 0.13 * weathering + 0.31 * stain + 0.14 * patina);
  outgoingLight *= mix(vec3(1.0), vec3(0.71, 0.79, 0.69), vBeam * (1.0 - horizon));
  // A scuffed tube loses the sky highlight first, particularly where
  // dirt runs out of a fitting. A broad strip of turf remains visible
  // in the downward reflection on the shaded side of the rail.
  float clearCoat = gloss * vRailCoverage * (1.0 - 0.72 * stain) * (1.0 - bleed);
  float grazing = 1.0 - clamp(-dot(viewRay, tubeNormal), 0.0, 1.0);
  // Across the upright the satin finish scatters the environment
  // reflection. Keep the extra polished lobe on the vinyl tube.
  clearCoat *= mix(0.23 + 0.46 * grazing, 1.0, vBeam);
  vec3 reflected = mix(vec3(0.105,0.153,0.054),uSkyHorizon,horizon);
  outgoingLight += reflected * (0.066 + 0.21 * grazing * grazing) * clearCoat * (1.0 - postShade);
  outgoingLight += mix(uSkyHorizon, vec3(1.0), 0.52) * skyBand * clearCoat
    * (0.089 + 0.132 * vBeam) * (0.18 / skyWidth) * (1.0 - postShade);
  // White vinyl picks up diffuse light across the whole lower arc.
  // Keep the dark return confined to the seam and its mounting saddle.
  vec3 bounce = postBounce(skyRay.y, vRailAge, 1.0 - foot, grazing) * (1.0 - 0.54 * postShade - 0.81 * foot);
  // The matte sleeve scatters the green reflected off the verge.
  bounce = mix(bounce, 0.77 * bounce + uPostColor * (0.082 + 0.076 * foot), sleeve);
  // A distant inner rail gathers the bright crown and the underside
  // into one pixel. Resolve the two lobes separately in the close pass.
  vec3 skyFill = mix(vec3(0.98, 0.986, 1.0), uSkyHorizon, 0.2);
  float unresolved = smoothstep(0.0025, 0.0090, aa);
  float fill = (0.085 + 0.225 * unresolved) * (1.0 - uBrace.y) * (1.0 - 0.68 * joint);
  fill *= mix(1.0 - 0.84 * underside, 1.0, unresolved);
  vec3 vinyl = (skyFill * fill + vec3(0.099, 0.108, 0.096) * underside)
             * (1.0 - 0.32 * stain - 0.24 * patina) * (1.0 - 0.64 * joint);
  outgoingLight += mix(bounce, vinyl, vBeam) * (1.0 - 0.54 * railMud) * vRailCoverage;
`;

const RAIL_NORMAL = /* glsl */ `
  {
    // Keep defects at paint scale. Fade the resulting normal, not its
    // height, to avoid differentiating the screen-space footprint twice.
    float railFine = 1.0 - clamp(length(fwidth(railCoord)) * 40.0, 0.0, 1.0);
    vec3 n = normalize(vRailNormal) * faceDirection;
    float relief = railDetail.a * 0.004 + enamel.a * 0.0018;
    vec3 railNormal = normalize(mix(n, bumpNormal(vRailWorld, n, relief), railFine));
    // Slight flattening of the vinyl cover beside the fastening and
    // shallow ripples in the glossy skin. Leave the connected geometry
    // itself untouched so this cannot open a gap at a junction.
    vec3 upSlope = vec3(0.0, 1.0, 0.0) - n * n.y;
    float ripple = 0.095 * (deposit - 0.5) + 0.038 * chalk - 0.16 * bleed;
    railNormal = normalize(railNormal + vBeam * ripple * upSlope * vRailCoverage);
    tubeNormal = railNormal * faceDirection;
    normal = normalize((viewMatrix * vec4(railNormal, 0.0)).xyz);
  }
`;

const createRailPaintMaterial = (
  uniforms: CourseUniforms,
  detail: THREE.Data3DTexture,
  color: THREE.Color,
  inner: boolean
) => {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.045 });
  const height = { value: 720 };
  const viewport = new THREE.Vector4();
  material.onBeforeRender = renderer => {
    height.value = Math.max(1, renderer.getCurrentViewport(viewport).w);
  };
  const varyings = /* glsl */ `
    centroid varying vec3 vRailWorld;
    centroid varying vec3 vRailNormal;
    centroid varying float vRailHeight;
    centroid varying float vRailCoverage;
    centroid varying float vRailAlong;
    centroid varying float vRailAcross;
    varying float vBeam;
    varying float vRailAge;
  `;
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, {
      uBeamTint: { value: new THREE.Color(inner ? "#faf9f3" : "#b3c9b6") },
      uBrace: { value: new THREE.Vector2(railStayProfile(inner).top, inner ? 0 : 1) },
      uPostColor: { value: inner ? innerPostColor : RAIL_POST_COLOR },
      uRailDetail: { value: detail },
      uRailViewport: height,
      uRailFrame: { value: railTextureFrame },
    });
    shader.vertexShader =
      varyings +
      "attribute vec2 aTube;\nuniform float uRailViewport;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", RAIL_VERTEX);
    shader.fragmentShader =
      varyings +
      `
        uniform sampler3D uRailDetail;
        uniform mat3 uRailFrame;
        uniform vec3 uPostColor;
        uniform vec3 uBeamTint;
        uniform vec2 uBrace;
        // Average the gasket and rim separately over the projected
        // pixel. Narrow bands lose contrast as their footprint grows.
        float railBand(float delta, float radius, float footprint) {
          float edge = radius + footprint - abs(delta);
          return min(1.0, radius / footprint) * smoothstep(0.0, 2.0 * min(radius, footprint), edge);
        }
      ` +
      COURSE_UNIFORMS_GLSL +
      POST_BOUNCE +
      BUMP_GLSL +
      shader.fragmentShader
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + RAIL_COLOR)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\n" + RAIL_ROUGHNESS)
        .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\n" + RAIL_NORMAL)
        .replace("#include <opaque_fragment>", RAIL_REFLECTION + "\n" + RAIL_OUTPUT);
  };
  return material;
};

// Shape a softly squared cover on the existing rings of the inner
// upright. Its silhouette stays the same in the depth and colour passes.
function fitInnerSleeve(geometry: THREE.BufferGeometry, tube: THREE.BufferAttribute) {
  const p = geometry.getAttribute("position"),
    n = geometry.getAttribute("normal");
  const normal = new THREE.Vector3();
  const shoulder = 0.59,
    neck = 0.74;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i),
      coreRadius = -tube.getY(i);
    if (coreRadius <= 0 || y >= neck) continue;
    // Taper back to the original tube before the clamp on the bend.
    const t = Math.max(0, (y - shoulder) / (neck - shoulder));
    const wrap = 1 - t * t * (3 - 2 * t);
    const thickness = innerPostRadius - coreRadius;
    const build = thickness * wrap;
    normal.fromBufferAttribute(n, i);
    const { x: nx, y: ny, z: nz } = normal;
    // Broader across the rail than along it. Flatten the central
    // panels and retain a rounded return at each corner.
    p.setXYZ(
      i,
      p.getX(i) + nx * build * (1.46 - 0.63 * nx * nx),
      y + ny * build,
      p.getZ(i) + nz * build * (1.78 - 0.61 * nz * nz)
    );
    // The derivative of the taper tilts the highlight up at the shoulder.
    const slope = (6 * t * (1 - t) * thickness) / (neck - shoulder);
    normal.set(nx * (1 - 0.59 * wrap * (1 - nx * nx)), ny + slope, nz * (1 - 0.68 * wrap * (1 - nz * nz))).normalize();
    n.setXYZ(i, normal.x, normal.y, normal.z);
    tube.setY(i, -(coreRadius + build));
  }
}

export interface RailLayout {
  inner: THREE.Matrix4[];
  outer: THREE.Matrix4[];
  turf?: THREE.Matrix4[];
  dirt?: THREE.Matrix4[];
}

/** 汚れと傷の 3D テクスチャ。柵は距離を変えるたびに組み直すので、環境を破棄するまで同じものを使う */
let railDetail: THREE.Data3DTexture | null = null;
export const releaseRailDetail = () => {
  railDetail?.dispose();
  railDetail = null;
};

/**
 * glb の柵を並べる。ノードが欠けていたら例外にして、呼び出し側で手続き生成の柵のままにする。
 * glb の区間は「走路が +Z 側」で作ってあるので、走路が -Z 側にある内ラチは Y 軸まわりに半回転させて置く
 */
export const createModelRails = (
  gltf: GLTF,
  uniforms: CourseUniforms,
  layout: RailLayout,
  groundLevel: (x: number, z: number, skip?: TrackSurface) => number,
  bladeAtlas: THREE.Texture
) => {
  const group = new THREE.Group();
  const turf = new THREE.Group(),
    dirt = new THREE.Group();
  if (layout.turf?.length) group.add(turf);
  if (layout.dirt?.length) group.add(dirt);
  const detail = (railDetail ??= createVolumeTexture("rail"));
  const disposables: Array<{ dispose: () => void }> = [];
  const stay = createStayMaterials(uniforms, bladeAtlas, detail);
  const projection = new RailShadow(uniforms.uSunDir.value);
  const turfShade = new RailShadow(uniforms.uSunDir.value),
    dirtShade = new RailShadow(uniforms.uSunDir.value);
  disposables.push(stay.paint, stay.depth);
  const sides = [
    { node: "InnerRailSegment", matrices: layout.inner },
    { node: "OuterRailSegment", matrices: layout.outer },
  ];
  for (const side of sides) {
    const segment = takeNode(gltf, side.node);
    if (!segment?.parts.length) throw new Error(`rails.glb: ${side.node} not found`);
    // A camera covering ten metres of home straight must not submit every
    // post on the far side of the oval, or draw their shadows again.
    const inner = side.node === "InnerRailSegment";
    const sectors = new Map<string, { parent: THREE.Group; matrices: THREE.Matrix4[] }>();
    function addSectors(matrices: THREE.Matrix4[], parent: THREE.Group) {
      for (const matrix of matrices) {
        const x = Math.floor(matrix.elements[12] / 195),
          z = Math.floor(matrix.elements[14] / 195);
        const key = `${parent.id},${x},${z}`;
        let sector = sectors.get(key);
        if (!sector) sectors.set(key, (sector = { parent, matrices: [] }));
        sector.matrices.push(matrix);
      }
    }
    addSectors(side.matrices, group);
    if (inner && layout.turf) addSectors(layout.turf, turf);
    if (!inner && layout.dirt) addSectors(layout.dirt, dirt);
    const top = inner ? 1.037 : 1.045;
    const stayGeometry = createRailStay(inner);
    disposables.push(stayGeometry);
    for (const { matrices, parent } of sectors.values()) {
      const skip = parent === turf ? "dirt" : parent === dirt ? "turf" : undefined;
      const verge = (x: number, z: number) => groundLevel(x, z, skip);
      const supports = railStayTransforms(inner, matrices, verge, skip);
      (parent === turf ? turfShade : parent === dirt ? dirtShade : projection).add(inner, matrices, supports, verge);
      if (!supports.length) continue;
      const mesh = new THREE.InstancedMesh(stayGeometry, stay.paint, supports.length);
      mesh.customDepthMaterial = stay.depth;
      supports.forEach((m, i) => mesh.setMatrixAt(i, m));
      mesh.receiveShadow = mesh.castShadow = true;
      mesh.computeBoundingSphere();
      cullStaticBatch(mesh, 0.14);
      parent.add(mesh);
      disposables.push(mesh);
    }
    for (const part of segment.parts) {
      if (part.materialName === "RailWhite") {
        const positions = part.geometry.getAttribute("position");
        const tube = new THREE.Float32BufferAttribute(positions.count * 2, 2);
        for (let i = 0; i < positions.count; i++) {
          tube.setXY(i, 0, -0.041);
          const x = positions.getX(i),
            y = positions.getY(i),
            z = positions.getZ(i);
          // The plate is embedded in the sloping verge below track zero.
          if (y < 0.006) positions.setY(i, -RAIL_POST_DEPTH);
          if (Math.min(Math.abs(x), Math.abs(x - 3)) > 0.001) continue;
          // The bent uprights also have x=0 vertices near the tube. Only
          // vertices on the actual elliptical section belong to the beam.
          const r = Math.hypot((y - top) / (inner ? 0.063 : 0.055), z / (inner ? 0.057 : 0.055));
          if (Math.abs(r - 1) < 0.001) tube.setXY(i, top, inner ? 0.06 : 0.055);
          else if (!inner && Math.abs(Math.hypot(y - LOWER_AXIS, z) - 0.034) < 0.0001) tube.setXY(i, LOWER_AXIS, 0.034);
        }
        if (inner) fitInnerSleeve(part.geometry, tube);
        part.geometry.setAttribute("aTube", tube);
      } else if (part.materialName === "RailBase") {
        // The upper saddle is just wider than the painted pipe. Its
        // dark edge sits in the gasket shaded at 55 mm above.
        const position = part.geometry.getAttribute("position");
        for (let i = 0; i < position.count; i++) {
          const y = position.getY(i);
          if (y < 0.012) position.setY(i, y < 0 ? -RAIL_POST_DEPTH - 0.01 : -0.068);
          else position.setX(i, Math.sign(position.getX(i)) * 0.05);
        }
      }
      const material =
        part.materialName === "RailWhite"
          ? createRailPaintMaterial(uniforms, detail, part.color, inner)
          : railHardware(uniforms, top, inner);
      disposables.push(part.geometry, material);
      // The embedded feet extend below the bounds in the original GLB.
      part.geometry.computeBoundingBox();
      for (const { matrices, parent } of sectors.values()) {
        const mesh = new THREE.InstancedMesh(part.geometry, material, matrices.length);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
        mesh.computeBoundingSphere();
        if (mesh.boundingSphere) mesh.boundingSphere.radius += 0.1;
        cullStaticBatch(mesh, 0.14);
        parent.add(mesh);
        disposables.push(mesh);
      }
    }
  }
  const shade = projection.bind(uniforms, turfShade, dirtShade);
  if (shade) disposables.push(shade);
  const setTurf = (active: boolean) => {
    turf.visible = active;
    dirt.visible = !active;
    shade?.setTurf(active);
  };
  setTurf(false);
  return { group, setTurf, dispose: () => disposables.forEach(d => d.dispose()) };
};
