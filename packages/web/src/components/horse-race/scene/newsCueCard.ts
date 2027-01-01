import * as THREE from "three";
import { takeNode } from "./models";
import type { Person, PersonMaterial } from "./newsHead";
import type { CastAssets } from "./newsWardrobe";
import { createCueCardTexture } from "./newsCueCardTextures";
import { createCueCover, createCuePaperBump } from "./newsCuePaper";
import { bindCueShadow } from "./newsCueShadow";

const sheetAngle = Math.PI / 18;

// 指腹との接点は紙面の両端に残す。束から浮きやすい中央と
// 下端だけにわずかなたわみを付けて、ページをめくっても影をつなげる。
function pageGeometry() {
  const sheet = new THREE.PlaneGeometry(0.4, 0.3, 48, 36);
  const { position } = sheet.attributes;
  const { smoothstep } = THREE.MathUtils;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i);
    const middle = 1 - smoothstep(Math.abs(x), 0.085, 0.121);
    const corner = smoothstep(-y, 0.091, 0.144);
    const free = (middle + corner * (1 - middle)) * (1 - smoothstep(y, 0.098, 0.13));
    const wave = 0.0011 + 0.00057 * Math.cos(x * 49 - y * 12) + 0.00031 * Math.sin(88 * x + y * 64);
    const curl = 0.0011 * corner * (1 + Math.sin(38 * x - 0.47));
    position.setZ(i, free * (wave + curl));
  }
  sheet.computeVertexNormals();
  return sheet.rotateX(-sheetAngle);
}

function bookGeometry(source: THREE.BufferGeometry, name: string) {
  const page = name === "CuePage";
  if (page) return pageGeometry();
  const cover = name === "CueCover";
  const stack = name === "CuePaper";
  if (!cover && !stack) return source;
  const { position, normal } = source.rotateX(sheetAngle).attributes;
  if (cover) {
    const uv = new THREE.Float32BufferAttribute(new Float32Array(2 * position.count), 2);
    for (let i = 0; i < position.count; ++i) {
      const x = Math.abs(normal.getX(i)) > 0.5 ? position.getZ(i) : position.getX(i);
      const y = Math.abs(normal.getY(i)) > 0.5 ? position.getZ(i) : position.getY(i);
      uv.setXY(i, x / 0.406 + 0.5, y / 0.306 + 0.5);
    }
    source.setAttribute("uv", uv);
  } else {
    // 元の束は表紙から1.5mm、表の紙から1mm浮いている。
    // 同じ平面でのちらつきを避ける分だけ隙間を残す。
    for (let i = 0; i < position.count; ++i) {
      const back = position.getZ(i) < -0.0045;
      position.setZ(i, back ? -0.00945 : -0.00005);
    }
  }
  return source.rotateX(-sheetAngle);
}

export interface CueCardText {
  lines: string[];
  accent: number[];
}

/** 同じスケッチブックの型を使い、紙面の内容と揺れは持ち主ごとに分ける。 */
export class NewsCueCard extends THREE.Group {
  readonly restOrigin: THREE.Vector3;
  // ADとキャスターは逆向き。暗い側でも読めるように回り込み分にも紙とインクの色を使う。
  private readonly page = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0.66, 0.66, 0.65),
    roughness: 0.98,
    bumpScale: 0.00085,
    emissive: 0xffffff,
    emissiveIntensity: 0.32,
  });
  private readonly restTilt: number;
  private readonly cueTilt: number;
  private readonly cover: THREE.Material;
  private pageKey = "";
  private flip = 0;

  constructor(files: CastAssets, person: Person, material: PersonMaterial) {
    super();
    this.name = person + "_Card";
    this.userData.layer = "equipment";
    const book = takeNode(files.equipment, "CueCard");
    const sheet = takeNode(files.equipment, "CueCardPage");
    const crew = person === "AD";
    if (!book || !sheet) throw new Error("Missing cue card");
    this.restOrigin = book.origin;
    this.restTilt = crew ? 0 : -THREE.MathUtils.degToRad(10);
    // AD は立ったまま肘を伸ばして紙を下げる。机で読む角度を保つと手首が反り返る。
    this.cueTilt = crew ? 0.17 : -0.16;
    for (const node of [book, sheet]) {
      for (const part of node.parts) {
        const mesh = new THREE.Mesh(
          bookGeometry(part.geometry, part.materialName),
          node === sheet ? this.page : material(part)
        );
        mesh.name = part.materialName;
        mesh.position.subVectors(node.origin, book.origin);
        // AD の握りは紙を10度傾けた状態で収録済み。キャスターは紙面の
        // 座標で左右の指を解くので、傾斜は本体の回転で一度だけ与える。
        mesh.rotation.x = -this.restTilt;
        mesh.castShadow = mesh.receiveShadow = true;
        this.add(mesh);
      }
    }
    this.visible = crew;
    this.scale.setScalar(crew ? 1 : person === "AnchorF" ? 0.82 : 0.89);
    this.cover = bindCueShadow(this, this.page, crew);
  }

  setText(text: CueCardText) {
    const key = JSON.stringify([text.lines, text.accent]);
    const unchanged = key === this.pageKey;
    if (unchanged) return;
    const first = this.pageKey === "";
    this.pageKey = key;
    this.page.map?.dispose();
    // 紙を小さくしても手は同じ比率では縮まない。文字の両脇に約5cmずつ空ける。
    const margin = 0.05 / (0.4 * this.scale.x);
    this.page.map = createCueCardTexture(text.lines, { accent: text.accent, margin });
    this.page.emissiveMap = this.page.map;
    this.page.bumpMap ??= createCuePaperBump();
    const blank = first && this.cover instanceof THREE.MeshStandardMaterial;
    if (blank) {
      const kraft = createCueCover();
      this.cover.color.set("#cfb586");
      this.cover.map = this.cover.bumpMap = kraft;
      this.cover.bumpScale = 0.00042;
      this.cover.roughness = 0.93;
      this.cover.needsUpdate = true;
    }
    this.page.needsUpdate = true;
    if (!first) this.flip = 1;
  }

  move(dt: number, time: number, cue: number, raise = 0) {
    this.flip = Math.max(0, this.flip - dt * 2.2);
    const shake = Math.sin(this.flip * 18) * this.flip;
    this.rotation.set(
      this.restTilt + this.cueTilt * cue - 0.045 * this.flip + Math.sin(time * 1.3) * 0.012,
      0,
      0.054 * raise + shake * 0.025 + Math.sin(time * 0.8) * 0.01
    );
    return shake;
  }

  dispose() {
    this.page.map?.dispose();
    this.page.bumpMap?.dispose();
    this.page.dispose();
    if (this.cover instanceof THREE.MeshStandardMaterial) this.cover.map?.dispose();
    this.cover.dispose();
  }
}
