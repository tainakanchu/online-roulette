import * as THREE from "three";
import { attendantPhase } from "./gateStaffLayout";
import { GateContact } from "./gateContact";
import { attendantUniform } from "./gateUniform";
import { dressAttendant, elbowX } from "./gateGuide";
import { portraitLandmarks } from "./portraitLandmarks";
import { GateWalk } from "./gateWalk";
import { computeVertexNormals } from "./vertexNormals";

// Cross sections on each 256 x 512 tile, measured from the upper left.
// The final coordinate is the half-depth in metres. Separate leg volumes
// let the light reach the grass between the boots under an oblique sun.
type Section = [row: number, left: number, right: number, depth: number];
const legs: [Section[], Section[]] = [
  [
    [231, 78, 134, 0.102],
    [292, 76, 127, 0.099],
    [337, 79, 126, 0.091],
    [358, 75, 122, 0.09],
    [412, 73, 115, 0.081],
    [451, 74, 115, 0.079],
    [464, 75, 111, 0.072],
    [470, 76, 110, 0.07],
    [481, 76, 113, 0.074],
    [490, 78, 111, 0.112],
    [493, 77, 112, 0.115],
    [498, 77, 112, 0.115],
  ],
  [
    [231, 119, 174, 0.105],
    [292, 128, 177, 0.094],
    [342, 126, 171, 0.084],
    [363, 134, 175, 0.088],
    [414, 138, 177, 0.088],
    [451, 141, 179, 0.077],
    [464, 142, 181, 0.078],
    [470, 144, 178, 0.07],
    [481, 143, 179, 0.078],
    [490, 141, 178, 0.112],
    [493, 140, 179, 0.115],
    [498, 140, 179, 0.115],
  ],
];

const faceIndex = [2, 9, 15, 3, 9, 15, 2, 3, 15, 9, 3, 2, 9, 15, 3, 2];
const sides = 12;
const hip = 0.89,
  collar = 1.47;
interface Rig {
  waist: THREE.Bone;
  neck: THREE.Bone;
  sign: number;
  deck: boolean;
  phase: number;
  walk?: GateWalk;
  arms?: { upper: THREE.Bone; elbow: THREE.Bone }[];
  rest: THREE.Vector3;
  lookout: boolean;
  yaw: number;
}

/** One draw call for all attendants at the gate. The sun and the camera
 * see the same skeleton, clothing and orientation as the field runs by. */
export class GateAttendants extends THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> {
  private readonly rigs: Rig[] = [];
  private readonly feet: GateContact;

