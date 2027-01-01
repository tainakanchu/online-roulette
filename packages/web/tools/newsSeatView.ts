import { Box3, BufferGeometry, MathUtils, Matrix4, Mesh, SkinnedMesh, Vector3, type Object3D } from "three";

const { smoothstep } = MathUtils;

// 本番の椅子とプレビューはジオメトリを共有している。クッションと
// 背もたれが連結された革の部品だけを試着用に複製する。
export function previewSeat(chair: Object3D, coat?: Object3D) {
  const cover = chair.children.find((child): child is Mesh => {
    const mesh = child instanceof Mesh;
    if (!mesh) return false;
    const { min, max } = new Box3().setFromBufferAttribute(child.geometry.attributes.position);
    return min.y > 0.39 && min.y < 0.41 && max.z > 0.235;
  });
  if (!cover) return () => undefined;
  const geometry = cover.geometry.clone();
  cover.geometry = geometry;
  const material = cover.material;
  const shaded = coat instanceof SkinnedMesh ? shadeHem(cover, coat) : undefined;
  const { position, normal } = geometry.attributes;
  const active = new Set<number>();
  const patch: { i: number; y: number; trousers: number; skirt: number }[] = [];
  for (let i = 0; i < position.count; i++) {
    const x = Math.abs(position.getX(i));
    const y = position.getY(i);
    const z = position.getZ(i);
    const fixed = y > 0.5 || z <= -0.13;
    if (fixed) continue;
    active.add(i);
    // 腰が浮いても裾は膝裏に垂れている。荷重に合わせて前端を戻すと
    // 立ち上がる途中に布を横切るので、丸みの奥行きは空席時から確保する。
    position.setZ(i, z - 0.021 * smoothstep(z, 0.095, 0.236));
    const foam = smoothstep(z, -0.135, -0.042) * MathUtils.clamp((y - 0.413) / 0.067, 0, 1);
    // 前端まで同じ深さにすると膝裏で革が折れ、外周を固定すると
    // 横から見た座面が平らなままなので、前ほど荷重を軽く広く散らす。
    const front = smoothstep(z, -0.025, 0.107);
    const width = 0.184 + 0.072 * front;
    // 左右で上着の裾の下がり方が異なる。腰の部分だけ荷重の中心をずらす。
    const across = Math.abs(position.getX(i) + 0.005 * (1 - front));
    const pressure = 1 - 0.39 * smoothstep(z, 0.075, 0.225);
    const rim = 0.195 * smoothstep(z, -0.02, 0.075) * (1 - smoothstep(z, 0.078, 0.24));
    const trousers = foam * MathUtils.lerp(pressure, rim, smoothstep(across, 0.057, width));
    const skirt = foam * (1 - smoothstep(x, 0.116, 0.196));
    patch.push({ i, y, trousers, skirt });
  }
  // 背・肘も同じメッシュにある。動く頂点を含む面だけで法線を更新する。
  const surface = new BufferGeometry();
  const faces: number[] = [];
  const index = geometry.index!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    const cushion = active.has(a) || active.has(b) || active.has(c);
    if (cushion) faces.push(a, b, c);
  }
  surface.setIndex(faces);
  surface.setAttribute("position", position);
  let last = -1;
  let draped = false;
  return (subject: string, stand: number) => {
    const skirt = subject === "AnchorF";
    const crew = subject === "AD";
    // スカートと脚は座面を支持面として既に変形する。ズボンと同じだけ
    // 沈めると、着座時に臀部とクッションの間が開いてしまう。
    const depth = skirt ? 0.007 : crew ? 0.032 : 0.048;
    const contact = skirt ? 0.32 : crew ? 0.156 : 0.184;
    const load = depth * (1 - smoothstep(stand, 0, contact));
    const jacket = subject === "AnchorM" && load > 0;
    cover.material = jacket && shaded ? shaded : material;
    const unchanged = last === load && skirt === draped;
    if (unchanged) return;
    last = load;
    draped = skirt;
    for (const p of patch) position.setY(p.i, p.y - load * (skirt ? p.skirt : p.trousers));
    position.needsUpdate = true;
    surface.computeVertexNormals();
    const n = surface.attributes.normal;
    for (const { i } of patch) normal.setXYZ(i, n.getX(i), n.getY(i), n.getZ(i));
    normal.needsUpdate = true;
  };
}

// 斜光の投影影だけでは後ろ裾の真下に明るい革が残る。変形した
// 裾に沿う線分から座面までの距離で、布が遮る光を補う。
function shadeHem(cover: Mesh, coat: SkinnedMesh) {
  const source = cover.material;
  const rest = coat.geometry.getAttribute("restPosition");
  const supported = rest && !Array.isArray(source);
  if (!supported) return;
  const segments = 14;
  const edge = Array.from({ length: segments + 1 }, () => new Vector3());
  const ids = edge.map(() => -1);
  const best = edge.map(() => Infinity);
  for (let i = 0; i < rest.count; i++) {
    const y = rest.getY(i);
    const z = rest.getZ(i);
    const rear = y < 0.5 && z <= 0;
    if (!rear) continue;
    const along = (Math.atan2(rest.getX(i), -z) / Math.PI + 0.5) * segments;
    const bin = Math.round(along);
    const score = y + 0.03 * Math.abs(along - bin);
    const closer = score < best[bin];
    if (!closer) continue;
    ids[bin] = i;
    best[bin] = score;
  }
  const complete = ids.every(i => i >= 0);
  if (!complete) return;
  const local = new Matrix4();
  const leather = source.clone();
  leather.customProgramCacheKey = () => source.customProgramCacheKey() + ":seat-hem";
  leather.onBeforeCompile = (shader, renderer) => {
    source.onBeforeCompile(shader, renderer);
    shader.uniforms.uHem = { value: edge };
    shader.vertexShader =
      "varying vec3 vSeat;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nvSeat=position;");
    shader.fragmentShader =
      `varying vec3 vSeat; uniform vec3 uHem[${edge.length}];\n` +
      shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        if (vSeat.y < .5 && vSeat.y > .42 && uHem[0].y < .57) {
          float d2 = 1.;
          for (int i=0; i<${segments}; ++i) {
            vec3 p = vSeat - uHem[i];
            vec3 e = uHem[i+1] - uHem[i];
            vec3 d = p - e * clamp(dot(p,e) / max(1.e-7,dot(e,e)),0.,1.);
            d2 = min(d2,dot(d,d));
          }
          // 広い影を濃くすると革の凹凸が潰れる。折り返しの直下だけを締める。
          float tight = exp2(-d2/.000052);
          outgoingLight *= 1. - tight * (.43 + .22 * tight) - .17 * exp2(-d2/.00036);
        }
        #include <opaque_fragment>
      `
      );
  };
  leather.onBeforeRender = () => {
    const hidden = !coat.visible || !coat.parent?.visible;
    if (hidden) {
      edge[0].y = 1;
      return;
    }
    local.copy(cover.matrixWorld).invert().multiply(coat.matrixWorld);
    for (let i = 0; i < edge.length; ++i) coat.getVertexPosition(ids[i], edge[i]).applyMatrix4(local);
  };
  return leather;
}
