import * as THREE from "three";
import { isVolumeOrdered, takeVolume } from "./volumeStore";
import { VOLUMES, type VolumeName } from "./volumes";

/**
 * 3 方向とも繰り返す RGBA8 の 3D テクスチャ。粗さや高さ、マスクなどの数値を入れるので、色空間は付けない。
 *
 * Worker に頼んであれば、three.js が最初に GPU へ送るときに中身を受け取る。それまでに届いていなければ
 * その場で作るので、空のボリュームで描くことはない。頼んでいなければ、組み立ての時点で作っておく。
 * レースの途中で初めて映ったときに作り始めると、中継が止まるため。
 */
export function createVolumeTexture(name: VolumeName): THREE.Data3DTexture {
  const { size, generate } = VOLUMES[name];
  let voxels = isVolumeOrdered(name) ? undefined : generate();
  const texture = new THREE.Data3DTexture(null, size, size, size);
  texture.image = {
    get data() {
      return (voxels ??= takeVolume(name) ?? generate());
    },
    width: size,
    height: size,
    depth: size,
  };
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  // 遠くで細かい模様がちらつかないよう、3D でもミップマップを作る
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
