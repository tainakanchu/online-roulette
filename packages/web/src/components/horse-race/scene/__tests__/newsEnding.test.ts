import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterEach, expect, it, vi } from "vitest";
import type { NewsSegment } from "../../../../utils/raceNews";
import { RaceScene } from "../RaceScene";
import { MotionBudget } from "../newsMotionBudget";
import { ClothClock } from "../newsClothClock";
import { NewsStudio } from "../newsStudio";
import { NewsScreens } from "../newsScreens";
import { loadChoreography, planNewsEnding } from "../newsEnding";
import { lastPoseSeconds, walkOnPose, walkOnSeconds } from "../newsWalkOn";
import { DanceDirector, sampleFrame, trioStartFrame, type Choreography } from "../newsDance";

const score: Choreography = JSON.parse(
  readFileSync(new URL("../../../../../public/models/news/dance.json", import.meta.url), "utf8")
);
const closing: NewsSegment = {
  id: "closing",
  shot: "closing",
  seconds: 5,
  speaker: "sub",
  telop: null,
  script: { key: "race.news.closing" },
  wall: "logo",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("抽選区間の先頭1/3だけが振付を読み込み、再描画しても再抽選しない", async () => {
  const load = vi.fn(async () => score);
  const programs = [0, 1 / 3 - Number.EPSILON, 1 / 3, 0.99].map(draw => planNewsEnding(draw, load));
  expect(programs[0]()).toBeUndefined();
  await Promise.resolve();
  for (let i = 0; i < 4; i++) expect(programs.map(read => !!read())).toEqual([true, true, false, false]);
  expect(load).toHaveBeenCalledTimes(2);
});

it("3人のループはADが定位置に着いた最初のコマから、入場を挟まず最終コマまで続く", () => {
  expect(sampleFrame(score, trioStartFrame - 1).actors[2].dance!.entry).toBeGreaterThan(0);
  expect(trioStartFrame).toBeLessThan(score.tracks.length);
  for (let i = trioStartFrame; i < score.tracks.length; i++) {
    expect(
      sampleFrame(score, i).actors.map(pose => pose.dance!.entry),
      String(i)
    ).toEqual([0, 0, 0]);
  }
});

it("一人分の手の追跡が欠落していれば本番開始前に弾く", async () => {
  const bad = { ...score, details: [[[1]], ...score.details.slice(1)] };
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(score)).mockResolvedValueOnce(Response.json(bad)));
  expect((await loadChoreography()).tracks.length).toBe(601);
  await expect(loadChoreography()).rejects.toThrow("Incomplete news choreography");
});

function program(withAD = true) {
  const presenter = (x: number) => {
    const group = new THREE.Group();
    group.position.set(x, 0.08, -0.55);
    return {
      group,
      clothClock: new ClothClock(x > 0),
      setSpeaking: vi.fn(),
      setLook: vi.fn(),
      resume: vi.fn(),
      update: vi.fn(),
    };
  };
  const anchors = { main: presenter(-0.85), sub: presenter(0.85) };
  const crew = withAD ? presenter(-0.75) : null;
  const scene = new THREE.Scene();
  const monitor = new THREE.Group();
  monitor.name = "FloorMonitorR";
  const chair = new THREE.Group();
  chair.name = "ChairR";
  chair.position.z = -0.55;
  scene.add(monitor, chair);
  const studio: NewsStudio = Object.assign(Object.create(NewsStudio.prototype), {
    scene,
    anchors,
    crew,
    motion: new MotionBudget(),
    keys: [],
    dimmers: [],
    contacts: [],
    screens: { setMode: vi.fn() },
    onAir: true,
    sizeTargets: vi.fn(),
    camera: new THREE.PerspectiveCamera(30, 16 / 9),
    pose: { position: new THREE.Vector3(), target: new THREE.Vector3(), fov: 30 },
  });
  return { studio, anchors, crew, monitor, chair };
}

