import { fibers, type HairLights } from "./newsFibers";
import { armPattern, palmMaterial, palmPattern } from "./newsPalm";
import * as THREE from "three";
import { cornea } from "./newsEyes";
import { lipLighting, lipSurface, moistSurface, oralLights, oralMaterial } from "./newsMouth";
import { lashMaterial } from "./newsLashes";
import presenterPoints from "../../../../tools/news/presenter_points.json";
import { addDetail } from "./newsMaterials";
import { equipmentMaterial } from "./newsEquipment";
import type { Person } from "./newsHead";
import type { ModelPart } from "./models";

export interface Portrait {
  skin: THREE.Texture;
  lamps?: HairLights;
  views: THREE.Texture;
  suiting: { albedo: THREE.Texture; normal: THREE.Texture; roughness: THREE.Texture; jacquard: THREE.Texture };
}

interface Detail {
  skin: THREE.Data3DTexture;
  hair: THREE.Data3DTexture;
  wool: THREE.Data3DTexture;
}

// 各画像での耳の中心、目の高さ、1 mm の幅（px）。視線から投影すると
// カットが変わるたびに顔がずれるので、すべて変形前の頭部座標で引く。
const registration = {
  AnchorM: { close: [436, 556, 3.76, 1], side: [272, 1072, 273, 1.46], eyeHeight: 92, skin: "#d79c7c" },
  AnchorF: {
    close: [430, 477, 3.17, 0.025],
    side: [237, 1109, 184, 0.793],
    eyeHeight: 95,
    skin: "#e5ae92",
  },
  AD: { close: [431, 496, 3.56, 0.08], side: [266, 1078, 363, 1.35], eyeHeight: 123, skin: "#c38e72" },
};

const faceViews = /* glsl */ `
  uniform sampler2D uSkinMap;
  uniform vec4 uClose;
  uniform sampler2D uViews;
  uniform vec4 uProfile;
  uniform float uEyeHeight;

  vec3 sideSample(vec3 p) {
    float col = p.x > 0.0 ? uProfile.x : uProfile.y;
    float x = col - sign(p.x) * p.z * uProfile.w;
    return texture2D(uViews, vec2(x, 756.0 - uProfile.z + p.y * uProfile.w) / vec2(1344.,756.)).rgb;
  }
`;

// 光源の数と距離減衰は標準材質と同一。表皮のすぐ下で
// 広がる赤い光、毛髪の繊維方向の二次反射だけを各光源に加える。
const directLight = (material: THREE.MeshPhysicalMaterial, contribution: string, shadow = "") => {
  const applyDetail = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => key + contribution + shadow;
  material.onBeforeCompile = (shader, renderer) => {
    applyDetail.call(material, shader, renderer);
    if (shadow) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n" + shadow)
        .replace("#include <lights_fragment_begin>", "#include <lights_fragment_begin>\n#undef getShadow");
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_physical_pars_fragment>",
      /* glsl */ `#include <lights_physical_pars_fragment>
      void newsLight(const in IncidentLight light, const in vec3 pos, const in vec3 n, const in vec3 v,
        const in vec3 coat, const in PhysicalMaterial surface, inout ReflectedLight reflected) {
        RE_Direct_Physical(light, pos, n, v, coat, surface, reflected);
        float cosine = dot(n, light.direction);
        ${contribution}
      }
      #undef RE_Direct
      #define RE_Direct newsLight`
    );
  };
  return material;
};

// 肌の寄りでは画素ごとに影の標本を回すと、指や顎の半影に網目が浮く。
// 光源側の円盤を 3×3 に区切り、各領域の重心で比較して面積比で合成する。
const skinShadow = /* glsl */ `
  #if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF) && !defined(USE_REVERSED_DEPTH_BUFFER)
    float skinPair(sampler2DShadow map, vec3 p, vec2 delta) {
      return textureLod(map, vec3(p.xy + delta, p.z), 0.) + textureLod(map, vec3(p.xy - delta, p.z), 0.);
    }
    float skinShadow(sampler2DShadow map, vec2 size, float strength, float bias, float radius, vec4 coord) {
      vec3 p = coord.xyz / coord.w;
      p.z += bias;
      if (any(lessThan(p.xy, vec2(0.))) || any(greaterThan(p, vec3(1.)))) return 1.;
      vec2 axis = .657 * radius / size;
      vec2 diag = .567 * radius / size;
      float center = textureLod(map, p, 0.);
      float crossTaps = skinPair(map, p, vec2(axis.x, 0.)) + skinPair(map, p, vec2(0., axis.y));
      float corners = skinPair(map, p, diag) + skinPair(map, p, vec2(diag.x, -diag.y));
      return mix(1., .142 * center + .1374 * crossTaps + .0771 * corners, strength);
    }
    #define getShadow skinShadow
  #endif
`;

const skinLight = /* glsl */ `
  float wrap = saturate((cosine + 0.48) / 1.48) - saturate(cosine);
  #ifdef NEWS_CREW_SKIN
    // 顔と同じ強さで散乱させると、骨の裏の陰影まで明るくなり肘の張りが消える。
    wrap *= 1.-.26*exposedForearm();
  #endif
  float forward = pow(saturate(dot(-light.direction, v)), 6.0);
  reflected.directDiffuse += light.color * surface.diffuseColor * RECIPROCAL_PI *
    (vec3(0.83, 0.42, 0.26) * wrap + vec3(0.24, 0.045, 0.02) * forward * saturate(-cosine));
`;

const faceLight =
  skinLight +
  /* glsl */ `
  // 薄い耳輪は逆光を赤く透かす。外耳道の奥には透過光を入れない。
  float cartilage = saturate(-vAnatomy.x)*(1.-saturate(vAnatomy.y));
  float transmit = cartilage*smoothstep(.04,.86,-cosine);
  reflected.directDiffuse += light.color*surface.diffuseColor*RECIPROCAL_PI *
    vec3(.157,.044,.028)*transmit;
`;

const hairLight = /* glsl */ `
  vec3 h = normalize(light.direction + v);
  float along = dot(surface.anisotropyB, h) + 0.13;
  float lobe = exp(-along * along * 38.) * saturate(cosine);
  reflected.directSpecular += light.color * vec3(0.007,0.005,0.004) * lobe;
`;

// video_landmarks.py の左右別の計測点を内側から並べる。
// モーフ後の頂点座標を使うと、まばたきで眉の生え際まで下がってしまう。
const filmFeatures = [
  [39, 42],
  [38, 43],
  [37, 44],
  [36, 45],
  [40, 47],
  [41, 46],
  [21, 22],
  [20, 23],
  [19, 24],
  [18, 25],
  [17, 26],
  [31, 35],
  [48, 54],
  [8, 8],
].map(([left, right]) => {
  const [cx, cy, scale] = registration.AnchorF.close;
  const [lx, ly] = presenterPoints[left];
  const [rx, ry] = presenterPoints[right];
  return new THREE.Vector4((cx - lx) / scale, (cy - ly) / scale, (rx - cx) / scale, (cy - ry) / scale);
});

const faceDetail = /* glsl */ `
  varying vec2 vAnatomy, vLid;
  varying float vJaw, vLipStretch;
  uniform vec4 uFilmFeatures[${filmFeatures.length}];
  vec2 filmPoint(int index, float side) {
    vec4 point = uFilmFeatures[index];
    return mix(point.xy,point.zw,side);
  }
  float arcRise(float x,vec2 from,vec2 to) {
    return (to.y-from.y)*smoothstep(from.x,to.x,x);
  }

  // 毛束を一列に並べると眉頭から眉尻まで縞がつながる。
  // 一本ごとに根元と毛先の位置を変え、両端で細くする。
  float browStrand(vec2 uv) {
    uv.x += 0.618*floor(uv.y);
    vec2 cell = floor(uv);
    vec2 unit = fract(uv)-.5;
    vec2 seed = fract(sin(vec2(dot(cell,vec2(13.7,63.1)),dot(cell,vec2(31.1,26.7))))*719.3)-.5;
    float y = unit.y-.46*seed.x-.48*unit.x*seed.y+.29*(unit.x*unit.x-.1);
    float tip = 1.-smoothstep(.12,.50,abs(unit.x));
    return (1.-smoothstep(.01,.153,abs(y)))*tip*(1.+.67*seed.x);
  }
`;

