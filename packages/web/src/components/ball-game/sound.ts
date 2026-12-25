import type { SurfaceKind } from "../../physics/types";
import type { BallKind } from "./tuning";

// 音源ファイルを持たず、すべて Web Audio で合成する。
// 球の打音は素材ごとの固有振動を足し合わせた短いバッファを最初に作っておき、当たるたびに鳴らす
// （1 打あたり数ノードで済み、釘に続けて当たっても軽い）。

export type SoundCue =
  | "launch"
  /** 続けて打つ 2 個目から */
  | "shot"
  /** 入賞口に入った */
  | "enter"
  /** 札が裏返る */
  | "flip"
  /** 釘を動かす */
  | "nails"
  | "reach"
  | "hot"
  | "spill"
  | "capture"
  | "jackpot"
  | "replay"
  | "tick";

export interface ImpactOptions {
  /** 左右の位置 -1（左）〜 1（右） */
  pan?: number;
  ball?: BallKind;
}

/** 打音の素材。partials は [周波数 Hz, 強さ, 減衰の時定数 秒] */
interface StrikeRecipe {
  partials: readonly (readonly [frequency: number, amplitude: number, decay: number])[];
  /** 当たった瞬間のカチッという雑音の強さと時定数 */
  click: number;
  clickDecay: number;
  /** この速さ（m/s）で最大の音量になる */
  fullSpeed: number;
  gain: number;
}

const STRIKES: Record<SurfaceKind | "tick", StrikeRecipe> = {
  // 木の縁を叩く低い「コッ」
  track: {
    partials: [
      [310, 1, 0.03],
      [640, 0.7, 0.022],
      [1180, 0.45, 0.014],
      [2350, 0.3, 0.007],
    ],
    click: 0.35,
    clickDecay: 0.0015,
    fullSpeed: 1.5,
    gain: 0.7,
  },
  // 木に留めた金属のひし形: 金属音のあとに台の胴鳴り
  deflector: {
    partials: [
      [420, 0.7, 0.028],
      [1950, 0.8, 0.05],
      [3260, 0.75, 0.06],
      [5140, 0.5, 0.04],
      [7900, 0.3, 0.022],
    ],
    click: 0.7,
    clickDecay: 0.001,
    fullSpeed: 1.6,
    gain: 0.85,
  },
  // 象牙の球が薄い仕切りに当たる、乾いた「カッ」。余韻はほとんど無い
  fret: {
    partials: [
      [1420, 0.55, 0.011],
      [2380, 1, 0.014],
      [3720, 0.8, 0.012],
      [5650, 0.5, 0.008],
      [8800, 0.25, 0.005],
    ],
    click: 0.8,
    clickDecay: 0.0009,
    fullSpeed: 1.4,
    gain: 0.8,
  },
  rotor: {
    partials: [
      [520, 0.9, 0.022],
      [1130, 0.8, 0.016],
      [2060, 0.5, 0.011],
      [3900, 0.25, 0.006],
    ],
    click: 0.4,
    clickDecay: 0.0012,
    fullSpeed: 1.2,
    gain: 0.65,
  },
  // 真鍮の釘の「チンッ」。近い周波数を 2 本ずつ重ね、うなりで金属らしく響かせる
  nail: {
    partials: [
      [3180, 0.75, 0.085],
      [3214, 0.5, 0.075],
      [5360, 1, 0.11],
      [5412, 0.6, 0.095],
      [8240, 0.55, 0.06],
      [11300, 0.3, 0.035],
    ],
    click: 0.5,
    clickDecay: 0.0008,
    fullSpeed: 1.5,
    gain: 0.5,
  },
  // 樹脂の羽根
  windmill: {
    partials: [
      [780, 0.9, 0.024],
      [1510, 1, 0.02],
      [2690, 0.5, 0.012],
      [4300, 0.25, 0.007],
    ],
    click: 0.5,
    clickDecay: 0.0014,
    fullSpeed: 1.2,
    gain: 0.65,
  },
  // 鋼球どうしの「カチッ」。球は小さく硬いので、高い音がすぐ消える
  ball: {
    partials: [
      [2650, 0.6, 0.012],
      [4480, 1, 0.018],
      [7120, 0.7, 0.012],
      [10400, 0.35, 0.007],
    ],
    click: 0.8,
    clickDecay: 0.0007,
    fullSpeed: 1.2,
    gain: 0.55,
  },
  wall: {
    partials: [
      [260, 1, 0.026],
      [590, 0.7, 0.018],
      [1420, 0.4, 0.01],
    ],
    click: 0.35,
    clickDecay: 0.0015,
    fullSpeed: 1.4,
    gain: 0.6,
  },
  // 大きな樹脂の皿。胴が鳴る
  dish: {
    partials: [
      [365, 1, 0.055],
      [872, 0.75, 0.04],
      [1490, 0.5, 0.026],
      [2830, 0.3, 0.012],
    ],
    click: 0.3,
    clickDecay: 0.0014,
    fullSpeed: 0.7,
    gain: 0.65,
  },
  // 穴の縁の金属環をかすめる「カリン」。惜しさが耳に残るよう少し長く響かせる
  rim: {
    partials: [
      [1240, 0.7, 0.05],
      [2090, 0.9, 0.085],
      [2116, 0.5, 0.08],
      [3870, 0.7, 0.07],
      [6120, 0.35, 0.04],
    ],
    click: 0.5,
    clickDecay: 0.001,
    fullSpeed: 0.6,
    gain: 0.7,
  },
  tick: {
    partials: [
      [2600, 1, 0.006],
      [4700, 0.5, 0.004],
    ],
    click: 0.5,
    clickDecay: 0.0008,
    fullSpeed: 1,
    gain: 0.3,
  },
};