  constructor(atlas: THREE.Texture, stations: THREE.Matrix4[], portraits: THREE.Texture = atlas) {
    super(
      new THREE.BufferGeometry(),
      new THREE.MeshLambertMaterial({
        map: atlas,
        vertexColors: true,
        color: 0xd2d3d5,
        shadowSide: THREE.DoubleSide,
      })
    );
    this.name = "Nakayama gate attendants";
    // White rails bounce light back onto the shaded faces and uniforms.
    // Use the shaded albedo, including the boot and helmet occlusion.
    this.material.onBeforeCompile = shader => {
      shader.uniforms.uStaffFaces = { value: portraits };
      const guide = "centroid varying vec4 vGuide;\n";
      shader.vertexShader =
        guide +
        "attribute vec4 guide;\n" +
        shader.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\nvGuide = guide;");
      shader.fragmentShader =
        guide +
        "uniform sampler2D uStaffFaces;\n" +
        shader.fragmentShader.replace("#include <map_fragment>", attendantUniform).replace(
          "#include <aomap_fragment>",
          `
        #include <aomap_fragment>
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.37, 0.38, 0.40);
        if (vGuide.w > 4.5) {
          // Gloss follows the dome rather than a painted mark on the hat.
          vec3 view = normalize(vViewPosition);
          vec3 reflection = reflect(-view, normal);
          float sky = smoothstep(-0.12,0.48,(reflection*mat3(viewMatrix)).y);
          reflectedLight.indirectDiffuse += vec3(0.044,0.052,0.064)*sky;
          #if NUM_DIR_LIGHTS > 0
            float sun = pow(saturate(dot(reflection,directionalLights[0].direction)),22.0);
            reflectedLight.directDiffuse += vec3(0.42)*sun*length(reflectedLight.directDiffuse);
          #endif
        }
      `
        );
    };
    this.feet = new GateContact(stations.length * 3);
    this.add(this.feet);
    const pos: number[] = [],
      uv: number[] = [],
      faces: number[] = [],
      colors: number[] = [];
    const guide: number[] = [];
    const boneIds: number[] = [],
      weights: number[] = [];
    const root = new THREE.Bone();
    const bones = [root];
    const point = new THREE.Vector3();
    for (const [i, station] of stations.entries()) {
      const origin = new THREE.Vector3().setFromMatrixPosition(station);
      const deck = origin.y > 0.1;
      const sign = origin.z >= 0 ? 1 : -1;
      const rear = origin.x < -2.6 && !deck;
      const radio = !deck && !rear && sign < 0 && origin.x > 0;
      const phase = attendantPhase(i);
      const scale = 1 + 0.037 * Math.sin(phase);
      const widthScale = 1 + 0.055 * Math.cos(phase);
      const width = 0.00346 * widthScale;
      const height = 0.0035 * scale;
      const yaw = Math.atan2(station.elements[8], station.elements[10]);
      // Start with the handlers' feet already pointing to their wing.
      // In gate space this leaves two separate tracks for their boots.
      const facing = rear ? Math.PI * 0.5 - sign * 1.128 + 0.071 * Math.sin(phase) : yaw;
      const side = new THREE.Vector3(Math.cos(facing), 0, -Math.sin(facing));
      const out = new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing));
      const walk = rear ? new GateWalk(this.feet, this.feet.count, sign, phase) : undefined;
      this.feet.place(origin.x, origin.z, 1.25, 0.87, 0.27, 0, facing, origin.y);
      const waist = new THREE.Bone(),
        neck = new THREE.Bone();
      waist.position.copy(origin);
      waist.position.y += hip * scale;
      waist.rotation.set(0, facing, 0, "YXZ");
      neck.position.y = (collar - hip) * scale;
      (walk?.body ?? root).add(waist);
      waist.add(neck);

