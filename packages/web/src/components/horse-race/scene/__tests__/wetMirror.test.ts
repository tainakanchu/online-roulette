import { expect, it } from "vitest";
import { textureImage } from "./textureImage";
import { Group, Vector3 } from "three";
import { DIRT_CHUTE, DIRT_1200_TURF_END, type CoursePath } from "../../../../utils/trackPath";
import type { LegPose, UpperBodyPose } from "../limbMotion";
import { WetMirror } from "../wetMirror";
import { uploadedTexture } from "./uploadedTexture";

const flat: CoursePath = {
  circumference: 1600,
  pointAt: (x, z = 0) => ({ x, y: 0, z, dirX: 1, dirZ: 0 }),
};

function runner(lift = 0) {
  return {
    root: new Group(),
    hoofLandings: 0,
    getFootprint(leg: number, out: Vector3) {
      return out.set(leg === 0 ? 0.6 : -0.6, 0, 0.15);
    },
    getLegPose(_index: number, pose: LegPose) {
      pose.sole.set(0, lift, 0);
      pose.fetlock.set(0, lift + 0.17, 0);
      pose.joint.set(0, lift + 0.54, 0);
      pose.root.set(0, 1, 0);
    },
    getUpperBodyPose(pose: UpperBodyPose) {
      for (const point of pose.points) point.set(0, 1.3, 0);
    },
  };
}

function mask(mirror: WetMirror, x: number, z: number, channel = 0) {
  const { width, data } = textureImage(mirror.texture);
  const uv = mirror.transform;
  const pixel = Math.floor((z * uv.z + uv.y) * width) * width + Math.floor((x * uv.z + uv.x) * width);
  return data[2 * pixel + channel];
}

it("水面すれすれの望遠でも蹄の像が接地部から始まり、球節に向かってぼける", () => {
  const mirror = new WetMirror();
  mirror.update([runner()], new Vector3(0, 0.8, 120), flat, [0], [0]);
  const contact = mask(mirror, 0, 0);
  expect(contact).toBeGreaterThan(180);
  expect(mask(mirror, 0, 1)).toBeGreaterThan(100);
  expect(mask(mirror, 0, 5)).toBeLessThan(contact * 0.55);
  expect(mask(mirror, 0, 9.9)).toBeLessThan(5);
  mirror.dispose();
});

it("水の乱れは足跡に残って広がり、馬とカメラが移動しても追従しない", () => {
  const mirror = new WetMirror();
  const horse = runner();
  const eye = new Vector3(0, 3, 5);
  horse.hoofLandings = 1;
  mirror.update([horse], eye, flat, [0], [0]);
  expect(mask(mirror, 0.6, 0.15, 1)).toBeGreaterThan(170);
  expect(mask(mirror, 0.6, 0.37, 1)).toBe(0);
  expect(mask(mirror, -0.6, 0.15, 1)).toBe(0);
  horse.hoofLandings = 0;
  horse.root.position.x = 2;
  eye.z = -4;
  mirror.update([horse], eye, flat, [2], [0]);
  expect(mask(mirror, 0.6, 0.37, 1)).toBeGreaterThan(40);
  expect(mask(mirror, 2.6, 0.15, 1)).toBe(0);
  horse.root.position.x = 6;
  mirror.update([horse], eye, flat, [6], [0]);
  expect(mask(mirror, 0.6, 0.15, 1)).toBe(0);
  mirror.dispose();
});

it("中継の巻き戻し・解除をまたいで前の着地の波を持ち越さない", () => {
  const mirror = new WetMirror();
  const horse = runner();
  const eye = new Vector3(0, 3, 5);
  for (const reset of [false, true]) {
    horse.hoofLandings = 1;
    mirror.update([horse], eye, flat, [0], [0]);
    expect(mask(mirror, 0.6, 0.15, 1)).toBeGreaterThan(0);
    horse.hoofLandings = 0;
    if (reset) mirror.clear();
    else mirror.update([horse], eye, flat, [-1], [0]);
    mirror.update([horse], eye, flat, [0], [0]);
    expect(mask(mirror, 0.6, 0.15, 1)).toBe(0);
  }
  mirror.dispose();
});

it("斜めから見た脚の像にも接地から連続して濃淡がつく", () => {
  const mirror = new WetMirror();
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      mirror.update([runner()], new Vector3(80 * x, 1, 80 * z), flat, [0], [0]);
      expect(mask(mirror, x, z)).toBeGreaterThan(100);
      expect(mask(mirror, 3 * x, 3 * z)).toBeGreaterThan(40);
      expect(mask(mirror, x, 0)).toBe(0);
    }
  }
  mirror.dispose();
});

it("ダート1200mの継ぎ目で、芝側に残る後肢の周りには波を出さない", () => {
  const mirror = new WetMirror();
  const horse = runner();
  const s = DIRT_1200_TURF_END + 0.03;
  const { x, y, z, dirX, dirZ } = DIRT_CHUTE.pointAt(s);
  horse.root.position.set(x, y, z);
  horse.root.rotation.y = Math.atan2(-dirZ, dirX);
  horse.hoofLandings = 3;
  mirror.update([horse], new Vector3(x, y + 10, z - 5), DIRT_CHUTE, [s], [0]);
  const front = horse.root.localToWorld(horse.getFootprint(0, new Vector3()));
  const rear = horse.root.localToWorld(horse.getFootprint(1, new Vector3()));
  expect(mask(mirror, front.x, front.z, 1)).toBeGreaterThan(150);
  expect(mask(mirror, rear.x, rear.z, 1)).toBe(0);
  mirror.dispose();
});

