import { DataUtils, MathUtils } from "three";

// The bright patch in daylight.hdr is centred 33 degrees above the
// horizon. Moving the key alone would leave a second sun in glass and
// standing water. A rigid rotation would tilt the grass into the sky.
const sourceSun = MathUtils.degToRad(33);

/** Reproject the upper hemisphere once, before both sky and PMREM use
 * it. The HDR loader stores north first. Preserve the entire ground
 * hemisphere and taper the shift to zero at the zenith and horizon. */
export function lowerAfternoonSun(rgba: Uint16Array, width: number, height: number, altitude: number) {
  if (altitude <= 0 || altitude >= sourceSun) return;
  const scale = height / Math.PI;
  const stride = 4 * width;
  // Each sample comes from an earlier row. Work from the horizon up
  // so that even the interpolated rows need no scratch texture.
  for (let y = Math.floor(height / 2) - 1; y >= 0; y--) {
    const latitude = (height / 2 - y - 0.5) / scale;
    const weight =
      MathUtils.smoothstep(latitude, 0, altitude) * (1 - MathUtils.smoothstep(latitude, altitude, Math.PI / 2));
    const row = Math.max(0, y - (sourceSun - altitude) * scale * weight);
    const top = Math.floor(row);
    const t = row - top;
    if (top === y) continue;
    const offset = (y - top) * stride;
    for (let i = y * stride; i < (y + 1) * stride; i++) {
      const a = rgba[i - offset],
        b = rgba[i - offset + stride];
      rgba[i] =
        a === b ? a : DataUtils.toHalfFloat(MathUtils.lerp(DataUtils.fromHalfFloat(a), DataUtils.fromHalfFloat(b), t));
    }
  }
}
