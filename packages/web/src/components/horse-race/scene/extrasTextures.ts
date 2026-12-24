import * as THREE from "three";
import { createVolumeTexture } from "./volumeTexture";

// 競馬場コース周辺の備品・車両・植栽用テクスチャを手続き生成する。
// 外部画像やフォントファイルは使用せず、Data3DTexture と HTML5 Canvas 2D API で
// 完全決定的に自己完結して生成する（外部アセット依存・ネットワーク遅延を根絶）。
//
// =============================================================================
// 各テクスチャの仕様およびチャンネル定義
// =============================================================================
//
// 1・2. 生垣の葉 (foliage) と舗装 (pavement) の 3D テクスチャは extrasVolumes.ts に置く（Worker でも作るため）。
//
// 3. ambulanceLivery (1024x256, CanvasTexture, sRGB):
//    救急車の側面塗装と文字。u=0 が車の前、u=1 が車の後ろ、v=0 が車体下部、v=1 がルーフ側。
//    白地をベースに、腰の高さ（v=0.35〜0.45）に鮮やかな赤の太帯、その直上に細い赤ストライプ。
//    車体中央寄りに大きく「救急車」の赤文字。前寄りには架空の救急章（赤丸＋白星）。
//
// 4. horseAmbulanceLivery (1024x512, CanvasTexture, sRGB):
//    馬運車（競走馬用救急車）の荷台側面塗装と文字。u=0 が前、u=1 が後ろ。
//    上半分がクリーンな白地、下半分が深い競馬場グリーン（#1f6b2e）。境目に白と黄の細ライン。
//    白地部に堂々とした緑文字「馬運車」と英文小見出し「HORSE AMBULANCE」、蹄鉄を模した独自マーク。

export interface ExtrasTextures {
  /** 生垣・低木の葉の 3D テクスチャ（ワールド座標 / 2.0 で引く） */
  foliage: THREE.Data3DTexture;
  /** アスファルト・コンクリートの 3D テクスチャ（ワールド座標 / 4.0 で引く） */
  pavement: THREE.Data3DTexture;
  /** 救急車 −Z 側面用リバリー（前が u = 0、CanvasTexture、sRGB） */
  ambulanceLivery: THREE.CanvasTexture;
  /** 救急車 +Z 側面用リバリー（前が u = 1、CanvasTexture、sRGB） */
  ambulanceLiveryFrontRight: THREE.CanvasTexture;
  /** 馬運車 −Z 側面用リバリー（前が u = 0、CanvasTexture、sRGB） */
  horseAmbulanceLivery: THREE.CanvasTexture;
  /** 馬運車 +Z 側面用リバリー（前が u = 1、CanvasTexture、sRGB） */
  horseAmbulanceLiveryFrontRight: THREE.CanvasTexture;
  dispose: () => void;
}

const AMBULANCE_WIDTH = 1024;
const AMBULANCE_HEIGHT = 256;
// The body outline used by vehicles() in tools/blender/course_extras.py.
export const VAN = { nose: 3.38, tail: -3.35, sill: 0.77, roof: 3.24 };

const HORSE_AMBULANCE_WIDTH = 1024;
const HORSE_AMBULANCE_HEIGHT = 512;

/**
 * 2D Canvas 要素とそのコンテキストを初期化して返す
 */
const makeCanvas = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas not available");
  }
  return { canvas, ctx };
};

/**
 * Canvas から Three.js の CanvasTexture を生成して共通設定を適用する
 */
const toCanvasTexture = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
};

// =============================================================================
// 3. 救急車側面リバリー (ambulanceLivery / ambulanceLiveryFrontRight)
// =============================================================================

/** The glass is a separate opaque mesh over solid bodywork. Reuse the
 * interior painted on the left door for both side views. The windscreen
 * and tailgate see only the recessed interior, clear of the side seals. */
export function mapAmbulanceGlass(geometry: THREE.BufferGeometry) {
  const pos = geometry.getAttribute("position");
  const uv = new THREE.BufferAttribute(new Float32Array(2 * pos.count), 2);
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    let x = pos.getX(i),
      y = pos.getY(i);
    // Both end panes stop inside the pillars. The tapered side glass
    // remains outside |z|=1.22 all the way to the roof.
    if (Math.abs(z) < 1.22) {
      if (x > 0) {
        // The side-view silhouette of the headrest cannot be projected
        // onto the tilted windscreen. Sample the open part of the cabin.
        x = 2.025 + 0.285 * z;
        y = 2.18 + 0.69 * (y - 1.91);
      } else {
        x = -1.45 + 1.04 * z;
        y = 2.65 + 0.57 * (y - 2.57);
      }
    }
    uv.setXY(i, (VAN.nose - x) / (VAN.nose - VAN.tail), (y - VAN.sill) / (VAN.roof - VAN.sill));
  }
  geometry.setAttribute("uv", uv);
}

