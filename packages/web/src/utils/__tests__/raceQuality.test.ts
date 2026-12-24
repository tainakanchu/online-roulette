// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  applyTier,
  loadQualityMode,
  parseQualityMode,
  QualityController,
  QualityMemory,
  saveQualityMode,
  type FrameSample,
  type QualityMode,
  type QualitySettings,
} from "../raceQuality";
import { liveResolution } from "../raceResolution";

// 再現性のある疑似乱数（mulberry32）
const seeded = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** RaceScene.resize() と同じ、既定の画質 */
const authored = (width: number, height: number, dpr: number, compact = false): QualitySettings => {
  const { pixelRatio, samples } = liveResolution(width, height, dpr, compact, 16384);
  const shadowSize = height * pixelRatio > 1350 ? 3072 : 2048;
  return { width, height, pixelRatio, samples, shadowSize, blurTaps: compact ? 10 : 16, visionEvery: 2 };
};
const EMBEDDED = authored(606, 341, 1);
const FULLSCREEN = authored(1920, 1080, 1);
const SCREENS = {
  埋め込み: EMBEDDED,
  "埋め込み 2x": authored(606, 341, 2),
  "全画面 1080p": FULLSCREEN,
  "全画面 1440p": authored(2560, 1440, 1),
  "全画面 4K": authored(1920, 1080, 2),
  "4K を等倍で使う全画面": authored(3840, 2160, 1),
  スマホ: authored(380, 214, 3, true),
};
const TIERS = [0, 1, 2, 3, 4];
const pixels = (s: QualitySettings) => s.width * s.height * s.pixelRatio ** 2;
/** 画素に比例する GPU の仕事。MSAA とぶれの点を減らすと、1 画素の手間も少し減る */
const work = (s: QualitySettings) => pixels(s) * (0.7 + 0.02 * s.samples + 0.014 * s.blurTaps);

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("画質の段", () => {
  it.each(Object.entries(SCREENS))("%s: 0 段目は既定の画質から何も変えない", (_, base) => {
    expect(applyTier(base, 0)).toEqual(base);
  });

  it("見た目の損が小さい順に下げる", () => {
    const widths = (base: QualitySettings) =>
      TIERS.map(tier => applyTier(base, tier)).map(s => Math.floor(s.width * s.pixelRatio));
    expect(widths(EMBEDDED)).toEqual([909, 772, 633, 606, 606]);
    expect(widths(SCREENS["埋め込み 2x"])).toEqual([1212, 1030, 844, 675, 606]);
    expect(widths(FULLSCREEN)).toEqual([2304, 1958, 1920, 1600, 1600]);
    expect(widths(SCREENS["全画面 4K"])).toEqual([3840, 3264, 2676, 2141, 1600]);
    const steps = TIERS.map(tier => applyTier(SCREENS["全画面 1440p"], tier));
    expect(steps.map(s => s.visionEvery)).toEqual([2, 4, 4, 4, 4]);
    expect(steps.map(s => s.samples)).toEqual([4, 4, 2, 2, 2]);
    expect(steps.map(s => s.shadowSize)).toEqual([3072, 3072, 2048, 2048, 2048]);
    expect(steps.map(s => s.blurTaps)).toEqual([16, 16, 10, 10, 10]);
  });

  it.each(Object.entries(SCREENS))("%s: MSAA を切る段はなく、下限より粗くもしない", (_, base) => {
    let before = base;
    for (const settings of TIERS.map(tier => applyTier(base, tier))) {
      expect(pixels(settings)).toBeLessThanOrEqual(pixels(before));
      if (base.samples > 0) expect(settings.samples).toBeGreaterThan(0);
      // 小さい枠は CSS の等倍、大きい枠は 1600×900 が下限
      expect(pixels(settings)).toBeGreaterThanOrEqual(Math.min(base.width * base.height, 1600 * 900) * 0.999);
      before = settings;
    }
    // 4K で MSAA を切っていても、画面より粗い段では縁が目立つので戻す
    expect(before.samples).toBe(2);
  });
});

