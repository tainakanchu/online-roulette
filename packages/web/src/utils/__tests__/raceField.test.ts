import { raceTarget, simulateHorseRace, type RunningStyle } from "@tainakanchu/roulette-core";
import { RaceField } from "../raceField";
import { winningTimeSeconds } from "../raceResult";

const makeField = (count: number, meters: number, seed: number) => {
  const options: RunningStyle[] = ["front", "stalker", "closer", "deep"];
  const styles = Array.from({ length: count }, (_, i) => options[i % options.length]);
  const gates = styles.map((_, i) => (count / 2 - 0.5 - i) * Math.min(1.7, 24 / count));
  const race = simulateHorseRace({
    strengths: styles.map(() => 1), styles, target: raceTarget(meters),
    random: () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; },
  });
  const seconds = winningTimeSeconds(meters, "turf", "firm");
  return { race, seconds, field: new RaceField(race, styles, meters, seconds, gates, 13.5), gates };
};

describe("発馬と内ラチ沿いの隊列", () => {
  it("追い抜きで進路を変えるとき、計画の刻みをまたいでも横向きの速度が跳ねない", () => {
    const { field, seconds, gates } = makeField(8, 2500, 127);
    const dt = 1 / 120;
    let maxAcceleration = 0;
    for (let i = 0; i < gates.length; i++) {
      for (let t = dt; t < seconds; t += dt) {
        const change = field.lateralAt(i, t - dt) + field.lateralAt(i, t + dt) - 2 * field.lateralAt(i, t);
        maxAcceleration = Math.max(maxAcceleration, Math.abs(change) / (dt * dt));
      }
    }
    expect(maxAcceleration).toBeLessThan(4);
  });

  it.each([1200, 2500, 3200])("%im は発馬後1秒で最初の一完歩を踏み、勝ち時計で入線する", meters => {
    const { field, race, seconds, gates } = makeField(8, meters, 127);
    gates.forEach((lane, i) => {
      expect(field.distanceAt(i, 0)).toBe(0);
      expect(field.lateralAt(i, 0)).toBeCloseTo(lane, 4);
    });
    const leadAt = (time: number) => Math.max(...gates.map((_, i) => field.distanceAt(i, time)));
    expect(leadAt(1)).toBeGreaterThan(4);
    expect(leadAt(1)).toBeLessThan(8);
    expect(leadAt(3)).toBeGreaterThan(27);
    expect(field.distanceAt(race.winner, seconds)).toBeCloseTo(meters, 5);
    const order = gates.map((_, i) => i).sort((a, b) => field.distanceAt(b, seconds) - field.distanceAt(a, seconds));
    expect(order).toEqual(race.order);
  });

  it.each([6, 18])("%i頭が道中で内側に収まり、追い抜くときの幅を確保する", count => {
    const { field, seconds, gates } = makeField(count, 2500, 27);
    const atCruise = gates.map((_, i) => field.lateralAt(i, seconds * 0.55));
    expect(atCruise.filter(lane => lane > 9).length).toBeGreaterThanOrEqual(count * 0.8);
    let closest = Infinity;
    let overtakes = 0;
    const last = gates.map((_, i) => field.distanceAt(i, 8));
    for (let t = 8.12; t < seconds + 1; t += 0.12) {
      const x = gates.map((_, i) => field.distanceAt(i, t));
      const z = gates.map((_, i) => field.lateralAt(i, t));
      for (let i = 0; i < count; i++) {
        expect(x[i]).toBeGreaterThan(last[i]);
        for (let j = 0; j < i; j++) {
          if ((last[i] - last[j]) * (x[i] - x[j]) < 0) overtakes++;
          if (Math.abs(x[i] - x[j]) < 1.6) closest = Math.min(closest, Math.abs(z[i] - z[j]));
        }
      }
      last.splice(0, count, ...x);
    }
    expect(overtakes).toBeGreaterThan(0);
    expect(closest).toBeGreaterThan(1.02);
  });

  it("後方の馬の計時が打ち切られても、掲示板と同じ順に決勝線を越える", () => {
    const { race, gates } = makeField(6, 3200, 27);
    const duration = winningTimeSeconds(3200, "turf", "firm");
    const first = race.finishTimes[race.winner];
    race.order.forEach((horse, place) => {
      race.finishTimes[horse] = place < 4 ? first * (1 + place * 0.45) : Infinity;
    });
    const field = new RaceField(race, [], 3200, duration, gates, 13.5);
    const order = gates.map((_, i) => i).sort((a, b) => field.distanceAt(b, duration) - field.distanceAt(a, duration));
    expect(order).toEqual(race.order);
  });

  it.each([2, 8, 18])("芝3200m・%i頭の入線・減速・停止・リプレイで馬体の間隔を保つ", count => {
    const meters = 3200;
    const { field, seconds, race } = makeField(count, meters, 127);
    const at = (i: number, time: number) => ({
      x: field.runningDistance(i, field.distanceAt(i, time)),
      z: field.lateralAt(i, time),
    });
    const stops = race.order.map(i => at(i, seconds + 60));
    expect(at(race.winner, seconds).x).toBeCloseTo(meters, 6);
    for (let t = seconds; t < seconds + 60; t += 0.2) {
      const positions = race.order.map(i => at(i, t));
      for (let i = 0; i < count; i++) {
        for (let j = 0; j < i; j++) {
          if (Math.abs(positions[i].x - positions[j].x) < 2.4) {
            expect(Math.abs(positions[i].z - positions[j].z)).toBeGreaterThan(1.04);
          }
        }
      }
    }
    race.order.forEach((i, rank) => {
      expect(stops[rank]).toEqual(at(i, seconds + 600));
      expect(stops[rank].x).toBeGreaterThan(meters + 100);
      if (rank > 0) expect(stops[rank - 1].x - stops[rank].x).toBeGreaterThan(3.3);
      // Seeking back from the result frame does not change the next showing of the run-out.
      at(i, seconds - 5);
      expect(at(i, seconds + 60)).toEqual(stops[rank]);
    });
  });
});