// Draw in the same local space as the van. Only the hardware is mirrored,
// leaving the original labels legible from either side.
function ambulancePanels(ctx: CanvasRenderingContext2D, frontLeft: boolean) {
  const sx = AMBULANCE_WIDTH / (VAN.nose - VAN.tail),
    sy = AMBULANCE_HEIGHT / (VAN.roof - VAN.sill);
  ctx.save();
  ctx.setTransform(frontLeft ? -sx : sx, 0, 0, -sy, sx * (frontLeft ? VAN.nose : -VAN.tail), sy * VAN.roof);
  ctx.lineJoin = "round";
  const seam = (width: number, color = "#596065") => {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  // Raised gutter, recessed sliding-door rail and the returns around
  // the two doors. The red band runs under the door edges.
  ctx.fillStyle = "#737a7f";
  ctx.fillRect(-3.22, 3.09, 5.69, 0.032);
  ctx.fillRect(-3.08, 2.08, 2.49, 0.045);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(-3.22, 3.122, 5.63, 0.028);
  ctx.fillRect(-3.08, 2.125, 2.48, 0.027);
  ctx.beginPath();
  ctx.roundRect(-3.11, 0.88, 4.1, 2.18, 0.085);
  ctx.roundRect(-0.61, 0.88, 1.6, 2.18, 0.07);
  ctx.moveTo(1.06, 0.88);
  ctx.lineTo(1.06, 3.06);
  ctx.lineTo(2.49, 3.06);
  ctx.lineTo(3.04, 2.1);
  ctx.lineTo(2.96, 0.89);
  ctx.closePath();
  seam(0.024);

  ctx.fillStyle = "#f7b658";
  ctx.fillRect(2.99, 1.57, 0.24, 0.111);

  // Tinted rear glass with the folds of a closed privacy curtain.
  ctx.beginPath();
  ctx.roundRect(-2.7, 2.335, 2.5, 0.63, 0.07);
  const rear = ctx.createLinearGradient(0, 2.335, 0, 2.965);
  rear.addColorStop(0, "#192229");
  rear.addColorStop(0.67, "#495556");
  rear.addColorStop(1, "#23333a");
  ctx.fillStyle = rear;
  ctx.fill();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = i % 3 ? "#0c1b263b" : "#bccac824";
    ctx.fillRect(-2.65 + i * 0.104, 2.37, 0.029 + 0.015 * Math.sin(i * 3.7), 0.55);
  }
  ctx.fillStyle = "#14191e";
  ctx.fillRect(-1.48, 2.33, 0.072, 0.65);
  ctx.restore();
  seam(0.105, "#10171c");

  // Cabin seat and dashboard behind the quarterlight. The reflecting
  // surface itself stays on the glass mesh and follows the camera.
  ctx.beginPath();
  ctx.moveTo(1.13, 2.12);
  ctx.lineTo(2.97, 2.12);
  ctx.lineTo(2.53, 2.97);
  ctx.lineTo(1.13, 2.97);
  ctx.closePath();
  const cab = ctx.createLinearGradient(0, 2.12, 0, 2.97);
  cab.addColorStop(0, "#131923");
  cab.addColorStop(0.58, "#455661");
  cab.addColorStop(1, "#172128");
  ctx.fillStyle = cab;
  ctx.fill();
  seam(0.12, "#11181c");
  ctx.fillStyle = "#10161a";
  ctx.beginPath();
  ctx.roundRect(1.25, 2.13, 0.42, 0.42, 0.09);
  ctx.roundRect(1.3, 2.52, 0.26, 0.26, 0.07);
  ctx.fill();
  ctx.fillRect(2.39, 2.13, 0.48, 0.12);
  ctx.fillRect(2.48, 2.12, 0.043, 0.8);
  ctx.restore();
}

