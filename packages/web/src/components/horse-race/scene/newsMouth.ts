import * as THREE from "three";
import { addDetail } from "./newsMaterials";
import type { Person } from "./newsHead";
import type { HairLights } from "./newsFibers";

const stations = 9;
const { lerp, clamp } = THREE.MathUtils;

function lipMargins(geometry: THREE.BufferGeometry) {
  const { position, uv1 } = geometry.attributes;
  const rims = [[] as number[], [] as number[]];
  for (let i = 0; i < position.count; i++) {
    const contact = Math.abs(uv1.getX(i) - 1.75) < 0.012;
    if (!contact) continue;
    rims[uv1.getY(i) > 0 ? 0 : 1].push(i);
  }
  const missing = rims.some(row => row.length < 8);
  if (missing) throw new Error("Missing GNM lip margins");
  for (const row of rims) row.sort((i, j) => position.getX(i) - position.getX(j));
  return rims;
}

// 口角では唇が折り返して上下の縁が合流する。歯列の幅が違う顔に
// 同じ量の後退を与えると、開口時に犬歯が下唇を突き抜ける。
export function fitMouth(geometry: THREE.BufferGeometry, person: Person, targets: Record<string, number>) {
  const { position } = geometry.attributes;
  const rims = lipMargins(geometry);
  const left = rims.map(row => row[0]);
  const right = rims.map(row => row.at(-1)!);
  const corners = [
    position.getX(left[0]) < position.getX(left[1]) ? left[0] : left[1],
    position.getX(right[0]) > position.getX(right[1]) ? right[0] : right[1],
  ];
  const shapes = geometry.morphAttributes.position!;
  const normals = geometry.morphAttributes.normal!;
  const scale = person === "AnchorF" ? 1 : 0.8;
  const depth = person === "AnchorF" ? 0.86 : person === "AD" ? 0.42 : 0.59;
  const smile = shapes[targets.Smile];
  const normal = normals[targets.Smile];
  // 奥行きだけが縮む部位は、表面の傾きまで元のままだと陰が線状に残る。
  for (let i = 0; i < smile.count; i++) {
    smile.setXYZ(i, smile.getX(i) * scale, smile.getY(i) * scale, smile.getZ(i) * depth);
    normal.setXYZ(i, normal.getX(i) * depth, normal.getY(i) * depth, normal.getZ(i) * scale);
  }
  // 上下に別々の母音変形を足すと、接点の微小な面が裏返る。
  // 口角近傍だけ同じ動きに寄せ、中央の発音・歯・舌には伝えない。
  const local = [
    targets.Speech,
    targets.Smile,
    targets.Reveal,
    targets.Round,
    targets.Wide,
    targets.Funnel,
    targets.Focus,
    targets.Concern,
  ];
  const from = new THREE.Vector3(),
    shift = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    const corner = corners[position.getX(i) > 0 ? 1 : 0];
    const distance = from.fromBufferAttribute(position, i).distanceTo(shift.fromBufferAttribute(position, corner));
    const atCorner = distance < 0.008;
    if (!atCorner) continue;
    const blend = 1 - THREE.MathUtils.smoothstep(distance, 0.0015, 0.008);
    for (const target of local) {
      const shape = shapes[target];
      from.fromBufferAttribute(shape, i);
      shift.fromBufferAttribute(shape, corner).sub(from).multiplyScalar(blend).clampLength(0, 0.0008).add(from);
      shape.setXYZ(i, shift.x, shift.y, shift.z);
    }
  }
}

