import * as THREE from "three";
import type { Person } from "./newsHead";

const rings = 5;
const sections = 2;

/**
 * GNM のまぶたの自由縁を補間する。静止時の位置や写真の黒い線を固定すると、
 * 閉眼時にまつ毛だけが眼球の前に残る。全表情で根元をまぶたと同量だけ動かす。
 */
export function lashes(person: Person, face: THREE.BufferGeometry, rows: number[][], blink: number) {
  const female = person === "AnchorF";
  const rest = face.getAttribute("position");
  const targets = face.morphAttributes.position;
  if (!targets?.[blink]) throw new Error(`Missing eyelid morph on ${person}`);
  const position: number[] = [];
  const index: number[] = [];
  const morph = targets.map(() => [] as number[]);
  let seed = person === "AD" ? 8177 : female ? 1543 : 3011;
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const tangent: number[] = [];
  const strand: number[] = [];
  const vertex = new THREE.Vector3();
  const root = new THREE.Vector3();
  const closed = new THREE.Vector3();
  const contact = new THREE.Vector3();
  const opposite = new THREE.Vector3();
  const shut = (id: number, out: THREE.Vector3) =>
    out.fromBufferAttribute(rest, id).add(vertex.fromBufferAttribute(targets[blink], id));

  rows.forEach((row, band) => {
    const upper = band % 2 === 0;
    const side = band < 2 ? -1 : 1;
    const sign = upper ? 1 : -1;
    const count = upper ? (female ? 82 : 65) : female ? 32 : 22;
    const width = (upper ? (female ? 0.135 : 0.096) : 0.07) * 0.001;
    const length = upper ? (female ? 0.0067 : 0.00485) : female ? 0.00294 : 0.00224;
    const inner = side * rest.getX(row[0]);
    const span = side * rest.getX(row.at(-1)!) - inner;
    let j = 1;
    let first = 0;
    let cluster = 0;
    let slant = 0;
    for (let n = 0; n < count; n++) {
      // 等間隔の根を扇状に開くと櫛に見える。隣り合う数本の間隔と傾きを揃え、
      // 束の中心へ少しずつ向ける。毛根の順序は逆転させない。
      const newCluster = n === first + cluster;
      if (newCluster) {
        first = n;
        cluster = Math.min(count - n, 1 + Math.floor(random() * (upper ? 4 : 3)));
        slant = 0.21 * (random() - 0.5);
      }
      const offset = n - first - (cluster - 1) * 0.5;
      const u = (n + 0.5 - 0.31 * offset + 0.49 * (random() - 0.5)) / count;
      const x = inner + span * (0.122 + 0.842 * u);
      while (j < row.length - 1 && side * rest.getX(row[j]) < x) j++;
      const a = row[j - 1],
        b = row[j];
      const weight = (side * x - rest.getX(a)) / (rest.getX(b) - rest.getX(a));
      root.fromBufferAttribute(rest, a).lerp(vertex.fromBufferAttribute(rest, b), weight);
      const deltas = targets.map(target =>
        new THREE.Vector3().fromBufferAttribute(target, a).lerp(vertex.fromBufferAttribute(target, b), weight)
      );
      if (upper) {
        // GNM の完全閉眼時には上縁が下縁の奥に約1〜2 mm入る。
        // 毛根だけは接触面から出す。まぶたを引き戻すと薄目になる。
        const lower = rows[band + 1];
        closed.addVectors(root, deltas[blink]);
        let k = 1;
        while (k < lower.length - 1 && side * shut(lower[k], opposite).x < side * closed.x) k++;
        shut(lower[k - 1], contact);
        shut(lower[k], opposite);
        const span = (opposite.x - contact.x) * side;
        const fraction = THREE.MathUtils.clamp(((closed.x - contact.x) * side) / Math.max(span, 0.00001), 0, 1);
        contact.lerp(opposite, fraction);
        deltas[blink].y += Math.max(0, contact.y - closed.y - 0.00024);
        deltas[blink].z += Math.max(0, contact.z - closed.z + 0.00027);
      }
      const full = length * (0.48 + 0.62 * Math.sin(Math.PI * (0.78 * u + 0.013))) * (0.65 + 0.46 * random());
      const fan = side * (0.81 * (u - 0.41) + slant + 0.105 * (random() - 0.5) - (upper ? 0.034 : 0.13) * offset);
      const curl = (upper ? (female ? 0.81 : 0.56) : 0.39) * (0.79 + 0.39 * random());
      const spread = 0.28 * (random() - 0.5);
      const thickness = width * ((upper ? 0.75 : 0.53) + 0.54 * random());
      const base = position.length / 3;
      for (let ring = 0; ring < rings; ring++) {
        const t = ring / (rings - 1);
        const diameter = thickness * (1 - 0.94 * t ** 1.58);
        const dy = upper ? 0.012 + spread + curl * (2 * t - 0.53) : -0.54 + spread - 0.29 * t;
        const rise = upper ? t * (0.012 + spread + curl * (t - 0.53)) : t * (-0.54 + spread - 0.145 * t);
        const center = new THREE.Vector3(
          t * fan * full,
          0.00028 * sign + rise * full,
          -0.00019 + t * full * (0.97 - 0.205 * t)
        ).add(root);
        for (let corner = 0; corner < sections; corner++) {
          position.push(center.x, center.y, center.z);
          tangent.push(fan, dy, 0.97 - 0.41 * t);
          strand.push(corner * 2 - 1, diameter, upper ? 0.34 + 0.65 * curl : 0);
          for (let shape = 0; shape < deltas.length; shape++) {
            const delta = deltas[shape];
            // 上まぶたが降りると、毛先が前を向いたままでは下まつ毛を突き抜ける。
            const close = upper && shape === blink ? full * t : 0;
            morph[shape].push(delta.x, delta.y - close * (0.34 + 0.65 * curl), delta.z - 0.13 * close);
          }
        }
        const r = base + ring * sections;
        const connected = ring < rings - 1;
        if (connected) index.push(r, r + 1, r + 3, r, r + 3, r + 2);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setIndex(index);
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(tangent, 3));
  geometry.setAttribute("strand", new THREE.Float32BufferAttribute(strand, 3));
  geometry.morphTargetsRelative = true;
  geometry.morphAttributes.position = morph.map(delta => new THREE.Float32BufferAttribute(delta, 3));
  return geometry;
}

/** 画素より細い毛の縁はそのまま三角形にすると点線になる。3Dの毛芯に垂直な断面を
 * 画面で積分し、引いたときも毛の量に比例した濃度を保つ。 */
export function lashMaterial() {
  const viewport = new THREE.Vector4();
  const material = new THREE.ShaderMaterial({
    name: "Eyelashes",
    uniforms: { heightPx: { value: 900 }, closure: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    vertexShader: /* glsl */ `
      #include <common>
      #include <morphtarget_pars_vertex>
      attribute vec3 strand;
      uniform float heightPx, closure;
      varying vec2 coverage;
      varying float sheen;
      void main(){
        #include <begin_vertex>
        #include <morphtarget_vertex>
        vec3 axis=normal-vec3(0.,strand.z,.13*step(.01,strand.z))*closure;
        vec4 eye=modelViewMatrix*vec4(transformed,1.);
        vec3 along=normalize(normalMatrix*axis);
        vec3 view=normalize(-eye.xyz);
        vec3 across=cross(view,along);
        float projected=4.4*(-eye.z)/(heightPx*projectionMatrix[1][1]);
        float width=max(projected,1.42*strand.y);
        float gain=smoothstep(.015,.14,length(across));
        eye.xyz+=.5*strand.x*width*across/max(length(across),.0001);
        gl_Position=projectionMatrix*eye;
        coverage=vec2(strand.x,min(1.,1.74*strand.y/width)*gain);
        float lobe=dot(along,normalize(view+vec3(-.36,.72,.68)));
        sheen=exp(-lobe*lobe*53.);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 coverage;
      varying float sheen;
      void main(){
        float strength=coverage.y*(1.-smoothstep(.011,1.,abs(coverage.x)));
        gl_FragColor=vec4(vec3(.026,.014,.011)+vec3(.026,.023,.021)*sheen,strength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  material.onBeforeRender = (renderer, _scene, _camera, _geometry, object) => {
    material.uniforms.heightPx.value = Math.max(1, renderer.getCurrentViewport(viewport).w);
    if (object instanceof THREE.Mesh && object.morphTargetInfluences && object.morphTargetDictionary)
      material.uniforms.closure.value = object.morphTargetInfluences[object.morphTargetDictionary.Blink];
  };
  return material;
}
