import { SkinnedMesh, Vector3 } from "three";

// カメラの奥で指が重なると深度からは手首と机の距離が分からない。
// 上腕は天板より奥にあるため、肘から中指の末節までを太さの異なる
// カプセルで近似する。照明の投影影を残し、近くで遮られる拡散光を補う。
export const armJoints = ["Elbow", "Wrist", "Middle1", "Middle3"] as const;

// 指先の骨は爪の手前で終わる。掌を開いた座標で腹と関節側の二点を
// 選んでおく。指を丸く近似すると、紙に沿わせた指の途中で影が切れる。
export function scriptPads(skin: SkinnedMesh) {
  const { uv1, palmMap } = skin.geometry.attributes;
  const ids = new Uint32Array(20);
  const scores = new Float32Array(20).fill(-Infinity);
  for (let i = 0; i < uv1.count; i++) {
    const digit = uv1.getX(i);
    const phase = palmMap.getW(i);
    const pad = digit !== 0 && phase > 1.3;
    if (!pad) continue;
    const finger = Math.ceil(Math.abs(digit) / 3) - 1;
    const distal = phase > 2;
    const index = (digit > 0 ? 5 : 0) + finger + (distal ? 0 : 10);
    const thumb = finger === 0;
    const along = distal ? (thumb ? -Math.abs(phase - 2.82) : phase) : -Math.abs(phase - 1.72);
    const score = along + 0.7 * palmMap.getZ(i);
    const closer = score > scores[index];
    if (closer) {
      ids[index] = i;
      scores[index] = score;
    }
  }
  return (points: Vector3[], start: number, joints?: Vector3[]) => {
    for (let i = 0; i < 10; ++i) {
      skin.getVertexPosition(ids[i], points[start + i]).applyMatrix4(skin.matrixWorld);
      if (joints) skin.getVertexPosition(ids[i + 10], joints[start + i]).applyMatrix4(skin.matrixWorld);
    }
  };
}

export const scriptShadows = /* glsl */ `
  uniform vec3 uPads[20], uFingerJoints[20];
  vec3 scriptShadow(vec3 p) {
    int start = p.x < 0. ? 0 : 10;
    float occlusion = 0.;
    for (int i = 0; i < 10; ++i) {
      vec3 tip = uPads[start+i];
      vec3 edge = uFingerJoints[start+i]-tip;
      float run = clamp(dot(p.xz-tip.xz,edge.xz)/max(1.e-7,dot(edge.xz,edge.xz)),0.,1.);
      vec3 d = tip+run*edge-p;
      float h = abs(d.y);
      // 接地する細い芯と、紙の周りで遮られる柔らかい反射光。
      // 手を離すほど芯が先に消え、重ねた手の上側は二重に引かない。
      vec2 offset = d.xz+vec2(0.,.001+.36*h);
      float r2 = dot(offset,offset);
      float core = exp2(-r2/(.000049+.39*h*h)-185.*h);
      float soft = exp2(-r2/(.000151+1.12*h*h)-81.*h);
      // 同じ濃さで裾野を広げず、実際に紙に触れる中央数mmだけ締める。
      float contact = core*(.608+.176*core*core);
      occlusion = max(occlusion,contact+.204*soft);
    }
    // 指側の暖色の反射光がわずかに残る。活字の上で一律に黒くしない。
    return vec3(1.)-vec3(.87,.942,.964)*occlusion;
  }
`;

// 天板の石目は 8bit の R=112〜143、研磨の差は B=0.2 近傍に収まる。
// 同じ実寸で繰り返すとタイル状に見えるため、細粒は斜めに切った別の断面で拾う。
export const deskSurface = /* glsl */ `
  float vein=smoothstep(.527,.562,detail.r);
  vec3 cut=vec3(25.1,6.8,8.7)*vDetailPos.x + vec3(-7.9,26.4,5.3)*vDetailPos.z;
  float speck=texture(uDetail,cut).g-.5;
  diffuseColor.rgb*=1.008-.026*vein+.37*(detail.g-.5)+.76*speck;
  detail.a+=.29*speck;
`;

export const deskFinish = /* glsl */ `
  float roughnessShift=.53*(detail.b-.2)+.34*(detail.g-.5)+.62*speck;
  roughnessFactor=clamp(roughnessFactor+roughnessShift,.21,.33);
`;

