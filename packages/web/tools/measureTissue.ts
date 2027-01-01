import { writeFileSync } from "node:fs";
import { labels, regions } from "./newsTissueRegions";
import { sampleActors } from "./newsSampleActors";
import { sampleAction } from "../src/components/horse-race/scene/newsActions";
import { newsCast } from "../src/components/horse-race/scene/newsCast";
import type { TissueState } from "../src/components/horse-race/scene/newsTissue";

const output = process.argv[2];
const missing = !output;
if (missing) throw new Error("出力先の CSV ファイルを指定してください");
const header = [
  "人物",
  "動作",
  "コマ",
  "時刻（秒）",
  "筋肉全体（mm）",
  "皮下脂肪全体（mm）",
  "合成最大（mm）",
  ...regions.flatMap(key => [labels[key] + " 筋肉（mm）", labels[key] + " 皮下脂肪（mm）"]),
];
const actions = [
  ["raise", "挙手", 90],
  ["bow", "お辞儀", 90],
  ["walk", "歩行", 90],
  ["sit", "着座", 174],
] as const;
const fps = 30;
const lines = [header.join(",")];
const { actors, dispose } = await sampleActors();
try {
  for (const actor of actors) {
    const id = actor.group.name as keyof typeof newsCast;
    const name = newsCast[id].name.split(" ")[0];
    const state: TissueState = actor.group.getObjectByName("BaseLayer")!.userData.tissue;
    for (const [action, label, count] of actions) {
      for (let frame = 0; frame < count; frame++) {
        // 最初の姿勢を独立に初期化し、前の動作で生じた慣性を引き継がない。
        const dt = frame === 0 ? 0 : 1 / fps;
        actor.update(dt, sampleAction(action, frame / fps, id === "AD"));
        const values = [
          state.muscleMM,
          state.fatMM,
          state.totalMM,
          ...regions.flatMap(key => [state.regions[key].muscleMM, state.regions[key].fatMM]),
        ];
        const invalid = !values.every(Number.isFinite);
        if (invalid) throw new Error([id, action, frame].join("/"));
        lines.push([name, label, frame, (frame / fps).toFixed(4), ...values.map(x => x.toFixed(5))].join(","));
      }
    }
  }
  writeFileSync(output, "\ufeff" + lines.join("\n") + "\n");
  console.log(JSON.stringify({ output, fps, rows: lines.length - 1 }));
} finally {
  dispose();
}
