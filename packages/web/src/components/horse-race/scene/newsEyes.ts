import * as THREE from "three";
import type { Person } from "./newsHead";
import type { Portrait } from "./newsPeopleMaterials";

type Margin = THREE.Vector4[];
const count = 9;

/** 虹彩半径ごとの上下のまぶた。左右別に、実際の表情の頂点を使う。
 * 固定の弧を目の輪郭に使うと、うつむいた瞬間に上瞼の影だけが浮く。 */
export function followEyelids(face: THREE.Mesh, eye: THREE.Mesh, rows: number[][], person: Person) {
  const material = eye.material as THREE.Material;
  const profile = material.userData.lids as Margin | undefined;
  const weights = face.morphTargetInfluences;
  const targets = face.geometry.morphAttributes.position;
  if (!profile || !targets || !weights) return;
  const radius = person === "AnchorF" ? 0.00586 : 0.0061;
  const iris = eye.geometry.getAttribute("uv1");
  const cornea = eye.geometry.getAttribute("position");
  const centers = [new THREE.Vector2(), new THREE.Vector2()];
  const samples = [0, 0];
  for (let i = 0; i < iris.count; i++) {
    const near = iris.getX(i) ** 2 + iris.getY(i) ** 2 < 1;
    if (!near) continue;
    const side = cornea.getX(i) < 0 ? 0 : 1;
    centers[side].x += cornea.getX(i) - radius * iris.getX(i);
    centers[side].y += cornea.getY(i) - radius * iris.getY(i);
    samples[side]++;
  }
  centers.forEach((v, i) => v.divideScalar(Math.max(1, samples[i])));
  const rest = face.geometry.getAttribute("position");
  const xs = new Float32Array(Math.max(...rows.map(row => row.length)));
  const ys = new Float32Array(xs.length);
  material.userData.readLids = () => {
    for (let band = 0; band < rows.length; band++) {
      const ids = rows[band],
        side = band < 2 ? 0 : 1;
      const center = centers[side];
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        let x = rest.getX(id) - center.x,
          y = rest.getY(id) - center.y;
        for (let j = 0; j < targets.length; j++) {
          const w = weights[j];
          if (!w) continue;
          x += w * targets[j].getX(id);
          y += w * targets[j].getY(id);
        }
        xs[i] = (side ? x : -x) / radius;
        ys[i] = y / radius;
      }
      let j = 1;
      for (let k = 0; k < count; k++) {
        const x = (k - 4) * 0.5;
        while (j < ids.length - 1 && xs[j] < x) j++;
        const u = THREE.MathUtils.clamp((x - xs[j - 1]) / Math.max(1e-5, xs[j] - xs[j - 1]), 0, 1);
        profile[k].setComponent(band, THREE.MathUtils.lerp(ys[j - 1], ys[j], u));
      }
    }
  };
}

