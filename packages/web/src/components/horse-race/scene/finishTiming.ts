import * as THREE from "three";
import { makeCanvas, toSignTexture } from "./courseSignTextures";

/** The clock occupies the upper square of the atlas. The smaller circle
 * below it covers the lens assemblies on both timing platforms. */
function timingFaces() {
  const { canvas, ctx } = makeCanvas(384, 512);
  ctx.fillStyle = "#38473f";
  ctx.fillRect(0, 0, 384, 512);
  ctx.translate(192, 192);
  const disc = (r: number, paint: string | CanvasGradient) => {
    ctx.fillStyle = paint;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.fill();
  };
  const casePaint = ctx.createLinearGradient(0, -192, 0, 192);
  casePaint.addColorStop(0, "#bfc4ba");
  casePaint.addColorStop(0.22, "#eeeadd");
  casePaint.addColorStop(0.64, "#d4d7cb");
  casePaint.addColorStop(1, "#a7afa5");
  disc(188, casePaint);
  // Quarter-turn fasteners, outside the lettering.
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.translate(0, -179);
    disc(4.0, "#383f40");
    ctx.translate(0, -0.48);
    disc(3.1, "#b2baae");
    ctx.rotate(Math.sin(i * 7.1));
    ctx.fillStyle = "#4c5853";
    ctx.fillRect(-2.5, -0.7, 5, 1.4);
    ctx.restore();
    ctx.rotate(Math.PI / 4);
  }
  ctx.fillStyle = "#ab2224";
  ctx.font = "bold 30px sans-serif";
  ctx.textAlign = "center";
  ctx.save();
  ctx.rotate(-0.595);
  for (const letter of "NAKAYAMA") {
    ctx.fillText(letter, 0, -153);
    ctx.rotate(0.17);
  }
  ctx.restore();
  disc(147, "#72786d");
  disc(142, "#172426");
  const dial = ctx.createLinearGradient(0, -138, 0, 138);
  dial.addColorStop(0, "#939b98");
  dial.addColorStop(0.17, "#d2d7cd");
  dial.addColorStop(0.56, "#e8e8dc");
  dial.addColorStop(1, "#c7c9bc");
  disc(137, dial);
  ctx.fillStyle = "#132630";
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0;
    const width = i % 15 === 0 ? 14 : major ? 10 : 3;
    ctx.fillRect(-width / 2, -132, width, major ? 27 : 11);
    ctx.rotate(Math.PI / 30);
  }
  disc(15, "#243b45");
  ctx.translate(0, 256);
  disc(64, "#1b242b");
  disc(58, "#707c82");
  disc(53, "#192325");
  disc(42, "#454947");
  const reflection = ctx.createLinearGradient(0, -36, 0, 36);
  reflection.addColorStop(0, "#aabdce");
  reflection.addColorStop(0.35, "#214052");
  reflection.addColorStop(0.51, "#081423");
  reflection.addColorStop(1, "#314239");
  disc(36, reflection);
  disc(17, "#101b26");
  ctx.translate(12, -19);
  disc(7, "#b8ceda");
  return toSignTexture(canvas);
}

function lensBarrel() {
  const drum = new THREE.CylinderGeometry(0.119, 0.119, 0.119, 16).rotateX(Math.PI / 2);
  const { position, uv, normal } = drum.attributes;
  const scale = 64 / 0.119;
  for (let i = 0; i < position.count; i++) {
    if (normal.getZ(i) > 0.99) {
      uv.setXY(i, (192 + position.getX(i) * scale) / 384, (64 + position.getY(i) * scale) / 512);
    } else uv.setXY(i, 0, 0);
  }
  return drum;
}

