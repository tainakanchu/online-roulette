import { useEffect, useRef } from "react";
import type { FieldDirection } from "./broadcastLayout";
import { drawBroadcast, type BroadcastFrame } from "./broadcastGraphics";

export function RaceBroadcastHud({ frame, direction }: { frame: BroadcastFrame; direction: FieldDirection }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(frame);
  const redraw = useRef<() => void>(() => {});
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    let next = 0;
    const paint = () => {
      cancelAnimationFrame(next);
      const now = performance.now();
      const w = canvas.clientWidth,
        h = canvas.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const bw = Math.round(w * ratio),
        bh = Math.round(h * ratio);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
      ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const animating = drawBroadcast(ctx, w, h, latest.current, now);
      if (animating) next = requestAnimationFrame(paint);
    };
    redraw.current = paint;
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(next);
    };
  }, []);
  useEffect(() => {
    latest.current = frame;
    redraw.current();
  }, [frame, direction]);
  return (
    <canvas
      className="race-broadcast-hud"
      ref={ref}
      role="img"
      aria-label={[
        frame.title,
        frame.course,
        frame.clock,
        frame.status,
        `${frame.speed.toFixed(1)} km/h`,
        ...frame.runners.map(r => `${r.number} ${r.name} (${r.odds.toFixed(1)})`),
      ].join(" · ")}
    />
  );
}
