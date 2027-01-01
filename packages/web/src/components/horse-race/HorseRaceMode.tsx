import { type FC, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { distanceCategory, raceTarget, simulateHorseRace } from "@tainakanchu/roulette-core";
import { useRaceCard, type RaceEntry } from "../../hooks/useRaceCard";
import { buildFilename, downloadImage, generateHorseRaceResultImage } from "../../utils/imageUtils";
import { ImageActions } from "../ImageActions";
import { CoursePicker } from "./CoursePicker";
import { DistancePicker } from "./DistancePicker";
import { RaceCard } from "./RaceCard";
import { Commentator, type CommentaryLine } from "./commentary";
import { formatRaceTime, winningTimeSeconds } from "../../utils/raceResult";
import type { FieldDirection } from "./broadcastLayout";
import { RaceBroadcastHud } from "./RaceBroadcastHud";
import { courseGraphic, numberInk, type BroadcastFrame } from "./broadcastGraphics";
import { indexRaceVideo, isRaceRecordingSupported, RaceRecorder, type RaceVideo } from "./raceRecorder";
import { BLACKOUT_MS, type RecorderNews } from "./recorderNews";
import { NewsOverlay } from "./NewsOverlay";
import { PaddockTelop } from "./PaddockTelop";
import { horseWeight, weightChange } from "../../utils/paddock";
import { isValidLogin } from "../../utils/githubLogin";
import { loadRecordingPreference, saveRecordingPreference } from "../../utils/recordingPreference";
import { loadQualityMode, saveQualityMode, type QualityMode } from "../../utils/raceQuality";
import { buildRaceNews, cueCardAt, type NewsSegment } from "../../utils/raceNews";
import { sculptHorseSkin } from "./scene/horseSkinStore";
import { orderRacePhotos, releaseRacePhotos } from "./scene/racePhotoStore";
import { saddleclothFor } from "./scene/saddlecloth";
import { orderVolumes, releaseVolumes, SCENE_VOLUMES, volumesReady } from "./scene/volumeStore";
import type { NewsWallInfo, PaddockFocus, RaceScene, RaceTick } from "./scene/RaceScene";

const COUNTDOWN_INTERVAL_MS = 720;
/** ニュースが終わって競馬場に戻ってから、確定の表示を映すために録画を続ける時間 */
const RECORD_TAIL_MS = 2500;
/** 確定からレース後のニュースに切り替えるまで（確定の後に電光掲示板を映す時間） */
const NEWS_DELAY_MS = 3600;
/** 録画の長さの見込みで、レースに足す時間（ゴール後の確定とニュース。秒） */
const RECORDING_EXTRA_SECONDS = 60;
/** 騎乗合図（止まーれー）から、騎手が乗ってゲートへ移るまで */
const MOUNT_CALL_MS = 1800;
/** 競馬場とスタジオの切り替えで黒を挟む時間（CSS の news-blackout と合わせる） */
const NEWS_FADE_MS = BLACKOUT_MS;
/** 着差がこれより大きいと「大差」と読む（馬身） */
const BIG_MARGIN_LENGTHS = 10.5;

type Phase = "idle" | "countdown" | "racing" | "finished";

interface RaceOutcome {
  order: number[];
  winner: number;
  /** その日の何レース目か（ターフビジョンの「第 N レース」） */
  raceNumber: number;
  /** 出走時点の出走表（オッズは確定後の再計算に影響されない） */
  field: RaceEntry[];
}

interface HorseRaceModeProps {
  options: string[];
  onFinish?: (winner: string) => void;
  onNotify?: (message: string) => void;
}

export const HorseRaceMode: FC<HorseRaceModeProps> = ({ options, onFinish, onNotify }) => {
  const { t, i18n } = useTranslation();
  const card = useRaceCard(options);
  const { entries, distance, raceName, raceGrade, surface, going } = card;

  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<RaceScene | null>(null);
  const attachResultPanel = useCallback((panel: HTMLDivElement | null) => sceneRef.current?.setResultPanel(panel), []);
  const timersRef = useRef<number[]>([]);
  const recorderRef = useRef<RaceRecorder | null>(null);
  const canRecord = useMemo(() => isRaceRecordingSupported(), []);
  const [wantsRecording, setWantsRecording] = useState(loadRecordingPreference);
  // 保存した選び方はシーンが自分で読むので、ここからは変えたときだけ渡す（開いただけで渡すと ?quality= が打ち消される）
  const [qualityMode, setQualityMode] = useState(loadQualityMode);
  const [video, setVideo] = useState<RaceVideo | null>(null);
  // 保存を押されて、書き直している最中の動画
  const [indexingVideo, setIndexingVideo] = useState<RaceVideo | null>(null);
  // レースからニュースの終わりまで録画している間（動画の保存ボタンの代わりに「録画中」を出す）
  const [isRecording, setIsRecording] = useState(false);
  const [sceneError, setSceneError] = useState(false);
  // シーンを作るたびに増える番号（0 = まだない）。開発中のホットリロードなどでシーンだけが作り直されても、
  // 番号が変わるので出走馬・コース・ターフビジョンの設定を新しいシーンにやり直せる（真偽値だと true のまま変わらず、
  // 馬のいないシーンが残っていた）
  const [sceneVersion, setSceneVersion] = useState(0);
  // 最初の画（パドック）が出たか。それまでは読み込み中の表示を残し、出走もできない
  const [isOnAir, setIsOnAir] = useState(false);
  const [showingBoard, setShowingBoard] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [commentary, setCommentary] = useState<CommentaryLine | null>(null);
  const [liveOrder, setLiveOrder] = useState<number[]>([]);
  const [silks, setSilks] = useState<HTMLCanvasElement[]>([]);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [fieldDirection, setFieldDirection] = useState<FieldDirection>(1);
  const [tracking, setTracking] = useState({ speed: 0, meters: [] as number[], lanes: [] as number[] });
  const [outcome, setOutcome] = useState<RaceOutcome | null>(null);
  const [bet, setBet] = useState<number | null>(null);
  const [showHorseNames, setShowHorseNames] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // 追加演出を含む実際の放送尺を、画面と録画で共有する。
  const [news, setNews] = useState<{
    segment: NewsSegment;
    startedAt: number;
    shoulder: HTMLCanvasElement | null;
    title: string;
  } | null>(null);
  // 競馬場とスタジオの切り替えに挟む黒（in: 黒くなっていく / out: 黒から明けていく）
  const [blackout, setBlackout] = useState<"none" | "in" | "out">("none");
  // パドック中継で映している馬（テロップ）と、騎乗合図の最中か
  const [paddockFocus, setPaddockFocus] = useState<PaddockFocus | null>(null);
  const [mountCall, setMountCall] = useState(false);

  const locked = phase === "countdown" || phase === "racing";
  const canStart = entries.length >= 2 && !locked && isOnAir;

  const clearTimers = useCallback(() => {
    timersRef.current.forEach(id => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const later = useCallback((fn: () => void, ms: number) => {
    timersRef.current.push(window.setTimeout(fn, ms));
  }, []);

  const discardRecording = useCallback(() => {
    sceneRef.current?.setFrameListener(null);
    recorderRef.current?.dispose();
    recorderRef.current = null;
    setIsRecording(false);
    setVideo(null);
  }, []);

  /** 録画を止めて、動画を保存できるようにする（ニュースが終わって競馬場に戻った後に呼ぶ） */
  const finishRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    sceneRef.current?.setFrameListener(null);
    void recorder.stop().then(result => {
      if (recorderRef.current !== recorder) return;
      recorderRef.current = null;
      setIsRecording(false);
      setVideo(result);
    });
  }, []);

  // ----- three.js シーンの生成（遅延ロード） -----
  useEffect(() => {
    let disposed = false;
    let scene: RaceScene | null = null;
    // シーンのコードを読み込んでいる間に、3D テクスチャの中身・写真・馬の体を用意する Worker を起動する。
    // シーンの組み立てが始まると描画スレッドが塞がり、Worker を起動できないため、その前に頼む。
    const sceneCode = import("./scene/RaceScene");
    orderVolumes(SCENE_VOLUMES);
    orderRacePhotos(sceneCode);
    void sculptHorseSkin();
    Promise.all([sceneCode, volumesReady(["noise"])])
      .then(([{ RaceScene }]) => {
        if (disposed || !stageRef.current) return;
        try {
          scene = new RaceScene(stageRef.current);
          sceneRef.current = scene;
          setSceneVersion(version => version + 1);
        } catch (error) {
          console.error("Failed to initialize 3D scene", error);
          // 映すシーンがないので、先に頼んだものはもう要らない（WebGL を使えない端末など）
          releaseVolumes();
          releaseRacePhotos();
          setSceneError(true);
          return;
        }
        // 出走馬を渡すと（下の setField）、シーンは最初の画に要るものをそろえ始める
        return scene.opened.then(() => {
          if (!disposed) setIsOnAir(true);
        });
      })
      .catch(error => {
        if (disposed) return;
        console.error("Failed to load 3D scene", error);
        setSceneError(true);
      });
    return () => {
      disposed = true;
      clearTimers();
      recorderRef.current?.dispose();
      recorderRef.current = null;
      scene?.dispose();
      sceneRef.current = null;
      setIsOnAir(false);
      releaseVolumes();
      releaseRacePhotos();
    };
  }, [clearTimers]);

  // ----- 出走馬・距離が変わったらゲートに並べ直す -----
  const fieldKey = useMemo(
    () => entries.map(e => `${e.name}\u0000${e.color}\u0000${e.login}`).join("\u0001") + `|${distance}`,
    [entries, distance]
  );
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    clearTimers();
    discardRecording();
    scene.setField(
      entries.map(e => ({
        number: e.number,
        name: e.name,
        color: e.color,
        seed: e.seed,
        login: isValidLogin(e.login) ? e.login : undefined,
      })),
      distance
    );
    setShowingBoard(false);
    setPhase("idle");
    setCountdown(null);
    setOutcome(null);
    setCommentary(null);
    setLiveOrder([]);
    setRemaining(null);
    setNews(null);
    setBlackout("none");
    setMountCall(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldKey, sceneVersion]);

  // 選択肢が変わったら予想をリセット
  const namesKey = entries.map(e => e.name).join("\u0000");
  useEffect(() => {
    setBet(null);
  }, [namesKey]);

  const courseLabel = t("race.courseLabel", {
    surface: t(`race.course.surfaces.${surface}`),
    meters: distance,
    category: t(`race.categories.${distanceCategory(distance)}`),
    going: t(`race.course.goings.${surface}.${going}`),
  });

  useEffect(() => {
    sceneRef.current?.setHorseLabelsVisible(showHorseNames);
  }, [showHorseNames, sceneVersion]);

  // ----- パドック（掲示板の馬体重と、中継のテロップ） -----
  // 馬体重はレースごとに変わる（前走からの増減）。戦績の数をレースの回数として使う
  const raceCount = card.history.length;
  const paddockEntries = useMemo(
    () =>
      entries.map(e => ({
        number: e.number,
        name: e.name,
        color: e.color,
        weight: horseWeight(e.seed, raceCount),
        change: weightChange(e.seed, raceCount),
        odds: e.odds,
        popularity: e.popularity,
      })),
    [entries, raceCount]
  );
  useEffect(() => {
    sceneRef.current?.setPaddockEntries(paddockEntries, { odds: odds => odds.toFixed(1) });
  }, [paddockEntries, sceneVersion]);
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setPaddockListener(setPaddockFocus);
    return () => scene.setPaddockListener(null);
  }, [sceneVersion]);

  // ----- 芝・ダートと馬場状態（見た目だけでレース展開には影響しない） -----
  useEffect(() => {
    sceneRef.current?.setCourse(surface, going);
  }, [surface, going, sceneVersion]);

  // ----- 会場の風（旗のなびき・尻尾の流れ・芝と木の揺れ） -----
  useEffect(() => {
    sceneRef.current?.setWind(card.wind);
  }, [card.wind, sceneVersion]);

  // ----- ターフビジョン -----
  // 1 日 12 レースの何レース目か。戦績の数から決め、確定後は走ったレースの番号のまま表示する
  // レース名・格付けだけの変更では出走馬を作り直さず、ゼッケンの印刷だけを差し替える。
  useEffect(() => {
    sceneRef.current?.setSaddlecloth(saddleclothFor(raceGrade, raceName));
  }, [fieldKey, raceGrade, raceName, sceneVersion]);

  const nextRaceNumber = (card.history.length % 12) + 1;
  const raceNumber = outcome?.raceNumber ?? nextRaceNumber;
  // 確定後も出走時の配列を参照し、次走のオッズ更新で同じ確定板を描き直さない。
  const raceField = outcome?.field ?? entries;
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    // 着順・着差・時計はシーンがレースの進み具合から決めるので、ここではレースの情報と表示の言葉だけ渡す
    scene.setVision({
      raceNumber,
      grade: raceGrade,
      title: `${raceName || t("race.vision.title")}${raceGrade ? ` (${raceGrade})` : ""}`,
      surface: t(`race.course.surfaces.${surface}`),
      going: t(`race.course.goings.${surface}.${going}`),
      labels: {
        racePrefix: t("race.vision.racePrefix"),
        raceSuffix: t("race.vision.raceSuffix"),
        time: t("race.vision.time"),
        going: t("race.vision.going"),
        official: t("race.vision.official"),
        photo: t("race.vision.photo"),
        photoFinish: t("race.vision.photoFinish"),
        live: t("race.vision.live"),
        nose: t("race.vision.nose"),
        head: t("race.vision.head"),
        neck: t("race.vision.neck"),
        distance: t("race.vision.distance"),
      },
      entries: raceField.map(e => ({ number: e.number, name: e.name, color: e.color })),
    });
  }, [raceField, raceNumber, raceName, raceGrade, surface, distance, going, t, sceneVersion]);

  // ----- レース後のニュース -----
  const raceTitle = `${raceName || t("race.vision.title")}${raceGrade ? ` (${raceGrade})` : ""}`;
  const beginNews = useCallback(
    (scene: RaceScene, field: RaceEntry[]) => {
      const summary = scene.getRaceSummary();
      const winner = summary ? field[summary.order[0]] : undefined;
      if (!summary || !winner) {
        finishRecording();
        return;
      }
      const margin =
        summary.marginLengths > BIG_MARGIN_LENGTHS
          ? t("race.news.bigMargin")
          : t("race.news.lengths", { margin: summary.margins[0] ?? "" });
      const segments = buildRaceNews({
        raceName: raceTitle,
        courseLabel,
        field: field.map(e => ({ name: e.name, popularity: e.popularity, style: e.style })),
        order: summary.order,
        marginLengths: summary.marginLengths,
        margin,
        photo: summary.photo,
        finalTime: summary.finalTime,
      });
      const photo = scene.getFinishPhoto();
      const info: NewsWallInfo = {
        photo,
        race: raceTitle,
        winner: winner.name,
        course: courseLabel,
        time: `${t("race.vision.time")} ${summary.finalTime}`,
        resultTitle: t("race.news.resultTitle"),
        corner: t("race.news.corner"),
        rows: summary.order
          .map((i, rank) => ({ e: field[i], rank }))
          .filter(({ e }) => Boolean(e))
          .map(({ e, rank }) => ({
            rank: t("race.result.rank", { rank: rank + 1 }),
            number: e.number,
            color: e.color,
            name: e.name,
            margin: rank === 0 ? "" : (summary.margins[rank - 1] ?? ""),
          })),
        caption: line => t(line.key, line.params),
        cueCard: remaining => {
          const card = cueCardAt(remaining);
          return { lines: card.lines.map(line => t(line.key, line.params)), accent: card.accent };
        },
      };
      // レースの実況はここで終わり（ニュースの後に競馬場へ戻ったとき、ゴールの実況が残らないように）
      setCommentary(null);
      // 競馬場を黒に落としてからスタジオへ切り替え、スタジオは黒から明ける
      const fadeFromBlack = () => {
        setBlackout("out");
        later(() => setBlackout("none"), NEWS_FADE_MS);
      };
      setBlackout("in");
      later(() => {
        scene.startNews(segments, info, {
          onSegment: (index, segment) => {
            setNews({ segment, startedAt: performance.now(), shoulder: photo, title: raceTitle });
            if (index === 0) fadeFromBlack();
          },
          // 締めのカットの最後は黒に溶暗しているので、競馬場は黒から明ける。録画は競馬場に戻った所まで
          onEnd: () => {
            setNews(null);
            fadeFromBlack();
            later(finishRecording, RECORD_TAIL_MS);
          },
        });
      }, NEWS_FADE_MS);
    },
    [courseLabel, finishRecording, later, raceTitle, t]
  );

  const skipNews = useCallback(() => {
    sceneRef.current?.stopNews();
    setNews(null);
    setBlackout("out");
    later(() => setBlackout("none"), NEWS_FADE_MS);
    later(finishRecording, RECORD_TAIL_MS);
  }, [finishRecording, later]);

  // ----- レース進行 -----
  const start = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene || !canStart) return;
    clearTimers();

    const race = simulateHorseRace({
      strengths: entries.map(e => e.strength),
      styles: entries.map(e => e.style),
      target: raceTarget(distance),
    });
    const field = entries;
    const names = field.map(e => e.name);
    const order = race.order.map(i => names[i]);
    card.prepareNextRace(order);
    const thisRaceNumber = nextRaceNumber;
    const commentator = new Commentator(names);

    discardRecording();
    // 前のレースのニュースを止め、次のニュースのスタジオを今のうちに読み込んでおく
    scene.stopNews();
    setNews(null);
    setBlackout("none");
    void scene.prepareNews();

    // パドックにいたら、騎乗合図（止まーれー）→ 騎手が乗る → 黒を挟んでゲートへ
    if (scene.isInPaddock()) {
      setPhase("countdown");
      setMountCall(true);
      scene.callToMount();
      later(() => setBlackout("in"), MOUNT_CALL_MS);
      later(() => {
        setMountCall(false);
        // 発走準備が失敗しても暗転が残らないよう、先に解除を予約する。
        setBlackout("out");
        later(() => setBlackout("none"), NEWS_FADE_MS);
        runRace();
      }, MOUNT_CALL_MS + NEWS_FADE_MS);
      return;
    }
    runRace();

    function runRace() {
      if (!scene) return;
      // 録画はレース（実際の走破タイム）に、ゴール後の確定とニュースの分を足した長さを見込む
      if (canRecord && wantsRecording) {
        recorderRef.current = new RaceRecorder(winningTimeSeconds(distance, surface, going) + RECORDING_EXTRA_SECONDS);
        setIsRecording(true);
        // ref から引く。変数に取ると、シーンが次の出走まで持つレースの関数からもたどれてしまい、
        // 保存で書き直した後も元の録画がメモリに残る
        scene.setFrameListener(canvas => recorderRef.current?.captureFrame(canvas));
      }

      setShowingBoard(false);
      scene.resetToGate();
      // 馬はパドックに出てから組むこともあるので、そろった後で受け取る
      setSilks(scene.getRacingSilks());
      const upset = field[race.winner]?.mark === "";
      scene.prepareRace(race, upset);
      scene.showGate();
      setOutcome(null);
      setLiveOrder([]);
      setRemaining(distance);
      setElapsedSeconds(0);
      setTracking({ speed: 0, meters: [], lanes: [] });
      setCommentary({ key: "race.commentary.gate" });
      setPhase("countdown");
      setCountdown(3);

      const tickCountdown = (value: number) => {
        if (value > 0) {
          setCountdown(value);
          later(() => tickCountdown(value - 1), COUNTDOWN_INTERVAL_MS);
          return;
        }
        setCountdown(null);
        setPhase("racing");
        setCommentary(commentator.start());
        scene.startRace(
          race,
          {
            onTick: (tick: RaceTick) => {
              setLiveOrder(tick.order);
              setRemaining(tick.remainingMeters);
              setElapsedSeconds(tick.elapsedSeconds);
              setTracking({ speed: tick.speedKph, meters: tick.runnerMeters, lanes: tick.runnerLanes });
              setCommentary(commentator.current(tick));
            },
            onBoardChange: setShowingBoard,
            onDirectionChange: setFieldDirection,
            onWinnerCross: seconds => {
              setElapsedSeconds(seconds);
              setCommentary(commentator.finish(race.winner));
              setRemaining(0);
            },
            onComplete: () => {
              setPhase("finished");
              setOutcome({ order: race.order, winner: race.winner, raceNumber: thisRaceNumber, field });
              card.recordRace({
                timestamp: Date.now(),
                distance,
                order,
              });
              onFinish?.(names[race.winner] ?? "");
              // 録画はニュースの終わりまで続ける（止めるのは beginNews の後）
              later(() => beginNews(scene, field), NEWS_DELAY_MS);
            },
          },
          upset
        );
      };
      later(() => tickCountdown(2), COUNTDOWN_INTERVAL_MS);
    }
  }, [
    beginNews,
    canRecord,
    canStart,
    card,
    clearTimers,
    discardRecording,
    distance,
    entries,
    going,
    later,
    nextRaceNumber,
    onFinish,
    surface,
    wantsRecording,
  ]);

  const reset = useCallback(() => {
    clearTimers();
    discardRecording();
    setNews(null);
    setBlackout("none");
    setMountCall(false);
    // レース前の状態（パドックで周回）に戻す
    sceneRef.current?.showPaddock();
    setShowingBoard(false);
    setPhase("idle");
    setCountdown(null);
    setOutcome(null);
    setCommentary(null);
    setLiveOrder([]);
    setRemaining(null);
  }, [clearTimers, discardRecording]);

  // ----- 全画面 -----
  const wrapRef = useRef<HTMLDivElement>(null);
  // 中継に重なる操作ボタンは、ポインターが止まったら退避。キーボードのフォーカスは常に見せる。
  const controlsTimer = useRef<number | undefined>(undefined);
  const revealControls = () => {
    if (!broadcast && !showingBoard) return;
    wrapRef.current?.classList.add("controls-visible");
    window.clearTimeout(controlsTimer.current);
    controlsTimer.current = window.setTimeout(() => wrapRef.current?.classList.remove("controls-visible"), 1800);
  };
  useEffect(() => () => window.clearTimeout(controlsTimer.current), []);
  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void wrapRef.current?.requestFullscreen?.();
    }
  }, []);

  const winnerEntry = outcome ? outcome.field[outcome.winner] : undefined;
  const betEntry = bet !== null ? raceField[bet] : undefined;
  const betHit = outcome !== null && bet !== null && bet === outcome.winner;
  const betResult = betEntry
    ? betHit
      ? t("race.bet.hit", { odds: betEntry.odds.toFixed(1), payout: Math.round(betEntry.odds * 100) })
      : t("race.bet.miss", { name: betEntry.name })
    : undefined;

  const getResultBlob = useCallback(async () => {
    const scene = sceneRef.current;
    if (!scene || !outcome) throw new Error("No race result");
    return generateHorseRaceResultImage({
      photo: scene.getFinishPhoto(),
      rows: outcome.order
        .map(i => outcome.field[i])
        .filter(Boolean)
        .map(e => ({
          number: e.number,
          name: e.name,
          color: e.color,
          detail: t("race.result.odds", { odds: e.odds.toFixed(1), pop: e.popularity }),
        })),
      betResult,
      betHit,
      labels: {
        title: `${t("mode.horseRace")} ・ ${courseLabel}`,
        winnerLabel: t("race.result.winner"),
        rank: rank => t("race.result.rank", { rank }),
      },
      language: i18n.language,
    });
  }, [betHit, betResult, courseLabel, i18n.language, outcome, t]);

  const countdownLabel = countdown === null ? "" : String(countdown);

  // 録画に焼き込むニュースのテロップの出方と、黒の濃さは、切り替わった時刻からの経過で決める
  const blackoutSinceRef = useRef(0);
  useEffect(() => {
    blackoutSinceRef.current = performance.now();
  }, [blackout]);
  const newsFrame = useMemo<RecorderNews | null>(() => {
    if (!news) return null;
    const { segment } = news;
    return {
      startedAt: news.startedAt,
      seconds: segment.seconds,
      shot: segment.shot,
      isClosing: segment.id === "closing",
      corner: t("race.news.corner"),
      vtrMark: t("race.news.vtrMark"),
      telop: segment.telop ? t(segment.telop.key, segment.telop.params) : "",
      caption: segment.script ? t(segment.script.key, segment.script.params) : "",
      shoulder: news.shoulder,
      raceTitle: news.title,
      endCard: t("race.news.endCard"),
    };
  }, [news, t]);

  const raceStatus =
    remaining === null ? "" : remaining > 0 ? t("race.remaining", { meters: remaining }) : t("race.goal");
  const raceClock = formatRaceTime(elapsedSeconds);
  const map = useMemo(() => courseGraphic(surface, distance), [surface, distance]);
  const broadcast = useMemo<BroadcastFrame | null>(() => {
    const scene = sceneRef.current;
    if (phase !== "racing" || news || showingBoard || !scene) return null;
    return {
      title: `NAKAYAMA · ${raceNumber}R`,
      turn: scene.fieldTurn,
      distance,
      leaderMeters: () => scene.broadcastLeaderMeters,
      course: `${t(`race.course.surfaces.${surface}`)} ${distance.toLocaleString()}m`,
      clock: raceClock,
      status: raceStatus,
      speed: tracking.speed,
      remaining,
      finished: remaining === 0,
      caption: commentary ? t(commentary.key, commentary.params) : "",
      map,
      runners: liveOrder
        .filter(i => entries[i])
        .map(i => ({
          number: entries[i].number,
          color: entries[i].color,
          name: entries[i].name,
          silk: silks[i],
          odds: entries[i].odds,
          dot: map.at(tracking.meters[i] ?? 0),
          meters: tracking.meters[i] ?? 0,
          lane: tracking.lanes[i] ?? 0,
        })),
    };
  }, [
    phase,
    news,
    showingBoard,
    raceNumber,
    surface,
    distance,
    t,
    raceClock,
    raceStatus,
    remaining,
    tracking,
    commentary,
    map,
    liveOrder,
    entries,
    silks,
  ]);

  // 録画に焼き込む HUD（毎フレームは recorder 側が ref から読む）
  useEffect(() => {
    const recorder = recorderRef.current;
    if (!recorder) return;

    const status =
      countdown !== null ? countdownLabel : phase === "racing" && !showingBoard ? `${raceClock}   ${raceStatus}` : "";
    recorder.overlay = {
      news: newsFrame,
      blackout: { kind: blackout, since: blackoutSinceRef.current },
      commentary: commentary && phase !== "idle" && !showingBoard ? t(commentary.key, commentary.params) : "",
      status,
      broadcast,
      // 画面と同じく、掲示板とニュースの間は確定の表を出さない
      result:
        phase === "finished" && outcome && !news && !showingBoard
          ? {
              title: t("race.result.title"),
              rows: outcome.order
                .slice(0, 3)
                .map((i, rank) => ({ rank, e: outcome.field[i] }))
                .filter(({ e }) => Boolean(e))
                .map(({ rank, e }) => ({
                  rank: t("race.result.rank", { rank: rank + 1 }),
                  number: e.number,
                  color: e.color,
                  name: e.name,
                })),
            }
          : null,
    };
  }, [
    blackout,
    broadcast,
    commentary,
    countdown,
    countdownLabel,
    news,
    showingBoard,
    outcome,
    phase,
    raceClock,
    raceStatus,
    newsFrame,
    t,
  ]);

  // 録画の書き直しは重いので、レースのたびではなく、保存するときに 1 度だけ行う。
  // 待った後のダウンロードはクリックの操作と見なさないブラウザもあるので、書き直した動画を取っておき、
  // もう一度押されたときは待たずにクリックの中でダウンロードを始める
  const isIndexing = video !== null && indexingVideo === video;
  const saveVideo = useCallback(async () => {
    if (!video) return;
    let file = video;
    if (video.indexing === "pending") {
      setIndexingVideo(video);
      file = await indexRaceVideo(video);
      setIndexingVideo(current => (current === video ? null : current));
      setVideo(current => (current === video ? file : current));
    }
    downloadImage(file.blob, buildFilename("horse-race", file.extension));
    onNotify?.(t(file.indexing === "failed" ? "race.video.indexingFailed" : "race.video.downloaded"));
  }, [onNotify, t, video]);

  const toggleRecording = () => {
    setWantsRecording(!wantsRecording);
    saveRecordingPreference(!wantsRecording);
  };
  const changeQuality = (mode: QualityMode) => {
    setQualityMode(mode);
    saveQualityMode(mode);
    sceneRef.current?.setQualityMode(mode);
  };
  const recordingToggle = canRecord && (
    <button
      type="button"
      className="race-record-toggle"
      aria-pressed={wantsRecording}
      aria-describedby="race-record-hint"
      // 全画面では、ボタンの下に添えた説明が見えない
      title={isFullscreen ? t("race.video.recordHint") : undefined}
      onClick={toggleRecording}
      disabled={locked}
    >
      {t("race.video.record")}
    </button>
  );

  return (
    <div className="horse-race">
      <div className="race-controls">
        <DistancePicker value={distance} onChange={card.setDistance} disabled={locked} />
        <CoursePicker
          surface={surface}
          going={going}
          onSurfaceChange={card.setSurface}
          onGoingChange={card.setGoing}
          windPreset={card.windPreset}
          onWindChange={card.setWindPreset}
          disabled={locked}
          qualityMode={qualityMode}
          onQualityChange={changeQuality}
          // ニュースの間は自動調整も段を変えないので、手でも変えない
          qualityDisabled={news !== null}
        />
        <div className="race-actions">
          <button type="button" className="race-start-button" onClick={start} disabled={!canStart}>
            🏇 {t("race.start")}
          </button>
          <button type="button" className="race-reset-button" onClick={reset} disabled={locked || phase === "idle"}>
            {t("race.reset")}
          </button>
          {recordingToggle}
          {canRecord && (
            <p id="race-record-hint" className="race-record-hint">
              {t("race.video.recordHint")}
            </p>
          )}
        </div>
      </div>

      {card.overflow > 0 && (
        <p className="race-notice">{t("race.overflow", { max: entries.length, count: card.overflow })}</p>
      )}

      <div
        ref={wrapRef}
        className={`race-stage-wrap ${isFullscreen ? "is-fullscreen" : ""} ${broadcast || showingBoard ? "on-air" : ""}`}
        onPointerMove={revealControls}
        onPointerDown={revealControls}
      >
        <div ref={stageRef} className="race-stage" />

        {sceneError && <div className="race-stage-error">{t("race.webglError")}</div>}
        {!isOnAir && !sceneError && <div className="race-stage-loading">{t("race.loading")}</div>}

        {entries.length < 2 && isOnAir && <div className="race-stage-message">{t("race.needTwo")}</div>}

        {broadcast && <RaceBroadcastHud frame={broadcast} direction={fieldDirection} />}

        {phase !== "idle" && !news && (
          <button
            type="button"
            className="race-name-toggle"
            aria-pressed={showHorseNames}
            aria-label={t("race.showHorseNames")}
            title={t("race.showHorseNames")}
            onClick={() => setShowHorseNames(value => !value)}
          >
            {t("race.card.name")}
          </button>
        )}

        <button
          type="button"
          className="race-fullscreen-button"
          onClick={toggleFullscreen}
          title={isFullscreen ? t("race.exitFullscreen") : t("race.fullscreen")}
          aria-label={isFullscreen ? t("race.exitFullscreen") : t("race.fullscreen")}
        >
          {isFullscreen ? "🗗" : "⛶"}
        </button>

        {/* 全画面ではステージの外の操作パネルが見えないので、出走とゲートに戻すをステージの上に出す（走っている間は映像の邪魔なので隠す） */}
        {isFullscreen && !news && (
          <div className="race-stage-actions" style={{ visibility: locked ? "hidden" : "visible" }}>
            {recordingToggle}
            {phase !== "idle" && (
              <button type="button" className="race-reset-button" onClick={reset} disabled={locked}>
                {t("race.reset")}
              </button>
            )}
            <button type="button" className="race-start-button" onClick={start} disabled={!canStart}>
              🏇 {t("race.start")}
            </button>
          </div>
        )}

        {countdown !== null && (
          <div className="race-countdown" key={countdown}>
            {countdownLabel}
          </div>
        )}

        {newsFrame && <NewsOverlay news={newsFrame} onSkip={skipNews} />}

        {/* パドック中継のテロップ（馬番・馬名・馬体重）と、騎乗合図 */}
        {phase === "idle" && !news && paddockFocus && (
          <PaddockTelop
            key={`${paddockFocus.number}-${paddockFocus.entering}`}
            entry={paddockEntries.find(e => e.number === paddockFocus.number && e.name === paddockFocus.name)}
            entering={paddockFocus.entering}
          />
        )}
        {mountCall && <div className="paddock-call">{t("race.paddock.call")}</div>}

        {blackout !== "none" && <div className={`news-blackout news-blackout--${blackout}`} aria-hidden="true" />}

        {commentary && phase !== "idle" && !news && (
          <div className={broadcast || showingBoard ? "race-caption-accessible" : "race-commentary"} aria-live="polite">
            <span className="race-commentary-mic">🎙</span>
            <span key={`${commentary.key}-${JSON.stringify(commentary.params)}`} className="race-commentary-text">
              {t(commentary.key, commentary.params)}
            </span>
          </div>
        )}

        {phase === "finished" && outcome && winnerEntry && !news && !showingBoard && (
          <div ref={attachResultPanel} className="race-result-overlay">
            <div className="race-result-title">{t("race.result.title")}</div>
            <ol className="race-result-list">
              {outcome.order.slice(0, 3).map((i, rank) => {
                const e = outcome.field[i];
                if (!e) return null;
                return (
                  <li key={i} className={`race-result-row race-result-row--${rank + 1}`}>
                    <span className="race-result-rank">{t("race.result.rank", { rank: rank + 1 })}</span>
                    <span className="race-card-number" style={{ background: e.color, color: numberInk(e.color) }}>
                      {e.number}
                    </span>
                    <span className="race-result-name">{e.name}</span>
                    <span className="race-result-odds">
                      {t("race.result.odds", { odds: e.odds.toFixed(1), pop: e.popularity })}
                    </span>
                  </li>
                );
              })}
            </ol>
            {betResult && <div className={`race-result-bet ${betHit ? "is-hit" : "is-miss"}`}>{betResult}</div>}
          </div>
        )}
      </div>

      {phase === "finished" && outcome && winnerEntry && (
        <div className="battle-winner race-winner">
          {onNotify && (
            <ImageActions
              getBlob={getResultBlob}
              isVisible
              onSuccess={onNotify}
              filenamePrefix="horse-race-result"
              className="image-actions--card"
            />
          )}
          <div className="battle-winner-label">{t("race.result.winner")}</div>
          <div className="battle-winner-value">{winnerEntry.name}</div>
          {video && (
            <button type="button" className="race-video-button" onClick={saveVideo} disabled={isIndexing}>
              🎬 {isIndexing ? t("race.video.preparing") : t("race.video.save")}
            </button>
          )}
          {!video && isRecording && (
            <button type="button" className="race-video-button" disabled>
              🎬 {t("race.video.recording")}
            </button>
          )}
        </div>
      )}

      <div className="race-bet-summary">
        {betEntry ? t("race.bet.current", { name: betEntry.name, odds: betEntry.odds.toFixed(1) }) : t("race.bet.none")}
      </div>

      <RaceCard
        entries={entries}
        distance={distance}
        surface={surface}
        going={going}
        wind={card.wind}
        raceName={raceName}
        onRaceNameChange={card.setRaceName}
        raceGrade={raceGrade}
        onRaceGradeChange={card.setRaceGrade}
        bet={bet}
        onBet={setBet}
        locked={locked}
        logins={card.logins}
        onLoginChange={card.setLogin}
        githubStatus={card.githubStatus}
        onFetchGitHub={card.fetchActivities}
        raceCount={card.history.length}
        onClearHistory={card.clearHistory}
      />
      <a
        className="race-map-credit"
        href="https://maps.gsi.go.jp/#17/35.7246/139.9614/&base=seamlessphoto&ls=seamlessphoto&disp=1"
        target="_blank"
        rel="noreferrer"
      >
        {t("race.mapCredit")}
      </a>
      <p className="race-map-credit race-license-links">
        {t("race.licenses")}:{" "}
        <a href="licenses/nakayama.md" target="_blank" rel="noreferrer">
          {t("race.licenseCourse")}
        </a>
        {" / "}
        <a href="licenses/racing-textures.md" target="_blank" rel="noreferrer">
          {t("race.licenseTextures")}
        </a>
        {" / "}
        <a href="licenses/GNM.txt" target="_blank" rel="noreferrer">
          Google GNM
        </a>
      </p>
    </div>
  );
};
