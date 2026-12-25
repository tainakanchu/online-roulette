import * as THREE from "three";

// A telephoto shot frames a few dozen people out of a whole stand. Three
// uploads instance buffers while it collects the scene, too early for
// onBeforeRender. Its frustum test is the last call before that upload and
// comes round again for each camera, so every view picks its people there.
//
// The batches have to stay in place once they have been drawn, and keep
// frustumCulled. They cannot cast shadows either: the shadow pass shares the
// upload of the view it belongs to.

interface Lane {
  /** Complete and in order. The rest of the scene goes on writing here. */
  source: THREE.InstancedBufferAttribute;
  /** The instances in the frame, closed up at the front of the buffer. */
  drawn: THREE.InstancedBufferAttribute;
}

const extent = new THREE.Sphere();
const isInside = (plane: THREE.Plane) => plane.distanceToSphere(extent) >= 0;

/** Neighbours in the buffer mostly stand together. This many of them are ruled out with one test. */
const GROUP = 24;

/**
 * Submit only the instances inside the frame, in their original order.
 * Attributes for dynamic use may change from frame to frame, flagged with
 * needsUpdate as usual. `animate` can put off writing them until a camera is
 * about to see the instance. Padding covers motion in the vertex shader.
 * A newcomer moves everyone behind it up in the buffers. With `wholeGroups` it
 * brings along its neighbours, so that a moving camera causes fewer uploads.
 */
export function cullInstances(
  mesh: THREE.InstancedMesh,
  padding: number,
  animate?: (instance: number) => void,
  wholeGroups = false
) {
  const boxes: THREE.Box3[] = [],
    groups: THREE.Box3[] = [];
  const fixed: Lane[] = [],
    moving: Lane[] = [];
  /** The instance in each slot of the drawn buffers. */
  let order = new Uint32Array();
  let version = 0,
    current = 0;

  // Wait for the first camera. By then the light on the crowd has been baked
  // and the set has been moved into place.
  function prepare() {
    const { geometry } = mesh;
    const matrix = new THREE.Matrix4();
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.premultiply(mesh.matrixWorld);
      boxes.push(geometry.boundingBox!.clone().applyMatrix4(matrix).expandByScalar(padding));
    }
    for (let i = 0; i < boxes.length; i += GROUP) {
      groups.push(boxes.slice(i, i + GROUP).reduce((all, box) => all.union(box), new THREE.Box3()));
    }
    order = Uint32Array.from(boxes.keys());
    const lane = (source: THREE.InstancedBufferAttribute) => {
      const drawn = new THREE.InstancedBufferAttribute(source.array.slice(), source.itemSize);
      drawn.setUsage(THREE.DynamicDrawUsage);
      const lanes = source.usage === THREE.DynamicDrawUsage ? moving : fixed;
      lanes.push({ source, drawn });
      return drawn;
    };
    for (const [name, attribute] of Object.entries(geometry.attributes)) {
      if (attribute instanceof THREE.InstancedBufferAttribute) geometry.setAttribute(name, lane(attribute));
    }
    mesh.instanceMatrix = lane(mesh.instanceMatrix);
    if (mesh.instanceColor) mesh.instanceColor = lane(mesh.instanceColor);
  }

  function forward(lanes: Lane[], from: number, to: number) {
    if (from >= to) return;
    for (const { source, drawn } of lanes) {
      for (let slot = from; slot < to; slot++) drawn.copyAt(slot, source, order[slot]);
      // The very first upload sends the whole buffer and leaves its range behind.
      drawn.clearUpdateRanges();
      drawn.addUpdateRange(from * drawn.itemSize, (to - from) * drawn.itemSize);
      drawn.needsUpdate = true;
    }
  }

  mesh.intersectsFrustum = (view: THREE.Frustum) => {
    if (!view.intersectsObject(mesh)) return false;
    const first = !fixed.length;
    if (first) prepare();
    // Wide shots take in entire batches. Spare those the individual tests.
    extent.copy(mesh.boundingSphere!).applyMatrix4(mesh.matrixWorld);
    const everyone = view.planes.every(isInside);
    let count = 0,
      moved = boxes.length;
    for (let from = 0; from < boxes.length; from += GROUP) {
      if (!everyone && !view.intersectsBox(groups[from / GROUP])) continue;
      const to = Math.min(from + GROUP, boxes.length);
      let all = everyone;
      for (let i = from; i < to; i++) {
        if (!all && !view.intersectsBox(boxes[i])) continue;
        if (wholeGroups && !all) {
          // Go back for the neighbours that were passed over.
          all = true;
          i = from;
        }
        if (order[count] !== i) {
          order[count] = i;
          moved = Math.min(moved, count);
        }
        count++;
      }
    }
    mesh.count = count;
    // Slots beyond the count keep both their person and that person's looks.
    // Only their pose goes out of date.
    forward(fixed, moved, count);
    let latest = 0;
    for (const { source } of moving) latest += source.version;
    if (latest !== version) {
      version = latest;
      current = 0;
    }
    const stale = Math.min(moved, current);
    if (animate) for (let slot = stale; slot < count; slot++) animate(order[slot]);
    forward(moving, stale, count);
    current = Math.max(current, count);
    // Let the first pass through even with nobody in the frame. It compiles
    // the shader and uploads the shared vertices during the warm-up.
    return first || count > 0;
  };
}

