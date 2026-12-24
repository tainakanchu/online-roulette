import { readLocalStorage, writeLocalStorage } from "./localStorage";
import { readQueryParam } from "./urlQuery";

// レースの画質の自動調整。フレームの間隔を測り、60fps に届かない機械でだけ、見た目の損が小さい順に描画を軽くする。
// 0 段目は既定の画質そのもので、フレームレートを保てている機械はそこから動かない。
// 解像度を下げて速くなるのは GPU が詰まっているときだけなので、何が遅くしているかを先に見分け、下げた後にも確かめる。
// three.js に依存しないので、ここでテストする（描画先の作り直しと計測は RaceScene）。

// ----- 選び方 -----

/** auto: 重いときだけ下げる / high: 常に既定の画質 / light: 軽い段から始める */
export const QUALITY_MODES = ["auto", "high", "light"] as const;
export type QualityMode = (typeof QUALITY_MODES)[number];

const MODE_KEY = "roulette-horse-race-quality-mode";

export const parseQualityMode = (value: unknown): QualityMode | null =>
  QUALITY_MODES.find(mode => mode === value) ?? null;

/** 保存した選び方。調べるときのために、URL の ?quality= があればそちらを使う */
export const loadQualityMode = (): QualityMode =>
  parseQualityMode(readQueryParam("quality")) ?? parseQualityMode(readLocalStorage(MODE_KEY)) ?? "auto";

export const saveQualityMode = (mode: QualityMode) => {
  writeLocalStorage(MODE_KEY, mode);
};

// ----- 画質の段 -----

export interface QualitySettings {
  /** 描く枠（CSS の画素） */
  width: number;
  height: number;
  /** CSS の 1 画素を、1 辺いくつの画素で描くか */
  pixelRatio: number;
  /** MSAA のサンプル数 */
  samples: number;
  /** シャドウマップの 1 辺 */
  shadowSize: number;
  /** ぶれとぼけのために拾う点の数 */
  blurTaps: number;
  /** ターフビジョンの中継映像を何フレームごとに描くか */
  visionEvery: number;
}

/** 画面より細かく描いている分を減らすときの下限（2560×1440） */
const SHARP_PIXELS = 2560 * 1440;
/** 一番軽い段の下限（1600×900） */
const LEAST_PIXELS = 1600 * 900;

/** 解像度を下げる。pixels 画素か、CSS の等倍（小さい枠のとき）より粗くはしない */
const shrink = (s: QualitySettings, scale: number, pixels: number) => {
  const least = Math.min(1, Math.sqrt(pixels / (s.width * s.height)));
  s.pixelRatio = Math.max(s.pixelRatio * scale, Math.min(s.pixelRatio, least));
};

/** 見た目の損が小さい順。各段は、前の段までの設定に重ねる */
const LADDER: ReadonlyArray<(s: QualitySettings) => void> = [
  // 1: 1x の画面で輪郭のために細かく描いている分と、2x 以上の画面の密度の余りを削る（画素で 3 割）。
  // 場面をもう一度描いているターフビジョンの中継映像も、描く回数を半分にする
  s => {
    shrink(s, 0.85, SHARP_PIXELS);
    s.visionEvery = 4;
  },
  // 2: 余りの残りを削り（画素で半分）、MSAA は 2 倍、影は 2048、ぶれは 10 点にする
  s => {
    shrink(s, 0.82, SHARP_PIXELS);
    s.samples = Math.min(s.samples, 2);
    s.shadowSize = Math.min(s.shadowSize, 2048);
    s.blurTaps = Math.min(s.blurTaps, 10);
  },
  // 3: 画面より粗く描く。輪郭の段が目につく粗さなので、4K で切っている MSAA も 2 倍まで戻す
  s => {
    shrink(s, 0.8, LEAST_PIXELS);
    s.samples = 2;
  },
  // 4: 下限の解像度
  s => shrink(s, 0, LEAST_PIXELS),
];

const LAST_TIER = LADDER.length;
/** 「軽い」を選んだときに始める段 */
const LIGHT_TIER = 2;

export const applyTier = (base: QualitySettings, tier: number): QualitySettings => {
  const settings = { ...base };
  for (const step of LADDER.slice(0, tier)) step(settings);
  return settings;
};

