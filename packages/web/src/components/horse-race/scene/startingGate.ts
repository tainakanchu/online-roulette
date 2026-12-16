import * as THREE from "three";
import { centroidColors } from "./centroidColors";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { loadModel, takeNode, type ModelNode } from "./models";
import { createGateDetail, type GateDetail } from "./gateTextures";
import { BUMP_GLSL } from "./surfaceCommon";
import { gateLeaf, gateLeafFinish, GATE_PIN } from "./startingGateDoor";
import { createWornPaintMaterial, gateCushion } from "./wornPaint";
import { axleHeight, axleOffset, gateWheel } from "./gateWheel";
import { GateContact } from "./gateContact";
import { gateEnamel, gateFixtures, GATE_HEADER, NUMBER_PLATE } from "./gateFixtures";

// スタートゲート（発馬機）。Blender で作ったモジュール（public/models/starting-gate.glb）を馬の頭数ぶん並べて組む。
// glb を読み込む前や読み込めなかったときは、箱を組み合わせた簡易なゲートを使う。

/** glb のモジュールは馬房の幅 1.7 で作ってあり、頭数に合わせて幅方向（z）だけ伸び縮みさせる */
const MODULE_PITCH = 1.7;
/** 馬房の前端と後端の x。馬は鼻先から尾の先まで約 3.9 あるので、その外側に扉が来る奥行きにする */
const STALL_FRONT = 2.3;
const STALL_BACK = -2.3;
/**
 * ゲート用の 3D テクスチャ（剥がれ・錆・汚れ）。生成に 100ms ほどかかり、ゲートは頭数が変わるたびに組み直すので、
 * 1 回だけ作って使い回し、シーンを破棄するときに releaseGateDetail で捨てる
 */
let gateDetail: GateDetail | null = null;
const getGateDetail = () => {
  gateDetail ??= createGateDetail();
  return gateDetail.texture;
};
export const releaseGateDetail = () => {
  gateDetail?.dispose();
  gateDetail = null;
};

