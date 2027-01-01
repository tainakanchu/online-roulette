import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

// Blender で作り、tools/compressModels.ts で圧縮した glb（src/assets/models）の読み込み。
// 読み込みは非同期なので、シーンは手続き生成の仮の形で先に表示し、読み込めたら差し替える。

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();

/**
 * 圧縮した glb（tools/compressModels.ts）の法線は int16 で届く。シーン側は頂点の配列に float を
 * 書き込むので、読み込んだ直後に Float32 へ戻す
 */
export const expandNormals = (gltf: GLTF): GLTF => {
  gltf.scene.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = object.geometry as THREE.BufferGeometry;
    const normal = geometry.getAttribute("normal");
    if (!normal || normal.array instanceof Float32Array) return;
    const expanded = new Float32Array(normal.count * 3);
    for (let i = 0; i < normal.count; i++) {
      const offset = i * 3;
      expanded[offset] = normal.getX(i);
      expanded[offset + 1] = normal.getY(i);
      expanded[offset + 2] = normal.getZ(i);
    }
    geometry.setAttribute("normal", new THREE.BufferAttribute(expanded, 3));
  });
  return gltf;
};

// 配信名には内容のハッシュが付く。先にバイト列だけ取る場合も同じURLを使う。
const modelURL = (file: string) => new URL(`../../../assets/models/${file}`, import.meta.url).href;

function cachedModel(file: string, read: () => Promise<GLTF>) {
  const known = cache.get(file);
  if (known) return known;
  const pending = read().then(expandNormals);
  pending.catch(() => cache.delete(file));
  cache.set(file, pending);
  return pending;
}

/** src/assets/models/<file> を読み込む。同じファイルは 1 回だけ読む */
export const loadModel = (file: string) => cachedModel(file, () => loader.loadAsync(modelURL(file)));

/** 中継中はバイト列だけ受け取り、入線後に展開する。待機中の処理を共有キャッシュに
 * 入れると、待ち元の画面を閉じたときに次のシーンまで展開できなくなる。 */
export async function fetchModel(file: string) {
  const ready = cache.get(file);
  if (ready) return () => ready;
  const url = modelURL(file);
  const source = await new THREE.FileLoader().setResponseType("arraybuffer").loadAsync(url);
  return () => cachedModel(file, () => loader.parseAsync(source, THREE.LoaderUtils.extractUrlBase(url)));
}

export interface ModelPart {
  geometry: THREE.BufferGeometry;
  morphTargetDictionary?: Record<string, number>;
  /** Blender 側で付けたマテリアル名（シーン側でこの名前を見て独自のマテリアルに差し替える） */
  materialName: string;
  /** Blender 側で付けたベースカラー（差し替えたマテリアルの色に使う） */
  color: THREE.Color;
}

export interface ModelNode {
  /** ノードの原点を基準にしたジオメトリ（マテリアルごと） */
  parts: ModelPart[];
  /** ノードの原点のワールド座標（扉の蝶番の位置など） */
  origin: THREE.Vector3;
}

/**
 * ノード名でメッシュを探し、ノード自身の原点を基準にしたジオメトリをマテリアルごとに返す。
 * Blender のメッシュは複数マテリアルだと glTF では子メッシュ（プリミティブ）に分かれるので、配下をすべて集める
 */
export const takeNode = (gltf: GLTF, nodeName: string): ModelNode | null => {
  const node = gltf.scene.getObjectByName(nodeName);
  if (!node) return null;
  gltf.scene.updateMatrixWorld(true);
  const toNode = node.matrixWorld.clone().invert();
  const parts: ModelPart[] = [];
  node.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = (object.geometry as THREE.BufferGeometry).clone();
    geometry.applyMatrix4(toNode.clone().multiply(object.matrixWorld));
    const material = (Array.isArray(object.material) ? object.material[0] : object.material) as
      | THREE.MeshStandardMaterial
      | undefined;
    parts.push({
      geometry,
      morphTargetDictionary: object.morphTargetDictionary,
      materialName: material?.name ?? "",
      color: material?.color?.clone() ?? new THREE.Color("#ffffff"),
    });
  });
  return { parts, origin: new THREE.Vector3().setFromMatrixPosition(node.matrixWorld) };
};
