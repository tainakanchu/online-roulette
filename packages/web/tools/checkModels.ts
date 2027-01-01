// compressModels.ts の前後の glb を、ゲームと同じ読み込み（GLTFLoader + MeshoptDecoder）で読んで比べる。
//   pnpm --filter @tainakanchu/roulette-web exec tsx tools/checkModels.ts
// ノードの名前・変換・extras、三角形の数、索引の並びが食い違うと失敗し、位置と法線の最大誤差と境界のずれを出す。
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { expandNormals } from "../src/components/horse-race/scene/models";

const exported = fileURLToPath(new URL("../public/models/", import.meta.url));
const compressed = fileURLToPath(new URL("../src/assets/models/", import.meta.url));
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

const load = async (path: string) => {
  const bytes = readFileSync(path);
  return expandNormals(
    await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), "")
  );
};

/** 同じ三角形なら、頂点の回し方だけが違う（向きは変わらない） */
const sameTriangle = (a: number[], b: number[]) => [0, 1, 2].some(turn => a.every((v, i) => v === b[(i + turn) % 3]));

let failed = false;
const fail = (message: string) => {
  failed = true;
  console.error(message);
};

await MeshoptDecoder.ready;
for (const file of readdirSync(compressed).filter(name => name.endsWith(".glb"))) {
  const before = (await load(exported + file)).scene;
  const after = (await load(compressed + file)).scene;
  let triangles = 0,
    position = 0,
    angle = 0,
    bounds = 0;
  const dropped: string[] = [];
  const compare = (a: THREE.Object3D, b: THREE.Object3D) => {
    const where = `${file} ${a.name}`;
    a.updateMatrix();
    b.updateMatrix();
    if (a.name !== b.name || !a.matrix.equals(b.matrix) || !isDeepStrictEqual(a.userData, b.userData))
      fail(`${where}: name, transform or extras differ`);
    // 落としたノードは、メッシュも子も無い空のノードになる
    const emptied = !(b instanceof THREE.Mesh) && b.children.length === 0;
    if (emptied && (a instanceof THREE.Mesh || a.children.length > 0)) return void dropped.push(a.name);
    if (a.children.length !== b.children.length) return fail(`${where}: child count`);
    a.children.forEach((child, i) => compare(child, b.children[i]!));
    if (!(a instanceof THREE.Mesh)) return;
    if (!(b instanceof THREE.Mesh)) return fail(`${where}: mesh lost`);
    const first = a.geometry as THREE.BufferGeometry,
      second = b.geometry as THREE.BufferGeometry;
    const sameExpressions =
      isDeepStrictEqual(a.morphTargetDictionary, b.morphTargetDictionary) &&
      first.morphTargetsRelative === second.morphTargetsRelative &&
      isDeepStrictEqual(first.morphAttributes, second.morphAttributes);
    if (!sameExpressions) fail(`${where}: morph targets`);
    if ((a.material as THREE.Material).name !== (b.material as THREE.Material).name) fail(`${where}: material`);
    const ia = first.index!.array,
      ib = second.index!.array;
    if (ia.length !== ib.length) fail(`${where}: triangle count`);
    for (let i = 0; i < ia.length; i += 3)
      if (!sameTriangle([ia[i]!, ia[i + 1]!, ia[i + 2]!], [ib[i]!, ib[i + 1]!, ib[i + 2]!]))
        fail(`${where}: index order`);
    triangles += ib.length / 3;
    for (const name of Object.keys(first.attributes)) {
      const x = first.getAttribute(name),
        y = second.getAttribute(name);
      if (!y || y.count !== x.count || y.array.constructor !== x.array.constructor) {
        fail(`${where}: ${name} layout`);
        continue;
      }
      if (name === "position") {
        for (let i = 0; i < x.count; i++)
          position = Math.max(
            position,
            Math.hypot(x.getX(i) - y.getX(i), x.getY(i) - y.getY(i), x.getZ(i) - y.getZ(i))
          );
      } else if (name === "normal") {
        const n = new THREE.Vector3(),
          m = new THREE.Vector3();
        for (let i = 0; i < x.count; i++) {
          n.fromBufferAttribute(x, i);
          m.fromBufferAttribute(y, i);
          if (n.lengthSq() > 0) angle = Math.max(angle, THREE.MathUtils.radToDeg(n.angleTo(m)));
        }
      } else if (!isDeepStrictEqual(x.array, y.array)) fail(`${where}: ${name} values differ`);
    }
    first.computeBoundingBox();
    second.computeBoundingBox();
    bounds = Math.max(
      bounds,
      first.boundingBox!.min.distanceTo(second.boundingBox!.min),
      first.boundingBox!.max.distanceTo(second.boundingBox!.max)
    );
  };
  compare(before, after);
  console.log(
    `${file}: ${triangles} triangles, position ${(position * 1000).toFixed(3)} mm, ` +
      `bounds ${(bounds * 1000).toFixed(3)} mm, normal ${angle.toFixed(3)} deg` +
      (dropped.length ? `, dropped ${dropped.join(" ")}` : "")
  );
}
process.exitCode = failed ? 1 : 0;
