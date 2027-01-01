import * as THREE from "three";
import type { Person } from "./newsHead";
import { studioCocScale } from "./newsLens";

export interface HairLights {
  key: THREE.Vector3;
  rim: THREE.Vector3;
  fill: THREE.Vector3;
}

// 毛根から先端まで物理演算で動く中心線。毛径は 0.05〜0.10 mm。
// カメラから遠くなると線幅がサンプル間隔を下回るため、被覆率も一緒に下げる。
export function fibers(role: Person, lamps?: HairLights) {
  const viewport = new THREE.Vector4();
  const material = new THREE.ShaderMaterial({
    uniforms: {
      resolution: { value: 900 },
      wearingHeadset: { value: false },
      keyDirection: { value: new THREE.Vector3(-0.35, 0.51, 0.78).normalize() },
      rimDirection: { value: new THREE.Vector3(0.54, 0.45, -0.68).normalize() },
      pigment: { value: new THREE.Color(role === "AnchorF" ? "#563a2d" : role === "AD" ? "#191616" : "#211917") },
      gray: { value: role === "AnchorM" ? 0.034 : role === "AnchorF" ? 0.001 : 0.002 },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    // 細い毛は奥の面の深度を隠せない。手前で合焦する毛の被覆だけを
    // αに残す。背景の毛まで保護すると、ぼけた顔に髪だけが浮いてしまう。
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    forceSinglePass: true,
    defines: { USE_UV1: "", BOB: role === "AnchorF" ? 1 : 0, MAIN_ANCHOR: role === "AnchorM" ? 1 : 0 },
    vertexShader: /* glsl */ `
      attribute vec3 restPosition;
      attribute vec4 _contact;
      #if !BOB && !MAIN_ANCHOR
        uniform bool wearingHeadset;
      #endif
      #ifdef HEADSET
        attribute float hairGrip;
        uniform highp sampler2D padLimits;
        uniform vec4 padGrid;
        // X 軸の限界位置を頭部の奥行きと高さから引く。テクスチャの
        // 上下に左右の表が並ぶため、反対の耳の値を補間に含めない。
        float padBoundary(vec3 p) {
          vec2 q = (p.zy-padGrid.xy) / padGrid.z + padGrid.w;
          ivec2 size = textureSize(padLimits,0);
          size.y /= 2;
          if (any(lessThan(q,vec2(0.))) || any(greaterThanEqual(q,vec2(size)-1.))) return .14;
          ivec2 cell = ivec2(q);
          if (p.x <= 0.) cell.y += size.y;
          vec2 t = fract(q);
          float a = mix(texelFetch(padLimits,cell,0).r,texelFetch(padLimits,cell+ivec2(1,0),0).r,t.x);
          float b = mix(texelFetch(padLimits,cell+ivec2(0,1),0).r,texelFetch(padLimits,cell+ivec2(1,1),0).r,t.x);
          return mix(a,b,t.y);
        }
        vec3 fitHeadset(vec3 p) {
          p = mix(p,restPosition,hairGrip);
          float edge = padBoundary(p);
          p.x = clamp(p.x,-edge,edge);
          float dy = p.y-.131;
          float dz = abs(p.z-.008);
          if (dz < .017 && dy > 0.) {
            float r = length(vec2(p.x/.086,dy/.116));
            float grip = 1.-smoothstep(.011,.017,dz);
            float scale = 1.-grip*max(0.,1.-.993/max(r,.001));
            p.x *= scale;
            p.y = .131+dy*scale;
          }
          return p;
        }
      #endif
      #ifdef HAIR_PARTICLES
        attribute vec4 hairIndices;
        attribute vec4 hairWeights;
        uniform vec3 guideOffset[HAIR_PARTICLES];
        uniform mat4 intoChest, intoHead;
        uniform vec3 shoulderL, shoulderR;
        uniform vec4 collar;
        // 毛根は固定。HairContact と同じ順序で機材、肩、襟と首に沿わせる。
        vec3 fitGuide(vec3 p) {
          if (uv.y <= 0.) return p;
          #ifdef HEADSET
            if (wearingHeadset) p = fitHeadset(p);
          #endif
          if (p.y > .118) return p;
          vec3 q = (intoChest * vec4(p, 1.)).xyz;
          if (q.y > .143) return p;
          vec3 axis = q.x > 0. ? shoulderL : shoulderR;
          vec3 joint = axis * clamp(dot(q,axis) / max(1e-6,dot(axis,axis)),0.,1.);
          vec3 d = q - joint;
          float radius = collar.w + .0028;
          if (dot(d,d) < radius*radius) {
            d.y = max(.001,d.y);
            q = joint + radius*normalize(d);
          }
          float fabric = collar.x > 0. ? 1.-smoothstep(collar.x-.005,collar.x+.006,q.y) : 0.;
          float neck = collar.y + .0125*fabric + .0028;
          vec2 fromSpine = q.xz-vec2(0.,collar.z);
          float r = length(fromSpine);
          if (r < neck && q.y < .129) {
            float reach = mix(neck/max(r,.0001),1.,smoothstep(.102,.129,q.y));
            q.xz = vec2(0.,collar.z) + fromSpine*reach;
          }
          return (intoHead * vec4(q,1.)).xyz;
        }
        vec3 guideCenter() {
          ivec4 pair = ivec4(hairIndices);
          vec3 offset = guideOffset[pair.x]*hairWeights.x + guideOffset[pair.y]*hairWeights.y
                      + guideOffset[pair.z]*hairWeights.z + guideOffset[pair.w]*hairWeights.w;
          vec3 strand = fitGuide(restPosition + offset);
          float gap = _contact.w+dot(strand-restPosition,_contact.xyz);
          return strand + _contact.xyz*max(0.,-gap);
        }
      #endif
      uniform float resolution;
      uniform vec3 keyDirection, rimDirection;
      uniform vec3 pigment;
      uniform float gray;
      varying vec3 tint;
      varying float coverage;
      varying float edge;
      float rand(float i){return fract(sin(i*729.417)*4375.321);}
      void main(){
        #ifdef HAIR_PARTICLES
          vec3 strandPosition = guideCenter();
        #else
          vec3 strandPosition = position;
        #endif
        float id=uv1.x*191.+float(gl_InstanceID);
        float t=uv.y;
        float seed=rand(id);
        vec3 axis=normal;
        #if !MAIN_ANCHOR
          // 前髪の接線が水平をまたぐたびに基準軸を切り替えると、隣り合う毛が交差する。
          // 下向きの基準から接線への回転を、二等分面による鏡映で横方向にも適用する。
          axis=normalize(axis);
          vec3 bisector=axis+normalize(vec3(0.,-1.,-.2));
          vec3 lateral=vec3(1.,0.,0.)-2.*bisector.x*bisector/max(dot(bisector,bisector),1e-7);
        #else
          vec3 lateral=normalize(cross(axis,abs(axis.x)<.92?vec3(1.,0.,0.):vec3(0.,0.,1.)));
        #endif
        vec3 radial=cross(axis,lateral);
        float phi=rand(id+7.)*6.2831853+sin(5.*t+id)*.16;
        // ガイドの根元が固定されても、複製した毛を最初から広げると頭皮から浮く。
        float spread=uv1.y*(.21+.96*rand(id+2.))*(.28+sin(2.52*t))*smoothstep(0.,.12,t);
        #if !BOB && !MAIN_ANCHOR
          // 首を振ると外にあった毛束もパッドの下へ滑る。静止時のマスクでは判定が遅れる。
          if (wearingHeadset) {
            bool cup = strandPosition.x > 0.;
            vec2 pad = cup ? vec2(.1025,.0015) : vec2(.151,.015);
            vec2 size = cup ? vec2(.0362,.027) : vec2(.0138,.0195);
            float reach = cup ? 1.50 : 1.85;
            float seal = 1. - smoothstep(reach - .38, reach, length((strandPosition.yz - pad) / size));
            float band = smoothstep(.115, .130, strandPosition.y) * (1.-smoothstep(.017,.026,abs(strandPosition.z-.008)));
            spread = mix(spread, min(spread,.00037), max(seal,band));
          }
        #elif BOB
          // 頬の手前の細い毛がガイドごとに重なると、肌に平行な縞が出る。
          // 裾と生え際は動かさず、接触面を解く前に広がりを最大0.58mmだけ増やす。
          float cheekEdge=smoothstep(.046,.066,-restPosition.x)*smoothstep(.018,.053,restPosition.z);
          cheekEdge*=(1.-smoothstep(.014,.059,abs(restPosition.y-.063)))*(1.-smoothstep(.00048,.00073,uv1.y));
          spread+=min(.00058,1.24*spread)*cheekEdge;
        #endif
        vec3 center=strandPosition+(cos(phi)*lateral+sin(phi)*radial)*spread;
        // 中心線だけ止めても、そこから広がる細い毛が頬や耳に入る。
        float gap=_contact.w+dot(center-restPosition,_contact.xyz);
        center+=_contact.xyz*max(0.,-gap);
        vec4 eye=modelViewMatrix*vec4(center,1.);
        vec3 along=normalize(normalMatrix*axis);
        vec3 view=normalize(-eye.xyz);
        vec3 side=normalize(cross(view,along));
        float diameter=(.00005+seed*.00005)*(1.-.85*smoothstep(.63,1.,t));
        float projected=3.1*-eye.z/(resolution*projectionMatrix[1][1]);
        // 輪郭で一本が一画素を下回っても、毛の総光量を変えずに端をなじませる。
        float width=max(diameter,projected*(1.+.13*float(BOB)));
        eye.xyz+=.5*uv.x*side*width;
        gl_Position=projectionMatrix*eye;
        edge=uv.x;
        coverage=min(1.,diameter*1.67/width) * (1.-smoothstep(.89,1.,t)) * mix(.15,1.,smoothstep(0.,.07,t));
        // 産毛は細く、根元で重なる複製の被覆を抑えて生え際の密度を保つ。
        float fullness=smoothstep(.00028,.00072,uv1.y);
        coverage*=mix(.09,1.,max(fullness,smoothstep(.12,.54,t)));
        float silver=step(1.-gray,rand(id+4.));
        vec3 hair=mix(pigment,vec3(.16,.145,.132),silver);
        #if BOB
          // 毛ごとに反射角を変えるだけでは離れると平均されてしまう。
          // 動く前の毛流れを横切る位置で、隣り合う束の傾きと明るさを変える。
          vec3 mm=1000.*restPosition-vec3(0.,95.,0.);
          float closeHair=1.-smoothstep(.0007,.0021,projected);
          float variation=closeHair*(rand(uv1.x*113.)-.5);
          float fringe=smoothstep(.05,.09,strandPosition.z)*smoothstep(.071,.135,strandPosition.y);
          float rootX=mm.x-17.;
          float sweep=mm.y+.88*abs(rootX)-.003*rootX*rootX-5.;
          // 頭を一周する位相を整数周期にして、後頭部の継ぎ目でもつなぐ。
          float band=atan(mm.x,mm.z+.001)+.001*mm.y+.000022*mm.y*mm.y;
          float drift=sin(7.*band+.014*mm.y)+.42*sin(11.*band-.025*mm.y);
          float ripple=band+.029*drift;
          float bodyWave=(.56*sin(23.*ripple+.9*sin(9.*band))+.30*sin(61.*ripple+.7)+.18*drift)
                       *smoothstep(18.,57.,length(mm.xz));
          // 前髪の起伏を横髪と同じ強さにすると、寝た毛束の反射が等間隔の縞になる。
          float browWave=.31*sin(.38*sweep+sin(.12*sweep))+.16*sin(.95*sweep)+.27*variation;
          float bundle=mix(bodyWave,browWave,fringe);
          // 元映像の光沢の中心は横顔の頭頂から約16px、後頭部では約22px下。
          // 反射角を一律にすると後頭部の光沢が頭頂に集まりすぎる。
          float rear=smoothstep(15.,91.,-mm.z);
          float sideLock=smoothstep(22.,84.,-mm.x);
          vec3 key=normalize(view+normalize(vec3(-.18,1.,.28+.57*rear)));
          // 細かい乱れだけでは引きの画で均され、反射が帯状につながる。
          // 同じ毛流れの束で反射角と広がりを共有し、首を振っても追従させる。
          float lock=sin(14.*ripple+.72*drift-.019*mm.y);
          // 一束の傾きが変わると、鏡面反射も、その周りに広がる散乱光も移る。
          // 片方だけを動かすと横から見たときに白い線が残る。
          float upperLocks=smoothstep(7.,53.,mm.y)*(1.-fringe)*(.40+.89*rear);
          float curve=(.47*drift-.64*lock+.65*variation)*upperLocks;
          float highlightY=mm.y+14.*curve;
          float tilt=(.061*lock+.031*sin(37.*ripple+2.*lock))*(1.-fringe)+.092*curve;
          float mu=dot(along,key)+tilt+.071*(seed-.5)+.094*bundle+.10*variation;
          float resolved=1.-smoothstep(.00048,.00088,projected);
          float shine=(1.036+.042*resolved)*exp(-mu*mu*(48.+16.*resolved+12.*bundle+10.*lock+9.*variation))
                     +(.27-.038*resolved)*exp(-mu*mu*(8.65+1.85*resolved));
          // 前髪は斜めに寝るため、上からの反射に加えて正面からの拡散光も受ける。
          // 透明な毛は深度を書かない。反対側の束を手前と同じ濃さで重ねると、
          // 頭皮が奥の毛を隠し始める位置で、分け目に沿って光沢が途切れる。
          vec3 outward=normalize(normalMatrix*(restPosition-vec3(0.,.108,.006)));
          float facing=dot(view,outward);
          // 外周では奥行き方向に重なる毛束までの光路が長くなる。
          float grazing=1.-smoothstep(.08,.52,abs(facing));
          coverage*=1.+.62*grazing*smoothstep(-72.,18.,mm.y)*(1.-fringe);
          float upper=smoothstep(.032,.068,strandPosition.z)*smoothstep(.118,.166,strandPosition.y);
          coverage*=1.-.91*upper*(1.-smoothstep(-.32,.32,facing));
          // 額に沿う産毛は密集しても黒い輪郭線にならないよう、細い束だけ被覆を落とす。
          float down=(1.-smoothstep(.0003,.00045,uv1.y))*smoothstep(.06,.081,restPosition.z);
          down*=smoothstep(.114,.135,restPosition.y)*(1.-smoothstep(.156,.180,restPosition.y));
          coverage*=1.-(.57+.32*(seed-.5))*down;
          // こめかみ付近では、下から横へ伸びた短い生え際の毛を長い前髪が覆う。
          // 深度を書かないまま同じ密度で重ねると、斜めから見て横筋が並ぶ。
          float underBangs=smoothstep(21.,43.,-mm.x)*smoothstep(32.,62.,mm.z)*smoothstep(7.,29.,mm.y);
          float shortRoots=smoothstep(-.49,-.08,axis.y)*(1.-smoothstep(.00058,.00079,uv1.y));
          coverage*=1.-.95*shortRoots*underBangs;
          float rootEdge=fringe*smoothstep(17.,35.,mm.y)*(1.-smoothstep(54.,72.,sweep+3.*bundle));
          coverage*=1.-.57*rootEdge*(1.-down)*(.74+.26*seed);
          // 分け目直下では短い毛が同じ画素に重なる。産毛の先まで
          // 通常の毛束と同じ太さで描くと額に黒い鋸歯が残る。
          float part=fringe*(1.-smoothstep(6.,32.,abs(rootX)))*(1.-smoothstep(61.,74.,sweep+3.*bundle));
          coverage*=1.-part*(.31+.42*down);
          // 眉の付近まで同じ密度を保つと、こめかみをまたぐ板のように見える。
          float margin=strandPosition.x-.70*(strandPosition.y-.155);
          float wisps=smoothstep(-.026,.003,margin)*(1.-smoothstep(.121,.161,strandPosition.y));
          coverage*=1.-fringe*wisps*smoothstep(.41,.83,t)*(.39+.42*seed);
          float soft=dot(along,normalize(view+vec3(.09,.42,.58)));
          float broad=.63*exp(-mu*mu*18.)+.23*exp(-soft*soft*6.)+.10;
          shine=mix(shine,broad,fringe);
          // 分け目から斜めに寝る束で同じ反射が何本も並ぶ。
          // 接線ごとの反射の一部を周囲の毛からの拡散光で置き換える。
          float arc=closeHair*smoothstep(22.,59.,mm.y)*smoothstep(12.,63.,mm.z);
          float diffuse=.32+.32*smoothstep(-.17,.87,facing)+.08*(seed-.5);
          shine=mix(shine,diffuse,.32*arc);
          // 前髪の中央の密度を保ち、頬にかかる斜めの細い毛だけを間引く。
          float bangTip=closeHair*smoothstep(56.,85.,mm.z)*(1.-smoothstep(8.,36.,mm.y));
          bangTip*=smoothstep(26.,45.,-mm.x)*(1.-smoothstep(60.,79.,-mm.x));
          coverage*=1.-bangTip*(.62+.39*variation);
          shine*=1.-.33*bangTip;
          // 真横では内巻きのほぼ全幅に反射が重なる。顎側の光を残しながら、
          // 束ごとの曲がりに合わせて反射の中心と広がりをずらす。
          float roll=.16*bodyWave+.08*(seed-.5);
          float wrap=dot(along,normalize(view+normalize(vec3(.36,-.55,.71))))+roll;
          float fill=dot(along,normalize(view+normalize(vec3(-.52,-.63,.63))))+roll;
          float curl=(1.-smoothstep(.001,.057,strandPosition.y))*smoothstep(.063,.09,length(strandPosition.xz));
          float temple=smoothstep(.025,.086,abs(strandPosition.x));
          // 分け目が斜めなので、顔の正面だけを基準にすると
          // 左右の横髪から後頭部まで同じ位置に反射の帯が出る。
          float frontal=dot(view,normalize(normalMatrix[2]));
          float sideView=dot(view,normalize(normalMatrix[0]));
          float around=smoothstep(.15,.78,frontal);
          float fromRear=smoothstep(.34,.98,-frontal-.32*sideView);
          float widthFactor=1.+.39*bodyWave+.24*(seed-.5);
          float bounce=exp(-wrap*wrap*26.*widthFactor)+.84*exp(-fill*fill*43.*widthFactor);
          shine+=mix(.24,.68,temple)*curl*bounce*mix(.20,.76,around);
          shine*=1.06+(.51-.21*closeHair)*bundle+.19*variation;
          float inner=(1.-smoothstep(.051,.083,abs(strandPosition.x)))*(1.-smoothstep(.025,.074,strandPosition.y));
          // 後頭部の内側に入るほど隣の毛の遮蔽が増える。光源側の表層には反射を残す。
          float back=1.-smoothstep(-.05,.07,strandPosition.z);
          // 耳の後ろで横切る毛の裏まで光ると、頬の隙間が網状になる。
          // 縦に落ちる束まで一律に弱めると、襟足の内側が黒く潰れる。
          float innerEar=back*(1.-smoothstep(-.30,-.06,facing))*(1.-smoothstep(-15.,37.,mm.y));
          innerEar*=1.-.94*smoothstep(.25,.82,abs(axis.y));
          coverage*=1.-.86*innerEar;
          float shade=(1.-smoothstep(.086,.164,strandPosition.y))*back;
          float tip=smoothstep(.002,.055,strandPosition.y);
          float buried=(1.-smoothstep(.058,.081,abs(strandPosition.x)))*(1.-smoothstep(.028,.061,strandPosition.z));
          float ear=buried*(1.-smoothstep(.045,.101,strandPosition.y))*tip;
          float transverse=smoothstep(.61,.92,abs(axis.x))*smoothstep(.044,.068,abs(strandPosition.x));
          shine*=(1.-.93*max(ear,inner))*(1.-.32*shade)*(1.-.70*transverse);
          // 顎の前へ出る短い毛先は首の影を抜け、下からの光を拾う。
          float jaw=smoothstep(.039,.064,strandPosition.z)*(1.-smoothstep(.014,.058,strandPosition.y));
          shine+=.31*jaw*smoothstep(.08,.51,axis.z);
          // 突風で接線が急に曲がると、下側にも頭頂と同じ強さの反射が出る。
          // 毛先ほど反射の強い部分だけを圧縮する。
          float lower=1.-smoothstep(21.,62.,highlightY);
          shine/=1.+lower*shine*(.89+.64*curl+1.8*temple*smoothstep(.086,.127,strandPosition.y));
          // 動画では内巻きの折り返しと頭頂の細い束だけが白く光る。
          // 毛先全体の明るさを上げると襟足まで水平な光の帯が回る。
          float crest=smoothstep(46.,96.,highlightY)*exp(-mu*mu*74.);
          float glint=curl*temple*around*max(0.,facing)*bounce*bounce;
          // 左側の髪は内向きに折れて上からの光を受けにくい。
          // 毛流れの傾斜に沿って、正面の補助光が映る場所をずらす。
          float leftSide=smoothstep(37.,65.,-mm.x)*smoothstep(-24.,45.,mm.z);
          float rollHeight=(mm.y+64.+.37*mm.z-6.*bundle)/5.6;
          float kicker=exp(-rollHeight*rollHeight)*leftSide*around*(.64+.36*max(0.,facing));
          float sweepLight=fringe*smoothstep(17.,42.,mm.y)*exp(-soft*soft*28.);
          shine+=(.30*crest+.37*glint+.74*kicker+.19*sweepLight)*(.83+.54*bundle);
          float nape=(1.-smoothstep(-61.,-34.,mm.z))*(1.-smoothstep(-97.,-53.,mm.y));
          coverage*=1.+closeHair*nape*smoothstep(.7,.93,t)*(.51+.39*variation);
          // 襟足の内側まで透かすと肌に隙間が出る。輪郭で束から離れた末端だけを細くする。
          float looseTip=smoothstep(.00044,.00114,spread)*smoothstep(.52,.89,t+.13*variation);
          coverage*=1.-curl*grazing*looseTip*(.43+.24*variation);
          hair*=(1.-(.60-.34*nape)*max(ear,inner))*(1.-.26*shade)*(1.+.22*bundle);
          hair+=vec3(.009,.005,.004)*nape*(1.+.54*bodyWave)*smoothstep(-122.,-83.,mm.y);
          hair+=vec3(.052,.032,.022)*part;
          // 耳の横は上の髪で遮られ、襟足には反射板から光が回り込む。
          float shadeMask=(1.-smoothstep(8.,66.,mm.y))*smoothstep(-118.,-54.,mm.y);
          float occlusion=shadeMask*(.22+.29*sideLock)*(1.-.51*rear)*(1.-.76*around);
          float chestnut=.89+.21*rear-.17*sideLock*(1.-around);
          chestnut+=.39*rear*rear*rear*(1.-smoothstep(-56.,-8.,mm.y));
          float lowerLight=exp(-pow(abs(mm.y+98.-5.*bundle)/16.,2.))*rear;
          // 首に沿う暗い内側から、頬を離れた毛先にだけ補助光が回る。
          float ends=(1.-smoothstep(-105.,-62.,mm.y-7.*bundle))*smoothstep(10.,65.,mm.z);
          float sky=smoothstep(.26,.78,abs(sideView));
          float glossHeight=(highlightY-71.-14.*sideLock+23.*rear+6.*bundle+3.*variation)
                          /(14.9+5.8*rear-1.8*lock+1.4*variation-4.25*resolved);
          float luster=1.+upperLocks*clamp(-.039-.083*bundle-.066*drift+.375*variation,-.33,.22);
          float strip=exp(-glossHeight*glossHeight)*smoothstep(.2,.64,facing)*luster;
          shine*=luster;
          shine*=1.-.51*rear*(1.-smoothstep(10.,61.,highlightY));
          shine*=1.-(.09+.17*sideLock+.17*rear)*smoothstep(44.,83.,mm.y);
          float litSide=smoothstep(13.,76.,mm.x)*(1.-rear);
          shine+=(.10+.11*rear+.23*litSide+.47*sideLock)*strip*max(.1,1.+1.04*bundle+.26*lock+.49*variation);
          shine*=1.-.27*rear*smoothstep(61.,101.,mm.y);
          // 横から見た光沢の頂点は抑え、頭頂と襟側の反射の差を保つ。
          float wingLight=exp(-pow(abs(highlightY-68.)/19.,2.))*sky*(1.-rear);
          shine*=1.-.23*wingLight;
          shine+=.095*smoothstep(77.,102.,mm.y)*(.8+.56*bundle);
          shine+=.21*ends*sky*smoothstep(-.19,.66,facing)*(.81+.53*lock+.39*bundle);
          float looseEnds=(1.-smoothstep(-86.,-34.,mm.y))*smoothstep(-29.,46.,mm.z);
          shine*=1.-looseEnds*(.57-.18*sky);
          float frontFill=smoothstep(.74,.98,frontal)*smoothstep(-86.,-26.,mm.y);
          shine*=1.-fringe*(.18+.20*frontFill*(1.-strip));
          vec3 diffuseHair=hair*(.43+seed*1.17)*chestnut*(1.+(.49-.31*rear)*bodyWave+.14*lock);
          diffuseHair*=1.+.39*ends+.25*rear*shadeMask;
          tint=(diffuseHair+(vec3(.284,.233,.203)+vec3(.009,-.004,-.014)*resolved)*shine*(.39+seed))*(1.-occlusion);
          tint+=vec3(.040,.026,.018)*lowerLight*(.86+.08*bodyWave+.23*lock+.21*variation);
          tint+=vec3(.022,.011,.006)*ends*(.81+.45*bodyWave+.54*sky);
          float templeFill=sky*temple*(1.-.95*rear)+.55*sideLock*(1.-.8*around);
          tint+=vec3(.034,.020,.013)*templeFill*(1.-smoothstep(-91.,-56.,mm.y));
          tint*=1.-vec3(.05,.12,.19)*looseEnds;
          tint*=vec3(1.096,1.,.945);
          tint+=vec3(.031,.019,.013)*sky*shadeMask*(1.-rear);
          // 後頭部では隣の束からの散乱光が陰を埋める。
          // 直射光と同じ位相で強弱を付けると、耳の高さで黒い帯になる。
          float rearShade=rear*(1.-smoothstep(12.,51.,mm.y));
          float lowerBack=rearShade*smoothstep(-108.,-63.,mm.y);
          tint*=1.-(vec3(.324,.353,.411)-.24*fromRear)*lowerBack;
          tint+=vec3(.011,.005,.0025)*rearShade*(.94-.68*bodyWave);
          tint+=vec3(.118,.086,.063)*rear*strip*(.87+.36*bundle)*(1.-.58*fromRear);
          tint+=vec3(.070,.060,.055)*strip*sky*(.31+.86*max(0.,-sideView))*(1.-rear)*(.87+.35*lock);
          float high=smoothstep(66.,105.,highlightY+7.*bundle+3.*variation);
          tint*=mix(vec3(1.),vec3(.95,.86,.79)*(1.-.42*fromRear),high);
          // 頭頂は光源の映り込みより毛の内部で散乱した暖色が支配的になる。
          float catchLight=grazing*smoothstep(.08,.72,dot(outward,keyDirection));
          tint+=high*vec3(.095,.065,.052)*(.70+.30*lock+.18*seed+.46*catchLight)*(1.-.80*fromRear);
          tint*=1.-.113*fringe*(1.-.62*bundle);
          // 毛先には襟元からの青い間接光が届く。根元と同じ色で
          // 切り返しまで照らすと、影の中の短い毛まで赤く浮いてしまう。
          float lowLight=1.-smoothstep(-72.,47.,mm.y+6.*bundle);
          tint*=mix(vec3(1.),vec3(.841,.96,1.061),lowLight);
          tint+=vec3(.035,.021,.015)*shadeMask*(litSide+rear)*smoothstep(-17.,31.,mm.y);
          tint+=vec3(.023,.011,.007)*curl*temple*around*smoothstep(25.,52.,mm.z);
          // 内巻きの束を一様に暗くすると、顎の近くで折り返した
          // 毛先の反射まで消える。横髪の陰と正面の補助光を分ける。
          float foldedSide=sideLock*smoothstep(-61.,11.,mm.z)*smoothstep(.08,.58,facing);
          float belowGlint=1.-smoothstep(44.,80.,mm.y+6.*bundle);
          tint*=1.-(.56*foldedSide+.14*litSide)*belowGlint;
          tint+=vec3(.031,.020,.013)*frontFill*shadeMask*(.88+.34*bodyWave);
          tint+=vec3(.011,.007,.005)*sideLock*sky*(1.-around)*shadeMask;
          tint+=vec3(.079,.060,.048)*kicker*(.95+.68*lock+.34*variation);
          // 細い繊維の間に入る光は、髪が厚く重なる後頭部の中央ほど弱くなる。
          float layered=smoothstep(-70.,-19.,mm.y)*(1.-smoothstep(23.,56.,highlightY));
          tint*=1.-vec3(.131,.188,.228)*layered*(1.-smoothstep(-12.,71.,mm.z));
          tint=mix(tint,vec3(.024,.013,.0084)*(.72+.55*seed+.13*bodyWave),.92*innerEar);
          // 強い反射が隣の毛と重なると白く均される。寄りに限って毛筋の濃淡を残す。
          tint*=1.+resolved*(.046*bodyWave+.17*variation+.24*(seed-.62));
        #else
          vec3 halfVector=normalize(view+normalize(vec3(-.48,.85,.65)));
          float mu=dot(along,halfVector)+.11+.08*seed;
          float shine=exp(-mu*mu*29.);
          tint=hair*(.46+seed*1.14)+vec3(.036,.031,.029)*shine*(.32+seed);
          #if MAIN_ANCHOR
            // 前髪の大きなうねりと、短いもみあげでは光を拾う方向が違う。
            // 束ごとに少しずつ反射をずらし、毛先では肌が透けるようにする。
            vec3 mm = 1000.*restPosition-vec3(0.,92.,0.);
            float part = mm.x+28.+.094*mm.z;
            float temple = smoothstep(54.,69.,abs(mm.x))*smoothstep(8.,22.,mm.z)*(1.-smoothstep(-9.,18.,mm.y));
            coverage *= 1.-temple*(.67+.27*smoothstep(0.,27.,-mm.y));
            float crown = smoothstep(42.,119.,mm.y);
            float turn = .14*sin(.21*mm.x+.085*mm.y+.13*mm.z);
            float arch=dot(along,normalize(view+vec3(-.32,.97,.35)))+turn+.13*(seed-.5);
            float key=exp(-arch*arch*29.)+.31*exp(-arch*arch*6.);
            float flow=dot(along,normalize(view+vec3(.54,.69,.37)))+.06*(seed-.5);
            float rim=exp(-flow*flow*41.);
            float crest=crown*(.21+.79*smoothstep(2.,17.,abs(part)));
            float highlight=(.57+.43*smoothstep(-20.,42.,mm.z))*(.48+seed)*(.22+.78*crest);
            tint += highlight*(key*vec3(.032,.038,.059)+rim*vec3(.016,.028,.051));
            tint *= 1.-.55*temple;
          #else
            // ADの黒髪は波打った毛束ごとに反射が移る。黒い下地まで
            // 明るくすると毛先と毛先の間の陰が消える。
            vec3 mm = 1000.*restPosition-vec3(0.,123.,0.);
            float temple = smoothstep(55.,69.,abs(mm.x))*smoothstep(8.,22.,mm.z)*(1.-smoothstep(-10.,15.,mm.y));
            coverage *= 1.-temple*(.64+.26*smoothstep(0.,26.,-mm.y));
            float turn = atan(mm.x,mm.z+.001)+.0026*mm.y;
            float ripple = sin(21.*turn+.73*sin(.08*mm.y))+.47*sin(47.*turn+.04*mm.y);
            float scatter = .09*ripple+.12*(seed-.5);
            float key = dot(along,normalize(view+normalize(vec3(-.54,.83,.37))))+scatter;
            float rim = dot(along,normalize(view+normalize(vec3(.62,.84,-.32))))+.6*scatter;
            float glint = exp(-key*key*34.)+.27*exp(-key*key*8.);
            float height = smoothstep(-21.,42.,mm.y);
            float fringe = smoothstep(87.,109.,mm.z)*(1.-smoothstep(34.,79.,mm.y));
            float central = (1.-smoothstep(6.,21.,abs(mm.x+12.)))*smoothstep(75.,102.,mm.z);
            float gloss = (.19+.42*height)*(.37+seed)*(1.+.32*ripple)*(1.-.82*max(fringe,central));
            coverage *= 1.-.58*central;
            tint += gloss*(vec3(.048,.052,.065)*glint+vec3(.055,.060,.073)*exp(-rim*rim*36.));
            tint *= 1.-.49*temple-.41*max(fringe,central);
          #endif
        #endif
        // 外周で透過する逆光と、表面を走る主光源の反射。視線が回っても
        // 光源はセットに留め、毛流れと反射の半角が合う束だけが明るくなる。
        vec3 scalp=restPosition-vec3(0.,${role === "AD" ? ".132" : ".105"},.006);
        scalp.y*=.79;
        vec3 fiberNormal=normalize(normalMatrix*scalp);
        float cosine=dot(fiberNormal,view);
        float through=smoothstep(-.58,.07,cosine)*(1.-smoothstep(.04,.68,cosine));
        float backLight=through*smoothstep(-.12,.67,dot(fiberNormal,rimDirection));
        float strand=.37+.83*seed;
        float cone=dot(along,normalize(view+rimDirection))+.09*(seed-.5);
        float rimScatter=.28+.72*exp(-cone*cone*22.);
        float mainAngle=dot(along,normalize(view+keyDirection))-.11+.14*(seed-.5);
        float softGlint=exp(-mainAngle*mainAngle*56.)*smoothstep(0.,.8,dot(fiberNormal,keyDirection));
        // 茶髪を透過した光は青が吸収され、頭頂の細い筋にも地色が残る。
        vec3 transmission=mix(vec3(.061,.077,.108),vec3(.054,.036,.026),float(BOB));
        tint+=strand*(transmission*backLight*rimScatter+vec3(.017,.015,.013)*softGlint);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 tint;
      varying float coverage;
      varying float edge;
      void main(){
        gl_FragColor=vec4(tint,clamp(coverage*(1.-smoothstep(.06,1.,abs(edge))),0.,1.));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const eye = new THREE.Vector3();
  material.onBeforeRender = (renderer, _scene, camera, geometry, object) => {
    const height = Math.max(1, renderer.getCurrentViewport(viewport).w);
    material.uniforms.resolution.value = height;
    const crew = role === "AD";
    if (crew) {
      const band = object.parent?.children.find(item => item.name === "Headset");
      material.uniforms.wearingHeadset.value = !!band?.visible;
    }
    // 反射や全景で 1 本が 1 画素を大きく下回るときは、束の描画本数を落とす。
    eye.setFromMatrixPosition(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    const perspective = camera instanceof THREE.PerspectiveCamera;
    if (perspective) {
      const depth = Math.max(0.01, -eye.z);
      const focus = camera.focus;
      const aperture = studioCocScale(focus, (2 * focus) / camera.projectionMatrix.elements[5]);
      const far = depth >= focus;
      const gap = Math.max(0, Math.abs(depth - focus) - (far ? 0.15 : 0.32));
      const radius = (height * aperture * gap * (far ? 1 : 0.48)) / depth;
      material.blendAlpha = THREE.MathUtils.smoothstep(radius, 0.45, 1.45);
    } else material.blendAlpha = 0;
    // 奥の人物を描いた後に通常の合成を挟むと、定数αのキャッシュが
    // 0でもGPU側には前の値が残り得る。合焦時は定数を参照しない。
    material.blendSrcAlpha = material.blendAlpha === 0 ? THREE.ZeroFactor : THREE.ConstantAlphaFactor;
    if (lamps) {
      const { keyDirection, rimDirection } = material.uniforms;
      keyDirection.value.copy(lamps.key).applyMatrix4(camera.matrixWorldInverse).sub(eye).normalize();
      rimDirection.value.copy(lamps.rim).applyMatrix4(camera.matrixWorldInverse).sub(eye).normalize();
    }
    const pixels = (height * camera.projectionMatrix.elements[5] * 0.12) / Math.max(0.01, -eye.z);
    if (geometry instanceof THREE.InstancedBufferGeometry)
      geometry.instanceCount = THREE.MathUtils.clamp(Math.ceil(pixels / 17), 3, 18);
  };
  return material;
}