/** 球の種類による打音の違い。素材の音を加工し、球そのものの鳴り（body）を重ねる */
interface BallVoice {
  /** 素材の音の高さと、音量・ローパスの倍率 */
  rate: number;
  gain: number;
  cutoff: number;
  /** 周波数が from から to（Hz）へ動く、短い音 */
  body: { from: number; to: number; glide: number; decay: number; gain: number };
}

const BALL_VOICES: Record<Exclude<BallKind, "steel">, BallVoice> = {
  // つぶれて戻るゴムの「ポヨッ」
  super: {
    rate: 1.12,
    gain: 0.32,
    cutoff: 0.3,
    body: { from: 430, to: 980, glide: 0.045, decay: 0.045, gain: 0.7 },
  },
  // 響かずに沈む「ゴトッ」
  heavy: {
    rate: 0.6,
    gain: 0.3,
    cutoff: 0.22,
    body: { from: 260, to: 120, glide: 0.02, decay: 0.03, gain: 0.95 },
  },
};

/** 素材ごとに少しずつ違う打音をこの数だけ作り、同じ音の連打に聞こえないようにする */
const STRIKE_VARIANTS = 2;
/** 同時に鳴らす打音の上限。超えたら古い（ほぼ消えかけの）ものから止める */
const MAX_IMPACTS = 14;
/** 同じ素材の打音の最短間隔（秒）。細かい接触の連続がブザーのようになるのを防ぐ */
const MIN_IMPACT_GAP = 0.03;
/** 転がり接触の計算誤差で出る微小な衝突は鳴らさない（m/s） */
const MIN_IMPACT_SPEED = 0.015;
const MIN_TICK_GAP = 0.035;
/** 鼓動を何秒先まで予約しておくか */
const HEARTBEAT_LOOKAHEAD = 0.2;
/** unlock から音声が動き出すまで待つ猶予（ミリ秒）。この間の音は動き出した瞬間に鳴る */
const RESUME_GRACE_MS = 600;

const clamp01 = (value: number) => (value > 0 ? Math.min(1, value) : 0);
const semitones = (count: number) => 2 ** (count / 12);
/** MIDI ノート番号 → Hz */
const pitch = (note: number) => 440 * semitones(note - 69);

const createStrikeBuffer = (ctx: BaseAudioContext, recipe: StrikeRecipe): AudioBuffer => {
  const { sampleRate } = ctx;
  const longest = Math.max(...recipe.partials.map(([, , decay]) => decay));
  const buffer = ctx.createBuffer(1, Math.ceil(sampleRate * longest * 5), sampleRate);
  const data = buffer.getChannelData(0);
  for (const [base, amplitude, decay] of recipe.partials) {
    const frequency = base * (1 + (Math.random() - 0.5) * 0.02);
    if (frequency > sampleRate * 0.45) continue;
    // 減衰する正弦波を漸化式で作る（毎サンプル sin / exp を呼ばない）
    const omega = (2 * Math.PI * frequency) / sampleRate;
    const damping = Math.exp(-1 / (decay * sampleRate));
    const a = 2 * damping * Math.cos(omega);
    const b = -damping * damping;
    let previous = 0;
    let current = amplitude * (0.8 + Math.random() * 0.4) * damping * Math.sin(omega);
    for (let i = 1; i < data.length; i++) {
      data[i] += current;
      const next = a * current + b * previous;
      previous = current;
      current = next;
    }
  }
  const clickDamping = Math.exp(-1 / (recipe.clickDecay * sampleRate));
  let click = recipe.click;
  for (let i = 0; i < data.length && click > 1e-4; i++, click *= clickDamping)
    data[i] += (Math.random() * 2 - 1) * click;
  // 末尾をゼロまで絞り、頭打ちの大きさを素材によらずそろえる
  const tail = Math.floor(data.length * 0.2);
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
    data[i] *= Math.min(1, (data.length - 1 - i) / tail);
    peak = Math.max(peak, Math.abs(data[i]));
  }
  for (let i = 0; i < data.length; i++) data[i] /= peak;
  return buffer;
};

const createNoiseBuffer = (ctx: BaseAudioContext, seconds: number): AudioBuffer => {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
};

/** ホールの短い残響 */
const createHallImpulse = (ctx: BaseAudioContext): AudioBuffer => {
  const seconds = 1.1;
  const buffer = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < data.length; i++) {
      const t = i / data.length;
      // 奥の反射ほど高音が抜けていく
      smooth += (Math.random() * 2 - 1 - smooth) * (0.7 - 0.5 * t);
      data[i] = smooth * (1 - t) ** 3.2;
    }
  }
  return buffer;
};

/** 心臓の 1 拍。スマホのスピーカーは 60Hz 前後が出ないので、歪ませて倍音でも聞こえるようにする */
const createThumpBuffer = (ctx: BaseAudioContext): AudioBuffer => {
  const seconds = 0.26;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / ctx.sampleRate;
    phase += (2 * Math.PI * (46 + 90 * Math.exp(-t / 0.022))) / ctx.sampleRate;
    const envelope = Math.min(1, t / 0.004) * Math.exp(-t / 0.055) * Math.min(1, (seconds - t) / 0.03);
    data[i] = Math.tanh(Math.sin(phase) * envelope * 3) * 0.9;
  }
  return buffer;
};

const createBodyBuffer = (ctx: BaseAudioContext, { from, to, glide, decay }: BallVoice["body"]): AudioBuffer => {
  const seconds = decay * 6;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / ctx.sampleRate;
    phase += (2 * Math.PI * (to + (from - to) * Math.exp(-t / glide))) / ctx.sampleRate;
    const envelope = Math.min(1, t / 0.002) * Math.exp(-t / decay) * Math.min(1, (seconds - t) / 0.02);
    // 倍音を少し足して、小さなスピーカーでも聞こえるようにする
    data[i] = (Math.sin(phase) + 0.3 * Math.sin(phase * 2)) * envelope * 0.77;
  }
  return buffer;
};

