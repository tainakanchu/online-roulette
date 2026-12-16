import * as THREE from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { lowerAfternoonSun } from "./skyLatitude";

// Kloofendal 48d Partly Cloudy (Pure Sky), Greg Zaal / Jarod Guest, CC0.
// https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky
// Locally oriented to the key light, with turf bounce below the horizon.
export async function loadPhotographicDaylight(sun: THREE.Vector3) {
  const map = await new HDRLoader()
    .setDataType(THREE.HalfFloatType)
    .loadAsync(`${import.meta.env.BASE_URL}textures/race/daylight.hdr`);
  const { data, width, height } = map.image;
  if (data instanceof Uint16Array) lowerAfternoonSun(data, width, height, Math.asin(sun.y));
  map.mapping = THREE.EquirectangularReflectionMapping;
  return map;
}

// Outdoor reflection probe for leather, coat, painted metal and glazing. Three
// convolves this linear HDR sky at each roughness level for standard/physical materials.
export function createDaylightProbe(sun: THREE.Vector3) {
  const width = 128,
    height = 64;
  const data = new Uint16Array(width * height * 4);
  const sky = new THREE.Color(0.52, 0.72, 1.03);
  const horizon = new THREE.Color(1.12, 1.13, 1.08);
  const ground = new THREE.Color(0.15, 0.19, 0.105);
  const reflected = new THREE.Color();
  const direction = new THREE.Vector3();
  for (let y = 0; y < height; y++) {
    const latitude = ((y + 0.5) / height - 0.5) * Math.PI;
    const up = Math.sin(latitude),
      radius = Math.cos(latitude);
    for (let x = 0; x < width; x++) {
      const longitude = ((x + 0.5) / width - 0.5) * Math.PI * 2;
      direction.set(radius * Math.cos(longitude), up, radius * Math.sin(longitude));
      if (up > 0) reflected.copy(horizon).lerp(sky, Math.sqrt(up));
      else reflected.copy(horizon).lerp(ground, Math.min(1, -up * 4));
      const brightSky = 1.5 * Math.max(0, direction.dot(sun)) ** 18;
      const offset = 4 * (y * width + x);
      data[offset] = THREE.DataUtils.toHalfFloat(reflected.r + brightSky);
      data[offset + 1] = THREE.DataUtils.toHalfFloat(reflected.g + 0.87 * brightSky);
      data[offset + 2] = THREE.DataUtils.toHalfFloat(reflected.b + 0.7 * brightSky);
      data[offset + 3] = THREE.DataUtils.toHalfFloat(1);
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