/** GNM の口唇の接触点。皮膚の外縁で測ると歯に落ちる影が唇の厚み分ずれる。 */
export function followLips(face: THREE.Mesh, teeth: THREE.Mesh, inside: THREE.Mesh) {
  const { geometry, morphTargetInfluences: weights } = face;
  const deltas = geometry.morphAttributes.position;
  const { position } = geometry.attributes;
  const enamel = teeth.material as THREE.Material;
  const mouth = inside.material as THREE.Material;
  const opening = enamel.userData.occlusion as THREE.Vector4[] | undefined;
  if (!opening || !weights || !deltas) return;
  const rims = lipMargins(geometry);
  const cache = new Float64Array(deltas.length).fill(NaN);
  const sample = Array.from({ length: Math.max(rims[0].length, rims[1].length) }, () => new THREE.Vector3());
  const shift = new THREE.Vector3();
  mouth.userData.occlusion = opening;
  const update = () => {
    const same = cache.every((v, i) => v === weights[i]);
    if (same) return;
    cache.set(weights);
    for (let band = 0; band < rims.length; band++) {
      const row = rims[band];
      for (let k = 0; k < row.length; k++) {
        const i = row[k];
        const point = sample[k].fromBufferAttribute(position, i);
        for (let m = 0; m < cache.length; m++) {
          if (!cache[m]) continue;
          point.addScaledVector(shift.fromBufferAttribute(deltas[m], i), cache[m]);
        }
        point.multiplyScalar(1000);
      }
      let j = 1;
      for (let i = 0; i < stations; i++) {
        const x = (i - 4) * 6;
        while (j < row.length - 1 && sample[j].x < x) j++;
        const a = sample[j - 1],
          b = sample[j];
        const t = clamp((x - a.x) / Math.max(0.001, b.x - a.x), 0, 1);
        opening[i].setComponent(band * 2, lerp(a.y, b.y, t)).setComponent(band * 2 + 1, lerp(a.z, b.z, t));
      }
    }
  };
  enamel.onBeforeRender = mouth.onBeforeRender = update;
  return update;
}

export function oralLights(lamps?: HairLights) {
  return {
    uLipKey: { value: lamps?.key ?? new THREE.Vector3(-2, 3, 4) },
    uLipFill: { value: lamps?.fill ?? new THREE.Vector3(0, 0.23, 0.974) },
  };
}

// 口の内側まで一様な環境光を足すと、横顔でも口角が白く縁取られる。
// 実際のキーライトと正面の補助照明が薄膜に写る方向だけを拾う。
export const moistSurface = /* glsl */ `
  uniform vec3 uLipKey, uLipFill;
  float softBox(vec3 reflection, vec3 toward, vec3 vertical, float spread) {
    vec3 dv=reflection-toward;
    float y=dot(dv,vertical);
    return exp(-(dot(dv,dv)+2.7*y*y)/spread);
  }
  float glisten(vec3 n, vec3 eye, float rough) {
    vec3 incident=normalize(eye);
    vec3 reflection=reflect(-incident,n);
    vec3 vertical=viewMatrix[1].xyz;
    vec3 toward=normalize((viewMatrix*vec4(uLipKey,1.)).xyz+eye);
    vec3 fillDirection=mat3(viewMatrix)*uLipFill;
    float spread=.042+rough*.167;
    float key=softBox(reflection,toward,vertical,spread);
    float panel=softBox(reflection,fillDirection,vertical,.38*spread);
    return (.77*key+.46*panel)*smoothstep(.28,.79,dot(n,incident));
  }
`;

const aperture = /* glsl */ `
  // 口を構成するメッシュは共通の頭部座標。開口から奥へ入るほど
  // 上下の唇が覆う立体角が増える。照度は前歯一列でも均一にならない。
  float station=clamp(vOral.x/6.+4.,0.,7.999);
  int cell=int(station);
  vec4 lip=mix(uLips[cell],uLips[cell+1],fract(station));
  float opening=max(0.,lip.x-lip.z);
  float recess=max(0.,.5*(lip.y+lip.w)-vOral.z);
  float height=max(.24,opening);
  float upper=smoothstep(-.45,2.64+.23*recess,lip.x-vOral.y);
  float lower=smoothstep(-.46,1.74+.14*recess,vOral.y-lip.z);
  float access=.22+.78*height/(height+.41*recess);
  float reveal=access*mix(.63,1.,upper)*mix(.78,1.,lower);
`;

