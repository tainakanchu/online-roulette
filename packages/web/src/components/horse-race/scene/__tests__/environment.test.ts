// @vitest-environment jsdom
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import * as THREE from "three";
import { racePathFor } from "../../../../utils/trackPath";
import { createEnvironment, type Environment } from "../environment";
import { SKY_ORDER } from "../drawOrder";
import { furlongGeometry, FurlongPoles } from "../furlongPole";
import { GroundContact } from "../groundContact";
import { SUN_DIRECTION } from "../standCanopy";
import { StepQueue } from "../stepQueue";

vi.mock("../models", () => ({ loadModel: () => new Promise(() => {}) }));
vi.mock("../noise3d", () => {
  const volume = {};
  return { getNoise3D: () => volume, noise3DUniform: () => ({ uNoise3D: { value: volume } }), NOISE3D_GLSL: "" };
});

const contact = new GroundContact();
let environment: Environment;
const parts: { mesh: THREE.Mesh; material: THREE.Material }[] = [];

beforeAll(() => {
  // Nobody looks at the signs and facades here.
  const context: CanvasRenderingContext2D = new Proxy({} as CanvasRenderingContext2D, {
    get: (_, key) =>
      /^create.*(Gradient|Pattern)$/.test(String(key))
        ? () => ({ addColorStop() {} })
        : key === "measureText"
          ? () => ({ width: 10 })
          : key === "getImageData" || key === "createImageData"
            ? (...size: number[]) => {
                const [width, height] = size.slice(-2);
                return { width, height, data: new Uint8ClampedArray(4 * width * height) };
              }
            : () => {},
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context as never);
  const backstage = new StepQueue();
  const shaders = { add() {}, ask() {} };
  environment = createEnvironment(SUN_DIRECTION, {
    grassBlades: 640,
    contact,
    detailedTrees: false,
    backstage,
    shaders,
  });
  for (const _ of environment.buildSurroundings());
  environment.loadCourse();
  backstage.finish();
  environment.setPaddockView(false);
  environment.group.traverse(mesh => {
    if (mesh instanceof THREE.Mesh) for (const material of [mesh.material].flat()) parts.push({ mesh, material });
  });
}, 30_000);

afterAll(() => {
  environment.dispose();
  contact.dispose();
  vi.restoreAllMocks();
});

const sky = () => parts.filter(({ material }) => material.side === THREE.BackSide);
const blades = () => parts.filter(({ mesh }) => mesh.geometry.getAttribute("aBlade"));
/** The terrain and both strips of every section of the courses. */
const ground = () =>
  parts.filter(
    ({ mesh }) =>
      mesh.geometry.getAttribute("sandVerge") ??
      mesh.geometry.getAttribute("crossCut") ??
      mesh.geometry.getAttribute("raceCoord")
  );

it("draws the ground after everything that stands on it, then the sky, then the blades", () => {
  const order = (list: typeof parts) => {
    const [first, ...others] = new Set(list.map(({ mesh }) => mesh.renderOrder));
    expect(others).toEqual([]);
    return first;
  };
  expect(ground()).toHaveLength(15);
  expect(sky()).toHaveLength(1);
  expect(order(sky())).toBe(SKY_ORDER);
  expect(order(ground())).toBeLessThan(SKY_ORDER);
  for (const { mesh } of blades()) expect(mesh.renderOrder).toBeGreaterThan(SKY_ORDER);
  const special = new Set([...ground(), ...sky(), ...blades()].map(({ mesh }) => mesh));
  const props = parts.filter(({ mesh, material }) => !special.has(mesh) && !material.transparent);
  expect(props.length).toBeGreaterThan(30);
  for (const { mesh, material } of props) {
    expect(mesh.renderOrder).toBeLessThan(order(ground()));
    // The ground now covers whatever leaves no depth.
    expect(material.depthWrite).toBe(true);
  }
});

it("releases everything it has made so far when it is closed in the middle of the course", () => {
  const backstage = new StepQueue();
  const shaders = { add() {}, ask() {} };
  const half = createEnvironment(SUN_DIRECTION, {
    grassBlades: 640,
    contact,
    detailedTrees: false,
    backstage,
    shaders,
  });
  for (const _ of half.buildSurroundings());
  half.loadCourse();
  // Into the grandstand, which is not part of the scene yet.
  const made = new Set<THREE.BufferGeometry>();
  const { setAttribute } = THREE.BufferGeometry.prototype;
  const watch = vi.spyOn(THREE.BufferGeometry.prototype, "setAttribute").mockImplementation(function (
    this: THREE.BufferGeometry,
    ...attribute
  ) {
    if (this instanceof THREE.InstancedBufferGeometry || attribute[0] === "aVariant") made.add(this);
    return setAttribute.apply(this, attribute);
  });
  for (let step = 0; step < 17; step++) backstage.step();
  watch.mockRestore();
  expect(backstage.isEmpty).toBe(false);
  expect(half.ticketThrowers).toEqual([]);
  half.group.traverse(mesh => {
    if (mesh instanceof THREE.Mesh) made.add(mesh.geometry);
  });
  expect(made.size).toBeGreaterThan(20);
  const released = new Set<THREE.BufferGeometry>();
  for (const geometry of made) geometry.addEventListener("dispose", () => released.add(geometry));
  backstage.clear();
  half.dispose();
  expect(released).toEqual(made);
}, 30_000);

it("lets props win at equal depth and keeps the sky out of the depth that the fog and the flare read", () => {
  for (const { mesh, material } of parts) {
    const { depthFunc } = material;
    expect(depthFunc).toBe(ground().some(part => part.mesh === mesh) ? THREE.LessDepth : THREE.LessEqualDepth);
  }
  const [{ material }] = sky();
  expect(material.depthWrite).toBe(false);
  expect(material.depthTest).toBe(true);
});

it("lets the ground win against the foot of a furlong pole, the only thing painted before the ground", () => {
  const poles = new FurlongPoles();
  const pole = poles.pole(600, "turf");
  expect(pole.renderOrder).toBe(ground()[0].mesh.renderOrder);
  expect(pole.material.depthFunc).toBe(THREE.LessDepth);
  // Its bands touch the shaft. The part added last has to stay on top there.
  const triangles = ({ index }: THREE.BufferGeometry) =>
    Array.from({ length: index!.count / 3 }, (_, i) => [0, 1, 2].map(k => index!.getX(3 * i + k)));
  const plain = furlongGeometry("turf", { offset: new THREE.Vector2(), repeat: new THREE.Vector2(1, 1) });
  expect(triangles(pole.geometry)).toEqual(triangles(plain).reverse());
  poles.dispose();
});

it("keeps the turf loops in the picture after a first race on dirt, which lays them lower for the survey", () => {
  const strips = ground().flatMap(({ mesh }) => (mesh.geometry.getAttribute("raceCoord") ? [mesh] : []));
  const lens = new THREE.OrthographicCamera(-0.01, 0.01, 0.01, -0.01, 0.99, 1.01);
  const view = new THREE.Frustum();
  /** Whether the strip is submitted to a lens that sees nothing but this corner of it. */
  const isSubmitted = (strip: THREE.Mesh, corner: number) => {
    lens.position.fromBufferAttribute(strip.geometry.getAttribute("position"), corner).z += 1;
    lens.updateMatrixWorld();
    view.setFromProjectionMatrix(lens.projectionMatrix.clone().multiply(lens.matrixWorldInverse));
    return strip.intersectsFrustum(view);
  };
  environment.setCourse("dirt", 0);
  environment.update(0, 0, 0, racePathFor("dirt", 1200));
  for (const strip of strips) isSubmitted(strip, 0);
  environment.setCourse("turf", 0);
  environment.update(0, 0, 0, racePathFor("turf", 1600));
  for (const strip of strips) {
    const corners = Array.from({ length: strip.geometry.getAttribute("position").count }, (_, i) => i);
    expect(corners.filter(corner => !isSubmitted(strip, corner))).toEqual([]);
  }
});