/** 0.8 までは素通し、そこから 0.97 に向けて丸める。圧縮が間に合わない瞬間もここで音割れを防ぐ */
const createLimiterCurve = (): Float32Array<ArrayBuffer> => {
  const curve = new Float32Array(2049);
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 2 - 1;
    const over = Math.abs(x) - 0.8;
    curve[i] = over <= 0 ? x : Math.sign(x) * (0.8 + 0.17 * Math.tanh(over / 0.17));
  }
  return curve;
};

interface ToneOptions {
  at?: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
  /** 終わりの周波数（省略すると一定） */
  glideTo?: number;
  attack?: number;
  /** ローパスの開始 → 終了 Hz。省略するとフィルタなし */
  filter?: readonly [from: number, to: number];
  /** 2 本目をこのセント数だけずらして重ね、厚みを出す */
  detune?: number;
  vibrato?: readonly [hertz: number, cents: number];
}

interface NoiseOptions {
  at?: number;
  duration: number;
  gain: number;
  attack?: number;
  type?: BiquadFilterType;
  filter: readonly [from: number, to: number];
  q?: number;
}

/** 1 つの演出音。音符をまとめて予約し、途中で丸ごと止められるようにする */
class CueVoice {
  private readonly bus: GainNode;
  private readonly sources = new Set<AudioScheduledSourceNode>();
  private readonly start: number;

  constructor(
    private readonly ctx: BaseAudioContext,
    output: AudioNode,
    private readonly noiseBuffer: AudioBuffer,
    private readonly onEnd: (voice: CueVoice) => void,
    gain = 1
  ) {
    this.bus = ctx.createGain();
    this.bus.gain.value = gain;
    this.bus.connect(output);
    this.start = ctx.currentTime + 0.005;
  }

  get sourceCount() {
    return this.sources.size;
  }

  tone(frequency: number, options: ToneOptions) {
    const { at = 0, duration, gain, type = "sine", glideTo, attack = 0.005, filter, detune = 0, vibrato } = options;
    const from = this.start + at;
    const until = from + duration;
    const envelope = this.envelope(from, until, detune ? gain / 1.6 : gain, attack);
    let input: AudioNode = envelope;
    const chain: AudioNode[] = [envelope];
    if (filter) {
      const lowpass = this.ctx.createBiquadFilter();
      lowpass.type = "lowpass";
      lowpass.Q.value = 1.2;
      lowpass.frequency.setValueAtTime(filter[0], from);
      lowpass.frequency.exponentialRampToValueAtTime(filter[1], until);
      lowpass.connect(envelope);
      input = lowpass;
      chain.push(lowpass);
    }
    for (const cents of detune ? [-detune, detune] : [0]) {
      const oscillator = this.ctx.createOscillator();
      oscillator.type = type;
      oscillator.detune.value = cents;
      oscillator.frequency.setValueAtTime(frequency, from);
      if (glideTo) oscillator.frequency.exponentialRampToValueAtTime(glideTo, until);
      if (vibrato) {
        const lfo = this.ctx.createOscillator();
        const depth = this.ctx.createGain();
        lfo.frequency.value = vibrato[0];
        depth.gain.value = vibrato[1];
        lfo.connect(depth).connect(oscillator.detune);
        this.schedule(lfo, from, until, [depth]);
      }
      oscillator.connect(input);
      this.schedule(oscillator, from, until, chain);
    }
  }

  noise(options: NoiseOptions) {
    const { at = 0, duration, gain, attack = 0.004, type = "bandpass", filter, q = 1 } = options;
    const from = this.start + at;
    const until = from + duration;
    const envelope = this.envelope(from, until, gain, attack);
    const band = this.ctx.createBiquadFilter();
    band.type = type;
    band.Q.value = q;
    band.frequency.setValueAtTime(filter[0], from);
    band.frequency.exponentialRampToValueAtTime(filter[1], until);
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    source.connect(band).connect(envelope);
    this.schedule(source, from, until, [band, envelope], Math.random() * this.noiseBuffer.duration);
  }

  sample(buffer: AudioBuffer, at: number, gain: number, rate = 1) {
    const from = this.start + at;
    const level = this.ctx.createGain();
    level.gain.value = gain;
    level.connect(this.bus);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.connect(level);
    this.schedule(source, from, from + buffer.duration / rate, [level]);
  }

  stop() {
    const now = this.ctx.currentTime;
    this.bus.gain.setTargetAtTime(0, now, 0.025);
    for (const source of this.sources) source.stop(now + 0.15);
  }

  private envelope(from: number, until: number, gain: number, attack: number) {
    const envelope = this.ctx.createGain();
    envelope.gain.setValueAtTime(0, from);
    envelope.gain.linearRampToValueAtTime(gain, from + Math.min(attack, (until - from) / 2));
    envelope.gain.exponentialRampToValueAtTime(gain * 0.001, until);
    envelope.connect(this.bus);
    return envelope;
  }

  private schedule(source: AudioScheduledSourceNode, from: number, until: number, chain: AudioNode[], offset = 0) {
    this.sources.add(source);
    source.onended = () => {
      source.disconnect();
      for (const node of chain) node.disconnect();
      this.sources.delete(source);
      if (this.sources.size > 0) return;
      this.bus.disconnect();
      this.onEnd(this);
    };
    if (source instanceof AudioBufferSourceNode) source.start(from, offset);
    else source.start(from);
    source.stop(until);
  }
}

type Strikes = Record<keyof typeof STRIKES, AudioBuffer[]>;

