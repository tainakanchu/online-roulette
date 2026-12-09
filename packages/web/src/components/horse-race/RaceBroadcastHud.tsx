import { useEffect, useRef } from "react";
import { drawBroadcast, type BroadcastFrame } from "./broadcastGraphics";

export function RaceBroadcastHud({ frame }: { frame: BroadcastFrame }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(frame);
  const redraw = useRef<() => void>(() => {});
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const paint = () => {
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const bw = Math.round(w * ratio), bh = Math.round(h * ratio);
      if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
      ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
      ctx.clearRect(0, 0, w, h);
      drawBroadcast(ctx, w, h, latest.current);
    };
    redraw.current = paint;
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { latest.current = frame; redraw.current(); }, [frame]);
  return <canvas className="race-broadcast-hud" ref={ref} role="img"
    aria-label={[frame.title, frame.clock, frame.status, ...frame.runners.map(r => r.name)].join(" · ")} />;
}
