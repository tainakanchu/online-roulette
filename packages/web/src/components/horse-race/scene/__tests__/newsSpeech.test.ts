import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { speechTrack } from "../newsSpeech";
import { directSegment } from "../newsDirection";
import type { NewsSegment } from "../../../../utils/raceNews";

const closing: NewsSegment = {
  id: "closing",
  shot: "closing",
  wall: "logo",
  telop: null,
  speaker: "sub",
  seconds: 5,
  script: { key: "race.news.closing" },
};

it("同じ発話時刻でもアは顎を下げ、イは口角を引き、ウは唇を前に出す", () => {
  const vowel = (c: string) => speechTrack(c, 1)(0.467);
  expect(vowel("あ").jaw).toBeGreaterThan(2 * vowel("イ").jaw);
  expect(vowel("ア").jaw).toBeGreaterThan(1.6 * vowel("エ").jaw);
  expect(vowel("オ").lips).toBeGreaterThan(vowel("ウ").lips);
  expect(vowel("オ").jaw).toBeGreaterThan(1.8 * vowel("ウ").jaw);
  expect(vowel("イ").lips).toBeLessThan(-0.45);
  expect(vowel("ウ").lips).toBeGreaterThan(0.5);
  expect(vowel("マ").jaw).toBeGreaterThan(0.5);
  expect(speechTrack("マ", 1)(0.165).jaw).toBe(0);
  expect(speechTrack("ア、ア", 1)(0.5).jaw).toBe(0);
});

it("頬は横に開くイで上がり、すぼめるウで緩み、唇より後から戻る", () => {
  const atPeak = (beat: string) => speechTrack(beat, 1)(0.467);
  expect(atPeak("イ").cheek).toBeGreaterThan(atPeak("ア").cheek);
  expect(atPeak("ウ").cheek).toBeLessThan(0);
  const spoken = speechTrack("イマ", 1);
  const stop = spoken(0.49);
  expect(stop.jaw).toBe(0);
  expect(Math.abs(stop.lips)).toBe(0);
  expect(stop.cheek).toBeGreaterThan(0);
  expect(spoken(0.53).cheek).toBeLessThan(stop.cheek);
  expect(spoken(1).cheek).toBe(0);
});

it("歯茎音の手前で舌先を上げ、母音と無音で戻す", () => {
  const onset = speechTrack("アタ", 1);
  const vowel = speechTrack("アア", 1);
  expect(onset(0.459).tongue).toBeGreaterThan(0.95);
  expect(vowel(0.459).tongue).toBe(0);
  expect(onset(0.79).tongue).toBe(0);
  expect(onset(1).tongue).toBe(0);
  expect(speechTrack("りゃ", 1)(0.098).tongue).toBeGreaterThan(0.9);
});

describe.each([
  "以上、競馬のニュースでした。",
  "グランプリは１番人気の勝利！",
  "A photo finish!",
  "首名衝線。",
  "...",
  "",
])("原稿の口形 %s", line => {
  it("カットの前後は口を閉じ、コマを飛ばしても同じ時刻に同じ口形になる", () => {
    const at = speechTrack(line, 1.9);
    const sampled = Array.from({ length: 120 }, (_, i) => at(i / 60));
    expect(at(0).jaw).toBe(0);
    expect(at(1.9).jaw).toBe(0);
    for (let i = 119; i >= 0; i -= 3) {
      const value = at(i / 60);
      expect(value).toEqual(sampled[i]);
      expect(Math.abs(value.lips)).toBeLessThanOrEqual(1);
      expect(value.jaw).toBeGreaterThanOrEqual(0);
      expect(value.jaw).toBeLessThanOrEqual(1);
      expect(value.tongue).toBeGreaterThanOrEqual(0);
      expect(value.tongue).toBeLessThanOrEqual(1);
      expect(value.teeth).toBeGreaterThanOrEqual(0);
      expect(value.teeth).toBeLessThanOrEqual(1);
    }
  });
});

