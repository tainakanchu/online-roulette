import { MathUtils, Matrix4, SkinnedMesh, Vector3 } from "three";

const { smoothstep } = MathUtils;
// 左右の肩に別々の断面を割り当てる。前後に回る角度は約6度刻み。
const columns = 23,
  rows = 50;
const dx = 0.0085,
  dTheta = 0.108;
const seamSpan = 0.024,
  gussetSpan = 0.046;

// スキニング後の胸座標から型紙へ戻す。袖と身頃で鎖骨の
// ウェイトが異なるため、局所座標の法線を直接平均しない。
function toPattern(
  target: Vector3,
  source: { x: number; y: number; z: number },
  m: Matrix4["elements"],
  n: Matrix4["elements"],
  t: number
) {
  const s = source;
  return target.set(
    s.x * (m[0] + (n[0] - m[0]) * t) + s.y * (m[1] + (n[1] - m[1]) * t) + s.z * (m[2] + (n[2] - m[2]) * t),
    s.x * (m[4] + (n[4] - m[4]) * t) + s.y * (m[5] + (n[5] - m[5]) * t) + s.z * (m[6] + (n[6] - m[6]) * t),
    s.x * (m[8] + (n[8] - m[8]) * t) + s.y * (m[9] + (n[9] - m[9]) * t) + s.z * (m[10] + (n[10] - m[10]) * t)
  );
}

function seamGrid() {
  const x = new Float32Array(columns * rows * 2),
    y = new Float32Array(x.length),
    z = new Float32Array(x.length);
  const add = (k: number, v: Vector3, w: number) => {
    x[k] += v.x * w;
    y[k] += v.y * w;
    z[k] += v.z * w;
  };
  return {
    reset() {
      x.fill(0);
      y.fill(0);
      z.fill(0);
    },
    scatter(k: number, u: number, v: number, p: Vector3) {
      add(k, p, (1 - u) * (1 - v));
      add(k + 1, p, u * (1 - v));
      add(k + columns, p, (1 - u) * v);
      add(k + columns + 1, p, u * v);
    },
    read(k: number, u: number, v: number, p: Vector3) {
      p.set(interpolate(x, k, u, v), interpolate(y, k, u, v), interpolate(z, k, u, v));
    },
  };
}

function interpolate(field: Float32Array, k: number, u: number, v: number) {
  return (
    (field[k] * (1 - u) + field[k + 1] * u) * (1 - v) + (field[k + columns] * (1 - u) + field[k + columns + 1] * u) * v
  );
}

