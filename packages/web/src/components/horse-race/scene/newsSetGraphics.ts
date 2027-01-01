import * as THREE from "three";

const atlasSurface = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d");
  const unavailable = pen === null;
  if (unavailable) throw new Error("2D canvas not available");
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  return { pen, atlas };
};

/** 葉の中心線と枝脈を、葉先へ弧を描くように配置する。 */
export const leafVeins = () => {
  const { pen, atlas } = atlasSurface(1024, 512);
  for (const [root, middle, tip] of [
    ["#192915", "#3a6234", "#74924b"],
    ["#1a301e", "#44683e", "#7f9b4d"],
    ["#243719", "#6b8935", "#9cab56"],
    ["#12281b", "#2e5938", "#637b41"],
  ]) {
    const gradient = pen.createLinearGradient(0, 512, 0, 0);
    gradient.addColorStop(0, root);
    gradient.addColorStop(0.54, middle);
    gradient.addColorStop(1, tip);
    pen.fillStyle = gradient;
    pen.fillRect(0, 0, 256, 512);

    for (const side of [-1, 1]) {
      const branch = pen.createLinearGradient(128, 0, 128 + side * 124, 0);
      branch.addColorStop(0, "#bbcb835b");
      branch.addColorStop(0.58, "#c3d88e24");
      branch.addColorStop(1, "#d2dfab00");
      for (let j = 0; j < 15; j++) {
        const y = 26 + j * 33 + Math.sin(j * 0.78 + side) * 10 + side * 5;
        const bend = Math.min(y, 67 + 17 * Math.cos(j * 3.9 - side));
        for (const offset of [0, 11, 22]) {
          const vein = offset === 0;
          pen.beginPath();
          pen.moveTo(128, y + offset);
          pen.bezierCurveTo(
            128 + side * 19,
            y + offset - bend * 0.28,
            128 + side * 83,
            y + offset - bend * 0.38,
            128 + side * 127,
            y + offset - bend
          );
          pen.strokeStyle = "#16221022";
          pen.lineWidth = vein ? 8 : 2;
          pen.stroke();
          pen.strokeStyle = branch;
          pen.lineWidth = vein ? 2.8 : 0.66;
          pen.stroke();
        }
      }
    }
    pen.fillStyle = "#dce58679";
    pen.beginPath();
    pen.moveTo(122, 512);
    pen.lineTo(128, 0);
    pen.lineTo(132, 512);
    pen.fill();
    pen.translate(256, 0);
  }
  return atlas;
};

/** スタジオに戻るカットでプロンプターに出す締めの原稿。反転はガラスで行う。 */
export const cameraPrompt = () => {
  const { pen, atlas } = atlasSurface(384, 288);
  pen.fillStyle = "#040914";
  pen.fillRect(0, 0, 384, 288);
  pen.fillStyle = "#83a9b4";
  pen.font = "bold 16px sans-serif";
  pen.fillText("NEWS R", 22, 24);
  pen.fillText("END", 322, 24);
  pen.fillRect(22, 35, 337, 1);
  pen.fillStyle = "#dbdfe1";
  pen.font = "bold 31px sans-serif";
  pen.fillText("以上、競馬の", 46, 128);
  pen.fillText("ニュースでした。", 46, 185);
  pen.fillStyle = "#d2ad62";
  pen.beginPath();
  pen.moveTo(8, 99);
  pen.lineTo(23, 112);
  pen.lineTo(8, 125);
  pen.fill();
  return atlas;
};

/** 3 台分の識別番号をまとめ、左右のフードから同じ番号を参照する。 */
export const cameraLabels = () => {
  const { pen, atlas } = atlasSurface(384, 128);
  pen.fillStyle = "#16191d";
  pen.fillRect(0, 0, 384, 128);
  pen.textAlign = "center";
  for (let i = 1; i <= 3; i++) {
    pen.fillStyle = "#292c30";
    pen.fillRect(4, 4, 120, 120);
    pen.fillStyle = "#f2f0e8";
    pen.font = "bold 112px sans-serif";
    pen.fillText(String(i), 64, 104);
    pen.translate(128, 0);
  }
  return atlas;
};

/** レースごとに変わる着順や時計はモニターから読むため、進行指示だけを印刷する。 */
export const studioRundown = () => {
  const width = 512;
  const { pen, atlas } = atlasSurface(width * 2, 724);
  pen.fillStyle = "#ffffff";
  pen.fillRect(0, 0, pen.canvas.width, pen.canvas.height);

  const items = [
    ["01", "メイン", "レース速報", "優勝馬と着差を伝え、レース映像へ。"],
    ["VTR", "サブ", "レース映像", "直線に入ってからの位置取りと、ゴール前の攻防。"],
    ["CG", "サブ", "確定着順", "２着以下の着順、勝ち時計を画面で確認。"],
    ["02", "メイン", "スタジオ戻り", "カメラ目線で、勝ち馬へのコメント。"],
    ["END", "サブ", "エンディング", "以上、競馬のニュースでした。"],
  ];
  for (const role of ["メイン", "サブ"]) {
    pen.fillStyle = "#242731";
    pen.font = "bold 24px sans-serif";
    pen.fillText("NEWS R    競馬ニュース", 34, 62);
    pen.font = "bold 16px sans-serif";
    pen.fillText(role + "用", 398, 60);
    pen.fillRect(34, 77, 444, 3);
    pen.font = "14px sans-serif";
    pen.fillText("映像　　　担当　　　　進行・読み上げ", 37, 108);
    items.forEach(([camera, reader, headline, line], index) => {
      const y = 122 + 104 * index;
      pen.fillStyle = "#919393";
      pen.fillRect(34, y, 444, 1.3);
      const speaking = reader === role;
      if (speaking) {
        pen.fillStyle = "#fff29d";
        pen.fillRect(98, y + 15, 63, 24);
        pen.strokeStyle = "#bf4740";
        pen.lineWidth = 2.3;
        pen.beginPath();
        pen.moveTo(173, y + 40);
        pen.quadraticCurveTo(239, y + 37, 293, y + 38 + (index % 3));
        pen.stroke();
      }
      pen.fillStyle = "#32373a";
      pen.font = "bold 18px sans-serif";
      pen.fillText(camera, 38, y + 34);
      pen.fillText(reader, 103, y + 34);
      pen.fillText(headline, 174, y + 34);
      pen.font = "17px serif";
      pen.fillText(line, 43, y + 71, 426);
    });
    pen.fillRect(34, 642, 444, 2);
    pen.font = "14px sans-serif";
    pen.fillText("放送進行表　　スタジオ用", 36, 674);
    pen.fillText("1 / 1", 438, 674);
    pen.translate(width, 0);
  }
  return atlas;
};
