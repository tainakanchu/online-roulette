// 球 1 個の物理シミュレーション（ガチルーレット・パチンコ）で共有する型。
//
// 座標系: three.js と同じ右手系・Y が上・単位は m と秒。
// 角度: ワールドの方位角 θ は x = r cosθ, z = r sinθ。回転体の回転角 a は「盤に固定した角度 θlocal が
// ワールドの θlocal + a に来る」と定義する（three.js では group.rotation.y = -a）。

/** [0, 1) の一様乱数 */
export type Rng = () => number;

/** 何に当たったか。音と演出を選ぶのに使う */
export type SurfaceKind =
  | "track"
  | "deflector"
  | "fret"
  | "rotor"
  | "nail"
  | "windmill"
  | "wall"
  | "dish"
  | "rim"
  /** 球どうし */
  | "ball";

export interface ImpactEvent {
  type: "impact";
  time: number;
  surface: SurfaceKind;
  /** 法線方向の衝突速度（m/s） */
  speed: number;
}

/** ポケット（ルーレット）や穴（クルーン）への出入り。slot は盤に固定した番号 */
export interface SlotEvent {
  /** enter: 入りかけた / leave: こぼれた / capture: もう出られない（確定） */
  type: "enter" | "leave" | "capture";
  time: number;
  slot: number;
}

export type SimEvent = ImpactEvent | SlotEvent;

/** 1 サンプルの並び: 球の位置 xyz、姿勢のクォータニオン xyzw、盤の回転角 */
export const SAMPLE_STRIDE = 8;

/** 一定間隔で記録した球の軌跡。再生側はこれを補間して描画する（スロー・リプレイも同じデータ） */
export interface Trajectory {
  sampleDt: number;
  samples: Float32Array;
  sampleCount: number;
  duration: number;
  /** 時刻順 */
  events: SimEvent[];
}

export interface BallPose {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  /** 盤の回転角 a（回転体のない区間では 0） */
  rotorAngle: number;
}