// 身頃と袖山の表面を胸の座標で重ねる。正面からの深度だけでは
// 肩の上端・背中側に角が残るので、肩を一周する断面上の距離を使う。
function shoulderPatch(mesh: SkinnedMesh, sleeve: boolean, grid: ReturnType<typeof seamGrid>) {
  const { position, normal, restPosition: rest, _cloth: cut, uv, skinIndex, skinWeight } = mesh.geometry.attributes;
  const samples = [];
  for (let i = 0; i < position.count; i++) {
    const shoulder = sleeve
      ? uv.getY(i) < 0.301
      : cut.getZ(i) === 0 && Math.abs(rest.getX(i)) > 0.063 && rest.getY(i) > 0.965;
    if (!shoulder) continue;
    // 前身頃の襟芯は腕ではなく首まわりに留まる。袖に引かれて
    // 身頃だけが立ち上がると、ラペルの刻みを内側から突き抜ける。
    const canvas = sleeve
      ? 0
      : smoothstep(rest.getZ(i), -0.002, 0.031) * (1 - smoothstep(Math.abs(rest.getX(i)), 0.109, 0.146));
    samples.push({
      i,
      freedom: 1 - 0.87 * canvas,
      a: skinIndex.getX(i),
      b: skinIndex.getY(i),
      t: skinWeight.getY(i),
      k: 0,
      u: 0,
      v: 0,
      r: 0,
      gain: 0,
      cap: 0,
      blend: 0,
      cell: 0,
      fx: 0,
      fy: 0,
      nx: 0,
      ny: 0,
      nz: 0,
      x: 0,
      y: 0,
      z: 0,
    });
  }
  const surface = new Float32Array(columns * rows * 2),
    weights = new Float32Array(surface.length);
  const p = new Vector3(),
    q = new Vector3();
  const add = (k: number, r: number, w: number) => {
    weights[k] += w;
    surface[k] += r * w;
  };
  const panel = samples;
  // 間引きフレームでも、型紙に残す押し出し量と同じ向きを使う。
  const join: typeof panel = [];
  let count = 0;
  return {
    sampleNormals(palette: Matrix4[]) {
      for (let i = 0; i < count; i++) {
        const s = join[i];
        const a = palette[s.a].elements,
          b = palette[s.b].elements;
        p.fromBufferAttribute(normal, s.i);
        const inside = p.x * s.nx + p.y * s.ny + p.z * s.nz < 0;
        const { t } = s;
        q.set(
          p.x * (a[0] + (b[0] - a[0]) * t) + p.y * (a[4] + (b[4] - a[4]) * t) + p.z * (a[8] + (b[8] - a[8]) * t),
          p.x * (a[1] + (b[1] - a[1]) * t) + p.y * (a[5] + (b[5] - a[5]) * t) + p.z * (a[9] + (b[9] - a[9]) * t),
          p.x * (a[2] + (b[2] - a[2]) * t) + p.y * (a[6] + (b[6] - a[6]) * t) + p.z * (a[10] + (b[10] - a[10]) * t)
        ).multiplyScalar(inside ? -s.blend : s.blend);
        grid.scatter(s.cell, s.fx, s.fy, q);
      }
    },
    normals(palette: Matrix4[]) {
      for (let i = 0; i < count; i++) {
        const s = join[i];
        grid.read(s.cell, s.fx, s.fy, p);
        const m = palette[s.a].elements,
          n = palette[s.b].elements,
          t = s.t;
        toPattern(q, p, m, n, t).normalize();
        p.set(s.nx, s.ny, s.nz).normalize();
        q.lerp(p, 0.13).normalize();
        p.fromBufferAttribute(normal, s.i);
        const inside = p.dot(q) < 0;
        if (inside) q.negate();
        p.lerp(q, s.blend).normalize();
        normal.setXYZ(s.i, p.x, p.y, p.z);
      }
    },
    measure(palette: Matrix4[], reach: number[], spread = false) {
      if (!spread) {
        for (let i = 0; i < count; i++) join[i].blend = 0;
        count = 0;
      }
      surface.fill(0);
      weights.fill(0);
      for (const s of panel) {
        s.gain = 0;
        const { i, a, b, t } = s;
        p.fromBufferAttribute(position, i);
        q.copy(p).applyMatrix4(palette[b]);
        p.applyMatrix4(palette[a]).lerp(q, t);
        const x = Math.abs(p.x);
        // 横へ開いた脇は肩断面の裏に隠れる。袖下と身頃を斜め45度の
        // 断面で測り直し、脇の底だけに丸みをつける。
        const open = reach[p.x > 0 ? 1 : 0];
        const gain = !spread
          ? smoothstep(x, 0.066, 0.103) * (1 - smoothstep(x, 0.168, 0.216)) * smoothstep(p.y, -0.094, -0.032)
          : open *
            smoothstep(x, 0.113, 0.153) *
            (1 - smoothstep(x, 0.225, 0.265)) *
            smoothstep(p.y, -0.154, -0.099) *
            (1 - smoothstep(p.y, 0.0, 0.05)) *
            (1 - smoothstep(Math.abs(p.z - 0.003), 0.038, 0.083));
        if (!gain) continue;
        const y = spread ? (x - p.y) * Math.SQRT1_2 - 0.066 : p.y + 0.03,
          z = spread ? p.z + 0.001 : p.z + 0.005;
        const u = spread ? (x + p.y - 0.016) / 0.0109 : (x - 0.05) / dx,
          v = rows / 2 + Math.atan2(z, y) / (spread ? 0.13 : dTheta);
        const outside = u < 0 || u >= columns - 1 || v < 2 || v > rows - 3;
        if (outside) continue;
        const r = Math.sqrt(y * y + z * z);
        const nearAxis = r < 0.023;
        if (nearAxis) continue;
        s.gain = spread
          ? gain *
            smoothstep(y, -0.018, 0.026) *
            (0.89 + 0.026 * smoothstep(-p.y, 0.024, 0.056)) *
            (1 - 0.31 * smoothstep(p.z, 0.012, 0.04))
          : gain * 0.77 * s.freedom;
        // 挙手中は袖と身頃が胸と背でほぼ同じ傾きになる。ここを二度
        // 丸めると交互に表へ出て、縫い目がのこぎり状に裂けて見える。
        const raised = !spread && open > 0;
        s.cap = raised ? Math.min(0.98, 1.42 * gain) * open : 0;
        if (raised) {
          // 前肩は身頃と袖山の傾斜が逆向きになる。脇と同じ強さで
          // 逃がすと、ラペルの外側に縦溝が残る。
          const roll =
            smoothstep(p.z, 0.025, 0.046) *
            smoothstep(p.y, 0.004, 0.039) *
            smoothstep(x, 0.101, 0.126) *
            (1 - smoothstep(x, 0.144, 0.173));
          const blade =
            smoothstep(-p.z, 0.031, 0.052) *
            smoothstep(p.y, -0.053, -0.014) *
            smoothstep(x, 0.116, 0.15) *
            (1 - smoothstep(x, 0.171, 0.194));
          s.gain *= 1 - (0.94 - 0.73 * roll - 0.56 * blade) * open * smoothstep(Math.abs(p.z), 0.005, 0.044);
        }
        // 交点近くで腕と胴の頂点列は一致しない。脇を斜めに横切る
        // 円筒上に両面の法線を集めると、二つの型紙で同じ範囲を参照できる。
        if (open) {
          const run = MathUtils.clamp((x + p.y + 0.115) / 0.024, 0, columns - 1.001);
          const theta = spread ? (v - rows / 2) * 0.13 : Math.atan2(p.z + 0.001, (x - p.y) * Math.SQRT1_2 - 0.066);
          const angle = rows / 2 + theta / 0.184;
          const a = Math.floor(run),
            b = Math.floor(angle);
          s.cell = a + columns * (b + (p.x > 0 ? rows : 0));
          s.fx = run - a;
          s.fy = angle - b;
        }
        s.r = r;
        s.x = spread ? (Math.sign(p.x) * Math.SQRT1_2 * y) / r : 0;
        s.y = spread ? (-Math.SQRT1_2 * y) / r : y / r;
        s.z = z / r;
        const left = Math.floor(u),
          bottom = Math.floor(v);
        const k = left + columns * (bottom + (p.x > 0 ? rows : 0));
        const du = u - left,
          dv = v - bottom;
        s.k = k;
        s.u = du;
        s.v = dv;
        add(k, r, (1 - du) * (1 - dv));
        add(k + 1, r, du * (1 - dv));
        add(k + columns, r, (1 - du) * dv);
        add(k + columns + 1, r, du * dv);
      }
    },
    surface,
    weights,
    curve(other: { surface: Float32Array; weights: Float32Array }, palette: Matrix4[], span = seamSpan) {
      for (const s of panel) {
        if (!s.gain) continue;
        const { k, u, v, a, b, t } = s;
        const w = interpolate(other.weights, k, u, v);
        const empty = w === 0;
        if (empty) continue;
        const d = s.r - interpolate(other.surface, k, u, v) / w;
        const separate = Math.abs(d) >= span;
        if (separate) continue;
        // 完全に一体化すると縫い目が消える。半径差が小さい部分でだけ
        // 大きい方へ滑らかに近づけ、奥の生地は表まで引き上げない。
        const arc = ((span - d) ** 2 / (4 * span)) * (1 - smoothstep(-d, 0.002, span));
        const contact = smoothstep(w, 0, 0.32);
        const coverage = s.gain * contact;
        const lift = arc * coverage;
        const m = palette[a].elements,
          n = palette[b].elements;
        // 鎖骨のウェイトを反映した法線を型紙の座標に戻す。
        toPattern(q, s, m, n, t);
        p.fromBufferAttribute(position, s.i).addScaledVector(q, lift);
        position.setXYZ(s.i, p.x, p.y, p.z);
        // 身頃と袖山で別々に面法線を平均しても、挙手時に片側だけ暗い
        // 段が残る。接する部分だけ、脇の断面から得た共通の向きへ寄せる。
        const underarm = span === gussetSpan;
        const joint = underarm ? Math.min(0.98, 2.8 * coverage) : s.cap * contact;
        if (!joint) continue;
        const blend = joint * (1 - smoothstep(Math.abs(d), 0.009, underarm ? 0.046 : 0.024));
        if (!blend) continue;
        const fresh = s.blend === 0;
        if (fresh) {
          s.nx = s.ny = s.nz = 0;
          join[count++] = s;
        }
        s.nx += q.x * blend;
        s.ny += q.y * blend;
        s.nz += q.z * blend;
        s.blend = Math.max(s.blend, blend);
      }
      position.needsUpdate = true;
    },
  };
}