/**
 * 画面の更新に合わせて描く機械。GPU には 2 枚先まで仕事をためられるので、GPU が詰まると間隔は更新 1 回分と 2 回分が
 * 混ざる。CPU が詰まると、間に合わなかった分だけ次の更新まで待つので、間隔はそろう
 */
interface Machine {
  hz: number;
  /** 省電力などの上限（fps） */
  cap?: number;
  js: number;
  /** ループの外でメインスレッドを使う時間 */
  other?: () => number;
  /** 既定の画質での GPU の時間。画素の数によらない分と、比例する分 */
  gpu: [fixed: number, fill: number];
  /** GPU の時間を測れるか */
  timer?: boolean;
}

interface Scene {
  seconds: number;
  moment: FrameSample["moment"];
  /** 場面の重さ */
  load?: number | (() => number);
  eligible?: () => boolean;
}

const CUT_SECONDS = 12;
const paddock = (load = 1): Scene => ({ seconds: 20, moment: "calm", load });
const race = (load: Scene["load"] = 1): Scene => ({ seconds: 96, moment: "shot", load });
const news: Scene = { seconds: 30, moment: "locked", eligible: () => false };
const programme = (load: Scene["load"] = 1, calm = 1) => [paddock(calm), race(load), news];
const twice = [...programme(), ...programme()];
const GPU = "ANGLE (Test GPU)";

/** 画面を開いてから閉じるまで */
class Visit {
  readonly controller: QualityController;
  /** 最後の場面のフレームレート */
  fps = 0;
  private now = 0;

  constructor(
    private base = EMBEDDED,
    { mode = "auto" as QualityMode, memory = new QualityMemory(() => 0), gpu = GPU } = {}
  ) {
    this.controller = new QualityController(gpu, mode, base, memory);
  }

  get tier() {
    return this.controller.snapshot().tier;
  }

  resize(base: QualitySettings) {
    this.base = base;
    this.controller.fit(base);
  }

  /** @returns 段を変えた時刻と、変えた先 */
  play(machine: Machine, scenes: Scene[]) {
    const random = seeded(1);
    const jitter = () => 1 + 0.1 * (random() - 0.5);
    const period = 1000 / (machine.cap ?? machine.hz);
    const changes: Array<{ seconds: number; tier: number; moment: FrameSample["moment"] }> = [];
    let js = 0;
    let freeAt = 0;
    let queued = [0, 0];
    let timing: { gpu: number; frames: number } | null = null;
    for (const { seconds, moment, load = 1, eligible = () => true } of scenes) {
      const start = this.now;
      let frame = 0;
      while (this.now < start + seconds * 1000) {
        const wait = Math.max(freeAt, queued[0]) - this.now;
        const interval = Math.max(1, Math.ceil(wait / period - 1e-6)) * period;
        this.now += interval;
        const sample: FrameSample = { interval, js, eligible: eligible(), moment };
        if (timing && --timing.frames <= 0) {
          sample.gpu = timing.gpu;
          timing = null;
        }
        if (moment === "shot" && (this.now - start) % (CUT_SECONDS * 1000) < interval) sample.moment = "cut";
        if (this.controller.frame(sample)) {
          changes.push({ seconds: this.now / 1000, tier: this.tier, moment: sample.moment });
        }
        const [fixed, fill] = machine.gpu;
        const share = work(this.controller.settings) / work(this.base);
        const gpu = (fixed + fill * share) * (typeof load === "number" ? load : load()) * jitter();
        js = machine.js * jitter();
        freeAt = this.now + js + (machine.other?.() ?? 0);
        queued = [queued[1], Math.max(freeAt, queued[1]) + gpu];
        if (machine.timer && this.controller.isStruggling) timing ??= { gpu, frames: 2 + (frame % 2) };
        frame++;
      }
      this.fps = (1000 * frame) / (this.now - start);
    }
    return changes;
  }
}