/** GPU の時間の見積もり。段どうしの比だけを使う。ほぼ画素の数で決まり、MSAA とぶれの点の数が残りを左右する */
const gpuCost = (s: QualitySettings) =>
  s.width * s.height * s.pixelRatio ** 2 * (0.6 + 0.025 * s.samples + 0.02 * s.blurTaps);

// ----- 落ち着いた段の記憶 -----

interface Settled {
  tier: number;
  /** これより上げると持たなかった段 */
  best: number;
}

/** まだ何も確かめていない機械 */
const FRESH: Settled = { tier: 0, best: 0 };

const MEMORY_KEY = "roulette-horse-race-quality";
/** 重かったのがその日だけのこともあるので、数日で忘れて既定の画質から測り直す */
const MEMORY_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_DEVICES = 8;

/** GPU と画面の大きさの組ごとに、落ち着いた段を次に開いたときまで覚えておく */
export class QualityMemory {
  private entries: Record<string, Settled & { at: number }> = {};

  constructor(private readonly now: () => number = Date.now) {
    try {
      this.entries = { ...JSON.parse(readLocalStorage(MEMORY_KEY) ?? "{}") };
    } catch {
      // 読めない記録は捨てて測り直す
    }
  }

  recall(device: string): Settled | null {
    const { tier, best, at } = this.entries[device] ?? {};
    const age = this.now() - at;
    const isValid = [tier, best, at].every(Number.isInteger) && 0 <= best && best <= tier && tier <= LAST_TIER;
    return isValid && age >= 0 && age < MEMORY_MS ? { tier, best } : null;
  }

  remember(device: string, { tier, best }: Settled) {
    const others = Object.entries(this.entries)
      .filter(([key]) => key !== device && this.recall(key))
      .slice(1 - MAX_DEVICES);
    this.entries = Object.fromEntries([...others, [device, { tier, best, at: this.now() }]]);
    writeLocalStorage(MEMORY_KEY, JSON.stringify(this.entries));
  }
}

// ----- 自動調整 -----

export interface FrameSample {
  /** 前のフレームからの間隔（ms） */
  interval: number;
  /** そのうちループの本体が使った時間（ms） */
  js: number;
  /** 新しく分かった GPU の時間（ms）。測れないブラウザでは出てこない */
  gpu?: number;
  /** レースの重さを表すフレームか（読み込み中・シェーダーを作ったフレーム・スタジオ・裏のタブは違う） */
  eligible: boolean;
  /** shot: 中継のカットの途中 / cut: カットの切り替わり / calm: 発走の前（パドックとゲート） / locked: 段を変えてはいけない */
  moment: "shot" | "cut" | "calm" | "locked";
}

/** 1 秒ほどのフレームをならした値 */
interface Load {
  interval: number;
  js: number;
  gpu?: number;
  /** 決まった間隔にそろっているか。省電力などの 30fps の上限に合わせて待つときの形で、GPU が追いつかないと乱れる */
  capped: boolean;
  seconds: number;
}

/** 下げた段が本当に速いかを確かめている間の記録 */
interface Trial {
  from: number;
  /** from の段で測った間隔（ms） */
  interval: number;
  /** 速くなったとみなす間隔の比 */
  gain: number;
  /** 効果が見えずに戻した後の、確かめ直しか */
  undone: boolean;
  results: number[];
}

/** 次に移る段。変えてよい場面が来たら移る */
interface Plan {
  tier: number;
  trial?: Trial;
  /** 段を上げるときの、元の段 */
  raisedFrom?: number;
  /** カットの途中でも変えるか */
  urgent?: boolean;
  /** 次の計測で考え直さないか */
  decided?: boolean;
}

/** これより長い状態が続いたら重い（ms）。60fps の 16.7 より緩く取り、たまの 1 コマ落ちは許す */
const SLOW_MS = 19.5;
/** 間隔がここまででそろっていれば、40〜50Hz の画面で保てている（ms） */
const EVEN_MS = 26;
/** 30fps をはっきり下回る重さ（ms）。カットを待たずに下げる */
const CRAWL_MS = 40;
/** 30fps の上限にそろっているとみなす間隔の上端（ms）。144Hz なら 34.7、75Hz なら 40 のように、次の更新まで延びる */
const CAP_MS = 42;
/** 段を下げるときに GPU を収めたい時間（ms） */
const GPU_BUDGET_MS = 16;
/** GPU・CPU がこれだけ働いていなければ、60fps に届かない原因ではない（ms） */
const GPU_BUSY_MS = 12;
const JS_BUSY_MS = 14;
/** 一度にならす長さ。遅い機械でも、1 コマの乱れに左右されないだけの数を待つ */
const WINDOW_MS = 1000;
const WINDOW_FRAMES = 8;
/** 重い状態がこの回数だけ続いたら下げる。30fps をはっきり下回るときは、1 回早く決める */
const SLOW_WINDOWS = 3;
/** 開いた直後の、テクスチャの転送などで乱れる時間（ms） */
const START_MS = 3000;
/** 描画先を作り直した後に、溜まったフレームが抜けるまで（ms） */
const SETTLE_MS = 500;
/** その段で持つかを確かめるレースの長さ（秒） */
const PROOF_SECONDS = 20;

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