const faceColor = /* glsl */ `
  vec3 p = vDetailPos * 18.0 - vec3(0., uEyeHeight, 0.);
  vec3 profileColor = sideSample(p);
  float sub = 1.-step(.05,uClose.w);
  float ad = step(110.,uEyeHeight);
  // 開眼時の上まつ毛をそのまま伸ばすと、閉眼時に黒目が瞼に残る。
  // 下がった皮膚に限り、同じ目の二重の線と眉の間から色を採る。
  vec2 film = (vUv*vec2(864.,1152.)-vec2(uClose.x,1152.-uClose.y))/uClose.z;
  float side = step(0.,film.x);
  float x = abs(film.x);
  vec2 inner = filmPoint(0,side), outer = filmPoint(3,side);
  vec2 a = filmPoint(1,side), b = filmPoint(2,side);
  vec2 c = filmPoint(4,side), d = filmPoint(5,side);
  float upper = inner.y+arcRise(x,inner,a)+arcRise(x,a,b)+arcRise(x,b,outer);
  float lower = inner.y+arcRise(x,inner,c)+arcRise(x,c,d)+arcRise(x,d,outer);
  float lidY = p.y-vLid.x;
  float dxLid = 2.*(x-inner.x)/(outer.x-inner.x)-1.;
  float canthus = mix(abs(abs(p.x)-31.),abs(dxLid)*.5*(outer.x-inner.x),sub);
  float eyelid = smoothstep(.15,1.8,vLid.x)*smoothstep(.02,.38,vLid.y)
    * (1.-smoothstep(10.,16.,canthus))*(1.-smoothstep(7.,12.,abs(p.y)))*smoothstep(74.,89.,p.z);
  float lidRow = uClose.y-uClose.z*mix(8.8,10.21,sub)-.45*clamp(lidY,-5.,2.);
  vec2 lidUV = vec2(vUv.x,1.-lidRow/1152.);
  vec3 lidSkin = texture2D(uSkinMap,lidUV).rgb;
  // AD の眉と上まぶたの間隔は狭い。開眼画像の眉と前髪を閉じたまぶたへ引き伸ばさない。
  lidSkin = mix(lidSkin,texture2D(uSkinMap, vec2(.48,.69)+.00084*vec2(p.x,lidY)).rgb*vec3(.708,.63,.62),ad);
  float mainAnchor = step(.9,uClose.w);
  // 眉毛の細部を描き直すと元の眉と二重になる。映像の眉自身を
  // 実測した稜線に沿って少し下げ、幅を狭める。瞼まで動かさない。
  vec2 start = filmPoint(6,side), mid = filmPoint(8,side), end = filmPoint(10,side);
  vec2 rise = filmPoint(7,side), fall = filmPoint(9,side);
  float browY = start.y+arcRise(x,start,rise)+arcRise(x,rise,mid)+arcRise(x,mid,fall)+arcRise(x,fall,end);
  float browLine = mix(browY,mix(start.y,mid.y,.5),.28)-.17+1.04*side;
  float browSpan = smoothstep(start.x-3.,start.x+3.,x)*(1.-smoothstep(end.x-3.,end.x+2.,x));
  float browWarp = sub*browSpan*(1.-smoothstep(4.,10.,abs(film.y-browLine)))*smoothstep(7.,13.,film.y);
  vec2 faceUV = vUv+vec2(0.,browWarp*(browY-browLine+.12*(film.y-browLine))*uClose.z/1152.);
  vec3 photo = texture2D(uSkinMap,faceUV).rgb;
  // 目尻では上瞼の移動量が小さくても、開眼時の黒い縁が残る。
  // 元映像で開口部だった範囲に限って、閉眼に合わせて地肌に戻す。
  float opening = smoothstep(lower-1.,lower+1.,film.y)*(1.-smoothstep(upper+.3,upper+3.,film.y));
  float sealed = smoothstep(.36,.83,vLid.y)*smoothstep(.04,.73,vLid.x)
    *(1.-smoothstep(.81,1.09,abs(dxLid)))*smoothstep(74.,89.,p.z);
  // vLid.x は顎が開くと頬でも正になる。下瞼より下にまぶた用の肌を
  // 重ねると、発話と瞬きが重なった瞬間だけ頬に縦の筋が入る。
  float transition = smoothstep(-17.,-10.,p.y)*smoothstep(.046,.25,vLid.y)*smoothstep(.015,.71,vLid.x)
    *(1.-smoothstep(.73,1.13,abs(dxLid)))*smoothstep(74.,89.,p.z);
  float stretch = sub*max(eyelid,max(opening*sealed,transition*(1.-smoothstep(upper+2.,upper+5.,film.y))))+eyelid*mainAnchor*(1.-smoothstep(.05,.36,photo.r))
    +ad*eyelid*mix(.56,.91,1.-smoothstep(.19,.43,photo.r));
  // 半眼で移動量がほぼゼロの頂点にも元の上まつ毛は写っている。
  // 輪郭の外は残し、映像の目頭と目尻の間で二重の高さまでを戻す。
  float seam = smoothstep(-3.,-.05,p.y)*(1.-smoothstep(9.7,13.8,p.y))*(1.-smoothstep(8.9,12.,film.y));
  float cleanArc = smoothstep(72.,87.,p.z)*(1.-smoothstep(.82,1.145,abs(dxLid)))
    *seam*smoothstep(.023,.29,vLid.y);
  stretch = max(stretch,sub*cleanArc);
  photo = mix(photo,lidSkin,stretch);
  vec3 low = mix(texture2D(uSkinMap,faceUV,1.8).rgb,lidSkin,stretch);
  // UV の下瞼と閉眼モーフの縁は一致しない。閉じるほど実際の上瞼の
  // 下端（左右別の実測値）へ移し、眼球と上瞼の境目に線を一本だけ残す。
  float t = (abs(p.x)-31.)/12.;
  float closedY = mix(-4.448+t*(-1.149+1.127*t),-3.869+t*(-.652+.697*t),step(0.,p.x));
  float lashHeight = mix(film.y-upper,p.y-closedY,vLid.y)-vLid.x;
  float lashSpan = (1.-smoothstep(.83,1.08,abs(dxLid)))*smoothstep(74.,89.,p.z);
  float lash = exp(-pow(abs(lashHeight-.25)/.77,2.))*sub*lashSpan;
  float lashInk = lash*mix(.22,.89,smoothstep(.03,.49,vLid.y))*mix(1.,smoothstep(.08,1.,vLid.x),vLid.y);
  photo *= 1.-lashInk;
  low *= 1.-lashInk;
  float lip = saturate(vAnatomy.x);
  float earTissue = saturate(-vAnatomy.x*4.);
  float inside = max(0.,vAnatomy.y-.04*lip)*(1.-earTissue);
  float earCanal = earTissue*saturate(vAnatomy.y);
  float cavity = saturate(-vAnatomy.y-.04*lip);
  float front = smoothstep(28., 78., p.z) * smoothstep(-121., -94., p.y)
    * (1. - smoothstep(58., 84., p.y)) * (1. - smoothstep(51., 73., abs(p.x)));
  // 正面写真の顎の輪郭やその下の影を首の側面まで投影しない。
  // 顎の先・唇は正面、下顎の裏は同じ頬から採った肌でつなぐ。
  float underside = smoothstep(46.,79.,-p.y) * (1.-smoothstep(64.,94.,p.z));
  front *= 1.-underside;
  float profile = smoothstep(38., 64., abs(p.x)) * smoothstep(-38., 4., p.z)
    * (1. - smoothstep(3., 35., p.y)) * smoothstep(-104.,-59.,p.y);
  profile *= smoothstep(0.06,0.20,profileColor.r) * smoothstep(0.025,0.12,profileColor.r-profileColor.b);
  // 杉浦の正面写真は向かって右の前髪が眉尻まで掛かる。色判定だけでは
  // 肌の透けた毛束が残るので、眉と生え際を写真の座標で分ける。
  float browTop = 22.-.37*max(0.,x-35.);
  float aboveBrow = smoothstep(browTop-3.,browTop+2.,film.y);
  float hairLimit = mix(54.-.19*film.y,38.-.46*film.y,side);
  float forelock = aboveBrow*smoothstep(hairLimit-13.,hairLimit,x);
  float scalp = max(smoothstep(48.,64.,film.y),forelock);
  float sidelock = smoothstep(51.,62.,x)*smoothstep(-20.,7.,film.y);
  // ADの生え際は前髪より上にある。左右で違う写真の境界を避け、
  // 眉尻は残したまま浮いた毛先の下を額の肌でつなぐ。
  float limitX = mix(57.,45.,side) - .72*max(0.,film.y-15.);
  float crewEdge = smoothstep(limitX-11.,limitX,x)*smoothstep(20.-.61*max(0.,x-32.),25.-.61*max(0.,x-32.),film.y);
  float crewTemple = smoothstep(47.,54.,x)*smoothstep(-23.,8.,film.y);
  float crewScalp = max(crewEdge,max(crewTemple,smoothstep(47.,63.,film.y)));
  float forehead = mainAnchor*max(scalp,sidelock)+ad*crewScalp;
  front *= 1.-forehead;
  profile *= 1.-(mainAnchor+ad)*smoothstep(-46.,-22.,p.y);
  // 生え際に残すのは短い産毛まで。長い毛束は物理演算で別々に動く。
  float hairline = max(smoothstep(31.,59.,p.y),smoothstep(39.,62.,abs(p.x))*smoothstep(0.,23.,p.y));
  float fringe = hairline * (1.-smoothstep(.024,.115,photo.r-photo.b));
  float temple = smoothstep(43.,69.,abs(p.x)) * smoothstep(-4.,25.,p.y);
  float ear = saturate(-vAnatomy.x);
  profile *= (1.-ear)*(1.-smoothstep(28.,49.,-p.y))*(1.-smoothstep(65.,73.,abs(p.x)));
  if (uClose.w<.05) profile *= .29;
  front *= 1.-ear;
  vec3 base = mix(diffuseColor.rgb, profileColor, .88*profile);
  vec3 albedo = mix(base, max(vec3(.002),photo + (photo-low)*(.32-.22*sub)),front*(1.-fringe*.69));
  // 映像に残った鼻孔の黒を二重に投影しない。鼻腔の遮蔽は内壁だけに残す。
  vec2 ala = filmPoint(11,side);
  vec2 nasal = mix(vec2(abs(p.x)-14.,p.y+44.),vec2(x-ala.x,film.y-ala.y),sub);
  float nose = smoothstep(91.,106.,p.z)*(1.-smoothstep(0.,7.,nasal.x))
    *(1.-smoothstep(4.,12.,abs(nasal.y)));
  // 鼻孔の内壁と小鼻の外側を分ける。鼻先を基準にしたマスクだけでは、
  // 小鼻の付け根に元の陰と形状から求めた遮蔽が重なり、黒い縁になる。
  vec3 wingDistance = vec3(abs(p.x+1.5)-13.8,p.y+35.,p.z-102.)/vec3(7.4,8.,9.);
  float alaSkin = sub*exp(-dot(wingDistance,wingDistance))*(1.-smoothstep(.56,.93,cavity));
  float ink = (1.-smoothstep(.14,.48,photo.r))*nose;
  vec3 neckPixel = texture2D(uSkinMap,mix(vec2(.656,.468),vec2(.621,.546),1.-step(.05,uClose.w))).rgb;
  vec3 rimSkin = mix(diffuseColor.rgb*vec3(.66,.5,.46),neckPixel*.77,sub);
  albedo = mix(albedo,rimSkin,ink);
  float neck = smoothstep(58.,99.,-p.y) * (1.-smoothstep(47.,89.,p.z));
  albedo = mix(albedo,neckPixel,neck*.51);
  albedo = mix(albedo,mix(diffuseColor.rgb,neckPixel,.45),underside*.68);
  float jawline = -p.y - (72.+.34*p.z-.14*abs(p.x));
  float jawShade = exp(-pow((abs(jawline-9.)/16.),2.)) * smoothstep(-14.,28.,p.z);
  albedo *= 1.-(.155-.095*sub)*jawShade*underside;
  albedo = mix(albedo,diffuseColor.rgb*vec3(.92,.75,.68),ear*.27);
  vec2 patchUV = mix(vec2(.645,.465),vec2(.625,.55),1.-step(.05,uClose.w))+vec2(.042,.037)*sin(.053*vec2(p.x+p.z,p.y-.32*p.z));
  // 頬の陰をこめかみに反復しない。眉上では自身の額の中央から肌理を採る。
  // UV同士を線形補間すると、間にある目や眉が横縞になる。
  float browSkin = (mainAnchor+ad)*smoothstep(-9.,21.,p.y);
  vec2 browPatch = mix(vec2(.446,.656),vec2(.49,.69),ad) + vec2(.081,.041)*sin(vec2(.067*(p.x-.54*p.z),.082*(p.y-.35*p.z)));
  patchUV = mix(patchUV,browPatch,step(.5,browSkin));
  vec3 patchColor = texture2D(uSkinMap,patchUV).rgb;
  vec3 grain = patchColor-texture2D(uSkinMap,patchUV,2.8).rgb;
  grain *= smoothstep(0.,.44,abs(browSkin-.5));
  albedo = mix(albedo,patchColor,.22*forehead*smoothstep(20.,85.,p.z)*smoothstep(.5,1.,browSkin));
  float contour = (1.-front)*(.38+.22*uClose.w);
  // 頬の写真にある深い溝を首へ繰り返すと、襟足に同じ模様が並ぶ。
  // 首の後ろは頭部座標の肌理を残し、写真由来の凹凸だけを弱める。
  float nape = (mainAnchor+ad)*smoothstep(34.,71.,-p.y)*(1.-smoothstep(9.,51.,p.z));
  contour *= 1.-.94*nape;
  albedo = max(vec3(.005),albedo+grain*contour);
  float flush = (detail.g-.5)*(1.-front);
  albedo *= 1.+flush*vec3(.14,.45,.54);
  albedo *= 1.-.12*ear*smoothstep(.15,.58,detail.a);
  // 入口のすぐ手前は耳珠が遮る。口腔と同じ一色にすると横から黒く抜ける。
  albedo *= 1.-vec3(.81,.933,.958)*earCanal;
  albedo *= 1.-vec3(.016,.041,.032)*earTissue;
  float cheek = exp(-dot((abs(p.xy)-vec2(42.,26.))/24.,(abs(p.xy)-vec2(42.,26.))/24.));
  albedo *= vec3(.92,.907,.90) + (cheek + ear) * vec3(.04,-.025,-.02);
  albedo *= 1. - .20*smoothstep(88.,143.,-p.y) - .27*smoothstep(39.,72.,p.y) - .16*temple;
  albedo *= 1.0 + vec3(0.22,0.32,0.37) * (detail.r-0.5);
  // 口角や目の下を一律に明るくすると、動画に写る固有の陰影が消える。
  float skinFront = sub*front*(1.-inside)*(1.-cavity);
  vec3 scattered = texture2D(uSkinMap,faceUV,3.15).rgb;
  // 鼻翼と口角で暗くなった部分に、同じフレームの頬からの回り込みを加える。
  // まぶたの内側や開いた口腔まで明るくすると、瞬きと発話時に縁が浮く。
  vec2 corner = vec2(x,film.y)-filmPoint(12,side);
  float lipCorner = 1.-smoothstep(1.,11.,length(corner));
  float tearDuct = 1.-smoothstep(1.,9.,length(vec2(x,film.y)-inner));
  float chin = 1.-smoothstep(7.,31.,length(vec2(x,film.y)-filmPoint(13,side)));
  float fill = .39*nose+.15*tearDuct+.16*lipCorner+.10*chin+.14*alaSkin;
  albedo += fill*skinFront*max(vec3(0.),neckPixel-albedo);
  albedo *= mix(vec3(1.),vec3(1.075,1.014,.952),sub);
  // 分け目のすぐ下は地肌にも毛根の陰が落ちる。
  float roots = smoothstep(42.,64.,p.y)*(1.-smoothstep(6.,31.,abs(p.x-11.)));
  albedo *= 1.-.29*skinFront*roots;
  // 前髪の内縁は分け目で丸く、左右で傾斜が違う。前髪の根元に近いほど
  // 半影を細く、額から浮いている毛先ほど広くして、眉まで線状の影を引かない。
  float partX = p.x-13.;
  float spread = sqrt(partX*partX+144.)-12.;
  float hairEdge = 56.-spread*mix(1.27,1.62,smoothstep(-12.,12.,partX));
  float penumbra = 12.+8.*smoothstep(3.,33.,spread);
  float rootShadow = smoothstep(-penumbra,5.,p.y-hairEdge+5.*(detail.r-.5))*smoothstep(-6.,13.,p.y);
  albedo *= 1.-skinFront*rootShadow*vec3(.34,.40,.44);
  // 顎のすぐ下では上からの光を顎が遮る。首の前面から側面へ連続的に弱める。
  float throat = neck*smoothstep(-15.,29.,p.z)*smoothstep(74.,102.,-p.y);
  albedo *= 1.-sub*throat*vec3(.099,.146,.27);
  // 正面42コマでの色差。鼻翼は明度、鼻筋とあごは主に色温度を補正する。
  // 頬まで一律に補正すると、薄いチークに赤が重なる。
  vec2 midFace = vec2(p.x, -p.y);
  float line = exp(-dot(midFace/vec2(13.,53.),midFace/vec2(13.,53.)));
  float baseNose = exp(-dot((midFace-vec2(0.,39.))/vec2(20.,7.),(midFace-vec2(0.,39.))/vec2(20.,7.)));
  float philtrum = exp(-dot((midFace-vec2(0.,48.))/vec2(12.,7.),(midFace-vec2(0.,48.))/vec2(12.,7.)));
  float chinPad = exp(-dot((midFace-vec2(0.,88.))/vec2(28.,15.),(midFace-vec2(0.,88.))/vec2(28.,15.)));
  albedo *= 1.+skinFront*(1.-lip)*(
     vec3(.05,-.068,-.124)*line - vec3(.125,.174,.144)*baseNose
    -vec3(.012,.152,.186)*philtrum+vec3(.097,-.103,-.18)*chinPad);
  // 鼻筋の左右は色と明度の差が異なる。正面の明るい筋を塗ると、
  // 顔を回した時にハイライトまで皮膚に貼り付いてしまう。
  float bridgeSkin = skinFront*smoothstep(87.,101.,p.z)*(1.-smoothstep(14.,20.,abs(p.x)));
  float bridgeX = p.x+1.35-.041*p.y;
  vec2 socketUV = vec2(bridgeX/17.,(p.y-1.)/5.7);
  vec2 shaftUV = vec2((bridgeX-1.)/12.,(p.y+12.2)/10.6);
  vec2 flankUV = vec2((bridgeX+8.9)/6.5,(p.y+13.)/11.);
  vec2 crestUV = vec2((bridgeX-2.85)/3.85,(p.y+15.)/18.2);
  vec2 endUV = vec2((bridgeX-1.85)/5.65,(p.y+28.)/5.35);
  float socket = exp(-dot(socketUV,socketUV));
  float shaft = exp(-dot(shaftUV,shaftUV));
  float flank = exp(-dot(flankUV,flankUV));
  float crest = exp(-dot(crestUV,crestUV));
  float apex = exp(-dot(endUV,endUV));
  albedo *= 1.+bridgeSkin*(
      vec3(.032,.127,.178)*socket - vec3(.108,.204,.218)*shaft
    - vec3(.169,.121,.071)*flank + vec3(.462,.111,.068)*crest
    + vec3(.137,.173,.14)*apex);
  // 下顎から首へ落ちる影は正面ほど濃く、下を向いたときに髪の裏で消える。
  float underChin = smoothstep(92.,109.,-p.y)*(1.-smoothstep(54.,78.,p.z))*smoothstep(24.,46.,p.z);
  float jawContact = exp(-pow(abs(p.y+108.+.20*abs(p.x))/16.,2.));
  albedo *= 1.-sub*underChin*jawContact*vec3(.197,.249,.296);
  // 襟の上端を頭部の座標に投影して採寸。机側の白い襟には回り込みを
  // 残し、ADの丸首は首の後ろまで密着した陰を落とす。
  float throatHeight = -p.y;
  float collarDrop = 124.+ad*17.+mainAnchor*(23.-.86*abs(p.x));
  float aboveCollar = collarDrop-throatHeight;
  float underJaw = p.y+105.+ad*7.+vJaw*(7.+3.*sub)+.25*abs(p.x);
  float recess = neck*smoothstep(-6.,34.,p.z)*exp(-pow(abs(underJaw)/18.,2.));
  float rimOcclusion = neck*(.45+.39*ad+.14*sub)*(1.-smoothstep(-3.,12.,aboveCollar));
  // 耳の下から鎖骨に向かって走る筋の両側にくぼみを残す。
  float cable = p.z-24.+.52*(142.+35.*ad+5.*mainAnchor-throatHeight)+1.6*(detail.g-.5);
  float tendon = neck*smoothstep(7.,40.,abs(p.x))*smoothstep(-4.,16.,aboveCollar);
  float neckRelief = tendon*(.165*exp(-pow(abs(cable)/9.,2.))-.22*exp(-pow(abs(cable-14.)/9.,2.)));
  vec2 larynx = vec2(p.x+1.2,throatHeight-126.+3.*vJaw)/vec2(12.,8.5);
  float swallow = neck*smoothstep(11.,36.,p.z)*(1.-.77*sub);
  neckRelief += swallow*(.136*exp(-dot(larynx,larynx))-.214*exp(-pow(abs(larynx.y-1.17),2.)-.6*larynx.x*larynx.x));
  #ifdef NEWS_CREW_FACE
    // ADの首筋は形状自体がくぼみを持つ。色でも谷を描くと顎下の影と重なる。
    albedo *= 1.+.065*jawShade*underside;
    neckRelief *= .41;
    recess *= .49;
  #endif
  albedo *= (1.+neckRelief)*(1.-vec3(.44,.53,.57)*rimOcclusion
    -vec3(.215,.265,.32)*recess*(1.-sub*.65+.36*vJaw));
  float age = .23+.77*uClose.w;
  float arc = p.y+102.+ad*16.+vJaw*2.5+.005*p.x*p.x+1.28*sin(.067*p.x+.012*p.z)+.47*detail.g;
  // 首を一周する輪にならないよう、顎下と耳の裏で溝を途切れさせる。
  float slack = smoothstep(.27,.63,detail.r+.42*(detail.b-.5));
  float foldSpan = neck*age*smoothstep(-49.,-7.,p.z);
  float secondArc = arc+8.2+.041*p.x+slack;
  float folds = foldSpan*((.28+.78*slack)*exp(-pow(abs(arc+.44*(detail.b-.49))/.76,2.))
    + (1.-.95*slack)*exp(-pow(abs(secondArc)/.68,2.)));
  float skinRoll = foldSpan*exp(-pow(abs(arc-1.46)/1.35,2.));
  albedo *= 1.-.18*folds+.043*skinRoll;
  vec3 nostril = mix(vec3(.009,.002,.002),vec3(.026,.007,.005),sub);
  albedo = mix(albedo,nostril,smoothstep(.03+.27*sub+.20*alaSkin,.91+.17*sub,cavity));
  diffuseColor.rgb = mix(albedo, vec3(0.06,0.012,0.008), inside * 0.94);
  // 毛穴、薄い色むら、唇を縦に走る溝を異なる空間周波数で重ねる。
  // 画素より小さな凹凸は平均色に戻し、引きの映像でちらつかせない。
  vec3 dermis = texture(uDetail, vDetailPos*.39+vec3(.37,.08,.82)).rgb;
  float footprint = max(length(dFdx(p)),length(dFdy(p)));
  float poreVisibility = 1.-smoothstep(.31,.85,footprint);
  // 写真の肌理が届かないこめかみと首は、頬と同じ空間の毛穴へ連続させる。
  float portrait = smoothstep(.15,.95,front);
  float skinTexture = mix(.82,.21,portrait)*mix(.86,1.,mainAnchor);
  float neckGrain = (1.-.18*sub)*neck;
  float pinna = ear*(1.-earCanal);
  float skinWeight = mix(skinTexture,1.,sub)+.34*neckGrain;
  float surfaceMask = mix(skinWeight,.98,ear)*(1.-inside)*(1.-cavity);
  // Gの深い毛穴だけでは平らな部分が広く残る。肌理を別の周期で重ねて艶を散らす。
  // 短い周期をそのまま頬へ投影すると斜めの格子が浮く。深い層の
  // 低周波の変位で浅い層を曲げ、毛穴と皮溝で異なる向きを使う。
  vec3 warp = vec3(detail.r,detail.b,dermis.r)-.5;
  vec3 basal = vDetailPos+4.8*warp+1.79*(dermis.brr-.5);
  vec3 ridgeDir = mat3(.36,.48,-.8, -.8,.60,0., .48,.64,.60)*vDetailPos;
  vec3 lobule = texture(uDetail, ridgeDir*2.84+3.24*warp.yzx).rgb;
  vec3 skinGrain = texture(uDetail, basal.yzx*6.18+6.12*lobule.rrb).rgb;
  float density = 1.+(neckGrain+.56*pinna)*clamp(4.1*(dermis.b-.49),-.48,.61);
  float skinDetail = poreVisibility*surfaceMask*(1.-lip)*density;
  // 映像の頬は口紅ほど彩度が高くない。鼻翼下と閉眼時の影を保ったまま、
  // 肌の青い散乱光と唇の反射色を分ける。
  float exterior = sub*(1.-cavity)*(1.-inside)*(1.-ear);
  float eyeArea = (1.-smoothstep(3.,11.,abs(p.y)))*(1.-smoothstep(9.,20.,abs(abs(p.x)-29.)))*front;
  #ifdef NEWS_CREW_FACE
    // ADの写真に残る額・鼻筋・頬の照りは、反射を下げても残る。
    // 細かな肌理と動く光を保つため、写真の低周波の明部だけをなだらかに戻す。
    float highFace = front*(1.-lip)*(1.-inside)*(1.-cavity)*(1.-eyeArea)*smoothstep(-49.,-33.,p.y);
    float portraitPeak = clamp(.83*(low.g-.27),0.,.24);
    diffuseColor.rgb *= 1.-highFace*portraitPeak;
  #endif
  exterior *= 1.-.7*eyeArea;
  vec3 faceTint = mix(vec3(.080,.098,.158),vec3(-.12,.016,.065),lip);
  diffuseColor.rgb *= 1.+exterior*faceTint*(.73+.27*front);
  float plane = smoothstep(28.,68.,abs(p.x))*(1.-ear);
  float underTemple = plane*(1.-smoothstep(-30.,13.,p.y))*(1.-smoothstep(55.,85.,-p.y));
  diffuseColor.rgb *= 1.-underTemple*mainAnchor*vec3(.052,.124,.167);
  float follicle = 1.-smoothstep(.34,.496,lobule.g);
  float pore = (1.-smoothstep(.397,.501,detail.g)+.52*follicle)*skinDetail;
  float relief = (.48*(skinGrain.b-.496)+.61*(lobule.b-.495))*skinDetail;
  float flushVariation = ((dermis.r-.5)+.74*(detail.r-.5))*(1.-.42*cheek)*(1.+.31*mainAnchor);
  #ifdef NEWS_CREW_FACE
    flushVariation *= 1.-.64*neck;
  #endif
  float capillary = surfaceMask*(1.-lip)*(cheek+.76*nose)*front;
  diffuseColor.rgb *= vec3(1.) + surfaceMask*vec3(.20,1.04,1.26)*flushVariation
    + capillary*vec3(.026,-.014,-.015) + skinDetail*((skinGrain.r-.498)+.97*(lobule.r-.499))*vec3(.55,.87,.95)
    + .42*relief - .136*pore;
  // 耳輪は薄く、耳珠と耳たぶは厚い。耳全体を赤くすると耳穴まで明るくなる。
  float helix = pinna*smoothstep(74.,84.,abs(p.x))*(1.-smoothstep(33.,51.,-p.y));
  diffuseColor.rgb *= 1.+helix*vec3(.068,-.056,-.088)
    +(pinna+.66*neckGrain)*(dermis.r-.49)*vec3(.41,-.21,-.29);
  // 頬骨の上だけ反射が広がる。小鼻や瞼まで同じ強さで光らせない。
  vec2 cheekbone = (vec2(abs(p.x),p.y)-vec2(39.,-22.))/vec2(19.,14.);
  float blush = skinFront*(1.-lip)*exp(-dot(cheekbone,cheekbone))*smoothstep(8.,17.,-p.y);
  float warmth = clamp(5.*(dermis.r-.5)+2.*(dermis.b-.49),-.65,.65);
  diffuseColor.rgb *= 1.+blush*(vec3(.02,-.023,-.015)+warmth*vec3(.043,-.062,-.052));
  // 固定の線を焼くと無表情でも口の横にしわが残る。まぶたにも使う
  // 上下変位から、頬が持ち上がって鼻翼に寄った部分の圧縮を拾う。
  float creaseT = clamp((-p.y-(39.+8.*mainAnchor))/33.,0.,1.);
  float creaseX = 16.7+3.1*mainAnchor+creaseT*(23.6-10.3*creaseT);
  float cheekArc = abs(p.x)-creaseX+.56*sign(p.x)+3.6*(detail.r-.49);
  float compression = smoothstep(.27,3.86,-vLid.x+.62*vJaw+1.3*vLipStretch);
  float smileSpan = front*(1.-lip)*(1.-inside)*compression*
    smoothstep(0.,.22,creaseT)*(1.-smoothstep(.67,1.,creaseT));
  float creaseEdge = exp(-pow(abs(cheekArc)/2.49,2.));
  float softBank = exp(-pow(abs(cheekArc-3.94)/3.51,2.));
  float cheekFold = smileSpan*(creaseEdge-.33*softBank)*(.95+.22*warmth-.24*creaseT);
  diffuseColor.rgb *= 1.-vec3(.084,.122,.15)*cheekFold;
  // 下唇がせり出すと顎先との間に影が落ちる。顎を引いて開くと溝は伸びる。
  vec2 lipChin = vec2(p.x/15.4,(p.y+76.+.004*p.x*p.x)/4.8);
  float lipHollow = skinFront*(1.-lip)*exp(-dot(lipChin,lipChin));
  diffuseColor.rgb *= 1.-(.104+.17*max(0.,-vLipStretch)-.15*vJaw)*lipHollow;
  // 皮膚の浅い色素斑を目の縁や唇に乗せない。頬と鼻で密度を変え、
  // 溝の細かいところは画素幅に合わせて粗さと色の変化を減らす。
  float grainArea = exterior*front*(1.-lip)*(1.-eyeArea);
  float melanin = smoothstep(.527,.555,lobule.r+.37*(detail.b-.50));
  float mottling = (.18+.56*cheek+.33*nose)*(melanin-.092);
  float grainMask = grainArea*(1.-smoothstep(.53,1.51,footprint));
  float mottled = grainMask*mottling*(.64+.47*warmth);
  diffuseColor.rgb *= 1.-vec3(.194,.276,.313)*mottled
    +grainArea*flushVariation*vec3(.19,.81,.85) +grainMask*(1.37*relief-.127*pore);
  ${lipSurface}
  float bow = skinFront*(1.-smoothstep(8.,22.,abs(p.x)))*(1.-smoothstep(1.,7.,abs(p.y+54.)));
  diffuseColor.rgb += bow * .082 * neckPixel;
  float localSheen = blush*(.062+.09*warmth)+lipEdge*(.067*warmth+.034)-.213*seal;
  // 映像の眉の暗部にだけ細かい毛流れを足す。左右の輪郭は別々に追う。
  float closeFace = skinFront*(1.-smoothstep(.21,.52,footprint));
  // 眉の高さは映像の左右別の実測値。毛の向きまで折れ線に沿わせると、
  // 測定点の境界で毛束が一斉に曲がるため、なだらかな弧に沿って生やす。
  float browX = x-mid.x;
  float browFlow = film.y-mid.y+.025*browX*browX+.13*sin(1.8*film.y+.4*x);
  vec2 browUV = vec2(browX/3.35,browFlow/.90);
  float browDistance = abs(film.y-browLine);
  float browMask = browSpan*(1.-smoothstep(1.3,5.9,browDistance))*(1.-smoothstep(.26,.53,low.r));
  float arch = smoothstep(1.,7.,abs(film.y-browLine))*(1.-smoothstep(6.,12.,abs(film.y-browY)));
  diffuseColor.rgb += skinFront*browSpan*(.027*browMask+.148*arch)*max(vec3(0.),neckPixel-albedo);
  vec2 crossed = vec2(browUV.x*.79,(film.y-mid.y-.14*browX+.021*browX*browX)*1.17);
  float tufts = browStrand(browUV)+browStrand(crossed+vec2(3.73,7.39))+.73*browStrand(.83*browUV+2.25);
  float browHair = closeFace*browMask*(tufts-.26)*(1.-smoothstep(.20,.49,fwidth(browUV.y)));
  diffuseColor.rgb *= 1.-.21*browHair-skinFront*browMask*vec3(.24,.117,.072);
  // 下瞼の薄い血色と水際。上瞼の縁と二重の線は閉眼するにつれて離れる。
  float eyelidSpan = 1.-smoothstep(.74,1.13,abs(t));
  float eyeSkin = skinFront*eyelidSpan*smoothstep(71.,88.,p.z);
  float lidEdge = p.y-closedY;
  float lowerLid = exp(-pow(abs(lidEdge+.78)/1.14,2.))*eyeSkin*(1.-smoothstep(-.35,.4,lidEdge));
  float tearFold = exp(-pow(abs(lidEdge+4.6-1.1*t*t)/1.85,2.))*eyeSkin;
  diffuseColor.rgb *= 1.-lowerLid*vec3(.21,.33,.31)-tearFold*vec3(.078,.132,.12);
  // 口角と一緒に下瞼がせり上がると、頬との境だけが圧縮される。
  // 固定の溝を加えると、無表情に戻っても目の下の影が残る。
  float gathered = front*smoothstep(.14,1.56,-vLid.x)*(1.-smoothstep(.24,.75,footprint));
  float shelf = lidEdge+3.46-1.1*t*t-.42*t+.36*sign(p.x)+2.*(detail.r-.5);
  float crease = exp(-pow(abs(shelf)/1.22,2.))-.48*exp(-pow(abs(shelf-1.84)/1.52,2.));
  float bank = gathered*eyelidSpan*crease*(.49+.14*sub+.21*warmth);
  diffuseColor.rgb *= 1.-bank*vec3(.18,.25,.27);
  localSheen -= .078*bank;
  float filmMoisture = exterior*(.73+.83*warmth)*(1.-lip)*(1.-neck);
  localSheen += filmMoisture*(.102*cheek+.086*chinPad);
  localSheen += .088*helix+.046*skinRoll-.058*folds;
  localSheen += lowerLid*.094;
  localSheen += bridgeSkin*(.025*crest-.076*flank-.047*apex);
  float ductRim = eyeSkin*exp(-pow(abs(t+.94)/.206,2.)-pow(abs(lidEdge-.88)/1.18,2.));
  diffuseColor.rgb *= 1.-ductRim*vec3(.084,.39,.36);
  localSheen+=.19*ductRim;
  float orbitY = p.y-(4.6-5.2*t*t+.4*t);
  float upperLid = eyeSkin*exp(-pow(abs(orbitY-2.1)/3.7,2.))*(1.-smoothstep(.05,.5,vLid.y));
  diffuseColor.rgb += upperLid*max(vec3(0.),neckPixel-diffuseColor.rgb)*vec3(.057,.071,.066);
  float lidFold = exp(-pow(abs(orbitY-4.35+.78*t)/.58,2.));
  diffuseColor.rgb *= 1.-.245*upperLid*lidFold;
  // 上まつ毛は既存の縁から目尻側へ。閉眼中に同じ線を開眼位置に残さない。
  float lashBase = abs(p.x)-lashHeight*(.28+.64*dxLid+.045*lashHeight);
  float lashPhase = 7.9*lashBase+1.9*sin(2.4*lashBase)+.61*sin(3.7*lashBase);
  float lashLength = 3.3+.85*sin(1.71*lashBase)+.51*sin(4.6*lashBase);
  float lashes = closeFace*(1.-smoothstep(.03,.54,vLid.y))*(1.-smoothstep(.76,1.1,abs(dxLid)))
    *smoothstep(-.28,.75,lashHeight)*(1.-smoothstep(1.1,lashLength,lashHeight))
    *(1.-smoothstep(1.9,3.8,fwidth(lashPhase)))*smoothstep(.24,.94,cos(lashPhase));
  float lashTip = 1.-smoothstep(1.,2.2+.65*sin(2.3*lashBase),lashHeight);
  float smallLash = 10.35*lashBase+2.*dxLid+sin(3.53*lashBase+1.7*lashHeight);
  float fringeLash = closeFace*(1.-smoothstep(.02,.33,vLid.y))*(1.-smoothstep(.78,1.04,abs(dxLid)))
    *smoothstep(-.32,.31,lashHeight)*lashTip*(1.-smoothstep(2.2,3.7,fwidth(smallLash)))
    *smoothstep(.25,.98,sin(smallLash));
  diffuseColor.rgb *= 1.-.4*lashes-.31*fringeLash;
  // 個人の写真にある細かい溝だけを高さ・粗さに伝える。頬の大きい陰影は除く。
  float fine = clamp(dot(photo-low,vec3(.3,.6,.1)),-.08,.08)*front;
  detail.a = detail.a * (1.-lip*.68) + fine*1.35*(1.-ink) + grain.g*contour-.18*folds+.081*skinRoll+.14*neckRelief;
  detail.a += .131*lipLine-.113*pore-.116*cheekFold+1.14*grainMask*relief+(1.27+.59*neckGrain+.55*pinna)*relief+.035*browHair+.038*lashes;
`;

