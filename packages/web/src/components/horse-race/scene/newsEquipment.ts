import * as THREE from "three";
import { bindHeadsetLead } from "./newsHeadsetLead";
import { bindRadioLead } from "./newsRadioLead";
import { strapContact } from "./newsLanyard";
import { clothNormals } from "./newsClothNormals";
import { addDetail } from "./newsMaterials";

function faceplate(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  const unavailable = ctx === null;
  if (unavailable) throw new Error("2D canvas not available");

  paint(ctx);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const material = new THREE.MeshPhysicalMaterial({
    map,
    roughness: 0.48,
    clearcoat: 0.75,
    clearcoatRoughness: 0.22,
  });
  material.addEventListener("dispose", () => map.dispose());
  return material;
}

function radioPanel(ctx: CanvasRenderingContext2D) {
  ctx.fillStyle = "#18191c";
  ctx.fillRect(0, 0, 264, 114);
  ctx.fillStyle = "#3e4644";
  ctx.fillRect(15, 15, 234, 84);
  ctx.fillStyle = "#a2ab8f";
  ctx.fillRect(18, 18, 228, 78);
  ctx.fillStyle = "#1a281e";
  ctx.font = "bold 23px monospace";
  ctx.fillText("CH", 27, 76);
  ctx.font = "bold 70px monospace";
  ctx.fillText("03", 65, 82);
  for (let i = 0; i < 5; i++) ctx.fillRect(177 + 10 * i, 72 - i * 5, 7, 9 + i * 5);
  ctx.fillRect(177, 29, 45, 15);
  ctx.fillRect(222, 33, 4, 7);
  ctx.fillStyle = "#a2ab8f";
  ctx.fillRect(211, 32, 8, 9);
}

function passSleeve(ctx: CanvasRenderingContext2D) {
  // 圧着した透明ケースの縁だけ地の色が透ける。
  ctx.fillStyle = "#b8d9eb16";
  ctx.fillRect(0, 0, 420, 588);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#eaf6ffa0";
  ctx.beginPath();
  ctx.roundRect(7, 7, 406, 574, 18);
  ctx.stroke();
}

// 顔の差し替えで証明写真だけが取り残されないよう、同じ正面素材を使う。
function staffPass(ctx: CanvasRenderingContext2D, photo: THREE.Texture) {
  ctx.fillStyle = "#d5d9db";
  ctx.fillRect(0, 0, 384, 552);
  ctx.fillStyle = "#faf9f2";
  ctx.fillRect(11, 11, 362, 530);
  ctx.fillStyle = "#142f49";
  ctx.fillRect(11, 11, 362, 102);
  ctx.fillStyle = "#76a2b7";
  ctx.fillRect(11, 107, 362, 6);
  ctx.font = "italic bold 47px serif";
  ctx.fillStyle = "#f9faf3";
  ctx.fillText("NEWS R", 26, 88);
  ctx.font = "bold 23px sans-serif";
  ctx.fillStyle = "#b8d8e7";
  ctx.fillText("制作部", 276, 83);
  ctx.strokeStyle = "#7ca2b52b";
  for (let i = 0; i < 24; i++) {
    ctx.beginPath();
    ctx.moveTo(12, 219 + 4 * i);
    ctx.bezierCurveTo(160, 300 - 4 * i, 211, 198 - i, 372, 233 + 5 * i);
    ctx.stroke();
  }

  ctx.drawImage(photo.image as CanvasImageSource, 31, 147, 144, 192);
  ctx.fillStyle = "#173758";
  ctx.font = "bold 72px sans-serif";
  ctx.fillText("AD", 209, 228);
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("フロア進行", 199, 281, 147);
  ctx.font = "17px sans-serif";
  ctx.fillText("STUDIO  PASS", 201, 324, 141);
  ctx.fillStyle = "#25445a";
  ctx.fillRect(31, 365, 322, 2);
  ctx.font = "bold 22px sans-serif";
  ctx.fillText("スポーツニュース　制作", 31, 405, 310);
  ctx.fillStyle = "#235878";
  ctx.fillRect(11, 433, 362, 88);
  ctx.textAlign = "center";
  ctx.font = "bold 56px sans-serif";
  ctx.fillStyle = "#fcfaf8";
  ctx.fillText("STAFF", 192, 496);
}

const cushion = /* glsl */ `
  vec3 p = vDetailPos * .018;
  vec2 local = vec2((p.z - .0015) / .027, (p.y - .1025) / .0362);
  float angle = atan(local.y, local.x);
  float edge = smoothstep(.67, .98, length(local)) * step(.07, p.x) * (1. - step(.25, p.y));
  float crease = sin(23. * angle + detail.b) * cos(4. * angle + detail.g) * edge;
  detail.a = detail.g + .22 * crease;
  diffuseColor.rgb *= .80 + .44 * detail.g + .11 * crease;
`;

