// Blender で書き出した glb（public/models）を、削って圧縮し、ゲームが読む src/assets/models に置く。
//
// Blender のスクリプト（tools/blender/*.py）や tools/bakeHorseSkin.ts で書き出し直したら、リポジトリの
// ルートから次の 2 つを実行する。
//   pnpm --filter @tainakanchu/roulette-web exec tsx tools/compressModels.ts
//   pnpm --filter @tainakanchu/roulette-web exec tsx tools/checkModels.ts
//
// 書き出しを public に置いたままにするのは、圧縮した glb を読めない以前の版のコードが利用者の Service Worker に残り、
// 更新後の最初の 1 回はこの URL へ読みに来るため。新しい版が行き渡ったら public の外へ移してよい。
//
// - 読み込んでも使わないメッシュは落とす（ノードと extras は残す）
// - 位置は各成分の仮数を 18 ビットに丸めて float のまま持つ（ノードの変換も原点も変わらない）
// - 法線は八面体の 12 ビット（int16。読み込み側の scene/models.ts で Float32 に戻す）
// - thoroughbred.glb は読み込み後の造形が位置に敏感なので、値を変えずに詰めるだけにする
// - 頂点と三角形の順は変えない（同じ深さに重なる面の描き順が変わる）
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

const exported = fileURLToPath(new URL("../public/models/", import.meta.url));
const compressed = fileURLToPath(new URL("../src/assets/models/", import.meta.url));
/** ゲームで読み込まない glb（木はゲーム内で手続き生成している） */
const SKIP = new Set(["trees.glb"]);
const LOSSLESS = new Set(["thoroughbred.glb"]);
/** scene 側が読み飛ばすか、手続き生成の形に置き換えるノード（paddock.ts と courseExtras.ts） */
const UNUSED: Record<string, string[]> = {
  "paddock.glb": ["Paddock_Hedge", "Paddock_FlowerBed"],
  "course-extras.glb": ["Ambulance", "HorseAmbulance"],
};
const POSITION_BITS = 18;
const NORMAL_BITS = 12;

const FLOAT = 5126,
  SHORT = 5122,
  UNSIGNED_INT = 5125,
  UNSIGNED_SHORT = 5123,
  UNSIGNED_BYTE = 5121;
const COMPONENT_BYTES: Record<number, number> = {
  [FLOAT]: 4,
  [SHORT]: 2,
  [UNSIGNED_INT]: 4,
  [UNSIGNED_SHORT]: 2,
  [UNSIGNED_BYTE]: 1,
};
const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const EXTENSION = "EXT_meshopt_compression";

interface Accessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  normalized?: boolean;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
  sparse?: unknown;
}
interface Primitive {
  attributes: Record<string, number>;
  indices: number;
  material?: number;
  targets?: Record<string, number>[];
}
interface Gltf {
  asset: object;
  nodes: { name: string; mesh?: number }[];
  meshes: { primitives: Primitive[] }[];
  accessors: Accessor[];
  bufferViews: Record<string, unknown>[];
  buffers: Record<string, unknown>[];
  images?: unknown;
  animations?: unknown;
  skins?: unknown;
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

const pad = (bytes: Uint8Array, fill = 0) => {
  const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4).fill(fill);
  padded.set(bytes);
  return padded;
};

