import { expect, it } from "vitest";
import * as THREE from "three";
import { JockeyArticulation } from "../jockeyPose";
import { jockeyShade, shadeClothes } from "../jockeyShade";
import { PackLight } from "../packLight";

it("鐙に荷重した側の膝のしわだけが深まり、シーク後も同じ姿勢で元に戻る", () => {
  const rider = new THREE.Group();
  const rig = new JockeyArticulation(rider, 47);
  const silk = new THREE.MeshPhysicalMaterial(),
    breeches = new THREE.MeshStandardMaterial();
  const jacket = new THREE.Mesh(new THREE.BufferGeometry(), silk);
  const reach = new THREE.Uniform(new THREE.Vector2(0.11, 0.23));
  silk.onBeforeCompile = shader => {
    shader.uniforms.uStrain = reach;
  };
  const pack = new PackLight();
  shadeClothes(rig, jacket, silk, breeches, pack);
  const compile = (mat: THREE.Material) => {
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof mat.onBeforeCompile>[0];
    mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uCrest.value).toBe(rig.crest);
    for (const [slot, index] of [0, 1, 4, 5].entries()) {
      expect(shader.uniforms.uFlanks.value[slot]).toBe(pack.lobes[index]);
    }
    return shader.uniforms.uStrain;
  };
  expect(compile(silk)).toBe(reach);
  const knees = compile(breeches);
  const input = { phase: 1.36, speed: 16, effort: 0.97, bodyLift: 0.029, bodyPitch: 0.007, neckPitch: 0.54 };
  rig.pose(input);
  const press = knees.value.clone();
  const crest = rig.crest.clone();
  rig.pose({ ...input, neckPitch: 0.31 });
  expect(rig.crest.y).toBeLessThan(crest.y - 0.07);
  expect(rig.crest.x).toBeGreaterThan(crest.x + 0.025);
  rig.pose(input);
  expect(rig.crest).toEqual(crest);
  const left = rig.sides[0];
  left.ankle.position.y -= 0.1;
  expect(knees.value.x).toBeLessThan(press.x);
  expect(knees.value.y).toBe(press.y);
  rig.pose({ ...input, phase: 4.3, bodyLift: -0.03, bodyPitch: -0.012 });
  expect(knees.value.y).toBeLessThan(press.y);
  rig.pose(input);
  expect(knees.value).toEqual(press);
  silk.dispose();
  breeches.dispose();
  jacket.geometry.dispose();
});

it("keeps jacket, sleeves and head in one frame during a turn and a replay seek", () => {
  const owner = new THREE.Group();
  owner.position.set(131, 4, -53);
  owner.rotation.set(0.12, 1.82, 0.04);
  const rig = new JockeyArticulation(owner, 92);
  const torso = new THREE.Mesh();
  torso.position.y = 0.278;
  torso.scale.set(1.03, 1.23, 1.05);
  rig.chest.add(torso);
  const { uChest, uShell, uLimbs, uSkull } = jockeyShade(rig, torso);
  const sample = (phase: number) => {
    rig.pose({ phase, speed: 16, effort: 1, turnLean: 0.11, bodyLift: -0.034, bodyPitch: 0.018, neckPitch: 0.48 });
    owner.updateMatrixWorld();
    const jacket = new THREE.Matrix4().multiplyMatrices(uChest.value, uShell.value);
    const world = (p: THREE.Vector3) => p.clone().applyMatrix4(owner.matrixWorld);
    const panel = new THREE.Vector3(-0.086, 0.113, 0.15);
    const cheek = new THREE.Vector3(0.086, 0.115, 0);
    expect(world(panel.clone().applyMatrix4(jacket)).distanceTo(torso.localToWorld(panel))).toBeLessThan(1e-8);
    expect(world(cheek.clone().applyMatrix4(uSkull.value)).distanceTo(rig.head.localToWorld(cheek))).toBeLessThan(1e-8);
    const joints = rig.sides.flatMap(({ hip, knee, shoulder, elbow, grip }) => [hip, knee, shoulder, elbow, grip]);
    expect(uLimbs.value).toHaveLength(joints.length);
    for (const [i, bone] of joints.entries()) {
      expect(world(uLimbs.value[i]).distanceTo(bone.getWorldPosition(new THREE.Vector3()))).toBeLessThan(1e-8);
    }
    return uLimbs.value.map(p => p.clone());
  };
  const reach = sample(1.68);
  expect(sample(4.07)[3].distanceTo(reach[3])).toBeGreaterThan(0.005);
  expect(sample(1.68)).toEqual(reach);
});