it("一言コメントでは視線が肩より先に移ってからサブがうなずき、挨拶前にカメラに戻る", () => {
  const camera = new Vector3();
  const at = directSegment(
    { ...closing, id: "comment", shot: "twoShot", seconds: 3.2, speaker: "main" },
    "見事なレースでした。"
  );
  const start = at("sub", 0.12, camera);
  expect(start.gazeYaw).toBeLessThan(-0.21);
  expect(start.turn).toBeCloseTo(0, 8);
  const listening = at("sub", 1.12, camera);
  const nodding = at("sub", 1.57, camera);
  expect(nodding.pitch - listening.pitch).toBeGreaterThan(0.04);
  expect(nodding.pitch + nodding.gazeDown).toBeCloseTo(listening.pitch + listening.gazeDown, 4);
  const pair = [at("main", 1.9, camera), at("sub", 1.9, camera)];
  expect(pair[0].pitch + pair[0].gazeDown).toBeGreaterThan(0);
  expect(pair[1].pitch + pair[1].gazeDown).toBeLessThan(0);
  for (const actor of pair) {
    expect(Math.abs(actor.turn + actor.yaw)).toBeGreaterThan(0.84);
    expect(Math.abs(actor.gazeYaw - actor.turn - actor.yaw)).toBeLessThan(0.29);
  }
  expect(at("sub", 1.57, camera).voice).toBeUndefined();
  expect(at("main", 1.57, camera).voice).toBeDefined();
  expect(Math.abs(at("sub", 3.199, camera).gazeYaw)).toBeLessThan(0.01);
});

it("原稿から目線を戻すとき、頭を先に上げて正面をにらまない", () => {
  const at = directSegment({ ...closing, id: "headline", shot: "mainSingle", speaker: "main", seconds: 6 });
  const camera = new Vector3();
  const read = at("main", 2.5, camera);
  const up = at("main", 2.85, camera);
  expect(read.pitch).toBeGreaterThan(0.15);
  expect(read.gazeDown).toBeGreaterThan(0.29);
  expect(up.pitch).toBeLessThan(0.052);
  expect(up.reading).toBeLessThan(0.24);
  expect(up.gazeDown).toBeLessThan(0.052);
  expect(at("main", 3, camera).lookAway).toBe(0);
});

it("無言の形状確認では、検査用の正面視線をスタジオのレンズへ向けない", () => {
  const inspection = directSegment({ ...closing, id: "headline", shot: "twoShot", speaker: null, script: null });
  expect(inspection("sub", 0.43, new Vector3()).camera).toBeNull();
});

it("藤沢の挨拶は読点を挟んで瞼から眉の順に動き、お辞儀までに戻る", () => {
  const at = directSegment(closing, "以上、競馬のニュースでした。");
  const camera = new Vector3();
  const pause = at("sub", 0.453, camera);
  const phrase = at("sub", 0.9, camera);
  expect(pause.pause).toBeGreaterThan(0.95);
  expect(pause.stress).toBe(0);
  expect(phrase.pause).toBe(0);
  expect(phrase.stress).toBeGreaterThan(0.95);
  expect(pause.pitch - phrase.pitch).toBeGreaterThan(0.045);
  expect(at("main", 0.453, camera).pause).toBe(0);
  expect(at("sub", 1.9, camera).stress).toBe(0);
});

it("ダンスの抽選によって挨拶の口形が引き伸ばされず、お辞儀中は発話を止める", () => {
  const camera = new Vector3();
  const caption = "以上、競馬のニュースでした。";
  const ordinary = directSegment(closing, caption);
  const extended = directSegment({ ...closing, seconds: 33.53 }, caption);
  for (let frame = 0; frame <= 57; frame++) {
    const at = frame / 30;
    expect(extended("sub", at, camera).voice).toEqual(ordinary("sub", at, camera).voice);
  }
  expect(extended("sub", 2.21, camera).voice).toBeUndefined();
  expect(extended("main", 0.34, camera).voice).toBeUndefined();
});
