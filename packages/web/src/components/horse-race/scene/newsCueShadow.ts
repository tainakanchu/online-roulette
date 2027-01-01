import { Group, Material, Matrix4, Mesh, MeshStandardMaterial, SkinnedMesh, Vector3 } from "three";

// 末節骨の中心と実際の接点は最大2cmずれる。指を伸ばした座標で
// 末節の指腹だけを拾い、握った後で紙面に最も近い頂点を決める。
function pressurePoints(skin: SkinnedMesh) {
  const { palmMap, uv1 } = skin.geometry.attributes;
  const points = ["R", "L"].flatMap(side =>
    ["Thumb", "Index", "Middle", "Ring", "Little"].map(name => ({
      joint: skin.skeleton.getBoneByName(name + "2" + side)!,
      candidates: [] as number[],
      tip: 0,
      score: -Infinity,
      pad: -1,
    }))
  );
  const web = [0, 1].map(() => ({ candidates: [] as number[], contact: -1 }));
  for (let i = 0; i < uv1.count; i++) {
    const digit = uv1.getX(i);
    const phase = palmMap.getW(i);
    const thenar = digit !== 0 && phase < 1.7 && palmMap.getX(i) > 8 && palmMap.getY(i) > 42 && palmMap.getY(i) < 79;
    if (thenar) web[digit > 0 ? 1 : 0].candidates.push(i);
    const end = digit !== 0 && phase > 2;
    if (!end) continue;
    const finger = Math.ceil(Math.abs(digit) / 3) - 1;
    const point = points[(digit > 0 ? 5 : 0) + finger];
    const face = palmMap.getZ(i);
    const pad = face > 0.25;
    if (pad) point.candidates.push(i);
    const score = phase + 0.18 * face;
    const closer = score > point.score;
    if (!closer) continue;
    point.tip = i;
    point.score = score;
  }
  return {
    front: points.filter((_, i) => i % 5 !== 0),
    back: [points[0], points[5]],
    web,
  };
}

