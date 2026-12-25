import * as THREE from "three";
import type { Pass } from "three/examples/jsm/postprocessing/Pass.js";

// three.js compiles a shader when an object is first drawn and waits for the
// result, one program after the other. With Direct3D underneath that takes far
// longer than everything else a scene does at its start. The driver can link
// many programs at a time if nobody waits. So ask for them before they are
// drawn, look up their uniforms once they are ready, and hand over the textures
// one by one.

/** What three.js r187 has, but its types leave out. */
interface Program {
  isReady(): boolean;
  getUniforms(): unknown;
}
type Drawn = THREE.Object3D & { material: THREE.Material | THREE.Material[] };
type Ask = (object: THREE.Object3D) => void;

/** Which side three.js draws into the shadow map (WebGLShadowMap). */
const SHADOW_SIDE = {
  [THREE.FrontSide]: THREE.BackSide,
  [THREE.BackSide]: THREE.FrontSide,
  [THREE.DoubleSide]: THREE.DoubleSide,
};

/** Most objects share a program with an earlier one. Look at this many before leaving the rest to the next step. */
const OBJECTS_PER_STEP = 40;
/** How long to go on before giving way, as long as there is no picture yet (ms). */
const SLICE = 25;

const isDrawn = (object: THREE.Object3D): object is Drawn => "material" in object && !!object.material;

export class ShaderWarmup {
  private readonly waiting: Drawn[] = [];
  private readonly materials = new Set<THREE.Material>();
  private readonly textures = new Set<THREE.Texture>();
  /** Programs whose uniforms were looked up. */
  private readonly known = new WeakSet<Program>();
  private readonly depth = new THREE.MeshDepthMaterial();
  private fence: WebGLSync | null = null;
  /** Programs to have in the works beside a running picture. Leave a core each to the page and the GPU process. */
  private readonly atOnce = THREE.MathUtils.clamp((navigator.hardwareConcurrency || 4) - 2, 1, 6);

