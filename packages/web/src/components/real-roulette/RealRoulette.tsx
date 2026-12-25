import { type FC, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cryptoRandom } from "@tainakanchu/roulette-core";
import { canvasToBlob } from "../../utils/imageUtils";
import { ChoiceToggle } from "../ball-game/ChoiceToggle";
import { BallGameSound } from "../ball-game/sound";
import { preloadTelopFont } from "../ball-game/telopFont";
import { BALL_KINDS, GRAVITY_KINDS, useBallKind, useGravityKind } from "../ball-game/tuning";
import type { BallGameProps } from "../ball-game/types";
import { useLaunchCharge } from "../ball-game/useLaunchCharge";
import { useMuted } from "../ball-game/useMuted";
import { useSettledOptions } from "../ball-game/useSettledOptions";
import { ImageActions } from "../ImageActions";
import { createWheelGeometry } from "./geometry";
import { createWheelLayout, MAX_REAL_OPTIONS, type PocketColor, pocketColor, type WheelLayout } from "./layout";
import { planSpin, type SpinCue, type SpinPlan } from "./presentation";
import type { RealRouletteScene, SceneListener } from "./RealRouletteScene";
import { composeResultImage } from "./resultImage";
import { simulateSpin } from "./simulate";

type Phase = "idle" | "spinning" | "finished" | "replaying";

/** 当選の名前を盤の上に大きく出しておく時間（ミリ秒）。CSS の rrReveal と合わせる */
const REVEAL_MS = 2400;
/** 球が決まってから結果を見せるまでの余韻（秒） */
const REVEAL_DELAY = { normal: 1.6, quick: 0.9 } as const;