export function bindCueShadow(card: Group, page: MeshStandardMaterial, crew: boolean) {
  const mm = 1000 * card.scale.x;
  const sheet = new Matrix4().makeRotationX(Math.PI / 18);
  const plane = crew ? sheet : new Matrix4();
  const frame = new Matrix4();
  const local = new Matrix4();
  const p = new Vector3();
  let skin: SkinnedMesh | undefined;
  let samples: ReturnType<typeof pressurePoints> | undefined;

  function surface(material: Material, back: boolean) {
    const count = back ? 2 : 8;
    const pads = Array.from({ length: count }, () => new Vector3());
    const knuckles = pads.map(() => new Vector3());
    const tips = pads.map(() => new Vector3());
    const thenar = back ? pads.map(() => new Vector3()) : [];
    const gap = (z: number) => (back ? -0.0155 * mm - z : z);
    // 装着時点ではボーンがまだない。挙手で指が離れたときにも、
    // 紙と同じフレームの姿勢で影を薄くする。
    material.onBeforeRender = () => {
      skin ??= card.parent?.getObjectByName("Skin") as SkinnedMesh | undefined;
      if (!skin) return;
      samples ??= pressurePoints(skin);
      const points = back ? samples.back : samples.front;
      frame.copy(card.matrixWorld).invert().premultiply(plane);
      local.multiplyMatrices(frame, skin.matrixWorld);
      for (let i = 0; i < count; i++) {
        const digit = points[i];
        const tip = skin.getVertexPosition(digit.tip, tips[i]).applyMatrix4(local).multiplyScalar(mm);
        const joint = knuckles[i].setFromMatrixPosition(digit.joint.matrixWorld).applyMatrix4(frame).multiplyScalar(mm);
        // 初回表示が挙手中なら、握り直すまで接点の選択を保留する。
        const resting = digit.pad < 0 && Math.abs(tip.x) < 0.202 * mm && Math.abs(gap(tip.z)) < 18;
        if (resting) {
          let nearest = 1;
          for (const k of digit.candidates) {
            skin.getVertexPosition(k, p).applyMatrix4(local).multiplyScalar(mm);
            const distance = Math.abs(gap(p.z));
            const onSheet = Math.abs(p.x) < 0.2 * mm && Math.abs(p.y) < 0.15 * mm;
            if (onSheet && distance < nearest) {
              nearest = distance;
              digit.pad = k;
            }
          }
        }
        const contact = digit.pad < 0 ? digit.tip : digit.pad;
        const pad = skin.getVertexPosition(contact, pads[i]).applyMatrix4(local).multiplyScalar(mm);
        pad.z = Math.abs(gap(pad.z));
        joint.z = Math.max(0, Math.abs(gap(joint.z)) - (back ? 10 : 7.5));
        tip.z = Math.abs(gap(tip.z));
        if (!back) continue;
        // 親指の付け根は裏表紙の角に当たる。紙面との深さだけを見ると
        // 台紙を離した手や、縁より外側にある手の影まで濃くなる。
        const web = samples.web[i];
        const edge = thenar[i];
        const held = digit.pad >= 0 && web.contact < 0;
        if (held) {
          let nearest = Infinity;
          for (const k of web.candidates) {
            skin.getVertexPosition(k, p).applyMatrix4(local).multiplyScalar(mm);
            const distance = Math.hypot(Math.abs(p.x) - 0.203 * mm, gap(p.z));
            if (distance >= nearest) continue;
            nearest = distance;
            web.contact = k;
          }
        }
        const found = web.contact >= 0;
        if (!found) {
          edge.copy(joint);
          continue;
        }
        skin.getVertexPosition(web.contact, edge).applyMatrix4(local).multiplyScalar(mm);
        edge.z = Math.hypot(Math.abs(edge.x) - 0.203 * mm, gap(edge.z));
      }
    };
    material.customProgramCacheKey = () => "cue-shadow-" + count;
    material.onBeforeCompile = shader => {
      shader.uniforms.uCard = { value: sheet };
      shader.uniforms.uScale = { value: mm };
      shader.uniforms.uPads = { value: pads };
      shader.uniforms.uKnuckles = { value: knuckles };
      shader.uniforms.uTips = { value: tips };
      if (back) shader.uniforms.uThenar = { value: thenar };
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          "#include <common>\nuniform mat4 uCard; uniform float uScale; varying vec2 vPage;"
        )
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\nvPage = (uCard * vec4(position,1.)).xy * uScale;"
        );
      if (!back) {
        // 油性マーカーの表面は乾いた紙よりも斜光を集める。
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
          float ink = 1. - smoothstep(.012, .26, diffuseColor.g);
          roughnessFactor = mix(roughnessFactor,.769 + .19*diffuseColor.g,ink);`
        );
      }
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          const int digits = ${count};
          const float width2 = ${back ? "110." : "39."};
          uniform float uScale;
          uniform vec3 uPads[digits], uKnuckles[digits], uTips[digits];
          ${back ? "uniform vec3 uThenar[digits];" : ""}
          varying vec2 vPage;
          float castFinger(vec3 a, vec3 b) {
            vec2 axis = b.xy - a.xy;
            float t = clamp(dot(vPage - a.xy, axis) / max(.01, dot(axis,axis)),0.,1.);
            vec3 p = mix(a,b,t);
            vec2 d = vPage - p.xy + vec2(.35,${back ? "2.4" : "1.2"} + .16*p.z);
            float r2 = dot(d,d);
            float gap = p.z*p.z;
            float contact = exp2(-r2/(width2 + .43*gap) - .19*p.z);
            float diffuse = exp2(-r2/(width2*3.2) - .08*p.z);
            // 紙を押さえた指の腹から縁までだけ半影を狭くする。
            float core = exp2(-max(0.,r2-width2*.58)/(width2*.64+.28*gap) - .35*p.z);
            return .47*contact + .20*diffuse + .33*core;
          }`
        )
        .replace(
          "#include <opaque_fragment>",
          `
          if (abs(vPage.x) > .2 * uScale - 96.) {
            float shadow = 0.;
            for (int i = 0; i < digits; ++i) {
              vec3 pad = uPads[i];
              shadow = max(shadow, max(castFinger(pad, uKnuckles[i]), castFinger(pad, uTips[i])));
              ${back ? "shadow = max(shadow, .88*castFinger(uKnuckles[i], uThenar[i]));" : ""}
            }
            outgoingLight *= 1. - vec3(.77,.82,.84) * shadow;
          }
          #include <opaque_fragment>`
        );
    };
  }
  surface(page, false);
  const cover = card.getObjectByName("CueCover") as Mesh;
  // 素材は他の小物や出演者と共有される場合がある。手の位置だけは1冊ずつ異なる。
  const material = (cover.material as Material).clone();
  cover.material = material;
  surface(material, true);
  return material;
}
