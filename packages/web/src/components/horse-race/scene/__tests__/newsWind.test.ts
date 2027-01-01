import { Quaternion, Vector3, Group, Mesh, Float32BufferAttribute, BufferGeometry } from "three";
import { expect, it } from "vitest";
import { AirSurface, stillAir, type NewsWind } from "../newsWind";
import { NewsDynamics } from "../newsDynamics";

const step = 1 / 120;

it("無風でも上着の裾は人物の姿勢によらず世界座標の下向きに垂れる", () => {
  const sag = (rotation: number) => {
    const body = new Group();
    body.rotation.z = rotation;
    const fabric = new BufferGeometry();
    fabric.setAttribute("position", new Float32BufferAttribute([0, 0.69, 0.096], 3));
    fabric.setAttribute("uv", new Float32BufferAttribute([0, 1], 2));
    const hem = new Mesh(fabric);
    hem.name = "SuitM";
    body.add(hem);
    body.updateMatrixWorld(true);
    const sim = new NewsDynamics("AnchorM", body, new Group());
    for (let frame = 0; frame < 40; frame++) sim.update(1 / 30, 0, 0, stillAir);
    const point = new Vector3().fromBufferAttribute(fabric.getAttribute("position"), 0);
    const rest = new Vector3().fromBufferAttribute(fabric.getAttribute("restPosition"), 0);
    return point.sub(rest).applyQuaternion(body.quaternion).y;
  };
  expect(sag(0)).toBeLessThan(-0.0001);
  expect(sag(Math.PI)).toBeLessThan(-0.0001);
});

function panel(speed: number, direction: number, speedZ = 0) {
  const samples = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ].map(([x, y]) => {
    const rest = new Vector3(x * 0.04, y * 0.04, 0);
    return {
      rest,
      position: rest.clone(),
      previous: new Vector3(rest.x, rest.y, -speedZ * step),
      airForce: new Vector3(),
    };
  });
  const silk = new AirSurface(samples, 2, "tie");
  silk.sample({ speed, direction, gusts: false }, 0, step, new Quaternion());
  return samples.map(p => p.airForce);
}

it("布と同速なら風圧が消え、面に垂直な風では速度の二乗に比例する", () => {
  const slow = panel(2, 90);
  const fast = panel(4, 90);
  const moving = panel(4, 90, -4);
  const along = panel(4, 0);
  const back = panel(4, 270);
  for (const [i, f] of fast.entries()) {
    expect(f.z).toBeLessThan(0);
    expect(f.z).toBeCloseTo(4 * slow[i].z, 10);
    expect(f.z).toBeCloseTo(-back[i].z, 10);
    expect(moving[i].length()).toBeLessThan(1e-10);
    expect(along[i].length()).toBeLessThan(f.length() * 0.25);
  }
});

function run(fps: number, direction: number, speed: number) {
  const body = new Group(),
    head = new Group();
  const add = (name: string, parent: Group, values: number[]) => {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(values, 3));
    g.setAttribute("uv", new Float32BufferAttribute([0, 0, 0, 1], 2));
    const m = new Mesh(g);
    m.name = name;
    parent.add(m);
    return g;
  };
  const jacket = add("SuitM", body, [0, 1.101, 0.09, 0, 0.886, 0.09]);
  const tie = add("Tie", body, [0, 1.101, 0.09, 0, 0.944, 0.085]);
  const hair = add("HairM", head, [0, 0.212, 0.03, 0, 0.09, 0.09]);
  const sim = new NewsDynamics("AnchorM", body, head);
  const advance = (wind: NewsWind) => {
    for (let n = 0; n < fps; n++) sim.update(1 / fps, 0, 0, wind);
    return [jacket, tie, hair].map(g => {
      const point = (n: number) => new Vector3().fromBufferAttribute(g.getAttribute("position"), n);
      const first = new Vector3().fromBufferAttribute(g.getAttribute("restPosition"), 0);
      expect(point(0).distanceTo(first)).toBeLessThan(1e-6);
      return point(1);
    });
  };
  const rest = advance(stillAir);
  const blown = advance({ direction, speed, gusts: true });
  const settled = advance(stillAir);
  return blown.map((p, i) => ({ offset: p.sub(rest[i]), residual: settled[i].distanceTo(rest[i]) }));
}

it("風下に動く上着・ネクタイ・毛先はフレームレートに依存せず、無風で元に戻る", () => {
  const left = run(30, 0, 6),
    right = run(30, 180, 6),
    fast = run(120, 0, 6);
  for (const [i, { offset, residual }] of left.entries()) {
    expect(offset.x).toBeGreaterThan(0.00015);
    expect(right[i].offset.x).toBeLessThan(-0.00015);
    expect(offset.distanceTo(fast[i].offset)).toBeLessThan(0.00001);
    expect(residual).toBeLessThan(0.0001);
  }
});
