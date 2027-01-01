import * as THREE from "three";

interface Hand {
  arm: { end: THREE.Vector3 };
  sign: number;
  fingers: THREE.Bone[];
  palm: THREE.Quaternion;
  open: THREE.Quaternion[];
}

// 握ったまま平面に投影すると、爪と指腹に同じ線が付く。バインド時にだけ
// 関節を伸ばし、手首からの位置・掌向きの法線・指節の位置を頂点に固定する。
export function bindPalms(geometry: THREE.BufferGeometry, hands: Hand[]) {
  const { position, normal, uv1 } = geometry.attributes;
  const map = new THREE.BufferAttribute(new Float32Array(position.count * 4), 4);
  const point = new THREE.Vector3();
  const next = new THREE.Vector3();
  for (const { arm, sign, fingers, palm, open } of hands) {
    const wrist = new THREE.Matrix4()
      .makeRotationFromQuaternion(palm)
      .multiply(new THREE.Matrix4().makeTranslation(arm.end.clone().negate()))
      .premultiply(new THREE.Matrix4().makeScale(-sign, 1, 1));
    const frames: THREE.Matrix4[] = [];
    const joints: number[] = [];
    for (const [id, bone] of fingers.entries()) {
      const root = id % 3 === 0;
      const parent = root ? wrist : frames[id - 1];
      if (root) point.copy(arm.end);
      point.add(bone.position);
      joints.push(next.copy(point).applyMatrix4(parent).y);
      const local = new THREE.Matrix4().makeRotationFromQuaternion(open[id]).setPosition(point);
      frames.push(
        parent
          .clone()
          .multiply(local)
          .multiply(new THREE.Matrix4().makeTranslation(next.copy(point).negate()))
      );
    }
    const scale = 85.5 / joints[6]; // 中指の付け根までを基準にした mm
    for (let i = 0; i < position.count; i++) {
      const id = Math.round(sign * uv1.getX(i)) - 1;
      const outside = id < 0;
      if (outside) continue;
      const previous = id % 3 === 0 ? wrist : frames[id - 1];
      const t = uv1.getY(i);
      point.fromBufferAttribute(position, i).applyMatrix4(previous);
      const { x, y } = point.lerp(next.fromBufferAttribute(position, i).applyMatrix4(frames[id]), t);
      const finger = id - (id % 3);
      const middle = joints[finger + 1];
      const length = y < middle ? middle - joints[finger] : joints[finger + 2] - middle;
      // 拇指は開いた状態でも他の指から斜めに外れる。
      const thumb = finger === 0;
      const phase = thumb ? 1 + ((y - middle) * scale + 0.56 * (x * scale - 43)) / 26 : 1 + (y - middle) / length;
      point.fromBufferAttribute(normal, i).transformDirection(previous);
      point.lerp(next.fromBufferAttribute(normal, i).transformDirection(frames[id]), t).normalize();
      // 母指は他の指と向き合う。爪に掌の模様が回り込まないよう、
      // 母指球から末節に向けて指腹の向きを切り替える。
      const opposed = 0.65 * point.y - 0.43 * point.x - 0.62 * point.z;
      const facing = thumb
        ? THREE.MathUtils.lerp(point.z, opposed, THREE.MathUtils.smoothstep(phase, 1.18, 1.92))
        : point.z;
      map.setXYZW(i, x * scale, y * scale, facing, Math.max(0, phase));
    }
  }
  geometry.setAttribute("palmMap", map);
}