export function equipmentMaterial(
  name: string,
  color: THREE.Color,
  photo: THREE.Texture,
  detail: { wool: THREE.Data3DTexture }
): THREE.Material | null {
  switch (name) {
    case "PassCard": {
      const paper = faceplate(384, 552, ctx => staffPass(ctx, photo));
      paper.clearcoat = 0;
      paper.roughness = 0.84;
      return addDetail(paper, {
        texture: detail.wool,
        period: 0.013,
        space: "rest",
        dynamicNormals: true,
        color: "diffuseColor.rgb *= 1. + .09*(detail.g-.5) + .06*(detail.b-.5);",
        roughness: "roughnessFactor += .08*(detail.r-.5);",
        bump: 0.000045,
      });
    }
    case "PassSleeve": {
      const holder = faceplate(420, 588, passSleeve);
      holder.transparent = true;
      holder.clearcoat = 0.92;
      holder.roughness = 0.32;
      holder.ior = 1.51;
      holder.clearcoatRoughness = 0.12;
      return holder;
    }
    case "RadioPanel": {
      const lcd = faceplate(264, 114, radioPanel);
      lcd.clearcoat = 0.065;
      lcd.clearcoatRoughness = 0.42;
      lcd.roughness = 0.6;
      lcd.ior = 1.27;
      lcd.specularIntensity = 0.29;
      lcd.emissiveMap = lcd.map;
      lcd.emissive.set("#c5dfb3");
      lcd.emissiveIntensity = 0.11;
      return lcd;
    }
    case "Buckle":
      return addDetail(new THREE.MeshStandardMaterial({ color: "#727d86", roughness: 0.37, metalness: 0.74 }), {
        texture: detail.wool,
        period: 0.014,
        space: "rest",
        dynamicNormals: true,
        color: `float brush = vDetailPos.y * 46.;
          float resolved = 1. - smoothstep(.18,.56,fwidth(brush));
          float grain = resolved * sin(6.283185 * brush + detail.g * 2.);
          diffuseColor.rgb *= .89 + .22*detail.g + .07*grain;
          detail.a = .3*detail.b + .23*grain;`,
        roughness: "roughnessFactor += .14 * (detail.g-.5) + .05*grain;",
        bump: 0.00005,
      });
    case "Belt": {
      const webbing = new THREE.MeshPhysicalMaterial({
        color: "#36414a",
        roughness: 0.69,
        sheen: 0.31,
        sheenRoughness: 0.55,
        sheenColor: new THREE.Color("#8c999f"),
      });
      webbing.defines = { ...webbing.defines, USE_UV: "" };
      return addDetail(webbing, {
        texture: detail.wool,
        period: 0.018,
        space: "rest",
        dynamicNormals: true,
        color: `vec2 fiber = vUv * vec2(686.,27.);
          float visible = 1. - smoothstep(.3,.78,max(fwidth(fiber.x),fwidth(fiber.y)));
          float rib = cos(6.283185 * (fiber.x + .26 * sin(6.283185 * fiber.y))) * visible;
          float welt = 1. - smoothstep(.012,.034,abs(abs(vUv.y-.5)-.412));
          float stitch = welt * (.45 + .55*smoothstep(-.6,-.2,cos(6.283185 * vUv.x * 166.)));
          float edge=1.-smoothstep(.0003,.0013,abs(vUv.x-.119));
          stitch+=edge*(.7+.3*cos(fiber.y*1.53));
          float keeper=1.-smoothstep(0.,.009,abs(vUv.x-.0625));
          float lip=smoothstep(.123,.125,vUv.x)*(1.-smoothstep(.125,.134,vUv.x));
          diffuseColor.rgb *= (.64 + .73 * detail.g + .29 * rib + .87 * stitch + .14*keeper)*(1.-.42*lip);
          detail.a += .55 * stitch + .32 * rib;`,
        roughness: "roughnessFactor += .17 * (detail.b-.5) - .06 * stitch;",
        bump: 0.00028,
      });
    }
    case "Lanyard": {
      const ribbon = new THREE.MeshPhysicalMaterial({
        color: "#27566f",
        roughness: 0.82,
        sheen: 0.18,
        sheenColor: new THREE.Color("#abcbd9"),
      });
      ribbon.defines = { ...ribbon.defines, USE_UV: "" };
      return addDetail(ribbon, {
        texture: detail.wool,
        space: "object",
        period: 0.018,
        color: `float selvedge = 1. - smoothstep(.014, .046, abs(abs(vUv.x - .5) - .38));
          vec2 thread = vUv * vec2(19., 1260.);
          float closeUp = 1. - smoothstep(.25, .7, length(fwidth(thread)));
          float twill = sin(6.283185 * (thread.x - thread.y)) * closeUp;
          float stitches = selvedge * (.35 + .65 * smoothstep(-.7,.1,cos(6.283185 * vUv.y * 350.)));
          diffuseColor.rgb *= .64 + .58 * detail.r + .18 * twill + .18 * detail.g;
          diffuseColor.rgb += vec3(.09,.15,.2) * stitches;
          detail.a += .25 * twill + .35 * stitches;`,
        bump: 0.00033,
      });
    }
    case "EarPad":
      return addDetail(
        new THREE.MeshPhysicalMaterial({
          color,
          roughness: 0.64,
          sheen: 0.21,
          sheenColor: new THREE.Color("#5f5657"),
        }),
        {
          texture: detail.wool,
          period: 0.018,
          space: "object",
          color: cushion,
          bump: 0.00042,
        }
      );
    case "CableClip":
      return new THREE.MeshStandardMaterial({ color, roughness: 0.64 });
    case "IntercomMount":
      return new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.58 });
    case "Clip":
      return new THREE.MeshStandardMaterial({ color: "#736f6b", roughness: 0.32, metalness: 0.73 });
    case "Headset":
    case "Radio":
      return addDetail(
        new THREE.MeshStandardMaterial({
          color,
          roughness: name === "Radio" ? 0.49 : 0.41,
          metalness: 0.2,
        }),
        {
          texture: detail.wool,
          period: 0.012,
          space: "object",
          color: `detail.a = detail.g;
          // インカム上端のパッドの縁と硬質シェルの成形シボ。
          vec3 point = vDetailPos * .012;
          float headband = smoothstep(.136, .165, point.y) * (1. - step(.27, point.y));
          float seam = smoothstep(.0070, .0081, abs(point.z - .008)) * headband;
          diffuseColor.rgb *= .86 + .30 * detail.g + 1.45 * headband + 1.32 * seam;
          // 手の触れる無線機の角は成形面より少し滑らかで、色が薄い。
          float bend = length(fwidth(normalize(vNormal))) / max(.0001, length(fwidth(vDetailPos)));
          float wear = step(.5, point.y) * smoothstep(.9, 2.8, bend) * smoothstep(.25, .76, detail.b);
          diffuseColor.rgb *= 1. + .43 * wear;
          detail.a += .35 * seam;`,
          roughness: "roughnessFactor += (detail.g - .5) * .24 + (detail.b - .5) * .06 + .08 * headband - .10 * wear;",
          bump: 0.00014,
        }
      );
    case "Mic":
      return addDetail(new THREE.MeshStandardMaterial({ color, roughness: 0.87 }), {
        texture: detail.wool,
        period: 0.016,
        space: "object",
        color: `float cell = smoothstep(.28, .72, detail.g);
          detail.a = .18 + .64 * cell;
          diffuseColor.rgb *= .23 + 1.97 * cell;`,
        roughness: "roughnessFactor -= .15 * cell;",
        bump: 0.00047,
      });
    default:
      return null;
  }
}

