import * as THREE from "three";
import { createFlowerBed } from "./paddockFlowers";
import { finishPlanters, finishPlanting } from "./finishBeds";
import { createSignTexture } from "./textures";
import { createFinishBanner, createFinishPostArt } from "./courseSignTextures";
import type { VisionInfo } from "./turfVision";
import { createEventPost } from "./eventPost";
import { createFinishTiming } from "./finishTiming";
import type { ClothFlags } from "./clothFlag";
import { createFlagMaterial, createFlagUniforms } from "./flag";
import { createFlagCloth } from "./flagTextures";
import { loadModel, takeNode, type ModelNode } from "./models";
import { createRustyMetalMaterial } from "./rust";
import { createTrackCamera } from "./trackCamera";
import { fitCameraParasol } from "./cameraParasol";

// コース上の標識・備品（ゴール板・パトロールタワー・発走委員の台と旗・中継カメラ台）。
// Blender で作った public/models/course-props.glb のノードを、シーン側のマテリアルに差し替えて並べる。
// glb のノードは「+Z が走路側」で作ってあるので、内馬場側（走路の +Z 側）に置くものは半回転させる。

// Cast outline of a galloping horse and jockey above the blue arch.
function finishCrest() {
  const horse = new THREE.Shape();
  horse.moveTo(-0.63, 0.47);
  horse.bezierCurveTo(-0.86, 0.67, -1.14, 0.34, -1.46, 0.53);
  horse.bezierCurveTo(-1.27, 0.27, -0.97, 0.47, -0.78, 0.4);
  horse.lineTo(-0.85, 0.28);
  horse.lineTo(-1.29, 0.09);
  horse.lineTo(-1.37, 0.0);
  horse.lineTo(-0.79, 0.17);
  horse.lineTo(-0.51, 0.3);
  horse.lineTo(-0.56, 0.19);
  horse.lineTo(-0.89, 0.0);
  horse.lineTo(-0.74, 0.0);
  horse.lineTo(-0.43, 0.12);
  horse.lineTo(-0.27, 0.25);
  horse.bezierCurveTo(-0.14, 0.2, 0.14, 0.21, 0.27, 0.28);
  horse.lineTo(0.62, 0.02);
  horse.lineTo(0.77, 0.0);
  horse.lineTo(0.45, 0.29);
  horse.lineTo(0.77, 0.22);
  horse.lineTo(1.21, 0.3);
  horse.lineTo(1.32, 0.39);
  horse.lineTo(0.83, 0.33);
  horse.lineTo(0.59, 0.44);
  horse.lineTo(0.95, 0.6);
  horse.lineTo(1.24, 0.46);
  horse.lineTo(1.32, 0.56);
  horse.lineTo(1.08, 0.81);
  horse.lineTo(1.13, 0.94);
  horse.lineTo(0.95, 0.83);
  horse.bezierCurveTo(0.69, 0.83, 0.46, 0.62, 0.13, 0.56);
  horse.lineTo(0.08, 0.7);
  horse.lineTo(0.32, 0.83);
  horse.lineTo(0.52, 0.74);
  horse.lineTo(0.36, 0.94);
  horse.absarc(0.41, 1.019, 0.118, -0.92, Math.PI * 1.11, false);
  horse.bezierCurveTo(0.21, 1.04, -0.16, 0.93, -0.25, 0.83);
  horse.quadraticCurveTo(-0.36, 0.72, -0.11, 0.63);
  horse.lineTo(-0.2, 0.53);
  horse.quadraticCurveTo(-0.52, 0.64, -0.63, 0.47);
  horse.closePath();
  const geometry = new THREE.ExtrudeGeometry(horse, {
    depth: 0.115,
    bevelThickness: 0.013,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 8,
  });
  return geometry.translate(0, 5.6, 0.046);
}