const enamel = /* glsl */ `
  // 歯ごとの頬舌方向、切縁、歯頸部。正面に一枚の色を置くと
  // 横から見た犬歯や下顎の切歯まで同じ明度になる。
  float crown=abs(vCrown.y);
  float base=smoothstep(.068,.63,crown);
  float edge=1.-smoothstep(.015,.19,crown+.014*sin(5.*vCrown.x));
  float far=1.-smoothstep(.04,.86,vCrown.w);
  float side=smoothstep(.61,.99,abs(vCrown.x));
  float lowerArch=1.-step(0.,vCrown.y);
  float vein=sin(7.*vCrown.x+detail.g*2.1+vCrown.z*53.);
  float dentin=sin(134.2*vCrown.z+1.16)*.5+.5;
  float thin=edge*(.78+.12*vein+.14*side);
  float bands=sin(112.*crown+3.*vein)*(1.-smoothstep(.006,.034,fwidth(crown)));
  vec3 ivory=vec3(.85,.773,.668)+vec3(.034,.052,.06)*dentin;
  ivory*=1.-vec3(.101,.183,.302)*base;
  ivory=mix(ivory, vec3(.636,.63,.606), thin*.70);
  // 隣の歯に接する面は切縁の両隅を除いて奥に入る。画素幅より細い隙間の暗さを抑える。
  float resolved=1.-smoothstep(.138,.45,fwidth(vCrown.x));
  float gap=smoothstep(.764,.971,abs(vCrown.x)+.021*vein+.036*edge);
  float contact=resolved*gap*(.74+.26*base);
  ivory*=1.-vec3(.077,.091,.104)*side-vec3(.058,.067,.073)*gap;
  ivory*=1.+.042*(detail.r-.5)+.012*bands+.014*vein;
  diffuseColor.rgb=ivory;
  float exposure=exp2(-.077*recess)*(.89-.80*far)*(1.-.26*lowerArch)*reveal;
  exposure*=1.+resolved*(.026+.082*(dentin-.5)-.089*side)-.124*contact;
  // 狭い開口では内側の唇から暖色が戻る。犬歯の奥まで一様に持ち上げない。
  float reflectedLip=(1.-smoothstep(4.,10.,opening))*(1.-far);
  exposure*=1.+.39*reflectedLip-.083*smoothstep(.47,.76,exposure);
  detail.a=.43*detail.a+.31*edge+.11*side;
`;

const gums = /* glsl */ `
  float tongue=smoothstep(.21,.72,vCrown.x);
  vec3 grain=texture(uDetail,vDetailPos.zxy*.32).rgb;
  float resolved=1.-smoothstep(.13,.61,max(length(dFdx(vOral)),length(dFdy(vOral))));
  float papilla=((detail.r-.5)*1.47+.96*(grain.g-.5))*tongue*resolved;
  float pits=(smoothstep(.503,.583,detail.b+.37*(grain.b-.5))-.32)*tongue*resolved;
  float ridge=1.-smoothstep(.19,2.,abs(vOral.x));
  diffuseColor.rgb=mix(vec3(.218,.052,.040),vec3(.423,.113,.129),tongue);
  diffuseColor.rgb*=1.+papilla*.52-.31*ridge*tongue+.19*pits-.45*(1.-vCrown.y)*tongue;
  detail.a+=.71*papilla+.45*pits-.19*ridge;
  float exposure=exp2(-.080*recess)*reveal*(.51+1.24*tongue);
  exposure*=mix(.63,1.,smoothstep(.0,.86,vCrown.y));
`;