it("横長の試写は合流前から右袖に出演者を置き、全景では頭と靴を画面に収める", () => {
  const { studio, anchors, crew } = program();
  vi.spyOn(studio, "render").mockImplementation(() => {});
  const director = new DanceDirector(studio, score);
  const { camera } = studio;
  const draw = (frame: number, wide = true) => {
    director.draw(frame, 1 / score.fps, wide);
    camera.updateMatrixWorld();
  };
  draw(38);
  const fixed = camera.projectionMatrix.clone();
  expect(anchors.sub.group.visible).toBe(true);
  expect(anchors.sub.group.position.clone().project(camera).x).toBeGreaterThan(1);
  draw(288, false);
  expect(crew!.group.visible).toBe(true);
  expect(crew!.group.position.clone().project(camera).x).toBeGreaterThan(1);
  draw(352);
  expect(crew!.group.visible).toBe(true);
  expect(crew!.group.position.clone().project(camera).x).toBeGreaterThan(1);
  draw(trioStartFrame);
  expect(camera.projectionMatrix.equals(fixed)).toBe(true);
  for (const { group } of [anchors.main, anchors.sub, crew!]) {
    for (const height of [0, 1.85]) {
      const point = group.position
        .clone()
        .add(new THREE.Vector3(0, height, 0.45))
        .project(camera);
      expect(Math.abs(point.x)).toBeLessThan(1);
      expect(Math.abs(point.y)).toBeLessThan(1);
    }
  }
  director.close();
});

it("処理が遅れたときは布の更新を交互にし、放送終了で解除する", () => {
  const { studio } = program();
  const modes = () => studio.performers.map(actor => actor!.clothClock.requested);
  studio.frameInterval(0.1);
  expect(modes()).toEqual(["full", "full", "full"]);
  for (let i = 0; i < 24; ++i) studio.frameInterval(i % 2 ? 0.05 : 1 / 30);
  expect(modes()).toEqual(["follow", "sample", "follow"]);
  studio.frameInterval(1 / 30);
  expect(modes()).toEqual(["sample", "follow", "sample"]);
  studio.setOnAir(false);
  expect(modes()).toEqual(["full", "full", "full"]);
});

it("ダンスを含む実尺で録画を終え、カンペは通常の締めまでを数える", () => {
  const { studio } = program();
  const onSegment = vi.fn(),
    onEnd = vi.fn(),
    ending = vi.fn(() => score);
  const cue: NewsSegment = { ...closing, id: "cue", shot: "blooper", seconds: 2.1, speaker: null };
  const comment: NewsSegment = { ...cue, id: "comment", shot: "twoShot", seconds: 3.2 };
  const news = {
    segments: [cue, comment, closing],
    ending,
    index: -1,
    startedAt: null,
    callbacks: { onSegment, onEnd },
  };
  const race = Object.assign(Object.create(RaceScene.prototype), { studio, news });
  const segment = vi.spyOn(studio, "setSegment");
  race.enterNewsSegment(0);
  expect(segment.mock.calls[0][1]).toBeCloseTo(10.3);
  expect(ending).not.toHaveBeenCalled();
  race.enterNewsSegment(2);
  const seconds = closing.seconds + walkOnSeconds + score.tracks.length / score.fps + lastPoseSeconds;
  expect(onSegment).toHaveBeenLastCalledWith(2, { ...closing, seconds });
  const now = vi.spyOn(performance, "now").mockReturnValue(1000 + 1000 * (seconds - 0.1));
  race.news.startedAt = 1000;
  race.updateNews();
  expect(onEnd).not.toHaveBeenCalled();
  now.mockReturnValue(1000 + 1000 * (seconds + 0.1));
  race.updateNews();
  expect(onEnd).toHaveBeenCalledOnce();
  expect(race.news).toBeNull();
  expect(ending).toHaveBeenCalledOnce();
});

it("AD不在・間に合わなかった放送は5秒の締めのまま", () => {
  expect(program(false).studio.setSegment(closing, 5, score)).toBe(closing);
  expect(program().studio.setSegment(closing, 5)).toBe(closing);
});