export interface CoursePropModels {
  furlongPole: ModelNode;
  finishPost: ModelNode;
  patrolTower: ModelNode;
  starterStand: ModelNode;
  starterFlag: ModelNode;
  cameraPlatform: ModelNode;
  /** 発走委員の台のローカル座標で、旗を付ける位置 */
  flagAttachment: THREE.Vector3;
}

/** course-props.glb を読み込む。ノードが欠けていたら失敗にする（手続き生成の標識のまま使う） */
export const loadCoursePropModels = async (): Promise<CoursePropModels> => {
  const gltf = await loadModel("course-props.glb");
  const node = (name: string) => {
    const found = takeNode(gltf, name);
    if (!found || found.parts.length === 0) throw new Error(`course-props.glb: ${name} not found`);
    return found;
  };
  const attachment = gltf.scene.getObjectByName("StarterStand")?.userData.flag_attachment;
  const flagAttachment = Array.isArray(attachment)
    ? new THREE.Vector3(Number(attachment[0]), Number(attachment[1]), Number(attachment[2]))
    : new THREE.Vector3(0.67, 4.18, 0.53);
  const patrolTower = node("PatrolTower");
  // The four level base plates straddle a graded verge. Extend just
  // the buried faces so the lower pair cannot hover above the grass.
  for (const { geometry, materialName } of patrolTower.parts) {
    if (materialName !== "SteelGrey") continue;
    const p = geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.001) p.setY(i, -0.22);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }
  const cameraPlatform = node("CameraPlatform");
  fitCameraParasol(cameraPlatform);
  return {
    furlongPole: node("FurlongPole"),
    finishPost: node("FinishPost"),
    patrolTower,
    starterStand: node("StarterStand"),
    starterFlag: node("StarterFlag"),
    cameraPlatform,
    flagAttachment,
  };
};

/**
 * 標識・備品を組み立てる。ジオメトリとマテリアルは使い回し、置くたびに作るのはメッシュだけにする。
 * ゴール板の印刷面は UV を反転するため複製し、releaseInstances で捨てる
 */
export class CourseProps {
  private readonly materials = new Map<string, THREE.Material>();
  private readonly disposables: Array<{ dispose: () => void }> = [];
  private instanceDisposables: Array<{ dispose: () => void }> = [];
  private readonly cameras: ReturnType<typeof createTrackCamera>[] = [];
  /** 旗の布のなびき（flag.ts のシェーダー）と、布の色・凹凸のテクスチャ（flagTextures.ts） */
  private readonly flagUniforms: ReturnType<typeof createFlagUniforms>;
  private readonly flagCloth = createFlagCloth();
  private readonly finishArt = createFinishPostArt();
  private readonly banner = createFinishBanner();
  private readonly eventPost = createEventPost();
  private readonly timing = createFinishTiming();
  private regularPost?: THREE.Group;
  private readonly finishBed = createFlowerBed(finishPlanting());
  /** 物理エンジンで布を動かす旗。物理エンジンを読み込むまでは null で、旗は頂点シェーダーでなびかせる */
  private clothFlags: ClothFlags | null = null;

  constructor(
    private readonly models: CoursePropModels,
    sunDirection: THREE.Vector3
  ) {
    this.flagUniforms = createFlagUniforms(sunDirection);
    this.timing.group.position.z = -this.eventPost.mesh.position.z;
    this.eventPost.mesh.add(this.timing.group);
    this.disposables.push(this.finishArt, this.flagCloth, this.finishBed, this.banner, this.eventPost, this.timing);
  }

  setFinishBanner(info: VisionInfo | null, distance: number) {
    this.eventPost.update(info);
    if (this.regularPost) this.regularPost.visible = !this.eventPost.mesh.visible;
    const course = `${info?.surface ?? ""} ${distance.toLocaleString("en-US")}m`.trim();
    this.banner.print(info ? `${info.raceNumber}R` : "", info?.title || "中山競馬場", course);
  }

  /** 物理エンジンの旗に切り替える（次に組み立てる旗から物理で動かす） */
  setClothFlags(flags: ClothFlags | null) {
    this.clothFlags = flags;
  }

