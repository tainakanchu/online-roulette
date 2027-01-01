import type { ClothDetail } from "./newsMotionBudget";
import type { NewsPose } from "./newsActions";
import type { NewsWind } from "./newsWind";

// 机の前の小さな呼吸に対しては30 Hzで十分。スキニング後の補正を単独で
// 省略すると、型紙に戻したコマだけ袖が伸びるので、布を着せる処理を一緒に進める。
const period = 1 / 30;
export class ClothClock {
  requested: ClothDetail = "full";
  detail: ClothDetail = "full";
  private elapsed = 0;
  private next = 0;
  private last?: NewsPose;
  private speed = 0;
  private carrying = false;

  constructor(private readonly stagger: boolean) {}

  reset() {
    this.elapsed = 0;
    this.last = undefined;
    this.detail = "full";
  }

  sample(dt: number, pose: NewsPose, wind: NewsWind, holding: boolean) {
    const previous = this.last;
    const quiet =
      previous &&
      dt > 0 &&
      !pose.dance &&
      !previous.dance &&
      !pose.tpose &&
      pose.stand < 0 &&
      previous.stand < 0 &&
      holding === this.carrying &&
      wind.speed === this.speed &&
      wind.speed < 2 &&
      Math.abs(pose.lean - previous.lean) < 0.005 &&
      Math.abs(pose.turn - previous.turn) < 0.005 &&
      Math.abs(pose.shift - previous.shift) < 0.0005 &&
      Math.abs(pose.raise - previous.raise) < 0.005 &&
      Math.abs(pose.reach - previous.reach) < 0.005 &&
      Math.abs(pose.cue - previous.cue) < 0.005 &&
      Math.abs(pose.yaw - previous.yaw) < 0.01 &&
      Math.abs(pose.pitch - previous.pitch) < 0.01;
    // 初回・復帰・動作の切り替わりでは前の型紙を使えない。
    const continuous =
      previous &&
      dt > 0 &&
      dt < 0.12 &&
      holding === this.carrying &&
      wind.speed === this.speed &&
      wind.speed < 2 &&
      !!previous.dance === !!pose.dance &&
      !!previous.walkOn === !!pose.walkOn &&
      !pose.tpose &&
      !previous.tpose;
    const follow = continuous && this.requested === "follow" && this.detail === "sample";
    const limited = continuous && this.requested !== "full";
    this.detail = !limited ? "full" : follow ? "follow" : "sample";
    this.elapsed += Math.max(0, dt);
    const remaining = this.next - dt;
    const skip = quiet && (follow || (!limited && remaining > 0.00001));
    if (skip) {
      this.next = limited ? 0 : remaining;
      return undefined;
    }
    const elapsed = this.elapsed;
    this.elapsed = 0;
    // 60 Hz のツーショットで二人の衝突検査が同じフレームに集中しないようにずらす。
    const initial = this.stagger ? period * 0.5 : period;
    this.next = quiet && !limited ? (dt >= period ? period : remaining + period) : initial;
    this.last = pose;
    this.carrying = holding;
    this.speed = wind.speed;
    return elapsed;
  }
}