const hairColor = /* glsl */ `
  vec3 p = vDetailPos * 80.0 - vec3(0., uEyeHeight, 0.);
  vec2 pixel = uClose.xy + vec2(p.x, -p.y) * uClose.z;
  vec3 front = texture2D(uSkinMap,vec2(pixel.x,1152.-pixel.y)/vec2(864.,1152.)).rgb;
  vec3 back = texture2D(uViews, vec2(672. - p.x * uProfile.w,756.-uProfile.z + p.y*uProfile.w)/vec2(1344.,756.)).rgb;
  vec3 source = mix(sideSample(p * vec3(1.,.94,.93)), back, smoothstep(24.,81.,-p.z));
  source = mix(source,front,smoothstep(18.,66.,p.z));
  float rim = smoothstep(34.,66.,p.z)*(1.-smoothstep(70.,88.,p.y))*smoothstep(0.,24.,p.y);
  float skin = smoothstep(.078,.25,front.r-front.b);
  float end = .907+.017*sin(vUv.x*22.)+.022*cos(vUv.x*5.+1.);
  float loose = smoothstep(end-.054,end+.088,vUv.y);
  float bob = 1.-step(.05,uClose.w);
  float ends = mix(loose,smoothstep(.95,1.,vUv.y),bob);
  diffuseColor.a = (1.-.67*(1.-bob)*rim*skin*smoothstep(.74,.99,vUv.y)) * (1.-ends);
  // 一本の毛が見分けられない画角では、密度を落とすと襟と首が透ける。
  float closeHair = bob*(1.-smoothstep(.45,1.35,1000.*abs(dFdy(vViewPosition.y))));
  // 前髪の途中で下地を透かすと、奥の毛束がこめかみにV字の影を作る。
  // 毛束ごとの透けは毛先と両縁だけに留める。
  float sweptBrow = smoothstep(24.,62.,p.z)*smoothstep(-20.,22.,p.y)*(1.-smoothstep(48.,78.,abs(p.x)));
  float across = p.x-.81*(p.y-62.);
  detail = texture(uDetail, vec3(vUv.x*.76, vUv.y, vUv.x*.06));
  float clump = clamp(2.*(detail.r-.5)+.87*(detail.g-.38),-.76,.76);
  float strand = 11.*clump+2.7*sin(1.75*across)*(1.-smoothstep(.6,1.75,fwidth(across)));
  // 眉下まで繊維だけにすると、細くなる毛先の隙間に眼球の輪郭が透ける。
  float curtain = smoothstep(65.,90.,p.z)*(1.-smoothstep(-34.,-17.,p.x));
  float lowerFringe = curtain*(1.-smoothstep(-8.,13.,p.y+strand));
  // 耳の前は、下地まで残すと短い毛先が黒い三角に潰れる。
  float shortHair = (1.-bob)*smoothstep(54.,69.,abs(p.x))*smoothstep(8.,22.,p.z);
  // 透けを繰り返し模様で切ると耳当ての下に格子状の肌が出る。
  diffuseColor.a *= 1.-.79*shortHair*(1.-smoothstep(-9.,7.,p.y+3.5*clump));
  if(diffuseColor.a<.12) discard;
  float safe = (1.-smoothstep(.11,.23,max(source.r,source.b))) * (1.-smoothstep(.038,.115,source.r-source.b));
  float fiber = vUv.x * 19. + 0.19 * sin(9.*vUv.y + vUv.x) + 0.12*sin(27.*vUv.x);
  float fade = 1.-smoothstep(0.15,0.55,fwidth(fiber));
  float fine = sin(fiber*6.2831853)*fade;
  float silver = uClose.w * smoothstep(.595,.65,detail.r) * smoothstep(.52,.78,detail.g);
  vec3 color = mix(diffuseColor.rgb,source,safe * .93);
  if(uClose.w<.05) {
    float chestnut = smoothstep(.012,.075,source.r-source.b)*(1.-smoothstep(.25,.48,source.r));
    // 目や眉の茶色は髪に近く、色差だけで選ぶと前髪に目の形が写る。
    float forehead = smoothstep(49.,82.,p.z)*(1.-smoothstep(45.,67.,abs(p.x)))*(1.-smoothstep(28.,55.,abs(p.y)));
    vec3 pigment = mix(diffuseColor.rgb,source, .77*chestnut*(1.-forehead));
    // 毛束が丸く寝る部分で反射が揃う。頭頂まで均一に照らすと分け目が白く浮く。
    float rear = smoothstep(15.,91.,-p.z);
    float bend = 69.-16.*rear+4.*sin(vUv.x*.85)+9.*(detail.b-.5);
    float scatter = sin(2.8*vUv.x+detail.g*4.)+1.25*clump;
    float rimLight = exp(-pow(abs(p.y-bend-2.8*scatter)/(11.+8.*rear+1.3*scatter), 2.))*(1.-.57*sweptBrow);
    float inner = smoothstep(.92,.97,vUv.y);
    float sheen = (1.+1.13*clump)*(1.+.24*fine)*(1.-.27*closeHair);
    color = pigment * (.71+.16*smoothstep(-71.,95.,p.y)) + vec3(.63,.509,.421)*rimLight*sheen;
    color *= 1.-.43*inner*(1.-.88*rim);
    detail.rgb=mix(detail.rgb,vec3(.5),.77*inner);
  }
  diffuseColor.rgb = (color * 1.16 + vec3(.072,.067,.06)*silver) *
    (.43 + .76*detail.r + .57*detail.g + (.26-.13*bob)*fine);
  detail.a += .1*fine;
  float cheekBounce = 0.;
`;

// 裏側まで一枚の面を残すと、曲げた裾の下に水平な縁が出る。
// 外側の毛束が残る範囲だけ下地の被覆率を少しずつ変える。
const bobTips = /* glsl */ `
  float turn = atan(p.x,p.z+.001);
  float endsAt = .925 + .016*sin(27.*turn+1.6*sin(11.*turn))+.009*sin(91.*turn)+.009*fine;
  float under = (1.-smoothstep(-96.,-77.,p.y))*(1.-smoothstep(16.,60.,p.z));
  diffuseColor.a *= 1.-.25*closeHair*under*smoothstep(endsAt-.039,endsAt+.027,vUv.y);
  // 頬の前で下地を広く半透明にすると、耳の明るい反射が格子状に透ける。
  // 下地の端だけを束ごとにずらし、その先の細い毛は透過したまま残す。
  float overCheek = smoothstep(45.,64.,-p.x)*smoothstep(38.,66.,p.z)*(1.-smoothstep(27.,69.,abs(p.y+31.)));
  float cheekMask = smoothstep(.15,.65,overCheek)*closeHair;
  float edgeAt = vUv.y+.005*clump;
  diffuseColor.a = mix(diffuseColor.a,1.-smoothstep(.965,.975,edgeAt),cheekMask);
  // 半透明の範囲を広げると網目が戻る。毛先に届く頬の反射で境界をなじませる。
  cheekBounce = smoothstep(.925,.972,edgeAt)*cheekMask;
`;

// 先端の細い繊維が同じ高さで途切れないよう、束の横断方向に長さを変える。
const lockTips = /* glsl */ `
  float strandBreak = sin(vUv.x*108.+.65*sin(vUv.x*67.));
  float taper = smoothstep(.68,.99,vUv.y);
  float edge = abs(fract(vUv.x)-.5);
  float edgeBreak = sin(vUv.x*319. + sin(vUv.y*14.)) * .029;
  float feather = 1.-smoothstep(.27-.09*bob*sweptBrow+.14*bob*lowerFringe, .48, edge + edgeBreak);
  diffuseColor.a *= feather * smoothstep(.06,.36,vUv.y+edgeBreak);
  if(diffuseColor.a<.09) discard;
  float tipEnd = .901+.058*strandBreak+.019*sin(vUv.x*214.);
  tipEnd -= closeHair*curtain*(.063+.036*strandBreak);
  diffuseColor.a *= mix(1.-step(tipEnd,vUv.y),1.-smoothstep(tipEnd-.065,tipEnd+.01,vUv.y),bob);
  // ボブの後頭部では、隣の毛束の面が細い繊維を隠し、重なりが黒い点になる。
  // 頬から前髪にかけて下地に重ね、襟足には繊維の流れを残す。
  float tucked = bob*(1.-smoothstep(48.,79.,p.z));
  diffuseColor.a *= 1.-tucked;
  if(diffuseColor.a<.07) discard;
  diffuseColor.rgb *= (.96+.07*sin(vUv.x*3.42)) * (1.-.18*taper);
  diffuseColor.a *= 1.-.44*taper*(1.-bob*lowerFringe);
`;

const tailoring = new Set([
  "Trousers",
  "Skirt",
  "JacketF",
  "SuitM",
  "SleeveM",
  "SleeveF",
  "Shirt",
  "Blouse",
  "ShirtSleeve",
  "BlouseSleeve",
  "Tie",
  "StaffShirt",
  "StaffSleeve",
  "StaffPants",
]);
// 前身頃・ラペル・袖の型紙上の距離を使う。カメラの正面写真では
// 肘を曲げたときに地の目が伸び、撮影時の影も残ってしまう。
// 膝を上げた後の高さから前開きを描くと、脚を曲げるたびに縫い目まで滑る。
// 仕立て時の股下寸法に沿って見返しとベルト布を縫う。
const trouserFacing = /* glsl */ `
    float waist = smoothstep(.806,.814,vCut.w);
    float band = exp(-abs(vCut.w-.809)*541.);
    float front = smoothstep(.015,.049,p.z);
    float rise = smoothstep(.638,.679,vCut.w)*front;
    float flap = smoothstep(.676,.721,vCut.w)*.021;
    float split = exp(-abs(p.x-.002)*614.);
    float stitch = exp(-abs(p.x-flap)*1320.)*(1.-waist);
    float welt = exp(-abs(vCut.w-.753-.062*abs(p.x))*480.)*(1.-front)
               * smoothstep(.022,.03,abs(p.x))*(1.-smoothstep(.105,.113,abs(p.x)));
    float shade = rise*(.19*split+.125*stitch)+.23*band+.32*welt;
    diffuseColor.rgb *= 1.-shade-.071*waist;
    detail.a -= .67*shade;
`;

