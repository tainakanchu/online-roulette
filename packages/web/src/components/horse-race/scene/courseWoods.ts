import * as THREE from "three";
import { racePlantings } from "./infieldLayout";
import { NOISE3D_GLSL, noise3DUniform } from "./noise3d";
import { canopyExposure } from "./sceneryShade";
import { COURSE_UNIFORMS_GLSL, WIND_GLSL, type CourseUniforms } from "./surfaceCommon";
import { LEAF_EDGE_GLSL, TREE_CROWN_GLSL } from "./treeCrown";
import { cullRow } from "./viewCulling";

/**
 * Limits of a crown one unit wide and high, here and in the skyline of trees.ts. The card turns to face
 * the lens, bulges towards it and gets the relief of TREE_CROWN_GLSL. Only the gusts come on top.
 */
export const CROWN_BOUNDS = new THREE.Box3(new THREE.Vector3(-0.7, -0.1, -0.7), new THREE.Vector3(0.7, 1.3, 0.7));

// Each branch has a fixed position on the tree. Only the leafy sprays turn
// towards the lens, so the structure has parallax in a travelling shot.
function foliageMaterial(atlas: THREE.Texture, uniforms: CourseUniforms) {
  const material = new THREE.MeshBasicMaterial({
    map: atlas,
    alphaTest: 0.32,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms, noise3DUniform());
    shader.vertexShader =
      COURSE_UNIFORMS_GLSL +
      WIND_GLSL +
      TREE_CROWN_GLSL +
      `
      attribute vec4 spray;
      attribute vec2 canopySun;
      varying vec3 vTint;
      varying vec4 vTip;
      varying float vCrown;
    ` +
      shader.vertexShader
        .replace(
          "#include <uv_vertex>",
          `
        #include <uv_vertex>
        float lateral = step(4.0, spray.x);
        float tile = spray.x - 4.0 * lateral;
        float roadside = step(1.0, abs(spray.y));
        float seed = abs(spray.y) - roadside;
        float underwood = roadside * step(spray.y, 0.0);
        vCrown = max(roadside, step(0.0, spray.y));
        float swing = fract(seed * 41.8);
        float u = mix(uv.x, 1.0 - uv.x, step(0.5, swing));
        // Keep the whole crown on the main stem. Draw lateral sprays from
        // either shoulder of the crown so they do not grow duplicate trunks.
        // Include all the hanging tips. Cropping the atlas level with
        // the first fork left a straight cut through the lower leaves.
        float low = tile == 3.0 ? 0.052 : 0.127;
        float high = tile == 3.0 ? 0.992 : 0.884;
        vec2 sampleUV = vec2(mix(0.006, 0.994, u), mix(low, high, uv.y));
        if (lateral > 0.0) {
          float edge = tile == 3.0 ? 0.08 : 0.006;
          float limb = mix(edge, 0.53 + 0.16 * swing, u);
          sampleUV = vec2(seed < 0.5 ? limb : 1.0 - limb, mix(0.33 + 0.11 * swing, high, uv.y));
        }
        vMapUv = (vec2(mod(tile, 2.0), 1.0 - floor(tile * 0.5)) + sampleUV) * 0.5;
      `
        )
        .replace(
          "#include <project_vertex>",
          `
        mat4 world = modelMatrix * instanceMatrix;
        vec3 p = world[3].xyz;
        vec2 dir = normalize(cameraPosition.xz - p.xz + vec2(0.001, 0.0));
        vec2 right = vec2(dir.y, -dir.x);
        vec2 size = vec2(length(world[0].xyz), length(world[1].xyz));
        vec2 c = uv * 2.0 - 1.0;
        vTip = vec4(c, lateral, seed + roadside);
        vec3 lobe = crownRelief(uv, seed) * (0.83 * vCrown - 0.33 * underwood);
        // Different stems win the light on successive shrubs. Bend the
        // exposed side in a branch's frame, keeping its roots in place.
        float leader = sin(4.38 * c.x + 17.3 * seed) + 0.47 * cos(6.4 * c.x + 31.7 * seed);
        lobe.y += roadside * (0.015 + 0.019 * underwood) * leader * uv.y * uv.y;
        lobe.z += 0.46 * leader * underwood;
        float mound = max(0.0, 1.0 - dot(c, c) * 0.74) * (1.0 + 0.34 * lobe.z);
        float curl = sin(uv.x * 8.0 + seed * 17.0) * (0.075 - 0.034 * vCrown);
        float taper = (tile == 3.0 ? 0.21 : 0.08) * uv.y * uv.y;
        // Only the foliage bows out from the branch. Keep the trunk
        // pinned at the fork when the camera sees it from another side.
        float bow = mix(smoothstep(0.0, 0.39, uv.y), 1.0, lateral);
        p.xz += right * size.x * (0.5 * c.x * (1.0 - taper) + (swing - 0.5) * uv.y * 0.17 + lobe.x)
              + dir * (size.x * 0.22 * mound * bow);
        p.y += size.y * (uv.y * (0.97 + curl) + lobe.y + c.x * (seed - 0.5) * (0.21 * uv.y + 0.16 * lateral));
        // A gust travels through adjoining trees. The finer branches have
        // a shorter natural period and move more than a central crown.
        float wave = 0.60 * windStrength(p.xz) + 0.16 * sin(uTime * 1.8 + seed * 33.0);
        p.xz += uWindDir * uWindStrength * (size.y * 0.035 + 0.08) * wave * uv.y;
        vec2 n = right * c.x + dir * mound;
        vec3 normalWS = normalize(vec3(n.x, c.y + 0.2 + 0.36 * lobe.z, n.y));
        float light = max(0.0, dot(normalWS, uSunDir));
        // Lower branches sit in the shade of the outer crown. The soft
        // falloff keeps separate sprays from reading as flat cutouts.
        // Leaves over open lawn receive reflected skylight from below,
        // even when direct sunlight cannot penetrate the canopy.
        float sky = 0.54 + 0.35 * smoothstep(0.05, 0.92, uv.y);
        float transmission = max(0.0, -dot(dir, uSunDir.xz)) * max(0.0, 1.0 - mound);
        vec3 tint = mix(vec3(0.58, 0.80, 1.01), vec3(1.16, 1.08, 0.78), spray.z);
        // Interpolate the sun exposure baked at the branch and at its
        // highest leaves. The shaded interior still receives skylight.
        vec2 base = world[3].xz;
        float gap = 0.5 + 0.29 * sin(dot(base, vec2(0.29, 0.47)))
                        + 0.21 * sin(dot(base, vec2(-0.83, 0.31)) + 1.7 * c.y);
        float open = mix(canopySun.x, canopySun.y, smoothstep(0.12, 0.91, uv.y));
        float sunlit = (0.67 * light + 0.32 * transmission) * (1.0 - uCloudCover) * open;
        vec3 indirect = vec3(0.85, 0.95, 1.07) * sky * (0.72 + 0.33 * open + 0.22 * (gap - 0.5));
        vec3 direct = vec3(1.22, 1.08, 0.83) * sunlit * (0.39 + 1.25 * gap) * (1.0 + 0.44 * lobe.z);
        vTint = tint * spray.w * (indirect + direct);
        vTint *= mix(vec3(1.0), vec3(0.88, 0.89, 0.93), uWetness);
        vec4 mvPosition = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
      `
        );
    shader.fragmentShader =
      NOISE3D_GLSL +
      "varying vec3 vTint;\nvarying vec4 vTip;\nvarying float vCrown;\n" +
      shader.fragmentShader.replace("#include <alphatest_fragment>", LEAF_EDGE_GLSL).replace(
        "#include <color_fragment>",
        `
        #include <color_fragment>
        // Fade the cut edges of lateral sprays before their atlas
        // boundary. Leave the full central stem connected at the base.
        float fringe = min(0.16, diffuseColor.g);
        float edge = dot(vTip.xy, vTip.xy) * vTip.z;
        // Round the shoulders of the central crown. Dark gaps between
        // leaves reach further in than the sunlit tips beside them.
        vec2 curve = vTip.xy * vTip.xy;
        float rim = max(abs(vTip.x) + 0.24 * curve.y, vTip.y + 0.16 * curve.x);
        diffuseColor.a *= 1.0 - smoothstep(0.44, 0.84, edge - fringe);
        diffuseColor.a *= 1.0 - vCrown * smoothstep(0.77, 0.97, rim - 0.54 * fringe);
        // Fade the short photographed stump into the solid branch.
        // A light gap should show the trunk, not a second flat one.
        float stump = 1.0 - smoothstep(0.09, 0.18, abs(vTip.x));
        float foot = vTip.y - 0.29 * stump + 0.49 * fringe;
        diffuseColor.a *= 1.0 - vCrown * (1.0 - vTip.z) * (1.0 - smoothstep(-0.96, -0.79, foot));
        // At high magnification the atlas runs out of detail below the
        // canopy. Part small clusters of leaves in branch space so gaps
        // follow the wind. Fade out before they fall below a pixel.
        vec2 dx = dFdx(vTip.xy), dy = dFdy(vTip.xy);
        float fine = (1.0 - smoothstep(0.006, 0.021, max(length(dx), length(dy))))
          * (1.0 - smoothstep(-0.65, 0.36, vTip.y)) * vCrown;
        // Keep narrow shafts of daylight between roadside trees and
        // the lower growth. Break up the upper silhouette with larger
        // sprays which can still be resolved in a wide broadcast shot.
        float outer = step(1.0, vTip.w);
        float spraySize = max(length(dx), length(dy));
        float margin = max(rim, 0.14 + 0.82 * edge);
        float gaps = outer * smoothstep(0.24, 0.94, margin)
          * (1.0 - smoothstep(0.046, 0.17, spraySize));
        if (fine + gaps > 0.0) {
          // Break up the hanging skirt into tapering sprays. The smaller
          // lateral branches cover a shorter width in metres for the
          // same UV span, so keep their individual leaves the same size.
          mat2 scale = mat2(4.8, 1.4, -1.7, 5.6) * mix(1.0, 0.57, vTip.z) * (1.0 - 0.69 * outer);
          vec3 needle = textureGrad(uNoise3D, vec3(scale * vTip.xy, vTip.w),
            vec3(scale * dx, 0.0), vec3(scale * dy, 0.0)).rgb;
          float tips = smoothstep(0.26, 0.72, 0.28 * needle.r + 0.55 * needle.g + 0.17 * (1.0 - needle.b));
          diffuseColor.a *= mix(1.0, min(1.0, 0.09 + 1.54 * tips), fine);
          diffuseColor.rgb *= 1.0 + (tips - 0.5) * fine * 0.91;
          diffuseColor.a *= 1.0 - min(1.0, 1.32 * gaps) * (1.0 - smoothstep(0.12, 0.44, tips));
          diffuseColor.rgb *= 1.0 + (tips - 0.52) * gaps * 1.08;
        }
        diffuseColor.rgb *= vTint;
        diffuseColor.rgb += vec3(0.005, 0.009, 0.007) * vCrown * (0.48 + 5.0 * fringe);`
      );
  };
  return material;
}

