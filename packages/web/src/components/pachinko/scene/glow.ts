import * as THREE from "three";

// にじむ光の点（電飾の球と、球の尾）。ポストプロセスのブルームの代わりに、加算合成の点で描く。

const createGlowMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { uHalfHeight: { value: 1 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float size;
      uniform float uHalfHeight;
      varying vec3 vColor;
      void main() {
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * view;
        // 電球の載る面に半分埋もれて切れないよう、奥行きだけ手前にずらす
        gl_Position.z -= 0.0012 * gl_Position.w;
        gl_PointSize = min(160.0, size * projectionMatrix[1][1] * uHalfHeight / -view.z);
        vColor = color;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r >= 1.0) discard;
        float falloff = 1.0 - r;
        gl_FragColor = vec4(vColor * falloff * falloff * falloff, 1.0);
        #include <colorspace_fragment>
      }`,
  });

export class GlowPoints {
  readonly object: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly positions: THREE.BufferAttribute;
  private readonly colors: THREE.BufferAttribute;
  private readonly sizes: THREE.BufferAttribute;
  private readonly drawingSize = new THREE.Vector2();

  constructor(readonly count: number) {
    const geometry = new THREE.BufferGeometry();
    const attribute = (size: number) =>
      new THREE.BufferAttribute(new Float32Array(count * size), size).setUsage(THREE.DynamicDrawUsage);
    this.positions = attribute(3);
    this.colors = attribute(3);
    this.sizes = attribute(1);
    geometry.setAttribute("position", this.positions);
    geometry.setAttribute("color", this.colors);
    geometry.setAttribute("size", this.sizes);
    const material = createGlowMaterial();
    this.object = new THREE.Points(geometry, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 8;
    this.object.onBeforeRender = renderer => {
      material.uniforms.uHalfHeight.value = renderer.getDrawingBufferSize(this.drawingSize).y / 2;
      material.uniformsNeedUpdate = true;
    };
  }

  setPosition(i: number, { x, y, z }: THREE.Vector3Like) {
    this.positions.setXYZ(i, x, y, z);
    this.positions.needsUpdate = true;
  }

  setLook(i: number, color: THREE.Color, brightness: number, size: number) {
    this.colors.setXYZ(i, color.r * brightness, color.g * brightness, color.b * brightness);
    this.sizes.setX(i, size);
    this.colors.needsUpdate = true;
    this.sizes.needsUpdate = true;
  }
}

/** 並べた電球。球の本体と、にじみを一緒に光らせる */
export class LedString {
  readonly object = new THREE.Group();
  readonly count: number;
  private readonly bulbs: THREE.InstancedMesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  private readonly halo: GlowPoints;
  private readonly tint = new THREE.Color();

  constructor(
    positions: readonly THREE.Vector3[],
    private readonly radius: number
  ) {
    this.count = positions.length;
    this.bulbs = new THREE.InstancedMesh(
      new THREE.SphereGeometry(radius, 12, 8),
      new THREE.MeshBasicMaterial({ toneMapped: false }),
      this.count
    );
    this.halo = new GlowPoints(this.count);
    const matrix = new THREE.Matrix4();
    positions.forEach((position, i) => {
      this.bulbs.setMatrixAt(i, matrix.setPosition(position));
      this.bulbs.setColorAt(i, this.tint.set("#442"));
      this.halo.setPosition(i, position);
    });
    this.object.add(this.bulbs, this.halo.object);
  }

  /** level: 0 = 消灯、1 = 全灯 */
  set(i: number, color: THREE.Color, level: number) {
    this.bulbs.setColorAt(
      i,
      this.tint
        .copy(color)
        .lerp(WHITE, level * 0.45)
        .multiplyScalar(0.16 + 0.84 * level)
    );
    this.halo.setLook(i, color, level * 0.75, this.radius * 9);
    if (this.bulbs.instanceColor) this.bulbs.instanceColor.needsUpdate = true;
  }
}

const WHITE = new THREE.Color("#ffffff");

/** 点の間隔（1/60 秒に進む距離）がこれ以上なら、尾をいちばん明るくする */
const TRAIL_SPACING = 0.007;

/** 球の通った跡。小さな画面でも球を見失わないようにする */
export class BallTrail {
  readonly points: GlowPoints;
  private readonly history: THREE.Vector3[];
  private filled = 0;
  private sinceLast = 0;
  private readonly color = new THREE.Color("#ffd98a");

  constructor(length = 18) {
    this.points = new GlowPoints(length);
    this.history = Array.from({ length }, () => new THREE.Vector3());
    this.clear();
  }

  clear() {
    this.filled = 0;
    for (let i = 0; i < this.history.length; i++) this.points.setLook(i, this.color, 0, 0);
  }

  setColor(color: THREE.ColorRepresentation) {
    this.color.set(color);
  }

  push(position: THREE.Vector3, delta: number, strength: number) {
    this.sinceLast += delta;
    if (this.sinceLast >= 1 / 60 || this.filled === 0) {
      this.sinceLast = 0;
      const last = this.history.pop();
      if (last) this.history.unshift(last.copy(position));
      this.filled = Math.min(this.history.length, this.filled + 1);
    }
    this.history.forEach((point, i) => {
      const fade = i < this.filled ? 1 - i / this.history.length : 0;
      // 縁を小さく回る間は同じ所に光が重なって球を隠すので、進んだ距離が短い点ほど暗くする
      const older = this.history[Math.min(i + 1, this.filled - 1)] ?? point;
      const spread = Math.min(1, point.distanceTo(older) / TRAIL_SPACING);
      this.points.setPosition(i, point);
      this.points.setLook(i, this.color, fade * fade * 0.34 * strength * spread, 0.02 * (0.35 + 0.65 * fade));
    });
  }
}