export const deskShadows = /* glsl */ `
  uniform vec3 uHands[16];
  float deskSegment(vec3 p, vec3 a, vec3 b, vec2 radii, float contact) {
    vec3 axis=b-a;
    float t=clamp(dot(p-a,axis)/max(1.e-7,dot(axis,axis)),0.,1.);
    vec3 d=mix(a,b,t)-p;
    float r=mix(radii.x,radii.y,t);
    float h=max(d.y,.84*r);
    float inRange=smoothstep(-.018,.005,d.y)*(1.-smoothstep(.16,.34,h));
    // 半球上で見込む立体角は、物体が離れると距離の二乗に反比例する。
    float radius2=dot(d.xz,d.xz);
    float distance2=radius2+h*h;
    float shade=min(1.,r*r/distance2)*h*inversesqrt(distance2);
    // 手前の床と比べて後方のパネルが明るい分を、柔らかく正面側へ落とす。
    vec2 under=d.xz+vec2(0.,.55)*h;
    float back=min(1.,r*r/(h*h+.65*dot(under,under)));
    float ambient=.78*shade+.22*back;
    // 袖口や肘が天板に触れる範囲でだけ内側の影を締める。
    // 腕を持ち上げたときは広い半球の影だけが残る。
    float pressure=(1.-smoothstep(.92*r,1.66*r,h))*(1.-smoothstep(.32,2.06,radius2/(r*r)));
    return inRange*mix(ambient,1.,contact*pressure);
  }

  float sleeveShadow(vec3 p) {
    float visibility=1.;
    for(int i=0;i<16;i+=4){
      float reach=abs(p.x-uHands[i+1].x);
      bool farFromHand=reach>.72;
      if(farFromHand)continue;
      float arm=deskSegment(p,uHands[i],uHands[i+1],vec2(.055,.041),.534);
      float palm=deskSegment(p,uHands[i+1],uHands[i+2],vec2(.036,.046),.05);
      float tips=deskSegment(p,uHands[i+2],uHands[i+3],vec2(.046,.029),.03);
      // 連続する関節の重なりで同じ面積を二度引かない。
      float occlusion=max(.873*arm,.81*max(palm,tips));
      visibility*=1.-occlusion*(1.-smoothstep(.52,.72,reach));
    }
    return max(.08,visibility);
  }

  float deskEdge(vec2 p,vec2 a,vec2 b,float spread) {
    vec2 ab=b-a;
    float u=clamp(dot(p-a,ab)/dot(ab,ab),0.,1.);
    vec2 delta=p-mix(a,b,u);
    return exp(-dot(delta,delta)/(spread*spread));
  }

  // 解像度数ピクセルのペン、積んだ紙の縁、タブレットのゴム足は、
  // 影マップだけではカットやズームに伴って接地が点滅する。
  float propShadow(vec2 p) {
    float s=p.x<0.?-1.:1.;
    vec2 local=p-vec2(.85*s,-.12);
    // 天板中央と縁には紙もペンも載らず、柔らかい影も届かない。
    float shade=0.;
    bool nearPaper=abs(local.x)<.195 && abs(local.y)<.212;
    if(nearPaper){
      mat2 page=mat2(.996195,.087156*s,-.087156*s,.996195);
      vec2 q=page*local;
      vec2 gap=max(abs(q)-vec2(.105,.1485),0.);
      float paper=dot(gap,gap);
      // ベースの束は机に密着し、上の三枚は少しずつ右手前へずれる。
      // 最上紙のめくれまで鋭く落とすと、束から離れた黒い枠ができる。
      vec2 leaf=mat2(.999629,.02722,-.02722,.999629)*(q-page*vec2(.0051,.0039));
      vec2 lip=max(abs(leaf)-vec2(.105,.1485),0.);
      shade=.495*exp(-paper/.000015)+.235*exp(-dot(lip,lip)/.000174);
      vec2 a=vec2(-.145,-.09), b=vec2(-.130,.06);
      shade+=.48*deskEdge(local,a,b,.0053)+.25*deskEdge(local,a,b,.012);
    }
    bool awayFromTablet=p.x<1.02;
    if(awayFromTablet)return 1.-min(.88,shade);
    vec2 z=p-vec2(1.50,-.408);
    vec2 dist=mat2(-.444724,-.895668,.895668,-.444724)*z;
    vec2 pad=max(abs(dist)-vec2(.104,.048),0.);
    shade+=.48*exp(-dot(pad,pad)/.006);
    shade+=.37*deskEdge(p,vec2(1.473,-.559),vec2(1.363,-.339),.011);
    shade+=.46*deskEdge(p,vec2(1.644,-.433),vec2(1.567,-.279),.009);
    return 1.-min(.88,shade);
  }
`;