describe("フレームレートを保てている機械", () => {
  it.each([60, 75, 120, 144])("%iHz の画面で、読み込みや GC でときどき止まっても既定の画質から動かない", hz => {
    const random = seeded(hz);
    const other = () => (random() < 0.015 ? 60 + 200 * random() : 0);
    const visit = new Visit(FULLSCREEN);
    expect(visit.play({ hz, js: 7, gpu: [2, 5], timer: true, other }, twice)).toEqual([]);
    expect(visit.controller.settings).toEqual(FULLSCREEN);
  });

  it("GPU の時間も測らず、何も書き残さない", () => {
    const visit = new Visit();
    visit.play({ hz: 60, js: 7, gpu: [2, 8], timer: true }, programme());
    expect(visit.controller.isStruggling).toBe(false);
    expect(localStorage).toHaveLength(0);
  });

  it.each([
    { hz: 60, cap: 30, timer: true },
    { hz: 60, cap: 30, timer: false },
    { hz: 120, cap: 30, timer: false },
    // 30fps にちょうど割り切れない画面では、次の更新まで待つ分だけ間隔が延びる
    { hz: 144, cap: 144 / 5, timer: false },
    { hz: 75, cap: 75 / 3, timer: false },
  ])("省電力などの 30fps の上限は、重いとみなさない（%o）", limits => {
    const machine: Machine = { js: 9, gpu: [3, 7], ...limits };
    expect(new Visit(FULLSCREEN).play(machine, twice)).toEqual([]);
  });

  it.each([40, 48, 50])("%iHz の画面で保てていれば、GPU が忙しくても足りていないとみなさない", hz => {
    const visit = new Visit(FULLSCREEN);
    expect(visit.play({ hz, js: 9, gpu: [4, 11], timer: true }, programme())).toEqual([]);
    expect(visit.controller.isStruggling).toBe(false);
  });

  it("シェーダーを作っているフレームは数えない", () => {
    const random = seeded(5);
    let compiling = false;
    const other = () => {
      compiling = random() < 0.6;
      return compiling ? 120 : 0;
    };
    const loading: Scene = { seconds: 40, moment: "calm", eligible: () => !compiling };
    expect(new Visit().play({ hz: 60, js: 7, gpu: [2, 6], other }, [loading])).toEqual([]);
  });

  it("開いた直後の数秒は、重くても数えない", () => {
    const machine: Machine = { hz: 60, js: 7, gpu: [2, 8] };
    expect(new Visit().play(machine, [{ ...paddock(4), seconds: 4.5 }, ...programme()])).toEqual([]);
  });

  it("描画先を作り直した直後のつかえは、重さに数えない", () => {
    const visit = new Visit();
    visit.resize(FULLSCREEN);
    visit.play({ hz: 60, js: 7, gpu: [2, 8] }, [{ ...paddock(), seconds: 5 }]);
    visit.resize(EMBEDDED);
    visit.play({ hz: 60, js: 7, gpu: [40, 0] }, [{ ...paddock(), seconds: 0.4 }]);
    visit.play({ hz: 60, js: 7, gpu: [2, 8] }, [{ ...paddock(), seconds: 1.5 }]);
    expect(visit.controller.snapshot().load?.interval).toBeLessThan(17);
  });

  it("裏に回していたタブに戻っても、止まっていた間を重さとみなさない", () => {
    const { controller } = new Visit();
    const frame = (interval: number) => controller.frame({ interval, js: 8, eligible: true, moment: "calm" });
    for (let i = 0; i < 40; i++) {
      expect(frame(1500 + 40_000 * (i % 3))).toBe(false);
      for (let n = 0; n < 100; n++) expect(frame(1000 / 60)).toBe(false);
    }
  });

  it("時計の刻みが粗いブラウザでも、間隔の平均で見る", () => {
    const { controller } = new Visit();
    // 同じ時刻と 2 コマ分が交互に返る
    for (let n = 0; n < 2000; n++) {
      const interval = n % 2 ? 1000 / 30 : 0;
      expect(controller.frame({ interval, js: 0, eligible: true, moment: "calm" })).toBe(false);
    }
  });
});

