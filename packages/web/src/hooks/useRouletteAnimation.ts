import { useState, useCallback, useRef, useMemo, useEffect } from "react";
import { createDefaultRouletteLogic } from "@tainakanchu/roulette-core";

// 音を鳴らす最小間隔（ミリ秒）
const MIN_TICK_INTERVAL_MS = 30;

interface UseRouletteAnimationProps {
  options: string[];
  onFinish?: (result: string) => void;
  quickMode?: boolean;
}

export const useRouletteAnimation = ({
  options,
  onFinish,
  quickMode = false,
}: UseRouletteAnimationProps) => {
  const [currentOption, setCurrentOption] = useState("");
  const [isSpinning, setIsSpinning] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [displayOptions, setDisplayOptions] = useState<string[]>(options);
  const animationRef = useRef<number | undefined>(undefined);
  const lastTickRef = useRef<number>(0);
  const lastTickTimeRef = useRef<number>(0);
  const tickSound = useMemo(() => new Audio("/sounds/tick.mp3"), []);

  // ルーレットロジックのインスタンスを作成
  const rouletteLogic = useMemo(() => createDefaultRouletteLogic(), []);

  const playTickSound = useCallback(() => {
    const now = Date.now();
    // 前回の音から一定時間以上経過している場合のみ音を鳴らす
    if (now - lastTickTimeRef.current >= MIN_TICK_INTERVAL_MS) {
      tickSound.currentTime = 0;
      tickSound.play().catch(() => {
        // ユーザーインタラクションがない場合などでエラーが発生する可能性があるため、
        // エラーは無視します
      });
      lastTickTimeRef.current = now;
    }
  }, [tickSound]);

  const spin = useCallback(() => {
    if (!options.length || isSpinning) return;

    setIsSpinning(true);
    setDisplayOptions(options);
    const startRotation = rotation;
    const baseRotation = rouletteLogic.calculateRotation();
    // 時短モードの場合はアニメーション時間と回転数を短縮
    const totalRotation = quickMode
      ? baseRotation.totalRotation - 360 * 6
      : baseRotation.totalRotation;
    const duration = quickMode ? baseRotation.duration * 0.4 : baseRotation.duration;
    const startTime = Date.now();
    const activeOptions = options;
    const segmentAngle = 360 / activeOptions.length;

    const animate = () => {
      const elapsed = Date.now() - startTime;
      const progress = elapsed / duration;

      if (progress < 1) {
        const easeOut = 1 - Math.pow(1 - progress, 4);
        const currentRotation = startRotation + totalRotation * easeOut;
        setRotation(currentRotation);

        // 現在の回転角度を基に、境目を通過したかチェック
        const currentSegment = Math.floor(currentRotation / segmentAngle);
        if (currentSegment !== lastTickRef.current) {
          playTickSound();
          lastTickRef.current = currentSegment;
        }

        animationRef.current = requestAnimationFrame(animate);
      } else {
        const finalRotation = startRotation + totalRotation;
        setRotation(finalRotation);

        const selectedIndex = rouletteLogic.calculateSelectedIndex(
          activeOptions,
          finalRotation
        );
        const result = activeOptions[selectedIndex];
        setCurrentOption(result);
        setIsSpinning(false);
        onFinish?.(result);
      }
    };

    animationRef.current = requestAnimationFrame(animate);

    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current);
      }
    };
  }, [options, isSpinning, rotation, rouletteLogic, playTickSound, onFinish, quickMode]);

  // 選択肢が編集されたときなどに当選結果をクリアする
  const resetResult = useCallback(() => {
    setCurrentOption("");
  }, []);

  useEffect(() => {
    if (isSpinning) {
      return;
    }

    if (currentOption !== "") {
      return;
    }

    setDisplayOptions(options);
  }, [options, isSpinning, currentOption]);

  return {
    currentOption,
    isSpinning,
    rotation,
    spin,
    resetResult,
    displayOptions,
  };
};