      const first = bones.length;
      bones.push(waist, neck);
      if (walk) {
        root.add(...walk.bones);
        bones.push(...walk.bones);
      }
      const arms = walk
        ? undefined
        : [-1, 1].map(side => {
            const upper = new THREE.Bone(),
              elbow = new THREE.Bone();
            upper.position.set(0.19 * side * widthScale, 0.44 * scale, 0);
            elbow.position.set((elbowX(side, phase) - side * 0.19) * widthScale, -0.211 * scale, -0.04 * scale);
            upper.add(elbow);
            waist.add(upper);
            return { upper, elbow };
          });
      if (arms) bones.push(...arms.map(a => a.upper), ...arms.map(a => a.elbow));
      this.rigs.push({ waist, neck, sign, deck, phase, walk, arms, rest: waist.position.clone(), yaw, lookout: radio });
      const scaleColor = rear ? 0.87 : 1;
      const [cx, cy, rx, lip] = portraitLandmarks[faceIndex[i % faceIndex.length]];
      dressAttendant(
        (x, y, z, tint, bone, weight, u, v, surface, row) => {
          point
            .copy(origin)
            .addScaledVector(side, x * widthScale)
            .addScaledVector(out, z * scale);
          pos.push(point.x, origin.y + y * scale, point.z);
          colors.push(tint.r * scaleColor, tint.g * scaleColor, tint.b * scaleColor);
          guide.push(u, v, row, surface);
          if (surface === 2) {
            // Keep the silhouette inside the actual photo of the jaw. The
            // neutral background just outside it must never touch the cheek.
            const jaw = 0.39 + 0.56 * THREE.MathUtils.smoothstep(y, 1.486, 1.555);
            uv.push((cx + jaw * rx * u) / 1254, 1 - (cy + Math.min(148, ((1.597 - y) * (lip - cy)) / 0.066)) / 1254);
          } else {
            uv.push((121 + u * 39) / 512, 1 - THREE.MathUtils.clamp(232 - (y - 0.93) * 231, 122, 225) / 1024);
          }
          if (arms && bone >= first + 2 && y < 1.167) {
            const sleeve = THREE.MathUtils.smoothstep(y, 1.059, 1.167);
            boneIds.push(bone + 2, bone, first, 0);
            weights.push(1 - sleeve, sleeve * weight, sleeve * (1 - weight), 0);
          } else {
            boneIds.push(bone, first, 0, 0);
            weights.push(weight, 1 - weight, 0, 0);
          }
        },
        faces,
        pos.length / 3,
        first,
        walk ? first + 7 : first + 2,
        i,
        phase,
        deck,
        radio
      );
      // Anchor each heel to the corresponding patch. Vary the separation
      // and offset of the boots without spreading the hips with them.
      for (const [id, rows] of legs.entries()) {
        const start = pos.length / 3;
        const stance = id ? 1 : -1;
        const leaning = !walk && !deck && sign > 0;
        // Brace on the outboard leg, opposite the hand reaching in.
        const stride = stance * (walk ? 0.018 : leaning ? -0.115 : radio ? 0.128 : 0.07 + 0.029 * Math.sin(phase));
        const spread = stance * (walk ? -0.012 : leaning ? 0.032 : 0.027 + 0.025 * Math.cos(phase));
        for (const [row, left, right, depth] of rows) {
          const y = (498 - row) * height;
          const planted = 1 - THREE.MathUtils.smoothstep(y / scale, 0.07, 0.78);
          const toe = THREE.MathUtils.smoothstep(row, 477, 489);
          const gather = THREE.MathUtils.smoothstep(y / scale, 0.715, 0.9);
          const x =
            ((left + right) * 0.5 - 128) * width * (1 - 0.17 * gather) + planted * spread + stance * toe * 0.012;
          const kneeBend = Math.exp(-((row - 356) ** 2) / 2700);
          const bend = walk || deck ? 0.025 : 0.052 + 0.049 * (stride > 0 ? 1 : 0);
          const z = planted * stride + 0.056 * toe + kneeBend * bend;
          const p = origin.clone().addScaledVector(side, x).addScaledVector(out, z);
          // The long axis of the contact patch is local X. The toe points
          // along local Z, including on the two guides watching the field.
          if (row === 498) this.feet.place(p.x, p.z, 0.46, 0.27, 0.88, 0.19, facing + Math.PI / 2, origin.y);
          const [l, r] = id ? [133, 157] : [87, 108];
          for (let j = 0; j < sides; j++) {
            const a = (j * Math.PI * 2) / sides,
              u = Math.sin(a),
              v = Math.cos(a);
            point
              .copy(p)
              .addScaledVector(side, (right - left) * 0.5 * u * width * (1 - 0.18 * gather))
              .addScaledVector(out, v * depth);
            pos.push(point.x, origin.y + y, point.z);
            const edge = 1 - 0.26 * Math.max(0, -u * stance);
            const hem = 1 - 0.54 * THREE.MathUtils.smoothstep(y / scale, 0.75, 0.906);
            const light = edge * hem * scaleColor * (row === 470 || row === 493 ? 0.62 : 1);
            colors.push(light, light, light);
            guide.push(u, v, y / scale, 4);
            uv.push((l + (r - l) * (u * 0.5 + 0.5)) / 512, 1 - THREE.MathUtils.clamp(row, 302, 487) / 1024);
            if (walk) {
              const shin = THREE.MathUtils.smoothstep(y / scale, 0.15, 0.47);
              const thigh = THREE.MathUtils.smoothstep(y / scale, 0.48, 0.79);
              const knee = first + 3 + id * 2;
              boneIds.push(knee + 1, knee, first + 2, 0);
              weights.push(1 - shin, shin - thigh, thigh, 0);
            } else {
              const rise = THREE.MathUtils.smoothstep(y / scale, 0.565, 0.92);
              boneIds.push(0, first, 0, 0);
              weights.push(1 - rise, rise, 0, 0);
            }
          }
        }
        for (let ring = 0; ring < rows.length - 1; ring++) {
          for (let j = 0; j < sides; j++) {
            const a = start + ring * sides + j,
              b = start + ring * sides + ((j + 1) % sides);
            faces.push(a, a + sides, b, b, a + sides, b + sides);
          }
        }
      }
      walk?.bind();
    }
    this.geometry
      .setIndex(faces)
      .setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
      .setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2))
      .setAttribute("guide", new THREE.Float32BufferAttribute(guide, 4))
      .setAttribute("color", new THREE.Float32BufferAttribute(colors, 3))
      .setAttribute("skinIndex", new THREE.Uint16BufferAttribute(boneIds, 4))
      .setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
    computeVertexNormals(this.geometry);
    this.add(root);
    this.bind(new THREE.Skeleton(bones));
    this.castShadow = this.receiveShadow = true;
    this.computeBoundingSphere();
    this.boundingSphere!.radius += 1.34;
    this.feet.computeBoundingSphere();
    this.feet.boundingSphere!.radius += 1.15;
  }

  watchStart(time: number, elapsed: number) {
    for (const { waist, neck, sign, deck, phase, walk, arms, rest, yaw, lookout } of this.rigs) {
      walk?.update(elapsed);
      const roll = Math.sin(phase),
        beat = Math.sin(1.28 * time + phase);
      const delay = 0.134 + 0.065 * roll + (walk ? 0.08 : 0);
      const recoil = Math.sin(Math.PI * THREE.MathUtils.smootherstep(elapsed - delay, 0, 0.46 + 0.07 * roll));
      const follow = THREE.MathUtils.smootherstep(elapsed - delay, 0, 0.8 + 0.166 * roll);
      const turn = THREE.MathUtils.smootherstep(elapsed - delay - 0.16, 0, 0.96 + 0.092 * roll);
      const glance = THREE.MathUtils.smootherstep(Math.sin(1.11 * time + phase), 0.12, 0.93);
      const guide = !walk && !deck && sign > 0;
      const inward = sign * (walk ? 0.034 : deck ? 0.02 : guide ? 0.136 : 0.074);
      waist.rotation.z = -inward + sign * (0.017 * beat + 0.056 * recoil + 0.066 * turn) + (guide ? 0.075 * follow : 0);
      // Lean in to check the stall, draw the near shoulder back as the
      // door springs, then lift through the spine to follow the field.
      const brace = guide ? 0.143 * (1 - follow) - 0.055 * recoil : 0;
      waist.rotation.x = 0.052 + 0.042 * roll + 0.03 * turn - 0.036 * recoil + brace;
      // Check the nearest stall first, then follow the field down the track.
      // The eyes and chin lead. The shoulders stay behind through the first
      // stride. Rear handlers look toward their own wing before stepping out.
      if (walk) {
        const step = THREE.MathUtils.smootherstep(elapsed, 1.21 + 0.09 * roll, 2.14 + 0.12 * roll);
        waist.rotation.y = yaw - sign * (0.45 + 0.83 * step);
        neck.rotation.y = 0.43 * (glance - 0.5) + sign * (0.46 - 0.08 * turn - 0.62 * step);
        neck.rotation.x = -0.081 - 0.056 * beat + 0.075 * recoil + 0.04 * follow;
        neck.rotation.z = sign * (0.024 * beat - 0.052 * recoil + 0.017 * follow);
      } else {
        // Load the foot nearest the stall before the break. Absorb the
        // first movement at the hip and shift onto the other heel before
        // turning. Both soles remain in their original contact patches.
        const shift = THREE.MathUtils.smootherstep(elapsed - delay, 0, 0.56 + 0.09 * roll);
        const load = guide ? 1 : lookout ? 0.86 : deck ? 0.32 : 0.64;
        waist.position.copy(rest);
        waist.position.z += sign * load * (0.015 * beat - 0.032 + 0.095 * shift - 0.025 * turn);
        waist.position.x += load * (0.012 * beat - 0.026 - 0.029 * recoil + 0.061 * turn);
        waist.position.y -= load * (0.039 + 0.007 * beat + 0.022 * recoil - 0.033 * turn);
        waist.rotation.x += (lookout ? 0.108 : deck ? 0.046 : 0.064) * (1 - turn) + 0.023 * beat;
        waist.rotation.z -= sign * (0.043 * (1 - shift) + 0.062 * turn);
        const towards = Math.PI / 2 - yaw;
        const start = deck ? 0.33 : lookout ? 0.58 : guide ? 0.72 : 0.37;
        waist.rotation.y = yaw + 0.72 * towards + sign * (start - (start - 0.037) * turn);
        // Aim through the nearest stall at the passing horse. Approximate
        // a typical runner's first strides using RaceField's launch curve.
        const t = THREE.MathUtils.clamp(elapsed - 0.06 - 0.045 * roll, 0, 2.5);
        const run = 17.5 * (t + 1.28 * Math.expm1(-t / 1.28));
        const across = guide ? 2.45 : lookout ? 1.96 : 2.16;
        // Once the field is clear the eyes carry the last few degrees.
        const heading = Math.atan2(across, 1.72 - rest.x + run) * (1 - 0.29 * turn);
        const glanceYaw = 0.24 * (glance - 0.5) * (1 - follow);
        neck.rotation.y = Math.PI / 2 - waist.rotation.y + sign * (heading + glanceYaw);
        // Counter the dip of the shoulders in the head's own frame. When
        // looking sideways a lean at the waist tilts the ear.
        const c = Math.cos(neck.rotation.y),
          s = Math.sin(neck.rotation.y);
        neck.rotation.z = -0.78 * (c * waist.rotation.z + s * waist.rotation.x) + sign * (0.029 * beat - 0.05 * recoil);
        neck.rotation.x =
          0.91 * (s * waist.rotation.z - c * waist.rotation.x) +
          (deck ? 0.13 : -0.01) * (1 - follow) -
          0.037 * beat +
          0.072 * recoil;
      }
      arms?.forEach(({ upper: arm, elbow }, id) => {
        if (id && lookout) return;
        const side = id ? 1 : -1;
        const inside = side === sign;
        // Keep the forearm tucked when the near glove is drawn back. The
        // elbow can stay behind the rib cage as the shoulders come round.
        const bend = inside ? (guide ? 0.34 : 0.26) : 0.12;
        const tuck = bend * (1 - turn) + 0.16 * recoil + 0.062 * (1 + side * beat);
        const collect =
          guide && inside
            ? THREE.MathUtils.smootherstep(elapsed, 0.41, 1.03) - THREE.MathUtils.smootherstep(elapsed, 1.18, 2.05)
            : 0;
        elbow.rotation.x = -tuck - 0.66 * collect;
        elbow.rotation.z = -side * (tuck * 0.48 + 0.4 * collect);
        elbow.rotation.y = side * 0.12 * collect;
        arm.rotation.x =
          -0.136 * sign * side +
          0.038 * beat +
          0.086 * recoil -
          0.106 * turn +
          0.61 * tuck +
          (inside ? 0.1 * follow : 0.068) -
          0.026 * collect;
        arm.rotation.z = side * (0.006 + 0.021 * roll + 0.056 * recoil + 0.022 * beat);
        if (guide) {
          arm.rotation.x -= brace + (id ? 0.32 * (1 - follow) - 0.17 * recoil : -0.055 * (1 - turn));
          arm.rotation.z += side * ((id ? 0.084 : -0.011) + 0.054 * recoil);
        }
      });
    }
  }

  dispose() {
    this.feet.dispose();
    this.skeleton.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }
}