export const RealRoulette: FC<BallGameProps> = ({
  options: latestOptions,
  quickMode,
  isUnsettled,
  onFinish,
  onBusyChange,
  onNotify,
}) => {
  const { t } = useTranslation();
  const options = useSettledOptions(latestOptions, isUnsettled);
  const [muted, setMuted] = useMuted();
  const [ball, setBall] = useBallKind();
  const [gravity, setGravity] = useGravityKind();
  const [phase, setPhase] = useState<Phase>("idle");
  const [winner, setWinner] = useState<{ name: string; color: PocketColor } | null>(null);
  const [isRevealing, setIsRevealing] = useState(false);
  const [isSlow, setIsSlow] = useState(false);
  const [sceneError, setSceneError] = useState(false);
  // シーンを作るたびに増える番号（0 = まだない）。作り直されたときに盤を渡し直すため
  const [sceneVersion, setSceneVersion] = useState(0);
  // 描画コンテキストが戻らなかったときに増やすと、シーンを作り直す
  const [sceneAttempt, setSceneAttempt] = useState(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<RealRouletteScene | null>(null);
  const soundRef = useRef<BallGameSound | null>(null);
  const plateRef = useRef<HTMLDivElement>(null);
  const plateNameRef = useRef<HTMLSpanElement>(null);
  const gaugeRef = useRef<HTMLSpanElement>(null);
  const planRef = useRef<SpinPlan | null>(null);
  /** 今の回に使っている盤（発射した時点の写し） */
  const boardRef = useRef<WheelLayout | null>(null);
  const launchFrameRef = useRef(0);
  const settledSlotRef = useRef(0);

  // 配列の中身が同じなら盤を作り直さない
  const optionsKey = JSON.stringify(options);
  const layout = useMemo(() => {
    const names = JSON.parse(optionsKey) as string[];
    return names.length > 0 ? createWheelLayout(names) : null;
  }, [optionsKey]);

  const showPocket = useCallback((slot: number) => {
    const board = boardRef.current;
    const plate = plateRef.current;
    if (!plate || !plateNameRef.current || !board) return;
    // 毎秒何度も変わるので、React を通さずに直接書き換える
    plate.dataset.color = slot < 0 ? "none" : pocketColor(slot, board.pockets);
    plateNameRef.current.textContent = slot < 0 ? "" : board.options[board.pocketOptions[slot]];
  }, []);

  useEffect(() => preloadTelopFont(t("realRoulette.win") + optionsKey), [optionsKey, t]);

  // 途中の出来事は、文字を出さずに音とカメラで見せる
  const handleCue = useCallback((cue: SpinCue, isReplay: boolean) => {
    const sound = soundRef.current;
    if (cue.kind === "capture" || cue.kind === "spill" || (!isReplay && (cue.kind === "reach" || cue.kind === "hot")))
      sound?.cue(cue.kind);
  }, []);

  const handleSettled = useCallback(
    (isReplay: boolean) => {
      setPhase("finished");
      const board = boardRef.current;
      const slot = settledSlotRef.current;
      if (isReplay || !board) return;
      soundRef.current?.cue("jackpot");
      const name = board.options[board.pocketOptions[slot]];
      setWinner({ name, color: pocketColor(slot, board.pockets) });
      setIsRevealing(true);
      onBusyChange(false);
      onFinish(name);
    },
    [onBusyChange, onFinish]
  );

  // シーンには一度だけ渡し、中身は常に最新のものを呼ぶ
  const listenerRef = useRef<SceneListener | null>(null);
  useEffect(() => {
    listenerRef.current = {
      onPocket: showPocket,
      onCue: handleCue,
      onSlowMotion: active => setIsSlow(active),
      onSettled: handleSettled,
      onContextGone: () => {
        onNotify(t("ballGame.rebuilt"));
        setSceneAttempt(attempt => attempt + 1);
      },
    };
  });

  // ----- 3D シーン（遅延ロード） -----
  useEffect(() => {
    let disposed = false;
    let scene: RealRouletteScene | null = null;
    const container = stageRef.current;
    if (!container) return;
    import("./RealRouletteScene")
      .then(async ({ RealRouletteScene }) => {
        if (disposed) return;
        const created = await RealRouletteScene.create(container, {
          onPocket: slot => listenerRef.current?.onPocket(slot),
          onCue: (cue, isReplay) => listenerRef.current?.onCue(cue, isReplay),
          onSlowMotion: active => listenerRef.current?.onSlowMotion(active),
          onSettled: isReplay => listenerRef.current?.onSettled(isReplay),
          onContextGone: () => listenerRef.current?.onContextGone(),
        });
        if (disposed) {
          created.dispose();
          return;
        }
        scene = created;
        sceneRef.current = created;
        created.setSound(soundRef.current);
        setSceneVersion(version => version + 1);
      })
      .catch(error => {
        if (disposed) return;
        console.error("Failed to initialize the roulette scene", error);
        setSceneError(true);
      });
    return () => {
      disposed = true;
      cancelAnimationFrame(launchFrameRef.current);
      scene?.dispose();
      sceneRef.current = null;
      setPhase("idle");
      onBusyChange(false);
    };
  }, [onBusyChange, sceneAttempt]);

  const mutedRef = useRef(muted);
  useEffect(() => {
    mutedRef.current = muted;
    soundRef.current?.setMuted(muted);
  }, [muted]);
  useEffect(() => {
    const sound = new BallGameSound(mutedRef.current);
    soundRef.current = sound;
    sceneRef.current?.setSound(sound);
    return () => {
      soundRef.current = null;
      sceneRef.current?.setSound(null);
      sound.dispose();
    };
  }, []);

  // ----- 選択肢が変わったら盤を作り直す（回転中は App が編集を止めているが、変わったら必ず中断する） -----
  useEffect(() => {
    cancelAnimationFrame(launchFrameRef.current);
    boardRef.current = layout;
    planRef.current = null;
    soundRef.current?.stopCues();
    sceneRef.current?.setLayout(layout);
    setPhase("idle");
    setWinner(null);
    setIsRevealing(false);
    setIsSlow(false);
    onBusyChange(false);
  }, [layout, onBusyChange, sceneVersion]);

  useEffect(() => sceneRef.current?.setBall(ball), [ball, sceneVersion]);

  useEffect(() => {
    if (!isRevealing) return;
    const id = window.setTimeout(() => setIsRevealing(false), REVEAL_MS);
    return () => window.clearTimeout(id);
  }, [isRevealing]);

  const isReady = sceneVersion > 0 && !sceneError;
  const isRolling = phase === "spinning" || phase === "replaying";
  const canLaunch = isReady && layout !== null && !isRolling && !isUnsettled;

  const launch = (power: number) => {
    const scene = sceneRef.current;
    if (!scene || !layout || !canLaunch) return;
    boardRef.current = layout;
    setPhase("spinning");
    setWinner(null);
    setIsRevealing(false);
    onBusyChange(true);
    soundRef.current?.cue("launch");
    // 計算（数十ミリ秒）でボタンの反応を遅らせないよう、押した直後の描画を済ませてから始める
    launchFrameRef.current = requestAnimationFrame(() => {
      try {
        const spin = simulateSpin({
          geometry: createWheelGeometry(layout.pockets),
          power,
          quickMode,
          rng: cryptoRandom,
          ball,
          gravity,
        });
        const plan = planSpin(spin);
        planRef.current = plan;
        settledSlotRef.current = spin.slot;
        scene.start(spin, plan, quickMode ? REVEAL_DELAY.quick : REVEAL_DELAY.normal);
      } catch (error) {
        console.error("Failed to simulate the spin", error);
        onNotify(t("ballGame.simulationError"));
        setPhase("idle");
        onBusyChange(false);
      }
    });
  };

  const replay = () => {
    const plan = planRef.current;
    if (!plan || phase !== "finished") return;
    soundRef.current?.unlock();
    soundRef.current?.cue("replay");
    setIsRevealing(false);
    setPhase("replaying");
    sceneRef.current?.replay(plan);
  };

  const { isCharging, handlers } = useLaunchCharge({
    disabled: !canLaunch,
    onGesture: () => soundRef.current?.unlock(),
    onCharge: power => {
      sceneRef.current?.setCharge(power);
      soundRef.current?.setTension(power * 0.35);
      if (gaugeRef.current) gaugeRef.current.style.transform = `scaleX(${power})`;
    },
    onLaunch: launch,
  });
  // ためはじめたら前の結果は片付ける（球も球受けに戻る）
  useEffect(() => {
    if (!isCharging) return;
    planRef.current = null;
    setPhase("idle");
    setWinner(null);
    setIsRevealing(false);
  }, [isCharging]);

  const getBlob = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene || !winner) throw new Error("Nothing to capture");
    return canvasToBlob(
      composeResultImage(scene.capture(), {
        name: winner.name,
        label: t("realRoulette.winner"),
        title: t("realRoulette.title"),
      })
    );
  }, [winner, t]);

  const buttonLabel = isCharging
    ? t("realRoulette.release")
    : isRolling
      ? t("realRoulette.rolling")
      : t("realRoulette.launch");
  return (
    <div className="real-roulette">
      {layout !== null && layout.excluded > 0 && (
        <p className="real-roulette-notice">
          {t("ballGame.overflow", { max: MAX_REAL_OPTIONS, count: layout.excluded })}
        </p>
      )}
      <div
        className={`real-roulette-stage${isSlow ? " is-slow" : ""}${winner && phase === "finished" ? " is-won" : ""}`}
      >
        <div className="real-roulette-screen">
          <div ref={stageRef} className="real-roulette-view" aria-hidden="true" />
          <div className="real-roulette-vignette" aria-hidden="true" />
          {!isReady && (
            <p className="real-roulette-message">{t(sceneError ? "ballGame.webglError" : "ballGame.loading")}</p>
          )}
          {isReady && layout === null && <p className="real-roulette-message">{t("ballGame.needOptions")}</p>}
          {/* 読み上げは下の当選の札がする */}
          {isRevealing && winner && phase === "finished" && (
            <div className="real-roulette-reveal" aria-hidden="true">
              <div className="real-roulette-rays" />
              <span className="real-roulette-reveal-title">{t("realRoulette.win")}</span>
              <span className={`real-roulette-reveal-name${winner.name.length > 8 ? " is-long" : ""}`}>
                {winner.name}
              </span>
            </div>
          )}
        </div>

        <button
          type="button"
          className="real-roulette-mute"
          onClick={() => setMuted(!muted)}
          aria-label={t(muted ? "ballGame.unmute" : "ballGame.mute")}
          title={t(muted ? "ballGame.unmute" : "ballGame.mute")}
        >
          {muted ? "🔇" : "🔊"}
        </button>
        <ImageActions
          getBlob={getBlob}
          isVisible={phase === "finished" && winner !== null}
          onSuccess={onNotify}
          filenamePrefix="real-roulette-result"
        />

        {phase === "replaying" && <span className="real-roulette-replay-mark">REPLAY</span>}

        {/* 球を隠さないよう、文字の札は画面の下の帯に置く */}
        <div className="real-roulette-bar">
          {!isRolling && !(winner && phase === "finished") && (
            <p className="real-roulette-hint">{t("ballGame.holdToLaunch")}</p>
          )}
          {/* 球の下のポケット。毎秒何度も変わるので読み上げの対象にしない */}
          <div ref={plateRef} className="real-roulette-plate" data-color="none" hidden={!isRolling} aria-hidden="true">
            <span className="real-roulette-plate-label">{t("realRoulette.under")}</span>
            <span ref={plateNameRef} className="real-roulette-plate-name" />
          </div>
          <div className="real-roulette-result" role="status">
            {winner && phase === "finished" && (
              <div className={`real-roulette-winner${isRevealing ? " is-docking" : ""}`} data-color={winner.color}>
                <span className="real-roulette-winner-label">{t("realRoulette.winner")}</span>
                <span className={`real-roulette-winner-name${winner.name.length > 12 ? " is-long" : ""}`}>
                  {winner.name}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="real-roulette-controls">
        <button
          type="button"
          className={`real-roulette-launch${isCharging ? " is-charging" : ""}`}
          disabled={!canLaunch}
          {...handlers}
        >
          <span ref={gaugeRef} className="real-roulette-gauge" aria-hidden="true" />
          <span className="real-roulette-launch-label">{buttonLabel}</span>
        </button>
        {phase === "finished" && (
          <button type="button" className="real-roulette-replay" onClick={replay}>
            {t("ballGame.replay")}
          </button>
        )}
      </div>
      <div className="choice-toggles">
        <ChoiceToggle
          label={t("ballGame.ball.label")}
          choices={BALL_KINDS}
          value={ball}
          textOf={choice => t(`ballGame.ball.${choice}`)}
          onChange={setBall}
          disabled={isRolling || isCharging}
        />
        <ChoiceToggle
          label={t("ballGame.gravity.label")}
          choices={GRAVITY_KINDS}
          value={gravity}
          textOf={choice => t(`ballGame.gravity.${choice}`)}
          onChange={setGravity}
          disabled={isRolling || isCharging}
        />
      </div>
    </div>
  );
};