export function palmMaterial(material: THREE.MeshPhysicalMaterial, crew: boolean) {
  // 折り目の濃さをテクスチャに焼き込むと、腕を伸ばしても溝が残る。
  // 頂点の再転送を避け、左右の曲げ角だけを渡す。
  const elbows = crew ? new THREE.Vector2() : null;
  if (elbows) {
    material.onBeforeRender = (_renderer, _scene, _camera, _geometry, mesh) => {
      elbows.set(mesh.userData.elbowR ?? 0, mesh.userData.elbowL ?? 0);
    };
  }
  const compile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    if (elbows) shader.uniforms.uElbowBend = { value: elbows };
    const armAttribute = crew
      ? "attribute vec3 armMap; varying vec3 vArm; uniform vec2 uElbowBend; varying float vElbowBend;"
      : `
#ifndef USE_UV1
attribute vec2 uv1;
#endif
varying float vSleeveReach;`;
    const armPosition = crew
      ? "vArm = armMap * vec3(80., 300., 80.); vElbowBend = restPosition.x > 0. ? uElbowBend.y : uElbowBend.x;"
      : "vSleeveReach = uv1.x == 0. ? uv1.y : 1.;";
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec4 palmMap; attribute vec2 _nail; varying vec2 vNail; varying vec4 vPalm; varying float vHandHeight;" +
          armAttribute
      )
      .replace(
        "#include <skinning_vertex>",
        "#include <skinning_vertex>\nvPalm = palmMap; vNail = _nail; vHandHeight = transformed.y;" + armPosition
      );
  };
  return material;
}

