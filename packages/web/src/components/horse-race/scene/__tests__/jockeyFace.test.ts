import { expect, it } from "vitest";
import * as THREE from "three";
import { connectJaw, faceShape } from "../jockeyFace";
import { JockeyArticulation } from "../jockeyPose";

it("keeps the jaw and the batched hair roots aligned with the neck through a turn and a replay seek", () => {
  const rider = new THREE.Group();
  rider.position.set(426, 2, -83);
  rider.rotation.set(0.013, 1.21, -0.015);
  const rig = new JockeyArticulation(rider, 92);
  const hair = new THREE.Group(),
    face = new THREE.Object3D();
  hair.position.set(-0.343, -0.425, 0);
  face.position.set(0.429, 0.54, 0);
  face.rotation.z = -0.12;
  rig.head.add(hair);
  hair.add(face);
  const portrait = new THREE.MeshStandardMaterial(),
    skin = new THREE.MeshStandardMaterial();
  connectJaw(face, portrait, rig.nape, skin);
  const compile = (material: THREE.Material) => {
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof material.onBeforeCompile>[0];
    material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uCollarTone.value).toBe(skin.color);
    return shader.uniforms.uInCollar;
  };
  const headFrame = compile(portrait),
    hairFrame = compile(skin);
  const sample = (phase: number, runOut: number) => {
    rig.pose({
      phase,
      speed: 16,
      effort: 1,
      turnLean: 0.12,
      bodyLift: 0.023,
      bodyPitch: 0.011,
      neckPitch: 0.48,
      runOut,
    });
    rider.updateMatrixWorld();
    const point = new THREE.Vector3(-0.071, -0.057, 0.041);
    const fromHair = point.clone().applyMatrix4(face.matrix).applyMatrix4(hairFrame.value);
    const fromSkull = point.clone().applyMatrix4(headFrame.value);
    expect(fromHair.distanceTo(fromSkull)).toBeLessThan(1e-8);
    expect(rig.nape.localToWorld(fromSkull.clone()).distanceTo(face.localToWorld(point))).toBeLessThan(1e-8);
    return fromSkull;
  };
  const reaching = sample(1.58, 0);
  expect(sample(4.2, 1).distanceTo(reaching)).toBeGreaterThan(0.015);
  expect(sample(1.58, 0)).toEqual(reaching);
  portrait.dispose();
  skin.dispose();
});

it("draws the cheeks inward behind the mouth when the jaw drops, with the brow fixed", () => {
  for (const width of [-1, 0, 1]) {
    const face = faceShape(new THREE.Vector3(width, -width, 0.5));
    const rest = face.getAttribute("position"),
      [open] = face.morphAttributes.position!;
    const cheeks = [0, 0];
    let contraction = 0,
      stretch = 0,
      forehead = 0;
    for (let i = 0; i < rest.count; i++) {
      const x = rest.getX(i),
        y = rest.getY(i),
        z = rest.getZ(i);
      if (y > 0.02) forehead = Math.max(forehead, Math.abs(z - open.getZ(i)));
      if (Math.abs(z) < 0.062 || Math.abs(x - 0.042) > 0.009 || Math.abs(y + 0.043) > 0.009) continue;
      cheeks[Number(z > 0)]++;
      contraction += Math.abs(z) - Math.abs(open.getZ(i));
      stretch += y - open.getY(i);
    }
    expect(Math.min(...cheeks)).toBeGreaterThan(0);
    const count = cheeks[0] + cheeks[1];
    expect(contraction / count).toBeGreaterThan(0.001);
    expect(contraction / count).toBeLessThan(0.004);
    expect(stretch / count).toBeGreaterThan(0.001);
    expect(forehead).toBeLessThan(0.00005);
    face.dispose();
  }
});

