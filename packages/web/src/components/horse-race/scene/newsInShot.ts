import type { NewsShot } from "../../../utils/raceNews";
import type { NewsAnchor } from "./newsAnchors";
import type { NewsCrew } from "./newsCrew";

type Cast = "main" | "sub" | "AD";

// 床を鏡に使うクレーンと斜めのカットは、画角のすぐ外にも影と映り込みがある。
// 正面の天板は背後のスタッフまで映さない。超横長では隣の席を切り捨てない。
export function inShot(shot: NewsShot, aspect: number, role: Cast) {
  switch (shot) {
    case "wall":
    case "vtr":
      return false;
    case "blooper":
      return role === "AD";
    case "mainSingle":
    case "subSingle":
      return role !== "AD" && (aspect > 2.4 || (role === "main") === (shot === "mainSingle"));
    case "twoShot":
      return role !== "AD";
    default:
      return true;
  }
}

export function showPerformer(actor: NewsAnchor | NewsCrew, visible: boolean) {
  const waking = visible && !actor.group.visible;
  actor.group.visible = visible;
  if (waking) actor.resume();
  return visible;
}