// 楕円だけでは耳の裏に回る毛先が浮いたり、顎側の薄いパッドを突き抜けたりする。
// 変形しない左右の当て面を一度だけ頭部ローカルの高さと奥行きで索引化する。
export function fitEarPads(head: THREE.Object3D) {
  const pads = head.children.find(part => part.name === "EarPad");
  const absent = !(pads instanceof THREE.Mesh);
  if (absent) return;
  const geometry: THREE.BufferGeometry = pads.geometry;
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const pitch = 0.002;
  const radius = 6;
  const rows = Math.ceil((max.y - min.y) / pitch) + 2 * radius + 1;
  const columns = Math.ceil((max.z - min.z) / pitch) + 2 * radius + 1;
  const count = rows * columns;
  const table = new Float32Array(count * 2).fill(0.14);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const row = (position.getY(i) - min.y) / pitch + radius;
    const column = (position.getZ(i) - min.z) / pitch + radius;
    const side = x > 0 ? 0 : count;
    for (let r = Math.ceil(row - radius); r <= row + radius; r++) {
      for (let c = Math.ceil(column - radius); c <= column + radius; c++) {
        const index = side + r * columns + c;
        // 各頂点を中心とした放物面の包絡で、パッドの丸い縁を滑らかに離す。
        const distance2 = ((row - r) ** 2 + (column - c) ** 2) * pitch ** 2;
        const limit = Math.abs(x) - 0.0015 + 145 * distance2;
        table[index] = Math.min(table[index], limit);
      }
    }
  }
  const { lerp, smoothstep } = THREE.MathUtils;
  function boundary(x: number, y: number, z: number) {
    const row = (y - min.y) / pitch + radius;
    const column = (z - min.z) / pitch + radius;
    const outside = row < 0 || column < 0 || row >= rows - 1 || column >= columns - 1;
    if (outside) return 0.14;
    const r = Math.floor(row),
      c = Math.floor(column);
    const first = (x > 0 ? 0 : count) + r * columns + c;
    const a = lerp(table[first], table[first + 1], column - c);
    const b = lerp(table[first + columns], table[first + columns + 1], column - c);
    return lerp(a, b, row - r);
  }
  function friction(x: number, y: number, z: number) {
    const band = smoothstep(y, 0.116, 0.142) * (1 - smoothstep(Math.abs(z - 0.008), 0.012, 0.025));
    const pad = smoothstep(Math.abs(x) - boundary(x, y, z), -0.025, -0.006);
    return 0.978 * Math.max(band, pad);
  }

  function project(p: THREE.Vector3, rest?: ArrayLike<number>, start = 0) {
    // 耳の後ろから顔側へ滑る毛先を単に内側へ押すと、耳を横切る。
    // 当て面とバンドの下だけ静止摩擦を効かせ、自由端の動きは残す。
    if (rest) {
      const x = rest[start],
        y = rest[start + 1],
        z = rest[start + 2];
      const grip = friction(x, y, z);
      p.x = lerp(p.x, x, grip);
      p.y = lerp(p.y, y, grip);
      p.z = lerp(p.z, z, grip);
    }
    const limit = boundary(p.x, p.y, p.z);
    p.x = Math.sign(p.x) * Math.min(Math.abs(p.x), limit);
  }

  function bindGuides(material: THREE.ShaderMaterial, guides: THREE.BufferGeometry) {
    // パッド下の静止摩擦は毛の静止位置だけで決まる。束を複製するたびに
    // 同じ座標で耳当てを読むと、頂点シェーダーの参照回数が倍になる。
    const rest = guides.getAttribute("restPosition");
    const grip = new Float32Array(rest.count);
    for (let i = 0; i < rest.count; i += 2) {
      grip[i] = grip[i + 1] = friction(rest.getX(i), rest.getY(i), rest.getZ(i));
    }
    guides.setAttribute("hairGrip", new THREE.BufferAttribute(grip, 1));
    // 左右の表を uniform 配列に置くと WebGL2 の頂点 uniform 上限を超える。
    // CPU で作った表をそのまま使い、線形フィルターの拡張には依存しない。
    const limits = new THREE.DataTexture(table, columns, 2 * rows, THREE.RedFormat, THREE.FloatType);
    limits.needsUpdate = true;
    material.defines.HEADSET = 1;
    material.uniforms.padLimits = { value: limits };
    material.uniforms.padGrid = { value: new THREE.Vector4(min.z, min.y, pitch, radius) };
    material.addEventListener("dispose", () => limits.dispose());
  }
  return { project, bindGuides };
}

