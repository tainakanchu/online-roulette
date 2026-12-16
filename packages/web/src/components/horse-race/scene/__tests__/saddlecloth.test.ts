import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { barrel, contour, drapedCloth, looseHem, sweptForm } from "../horseAnatomy";
import { panelLettering, saddleclothFor } from "../saddlecloth";
import { boundPanel, saddleContact, shadeSaddle } from "../saddleFabric";
import { CoatShade } from "../coatShade";
import { JockeyArticulation } from "../jockeyPose";
import { bootLeather, fitSaddle, markBootLeather, workedLeather } from "../horseTack";

// The ESM-only merge combines the two number panels after the leather
// has been cut. A single panel suffices to exercise the seat geometry.
vi.mock("three/examples/jsm/utils/BufferGeometryUtils.js", () => ({
  mergeGeometries: ([left]: THREE.BufferGeometry[]) => left.clone(),
}));

describe("boot leather", () => {
  it.each([-1, 1])("keeps the toe and front of the shin more exposed than the heel on side %i", side => {
    const calf = sweptForm(
      [
        [0.14, 1.9, 0, 0.062, 0.064],
        [0, 1.52, 0, 0.046, 0.043],
      ],
      20
    );
    const foot = contour(
      [
        [-0.18, 0.07, 0.03, 0.02],
        [0.08, 0.04, 0.01, 0.02],
      ],
      24
    );
    const exposure = (mesh: THREE.BufferGeometry, i: number) => -1 - mesh.attributes.uv.getX(i);
    markBootLeather(calf, side, true);
    markBootLeather(foot, side, false);
    expect(exposure(calf, 0)).toBeGreaterThan(exposure(calf, 10));
    expect(exposure(calf, 10 - 5 * side)).toBeGreaterThan(exposure(calf, 10 + 5 * side));
    expect(exposure(foot, foot.attributes.position.count - 1)).toBeGreaterThan(exposure(foot, 0));
    for (const mesh of [calf, foot]) {
      const uv = mesh.attributes.uv;
      expect(Array.from({ length: uv.count }, (_, i) => uv.getY(i) === side && uv.getX(i) <= -1).every(Boolean)).toBe(
        true
      );
      mesh.dispose();
    }
  });

  it("follows the rider's spray uniforms without compiling another program on a replay seek", () => {
    const uGroom = { value: new THREE.Vector3() },
      uSand = { value: new THREE.Vector2() },
      uSpray = { value: 0 };
    const boots = bootLeather({ uGroom, uSand, uSpray });
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof shadeSaddle>[0];
    boots.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    const version = boots.version;
    uSpray.value = 0.87;
    uSand.value.set(1, 1);
    expect(shader.uniforms.uSpray.value).toBe(0.87);
    expect(shader.uniforms.uSand.value).toBe(uSand.value);
    uSpray.value = 0;
    expect(shader.uniforms.uSpray.value).toBe(0);
    expect(boots.version).toBe(version);
    boots.dispose();
  });
});

