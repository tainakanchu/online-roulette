import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { beforeAll, expect, it, vi } from "vitest";
import { loadCourseExtraModels } from "../courseExtras";
import { loadCoursePropModels } from "../courseProps";
import { loadModel, takeNode } from "../models";
import { loadPigeonModel } from "../pigeons";
import { loadGateModel } from "../startingGate";
import { modelBytes } from "./modelBytes";

/** シーンが名前で取り出すノード。圧縮（tools/compressModels.ts）で失わないこと */
const NODES: Record<string, string[]> = {
  "course-extras": ["AmbulanceBeacon", "FlagPerson", "HedgeSegment", "FlowerBed", "TunnelEntrance", "WaterTruck"],
  "course-props": ["FurlongPole", "FinishPost", "PatrolTower", "StarterStand", "StarterFlag", "CameraPlatform"],
  "news-ad": ["AD_Body", "AD_Head", "AD_Hair", "AD_Strands", "AD_Polo", "AD_Bottoms"],
  "news-anchors": [
    "AnchorF_Body",
    "AnchorF_Head",
    "AnchorF_Hair",
    "AnchorF_Strands",
    "AnchorM_Strands",
    "AnchorM_Body",
    "AnchorM_Head",
    "AnchorM_Hair",
  ],
  "news-wardrobe": ["AnchorM_Jacket", "AnchorM_Shirt", "AnchorM_Tie", "AnchorF_StudioTop", "AnchorF_Bottoms"],
  "news-fitting": ["AnchorM_ShirtSleeves", "AnchorF_Jacket", "AnchorF_Blouse"],
  "news-equipment": [
    "AnchorM_Microphone",
    "AnchorF_Microphone",
    "AnchorF_Jewelry",
    "AD_Headset",
    "AD_Microphone",
    "AD_Radio",
    "AD_Pass",
    "CueCard",
    "CueCardPage",
  ],
  "news-studio": ["VideoWallScreen", "TabletScreen", "DeskLogo", "CityBackdrop"],
  "paddock-groom": ["GroomA_Body", "GroomB_LegR"],
  paddock: ["Paddock_Track", "PaddockBoardScreen", "JockeyRoomSign", "SaddlingGateSign"],
  pigeon: ["PigeonBody", "PigeonHead", "PigeonWingL", "PigeonTailSpread"],
  rails: ["InnerRailSegment", "OuterRailSegment"],
  "starting-gate": ["TrussBay", "DoorLeft", "RearDoorRight", "SignPanel"],
  thoroughbred: ["Thoroughbred", "ThoroughbredLOD"],
  "turf-vision": ["TurfVisionStructure"],
};

/** 圧縮でメッシュを落とし、名前だけ残したノード。シーンはこれを使わない */
const EMPTIED: Record<string, string[]> = {
  "course-extras": ["Ambulance", "HorseAmbulance"],
  paddock: ["Paddock_FlowerBed", "Paddock_Hedge"],
};

// 公開用と圧縮済みのモデルをそれぞれ実ファイルから検査する。

beforeAll(() => {
  // ゲームの読み込みを、ネットワークの代わりに配信するファイルで通す
  vi.spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(function (this: GLTFLoader, url) {
    return modelBytes(url.split("/").pop()!).then(bytes => this.parseAsync(bytes, ""));
  });
});

it.each(Object.entries(NODES))("loads %s.glb with its named nodes and float vertex arrays", async (file, names) => {
  const gltf = await loadModel(`${file}.glb`);
  for (const name of names) expect(gltf.scene.getObjectByName(name), name).toBeDefined();
  const isEmpty = ({ name }: THREE.Object3D) => takeNode(gltf, name)!.parts.length === 0;
  const emptied = gltf.scene.children.filter(isEmpty).map(({ name }) => name);
  expect(emptied.sort()).toEqual(EMPTIED[file] ?? []);
  gltf.scene.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const { position, normal } = (object.geometry as THREE.BufferGeometry).attributes;
    expect(position!.array).toBeInstanceOf(Float32Array);
    expect(normal!.array).toBeInstanceOf(Float32Array);
    let maxError = 0;
    for (let i = 0; i < normal!.count; i++) {
      const length = Math.hypot(normal!.getX(i), normal!.getY(i), normal!.getZ(i));
      maxError = Math.max(maxError, Math.abs(length - 1));
    }
    expect(maxError, object.name).toBeLessThan(0.0005);
  });
});

it.each(Object.entries({ loadCourseExtraModels, loadCoursePropModels, loadGateModel, loadPigeonModel }))(
  "%s finds every mesh it needs",
  async (_, load) => {
    await expect(load()).resolves.toBeDefined();
  }
);

// 書き出し直した後に圧縮を忘れると、ゲームは前の形や色のまま動いてしまう
it.each(Object.keys(NODES))("%s.glb was compressed after its last export", async file => {
  const { asset } = await loadModel(`${file}.glb`);
  const source = await modelBytes(`${file}.glb`, true);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", source));
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
  expect(asset.extras, "run tools/compressModels.ts").toEqual({ source: hex });
});