const beltSections = 20;

// 11 mmのストラップはスタジオ全景用の影マップだと1画素を下回る。
// シャツと同じ布の変形に乗るので、着付け時に近傍の暗さを一度だけ求める。
export function bindStrapShadow(body: THREE.Group) {
  const shirt = body.getObjectByName("StaffShirt");
  const strap = body.getObjectByName("Lanyard");
  const belt = body.getObjectByName("Belt");
  const panel = body.getObjectByName("RadioPanel");
  const unavailable = !(
    shirt instanceof THREE.Mesh &&
    strap instanceof THREE.Mesh &&
    belt instanceof THREE.Mesh &&
    panel
  );
  if (unavailable) return;
  const material: THREE.Material = shirt.material;
  const physical = material instanceof THREE.MeshPhysicalMaterial;
  if (!physical) return;
  const source = strap.geometry.getAttribute("position");
  const ribbon = Array.from({ length: source.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(source, i));
  const area = new THREE.Box3().setFromPoints(ribbon).expandByScalar(0.017);
  const row = (v: THREE.Vector3) => Math.floor((v.y - area.min.y) / 0.014);
  const grid = Array.from({ length: row(area.max) + 1 }, () => [] as THREE.Vector3[]);
  for (const position of ribbon) {
    const level = row(position);
    for (let i = level - 1; i <= level + 1; i++) grid[i].push(position);
  }
  const rest = shirt.geometry.getAttribute("position");
  const values = new Uint8Array(rest.count * 2);
  const p = new THREE.Vector3();
  for (let i = 0; i < rest.count; i++) {
    p.fromBufferAttribute(rest, i);
    // 角度は頂点で腰帯の接平面を選ぶためだけに使う。折り目の高さまで
    // 頂点で決めると、面の境界で勾配が跳ねて三角模様が浮き出る。
    const angle = Math.atan2((p.x + 0.035) / 0.174, (p.z - 0.078) / 0.132);
    values[2 * i + 1] = Math.round(255 * ((angle / (2 * Math.PI) + 1) % 1));
    const near = area.containsPoint(p);
    if (!near) continue;
    let distance2 = Infinity;
    for (const q of grid[row(p)]) distance2 = Math.min(distance2, p.distanceToSquared(q));
    values[2 * i] = Math.round(255 * (1 - THREE.MathUtils.smoothstep(Math.sqrt(distance2), 0.002, 0.014)));
  }
  shirt.geometry.setAttribute("strapShade", new THREE.BufferAttribute(values, 2, true));
  const planes = new Float32Array(8 * beltSections);
  belt.userData.creasePlanes = planes;
  const local = new THREE.Matrix4();
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + "/strap";
  const original = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    original.call(material, shader, renderer);
    shader.uniforms.uWaistPlanes = { value: planes };
    // Belt はスキニング後もシャツと同じ親に残る。帯の座標系には
    // 骨盤側に固定した無線機のソケットを使う。
    shader.uniforms.uWaistLocal = {
      get value() {
        return local
          .copy((panel.parent ?? body).matrixWorld)
          .invert()
          .multiply(shirt.matrixWorld);
      },
    };
    shader.uniforms.uWaist = {
      get value() {
        return Number(belt.visible);
      },
    };
    shader.uniforms.uStrapTilt = {
      get value() {
        return strap.userData.tilt ?? 0;
      },
    };
    shader.uniforms.uStrap = {
      get value() {
        return Number(strap.visible);
      },
    };
    shader.vertexShader =
      `uniform float uStrapTilt;
      uniform mat4 uWaistLocal;
      uniform vec4 uWaistPlanes[${2 * beltSections}];
      attribute vec2 strapShade;
      varying vec3 vStrapShade;\n` +
      shader.vertexShader.replace(
        "#include <skinning_vertex>",
        `#include <skinning_vertex>
        float release = smoothstep(.002,.016,uStrapTilt*max(0.,1.316-position.y));
        float section = strapShade.y * ${beltSections}.;
        int first = 2*(int(section) % ${beltSections});
        int next = (first+2) % ${2 * beltSections};
        vec4 beltSpace = uWaistLocal*vec4(transformed,1.);
        vec4 waistPlane = mix(uWaistPlanes[first],uWaistPlanes[next],fract(section));
        vec4 outerPlane = mix(uWaistPlanes[first+1],uWaistPlanes[next+1],fract(section));
        vStrapShade = vec3(strapShade.x*(1.-release),dot(waistPlane,beltSpace),dot(outerPlane,beltSpace));`
      );
    shader.fragmentShader =
      "uniform float uStrap,uWaist; varying vec3 vStrapShade;\n" +
      shader.fragmentShader
        .replace(
          "#include <normal_fragment_maps>",
          `#include <normal_fragment_maps>
          float webEdge = length(vStrapShade.yz)-.019;
          float imprint = (1.-smoothstep(-.005,.011,webEdge))*uWaist;
          float fold = 0.;
          if (webEdge < .061) {
            vec3 grain = vDetailPos*.037;
            vec2 offset = (grain.xz-vec2(-.035,.078))/vec2(.174,.132);
            float phase = atan(offset.x,offset.y);
            float twist = (grain.y-.9285)*59.;
            float bunching = sin(phase*23.+twist)+.57*sin(phase*17.-.72*twist)+.36*sin(phase*39.+1.3*twist);
            fold = (1.-smoothstep(.004,.061,webEdge))*(.255*bunching)*uWaist;
          }
          float ridge = 1.-smoothstep(0.,.016,abs(webEdge-.009));
          float gathers = .0046*fold - .0024*imprint + .00125*ridge*uWaist;
          normal = detailBump(-vViewPosition, normal, vec2(dFdx(gathers), dFdy(gathers)),faceDirection);`
        )
        .replace(
          "#include <opaque_fragment>",
          `outgoingLight *= max(.22,1. - .39 * vStrapShade.x * uStrap - .56 * imprint + .34 * fold);
        #include <opaque_fragment>`
        );
  };
}