export const palmPattern = /* glsl */ `
  varying vec4 vPalm;
  varying vec2 vNail;
  varying float vHandHeight;
  uniform float uPalmVariation;
  float groove(float d, float width) {
    float w = length(vec2(width, .46*fwidth(d)));
    return (width/w)*exp(-d*d/(w*w));
  }
  // 爪床の長さ・幅は指ごとに異なる。頂点の白黒マスクを補間すると
  // 側爪郭が多角形になるので、境界と甘皮は爪床の座標で描く。
  float nailContour() {
    vec2 p = abs(vec2(vNail.x,vNail.y+.08*vNail.x*vNail.x));
    return (dot(p*p,p)-1.)/3.;
  }
  float nailPlate(float support) {
    float d = nailContour();
    float width = max(.036,.53*fwidth(d));
    return smoothstep(.06,.34,support) * (1.-smoothstep(-width,width,d));
  }
  void shadeNail(inout vec3 hand, inout vec4 detail, float nail, float support) {
    float d = nailContour();
    float x = vNail.x;
    float y = vNail.y;
    float bed = smoothstep(.025,.22,support);
    float base = 1.-smoothstep(.44,.89,y);
    float recess = groove(d-.082,.087)*bed*base;
    float cuticle = groove(d-.225,.14)*bed*base;
    float crescent = 1.-smoothstep(-.89,-.69,y-.17*x*x);
    float drift = .026*sin(.13*vPalm.x+.26*vPalm.y+uPalmVariation);
    float shortEdge = .032*smoothstep(-1.,0.,uPalmVariation);
    float tip = smoothstep(.70,.91,y+.21*x*x+.041*x+drift+.017*sin(11.*x+uPalmVariation)-shortEdge);
    float ridge = sin(46.*x+.67*sin(13.*x+y)+uPalmVariation+.21*sin(9.*y+16.*x));
    #ifdef NEWS_CREW_SKIN
      // 爪の縦筋が画素より細くなる寄りでは、手を回すたびに明暗が入れ替わる。
      float fine = ridge*(.64+4.*drift)*(1.-smoothstep(.032,.073,fwidth(x)));
    #else
      float fine = ridge*(1.-smoothstep(.04,.24,fwidth(x)));
    #endif
    vec3 nailBed = mix(hand*vec3(1.055,.822,.943),vec3(.77,.447,.407),.27);
    nailBed *= 1.+.007*fine-.052*x*x+.016*y;
    nailBed = mix(nailBed,vec3(.91,.818,.737),.135*crescent+(.396+.56*drift)*tip);
    // 先端だけは裏側が透けず、丸い面取りが小さな反射を拾う。
    float freeEdge = smoothstep(.48,.83,y);
    float rim = groove(d+.095,.094)*freeEdge;
    nailBed = mix(nailBed,vec3(.89,.79,.67),.28*rim);
    #ifdef NEWS_CREW_SKIN
      // 爪床の中央は透け、皮膚を離れた先端だけは白く見える。
      // 面全体を磨くと照明を正面で拾ったときに白く抜ける。
      float edge = groove(d+.07,.088)*base;
      nailBed = mix(nailBed,vec3(.86,.761,.672),.093*crescent+.224*tip+.19*rim);
      nailBed *= 1.+.002*fine-.062*edge-.071*x*x;
      hand *= 1.-vec3(.12,.208,.18)*recess+.031*cuticle;
    #else
      hand *= 1.-vec3(.063,.132,.115)*recess+.022*cuticle;
    #endif
    hand = mix(hand,nailBed,nail);
    detail.a = mix(detail.a-.21*recess+.088*cuticle,.68-.137*x*x+.011*fine+.18*rim,nail);
    float polish = .254+.048*sin(.098*vPalm.x+.061*vPalm.y+uPalmVariation);
    detail.b = mix(detail.b+.083*recess,polish+.027*fine+.069*tip-.069*rim+.054*x*x,nail);
    #ifdef NEWS_CREW_SKIN
      detail.a += .04*cuticle-.073*recess+nail*(-.002*fine+.059*rim-.073*x*x);
      detail.b += nail*(-.042-.015*fine+.033*edge);
    #endif
  }
  float pad(vec2 p, vec2 size) {
    vec2 q = p/size;
    return exp(-dot(q,q));
  }
  float span(float position, float low, float high) {
    return smoothstep(low,low+10.,position)*(1.-smoothstep(high-10.,high,position));
  }
  float digitBase(vec2 p) {
    return groove(p.y-.018*p.x*p.x,.59)*(1.-smoothstep(5.,9.,abs(p.x)));
  }
  void palmSkin(inout vec3 hand, inout vec4 detail, float palm) {
    float x = vPalm.x;
    float y = vPalm.y;
    float grain = .72*(detail.g-.5) + 2.2*(detail.b-.5);
    float bend = .18*sin(.86*x+.27*y)+.31*grain;
    float shift = uPalmVariation;
    float life = x-4.-(.021-.003*shift)*(y-30.)*(y-30.)+bend+.1*shift*(y-50.);
    float head = y-47.-.49*x-1.7*sin(.123*x+shift)+bend+.067*shift*(x-28.);
    float heart = y-56.-.29*(x+14.)-(.009+.003*shift)*(x+16.)*(x+16.)+bend+2.4*shift;
    float lines = groove(life,.78-.07*shift)*span(y,3.-3.*shift,67.)
                + groove(head,.65+.07*shift)*span(x,-29.-5.*shift,34.)
                + groove(heart,.68)*span(x,-42.,17.+6.*shift);
    float fine = groove(life-3.+.09*(y-28.),.46)*span(y,8.+7.*shift,49.)
               + groove(head+.22*(x+12.),.45)*span(x,-33.,-1.)*(1.-.6*shift)
               + groove(heart-.31*(x+8.),.49)*span(x,-14.,15.)*(1.+.6*shift)
               + groove(y-32.+(1.4+.32*shift)*x+.6*sin(.32*y)+bend+shift,.64)*span(y,6.,68.);
    float wrist = y-3.-.11*x-.004*x*x+1.4*sin(.19*x)+bend;
    float flex = vPalm.w+.014*sin(.37*x)+.009*grain;
    vec2 root = vec2(x,y+bend);
    float base = digitBase(root-vec2(28.,92.))+digitBase(root-vec2(9.,94.))
               + digitBase(root-vec2(-12.,89.))+digitBase(root-vec2(-29.,79.));
    float folds = groove(flex-1.,.027)+.84*groove(flex-2.,.026)
                +.46*groove(flex-1.065,.014)+.37*groove(flex-1.94,.015);
    // 親指と手の平が同じ関節の重みを持つため、関節の溝は指にだけ乗せる。
    float digit = max(smoothstep(34.,44.,x),smoothstep(79.,91.,y));
    float crease = lines+.48*fine+.94*base+digit*folds+.6*groove(wrist,.61)+.31*groove(wrist+4.,.48);
    float thenar = pad(vec2(x-24.,y-32.),vec2(17.,23.));
    float heel = pad(vec2(x+22.,y-33.),vec2(14.,26.));
    float pulp = smoothstep(2.09,2.38,flex)+.4*groove(flex-.62,.28)+.43*groove(flex-1.53,.31);
    float blush = thenar+.84*heel+digit*pulp+.55*groove(y-75.+.008*x*x,10.)*span(x,-44.,43.);
    float depth = min(1.3,crease)*(.86+.44*grain+.17*sin(.4*x+.36*y+shift));
    hand *= 1.+palm*(vec3(.13,.12,.13)+vec3(.112,-.142,-.12)*blush-depth*vec3(.135,.194,.174));
    detail.a += palm*(.12*blush-.48*depth);
    detail.b += palm*(.48*depth-.11*blush);

    // 手の甲は中手骨に沿って伸筋腱が扇状に分かれる。指を曲げても表面に
    // 筋が残るよう、法線の変化や画面座標ではなく開いた手に沿わせる。
    float back = smoothstep(.18,.81,-vPalm.z);
    float dorsal = back * span(y,5.,96.);
    float run = (y-26.)*.012;
    float axis = x-.74*sin(y*.087+shift)-.36*grain;
    float tendon = groove(axis-11.-22.*run,3.2) + groove(axis-2.-8.*run,2.7)
                 + groove(axis+6.+9.*run,2.6) + .76*groove(axis+12.+20.*run,2.3);
    float path = axis+8.-.21*y+2.3*sin(.12*y+shift);
    float vein = dorsal*(groove(path,1.62) + .78*groove(path+.52*(y-35.),1.22)*span(y,32.,79.));
    float jointArc = flex+.015*sin(.44*x+shift)+.017*grain;
    float knuckle = back*digit*(groove(jointArc-1.,.18)+.68*groove(jointArc-2.,.14));
    float wrinkle = back*digit*(folds+.72*groove(jointArc-.917,.021)+.61*groove(jointArc-1.09,.022)
                    +.54*groove(jointArc-1.91,.017)+.45*groove(jointArc-2.092,.019));
    float maturity = 1.-abs(shift);
    float contour = .76+.45*maturity+.27*shift;
    float network = 1.28*contour*vein;
    #ifdef NEWS_CREW_SKIN
      // 一様な太さの青い線を引くと、皮膚の下の静脈が表面に浮く。
      network *= .65+.34*smoothstep(.46,.542,detail.r+.34*(detail.b-.5));
      tendon *= 1.45;
      // 指背に直線を並べず、節をまたぐ皮膚の伸びを横皺と小さな面の丸みでつなぐ。
      float bendArc = jointArc+.027*sin(.23*x+.11*y);
      float ridge = min(abs(bendArc-1.),abs(bendArc-2.));
      float padFold = back*digit*(groove(ridge-.073,.031)+.52*groove(ridge-.131,.022));
      float roll = back*digit*groove(ridge,.098);
      // 手首の外側まで平行な溝を続けると、捻った手で輪に見える。
      float transverse = y-7.3+.08*x+.006*x*x+.61*sin(.17*x)+bend;
      float wristFold = back*(.54*span(x,-24.,14.)*groove(transverse,1.18)
        +.24*span(x,1.,25.)*groove(transverse-3.1-.1*x,.84));
      hand *= 1.+vec3(.043,-.018,-.031)*roll-vec3(.079,.135,.122)*(1.04*wristFold+.88*padFold);
      detail.a += .168*roll-.238*padFold-.24*wristFold;
      // 指背と母指球の鋭い反射だけを散らす。手首の柔らかな光沢は残す。
      float pressure = max(digit*(.72+.28*back),pad(vec2(x-36.,y-47.),vec2(23.,29.))*smoothstep(1.,22.,y));
      detail.b += .294*pressure+.15*knuckle+.17*padFold+.205*wristFold+.075*dorsal*(1.-.68*tendon);
      // 中手骨の頭で腱が広がる。指の根元を一つの面として光らせない。
      float ridgeBase = y-84.+.009*x*x-.15*x+1.6*sin(.31*x)+grain;
      float heads = dorsal*groove(ridgeBase,9.)*(.53+.47*sin(.33*x-1.39));
      float bank = .52*back*span(x,-21.,12.)*groove(transverse+2.,1.73);
      hand *= 1.+vec3(.029,-.074,-.061)*heads+.042*bank;
      detail.a += .18*heads+.084*bank;
      detail.b += .15*heads-.053*bank;
      // 手の側面や指腹を正面の掌と同じ濃さにすると、指を曲げたときに節が黒く固まる。
      float contact = smoothstep(-.47,.42,vPalm.z)*smoothstep(1.,19.,y);
      float relief = contact*(.15*grain-depth*(.425-.20*palm));
      hand *= 1.+.34*relief-.025*contact;
      detail.a += .36*relief;
      detail.b += contact*(.256+.109*blush)+.29*relief;
      wrinkle *= 1.65;
    #endif
    hand *= 1.+.047*dorsal*tendon - network*vec3(.134,.026,.003)
          - knuckle*vec3(.016,.091,.085) - vec3(.076,.124,.113)*wrinkle*(.82+.4*maturity);
    detail.a += .43*dorsal*tendon+.19*network-.182*wrinkle;
    detail.b += .13*wrinkle-.07*knuckle;
  }
`;

