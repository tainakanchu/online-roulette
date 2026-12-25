import { useEffect, useRef } from "react";
import type { FieldDirection } from "./broadcastLayout";
import { broadcastBoxes, drawBroadcast, type BroadcastFrame, type BroadcastLayer } from "./broadcastGraphics";

const LAYERS: readonly BroadcastLayer[] = ["clock", "lowerThird", "band"];

export function RaceBroadcastHud({ frame, direction }: { frame: BroadcastFrame; direction: FieldDirection }) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(frame);
  const redraw = useRef<() => void>(() => {});
  useEffect(() => {
    const stage = ref.current;
    if (!stage) return;
    // One small canvas per layer keeps the empty middle of the stage out of every repaint and every blend.
    const [clock, lowerThird, band] = Array.from(stage.querySelectorAll("canvas"), canvas => canvas.getContext("2d"));
    if (!clock || !lowerThird || !band) return;
    const contexts = { clock, lowerThird, band };
    let next = 0,
      w = 0,
      h = 0;
    const paintLayer = (layer: BroadcastLayer) => {
      contexts[layer].clearRect(0, 0, w, h);
      return drawBroadcast(contexts[layer], w, h, latest.current, performance.now(), layer);
    };
    // Only the numbers are repainted for every picture, while they turn or a post passes them.
    const paintBand = () => {
      if (paintLayer("band")) next = requestAnimationFrame(paintBand);
    };
    const paint = () => {
      cancelAnimationFrame(next);
      w = stage.clientWidth;
      h = stage.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const bw = Math.round(w * ratio),
        bh = Math.round(h * ratio);
      const boxes = broadcastBoxes(w, h, bw, bh);
      for (const layer of LAYERS) {
        const { x, y, width, height } = boxes[layer],
          { canvas } = contexts[layer];
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        // clientWidth and clientHeight are rounded. In percent, and measured from the far corner, the shade of
        // the lower third still ends exactly at the right and bottom edges of the stage.
        canvas.style.right = `${(100 * (bw - x - width)) / bw}%`;
        canvas.style.bottom = `${(100 * (bh - y - height)) / bh}%`;
        canvas.style.width = `${(100 * width) / bw}%`;
        canvas.style.height = `${(100 * height) / bh}%`;
        contexts[layer].setTransform(bw / w, 0, 0, bh / h, -x, -y);
      }
      paintLayer("clock");
      paintLayer("lowerThird");
      paintBand();
    };
    redraw.current = paint;
    const observer = new ResizeObserver(paint);
    observer.observe(stage);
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
    <div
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
    >
      {LAYERS.map(layer => (
        <canvas key={layer} />
      ))}
    </div>
  );
}