const suiting = (merino: boolean) => /* glsl */ `
  vec3 p = vDetailPos * .037;
  float lapel = 1. - step(.4,abs(vCut.z-1.));
  float skirt = step(3.5,vCut.z);
  float leg = step(2.5,vCut.z)-skirt;
  float sleeve = step(1.5,vCut.z)-leg-skirt;
  float panel = 1.-lapel-sleeve-leg-skirt;
  vec2 grain = vCut.xy;
  if(dot(grain,grain)<1e-7) grain = vec2(p.x+.43*p.z,p.y);
  if(lapel>.5) grain = mat2(.86,-.51,.51,.86)*grain;
  if (leg>.5) {
    // 筒の半周ずつ前後身頃に展開。膝が曲がっても裾まで同じ経糸を追える。
    float angle = atan(vCut.x,max(.001,abs(vCut.y)));
    float width = mix(.061,.091,smoothstep(.18,.7,vCut.w));
    grain=vec2(width*angle,vCut.w);
  }
  vec2 clothUV = grain / vec2(.29,.296);
  ${merino ? "clothUV *= mix(1.32,2.,sleeve);" : ""}
  vec3 yarnColor = texture2D(uWool,clothUV,-.06).rgb;
  float localRoughness = texture2D(uNap,clothUV).g;
  float mottling = dot(yarnColor,vec3(.29,.60,.11));
  vec2 woven = grain / ${merino ? ".031" : ".042"};
  // 型紙の地の目だけで上書きすると、スカートの背面の継ぎ目で毛羽まで途切れる。
  // addDetail の変形前の3次元座標から引いた織り目も残し、風で裾が動いても柄を固定する。
  vec4 weave = texture(uDetail,vec3(woven,.57+dot(p,vec3(1.2,.83,-1.))));
  detail = mix(weave,detail,.52*skirt);
  // 生地の細い綾目を離れたカメラでそのまま表示するとモアレが出る。
  vec2 yarn = grain*vec2(1650.,1430.);
  float span = max(fwidth(yarn.x),fwidth(yarn.y));
  float fine = (1.-skirt)*(1.-smoothstep(.21,.69,span))*sin(6.283*yarn.x)*sin(6.283*yarn.y);
  float resolved = 1.-smoothstep(.58,2.1,span);
  float nap = .31*(detail.g-.5)+.19*(detail.b-.5)+resolved*.22*(detail.r-.5);
  float rear = 1.-smoothstep(-.08,-.033,p.z);
  float seam = exp(-abs(p.x)*540.)*rear*panel;
  float darts = exp(-abs(abs(p.x)-.088-.022*(p.y-.84))*470.)*(1.-rear)*panel;
  float joined = 1.-.20*seam-.14*darts-.45*vCut.w*panel;
  float rim = exp(-abs(vCut.w)*700.)*(lapel+sleeve);
  float pick = (1.-smoothstep(.00015,.00056,abs(vCut.w-.003)))*lapel;
  pick *= smoothstep(.16,.45,fract(grain.y*273.)) * (1.-smoothstep(.18,.65,span*.18));
  float armhole = exp(-abs(abs(p.x)-.15)*72.) * panel;
  float roll = lapel * smoothstep(.001,.012,vCut.w);
  float fleece = clamp(1.+(mottling-.18)*${merino ? "6.15" : "5.1"},.48,1.78);
  ${
    merino
      ? `// 上着の裾と袖口では、縫い返しに沿って同じ間隔で糸を拾う。
  float piping = min(abs(vCut.y-.5872)+(1.-panel),abs(vCut.w-.0038)+(1.-sleeve));
  float row = 1.-smoothstep(.00014,.00042+.37*fwidth(piping),piping);
  float thread = .5+.5*cos(6.283*grain.x*286.);
  float fade = 1.-smoothstep(.00044,.0028,fwidth(grain.x));
  pick += row*thread*fade;
  nap *= 1.21;
  armhole *= .37;
  joined *= 1.-.090*lapel-.05*sleeve;`
      : ""
  }
  diffuseColor.rgb *= fleece * (1.+nap+.075*fine)*joined*(1.-.17*armhole-.32*rim+.145*roll+.28*pick);
  if(skirt>.5){
    // 縫い目を一定の画素幅にすると引きでは太い帯になるので、実寸の幅を保って画素内で平均する。
    float edgeSpan = clamp(.5*fwidth(vCut.w),.0001,.005);
    float foldWidth = length(vec2(.0022,edgeSpan));
    float fold = (.0022/foldWidth)*exp(-abs(vCut.w-.014)/foldWidth);
    fold *= 1.-.71*smoothstep(.00038,.0012,edgeSpan);
    float band=1.-smoothstep(.040,.054,vCut.y);
    float wrap = smoothstep(.015,.12,-p.z);
    // 型紙の前中心から背中のベンツまで、左右で別の織り柄を使う。
    // 背中心でUVが1から0に戻る差を画素の幅に含めると、白い筋が揺れる。
    float side = p.x < 0. ? -1. : 1.;
    vec2 panelUV = vCut.xy / vec2(6.2831853*.152,.628);
    vec2 scale = vec2(side,-1.);
    vec2 patternUV = vec2(.5,1.) + panelUV*scale;
    vec2 texels = vec2(textureSize(uJacquard,0));
    vec2 stitches = texels*panelUV;
    float pitch = max(length(dFdx(stitches)),length(dFdy(stitches)));
    // 型紙の勾配だけで遠近を判定すると、ひだが傾くたびに色が変わる。
    // 引きは正面を向いた布の1画素あたりの幅で判定し、織り目には実際の傾きを使う。
    float warpSpan = length(vec2(dFdx(stitches.y),dFdy(stitches.y)));
    float viewPitch = abs(dFdy(vViewPosition.y/vViewPosition.z))*vViewPosition.z*texels.y/.628;
    float farCloth = smoothstep(5.18,8.45,viewPitch);
    float filterWidth = mix(.79,1.19,smoothstep(.68,4.6,warpSpan));
    vec2 footprint = scale*filterWidth;
    vec2 dx = dFdx(panelUV)*footprint, dy = dFdy(panelUV)*footprint;
    vec3 cloth = textureGrad(uJacquard,patternUV,dx,dy).rgb;
    vec3 dyed = clamp(cloth/.22,.39,1.93);
    // 接写では糸の凹凸が反射を作るため、色でも強調すると輪郭が二重になる。
    float closeCloth = 1.-smoothstep(1.,3.7,warpSpan);
    dyed = mix(dyed,vec3(1.),.007+.55*farCloth+.19*closeCloth);
    // 引きで粗い明暗斑を抑えると細い輪郭まで消えるため、
    // 同じ方向に広く平均した色との差から、まだ映る細部だけを戻す。
    float detailLoss = smoothstep(7.05,9.98,viewPitch);
    if (detailLoss>0.) {
      vec3 broad = textureGrad(uJacquard,patternUV,dx*2.44,dy*2.44).rgb;
      dyed += .17*detailLoss*(cloth-broad)/.22;
    }
    // 接写では小さいミップとの差だけで糸の交差を立てる。縫い返しは
    // 縦方向のUVが一定で引きでも接写と誤判定するので、裾の実寸で除く。
    float macro = (1.-smoothstep(.72,1.92,warpSpan))*smoothstep(.004,.012,vCut.w);
    if (macro>0.) {
      vec3 coarse = textureLod(uJacquard,patternUV,2.06).rgb;
      dyed = clamp(dyed + .48 * macro * (cloth - coarse)/.22, .34, 1.98);
    }
    float motif = dot(dyed,vec3(.299,.587,.114));
    // 背面のベルトには身頃の影が落ちるが、斜めから見た毛羽は
    // 縁に沿って光を拾う。地色だけ明るくすると前中心の柄が白く飛ぶ。
    float facing = abs(dot(normalize(vNormal), normalize(vViewPosition)));
    float grazing = 1.-smoothstep(.05,.91,facing);
    float bodyShade = smoothstep(.04,.36,grain.y);
    float glimmer = 1.208+1.13*grazing-.031*(1.-bodyShade)-.123*wrap-farCloth*(.35+.58*grazing);
    // 裾の型紙と同じ山と谷に沿わせる。撮影時の陰を残すとひだの動きと逆になる。
    float angle = vCut.x*side/.152;
    float drape = (.045*cos(9.*angle+.78*panelUV.y)+.024*sin(11.*angle-1.5*panelUV.y))
                * smoothstep(.12,.86,panelUV.y);
    float reliefVisible = 1.-smoothstep(.88,3.7,pitch);
    float fuzz = (detail.g-.5)*reliefVisible;
    diffuseColor.rgb *= vec3(.972,.986,.942)*glimmer*mix(.98,1.0/fleece,.91)*dyed*(1.+drape+.16*fuzz);
    detail.a+=1.94*(motif-1.)*reliefVisible+.16*fuzz;
    localRoughness+=.18*(1.-motif)+.23*fuzz-.085*(detail.r-.5)+.13*(detail.b-.49);
    float seam=exp(-abs(abs(p.x)-.126)*230.)*smoothstep(.22,.49,p.y);
    float overlap = clamp((vCut.y/.628-.76)/.24,0.,1.);
    float allowance = .012*pow(overlap,1.6)-step(0.,p.x)*.006*sin(3.14159265*overlap);
    float vent = (1.-smoothstep(.0008,.0028,abs(abs(p.x)-allowance)))*wrap;
    float lining = gl_FrontFacing ? 1. : .15;
    float seamY = vCut.y-.049;
    float beltSeam = (.002/foldWidth)*exp(-abs(seamY)/foldWidth);
    float belowBand = smoothstep(.002,.012,seamY)*(1.-smoothstep(.025,.104,seamY));
    // 帯そのものは背面が濃いが、帯のすぐ下は前と同じようには沈まない。
    float waist = mix(-.173,.12,smoothstep(.072,.254,panelUV.x));
    float fuzzSheen = .052*grazing*reliefVisible;
    float tucked = smoothstep(-.009,.141,-p.z);
    diffuseColor.rgb *= lining*(1.-.24*fold-.414*tucked*band-.11*seam-.22*vent);
    diffuseColor.rgb *= 1.-.14*beltSeam+waist*belowBand+fuzzSheen;
    detail.a -= .13*vent;
    detail.a -= .15*fold;
  }
  if(leg>.5){
    ${merino ? trouserFacing : ""}
    float legSeam=exp(-abs(vCut.y)*25.);
    float pressed=exp(-abs(vCut.x)*13.)*(1.-smoothstep(${merino ? ".628,.744" : ".57,.7"},vCut.w));
    float hem=exp(-abs(vCut.w-.015)*610.);
    diffuseColor.rgb *= 1.+.20*pressed-.29*legSeam-.14*hem;
    detail.a+=.075*pressed-.19*legSeam-.11*hem;
  }
  detail.a = mix(.5,detail.a,.35+.55*resolved)+.11*fine+.15*pick-.15*seam;
  if(vCut.z<-.5){
    float holes=1.-smoothstep(.00062,.00128,length(abs(vCut.xy)-.0017));
    ${
      merino
        ? `vec2 pair = abs(vCut.xy);
    float eye = length(vec2(max(0.,pair.x-.0017),pair.y-.0017));
    float stitch = (1.-smoothstep(.00020,.00048,eye))*(1.-smoothstep(.00018,.00062,fwidth(pair.x)));
    float twist = .025+.006*cos(11500.*vCut.x+4100.*vCut.y);
    localRoughness = .44 + .23*stitch;
    float vein = dot(vCut.xy,vec2(702.,330.)) + .76*cos(360.*vCut.y);
    float fiber = sin(vein) + .48*sin(2.9*vein + 1.24*cos(970.*vCut.y));
    vec3 horn = vec3(.023,.019,.016)*(1.+.14*fiber);
    diffuseColor.rgb = mix(mix(horn,vec3(.002),holes),vec3(.82,.93,1.17)*twist,stitch);
    // 身頃の綾目をそのまま凹凸に使うと、水牛ボタンまでウールに見える。
    detail.a = .5 + .021*fiber + .25*stitch - .29*holes;`
        : `diffuseColor.rgb=mix(vec3(.021,.018,.015)*(1.+.23*sin(950.*vCut.x+9.*detail.r)),vec3(.002),holes);`
    }
  }
`;

// シャツに正面写真を投影すると、実際に結んだシルクの左右にもう一本の影や襟が残る。
// 衿羽の三方と大剣の両端は折り返しからの距離で縫製と艶を付ける。
// カフスと襟を含むメッシュは、身頃側の型紙座標が (0, 0) になる。
// 境界の隣接画素で不定な勾配を作ると、法線から被写界深度まで非数が伝わる。
const cutAngle = /* glsl */ "atan(vCut.x,abs(vCut.y)<1.e-7 ? 1.e-7 : vCut.y)";

const dressShirt = /* glsl */ `
    float cuff = step(3.5,vCut.z);
    float trimmed = step(1.5,vCut.z)-cuff;
    float leaf = step(1.5,vCut.z)-step(2.5,vCut.z);
    float stand = step(.5,vCut.z)-step(1.5,vCut.z);
    float freeEdge = max(0., min(vCut.x,vCut.w));
    float span = max(.00008,fwidth(freeEdge));
    float stitch = (1.-smoothstep(.00012,.00028+span,abs(freeEdge-.0029))) * trimmed;
    float along = vCut.x < vCut.w ? vCut.y : vCut.x;
    float thread = smoothstep(.18,.56,fract(along*352.));
    stitch *= mix(.34,thread,1.-smoothstep(.00022,.0016,fwidth(along)));
    float hem = exp(-freeEdge*1240.)*trimmed;
    float front = (1.-leaf-stand-cuff)*smoothstep(.025,.057,p.z)*(1.-smoothstep(.135,.235,p.z));
    float fold = exp(-abs(y-.151-x*1.19)*114.) * smoothstep(.012,.025,x)*(1.-smoothstep(.037,.049,x));
    float shade = (1.-smoothstep(.038,.079,x))*smoothstep(.104,.17,y)*(1.-smoothstep(.345,.445,y));
    diffuseColor.rgb *= (1.-.27*stand-.25*hem-.38*stitch) * (1.-front*(.43*fold+.14*shade));
    // 折り返しの付け根と結び目の脇では、首とネクタイに遮られた分だけ綿の反射が減る。
    // カフスの座標は角度を含むため、襟の距離に使う値だけ非負にする。
    vec2 edgeDistance = max(vec2(0.),vCut.xy);
    float collarRoll = exp(-edgeDistance.y*88.);
    float knot = exp(-edgeDistance.x*131.)*(1.-smoothstep(.031,.066,edgeDistance.y));
    float pressed = exp(-abs(freeEdge-.0041)*466.);
    diffuseColor.rgb *= mix(vec3(1.26,1.306,1.411),vec3(.972,.988,1.038),leaf+.64*stand+.41*cuff);
    float shoulder = smoothstep(.034,.066,x)*smoothstep(.006,.038,edgeDistance.y);
    float piping = .168*pressed+.076*exp(-freeEdge*184.);
    float grain = .26*(detail.r-.5)+.34*(detail.g-.5);
    diffuseColor.rgb *= max(.19,1.+leaf*(grain-.48*collarRoll-.285*knot-piping-.2*shoulder));
    // 袖と襟へは掛けず、前合わせの奥でだけシャツの反射を抑える。
    float quarter = (1.-smoothstep(.801,.872,p.y))*(.62+.38*smoothstep(.588,.734,p.y));
    diffuseColor.rgb *= 1.-.78*front*quarter;
    detail.a += .074*stitch-.12*hem;
    float cuffThread = 1.-smoothstep(.022,.058,length(fwidth(vCut.xy)));
    if(cuff>.5){
      float angle = ${cutAngle};
      // 裏へ折った縫い代まで表の反射を残すと、腕を上げたとき白い輪に見える。
      float back = 1.-smoothstep(-.000145,-.000020,vCut.w);
      float edge = exp(-abs(vCut.w-.00056)*2460.);
      float seam = exp(-abs(vCut.w-.0028)*1970.)*(.43+.57*cos(69.*angle)*cuffThread);
      float overhang = smoothstep(.0017,.014,vCut.w);
      // 小指側の布の重なりを左右で鏡映する。仕立て前の座標なら、腕を交差しても向きは変わらない。
      float flap = vCut.y-.4-.048*(1.-smoothstep(0.,.0026,vCut.w));
      float placket = exp(-abs(flap)*17.)*smoothstep(.17,.58,-sign(p.x)*vCut.x);
      float catchLight = placket*smoothstep(-.005,.013,flap);
      diffuseColor.rgb *= (1.-.74*back-.15*edge-.46*seam)*(1.-.53*overhang-.36*placket+.45*catchLight);
      detail.a += .126*edge-.34*placket+.46*catchLight-.23*seam;
    }
    if (vCut.z<-.5) {
      float holes = 1.-smoothstep(.00024,.00061,length(abs(vCut.xy)-.00092));
      float rim = smoothstep(.0027,.0037,length(vCut.xy));
      diffuseColor.rgb *= .86-.69*holes-.21*rim;
      detail.a -= .27*holes;
    }
`;

const silkTie = /* glsl */ `
    float knot = step(.5,vCut.z);
    float slope = mix(1.37,-.52,knot);
    float pitch = mix(.049,.029,knot);
    float stripe = (vCut.y+slope*vCut.x-mix(.062,.009,knot))/pitch;
    float spacing = mix(.028,.043,knot);
    float width = max(.0001,.44*fwidth(stripe));
    float line = abs(abs(fract(stripe+.5)-.5)-spacing);
    float thread = (1.-smoothstep(.009,.022+width,line))*(1.-smoothstep(.05,.24,width));
    float edge = exp(-abs(vCut.w)*520.);
    float shade = exp(-abs(vCut.y-.049)*154.)*(1.-knot);
    shade += 1.57*knot*(1.-smoothstep(-.004,.009,vCut.y-.34*abs(vCut.x)));
    diffuseColor.rgb *= mix(vec3(.655,.858,1.19),vec3(1.04,1.27,1.74),knot);
    diffuseColor.rgb *= 1.-.28*shade-.21*edge;
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.69,.548,.442),thread*.68);
    // 結び目の上端は左右の襟に挟まれている。糸の明色にも同じ影が落ちる。
    float overlap = 1.-smoothstep(.006,.035,vCut.y);
    collarShadow = knot*overlap*exp(-abs(vCut.w)*237.);
    diffuseColor.rgb *= 1.-.094*knot*overlap-.535*collarShadow;
    detail.a += .18*thread-.1*edge;
`;

// 襟ゴムの畝は襟の織り方向を向く。胴の杢糸で代用すると口端まで平らな輪に見える。
const ribBinding = /* glsl */ `
    float ribPixel=length(fwidth(vCut.xy));
    if(vCut.w>.9){
      float warp=${cutAngle}*27.37324;
      float span=vCut.z;
      float resolved=1.-smoothstep(.34,.83,27.37324*ribPixel);
      float knit=cos(6.283185*(warp+.064*sin(112.*span)))*resolved;
      float thread=cos(3.141593*warp)*resolved;
      float join=exp(-pow(abs(span-.055)*31.,2.));
      float seam=exp(-pow(abs(span-.118)*46.,2.))*(.55+.45*thread);
      diffuseColor.rgb *= (.99+.14*knit-.36*join+.23*seam)*(1.-.185*smoothstep(.82,1.,span));
      detail.a+=.18*knit-.24*join+.19*seam;
    }
`;

// 動く袖と身頃で編み目の大きさを揃える。斜めから見たときは潰れた方向の糸だけを平均化する。
const jerseyKnit = (sleeve: boolean) => /* glsl */ `
    vec2 courses = ${sleeve ? "vec2(vCut.x*(360./.29),vCut.y*920.)" : "vec2(atan(p.x,p.z)*(1080./6.2831853),p.y*920.)"};
    vec2 rate = fwidth(courses);
    vec2 visible = 1. - smoothstep(vec2(.24),vec2(.49),rate);
    vec2 phase = 6.2831853 * courses;
    float yarn = sin(phase.x + .55*visible.y*sin(phase.y));
    float knitLight = .65*visible.x*yarn + .35*visible.y*cos(phase.y+1.8*yarn*visible.x);
    diffuseColor.rgb *= 1.+.187*knitLight+.153*(jersey.g-.5);
    detail.a += .0765*knitLight;
`;

// 半袖の二本針縫い。UV は折り返しで表と裏が同じ位置に重なるため、
// 実際の裁断線からの距離を使う。画素より細くなったら糸の陰だけを残す。
const knitHem = /* glsl */ `
    float edgeMm = 1000. * abs(vCut.w);
    float alongHem = vCut.x * (112. / .29);
    float fineThread = 1.-smoothstep(.21,.62,fwidth(alongHem));
    float thread = cos(6.2831853*alongHem)*fineThread;
    float spanMm = max(.01,.48*fwidth(edgeMm));
    // 袖ぐりの縫い代が受ける光。暗線だけを描くと溝に見える。
    float armhole = vCut.y * 1000.;
    float repeatAngle = alongHem * 6.2831853;
    float feed = .42*sin(repeatAngle*(10./112.))+.58*sin(repeatAngle*(6./112.)+.75);
    float seamEdge = 1.-smoothstep(.25,1.35+spanMm,armhole);
    float bead = (armhole-2.5)/2.2;
    float seamRoll = exp(-bead*bead);
    float rowWidth = length(vec2(.43,spanMm));
    float stitchRow = (armhole-4.)/rowWidth;
    float needle = .43/rowWidth*exp(-stitchRow*stitchRow);
    float puckering = (1.-smoothstep(1.,12.,armhole))*feed;
    diffuseColor.rgb *= 1.+.14*seamRoll-.18*seamEdge+.067*puckering+(.13*thread-.18)*needle;
    detail.a += .11*seamRoll-.074*seamEdge+.063*puckering+(.064*thread-.102)*needle;
    float turnUp = (edgeMm-1.)/length(vec2(1.,spanMm));
    float binding = exp(-turnUp*turnUp);
    diffuseColor.rgb *= 1.+.25*binding;
    detail.a += .14*binding;
    float seamDistance = abs(abs(edgeMm-13.)-1.75);
    float seamWidth = length(vec2(spanMm,.52));
    float stitches = .52/seamWidth * exp(-pow(seamDistance/seamWidth,2.));
    float edge = 1.-smoothstep(.25,1.2+spanMm,edgeMm);
    float hem = 1.-smoothstep(14.,17.,edgeMm);
    diffuseColor.rgb *= 1.+.05*hem-.19*edge-(.22-.16*thread)*stitches;
    detail.a += .017*hem-.14*edge-(.12-.065*thread)*stitches;
`;

const clothCurvature = /* glsl */ `
  vec3 clothDx = dFdx(-vViewPosition);
  vec3 clothDy = dFdy(-vViewPosition);
  float curvature = (dot(clothDx,dFdx(vNormal))+dot(clothDy,dFdy(vNormal))) /
                    max(dot(clothDx,clothDx)+dot(clothDy,clothDy),1e-10);
`;

// 折り返しの裏は腕が照明を遮る。色だけを暗くすると毛羽の反射が
// 浮くので、袖口から奥へ入るほど入射光を減らす。
const knitShadow = /* glsl */ `
  float hemDepth = gl_FrontFacing ? -vCut.w : abs(vCut.w);
  ${clothCurvature}
  float edgeLight = smoothstep(.012,.032,vCut.w)*smoothstep(.002,.028,vCut.y);
  outgoingLight *= 1.+.42*edgeLight*(.12*smoothstep(12.,34.,curvature)-.26*smoothstep(3.,33.,-curvature));
  outgoingLight *= 1.+edgeLight*(.29*max(0.,vSleeveFold)+.58*min(0.,vSleeveFold));
  outgoingLight *= .2 + .8 / (1. + 245. * max(0., hemDepth + .002));
`;

// 型紙に谷の影を描くと、脚を開いてひだが伸びても筋が残る。
// 実際に動いた身頃の曲率で、凹みに入りにくい光と山に当たる光を近似する。
const skirtShadow = /* glsl */ `
  outgoingLight *= 1.-vec3(.235,.28,.31)*vHandPressure;
  ${clothCurvature}
  float bend = smoothstep(.024,.078,length(vRestView+vViewPosition))*smoothstep(.2,.41,vCut.y);
  float clothFacing = abs(dot(normalize(vNormal),normalize(vViewPosition)));
  float relief = .118*smoothstep(5.,22.,curvature)-.395*smoothstep(.65,20.,-curvature);
  outgoingLight *= 1.+bend*(.4+.6*clothFacing)*relief;
  // 柄を再び強めると引きで斑点が戻る。正対した布の画素幅でひだの陰影だけを補う。
  float foldPitch = abs(dFdy(vViewPosition.y/vViewPosition.z))*vViewPosition.z;
  float distant = smoothstep(.00267,.00435,foldPitch);
  float crest = curvature - mix(2.7,2.41,distant);
  float profile = crest/length(vec2(4.7,crest));
  float flare = smoothstep(.207,.392,vCut.y)*smoothstep(.001,.021,vCut.w);
  // 肌から離れて張った山と畳まれた谷では、布が拾う光の幅が違う。
  float billow = clamp(dot(normalize(vNormal),vRestView+vViewPosition)*12.,-1.,1.);
  float strength = (.13+.125*distant)*(1.-.185*billow);
  float folds = profile*(1.+.206*min(profile,0.));
  outgoingLight *= 1.+strength*folds*flare*smoothstep(.13,.88,clothFacing);
  // 色にだけ陰をつけると裾の反射が平らに残る。折り返した山と裏側を別に扱う。
  float border = clamp(.5*fwidth(vCut.w),.0001,.005);
  // 解像しない折り返しでは裏と表が一画素に重なる。裏を強めたままだと黒い線になる。
  float resolvedHem = 1.-smoothstep(.00082,.00256,foldPitch);
  float rimCenter = mix(.00237,.0037,resolvedHem);
  float lip = 1.-smoothstep(.0004,.00355+border,abs(vCut.w-rimCenter));
  float underside = 1.-smoothstep(-border,.0024+border,vCut.w);
  outgoingLight *= 1.+(.157+.124*resolvedHem)*lip-(.024+.287*resolvedHem)*underside;
`;