/**
 * 救急車の側面塗装・文字テクスチャを生成する。
 *
 * 【どう実現しているか】
 * - `frontSide: "left" | "right"` 引数により、前方向の位置（左 u=0 または 右 u=1）を切り替える。
 *   - "left" (−Z 側面用): 救急章が u=0.43 (v=0.72)、文字「救急車」が u=0.49 (v=0.20)。
 *   - "right" (+Z 側面用): レイアウトを左右反転し、救急章が u=0.57、文字「救急車」が u=0.51。
 *     文字自体は反転せず、左から右へ通常通り読める向きを維持する。
 * - 腰高さ v=0.35〜0.45 に赤い太帯（#d32020）、その上部 v=0.48〜0.50 に細い赤ライン。
 *
 * 【なぜ他の方法を採らなかったか】
 * モデルの UV は左右両側面とも外から見て文字が読める向き（+X が前）に付いているため、
 * −Z 側面では u=0 が前、+Z 側面では u=1 が前となる。描画ロジックを共通化することで
 * 重複コードを防ぎつつ正確な鏡映配置を実現する。
 */
const createAmbulanceLivery = (frontSide: "left" | "right" = "left"): THREE.CanvasTexture => {
  const { canvas, ctx } = makeCanvas(AMBULANCE_WIDTH, AMBULANCE_HEIGHT);

  // 1. 光を拾うルーフと窓下の折り目、路面の色が映る裾。
  const body = ctx.createLinearGradient(0, 0, 0, AMBULANCE_HEIGHT);
  body.addColorStop(0, "#b4bdc4");
  body.addColorStop(0.04, "#ffffff");
  body.addColorStop(0.4, "#d4dadd");
  body.addColorStop(0.45, "#fafbfb");
  body.addColorStop(0.8, "#d1d5d3");
  body.addColorStop(1, "#89918a");
  ctx.fillStyle = body;
  ctx.fillRect(0, 0, AMBULANCE_WIDTH, AMBULANCE_HEIGHT);

  // 微細なパネル継ぎ目・シャドウライン（ルーフ側・窓下）
  ctx.fillStyle = "rgba(0, 0, 0, 0.04)";
  ctx.fillRect(0, 0, AMBULANCE_WIDTH, 4);

  // 2. 腰の太い赤帯 (v = 0.35〜0.45)
  // Canvas y: v=0.45 が上端、v=0.35 が下端
  const waistTopY = AMBULANCE_HEIGHT * (1.0 - 0.45);
  const waistHeight = AMBULANCE_HEIGHT * (0.45 - 0.35);
  ctx.fillStyle = "#d32020";
  ctx.fillRect(0, waistTopY, AMBULANCE_WIDTH, waistHeight);

  // 3. 細い赤ライン (v = 0.48〜0.50)
  const stripeTopY = AMBULANCE_HEIGHT * (1.0 - 0.5);
  const stripeHeight = AMBULANCE_HEIGHT * 0.02;
  ctx.fillRect(0, stripeTopY, AMBULANCE_WIDTH, stripeHeight);
  ambulancePanels(ctx, frontSide === "left");

  // 4. 救急マーク（赤丸＋白星）: 前のドアの窓と後ろの窓の間のパネル (left: u = 0.43, right: u = 0.57, v = 0.72)
  const emblemU = frontSide === "left" ? 0.43 : 0.57;
  const emblemX = AMBULANCE_WIDTH * emblemU;
  const emblemY = AMBULANCE_HEIGHT * (1.0 - 0.72);
  // Art pixels are taller than they are wide on the long side panel.
  ctx.save();
  ctx.translate(emblemX, emblemY);
  ctx.scale(1, (AMBULANCE_HEIGHT * (VAN.nose - VAN.tail)) / (AMBULANCE_WIDTH * (VAN.roof - VAN.sill)));
  ctx.translate(-emblemX, -emblemY);
  const emblemRadius = 28; // 直径は v で 0.22 前後（高さ 256 * 0.22 / 2 ≒ 28px）

  // 外側赤円
  ctx.beginPath();
  ctx.arc(emblemX, emblemY, emblemRadius, 0, Math.PI * 2);
  ctx.fillStyle = "#d32020";
  ctx.fill();

  // 内側の白星
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  const starOutRadius = 18;
  const starInRadius = 8;
  for (let i = 0; i < 5; i += 1) {
    const angleOut = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    const angleIn = angleOut + Math.PI / 5;
    const isFirst = i === 0;
    if (isFirst) {
      ctx.moveTo(emblemX + Math.cos(angleOut) * starOutRadius, emblemY + Math.sin(angleOut) * starOutRadius);
    } else {
      ctx.lineTo(emblemX + Math.cos(angleOut) * starOutRadius, emblemY + Math.sin(angleOut) * starOutRadius);
    }
    ctx.lineTo(emblemX + Math.cos(angleIn) * starInRadius, emblemY + Math.sin(angleIn) * starInRadius);
  }
  ctx.closePath();
  ctx.fill();

  ctx.restore();

  // 5. 赤い文字「救急車」: 前後の車輪の間・赤い帯の下 (left: u = 0.49, right: u = 0.51, v = 0.2)
  // 下側のパネルは裾にかけて伸びるため、文字の高さを少し抑える。
  const textU = frontSide === "left" ? 0.49 : 0.51;
  ctx.fillStyle = "#d32020";
  ctx.font = "700 35px 'Noto Sans JP', 'Hiragino Kaku Gothic ProN', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("救急車", AMBULANCE_WIDTH * textU, AMBULANCE_HEIGHT * (1.0 - 0.2));

  return toCanvasTexture(canvas);
};