describe("数秒だけ重かった機械", () => {
  // 60fps は保てるが、余裕は少ない
  const machine: Machine = { hz: 60, js: 8, gpu: [3, 10] };
  const spell: Scene[] = [paddock(), { ...paddock(3), seconds: 4.5 }, { ...paddock(), seconds: 5 }];
  const lowered = (timer: boolean) => {
    const visit = new Visit(FULLSCREEN);
    expect(visit.play({ ...machine, timer }, spell)).toHaveLength(1);
    return visit;
  };

  it.each([true, false])("次のレースの前に既定の画質へ戻り、そのまま保つ（GPU の計測: %s）", timer => {
    const visit = lowered(timer);
    // レースの間に 1、2 秒つかえても、下げた段で描けていれば試す
    expect(visit.play({ ...machine, timer }, [race(), { ...race(4), seconds: 2 }, race(), news])).toEqual([]);
    const back = { seconds: expect.any(Number), tier: 0, moment: "calm" };
    expect(visit.play({ ...machine, timer }, [paddock(), race(), news])).toEqual([back]);
    expect(visit.play({ ...machine, timer }, twice)).toEqual([]);
    // もう 1 度重くなっても、その段に決めつけずにまた試す
    expect(visit.play({ ...machine, timer }, [...spell, race(), news, paddock()])).toEqual([expect.anything(), back]);
  });

  it.each([true, false])("そのレースで閉じても、次に開いたときは既定の画質から始める（GPU の計測: %s）", timer => {
    lowered(timer).play({ ...machine, timer }, [race(), news]);
    const next = new Visit(FULLSCREEN);
    expect(next.controller.settings).toEqual(FULLSCREEN);
    expect(next.play({ ...machine, timer }, programme())).toEqual([]);
    // 1 度持った機械は、後でまた数秒重くなっても、前に下げた段に決めつけない
    const last = lowered(timer);
    expect(last.play({ ...machine, timer }, [race(), news, ...programme()]).map(change => change.tier)).toEqual([0]);
  });

  it("戻した後で CPU が重くなっても、画素を減らしに戻らない", () => {
    const visit = lowered(true);
    visit.play({ ...machine, timer: true }, [race(), news, paddock()]);
    expect(visit.play({ ...machine, js: 28, timer: true }, twice)).toEqual([]);
    expect(visit.controller.settings).toEqual(FULLSCREEN);
  });

  it("効果を確かめ終わる前に窓の大きさが変わっても、次のレースの前には既定の画質へ戻る", () => {
    const visit = new Visit(FULLSCREEN);
    visit.play(machine, [paddock()]);
    while (visit.tier === 0) visit.play(machine, [{ ...paddock(3), seconds: 1 }]);
    const narrower = authored(1918, 1080, 1);
    visit.resize(narrower);
    visit.play(machine, [race(), news, paddock()]);
    expect(visit.controller.settings).toEqual(narrower);
  });
});