describe("race saddlecloth", () => {
  it.each([-1, 1])("両側とも2桁の馬番とアバターが鞍に隠れず、長い馬名は裾に収まる（%i）", side => {
    const body = new THREE.Group(),
      mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    fitSaddle(body, (g, m) => new THREE.Mesh(g, m), mat, mat);
    const panel = boundPanel(side);
    const { position, uv, uv1 } = panel.attributes;
    const ray = new THREE.Raycaster();
    const half = side === 1 ? 1 : 0;
    let error = 0;
    for (let i = 0; i < position.count; i++) {
      error = Math.max(error, Math.abs(uv1.getX(i) * 2 - half - uv.getX(i)), Math.abs(uv1.getY(i) - uv.getY(i)));
    }
    expect(error).toBeLessThan(0.00002);
    for (const avatar of [false, true]) {
      const layout = panelLettering(side, 18, avatar, 288);
      expect(layout.nameX - layout.nameWidth / 2).toBeGreaterThan(8);
      expect(layout.nameX + layout.nameWidth / 2).toBeLessThan(248);
      if (avatar)
        expect((layout.numberX - layout.badgeX) * side).toBeGreaterThan(layout.numberWidth / 2 + layout.badgeRadius);
      let samples = 0,
        blocked = 0;
      for (let i = 0; i < position.count; i++) {
        const x = 256 * (uv1.getX(i) * 2 - half),
          y = 192 * (1 - uv1.getY(i));
        const onNumber = Math.abs(x - layout.numberX) <= layout.numberWidth / 2 && Math.abs(y - layout.numberY) < 45;
        const onBadge = avatar && Math.hypot(x - layout.badgeX, y - layout.badgeY) <= layout.badgeRadius;
        if (!onNumber && !onBadge) continue;
        samples++;
        ray.ray.origin.set(position.getX(i), position.getY(i), side);
        ray.ray.direction.set(0, 0, -side);
        ray.far = 1 - side * position.getZ(i);
        if (ray.intersectObjects(body.children, false).length) blocked++;
      }
      expect(samples).toBeGreaterThan(40);
      expect(blocked).toBe(0);
    }
    for (const part of body.children) if (part instanceof THREE.Mesh) part.geometry.dispose();
    mat.dispose();
    panel.dispose();
  });

  it("samples both moving bindings from the free corner to the girth without a frame of lag", () => {
    const panels = [-1, 1].map(boundPanel);
    const joined = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "uv"]) {
      const values = panels.flatMap(p => Array.from(p.attributes[name].array));
      joined.setAttribute(name, new THREE.Float32BufferAttribute(values, name === "uv" ? 2 : 3));
    }
    const panel = new THREE.Mesh(looseHem(joined), new THREE.MeshBasicMaterial());
    const shade = new CoatShade(),
      update = shade.bindHem(panel);
    const edge = shade.uHem.value;
    const rest = edge.map(p => p.clone());
    for (const phase of [0.17, 2.71, 4.02]) {
      panel.morphTargetInfluences!.splice(0, 3, 1, Math.sin(phase), Math.cos(phase));
      update();
      for (const start of [0, edge.length / 2]) {
        const end = start + edge.length / 2 - 1;
        expect(edge[start].x).toBeCloseTo(-0.512, 1);
        expect(edge[start].y).toBeGreaterThan(rest[start].y);
        expect(Math.abs(edge[start].z)).toBeGreaterThan(Math.abs(rest[start].z));
        expect(edge[end]).toEqual(rest[end]);
        for (let i = start; i <= end; i++) {
          expect(Math.sign(edge[i].z)).toBe(start ? 1 : -1);
          expect(edge[i].y).toBeGreaterThan(1.35);
          expect(edge[i].y).toBeLessThan(1.48);
          if (i > start) expect(edge[i].x - edge[i - 1].x).toBeCloseTo(0.055, 2);
        }
      }
    }
    panel.morphTargetInfluences!.fill(0);
    update();
    expect(edge).toEqual(rest);
    panels.forEach(p => p.dispose());
    joined.dispose();
    panel.material.dispose();
  });

  it("joins at the spine and keeps both rear bindings outside the croup", () => {
    const body = new THREE.Mesh(barrel(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const ray = new THREE.Raycaster();
    const spine = [-1, 1].map(side => {
      const panel = boundPanel(side);
      const { position, uv } = panel.attributes;
      const seam: number[][] = [];
      for (let i = 0; i < position.count; i++) {
        const { x, y, z } = new THREE.Vector3().fromBufferAttribute(position, i);
        if (uv.getY(i) === 1) {
          expect(z).toBeCloseTo(0);
          seam.push([x, y]);
          if (x < -0.54) {
            ray.ray.origin.set(x, 2, 0);
            ray.ray.direction.set(0, -1, 0);
            const gap = y - ray.intersectObject(body)[0].point.y;
            expect(gap).toBeGreaterThan(0);
            expect(gap).toBeLessThan(0.012);
          }
        }
        if (uv.getX(i) === (side > 0 ? 0 : 1)) {
          ray.ray.origin.set(x, y, side);
          ray.ray.direction.set(0, 0, -side);
          const hit = ray.intersectObject(body)[0];
          if (hit) expect(side * (z - hit.point.z)).toBeGreaterThan(0);
        }
      }
      return seam;
    });
    expect(spine[0].length).toBeGreaterThan(1);
    expect(spine[0]).toEqual(spine[1].reverse());
  });

  it("holds the saddle still while the hem billows outwards on either side", () => {
    for (const side of [-1, 1]) {
      const cloth = looseHem(boundPanel(side));
      const [lift, a, b] = cloth.morphAttributes.position!;
      let peak = 0,
        backwards = 0,
        underSaddle = 0;
      for (let i = 0; i < lift.count; i++) {
        const amp = Math.hypot(a.getZ(i), b.getZ(i));
        const extension = side * lift.getZ(i);
        peak = Math.max(peak, extension + amp);
        backwards = Math.min(backwards, extension - amp);
        if (cloth.attributes.uv.getY(i) > 0.63) underSaddle = Math.max(underSaddle, extension + amp);
      }
      expect(underSaddle).toBe(0);
      expect(backwards).toBeGreaterThanOrEqual(0);
      expect(peak).toBeGreaterThan(0.02);
      expect(peak).toBeLessThan(0.03);
    }
  });

  it.each([-1, 1])("裾の巻き上がりが外への膨らみに先行し、波は後ろへ伝わる（%i）", side => {
    const panel = looseHem(boundPanel(side));
    const { position, uv } = panel.attributes;
    const [, sin, cos] = panel.morphAttributes.position!;
    const phases: { x: number; angle: number }[] = [];
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      if (uv.getY(i) !== 0 || x > -0.3 || x < -0.49) continue;
      const lateral = Math.atan2(side * cos.getZ(i), side * sin.getZ(i));
      const vertical = Math.atan2(cos.getY(i), sin.getY(i));
      expect(Math.sin(vertical - lateral)).toBeGreaterThan(0.25);
      phases.push({ x, angle: lateral });
    }
    phases.sort((a, b) => a.x - b.x);
    expect(phases.length).toBeGreaterThan(5);
    for (let i = 1; i < phases.length; i++) {
      expect(Math.sin(phases[i].angle - phases[i - 1].angle)).toBeGreaterThan(0);
    }
    panel.dispose();
  });

  it("keeps the printed coordinates while subdividing the rolled edges", () => {
    for (const side of [-1, 1]) {
      const pattern = drapedCloth(side),
        cloth = boundPanel(side);
      const { uv, normal } = cloth.attributes;
      const coords = (p: typeof uv) =>
        new Set(Array.from({ length: p.count }, (_, i) => p.getX(i).toFixed(6) + "," + p.getY(i).toFixed(6)));
      const sewn = coords(uv),
        flat = coords(pattern.attributes.uv);
      expect(sewn.size).toBeGreaterThan(flat.size);
      expect([...flat].filter(point => !sewn.has(point))).toEqual([]);
      const n = new THREE.Vector3();
      let min = 1;
      for (let i = 0; i < normal.count; i++) min = Math.min(min, n.fromBufferAttribute(normal, i).length());
      expect(min).toBeCloseTo(1);
      cloth.dispose();
      pattern.dispose();
    }
  });

  it.each([-1, 1])("keeps the two shaded folds on the raised print and away from the seat on side %i", side => {
    const pattern = drapedCloth(side),
      cloth = boundPanel(side);
    const { position, uv, panelFolds } = cloth.attributes;
    const key = (coords: typeof uv, i: number) => coords.getX(i) + "," + coords.getY(i);
    const bed = new Map<string, number>();
    for (let i = 0; i < pattern.attributes.uv.count; i++) {
      bed.set(key(pattern.attributes.uv, i), pattern.attributes.position.getZ(i));
    }
    const peaks = [0, 0];
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      if (x > 0.025 || uv.getY(i) > 0.96) expect(panelFolds.getZ(i)).toBe(0);
      if (x < -0.34 || x > -0.18) continue;
      const rest = bed.get(key(uv, i));
      if (rest === undefined || panelFolds.getZ(i) < 0.99) continue;
      const rise = side * (position.getZ(i) - rest);
      for (let fold = 0; fold < 2; fold++) {
        if (Math.abs(panelFolds.getComponent(i, fold)) > 0.027) continue;
        expect(rise).toBeGreaterThan(0.007);
        expect(rise).toBeLessThan(0.017);
        peaks[fold]++;
      }
    }
    expect(Math.min(...peaks)).toBeGreaterThan(2);
    cloth.dispose();
    pattern.dispose();
  });

  it("occludes both panels under the seat and flap but leaves the hanging hem open to light", () => {
    const points = (...p: number[]) =>
      new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    const seat = points(-0.31, 1.8, 0.196),
      flap = points(0.07, 1.61, 0.307);
    const cloth = points(-0.31, 1.8, 0.19, -0.31, 1.8, -0.19, 0.07, 1.61, -0.3, 0.07, 1.54, 0.3, 0.07, 1.42, 0.3);
    saddleContact(cloth, seat, flap);
    const { contact } = cloth.attributes;
    expect(Array.from(contact.array).slice(0, 3)).toEqual([1, 1, 1]);
    expect(contact.getX(3)).toBeGreaterThan(0);
    expect(contact.getX(3)).toBeLessThan(0.5);
    expect(contact.getX(4)).toBe(0);
    for (const g of [seat, flap, cloth]) g.dispose();
  });

  it("shares rider joints but only wicks coat moisture into the number cloth", () => {
    const pose = new JockeyArticulation(new THREE.Group(), 37),
      shade = new CoatShade();
    const sweat = { value: 0.73 };
    shade.bind(pose.sides);
    for (const cloth of [false, true]) {
      const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof shadeSaddle>[0];
      shadeSaddle(shader, shade, cloth, sweat);
      expect(shader.uniforms.uSweat).toBe(cloth ? sweat : undefined);
      shade.uMounted.value = false;
      expect(shader.uniforms.uMounted.value).toBe(false);
      shade.uMounted.value = true;
      expect(shader.uniforms.uMounted.value).toBe(true);
      expect(shader.uniforms.uRider.value[2]).toBe(pose.sides[0].ankle.position);
      expect(shader.uniforms.uRider.value[8]).toBe(pose.sides[1].ankle.position);
      expect(shader.vertexShader.includes("attribute float contact")).toBe(cloth);
    }
  });

  it("鞍の下面が左右のゼッケンに沿い、鐙革の両端が前輪の内側に収まる", () => {
    const body = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    fitSaddle(body, (g, m) => new THREE.Mesh(g, m), mat, mat);
    const panels = [-1, 1].map(side => new THREE.Mesh(boundPanel(side), mat));
    const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    const seat = body.children[0];
    for (const x of [-0.3, -0.26, -0.22, -0.13, -0.04, 0.08]) {
      for (const z of [0.002, 0.08, 0.135, 0.153]) {
        for (const side of [-1, 1]) {
          ray.ray.origin.set(x, 2, side * z);
          const bed = ray.intersectObjects(panels, false)[0].point.y;
          const hits = ray.intersectObject(seat, false);
          const gap = hits[hits.length - 1].point.y - bed;
          expect(gap).toBeGreaterThan(-0.001);
          expect(gap).toBeLessThan(0.012);
        }
      }
    }
    const straps = body.children.filter(
      (m): m is THREE.Mesh => m instanceof THREE.Mesh && m.geometry.attributes.uv.getX(0) === 5
    );
    expect(straps).toHaveLength(2);
    for (const strap of straps) {
      const p = strap.geometry.attributes.position;
      for (const i of [0, p.count - 8]) {
        const end = new THREE.Vector3()
          .fromBufferAttribute(p, i)
          .lerp(new THREE.Vector3().fromBufferAttribute(p, i + 4), 0.5);
        ray.ray.origin.set(end.x, 2, end.z);
        const hits = ray.intersectObject(seat, false);
        expect(hits[0].point.y).toBeGreaterThan(end.y);
        expect(hits[hits.length - 1].point.y).toBeLessThan(end.y);
      }
    }
    for (const part of [...body.children, ...panels]) if (part instanceof THREE.Mesh) part.geometry.dispose();
    mat.dispose();
  });

  it("鞍の座面と左右の玉縁を同じ革で仕立て、騎手の腰と脚で空からの光を遮る", () => {
    const shade = new CoatShade();
    shade.bind(new JockeyArticulation(new THREE.Group(), 18).sides);
    const body = new THREE.Group();
    const leather = workedLeather("#332018", 0.53, shade);
    const iron = new THREE.MeshStandardMaterial();
    fitSaddle(body, (g, m) => new THREE.Mesh(g, m), leather, iron);
    const seat = body.children.filter((part): part is THREE.Mesh => {
      if (!(part instanceof THREE.Mesh) || part.material !== leather) return false;
      part.geometry.computeBoundingBox();
      return part.geometry.boundingBox!.min.x < -0.38 && part.geometry.boundingBox!.max.x > 0.24;
    });
    expect(seat).toHaveLength(3);
    for (const part of seat) {
      const { uv, position } = part.geometry.attributes;
      let error = 0;
      for (let i = 0; i < uv.count; i++) {
        error = Math.max(error, Math.abs(uv.getX(i) - position.getX(i) - 9.404));
      }
      expect(error).toBeLessThan(0.00001);
    }
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} } as Parameters<typeof shadeSaddle>[0];
    leather.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain("uMounted && uv.x > 8.9");
    expect(shader.vertexShader).toContain("vTackShade = seatCover(transformed, normal)");
    const fragment = shader.fragmentShader;
    expect(fragment).toContain("if (vStrap.x > 8.9) roughnessFactor = max(");
    // Apply the grazing response after Three sets the default reflectance
    // and before either the sun or the sky samples it.
    const response = fragment.indexOf("material.specularF90 *=");
    expect(response).toBeGreaterThan(fragment.indexOf("#include <lights_physical_fragment>"));
    expect(response).toBeLessThan(fragment.indexOf("#include <lights_fragment_begin>"));
    expect(shader.uniforms.uRider).toBe(shade.uRider);
    for (const part of body.children) if (part instanceof THREE.Mesh) part.geometry.dispose();
    leather.dispose();
    iron.dispose();
  });

  it("separates the race colors from the runner's cap", () => {
    const g1 = saddleclothFor("G1", "有馬記念");
    expect(new Set([g1.cloth, saddleclothFor("G2", "").cloth, saddleclothFor("G3", "").cloth]).size).toBe(3);
    expect(saddleclothFor("OP", "").ink).toBe(g1.ink);
    expect(saddleclothFor("", "").ink).not.toBe(g1.ink);
  });
  it("reserves the classic designs for G1", () => {
    const classic = saddleclothFor("G1", "第86回 皐月賞");
    expect(classic.cloth).toEqual(saddleclothFor("G1", "").cloth);
    expect(classic.ink).not.toEqual(saddleclothFor("G1", "").ink);
    expect(saddleclothFor("G1", "東京優駿（日本ダービー）").piping).toBeDefined();
    expect(saddleclothFor("G2", "日本ダービー")).toEqual(saddleclothFor("G2", ""));
  });
});