it("keeps the mouth corners and cheek facing forwards under a hard clench", () => {
  const rest = new THREE.Triangle(),
    posed = new THREE.Triangle();
  const before = new THREE.Vector3(),
    after = new THREE.Vector3();
  const material = new THREE.MeshBasicMaterial();
  let alignment = 1,
    area = 1;
  // Jaw width, mouth asymmetry and nasal projection vary independently.
  for (const jaw of [-1, 1])
    for (const mouth of [-1, 1])
      for (const profile of [-1, 1]) {
        const face = faceShape(new THREE.Vector3(jaw, mouth, profile));
        const { position } = face.attributes,
          index = face.index!;
        const mesh = new THREE.Mesh(face, material);
        for (const breath of [0, 1]) {
          mesh.morphTargetInfluences![0] = breath;
          mesh.morphTargetInfluences![1] = 1;
          for (let i = 0; i < index.count; i += 3) {
            const a = index.getX(i),
              b = index.getX(i + 1),
              c = index.getX(i + 2);
            if (position.getX(a) < 0.022 || position.getY(a) < -0.082 || position.getY(a) > -0.008) continue;
            rest.setFromAttributeAndIndices(position, a, b, c);
            mesh.getVertexPosition(a, posed.a);
            mesh.getVertexPosition(b, posed.b);
            mesh.getVertexPosition(c, posed.c);
            alignment = Math.min(alignment, rest.getNormal(before).dot(posed.getNormal(after)));
            area = Math.min(area, posed.getArea() / rest.getArea());
          }
        }
        face.dispose();
      }
  expect(alignment).toBeGreaterThan(0.5);
  expect(area).toBeGreaterThan(0.2);
  material.dispose();
});

it.each([-1, 0, 1])("keeps the lip opening inside the jaw hinge under pressure, profile %i", profile => {
  const face = faceShape(new THREE.Vector3(-profile, profile, profile));
  const { position, lipLine, uv } = face.attributes;
  const [breath, clench] = face.morphAttributes.position!;
  let hinge = 0,
    upper = 0,
    lower = 0,
    held = 0;
  const lift = [0, 0];
  for (let i = 0; i < position.count; i++) {
    const z = uv.getY(i),
      fromSeam = uv.getX(i) - lipLine.getX(i);
    if (position.getX(i) < 0.08 || Math.abs(z) > 0.018) continue;
    const drop = position.getY(i) - breath.getY(i);
    const press = clench.getY(i) - position.getY(i);
    if (Math.abs(z) < 0.008) {
      if (Math.abs(fromSeam) < 0.0008) hinge = Math.max(hinge, drop);
      if (fromSeam > 0.003) upper = Math.max(upper, drop);
      if (fromSeam < -0.005 && fromSeam > -0.007) {
        lower = Math.max(lower, drop);
        held = Math.max(held, press);
      }
    } else if (fromSeam > 0.008 && fromSeam < 0.018) {
      const side = z > 0 ? 1 : 0;
      lift[side] = Math.max(lift[side], press);
    }
  }
  expect(hinge).toBeGreaterThan(0.001);
  expect(hinge).toBeLessThan(0.006);
  expect(upper).toBeLessThan(0.0002);
  expect(lower).toBeGreaterThan(0.009);
  expect(held).toBeGreaterThan(0.0006);
  expect(Math.sign(lift[1] - lift[0])).toBe(profile);
  face.dispose();
});