const average = (frames: FrameSample[], seconds: number): Load | null => {
  const median = frames.map(frame => frame.interval).sort((a, b) => a - b)[frames.length >> 1];
  // GC や読み込みで 1 コマだけ止まったところは、描画の重さではない
  const usual = frames.filter(frame => frame.interval <= median * 3);
  if (usual.length < frames.length * 0.7) return null;
  // 画面の更新に合わせて 16.7 と 33.3 が混ざるので、中央値では 40fps でも 60fps に見える。平均で見る
  const interval = mean(usual.map(frame => frame.interval));
  const gpuTimes = frames.flatMap(frame => frame.gpu ?? []);
  const gpu = mean(gpuTimes);
  const isEven = usual.filter(frame => Math.abs(frame.interval - median) < median * 0.1).length >= usual.length * 0.9;
  return {
    interval,
    js: mean(usual.map(frame => frame.js)),
    // 間隔より長い時間が続くことはない。そういう値を返すドライバーでは、測れないものとして扱う
    gpu: gpuTimes.length > 1 && gpu > 0 && gpu < interval * 1.5 ? gpu : undefined,
    capped: isEven && median < CAP_MS,
    seconds,
  };
};

/** GPU が遅くしているか。GPU の時間が分からないときは、上限でも CPU でも説明がつかなければ GPU とみなす */
const isGpuBound = ({ interval, js, gpu, capped }: Load) => {
  if (gpu !== undefined) return gpu > interval / 2 && gpu > Math.max(GPU_BUSY_MS, js * 0.9);
  // ループが 60Hz の 1 コマに収まらないと、残りは次の画面の更新を待つ時間なので 1 コマより短い
  const isScriptBound = js > JS_BUSY_MS && (interval - js < 1000 / 60 || js > interval * 0.6);
  return !capped && !isScriptBound;
};

/**
 * 段の上げ下げを決める。毎フレーム frame() を呼び、true が返ったら settings に合わせて描画先を作り直す。
 * - 下げるのは重い状態が続いたとき。GPU の時間の見込みで段を選び、間隔が縮まなければ元に戻す
 * - 下げた段は、次のレースの前か次に開いたときに、一度だけ上げてみる。その場だけ重かった機械は既定の画質に戻り、
 *   また重くなった機械はすぐ下げ直す
 * 持たなかった段は best に、下げても効かなかった段は worst に覚えてもう試さないので、行ったり来たりしない
 */
export class QualityController {
  settings: QualitySettings;
  private tier = 0;
  private best = 0;
  /** これより下げても速くならなかった段。場面の重さの違いで見誤ることもあるので、開き直したら忘れる */
  private worst = LAST_TIER;
  private device = "";
  private costs: number[] = [];
  private plan: Plan | null = null;
  private trial: Trial | null = null;
  /** 上げた段が持つか様子を見ている間の、元の段 */
  private raisedFrom: number | null = null;
  private isSlow = false;
  private slowWindows = 0;
  private skipMs = START_MS;
  private skipFrames = 0;
  private lastInterval = 0;
  private lastLoad: Load | null = null;
  private frames: FrameSample[] = [];
  private elapsed = 0;
  /** いまの段で走らせたレースの長さと、そのうち GPU が間に合わなかった長さ（秒） */
  private race = { seconds: 0, slow: 0 };

  constructor(
    private readonly gpuName: string,
    private mode: QualityMode,
    private base: QualitySettings,
    private readonly memory = new QualityMemory()
  ) {
    this.settings = base;
    this.fit(base);
  }

