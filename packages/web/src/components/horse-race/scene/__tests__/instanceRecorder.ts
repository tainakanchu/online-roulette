import * as THREE from "three";

interface VertexBuffer {
  data: Float32Array;
}
interface Binding {
  buffer: VertexBuffer;
  size: number;
  stride: number;
  offset: number;
}
interface InstancedDraw {
  count: number;
  /** The values the shader would receive for one instance. */
  read(name: string, instance: number): number[];
}

/**
 * Three's own renderer on a context that keeps nothing but vertex data, to
 * see which instances reach the GPU at the moment they are drawn. All the
 * attributes under test are taken to be vec4, padded with zeros.
 */
export function createInstanceRecorder(attributes: string[]) {
  const names = ["position", "instanceMatrix", ...attributes];
  const draws: InstancedDraw[] = [];
  const uploads: number[] = [];
  const unbound = new Map<number, Binding>();
  let bindings = unbound;
  let current: VertexBuffer = { data: new Float32Array() };
  const context: Record<string, unknown> = {
    VERSION: 1,
    SCISSOR_BOX: 2,
    VIEWPORT: 3,
    getParameter: (name: unknown) =>
      name === 1 ? "WebGL 2.0" : name === 2 || name === 3 ? new Int32Array(4) : names.length * 4,
    getContextAttributes: () => ({ alpha: false }),
    getShaderPrecisionFormat: () => ({ precision: 23 }),
    getExtension: () => null,
    getShaderInfoLog: () => "",
    getProgramInfoLog: () => "",
    getProgramParameter: (_: unknown, name: string) =>
      name === "ACTIVE_ATTRIBUTES" ? names.length : name === "ACTIVE_UNIFORMS" ? 0 : true,
    getActiveAttrib: (_: unknown, i: number) => ({
      name: names[i],
      type: names[i] === "instanceMatrix" && "FLOAT_MAT4",
    }),
    getAttribLocation: (_: unknown, name: string) => names.indexOf(name) * 4,
    createBuffer: () => ({ data: new Float32Array() }),
    createVertexArray: () => new Map(),
    bindVertexArray: (array: typeof bindings | null) => (bindings = array ?? unbound),
    bindBuffer: (target: string, buffer: VertexBuffer) => {
      if (target === "ARRAY_BUFFER") current = buffer;
    },
    bufferData: (target: string, data: Float32Array) => {
      if (target !== "ARRAY_BUFFER") return;
      current.data = data.slice();
      uploads.push(data.length);
    },
    bufferSubData: (_: unknown, offset: number, data: Float32Array, from = 0, length = data.length) => {
      current.data.set(data.subarray(from, from + length), offset / 4);
      uploads.push(length);
    },
    vertexAttribPointer: (slot: number, size: number, _: unknown, __: unknown, stride: number, offset: number) =>
      bindings.set(slot, { buffer: current, size, stride: stride / 4, offset: offset / 4 }),
    drawElementsInstanced: (_: unknown, __: unknown, ___: unknown, ____: unknown, count: number) => {
      // A later camera may write to the same buffers again.
      const bound = new Map(
        [...bindings].map(([slot, binding]) => [slot, { ...binding, data: binding.buffer.data.slice() }])
      );
      draws.push({
        count,
        read(name, instance) {
          const slot = names.indexOf(name) * 4;
          return Array.from({ length: name === "instanceMatrix" ? 4 : 1 }, (_, column) => {
            const binding = bound.get(slot + column);
            return Array.from({ length: 4 }, (_, i) =>
              binding && i < binding.size ? binding.data[instance * binding.stride + binding.offset + i] : 0
            );
          }).flat();
        },
      });
    },
  };
  const gl = new Proxy(context, {
    get: (known, key: string) =>
      known[key] ?? (/^[A-Z][A-Z0-9_]+$/.test(key) ? key : () => (key.startsWith("create") ? {} : undefined)),
  });
  const canvas = { width: 64, height: 36, addEventListener() {}, removeEventListener() {} };
  const renderer = new THREE.WebGLRenderer({
    canvas: canvas as unknown as HTMLCanvasElement,
    context: gl as unknown as WebGL2RenderingContext,
  });
  return {
    renderer,
    /** The instanced draws of one view and the size of each vertex upload it needed. */
    render(scene: THREE.Scene, camera: THREE.Camera) {
      draws.length = uploads.length = 0;
      renderer.render(scene, camera);
      return { draws: [...draws], uploads: [...uploads] };
    },
  };
}
