const BANNER_RATIO = 0.2;
const FONT = 'Fredoka, system-ui, "Hiragino Sans", "Noto Sans JP", "Noto Sans CJK JP", "Yu Gothic", sans-serif';

/** 決着の画面の下に、当選した名前の帯を付けた画像を作る */
export const composeResultImage = (
  scene: HTMLCanvasElement,
  { name, label, title }: { name: string; label: string; title: string }
): HTMLCanvasElement => {
  const width = 1080;
  const sceneHeight = Math.round((width * scene.height) / scene.width);
  const banner = Math.round(width * BANNER_RATIO);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = sceneHeight + banner;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable");
  ctx.drawImage(scene, 0, 0, width, sceneHeight);

  const gold = ctx.createLinearGradient(0, sceneHeight, 0, canvas.height);
  gold.addColorStop(0, "#ffe9a8");
  gold.addColorStop(0.5, "#ffc93c");
  gold.addColorStop(1, "#e39a12");
  ctx.fillStyle = gold;
  ctx.fillRect(0, sceneHeight, width, banner);
  ctx.fillStyle = "#3a1605";
  ctx.textAlign = "center";
  ctx.font = `700 34px ${FONT}`;
  ctx.fillText(label, width / 2, sceneHeight + 52);
  // 1 行に収まるまで縮め、それでも長ければ末尾を省略する
  let size = 104;
  const setSize = (px: number) => {
    size = px;
    ctx.font = `700 ${px}px ${FONT}`;
  };
  setSize(size);
  const limit = width - 96;
  setSize(Math.max(44, Math.min(size, (size * limit) / ctx.measureText(name).width)));
  let shown = name;
  if (ctx.measureText(shown).width > limit) {
    const letters = Array.from(name);
    while (letters.length > 1 && ctx.measureText(`${letters.join("")}…`).width > limit) letters.pop();
    shown = `${letters.join("")}…`;
  }
  ctx.textBaseline = "middle";
  ctx.fillText(shown, width / 2, sceneHeight + 132);

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = `700 34px ${FONT}`;
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.fillText(title, 32, 56);
  return canvas;
};
