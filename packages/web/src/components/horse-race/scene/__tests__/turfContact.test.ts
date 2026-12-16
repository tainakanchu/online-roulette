import { expect, it } from "vitest";
import { textureImage } from "./textureImage";
import { GroundContact } from "../groundContact";
import { TurfContact } from "../turfContact";

it("projects the same yawed contact onto the grass and keeps it fixed as the patch follows the race", () => {
  const contacts = new GroundContact(),
    patch = new TurfContact();
  const { data, width } = textureImage(patch.texture);
  const at = (x: number, z: number) => {
    const uv = patch.transform;
    return data[Math.floor((uv.y + z * uv.z) * width) * width + Math.floor((uv.x + x * uv.z) * width)];
  };
  contacts.begin();
  contacts.ellipse(174, 1, -8, 0, 1, 3.62, 1.85, 0.48, 0.02);
  contacts.ellipse(174.2, 1, -7.75, 0, 1, 0.57, 0.48, 0.94, 0.02);
  contacts.end();
  patch.update(contacts, 170, -10, 0);
  const hoof = at(174.2, -7.75);
  const body = at(174, -8);
  expect(hoof).toBeGreaterThan(210);
  expect(body).toBeGreaterThan(95);
  expect(body).toBeLessThan(145);
  expect(at(174, -7)).toBeGreaterThan(at(175, -8));
  patch.update(contacts, 179.17, -4.64, 0.05);
  expect(at(174.2, -7.75)).toBe(hoof);
  expect(at(174, -8)).toBe(body);
  contacts.begin();
  contacts.end();
  patch.update(contacts, 179.17, -4.64, 0.1);
  expect(data.some(Boolean)).toBe(false);
  contacts.dispose();
  patch.texture.dispose();
});

it("retains both tips of a long diagonal shadow in the grass map", () => {
  const contacts = new GroundContact(),
    patch = new TurfContact();
  const c = Math.SQRT1_2;
  contacts.ellipse(0, 0, 0, c, c, 4, 0.75, 0.48);
  patch.update(contacts, 0, 0, 0);
  const { data, width } = textureImage(patch.texture);
  const scale = width * patch.transform.z;
  let error = 0;
  for (let v = -32; v < 32; v++) {
    for (let u = -32; u < 32; u++) {
      const along = ((u - v) * c) / (scale * 2);
      const across = ((u + v + 1) * c) / (scale * 0.375);
      const pressure = 255 * 0.48 * Math.max(0, 1 - along * along - across * across);
      const index = (width / 2 + v) * width + width / 2 + u;
      error = Math.max(error, Math.abs(data[index] - pressure));
    }
  }
  expect(error).toBeLessThanOrEqual(1);
  contacts.dispose();
  patch.texture.dispose();
});

it("keeps outlying horses from casting an infinitely clamped streak at the patch edge", () => {
  const contacts = new GroundContact(),
    patch = new TurfContact();
  contacts.begin();
  contacts.ellipse(21.5, 0, 0, 1, 0, 3.62, 1.85, 0.48);
  contacts.end();
  patch.update(contacts, 0, 0, 0);
  const { data, width } = textureImage(patch.texture);
  expect(data.some(Boolean)).toBe(true);
  expect(data.some((value, i) => i % width === width - 1 && value !== 0)).toBe(false);
  contacts.dispose();
  patch.texture.dispose();
});

it("holds the pressed stems in world space after toe-off and lets them recover independently of the runner", () => {
  const contacts = new GroundContact(),
    patch = new TurfContact();
  const { data, width } = textureImage(patch.texture);
  const at = (x: number) => {
    const uv = patch.transform;
    return data[Math.floor(uv.y * width) * width + Math.floor((uv.x + x * uv.z) * width)];
  };
  contacts.begin();
  contacts.ellipse(0, 0, 0, 1, 0, 0.53, 0.42, 0.94);
  contacts.ellipse(2, 0, 0, 1, 0, 1.25, 1.05, 0.27);
  contacts.end();
  patch.update(contacts, 0, 0, 12);
  const loaded = at(0);
  expect(loaded).toBeGreaterThan(210);
  expect(at(2)).toBeLessThan(90);

  contacts.begin();
  contacts.ellipse(4.5, 0, 0, 1, 0, 3.96, 1.85, 0.48);
  contacts.end();
  patch.update(contacts, 3.1, 0.2, 12.1);
  const released = at(0);
  expect(released).toBeGreaterThan(155);
  expect(released).toBeLessThan(loaded);
  expect(at(2)).toBe(0);
  patch.update(contacts, 5.8, 0, 12.25);
  expect(at(0)).toBeLessThan(released);
  patch.update(contacts, 8, 0, 12.5);
  expect(at(0)).toBe(0);
  contacts.dispose();
  patch.texture.dispose();
});

it("remembers short, staggered toe loads between frames and clears them on a small rewind", () => {
  const contacts = new GroundContact(),
    patch = new TurfContact();
  const { data, width } = textureImage(patch.texture);
  const step = (frame: number, loaded?: number) => {
    contacts.begin();
    contacts.ellipse(0, 0, 0, 1, 0, 3, 1.5, 0.3);
    if (loaded !== undefined) contacts.ellipse(loaded, 0, 0, 1, 0, 0.335, 0.35, 0.94);
    contacts.end();
    patch.update(contacts, 0, 0, frame / 60);
  };
  step(0);
  step(1, -0.95);
  step(2, 0.95);
  step(3);
  const row = ((width + 1) * width) / 2;
  expect(data[row - 16]).toBeGreaterThan(210);
  expect(data[row + 15]).toBeGreaterThan(210);
  step(4);
  step(3);
  expect(data.some(value => value > 125)).toBe(false);
  contacts.dispose();
  patch.texture.dispose();
});

it("resets previously pressed turf when the race clock rewinds", () => {
  const contacts = new GroundContact(),
    patch = new TurfContact();
  contacts.begin();
  contacts.ellipse(0, 0, 0, 1, 0, 0.53, 0.42, 0.94);
  contacts.end();
  patch.update(contacts, 0, 0, 8);
  contacts.begin();
  contacts.ellipse(4, 0, 0, 1, 0, 3.96, 1.85, 0.48);
  contacts.end();
  patch.update(contacts, 0, 0, 1);
  expect(textureImage(patch.texture).data.some(value => value > 125)).toBe(false);
  contacts.dispose();
  patch.texture.dispose();
});

it("keeps the loaded sole clear while allowing the edges of a released imprint to recover first", () => {
  const contacts = new GroundContact(),
    patch = new TurfContact();
  const { data, width } = textureImage(patch.texture);
  const step = (time: number, planted: boolean) => {
    contacts.begin();
    contacts.ellipse(planted ? 0 : 3.1, 0, 0, 1, 0, 3.11, 1.27, 0.32);
    if (planted) contacts.ellipse(0.03125, 0, 0.03125, 1, 0, 0.435, 0.35, 0.94);
    contacts.end();
    patch.update(contacts, 0, 0, time);
    const row = (patch.transform.y * width + patch.transform.x) * width;
    return [data[row], data[row + 2 * width]];
  };
  const loaded = step(0, true);
  expect(step(0.18, true)).toEqual(loaded);
  const [core, edge] = step(0.36, false);
  expect(core).toBeGreaterThan(130);
  expect(loaded[1]).toBeGreaterThan(110);
  expect(edge).toBe(0);
  expect(step(0.65, false)[0]).toBe(0);
  contacts.dispose();
  patch.texture.dispose();
});
