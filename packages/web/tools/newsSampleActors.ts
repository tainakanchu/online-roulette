import { readFileSync } from "node:fs";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { expandNormals } from "../src/components/horse-race/scene/models";
import { NewsAnchor } from "../src/components/horse-race/scene/newsAnchors";
import { NewsCrew } from "../src/components/horse-race/scene/newsCrew";

export async function sampleActors() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  async function read(name: string) {
    const bytes = readFileSync(new URL("../src/assets/models/news-" + name + ".glb", import.meta.url));
    const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), "");
    return expandNormals(gltf);
  }
  const [human, crew, wardrobe, equipment] = await Promise.all(["anchors", "ad", "wardrobe", "equipment"].map(read));
  const files = { human, wardrobe, equipment };
  const material = new THREE.MeshBasicMaterial();
  const dress = () => material;
  const actors = [
    new NewsAnchor(files, "main", dress),
    new NewsAnchor(files, "sub", dress),
    new NewsCrew({ ...files, human: crew }, dress),
  ] as const;

  return {
    actors,
    dispose() {
      for (const actor of actors) actor.dispose();
      material.dispose();
    },
  };
}