export function oralMaterial(role: Person, teeth: boolean, texture: THREE.Data3DTexture, lamps?: HairLights) {
  const material = new THREE.MeshPhysicalMaterial({
    roughness: teeth ? 0.342 : 0.48,
    specularIntensity: teeth ? 0.217 : 0.255,
    envMapIntensity: 0.091,
    clearcoat: teeth ? 0.114 : 0.132,
    clearcoatRoughness: 0.264,
  });
  material.defines = { ...material.defines, USE_UV: "", USE_UV1: "", ...(teeth ? { ENAMEL: true } : {}) };
  const rows = Array.from({ length: stations }, () => new THREE.Vector4());
  material.userData.occlusion = rows;
  addDetail(material, {
    texture,
    space: "object",
    period: teeth ? 0.005 : 0.006,
    uniforms: oralLights(lamps),
    declarations: moistSurface + "varying vec3 vOral; varying vec4 vCrown; uniform vec4 uLips[9];",
    color: aperture + (teeth ? enamel : gums),
    roughness: teeth
      ? "roughnessFactor=clamp(.295+.08*base+.033*vein+.06*gap,.25,.48);"
      : "roughnessFactor=clamp(roughnessFactor-.073*tongue+.28*pits+.49*papilla,.24,.68);",
    bump: teeth ? 0.000014 : 0.000058,
    lighting: /* glsl */ `
    vec3 saliva=max(vec3(0.),outgoingLight-totalDiffuse);
    vec3 indirect=diffuseColor.rgb*vec3(.157,.095,.078);
    #ifdef ENAMEL
      float glint=glisten(normal,vViewPosition,roughnessFactor);
      // 切縁は薄いガラス質の層。上からの光に加え、デスクに当たった
      // 拡散光が戻る下半球の細い映り込みは面の曲率に沿って移動する。
      vec3 vertical=viewMatrix[1].xyz;
      vec3 forward=mat3(viewMatrix)*uLipFill;
      vec3 returned=normalize(forward-.51*vertical);
      vec3 beam=reflect(-normalize(vViewPosition),normal);
      float bounce=softBox(beam,returned,vertical,.089);
      float narrow=softBox(beam,returned,vertical,.009);
      float flash=1.24*glint+.18*bounce+.28*narrow;
      float cervical=1.-.263*base-.19*far;
      vec3 scatter=(.185+.044*thin+.293*reflectedLip)*ivory*vec3(1.,.952,.913);
      vec3 lit=(.51*totalDiffuse+scatter)*cervical+saliva/(1.+2.7*saliva);
      vec3 transmitted=mix(lit,vec3(.108,.139,.163)+.25*totalDiffuse,thin*.84);
      float relief=(1.-.55*base)*(1.-.56*side);
      flash*=1.+resolved*(.23-.49*side);
      outgoingLight=exposure*(transmitted+flash*relief)+.35*indirect*exp2(-.18*recess);
      // 口を開いた斜め顔で見える下の歯の奥には、唇と頬の内側から赤い散乱光が回る。
      // 歯の表側と同じ白い反射を残すと、陰に隠れた噛み合わせ面が灰色にちらつく。
      float occluded=lowerArch*(1.-smoothstep(.26,.54,exposure))*(.87+.13*far);
      vec3 reflected=vec3(.049,.024,.017)*(.48+.52*reveal)*(.92+.17*edge-.11*side);
      outgoingLight=mix(outgoingLight,reflected+outgoingLight*vec3(.58,.52,.48),occluded);
    #else
      float dew=glisten(normal,vViewPosition,.17)*tongue;
      // 唇の隙間が広いほど、頬の内側の赤い拡散光が舌背にも届く。
      float openMouth=smoothstep(.82,8.2,opening);
      vec3 fill=indirect*(1.68+tongue*(1.49*openMouth-.03));
      float droplets=dew*clamp(1.+3.64*papilla-1.14*pits,.16,1.8);
      outgoingLight=exposure*(.59*totalDiffuse+.67*saliva/(1.+8.*saliva)+fill+.225*droplets)+.195*indirect;
    #endif`,
  });
  const prepare = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prepare.call(material, shader, renderer);
    shader.uniforms.uLips = { value: material.userData.occlusion };
    shader.vertexShader =
      "varying vec3 vOral; varying vec4 vCrown;\n" +
      shader.vertexShader.replace(
        "#include <morphtarget_vertex>",
        `#include <morphtarget_vertex>
    vOral=transformed*1000.;
    vCrown=vec4(uv1,uv);`
      );
  };
  material.name = role + (teeth ? "_Enamel" : "_Oral");
  return material;
}

