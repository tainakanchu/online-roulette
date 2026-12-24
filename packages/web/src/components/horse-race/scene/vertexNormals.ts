import { BufferAttribute, type BufferGeometry } from "three";

/** The array behind a plain Float32 vector attribute. */
function plainVectors(attribute: ReturnType<BufferGeometry["getAttribute"]> | undefined) {
  if (!(attribute instanceof BufferAttribute) || attribute.normalized || attribute.itemSize !== 3) return;
  return attribute.array instanceof Float32Array ? attribute.array : undefined;
}

/** The same normals as geometry.computeVertexNormals(), bit for bit. Three passes
 * every corner through a vector and four accessors, which took a third of the time
 * needed to build a horse with its rider. Keep its order of triangles, the rounding
 * to Float32 after each addition and the multiplication by the reciprocal length. */
export function computeVertexNormals(geometry: BufferGeometry) {
  const position = geometry.getAttribute("position");
  const p = plainVectors(position);
  if (!p) return geometry.computeVertexNormals();
  let normal = geometry.getAttribute("normal");
  if (normal?.count !== position.count) normal = new BufferAttribute(new Float32Array(p.length), 3);
  const n = plainVectors(normal);
  if (!n) return geometry.computeVertexNormals();
  geometry.setAttribute("normal", normal);
  n.fill(0);
  const index = geometry.index?.array;
  const corners = index?.length ?? position.count;
  for (let i = 0; i < corners; i += 3) {
    const a = 3 * (index ? index[i] : i),
      b = 3 * (index ? index[i + 1] : i + 1),
      c = 3 * (index ? index[i + 2] : i + 2);
    const bx = p[b],
      by = p[b + 1],
      bz = p[b + 2];
    const ux = p[c] - bx,
      uy = p[c + 1] - by,
      uz = p[c + 2] - bz;
    const vx = p[a] - bx,
      vy = p[a + 1] - by,
      vz = p[a + 2] - bz;
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    if (!index) {
      // Nothing to add up. Assigning keeps the sign of a zero.
      n[a] = n[b] = n[c] = x;
      n[a + 1] = n[b + 1] = n[c + 1] = y;
      n[a + 2] = n[b + 2] = n[c + 2] = z;
      continue;
    }
    // Read all three corners before writing any. A collapsed triangle names the
    // same vertex twice, and then only the last of its sums counts.
    const ax = n[a] + x,
      ay = n[a + 1] + y,
      az = n[a + 2] + z;
    const bnx = n[b] + x,
      bny = n[b + 1] + y,
      bnz = n[b + 2] + z;
    const cx = n[c] + x,
      cy = n[c + 1] + y,
      cz = n[c + 2] + z;
    n[a] = ax;
    n[a + 1] = ay;
    n[a + 2] = az;
    n[b] = bnx;
    n[b + 1] = bny;
    n[b + 2] = bnz;
    n[c] = cx;
    n[c + 1] = cy;
    n[c + 2] = cz;
  }
  for (let i = 0; i < n.length; i += 3) {
    const x = n[i],
      y = n[i + 1],
      z = n[i + 2];
    const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[i] = x * scale;
    n[i + 1] = y * scale;
    n[i + 2] = z * scale;
  }
  normal.needsUpdate = true;
}