// 曲がるベルトとコードだけ動的バッファを持つ。ケースの位置を更新するたびに
// 元の座標へ加算すると、一時停止中でもベルトやケーブルが伸びてしまう。
function flexGear(mesh: THREE.Mesh) {
  const geometry: THREE.BufferGeometry = mesh.geometry;
  const rest = geometry.getAttribute("position");
  const fitted = new THREE.Float32BufferAttribute(new Float32Array(rest.count * 3), 3);
  fitted.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < rest.count; i++) fitted.setXYZ(i, rest.getX(i), rest.getY(i), rest.getZ(i));
  geometry.setAttribute("restPosition", rest);
  geometry.setAttribute("position", fitted);
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius += 0.09;
  const updateNormals = clothNormals(geometry);
  function finish() {
    fitted.needsUpdate = true;
    updateNormals();
  }
  return { rest, fitted, finish };
}

// 胴に付けたローカル回転では歩行の慣性が消える。支持点をワールドで
// 追い、重力と支持点の加速度が作る下向きの方向へ減衰しながら緩める。
function suspended(arm: number, low: number, high: number) {
  const previous = new THREE.Vector3(),
    speed = new THREE.Vector3(),
    v = new THREE.Vector3(),
    force = new THREE.Vector3();
  const up = new THREE.Vector3(),
    front = new THREE.Vector3();
  let angle = 0,
    spin = 0,
    initialized = false;
  return (dt: number, pivot: THREE.Vector3, frame: THREE.Matrix4, outward: THREE.Vector3, seek = false) => {
    const snap = seek || !initialized || dt > 0.1 || pivot.distanceToSquared(previous) > 0.05;
    const paused = dt <= 0 && initialized && !seek;
    if (paused) return angle;
    const step = Math.max(1 / 120, dt);
    if (snap) {
      v.set(0, 0, 0);
      speed.set(0, 0, 0);
    } else v.subVectors(pivot, previous).multiplyScalar(1 / step);
    force
      .copy(speed)
      .sub(v)
      .multiplyScalar(0.27 / step)
      .clampLength(0, 6);
    force.y -= 9.81;
    up.set(0, 1, 0).transformDirection(frame);
    front.copy(outward).transformDirection(frame);
    const goal = THREE.MathUtils.clamp(Math.atan2(force.dot(front), -force.dot(up)), low, high);
    previous.copy(pivot);
    speed.copy(v);
    initialized = true;
    if (snap) {
      spin = 0;
      angle = goal;
      return angle;
    }
    // 陽的に長いフレームを一括積分すると、振り返りで留め具が跳ねる。
    const steps = Math.ceil(step * 120),
      h = step / steps,
      omega = Math.sqrt(9.81 / arm);
    for (let i = 0; i < steps; i++) {
      spin += h * (omega * omega * (goal - angle) - 1.36 * omega * spin);
      angle += h * spin;
      const contact = angle < low || angle > high;
      if (contact) {
        angle = THREE.MathUtils.clamp(angle, low, high);
        spin = 0;
      }
    }
    return angle;
  };
}

function bindPass(body: THREE.Group, shirt: THREE.SkinnedMesh) {
  const strap = body.getObjectByName("Lanyard");
  const unavailable = !(strap instanceof THREE.Mesh) || !strap.parent;
  if (unavailable) return;
  const socket = strap.parent!;
  const hard: THREE.Mesh[] = [];
  body.traverse(node => {
    const held =
      node instanceof THREE.Mesh && node.userData.garment === "Pass" && node !== strap && node.name !== "CableClip";
    if (held) hard.push(node);
  });
  const hinge = new THREE.Vector3(0, 1.316, 0.188);
  const { position, simulatedPosition } = strap.geometry.attributes;
  const fit = strapContact(strap, shirt);
  const rotate = new THREE.Quaternion();
  const axis = new THREE.Vector3(1, 0, 0),
    out = new THREE.Vector3(0, 0, 1);
  const point = new THREE.Vector3(),
    origin = new THREE.Vector3(),
    target = new THREE.Vector3();
  const angle = suspended(0.173, 0, 0.48);
  const frame = new THREE.Matrix4();
  const normals = clothNormals(strap.geometry);
  const free = Array.from({ length: position.count }, (_, i) => i).filter(i => position.getY(i) < hinge.y + 0.01);
  return (dt: number) => {
    socket.updateWorldMatrix(true, false);
    origin.copy(hinge).applyMatrix4(socket.matrixWorld);
    // 停止中に別の姿勢へシークした場合は、前傾中の振れを直立した胸に持ち越さない。
    // カメラを回しただけなら、揺れていた名札も同じ位置に留める。
    const seek = dt <= 0 && !frame.equals(socket.matrixWorld);
    frame.copy(socket.matrixWorld);
    const tilt = angle(dt, origin, frame, out, seek);
    strap.userData.tilt = tilt;
    rotate.setFromAxisAngle(axis, -tilt);
    for (const item of hard) {
      item.quaternion.copy(rotate);
      item.position.copy(hinge).applyQuaternion(rotate).negate().add(hinge);
    }
    // 軽量描画では格子を更新しないコマも金具が動く。前の傾きを重ねない。
    position.copyArray(simulatedPosition.array);
    fit?.(socket.matrixWorld);
    // 首の後ろと胸上部の布はそのまま、両端の輪は金具の回転に固定する。
    const hanging = tilt >= 0.0001;
    if (hanging)
      for (const i of free) {
        point.fromBufferAttribute(position, i);
        target.copy(point).sub(hinge).applyQuaternion(rotate).add(hinge);
        point.lerp(target, 1 - THREE.MathUtils.smoothstep(point.y, 1.221, hinge.y));
        position.setXYZ(i, point.x, point.y, point.z);
      }
    position.needsUpdate = true;
    normals();
  };
}

