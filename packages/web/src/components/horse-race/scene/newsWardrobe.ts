import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { takeNode } from "./models";
import type { Person, PersonMaterial } from "./newsHead";

export interface CastAssets {
  human: GLTF;
  wardrobe: GLTF;
  fitting?: GLTF;
  equipment: GLTF;
}

const garments = {
  AnchorM: ["Shirt", "Jacket", "Tie", "Bottoms"],
  AnchorF: ["StudioTop", "Bottoms"],
  AD: ["Polo", "Bottoms"],
};

export function dressBody(files: CastAssets, person: Person, body: THREE.Group, material: PersonMaterial) {
  const add = (file: GLTF, name: string, layer: string) => {
    const node = takeNode(file, `${person}_${name}`);
    if (!node) throw new Error(`Missing ${person}_${name}`);
    for (const part of node.parts) {
      const cable = name === "Radio" && part.materialName === "Headset";
      const articulated =
        cable ||
        [
          "BaseLayer",
          "Shirt",
          "Blouse",
          "StudioBlouse",
          "Tie",
          "JacketF",
          "SuitM",
          "StaffShirt",
          "Skin",
          "SleeveM",
          "SleeveF",
          "ShirtSleeve",
          "BlouseSleeve",
          "StaffSleeve",
          "Trousers",
          "Belt",
          "Buckle",
          "Skirt",
          "StaffPants",
          "Shoes",
          "Welt",
          "Lace",
          "Outsole",
          "Hosiery",
          "Sneakers",
          "Rubber",
        ].includes(part.materialName);
      const MeshType = articulated ? THREE.SkinnedMesh : THREE.Mesh;
      const mesh = new MeshType(part.geometry, material(part));
      mesh.name = part.materialName;
      mesh.userData = { layer, garment: name, person };
      // 上着の裏に隠れる長袖は試着画面で上着を外したときだけ描画する。
      mesh.userData.underJacket = mesh.name === "ShirtSleeve" || mesh.name === "BlouseSleeve";
      const alternate = person === "AnchorF" && ["Jacket", "Blouse"].includes(name);
      mesh.visible = !mesh.userData.underJacket && !alternate;
      if (mesh.name === "BaseLayer") {
        // 腰から上腿は着衣中の描画だけ省き、衝突判定と試着用に全て残す。
        // AD は立位の型紙なので、椅子に座った二人より内股の範囲が短い。
        const geometry = mesh.geometry;
        const part = geometry.getAttribute("uv1");
        const rest = geometry.getAttribute("position");
        const waist = person === "AD" ? 0.88 : 0.55;
        const thigh = person === "AD" ? 0.24 : 0.602;
        const indices = geometry.index!.array;
        const covered: number[] = [],
          exposed: number[] = [];
        for (let i = 0; i < indices.length; i += 3) {
          const triangle = [indices[i], indices[i + 1], indices[i + 2]];
          const underarm = triangle.some(j => Math.abs(part.getX(j)) < 2 && rest.getY(j) > waist);
          const underBottoms = triangle.every(j => Math.abs(part.getX(j)) !== 2 || part.getY(j) < thigh);
          (underarm || underBottoms ? covered : exposed).push(...triangle);
        }
        geometry.setIndex(exposed.concat(covered));
        mesh.userData.dressed = exposed.length;
        geometry.setDrawRange(0, exposed.length);
      }
      mesh.castShadow = mesh.receiveShadow = true;
      body.add(mesh);
    }
    return node.origin;
  };
  const origin = add(files.human, "Body", "body");
  // 非表示のメッシュも骨格へ取り付けた時点で風・着座・接触の計算対象になる。
  // 上着の着脱がある試着室に限り、放送で使わない型紙を取り付ける。
  const wardrobe = person === "AD" ? files.human : files.wardrobe;
  for (const garment of garments[person]) add(wardrobe, garment, "clothes");
  if (files.fitting && person !== "AD") {
    const changes = person === "AnchorF" ? ["Blouse", "Jacket"] : ["ShirtSleeves"];
    for (const garment of changes) add(files.fitting, garment, "clothes");
  }
  if (person === "AD") {
    add(files.equipment, "Pass", "equipment");
    add(files.equipment, "Radio", "equipment");
  } else {
    add(files.equipment, "Microphone", "mic");
  }
  return origin;
}