it("ダンスだけデスクと背景から番組の文字を外し、巻き戻すと最新のレース名と照明に戻す", () => {
  const { studio } = program();
  const fillText = vi.fn();
  const drawImage = vi.fn();
  const dim = vi.fn();
  const context = {
    drawImage,
    fillText,
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    clip: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    measureText: () => ({ width: 80 }),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
  const image = () => document.createElement("canvas");
  const art = { wall: image(), side: image(), floor: image(), logo: image() };
  const screens = new NewsScreens(art);
  const info = {
    photo: null,
    race: "第1レース",
    course: "芝 1200m",
    corner: "結果",
    resultTitle: "成績",
    winner: "",
    time: "",
    rows: [],
    cueCard: () => ({ lines: [], accent: [] }),
  };
  Object.assign(studio, { screens, dimmers: [dim], bounce: { updateWall: vi.fn() }, reflection: { render: vi.fn() } });
  vi.spyOn(studio, "expose").mockImplementation(() => {});
  studio.setInfo(info);
  studio.setSegment(closing, 5, score);
  studio.update(5 + walkOnSeconds);
  fillText.mockClear();
  drawImage.mockClear();
  studio.render();
  expect(dim).toHaveBeenLastCalledWith(1);
  const desktop = screens.logo.version;
  const side = screens.side.version;
  studio.render();
  expect([screens.logo.version, screens.side.version]).toEqual([desktop, side]);
  studio.setInfo({ ...info, race: "第2レース" });
  expect(fillText).not.toHaveBeenCalled();
  expect(drawImage.mock.calls.some(([source]) => source === art.logo)).toBe(false);
  studio.update(0);
  studio.render();
  expect(dim).toHaveBeenLastCalledWith(0);
  expect(fillText.mock.calls.map(([title]) => title)).toContain("第2レース");
  expect(drawImage.mock.calls.some(([source]) => source === art.logo)).toBe(true);
  expect(screens.logo.version).toBeGreaterThan(desktop);
  screens.dispose();
});

it.each([6, 10, 18, 32])("開始後 %i 秒でスキップしても椅子と機材と3人は次の放送の位置に戻る", time => {
  const { studio, anchors, monitor, chair, crew } = program();
  studio.setSegment(closing, 5, score);
  studio.update(time);
  expect(monitor.visible).toBe(false);
  studio.setOnAir(false);
  expect(monitor.visible).toBe(true);
  expect(chair.position.z).toBe(-0.55);
  expect(anchors.main.group.position.toArray()).toEqual([-0.85, 0.08, -0.55]);
  expect(anchors.sub.group.position.toArray()).toEqual([0.85, 0.08, -0.55]);
  expect(crew?.group.visible).toBe(true);
  expect(studio.setSegment(closing, 5)).toEqual(closing);
});

it.each([0, 1])("キャスター %i はデスクの角を回ってから前に出る", index => {
  let farthest = 0;
  for (let f = 0; f <= walkOnSeconds * 30; f++) {
    const { position, yaw, pose } = walkOnPose(index, f / 30);
    const x = Math.abs(position.x + 0.38 * Math.sin(yaw));
    const z = position.z + 0.38 * Math.cos(yaw);
    farthest = Math.max(x, farthest);
    const besideDesk = z > -0.78 && z < 0.36 && pose.walking;
    if (besideDesk) expect(x).toBeGreaterThan(2.32);
  }
  expect(farthest).toBeGreaterThan(2.5);
  const end = walkOnPose(index, walkOnSeconds);
  expect(end.position.z).toBeGreaterThan(0.8);
  expect(end.pose.walkOn?.ready).toBe(1);
});

it.each([
  ["mainSingle", 1, 0, 0],
  ["subSingle", 0, 1, 0],
  ["twoShot", 1, 1, 0],
  ["blooper", 0, 0, 1],
  ["wall", 0, 0, 0],
  ["vtr", 0, 0, 0],
  ["opening", 1, 1, 1],
  ["sideTwoShot", 1, 1, 1],
] as const)("%s では画面と反射に必要な出演者だけ更新する", (shot, main, sub, ad) => {
  const { studio, anchors, crew } = program();
  studio.setSegment({ ...closing, id: "headline", shot }, 5);
  studio.update(0.1);
  expect(anchors.main.update).toHaveBeenCalledTimes(main);
  expect(anchors.sub.update).toHaveBeenCalledTimes(sub);
  expect(crew!.update).toHaveBeenCalledTimes(ad);
});

it("挨拶からお辞儀に切り替える最初の一度だけ復帰し、画面外だった秒数を積算しない", () => {
  const { studio, anchors, crew } = program();
  studio.setSegment(closing, 5);
  studio.update(0.1);
  studio.update(1);
  expect(anchors.main.update).not.toHaveBeenCalled();
  expect(crew!.update).not.toHaveBeenCalled();
  for (let i = 31; i <= 90; ++i) studio.update(i / 30);
  expect(anchors.main.resume).toHaveBeenCalledTimes(1);
  expect(anchors.main.update.mock.calls[0][0]).toBeCloseTo(1 / 30);
  expect(anchors.sub.resume).not.toHaveBeenCalled();
  expect(crew!.resume).toHaveBeenCalledTimes(1);
});

it("試着で一人を回すと隣の出演者は描画も更新もされず、選び直すと一度だけ復帰する", () => {
  const { studio, anchors, crew } = program();
  studio.setSegment({ ...closing, id: "headline", shot: "twoShot" }, 5);
  studio.previewSubject = anchors.sub.group;
  studio.update(0.1, "tpose");
  expect(anchors.main.group.visible).toBe(false);
  expect(anchors.main.update).not.toHaveBeenCalled();
  expect(anchors.sub.group.visible).toBe(true);
  expect(anchors.sub.update).toHaveBeenCalledOnce();
  expect(crew!.update).not.toHaveBeenCalled();
  studio.previewSubject = crew!.group;
  studio.update(0.2);
  studio.update(0.3);
  expect(anchors.sub.group.visible).toBe(false);
  expect(crew!.group.visible).toBe(true);
  expect(crew!.resume).toHaveBeenCalledOnce();
  studio.previewSubject = undefined;
  studio.update(0.4);
  expect(crew!.group.visible).toBe(false);
  expect(anchors.main.resume).toHaveBeenCalledOnce();
  expect(anchors.sub.resume).toHaveBeenCalledOnce();
});

it("自由カメラと横に広いカットは隣の席も動かしたままにする", () => {
  const { studio, anchors, crew } = program();
  studio.camera.aspect = 3.5;
  studio.setSegment(closing, 5);
  studio.update(0.1);
  expect(anchors.main.update).toHaveBeenCalledOnce();
  expect(crew!.update).not.toHaveBeenCalled();
  studio.freeCamera = true;
  studio.update(0.2);
  expect(crew!.update).toHaveBeenCalledOnce();
});

it.each(["comment", "closing"] as const)("%s の途中で止めても次の放送で前回の慣性を引き継がない", id => {
  const { studio, anchors, crew } = program();
  const dancing = id === "closing";
  const cut: NewsSegment = dancing ? closing : { ...closing, id, shot: "twoShot", speaker: "main" };
  studio.setSegment(cut, 5, dancing ? score : undefined);
  studio.update(dancing ? 5 + walkOnSeconds + 427 / score.fps : 1.96);
  const cast = [anchors.main, anchors.sub, crew!];
  for (const actor of cast) {
    actor.update.mockClear();
    actor.resume.mockClear();
  }
  studio.setOnAir(false);
  studio.setOnAir(true);
  studio.setSegment({ ...closing, id: "opening", shot: "opening", speaker: null }, 3);
  studio.update(0);
  for (const actor of cast) {
    expect(actor.resume).toHaveBeenCalledOnce();
    expect(actor.resume).toHaveBeenCalledBefore(actor.update);
  }
});