describe("GPU が詰まった機械", () => {
  const slow: Machine = { hz: 60, js: 9, gpu: [5, 35] };

  it.each([true, false])("25fps から数秒で 1 度だけ下げ、レースの間は動かさない（GPU の計測: %s）", timer => {
    const high = new Visit(EMBEDDED, { mode: "high" });
    high.play({ ...slow, timer }, [paddock()]);
    expect(high.fps).toBeLessThan(27);
    const visit = new Visit();
    const changes = visit.play({ ...slow, timer }, [paddock()]);
    expect(changes).toHaveLength(1);
    expect(changes[0].seconds).toBeLessThan(8);
    expect(visit.play({ ...slow, timer }, [race()])).toEqual([]);
    expect(visit.fps).toBeGreaterThan(45);
  });

  it("裏の用意が続いて 3 枚に 1 枚しか数えられなくても、開いた直後に待つ時間は延びない", () => {
    let n = 0;
    const preparing: Scene = { ...paddock(), eligible: () => n++ % 3 === 0 };
    const [change] = new Visit().play({ ...slow, gpu: [5, 55] }, [preparing]);
    // 3 秒待ってから、2 秒分のフレームが数えられるまで
    expect(change.seconds).toBeGreaterThan(8);
    expect(change.seconds).toBeLessThan(11);
  });

  it("見極めている間だけ裏の仕事を休ませ、結論が出た後は、まだ重くても休ませない", () => {
    const visit = new Visit();
    const watch = (machine: Machine, seconds: number) => {
      const seen: boolean[] = [];
      for (let i = 0; i < seconds; i++) {
        visit.play(machine, [{ ...paddock(), seconds: 1 }]);
        seen.push(visit.controller.isDeciding);
      }
      return seen;
    };
    const seen = watch({ hz: 60, js: 8, gpu: [40, 160] }, 30);
    expect(seen.slice(0, 3)).toEqual([false, false, false]);
    expect(seen).toContain(true);
    // 下げられるだけ下げても足りない
    expect(visit.tier).toBeGreaterThan(0);
    expect(visit.fps).toBeLessThan(20);
    expect(seen.slice(-8)).toEqual(Array(8).fill(false));
    // 足りている機械では、1 度も休ませない
    localStorage.clear();
    visit.controller.setMode("auto");
    expect(watch({ hz: 60, js: 7, gpu: [2, 6] }, 12)).toEqual(Array(12).fill(false));
  });

  it("重い場面へのカットで下げて間隔が縮まなくても、GPU が詰まったままだと測れていれば戻さない", () => {
    const machine: Machine = { hz: 60, js: 8, gpu: [2, 28] };
    const tiersFor = (timer: boolean) => {
      localStorage.clear();
      const visit = new Visit();
      const load = () => (visit.tier > 0 ? 2 : 1);
      return visit.play({ ...machine, timer }, [race(load)]).map(change => change.tier);
    };
    expect(tiersFor(true)).not.toContain(0);
    // 測れないブラウザでは見分けられずに戻すが、見誤りを次に開いたときまで持ち越しはしない
    expect(tiersFor(false)).toContain(0);
    expect(new Visit().play(machine, [race()])).toHaveLength(1);
  });

  it("戻したらもっと遅くなるようなら、重い場面に変わっただけなので下げ直す", () => {
    const visit = new Visit();
    let isHeavy = false;
    const load = () => {
      isHeavy ||= visit.tier > 0;
      return isHeavy ? 2 : 1;
    };
    const changes = visit.play({ hz: 60, js: 8, gpu: [2, 28] }, [race(load)]);
    expect(changes.map(change => change.tier)).toEqual([2, 0, 2]);
  });

  it("下げた直後に窓が広がっても、広がる前の間隔と比べて戻したりしない", () => {
    const visit = new Visit();
    while (visit.tier === 0) visit.play({ hz: 60, js: 8, gpu: [1, 19] }, [{ ...paddock(), seconds: 1 }]);
    visit.resize(authored(700, 394, 1));
    const changes = visit.play({ hz: 60, js: 8, gpu: [1, 25] }, [paddock()]);
    expect(changes.map(change => change.tier)).not.toContain(0);
  });

  it("届かない分だけ下げる", () => {
    const tierFor = (gpu: number) => {
      localStorage.clear();
      const visit = new Visit(SCREENS["埋め込み 2x"]);
      visit.play({ hz: 120, js: 6, gpu: [gpu * 0.1, gpu * 0.9], timer: true }, programme());
      expect(visit.fps).toBeGreaterThan(45);
      return visit.tier;
    };
    expect([14, 20, 28, 42, 70].map(tierFor)).toEqual([0, 1, 2, 3, 4]);
  });

  it("1 秒に 1 枚も描けない機械を、裏のタブと取り違えない", () => {
    const visit = new Visit(FULLSCREEN);
    visit.play({ hz: 60, js: 40, gpu: [100, 1200] }, [{ ...paddock(), seconds: 60 }]);
    expect(visit.controller.settings).toEqual(applyTier(FULLSCREEN, 4));
  });

  it("CPU の方が遅ければ、GPU をそれより速くはしない", () => {
    const tierFor = (js: number) => {
      localStorage.clear();
      const visit = new Visit(SCREENS["埋め込み 2x"]);
      visit.play({ hz: 60, js, gpu: [4, 44], timer: true }, [paddock(), race()]);
      return visit.tier;
    };
    expect(tierFor(8)).toBe(3);
    expect(tierFor(29)).toBe(2);
  });
});