// Use the existing mipmapped volume on the timber only. Bark coordinates
// follow each branch and meet across the longitudinal seam of the mesh.
function barkMaterial() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.96, vertexColors: true });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, noise3DUniform());
    const bark = "centroid varying vec3 vBark; centroid varying float vRootRise;\n";
    shader.vertexShader =
      "attribute float soilLevel;\n" +
      bark +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vRootRise = (instanceMatrix * vec4(position, 1.0)).y - soilLevel;
      vec3 base = instanceMatrix[3].xyz;
      float along = uv.y * length(instanceMatrix[1].xyz);
      vBark = vec3(position.xz * 0.58 + base.xz * 0.16 + vec2(0.048, -0.04) * sin(along * 4.2),
        base.y * 0.31 + along * 0.47);`
      );
    shader.fragmentShader =
      bark +
      NOISE3D_GLSL +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
      #include <color_fragment>
      vec3 bark = noise3(vBark).rgb;
      float ridge = 0.41 * bark.r + 0.36 * bark.g + 0.23 * (1.0 - bark.b);
      diffuseColor.rgb *= 0.42 + 1.06 * smoothstep(0.25, 0.71, ridge);
      // Patches of pale lichen scatter light in the sheltered creases.
      diffuseColor.rgb += vec3(0.046, 0.054, 0.031) * smoothstep(0.61, 0.86, bark.r + 0.31 * (bark.g - 0.5));
      float clear = smoothstep(0.04, 0.31, vRootRise + 0.19 * (ridge - 0.5));
      diffuseColor.rgb *= mix(vec3(0.19, 0.24, 0.15), vec3(1.0), clear);`
      );
  };
  return material;
}

