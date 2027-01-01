import { readFile } from "node:fs/promises";

// 巨大な GLB を data URL 化すると変換とデコードだけでテストの制限時間を超える。
export async function modelBytes(file: string, exported = false) {
  const folder = exported ? "../../../../../public/models/" : "../../../../assets/models/";
  const bytes = await readFile(new URL(folder + file, import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}
