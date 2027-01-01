// シークの間隔や再生倍率で画質を変えない。実時間の描画間隔だけを渡す。
export type ClothDetail = "full" | "sample" | "follow";

export class MotionBudget {
  private debt = 0;
  private spare = 0;
  private limited = false;
  private phase = false;

  advance(seconds: number) {
    // タブ復帰・頭出しの一発の遅れを常時高負荷と扱わない。
    const interrupted = !(seconds > 0 && seconds < 0.25);
    if (interrupted) {
      this.limited = false;
      this.spare = 0;
      this.debt = 0;
      return;
    }
    // 60 Hz では一コマおきに 33 ms と 50 ms が交互に来ることがある。
    // 連続超過だけに頼ると負荷が高いままになる。
    const slow = seconds > 0.035;
    this.debt = Math.max(0, Math.min(12, this.debt + (slow ? 3 : -1)));
    this.spare = seconds < 0.027 ? this.spare + 1 : 0;
    const struggling = this.debt >= 12;
    const recovered = this.spare >= 60;
    if (struggling) this.limited = true;
    if (recovered) this.limited = false;
    this.phase = !this.phase;
  }

  detail(index: number): ClothDetail {
    if (!this.limited) return "full";
    // ブラウスの両袖と男性二人の接触計算を交互に解く。
    const blouse = index === 1;
    return this.phase === blouse ? "sample" : "follow";
  }
}
