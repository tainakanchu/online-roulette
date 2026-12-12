import * as THREE from "three";
import { bakeJockeyClothes, ELBOW, SEAT, SHOULDER } from "./jockeyAnatomy";
import { loadModel } from "./models";

type Clothes = ReturnType<typeof bakeJockeyClothes>;
let low: Clothes | undefined;
let high: Clothes | undefined;
let loading: Promise<void> | undefined;
let riders = 0;

function joint(name: string, parent: THREE.Object3D, position: THREE.Vector3) {
  const bone = new THREE.Bone();
  bone.name = name;
  bone.position.copy(position);
  parent.add(bone);
  return bone;
}

export function bindJockeyClothes(rider: THREE.Group, upper: THREE.Group, clothes: Clothes,
  silk: THREE.Material, breechesMaterial: THREE.Material) {
  const pelvis = joint("JockeyPelvis", rider, new THREE.Vector3());
  pelvis.add(upper);
  upper.pivot = SEAT.clone();
  upper.scale.set(1.055, 1.22, 1.09);
  const spine = joint("JockeySpine", upper, SEAT);
  function arm(side: number, label: string) {
    const root = SHOULDER.clone(), hinge = ELBOW.clone();
    root.z *= side;
    hinge.z *= side;
    const shoulder = joint("JockeyShoulder" + label, spine, root.clone().sub(SEAT));
    const elbow = joint("JockeyElbow" + label, shoulder, hinge.clone().sub(root));
    const forearmSpace = new THREE.Group();
    forearmSpace.position.copy(hinge).negate();
    elbow.add(forearmSpace);
    return { shoulder, elbow, forearmSpace };
  }
  const right = arm(1, "R"), left = arm(-1, "L");
  const jacket = new THREE.SkinnedMesh(clothes.jacket, silk);
  const breeches = new THREE.Mesh(clothes.breeches, breechesMaterial);
  jacket.name = "JockeySilks";
  breeches.name = "JockeyBreeches";
  upper.add(jacket);
  rider.add(breeches);
  rider.updateWorldMatrix(true, true);
  jacket.bind(new THREE.Skeleton([pelvis, spine, right.shoulder, right.elbow, left.shoulder, left.elbow]));
  jacket.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.16, 0.29, 0), 0.85);
  jacket.castShadow = breeches.castShadow = jacket.receiveShadow = breeches.receiveShadow = true;
  return { jacket, breeches, ...right, right, left };
}

export function fitJockeyClothes(rider: THREE.Group, upper: THREE.Group, silk: THREE.Material, pants: THREE.Material) {
  low ??= bakeJockeyClothes(24);
  loading ??= loadModel("jockey-silks.glb").then(({ scene }) => {
    const jacket = scene.getObjectByName("JockeySilks") as THREE.SkinnedMesh;
    const breeches = scene.getObjectByName("JockeyBreeches") as THREE.Mesh;
    high = { jacket: jacket.geometry, breeches: breeches.geometry };
  }).catch(() => { loading = undefined; });
  const rig = bindJockeyClothes(rider, upper, high ?? low, silk, pants);
  riders++;
  return {
    ...rig,
    setProjectedHeight(pixels: number) {
      const nearby = pixels >= (rig.jacket.geometry === high?.jacket ? 115 : 145);
      const clothes = (nearby && high) || low!;
      rig.jacket.geometry = clothes.jacket;
      rig.breeches.geometry = clothes.breeches;
    },
    dispose() {
      rig.jacket.skeleton.dispose();
      const lastRider = --riders === 0;
      if (lastRider) {
        low?.jacket.dispose();
        low?.breeches.dispose();
        low = undefined;
      }
    },
  };
}