// UV1 の第1成分が1を超える部分は、赤唇の外縁から口腔へ向かう距離。
// 元画像の下唇に写った反射をそのまま表示すると、顔を振っても動かない。
export const lipSurface = /* glsl */ `
  float roll=saturate(vAnatomy.x-1.);
  float upperLip=smoothstep(-.035,.035,vAnatomy.y);
  float labialSide=smoothstep(12.,25.,abs(p.x));
  float lipEdge=lip*front*(1.-inside);
  float joined=1.-smoothstep(.04,.47,vJaw);
  float seal=smoothstep(.32,.8,roll)*mix(joined,1.,.77*labialSide);
  float wet=smoothstep(.08,.47,roll)*(1.-smoothstep(.63,.85,roll))*(1.-.71*labialSide);
  // 薄い皮膚の溝は途中で消え、唇の中央から口角へ扇形に開く。
  // 変形後の座標で刻むと、口を動かすたびに溝が泳いでしまう。
  float pos=p.x*(.72+.0066*(p.y+63.))+.142*sin(1.31*p.x+.24*p.y);
  float ridge=pos+4.04*detail.r+.73*detail.b+1.53*skinGrain.r+.22*sin(.38*p.x+.64*p.y);
  float crinkle=sin(2.78*ridge+.24*p.y+skinGrain.g*1.8);
  float groove=cos(6.283*ridge+1.37*crinkle+4.72*skinGrain.g);
  float broken=smoothstep(-.92,.19,sin(2.06*pos+19.*detail.b+.4*p.y));
  float patches = 1.-smoothstep(.24,.72,fwidth(pos));
  float creaseMask = smoothstep(.97,1.31,vAnatomy.x);
  float veil = lipEdge*(1.-.78*labialSide)*patches*creaseMask;
  float mainFold=smoothstep(.42,.99,groove);
  float fineFold=cos(11.36*pos+2.2*crinkle+11.72*skinGrain.r);
  float lipLine=veil*((.265-mainFold)*(.65*broken+.22)+.21*fineFold+1.12*(skinGrain.g-.5));
  // すぼめた唇の中央では縦じわの間隔が狭くなる。
  float rounding = max(0.,-vLipStretch);
  lipLine *= 1.+.78*rounding;
  vec3 blood=vec3(.614,.172,.159);
  vec3 filmColor=mix(blood,vec3(.437,.156,.122),upperLip);
  float lightStain=smoothstep(.32,.71,diffuseColor.g)*(1.-upperLip);
  float cupidBow = exp(-.15*p.x*p.x)*upperLip;
  float edgeLip = vAnatomy.x-.043*cupidBow-.013*labialSide+.098*(detail.r-.5);
  float red = smoothstep(.817,1.247,edgeLip);
  float makeup = sub*lipEdge*red*.722;
  // 動画のやわらかい赤みが、開口時に外側の皮膚まで伸びないようにする。
  float rimWidth=1.-smoothstep(19.,30.,abs(p.x));
  float margin=exp(-pow(abs(p.y+62.4)/11.1,2.));
  float bleeding=sub*front*margin*rimWidth*(1.-red)*(1.-inside);
  diffuseColor.rgb=mix(diffuseColor.rgb,neckPixel*vec3(.98,.87,.84),.391*bleeding);
  vec3 pigment=filmColor*(1.+.25*(detail.g-.5)+.63*flushVariation);
  diffuseColor.rgb=mix(diffuseColor.rgb,pigment,makeup);
  diffuseColor.rgb*=1.-sub*lipEdge*lightStain*vec3(.083,.237,.181);
  float innerLip=smoothstep(.55,.96,roll);
  diffuseColor.rgb*=1.-innerLip*vec3(.31,.47,.45);
  diffuseColor.rgb*=1.+sub*lipEdge*vec3(.126,.117,.074)*smoothstep(.21,.42,roll);
  diffuseColor.rgb*=1.+sub*front*margin*rimWidth*vec3(.119,.026,.002)*(1.-red);
  diffuseColor.rgb*=1.-seal*(1.-.58*sub)*vec3(.355,.40,.40);
  // 笑って引かれた口角では、唇の端の細い接触影だけを弱める。
  float grin=labialSide*smoothstep(.09,.75,vLipStretch)*smoothstep(.09,.59,vJaw);
  diffuseColor.rgb*=1.-lipEdge*(labialSide-.52*grin)*vec3(.16,.19,.16);
  // 口角のくぼみでは写真の陰に頬の陰が重なる。口腔・粘膜側には広げない。
  vec2 foldAt=vec2(abs(p.x)-(25.-3.*ad),p.y+(70.-7.*sub+1.5*ad));
  float atCorner=exp(-dot(foldAt,foldAt)*.022)*smoothstep(.02,.5,vLipStretch)*front;
  float surround=(1.-inside)*(1.-smoothstep(.08,.47,roll));
  vec3 reflectedSkin=max(vec3(0.),neckPixel*vec3(.97,.69,.54)-diffuseColor.rgb);
  diffuseColor.rgb+=reflectedSkin*atCorner*surround*(.187-.078*sub);
  float rimTint=smoothstep(.3,.71,roll)*(1.-inside)*(1.-sub);
  diffuseColor.rgb+=vec3(.034,.0069,.0051)*rimTint*smoothstep(.04,.19,vJaw);
  diffuseColor.rgb*=1.+vec3(.132,.144,.159)*lipLine+(.36*skinGrain.b-.18)*veil;
`;