describe("解像度を下げても速くならない機械", () => {
  const random = seeded(9);
  /** ループの外（録画など）でメインスレッドが詰まった機械。GPU の時間が測れないと、原因が分からない */
  const busy: Machine = { hz: 60, js: 9, gpu: [2, 6], other: () => 40 * random() };

  it.each([true, false])("CPU が詰まっていれば、画質を落とさない（GPU の計測: %s）", timer => {
    expect(new Visit(FULLSCREEN).play({ hz: 60, js: 28, gpu: [3, 7], timer }, twice)).toEqual([]);
  });

  it("原因が分からずに下げて縮まなければ、既定の画質に戻して、閉じるまで試さない", () => {
    const visit = new Visit(FULLSCREEN);
    const changes = visit.play(busy, twice);
    expect(changes.map(change => change.tier)).toEqual([expect.any(Number), 0]);
    expect(changes[1].seconds - changes[0].seconds).toBeLessThan(4);
    expect(visit.controller.settings).toEqual(FULLSCREEN);
  });

  it("戻すのをカットまで待っている間に窓の大きさが変わったら、そこで戻す", () => {
    const visit = new Visit(FULLSCREEN);
    while (visit.tier === 0) visit.play(busy, [{ ...paddock(), seconds: 1 }]);
    visit.play(busy, [{ seconds: 5, moment: "locked" }]);
    expect(visit.tier).toBeGreaterThan(0);
    const narrower = authored(1918, 1080, 1);
    visit.resize(narrower);
    expect(visit.controller.settings).toEqual(narrower);
  });
});

describe("段を変える場面", () => {
  const heavy: Machine = { hz: 60, js: 8, gpu: [4, 26], timer: true };
  const crawling: Machine = { ...heavy, gpu: [10, 70] };

  it("中継の途中では、次のカットまで待つ", () => {
    expect(new Visit().play(heavy, [race()])[0].moment).toBe("cut");
  });

  it("30fps をはっきり下回るほど重ければ、カットを待たない", () => {
    const [first] = new Visit().play(crawling, [race()]);
    expect(first.moment).toBe("shot");
    expect(first.seconds).toBeLessThan(CUT_SECONDS);
  });

  it("入線のカットとニュースでは、どれだけ重くても変えない", () => {
    const visit = new Visit();
    expect(visit.play(crawling, [{ seconds: 60, moment: "locked" }])).toEqual([]);
    expect(visit.play(crawling, [{ seconds: 1, moment: "cut" }])).toHaveLength(1);
  });
});