export function cornea(role: Person, portrait: Portrait) {
  // 眼球も顔と同じ基準姿勢に登録。閉眼時は上から瞼が覆う。
  const presenter = role === "AnchorF";
  const crew = role === "AD";
  const eye = new THREE.MeshPhysicalMaterial({
    map: portrait.skin,
    roughness: presenter ? 0.235 : 0.205,
    clearcoat: presenter ? 0.143 : 0.31,
    clearcoatRoughness: presenter ? 0.112 : 0.155,
    specularIntensity: presenter ? 0.325 : 0.27,
  });
  eye.defines = { ...eye.defines, USE_UV1: "", PRESENTER_EYE: presenter, ANCHOR_EYE: role === "AnchorM" };
  const gaze = new THREE.Vector2();
  eye.userData.gaze = gaze;
  const lids: Margin = Array.from({ length: count }, () => new THREE.Vector4(0.45, -0.94, 0.45, -0.94));
  eye.userData.lids = lids;
  const local = new THREE.Matrix4();
  const lens = new THREE.Vector3();
  const panel = new THREE.Vector3();
  const flash = new THREE.Vector3(0.15, 0.32, 1);
  const bounce = new THREE.Vector3(0, 0.14, 1);
  const height = role === "AnchorF" ? 0.095 : crew ? 0.123 : 0.092;
  const centre = new THREE.Vector3(0, height, 0.084);
  eye.onBeforeRender = (_renderer, _scene, camera, _geometry, object) => {
    eye.userData.readLids?.();
    if (!portrait.lamps) return;
    local.copy(object.matrixWorld).invert();
    lens.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(local).sub(centre).normalize();
    panel.copy(portrait.lamps.key).applyMatrix4(local).sub(centre).normalize();
    flash.addVectors(lens, panel).normalize();
    // 正面フィルはキーと独立した面。AD の側ではプロンプターの面が映る。
    bounce.copy(portrait.lamps.fill).transformDirection(local);
    // セットに向くADが踊りで客席を向くと、プロンプターは背後になり
    // 逆光側のライトが正面から角膜に映る。
    if (crew) {
      const turn = THREE.MathUtils.smoothstep(-bounce.z, 0.15, 0.72);
      panel.copy(portrait.lamps.rim).applyMatrix4(local).sub(centre).normalize();
      bounce.lerp(panel, turn);
    }
    bounce.add(lens).normalize();
  };
  eye.onBeforeCompile = shader => {
    shader.uniforms.uGaze = { value: gaze };
    shader.uniforms.uMargin = { value: lids };
    shader.uniforms.uFlash = { value: flash };
    shader.uniforms.uBounce = { value: bounce };
    shader.vertexShader =
      "varying vec2 vIris; varying float vSide;\n" +
      shader.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\nvIris=uv1;vSide=step(0.,position.x);");
    shader.fragmentShader =
      "uniform vec2 uGaze; varying vec2 vIris; varying float vSide; uniform vec4 uMargin[9]; uniform vec3 uFlash, uBounce;\n" +
      shader.fragmentShader
        .replace(
          "#include <map_fragment>",
          `float side=vSide;
        vec2 gaze=uGaze;
        float x=mix(-vIris.x,vIris.x,side);
        float lookup=clamp(2.*x+4.,0.,7.9999);
        int cell=int(lookup);
        vec4 line=mix(uMargin[cell],uMargin[cell+1],fract(lookup));
        vec2 edges=mix(line.xy,line.zw,side);
        float lower=edges.y;
        float upper=edges.x;
        float lidDistance=vIris.y-lower;
        float clearance=upper-vIris.y;
        float fineEye=1.-smoothstep(.12,.32,length(fwidth(vIris)));
        float closeEye=1.-smoothstep(.035,.09,max(length(dFdx(vIris)),length(dFdy(vIris))));
        float rimLight=smoothstep(.02,.204,clearance)*smoothstep(.01,.13,lidDistance);
        float covered=1.-smoothstep(-.04,.47,clearance);
        // 焦点は左右の目の間から約4m前方。寄りでも平行な黒目に見せない。
        gaze.x+=.014*(1.-2.*side);
        #ifdef PRESENTER_EYE
          // 眼球モデルの軸と映像の左右の虹彩中心はわずかに異なる。
          gaze -= vec2(mix(.084,.017,side),.072);
        #endif
        vec2 iris = vIris-gaze;
        #ifdef PRESENTER_EYE
          float movable = 1.-smoothstep(.82,1.7,length(vIris));
          diffuseColor *= texture2D(map,vMapUv-gaze*vec2(.025,.019)*movable);
        #else
          // 顔写真のUVをずらすと瞼まで白目に入り込む。強膜は眼窩に
          // 残し、虹彩の中心を角膜の座標で動かす。
          diffuseColor *= texture2D(map,vMapUv);
          iris.y += .144;
          iris += .12*gaze*dot(iris,gaze);
        #endif`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `#include <roughnessmap_fragment>
        #ifdef PRESENTER_EYE
          roughnessFactor -= .027*closeEye;
        #endif`
        )
        .replace(
          "#include <opaque_fragment>",
          `// 角膜の反射は顔の回転とキーライトから決める。虹彩だけを追う白点は置かない。
        float ridge=(lidDistance-.062-.009*sin(5.*x+side))/.054;
        float meniscus=exp(-ridge*ridge)*(1.-smoothstep(1.42,2.09,abs(x)));
        float glisten=.35+.21*sin(5.1*x+side)+.25*cos(10.*x+1.87*side)+.15*sin(34.*x+side);
        float water=meniscus*(.094+.73*pow(max(0.,glisten+.14*cos(x*11.+.44)),2.));
        float fold=smoothstep(1.565,2.14,-x)*(1.-smoothstep(.14,.69,lidDistance));
        float ductGleam=exp(-pow(abs(lidDistance-.143+.033*sin(9.*x))/.051,2.))*fold;
        vec2 specAt=vIris-.27*gaze;
        #ifndef PRESENTER_EYE
          specAt.y+=.144;
        #endif
        vec2 gleam=(specAt-1.25*uFlash.xy)*vec2(1.,1.38);
        float aa=clamp(.62*length(fwidth(vIris)),.008,.5);
        // 画素より小さい反射は投影面積に沿ってなだらかに減衰させる。
        vec2 footprint=sqrt(vec2(.14*.14,.102*.102)+aa*aa);
        vec2 keyOffset=gleam/footprint;
        float spec=exp(-dot(keyOffset,keyOffset))*.024/(footprint.x*footprint.y);
        vec2 reflected=specAt-1.33*uBounce.xy;
        vec2 softSize=sqrt(vec2(.173*.173,.083*.083)+aa*aa);
        vec2 lit=reflected/softSize;
        // 角膜が映すソフトボックスは瞼に近づくほど圧縮され、縁は虹彩に沿って歪む。
        lit.y+=.146*lit.x*lit.x*closeEye+.112*lit.x;
        float panel=exp(-dot(lit*lit,lit*lit))*.021/(softSize.x*softSize.y);
        float frame=(1.-smoothstep(.024,.12+aa*4.,abs(lit.x+.42)))*closeEye;
        panel*=1.-.58*frame;
        vec2 strip=(gleam-vec2(.139,-.049))/vec2(.036+aa,.065+aa);
        float edgeLight=exp(-dot(strip,strip))*closeEye;
        spec=.86*spec+.63*edgeLight;
        float falloff=smoothstep(.44,.93,uBounce.z)*smoothstep(-.052,.102,clearance);
        float blinkEdge=exp(-pow(abs(clearance-.122)/.147,2.));
        float windowLight=blinkEdge*exp(-pow(abs(reflected.x+.088)/.212,2.))*smoothstep(.63,.95,uBounce.z);
        // 低い側のパネル縁も角膜に映る。主反射が上瞼に隠れても、
        // 照明方向に従う細い反射は下に残す。
        vec2 edgeSize=sqrt(vec2(.069*.069,.041*.041)+aa*aa);
        vec2 smallPanel=(reflected+vec2(.238,.218))/edgeSize;
        float second=.00161*exp(-dot(smallPanel,smallPanel))/(edgeSize.x*edgeSize.y);
        float canopy=exp(-dot(lit,lit)*.22);
        float dilution=1.-smoothstep(.038,.348,aa);
        float diffuseFill=.89;
        #ifdef PRESENTER_EYE
          // 前髪の半影に入った右目にも、低いフィルはまつ毛の下から届く。
          diffuseFill+=.48*(1.-side);
        #endif
        float front=smoothstep(.52,.93,uFlash.z);
        float room=smoothstep(.03,.46,vIris.y+.061);
        vec3 reflection=max(vec3(0.),outgoingLight-totalDiffuse);
        vec3 glass=reflection/(1.+1.14*reflection);
        vec3 veil=vec3(.024,.022,.021)*room*smoothstep(.0,.22,clearance);
        float irisArea=1.-smoothstep(.81,1.18,length(iris));
        outgoingLight=totalDiffuse+veil*irisArea
          +glass*(.22+.68*rimLight)
          +vec3(1.08,1.03,.962)*spec*mix(.21,.95,rimLight)*front
          +vec3(.985,1.036,1.075)*diffuseFill*falloff*(panel*mix(1.81,.67,dilution)+.037*canopy+.164*windowLight+second)
          +vec3(.39,.44,.49)*(water+1.23*ductGleam)*fineEye;
        #include <opaque_fragment>`
        )
        .replace(
          "#include <color_fragment>",
          /* glsl */ `#include <color_fragment>
        float radius = length(iris);
        float angle = atan(iris.y,abs(iris.x)<1.e-7 ? 1.e-7 : iris.x);
        float spokes = .11*sin(7.*angle+2.6*radius+side)+.029*sin(16.*angle+side);
        angle += spokes*radius*.53;
        float edge = 1.-smoothstep(.79,.89,radius);
        float pupil = 1.-smoothstep(.32,.391,radius);
        float ring = (1.-smoothstep(.72,.92,radius))*smoothstep(.61,.78,radius);
        float twist = sin(angle*19.+4.5*radius)+.32*sin(angle*31.-2.2*radius);
        float branchVein = sin(13.*angle-26.*radius+twist);
        float filaments = sin(angle*67.+radius*6.+twist)*sin(angle*39.-radius*2.4+.7*twist);
        filaments *= .72+.38*branchVein+.34*sin(5.*angle+2.1*twist+1.1*side);
        float fiberMask = (1.-smoothstep(.025,.095,fwidth(iris.x)))*edge*(1.-pupil);
        vec3 tint = vec3(.088,.041,.018)*(1.+.5*filaments+.13*twist);
        #ifdef PRESENTER_EYE
          // 写真の白点を残すと視線を動かしたときに反射まで瞳孔を追いかける。
          float irisMask = 1.-smoothstep(.793,1.11,radius+.009*twist);
          vec3 irisBase = clamp(diffuseColor.rgb,vec3(.07,.033,.017),vec3(.109,.061,.035));
          // 上瞼の影を受ける虹彩の上部に対し、下側は角膜を通った光が筋に沿って返る。
          float stroma = (.6-.41*iris.y+.065*twist)*edge*(1.-pupil);
          float rays = sin(angle*33.+1.7*twist-8.*radius)*sin(angle*14.+3.*radius);
          float fleck = sin(39.*radius+2.1*rays+twist)*sin(17.*angle+twist);
          vec3 pigment = irisBase*(1.+(.14*filaments+.046*twist)*fiberMask);
          pigment += stroma*vec3(.046,.024,.009)*(1.+closeEye*(.42*rays+.4*fleck));
          float limbus = smoothstep(.69,.941,radius+.014*twist);
          float aperture = 1.-smoothstep(.335,.476,radius+.003*twist);
          pigment = mix(pigment,vec3(.012,.007,.004),.87*aperture)*(1.-.42*limbus);
          float corner = smoothstep(1.15,2.23,abs(vIris.x));
          vec3 sclera = mix(diffuseColor.rgb,vec3(.68,.557,.492),.745-.157*corner);
          sclera *= vec3(1.)-corner*vec3(.21,.334,.34);
          // 涙丘と下瞼の内側では、白目の縁にも隣接する粘膜の色が回り込む。
          float duct = smoothstep(1.21,2.02,-x);
          sclera *= vec3(1.)-duct*vec3(.08,.263,.243);
          float vessels = vIris.y+.04*sin(6.*x+side)+.019*sin(16.*x+2.*vIris.y);
          float capillary = (.5+.5*sin(18.*vessels+sin(9.*vessels+7.3*x)));
          sclera *= 1.-closeEye*corner*pow(capillary,6.)*vec3(.008,.084,.072);
          diffuseColor.rgb = mix(sclera,pigment,irisMask);
        #else
          float exposed = 1.-smoothstep(.91,1.25,length(vIris+vec2(0.,.14)));
          float shade = smoothstep(-.15,.54,vIris.y+.105*vIris.x*vIris.x);
          vec3 white = vec3(.345,.272,.28)*(1.-.67*shade-.32*smoothstep(.52,1.,-vIris.y));
          vec3 sclera = mix(diffuseColor.rgb,white,exposed);
          sclera=mix(sclera,vec3(.393,.32,.312),.18*exposed);
          #ifdef ANCHOR_EYE
            sclera *= vec3(1.,.982,.908);
          #endif
          vec3 pigment = vec3(.076,.039,.020) * (1.-.48*iris.y+.072*twist);
          pigment = mix(pigment,tint,.42*fiberMask)*(1.+.29*filaments*fiberMask);
          pigment = mix(pigment,vec3(.0037,.0027,.0029),.965*pupil)*(1.-ring*.46);
          float border = 1.-smoothstep(.728,.946,radius+.011*twist);
          diffuseColor.rgb = mix(sclera,pigment*(1.-.43*shade),border);
        #endif
        // 虹彩の陰窩は瞳孔の縁に沿って疎らに分布する。放射状の線だけでは均一な輪になる。
        float crypt=.49+.13*sin(7.*angle+.58*twist)+.058*sin(23.*angle);
        float pit=exp(-pow(abs(radius-crypt)/.076,2.))*smoothstep(-.32,.88,twist);
        float collarette=exp(-pow(abs(radius-crypt-.078)/.045,2.));
        diffuseColor.rgb*=1.+fiberMask*(.204*collarette-.48*pit);
        // 涙丘の近くでは細い血管を透かし、上まぶたの縁に近いほど光を遮る。
        float cap=1.-smoothstep(.016,.063,abs(vIris.y+.17+.08*sin(x*6.+side)+.019*sin(17.3*x+side)));
        float branch=exp(-pow(abs(vIris.y+.26+.16*sin(3.6*x+side)+.012*sin(21.*x))/.027,2.));
        float limbal=smoothstep(.986,1.62,length(iris))*smoothstep(.87,1.83,abs(x));
        diffuseColor.rgb*=vec3(1.)-.42*closeEye*limbal*(cap+.65*branch)*vec3(.09,.29,.34);
        float waterline=(1.-smoothstep(-.052,.196,lidDistance))*fineEye;
        float vessel=exp(-pow(abs(vIris.y-.089-.08*cos(4.7*x+side)+.02*sin(24.*x))/.021,2.));
        diffuseColor.rgb*=1.-closeEye*smoothstep(1.,1.92,-x)*vessel*vec3(.025,.17,.136);
        float ductEdge=smoothstep(1.41,2.105,-x);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.394,.131,.089),.35*waterline+.63*ductEdge);
        float dome=smoothstep(.86,2.,abs(x));
        diffuseColor.rgb*=vec3(1.)-dome*vec3(.069,.13,.152);
        // まつ毛の根元から上瞼の隙間を通る光だけを絞る。
        float tuft = .51+.22*sin(13.*x+side)+.17*sin(27.*x+1.1*side);
        float rootShade = (1.-smoothstep(.02,.27,clearance))*closeEye;
        diffuseColor.rgb *= vec3(1.)-covered*vec3(.385,.420,.43)-tuft*.24*rootShade;
        diffuseColor.rgb *= 1.-.21*smoothstep(.10,.79,vIris.y);
      `
        );
  };
  return eye;
}
