import * as THREE from "three";

/** Diffuse sky hidden by the gate and the crew. The moving, directional
 * shadow still comes from the sun. Keep the contact patches in gate space
 * so they follow the apparatus and leave the course with it. */
export class GateContact extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  private readonly patch = new THREE.Matrix4();
  private readonly profile: THREE.InstancedBufferAttribute;

  constructor(capacity: number) {
    super(
      new THREE.PlaneGeometry().rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        vertexShader: `
        attribute vec2 profile;
        varying vec2 p;
        varying vec2 falloff;
        void main() {
          p = uv * 2.0 - 1.0;
          falloff = profile;
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }`,
        fragmentShader: `
        varying vec2 p;
        varying vec2 falloff;
        void main() {
          // The long sides of the partitions cast a continuous strip of
          // shade. Only the two ends fall away like a point contact.
          vec2 d = vec2(max(0.0, abs(p.x) - falloff.y) / (1.0 - falloff.y), p.y);
          float shade = max(0.0, 1.0 - dot(d, d));
          gl_FragColor = vec4(0.004, 0.007, 0.011, falloff.x * shade * shade);
        }`,
      }),
      capacity
    );
    this.count = 0;
    this.renderOrder = -1;
    this.profile = new THREE.InstancedBufferAttribute(new Float32Array(2 * capacity), 2);
    this.geometry.setAttribute("profile", this.profile);
    this.addEventListener("dispose", () => {
      this.geometry.dispose();
      this.material.dispose();
    });
  }

  place(x: number, z: number, length: number, width: number, opacity: number, flat = 0, yaw = 0, floor = 0) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    this.patch.set(
      length * c,
      0,
      width * s,
      x,
      0,
      1,
      0,
      floor + (floor > 0 ? 0.004 : 0.025),
      -length * s,
      0,
      width * c,
      z,
      0,
      0,
      0,
      1
    );
    this.setMatrixAt(this.count, this.patch);
    this.profile.setXY(this.count++, opacity, flat);
  }

  follow(index: number, z: number, opacity: number) {
    this.instanceMatrix.setComponent(index, 14, z);
    this.profile.setX(index, opacity);
    this.instanceMatrix.needsUpdate = this.profile.needsUpdate = true;
  }
}