  /** 枠の大きさや密度が変わった。大きさがはっきり違う画面（埋め込みと全画面など）は、別々に段を覚える */
  fit(base: QualitySettings) {
    const pixels = (s: QualitySettings) => s.width * s.height * s.pixelRatio ** 2;
    const device = `${this.gpuName}|${Math.round(2 * Math.log2(pixels(base)))}`;
    const isMuchSmaller = pixels(base) < pixels(this.base) / 2;
    // 戻すと決めてカットを待っていたら、ここで戻す
    if (this.plan?.decided) this.tier = this.plan.tier;
    // 大きさが変わると、下げる前の間隔とは比べられない
    this.trial = null;
    this.base = base;
    this.costs = Array.from({ length: LAST_TIER + 1 }, (_, tier) => gpuCost(applyTier(base, tier)));
    if (device !== this.device) {
      this.device = device;
      // 今の枠で足りない機械は、広げても足りない。既定の画質から測り直すのは、全画面を閉じたときのように縮んだときだけ
      this.enter(isMuchSmaller ? FRESH : { tier: this.tier, best: this.best });
    }
    this.apply();
  }

  /** 選び方を変える。呼んだ側で描画先を settings に合わせる */
  setMode(mode: QualityMode) {
    this.mode = mode;
    this.enter(FRESH);
    this.apply();
  }

  /** 既定の画質では足りていない機械か。GPU の時間の計測や軽い版の用意は、そういう機械でだけする */
  get isStruggling() {
    return this.mode !== "high" && (this.tier > 0 || this.isSlow);
  }

  /** 下げるかどうかや、下げた効果を見極めている間か。裏の仕事を休めば、その乱れを重さと取り違えずに済む */
  get isDeciding() {
    return this.trial !== null || (this.slowWindows > 0 && this.slowWindows < SLOW_WINDOWS);
  }

  /** 計測や不具合の調査のための、いまの状態の写し */
  snapshot() {
    return { mode: this.mode, tier: this.tier, settings: { ...this.settings }, load: this.lastLoad };
  }

  /** @returns 段が変わったか。描く前に呼び、変わったらそのフレームから新しい設定で描く */
  frame(sample: FrameSample): boolean {
    if (this.mode === "high") return false;
    const load = this.measure(sample);
    if (load) this.decide(load);
    if (sample.moment === "calm") this.endRace();
    const plan = this.plan;
    if (!plan || sample.moment === "locked" || (sample.moment === "shot" && !plan.urgent)) return false;
    this.tier = plan.tier;
    this.trial = plan.trial ?? null;
    this.raisedFrom = plan.raisedFrom ?? null;
    this.apply();
    if (!this.trial) this.save();
    return true;
  }

  /** 覚えている段から始めるのは、それより上では持たないと確かめてあるときだけ。まだなら上から始め、また重ければ戻す */
  private enter(current: Settled) {
    const known = this.memory.recall(this.device) ?? FRESH;
    this.best = Math.max(known.best, current.best, this.mode === "light" ? LIGHT_TIER : 0);
    this.tier = this.mode === "high" ? 0 : Math.max(current.tier, this.best);
    this.worst = LAST_TIER;
    this.trial = null;
    this.raisedFrom = known.tier > this.tier ? known.tier : null;
    if (this.raisedFrom !== null) this.save();
  }

  private apply() {
    this.settings = applyTier(this.base, this.tier);
    this.plan = null;
    this.race = { seconds: 0, slow: 0 };
    this.rest();
  }

  /** 描画先を作り直した後や、止まっていた後のフレームは数えない */
  private rest() {
    this.skipMs = Math.max(this.skipMs, SETTLE_MS);
    this.skipFrames = 4;
    this.slowWindows = 0;
    this.frames = [];
    this.elapsed = 0;
  }

  /** 「軽い」を選んでいる間の段は、機械の力を表さないので覚えない */
  private save() {
    const { tier, best } = this;
    if (this.mode === "auto") this.memory.remember(this.device, { tier, best });
  }

