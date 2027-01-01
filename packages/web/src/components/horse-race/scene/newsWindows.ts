import * as THREE from "three";

// 11 m 先の円筒は窓の外を覆うための形状で、建物までの距離を表さない。
// 高さ9 mの円筒一周に2:1の写真を貼ると、ビルが横に約3.8倍伸びる。
// 視線から等角度で引き、カメラが移動しても遠景を窓枠と一緒に動かさない。
export function skylineMaterial(city: THREE.Texture) {
  const material = new THREE.MeshBasicMaterial({ map: city, toneMapped: false });
  material.customProgramCacheKey = () => "news-skyline";
  material.onBeforeCompile = shader => {
    shader.vertexShader = `varying vec3 vSkyRay;
      ${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vSkyRay=(modelMatrix*vec4(transformed,1.)).xyz-cameraPosition;`
    );
    shader.fragmentShader = `varying vec3 vSkyRay;
      ${shader.fragmentShader}`.replace(
      "#include <map_fragment>",
      /* glsl */ `
        vec3 direction=normalize(vSkyRay);
        float longitude=atan(direction.x,-direction.z);
        float latitude=asin(clamp(direction.y,-1.,1.));
        const float repeatWidth=.92;
        vec2 at=vec2((longitude*2./PI+.52)*repeatWidth,.434+latitude*4.*repeatWidth/PI);
        vec2 dx=dFdx(at),dy=dFdy(at);
        at.x=mod(at.x,repeatWidth);
        vec3 city=textureGrad(map,at,dx,dy).rgb;
        // 写真の端の8％を重ねる。折り返して同じ建物が隣り合うのを避ける。
        if(at.x<1.-repeatWidth){
          vec3 other=textureGrad(map,at+vec2(repeatWidth,0.),dx,dy).rgb;
          city=mix(other,city,smoothstep(0.,1.-repeatWidth,at.x));
        }
        float lit=smoothstep(.14,.57,dot(city,vec3(.213,.715,.072)));
        vec3 sky=city*vec3(.72,.76,.81)+lit*city*.39;
        diffuseColor.rgb*=sky;
      `
    );
  };
  return material;
}

// 窓に映る照明は円筒の法線とカメラの位置から求める。スタジオ全体の
// キューブマップを毎フレーム作らず、発光面だけを実際の配置と交差させる。
export function windowMaterial() {
  return new THREE.ShaderMaterial({
    name: "NewsWindow",
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    vertexShader: /* glsl */ `
      varying vec3 pane;
      void main() {
        vec4 world=modelMatrix*vec4(position,1.);
        pane=world.xyz;
        gl_Position=projectionMatrix*viewMatrix*world;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 pane;
      float strip(float d, float width) {
        return 1.-smoothstep(width*.46,width,abs(d));
      }
      void main() {
        vec3 eye=normalize(pane-cameraPosition);
        vec3 n=normalize(vec3(pane.x,0.,pane.z));
        vec3 ray=reflect(eye,n);
        float fresnel=pow(1.-abs(dot(n,eye)),4.);
        vec3 light=vec3(.012,.027,.058);
        // スタジオ背面の縦型LEDと、金属見切りの細い反射
        float a=max(1.e-5,dot(ray.xz,ray.xz));
        float b=dot(ray.xz,pane.xz);
        float t=(sqrt(b*b+a*(10.64*10.64-dot(pane.xz,pane.xz)))-b)/a;
        vec3 wall=pane+t*ray;
        if(wall.z>3.64 && wall.y>0. && wall.y<5.45) {
          float index=atan(wall.x,wall.z)*6.54809;
          float d=(fract(index+.426)-.5)*1.625;
          float reach=strip(wall.y-2.7,1.56);
          light+=vec3(.36,.62,.87)*reach*(strip(d,.042)+.12*strip(d,.16));
          light+=vec3(.13,.17,.22)*strip(wall.y-2.7,.109);
        }
        // 天井のリングと手前のソフトボックス
        if(ray.y>.012) {
          vec2 ceiling=pane.xz+(4.095-pane.y)/ray.y*ray.xz;
          float ring=length(ceiling)-2.3;
          light+=vec3(.62,.74,.94)*(strip(ring,.19)+.18*strip(ring,.39));
          vec2 box=pane.xz+(4.97-pane.y)/ray.y*ray.xz;
          float bank=strip(abs(box.x)-abs(clamp(box.x,-2.46,2.46)),.29);
          float dx=mod(box.x,1.5)-.75;
          light+=vec3(.96,.92,.87)*bank*strip(dx,.51)*strip(box.y-2.7,.39);
        }
        gl_FragColor=vec4(light,.052+.23*fresnel);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
