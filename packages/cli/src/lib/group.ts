import type { GroupResult } from "@tainakanchu/roulette-core";

/** 非対話モードのグループ分け結果 */
export const formatGroups = (groups: GroupResult[]): string =>
  groups
    .map((group) =>
      [`${group.label} (${group.items.length})`, ...group.items.map((item) => `  - ${item}`)].join("\n")
    )
    .join("\n\n");