// GNMの屈曲した腕の画像座標では前腕と上腕が重なる。肘を原点に
// 皮膚に沿った距離（mm）を使い、伸ばしたときも折り目を関節に残す。
export const armPattern = /* glsl */ `
  varying vec3 vArm;
  varying float vElbowBend;
  // 前腕の毛孔と皮溝。発生位置を区画の内側に限り、境界で高さが途切れないようにする。
  vec3 armCell(vec3 q) {
    vec3 seed = fract(floor(q)*vec3(.1031,.13787,.0973));
    seed += dot(seed,seed.zxy+51.17);
    seed = fract((seed.zxy+seed.yzx)*seed)-.5;
    vec3 uvw = fract(q)-.5;
    float fade = 1.-smoothstep(.135,.5,length(uvw));
    float follicle = (1.-smoothstep(.01,.201+.087*seed.y,length(uvw-.5*seed)))*(.78+.47*seed.x);
    float crease = smoothstep(.016,.093,abs(dot(uvw,seed.yzx)))-.66;
    return vec3(seed.x*fade, follicle, crease*fade);
  }
  float exposedForearm() {
    // 掌の根元では armMap が補間でゼロへ戻り、前腕と同じ値を再び通る。
    float elbow = smoothstep(9.,324.,dot(vArm,vArm))*smoothstep(-131.,-39.,vArm.y);
    return elbow*(1.-smoothstep(159.,241.,vArm.y))*(1.-smoothstep(1.,9.,vPalm.y));
  }
  void elbowSkin(inout vec3 hand, inout vec4 detail) {
    float x = vArm.x;
    float y = vArm.y;
    float noise = 1.35 * (detail.b-.5) + .46 * (detail.g-.5);
    float inside = smoothstep(8.,33.,vArm.z);
    float outside = (1.-smoothstep(-22.,-3.,vArm.z))*(1.-smoothstep(126.,167.,y));
    float cap = outside*pad(vec2(x+2.,y-3.),vec2(31.,35.));
    float crook = inside*pad(vec2(x,y+3.),vec2(28.,17.));
    float arc = y+2.-.19*x+.006*x*x+.53*sin(.32*x)+noise;
    // 肘窩の外まで同じ濃さで溝を描くと、横から縫い目のように見える。
    float fold = crook*(1.-smoothstep(13.,32.,abs(x)));
    float crease = fold*(groove(arc,1.16)+.59*groove(arc+4.1-.15*x,.63));
    float tip = y+.16*x+.013*x*x+1.55*noise+.42*sin(.51*x);
    float crinkle = cap*(groove(tip+4.,.79)+.85*groove(tip-2.4+.08*x,.65)+.54*groove(tip-6.,.53)
      +.53*groove(tip+8.-.06*x,.51)+.38*groove(tip-10.+.16*x,.48));
    // 肘窩から前腕へ続く静脈と、手首に向かって細くなる伸筋腱。
    float track = x-6.-.086*y+3.5*sin(.05*y)+1.45*sin(.126*y)+noise;
    float vein = inside*(groove(track,1.86)*span(y,17.,169.)
      + .79*groove(track-.41*(y-38.),1.48)*span(y,-20.,45.));
    // 肘頭の乾いた面を側面まで回り込ませる。内側へ回すと肘窩が二重に暗くなる。
    float extensor = (1.-smoothstep(7.,31.,vArm.z))*smoothstep(6.,18.,length(vArm.xz));
    float dry = extensor*groove(y-3.,49.);
    float side = dry*smoothstep(4.,16.,abs(x))*(1.-smoothstep(4.,21.,vArm.z));
    float arcSide = y+.14*x+.005*x*x+.87*sin(.32*x+.26*vArm.z)+noise*4.7;
    crinkle += side*(.54*groove(arcSide+5.+.16*x,.77)+.62*groove(arcSide-2.+.07*vArm.z,1.07)
      +.35*groove(arcSide-7.-.19*x,.79));
    float bank = cap*(groove(tip+1.,6.7)-.60*groove(tip-8.,5.9));
    float tendon = outside*span(y,82.,204.)*groove(x+13.-.061*y+noise,3.2);
    // 肘頭から手首へ皮下で続く尺骨は、線状の陰影よりも広い面で光を拾う。
    float ulna = outside*span(y,-15.,172.)*groove(x-1.+.097*y,10.+.063*max(0.,y));
    float head = dry*pad(vec2(abs(x)-16.,y+4.),vec2(11.5,13.5));
    float hollow = dry*pad(vec2(abs(x)-18.,y-20.),vec2(14.,16.));
    float lift = span(y,3.,161.)*(1.-smoothstep(12.,30.,abs(vArm.z)))
      *pad(vec2(x-30.+.047*y,y-84.),vec2(12.,58.));
    float relief = .133*ulna+.173*head-.125*hollow+.081*lift;
    // 関節の内側は曲げるにつれて光が届かなくなる。外側の細かいしわは逆に伸びる。
    float bend = smoothstep(.4,1.81,vElbowBend);
    float facing = smoothstep(-3.,22.,vArm.z) * (1. - smoothstep(22.,39.,abs(x)));
    float angle = arc + .054*x + .74*noise;
    float blocked = bend * facing * groove(angle, 11.+12.*bend);
    float flexLine = bend * smoothstep(-3.,15.,vArm.z) * (1.-smoothstep(19.,36.,abs(x)));
    crease *= .55+.45*bend;
    crinkle *= 1.34-.48*bend;
    float press = flexLine * (.85+.26*sin(.18*x+.052*y)+.21*noise) * (groove(angle,1.08) + .5 * groove(angle-2.4+.065*x, 4.));
    float roll = flexLine * (groove(angle-13., 8.) + .7*groove(angle+17., 10.));
    relief += .099 * bend * (.76*head-.68*hollow+.41*lift);
    // 上腕三頭筋の腱は伸展時に浮き、深く曲げると肘頭の両脇がくぼむ。
    float back = outside * groove(y+23.,33.);
    float tendonLine = x + .084*y - 1.4*noise;
    float bridge = back*(.96*groove(tendonLine,8.2)-.56*groove(abs(tendonLine)-13.,6.7));
    float pocket = side*groove(y-7.+.15*x,12.)*groove(vArm.z+2.,14.);
    relief += .084 * (1.-.32*bend) * bridge - .103 * bend * pocket;
    detail.a += .26 * bridge - .11 * pocket;
    hand *= 1. + .036 * roll - .19 * blocked - .195 * press;
    detail.a += .19*roll-.24*press;
    hand *= 1.+relief-vec3(.047,.138,.136)*cap - vec3(.094,.16,.153)*crook
      - dry*vec3(.046,.034,.022) + .057*bank - vec3(.14,.195,.176)*(crease+.71*crinkle) - vec3(.059,.014,.005)*vein+.033*tendon;
    detail.a += 1.19*relief+.18*tendon+.11*vein - .39*crease - .21*crinkle;
    detail.b += .18*cap+.22*crease+.34*dry+.164*crinkle-.24*relief;
  }
`;
