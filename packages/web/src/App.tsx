import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RouletteCanvas, RouletteCanvasRef } from "./components/RouletteCanvas";
import { RouletteResult } from "./components/RouletteResult";
import { OptionEditor } from "./components/OptionEditor";
import { ImageActions } from "./components/ImageActions";
import { BattleMode } from "./components/BattleMode";
import { LazyHorseRaceMode } from "./components/horse-race/LazyHorseRaceMode";
import { PachinkoMode } from "./components/pachinko/PachinkoMode";
import { RealRoulette } from "./components/real-roulette/RealRoulette";
import { WheelStyleToggle } from "./components/WheelStyleToggle";
import { useRouletteOptions } from "./hooks/useRouletteOptions";
import { useRouletteAnimation } from "./hooks/useRouletteAnimation";
import { useSnackbar } from "./hooks/useSnackbar";
import { useConfetti } from "./hooks/useConfetti";
import { Snackbar } from "./components/Snackbar";
import { Footer } from "./components/Footer";
import { RouletteHistory } from "./components/RouletteHistory";
import { useRouletteHistory } from "./hooks/useRouletteHistory";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { ModeSwitcher, type AppMode } from "./components/ModeSwitcher";
import { GroupControls } from "./components/GroupControls";
import { GroupAnimation } from "./components/GroupAnimation";
import { GroupResultDisplay } from "./components/GroupResultDisplay";
import { useGroupDivision } from "./hooks/useGroupDivision";
import { readLocalStorage, writeLocalStorage } from "./utils/localStorage";
import { QUERY_KEYS, readQueryParam, writeQueryParams } from "./utils/urlQuery";
import { canvasToBlob } from "./utils/imageUtils";
import { preloadHorseRace } from "./utils/preloadHorseRace";
import { readInitialWheelStyle, WHEEL_STYLE_STORAGE_KEY, wheelStyleQuery, type WheelStyle } from "./utils/wheelStyle";

// スタイルのインポート
import "./styles/base.css";
import "./styles/components/ModeSwitcher.css";
import "./styles/components/OptionEditor.css";
import "./styles/components/RouletteCanvas.css";
import "./styles/components/RouletteResult.css";
import "./styles/components/RouletteActions.css";
import "./styles/components/Snackbar.css";
import "./styles/components/RouletteHistory.css";
import "./styles/components/LanguageSwitcher.css";
import "./styles/components/GroupControls.css";
import "./styles/components/GroupResult.css";
import "./styles/components/BattleMode.css";
import "./styles/components/HorseRace.css";
import "./styles/components/WheelStyleToggle.css";
import "./styles/components/RealRoulette.css";
import "./styles/components/Pachinko.css";
// レスポンシブは全コンポーネントCSSの後に読み込む
import "./styles/responsive.css";

const MODE_STORAGE_KEY = "roulette-mode";

const APP_MODES: readonly AppMode[] = ["roulette", "grouping", "battle", "horseRace", "pachinko"];

const parseMode = (value: string | null): AppMode | null => APP_MODES.find(mode => mode === value) ?? null;

// URL クエリを優先し、なければ前回のモードを使う
const readInitialMode = (): AppMode =>
  parseMode(readQueryParam(QUERY_KEYS.mode)) ?? parseMode(readLocalStorage(MODE_STORAGE_KEY)) ?? "roulette";

// 競馬モードで開くときは、描画を待たずに取りに行く
if (readInitialMode() === "horseRace") preloadHorseRace();

