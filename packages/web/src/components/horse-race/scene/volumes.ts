import { createFoliageDetail, createPavementDetail } from "./extrasVolumes";
import { createGateDetail } from "./gateTextures";
import {
  createDeskStoneDetail,
  createHairStrandDetail,
  createHinokiGrain,
  createSkinDetail,
  createStudioFloorDetail,
  createWoolTwillDetail,
} from "./newsMaterialTextures";
import { createNoiseVolume } from "./noiseVolume";
import { createLeadRopeDetail } from "./paddockGroomTextures";
import {
  createBuildingWallDetail,
  createCurbStoneDetail,
  createPaddockLawnDetail,
  createRoofPanelDetail,
  createSoilDetail,
  createSteelFrameDetail,
  createTerraceConcreteDetail,
} from "./paddockSetTextures";
import { createPaddockTrackDetail } from "./paddockTrackVolume";
import { createPigeonFeatherDetail } from "./pigeonTextures";
import { createRailDetail } from "./railTextures";

interface Volume {
  /** 1 辺のボクセル数 */
  size: number;
  /** 種が固定なので、どのスレッドで何度作っても同じ RGBA8 のボクセルになる */
  generate: () => Uint8Array<ArrayBuffer>;
}

/**
 * 3D テクスチャの中身の一覧。描画スレッドと Worker（volumes.worker.ts）の両方がここから作る。
 * Worker に three.js を持ち込まないよう、ここから読み込むファイルは three.js にも DOM にも触れないこと。
 */
export const VOLUMES = {
  noise: { size: 64, generate: createNoiseVolume },
  foliage: { size: 64, generate: createFoliageDetail },
  pavement: { size: 64, generate: createPavementDetail },
  gate: { size: 64, generate: createGateDetail },
  rail: { size: 64, generate: createRailDetail },
  pigeon: { size: 48, generate: createPigeonFeatherDetail },
  // パドック
  track: { size: 64, generate: createPaddockTrackDetail },
  lawn: { size: 64, generate: createPaddockLawnDetail },
  soil: { size: 64, generate: createSoilDetail },
  concrete: { size: 64, generate: createTerraceConcreteDetail },
  curb: { size: 64, generate: createCurbStoneDetail },
  wall: { size: 64, generate: createBuildingWallDetail },
  steel: { size: 64, generate: createSteelFrameDetail },
  roof: { size: 64, generate: createRoofPanelDetail },
  rope: { size: 48, generate: createLeadRopeDetail },
  // ニューススタジオ
  studioFloor: { size: 96, generate: createStudioFloorDetail },
  deskStone: { size: 64, generate: createDeskStoneDetail },
  hinoki: { size: 64, generate: createHinokiGrain },
  wool: { size: 64, generate: createWoolTwillDetail },
  hair: { size: 64, generate: createHairStrandDetail },
  skin: { size: 48, generate: createSkinDetail },
} satisfies Record<string, Volume>;

export type VolumeName = keyof typeof VOLUMES;