type WaistPoint = { index: number; rest: THREE.Vector3; position: THREE.Vector3 };

// 座位の腿の上ではポロの裾が幅4cmから数mmに畳まれる。
// そこへ帯を縫い付けると、バックルも膝側へ折れる。圧縮された区間は
// 縦糸をたどって帯を滑らせ、帯幅と布の外側の接平面を保つ。
function beltClearance(columns: WaistPoint[][], pin: (target: THREE.Vector3) => WaistPoint) {
  const { smoothstep } = THREE.MathUtils;
  const probe = new THREE.Vector3();
  const rows = columns.map(column => {
    const front = smoothstep(column[2].rest.z, 0.036, 0.164);
    const profile = column.slice();
    while (profile.length < 26) {
      probe.copy(profile[profile.length - 1].rest);
      probe.y += 0.01;
      profile.push(pin(probe));
    }
    return {
      column,
      profile,
      front,
      center: new THREE.Vector3(),
      rise: new THREE.Vector3(),
      normal: new THREE.Vector3(),
      offset: 0,
      edge: column.map(() => new THREE.Vector3()),
    };
  });
  const abdomen = rows.filter(r => r.front > 0.92);
  const next = rows.map((_, i) => rows[(i + 1) % rows.length]);
  const prev = rows.map((_, i) => rows[(i + rows.length - 1) % rows.length]);
  const smooth = rows.map(() => new THREE.Vector3());
  const pressure = new Float32Array(rows.length);
  const along = new THREE.Vector3();

  function soften(key: "center" | "rise") {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < rows.length; i++)
        smooth[i].addVectors(next[i][key], prev[i][key]).multiplyScalar(0.25).addScaledVector(rows[i][key], 0.5);
      for (let i = 0; i < rows.length; i++) rows[i][key].copy(smooth[i]);
    }
  }

  return (sample: (point: WaistPoint) => void) => {
    let span = 0,
      lift = 0;
    for (const { column } of abdomen) {
      span += column[4].position.y - column[0].position.y;
      lift += column[0].position.y - column[0].rest.y;
    }
    const load = 1 - smoothstep(span / abdomen.length, 0.008, 0.035);
    const loose = load <= 0;
    if (loose) return 0;
    const shift = Math.max(0, lift / abdomen.length) + 0.008 + 0.016 * load;

    for (const { column, profile, front, edge, center, rise } of rows) {
      const low = column[0];
      const floor = Math.max(low.position.y + 0.01 * load, low.rest.y + shift * (0.82 + 0.18 * front));
      for (let j = 5; j < profile.length; j++) sample(profile[j]);
      let j = 1;
      for (let i = 0; i < 5; i++) {
        const y = floor + 0.00965 * i;
        while (j + 1 < profile.length && profile[j].position.y < y) j++;
        const a = profile[j - 1].position,
          b = profile[j].position;
        const t = THREE.MathUtils.clamp((y - a.y) / Math.max(0.000001, b.y - a.y), 0, 1);
        edge[i].lerpVectors(a, b, t);
      }
      center.lerpVectors(edge[0], edge[4], 0.5);
      rise.subVectors(edge[4], edge[0]).normalize();
    }
    soften("center");
    soften("rise");
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const { center, rise, normal, profile, edge } = row;
      along.subVectors(next[i].center, prev[i].center).normalize();
      normal.crossVectors(along, rise).normalize();
      rise.crossVectors(normal, along);
      row.offset = 0;
      for (const v of edge) row.offset = Math.max(row.offset, probe.subVectors(v, center).dot(normal));
      for (const p of profile) {
        probe.subVectors(p.position, center);
        const behindFold = Math.abs(probe.y) > 0.022 || Math.abs(probe.dot(rise)) > 0.022;
        if (behindFold) continue;
        row.offset = Math.max(row.offset, probe.dot(normal));
      }
    }
    // 太腿の山に乗った隣の区間と張力を分ける。片側だけ押すと鋭い角になる。
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < rows.length; i++)
        pressure[i] = Math.max(rows[i].offset, 0.5 * (next[i].offset + prev[i].offset));
      for (let i = 0; i < rows.length; i++) rows[i].offset = pressure[i];
    }
    for (const { column, center, rise, normal, front, offset, edge } of rows) {
      const mix = Math.min(1, load * 2);
      const flank = smoothstep(-column[2].rest.x, 0.154, 0.196);
      const seam = 0.0006 + 0.0042 * flank * smoothstep(front, 0, 0.21);
      center.addScaledVector(normal, offset + 0.0003 + seam * load * (1 - front));
      for (let i = 0; i < 5; i++) {
        probe.copy(center).addScaledVector(rise, (i - 2) * 0.0098);
        const gap = along.subVectors(probe, edge[i]).dot(normal);
        const side = (1 - smoothstep(column[2].rest.x, -0.0985, -0.05)) * smoothstep(front, 0.19, 0.58);
        // 平らな断面だと座る際に裾をまたいで大きく浮く。折り返しを通る
        // 下端と脇の縫い目は残し、板ばねで固定された部分を除いて帯をたわませる。
        const open = 1 - smoothstep(column[2].rest.x, 0.065, 0.11) * (1 - smoothstep(front, 0, 0.28));
        const lower = Math.max(0, gap - 0.0015) * 0.68 * side;
        const upper = Math.min(0.008, Math.max(0, gap - 0.00015)) * 0.76 * open;
        const guard = 1 - 0.49 * flank * smoothstep(i, 2, 3.5);
        const under = (1 - smoothstep(front, 0.23, 0.34)) * flank;
        const tension = THREE.MathUtils.lerp(lower, upper * guard, Math.max(under * 0.55, smoothstep(i, 0, 1.8)));
        probe.addScaledVector(normal, -tension);
        column[i].position.lerp(probe, mix);
      }
    }
    return load;
  };
}