// Radii and depths of the folded outer case, chrome bead, rubber gasket,
// recessed dial and centre pin. The pin rises through both moving hands.
function clockCase() {
  const profile = [
    [0, -0.155],
    [0.781, -0.155],
    [0.803, -0.148],
    [0.812, -0.131],
    [0.812, 0.113],
    [0.805, 0.126],
    [0.805, 0.136],
    [0.811, 0.144],
    [0.812, 0.174],
    [0.805, 0.185],
    [0.795, 0.191],
    [0.785, 0.19],
    [0.778, 0.178],
    [0.77, 0.175],
    [0.645, 0.175],
    [0.63, 0.184],
    [0.624, 0.194],
    [0.609, 0.196],
    [0.596, 0.187],
    [0.59, 0.16],
    [0.587, 0.154],
    [0.584, 0.105],
    [0.577, 0.091],
    [0.568, 0.086],
    [0.074, 0.086],
    [0.06, 0.09],
    [0.057, 0.103],
    [0.041, 0.107],
    [0.039, 0.166],
    [0.048, 0.17],
    [0.046, 0.183],
    [0.038, 0.189],
    [0, 0.19],
  ];
  const drum = new THREE.LatheGeometry(
    profile.map(([r, z]) => new THREE.Vector2(r, z)),
    64
  ).rotateX(Math.PI / 2);
  const { position, uv } = drum.attributes;
  const scale = 192 / 0.812;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, (192 + position.getX(i) * scale) / 384, (320 + position.getY(i) * scale) / 512);
  }
  return drum;
}

const handsSpec = [
  { length: 0.39, width: 0.06, depth: 0.125 },
  { length: 0.57, width: 0.042, depth: 0.151 },
];

function pointer() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.27, -0.48);
  shape.lineTo(-0.44, -0.31);
  shape.lineTo(-0.36, 0.47);
  shape.lineTo(0, 0.49);
  shape.lineTo(0.36, 0.47);
  shape.lineTo(0.44, -0.31);
  shape.lineTo(0.27, -0.48);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.8,
    bevelThickness: 0.1,
    bevelSize: 0.014,
    bevelSegments: 1,
  }).translate(0, 0, -0.4);
}

