// From the repository root: node --import tsx packages/web/tools/bakeJockeySkin.ts
import { writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { bakeJockeyClothes } from "../src/components/horse-race/scene/jockeyAnatomy";
import { bindJockeyClothes } from "../src/components/horse-race/scene/jockeySkin";

const { window } = new JSDOM();
Object.assign(globalThis, { FileReader: window.FileReader, Blob: window.Blob });
const rider = new THREE.Group();
rider.name = "Jockey";
bindJockeyClothes(rider, new THREE.Group(), bakeJockeyClothes(52),
  new THREE.MeshStandardMaterial({ color: "#254997" }),
  new THREE.MeshStandardMaterial({ color: "#dedbd6" }));
const glb = await new GLTFExporter().parseAsync(rider, { binary: true }) as ArrayBuffer;
writeFileSync(new URL("../public/models/jockey-silks.glb", import.meta.url), new Uint8Array(glb));
window.close();