export function jacketFit(nodes: SkinnedMesh[]) {
  const coat = nodes.find(n => n.name === "SuitM"),
    arm = nodes.find(n => n.name === "SleeveM");
  const missing = !coat || !arm;
  if (missing) return;
  const grid = seamGrid();
  let pose: Matrix4[];
  const shell = shoulderPatch(coat, false, grid),
    sleeve = shoulderPatch(arm, true, grid);
  // 胸を傾けるダンスでも、上腕が体幹から離れた側だけ脇を開く。
  const joints = ["R", "L"].map(side => {
    const shoulder = arm.skeleton.getBoneByName("Shoulder" + side)!;
    const elbow = arm.skeleton.getBoneByName("Elbow" + side)!;
    return { index: arm.skeleton.bones.indexOf(shoulder), bone: elbow.position };
  });
  const axis = new Vector3();
  const spread = [0, 0];
  const curve = (palette: Matrix4[]) => {
    for (let i = 0; i < 2; i++) {
      const { index, bone } = joints[i];
      axis.copy(bone).transformDirection(palette[index]);
      spread[i] = smoothstep(Math.abs(axis.x), 0.32, 0.78) * smoothstep(axis.y, -0.69, -0.11);
    }
    shell.measure(palette, spread);
    sleeve.measure(palette, spread);
    shell.curve(sleeve, palette);
    sleeve.curve(shell, palette);
    const closed = spread[0] === 0 && spread[1] === 0;
    if (closed) return;
    pose = palette;
    shell.measure(palette, spread, true);
    sleeve.measure(palette, spread, true);
    shell.curve(sleeve, palette, gussetSpan);
    sleeve.curve(shell, palette, gussetSpan);
  };
  return {
    curve,
    normals() {
      const closed = spread[0] === 0 && spread[1] === 0;
      if (closed) return;
      grid.reset();
      shell.sampleNormals(pose);
      sleeve.sampleNormals(pose);
      shell.normals(pose);
      sleeve.normals(pose);
    },
  };
}