describe("段を上げる", () => {
  const tiers = (visit: Visit, machine: Machine, scenes: Scene[]) =>
    visit.play(machine, scenes).map(change => change.tier);

  it.each([true, false])("持たなかった段は 1 度しか試さず、開き直しても繰り返さない（GPU の計測: %s）", timer => {
    // パドックでは足りるが、レースでは足りない
    const machine: Machine = { hz: 60, js: 8, gpu: [4, 20], timer };
    const visit = new Visit();
    const [tier, ...rest] = tiers(visit, machine, programme(1, 0.3));
    expect(rest).toEqual([]);
    expect(tiers(visit, machine, programme(1, 0.3))).toEqual([0, tier]);
    expect(tiers(visit, machine, twice)).toEqual([]);
    const next = new Visit();
    expect(next.tier).toBe(tier);
    expect(tiers(next, machine, twice)).toEqual([]);
  });

  it("レースを 1 本しか走らせずに閉じても、次に開いたときに確かめて、その次は繰り返さない", () => {
    const machine: Machine = { hz: 60, js: 8, gpu: [4, 26] };
    const [tier] = tiers(new Visit(), machine, programme());
    expect(tiers(new Visit(), machine, programme())).toEqual([tier]);
    const next = new Visit();
    expect(next.tier).toBe(tier);
    expect(tiers(next, machine, programme())).toEqual([]);
  });

  it("下げた段でも足りていないうちは、上の段を試さない", () => {
    const visit = new Visit();
    tiers(visit, { hz: 60, js: 8, gpu: [10, 70] }, programme());
    expect(visit.fps).toBeLessThan(45);
    expect(tiers(visit, { hz: 60, js: 8, gpu: [10, 70] }, twice)).toEqual([]);
  });
});

describe("落ち着いた段の記憶", () => {
  const DAY = 24 * 60 * 60 * 1000;
  const slow: Machine = { hz: 60, js: 9, gpu: [3, 27], timer: true };

  it("持たないと確かめた段より上には、次に開いたときも上げず、数日たつと既定の画質から測り直す", () => {
    let today = 100 * DAY;
    const open = (base = EMBEDDED, gpu = GPU) => new Visit(base, { memory: new QualityMemory(() => today), gpu });
    const first = open();
    first.play(slow, twice);
    expect(first.tier).toBeGreaterThan(0);
    today += 2 * DAY;
    expect(open().controller.settings).toEqual(first.controller.settings);
    expect(open(EMBEDDED, "別の GPU").tier).toBe(0);
    expect(open(FULLSCREEN).tier).toBe(0);
    // 覚えた段で足りていても、期限は延ばさない
    expect(open().play(slow, programme())).toEqual([]);
    today += 1.1 * DAY;
    expect(open().tier).toBe(0);
  });

  it.each(["invalid JSON", "null", "[]", '{"x":null}', '{"x":{"tier":"3","best":0,"at":1}}'])(
    "壊れた記録は無視する: %s",
    stored => {
      localStorage.setItem("roulette-horse-race-quality", stored);
      const memory = new QualityMemory(() => 2);
      expect(memory.recall("x")).toBeNull();
      memory.remember("x", { tier: 2, best: 1 });
      expect(new QualityMemory(() => 3).recall("x")).toEqual({ tier: 2, best: 1 });
    }
  );

  it.each([{ tier: 9 }, { best: 3 }, { best: -1 }, { tier: 1.5 }, { at: 5000 }, { at: null }])(
    "あり得ない段や先の日付の記録は使わない: %o",
    change => {
      const entry = { tier: 2, best: 0, at: 1000 };
      localStorage.setItem("roulette-horse-race-quality", JSON.stringify({ x: { ...entry, ...change }, y: entry }));
      const memory = new QualityMemory(() => 2000);
      expect(memory.recall("x")).toBeNull();
      expect(memory.recall("y")).toEqual({ tier: 2, best: 0 });
    }
  );

  it("画面をいくつ使い分けても、古いものから忘れて溜め込まない", () => {
    const memory = new QualityMemory(() => 0);
    for (let i = 0; i < 30; i++) memory.remember(`gpu ${i}`, { tier: 1, best: 0 });
    expect(memory.recall("gpu 0")).toBeNull();
    expect(memory.recall("gpu 29")).not.toBeNull();
    expect(Object.keys(JSON.parse(localStorage.getItem("roulette-horse-race-quality")!))).toHaveLength(8);
  });
});

