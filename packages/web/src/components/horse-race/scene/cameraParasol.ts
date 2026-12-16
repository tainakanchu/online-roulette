import * as THREE from "three";
import type { ModelNode } from "./models";

// CameraPlatform の支柱と親骨の寸法は course_props.py と共通。
const cx = -0.56,
  cz = -0.32,
  radius = 1.25,
  ribs = 12;

function canopy(green: THREE.Color, white: THREE.Color) {
  const positions: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const vertex = (x: number, y: number, z: number, color: THREE.Color, light: number) => {
    positions.push(cx + x, y, cz + z);
    colors.push(color.r * light, color.g * light, color.b * light);
  };
  // 骨の縫い目と、屋根から垂れに変わる折り目だけ法線を分ける。
  const span = [0, 0.055, 0.19, 0.37, 0.56, 0.79, 0.945, 1];
  for (let i = 0; i < ribs; i++) {
    const cloth = i % 2 ? green : white;
    const a = ((i + 0.5) * Math.PI * 2) / ribs;
    const along = Math.cos(Math.PI / ribs),
      across = Math.sin(Math.PI / ribs);
    const slack = 0.062 + 0.012 * Math.sin(3.7 * i);
    function row(t: number, skirt: number | null, join: boolean) {
      const drop = skirt ?? 0;
      for (let j = 0; j < span.length; j++) {
        const u = 2 * span[j] - 1;
        const belly = 1 - u * u;
        const pleat = Math.sin(10 * u + i * 1.8) * belly;
        const seam = j === 0 || j === span.length - 1 ? 0.14 : 0;
        const length = t * radius;
        // 隣り合う骨先の間を弦で結び、布目に沿って外周ほど深く落ち込ませる。
        const reach = length * along - t * t * belly * 0.029 + drop * (0.022 * pleat - 0.008 * belly);
        const side = length * u * across;
        const edge = 4.4 - 0.492 * t + 0.034 * Math.sin(Math.PI * t) - t ** 1.6 * (slack * belly + 0.008 * pleat);
        const y = edge - drop * (0.073 + 0.047 * belly + 0.006 * pleat);
        // 重ね縫いは透過光が少ない。垂れの上は折り返しの陰、下端は生成りの縁取り。
        const light = skirt == null ? 0.95 - 0.21 * belly * t - seam : (drop === 0 ? 0.49 : 0.76) + 0.09 * pleat - seam;
        const k = positions.length / 3;
        vertex(
          reach * Math.cos(a) - side * Math.sin(a),
          y,
          reach * Math.sin(a) + side * Math.cos(a),
          drop === 1 ? white : cloth,
          light
        );
        if (join && j > 0) {
          const prev = k - span.length;
          indices.push(prev - 1, prev, k - 1, prev, k, k - 1);
        }
      }
    }
    [0.034, 0.27, 0.53, 0.78, 0.975, 1].forEach((t, j) => row(t, null, j > 0));
    [0, 0.46, 0.81, 1].forEach((drop, j) => row(1, drop, j > 0));
  }
  const hub = new THREE.Color(0x41494a);
  // 親骨を束ねるキャップと、中棒を上下する金具。ロッドは親骨の途中まで差し込む。
  function fitting(rings: number[][], cap: boolean) {
    for (const [j, [r, y, tint]] of rings.entries()) {
      const start = positions.length / 3;
      for (let i = 0; i < ribs; i++) {
        const angle = (i * 2 * Math.PI) / ribs;
        vertex(r * Math.cos(angle), y, r * Math.sin(angle), hub, tint);
        const k = start + i,
          next = start + ((i + 1) % ribs);
        if (j > 0) indices.push(k - ribs, next - ribs, k, next - ribs, next, k);
        else if (cap && i > 0 && i < ribs - 1) indices.push(start, next, k);
      }
    }
  }
  fitting(
    [
      [0.032, 4.46, 1],
      [0.079, 4.4, 0.85],
      [0.068, 4.36, 0.47],
      [0.026, 4.25, 0.74],
    ],
    true
  );
  fitting(
    [
      [0.026, 3.69, 0.75],
      [0.064, 3.66, 1.3],
      [0.042, 3.53, 0.75],
      [0.026, 3.52, 0.56],
    ],
    false
  );
  const rod = [
    [-0.012, 0],
    [0, 0.014],
    [0.012, 0],
    [0, -0.014],
  ];
  for (let i = 0; i < ribs; i++) {
    const a = (i * Math.PI * 2) / ribs;
    const start = positions.length / 3;
    for (const r of [0.03, 0.55]) {
      for (const [u, h] of rod) {
        vertex(r * Math.cos(a) - u * Math.sin(a), 3.58 + r + h, r * Math.sin(a) + u * Math.cos(a), hub, 1.4);
      }
    }
    for (let j = 0; j < 4; j++) {
      const k = start + j,
        next = start + ((j + 1) % 4);
      indices.push(k, next, k + 4, next, next + 4, k + 4);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** 白い布が手すり・ポールの塗装と同じプリミティブなので、布の面だけ取り除く。 */
export function fitCameraParasol(platform: ModelNode) {
  const frame = platform.parts.find(p => p.materialName === "PaintWhite");
  const cloth = platform.parts.find(p => p.materialName === "Canvas");
  if (!frame?.geometry.index || !cloth) return;
  const vertices = frame.geometry.getAttribute("position"),
    index = frame.geometry.index.array;
  const keep: number[] = [];
  for (let i = 0; i < index.length; i += 3) {
    const face = [index[i], index[i + 1], index[i + 2]];
    if (
      face.some(j => vertices.getY(j) < 3.7) ||
      face.every(j => Math.hypot(vertices.getX(j) - cx, vertices.getZ(j) - cz) < 0.04)
    )
      keep.push(...face);
  }
  frame.geometry.setIndex(keep);
  cloth.geometry.dispose();
  cloth.geometry = canopy(cloth.color, frame.color);
  cloth.materialName = "CameraCanopy";
}