function App() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<AppMode>(readInitialMode);
  const [wheelStyle, setWheelStyle] = useState<WheelStyle>(readInitialWheelStyle);
  // 球が動いている間（ガチルーレット・パチンコ）
  const [isBallInPlay, setIsBallInPlay] = useState(false);
  const canvasRef = useRef<RouletteCanvasRef>(null);
  const { canvasRef: confettiRef, fire: fireConfetti } = useConfetti();

  useEffect(() => {
    writeLocalStorage(MODE_STORAGE_KEY, mode);
    writeLocalStorage(WHEEL_STYLE_STORAGE_KEY, wheelStyle);
    writeQueryParams({
      [QUERY_KEYS.mode]: mode,
      [QUERY_KEYS.wheel]: wheelStyleQuery(mode === "roulette", wheelStyle),
    });
  }, [mode, wheelStyle]);

  // 選択肢が変化したときに古い結果（ルーレット当選・グループ）をリセットする
  const resetResultsRef = useRef<() => void>(() => {});

  const {
    optionsText,
    options,
    hasOptions,
    newOption,
    showBulkEdit,
    handleOptionsChange,
    handleNewOptionChange,
    handleNewOptionKeyDown,
    addOption,
    removeOption,
    clearOptions,
    toggleBulkEdit,
    shuffleOptions,
    isShuffling,
    shuffleCount,
    handleShuffleCountChange,
    quickMode,
    handleQuickModeChange,
  } = useRouletteOptions({ onOptionsMutated: () => resetResultsRef.current() });

  const { history, addHistoryEntry, clearHistory } = useRouletteHistory();

  const handleRouletteFinish = useCallback(
    (result: string) => {
      addHistoryEntry(result);
      fireConfetti();
    },
    [addHistoryEntry, fireConfetti]
  );

  const { currentOption, isSpinning, rotation, spin, resetResult, displayOptions } = useRouletteAnimation({
    options,
    onFinish: handleRouletteFinish,
    quickMode,
  });

  const { isVisible, message, showSnackbar, hideSnackbar } = useSnackbar();

  const {
    groupCount,
    setGroupCount,
    groupingMethod,
    setGroupingMethod,
    groups,
    isDividing,
    animationStep,
    animationItems,
    totalAnimationSteps,
    divide,
    reset: resetGroups,
  } = useGroupDivision({ options, quickMode, onComplete: fireConfetti });

  useEffect(() => {
    resetResultsRef.current = () => {
      resetResult();
      resetGroups();
    };
  }, [resetResult, resetGroups]);

  const handleBattleFinish = useCallback(
    (winner: string) => {
      addHistoryEntry(winner);
      fireConfetti();
    },
    [addHistoryEntry, fireConfetti]
  );

  // 台の中央に当選の名前が大きく出るので、紙吹雪は両脇から上げる
  const handleBallGameFinish = useCallback(
    (winner: string) => {
      addHistoryEntry(winner);
      fireConfetti("sides");
    },
    [addHistoryEntry, fireConfetti]
  );

  const handleModeChange = useCallback(
    (newMode: AppMode) => {
      setMode(newMode);
      resetGroups();
    },
    [resetGroups]
  );

  const getRouletteBlob = useCallback(async () => {
    const canvas = canvasRef.current?.getCanvas();
    if (!canvas) throw new Error("Canvas not available");
    return canvasToBlob(canvas);
  }, []);

  const isBusy = isSpinning || isDividing || isBallInPlay;
  const canSpin = hasOptions && !isSpinning;

  const quickModeToggle = (
    <label className="quick-mode-label">
      <input
        type="checkbox"
        checked={quickMode}
        onChange={handleQuickModeChange}
        disabled={isBusy}
        className="quick-mode-checkbox"
      />
      ⚡ {t("app.quickMode")}
    </label>
  );

  return (
    <>
      <div className="bg-blob bg-blob--purple" aria-hidden="true" />
      <div className="bg-blob bg-blob--pink" aria-hidden="true" />

      <LanguageSwitcher />
      {mode === "roulette" && <RouletteHistory history={history} onClear={clearHistory} />}

      <div className="container">
        <canvas ref={confettiRef} className="confetti-canvas" aria-hidden="true" />

        <h1 className="main-title">🎯 {t("app.title")}</h1>
        <p className="tagline">{t("ui.tagline")}</p>

        <ModeSwitcher mode={mode} onChange={handleModeChange} disabled={isBusy} />

        <OptionEditor
          optionsText={optionsText}
          options={options}
          newOption={newOption}
          showBulkEdit={showBulkEdit}
          disabled={isBusy}
          onNewOptionChange={handleNewOptionChange}
          onNewOptionKeyDown={handleNewOptionKeyDown}
          onAddOption={addOption}
          onRemoveOption={removeOption}
          onClearOptions={clearOptions}
          onToggleBulkEdit={toggleBulkEdit}
          onBulkChange={handleOptionsChange}
          shuffleCount={shuffleCount}
          onShuffleCountChange={handleShuffleCountChange}
          onShuffle={shuffleOptions}
          canShuffle={options.length > 1 && !isBusy}
        />

        {mode === "roulette" && <WheelStyleToggle value={wheelStyle} onChange={setWheelStyle} disabled={isBusy} />}

        {mode === "roulette" && wheelStyle === "real" && (
          <div className="roulette-section">
            <RealRoulette
              options={options}
              quickMode={quickMode}
              isUnsettled={isShuffling}
              onFinish={handleBallGameFinish}
              onBusyChange={setIsBallInPlay}
              onNotify={showSnackbar}
            />
            <div className="spin-controls">{quickModeToggle}</div>
          </div>
        )}

        {mode === "roulette" && wheelStyle === "simple" && (
          <div className="roulette-section">
            <div className="wheel-wrap">
              <div className="wheel-glow" aria-hidden="true" />
              <RouletteCanvas
                ref={canvasRef}
                options={displayOptions}
                rotation={rotation}
                onSpin={spin}
                canSpin={canSpin}
              />
              <ImageActions
                getBlob={getRouletteBlob}
                isVisible={!!currentOption && !isSpinning}
                onSuccess={showSnackbar}
                filenamePrefix="roulette-result"
              />
            </div>
            <RouletteResult isSpinning={isSpinning} currentOption={currentOption} />
            <div className="spin-controls">
              <button onClick={spin} disabled={!canSpin} className="spin-button">
                {t("app.spin")} 🎲
              </button>
              {quickModeToggle}
            </div>
          </div>
        )}

        {mode === "grouping" && (
          <div className="grouping-section">
            <GroupControls
              groupCount={groupCount}
              onGroupCountChange={setGroupCount}
              groupingMethod={groupingMethod}
              onGroupingMethodChange={setGroupingMethod}
              maxGroups={Math.max(2, options.length)}
              disabled={isDividing}
            />

            <button
              onClick={divide}
              disabled={options.length < 2 || isDividing || groupCount > options.length}
              className="divide-button"
            >
              ✨ {t("grouping.divide")}
            </button>
            {quickModeToggle}

            {isDividing && (
              <GroupAnimation items={animationItems} step={animationStep} totalSteps={totalAnimationSteps} />
            )}

            {groups && !isDividing && <GroupResultDisplay groups={groups} onNotify={showSnackbar} />}
          </div>
        )}

        {mode === "battle" && <BattleMode options={options} onFinish={handleBattleFinish} onNotify={showSnackbar} />}

        {mode === "horseRace" && (
          <LazyHorseRaceMode options={options} onFinish={handleBattleFinish} onNotify={showSnackbar} />
        )}

        {mode === "pachinko" && (
          <div className="pachinko-section">
            <PachinkoMode
              options={options}
              quickMode={quickMode}
              isUnsettled={isShuffling}
              onFinish={handleBallGameFinish}
              onBusyChange={setIsBallInPlay}
              onNotify={showSnackbar}
            />
            <div className="spin-controls">{quickModeToggle}</div>
          </div>
        )}

        <Footer />
      </div>

      <Snackbar message={message} isVisible={isVisible} onClose={hideSnackbar} />
    </>
  );
}

export default App;