const compress = (file: string) => {
  const source = readFileSync(exported + file);
  const jsonLength = source.readUInt32LE(12);
  const json = JSON.parse(source.toString("utf8", 20, 20 + jsonLength)) as Gltf;
  const binary = source.subarray(28 + jsonLength);
  if (json.images || json.animations || json.skins) throw new Error(`${file}: images, animations or skins`);

  // 使わないメッシュを外してから、残ったメッシュとアクセサだけを詰め直す
  for (const node of json.nodes) if (UNUSED[file]?.includes(node.name)) delete node.mesh;
  const meshes: Gltf["meshes"] = [];
  const accessors: Accessor[] = [];
  const bufferViews: Gltf["bufferViews"] = [];
  const chunks: Uint8Array[] = [];
  let offset = 0,
    fallbackLength = 0,
    quantisedNormals = false;

  /** 1 つのアクセサを、詰めた配列に読み出して圧縮し、新しい番号を返す */
  const encode = (index: number, semantic: string) => {
    const accessor = json.accessors[index]!;
    if (accessor.sparse) throw new Error(`${file}: sparse accessor`);
    const view = json.bufferViews[accessor.bufferView] as { byteOffset?: number; byteStride?: number };
    const components = COMPONENTS[accessor.type]!;
    const elementBytes = components * COMPONENT_BYTES[accessor.componentType]!;
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const sourceStride = view.byteStride ?? elementBytes;
    const indices = semantic === "indices";
    let stride = indices ? elementBytes : Math.ceil(elementBytes / 4) * 4;
    let data: Uint8Array = new Uint8Array(accessor.count * stride);
    for (let i = 0; i < accessor.count; i++)
      data.set(binary.subarray(start + i * sourceStride, start + i * sourceStride + elementBytes), i * stride);

    let { componentType, normalized, min, max } = accessor;
    let filter: string | undefined;
    const lossy = !LOSSLESS.has(file) && accessor.componentType === FLOAT;
    if (lossy && semantic === "POSITION") {
      filter = "EXPONENTIAL";
      data = MeshoptEncoder.encodeFilterExp(
        new Float32Array(data.buffer),
        accessor.count,
        stride,
        POSITION_BITS,
        "SharedComponent"
      );
      // 境界は丸めた後の値から取り直す
      const decoded = new Uint8Array(data);
      MeshoptDecoder.decodeGltfBuffer(
        decoded,
        accessor.count,
        stride,
        encodeVertices(decoded, stride),
        "ATTRIBUTES",
        filter
      );
      const values = new Float32Array(decoded.buffer);
      min = [0, 1, 2].map(axis => values.reduce((m, v, i) => (i % 3 === axis ? Math.min(m, v) : m), Infinity));
      max = [0, 1, 2].map(axis => values.reduce((m, v, i) => (i % 3 === axis ? Math.max(m, v) : m), -Infinity));
    } else if (lossy && semantic === "NORMAL") {
      filter = "OCTAHEDRAL";
      const normals = new Float32Array(data.buffer);
      const padded = new Float32Array(accessor.count * 4);
      for (let i = 0; i < accessor.count; i++) padded.set(normals.subarray(i * 3, i * 3 + 3), i * 4);
      stride = 8;
      data = MeshoptEncoder.encodeFilterOct(padded, accessor.count, stride, NORMAL_BITS);
      componentType = SHORT;
      normalized = true;
      min = max = undefined;
      quantisedNormals = true;
    }

    // TRIANGLES の符号化は三角形の中の頂点を回すことがあるので、無劣化の glb では使わない
    const mode = !indices ? "ATTRIBUTES" : LOSSLESS.has(file) ? "INDICES" : "TRIANGLES";
    const encoded = MeshoptEncoder.encodeGltfBuffer(data, accessor.count, stride, mode);
    chunks.push(pad(encoded));
    bufferViews.push({
      buffer: 1,
      byteOffset: fallbackLength,
      byteLength: accessor.count * stride,
      ...(indices ? { target: 34963 } : { target: 34962, byteStride: stride }),
      extensions: {
        [EXTENSION]: {
          buffer: 0,
          byteOffset: offset,
          byteLength: encoded.length,
          byteStride: stride,
          count: accessor.count,
          mode,
          filter,
        },
      },
    });
    offset += chunks.at(-1)!.length;
    fallbackLength += Math.ceil((accessor.count * stride) / 4) * 4;
    return (
      accessors.push({
        bufferView: bufferViews.length - 1,
        componentType,
        normalized,
        count: accessor.count,
        type: accessor.type,
        min,
        max,
      }) - 1
    );
  };

  const meshIndices = new Map<number, number>();
  for (const node of json.nodes) {
    if (node.mesh === undefined) continue;
    let mesh = meshIndices.get(node.mesh);
    if (mesh === undefined) {
      const original = json.meshes[node.mesh]!;
      const primitives = original.primitives.map(primitive => {
        return {
          ...primitive,
          // 表情の NORMAL は単位ベクトルではなく差分。通常の法線の八面体符号化で長さを失わないようにする。
          targets: primitive.targets?.map(target =>
            Object.fromEntries(Object.entries(target).map(([name, index]) => [name, encode(index, `delta:${name}`)]))
          ),
          attributes: Object.fromEntries(
            Object.entries(primitive.attributes).map(([name, index]) => [name, encode(index, name)])
          ),
          indices: encode(primitive.indices, "indices"),
        };
      });
      mesh = meshes.push({ ...original, primitives }) - 1;
      meshIndices.set(node.mesh, mesh);
    }
    node.mesh = mesh;
  }

  const extensions = [EXTENSION, ...(quantisedNormals ? ["KHR_mesh_quantization"] : [])];
  Object.assign(json, {
    // 元にした書き出しのハッシュ。書き出し直した後に圧縮を忘れると、models.test.ts がこれで気づく
    asset: { ...json.asset, extras: { source: createHash("sha256").update(source).digest("hex") } },
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: offset }, { byteLength: fallbackLength, extensions: { [EXTENSION]: { fallback: true } } }],
    extensionsUsed: [...(json.extensionsUsed ?? []), ...extensions],
    extensionsRequired: [...(json.extensionsRequired ?? []), ...extensions],
  });
  const text = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20);
  const header = new Uint32Array([0x46546c67, 2, 28 + text.length + offset, text.length, 0x4e4f534a]);
  const output = Buffer.concat([
    new Uint8Array(header.buffer),
    text,
    new Uint8Array(new Uint32Array([offset, 0x004e4942]).buffer),
    ...chunks,
  ]);
  writeFileSync(compressed + file, output);
  console.log(`${file}: ${source.length} -> ${output.length} bytes`);
};

const encodeVertices = (data: Uint8Array, stride: number) =>
  MeshoptEncoder.encodeGltfBuffer(data, data.length / stride, stride, "ATTRIBUTES");

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
for (const file of readdirSync(exported)) if (file.endsWith(".glb") && !SKIP.has(file)) compress(file);
