import * as THREE from "three";

// 壁面モニターを一様な青いライトにすると、写真とテロップで色が変わらない。
// カットごとに面の放射輝度を低次の球面調和関数に射影し、床・机・天井からの
// 拡散反射と足す。鏡面反射には別の PMREM と床の反射カメラを使用する。
export class StudioBounce extends THREE.LightProbe {
  private readonly sample = document.createElement("canvas");
  private version = -1;
  private depth = -1;
  constructor() {
    super();
    this.sample.width = 16;
    this.sample.height = 9;
  }

  updateWall(wall: THREE.CanvasTexture, depth: number) {
    const unchanged = wall.version === this.version && depth === this.depth;
    if (unchanged) return;
    this.version = wall.version;
    this.depth = depth;
    const ctx = this.sample.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(wall.image, 0, 0, 16, 9);
    const pixels = ctx.getImageData(0, 0, 16, 9).data;
    const basis: number[] = [];
    const direction = new THREE.Vector3(),
      radiance = new THREE.Vector3();
    const light = new THREE.Color();
    this.sh.zero();
    const add = (x: number, y: number, z: number, c: THREE.Color, weight: number) => {
      direction.set(x, y, z).normalize();
      THREE.SphericalHarmonics3.getBasisAt(direction, basis);
      radiance.set(c.r, c.g, c.b);
      this.sh.coefficients.forEach((v, i) => v.addScaledVector(radiance, basis[i] * weight));
    };
    for (let j = 0; j < 9; j++) {
      for (let i = 0; i < 16; i++) {
        const k = (j * 16 + i) * 4;
        light.setRGB(pixels[k] / 255, pixels[k + 1] / 255, pixels[k + 2] / 255, THREE.SRGBColorSpace);
        const x = (i - 7.5) * 0.4,
          y = 0.54 + (4 - j) * 0.4,
          z = -3.3 - depth;
        const omega = (0.16 * -z) / (x * x + y * y + z * z) ** 1.5;
        add(x, y, z, light, omega * 1.42);
      }
    }
    const floor = new THREE.Color("#d2c4b5"),
      ceiling = new THREE.Color("#dfeaff");
    const wood = new THREE.Color("#cb9466"),
      side = new THREE.Color("#83baff");
    for (let i = 0; i < 12; i++) {
      const x = Math.cos((i * Math.PI) / 6),
        z = Math.sin((i * Math.PI) / 6);
      add(x, -1, z, floor, 0.028);
      add(x, 1, z, ceiling, 0.034);
      add(x, -0.66, -depth + 0.1, wood, 0.007);
      add(Math.sign(x), 0.25, z, side, 0.009);
    }
  }
}

// 靴底の踵と踏み付け部を別々に床へ投影し、爪先が支点になる瞬間も
// 浮いた踵の下には濃い影を残さない。広い投影影は照明のシャドウマップが担う。
export function shoeContacts(group: THREE.Group, crew: boolean) {
  const points = new THREE.PlaneGeometry(0.74, 0.74);
  points.rotateX(-Math.PI / 2);
  const tmp = new THREE.Vector3();
  const feet = ["R", "L"].map(side => {
    const ankle = group.getObjectByName("Ankle" + side)!;
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { height: { value: new THREE.Vector2() } },
      vertexShader: `
        varying vec2 at;
        void main(){
          at=position.xz;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: `
        varying vec2 at;
        uniform vec2 height;
        float contact(vec2 p,vec2 radius,float h) {
          vec2 q=p/(radius+h*.56);
          return exp(-dot(q,q)*1.4-21.*h);
        }
        void main(){
          float heel=contact(at+vec2(0.,.088),vec2(.048,.069),height.x);
          float front=contact(at-vec2(0.,.066),vec2(.075,.123),height.y);
          float h=.5*(height.x+height.y);
          float halo=contact(at,vec2(.094,.177),h);
          // 踵と爪先だけでは、ロゴが明るく映る場所で足裏の影が途切れる。
          vec2 footprint=(at+vec2(0.,.022))/(vec2(.192,.241)+h*.54);
          float occlusion=exp(-dot(footprint,footprint)*1.42-10.*h);
          occlusion*=1.-smoothstep(.3,.366,length(at));
          float sole=.78*(heel+front)+.19*halo;
          gl_FragColor=vec4(.006,.009,.014,1.-(1.-sole)*(1.-.67*occlusion));
        }`,
    });
    const mesh = new THREE.Mesh(points, material);
    group.add(mesh);
    const base = crew ? 0.095 : 0.081;
    const locate = (z: number) => group.worldToLocal(ankle.localToWorld(tmp.set(0, -base, z)));
    const update = () => {
      const heel = locate(-0.034);
      const { x, y, z } = heel;
      const front = locate(0.127);
      mesh.position.set((front.x + x) * 0.5, 0.00075, (front.z + z) * 0.5);
      mesh.rotation.y = Math.atan2(front.x - x, front.z - z);
      material.uniforms.height.value.set(Math.max(0, y), Math.max(0, front.y));
    };
    return { update, material };
  });
  return {
    update() {
      for (const foot of feet) foot.update();
    },
    dispose() {
      for (const foot of feet) foot.material.dispose();
      points.dispose();
    },
  };
}