/** コンテキストにつながる常設のノード。1 度だけ作る */
interface SoundGraph {
  ctx: AudioContext;
  master: GainNode;
  impacts: GainNode;
  cues: GainNode;
  tension: GainNode;
  strikes: Strikes;
  bodies: Record<keyof typeof BALL_VOICES, AudioBuffer>;
  thump: AudioBuffer;
  noise: AudioBuffer;
  /** 音符の多い演出音を先に 1 本へ書き出したもの。できるまではその場で合成する */
  rendered: Partial<Record<SoundCue, AudioBuffer>>;
  roll: {
    source: AudioBufferSourceNode;
    rumble: BiquadFilterNode;
    rumbleGain: GainNode;
    grain: BiquadFilterNode;
    grainGain: GainNode;
    wobble: OscillatorNode;
  };
}

interface ImpactVoice {
  sources: AudioBufferSourceNode[];
  level: GainNode;
}

interface Riser {
  sources: AudioScheduledSourceNode[];
  oscillators: OscillatorNode[];
  filter: BiquadFilterNode;
  air: BiquadFilterNode;
  level: GainNode;
}

const createGraph = (ctx: AudioContext, muted: boolean): SoundGraph => {
  const master = ctx.createGain();
  master.gain.value = muted ? 0 : 1;
  master.connect(ctx.destination);
  const limiter = ctx.createWaveShaper();
  limiter.curve = createLimiterCurve();
  limiter.connect(master);
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 10;
  compressor.ratio.value = 5;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.16;
  compressor.connect(limiter);

  const hall = ctx.createConvolver();
  hall.buffer = createHallImpulse(ctx);
  hall.connect(compressor);
  const bus = (gain: number, wet: number) => {
    const node = ctx.createGain();
    node.gain.value = gain;
    node.connect(compressor);
    if (wet > 0) {
      const send = ctx.createGain();
      send.gain.value = wet;
      node.connect(send).connect(hall);
    }
    return node;
  };
  const impacts = bus(2.2, 0.1);
  const cues = bus(0.5, 0.3);
  const tension = bus(0.6, 0);

  const strikes = Object.fromEntries(
    Object.entries(STRIKES).map(([name, recipe]) => [
      name,
      Array.from({ length: STRIKE_VARIANTS }, () => createStrikeBuffer(ctx, recipe)),
    ])
  ) as Strikes;

  // 転がる音: 低いゴロゴロと、面のざらつきの 2 帯域。球の回転に合わせて音量を細かく揺らす
  const noise = createNoiseBuffer(ctx, 2);
  const source = ctx.createBufferSource();
  source.buffer = noise;
  source.loop = true;
  const rumble = ctx.createBiquadFilter();
  rumble.type = "bandpass";
  rumble.Q.value = 1.4;
  const rumbleGain = ctx.createGain();
  rumbleGain.gain.value = 0;
  const grain = ctx.createBiquadFilter();
  grain.type = "bandpass";
  grain.Q.value = 2.2;
  const grainGain = ctx.createGain();
  grainGain.gain.value = 0;
  const swell = ctx.createGain();
  swell.gain.value = 0.75;
  const wobble = ctx.createOscillator();
  const wobbleDepth = ctx.createGain();
  wobbleDepth.gain.value = 0.25;
  wobble.connect(wobbleDepth).connect(swell.gain);
  source.connect(rumble).connect(rumbleGain).connect(swell);
  source.connect(grain).connect(grainGain).connect(swell);
  swell.connect(bus(0.55, 0));
  source.start();
  wobble.start();

  return {
    ctx,
    master,
    impacts,
    cues,
    tension,
    strikes,
    bodies: {
      super: createBodyBuffer(ctx, BALL_VOICES.super.body),
      heavy: createBodyBuffer(ctx, BALL_VOICES.heavy.body),
    },
    thump: createThumpBuffer(ctx),
    noise,
    rendered: {},
    roll: { source, rumble, rumbleGain, grain, grainGain, wobble },
  };
};

/**
 * ガチルーレットとパチンコの音。
 *
 * ブラウザの自動再生の制限があるので、クリックなどの操作の中で unlock() を呼ぶまでは何も鳴らない。
 * タッチでは pointerdown が「操作」と認められないため、押したときと離したときの両方で呼ぶこと（何度呼んでもよい）。
 * 毎フレーム呼ばれる前提の setRolling / setTension / setTimeScale は、変化がなければ何もしない。
 */
export class BallGameSound {
  private graph: SoundGraph | null = null;
  private disposed = false;
  private failed = false;
  private resumeDeadline = 0;
  private readonly impactVoices = new Set<ImpactVoice>();
  private readonly cueVoices = new Set<CueVoice>();
  private readonly lastImpact = new Map<SurfaceKind, { at: number; gain: number }>();
  private lastTick = -Infinity;
  private rolling = { level: 0, pitch: 0 };
  private timeScale = 1;
  private tension = 0;
  private riser: Riser | null = null;
  private nextBeat = 0;
  private beatTimer: ReturnType<typeof setInterval> | undefined;
  private renderTimer: ReturnType<typeof setTimeout> | undefined;

  /** createContext は検証用（OfflineAudioContext などに差し替える） */
  constructor(
    private muted: boolean,
    private readonly createContext: () => AudioContext = () => new AudioContext({ latencyHint: "interactive" })
  ) {
    document.addEventListener("visibilitychange", this.handleVisibility);
  }

  /** 鳴っている音源の数（常設の転がり音を除く） */
  get activeSources() {
    let count = this.impactVoices.size + (this.riser?.sources.length ?? 0);
    for (const voice of this.cueVoices) count += voice.sourceCount;
    return count;
  }

