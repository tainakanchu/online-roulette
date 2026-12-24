import { type FC, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cryptoRandom, getColorBrightness } from "@tainakanchu/roulette-core";
import { canvasToBlob } from "../../utils/imageUtils";
import { BallGameSound } from "../ball-game/sound";
import type { BallGameProps } from "../ball-game/types";
import { useMuted } from "../ball-game/useMuted";
import { useSettledOptions } from "../ball-game/useSettledOptions";
import { ImageActions } from "../ImageActions";
import { optionColor } from "./colors";
import { LaunchButton } from "./LaunchButton";
import { createLayout, groupLeaves, MAX_PACHINKO_OPTIONS, type PachinkoLayout, REPLAY } from "./layout";
import { buildProgram, type Cue } from "./program";
import type { DishSlot } from "./scene/dishMesh";
import type { PachinkoScene } from "./scene/PachinkoScene";
import { type DishSegment, simulatePachinko } from "./simulate";

type Phase = "idle" | "playing" | "won" | "replaying";
type TelopKind = "stage" | "reach" | "hot" | "near-miss" | "again";

interface Telop {
  id: number;
  kind: TelopKind;
  text: string;
}

interface Win {
  name: string;
  color: string;
  streak: number;
}

/** 遊んでいる間に変わらないよう、台を組んだ時点の内容をまとめて持つ */
interface Field {
  names: readonly string[];
  layout: PachinkoLayout;
}

const GROUP_COLORS = ["#ff4f6d", "#ffb020", "#3ddc84", "#33b5ff", "#b06bff", "#ff7ac3", "#ffe14d", "#39e0d0"];
const REPLAY_COLOR = "#f3f1ff";
const UNKNOWN_SLOT: DishSlot = { label: "?", color: "#5b4a86" };