const fabricLight = (shirt: boolean, silk: boolean, polo: boolean, shortSleeve: boolean) => /* glsl */ `
  vec3 p = vDetailPos * 0.037;
  float y = uPattern.y - p.y;
  float x = abs(p.x);
  float top = 1.-smoothstep(.34,.465,y);
  ${silk ? "float collarShadow = 0.;" : ""}
  if (uPattern.x < 1.5) {
    // 袖が動いても杢糸の色の濃淡は縫製前の位置に残す。
    float roll = exp(-abs(y-.48)*11.) * cos(y*92.+sin(p.x*27.)*4.);
    vec4 jersey = texture(uDetail, vDetailPos*vec3(.83,.27,.71));
    float marl = .48*(jersey.g-.5)+.18*(jersey.b-.5);
    diffuseColor.rgb *= 1.44*(1.+marl);
    diffuseColor.rgb += vec3(.006,.0065,.0066)*(1.+.26*roll);
    detail.a += .33*(jersey.g-.5);
    ${polo || shortSleeve ? jerseyKnit(shortSleeve) : ""}
    ${polo ? ribBinding : ""}
    ${shortSleeve ? knitHem : ""}
  } else if (uPattern.x < 2.5) {
    ${
      shirt
        ? dressShirt
        : `
    float panel = (1.-smoothstep(.045,.061,x)) * smoothstep(.13,.18,y)*top;
    float neck = 1.-smoothstep(.133,.193,y);
    float edge = smoothstep(.030,.048,x)*(1.-smoothstep(.05,.08,x));
    diffuseColor.rgb *= (1.-.18*panel) * (1.-.28*edge) * (1.-.32*neck);
    float quarter=clamp((.784-p.y)/.280,0.,1.);
    float opening=quarter>0.?(.021*pow(quarter,1.5)+.037*pow(quarter,7.)):.045*smoothstep(.795,.971,p.y);
    float shade=exp(-abs(x-opening)*109.)*smoothstep(.028,.067,p.z)*(1.-smoothstep(.905,.985,p.y));
    diffuseColor.rgb *= 1.-.38*shade;
    `
    }
  } else {
    ${silk ? silkTie : ""}
  }

  // 綾目の周波数が画素のナイキスト周波数を超えた所で平均値に戻す。
  float visibility = 1.-smoothstep(.15,.64,length(fwidth(vDetailPos))*24.);
  vec2 threads = vec2(p.x+p.z*.74,p.y-p.z*.32)*vec2(1760.,1510.);
  vec2 filterWidth = fwidth(threads);
  float weave = sin(6.283*threads.x)*sin(6.283*threads.y)*
    (1.-smoothstep(.13,.52,max(filterWidth.x,filterWidth.y)));
  detail.a = mix(.5,detail.a,visibility)+.12*weave;
  diffuseColor.rgb *= 1.+.09*weave;
  diffuseColor.rgb *= .95 + .40*(detail.g-.5) + .24*(detail.b-.5) + visibility*.42*(detail.r-.5);
`;

const imageUniforms = (role: Person, { views, skin }: Portrait) => {
  const settings = registration[role];
  return {
    uSkinMap: { value: skin },
    uClose: { value: new THREE.Vector4(...settings.close) },
    uViews: { value: views },
    uProfile: { value: new THREE.Vector4(...settings.side) },
    uEyeHeight: { value: settings.eyeHeight },
  };
};

// ADの綿パンは生地が動いた後の座標で織ると膝を曲げたときに柄が滑る。
// 型紙の周方向と股下の長さで綾目、脇の縫い代、裾の折り返しをそろえる。
const staffTwill = /* glsl */ `
  vec3 p = vDetailPos*.037;
  // ADの立ち型では股関節の中点が X=-40mm。原点で切ると前開きが左腿に乗る。
  p.x += .04;
  // 型紙では裾の下端まで同じ丈に畳まれている。靴にかかる部分だけ実寸を使う。
  float rise = mix(p.y-.133,vCut.w,smoothstep(.158,.271,p.y));
  float radius = mix(.056,.075,smoothstep(.14,.55,rise));
  float outer = smoothstep(.004,.041,vCut.x*p.x);
  float outside = mix(1.-smoothstep(.535,.66,rise),1.,outer);
  // 型紙の角度だけで脇を縫うと、口布が上腿の起伏に沿って蛇行する。足首、膝、腰を通す。
  float taper = smoothstep(.809,.945,p.y);
  float axis = .026+(.029-.018*taper)*sign(p.x)+.046*smoothstep(.231,.529,p.y)-.018*smoothstep(.585,.859,p.y);
  float side = mix(vCut.y*radius,p.z-axis,outer);
  float mouth = outer*smoothstep(.682,.686,p.y)*(1.-smoothstep(.891,.895,p.y));
  float opening = clamp(.0018+.212*(p.y-.685),.0018,.045);
  float entry = side-opening;
  float facing = mouth*step(0.,side)*(1.-step(0.,entry));
  float back = 1.-step(0.,side);
  float arc = atan(vCut.x,max(.001,abs(side)/radius));
  vec2 grain = vec2(radius*arc*(1.-2.*back),rise);
  float flyZone = smoothstep(.733,.815,p.y)*(1.-smoothstep(.017,.067,abs(p.x)))*smoothstep(.068,.123,p.z);
  grain = mix(grain,vec2(p.x-.073*sign(p.x),p.y-.157),flyZone);
  // 脇とポケットの向こう布は別裁ち。縫い目をまたいで節糸や畝が連続しないようにする。
  vec2 offset = step(0.,p.x)*vec2(.41,.13)+back*vec2(.217,.197)+facing*vec2(.119,.024);
  vec2 clothUV = grain/vec2(.235,.22)+offset;
  float px = abs(dFdy(vViewPosition.y/vViewPosition.z))*vViewPosition.z;
  float distant = smoothstep(.0011,.0028,px);
  // ウールの色板の細かい山形まで使うと接写で綾目と交差する。色ムラの尺度まで平均する。
  float filterBias = .4+.49*distant+max(0.,3.22-1390.*px);
  float dye = dot(texture2D(uWool,clothUV,filterBias).rgb,vec3(.29,.6,.11))-.18;
  dye /= 1.+8.*abs(dye)*(1.-distant);
  float fuzz = 1.-distant;
  // 曲面で綾線の幅が縮む場所も、1画素より細い糸を復活させない。
  float resolved = 1.-smoothstep(.00028,.00051,px);
  // 綿の毛羽は既存の粗さ地図の繊維に合わせ、染めムラと違う方向に短く散らす。
  float nap = texture2D(uNap,mat2(.81,-.47,.54,.64)*clothUV,.51*fuzz).g-.86;
  float lint = fuzz*clamp((2.09+.21*resolved)*nap,-.114,.138);
  float mottling = (.33-.165*fuzz)*(detail.b-.49)+(.2016+.55*fuzz-.34*resolved)*(detail.g-.5)+lint;
  // 綾目と糸の撚りを同じ距離まで残すと、中景で細い格子が脈打つ。
  vec2 yarn = grain*vec2(3050.,2620.)+offset*16.;
  float turn = (yarn.x-yarn.y)/3.;
  float ridge = resolved*(1.-smoothstep(.13,.47,fwidth(turn)))*cos(6.283*turn+2.03*detail.g+1.22*detail.b);
  float pitch = max(fwidth(yarn.x),fwidth(yarn.y));
  float twist = resolved*(1.-smoothstep(.16,.48,pitch))*sin(6.283*yarn.x)*sin(6.283*yarn.y);
  float fibers = .11*ridge+.10*twist;
  float wash = clamp(1.+(4.33-2.74*fuzz)*dye+mottling+fibers,.55,1.63);
  float localRoughness = .914+.072*fuzz+.65*nap-.087*fibers+(.095+.13*fuzz)*(detail.b-.49);
  diffuseColor.rgb *= (1.243+.018*fuzz)*wash*vec3(1.063,1.,1.036);
  detail.a = .5+.68*dye+(.17+.17*fuzz)*(detail.g-.5)+.064*ridge+.05*twist+.29*lint;
  // 裾返しの146点で測った地面からの高さ。立ち型の布目 vCut は折り返し前の向き。
  float edge = p.y-(.100+.0051*vCut.y+.0069*vCut.y*vCut.y+(.0025-.0021*vCut.y)*vCut.x*sign(p.x));
  float turned = edge-.019;
  // 前開きのJ字は前中心から四分円をたどって、比翼の長辺に接続する。
  float fly = smoothstep(.793,.819,p.y)*smoothstep(.063,.12,p.z);
  vec2 tab = vec2(p.x,min(0.,p.y-.833));
  float j = length(tab)-.020;
  float lap = fly*smoothstep(-.002,.001,p.x);
  float curve = max(0.,p.y-.833)+.020*atan(p.x,max(.00001,-tab.y));
  // 脇、口布、前開き、裾の順。針穴は糸を通した両端だけ暗くする。
  vec4 path = vec4(side-.0039,entry-.004,j,turned-.0015);
  // 脇で布目が切り替わる。裾の一周112針は横糸の中央を脇の縫い目に合わせて続ける。
  float hemRun = (1.5708-arc*sign(p.x))*(1.-2.*back)*.05623 - .00233;
  vec4 run = vec4(p.y,p.y,curve,hemRun);
  float fine = 1.-smoothstep(.00026,.00135,px);
  vec4 rows = vec4(outside*(1.-.48*mouth),mouth,lap,1.)*fine;
  vec4 end = abs(fract(run*317.)-.5);
  float bend = min(1.,2500.*tab.y*tab.y);
  vec4 width = abs(path)*vec4(1.,1.,1.-.31*bend,.94);
  vec4 core = 1.-smoothstep(.00004,.000443+.385*px,width);
  // 裾の糸は脇縫いの上を渡る。前立ての曲線は端の押さえで糸まで黒くしない。
  rows.x *= 1.-.71*core.w;
  core.zw *= vec2(1.+.13*bend,1.098);
  float stitch = dot(rows,core*(1.-smoothstep(.30,.448,end)));
  float hole = dot(rows,(1.-smoothstep(.00011,.00044+.3*px,width))*smoothstep(.35,.484,end));
  float tack = mouth*(1.-smoothstep(.0036,.005,abs(entry-.0017)));
  float stop = abs(abs(p.y-.788)-.100);
  float stay = tack*(1.-smoothstep(.00054,.00118,stop));
  float pinch = tack*(1.-smoothstep(.00065,.00189,stop))-stay;
  float seamWidth = length(vec2(.00110,.37*fwidth(side)));
  float seam = (.00110/seamWidth)*exp(-abs(side)/seamWidth)*outside;
  float press = exp(-abs(vCut.x)*10.)*(1.-smoothstep(.45,.623,rise));
  // 口布の下端は前身頃と脇が閉じる。上側だけ向こう布に細い影を落とす。
  float ease = mouth*smoothstep(.688,.737,p.y)*(1.-smoothstep(.865,.892,p.y));
  float slit = ease*exp(min(0.,entry)*365.)*(1.-smoothstep(-.00025,.00055,entry));
  float lip = ease*exp(-abs(entry-.00115)*699.);
  // 縁から約2.7mmだけ重なる布。口布の丸みを影と同じ幅にすると単なる溝に見える。
  float roll = fine*mouth*(.37+.63*ease)*(1.-smoothstep(.00049,.00136,abs(entry-.0014)));
  float placket = fly*exp(-abs(p.x)*528.);
  float shade = .17*pinch+.34*seam+.20*exp(-abs(turned)*568.)+.589*slit+.085*facing*ease
      +.378*placket+.166*lap*exp(-abs(j)*547.);
  float raised = .066*exp(-abs(side-.003)*306.)*outside+.044*press+.092*exp(-abs(edge-.0027)*382.)
      +.118*lip+.105*fly*exp(-abs(p.x-.0037)*436.);
  // カンヌキは短い往復縫い。一本の線では端が平板になる。
  float loops = stay*fine*(1.-smoothstep(.26,.58,735.*fwidth(entry)))*cos(entry*4620.);
  float thread = (.506+.13*stitch)*stitch-.228*hole+.354*stay+.285*loops;
  raised += .10*roll+.049*lip*fine;
  shade += .093*slit*fine;
  localRoughness -= .128*stitch;
  diffuseColor.rgb *= max(.14,1.+raised+thread-shade)*(gl_FrontFacing?1.:.25);
  detail.a += (.51+.49*fine)*(thread+.46*stay+2.65*roll+.55*loops+1.6*raised-1.14*shade+1.54*lip);
`;

function fabric(role: Person, name: string, color: THREE.Color, portrait: Portrait, texture: THREE.Data3DTexture) {
  const silk = name === "Tie";
  const cotton = name.startsWith("Blouse") || name.startsWith("Shirt");
  const twill = name === "StaffPants";
  const jersey = role === "AD" && !twill;
  const female = role === "AnchorF";
  const skirt = name === "Skirt";
  const kind = jersey ? 0 : silk ? 3 : cotton ? 2 : 1;
  const suit = kind === 1;
  const merino = role === "AnchorM" && suit;
  const fittedJacket = name === "SleeveM" || name === "SuitM";
  const shirt = name === "Shirt";
  const polo = name === "StaffShirt";
  const shortSleeve = name === "StaffSleeve";
  const foldLight = fittedJacket || shortSleeve;
  const tint = merino ? new THREE.Color("#424454") : cotton && !female ? new THREE.Color("#fbf9ff") : color;
  const material = new THREE.MeshPhysicalMaterial({
    color: tint,
    anisotropy: silk ? 0.68 : 0,
    roughness: silk ? 0.36 : cotton ? 0.69 : 0.87,
    sheen: silk ? 0.58 : cotton ? 0.25 : 0.23,
    sheenRoughness: silk ? 0.34 : 0.74,
    sheenColor: tint.clone().lerp(new THREE.Color("#cfdbed"), silk ? 0.57 : merino ? 0.085 : 0.075),
    specularIntensity: silk ? 0.67 : cotton ? 0.32 : 0.22,
    side: THREE.DoubleSide,
  });
  const hasCut = suit || shirt || silk || polo || shortSleeve;
  // 暗いニットの面を一律に明るくすると袖下の陰影が消える。毛羽の反射は斜面に残す。
  if (jersey || skirt) {
    material.sheen = jersey ? 0.48 : 0.37;
    material.sheenRoughness = jersey ? 0.62 : 0.59;
    material.sheenColor.copy(color).lerp(new THREE.Color("#cfdbed"), jersey ? 0.186 : 0.12);
  }
  if (jersey) {
    material.roughness = 0.78;
    material.specularIntensity = 0.32;
  }
  if (twill) {
    material.sheen = 0.341;
    material.sheenRoughness = 0.76;
    material.specularIntensity = 0.202;
  }
  addDetail(material, {
    texture,
    period: 0.037,
    space: "rest",
    dynamicNormals: !silk,
    uniforms: {
      uPattern: {
        value: new THREE.Vector3(kind, jersey ? 1.578 : female ? 1.193 : 1.25, jersey ? 0.08 : 0),
      },
    },
    declarations: suit
      ? "varying vec4 vCut; uniform sampler2D uWool,uNap,uWeave,uJacquard;" +
        (skirt ? "varying float vHandPressure;" : fittedJacket ? "varying float vSleeveFold;" : "")
      : "uniform vec3 uPattern;" +
        (hasCut ? "varying vec4 vCut;" : "") +
        (shortSleeve ? "varying float vSleeveFold;" : ""),
    // 主照明の影に加えて、掌と生地の間にはスタジオからの間接光が入らない。
    lighting: skirt
      ? skirtShadow
      : shortSleeve
        ? knitShadow
        : twill
          ? "outgoingLight -= .48*fuzz*totalSpecular;"
          : undefined,
    color: twill ? staffTwill : suit ? suiting(merino) : fabricLight(shirt, silk, polo, shortSleeve),
    roughness: suit
      ? `roughnessFactor=vCut.z<-.5 ? ${merino ? "localRoughness" : ".33"} : clamp(.78+1.28*(localRoughness-.86)+.12*(detail.g-.5),.41,.99);`
      : jersey
        ? "roughnessFactor = clamp(roughnessFactor + .53*(detail.g-.5) + .39*(detail.b-.49) - .22*(detail.r-.5),.59,.94);"
        : "roughnessFactor = clamp(roughnessFactor + .24*(detail.g-.5),.3,.98);",
    bump: twill ? 0.00021 : 0.0002,
  });
  if (hasCut) {
    const applyDetail = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      applyDetail.call(material, shader, renderer);
      shader.vertexShader =
        (skirt
          ? "attribute float handPressure; varying float vHandPressure;\n"
          : foldLight
            ? "attribute float sleeveFold; varying float vSleeveFold;\n"
            : "") +
        "attribute vec4 _cloth; varying vec4 vCut;\n" +
        shader.vertexShader.replace(
          "#include <uv_vertex>",
          /* glsl */ `#include <uv_vertex>
          vCut = _cloth;
          ${skirt ? "vHandPressure = handPressure;" : foldLight ? "vSleeveFold=sleeveFold;" : ""}
          #ifdef USE_ANISOTROPY
            // シルクの反射は縞と同じ地の目に沿わせる。
            vec2 axis = normalize(vec2(1., -mix(1.37,-.52,_cloth.z)));
            vUv = mat2(axis.x,-axis.y,axis.y,axis.x)*_cloth.xy;
          #endif`
        );
      if (silk) {
        // 結び目の縁では裏地と表地の織り座標が重なる。短い接線をそのまま
        // 異方性反射に渡すとハイライトが一画素に集中して発光してしまう。
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <lights_physical_fragment>",
          `#ifdef USE_ANISOTROPY
            vec3 direction = tbn[0]-normal*dot(tbn[0],normal);
            vec3 axis = abs(normal.y)<.92 ? vec3(0.,1.,0.) : vec3(1.,0.,0.);
            tbn[0] = normalize(dot(direction,direction)<1.e-6 ? cross(normal,axis) : direction);
            tbn[1] = cross(normal,tbn[0]);
          #endif
          // 結び目は襟に挟まれ、同じ絹でも繊維の向きが狭い範囲で変わる。
          roughnessFactor = min(.94,roughnessFactor+.15*vCut.z);
          #include <lights_physical_fragment>
          float contact = 1.-smoothstep(-.003,.011,vCut.y-.34*abs(vCut.x));
          float rolledSilk = 1.-(.32+.24*contact)*vCut.z-.31*collarShadow;
          material.specularColor *= rolledSilk;
          material.specularColorBlended *= rolledSilk;
          material.specularF90 *= rolledSilk;
          #ifdef USE_SHEEN
            material.sheenColor *= 1.-(.38+.26*contact)*vCut.z;
            material.sheenRoughness = max(material.sheenRoughness,.52*vCut.z);
          #endif`
        );
      }
      if (!suit) return;
      if (merino) {
        // 挙手で下を向いた袖ぐりには天井のキーが当たらない。地色を上げると
        // 着席後も袖に明るい帯が残るため、床側から届く拡散光だけ補う。
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <lights_fragment_end>",
          `#ifdef RE_IndirectDiffuse
            float cap = sleeve * (1.-smoothstep(.130,.248,vCut.y));
            float side = panel * smoothstep(.085,.145,abs(p.x))*smoothstep(.8,.935,p.y);
            float floorFacing = smoothstep(.025,.84,-dot(geometryNormal,viewMatrix[1].xyz));
            irradiance *= 1.+2.82*(cap+side)*floorFacing;
            // 白いシャツからの反射が届く袖端だけ、内側の布を持ち上げる。
            float lining = sleeve*(1.-smoothstep(-.0015,.0001, gl_FrontFacing ? vCut.w : -abs(vCut.w)));
            irradiance += lining*(1.-smoothstep(.008,.034,abs(vCut.w)))*vec3(1.8,1.98,2.21);
            ${fittedJacket ? "irradiance *= 1.+.46*vSleeveFold; reflectedLight.directDiffuse *= 1.+.26*min(0.,vSleeveFold);" : ""}
          #endif
          #include <lights_fragment_end>`
        );
      }
      shader.uniforms.uJacquard = { value: portrait.suiting.jacquard };
      shader.uniforms.uWool = { value: portrait.suiting.albedo };
      shader.uniforms.uNap = { value: portrait.suiting.roughness };
      shader.uniforms.uWeave = { value: portrait.suiting.normal };
      // 型紙の縦横に沿って法線を回す。袖の曲げやラペルの反転にも追従する。
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <normal_fragment_maps>",
        `
        #include <normal_fragment_maps>
        vec3 dx = dFdx(-vViewPosition), dy=dFdy(-vViewPosition);
        vec3 sx=cross(dy,normal), sy=cross(normal,dx);
        vec2 du=dFdx(clothUV), dv=dFdy(clothUV);
        vec3 warp=sx*du.x+sy*dv.x, weft=sx*du.y+sy*dv.y;
        float density=inversesqrt(max(1e-17,max(dot(warp,warp),dot(weft,weft))));
        vec2 slopes=texture2D(uWeave,clothUV).xy*2.-1.;
        ${merino ? "slopes *= step(-.5,vCut.z);" : ""}
        normal=normalize(normal+${skirt ? ".645" : twill ? "(.45-.22*fuzz)" : ".81"}*faceDirection*density*(warp*slopes.x+weft*slopes.y));
      `
      );
    };
  }
  return material;
}