  unlock() {
    if (this.disposed || this.failed) return;
    if (!this.graph) {
      // ミュート中は端末の音声を占有しない（他のアプリの音楽を止めない）。解除されたときに作る
      if (this.muted) return;
      try {
        this.graph = createGraph(this.createContext(), this.muted);
      } catch (error) {
        console.warn("Web Audio is unavailable", error);
        this.failed = true;
        return;
      }
      this.applyRolling();
      this.applyTension();
      // 押した瞬間の引っかかりを避けて、発射が落ち着いてから書き出す
      this.renderTimer = setTimeout(() => this.graph && void renderHeavyCues(this.graph), 400);
    }
    this.resume();
  }

  /** ミュートの解除はボタン操作なので、ここで音声も有効にする */
  setMuted(muted: boolean) {
    if (muted === this.muted) return;
    this.muted = muted;
    if (muted) {
      this.stopCues();
      if (this.graph) this.graph.master.gain.setTargetAtTime(0, this.graph.ctx.currentTime, 0.015);
    } else {
      this.unlock();
      if (this.graph) this.graph.master.gain.setTargetAtTime(1, this.graph.ctx.currentTime, 0.015);
    }
  }

  /** 球が何かに当たった音。speed は法線方向の衝突速度（m/s） */
  impact(surface: SurfaceKind, speed: number, { pan = 0, ball = "steel" }: ImpactOptions = {}) {
    const graph = this.audible();
    if (!graph || !(speed >= MIN_IMPACT_SPEED)) return;
    const { ctx } = graph;
    const now = ctx.currentTime;
    const recipe = STRIKES[surface];
    const strength = Math.min(1, speed / recipe.fullSpeed) ** 0.7;
    const gain = strength * recipe.gain;
    const last = this.lastImpact.get(surface);
    if (last && now - last.at < MIN_IMPACT_GAP && gain < last.gain * 1.5) return;
    this.lastImpact.set(surface, { at: now, gain });
    if (this.impactVoices.size >= MAX_IMPACTS) {
      const [oldest] = this.impactVoices;
      oldest.level.gain.setTargetAtTime(0, now, 0.004);
      for (const source of oldest.sources) source.stop(now + 0.02);
      this.impactVoices.delete(oldest);
    }

    const kind = ball === "steel" ? null : BALL_VOICES[ball];
    const variants = graph.strikes[surface];
    const source = ctx.createBufferSource();
    source.buffer = variants[Math.floor(Math.random() * variants.length)];
    // スロー中は音も低く長くする
    source.playbackRate.value = (0.97 + Math.random() * 0.06) * this.slowPitch * (kind?.rate ?? 1);
    // 弱く当たった音は高い成分が出ない
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = (2200 + 15000 * strength) * (kind?.cutoff ?? 1);
    const level = ctx.createGain();
    level.gain.value = gain;
    const sources = [source];
    const chain: AudioNode[] = [tone, level];
    if (kind && ball !== "steel") {
      const surfaceLevel = ctx.createGain();
      surfaceLevel.gain.value = kind.gain;
      source.connect(tone).connect(surfaceLevel).connect(level);
      const body = ctx.createBufferSource();
      body.buffer = graph.bodies[ball];
      // 速く当たるほど少し高く鳴る
      body.playbackRate.value = (0.85 + 0.3 * strength + Math.random() * 0.06) * this.slowPitch;
      const bodyLevel = ctx.createGain();
      bodyLevel.gain.value = kind.body.gain;
      body.connect(bodyLevel).connect(level);
      sources.push(body);
      chain.push(surfaceLevel, bodyLevel);
    } else {
      source.connect(tone).connect(level);
    }
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.min(1, Math.max(-1, pan)) * 0.7;
    level.connect(panner).connect(graph.impacts);
    const voice: ImpactVoice = { sources, level };
    this.impactVoices.add(voice);
    let sounding = sources.length;
    const handleEnded = () => {
      if (--sounding > 0) return;
      for (const node of [...sources, ...chain, panner]) node.disconnect();
      this.impactVoices.delete(voice);
    };
    for (const each of sources) {
      each.onended = handleEnded;
      each.start();
    }
  }

  /** 転がる音。level は音の大きさ（接触の強さ・速さ）、rollPitch は速さ。どちらも 0〜1 */
  setRolling(level: number, rollPitch: number) {
    const next = { level: clamp01(level), pitch: clamp01(rollPitch) };
    const settled = next.level === 0 && this.rolling.level !== 0;
    const changed = Math.abs(next.level - this.rolling.level) + Math.abs(next.pitch - this.rolling.pitch) > 0.012;
    if (!settled && !changed) return;
    this.rolling = next;
    this.applyRolling();
  }

  /** スローの間、打音と転がり音を低くする（director の scaleAt をそのまま渡す） */
  setTimeScale(scale: number) {
    if (Math.abs(scale - this.timeScale) < 0.02) return;
    this.timeScale = scale;
    this.applyRolling();
  }

  /** 緊張感。0 で無音、上げるほど鼓動が速く大きくなり、せり上がる音が高くなる */
  setTension(level: number) {
    const next = clamp01(level);
    if (Math.abs(next - this.tension) < 0.01 && (next === 0) === (this.tension === 0)) return;
    this.tension = next;
    this.applyTension();
  }

  /** 演出音。launch と replay は前の演出音（ファンファーレなど）を止めてから鳴らす。gain は音量の倍率 */
  cue(name: SoundCue, gain = 1) {
    const graph = this.audible();
    if (!graph) return;
    if (name === "tick") {
      if (graph.ctx.currentTime - this.lastTick < MIN_TICK_GAP) return;
      this.lastTick = graph.ctx.currentTime;
    }
    if (name === "launch" || name === "replay" || name === "capture") this.stopCues();
    const voice = new CueVoice(graph.ctx, graph.cues, graph.noise, ended => this.cueVoices.delete(ended), gain);
    this.cueVoices.add(voice);
    const rendered = graph.rendered[name];
    if (rendered) voice.sample(rendered, 0, 1);
    else CUES[name](voice, graph);
  }