function dialFinish(map: THREE.Texture, direction: THREE.Vector4) {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.41, metalness: 0.19 });
  material.onBeforeCompile = shader => {
    shader.uniforms.uPointers = { value: direction };
    shader.vertexShader =
      "varying vec3 vCase; varying vec3 vViewer;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
        #include <begin_vertex>
        vCase = position;
        vViewer = -(modelViewMatrix * vec4(position, 1.0)).xyz * mat3(modelViewMatrix);
      `
      );
    shader.fragmentShader =
      `
      varying vec3 vCase;
      varying vec3 vViewer;
      uniform vec4 uPointers;
      // The scene's shadow map follows the runners. Project the pointers
      // onto their own dial so the thin shadows don't swim as it moves.
      float handShade(vec2 p, vec2 axis, float length, float width, float blur) {
        float along = dot(p,axis) + 0.07;
        float across = abs(dot(p,vec2(axis.y,-axis.x)));
        float edge = max(max(-along,along-length),across-width*(0.46-0.085*along/length));
        return 1.0-smoothstep(-blur,blur,edge);
      }
    ` +
      shader.fragmentShader
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        float radius = length(vCase.xy);
        float lip = smoothstep(0.765,0.785,radius) + (1.0-smoothstep(0.012,0.028,abs(radius-0.615)));
        float pin = (1.0-smoothstep(0.036,0.049,radius)) * step(0.16,vCase.z);
        float chrome = max(pin,lip) * smoothstep(0.126,0.172,vCase.z);
        // The stock atlas is projected onto the front alone. Use bare
        // metal on the barrel so no dial lettering wraps over the sides.
        float drum = 1.0-smoothstep(0.113,0.126,vCase.z);
        if (vCase.z < 0.0 || radius > 0.804) {
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.095,0.115,0.107),drum);
        }
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.30,0.34,0.35),chrome);
        roughnessFactor = mix(roughnessFactor,0.25,chrome);
      `
        )
        .replace(
          "#include <metalnessmap_fragment>",
          `
        #include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor,0.81,chrome);
      `
        )
        .replace(
          "#include <opaque_fragment>",
          `
        float blur = 0.011 + 0.57 * length(fwidth(vCase.xy));
        if (radius < 0.586 && vCase.z > 0.0) {
          vec3 eye = normalize(vViewer);
          // Recessed glass under the gasket. Its slight curvature bends
          // the stand roof, reflected sky and lawn with the viewing angle.
          vec3 ray = reflect(-eye,normalize(vec3(vCase.xy * (0.29 + 0.12*radius*radius),1.0)));
          float pane = ray.y - 0.042*ray.x - 0.34*ray.x*ray.x;
          vec3 glazing = mix(vec3(0.088,0.14,0.087),vec3(0.045,0.065,0.092),
            smoothstep(-0.20,-0.04,pane));
          glazing += vec3(0.30,0.40,0.53)*smoothstep(0.115,0.25,pane);
          float roof = 1.0-smoothstep(0.003,0.014+blur,abs(pane-0.129));
          glazing += vec3(0.36,0.41,0.44)*roof*(0.82+0.16*sin(14.0*ray.x));
          float mullion = 0.69-0.43*smoothstep(0.49,0.94,cos(57.0*ray.x));
          glazing += vec3(0.23,0.32,0.41)*mullion*(1.0-smoothstep(0.012,0.038+blur,abs(pane-0.076)));
          float recess = smoothstep(0.49,0.59,radius);
          float shade = 0.0;
          #if NUM_DIR_LIGHTS > 0
            vec3 sun = inverseTransformDirection(directionalLights[0].direction,viewMatrix);
            vec2 offset = vec2(-sun.x,sun.y) / max(0.01,-sun.z);
            float h = handShade(vCase.xy+offset*${handsSpec[0].depth - 0.086},uPointers.xy,
              ${handsSpec[0].length},${handsSpec[0].width},blur);
            float m = handShade(vCase.xy+offset*${handsSpec[1].depth - 0.086},uPointers.zw,
              ${handsSpec[1].length},${handsSpec[1].width},blur+0.004);
            float rim = smoothstep(0.563,0.61,length(vCase.xy+offset*0.086));
            shade = max(rim,max(h,m))*smoothstep(0.0,4.0,directionalLights[0].color.r)
              * (1.0 - smoothstep(0.088,0.108,vCase.z));
          #endif
          // In the shadow of the grandstand the raised blades still
          // occlude the diffuse sky locally. Soften toward their tips.
          float plate = 1.0-smoothstep(0.087,0.102,vCase.z);
          float soft = blur + 0.018 + radius*0.044;
          vec2 under = vCase.xy + vec2(0.0,0.014);
          float relief = max(
            handShade(under,uPointers.xy,${handsSpec[0].length},${handsSpec[0].width},soft),
            handShade(under,uPointers.zw,${handsSpec[1].length},${handsSpec[1].width},soft+0.013));
          outgoingLight *= (0.84-0.48*recess)*(1.0-max(0.62*shade,0.38*plate*relief));
          outgoingLight += glazing * (0.18 + 0.36*pow(1.0-max(eye.z,0.0),3.0));
        } else if (vCase.z > 0.16) {
          // Each turned lip darkens the printed band below it. The
          // camera platform above the case shelters the upper crescent.
          float gap = min(radius-0.624,0.778-radius);
          float trim = 1.0-smoothstep(0.0,0.038+blur,gap);
          float hood = smoothstep(0.57,0.82,vCase.y);
          outgoingLight *= (1.0-0.36*trim*(1.0-chrome))*(1.0-0.19*hood);
        }
        #include <opaque_fragment>
      `
        );
  };
  return material;
}

