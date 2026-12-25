/** 球の物理シミュレーションで決めるゲーム（ガチルーレット・パチンコ）に App が渡す props */
export interface BallGameProps {
  /** ゲーム側は発射した時点の内容を写し取って使う */
  options: string[];
  quickMode: boolean;
  /** シャッフル中など、選択肢がまだ動いている間は true。発射を止め、台も落ち着いてから一度だけ組み直す */
  isUnsettled: boolean;
  /** 再生が確定の場面に達して当選を見せるときに、1 回だけ呼ぶ */
  onFinish: (winner: string) => void;
  /** 発射から当選を見せるまで true。App がタブと選択肢の編集を止めるので、アンマウント時にも必ず false にする */
  onBusyChange: (busy: boolean) => void;
  /** スナックバーに出す */
  onNotify: (message: string) => void;
}