  /** 鳴っている演出音をすばやく消す */
  stopCues() {
    for (const voice of this.cueVoices) voice.stop();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    document.removeEventListener("visibilitychange", this.handleVisibility);
    clearInterval(this.beatTimer);
    clearTimeout(this.renderTimer);
    // コンテキストを閉じれば、つながっているノードはすべて解放される
    void this.graph?.ctx.close().catch(() => undefined);
    this.graph = null;
    this.riser = null;
    this.impactVoices.clear();
    this.cueVoices.clear();
  }

  /** 再生は rAF で進むので、タブが隠れている間は止まる。音だけ鳴り続けないように合わせる */
  private readonly handleVisibility = () => {
    if (!this.graph) return;
    if (document.hidden) void this.graph.ctx.suspend().catch(() => undefined);
    else this.resume();
  };

  private resume() {
    const ctx = this.graph?.ctx;
    if (!ctx || ctx.state === "running" || document.hidden) return;
    this.resumeDeadline = performance.now() + RESUME_GRACE_MS;
    void ctx.resume().catch(() => undefined);
  }

  /** 今鳴らしてよければグラフを返す。止まっている間に予約した音が、再開した瞬間に一斉に鳴るのを防ぐ */
  private audible() {
    if (!this.graph || this.muted) return null;
    return this.graph.ctx.state === "running" || performance.now() < this.resumeDeadline ? this.graph : null;
  }

  private get slowPitch() {
    return Math.max(0.45, this.timeScale ** 0.4);
  }

  private applyRolling() {
    if (!this.graph) return;
    const { ctx, roll } = this.graph;
    const { level, pitch: speed } = this.rolling;
    const now = ctx.currentTime;
    const glide = 0.04;
    const slow = this.slowPitch;
    roll.rumble.frequency.setTargetAtTime((110 + 240 * speed) * slow, now, glide);
    roll.grain.frequency.setTargetAtTime((520 + 1500 * speed) * slow, now, glide);
    roll.wobble.frequency.setTargetAtTime((5 + 26 * speed) * slow, now, glide);
    roll.rumbleGain.gain.setTargetAtTime(level * 0.95, now, glide);
    roll.grainGain.gain.setTargetAtTime(level * (0.12 + 0.4 * speed), now, glide);
  }

  private applyTension() {
    if (!this.graph) return;
    const { ctx } = this.graph;
    const now = ctx.currentTime;
    if (this.tension === 0) {
      clearInterval(this.beatTimer);
      this.beatTimer = undefined;
      if (!this.riser) return;
      this.riser.level.gain.setTargetAtTime(0, now, 0.05);
      for (const source of this.riser.sources) source.stop(now + 0.35);
      this.riser = null;
      return;
    }
    if (this.beatTimer === undefined) {
      this.nextBeat = now + 0.02;
      this.beatTimer = setInterval(this.pumpHeartbeat, 60);
    }
    this.riser ??= this.createRiser(this.graph);
    const { riser, tension } = this;
    const glide = 0.12;
    // 半音 14 個分せり上がる
    const root = 98 * semitones(tension * 14);
    riser.oscillators.forEach((oscillator, i) =>
      oscillator.frequency.setTargetAtTime(root * [1, 1.5, 2.01][i], now, glide)
    );
    riser.filter.frequency.setTargetAtTime(260 + 1900 * tension ** 1.5, now, glide);
    riser.air.frequency.setTargetAtTime(700 + 4200 * tension, now, glide);
    riser.level.gain.setTargetAtTime(0.03 + 0.2 * tension ** 1.6, now, glide);
    this.pumpHeartbeat();
  }

  private createRiser({ ctx, noise, tension }: SoundGraph): Riser {
    const level = ctx.createGain();
    level.gain.value = 0;
    level.connect(tension);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 3;
    filter.connect(level);
    const oscillators = [0, 1, 2].map(i => {
      const oscillator = ctx.createOscillator();
      oscillator.type = "sawtooth";
      oscillator.detune.value = [-5, 4, 7][i];
      oscillator.connect(filter);
      return oscillator;
    });
    const air = ctx.createBiquadFilter();
    air.type = "bandpass";
    air.Q.value = 1.8;
    air.connect(level);
    const hiss = ctx.createBufferSource();
    hiss.buffer = noise;
    hiss.loop = true;
    hiss.connect(air);
    const sources = [...oscillators, hiss];
    for (const source of sources) source.start();
    hiss.onended = () => {
      for (const node of [...sources, filter, air, level]) node.disconnect();
    };
    return { sources, oscillators, filter, air, level };
  }

  /** ドクン、ドクン。拍を少し先まで音声の時計で予約し、描画の重さに左右されない間隔で打つ */
  private readonly pumpHeartbeat = () => {
    const graph = this.audible();
    if (!graph || this.tension === 0) return;
    const now = graph.ctx.currentTime;
    if (this.nextBeat < now) this.nextBeat = now;
    while (this.nextBeat < now + HEARTBEAT_LOOKAHEAD) {
      const strength = 0.22 + 0.68 * this.tension;
      this.playThump(graph, this.nextBeat, strength, 1);
      this.playThump(graph, this.nextBeat + 0.17 - 0.04 * this.tension, strength * 0.65, 1.16);
      this.nextBeat += 60 / (64 + 80 * this.tension);
    }
  };

  private playThump({ ctx, thump, tension }: SoundGraph, at: number, gain: number, rate: number) {
    const source = ctx.createBufferSource();
    source.buffer = thump;
    source.playbackRate.value = rate;
    const level = ctx.createGain();
    level.gain.value = gain;
    source.connect(level).connect(tension);
    source.onended = () => {
      source.disconnect();
      level.disconnect();
    };
    source.start(at);
  }
}

