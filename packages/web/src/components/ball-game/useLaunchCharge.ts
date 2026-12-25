import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

/** 最弱から最強までためる時間（ミリ秒）。押し続けると往復する */
const CHARGE_MS = 1100;
/** クリックだけが届いたとき（読み上げソフトなど）の力 */
const CLICK_POWER = 0.5;

const powerAt = (elapsed: number) => {
  const phase = (elapsed / CHARGE_MS) % 2;
  return phase <= 1 ? phase : 2 - phase;
};

interface LaunchChargeOptions {
  disabled: boolean;
  /** 音声を使えるようにするなど、押した・離した瞬間（ユーザー操作の中）に必要な処理 */
  onGesture: () => void;
  /** ためている間、毎フレーム呼ぶ。やめたら 0 */
  onCharge: (power: number) => void;
  onLaunch: (power: number) => void;
}

/** 長押しで力をため、離すと発射するボタン。マウス・タッチ・キーボード・クリックだけの操作に対応する */
export const useLaunchCharge = (options: LaunchChargeOptions) => {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const startedAt = useRef<number | null>(null);
  const frame = useRef(0);
  const [isCharging, setIsCharging] = useState(false);

  const stop = useCallback(() => {
    cancelAnimationFrame(frame.current);
    startedAt.current = null;
    setIsCharging(false);
    latest.current.onCharge(0);
  }, []);

  const press = useCallback(() => {
    if (latest.current.disabled || startedAt.current !== null) return;
    latest.current.onGesture();
    startedAt.current = performance.now();
    setIsCharging(true);
    const tick = () => {
      if (startedAt.current === null) return;
      latest.current.onCharge(Math.max(0.01, powerAt(performance.now() - startedAt.current)));
      frame.current = requestAnimationFrame(tick);
    };
    tick();
  }, []);

  const release = useCallback(() => {
    if (startedAt.current === null) return;
    const power = powerAt(performance.now() - startedAt.current);
    stop();
    latest.current.onGesture();
    if (!latest.current.disabled) latest.current.onLaunch(power);
  }, [stop]);

  const cancel = useCallback(() => {
    if (startedAt.current !== null) stop();
  }, [stop]);

  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  // ためている間に使えなくなったら（選択肢が空になったなど）取り消す
  useEffect(() => {
    if (options.disabled) cancel();
  }, [options.disabled, cancel]);

  const isTrigger = (event: KeyboardEvent) => event.key === " " || event.key === "Enter";
  return {
    isCharging,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        press();
      },
      onPointerUp: release,
      onPointerCancel: cancel,
      onKeyDown: (event: KeyboardEvent) => {
        if (event.key === "Escape") cancel();
        if (!isTrigger(event)) return;
        event.preventDefault();
        if (!event.repeat) press();
      },
      onKeyUp: (event: KeyboardEvent) => {
        if (!isTrigger(event)) return;
        event.preventDefault();
        release();
      },
      onBlur: (_event: FocusEvent) => cancel(),
      // 押す・離すを伴わないクリック。普通のクリックは detail が 1 以上になる
      onClick: (event: MouseEvent) => {
        if (event.detail !== 0 || latest.current.disabled) return;
        latest.current.onGesture();
        latest.current.onLaunch(CLICK_POWER);
      },
      onContextMenu: (event: MouseEvent) => event.preventDefault(),
    },
  };
};
