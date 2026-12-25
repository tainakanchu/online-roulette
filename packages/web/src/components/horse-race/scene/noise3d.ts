import type * as THREE from "three";
import { createVolumeTexture } from "./volumeTexture";

// 共有の 3D ノイズテクスチャ（Data3DTexture、各辺 64 ボクセル、座標 0..1 で 1 周期・3 方向とも繰り返す）。
//   R: なめらかなノイズ（fBm）  G: 細かいノイズ  B: セル（Worley）の特徴点からの距離  A: セルごとの乱数
// シェーダーではワールド座標やローカル座標をそのまま当てる（ソリッドテクスチャ）。
// UV や面ごとの投影（トライプラナー）が要らず、部品の継ぎ目でも模様がつながり、
// ピクセルごとにハッシュでノイズを計算するよりテクスチャ 1 回の読み出しで済むぶん軽い。

export const createNoise3DTexture = () => createVolumeTexture("noise");

// ----- 共有 -----

let shared: THREE.Data3DTexture | null = null;
let users = 0;

/** 共有の 3D ノイズテクスチャ。マテリアルの作成時に呼ぶ（なければ作る） */
export const getNoise3D = (): THREE.Data3DTexture => {
  shared ??= createNoise3DTexture();
  return shared;
};

/** シーンが使い始めるときに呼ぶ。最後の利用者が release したらテクスチャを破棄する */
export const acquireNoise3D = (): THREE.Data3DTexture => {
  users += 1;
  return getNoise3D();
};

export const releaseNoise3D = () => {
  users = Math.max(0, users - 1);
  if (users > 0 || !shared) return;
  shared.dispose();
  shared = null;
};

/**
 * シェーダー側の宣言と読み出し関数。ユニフォーム uNoise3D には getNoise3D() を渡す。
 * noise3(p) は p = 1 で 1 周期（R: なめらか G: 細かい B: セル距離 A: セルの乱数）
 */
export const NOISE3D_GLSL = /* glsl */ `
  uniform sampler3D uNoise3D;
  vec4 noise3(vec3 p) {
    return texture(uNoise3D, p);
  }
`;

/** onBeforeCompile で shader.uniforms に足すユニフォーム */
export const noise3DUniform = () => ({ uNoise3D: { value: getNoise3D() } });