// 口腔の内壁は頭部と連続する一枚の面。逆光を直接受けると
// 横から見たときだけ口の中が発光するため、唇の奥は組織内の散乱光に寄せる。
export const lipLighting = /* glsl */ `
  float backMouth=smoothstep(30.,55.,-p.y)*smoothstep(.005,.44,inside);
  float softRim=smoothstep(.28,.79,roll);
  vec3 gloss=max(vec3(0.),outgoingLight-totalDiffuse);
  vec3 wetLight=gloss/(1.+gloss*(4.6+softRim*18.));
  vec3 rim=totalDiffuse*(1.-.2*softRim)+wetLight*(1.-.77*softRim);
  float glossArea=wet+.38*(1.-upperLip)*creaseMask*(1.-softRim);
  float meniscus=glisten(normal,vViewPosition,roughnessFactor);
  float dew=glossArea*meniscus*(.321-.020*sub+.082*rounding)*clamp(1.+1.37*lipLine,.21,1.83);
  vec3 thinLight=normalize(mat3(viewMatrix)*uLipFill-.59*viewMatrix[1].xyz);
  float lowerPanel=softBox(reflect(-normalize(vViewPosition),normal),thinLight,viewMatrix[1].xyz,.196);
  float glaze=lowerPanel*upperLip*(1.-softRim)*creaseMask*(.095+.064*lipLine);
  rim+=vec3(.99,.914,.843)*(dew+glaze)*(1.-.73*seal);
  float contactFilm=(1.-upperLip)*(1.-.86*labialSide)*smoothstep(.06,.31,vJaw);
  contactFilm*=smoothstep(.39,.61,roll)*(1.-smoothstep(.68,.89,roll));
  rim+=vec3(.124,.068,.059)*contactFilm*(.59+lowerPanel+.43*detail.g+.53*meniscus);
  outgoingLight=mix(outgoingLight,rim,lip);
  float scatter=dot(totalDiffuse,vec3(.4,.5,.1));
  float depth=smoothstep(56.,101.,p.z);
  vec3 reflected=vec3(.038,.0065,.0048)*(.34+.54*depth+min(.38,2.7*scatter));
  reflected+=vec3(.020,.0039,.0025)*smoothstep(.08,.70,vJaw)*(.38+.62*depth);
  outgoingLight=mix(outgoingLight,reflected,backMouth);
`;