it("蹄の接地位置からカメラ側に映り込みが伸び、離地すると水面との間に隙間ができる", () => {
  const mirror = new WetMirror();
  const eye = new Vector3(0, 2, 10);
  mirror.update([runner()], eye, flat, [0], [0]);
  expect(mask(mirror, 0, 0)).toBeGreaterThan(150);
  expect(mask(mirror, 0, 0.65)).toBeGreaterThan(100);
  expect(mask(mirror, 0, -0.65)).toBe(0);
  eye.z = -10;
  mirror.update([runner(0.25)], eye, flat, [0], [0]);
  expect(mask(mirror, 0, 0)).toBe(0);
  expect(mask(mirror, 0, 0.65)).toBe(0);
  expect(mask(mirror, 0, -1.3)).toBeGreaterThan(60);
  mirror.dispose();
});

it("芝発走の最後尾がダートに移るまで、その馬を水面に映さない", () => {
  const mirror = new WetMirror();
  const eye = new Vector3(0, 6, 12);
  const first = runner(),
    last = runner();
  first.root.position.x = 4;
  const s = DIRT_1200_TURF_END;
  mirror.update([first, last], eye, DIRT_CHUTE, [s, s], [6, -6]);
  expect(mask(mirror, 4, 0)).toBeGreaterThan(100);
  expect(mask(mirror, 0, 0)).toBe(0);
  mirror.update([first, last], eye, DIRT_CHUTE, [s + 2, s - 2], [0, 0]);
  expect(mask(mirror, 4, 0)).toBeGreaterThan(100);
  expect(mask(mirror, 0, 0)).toBe(0);
  first.root.visible = false;
  mirror.update([first, last], eye, DIRT_CHUTE, [s + 2, s - 2], [0, 0]);
  expect(mirror.transform.z).toBe(0);
  mirror.update([first, last], eye, DIRT_CHUTE, [s + 6, s + 2], [0, 0]);
  expect(mask(mirror, 0, 0)).toBeGreaterThan(100);
  expect(mask(mirror, 4, 0)).toBe(0);
  mirror.dispose();
});

it("馬群が縦に伸びた場合も先頭と最後尾が映り、カメラを切ると無効になる", () => {
  const mirror = new WetMirror();
  const first = runner(),
    last = runner();
  first.root.position.x = 125;
  mirror.update([first, last], new Vector3(65, 35, 20), flat, [125, 0], [0, 0]);
  expect(mask(mirror, 0, 0)).toBeGreaterThan(0);
  expect(mask(mirror, 125, 0)).toBeGreaterThan(0);
  expect(mask(mirror, 65, 0)).toBe(0);
  mirror.clear();
  expect(mirror.transform.z).toBe(0);
  mirror.dispose();
});

it("騎手が伏せて尻尾が振れると反射も動き、蹄の水紋には影響しない", () => {
  const mirror = new WetMirror();
  const horse = runner();
  const eye = new Vector3(0, 10, 14);
  let side = 1;
  horse.getUpperBodyPose = pose => {
    for (const point of pose.points) point.set(0, 1.3, 0);
    pose.hips.set(0, 2, 0);
    pose.helmet.set(0.65, side > 0 ? 2.6 : 2, 0);
    pose.switchMiddle.set(-0.7, 1.2, side * 0.2);
    pose.switchEnd.set(-1.2, 1, side * 0.4);
  };
  mirror.update([horse], eye, flat, [0], [0]);
  expect(mask(mirror, 0.5, 2.85)).toBeGreaterThan(65);
  expect(mask(mirror, -1.05, 1.62)).toBeGreaterThan(28);
  expect(mask(mirror, -1.05, 1.62, 1)).toBe(0);
  side = -1;
  mirror.update([horse], eye, flat, [0], [0]);
  expect(mask(mirror, 0.5, 2.85)).toBe(0);
  expect(mask(mirror, -1.05, 1.62)).toBe(0);
  expect(mask(mirror, -1.05, 0.91)).toBeGreaterThan(28);
  mirror.dispose();
});

it("変わった範囲だけを送っても、消した跡や送らなかったフレームも含めて GPU 側の写しが揃う", () => {
  const mirror = new WetMirror();
  const target = uploadedTexture(mirror.texture);
  const horses = [0, 1, 2, 3].map(() => runner());
  const eye = new Vector3(0, 3, 40);
  let uploads = 0;
  for (let frame = 0; frame < 150; frame++) {
    horses.forEach((horse, i) => {
      horse.root.position.set(0.28 * frame - 4 * i, 0, 1.6 * i);
      horse.hoofLandings = (frame + 2 * i) % 6 ? 0 : 1 + (frame % 15);
    });
    eye.x = 0.2 * frame;
    const along = horses.map(({ root }) => root.position.x),
      lateral = horses.map(({ root }) => root.position.z);
    mirror.update(horses, eye, flat, along, lateral);
    if (frame % 40 === 39) mirror.clear();
    // 砂の映らない画では送らない
    if (frame % 50 > 35) continue;
    mirror.upload(target.renderer);
    uploads++;
    expect(target.isCurrent()).toBe(true);
  }
  expect(target.texels / uploads).toBeLessThan((512 * 512) / 4);
  mirror.dispose();
});