it.each([-1, 0, 1])("moves the jaw and cheeks independently on rider profile %i", profile => {
  const face = faceShape(new THREE.Vector3(profile, -profile, profile));
  const mesh = new THREE.Mesh(face, new THREE.MeshBasicMaterial());
  const weights = mesh.morphTargetInfluences!;
  expect(weights).toHaveLength(2);
  const { position, normal } = face.attributes;
  const [breath, push] = face.morphAttributes.position!;
  const [openNormal, pushNormal] = face.morphAttributes.normal!;
  const delta = new THREE.Vector3(),
    rest = new THREE.Vector3();
  let lip = 0,
    cheek = 0,
    hinge = 0,
    still = 0,
    lipTurn = 0,
    cheekTurn = 0;
  let left = 0,
    right = 0;
  weights[0] = weights[1] = 1;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = Math.abs(position.getZ(i));
    mesh.getVertexPosition(i, delta);
    delta.sub(rest.fromBufferAttribute(position, i));
    if (y > 0.01) still = Math.max(still, delta.length());
    if (x < -0.025) hinge = Math.max(hinge, Math.abs(breath.getY(i) - y));
    if (x > 0.091 && y < -0.011 && y > -0.024 && z > 0.009 && z < 0.025) {
      const expansion = Math.abs(breath.getZ(i)) - z;
      if (position.getZ(i) < 0) left = Math.max(left, expansion);
      else right = Math.max(right, expansion);
    }
    // Include the hinge of the lower lip at the fitted mouth line.
    if (x > 0.08 && z < 0.01 && y < -0.05 && y > -0.065) {
      lip = Math.max(lip, y - breath.getY(i));
      lipTurn = Math.max(lipTurn, Math.abs(openNormal.getY(i) - normal.getY(i)));
    }
    if (y < -0.019 && y > -0.046 && z > 0.035) {
      cheek = Math.max(cheek, push.getY(i) - y);
      cheekTurn = Math.max(cheekTurn, Math.abs(pushNormal.getZ(i) - normal.getZ(i)));
    }
  }
  expect(still).toBeLessThan(0.0002);
  expect(hinge).toBeLessThan(0.0001);
  expect(lip).toBeGreaterThan(0.009);
  expect(lip).toBeLessThan(0.012);
  expect(Math.min(left, right)).toBeGreaterThan(0.001);
  expect(Math.max(left, right)).toBeLessThan(0.0022);
  expect(Math.sign(right - left)).toBe(profile);
  expect(cheek).toBeGreaterThan(0.003);
  expect(lipTurn).toBeGreaterThan(0.04);
  expect(cheekTurn).toBeGreaterThan(0.04);
  face.dispose();
  mesh.material.dispose();
});

it.each([-1, 0, 1])("rounds the nose from the bridge to the columella, profile %i", profile => {
  const face = faceShape(new THREE.Vector3(profile, profile, profile));
  const p = face.getAttribute("position"),
    uv = face.getAttribute("uv");
  const ridge: THREE.Vector2[] = [];
  for (let i = 0; i < p.count; i++) {
    if (p.getX(i) > 0.06 && Math.abs(uv.getY(i)) < 0.001 && uv.getX(i) >= -0.029 && uv.getX(i) < -0.006) {
      ridge.push(new THREE.Vector2(p.getX(i), p.getY(i)));
    }
  }
  const tangents = ridge.slice(1).map((v, i) => v.clone().sub(ridge[i]).normalize());
  // Crossing from below the tip to the bridge, distribute the change
  // of direction across the arc instead of leaving a sharp apex.
  expect(tangents[0].x).toBeGreaterThan(0.4);
  expect(tangents[tangents.length - 1].x).toBeLessThan(-0.25);
  for (let i = 1; i < tangents.length; i++) expect(tangents[i].dot(tangents[i - 1])).toBeGreaterThan(0.96);
  face.dispose();
});

it("keeps the lip and nostril landmarks attached to the sculpt across different facial proportions", () => {
  const narrow = faceShape(new THREE.Vector3(-1, -1, -1));
  const wide = faceShape(new THREE.Vector3(1, 1, 1));
  const a = narrow.attributes.uv,
    b = wide.attributes.uv;
  let tip = 0,
    mouth = 0,
    width = 0;
  for (let i = 0; i < a.count; i++) {
    const y = a.getX(i),
      z = Math.abs(a.getY(i));
    const p = narrow.attributes.position,
      q = wide.attributes.position;
    if (Math.min(p.getX(i), q.getX(i)) < 0.064) continue;
    if (Math.abs(y + 0.017) < 0.004 && z < 0.004) tip = Math.max(tip, q.getX(i) - p.getX(i));
    if (Math.abs(y + 0.053) < 0.003 && z < 0.01) mouth = Math.max(mouth, q.getY(i) - p.getY(i));
    if (Math.abs(y + 0.02) < 0.003 && z > 0.013 && z < 0.023) {
      width = Math.max(width, Math.abs(q.getZ(i)) - Math.abs(p.getZ(i)));
    }
  }
  expect(tip).toBeGreaterThan(0.004);
  expect(mouth).toBeGreaterThan(0.001);
  expect(width).toBeGreaterThan(0.001);
  // Pigment is registered to each vertex before either morph changes the
  // projection. A wide nose never samples the neighbouring cheek instead.
  expect(a.array).toEqual(b.array);
  narrow.dispose();
  wide.dispose();
});
