import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { expect, it } from "vitest";
import { expandNormals } from "../models";
import { NewsHead } from "../newsHead";
import { modelBytes } from "./modelBytes";

async function load(name: string) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return expandNormals(await loader.parseAsync(await modelBytes("news-" + name + ".glb"), ""));
}

it("圧縮後の3人のまつ毛は左右のまぶたに沿い、視線とまばたきで閉じる", async () => {
  const [anchors, ad, equipment] = await Promise.all([load("anchors"), load("ad"), load("equipment")]);
  for (const role of ["AnchorM", "AnchorF", "AD"] as const) {
    const human = role === "AD" ? ad : anchors;
    const surface = new THREE.MeshBasicMaterial();
    surface.userData.gaze = new THREE.Vector2();
    const margin = Array.from({ length: 9 }, () => new THREE.Vector4());
    surface.userData.lids = margin;
    const head = new NewsHead({ human, equipment, wardrobe: equipment }, role, new THREE.Vector3(), () => surface);
    const face = head.getObjectByName("Face") as THREE.Mesh;
    const lashes = head.getObjectByName("Lashes") as THREE.Mesh;
    const source = lashes.geometry;
    const pos = source.getAttribute("position");
    const blink = source.morphAttributes.position![face.morphTargetDictionary!.Blink];
    const extent = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
    expect(extent.min.x).toBeLessThan(-0.04);
    expect(extent.max.x).toBeGreaterThan(0.04);
    expect(extent.max.x).toBeLessThan(0.052);
    expect(extent.min.z).toBeGreaterThan(0.073);
    expect(pos.count).toBeGreaterThan(1200);
    expect(Math.min(...Array.from({ length: blink.count }, (_, i) => blink.getY(i)))).toBeLessThan(-0.007);
    expect(lashes.morphTargetInfluences).toBe(face.morphTargetInfluences);
    // 完全閉眼で上まつ毛の根元が下まぶたの裏へ突き抜けない。
    const rows: number[][] = human.scene.getObjectByName(head.name)!.userData.eyelids;
    const shape = face.geometry.morphAttributes.position![face.morphTargetDictionary!.Blink];
    const base = face.geometry.getAttribute("position");
    const strands = source.getAttribute("strand");
    // 毛先まで単調に細くなり、次の根元で幅が戻る。左右の毛根を太さに依らず拾う。
    const roots = Array.from({ length: pos.count }, (_, i) => i).filter(
      i => strands.getZ(i) > 0 && strands.getX(i) < 0 && (i === 0 || strands.getY(i) > strands.getY(i - 2))
    );
    expect(roots.length).toBe(role === "AnchorF" ? 164 : 130);
    const widths = roots.map(i => strands.getY(i));
    expect(Math.max(...widths) / Math.min(...widths)).toBeGreaterThan(1.4);
    for (const sign of [-1, 1]) {
      const xs = roots.map(i => sign * pos.getX(i)).filter(x => x > 0);
      const separation = xs.slice(1).map((x, i) => x - xs[i]);
      expect(Math.min(...separation)).toBeGreaterThan(0);
      expect(Math.max(...separation) / Math.min(...separation)).toBeGreaterThan(3);
    }
    const lower = [rows[1], rows[3]].map(row =>
      row.map(i => ({
        x: Math.abs(base.getX(i) + shape.getX(i)),
        y: base.getY(i) + shape.getY(i),
      }))
    );
    const gaps = roots.map(i => {
      const x = pos.getX(i) + blink.getX(i);
      const row = lower[x > 0 ? 1 : 0];
      let j = 1;
      while (j < row.length - 1 && row[j].x < Math.abs(x)) j++;
      const a = row[j - 1],
        b = row[j];
      const u = THREE.MathUtils.clamp((Math.abs(x) - a.x) / Math.max(0.00001, b.x - a.x), 0, 1);
      return THREE.MathUtils.lerp(a.y, b.y, u) - pos.getY(i) - blink.getY(i);
    });
    expect(Math.max(...gaps)).toBeLessThan(0.00012);
    surface.userData.readLids();
    const open = margin[4].clone();
    expect(open.x - open.y).toBeGreaterThan(1);
    expect(open.z - open.w).toBeGreaterThan(1);
    // 横に口を開く発音では目を細めず、笑顔で頬を上げたときだけ
    // まつ毛と角膜の影に使う両目の下縁が一緒に上がる。
    head.setExpression(0.4, 0, 0, { lips: -0.9, cheek: 0.4, tighten: 0 });
    surface.userData.readLids();
    expect(margin[4].y).toBeCloseTo(open.y, 2);
    expect(margin[4].w).toBeCloseTo(open.w, 2);
    const grin = { cheek: 0.81, tighten: 0.1 };
    head.setExpression(0.4, 0, 0.87, grin);
    surface.userData.readLids();
    const smiling = margin[4].clone();
    expect(smiling.y - open.y).toBeGreaterThan(0.18);
    expect(smiling.w - open.w).toBeGreaterThan(0.18);
    for (let i = 1; i <= 10; i++) {
      head.setExpression(0.4, i / 10, 0.87, grin);
      surface.userData.readLids();
      const next = margin[4];
      expect(next.x - next.y).toBeLessThan(smiling.x - smiling.y);
      expect(next.z - next.w).toBeLessThan(smiling.z - smiling.w);
      smiling.copy(next);
    }
    expect(smiling.x - smiling.y).toBeLessThan(0.03);
    expect(smiling.z - smiling.w).toBeLessThan(0.03);
    head.setExpression(0, 0);
    head.setGaze(0, 1.65);
    surface.userData.readLids();
    expect(margin[4].x).toBeLessThan(open.x - 0.25);
    expect(margin[4].z).toBeLessThan(open.z - 0.25);
    const closure = face.morphTargetInfluences![face.morphTargetDictionary!.Blink];
    expect(closure).toBeGreaterThan(0.32);
    expect(closure).toBeLessThan(0.66);
    head.setExpression(0.2, 1, 0.6);
    expect(lashes.morphTargetInfluences![face.morphTargetDictionary!.Blink]).toBe(1);
    surface.userData.readLids();
    expect(margin[4].x - margin[4].y).toBeLessThan(0.3);
    expect(margin[4].z - margin[4].w).toBeLessThan(0.3);
    expect(margin.every(row => row.toArray().every(Number.isFinite))).toBe(true);
    head.setGaze(0, 0);
    head.setExpression(0, 0);
    surface.userData.readLids();
    expect(margin[4].toArray()).toEqual(open.toArray());
    const at = head.position.clone().add(new THREE.Vector3(0, 0.1, 4));
    head.rotation.y = 0.22;
    head.lookToCamera(at, 0, 0, 0, 0.22);
    expect(surface.userData.gaze.x).toBeLessThan(-0.32);
    head.rotation.y = -0.22;
    head.lookToCamera(at, 0, 0, 0, -0.22);
    expect(surface.userData.gaze.x).toBeGreaterThan(0.32);
    head.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    surface.dispose();
  }
});
