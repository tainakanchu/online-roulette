import { PerspectiveCamera, ShaderMaterial, Vector2, WebGLRenderTarget } from "three";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";

/** 画面高14 mm、F2.8のスタジオカメラ。ぼけ半径を出力画面高の比で保持する。 */
export function studioCocScale(distance: number, fieldHeight: number) {
  const invalid = distance <= 0 || fieldHeight <= 0;
  if (invalid) return 0;
  const sensorHeight = 0.014;
  const focal = (distance * sensorHeight) / (fieldHeight + sensorHeight);
  return focal / (2 * 2.8 * fieldHeight);
}

// デスク上の指、シャツと襟の数 mm の隙間は、スタジオ全体のシャドウマップで
// 解像できない。カメラの深度で遮蔽を補い、同じ深度でレンズのぼけを求める。
const fragmentShader = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D tDiffuse;
  uniform highp sampler2D sceneDepth;
  uniform vec2 clip, plane;
  uniform float focus, aperture;
  float depthAt(vec2 uv) {
    float d = texture2D(sceneDepth,uv).r;
    return clip.x*clip.y / (clip.y + d*(clip.x-clip.y));
  }
  vec3 pointAt(vec2 uv) {
    return vec3((uv-.5)*plane,-1.)*depthAt(uv);
  }
  vec3 tangent(vec2 direction,vec3 center) {
    vec3 lo=center-pointAt(vUv-direction), hi=pointAt(vUv+direction)-center;
    // 肌と襟の境界だけは手前の面をまたがない。滑らかな面では両側を使う。
    vec3 stable = abs(hi.z) < abs(lo.z) ? hi : lo;
    float jump = abs(hi.z-lo.z) / max(.0001,length(stable));
    return mix((hi+lo)*.5,stable,smoothstep(.15,.65,jump));
  }
  const mat2 turn=mat2(-.737369,.67549,-.67549,-.737369);
  float shadow(vec2 px, float z) {
    vec3 p=vec3((vUv-.5)*plane,-1.)*z;
    vec2 span=px*clamp(.0014/(z*plane.y*px.y),1.,4.);
    vec3 n=normalize(cross(tangent(vec2(span.x,0.),p),tangent(vec2(0.,span.y),p)));
    float accumulated=0.;
    // 固定方向で襟の凹凸を拾うと、首にフリルと同じ形の影が何段も出る。
    float phase=6.283185*fract(52.982*fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
    vec2 axis=vec2(cos(phase),sin(phase));
    float sampleWidth=z*plane.y*px.y;
    const int taps=24;
    for(int i=0;i<taps;i++) {
      float r=(float(i)+.5)/float(taps);
      float radius=1.38+min(33.,.035/sampleWidth)*r*r;
      vec3 d=pointAt(vUv+px*round(radius*axis))-p;
      float length2=dot(d,d);
      float horizon=max(0.,dot(n,d)-.00015)*inversesqrt(length2+2.e-7);
      accumulated+=max(0.,horizon-.105) * (1.-smoothstep(.00008,.0022,length2));
      axis=turn*axis;
    }
    return clamp(accumulated*(2.2/float(taps)),0.,.59);
  }
  vec3 lens(vec2 px,float z,vec3 base,float transmission) {
    float farSide=step(focus,z);
    float clearance=mix(.32,.15,farSide);
    float radius=aperture*max(0.,abs(z-focus)-clearance)/z;
    radius*=mix(.48,1.,farSide);
    float blur=min(radius/px.y,12.);
    float keep=smoothstep(.58,.99,transmission);
    if(blur<.5 || keep<=0.) return base;
    vec2 axis=vec2(1.,0.);
    float weight=1.;
    vec3 total=base;
    // 奥の照明をぼかす際に、被写界深度内の毛先を色として周囲へ広げない。
    for(int i=0;i<24;i++) {
      vec2 uv=vUv+axis*sqrt((float(i)+.5)/24.)*px*blur;
      float offset=depthAt(uv)-focus;
      float farWeight=smoothstep(.1,.39,offset);
      float nearWeight=smoothstep(.22,.54,-offset);
      vec4 tap=texture2D(tDiffuse,uv);
      float w=mix(nearWeight,farWeight,farSide)*smoothstep(.60,1.,tap.a);
      total+=w*tap.rgb;
      weight+=w;
      axis=turn*axis;
    }
    return mix(base,total/weight,keep*smoothstep(.5,1.3,blur));
  }
  void main() {
    vec4 src=texture2D(tDiffuse,vUv);
    vec2 px=1./vec2(textureSize(tDiffuse,0));
    float z=depthAt(vUv);
    vec3 color=src.rgb;
    if(z<focus+.55) {
      // 深度は毛束の下地までしかない。そこに生じた遮蔽を画素全体に掛けると、
      // 手前の細い毛にも下地の隙間が黒い点列として写る。αは毛を透過した割合。
      color*=1.-src.a*shadow(px,z)*vec3(.88,.97,1.);
    }
    if(aperture>0.) {
      color=lens(px,z,color,src.a);
    }
    gl_FragColor=vec4(color,1.);
  }
`;

export class NewsLens extends ShaderPass {
  constructor() {
    super(
      new ShaderMaterial({
        name: "NewsLens",
        uniforms: {
          tDiffuse: { value: null },
          sceneDepth: { value: null },
          clip: { value: new Vector2() },
          plane: { value: new Vector2() },
          focus: { value: 0 },
          aperture: { value: 0 },
        },
        depthWrite: false,
        depthTest: false,
        vertexShader: `varying vec2 vUv;
      void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader,
      })
    );
  }

  setCamera(camera: PerspectiveCamera, source: WebGLRenderTarget, focus: number, preview: boolean) {
    const u = this.uniforms;
    u.sceneDepth.value = source.depthTexture;
    u.clip.value.set(camera.near, camera.far);
    const h = 2 / camera.projectionMatrix.elements[5];
    u.plane.value.set(h * camera.aspect, h);
    camera.focus = focus;
    u.focus.value = focus;
    // 形状の検査時には後頭部やつま先も解像したままにする。
    u.aperture.value = preview ? 0 : studioCocScale(focus, focus * h);
  }
}
