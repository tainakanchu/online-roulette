import { type BallPose, SAMPLE_STRIDE, type SimEvent, type Trajectory } from "./types";

/** 記録に必要な球の状態。BallWorld がそのまま満たす */
export interface RecordableBall {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface TrajectoryRecorderOptions {
  sampleDt: number;
  /** 容量の初期値に使う見込みの長さ（秒）。超えたら自動で広げる */
  expectedDuration?: number;
  /** 風車の角度など、球と盤以外に同じ間隔で記録する値の本数 */
  channels?: number;
}

/** sampleDt ごとに push して使う。最初の push が時刻 0 */
export class TrajectoryRecorder {
  readonly sampleDt: number;
  sampleCount = 0;
  private samples: Float32Array;
  private readonly channels: Float32Array[];

  constructor({ sampleDt, expectedDuration = 16, channels = 0 }: TrajectoryRecorderOptions) {
    this.sampleDt = sampleDt;
    const capacity = Math.max(2, Math.ceil(expectedDuration / sampleDt) + 2);
    this.samples = new Float32Array(capacity * SAMPLE_STRIDE);
    this.channels = Array.from({ length: channels }, () => new Float32Array(capacity));
  }

  push(ball: RecordableBall, rotorAngle: number): void {
    const o = this.sampleCount * SAMPLE_STRIDE;
    if (o === this.samples.length) {
      this.grow();
    }
    const s = this.samples;
    s[o] = ball.x;
    s[o + 1] = ball.y;
    s[o + 2] = ball.z;
    s[o + 3] = ball.qx;
    s[o + 4] = ball.qy;
    s[o + 5] = ball.qz;
    s[o + 6] = ball.qw;
    s[o + 7] = rotorAngle;
    this.sampleCount += 1;
  }

  /** 直前に push したサンプルと同じ時刻の値を書く */
  setChannel(channel: number, value: number): void {
    this.channels[channel][this.sampleCount - 1] = value;
  }

  finish(events: SimEvent[]): Trajectory {
    return {
      sampleDt: this.sampleDt,
      samples: this.samples.slice(0, this.sampleCount * SAMPLE_STRIDE),
      sampleCount: this.sampleCount,
      duration: Math.max(0, this.sampleCount - 1) * this.sampleDt,
      events: [...events].sort((a, b) => a.time - b.time),
    };
  }

  channel(index: number): Float32Array {
    return this.channels[index].slice(0, this.sampleCount);
  }

  private grow(): void {
    const next = new Float32Array(this.samples.length * 2);
    next.set(this.samples);
    this.samples = next;
    this.channels.forEach((channel, i) => {
      const wider = new Float32Array(channel.length * 2);
      wider.set(channel);
      this.channels[i] = wider;
    });
  }
}

export const createPose = (): BallPose => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, rotorAngle: 0 });

/** a から b へ近い側を回って補間する。mod 2π で記録した角度でも逆回転しない */
const lerpAngle = (a: number, b: number, f: number): number => {
  let d = b - a;
  if (d > Math.PI || d < -Math.PI) {
    d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;
  }
  return a + d * f;
};

/** 時刻 t の姿勢を out に書く（両端で止まる）。毎フレーム呼ぶので割り当てをしない */
export const poseAt = (trajectory: Trajectory, t: number, out: BallPose): BallPose => {
  const { samples: s, sampleCount, sampleDt } = trajectory;
  if (sampleCount === 0) {
    return out;
  }
  const last = sampleCount - 1;
  const position = Math.min(last, Math.max(0, t / sampleDt || 0));
  const i = Math.min(Math.floor(position), Math.max(0, last - 1));
  const f = position - i;
  const a = i * SAMPLE_STRIDE;
  const b = Math.min(i + 1, last) * SAMPLE_STRIDE;
  out.x = s[a] + (s[b] - s[a]) * f;
  out.y = s[a + 1] + (s[b + 1] - s[a + 1]) * f;
  out.z = s[a + 2] + (s[b + 2] - s[a + 2]) * f;
  const dot = s[a + 3] * s[b + 3] + s[a + 4] * s[b + 4] + s[a + 5] * s[b + 5] + s[a + 6] * s[b + 6];
  const fb = dot < 0 ? -f : f;
  const fa = 1 - f;
  const qx = s[a + 3] * fa + s[b + 3] * fb;
  const qy = s[a + 4] * fa + s[b + 4] * fb;
  const qz = s[a + 5] * fa + s[b + 5] * fb;
  const qw = s[a + 6] * fa + s[b + 6] * fb;
  const inv = 1 / (Math.hypot(qx, qy, qz, qw) || 1);
  out.qx = qx * inv;
  out.qy = qy * inv;
  out.qz = qz * inv;
  out.qw = qw * inv;
  out.rotorAngle = lerpAngle(s[a + 7], s[b + 7], f);
  return out;
};

/** TrajectoryRecorder.channel() で取り出した角度などを補間する */
export const channelAt = (channel: Float32Array, sampleDt: number, t: number): number => {
  if (channel.length === 0) {
    return 0;
  }
  const last = channel.length - 1;
  const position = Math.min(last, Math.max(0, t / sampleDt || 0));
  const i = Math.floor(position);
  return lerpAngle(channel[i], channel[Math.min(i + 1, last)], position - i);
};