/**
 * Several thousand sprites cost more to copy than to draw. Give each patch
 * of the stand a permanent batch of its own, and fall back to the original
 * single draw for the wide shots that take in most of the crowd.
 */
export function cullPatches(crowd: THREE.InstancedMesh, pitch: number, padding: number) {
  if (!crowd.boundingSphere) crowd.computeBoundingSphere();
  const cells = new Map<string, number[]>();
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < crowd.count; i++) {
    crowd.getMatrixAt(i, matrix);
    const key = Math.floor(matrix.elements[12] / pitch) + "/" + Math.floor(matrix.elements[14] / pitch);
    const cell = cells.get(key);
    if (cell) cell.push(i);
    else cells.set(key, [i]);
  }
  const patches = [...cells.values()].map(members => {
    const pick = (source: THREE.InstancedBufferAttribute) => {
      const { itemSize } = source;
      const picked = new THREE.InstancedBufferAttribute(new Float32Array(members.length * itemSize), itemSize);
      members.forEach((member, i) => picked.copyAt(i, source, member));
      return picked;
    };
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(crowd.geometry.index);
    for (const [name, attribute] of Object.entries(crowd.geometry.attributes)) {
      geometry.setAttribute(name, attribute instanceof THREE.InstancedBufferAttribute ? pick(attribute) : attribute);
    }
    const patch = new THREE.InstancedMesh(geometry, crowd.material, members.length);
    patch.instanceMatrix = pick(crowd.instanceMatrix);
    if (crowd.instanceColor) patch.instanceColor = pick(crowd.instanceColor);
    patch.computeBoundingBox();
    patch.boundingBox!.expandByScalar(padding);
    // Tested below, by the crowd it belongs to. Sorted as if they were still
    // one draw, neighbours on either side of a seam overlap as before.
    patch.frustumCulled = false;
    patch.boundingSphere = crowd.boundingSphere;
    crowd.add(patch);
    crowd.addEventListener("dispose", () => {
      geometry.dispose();
      patch.dispose();
    });
    return patch;
  });

  const bounds = new THREE.Box3();
  let first = true;
  crowd.intersectsFrustum = view => {
    const near = view.intersectsObject(crowd);
    let seen = 0;
    for (const patch of patches) {
      patch.visible = near && view.intersectsBox(bounds.copy(patch.boundingBox!).applyMatrix4(crowd.matrixWorld));
      if (patch.visible) seen += patch.count;
    }
    // Draw everyone the first time as well, to get the shader and the
    // buffers for the wide shots ready during the warm-up.
    const everyone = near && (first || seen > crowd.count / 2);
    if (everyone) {
      first = false;
      for (const patch of patches) patch.visible = false;
    }
    return everyone;
  };
}
