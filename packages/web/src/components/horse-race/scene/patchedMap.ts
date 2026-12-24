import * as THREE from "three";

const corner = new THREE.Vector2();

/**
 * A map drawn on the CPU in which only a small part is covered at a time.
 * Three would upload all of it on every change, up to half a megabyte per
 * frame. Follow what has been drawn and erased, and send that rectangle.
 */
export class PatchedMap {
  readonly texture: THREE.DataTexture;
  /** The same pixels once more. Three never uploads this one, so it can serve as the source of a copy. */
  private readonly source: THREE.DataTexture;
  /** Everything outside is zero. */
  private readonly covered = new THREE.Box2();
  /** Everything outside equals the texture on the GPU. */
  private readonly stale = new THREE.Box2();

  constructor(
    private readonly pixels: Uint8Array,
    private readonly size: number,
    format: THREE.PixelFormat
  ) {
    this.texture = new THREE.DataTexture(pixels, size, size, format);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    // Sends the entire map once, when it is first bound or after a lost context.
    this.texture.needsUpdate = true;
    this.source = new THREE.DataTexture(pixels, size, size, format);
  }

  /** Start again with an empty map. */
  clear() {
    const { min, max } = this.covered;
    const channels = this.pixels.length / this.size ** 2;
    for (let row = min.y; row < max.y; row++) {
      this.pixels.fill(0, channels * (row * this.size + min.x), channels * (row * this.size + max.x));
    }
    this.stale.union(this.covered);
    this.covered.makeEmpty();
  }

  /** Has to be called for every rectangle that is written to. The last column and row are included. */
  cover(left: number, top: number, right: number, bottom: number) {
    if (left > right || top > bottom) return;
    for (const area of [this.covered, this.stale]) {
      area.expandByPoint(corner.set(left, top)).expandByPoint(corner.set(right + 1, bottom + 1));
    }
  }

  /** Call this from onBeforeRender of whatever samples the map. */
  upload(renderer: THREE.WebGLRenderer) {
    if (this.stale.isEmpty()) return;
    renderer.copyTextureToTexture(this.source, this.texture, this.stale, this.stale.min);
    this.stale.makeEmpty();
  }
}
