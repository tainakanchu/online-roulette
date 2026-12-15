import { FINISH_S, TURF_HALF_WIDTH } from "../../../utils/trackPath";

// 地理院写真の芝直線を +X、馬場内を +Z とする。単位は m。換算は tools/bake_nakayama.py。
export const STANDS = { start: FINISH_S - 198, end: FINISH_S + 50, front: -(TURF_HALF_WIDTH + 9) };
// Keep the second frame between the service road at x=50 and the path at z=117.
export const VISION_BASES = [
  { x: FINISH_S - 50, z: TURF_HALF_WIDTH + 66 },
  { x: FINISH_S - 182, z: 110 },
] as const;

// The detailed paddock and walkers share one full-scale ground plane.
export const PADDOCK_AREA = { x: FINISH_S - 74, z: -148, halfX: 80, halfZ: 52 };
