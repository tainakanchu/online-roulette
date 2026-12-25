import { type FC, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cryptoRandom, getColorBrightness } from "@tainakanchu/roulette-core";
import { canvasToBlob } from "../../utils/imageUtils";
import { ChoiceToggle } from "../ball-game/ChoiceToggle";
import { BallGameSound } from "../ball-game/sound";
import { preloadTelopFont } from "../ball-game/telopFont";
import { BALL_KINDS, useBallKind } from "../ball-game/tuning";
import type { BallGameProps } from "../ball-game/types";
import { useMuted } from "../ball-game/useMuted";
import { useSettledOptions } from "../ball-game/useSettledOptions";
import { ImageActions } from "../ImageActions";
import { prepareNails } from "./board";
import { optionColor } from "./colors";
import { LaunchButton } from "./LaunchButton";
import { type NailLayout, leanNails } from "./geometry";
import {
  createTable,
  groupLeaves,
  MAX_PACHINKO_OPTIONS,
  type PachinkoTable,
  pocketLeaves,
  pocketSigns,
} from "./layout";
import { buildProgram, type Cue } from "./program";
import type { DishSlot } from "./scene/dishMesh";
import type { PachinkoScene } from "./scene/PachinkoScene";
import type { PocketCard } from "./scene/signs";
import { type DishSegment, simulatePachinko } from "./simulate";

type Phase = "idle" | "playing" | "won" | "replaying";

interface Win {
  name: string;
  color: string;
  streak: number;
}

/** 遊んでいる間に変わらないよう、台を組んだ時点の内容をまとめて持つ */
interface Field {
  names: readonly string[];
  table: PachinkoTable;
}

/** 口ごとの名前の一覧に、いくつまで名前を出すか */
const CARD_NAMES = 4;