/** 先に書き出しておく演出音と、その長さ（秒） */
const HEAVY_CUES = { reach: 1.7, hot: 1.8, jackpot: 5.2 };

/**
 * 何十もの音源を使う演出音を、裏で 1 本のバッファに書き出しておく。
 * 大当たりの瞬間は画面の演出も重なるので、その場で合成するとスマホでは描画や音が途切れる。
 */
const renderHeavyCues = async (graph: SoundGraph) => {
  const { sampleRate } = graph.ctx;
  for (const [name, seconds] of Object.entries(HEAVY_CUES) as [keyof typeof HEAVY_CUES, number][]) {
    try {
      const offline = new OfflineAudioContext(1, Math.ceil(sampleRate * seconds), sampleRate);
      const voice = new CueVoice(offline, offline.destination, graph.noise, () => undefined);
      CUES[name](voice, graph);
      graph.rendered[name] = await offline.startRendering();
    } catch {
      // 書き出せなければ、鳴らすときに合成する
      return;
    }
  }
};

/** 金管の 1 音。2 本のノコギリ波を重ね、フィルタを閉じながら減衰させる */
const brass = (voice: CueVoice, note: number, at: number, duration: number, gain: number) =>
  voice.tone(pitch(note), {
    at,
    duration,
    gain,
    type: "sawtooth",
    attack: 0.018,
    detune: 7,
    filter: [Math.min(9000, pitch(note) * 9), pitch(note) * 2.2],
  });

const bell = (voice: CueVoice, note: number, at: number, duration: number, gain: number) => {
  voice.tone(pitch(note), { at, duration, gain, attack: 0.002 });
  voice.tone(pitch(note) * 2.76, { at, duration: duration * 0.45, gain: gain * 0.4, attack: 0.002 });
};

const boom = (voice: CueVoice, at: number, gain: number) => {
  voice.tone(150, { at, duration: 0.7, gain, glideTo: 38, attack: 0.003 });
  voice.noise({ at, duration: 0.25, gain: gain * 0.5, type: "lowpass", filter: [1400, 120] });
};

const cymbal = (voice: CueVoice, at: number, duration: number, gain: number) =>
  voice.noise({ at, duration, gain, type: "highpass", filter: [5200, 7500], q: 0.5 });