// One continuous header, even with an odd number of stalls. The second row
// of the atlas supplies the individual number plates over the hinges.
function gateSigns(numbers: number[]) {
  const canvas = document.createElement("canvas");
  const bay = 192;
  canvas.width = numbers.length * bay;
  canvas.height = 480;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(1, 2);
  const width = canvas.width;
  const finish = ctx.createLinearGradient(0, 0, 0, 48);
  finish.addColorStop(0, "#0b1b18");
  finish.addColorStop(0.08, "#1c3b30");
  finish.addColorStop(0.19, "#315f48");
  finish.addColorStop(0.55, "#2c6148");
  finish.addColorStop(0.89, "#1c4833");
  finish.addColorStop(1, "#102a21");
  ctx.fillStyle = finish;
  ctx.fillRect(0, 0, width, 48);
  // The enamel darkens at the folded joins. Print the lettering last so
  // a joint cannot cut a black stripe through a white stroke.
  for (let i = 1; i < numbers.length; i++) {
    const x = i * bay;
    const joint = ctx.createLinearGradient(x - 11, 0, x + 5, 0);
    joint.addColorStop(0, "rgba(7,20,13,0)");
    joint.addColorStop(0.65, "rgba(7,20,13,0.28)");
    joint.addColorStop(0.73, "rgba(7,20,13,0.55)");
    joint.addColorStop(0.8, "rgba(198,204,186,0.24)");
    joint.addColorStop(1, "rgba(198,204,186,0)");
    ctx.fillStyle = joint;
    ctx.fillRect(x - 11, 0, 16, 48);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const face = ctx.createLinearGradient(0, 4, 0, 44);
  face.addColorStop(0, "#a9b9ae");
  face.addColorStop(0.24, "#edece1");
  face.addColorStop(0.75, "#faf9ee");
  face.addColorStop(1, "#d4d7c8");
  function raised(label: string, x: number, span: number) {
    ctx.fillStyle = "#102c20";
    ctx.fillText(label, x + 0.8, 27.9, span);
    ctx.fillStyle = "#879185";
    ctx.fillText(label, x + 0.35, 26.9, span);
    ctx.fillStyle = face;
    ctx.fillText(label, x, 26, span);
  }
  const end = Math.min(182, width * 0.23);
  if (numbers.length >= 4) {
    ctx.font = "900 36px sans-serif";
    raised("中 山", end * 0.5, end * 0.85);
    raised("中 山", width - end * 0.5, end * 0.85);
    // 両端の場名と中央の英文の間に細い金色の区切りを入れる。
    ctx.fillStyle = "#cdbc91";
    for (const x of [end, width - end]) ctx.fillRect(x - 2, 7, 4, 34);
  }
  const repeat = numbers.length >= 11 ? 2 : 1;
  const start = numbers.length >= 4 ? end : 0;
  const span = (width - 2 * start) / repeat;
  ctx.font = "900 42px Arial, sans-serif";
  for (let i = 0; i < repeat; i++) {
    raised("NAKAYAMA  RACECOURSE", start + span * (i + 0.5), span * 0.94);
  }
  ctx.fillStyle = "#06402b";
  ctx.fillRect(0, 48, canvas.width, bay);
  numbers.forEach((number, i) => {
    const x = i * bay;
    const enamel = ctx.createLinearGradient(0, 53, 0, 235);
    // The upper strip sits in the shadow of the folded visor. Leave
    // a dull reflection of the sky on the exposed lower half.
    enamel.addColorStop(0, "#806222");
    enamel.addColorStop(0.12, "#d9aa24");
    enamel.addColorStop(0.23, "#ffdb28");
    enamel.addColorStop(0.59, "#ffdf42");
    enamel.addColorStop(0.95, "#e8b81a");
    enamel.addColorStop(1, "#b58422");
    ctx.fillStyle = enamel;
    ctx.fillRect(x + 5, 53, bay - 10, bay - 10);
    ctx.strokeStyle = "rgba(125, 87, 16, 0.46)";
    ctx.lineWidth = 2.4;
    ctx.strokeRect(x + 9, 57, bay - 18, bay - 18);
    ctx.fillStyle = "#17221b";
    ctx.font = "900 164px Arial, sans-serif";
    ctx.fillText(String(number), x + bay / 2, 155, bay - 24);
    for (const dx of [17, bay - 17]) {
      for (const y of [66, 221]) {
        ctx.fillStyle = "#72512b";
        ctx.beginPath();
        ctx.arc(x + dx, y, 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#eee5bc";
        ctx.fillRect(x + dx - 2, y - 3, 4, 3);
      }
    }
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// Use the gate's existing 3D paint map for wash marks. The white letters
// have slightly raised rims while the dark numbers are printed on enamel.
function signFinish(map: THREE.CanvasTexture) {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.42 });
  material.onBeforeCompile = shader => {
    shader.uniforms.uFinish = { value: getGateDetail() };
    const coord = "centroid varying vec2 vSign;\n";
    shader.vertexShader =
      coord +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      vSign = position.zy;
    `
      );
    shader.fragmentShader =
      coord +
      "uniform sampler3D uFinish;\n" +
      BUMP_GLSL +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        vec4 paint = texture(uFinish, vec3(vSign.x * 0.19, vSign.y * 0.58, vSign.x * 0.77));
        float letters = step(4.2, vSign.y) * smoothstep(0.18, 0.53, diffuseColor.b);
        float wash = smoothstep(0.28, 0.81, paint.b);
        diffuseColor.rgb *= (1.0 - 0.24 * wash + 0.11 * (paint.g - 0.5));
      `
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `
        #include <roughnessmap_fragment>
        roughnessFactor += 0.16 * wash + 0.11 * letters;
      `
        )
        .replace(
          "#include <normal_fragment_maps>",
          `
        #include <normal_fragment_maps>
        normal = bumpNormal(-vViewPosition, normal, 0.0038 * letters + 0.0015 * paint.a);
      `
        );
  };
  return material;
}

export interface GateModel {
  partition: ModelNode;
  doorLeft: ModelNode;
  doorRight: ModelNode;
  rearDoorLeft: ModelNode;
  rearDoorRight: ModelNode;
  trussBay: ModelNode;
  signPanel: ModelNode;
  endFrameLeft: ModelNode;
  endFrameRight: ModelNode;
  /** 前扉を開ききったときの Y 回転（ラジアン）。Blender 側で決めた向き */
  openAngles: { left: number; right: number };
}

/** starting-gate.glb を読み込む。ノードが欠けていたら失敗にする（簡易なゲートのまま使う） */
export const loadGateModel = async (): Promise<GateModel> => {
  const gltf = await loadModel("starting-gate.glb");
  const node = (name: string) => {
    const found = takeNode(gltf, name);
    if (!found || found.parts.length === 0) throw new Error(`starting-gate.glb: ${name} not found`);
    return found;
  };
  const openAngle = (name: string, fallback: number) => {
    const degrees = gltf.scene.getObjectByName(name)?.userData.open_angle_degrees;
    return typeof degrees === "number" ? THREE.MathUtils.degToRad(degrees) : fallback;
  };
  return {
    partition: node("Partition"),
    doorLeft: node("DoorLeft"),
    doorRight: node("DoorRight"),
    rearDoorLeft: node("RearDoorLeft"),
    rearDoorRight: node("RearDoorRight"),
    trussBay: node("TrussBay"),
    signPanel: node("SignPanel"),
    endFrameLeft: node("EndFrameLeft"),
    endFrameRight: node("EndFrameRight"),
    openAngles: { left: openAngle("DoorLeft", Math.PI / 2), right: openAngle("DoorRight", -Math.PI / 2) },
  };
};

interface DoorSet {
  mesh: THREE.InstancedMesh;
  /** 各馬房の蝶番の位置 */
  hinges: THREE.Vector3[];
  openAngle: number;
  scaleZ: number;
}

export class StartingGate {
  readonly group = new THREE.Group();
  private readonly materials = new Map<string, THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  /** 箱で組んだ簡易なゲートの扉 */
  private readonly simpleDoors: Array<{ pivot: THREE.Group; dir: number }> = [];
  /** glb で組んだゲートの前扉（InstancedMesh） */
  private readonly modelDoors: DoorSet[] = [];
  private openAmount = 0;
  private opening = false;
  /**
   * 枠入り確認ランプ。ゲートの前面の赤いランプで、全馬の枠入りが終わったら後ろの発走委員が点け、
   * 台の上のスターターに知らせる（JRA は 2008 年から）。ゲートが開いて馬が出たら消す
   */
  private lampOn = false;
  /** ゲートが開いてからランプを消すまでの残り秒数（消す予定がなければ Infinity） */
  private lampOffIn = Infinity;
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(lanes: number[], laneWidth: number, model: GateModel | null, numbers: number[]) {
    if (model) {
      const map = this.track(gateSigns(numbers));
      this.materials.set("GateSign", this.track(signFinish(map)));
      this.buildFromModel(lanes, laneWidth, model);
    } else this.buildSimple(lanes, laneWidth);
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  /** Blender 側のマテリアル名 → シーンのマテリアル（錆や汚れはシェーダーで足す） */
  private material(name: string): THREE.Material {
    let material = this.materials.get(name);
    if (material) return material;
    switch (name) {
      case "GateGreen":
        // 緑の鉄骨は塗装が剥げて錆が垂れる（部材が細かく面が多いので、錆は控えめにしないと全体が茶色に見える）
        material = createWornPaintMaterial({
          paint: "#417555",
          wear: 0.095,
          roughness: 0.56,
          metalness: 0.19,
          detail: getGateDetail(),
          scale: 1.4,
        });
        break;
      case "GateWhite":
        material = createWornPaintMaterial({
          paint: "#d8d9d0",
          // 白い扉や柱はこまめに塗り直されるので、剥がれは小さく少なめ
          wear: 0.045,
          roughness: 0.53,
          metalness: 0.12,
          detail: getGateDetail(),
          scale: 1.1,
        });
        break;
      case "GatePad":
        material = gateCushion(getGateDetail());
        break;
      case "GateRubber":
        material = new THREE.MeshStandardMaterial({ color: "#121212", roughness: 0.9 });
        break;
      case "GateLamp":
        // 枠入り確認ランプ。点いている間はブルームで少し光って見える明るさ、消えている間は暗い赤のレンズ
        material = new THREE.MeshStandardMaterial({ color: "#ef1c0d", emissive: "#ff1809", roughness: 0.21 });
        material.onBeforeCompile = shader => {
          shader.fragmentShader = shader.fragmentShader.replace(
            "#include <emissivemap_fragment>",
            `
            #include <emissivemap_fragment>
            // A bright reflector centre behind a darker glass shoulder.
            float lens = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
            // A red perimeter and a brighter ring behind the convex cover.
            float ring = 1.0 - smoothstep(0.018, 0.108, abs(lens - 0.83));
            totalEmissiveRadiance *= 0.065 + 0.63 * pow(lens, 3.6) + 0.35 * ring;
            totalEmissiveRadiance.g += 0.059 * totalEmissiveRadiance.r * pow(lens, 18.0);
          `
          );
        };
        this.applyLamp(material as THREE.MeshStandardMaterial);
        break;
      default:
        material = new THREE.MeshStandardMaterial({ color: "#888888", roughness: 0.6 });
    }
    this.materials.set(name, this.track(material));
    return material;
  }

  private buildFromModel(lanes: number[], laneWidth: number, model: GateModel) {
    const scaleZ = laneWidth / MODULE_PITCH;
    const top = lanes.length ? lanes[0] + laneWidth / 2 : 0;
    const bottom = lanes.length ? lanes[lanes.length - 1] - laneWidth / 2 : 0;
    // 動かない部品はマテリアルごとに 1 つのジオメトリにまとめて描画回数を減らす
    const staticParts = new Map<string, THREE.BufferGeometry[]>();
    const signs: THREE.BufferGeometry[] = [];
    staticParts.set("GateSign", signs);
    const place = (node: ModelNode, position: THREE.Vector3, stretch: boolean) => {
      this.matrix.compose(position, this.quaternion.identity(), new THREE.Vector3(1, 1, stretch ? scaleZ : 1));
      for (const part of node.parts) {
        if (part.materialName === "GateSign") continue;
        // Only the end frames have tyres. Keep the rubber lamp surrounds.
        if (part.materialName === "GateRubber" && (node === model.endFrameLeft || node === model.endFrameRight))
          continue;
        // Replace the flat red end cap with a convex glass lens. The bezel
        // and wiring retain the partition's original position and timing.
        const geometry =
          part.materialName === "GateLamp"
            ? new THREE.SphereGeometry(1, 20, 7, 0, 2 * Math.PI, 0, Math.PI / 2)
                .scale(0.071, 0.046, 0.071)
                .rotateZ(-Math.PI / 2)
                .translate(STALL_FRONT + 0.202, 3.21, position.z)
                .deleteAttribute("uv")
            : part.geometry.clone().applyMatrix4(this.matrix);
        const list = staticParts.get(part.materialName) ?? [];
        list.push(geometry);
        staticParts.set(part.materialName, list);
      }
    };
    const header = gateEnamel(lanes.length * laneWidth, GATE_HEADER.height, lanes.length).translate(
      STALL_FRONT + GATE_HEADER.forward,
      GATE_HEADER.y,
      (top + bottom) * 0.5
    );
    const label = header.getAttribute("uv");
    for (let i = 0; i < label.count; i++) label.setY(i, 0.804 + label.getY(i) * 0.193);
    signs.push(header);
    lanes.forEach((z, bay) => {
      place(model.trussBay, new THREE.Vector3(0, 0, z), true);
      place(model.signPanel, new THREE.Vector3(0, 0, z), true);
      const plate = gateEnamel(NUMBER_PLATE.width, NUMBER_PLATE.height, 1).translate(
        STALL_FRONT + NUMBER_PLATE.forward,
        NUMBER_PLATE.y,
        z
      );
      const uv = plate.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (bay + uv.getX(i)) / lanes.length, 0.01 + 0.78 * uv.getY(i));
      }
      signs.push(plate);
      // 後扉は閉じたまま
      place(
        model.rearDoorLeft,
        new THREE.Vector3(model.rearDoorLeft.origin.x, 0, z + model.rearDoorLeft.origin.z * scaleZ),
        true
      );
      place(
        model.rearDoorRight,
        new THREE.Vector3(model.rearDoorRight.origin.x, 0, z + model.rearDoorRight.origin.z * scaleZ),
        true
      );
    });
    // 仕切りは馬房の境目ごと（頭数 + 1 枚）。厚みは変えない
    for (let i = 0; i <= lanes.length; i += 1) {
      place(model.partition, new THREE.Vector3(0, 0, top - i * laneWidth), false);
    }
    place(model.endFrameLeft, new THREE.Vector3(0, 0, bottom), false);
    place(model.endFrameRight, new THREE.Vector3(0, 0, top), false);
    this.addFrameDetails(lanes, top, bottom, laneWidth, staticParts);
    for (const [name, geometries] of staticParts) {
      const merged = mergeGeometries(geometries);
      geometries.forEach(g => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(this.track(merged), this.material(name));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }

    // 前扉は開閉するので、左右それぞれを馬房の数だけ InstancedMesh で並べる
    const doors: Array<[ModelNode, number]> = [
      [model.doorLeft, model.openAngles.left],
      [model.doorRight, model.openAngles.right],
    ];
    const steel = this.track(gateLeafFinish(getGateDetail()));
    for (const [node, openAngle] of doors) {
      const side = Math.sign(openAngle);
      const hinges = lanes.map(
        z =>
          new THREE.Vector3(
            node.origin.x + GATE_PIN.forward,
            node.origin.y,
            z + (node.origin.z + side * GATE_PIN.lateral) * scaleZ
          )
      );
      const geometry = this.track(gateLeaf(side));
      const mesh = this.track(new THREE.InstancedMesh(geometry, steel, lanes.length));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.modelDoors.push({ mesh, hinges, openAngle, scaleZ });
    }
    this.apply();
  }

  private addFrameDetails(
    lanes: number[],
    top: number,
    bottom: number,
    laneWidth: number,
    parts: Map<string, THREE.BufferGeometry[]>
  ) {
    // The GLB has no UVs on the painted parts. Batch the hardware with
    // those same parts so it gets the same sun shadows and worn finish.
    function add(name: string, geometry: THREE.BufferGeometry, x: number, y: number, z: number) {
      geometry.deleteAttribute("uv");
      parts.get(name)!.push(geometry.translate(x, y, z));
    }
    const steel = (x: number, y: number, z: number, d: number, h: number, w: number) =>
      add("GateGreen", new THREE.BoxGeometry(d, h, w), x, y, z);
    const bolt = (x: number, y: number, z: number, radius: number) =>
      add("GateWhite", new THREE.CylinderGeometry(radius, radius, 0.027, 6).rotateZ(Math.PI / 2), x, y, z);
    const rubber = this.track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.79 }));
    const fittings = gateFixtures(add);
    fittings.header(STALL_FRONT, top, bottom, lanes.length);
    rubber.onBeforeCompile = centroidColors;
    const wheels = this.track(new THREE.InstancedMesh(this.track(gateWheel()), rubber, 4));
    wheels.castShadow = wheels.receiveShadow = true;
    const feet = this.track(new GateContact(4 + 4 * (lanes.length + 1) + lanes.length));
    let index = 0;
    for (const side of [-1, 1]) {
      const edge = side > 0 ? top : bottom;
      const axleZ = edge + side * axleOffset;
      fittings.runningBoard(edge, side);
      for (const x of [STALL_FRONT, STALL_BACK]) {
        wheels.setMatrixAt(index++, this.matrix.makeTranslation(x, axleHeight, axleZ));
        feet.place(x, axleZ, 1.39, 0.97, 0.88);
        fittings.jack(x, edge, side);
        const column = edge + side * 0.24;
        steel(x, 0.59, column, 0.28, 0.54, 0.29);
        for (const y of [0.42, 0.75, 3.69, 4.1]) {
          for (const sign of [-1, 1]) bolt(x + 0.155, y, column + sign * 0.08, 0.016);
        }
        // The polished piston slides into the green sleeve above the jack.
        add("GateWhite", new THREE.CylinderGeometry(0.046, 0.046, 0.49, 10), x + 0.128, 1.29, column);
        add("GateGreen", new THREE.CylinderGeometry(0.077, 0.077, 0.93, 10), x + 0.128, 1.95, column);
        for (const y of [1.52, 2.38]) steel(x + 0.086, y, column, 0.29, 0.078, 0.227);
      }
    }
    for (let i = 0; i <= lanes.length; i++) {
      const z = top - i * laneWidth;
      feet.place(0, z, 6.48, 1.11, 0.43, 0.56);
      for (const x of [STALL_FRONT, 0, STALL_BACK]) feet.place(x, z, 0.71, 0.57, 0.79);
      steel(STALL_FRONT + 0.074, 3.85, z, 0.053, 0.59, 0.13);
      fittings.lamp(STALL_FRONT, z);
      add(
        "GateRubber",
        new THREE.TorusGeometry(0.077, 0.009, 5, 20).rotateY(Math.PI / 2),
        STALL_FRONT + 0.202,
        3.21,
        z
      );
      for (const y of [3.63, 4.11]) bolt(STALL_FRONT + 0.115, y, z, 0.016);
      steel(STALL_FRONT + 0.052, 2.68, z, 0.066, 0.071, 0.147);
      // Forks hold both moving barrels without crossing their sweep.
      const span = (2 * GATE_PIN.lateral * laneWidth) / MODULE_PITCH + 0.08;
      for (const y of GATE_PIN.heights) {
        for (const dy of [-0.132, 0.132]) {
          steel(STALL_FRONT + 0.097, y + dy, z, 0.091, 0.049, 0.05);
          steel(STALL_FRONT + GATE_PIN.forward, y + dy, z, 0.046, 0.049, span);
        }
      }
    }
    for (const z of lanes) {
      // The open front admits more skylight than the closed rear doors.
      feet.place(-0.51, z, 6.65, 2 * laneWidth, 0.29, 0.33);
      steel(STALL_FRONT - 0.014, 4.22, z, 0.075, 0.092, laneWidth);
      fittings.numberCase(STALL_FRONT, z, laneWidth);
      for (const side of [-1, 1]) {
        bolt(STALL_FRONT + 0.092, 4.124, z + side * 0.154, 0.016);
      }
    }
    this.group.add(wheels, feet);
  }

  /** glb を読み込む前に使う、箱を組み合わせた簡易なゲート */
  private buildSimple(lanes: number[], laneWidth: number) {
    const frameMat = this.material("GateGreen");
    const whiteMat = this.material("GateWhite");
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = this.group) => {
      this.track(geo);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    const half = (lanes.length * laneWidth) / 2 + 0.4;
    const centerZ = lanes.length ? (lanes[0] + lanes[lanes.length - 1]) / 2 : 0;
    const depth = STALL_FRONT - STALL_BACK;
    const middle = (STALL_FRONT + STALL_BACK) / 2;
    const beam = add(new THREE.BoxGeometry(0.5, 0.4, half * 2 + 0.6), frameMat);
    beam.position.set(STALL_FRONT - 0.3, 3.2, centerZ);
    const beamBack = add(new THREE.BoxGeometry(0.4, 0.3, half * 2 + 0.6), frameMat);
    beamBack.position.set(STALL_BACK + 0.15, 3.2, centerZ);
    const roofPanel = add(new THREE.BoxGeometry(depth - 0.2, 0.08, half * 2 + 0.6), whiteMat);
    roofPanel.position.set(middle, 3.42, centerZ);
    // 仕切りは柵状にして、中の馬が見えるようにする
    for (let i = 0; i <= lanes.length; i += 1) {
      const z = centerZ - half + 0.4 + i * laneWidth;
      for (const y of [1.05, 2.2, 3.0]) {
        const bar = add(new THREE.BoxGeometry(depth - 0.4, 0.12, 0.08), y === 2.2 ? whiteMat : frameMat);
        bar.position.set(middle, y, z);
      }
      for (const x of [STALL_BACK + 0.15, middle, STALL_FRONT - 0.3]) {
        const leg = add(new THREE.BoxGeometry(0.14, 3.2, 0.14), frameMat);
        leg.position.set(x, 1.6, z);
      }
    }
    // 前扉（中央から両開き）
    lanes.forEach(laneZ => {
      for (const dir of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(
          STALL_FRONT + GATE_PIN.forward,
          1.35,
          laneZ + dir * (laneWidth / 2 - (GATE_PIN.lateral * laneWidth) / MODULE_PITCH)
        );
        const door = add(new THREE.BoxGeometry(0.06, 1.1, laneWidth / 2 - 0.08), whiteMat, pivot);
        door.position.set(
          0.089 - GATE_PIN.forward,
          0,
          -dir * (laneWidth / 4 - (GATE_PIN.lateral * laneWidth) / MODULE_PITCH)
        );
        this.group.add(pivot);
        this.simpleDoors.push({ pivot, dir });
      }
    });
  }

  /** 枠入り確認ランプを点ける / 消す */
  setLamp(on: boolean) {
    this.lampOn = on;
    this.lampOffIn = Infinity;
    const lamp = this.materials.get("GateLamp");
    if (lamp instanceof THREE.MeshStandardMaterial) this.applyLamp(lamp);
  }

  private applyLamp(material: THREE.MeshStandardMaterial) {
    material.emissiveIntensity = this.lampOn ? 2.2 : 0;
    material.color.set(this.lampOn ? "#ef1c0d" : "#4a1412");
  }

  open() {
    this.opening = true;
    // 馬がゲートを出たところで消す
    if (this.lampOn) this.lampOffIn = 1.2;
  }

  close() {
    this.opening = false;
    this.openAmount = 0;
    this.setLamp(false);
    this.apply();
  }

  /** 作り直したゲートに、開閉の途中の状態とランプを引き継ぐ */
  copyStateFrom(other: StartingGate) {
    this.opening = other.opening;
    this.openAmount = other.openAmount;
    this.setLamp(other.lampOn);
    this.lampOffIn = other.lampOffIn;
    this.apply();
  }

  update(dt: number) {
    if (this.lampOffIn !== Infinity) {
      this.lampOffIn -= dt;
      if (this.lampOffIn <= 0) this.setLamp(false);
    }
    if (!this.opening || this.openAmount >= 1) return;
    this.openAmount = Math.min(1, this.openAmount + dt * 8.5);
    this.apply();
  }

  private apply() {
    const eased = 1 - Math.pow(1 - this.openAmount, 3);
    for (const { pivot, dir } of this.simpleDoors) {
      // Match the model even when it loads in the middle of the start:
      // the simple pivot's sign denotes its side, not its swing direction.
      pivot.rotation.y = (-dir * eased * Math.PI) / 2;
    }
    const scale = new THREE.Vector3();
    for (const { mesh, hinges, openAngle, scaleZ } of this.modelDoors) {
      this.quaternion.setFromAxisAngle(this.up, openAngle * eased);
      scale.set(1, 1, scaleZ);
      hinges.forEach((hinge, i) => {
        this.matrix.compose(hinge, this.quaternion, scale);
        mesh.setMatrixAt(i, this.matrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose() {
    this.disposables.forEach(d => d.dispose());
  }
}