// =============================================================================
// 4. 馬運車側面リバリー (horseAmbulanceLivery / horseAmbulanceLiveryFrontRight)
// =============================================================================

/**
 * 馬運車（馬の救急車）の荷台側面塗装・文字テクスチャを生成する。
 *
 * 【どう実現しているか】
 * - `frontSide: "left" | "right"` 引数により、前方向の位置（左 u=0 または 右 u=1）を切り替える。
 *   - "left" (−Z 側面用): 蹄鉄マークが u=0.08 (v=0.60)、文字「馬運車」が u=0.55 (v=0.60)、「HORSE AMBULANCE」が u=0.55 (v=0.27)。
 *   - "right" (+Z 側面用): レイアウトを左右反転し、蹄鉄マークが u=0.92、文字「馬運車」「HORSE AMBULANCE」が u=0.45。
 *     文字自体は反転せず、左から右へ通常通り読める向きを維持する。
 * - 上半分がホワイト、下半分が深い緑（#1f6b2e）。境目に白と黄の細ライン。
 *
 * 【なぜ他の方法を採らなかったか】
 * 救急車と同様、左右側面で UV の前方向が異なるため、描画関数を 1 つに統合して引数で
 * 反転位置を決定的に計算する。
 */
const createHorseAmbulanceLivery = (frontSide: "left" | "right" = "left"): THREE.CanvasTexture => {
  const { canvas, ctx } = makeCanvas(HORSE_AMBULANCE_WIDTH, HORSE_AMBULANCE_HEIGHT);

  // 1. 上半分: ホワイト
  ctx.fillStyle = "#f8f9fa";
  ctx.fillRect(0, 0, HORSE_AMBULANCE_WIDTH, HORSE_AMBULANCE_HEIGHT * 0.5);

  // 2. 下半分: 落ち着いた深緑 (#1f6b2e)
  ctx.fillStyle = "#1f6b2e";
  ctx.fillRect(0, HORSE_AMBULANCE_HEIGHT * 0.5, HORSE_AMBULANCE_WIDTH, HORSE_AMBULANCE_HEIGHT * 0.5);

  // 3. 塗り分け境界のストライプ
  // 白の細線（境界の直上）
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, HORSE_AMBULANCE_HEIGHT * 0.5 - 6, HORSE_AMBULANCE_WIDTH, 6);
  // 黄色（ゴールドイエロー）の細線（境界の直下）
  ctx.fillStyle = "#f1c40f";
  ctx.fillRect(0, HORSE_AMBULANCE_HEIGHT * 0.5, HORSE_AMBULANCE_WIDTH, 8);

  // 4. 白地部前寄りの蹄鉄型オリジナルマーク: 前寄りスリットの下 (left: u = 0.08, right: u = 0.92, v = 0.60)
  // スリット (u 0.16〜0.29, v 0.71〜0.78) にかからない大きさ（半径 34px）
  const markU = frontSide === "left" ? 0.08 : 0.92;
  const markX = HORSE_AMBULANCE_WIDTH * markU;
  const markY = HORSE_AMBULANCE_HEIGHT * (1.0 - 0.6);
  const outerR = 34;
  const innerR = 20;
  const armLen = 22;

  ctx.save();
  ctx.fillStyle = "#1f6b2e";
  ctx.beginPath();
  // 蹄鉄の形状: 下側が閉じた U 字形（アーチ）
  // 左アーム上端
  ctx.arc(markX - (outerR + innerR) * 0.5, markY - armLen, (outerR - innerR) * 0.5, Math.PI, 0, false);
  // 左アーム内側を下へ
  ctx.lineTo(markX - innerR, markY);
  // 内側アーチ
  ctx.arc(markX, markY, innerR, Math.PI, 0, true);
  // 右アーム内側を上へ
  ctx.lineTo(markX + innerR, markY - armLen);
  // 右アーム上端
  ctx.arc(markX + (outerR + innerR) * 0.5, markY - armLen, (outerR - innerR) * 0.5, Math.PI, 0, false);
  // 右アーム外側を下へ
  ctx.lineTo(markX + outerR, markY);
  // 外側アーチ
  ctx.arc(markX, markY, outerR, 0, Math.PI, false);
  ctx.closePath();
  ctx.fill();

  // 蹄鉄の釘穴（白の小円）
  ctx.fillStyle = "#ffffff";
  const nailAngles = [0.25, 0.42, 0.58, 0.75];
  const nailR = (outerR + innerR) * 0.5;
  for (let i = 0; i < nailAngles.length; i += 1) {
    const angle = Math.PI * nailAngles[i];
    const nx = markX + Math.cos(angle) * nailR;
    const ny = markY + Math.sin(angle) * nailR;
    ctx.beginPath();
    ctx.arc(nx, ny, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // 5. 白地部に緑文字「馬運車」: スリットの下の白地 (left: u = 0.55, right: u = 0.45, v = 0.60)
  // 文字の高さは v で 0.13 前後（約 66px）
  const textU = frontSide === "left" ? 0.55 : 0.45;
  ctx.fillStyle = "#1f6b2e";
  ctx.font = "900 66px 'Noto Sans JP', 'Hiragino Kaku Gothic ProN', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("馬運車", HORSE_AMBULANCE_WIDTH * textU, HORSE_AMBULANCE_HEIGHT * (1.0 - 0.6));

  // 6. 緑の地に白い文字で「HORSE AMBULANCE」 (left: u = 0.55, right: u = 0.45, v = 0.27)
  ctx.fillStyle = "#ffffff";
  ctx.font = "700 32px 'Montserrat', sans-serif";
  ctx.letterSpacing = "4px";
  ctx.fillText("HORSE AMBULANCE", HORSE_AMBULANCE_WIDTH * textU, HORSE_AMBULANCE_HEIGHT * (1.0 - 0.27));

  return toCanvasTexture(canvas);
};

// =============================================================================
// メインエクスポート (createExtrasTextures)
// =============================================================================

/**
 * 競馬場周辺の備品・車両・植栽に貼るテクスチャ一式を生成する。
 *
 * 【どう実現しているか】
 * foliage（生垣）、pavement（舗装）、
 * ambulanceLivery（救急車 −Z）、ambulanceLiveryFrontRight（救急車 +Z）、
 * horseAmbulanceLivery（馬運車 −Z）、horseAmbulanceLiveryFrontRight（馬運車 +Z）を順次生成してバンドル。
 *
 * 【なぜ他の方法を採らなかったか】
 * 各アセットを個別の非同期読み込みにするとレースシーン初期化時の表示遅延や
 * テクスチャ欠落（ピンク画面）の原因となるため、同期的な単一ファクトリで一括初期化する。
 */
export const createExtrasTextures = (): ExtrasTextures => {
  const foliage = createVolumeTexture("foliage");
  const pavement = createVolumeTexture("pavement");
  const ambulanceLivery = createAmbulanceLivery("left");
  const ambulanceLiveryFrontRight = createAmbulanceLivery("right");
  const horseAmbulanceLivery = createHorseAmbulanceLivery("left");
  const horseAmbulanceLiveryFrontRight = createHorseAmbulanceLivery("right");

  return {
    foliage,
    pavement,
    ambulanceLivery,
    ambulanceLiveryFrontRight,
    horseAmbulanceLivery,
    horseAmbulanceLiveryFrontRight,
    dispose: () => {
      foliage.dispose();
      pavement.dispose();
      ambulanceLivery.dispose();
      ambulanceLiveryFrontRight.dispose();
      horseAmbulanceLivery.dispose();
      horseAmbulanceLiveryFrontRight.dispose();
    },
  };
};