// Detached from the permanent arch, so the equipment never intersects
// its crest. Both platforms stand behind the flower beds (-Z).
export function createFinishTiming() {
  const group = new THREE.Group();
  const block = new THREE.BoxGeometry();
  const paint = new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.21 });
  const mountX = 2.52,
    mountY = 3.54;
  const leftDeck = 3.45,
    rightDeck = 4.43;
  // Local occlusion stays attached to the metalwork even when the race
  // shadow camera follows the field away from the timing platforms.
  // Clock hands share the paint but sit in front of the frame (z > 0).
  paint.onBeforeCompile = shader => {
    const varying = "varying vec3 vTimingRig;\n";
    shader.vertexShader =
      varying +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vTimingRig = (instanceMatrix * vec4(position, 1.0)).xyz;
    `
      );
    shader.fragmentShader =
      varying +
      shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
      #include <color_fragment>
      if (vTimingRig.z < 0.0) {
        float deck = vTimingRig.x < 0.0 ? ${leftDeck} : ${rightDeck};
        float y = vTimingRig.y - deck;
        float underDeck = (1.0-smoothstep(0.08,0.42,-y)) * (1.0-step(-0.068,y));
        float barrel = length(vTimingRig.xy-vec2(${mountX},${mountY}));
        float clockShade = 1.0-smoothstep(0.78,0.97,barrel);
        // Leave the projecting lip in sunlight, darken the housing
        // under the visor and the receiver between motor and deck.
        float motor = smoothstep(0.096,0.15,y) * (1.0-smoothstep(0.15,0.37,y));
        float visor = smoothstep(0.40,0.61,y) * (1.0-step(0.581,y));
        diffuseColor.rgb *= (1.0-0.48*underDeck)*(1.0-0.62*clockShade)*(1.0-0.34*motor-0.38*visor);
      }
    `
      );
  };
  const pieces: [number, number, number, number, number, number, string, number?][] = [];
  // Behind the lip of the arch, tie the timing column to the lintel.
  pieces.push([0, 4.27, 0.13, 0.34, 0.13, 0.25, "#385954"]);
  for (const side of [-1, 1]) {
    const x = 0.93 * side;
    pieces.push([x, 0.34, 0.36, 0.492, 0.36, 0.5, "#203841"], [x, 0.53, 0.36, 0.502, 0.038, 0.51, "#a0aaab"]);
  }
  const map = timingFaces();
  const enamel = new THREE.MeshStandardMaterial({ map, roughness: 0.35, metalness: 0.14 });
  const barrel = lensBarrel();
  const rigs = [
    [-1.86, leftDeck, 0.64],
    [mountX, rightDeck, 1.09],
  ];
  const lenses = new THREE.InstancedMesh(barrel, enamel, rigs.length);
  lenses.receiveShadow = true;
  group.add(lenses);
  for (const [index, [x, height, span]] of rigs.entries()) {
    const z = -1.57;
    const steps = Math.round(height / 0.91);
    for (const side of [-1, 1]) {
      const leg = x + (side * span) / 2;
      // Recess the web between the two folded returns. The inward
      // flange is in the shadow of the clock case and the camera deck.
      pieces.push(
        [leg, height / 2, z - 0.018, 0.086, height, 0.144, "#626e70"],
        [leg + side * 0.033, height / 2, z + 0.068, 0.023, height, 0.044, "#98a09f"],
        [leg - side * 0.033, height / 2, z + 0.068, 0.023, height, 0.044, "#778080"],
        [leg, height / 2, z - 0.34, 0.065, height, 0.11, "#566461"],
        [leg, height / 2, z - 0.17, 0.09, 0.051, 0.52, "#758183"],
        [leg, 0.13, z, 0.21, 0.42, 0.52, "#586466"],
        [leg, height - 0.139, z - 0.17, 0.13, 0.15, 0.56, "#41494b"],
        [leg, height - 0.14, z + 0.126, 0.165, 0.164, 0.036, "#aab5b7"],
        [leg, height - 0.144, z + 0.155, 0.042, 0.042, 0.032, "#596367", Math.PI / 6]
      );
      // Folded sides on the sun hood clear the front element. The
      // camera pivots in a fork rather than resting on a single pedestal.
      pieces.push(
        [x + side * 0.237, height + 0.541, z + 0.418, 0.031, 0.11, 0.3, "#b5bfbd"],
        [x + side * 0.209, height + 0.249, z - 0.051, 0.073, 0.255, 0.154, "#697976"],
        [x + side * 0.25, height + 0.334, z - 0.051, 0.043, 0.077, 0.077, "#a2aaa8"]
      );
      if (x === mountX) {
        // Four saddle clamps meet the flat back, inside the rolled rim.
        for (const y of [mountY - 0.33, mountY + 0.33]) pieces.push([leg, y, z + 0.069, 0.13, 0.11, 0.058, "#455457"]);
      }
    }
    const rise = height / steps;
    for (let i = 0; i < steps; i++) {
      pieces.push([
        x,
        (i + 0.5) * rise,
        z,
        0.058,
        Math.hypot(rise, span),
        0.071,
        "#7f8988",
        (i % 2 ? 1 : -1) * Math.atan2(span, rise),
      ]);
      if (i > 0) {
        const leg = x + ((i % 2 ? 1 : -1) * span) / 2;
        pieces.push(
          [leg, i * rise, z + 0.06, 0.114, 0.131, 0.082, "#566569"],
          [leg, i * rise, z + 0.103, 0.089, 0.111, 0.021, "#88908c"]
        );
        for (const dy of [-0.029, 0.029]) {
          pieces.push([leg, i * rise + dy, z + 0.115, 0.02, 0.02, 0.017, "#526165", Math.PI / 6]);
        }
      }
    }
    // Deck, mounting plate, motor, hood and lens behind the hood lip.
    pieces.push(
      [x, height, z, span + 0.32, 0.135, 0.94, "#7b8280"],
      [x, height - 0.047, z + 0.469, span + 0.32, 0.043, 0.017, "#42494b"],
      [x, height + 0.024, z + 0.47, span + 0.33, 0.026, 0.021, "#9da7a3"],
      [x, height + 0.081, z, span + 0.34, 0.04, 0.99, "#657577"],
      [x, height + 0.129, z, 0.441, 0.061, 0.48, "#47545a"],
      [x, height + 0.195, z, 0.215, 0.11, 0.29, "#839194"],
      [x, height + 0.256, z, 0.355, 0.043, 0.46, "#313a3e"],
      [x, height + 0.42, z - 0.02, 0.46, 0.31, 0.79, "#939c99"],
      [x, height + 0.572, z, 0.48, 0.023, 0.83, "#4a555b"],
      [x, height + 0.608, z + 0.069, 0.52, 0.053, 1.02, "#b8c3c2"],
      [x, height + 0.601, z + 0.584, 0.523, 0.037, 0.024, "#d0d4cf"],
      [x, height + 0.425, z + 0.39, 0.375, 0.245, 0.089, "#343b3e"]
    );
    lenses.setMatrixAt(index, new THREE.Matrix4().makeTranslation(x, height + 0.423, z + 0.47));
  }
  const equipment = new THREE.InstancedMesh(block, paint, pieces.length);
  const matrix = new THREE.Matrix4(),
    size = new THREE.Vector3();
  pieces.forEach(([x, y, z, w, h, d, tint, angle = 0], i) => {
    equipment.setMatrixAt(
      i,
      matrix
        .makeRotationZ(angle)
        .scale(size.set(w, h, d))
        .setPosition(x, y, z)
    );
    equipment.setColorAt(i, new THREE.Color(tint));
  });
  equipment.castShadow = equipment.receiveShadow = true;
  group.add(equipment);

  const drum = clockCase();
  const direction = new THREE.Vector4();
  const finish = dialFinish(map, direction);
  const clock = new THREE.Mesh(drum, finish);
  clock.position.set(mountX, mountY, -1.32);
  clock.castShadow = clock.receiveShadow = true;
  group.add(clock);
  const blade = pointer();
  const hands = new THREE.InstancedMesh(blade, paint, handsSpec.length);
  hands.setColorAt(0, new THREE.Color("#171e25"));
  hands.setColorAt(1, new THREE.Color("#20262c"));
  hands.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0.18), 0.53);
  clock.add(hands);
  // Local afternoon venue time, independent of the race stopwatch.
  let second = -1;
  function update(elapsed: number) {
    if (second === Math.floor(elapsed)) return;
    second = Math.floor(elapsed);
    const hour = 15 + 39 / 60 + second / 3600;
    for (let i = 0; i < handsSpec.length; i++) {
      const a = -Math.PI * 2 * (i ? hour : hour / 12);
      const { length, width, depth } = handsSpec[i];
      const pivot = length * 0.5 - 0.07;
      const x = -Math.sin(a),
        y = Math.cos(a);
      direction.setComponent(2 * i, x).setComponent(2 * i + 1, y);
      hands.setMatrixAt(
        i,
        matrix
          .makeRotationZ(a)
          .scale(size.set(width, length, 0.017))
          .setPosition(pivot * x, pivot * y, depth)
      );
    }
    hands.instanceMatrix.needsUpdate = true;
  }
  update(0);
  return {
    group,
    update,
    dispose() {
      equipment.dispose();
      hands.dispose();
      lenses.dispose();
      barrel.dispose();
      drum.dispose();
      block.dispose();
      blade.dispose();
      finish.dispose();
      map.dispose();
      enamel.dispose();
      paint.dispose();
    },
  };
}