  /**
   * The number of lights, the environment and the colour space of the target
   * are part of every program. Ask with the scene and the target of the real
   * picture, or three.js will compile it all again.
   */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly target: THREE.WebGLRenderTarget
  ) {}

  private get programs() {
    return (this.renderer.info.programs ?? []) as unknown as Program[];
  }

  private get gl() {
    return this.renderer.getContext() as WebGL2RenderingContext;
  }

  /** Whether the driver has finished everything it was asked for. */
  get isLinked() {
    return this.hasPassedFence() && this.programs.every(program => program.isReady());
  }

  get isIdle() {
    return this.waiting.length + this.materials.size + this.textures.size === 0 && this.isLinked;
  }

  /** Whether links may be holding up the picture. Without KHR_parallel_shader_compile they wait in line with the draws. */
  get isInTheWay() {
    return !this.hasPassedFence();
  }

  /**
   * Without KHR_parallel_shader_compile a program always claims to be ready,
   * and the first question or upload waits until all links are done. They are
   * worked off in order there, so a fence behind them tells the same.
   */
  private hasPassedFence() {
    const { gl, fence } = this;
    if (!fence) return true;
    if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) return false;
    this.dropFence();
    return true;
  }

  private setFence() {
    if (this.renderer.extensions.has("KHR_parallel_shader_compile")) return;
    const { gl } = this;
    this.dropFence();
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  private dropFence() {
    if (this.fence) this.gl.deleteSync(this.fence);
    this.fence = null;
  }

  /** Leave everything below `root`, visible or not, to step(). It has to be in the scene. */
  add(root: THREE.Object3D) {
    root.traverse(object => {
      if (isDrawn(object)) this.waiting.push(object);
    });
  }

  /**
   * Ask for everything below `root` at once, for something that is about to
   * come into the picture. Or for a part that is made anew, before the previous
   * one is disposed: three.js throws a program away with its last material.
   */
  ask(root: THREE.Object3D) {
    const drawn: Drawn[] = [];
    root.traverse(object => {
      if (isDrawn(object)) drawn.push(object);
    });
    this.compile(drawn);
  }

  /** Ask for everything that is visible now. Three.js puts the sources together on this thread, so give way in between. */
  *askForPicture(passes: readonly Pass[]) {
    const visible: Drawn[] = [];
    this.scene.traverseVisible(object => {
      if (isDrawn(object)) visible.push(object);
    });
    let from = performance.now();
    while (visible.length > 0) {
      this.compile(visible.splice(0, 8));
      if (performance.now() - from < SLICE) continue;
      yield;
      from = performance.now();
    }
    this.compilePasses(passes);
  }

  /** What the first draw would otherwise do all at once: look up the uniforms of the finished programs, and send the textures. */
  *prepareDraw() {
    const finished = this.programs.filter(program => !this.known.has(program));
    const next = () => {
      const program = finished.pop();
      if (!program) return this.sendTexture();
      this.meet(program);
      return true;
    };
    let from = performance.now();
    while (next()) {
      if (performance.now() - from < SLICE) continue;
      yield;
      from = performance.now();
    }
  }

  /** Ask for all that is waiting. A draw that comes too early then waits for the last of them, instead of for each in turn. */
  finish() {
    this.compile(this.waiting.splice(0));
  }

  /**
   * One small piece beside a running picture.
   * @returns whether there was anything to do but to wait for the driver
   */
  step() {
    if (!this.hasPassedFence()) return false;
    const { programs } = this;
    const finished: Program[] = [];
    let pending = 0;
    for (const program of programs) {
      if (!program.isReady()) pending++;
      else if (!this.known.has(program)) finished.push(program);
    }
    // First keep the driver busy, then see to what it has finished.
    if (this.waiting.length > 0 && pending < this.atOnce) {
      const { length } = programs;
      for (let i = 0; i < OBJECTS_PER_STEP && this.waiting.length > 0 && programs.length === length; i++) {
        this.compile(this.waiting.splice(0, 1));
      }
      return true;
    }
    if (finished.length > 0) {
      const from = performance.now();
      for (const program of finished) {
        this.meet(program);
        // The answer comes from the GPU process, which may be busy with the picture.
        if (performance.now() - from > 1) break;
      }
      return true;
    }
    return pending === 0 && this.sendTexture();
  }

  dispose() {
    this.waiting.length = 0;
    this.materials.clear();
    this.textures.clear();
    this.depth.dispose();
    this.dropFence();
  }

  /** Look up the uniforms of a finished program. */
  private meet(program: Program) {
    this.known.add(program);
    program.getUniforms();
  }

  private compile(objects: Drawn[]) {
    // Three.js walks through a group. Lead it to the objects alone, without
    // their children, and once more in what they cast their shadows with.
    // Stand-ins made with Object.create() would do as well, but V8 gives every
    // prototype a class of its own. From then on, each pass over the scene took
    // seven times as long.
    const batch = {
      traverseVisible() {},
      traverse: (ask: Ask) => {
        for (const object of objects) {
          if (!this.isInScene(object)) continue;
          ask(object);
          this.askForShadow(object, ask);
        }
      },
    } as unknown as THREE.Object3D;
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    const { length } = this.programs;
    try {
      for (const material of this.renderer.compile(batch, this.camera, this.scene)) this.materials.add(material);
    } finally {
      this.renderer.setRenderTarget(previous);
    }
    if (this.programs.length > length) this.setFence();
  }

  /** Something that was replaced while it waited is gone from the scene, and its materials are disposed. */
  private isInScene(object: THREE.Object3D) {
    let top = object;
    while (top.parent) top = top.parent;
    return top === this.scene;
  }

  /** Put an object into the materials with which three.js draws it into the shadow map, set up as in WebGLShadowMap.getDepthMaterial(). */
  private askForShadow(object: Drawn, ask: Ask) {
    if (!object.castShadow || !(object instanceof THREE.Mesh)) return;
    const worn = object.material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[];
    const depth = (object.customDepthMaterial as THREE.MeshDepthMaterial | undefined) ?? this.depth;
    try {
      object.material = depth;
      for (const material of [worn].flat()) {
        // Many casters share one. Three.js, too, sets it up anew for each of them.
        depth.side = material.shadowSide ?? SHADOW_SIDE[material.side];
        depth.map = material.map ?? null;
        depth.alphaMap = material.alphaMap ?? null;
        depth.alphaTest = material.alphaToCoverage ? 0.5 : material.alphaTest;
        ask(object);
      }
    } finally {
      object.material = worn;
    }
  }

  /** The quads of the passes are private. Three.js only looks at the material and at which attributes there are. */
  private compilePasses(passes: readonly Pass[]) {
    const quad: THREE.Mesh = new THREE.Mesh(new THREE.PlaneGeometry().deleteAttribute("normal"));
    const previous = this.renderer.getRenderTarget();
    const enabled = passes.filter(pass => pass.enabled);
    enabled.forEach((pass, i) => {
      // The last one goes to the screen, in its colours.
      this.renderer.setRenderTarget(i === enabled.length - 1 ? null : this.target);
      for (const material of Object.values(pass).flat()) {
        if (!(material instanceof THREE.ShaderMaterial)) continue;
        quad.material = material;
        this.renderer.compile(quad, this.camera);
      }
    });
    this.renderer.setRenderTarget(previous);
    quad.geometry.dispose();
    this.setFence();
  }

  /** @returns whether there was one left to send */
  private sendTexture() {
    const { properties } = this.renderer;
    for (;;) {
      for (const texture of this.textures) {
        this.textures.delete(texture);
        const isSent = (properties.get(texture) as { __version?: number }).__version === texture.version;
        // A photograph that has not arrived yet goes with the first draw.
        if (isSent || texture.version === 0 || texture.isRenderTargetTexture) continue;
        this.renderer.initTexture(texture);
        return true;
      }
      const [material] = this.materials;
      if (!material) return false;
      this.materials.delete(material);
      // Three.js has forgotten a material that was disposed since.
      if (!properties.has(material)) continue;
      const { uniforms = {} } = properties.get(material) as { uniforms?: Record<string, THREE.IUniform> };
      const values: unknown[] = [...Object.values(material), ...Object.values(uniforms).map(({ value }) => value)];
      for (const value of values.flat()) if (value instanceof THREE.Texture) this.textures.add(value);
    }
  }
}
