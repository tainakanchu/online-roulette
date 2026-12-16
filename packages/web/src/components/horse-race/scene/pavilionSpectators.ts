import { FINISH_S } from "../../../utils/trackPath";
import { pavilion, pavilionEntrances } from "./infieldLayout";
import { gestures, type RaceViewer } from "./spectatorMotion";

const edge = pavilion.z - pavilion.depth / 2;
const roofRows = [
  { offset: -1.55, spread: 0.31, light: 0.95, active: 0.24 },
  { offset: -0.43, spread: 0.29, light: 0.78, active: 0 },
  { offset: 0.76, spread: 0.37, light: 0.63, active: 0 },
];

function clearOfColumns(x: number, z: number) {
  const dx = Math.abs(x - pavilion.x);
  if (dx > 42.8 && dx < 47.2) return false;
  // Pairs of columns frame the five bays under each tensile canopy.
  if (dx > 13 && dx < 47 && Math.abs(z - edge + 1.42) < 0.52) {
    const nearest = 14 + 8 * Math.round((dx - 14) / 8);
    return Math.abs(dx - nearest) > 0.47;
  }
  return true;
}

const lawnCount = 198,
  lawnModels = 42;
const start = pavilion.x - pavilion.width / 2 + 0.4;
const end = pavilion.x + pavilion.width / 2 - 0.4;

/** Friends gather in loose knots up to three people deep. Distribute the
 * remaining frontage between parties, keeping some wide, shared gaps. */
function lawnPlaces(random: () => number) {
  const parties = [];
  const pitch = 0.82,
    clearance = 1.17;
  let frontage = end - start + clearance,
    spaces = 0;
  // Four to nine people, at most three abreast for five people: even
  // that widest arrangement uses only 2.81 m per five, including the
  // shared gap. The last party can be smaller and still fit the lawn.
  for (let left = lawnCount; left > 0;) {
    const count = Math.min(left, 4 + Math.floor(random() * 6));
    const across = Math.ceil(count / (2 + random()));
    const gap = 0.04 + random() ** 3;
    parties.push({ count, across, gap });
    left -= count;
    frontage -= (across - 1) * pitch + clearance;
    spaces += gap;
  }
  const places = [];
  let x = start;
  for (const { count, across, gap } of parties) {
    const span = (across - 1) * pitch;
    const dx = Math.abs(x + span / 2 - pavilion.x);
    const stairs = dx + span / 2 > 34.9 && dx - span / 2 < 47.5;
    const limit = edge - (stairs ? 5.62 : 3.16);
    const near = edge - 7.77;
    const step = 0.81 + 0.12 * random();
    const slack = limit - near - (Math.ceil(count / across) - 1) * step;
    const tilt = Math.min(slack, (across - 1) * 0.18) * (random() - 0.5);
    const front = near + Math.abs(tilt) / 2 + (slack - Math.abs(tilt)) * random() ** 1.5;
    const angle = Math.max(-0.26, (x - FINISH_S + 14) / 114) + (random() - 0.5) * 0.32;
    const reverse = random() < 0.5;
    for (let i = 0; i < count; i++) {
      const column = reverse ? across - 1 - (i % across) : i % across;
      const along = across > 1 ? column / (across - 1) - 0.5 : 0;
      const rank = Math.floor(i / across);
      const z = front + step * rank + tilt * along + 0.16 * (random() - 0.5);
      // Look over shoulders rather than through the person in front.
      const stagger = (rank % 2 ? 0.19 : -0.19) * (reverse ? -1 : 1);
      const side = pitch * column + stagger + 0.17 * (random() - 0.5);
      places.push({ x: x + side, z, angle: angle + along * 0.2 });
    }
    x += span + clearance + (frontage * gap) / spaces;
  }
  // Keep paths to the entrance steps open. Re-seat only the people
  // standing on them, in the nearest gap beside their friends. Keep the
  // lawn population and the subsequent sequence of poses unchanged.
  const onPath = (x: number) => pavilionEntrances.some(door => Math.abs(door - x) < 1.49);
  const clear = places.filter(p => !onPath(p.x));
  for (const p of places) {
    if (!onPath(p.x)) continue;
    search: for (let j = 1; j * 0.41 < end - start; j++) {
      for (const side of [-1, 1]) {
        const x = p.x + side * j * 0.41;
        if (x < start || x > end || onPath(x)) continue;
        const dx = Math.abs(x - pavilion.x);
        const rows = dx > 34.9 && dx < 47.5 ? 3 : 5;
        for (let k = 0; k < rows; k++) {
          const z = edge - 7.74 + ((k + Math.round(p.z)) % rows) * 0.93;
          if (clear.some(q => (x - q.x) ** 2 + (z - q.z) ** 2 < 0.73 ** 2)) continue;
          p.x = x;
          p.z = z;
          clear.push(p);
          break search;
        }
      }
    }
  }
  return places;
}

export function pavilionSpectators(groundAt: (x: number, z: number) => number, seed = 411) {
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const models: RaceViewer[] = [];
  const portraits: {
    x: number;
    y: number;
    z: number;
    height: number;
    width: number;
    yaw: number;
    exposure: number;
    phase: number;
    energy: number;
    tint: number;
    variant: number;
  }[] = [];
  const place = (x: number, y: number, z: number, angle: number, light: number, active: number) => {
    const phase = 2 * Math.PI * random(),
      energy = 0.17 + 0.82 * random();
    const yaw = Math.PI + Math.max(-0.62, Math.min(0.62, angle + (random() - 0.5) * 0.44));
    if (random() < active) {
      let style = Math.floor(random() * gestures.length);
      if (models.at(-1)?.gesture === gestures[style]) style = (style + 1) % gestures.length;
      models.push({
        x,
        z,
        terraceY: y,
        infield: true,
        phase,
        energy,
        yaw,
        gesture: gestures[style],
        throwAt: 1000,
      });
    } else {
      const height = z < edge - 2.33 ? 0.94 + 0.26 * random() : 0.96 + 0.18 * random();
      const exposure = light * (0.79 + 0.34 * random());
      portraits.push({
        x,
        y,
        z,
        yaw,
        height,
        width: height * (0.89 + 0.24 * random()),
        phase,
        energy,
        exposure,
        tint: random(),
        variant: random(),
      });
    }
  };
  for (const row of roofRows) {
    let x = start + random() * 1.9;
    while (x < end) {
      const count = 1 + Math.floor(random() * 5);
      const center = random() - 0.5;
      const angle = (random() - 0.3) * 0.45;
      for (let i = 0; i < count && x < end; i++, x += 0.64 + 0.27 * random()) {
        const z = edge + row.offset + (center + 0.91 * (random() - 0.5)) * row.spread;
        if (clearOfColumns(x, z)) place(x, 4.23, z, angle, row.light, row.active);
      }
      x += 0.22 + (x > pavilion.x ? 1.25 : 2.05) * random() ** 2;
    }
  }
  // Sample without replacement across the whole lawn. Keep the existing
  // articulated crowd budget regardless of how deep a group happens to be.
  const target = models.length + lawnModels;
  const lawn = lawnPlaces(random);
  lawn.forEach(({ x, z, angle }, i) => {
    const light = 1.03 - 0.045 * (z - edge + 7.77);
    place(x, groundAt(x, z), z, angle, light, (target - models.length) / (lawn.length - i));
  });
  return { models, portraits };
}