/** The middle distance is visible above the hedge through most of the back
 * straight. Keep the timber and all layers of foliage to two draw calls. */
export function createCourseWoods(
  atlas: THREE.Texture,
  uniforms: CourseUniforms,
  detailed: boolean,
  groundAt: (x: number, z: number) => number
) {
  const group = new THREE.Group();
  const foliage = foliageMaterial(atlas, uniforms);
  const bark = barkMaterial();
  const limb = new THREE.CylinderGeometry(0.64, 1, 1, detailed ? 8 : 6, 2, true);
  // Darken the root flare and the junction of each fork. A shallow
  // longitudinal ridge catches sunlight on just one face of the bark.
  const uv = limb.getAttribute("uv");
  const stem = limb.getAttribute("position");
  const grain = new THREE.BufferAttribute(new Float32Array(uv.count * 3), 3);
  for (let i = 0; i < uv.count; i++) {
    const angle = 2 * Math.PI * uv.getX(i);
    const rise = uv.getY(i);
    const rib = Math.sin(3 * angle + rise) + 0.62 * Math.cos(2 * angle - rise);
    const bulge = 1 + 0.073 * rib * (1 - 0.53 * rise);
    stem.setX(i, stem.getX(i) * bulge);
    stem.setZ(i, stem.getZ(i) * bulge);
    const light = (0.77 + 0.18 * rise + 0.12 * Math.sin(Math.PI * rise)) * (1 + 0.16 * rib);
    grain.setXYZ(i, light, light * 0.97, light * 0.93);
  }
  limb.setAttribute("color", grain);
  const crown = new THREE.PlaneGeometry(1, 1, detailed ? 4 : 2, 3).translate(0, 0.5, 0);
  const trees = racePlantings();
  const exposure = canopyExposure(trees, uniforms.uSunDir.value, groundAt);
  const tall = trees.filter(tree => !tree.shrub).length;
  const forks = detailed ? 3 : 2;
  const roadsideCount = trees.filter(tree => tree.roadside).length;
  const stems = new THREE.InstancedMesh(limb, bark, tall * (2 + forks) + roadsideCount * (1 + forks));
  const soilLevel = new Float32Array(stems.count);
  limb.setAttribute("soilLevel", new THREE.InstancedBufferAttribute(soilLevel, 1));
  const skirts = trees.filter(tree => tree.skirt).length;
  const sprays = new THREE.InstancedMesh(crown, foliage, trees.length + tall * forks + skirts);
  const variety = new THREE.InstancedBufferAttribute(new Float32Array(sprays.count * 4), 4);
  crown.setAttribute("spray", variety);
  const canopySun = new THREE.InstancedBufferAttribute(new Float32Array(sprays.count * 2), 2);
  crown.setAttribute("canopySun", canopySun);
  const pose = new THREE.Object3D(),
    matrix = new THREE.Matrix4(),
    direction = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const wood = new THREE.Color();
  let index = 0,
    leaf = 0;
  let seed = 18272;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function branch(a: THREE.Vector3, b: THREE.Vector3, width: number, shade: number) {
    direction.subVectors(b, a);
    pose.position.lerpVectors(a, b, 0.5);
    pose.scale.set(width, direction.length() * 1.08, width);
    pose.quaternion.setFromUnitVectors(up, direction.normalize());
    pose.updateMatrix();
    stems.setMatrixAt(index, pose.matrix);
    stems.setColorAt(index++, wood.clone().multiplyScalar(shade));
  }
  function spray(
    tree: (typeof trees)[number],
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    tile: number,
    hue: number,
    light: number,
    shelter = 1,
    variation = random()
  ) {
    sprays.setMatrixAt(leaf, matrix.makeScale(w, h, w).setPosition(x, y, z));
    canopySun.setXY(
      leaf,
      exposure(tree, x, y + 0.15 * h, z) * shelter,
      exposure(tree, x, y + 0.9 * h, z) * (0.75 + 0.25 * shelter)
    );
    // Keep the seed, layer (sign) and roadside planting (integer part)
    // in one attribute. The infield and the paddock keep their own cut.
    const seed = variation + (tree.roadside || tree.skirt ? 1 : 0);
    variety.setXYZW(leaf++, tile, tree.shrub ? -seed : seed, hue, light);
  }
  const root = new THREE.Vector3(),
    fork = new THREE.Vector3(),
    tip = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  for (const tree of trees) {
    const { x, z, height: h, shrub, roadside } = tree;
    const y = groundAt(x, z);
    const hue = random(),
      roll = random();
    if (shrub) {
      // Low, spreading clumps cover the exposed ground between larger trees.
      const spread = tree.skirt ? 0.76 + 0.46 * hue : 1;
      const rise = tree.skirt ? 0.89 + 0.35 * Math.cos(x * 0.17 + z * 0.31) ** 2 : 1;
      spray(
        tree,
        x,
        y - h * 0.24,
        z,
        h * (1.24 + random() * 0.63) * spread,
        h * (0.94 + 0.27 * roll) * rise,
        roll < 0.8 ? 1 : 3,
        hue,
        0.44 + 0.36 * random()
      );
      if (tree.skirt) {
        // Evergreen shoots grow towards the open bank, over the darker
        // stems. Use the local slope and a separate seed so neither
        // the base nor the random sequence of other trees can slide.
        const { x: bx, z: bz } = tree.skirt;
        const seed = Math.abs(Math.sin(x * 4.13 + z * 1.72));
        spray(
          tree,
          bx,
          groundAt(bx, bz) - h * 0.048,
          bz,
          h * (0.79 + 0.42 * hue),
          h * (0.39 + 0.32 * seed),
          roll < 0.3 ? 7 : 5,
          0.69 * hue + 0.26 * seed,
          0.65,
          0.72,
          seed
        );
      }
      continue;
    }
    const tile = roadside
      ? roll < 0.18
        ? 0
        : roll < 0.31
          ? 3
          : 1
      : roll < 0.07
        ? 0
        : roll < 0.13
          ? 2
          : roll < 0.71
            ? 1
            : 3;
    const open = roadside && tile !== 3;
    const leafHue = open && tile === 0 ? 0.08 + 0.2 * hue : hue;
    const w = h * (tile === 3 ? 0.56 + random() * 0.31 : 0.69 + random() * 0.43) * (open ? 0.86 : 1);
    const base = (tile === 3 ? 0.12 : open ? 0.36 : 0.21) + random() * 0.13;
    const radius = h * (0.013 + random() * 0.012) * (open ? 0.8 : 1);
    const slope = (random() - 0.5) * h * (tile === 3 ? 0.08 : 0.15);
    root.set(x, y - 0.24, z);
    fork.set(x + slope, y + h * base, z + slope * Math.sin(x + z));
    tip.lerpVectors(root, fork, 0.24);
    tip.x += 0.37 * radius * Math.sin(1.75 * x);
    tip.z += 0.37 * radius * Math.cos(1.75 * z);
    // The lower bole is in the shadow of its own crown. Neighbouring
    // trees shade the exposed side of the fork and its branches as well.
    wood.set(open ? "#574f44" : tile === 3 ? "#736655" : "#7d7262");
    const barkLight = 0.65 + 0.35 * exposure(tree, fork.x, fork.y, fork.z);
    // Keep the damp, shaded collar continuous over the two sections
    // of a short bole, even where the lower flare sinks into a bank.
    soilLevel.fill(y, index, index + 2 + forks + (open ? 1 + forks : 0));
    branch(root, tip, radius * 1.58, 0.6 * barkLight);
    root.copy(tip);
    branch(root, fork, radius, 0.82 * barkLight);
    // Replace the photographed trunk with the physical fork. Lower the
    // atlas by the cropped length while keeping the tree top in place.
    // Street trees rise above the box hedge. Expose the leader between
    // the lower forks and the crown, with daylight on either side.
    tip.copy(fork);
    const lead = open ? 0.115 + 0.033 * Math.sin(2.31 * x + z) : 0;
    if (open) {
      tip.x += slope * 0.84;
      tip.z += 0.045 * h * Math.cos(z);
      tip.y += h * lead;
      branch(fork, tip, radius * 0.66, 0.74 * barkLight);
    }
    const skirt = tile === 3 ? 0.16 : 0.081;
    spray(
      tree,
      tip.x,
      tip.y - h * skirt,
      tip.z,
      w * (open ? 0.82 : 0.93),
      h * (1 - base + skirt - lead),
      tile,
      leafHue,
      roadside ? 0.77 : 0.94
    );
    // Stagger the live branch tips around the trunk. Size differences and
    // independent wind phase make the silhouette distinct even for one species.
    const phase = random() * Math.PI * 2;
    for (let i = 0; i < forks; i++) {
      const a = phase + i * 2.27 + 0.38 * Math.sin(phase * 3 + i * 7.5);
      const r = w * (0.17 + 0.15 * random()) * (tile === 3 ? 1 - 0.18 * i : 1);
      const width = w * (0.33 + 0.29 * random());
      const rise = (1 - base) * h * ((open ? 0.27 : 0.22) + 0.16 * i + 0.105 * Math.sin(a));
      tip.set(fork.x + r * Math.cos(a), fork.y + rise, fork.z + r * Math.sin(a));
      const girth = radius * (0.35 + random() * 0.27);
      if (open) {
        // Each bough bends toward its own spray. Keep the junctions
        // fixed in world space while the wind moves the smaller leaves.
        elbow.lerpVectors(fork, tip, 0.52);
        elbow.y += 0.04 * h;
        elbow.x += 0.14 * r * Math.sin(a);
        elbow.z -= 0.14 * r * Math.cos(a);
        branch(fork, elbow, girth, 0.71 * barkLight);
        branch(elbow, tip, girth * 0.69, 0.86 * barkLight);
      } else {
        branch(fork, tip, girth, 0.71 * barkLight);
      }
      // The central crown screens the lower tips on its far side.
      const sun = uniforms.uSunDir.value;
      const facingSun = sun.x * Math.cos(a) + sun.z * Math.sin(a);
      const shelter = 0.32 + 0.68 * THREE.MathUtils.smoothstep(facingSun + 0.13 * i, -0.48, 0.48);
      spray(
        tree,
        tip.x,
        tip.y - h * (open ? 0.067 : 0.11),
        tip.z,
        width,
        h * (0.23 + 0.19 * random()) * (open ? 0.95 : 1),
        tile + 4,
        0.7 * leafHue + random() * 0.3,
        0.64 + 0.14 * i,
        shelter
      );
    }
  }
  stems.count = index;
  sprays.count = leaf;
  stems.computeBoundingSphere();
  sprays.computeBoundingSphere();
  // Neighbouring crowns run through one another, at the far end of the course
  // often at the same depth. Leave out what is not in the view, but never
  // change the order of the rest.
  crown.boundingBox = CROWN_BOUNDS;
  cullRow(stems, 0);
  cullRow(sprays, 1.5);
  group.add(stems, sprays);
  return {
    group,
    dispose() {
      for (const resource of [stems, sprays, crown, limb, bark, foliage]) resource.dispose();
    },
  };
}