const GROUP_COLORS = ["#ff4f6d", "#ffb020", "#3ddc84", "#33b5ff", "#b06bff", "#ff7ac3", "#ffe14d", "#39e0d0"];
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
  const [muted, setMuted] = useMuted();
  const mutedRef = useRef(muted);
  const [ball, setBall] = useBallKind();
  const [isCharging, setIsCharging] = useState(false);
  const [sceneVersion, setSceneVersion] = useState(0);
  // 描画コンテキストが戻らなかったときに増やすと、シーンを作り直す
  const [sceneAttempt, setSceneAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [settled, setSettled] = useState(false);
  const [win, setWin] = useState<Win | null>(null);
  const [survivors, setSurvivors] = useState<{ name: string; color: string; count: number }[]>([]);

  const optionsKey = JSON.stringify(options);
  const field = useMemo<Field | null>(() => {
    const names = (JSON.parse(optionsKey) as string[]).slice(0, MAX_PACHINKO_OPTIONS);
    return names.length > 0 ? { names, table: createTable(names.length) } : null;
  }, [optionsKey]);
  const [cards, setCards] = useState<readonly PocketCard[]>([]);
  const [enteredPocket, setEnteredPocket] = useState<number | null>(null);
  const [ballCount, setBallCount] = useState(0);
  const [nails, setNails] = useState<NailLayout>(() => leanNails(cryptoRandom));
  const excluded = Math.max(0, options.length - MAX_PACHINKO_OPTIONS);

  useEffect(() => {
    preloadTelopFont(t("pachinko.jackpot") + t("pachinko.streak", { count: 1234567890 }) + optionsKey);
  }, [optionsKey, t]);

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
    (names: readonly string[], option: number): DishSlot => ({ label: names[option], color: optionColor(option) }),
    []
  );
  /** どの口に入るかが決まるまで、穴に名前は出さない */
  const hideNames = useCallback((scene: PachinkoScene, { table }: Field) => {
    table.pockets[1].stages.forEach((holes, stage) =>
      scene.setDishSlots(
        stage,
        Array.from({ length: holes }, () => UNKNOWN_SLOT)
      )
    );
  }, []);
  /** members は、2 段のうちの 1 段目で、その穴に入ると残る名前 */
  const showNear = useCallback((text: string | null, color = "transparent", members = "") => {
    if (nearNameRef.current && text !== null) nearNameRef.current.textContent = text;
    if (nearMembersRef.current && text !== null) nearMembersRef.current.textContent = members;
    if (!nearRef.current) return;
    nearRef.current.classList.toggle("is-visible", text !== null);
    if (text !== null) nearRef.current.style.setProperty("--near", color);
  }, []);
  const clearPlay = useCallback(() => {
    setWin(null);
    setSurvivors([]);
    setCards([]);
    setEnteredPocket(null);
    setBallCount(0);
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
    if (field) {
      sceneRef.current?.setDishes(
        field.table.pockets[1].stages.map(holes => Array.from({ length: holes }, () => UNKNOWN_SLOT))
      );
    }
  }, [clearPlay, field, onBusyChange, sceneVersion]);
  // 作り直したシーンには、動かさずにそのまま今の傾きを渡す
  const nailsRef = useRef(nails);
  useEffect(() => {
    nailsRef.current = nails;
    prepareNails(nails, ball);
  }, [nails, ball]);
  useEffect(() => sceneRef.current?.setNails(nailsRef.current), [sceneVersion]);
  useEffect(() => sceneRef.current?.setBall(ball), [ball, sceneVersion]);

  const shuffleNails = () => {
    const scene = sceneRef.current;
    if (!scene || phase === "playing" || phase === "replaying") return;
    soundRef.current?.unlock();
    clearPlay();
    setPhase("idle");
    const next = leanNails(cryptoRandom);
    setNails(next);
    scene.setNails(next, true);
  };

  // ----- 打ち出し -----
  const launch = (power: number) => {
    const scene = sceneRef.current;
    if (!scene || !field || phase === "playing" || phase === "replaying") return;
    const { names, table } = field;
    soundRef.current?.unlock();
    window.clearTimeout(timerRef.current);
    clearPlay();
    hideNames(scene, field);
    // 計算を待つ間も、カメラを盤面から離さない
    scene.showBoard();
    setPhase("playing");
    onBusyChange(true);

    const begin = () => {
      const run = simulatePachinko({ table, nails, power, quick: quickMode, ball, rng: cryptoRandom });
      const { pocket } = run.volley.entry;
      const { stages } = table.pockets[pocket];
      const leaves = pocketLeaves(table, run.assignment, pocket);
      const namesOf = (options: readonly number[]) => options.map(option => slotOf(names, option));
      // 席順が画面に出てくるのは、強さが決まったこの後だけ
      const nextCards = pocketSigns(table, run.assignment).map(({ options: shown, boosted }): PocketCard => {
        const visible = shown.length > CARD_NAMES ? CARD_NAMES - 1 : shown.length;
        const rest = shown.length - visible;
        return {
          names: namesOf(shown.slice(0, visible)),
          total: shown.length,
          note:
            shown.length === 0
              ? tRef.current("pachinko.even")
              : rest > 0
                ? tRef.current("pachinko.more", { count: rest })
                : null,
          badge: boosted && shown.length > 0 ? tRef.current("pachinko.boosted") : null,
        };
      });
      const firstSlots: readonly DishSlot[] =
        stages.length === 1
          ? namesOf(leaves)
          : Array.from({ length: stages[0] }, (_, i) => ({ label: String(i + 1), color: GROUP_COLORS[i] }));

      const handleCue = (cue: Cue) => {
        switch (cue.type) {
          case "signs":
            scene.revealSigns(nextCards, count => tRef.current("pachinko.more", { count }));
            setCards(nextCards);
            break;
          case "fire":
            setBallCount(cue.ball + 1);
            break;
          case "enter":
            scene.showDish(0);
            setEnteredPocket(cue.pocket);
            break;
          case "stage":
            setCards([]);
            setBallCount(0);
            break;
          case "capture": {
            if (cue.final) break;
            const members = groupLeaves(leaves, stages, cue.slot);
            scene.showDish(cue.stage + 1);
            const counts = new Map<number, number>();
            members.forEach(option => counts.set(option, (counts.get(option) ?? 0) + 1));
            setSurvivors([...counts].map(([option, count]) => ({ ...labelOf(option), count })));
            break;
          }
          case "win": {
            const name = names[cue.option];
            const last = lastWinRef.current;
            const streak = last?.name === name ? last.count + 1 : 1;
            lastWinRef.current = { name, count: streak };
            decisiveRef.current = {
              dish: run.dishes[run.dishes.length - 1],
              stage: run.dishes.length - 1,
            };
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
          if (stage < stages.length - 1) {
            const members = [...new Set(groupLeaves(leaves, stages, slot))].map(option => labelOf(option).name);
            const group = tRef.current("pachinko.group", { number: slot + 1 });
            return showNear(group, GROUP_COLORS[slot], members.join(" / "));
          }
          const leaf = (stages.length > 1 ? run.dishes[0].slot * stages[1] : 0) + slot;
          const { name, color } = labelOf(leaves[leaf]);
          showNear(name, color);
        },
        onDone: () => setSettled(true),
      });
      scene.prepareDish(0, firstSlots);
      if (stages.length > 1) scene.prepareDish(1, namesOf(groupLeaves(leaves, stages, run.dishes[0].slot)));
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

  const handleCharge = useCallback((power: number) => {
    setIsCharging(power > 0);
    sceneRef.current?.setCharge(power);
  }, []);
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
          {ballCount > 0 && phase === "playing" && (
            <span className="pachinko-count">{t("pachinko.ball", { count: ballCount })}</span>
          )}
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

        {cards.length > 0 && phase === "playing" && (
          <div className="pachinko-pockets" aria-hidden="true">
            {cards.map(({ names: shown, note, badge }, pocket) => (
              <div
                key={pocket}
                className={`pachinko-pocket${
                  enteredPocket === null ? "" : enteredPocket === pocket ? " is-entered" : " is-out"
                }`}
              >
                {badge && <span className="pachinko-pocket__badge">{badge}</span>}
                {shown.map(({ label, color }) => (
                  <span key={`${label}-${color}`} className="pachinko-pocket__name" style={{ borderColor: color }}>
                    {label}
                  </span>
                ))}
                {note && <span className="pachinko-pocket__note">{note}</span>}
              </div>
            ))}
          </div>
        )}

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
                style={
                  {
                    "--win": win.color,
                    color: getColorBrightness(win.color) > 128 ? "#1a0f2e" : "#fff",
                  } as React.CSSProperties
                }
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
        <button
          type="button"
          className="pachinko-replay"
          onClick={shuffleNails}
          disabled={!ready || phase === "playing" || phase === "replaying"}
        >
          {t("pachinko.shuffleNails")}
        </button>
        {win !== null && (
          <button type="button" className="pachinko-replay" onClick={replay} disabled={phase !== "won" || !settled}>
            ↻ {t("ballGame.replay")}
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
          disabled={isCharging || phase === "playing" || phase === "replaying"}
        />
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