  /** 競馬場の旗と場内時計を進める */
  update(time: number) {
    this.flagUniforms.uFlagTime.value = time;
    if (this.eventPost.mesh.visible) this.timing.update(time);
  }

  /** 前回の組み立てで複製したジオメトリを捨てる（コースを組み直すたびに呼ぶ） */
  releaseInstances() {
    this.cameras.length = 0;
    this.regularPost = undefined;
    this.eventPost.mesh.removeFromParent();
    this.instanceDisposables.forEach(d => d.dispose());
    this.instanceDisposables = [];
  }

  private track<T extends { dispose: () => void }>(item: T): T {
    this.disposables.push(item);
    return item;
  }

  /** Blender 側のマテリアル名 → シーンのマテリアル。屋外の塗装はうっすら錆びさせる */
  private material(name: string, color: THREE.Color): THREE.Material {
    const cached = this.materials.get(name);
    if (cached) return cached;
    let material: THREE.Material;
    switch (name) {
      case "PaintWhite":
        material = createRustyMetalMaterial({
          paint: "#f4f4f1",
          rust: 0.1,
          scale: 1.6,
          roughness: 0.45,
          metalness: 0.08,
        });
        break;
      case "PaintRed":
        material = createRustyMetalMaterial({
          paint: "#d32f2f",
          rust: 0.1,
          scale: 1.6,
          roughness: 0.4,
          metalness: 0.08,
        });
        break;
      case "SteelGrey":
        material = createRustyMetalMaterial({
          paint: "#9ea3a8",
          rust: 0.22,
          scale: 1.2,
          roughness: 0.5,
          metalness: 0.4,
        });
        break;
      case "Dark":
        material = new THREE.MeshStandardMaterial({ color: "#26282c", roughness: 0.55, metalness: 0.3 });
        break;
      case "Glass":
        material = new THREE.MeshStandardMaterial({ color: "#1d3346", roughness: 0.08, metalness: 0.7 });
        break;
      case "Tire":
        // スタート台を引いて運ぶ台車のタイヤ
        material = new THREE.MeshStandardMaterial({ color: "#1c1c1e", roughness: 0.92 });
        break;
      case "FlagCloth":
        material = createFlagMaterial(this.flagUniforms, {
          color: "#d0161c",
          map: this.flagCloth.map,
          detail: this.flagCloth.detail,
        });
        break;
      case "CameraCanopy":
        material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, side: THREE.DoubleSide });
        break;
      default:
        material = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
    }
    this.materials.set(name, this.track(material));
    return material;
  }

  private simulatedFlagMaterial() {
    const cached = this.materials.get("FlagClothSimulated");
    if (cached) return cached;
    const material = this.track(
      createFlagMaterial(this.flagUniforms, {
        color: "#d0161c",
        map: this.flagCloth.map,
        detail: this.flagCloth.detail,
        simulated: true,
      })
    );
    this.materials.set("FlagClothSimulated", material);
    return material;
  }

  private signMaterial(key: string, texture: THREE.Texture) {
    const cached = this.materials.get(key);
    if (cached) return cached;
    const material = this.track(
      new THREE.MeshStandardMaterial({ map: texture, roughness: 0.5, side: THREE.DoubleSide })
    );
    this.materials.set(key, material);
    return material;
  }

  /**
   * ノードをメッシュにする
   * @param sign 数字や絵を描く面（SignFace）のマテリアル
   */
  private build(node: ModelNode, sign?: { material: THREE.Material }) {
    const group = new THREE.Group();
    for (const part of node.parts) {
      let geometry = part.geometry;
      let material: THREE.Material;
      if (part.materialName === "SignFace" && sign) {
        material = sign.material;
        // glTF の UV は画像の上が v = 0 だが、Canvas のテクスチャ（flipY）は下が v = 0 なので縦を反転してから使う
        geometry = geometry.clone();
        const uv = geometry.getAttribute("uv") as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i += 1) uv.setY(i, 1 - uv.getY(i));
        this.instanceDisposables.push(geometry);
      } else {
        material = this.material(part.materialName, part.color);
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }

  finishPost() {
    const group = new THREE.Group();
    const regular = new THREE.Group();
    this.regularPost = regular;
    regular.visible = !this.eventPost.mesh.visible;
    group.add(regular, this.eventPost.mesh);
    const archFrame = new THREE.Group();
    // Keep the crest above the sight slit but within the finish-line camera.
    archFrame.scale.set(0.89, 0.8, 1);
    regular.add(archFrame);
    const post = this.build(this.models.finishPost, { material: this.signMaterial("finish", this.finishArt.texture) });
    post.scale.set(0.63, 0.84, 1).multiply(archFrame.scale);
    // The lettered panels come off for the event surround. Keeping the
    // regular post behind it would block the two sides of the opening.
    regular.add(post);

    // Nakayama's decorated winning post has a high horseshoe-shaped arch around
    // the photo slit. Keep the field visible between its narrow uprights.
    const arch = new THREE.Shape();
    arch.absarc(0, 2.95, 2.65, 0, Math.PI, false);
    arch.lineTo(-2.65, 0.4);
    arch.lineTo(-2.32, 0.4);
    arch.lineTo(-2.32, 2.95);
    arch.absarc(0, 2.95, 2.32, Math.PI, 0, true);
    arch.lineTo(2.32, 0.4);
    arch.lineTo(2.65, 0.4);
    arch.closePath();
    const archGeometry = new THREE.ExtrudeGeometry(arch, {
      depth: 0.3,
      bevelThickness: 0.045,
      bevelSize: 0.045,
      bevelSegments: 2,
      curveSegments: 48,
    });
    this.instanceDisposables.push(archGeometry);
    const archMesh = new THREE.Mesh(archGeometry, this.material("FinishBlue", new THREE.Color("#155981")));
    archMesh.castShadow = true;
    archFrame.add(archMesh);
    const crest = finishCrest();
    const rider = new THREE.Mesh(crest, this.material("FinishRed", new THREE.Color("#da3934")));
    rider.castShadow = true;
    const inset = new THREE.TorusGeometry(2.39, 0.038, 7, 56, Math.PI).translate(0, 2.95, 0.318);
    const trim = new THREE.Mesh(inset, this.material("FinishTrim", new THREE.Color("#d7e0d3")));
    archFrame.add(rider, trim);
    this.instanceDisposables.push(crest, inset);

    const signGeometry = new THREE.PlaneGeometry(2.43, 0.37);
    const name = createSignTexture("NAKAYAMA", "#114771", "#fffdf3");
    const nameMat = new THREE.MeshStandardMaterial({ map: name, roughness: 0.74 });
    const panel = new THREE.Mesh(signGeometry, nameMat);
    panel.position.set(0, 5.42, 0.36);
    archFrame.add(panel);
    this.instanceDisposables.push(signGeometry, name, nameMat);

    // The vertical mirror faces the stand. A narrow polished strip picks
    // up the sky and ground from the same environment as the rail tubes.
    const silver = new THREE.BoxGeometry(0.205, 3.73, 0.055, 1, 16);
    // The green silvering picks up the turf along its lower edge and
    // the brighter grandstand above, under the environment reflection.
    const tint = new THREE.BufferAttribute(new Float32Array(silver.attributes.position.count * 3), 3);
    const turf = new THREE.Color("#327054"),
      sky = new THREE.Color("#9abdb1");
    const glassTint = new THREE.Color();
    for (let i = 0; i < tint.count; i++) {
      const y = silver.attributes.position.getY(i);
      glassTint.lerpColors(turf, sky, THREE.MathUtils.smoothstep(y, -0.88, 1.29));
      glassTint.multiplyScalar(0.83 + 0.13 * Math.cos(y * 7) - 0.23 * Math.sin(y * 2.9));
      tint.setXYZ(i, glassTint.r, glassTint.g, glassTint.b);
    }
    silver.setAttribute("color", tint);
    const glass = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.78,
      roughness: 0.12,
      envMapIntensity: 0.67,
    });
    // The environment map lacks the opposite rail and shaded grandstand.
    // Project the local viewing ray onto those two planes. The very narrow
    // mirror needs no second scene render or offscreen texture.
    glass.onBeforeCompile = shader => {
      const varying = "varying vec3 vSlit;\n";
      shader.vertexShader =
        varying +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `
        #include <begin_vertex>
        vec3 localView = -(modelViewMatrix * vec4(position, 1.0)).xyz * mat3(modelViewMatrix);
        vSlit = vec3(position.y + 2.295, localView.y, localView.z);
      `
        );
      shader.fragmentShader =
        varying +
        shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `
        float slope = -vSlit.y / max(1.0, vSlit.z);
        float rail = vSlit.x + 1.5 * slope - 1.05;
        float gallery = vSlit.x + 42.0 * slope;
        float canopy = smoothstep(0.15, 0.75, gallery) * (1.0 - smoothstep(2.0, 3.2, gallery));
        outgoingLight *= 1.0 - 0.38 * canopy;
        outgoingLight += vec3(0.042, 0.075, 0.081) * smoothstep(2.8, 3.5, gallery);
        outgoingLight += vec3(0.082, 0.14, 0.11) *
          (1.0 - smoothstep(0.026, 0.102 + fwidth(rail), abs(rail)));
        #include <opaque_fragment>
      `
        );
    };
    const mirror = new THREE.Mesh(silver, glass);
    mirror.position.set(0, 2.295, 0.198);
    mirror.receiveShadow = true;
    group.add(mirror);
    this.instanceDisposables.push(silver, glass);
    this.addFinishHardware(group, regular);

    const planter = new THREE.BoxGeometry();
    const bed = new THREE.InstancedMesh(
      planter,
      this.material("PlantingBorder", new THREE.Color("#2f443e")),
      finishPlanters.length
    );
    finishPlanters.forEach(({ x, height, z, width, depth }, index) => {
      bed.setMatrixAt(index, new THREE.Matrix4().makeScale(width, height, depth).setPosition(x, height * 0.5, z));
    });
    const flowers = new THREE.Mesh(this.finishBed.geometry, this.finishBed.material);
    flowers.name = "Winning post flowers";
    bed.receiveShadow = true;
    flowers.receiveShadow = true;
    group.add(bed, flowers);
    this.instanceDisposables.push(planter, bed);
    return group;
  }

  private addFinishHardware(group: THREE.Group, regular: THREE.Group) {
    // Keep the arch fittings separate from the permanent timing slit
    // and banner supports when changing the fascia between races.
    type Block = [number, number, number, number, number, number, string];
    const arch: Block[] = [],
      blocks: Block[] = [];
    for (const side of [-1, 1]) {
      const x = side * 2.21;
      arch.push(
        [side * 2.127, 1.42, 0.318, 0.055, 1.89, 0.063, "#d4dfdc"],
        [x, 0.58, 0.15, 0.406, 0.38, 0.49, "#143853"],
        [x, 0.78, 0.15, 0.416, 0.047, 0.507, "#8ca1a4"],
        [x, 2.36, 0.15, 0.383, 0.026, 0.414, "#0c3148"]
      );
      blocks.push(
        [side * 0.119, 2.22, 0.181, 0.033, 3.84, 0.136, "#c3cfbd"],
        [side * 0.158, 2.22, 0.145, 0.047, 3.84, 0.117, "#226553"],
        [side * 8.23, 0.535, 0.27, 6.42, 0.566, 0.089, "#274539"]
      );
    }
    blocks.push(
      [0, 4.118, 0.18, 0.354, 0.093, 0.164, "#193347"],
      [0, 0.48, 0.06, 0.54, 0.34, 0.47, "#315146"],
      [0, 0.652, 0.08, 0.55, 0.035, 0.48, "#a7aba0"]
    );
    const block = new THREE.BoxGeometry();
    const paint = this.material("FinishHardware", new THREE.Color(0xffffff));
    for (const [parent, pieces] of [
      [group, blocks],
      [regular, arch],
    ] as const) {
      const hardware = new THREE.InstancedMesh(block, paint, pieces.length);
      pieces.forEach(([x, y, z, w, h, d, tint], i) => {
        hardware.setMatrixAt(i, new THREE.Matrix4().makeScale(w, h, d).setPosition(x, y, z));
        hardware.setColorAt(i, new THREE.Color(tint));
      });
      hardware.receiveShadow = hardware.castShadow = true;
      parent.add(hardware);
      this.instanceDisposables.push(hardware);
    }

    const panels = new THREE.PlaneGeometry(6.38, 0.53, 60, 4);
    const left = panels.clone();
    const front = this.signMaterial("FinishBanner", this.banner.texture);
    for (const [i, geometry] of [left, panels].entries()) {
      const { position, uv } = geometry.attributes;
      for (let v = 0; v < position.count; v++) {
        const u = uv.getX(v),
          t = uv.getY(v);
        const belly = Math.sin(5 * Math.PI * u) ** 2 * Math.sin(Math.PI * t);
        position.setZ(v, 0.027 * belly + 0.005 * Math.sin(87 * u + 3 * t));
        uv.setY(v, (1 - i + 0.01 + 0.98 * t) / 2);
      }
      geometry.computeVertexNormals();
      const panel = new THREE.Mesh(geometry, front);
      panel.position.set(i ? 8.23 : -8.23, 0.535, 0.332);
      panel.receiveShadow = true;
      group.add(panel);
    }
    this.instanceDisposables.push(block, panels, left);
  }

  patrolTower() {
    return this.build(this.models.patrolTower);
  }

  cameraPlatform() {
    // Keep the deck, railings, sunshade and spreader bars. Replace the fixed
    // camera and lens in the original asset with an articulated assembly.
    const model = this.models.cameraPlatform;
    const parts = model.parts.filter(p => p.materialName !== "Dark" && p.materialName !== "Glass");
    const platform = this.build({ ...model, parts });
    const rig = createTrackCamera(this.cameras.length);
    platform.add(rig.group);
    this.cameras.push(rig);
    this.instanceDisposables.push(rig);
    return platform;
  }

  followField(target: THREE.Vector3, dt: number) {
    for (const rig of this.cameras) rig.aim(target, dt);
  }

  /** 発走委員の台と、なびく赤い旗 */
  starterStand() {
    const group = this.build(this.models.starterStand);
    if (this.clothFlags) {
      // 布は物理で動かす。竿の上端の位置（旗を付ける位置）だけを台に付けておく。
      // 台は置かれてから位置が決まるので、布は次の物理の更新で竿の位置へ移る（付け根の飛びを検出して置き直す）
      const anchor = new THREE.Object3D();
      anchor.position.copy(this.models.flagAttachment);
      group.add(anchor);
      this.instanceDisposables.push(this.clothFlags.create(anchor, this.simulatedFlagMaterial()));
      return group;
    }
    const flag = this.build(this.models.starterFlag);
    flag.position.copy(this.models.flagAttachment);
    flag.traverse(object => {
      object.castShadow = false;
    });
    group.add(flag);
    return group;
  }

  dispose() {
    this.releaseInstances();
    this.disposables.forEach(d => d.dispose());
    const { furlongPole, finishPost, patrolTower, starterStand, starterFlag, cameraPlatform } = this.models;
    for (const node of [furlongPole, finishPost, patrolTower, starterStand, starterFlag, cameraPlatform]) {
      node.parts.forEach(part => part.geometry.dispose());
    }
  }
}