function studioBlouse(color: THREE.Color, texture: THREE.Data3DTexture) {
  const satin = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.498,
    specularIntensity: 0.34,
    anisotropy: 0.42,
    sheen: 0.23,
    sheenRoughness: 0.61,
    sheenColor: new THREE.Color("#bfdcff"),
    side: THREE.DoubleSide,
  });
  satin.defines = { ...satin.defines, USE_UV: "" };
  const micSeat = new THREE.Vector3();
  satin.userData.micSeat = micSeat;
  addDetail(satin, {
    texture,
    period: 0.038,
    space: "rest",
    dynamicNormals: true,
    uniforms: { uMicSeat: { value: micSeat }, uSleeveColor: { value: new THREE.Color("#79a2d4") } },
    declarations: /* glsl */ `
      uniform vec3 uMicSeat;
      uniform vec3 uSleeveColor;
      varying vec4 vSleeve;
      // 襟とカフスの座標を先に混ぜると、肩の補間区間にも架空の縫い目ができる。
      vec2 stitching(vec2 seamAt, vec2 rows) {
        vec2 distanceToRow = abs(seamAt.y-rows);
        float line = min(distanceToRow.x,distanceToRow.y);
        float width = max(.00017,fwidth(seamAt.y));
        float piping = 1.-smoothstep(.00019,.00066+width,line);
        float stitch = piping*smoothstep(.1,.3,fract(seamAt.x*386.))*(1.-smoothstep(.0004,.0016,width));
        return vec2(piping,stitch);
      }
    `,
    color: /* glsl */ `
      vec3 cut = vDetailPos * .038;
      float sleeve = smoothstep(0.,1.,vSleeve.x);
      // 背面に回ったときも前身頃と同じ反射を返すと、映像より背中だけ白く浮く。
      float center = mix(-.022,.011,smoothstep(.753,1.055,cut.y));
      float backPanel = 1.-smoothstep(-.08,.073,cut.z-center);
      vec3 bodice = diffuseColor.rgb*mix(vec3(.958,.933,.966),vec3(.507,.534,.537),backPanel);
      float rearGather = .412*(1.-smoothstep(.788,.85,cut.y))+.209*smoothstep(.91,.976,cut.y);
      float sideFill = 4.*backPanel*(1.-backPanel);
      bodice *= 1.+rearGather*backPanel+.13*sideFill;
      float collar = smoothstep(1.005,1.051,cut.y)*(1.-smoothstep(.063,.108,abs(cut.x)));
      float theta = atan(cut.x,cut.z-.011);
      float edge = smoothstep(1.0558,1.066,cut.y);
      float pinch = 1.02*sin(3.*theta)+.76*cos(7.*theta+.2)-.39*sin(11.*theta-.7);
      float ruffle = cos(29.*theta+pinch+edge*(.59*sin(5.*theta)-.38*cos(9.*theta)));
      float stand = edge*ruffle*(1.-smoothstep(.04,.14,fwidth(theta)));
      // 薄い折り返しの縁だけが光を拾う。襟全体の反射を強めると厚く見える。
      float hem = smoothstep(1.062,1.068,cut.y+.0012*ruffle);
      bodice *= 1.-collar*(.215-.067*backPanel)+.196*stand+.145*hem;

      // 襟ぐりの下からほどける細いひだ。布を横切る反復模様にならないよう、
      // 縫い目から遠ざかるほど間隔を広げ、身頃の中央で消す。
      float fall = 1.-smoothstep(.857,1.035,cut.y);
      float phase = 29.*theta+pinch+fall*(1.2*cos(4.*theta+.3)-1.7*sin(2.*theta));
      float fan = (1.-sleeve)*(1.-backPanel)*(1.-smoothstep(.49,1.33,abs(theta)))*
                  (1.-smoothstep(1.019,1.047,cut.y))*smoothstep(.829,.996,cut.y)
                  *(1.-smoothstep(1.05,3.14,fwidth(phase)));
      float ripple = fan*(cos(phase)-.29*cos(2.*phase-.6))*(.63+.28*sin(11.*theta)+.17*cos(5.*theta+1.3));
      // ギャザーの山では光を拾い、隣のひだの影では拡散反射も弱くなる。
      bodice *= 1.+.165*ripple;

      // 袖の周方向は単位円上で補間。角度のままでは筒の継ぎ目で表裏が逆転する。
      float phi = atan(vSleeve.z,vSleeve.y+1.e-6);
      float backSleeve = 1.-smoothstep(-.93,.85,cos(phi)-.36*sin(phi));
      float ring = 56.*vUv.y;
      // 型紙上で袖ぐりを一周する。身頃との継ぎ目ではひだと一緒に減衰させる。
      float dome = smoothstep(.016,.223,vSleeve.x)*smoothstep(.067,.83,-sin(phi-.17453));
      float capRow = ring-3.97-1.12*smoothstep(.1,.78,abs(cos(phi-.17453)));
      float seamShade = exp(-pow(abs(capRow)/.57,2.))*dome;
      float seamEdge = exp(-pow(abs(capRow-1.67)/.39,2.))*dome;
      // 袖下は肩の山と同じ幅の折り返しを持たない。脇側の一本分だけ、
      // 縫い代の落ち込みと、その外側で光を拾う細い縁に分ける。
      float armhole = ring-4.9-.68*cos(phi-.17453)-.13*sin(5.*phi);
      float lower = (1.-smoothstep(-.59,.71,-sin(phi-.17453))) * smoothstep(.04,.18,vSleeve.x);
      float seamWidth = clamp(fwidth(armhole),.18,1.6);
      float underSeam = lower*(1.-smoothstep(.061,.15+seamWidth,abs(armhole)))*min(1.,.32/seamWidth);
      float welt = lower*exp(-pow(abs(armhole-.57)/.42,2.));
      seamShade += .53*underSeam;
      seamEdge += .44*welt;
      // ギャザーは袖山の縫い目から身頃と反対側へ広がり、2〜3 cmでほどける。
      // 高さをメッシュだけで付けると上腕の輪郭に山が並ぶ。
      float grain = 18.*phi + .39*capRow + 1.44*sin(7.*phi+.095*capRow) + .74*cos(11.*phi);
      float capPleat = dome * smoothstep(.18,.87,-sin(phi-.17453)) * exp(-pow(abs(capRow-2.4)/2.07,2.)) * (1.-smoothstep(.96,3.14,fwidth(grain)));
      float ribs = capPleat * (sin(grain)-.4*cos(2.*grain));
      float cuffYarn = 1.-smoothstep(.012,.027,fwidth(phi));
      float capThread = seamEdge*cuffYarn*smoothstep(-.4,.45,sin(115.*phi));
      float cuff = exp(-pow(abs(ring-46.)/5.6,2.))*(1.-smoothstep(46.,49.,ring));
      float pleat = sin(10.*phi+.72*sin(phi)+.17*ring+.68*cos(3.*phi)+.49);
      float tuck = cuff*pleat*(1.-smoothstep(.126,.465,length(fwidth(vSleeve.yz))));
      // 袖のUVに固定すると腕を下ろしても白い筋が残るので、変形後の法線で光を拾う。
      vec3 sleeveNormal = normalize(vNormal);
      float up = transformDirectionByInverseViewMatrix(sleeveNormal, viewMatrix).y;
      float lipShade = dome*exp(-pow(abs(ring-9.32)/.88,2.))*(1.-smoothstep(.03,.86,up));
      float grazing = 1.-abs(dot(sleeveNormal, normalize(vViewPosition)));
      // 三角形ごとの曲率は段状の陰を作るため、谷では生地の向きと透過光を使う。
      // 袖の上端のフレネル反射は斜めから見た薄い縁に限る。
      // 手前を向いたひだにも足すと、白い帯で折り目が消える。
      float rim = smoothstep(.69,.99,up)*(.051+.949*smoothstep(.42,.89,grazing));
      vec3 arm = uSleeveColor*vec3(1.286,1.225,1.176)*(1.+.35*tuck-.137*cuff)
                  *mix(vec3(1.),vec3(.817,.811,.819),backSleeve)*(.719-.164*up);
      arm += vec3(.146,.205,.384)*rim*(.97+.22*(detail.b-.49));
      arm *= 1.+.059*up+.34*backSleeve*(1.-backSleeve);

      float gather = mix(stand,tuck,sleeve);
      float back = mix(backPanel,backSleeve,sleeve);
      vec2 seam = mix(stitching(vec2(.056*theta,cut.y),vec2(1.0441,1.0566)),
                      stitching(vUv*vec2(.229,.468),vec2(.412,.463)),sleeve);
      // 経糸・緯糸と3Dテクスチャの毛羽は、肩や脇のUVをまたいで同じ変形前座標を使う。
      vec2 thread = vec2(cut.x+cut.z*.8, cut.y-.3*cut.x)*1470.;
      // 綾目は斜めの位相が基準。二軸の最大値だけでは肩の曲面に干渉縞が出る。
      float along = thread.x+.57*thread.y;
      float span = fwidth(thread.x)+fwidth(thread.y);
      float glint = sin(6.283*along)*(1.-smoothstep(.102,.278,max(fwidth(along),.68*span)));
      float crossYarn = sin(6.283*thread.y)*sin(6.283*thread.x)*(1.-smoothstep(.18,.45,span));
      // ウールの低周波の染めむらを明度と光沢の両方に重ねると、薄い袖に
      // 斑点が浮く。綾目は高さに残し、毛羽と染料の影響を別に弱める。
      float fuzz = (detail.g-.5)*(1.-.33*sleeve);
      float dye = (detail.b-.49)*(1.-.72*sleeve);
      float warp = .052*glint+.046*crossYarn+.53*fuzz+(.29-.074*sleeve)*(detail.r-.5)+.17*dye;
      diffuseColor.rgb = mix(bodice,arm,sleeve)*(1.+warp)*(1.-.23*seam.x+.28*seam.y-.203*seamShade+.137*seamEdge+.102*capThread+.132*ribs-.168*lipShade);
      diffuseColor.rgb *= 1.+.22*vSleeve.w+.24*min(0.,vSleeve.w);
      float yarn = .082*glint+.074*crossYarn+.72*(detail.a-.5);
      detail.a = .5+(1.-.55*sleeve)*yarn+.78*mix(.22*stand,.15*tuck,sleeve)
                 +.41*ripple+.31*ribs-.14*underSeam+.096*welt+.27*fuzz+.23*seam.y-.10*seam.x;
      // 広いスタジオの影マップでは数 mm のクリップの陰が消える。
      // 留め具の下だけに、押さえ跡と、布から離れるコードの柔らかい影を残す。
      vec3 pin = (cut-uMicSeat)*1000.;
      float micShade = 0.;
      if (dot(pin,pin)<1600.) {
        vec2 at = mat2(.9925,-.122,.122,.9925)*pin.xy;
        vec2 jaw = at-vec2(clamp(at.x,-9.,7.),-.85);
        vec2 pad = at-vec2(5.3,9.6);
        float loop = length(at-vec2(.95,-6.27))-6.83;
        float slack = exp(-loop*loop*.19)*(1.-smoothstep(-5.,-2.,at.y));
        float crease = exp(-.136*dot(jaw,jaw));
        float draw = 1.-smoothstep(3.,31.,abs(at.y));
        float dx = at.x+7.33+.19*at.y+.25*abs(at.y);
        float sweep = dx-.83*abs(at.y)-2.12;
        float tension = exp(-.065*sweep*sweep)*draw;
        float grasp = exp(-.14*dx*dx)*draw;
        float trough = exp(-.28*(dx-2.45)*(dx-2.45))*draw;
        micShade = .42*crease+.20*exp(-.043*dot(jaw,jaw))+.19*exp(-.049*dot(pad,pad))+.12*slack+.29*trough-.07*grasp+.11*tension;
        detail.a += 8.8*grasp-2.4*trough-2.65*tension-2.47*crease;
      }
      float edgeCloth = sleeve*smoothstep(53.74,53.98,ring);
      float edgeWear = 1.-smoothstep(.04,.93,ring-54.);
      float cuffRow = cuffYarn*exp(-abs(ring-53.75)*35.)*(1.-smoothstep(.06,.21,fwidth(ring)));
      float edgeThread = smoothstep(-.72,.04,cos(67.*phi));
      diffuseColor.rgb *= (1.-edgeCloth*(.25-.37*edgeWear)) * (1.-cuffRow*(.22-.36*edgeThread));
      detail.a += .166*edgeCloth*edgeWear-.21*cuffRow*(1.-edgeThread);
      float elbow = sleeve*(1.-smoothstep(3.,11.,abs(ring-32.)));`,
    roughness: `roughnessFactor = clamp(roughnessFactor+.049*sleeve+.078*back-.056*gather-.067*ripple
                  +.042*elbow-.029*cuff+.052*dome*(1.-smoothstep(6.,14.,ring))-.094*ribs-.22*warp+.27*fuzz+.48*dye,.32,.73);`,
    lighting: /* glsl */ `
      // 背中に色を焼き込むと、振り向いたとき正面照明で灰色に見える。
      // 繊維の地色を除いた入射光の比率から、青い縁取りを受ける面だけ
      // 青の過飽和を抑える。背面を常に補正すると、振り向いたときに色が抜ける。
      vec3 clothLight = reflectedLight.directDiffuse+reflectedLight.indirectDiffuse;
      float redLight = clothLight.r*diffuseColor.b;
      float blueLight = clothLight.b*diffuseColor.r;
      float rimBlue = smoothstep(.105,.43,(blueLight-redLight)/max(.0001,redLight+blueLight));
      outgoingLight += clothLight*rimBlue*vec3(.516,.043,-.333);
      outgoingLight *= 1.-micShade;`,
    bump: 0.0002,
  });
  const applyDetail = satin.onBeforeCompile;
  satin.onBeforeCompile = (shader, renderer) => {
    applyDetail.call(satin, shader, renderer);
    shader.vertexShader =
      "attribute vec4 _cloth; attribute float sleeveFold; varying vec4 vSleeve;\n" +
      shader.vertexShader.replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        float azimuth = 6.2831853*uv.x*_cloth.y;
        vSleeve = vec4(_cloth.x,cos(azimuth),sin(azimuth),sleeveFold);`
      );
    // 身頃のUVはゼロ。肩から袖先までの経糸を変形後の面に沿わせないと、
    // 挙手したとき光沢だけが縦に残ってしまう。
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_physical_fragment>",
      `#if defined(USE_ANISOTROPY) && !defined(USE_TANGENT)
        mat3 grainAxis = getTangentFrame(-vViewPosition,normal,vec2(-cut.y,.468*vUv.y));
        vec3 yarnAxis = mix(grainAxis[0],grainAxis[1],sleeve);
        vec3 across = abs(normal.y)<.92 ? vec3(0.,1.,0.) : vec3(1.,0.,0.);
        tbn[0] = normalize(dot(yarnAxis,yarnAxis)<1.e-6 ? cross(normal,across) : yarnAxis);
        tbn[1] = cross(normal,tbn[0]);
      #endif
      #include <lights_physical_fragment>
      // 袖ぐりは異なる地の目を縫い合わせている。片側の経糸で反射を
      // 決めると、光の帯が脇の三角形の辺に沿って不連続になる。
      #ifdef USE_ANISOTROPY
        float join = smoothstep(.096,.152,abs(cut.x))*(1.-smoothstep(12.,23.,ring));
        material.anisotropy *= 1.-join;
        material.alphaT = mix(material.alphaT,pow2(material.roughness),join);
      #endif
      // 脇から引かれたしわは、谷の側ほど反射する光源の範囲が狭くなる。
      float satinReflection = (1.+.47*min(0.,vSleeve.w))*mix(.86,.71+.22*cuff,sleeve)*(1.+.62*warp-.28*fuzz);
      material.specularColor *= satinReflection;
      material.specularColorBlended *= satinReflection;
      material.specularF90 *= satinReflection;
      #ifdef USE_SHEEN
        material.sheenColor *= 1.+.48*min(0.,vSleeve.w);
        material.sheenRoughness = mix(material.sheenRoughness,.54,sleeve)+.041*elbow+.19*fuzz;
      #endif`
    );
  };
  return directLight(
    satin,
    /* glsl */ `
    // 薄い袖では表側から入った光が袖下へ届く。環境光の加算では
    // 影の中でも明るくなるため、各光源の遮蔽と角度を使う。
    float sleeve = smoothstep(0.,1.,vSleeve.x);
    float wrap = saturate((cosine+.48)/1.48)-saturate(cosine);
    float behind = smoothstep(.1,.88,-cosine);
    float through = smoothstep(.024,.48,abs(cosine));
    float scattering = mix(.255,.212+.137*through,sleeve)*wrap + mix(.066,.122,sleeve)*behind;
    float facing = abs(dot(n,v));
    float grazing = smoothstep(.033,.397,1.-facing)*(.58+.42*smoothstep(.21,.59,facing));
    float neckline = smoothstep(1.003,1.044,vDetailPos.y*.038)*(1.-sleeve);
    grazing *= 1.-.517*neckline;
    float sheen = mix(.58,.31,sleeve) * grazing * saturate(cosine+.43);
    reflected.directDiffuse += light.color * surface.diffuseColor * RECIPROCAL_PI *
      (vec3(1.29,1.,.95)*scattering + sheen);

    #ifdef USE_ANISOTROPY
      // サテンの経糸が拾う帯状の反射。面の向きに合わせ、風でたわむひだを追う。
      vec3 h = normalize(v + light.direction);
      float along = dot(h,surface.anisotropyT);
      float across = dot(h,surface.anisotropyB);
      float alignment = surface.anisotropy*10.;
      float lobe = exp(-((11.-alignment)*along*along + (11.+alignment)*across*across));
      float front = smoothstep(-.07,.07,vDetailPos.z*.038);
      // 背中ではハイライトの帯が広がりやすい。平織りの拡散光を残し、
      // 織り糸の向きが揃った山だけに細い光沢を残す。
      float bodice = mix(.013+.034*grazing,.065+.096*grazing,front)*(1.-.46*neckline);
      reflected.directSpecular += light.color * vec3(.61,.94,1.) * lobe *
        saturate(cosine) * mix(bodice,.012,sleeve);
    #endif
  `
  );
}