  private measure(sample: FrameSample): Load | null {
    const { interval, eligible } = sample;
    const previous = this.lastInterval;
    this.lastInterval = interval;
    // 裏のタブやスリープから戻った間隔。遅い機械ではどの間隔も長いので、直前の間隔と比べて見分ける
    if (interval > 1000 && interval > previous * 4) {
      this.rest();
      return null;
    }
    // 待つ間の乱れは時間がたてば収まるので、重さとして数えないフレームでも待ち時間は減らす
    if (this.skipMs > 0 || this.skipFrames > 0) {
      this.skipMs -= interval;
      this.skipFrames -= 1;
      return null;
    }
    if (!eligible) return null;
    this.frames.push(sample);
    this.elapsed += interval;
    if (this.elapsed < WINDOW_MS || this.frames.length < WINDOW_FRAMES) return null;
    const load = average(this.frames, this.elapsed / 1000);
    this.frames = [];
    this.elapsed = 0;
    if (load) this.lastLoad = load;
    return load;
  }

  private decide(load: Load) {
    if (this.plan?.decided) return;
    this.plan = null;
    this.isSlow = load.interval > (load.capped ? EVEN_MS : SLOW_MS);
    const isShort = this.isSlow && isGpuBound(load);
    this.slowWindows = isShort ? this.slowWindows + 1 : 0;
    this.race.seconds += load.seconds;
    if (isShort) this.race.slow += load.seconds;
    if (this.trial && !this.judge(this.trial, load)) return;
    const urgent = load.interval > CRAWL_MS;
    if (this.slowWindows < (urgent ? SLOW_WINDOWS - 1 : SLOW_WINDOWS)) return;
    if (this.raisedFrom !== null) {
      this.best = this.raisedFrom;
      this.raisedFrom = null;
      this.plan = { tier: this.best, urgent, decided: true };
      return;
    }
    const tier = this.lighterTier(load);
    if (tier === this.tier) return;
    // 見込みの 3 分の 1 も縮まないなら、遅い原因は画素ではない
    const gain = 1 - (1 - this.costs[tier] / this.costs[this.tier]) / 3;
    this.plan = { tier, urgent, trial: { from: this.tier, interval: load.interval, gain, undone: false, results: [] } };
  }

  /** 60fps に届く見込みの、一番上の段。届く段がなければ一番下。差が小さくて効果を測れない段は飛ばす */
  private lighterTier({ interval, js, gpu = interval }: Load) {
    let found = this.tier;
    for (let tier = this.tier + 1; tier <= this.worst; tier++) {
      if (this.costs[tier] > this.costs[found] * 0.85) continue;
      found = tier;
      // CPU がそれより遅ければ、GPU だけ速くしても画質を落とすだけになる
      if ((gpu * this.costs[tier]) / this.costs[this.tier] <= Math.max(GPU_BUDGET_MS, js)) break;
    }
    return found;
  }

  /**
   * 下げた効果を確かめる。カットをまたぐと場面の重さも変わって見誤るので、縮まなかったときは元の段に戻し、
   * それでまた遅くなるかも見てから、効かないと決める
   * @returns 結論が出て、次の判断に進んでよいか
   */
  private judge(trial: Trial, load: Load): boolean {
    trial.results.push(load.interval);
    if (trial.results.length < 2) return false;
    const after = (trial.results[0] + trial.results[1]) / 2;
    const [light, heavy] = trial.undone ? [trial.interval, after] : [after, trial.interval];
    // 重い場面に変わって縮まなくても、間隔のほとんどを GPU が使ったままだと測れていれば、画素を減らした意味はある
    const isStillGpu = !trial.undone && !load.capped && (load.gpu ?? 0) > Math.max(load.interval * 0.8, load.js * 1.2);
    const isFaster = light <= heavy * trial.gain || isStillGpu;
    this.trial = null;
    if (trial.undone && isFaster) {
      this.plan = { tier: trial.from, decided: true };
      return false;
    }
    if (!trial.undone && !isFaster) {
      const again = { ...trial, from: this.tier, interval: after, undone: true, results: [] };
      this.plan = { tier: trial.from, trial: again, decided: true };
      return false;
    }
    if (trial.undone) this.worst = this.tier;
    else this.save();
    return true;
  }

  /**
   * 発走の前に戻った。下げた段でレースをほぼ描けていたら、重かったのはその場だけかもしれないので、上の段を試す。
   * 上げた段でも 1 本描けたら、もう元の段には戻さない
   */
  private endRace() {
    const { seconds, slow } = this.race;
    this.race = { seconds: 0, slow: 0 };
    if (seconds < PROOF_SECONDS || slow > seconds / 10) return;
    this.raisedFrom = null;
    if (this.best < this.tier) this.plan = { tier: this.best, raisedFrom: this.tier };
  }
}
