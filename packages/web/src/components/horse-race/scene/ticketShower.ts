import * as THREE from "three";
import type { CourseWind } from "./wind";

export interface TicketThrow {
  x: number;
  y: number;
  z: number;
  /** Release time, in seconds relative to the winner crossing the line. */
  at: number;
}

function paperTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 80;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f6f3e6";
  ctx.fillRect(0, 0, 128, 80);
  ctx.fillStyle = "#628f78";
  ctx.fillRect(0, 0, 128, 13);
  ctx.fillStyle = "#262824";
  ctx.font = "bold 17px monospace";
  ctx.fillText("11R   07", 8, 33);
  ctx.font = "10px sans-serif";
  ctx.fillText("NAKAYAMA", 8, 48);
  for (let x = 8; x < 118; x += 4) ctx.fillRect(x, 57, (x % 3) + 1, 13);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// A folded rectangular betting slip catches light on either side as it tumbles.
// Sample absolute race time so dropped frames, restarts and VTR scrubbing all agree.
export class TicketShower {
  readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private readonly pose = new THREE.Object3D();
  private readonly gust = new THREE.Vector3();
  private readonly origin = new THREE.Vector3();
  private readonly papers;
  constructor(throwers: TicketThrow[]) {
    const geometry = new THREE.PlaneGeometry(0.17, 0.105, 2, 1);
    const vertices = geometry.attributes.position;
    for (let i = 0; i < vertices.count; i++) vertices.setZ(i, Math.abs(vertices.getX(i)) * 0.24);
    geometry.computeVertexNormals();
    // Paper close to a long lens occupies only part of the entrance pupil.
    // Retain the depth and motion of the horses behind it, especially when
    // a slip crosses the nose in the finish camera.
    const material = new THREE.MeshStandardMaterial({
      map: paperTexture(),
      side: THREE.DoubleSide,
      roughness: 0.92,
      transparent: true,
      depthWrite: false,
    });
    material.forceSinglePass = true;
    material.onBeforeCompile = shader => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        float focus = smoothstep(5.0, 30.0, length(vViewPosition));
        vec2 margin = min(vMapUv, 1.0 - vMapUv);
        float edge = smoothstep(0.0, mix(0.31, 0.014, focus), min(margin.x, margin.y));
        diffuseColor.a *= (0.08 + 0.92 * focus) * edge;
        #include <opaque_fragment>
      `
      );
    };
    this.papers = throwers.flatMap((fan, i) =>
      Array.from({ length: 3 }, (_, j) => {
        const seed = i * 3 + j;
        return {
          ...fan,
          at: fan.at + j * 0.048,
          seed,
          lift: 9.5 + ((seed * 13) % 29) * 0.14,
          side: Math.sin(seed * 2.7) * 2.4,
          forward: 1.1 + (seed % 7) * 0.36,
          spin: 3.2 + (seed % 11) * 0.33,
        };
      })
    );
    this.mesh = new THREE.InstancedMesh(geometry, material, this.papers.length);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  update(seconds: number, wind: CourseWind) {
    this.mesh.visible = false;
    if (seconds < -1.2 || seconds > 12) return;
    let count = 0;
    for (const slip of this.papers) {
      const t = seconds - slip.at;
      if (t < 0 || t > 9) continue;
      const drag = 1 - Math.exp(-1.55 * t);
      const y = slip.y + ((slip.lift + 1.5) * drag) / 1.55 - 1.5 * t;
      if (y < 0.12) continue;
      this.origin.set(slip.x, slip.y, slip.z);
      wind.sample(this.origin, slip.at, this.gust);
      const flutter = Math.sin(t * 5 + slip.seed);
      this.pose.position.set(
        slip.x + slip.side * drag + this.gust.x * t * 0.23 + 0.4 * flutter * drag,
        y + 0.12 * Math.sin(t * 6 + slip.seed) * drag,
        slip.z + slip.forward * drag + this.gust.z * t * 0.23
      );
      this.pose.rotation.set(t * slip.spin + slip.seed, flutter * 1.4, t * slip.spin * 0.66);
      this.pose.updateMatrix();
      this.mesh.setMatrixAt(count++, this.pose.matrix);
    }
    this.mesh.count = count;
    this.mesh.visible = count > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.map?.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