export function personMaterial(
  role: Person,
  { geometry, color, materialName: name }: ModelPart,
  portrait: Portrait,
  detail: Detail
): THREE.Material | null {
  const crew = role === "AD";
  if (crew) {
    const equipment = equipmentMaterial(name, color, portrait.skin, detail);
    if (equipment) return equipment;
  }
  const { skin } = registration[role];
  const blouse = name === "StudioBlouse";
  if (blouse) return studioBlouse(color, detail.wool);
  if (tailoring.has(name)) return fabric(role, name, color, portrait, detail.wool);
  const face = name === "Face";
  const locks = name === "HairLocks";
  const hair = locks || name === "HairM" || name === "HairF";
  const flesh = name === "Skin";
  if (name === "Fibers") return fibers(role, portrait.lamps);
  if (name === "Clip") {
    if (role === "AnchorF")
      return new THREE.MeshStandardMaterial({ color: "#515259", metalness: 0.6, roughness: 0.365 });
    const lapel = role === "AnchorM";
    return new THREE.MeshStandardMaterial({
      color: lapel ? "#39383e" : color,
      metalness: 0.72,
      roughness: lapel ? 0.41 : 0.28,
    });
  }
  const oral = name === "MouthInner" || name === "Teeth";
  if (oral) return oralMaterial(role, name === "Teeth", detail.skin, portrait.lamps);
  if (name === "Cornea") return cornea(role, portrait);
  const lashes = name === "Lashes";
  if (lashes) return lashMaterial();
  if (name === "Gold") return new THREE.MeshPhysicalMaterial({ color, metalness: 0.82, roughness: 0.28 });
  if (name === "BaseLayer") {
    const sock = new THREE.Color(role === "AnchorF" ? "#aa806d" : "#211f26");
    const base =
      role === "AnchorF"
        ? new THREE.MeshPhysicalMaterial({
            color,
            roughness: 0.72,
            sheen: 0.18,
            sheenColor: new THREE.Color("#ad8d7f"),
            sheenRoughness: 0.65,
          })
        : new THREE.MeshStandardMaterial({ color, roughness: 0.92 });
    return addDetail(base, {
      texture: detail.wool,
      period: 0.042,
      space: "object",
      uniforms: { uSock: { value: sock } },
      declarations: "uniform vec3 uSock;",
      color:
        role === "AnchorF"
          ? `vec3 stocking=vDetailPos*.042;
             vec2 loop=vec2(stocking.x+.45*stocking.z,stocking.y)*1410.;
             float resolved=1.-smoothstep(.16,.64,max(fwidth(loop.x),fwidth(loop.y)));
             float knit=resolved*sin(6.283*loop.x)*cos(6.283*loop.y+sin(6.283*loop.x));
             float ankle=exp(-pow(abs(stocking.y-.123)/.031,2.));
             vec3 hose=uSock*(.93+.14*detail.r+.065*knit-.085*ankle);
             diffuseColor.rgb=mix(hose,diffuseColor.rgb,smoothstep(.517,.55,stocking.y));
             detail.a+=.13*knit;
             // 裾の落ち影が脛を横切ると段差に見える。膝と履き口の接触影を
             // 残し、離れたふくらはぎでは光源の広がりに合わせて半影を広げる。
             float calf = smoothstep(.145,.28,stocking.y) * (1.-smoothstep(.31,.448,stocking.y));
             float spread = 1. + 2.15*calf;
             // 一律に弱めると、半影が狭いときまで裾と脚が離れて見える。
             // 元のPCFの面積に応じて弱め、広い光でも落ち影を残す。
             #define getShadow(m,s,p,b,r,c) getShadow(m,s,(p)*(1.-clamp(.056*(r)*(r),.32,.81)*calf),b,(r)*spread,c)
             `
          : "diffuseColor.rgb = mix(uSock,diffuseColor.rgb,smoothstep(.18,.21,vDetailPos.y*.042));",
      bump: 0.00015,
    });
  }
  if (name === "Rubber")
    return addDetail(new THREE.MeshStandardMaterial({ color, roughness: 0.86 }), {
      texture: detail.wool,
      period: 0.028,
      space: "object",
      color: /* glsl */ `
        vec3 sole = vDetailPos*.028;
        float arc = 1.-smoothstep(.008,.015,sole.y);
        float tread = .5+.5*cos(sole.z*706.+120.*abs(sole.x));
        float grip = 1.-smoothstep(.002,.008,fwidth(sole.z));
        float groove = 1.-smoothstep(.0004,.0012,abs(sole.y-.0054));
        diffuseColor.rgb *= .88+.24*(detail.r-.5)-arc*(.29+.104*grip*tread)-.26*groove;
        detail.a += .19*groove - .22*arc*tread*grip;`,
      bump: 0.00024,
    });
  const binding = role === "AD" && name === "Welt";
  if (binding) return new THREE.MeshStandardMaterial({ color: "#47494d", roughness: 0.78 });
  if (name === "Sneakers")
    return addDetail(new THREE.MeshPhysicalMaterial({ color, roughness: 0.78, sheen: 0.28, sheenColor: color }), {
      texture: detail.wool,
      period: 0.052,
      space: "object",
      bump: 0.0003,
      color: "diffuseColor.rgb *= .96+.53*(detail.g-.5)+.45*(detail.r-.5);",
    });
  if (name === "Shoes") {
    return addDetail(
      new THREE.MeshPhysicalMaterial({
        color: role === "AnchorF" ? "#b99786" : color,
        roughness: role === "AnchorF" ? 0.41 : 0.415,
        clearcoat: role === "AnchorF" ? 0.39 : 0.22,
        clearcoatRoughness: role === "AnchorF" ? 0.287 : 0.31,
        side: THREE.DoubleSide,
      }),
      {
        texture: detail.skin,
        period: 0.022,
        space: "object",
        bump: 0.0001,
        color:
          role === "AnchorF"
            ? `
          vec3 leather = vDetailPos*.022;
          float back = 1.-smoothstep(.352,.418,leather.z);
          float shine = 1.-abs(dot(normalize(vNormal),normalize(vViewPosition)));
          float lift = back*(1.-smoothstep(.0031,.00365,leather.y));
          diffuseColor.rgb *= .849+.247*smoothstep(.017,.072,leather.y)+.353*back+.157*shine;
          diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.071,.046,.034),lift);
        `
            : `
          vec3 leather = vDetailPos*.022;
          float vamp = smoothstep(.458,.50,leather.z)*(1.-smoothstep(.515,.54,leather.z));
          float cap = smoothstep(.537,.546,leather.z);
          float grain = .3*detail.g+.7*detail.b-.48;
          diffuseColor.rgb *= .89+.32*grain+.19*cap+.11*vamp;`,
        roughness:
          role === "AnchorF"
            ? "roughnessFactor += .14*(detail.g-.5);"
            : "roughnessFactor += .21*(detail.g-.5)+.07*vamp-.083*cap;",
      }
    );
  }
  if (name === "Hosiery")
    return new THREE.MeshStandardMaterial({
      color: role === "AnchorF" ? "#a77966" : "#211f26",
      roughness: 0.92,
      side: THREE.DoubleSide,
    });
  const buckle = name === "Buckle";
  if (buckle)
    return new THREE.MeshStandardMaterial({
      color: color.clone().lerp(new THREE.Color("#e4c396"), 0.19),
      metalness: 0.78,
      roughness: 0.3,
    });
  const belt = name === "Belt";
  if (belt)
    return addDetail(
      new THREE.MeshPhysicalMaterial({ color, roughness: 0.48, clearcoat: 0.21, clearcoatRoughness: 0.44 }),
      {
        texture: detail.wool,
        period: 0.024,
        space: "object",
        color: /* glsl */ `
          vec3 leather = vDetailPos*.024;
          vec2 loop = vec2(leather.x/.147,(leather.z+.022)/.104);
          float depth = leather.y + .003 * loop.y - .61025;
          float piping = exp(-1600.*abs(abs(depth)-.0124));
          float needle = 1.-smoothstep(.00045,.0025,length(fwidth(leather)));
          float stitch = .5+.5*cos(298.*atan(loop.x,loop.y));
          diffuseColor.rgb *= .94 + .47*(detail.r-.48) + piping*(.07+.74*needle*stitch);
          detail.a += piping*(.16*needle*stitch-.04);`,
        bump: 0.00013,
      }
    );
  const edging = role === "AnchorM" && (name === "Welt" || name === "Outsole");
  if (edging)
    return new THREE.MeshPhysicalMaterial({
      color: name === "Welt" ? "#221c19" : "#17161a",
      roughness: name === "Welt" ? 0.56 : 0.78,
      specularIntensity: name === "Welt" ? 0.41 : 0.25,
      side: THREE.DoubleSide,
    });
  if (name === "Welt" || name === "Lace" || name === "Outsole")
    return new THREE.MeshStandardMaterial({
      color: role === "AnchorF" ? (name === "Welt" ? "#b7927d" : "#725042") : color,
      roughness: name === "Welt" ? 0.49 : 0.76,
      side: THREE.DoubleSide,
    });
  if (name === "Mic") {
    if (role === "AnchorF") {
      const shield = new THREE.MeshPhysicalMaterial({
        color: "#323135",
        roughness: 0.9,
        ior: 1.35,
        specularIntensity: 0.21,
      });
      return addDetail(shield, {
        texture: detail.wool,
        period: 0.015,
        space: "object",
        color: `float porous = smoothstep(.005,.006,vDetailPos.y*.015);
                diffuseColor.rgb *= .58+porous*.48+1.6*porous*(detail.r-.48);
                detail.a = mix(.5,detail.g,porous);`,
        bump: 0.00019,
      });
    }
    const foam = new THREE.MeshStandardMaterial({ color, roughness: 0.76 });
    if (role !== "AnchorM") return foam;
    return addDetail(foam, {
      texture: detail.wool,
      period: 0.015,
      space: "object",
      color: "diffuseColor.rgb *= .95 + 1.2*(detail.r-.48);",
      bump: 0.00024,
    });
  }
  if (flesh) {
    const hands = new THREE.MeshPhysicalMaterial({ color: skin, roughness: 0.6, ior: 1.4 });
    hands.defines = { ...hands.defines, USE_UV: "" };
    if (crew) hands.defines.NEWS_CREW_SKIN = "";
    const material = directLight(
      addDetail(hands, {
        texture: detail.skin,
        period: 0.021,
        space: crew ? "rest" : "object",
        dynamicNormals: crew,
        uniforms: {
          ...imageUniforms(role, portrait),
          uPalmVariation: { value: role === "AnchorF" ? -1 : role === "AD" ? 1 : 0 },
        },
        declarations: faceViews + palmPattern + (crew ? armPattern : "varying float vSleeveReach;"),
        color: `
        float nail = nailPlate(vUv.x);
        float palm = smoothstep(.035,.59,vPalm.z)*smoothstep(-14.,7.,vPalm.y)*(1.-nail);
        float fold = saturate(-vUv.x)*(.64+.36*uClose.w)*(1.-.68*palm);
        float joint = vUv.y;
        vec3 p = vDetailPos*.021;
        // 頬の色だけを平均化して合わせる。写真を腕に投影すると細部が伸びて帯になる。
        vec3 cheek = textureLod(uSkinMap,vec2(.655,.464),4.6).rgb;
        // 動画の左右の手の平均を使う。左右別の色を固定すると、振り向いたとき光の向きが逆になる。
        float subHand = max(0.,-uPalmVariation);
        vec3 skinBalance = mix(vec3(.84,.77,.76),vec3(.756,.853,1.058),subHand);
        vec3 hand = mix(diffuseColor.rgb,cheek,.48)*skinBalance;
        vec3 dermis = texture(uDetail, vDetailPos*.346+vec3(.23,.61,.08)).rgb;
        float pixel = 1000.*max(length(dFdx(p)),length(dFdy(p)));
        float fine = (1.-smoothstep(.23,.79,pixel))*(1.-nail);
        // 粗い血色と同じ軸に毛穴を並べると手首の曲面に格子が見える。
        const mat3 axes = mat3(.36,-.48,.8, .8,.6,0., -.48,.64,.6);
        vec3 warp = vec3(detail.r,detail.b,dermis.b)-.5;
        vec3 grain = texture(uDetail,axes*vDetailPos*6.45+13.7*warp).rgb;
        float blood = dermis.r-.5+.51*(detail.b-.5);
        ${
          crew
            ? `// 手首では肘の内外を示す成分がゼロになるため、肘からの距離も使って前腕を選ぶ。
        float arm = smoothstep(2.,20.,length(vArm*vec3(1.,.12,1.)));
        float fingers = smoothstep(0.,1.,dot(vPalm.xyz,vPalm.xyz));
        arm = max(arm,fingers*(1.-smoothstep(2.,45.,vPalm.y)));
        vec4 tissue = texture(uDetail,axes*vDetailPos*3.07+5.1*warp.yzx);
        blood = mix(blood,.23*blood+.28*(tissue.b-.5),arm);
        detail.r = mix(detail.r,.5+.42*(tissue.r-.5)+.21*(detail.b-.5),arm);
        detail.a = mix(detail.a,.5,.56*arm);
        // 手首側で armMap.z がゼロに変わる頂点列より先に、肘の内外の色差を減らす。
        float volar = smoothstep(-25.,26.,vArm.z*(1.-smoothstep(125.,168.,vArm.y)))-.78;
        vec3 tint = vec3(.047,.067,.091)*volar+vec3(.38,.54,.63)*(.37*(dermis.b-.5)+.4*(tissue.r-.5));
        vec2 flow = .58*(dermis.rb-.5)+.42*(tissue.br-.5);
        tint += vec3(.86,-.29,-.73)*flow.x+vec3(-.49,.21,.8)*flow.y;
        // 手首でテクスチャを切り替えると生地の継ぎ目のような段差が見える。
        float surface = max(arm,fingers)*(1.-nail)*(1.-.70*palm);
        float sun = surface*(.76-.15*volar*arm);
        float poreSpan = surface*(1.-smoothstep(.39,1.24,pixel));
        float flush = .32*(tissue.r-.5)+.13*(tissue.b-.5);
        float density = smoothstep(.464,.546,dermis.b+.51*(detail.r-.5));
        float forearm = exposedForearm();
        float mottling = forearm*(.31*flow.x+.23*flow.y+.019*(density-.5));
        hand *= 1.+mottling;
        detail.a += .23*mottling;
        float follicle = (1.-smoothstep(.404,.497,tissue.g))*(.17+.71*density);
        // 毛穴だけで凹凸を強めると鳥肌に見える。皮溝は深さの違う二つの連続な等高線で作る。
        vec2 whorl = 32.*(tissue.rb-.5)+7.*(grain.br-.5)+6.*(dermis.br-.5);
        vec2 width = .145+.58*fwidth(whorl);
        vec2 ridge = .126/width*(1.-smoothstep(.13*width,width,abs(whorl)));
        float crease = max(ridge.x,.71*ridge.y)-.118;
        float dorsal = smoothstep(.03,.74,-vPalm.z)*(1.-nail);
        crease *= .86+.31*dorsal;
        hand *= 1.+arm*tint - vec3(.046,.028,.024)*sun
          + poreSpan*(vec3(.50,.61,.68)*flush-.047*follicle-.041*crease);
        detail.a += poreSpan*(.06*flush-.024*follicle-.061*crease);
        detail.b += arm*(.81*flow.x+.014)-.099*dorsal+poreSpan*(.41*flush+.073*follicle+.238*crease);
        // 皮溝の細かな起伏は先に消す。遠景で毛孔と同じ強さまで残すと、動く腕がざらつく。
        float reveal = surface*(.75+.25*arm)*(1.-smoothstep(.15,.79,pixel));
        fine *= 1.-arm;
        if (reveal > 0.) {
          vec3 base = armCell(axes*p*747.+6.9*warp.zxy);
          vec3 ridges = armCell(axes*p.zxy*1163.+8.2*warp.xyz)*(1.-smoothstep(.10,.39,pixel));
          float grooves = .030*base.z+.021*ridges.z;
          float cavities = (.23+.62*density)*(base.y+.34*ridges.y);
          hand *= 1.+reveal*(.093*base.x+.69*grooves-.033*cavities);
          detail.a += reveal*(.042*base.x+.011*ridges.x+grooves-.029*cavities);
          detail.b += reveal*(.24*base.x+.095*cavities+.29*ridges.x-2.6*grooves);
        }`
            : ""
        }
        float relief = fine*(grain.b-.5);
        float pores = fine*(1.-smoothstep(.37,.50,grain.g))*(1.-palm);
        hand *= 1.+blood*vec3(.37,1.28,1.6)+.75*(detail.r-.5)
                +fine*.89*(grain.r-.5)+.54*relief-.092*pores;
        detail.a += .24*relief-.094*pores-.18*fold;
        detail.b += 1.12*relief+.071*pores;
        hand *= 1.-.14*fold-joint*vec3(.0,.109,.106);
        palmSkin(hand,detail,palm);
        // 指の関節と先に残る赤みは、手首や爪まで広げると手全体が赤くなる。
        float fingerMask = max(smoothstep(36.,46.,vPalm.x),smoothstep(78.,92.,vPalm.y));
        float tip = fingerMask*smoothstep(2.,2.43,vPalm.w);
        float fingerFlush = subHand*(1.-nail)*saturate(.81*joint+.74*tip+.66*fold);
        hand *= 1.+vec3(.061,-.111,-.142)*fingerFlush;
        detail.b += .13*fingerFlush+.109*subHand*(1.-nail)*smoothstep(.08,.68,-vPalm.z);
        ${crew ? "elbowSkin(hand,detail);" : ""}
        float shadow = 1.-(.29-.19*palm)*smoothstep(.26,1.04,joint);
        // 机の上の静止座標だけで判定すると、挙手中も小指側に接触影が残る。
        float contact = (1.-step(110.,uEyeHeight))*(1.-smoothstep(.741,.778,p.y));
        contact *= 1.-smoothstep(.005,.048,abs(vHandHeight-p.y));
        shadow *= 1.-.61*contact;
        // 制服の袖丈に合わせて肘側は前腕の距離、手の甲側は手首からの距離を使う。
        ${crew ? "" : "shadow *= mix(.79+.21*smoothstep(0.,24.,vPalm.y),.68+.32*smoothstep(.912,.948,vSleeveReach),-uPalmVariation);"}
        shadeNail(hand,detail,nail,vUv.x);
        diffuseColor.rgb = hand*shadow;`,
        roughness: crew
          ? "roughnessFactor += .37*(detail.b-.5) - .238*nail - surface*(.051+.046*density);"
          : "roughnessFactor += .37*(detail.b-.5) - .238*nail;",
        lighting: crew
          ? /* glsl */ `
          // 手と前腕が重なる接線方向では、環境マップが手自身の遮蔽を含まず白い輪になる。
          float wrist = max(smoothstep(107.,208.,vArm.y),fingers*(1.-smoothstep(57.,112.,vPalm.y))*(1.-nail));
          float grazing = 1.-smoothstep(.07,.67,abs(dot(normalize(vNormal),normalize(vViewPosition))));
          outgoingLight -= .86*wrist*grazing*reflectedLight.indirectSpecular;
          // 前腕に強い反射がつながると、曲げた肘が筒状の樹脂に見える。
          float film = clamp(.71+.42*(density-.5)+.84*flow.x+.27*crease,.36,.91);
          outgoingLight -= max(.32*wrist,forearm)*film*reflectedLight.directSpecular;
          outgoingLight -= .22*forearm*(1.-wrist*grazing)*reflectedLight.indirectSpecular;`
          : /* glsl */ `
          // 逆光の手に青みが戻る。明るい指の腹まで一律に持ち上げると節の陰が消える。
          float skinShade = subHand*(1.-smoothstep(.047,.34,reflectedLight.directDiffuse.r))*(1.-nail);
          vec3 fill = min(vec3(.16),reflectedLight.indirectDiffuse*vec3(1.18,1.39,1.26));
          outgoingLight += fill*skinShade;`,
        bump: 0.00026,
      }),
      skinLight,
      skinShadow
    );
    return palmMaterial(material, crew);
  }
  const head = face || hair;
  if (!head) return null;
  const material = new THREE.MeshPhysicalMaterial(
    hair
      ? {
          color: locks ? (role === "AnchorF" ? "#775141" : "#211b19") : color,
          alphaToCoverage: true,
          roughness: 0.5,
          anisotropy: 0.56,
          specularIntensity: 0.18,
          envMapIntensity: 0.28,
          side: THREE.DoubleSide,
        }
      : {
          color: skin,
          roughness: role === "AnchorF" ? 0.532 : 0.58,
          ior: 1.4,
          specularIntensity: role === "AnchorF" ? 0.62 : 0.58,
        }
  );
  material.defines = { ...material.defines, USE_UV: "" };
  addDetail(material, {
    texture: hair ? detail.hair : detail.skin,
    period: hair ? 0.08 : 0.018,
    space: hair ? "rest" : "object",
    uniforms: {
      ...imageUniforms(role, portrait),
      ...(face ? { ...oralLights(portrait.lamps), uFilmFeatures: { value: filmFeatures } } : {}),
    },
    declarations: faceViews + (face ? faceDetail + moistSurface : ""),
    lighting: face ? lipLighting : undefined,
    color: locks ? hairColor + lockTips : hair ? hairColor + (role === "AnchorF" ? bobTips : "") : faceColor,
    roughness: hair
      ? "roughnessFactor += 0.16 * (detail.b - 0.5) + .14*smoothstep(78.,111.,p.y) + closeHair*.092;"
      : `float tZone = (1.-smoothstep(8., 28., abs(p.x))) * front;
         float skinSheen = .57*mottled+(.73+.42*grainMask)*relief+.063*pore-.044*lipLine+.42*surfaceMask*(dermis.b-.49);
         float pinnaMatte = ear*(.043+.129*smoothstep(0.,.26,earCanal));
         float lipGloss = lip*(.12-.019*sub)+.084*wet;
         roughnessFactor = clamp(roughnessFactor + (.24+.68*sub)*(detail.b-.5) - lipGloss - .08*tZone - fine*.48 + skinSheen-localSheen+pinnaMatte, .32-.031*wet,.76);`,
    bump: hair ? 0.0001 : role === "AnchorF" ? 0.0002 : 0.0003,
  });
  if (face) {
    material.defines.USE_UV1 = "";
    if (crew) material.defines.NEWS_CREW_FACE = "";
    const applyDetail = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      applyDetail.call(material, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
         float inEar = earTissue*smoothstep(.006,.183,earCanal);
         reflectedLight.directSpecular *= 1.-.88*inEar;
         reflectedLight.indirectSpecular *= 1.-.77*inEar;
         reflectedLight.directDiffuse *= 1.-vec3(.12,.237,.36)*inEar;
         #ifdef NEWS_CREW_FACE
           // 襟足では逆光の青が強く、顔と同じ肌でも白く抜ける。暖かな主光側は残す。
           float belowHair = neck*(1.-earTissue)*(1.-smoothstep(-49.,21.,p.z));
           vec3 light = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
           float cool = belowHair*smoothstep(.235,.525,light.b/max(.02,light.r));
           // 髪全体の影を増やすと顔も沈む。毛先の下位5%を結ぶ弧から離すほど薄くする。
           float templeArc = max(0.,abs(p.x)-39.);
           float ends = 75.8-.003*p.x*p.x-.03*templeArc*templeArc;
           float fringeShade = (1.-smoothstep(-38.,-10.,p.z))*(1.-earTissue)
             *(1.-smoothstep(-5.,22.,throatHeight-ends+3.*(detail.g-.5)));
           // 直射光を足すと振り向いた時にも顎下が光る。暗い側は間接光で補う。
           float shade = max(.84*underside,neck)*(1.-earTissue)*smoothstep(-27.,19.,p.z)
             *(1.-smoothstep(.17,.66,light.r/max(.02,diffuseColor.r)));
           reflectedLight.indirectDiffuse *= 1.+vec3(.72,.78,.81)*shade;
           // 頬の色マスクは額と対称なので、目の下から顎先までの反射に限る。
           float chinSheen = front*(1.-lip)*(1.-cavity)*smoothstep(9.,23.,throatHeight)*max(cheek,chinPad);
           reflectedLight.directDiffuse *= 1.-.103*chinSheen*smoothstep(.27,.68,light.r);
           reflectedLight.indirectSpecular *= 1.-.18*chinSheen;
           reflectedLight.directSpecular *= (1.-.48*belowHair)*(1.-.75*fringeShade)*(1.-.39*chinSheen);
           reflectedLight.directDiffuse *= 1.-vec3(.18,.34,.49)*cool;
           reflectedLight.indirectDiffuse *= 1.-vec3(.11,.24,.39)*cool;
           reflectedLight.directDiffuse *= 1.-.54*fringeShade;
           reflectedLight.indirectDiffuse *= 1.-.32*fringeShade;
         #endif`
      );
      shader.vertexShader =
        "varying vec2 vAnatomy, vLid; varying float vJaw, vLipStretch;\n" +
        shader.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\nvAnatomy = uv1;").replace(
          "#include <morphtarget_vertex>",
          `#include <morphtarget_vertex>
             vLid = vec2(0.);
             vJaw = 0.;
             vLipStretch = 0.;
             #if defined(USE_MORPHTARGETS) && !defined(USE_INSTANCING_MORPH)
               // newsHead の先頭モーフは Blink。視線や首の回転を含めると閉眼位置がずれる。
               vLid = vec2((position.y-transformed.y)*1000.,morphTargetInfluences[0]);
               vJaw = morphTargetInfluences[1];
               // 唇の開閉とは別に、左右の変位を使って横引きとすぼめを見分ける。
               vLipStretch = clamp((transformed.x-position.x)*sign(position.x)*210.,-1.,1.);
             #endif`
        );
    };
  }
  if (hair) {
    const base = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      base.call(material, shader, renderer);
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        if (uClose.w<.05) {
          // ひさし状に折れた毛先の内側は、頭と外側の毛束が照明を遮る。
          float fold = ${locks ? "0." : "smoothstep(.807,.903,vUv.y)"};
          float covered = .58*sweptBrow;
          float occluded = max(max(fold*(1.-.54*sweptBrow),covered),gl_FrontFacing ? 0. : 1.);
          outgoingLight = mix(outgoingLight, vec3(.038,.019,.013)*(.74+.52*detail.r),occluded);
          // 目元で毛束の裏面に切り替わる境界は、手前の繊維からも光を受ける。
          float scatter = curtain*(1.-smoothstep(12.,48.,abs(p.y)));
          vec3 veil = vec3(.132,.072,.047)*(1.+.34*clump+.09*fine);
          outgoingLight = mix(outgoingLight,veil,.70*scatter);
          // 頬に沿う下地を透かすと肌が網目状に出る。毛先の間から戻る
          // 暖色の反射だけを加え、透けは前を横切る繊維に任せる。
          float cheek = closeHair*smoothstep(29.,66.,p.z)*smoothstep(46.,69.,abs(p.x));
          float rolled = cheek*(1.-smoothstep(23.,57.,abs(p.y+12.)))*smoothstep(.7,.93,vUv.y);
          outgoingLight += vec3(.052,.027,.017)*rolled*(1.+.6*clump+.13*fine);
          outgoingLight += vec3(.086,.044,.031)*cheekBounce;
          // 表層の束が離れた隙間でも、直下の毛束は同じ面光源を受ける。
          float arc = closeHair*smoothstep(28.,71.,p.z)*smoothstep(15.,48.,p.y)*(1.-smoothstep(78.,108.,p.y));
          vec3 fringeLight = vec3(.32,.184,.128)*(1.+.38*clump+.11*fine);
          outgoingLight = mix(outgoingLight,fringeLight,.72*arc);
          // 生え際の折り返しには額からの反射も届く。奥の束が透けると黒い線に戻る。
          float rootX = p.x-17.;
          float sweep = p.y+.88*abs(rootX)-.003*rootX*rootX-5.;
          float hairline = smoothstep(60.,83.,p.z)*smoothstep(14.,34.,p.y)*(1.-smoothstep(58.,76.,sweep+5.*clump));
          outgoingLight += hairline*(.87+.46*clump+.14*fine)*vec3(.095,.060,.044);
          float edgeGlow = hairline*(1.-smoothstep(4.,32.,abs(rootX)))*(1.-smoothstep(59.,68.,sweep+4.*clump));
          outgoingLight += edgeGlow*vec3(.108,.072,.053);
          float nape = (1.-smoothstep(-50.,72.,p.z))*(1.-smoothstep(-12.,59.,p.y));
          // 襟足の折り返しは既に遮蔽済み。外側の毛束には襟からの反射光が届く。
          float outer = smoothstep(63.,102.,length(vec2(p.x,p.z+9.)));
          outgoingLight *= 1.-.26*nape*(1.-occluded);
          outgoingLight += vec3(.036,.021,.015)*nape*outer*(.65+.81*detail.r)*(1.-.69*occluded);
          // 裾の内側に入った繊維の間から折り返しが帯状に見えるのを抑える。
          float hem = (1.-smoothstep(-54.,38.,p.z))*(1.-smoothstep(-101.,-68.,p.y));
          vec3 shadow = vec3(.045,.024,.016)*(1.+.32*clump+.073*fine);
          outgoingLight = mix(outgoingLight,shadow,.95*hem);
          float rear = smoothstep(15.,91.,-p.z);
          float shadeMask = (1.-smoothstep(8.,66.,p.y))*smoothstep(-118.,-54.,p.y);
          float sideLock = smoothstep(22.,84.,-p.x);
          outgoingLight *= 1.-shadeMask*(.19+.31*sideLock)*(1.-.51*rear);
          float lowerLight = exp(-pow(abs(p.y+98.-4.*clump)/16.,2.))*rear;
          outgoingLight += vec3(.047,.029,.019)*lowerLight*(1.+.78*clump);
          float endsLight = (1.-smoothstep(-107.,-66.,p.y-8.*clump))*smoothstep(10.,65.,p.z);
          outgoingLight += vec3(.025,.014,.008)*endsLight*(.86+.71*clump+.15*fine);
          float lowerBack = rear*(1.-smoothstep(12.,51.,p.y))*smoothstep(-108.,-63.,p.y);
          outgoingLight *= vec3(1.07,.988,.91)*(1.-.29*lowerBack);
          outgoingLight *= mix(vec3(1.),vec3(.97,.83,.74),smoothstep(67.,103.,p.y));
          outgoingLight += vec3(.052,.029,.022)*smoothstep(73.,108.,p.y);
          // 表面の束が開いた箇所は反射光も外側の毛を透過する。
          // 下地だけが照明の青をそのまま返すと、つむじから銀色の筋になる。
          float transmitted = smoothstep(.53,.88,outgoingLight.b/max(.001,outgoingLight.r));
          vec3 innerGlow = vec3(1.31,.95,.72)*dot(vec3(.213,.715,.072),outgoingLight);
          outgoingLight = mix(outgoingLight,innerGlow,transmitted);
          outgoingLight *= mix(vec3(.84,.947,1.064),vec3(1.),smoothstep(-66.,39.,p.y));
        } else {
          // 耳の上の折り返しでは外側の毛がリム光を遮る。下地まで同じ光を当てると青い帯になる。
          float temple = smoothstep(60.,75.,abs(p.x))*(1.-smoothstep(16.,40.,p.y));
          float tucked = temple*(1.-smoothstep(21.,58.,abs(p.z)));
          vec3 shield = vec3(.039,.029,.023)*(1.+.51*clump+.17*fine);
          outgoingLight = mix(outgoingLight,min(outgoingLight,shield),.87*tucked);
        }
        // 分け目では毛の間に入る光が減る。曲げた頭頂の縫い目に強い反射を出さない。
        float part = smoothstep(85.,108.,p.y) * (1.-smoothstep(13.,38.,abs(p.x)));
        vec3 rootColor = min(diffuseColor.rgb, vec3(.18,.095,.062))*.76;
        vec3 partLight = mix(min(outgoingLight, rootColor*1.7), rootColor, .72);
        outgoingLight = mix(outgoingLight, partLight, part);
        if (uClose.w<.05) {
          // 頭頂の下地は UV が放射状に集まる。分け目では左右に寝た毛の
          // 流れに沿って同じ繊維を読み、根元の減光後も細い筋を残す。
          float comb = smoothstep(-10.,31.,p.z);
          float roots = (1.-smoothstep(6.,22.+12.*comb,abs(p.x-6.)))*smoothstep(82.,99.,p.y);
          float rootSweep = p.z+(.7*comb-.09)*p.x-.009*p.x*p.x+.31*clump;
          vec3 rootUV = vec3(.164*rootSweep,.042*p.x,.037*p.y);
          // 分岐内での暗黙微分は不定になるため、ミップマップの選択に使う勾配を先に求める。
          vec3 rootDx = dFdx(rootUV);
          vec3 rootDy = dFdy(rootUV);
          if (roots > 0.) {
            vec3 threads = textureGrad(uDetail,rootUV,rootDx,rootDy).rgb;
            float rootTone = clamp(1.+2.91*(threads.r-.5)+1.12*(threads.g-.38)+.12*clump,.32,1.73);
            vec3 undercoat = vec3(.445,.232,.156)*(1.-.416*part)*rootTone;
            outgoingLight = mix(outgoingLight,undercoat,roots*(.88+.12*comb));
          }
        }
        outgoingLight = outgoingLight / (1. + (uClose.w<.05 ? 1.40 : 5.)*outgoingLight);
        #include <opaque_fragment>
      `
      );
    };
  }
  // 広い面光源による回り込み。正面写真に残った陰影を方向光で
  // 再び濃くしないよう、頬と顎の明暗差を抑える。
  const softKey = face && role === "AnchorF";
  if (softKey) {
    // 環境光と直接光に同じ陰を掛けると、小鼻や上唇の影が重なって黒くなる。
    // 首の下に回る光は毛髪と顔を含む遮蔽、口元は開閉に連動する遮蔽で減衰させる。
    const baked = geometry.hasAttribute("uv2");
    if (baked) {
      material.defines.USE_UV2 = "";
      const applyGeometry = material.onBeforeCompile;
      material.onBeforeCompile = (shader, renderer) => {
        applyGeometry.call(material, shader, renderer);
        shader.vertexShader =
          "varying vec2 vBlocked;\n" +
          shader.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\nvBlocked = uv2;");
        shader.fragmentShader =
          "varying vec2 vBlocked;\n" +
          shader.fragmentShader.replace(
            "#include <aomap_fragment>",
            `#include <aomap_fragment>
           float occlusion = vBlocked.x + .81 * max(0.,vBlocked.y-vBlocked.x);
           float lipsMoving = lip * smoothstep(.03, .45, vJaw);
           // 鼻孔の内壁は既に局所的な遮蔽を持つ。両方を全部掛ければ真っ黒になる。
           float blocked = occlusion*(1.-.86*lipsMoving)*(1.-.76*lip)*(1.-.84*inside)*(1.-.79*nose);
           blocked *= (1.-.76*alaSkin)*(1.-.52*stretch);
           vec3 ambientVisibility = 1.-vec3(.76,.84,.92)*blocked;
           reflectedLight.indirectDiffuse *= ambientVisibility;
           // 顎下と襟で遮蔽が重なる。暗い首元には回り込む光を戻し、横からの直射は保つ。
           float neckShade = throat*(1.-earTissue)*(1.-smoothstep(.18,.59,reflectedLight.directDiffuse.r));
           reflectedLight.indirectDiffuse *= 1.+vec3(.405,.468,.375)*neckShade;
           // 正面の肌には血色を残す。頬骨と鼻筋の一番強い照りだけを抑える。
           float faceSkin = (1.-lip)*(1.-neck)*(1.-cavity)*front;
           reflectedLight.indirectDiffuse *= 1.+faceSkin*vec3(.184,.141,.109);
           float keyPeak = smoothstep(.43,1.12,reflectedLight.directDiffuse.r)*(1.-lip)*(1.-neck);
           float powder = faceSkin*min(1.,cheek+line)*(1.-.76*apex);
           reflectedLight.directDiffuse *= 1.-(.264+.12*powder)*keyPeak;
           reflectedLight.directSpecular *= 1.-(.49+.28*powder)*keyPeak;
           reflectedLight.indirectSpecular *= 1.-.46*powder;
           // 顎や首の縁に反射光が白い筋としてつながるのを防ぐ。
           float facing = dot(normalize(vNormal),normalize(vViewPosition));
           float glancing = 1.-smoothstep(.065,.58,abs(facing));
           float jawRim = glancing*smoothstep(20.,49.,throatHeight)*(1.-earTissue);
           reflectedLight.directSpecular *= 1.-.77*jawRim;
           reflectedLight.indirectSpecular *= 1.-.59*jawRim;
           // 小鼻の裏側では頬から回った拡散光を足し、鼻腔の奥は暗いままにする。
           float slopeY = transformDirectionByInverseViewMatrix(normalize(vNormal),viewMatrix).y;
           float turnUnder = 1.-smoothstep(-.65,.16,slopeY);
           float lateral = smoothstep(5.,12.,abs(p.x+1.5));
           reflectedLight.indirectDiffuse *= 1.+1.52*alaSkin*turnUnder*lateral;
           // 鼻梁と小鼻は異なる方向を向く。正面の照り返しを側面まで延長しない。
           float nasalBounce = smoothstep(15.,28.,-p.y)*(1.-smoothstep(30.,37.,-p.y));
           reflectedLight.indirectDiffuse *= 1.+.51*bridgeSkin*nasalBounce*smoothstep(7.,14.,abs(bridgeX));
           // こめかみの青いリムライトが目頭と鼻梁にも回り込む。
           // 側面に入った光だけを和らげ、正面の反射と瞳の光を保つ。
           float grazingNose = bridgeSkin*(1.-smoothstep(.12,.64,facing));
           // 鼻孔の内側では鼻翼が面光源を遮る。暗い内壁の一点だけが白く光るのを抑える。
           float aperture = smoothstep(.07,.5,cavity)*smoothstep(89.,101.,p.z);
           reflectedLight.directSpecular *= (1.-.89*grazingNose)*(1.-.93*aperture);
           reflectedLight.indirectSpecular *= (1.-.69*grazingNose)*(1.-.87*aperture);
           reflectedLight.indirectSpecular *= 1.-blocked;
           reflectedLight.directDiffuse *= 1.-.42*blocked*smoothstep(64.,104.,-p.y);`
          );
        // 極小の三角形に出た鏡面反射がブルームの縮小バッファで顔全体に
        // 拡散しないよう、通常の肌の露出を超えたハイライトだけを圧縮する。
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          `float peak = max(max(outgoingLight.r,outgoingLight.g),outgoingLight.b);
           float bright = max(peak-2.,0.);
           outgoingLight *= (2.+bright/(1.+bright*.5))/max(peak,2.);
           #include <opaque_fragment>`
        );
      };
    }
    return directLight(
      material,
      faceLight +
        `
      float bounce = .199 * (1.-saturate(cosine)) * smoothstep(-.75,.14,cosine);
      // 明暗の境目では赤色光が表皮の下をより深く回り込む。正面光の露出は変えない。
      float skin = 1.-saturate(abs(vAnatomy.x)+abs(vAnatomy.y));
      float scatter = exp(-6.5*cosine*cosine)*skin;
      reflected.directDiffuse += light.color * surface.diffuseColor * RECIPROCAL_PI *
        (vec3(.99,.88,.84)*bounce+vec3(.060,.043,.032)*scatter);
      // 頬とこめかみの産毛は斜光でだけ薄く見え、唇や鼻腔には出ない。
      float grazing = pow(1.-saturate(dot(n,v)),3.);
      float velvet = grazing*saturate(cosine+.15)*skin;
      reflected.directSpecular += light.color*vec3(.021,.014,.010)*velvet;
      // 正面の頬では広く、皮脂の乗る鼻と唇では狭い二次反射になる。
      vec3 h = normalize(light.direction + v);
      float angle = 1. - saturate(dot(n, h));
      vec3 spot = vDetailPos*18. - vec3(0.,uEyeHeight,0.);
      float noseFilm = (1.-smoothstep(4.,18.,abs(spot.x)))*smoothstep(96.,110.,spot.z);
      float vermilion = smoothstep(.03,.96,vAnatomy.x);
      float oily = max(noseFilm,vermilion);
      float glint = exp(-angle*mix(26.,124.,oily));
      float edge = 1.-saturate(dot(n,v));
      float gloss = mix(.011,.027,oily)*glint*saturate(cosine);
      vec2 ridgeUV = vec2((spot.x+.45-.04*spot.y)/5.7,(spot.y+15.)/17.);
      float onBridge = exp(-dot(ridgeUV,ridgeUV))*smoothstep(93.,106.,spot.z);
      gloss += .032*onBridge*exp(-angle*22.)*saturate(cosine);
      reflected.directSpecular += light.color*gloss;
      reflected.directDiffuse += light.color*surface.diffuseColor*RECIPROCAL_PI
        *(.077*vermilion+.21*edge*(skin+1.6*vermilion))*saturate(cosine+.32);
    `,
      skinShadow
    );
  }
  return directLight(material, hair ? hairLight : faceLight, face ? skinShadow : "");
}