describe("窓の大きさと選び方", () => {
  const slow: Machine = { hz: 60, js: 9, gpu: [3, 27], timer: true };
  const fast: Machine = { hz: 60, js: 6, gpu: [1, 3], timer: true };

  it("窓を少し変えても段を保ち、全画面は埋め込みの段から始めて、戻ると埋め込みの段に戻る", () => {
    const visit = new Visit();
    visit.play(slow, twice);
    expect(visit.tier).toBe(2);
    for (const width of [640, 600, 560, 500, 620, 700, 606]) {
      visit.resize(authored(width, Math.round((width * 9) / 16), 1));
      expect(visit.tier).toBe(2);
    }
    visit.resize(FULLSCREEN);
    expect(visit.controller.settings).toEqual(applyTier(FULLSCREEN, 2));
    visit.play({ ...slow, gpu: [5, 60] }, programme());
    expect(visit.tier).toBe(3);
    visit.resize(EMBEDDED);
    expect(visit.controller.settings).toEqual(applyTier(EMBEDDED, 2));
  });

  it("埋め込みで持たなかった段は、全画面では試さない", () => {
    const visit = new Visit();
    visit.play(slow, twice);
    visit.resize(FULLSCREEN);
    expect(visit.play({ ...slow, gpu: [3, 20] }, twice)).toEqual([]);
    expect(visit.controller.settings).toEqual(applyTier(FULLSCREEN, 2));
  });

  it("全画面で下げた機械も、小さい枠は既定の画質から始める", () => {
    const visit = new Visit(FULLSCREEN);
    visit.play(slow, programme());
    expect(visit.tier).toBeGreaterThan(0);
    visit.resize(EMBEDDED);
    expect(visit.controller.settings).toEqual(EMBEDDED);
  });

  it("high は重くても下げない", () => {
    const visit = new Visit(EMBEDDED, { mode: "high" });
    expect(visit.play(slow, programme())).toEqual([]);
    expect(visit.controller.settings).toEqual(EMBEDDED);
    expect(visit.controller.isStruggling).toBe(false);
  });

  it("light は速くても軽い段より上げず、足りなければさらに下げる", () => {
    const visit = new Visit(FULLSCREEN, { mode: "light" });
    expect(visit.controller.settings).toEqual(applyTier(FULLSCREEN, 2));
    expect(visit.play(fast, twice)).toEqual([]);
    visit.play(slow, [paddock(4)]);
    expect(visit.tier).toBe(3);
  });

  it("途中で切り替えられ、light の間の段は auto に持ち込まない", () => {
    const visit = new Visit(FULLSCREEN);
    visit.controller.setMode("light");
    expect(visit.controller.snapshot()).toMatchObject({ mode: "light", tier: 2 });
    visit.play(slow, [paddock(4)]);
    visit.controller.setMode("auto");
    expect(visit.controller.settings).toEqual(FULLSCREEN);
    visit.play(slow, twice);
    const { tier } = visit;
    expect(tier).toBeGreaterThan(0);
    visit.controller.setMode("high");
    expect(visit.controller.settings).toEqual(FULLSCREEN);
    visit.controller.setMode("auto");
    expect(visit.tier).toBe(tier);
  });

  it("選び方は保存した値より URL を優先し、知らない値は読み飛ばす", () => {
    expect(parseQualityMode("light")).toBe("light");
    expect(parseQualityMode("ultra")).toBeNull();
    expect(loadQualityMode()).toBe("auto");
    saveQualityMode("light");
    expect(loadQualityMode()).toBe("light");
    window.history.replaceState(null, "", "/?quality=high");
    expect(loadQualityMode()).toBe("high");
    window.history.replaceState(null, "", "/?quality=ultra");
    expect(loadQualityMode()).toBe("light");
  });
});