export const PachinkoMode: FC<BallGameProps> = ({
  options: latestOptions,
  quickMode,
  isUnsettled,
  onFinish,
  onBusyChange,
  onNotify,
}) => {
  const { t } = useTranslation();
  const options = useSettledOptions(latestOptions, isUnsettled);
  // 遊んでいる最中に言語を切り替えても台を組み直さず、次の表示から新しい言語にする
  const tRef = useRef(t);
  const notifyRef = useRef(onNotify);
  useEffect(() => {
    tRef.current = t;
    notifyRef.current = onNotify;
  }, [t, onNotify]);
  const containerRef = useRef<HTMLDivElement>(null);
  const nearRef = useRef<HTMLDivElement>(null);
  const nearNameRef = useRef<HTMLSpanElement>(null);
  const nearMembersRef = useRef<HTMLSpanElement>(null);
  const sceneRef = useRef<PachinkoScene | null>(null);
  const soundRef = useRef<BallGameSound | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const lastWinRef = useRef<{ name: string; count: number } | null>(null);
  const decisiveRef = useRef<{ dish: DishSegment; stage: number } | null>(null);
  const telopIdRef = useRef(0);
  const [muted, setMuted] = useMuted();
  const mutedRef = useRef(muted);
  const [sceneVersion, setSceneVersion] = useState(0);
  // 描画コンテキストが戻らなかったときに増やすと、シーンを作り直す
  const [sceneAttempt, setSceneAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [settled, setSettled] = useState(false);
  const [telop, setTelop] = useState<Telop | null>(null);
  const [win, setWin] = useState<Win | null>(null);
  const [survivors, setSurvivors] = useState<{ name: string; color: string; count: number }[]>([]);

  const optionsKey = JSON.stringify(options);
  const field = useMemo<Field | null>(() => {
    const names = (JSON.parse(optionsKey) as string[]).slice(0, MAX_PACHINKO_OPTIONS);
    return names.length > 0 ? { names, layout: createLayout(names.length, cryptoRandom) } : null;
  }, [optionsKey]);
  const excluded = Math.max(0, options.length - MAX_PACHINKO_OPTIONS);

  // ----- 音 -----
  useEffect(() => {
    const sound = new BallGameSound(mutedRef.current);
    soundRef.current = sound;
    sceneRef.current?.setSound(sound);
    return () => {
      sound.dispose();
      soundRef.current = null;
    };
  }, []);
  useEffect(() => {
    mutedRef.current = muted;
    soundRef.current?.setMuted(muted);
  }, [muted]);

  // ----- three.js のシーン（遅延読み込み） -----
  useEffect(() => {
    let disposed = false;
    let scene: PachinkoScene | null = null;
    import("./scene/PachinkoScene")
      .then(async ({ PachinkoScene }) => {
        if (disposed || !containerRef.current || !soundRef.current) return;
        const created = await PachinkoScene.create(containerRef.current, soundRef.current, () => {
          notifyRef.current(tRef.current("ballGame.rebuilt"));
          setSceneAttempt(attempt => attempt + 1);
        });
        // 読み込みを待つ間に外された場合
        if (disposed) {
          created.dispose();
          return;
        }
        scene = created;
        sceneRef.current = created;
        setSceneVersion(version => version + 1);
      })
      .catch(error => {
        if (disposed) return;
        console.error("Failed to initialize the pachinko scene", error);
        setFailed(true);
      });
    return () => {
      disposed = true;
      window.clearTimeout(timerRef.current);
      scene?.dispose();
      sceneRef.current = null;
      onBusyChange(false);
    };
  }, [onBusyChange, sceneAttempt]);

  // ----- 選択肢が変わったら台を組み直す -----
  const slotOf = useCallback(
    (names: readonly string[], option: number): DishSlot =>
      option === REPLAY
        ? { label: tRef.current("pachinko.again"), color: REPLAY_COLOR }
        : { label: names[option], color: optionColor(option) },
    []
  );
  const idleDishes = useCallback(
    ({ names, layout }: Field): DishSlot[][] =>
      layout.stages.length === 1
        ? [layout.leaves.map(option => slotOf(names, option))]
        : [
            Array.from({ length: layout.stages[0] }, (_, i) => ({ label: String(i + 1), color: GROUP_COLORS[i] })),
            Array.from({ length: layout.stages[1] }, () => UNKNOWN_SLOT),
          ],
    [slotOf]
  );
  /** 2 段目の札を伏せる（どの組に入るかが決まるまで、名前は出ない） */
  const hideNames = (scene: PachinkoScene, current: Field) =>
    idleDishes(current).forEach((slots, stage) => {
      if (stage > 0) scene.setDishSlots(stage, slots);
    });
  /** members は、2 段のうちの 1 段目で、その穴に入ると残る名前 */
  const showNear = useCallback((text: string | null, color = "transparent", members = "") => {
    if (nearNameRef.current && text !== null) nearNameRef.current.textContent = text;
    if (nearMembersRef.current && text !== null) nearMembersRef.current.textContent = members;
    if (!nearRef.current) return;
    nearRef.current.classList.toggle("is-visible", text !== null);
    if (text !== null) nearRef.current.style.setProperty("--near", color);
  }, []);
  const clearPlay = useCallback(() => {
    setTelop(null);
    setWin(null);
    setSurvivors([]);
    setSettled(false);
    showNear(null);
  }, [showNear]);

  useEffect(() => {
    window.clearTimeout(timerRef.current);
    lastWinRef.current = null;
    decisiveRef.current = null;
    clearPlay();
    onBusyChange(false);
    setPhase("idle");
    if (field) sceneRef.current?.setDishes(idleDishes(field));
  }, [clearPlay, field, idleDishes, onBusyChange, sceneVersion]);

  const showTelop = (kind: TelopKind, text: string) => setTelop({ id: ++telopIdRef.current, kind, text });

  // ----- 打ち出し -----
  const launch = (power: number) => {
    const scene = sceneRef.current;
    if (!scene || !field || phase === "playing" || phase === "replaying") return;
    const { names, layout } = field;
    soundRef.current?.unlock();
    window.clearTimeout(timerRef.current);
    clearPlay();
    hideNames(scene, field);
    setPhase("playing");
    onBusyChange(true);

    const begin = () => {
      const run = simulatePachinko({ layout, power, quick: quickMode, rng: cryptoRandom });
      const decisive = run.balls[run.balls.length - 1];
      let ball = run.balls[0];

      const handleCue = (cue: Cue) => {
        switch (cue.type) {
          case "launch":
            ball = run.balls[cue.ball];
            setTelop(null);
            setSurvivors([]);
            // もう一球のときは、2 段目の札を伏せ直す
            if (cue.ball > 0) hideNames(scene, field);
            break;
          case "stage":
            showTelop(
              "stage",
              tRef.current(cue.final && layout.stages.length > 1 ? "pachinko.finalStage" : "pachinko.stage")
            );
            break;
          case "nearMiss":
            showTelop("near-miss", tRef.current("pachinko.nearMiss"));
            break;
          case "reach":
            showTelop("reach", tRef.current("pachinko.reach"));
            break;
          case "hot":
            showTelop("hot", tRef.current("pachinko.hot"));
            break;
          case "hotEnd":
            // 他の文字に替わった後なら消さない
            setTelop(current => (current?.kind === "hot" ? null : current));
            break;
          case "capture": {
            setTelop(null);
            if (cue.final) break;
            const members = groupLeaves(layout, cue.slot);
            scene.setDishSlots(
              cue.stage + 1,
              members.map(option => slotOf(names, option))
            );
            const counts = new Map<number, number>();
            members.forEach(option => counts.set(option, (counts.get(option) ?? 0) + 1));
            setSurvivors([...counts].map(([option, count]) => ({ ...labelOf(option), count })));
            break;
          }
          case "again":
            showTelop("again", tRef.current("pachinko.again"));
            break;
          case "win": {
            const name = names[cue.option];
            const last = lastWinRef.current;
            const streak = last?.name === name ? last.count + 1 : 1;
            lastWinRef.current = { name, count: streak };
            decisiveRef.current = {
              dish: decisive.dishes[decisive.dishes.length - 1],
              stage: decisive.dishes.length - 1,
            };
            setTelop(null);
            showNear(null);
            setWin({ name, color: optionColor(cue.option), streak: names.length > 1 ? streak : 1 });
            setPhase("won");
            onBusyChange(false);
            onFinish(name);
            break;
          }
        }
      };
      const labelOf = (option: number) => {
        const { label, color } = slotOf(names, option);
        return { name: label, color };
      };

      scene.play(run, buildProgram(run, quickMode), {
        onCue: handleCue,
        onNear: (slot, stage) => {
          if (slot === null) return showNear(null);
          if (stage < layout.stages.length - 1) {
            const members = [...new Set(groupLeaves(layout, slot))].map(option => labelOf(option).name);
            const group = tRef.current("pachinko.group", { number: slot + 1 });
            return showNear(group, GROUP_COLORS[slot], members.join(" / "));
          }
          const leaf = (layout.stages.length > 1 ? ball.dishes[0].slot * layout.stages[1] : 0) + slot;
          const { name, color } = labelOf(layout.leaves[leaf]);
          showNear(name, color);
        },
        onDone: () => setSettled(true),
      });
    };
    // 初めての発射では音の準備に時間がかかる。同じ処理の中で計算まですると画面が固まって見えるので、一度描かせる
    timerRef.current = window.setTimeout(() => {
      try {
        begin();
      } catch (error) {
        console.error("Failed to play pachinko", error);
        onNotify(tRef.current("ballGame.simulationError"));
        clearPlay();
        setPhase("idle");
        onBusyChange(false);
      }
    }, 40);
  };

  const replay = () => {
    const scene = sceneRef.current;
    const decisive = decisiveRef.current;
    if (!scene || !decisive || phase !== "won" || !settled) return;
    soundRef.current?.unlock();
    soundRef.current?.cue("replay");
    setPhase("replaying");
    onBusyChange(true);
    scene.replay(decisive.dish, decisive.stage, () => {
      setPhase("won");
      onBusyChange(false);
    });
  };

  const getImage = async () => {
    const scene = sceneRef.current;
    if (!scene || !win) throw new Error("nothing to capture");
    return canvasToBlob(scene.captureResult({ title: t("pachinko.jackpot"), name: win.name, color: win.color }));
  };

  const handleCharge = useCallback((power: number) => sceneRef.current?.setCharge(power), []);
  const handlePress = useCallback(() => soundRef.current?.unlock(), []);

  if (failed) {
    return (
      <div className="pachinko">
        <p className="pachinko-message">{t("ballGame.webglError")}</p>
      </div>
    );
  }

  const ready = sceneVersion > 0;
  const showWin = win !== null && phase === "won";
  return (
    <div className="pachinko">
      <div className="pachinko-stage">
        <div ref={containerRef} className="pachinko-canvas" aria-hidden="true" />
        {!ready && <p className="pachinko-loading">{t("ballGame.loading")}</p>}
        {ready && !field && <p className="pachinko-loading">{t("ballGame.needOptions")}</p>}

        <div className="pachinko-hud">
          {phase === "replaying" && <span className="pachinko-replay-mark">REPLAY</span>}
          {survivors.length > 0 && phase === "playing" && (
            <div className="pachinko-survivors">
              <span className="pachinko-survivors__title">{t("pachinko.survivors")}</span>
              {survivors.map(({ name, color, count }) => (
                <span
                  key={`${name}-${color}`}
                  className="pachinko-chip"
                  style={{ background: color, color: getColorBrightness(color) > 128 ? "#1a0f2e" : "#fff" }}
                >
                  <span className="pachinko-chip__name">{name}</span>
                  {count > 1 && <span>×{count}</span>}
                </span>
              ))}
            </div>
          )}
        </div>

        {telop && (
          <div key={telop.id} className={`pachinko-telop pachinko-telop--${telop.kind}`} aria-hidden="true">
            <span data-text={telop.text}>{telop.text}</span>
          </div>
        )}
        {telop?.kind === "hot" && <div className="pachinko-heat" aria-hidden="true" />}

        {/* 目まぐるしく変わるので読み上げの対象にしない */}
        <div ref={nearRef} className="pachinko-near" aria-hidden="true">
          <span className="pachinko-near__label">{t("pachinko.near")}</span>
          <span ref={nearNameRef} className="pachinko-near__name" />
          <span ref={nearMembersRef} className="pachinko-near__members" />
        </div>

        {showWin && <div className="pachinko-rays" aria-hidden="true" />}
        <div className={`pachinko-win${showWin ? " is-visible" : ""}`} role="status">
          {showWin && (
            <>
              <span className="pachinko-win__title">{t("pachinko.jackpot")}</span>
              <span
                className={`pachinko-win__name${win.name.length > 8 ? " is-long" : ""}`}
                style={{ "--win": win.color } as React.CSSProperties}
              >
                {win.name}
              </span>
              {win.streak > 1 && (
                <span className="pachinko-win__streak">{t("pachinko.streak", { count: win.streak })}</span>
              )}
            </>
          )}
        </div>

        <button
          type="button"
          className="action-button pachinko-mute"
          onClick={() => setMuted(!muted)}
          aria-label={t(muted ? "ballGame.unmute" : "ballGame.mute")}
          title={t(muted ? "ballGame.unmute" : "ballGame.mute")}
        >
          {muted ? "🔇" : "🔊"}
        </button>
        <ImageActions
          getBlob={getImage}
          isVisible={showWin && settled}
          onSuccess={onNotify}
          filenamePrefix="pachinko"
          className="pachinko-images"
        />
      </div>

      <div className="pachinko-controls">
        <LaunchButton
          label={t("pachinko.launch")}
          powerLabel={t("pachinko.power")}
          disabled={!ready || !field || isUnsettled || phase === "playing" || phase === "replaying"}
          onPress={handlePress}
          onCharge={handleCharge}
          onLaunch={launch}
        />
        {win !== null && (
          <button type="button" className="pachinko-replay" onClick={replay} disabled={phase !== "won" || !settled}>
            ↻ {t("ballGame.replay")}
          </button>
        )}
      </div>
      <p className="pachinko-hint">{t(field ? "ballGame.holdToLaunch" : "ballGame.needOptions")}</p>
      {excluded > 0 && (
        <p className="pachinko-hint pachinko-hint--warning">
          {t("ballGame.overflow", { max: MAX_PACHINKO_OPTIONS, count: excluded })}
        </p>
      )}
    </div>
  );
};
