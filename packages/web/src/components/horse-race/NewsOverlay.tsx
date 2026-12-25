import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { drawNews, newsMotionKey, type RecorderNews } from "./recorderNews";

export const NewsOverlay = ({ news, onSkip }: { news: RecorderNews; onSkip: () => void }) => {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let frame = 0;
    let lastFrame = -Infinity;
    let drawn = "";
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (now - lastFrame < 30) return;
      lastFrame = now;
      const ratio = Math.min(2, window.devicePixelRatio);
      const width = Math.round(canvas.clientWidth * ratio);
      const height = Math.round(canvas.clientHeight * ratio);
      if (!width || !height) return;
      // 静止している間まで、画面いっぱいのキャンバスを描き直して送らない
      const picture = `${width}x${height} ${newsMotionKey(news, now)}`;
      if (picture === drawn) return;
      drawn = picture;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      drawNews(ctx, news, width, height, now);
    };
    draw(performance.now());
    return () => cancelAnimationFrame(frame);
  }, [news]);

  return (
    <div className="news-overlay">
      <canvas ref={canvasRef} aria-hidden="true" />
      <span className="news-accessible-caption" aria-live="polite">
        {news.telop} {news.caption}
      </span>
      <button type="button" className="news-skip" onClick={onSkip}>
        {t("race.news.skip")} ▶▶
      </button>
    </div>
  );
};