// クリップとカプセルを別々に布と変形させると、金具が曲がる。
// 留め具の最寄りの布の頂点に機材一式を固定する。
export function pinToLapel(body: THREE.Group, equipment: GLTF) {
  const mic = body.children.filter(object => object.userData.layer === "mic") as THREE.Mesh[];
  const lapel = body.children.find(object => object.name === "SuitM" || object.name === "JacketF") as
    | THREE.Mesh
    | undefined;
  const blouse = body.children.find(object => object.name === "StudioBlouse") as
    | THREE.Mesh<THREE.BufferGeometry, THREE.Material>
    | undefined;
  const point = new THREE.Vector3();
  const initial = new THREE.Vector3();
  if (blouse) {
    // ジャケットとブラウスは傾きが異なる。金具の中心を回転軸にしてから付け替える。
    initial.fromArray(equipment.scene.getObjectByName("AnchorF_Microphone")!.userData.lapelPoint);
    for (const mesh of mic) mesh.geometry.translate(-initial.x, -initial.y, -initial.z);
  }
  let index = 0;
  if (lapel) {
    const rest = lapel.geometry.attributes.restPosition;
    const clip = blouse
      ? initial
      : new THREE.Box3()
          .setFromBufferAttribute(mic[0].geometry.getAttribute("position") as THREE.BufferAttribute)
          .getCenter(new THREE.Vector3());
    let nearest = Infinity;
    for (let i = 0; i < rest.count; i++) {
      const distance = point.fromBufferAttribute(rest, i).distanceToSquared(clip);
      if (distance >= nearest) continue;
      nearest = distance;
      index = i;
    }
    if (!blouse) initial.fromBufferAttribute(rest, index);
  }
  if (!blouse) {
    return () => {
      if (!lapel) return;
      point.fromBufferAttribute(lapel.geometry.attributes.position, index).sub(initial);
      for (const mesh of mic) mesh.position.copy(point);
    };
  }
  const cloth = blouse.geometry.attributes.restPosition;
  const panel = blouse.geometry.attributes._cloth;
  let closest = Infinity;
  let fabricIndex = 0;
  for (let i = 0; i < cloth.count; i++) {
    const sleeve = panel.getY(i) !== 0;
    if (sleeve) continue;
    point.fromBufferAttribute(cloth, i);
    const d = (point.x - initial.x) ** 2 + (point.y - initial.y) ** 2;
    const front = point.z > 0 && d < closest;
    if (!front) continue;
    closest = d;
    fabricIndex = i;
  }
  const forward = new THREE.Vector3(0, 0, 1);
  const normal = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const shadow = blouse.material.userData.micSeat as THREE.Vector3 | undefined;
  return () => {
    const fabric = blouse.visible ? blouse : lapel;
    if (!fabric) return;
    const pin = blouse.visible ? fabricIndex : index;
    const surface = fabric.geometry.attributes;
    point.fromBufferAttribute(surface.position, pin);
    normal.fromBufferAttribute(surface.normal, pin).normalize();
    // 試着用ラペルの折り返しは裏面を向いている。
    const reversed = normal.z < 0;
    if (reversed) normal.negate();
    turn.setFromUnitVectors(forward, normal);
    for (const mesh of mic) {
      mesh.quaternion.copy(turn);
      mesh.position.copy(point);
    }
    const pinned = blouse.visible && mic[0].visible;
    if (pinned) shadow?.fromBufferAttribute(cloth, fabricIndex);
    else shadow?.set(0, 0, 0);
  };
}
