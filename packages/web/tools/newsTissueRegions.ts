import type { TissueState } from "../src/components/horse-race/scene/newsTissue";

export const labels = {
  shoulder: "肩",
  upperArm: "上腕",
  chest: "胸",
  back: "背中",
  abdomen: "腹部",
} satisfies Record<keyof TissueState["regions"], string>;
export const regions = Object.keys(labels) as (keyof typeof labels)[];