const CUES: Record<SoundCue, (voice: CueVoice, graph: SoundGraph) => void> = {
  tick(voice, { strikes }) {
    voice.sample(strikes.tick[0], 0, 0.5, 0.96 + Math.random() * 0.08);
  },

  // バネが解けて球が飛び出す「バシュッ」
  launch(voice, { strikes }) {
    voice.sample(strikes.track[0], 0, 0.9, 0.8);
    voice.tone(190, { duration: 0.16, gain: 0.55, glideTo: 70, type: "triangle", attack: 0.002 });
    voice.tone(620, { duration: 0.2, gain: 0.12, glideTo: 1500, type: "square", vibrato: [48, 130] });
    voice.noise({ duration: 0.4, gain: 0.6, attack: 0.03, filter: [700, 4200], q: 0.9 });
  },

  // 打ち続けるときの、軽いばねの音。何度も鳴るので短く小さくする
  shot(voice, { strikes }) {
    voice.sample(strikes.track[0], 0, 0.42, 0.9 + Math.random() * 0.08);
    voice.tone(210, { duration: 0.1, gain: 0.26, glideTo: 90, type: "triangle", attack: 0.002 });
    voice.noise({ duration: 0.2, gain: 0.2, attack: 0.02, filter: [800, 3600], q: 0.9 });
  },

  // 入賞: チャッカーの明るい「キュピーン」
  enter(voice, { strikes }) {
    voice.sample(strikes.rim[0], 0, 0.5, 1.15);
    [76, 83, 88, 95].forEach((note, i) => bell(voice, note, i * 0.045, 0.5 + i * 0.06, 0.26));
    voice.tone(pitch(88), {
      at: 0.02,
      duration: 0.3,
      gain: 0.1,
      glideTo: pitch(100),
      type: "square",
      filter: [7000, 3000],
    });
  },

  flip(voice, { strikes }) {
    for (let i = 0; i < 3; i++) {
      voice.sample(strikes.windmill[0], i * 0.09, 0.4, 1.2 + i * 0.12);
      voice.tone(pitch(79 + i * 4), { at: i * 0.09 + 0.05, duration: 0.18, gain: 0.12, attack: 0.002 });
    }
  },

  // 釘をはじいて回る「チリリリッ」と、収まる「カチッ」
  nails(voice, { strikes }) {
    for (let i = 0; i < 11; i++) {
      const at = 0.04 + 0.5 * (i / 11) ** 0.85 + Math.random() * 0.015;
      voice.sample(strikes.nail[i % strikes.nail.length], at, 0.12 + Math.random() * 0.1, 0.7 + i * 0.045);
    }
    voice.sample(strikes.deflector[0], 0.66, 0.4, 1.25);
  },

  // リーチ: 駆け上がりから和音を 2 発、鐘を残す
  reach(voice) {
    [67, 71, 74, 79].forEach((note, i) => bell(voice, note + 12, i * 0.055, 0.3, 0.22));
    voice.noise({ duration: 0.3, gain: 0.22, attack: 0.24, filter: [900, 6500], q: 1.4 });
    for (const [at, duration] of [
      [0.26, 0.2],
      [0.46, 0.9],
    ])
      for (const note of [57, 64, 69, 72, 76]) brass(voice, note, at, duration, 0.17);
    boom(voice, 0.46, 0.6);
    cymbal(voice, 0.46, 0.9, 0.13);
    [88, 93].forEach((note, i) => bell(voice, note, 0.5 + i * 0.12, 1, 0.14));
  },

  // 激アツ: キュインキュインと駆け上がる電子音を 3 回、最後に重い一撃
  hot(voice) {
    for (let i = 0; i < 3; i++) {
      const at = i * 0.2;
      const lift = semitones(i * 3);
      voice.tone(720 * lift, {
        at,
        duration: 0.24,
        gain: 0.3,
        glideTo: 2900 * lift,
        type: "sawtooth",
        detune: 9,
        filter: [7000, 5000],
      });
      voice.tone(1440 * lift, { at, duration: 0.24, gain: 0.16, glideTo: 5800 * lift, type: "triangle" });
    }
    boom(voice, 0.62, 0.95);
    cymbal(voice, 0.62, 1.1, 0.2);
    for (const note of [45, 57, 60, 63, 69]) brass(voice, note, 0.62, 0.95, 0.17);
    voice.tone(2100, { at: 0.64, duration: 0.8, gain: 0.12, type: "square", vibrato: [13, 260], filter: [5200, 1800] });
  },

  // 惜しい: 肩すかしの下り 2 音とため息
  spill(voice) {
    voice.tone(pitch(74), { duration: 0.16, gain: 0.26, type: "triangle", glideTo: pitch(73) });
    voice.tone(pitch(70), {
      at: 0.13,
      duration: 0.42,
      gain: 0.3,
      type: "triangle",
      glideTo: pitch(63),
      vibrato: [7, 35],
    });
    voice.noise({ at: 0.08, duration: 0.45, gain: 0.2, attack: 0.08, filter: [1700, 380], q: 0.8 });
  },

  // 確定: 穴に落ちる重い一撃。直後のファンファーレのために短く終える
  capture(voice, { strikes }) {
    voice.sample(strikes.dish[0], 0, 0.9, 0.7);
    voice.sample(strikes.fret[0], 0.05, 0.4, 0.8);
    boom(voice, 0.01, 1);
    [84, 91, 96].forEach((note, i) => bell(voice, note, 0.05 + i * 0.05, 0.7, 0.16));
  },

  replay(voice) {
    voice.noise({ duration: 0.5, gain: 0.4, attack: 0.3, filter: [500, 5200], q: 3 });
    voice.tone(240, {
      duration: 0.5,
      gain: 0.18,
      glideTo: 1500,
      type: "sawtooth",
      attack: 0.3,
      vibrato: [22, 240],
      filter: [900, 4200],
    });
    voice.tone(130, { at: 0.48, duration: 0.3, gain: 0.5, glideTo: 50 });
  },

  // 大当たり: タタタ・ターン のファンファーレに、駆け回る電飾の音と払い出しのコイン
  jackpot(voice, { strikes }) {
    const beat = 0.4;
    boom(voice, 0, 1);
    cymbal(voice, 0, 1.6, 0.28);
    // [音, 拍, 長さ（拍）]
    const melody = [
      [67, 0, 0.3],
      [67, 1 / 3, 0.3],
      [67, 2 / 3, 0.3],
      [72, 1, 1.1],
      [76, 2, 0.9],
      [74, 3, 0.5],
      [76, 3.5, 0.5],
      [77, 4, 0.9],
      [74, 5, 0.6],
      [76, 5.5, 0.3],
      [77, 5.75, 0.3],
      [79, 6, 0.9],
      [84, 7, 4.2],
    ];
    for (const [note, at, length] of melody) {
      brass(voice, note, at * beat, length * beat + 0.12, 0.34);
      voice.tone(pitch(note + 12), {
        at: at * beat,
        duration: length * beat + 0.1,
        gain: 0.07,
        type: "square",
        filter: [6000, 2500],
      });
    }
    // [低音, 和音, 拍, 長さ]
    const chords: [number, number[], number, number][] = [
      [36, [60, 64, 67], 1, 1.9],
      [43, [59, 62, 67], 3, 1],
      [41, [60, 65, 69], 4, 1],
      [43, [59, 62, 65], 5, 1.9],
      [36, [64, 67, 72, 76], 7, 4.4],
    ];
    for (const [bass, notes, at, length] of chords) {
      for (const note of notes) brass(voice, note, at * beat, length * beat + 0.1, 0.13);
      voice.tone(pitch(bass), {
        at: at * beat,
        duration: length * beat,
        gain: 0.34,
        type: "triangle",
        glideTo: pitch(bass),
      });
      boom(voice, at * beat, at === 7 ? 1 : 0.55);
    }
    // 小太鼓: 裏拍と、最後の和音に向けた連打
    for (const at of [2, 4.5, 5, 6, 6.25, 6.5, 6.625, 6.75, 6.875])
      voice.noise({ at: at * beat, duration: 0.13, gain: 0.26, filter: [2600, 1500], q: 0.7 });
    cymbal(voice, 7 * beat, 2.2, 0.34);
    // 電飾がきらきら駆け上がる分散和音
    const sparkle = [84, 88, 91, 96, 100, 96, 91, 88];
    for (let i = 0; i < 30; i++) {
      const at = (1 + i * 0.25) * beat;
      const root = i < 8 ? 0 : i < 12 ? -5 : i < 16 ? 5 : i < 24 ? -5 : 0;
      voice.tone(pitch(sparkle[i % sparkle.length] + root), {
        at,
        duration: 0.14,
        gain: 0.075,
        type: "square",
        filter: [8000, 3000],
      });
    }
    // 払い出しのコイン。だんだんまばらになる
    for (let i = 0; i < 30; i++) {
      const at = 7 * beat + 1.9 * (i / 30) ** 1.35 + Math.random() * 0.05;
      const buffers = i % 3 ? strikes.nail : strikes.rim;
      voice.sample(buffers[i % buffers.length], at, 0.1 + Math.random() * 0.14, 0.75 + Math.random() * 0.4);
    }
  },
};
