import * as THREE from "three";

export function groomRig(female: boolean) {
  const width = female ? 0.82 : 1, height = female ? 1.60 / 1.72 : 1, depth = female ? 0.88 : 1;
  const scale = new THREE.Vector3(depth, height, width);
  const root = new THREE.Group();
  root.name = female ? "PaddockGroomB" : "PaddockGroomA";
  const bones: THREE.Bone[] = [];
  const rest = new Map<THREE.Object3D, THREE.Vector3>();
  function joint(name: string, parent: THREE.Object3D, x: number, y: number, z: number) {
    const bone = new THREE.Bone();
    bone.name = name;
    const position = new THREE.Vector3(x, y, z).multiply(scale);
    bone.position.copy(position);
    const origin = rest.get(parent);
    if (origin) bone.position.sub(origin);
    rest.set(bone, position);
    parent.add(bone);
    bones.push(bone);
    return bone;
  }
  const pelvis = joint("Pelvis", root, 0, 0.905, 0);
  const spine = joint("Spine", pelvis, 0, 1.005, 0);
  const head = joint("Head", spine, 0, 1.437, 0);
  const limbs = [-1, 1].map(side => {
    const name = side < 0 ? "L" : "R", holdsLead = side > 0;
    const thigh = joint("Thigh" + name, pelvis, 0, 0.905, side * 0.095);
    const shin = joint("Shin" + name, thigh, 0, 0.485, side * 0.095);
    const foot = joint("Foot" + name, shin, 0, 0.090, side * 0.095);
    const arm = joint("UpperArm" + name, spine, 0, 1.353, side * 0.177);
    const forearm = joint("Forearm" + name, arm, holdsLead ? 0.101 : 0.02, holdsLead ? 1.089 : 1.091, side * (holdsLead ? 0.269 : 0.251));
    return { thigh, shin, foot, arm, forearm, side };
  });
  const grip = new THREE.Object3D();
  grip.name = "LeadGrip";
  grip.position.set(0.335, 1.150, 0.290).multiply(scale).sub(rest.get(limbs[1].forearm)!);
  limbs[1].forearm.add(grip);
  // The walk clip spans one complete stride. The scene advances it by distance.
  const displayScale = 1.155, stride = 1.40 * height / displayScale;
  root.userData.displayScale = displayScale;
  root.userData.strideMeters = stride;
  const tau = Math.PI * 2, stance = 0.56;
  const thighLength = 0.420 * height, shinLength = 0.395 * height;
  const ankleHeight = 0.090 * height;
  // These are the heel and toe positions on the flat sole in the Blender source.
  const heelX = -0.065 * depth, toeX = 0.159 * depth;
  function pose(phase: number, walking: boolean) {
    const angle = phase * tau, wave = Math.sin(angle), swing = Math.cos(angle);
    const feet = limbs.map(({ side }) => {
      const t = (phase + (side > 0 ? 0.5 : 0)) % 1;
      const u = Math.max(0, (t - stance) / (1 - stance));
      const reach = stride * stance * 0.5;
      // Match track speed through stance; the foot eases forward from toe-off.
      const x = t <= stance ? reach - stride * t : -reach * Math.cos(u * Math.PI) - stride * (1 - stance) * Math.sin(tau * u) / tau;
      const clearance = 0.087 * height * Math.sin(Math.PI * u) ** 2;
      const pitch = t <= stance
        ? 0.31 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.095)) - 0.48 * THREE.MathUtils.smoothstep(t, 0.37, stance)
        : THREE.MathUtils.lerp(-0.48, 0.31, THREE.MathUtils.smoothstep(u, 0, 1));
      // Rock about the point touching the track. Rotating about the ankle would
      // sink the heel or toe through the ground and force a dip at each transfer.
      const pivot = pitch >= 0 ? heelX : toeX, cos = Math.cos(pitch), sin = Math.sin(pitch);
      return { x: x + pivot * (1 - cos) - ankleHeight * sin, y: clearance + ankleHeight * cos - pivot * sin, pitch };
    });
    const rise = Math.sin(angle + 0.20) ** 2;
    pelvis.position.y = walking ? (0.844 + 0.020 * rise) * height : 0.905 * height;
    spine.rotation.set(0, walking ? 0.055 * wave : 0.012 * wave, walking ? -0.039 + 0.015 * Math.cos(2 * angle) : -0.015 + 0.009 * wave);
    head.rotation.set(0, -0.12 - (walking ? 0.043 : 0.071) * wave, -spine.rotation.z * 0.74);
    limbs.forEach(({ thigh, shin, foot, arm, forearm, side }, i) => {
      const f = feet[i], down = pelvis.position.y - f.y;
      const cosine = (f.x ** 2 + down ** 2 - thighLength ** 2 - shinLength ** 2) / (2 * thighLength * shinLength);
      const knee = walking ? -Math.acos(THREE.MathUtils.clamp(cosine, -1, 1)) : 0;
      thigh.rotation.z = walking ? Math.atan2(f.x, down) - Math.atan2(shinLength * Math.sin(knee), thighLength + shinLength * Math.cos(knee)) : 0;
      shin.rotation.z = knee;
      foot.rotation.z = (walking ? f.pitch : 0) - thigh.rotation.z - knee;
      const leading = side > 0;
      arm.rotation.z = leading ? (walking ? 0.042 : 0.014) * swing : (walking ? -0.34 * swing : 0.020 * wave);
      forearm.rotation.z = leading ? 0.022 * wave : 0.14 + (walking ? -0.095 * swing : 0.013 * wave);
    });
  }
  function clip(name: "Walk" | "Idle") {
    const walking = name === "Walk", duration = walking ? stride * displayScale / 1.52 : 3.8;
    const frames = walking ? 120 : 60;
    const times: number[] = [], translations: number[] = [];
    const rotations = bones.map(() => [] as number[]);
    for (let i = 0; i <= frames; i++) {
      const t = i / frames;
      pose(t, walking);
      times.push(t * duration);
      translations.push(...pelvis.position.toArray());
      bones.forEach((bone, j) => rotations[j].push(...bone.quaternion.toArray()));
    }
    return new THREE.AnimationClip(name, duration, [
      new THREE.VectorKeyframeTrack("Pelvis.position", times, translations),
      ...bones.map((bone, j) => new THREE.QuaternionKeyframeTrack(bone.name + ".quaternion", times, rotations[j])),
    ]).optimize();
  }
  return { root, bones, scale, pelvis, spine, head, limbs, clip };
}