// 裾は座ると太ももの上へ回り込む。ウェイトだけを骨盤と共有しても
// 腰帯の厚みと金具の奥行きがそのままシャツを突き抜ける。
// 帯の各断面を布上の点に留め、厚みは動いた後の接平面から測る。
export function bindRadioContact(body: THREE.Group) {
  const kit = new Map<string, THREE.Mesh>();
  body.traverse(mesh => {
    const radio = mesh instanceof THREE.Mesh && mesh.userData.garment === "Radio";
    if (radio) kit.set(mesh.name, mesh);
  });
  const belt = kit.get("Belt"),
    buckle = kit.get("Buckle"),
    cable = kit.get("Headset"),
    mount = kit.get("IntercomMount"),
    panel = kit.get("RadioPanel");
  const socket = panel?.parent;
  const hook = body.getObjectByName("CableClip");
  const shirt = body.getObjectByName("StaffShirt");
  const torso = body.getObjectByName("Torso");
  const unavailable =
    !belt ||
    !buckle ||
    !(cable instanceof THREE.SkinnedMesh) ||
    !panel ||
    !mount ||
    !socket ||
    !torso ||
    !(hook instanceof THREE.Mesh) ||
    !(shirt instanceof THREE.SkinnedMesh);
  if (unavailable) return;
  const pass = bindPass(body, shirt);
  const casing = [...kit.values()].filter(mesh => !(mesh instanceof THREE.SkinnedMesh) && mesh !== mount);
  const cloth = shirt.geometry.getAttribute("restPosition");
  const waist = Array.from({ length: 57 }, () => [] as number[]);
  for (let i = 0; i < cloth.count; i++) {
    const near = cloth.getY(i) > 0.89 && cloth.getY(i) < 1.44;
    if (near) waist[Math.floor(cloth.getY(i) * 100) - 88].push(i);
  }
  const point = new THREE.Vector3();
  const pins = new Map<number, WaistPoint>();
  function pin(target: THREE.Vector3) {
    let nearest = Infinity,
      index = 0;
    const y = Math.floor(target.y * 100) - 88;
    for (let row = Math.max(0, y - 1); row <= Math.min(waist.length - 1, y + 1); row++)
      for (const i of waist[row]) {
        const x = cloth.getX(i) - target.x;
        const beyond = x * x >= nearest;
        if (beyond) continue;
        const z = cloth.getZ(i) - target.z;
        const y = cloth.getY(i) - target.y;
        const distance = x * x + y * y + z * z;
        const closer = distance < nearest;
        if (!closer) continue;
        nearest = distance;
        index = i;
      }
    const previous = pins.get(index);
    if (previous) return previous;
    const rest = new THREE.Vector3().fromBufferAttribute(cloth, index);
    const result = { index, rest, position: rest.clone() };
    pins.set(index, result);
    return result;
  }

  // UV の横軸が周方向、縦軸の中央が中立面。配信用の圧縮で三角形を
  // 並べ替えるため、型紙の行・列に頂点番号を直接割り当てられない。
  const webbing = flexGear(belt);
  const uv = belt.geometry.getAttribute("uv");
  const columns = new Map<number, WaistPoint[]>();
  const target = new THREE.Vector3();
  const proximity = new Map<number, number[]>();
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const column = columns.get(u) ?? [];
    const match = pin(target.fromBufferAttribute(webbing.rest, i));
    const j = Math.round(uv.getY(i) * 4);
    const distance = target.distanceToSquared(match.rest);
    const best = proximity.get(u) ?? [];
    const closer = distance < (best[j] ?? Infinity);
    if (!closer) continue;
    column[j] = match;
    best[j] = distance;
    proximity.set(u, best);
    columns.set(u, column);
  }
  const tangent = new THREE.Vector3(),
    rise = new THREE.Vector3(),
    normal = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const ring = [...columns.keys()].sort((a, b) => a - b);
  const support = Array.from({ length: uv.count }, (_, i) => columns.get(uv.getX(i))![Math.round(uv.getY(i) * 4)]);
  const waistPins = [...pins.values()];
  const lift = beltClearance(
    ring.map(u => columns.get(u)!),
    pin
  );
  const planes: Float32Array | undefined = belt.userData.creasePlanes;
  const ribs = ring.map((u, i) => {
    const section = Math.round((i * beltSections) / ring.length);
    const record = planes && i === Math.round((section * ring.length) / beltSections);
    const k = section * 8;
    const left = columns.get(ring[(i + ring.length - 1) % ring.length])![2];
    const right = columns.get(ring[(i + 1) % ring.length])![2];
    const [bottom, , center, , top] = columns.get(u)!;
    const rotation = new THREE.Quaternion();
    function orientation() {
      tangent.subVectors(right.position, left.position).normalize();
      rise.subVectors(top.position, bottom.position);
      normal.crossVectors(tangent, rise).normalize();
      rise.crossVectors(normal, tangent);
      // 接触影を高さだけで描くと座位で太腿上の水平な裾にまで届く。
      // 帯の幅と表面の向きの両方を保存し、布から帯までの距離を補間する。
      if (record) {
        rise.toArray(planes, k);
        planes[k + 3] = -rise.dot(center.position);
        normal.toArray(planes, k + 4);
        planes[k + 7] = -normal.dot(center.position);
      }
      return rotation.setFromRotationMatrix(basis.makeBasis(tangent, rise, normal));
    }
    const inverse = orientation().clone().invert();
    return { center, rotation, update: () => orientation().multiply(inverse) };
  });
  const directions = new Map(ring.map((u, i) => [u, ribs[i].rotation]));
  const rotations = Array.from({ length: uv.count }, (_, i) => directions.get(uv.getX(i))!);
  function clipAt(mesh: THREE.Mesh) {
    mesh.geometry.computeBoundingSphere();
    const target = mesh.geometry.boundingSphere!.center;
    return ribs.reduce((best, col) =>
      col.center.rest.distanceToSquared(target) < best.center.rest.distanceToSquared(target) ? col : best
    );
  }
  const latch = clipAt(buckle),
    clip = clipAt(panel);
  const clasp = flexGear(buckle);
  const lead = flexGear(cable);
  const shirtPosition = shirt.geometry.getAttribute("position");
  const relative = new THREE.Matrix4();
  const offset = new THREE.Vector3();
  const hinge = new THREE.Vector3(0.1266322, 0.93678112, -0.0026944);
  const axis = new THREE.Vector3(0.57357644, 0, 0.81915204);
  const front = new THREE.Vector3(axis.z, 0, -axis.x);
  const pack = suspended(0.078, -0.017, 0.078);
  const drop = suspended(0.104, -0.21, 0.21);
  const turn = new THREE.Quaternion(),
    matrix = new THREE.Matrix4();
  const center = new THREE.Vector3(),
    origin = new THREE.Vector3(),
    one = new THREE.Vector3(1, 1, 1);
  const back = new THREE.Vector3(0, 0, -1);
  const tether = new THREE.Vector3();
  const anchor = hook.geometry.getAttribute("position");
  const reference = new THREE.Vector3().fromBufferAttribute(hook.geometry.getAttribute("restPosition"), 0);
  // 腰の全点で骨盤と胴の逆バインド行列を掛け直すと、座位だけで
  // 毎フレーム4000回を超える。2つのソケットは既に同じ行列を持つ。
  const { skinIndex, skinWeight } = shirt.geometry.attributes;
  const bones = shirt.skeleton.bones;
  const waistOnly = [...pins.values()].every(
    ({ index }) => bones[skinIndex.getX(index)] === socket.parent && bones[skinIndex.getY(index)] === torso
  );
  const sample = waistOnly
    ? ({ index, position }: WaistPoint) => {
        position.fromBufferAttribute(shirtPosition, index);
        position.lerp(point.copy(position).applyMatrix4(relative), skinWeight.getY(index));
      }
    : (p: WaistPoint) => shirt.getVertexPosition(p.index, p.position).applyMatrix4(relative);
  const collar = hook.parent!;
  const upper = bindHeadsetLead(cable, collar, lead.rest, lead.fitted);
  const lower = bindRadioLead(shirt, collar, lead.rest, lead.fitted, upper.startIndex);
  return (dt: number) => {
    pass?.(dt);
    socket.updateWorldMatrix(true, false);
    collar.updateWorldMatrix(true, false);
    if (!waistOnly) shirt.updateMatrixWorld(true);
    relative
      .copy(socket.matrixWorld)
      .invert()
      .multiply(waistOnly ? collar.matrixWorld : shirt.matrixWorld);
    for (const p of waistPins) sample(p);
    belt.userData.folding = lift(sample);
    for (const rib of ribs) rib.update();
    for (let i = 0; i < support.length; i++) {
      const pin = support[i];
      point.fromBufferAttribute(webbing.rest, i).sub(pin.rest).applyQuaternion(rotations[i]).add(pin.position);
      webbing.fitted.setXYZ(i, point.x, point.y, point.z);
    }
    webbing.finish();
    for (let i = 0; i < clasp.rest.count; i++) {
      point
        .fromBufferAttribute(clasp.rest, i)
        .sub(latch.center.rest)
        .applyQuaternion(latch.rotation)
        .add(latch.center.position);
      clasp.fitted.setXYZ(i, point.x, point.y, point.z);
    }
    clasp.finish();

    // 板ばねは腰に残し、筐体だけを留め軸から吊る。プラグを回転させず
    // 座標だけ動かすと、本体が傾いた瞬間にコードが根元で折れる。
    mount.position.copy(clip.center.rest).applyQuaternion(clip.rotation).negate().add(clip.center.position);
    mount.quaternion.copy(clip.rotation);
    matrix.compose(mount.position, mount.quaternion, one).premultiply(socket.matrixWorld);
    origin.copy(hinge).applyMatrix4(matrix);
    const pitch = 0.018 + pack(dt, origin, matrix, front);
    const swing = drop(dt, origin, matrix, back);
    center.copy(hinge).applyQuaternion(clip.rotation).add(mount.position);
    turn.setFromAxisAngle(axis, pitch).premultiply(clip.rotation);
    offset.copy(hinge).applyQuaternion(turn).negate().add(center);
    for (const mesh of casing) {
      mesh.position.copy(offset);
      mesh.quaternion.copy(turn);
    }
    relative.copy(collar.matrixWorld).invert().multiply(socket.matrixWorld);
    matrix.compose(offset, turn, one).premultiply(relative);
    tether.fromBufferAttribute(anchor, 0).sub(reference);
    lower(matrix, tether, swing, belt.userData.folding);
    upper.update(tether);
    lead.finish();
  };
}
