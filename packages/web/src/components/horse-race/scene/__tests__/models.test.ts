import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { beforeAll, expect, it, vi } from "vitest";
import { loadCourseExtraModels } from "../courseExtras";
import { loadCoursePropModels } from "../courseProps";
import { loadModel, takeNode } from "../models";
import { loadPigeonModel } from "../pigeons";
import { loadGateModel } from "../startingGate";

/** シーンが名前で取り出すノード。圧縮（tools/compressModels.ts）で失わないこと */
const NODES: Record<string, string[]> = {
  "course-extras": ["AmbulanceBeacon", "FlagPerson", "HedgeSegment", "FlowerBed", "TunnelEntrance", "WaterTruck"],
  "course-props": ["FurlongPole", "FinishPost", "PatrolTower", "StarterStand", "StarterFlag", "CameraPlatform"],
  "news-ad": ["AD_Body", "AD_Head", "AD_Card", "AD_CardPage"],
  "news-anchors": ["AnchorF_Body", "AnchorF_Head", "AnchorM_Lids", "AnchorM_Mouth"],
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

// 型検査に Node の型が無いので、ファイルは Vite の data URL として読む
const files = import.meta.glob<string>("../../../../assets/models/*.glb", { query: "?inline", import: "default" });
const exported = import.meta.glob<string>("../../../../../public/models/*.glb", {
  query: "?inline",
  import: "default",
});
const read = async (file: () => Promise<string>) => (await fetch(await file())).arrayBuffer();

beforeAll(() => {
  // ゲームの読み込みを、ネットワークの代わりに配信するファイルで通す
  vi.spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(function (this: GLTFLoader, url) {
    return read(files[`../../../../assets/models/${url.split("/").pop()}`]!).then(bytes => this.parseAsync(bytes, ""));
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
    for (let i = 0; i < normal!.count; i++)
      expect(Math.hypot(normal!.getX(i), normal!.getY(i), normal!.getZ(i))).toBeCloseTo(1, 3);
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
  const source = await read(exported[`../../../../../public/models/${file}.glb`]!);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", source));
  const hex = Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
  expect(asset.extras, "run tools/compressModels.ts").toEqual({ source: hex });
});
