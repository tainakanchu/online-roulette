import type { RaceGrade } from "../../../utils/horseRaceStorage";

// https://www.jra.go.jp/kouza/yougo/w575.html
// 帽色や中継テロップの識別色とは独立。OP は特別競走、無指定は一般競走として扱う。
const white = "#f5f3ee",
  black = "#18191c",
  yellow = "#ffdf4c",
  violet = "#3b2464";
const grades = {
  G1: { cloth: violet, ink: white },
  G2: { cloth: "#892728", ink: white },
  G3: { cloth: "#15503f", ink: white },
  OP: { cloth: black, ink: white },
  "": { cloth: white, ink: black },
} satisfies Record<RaceGrade, Saddlecloth>;
const derby = { cloth: white, ink: black, piping: "#bb9041" };
const classic = { cloth: violet, ink: yellow };

export interface Saddlecloth {
  cloth: string;
  ink: string;
  piping?: string;
}

/** 256 × 192 の型紙。馬番の高さでは鞍のあおりが前側の約 1/4 を覆う。
 * 裾には鞍がかからないので、長い馬名だけは横幅を全部使える。 */
export function panelLettering(side: number, number: number, avatar: boolean, nameWidth: number) {
  const nameLimit = 223;
  const nameOffset = Math.min(12, Math.max(0, (nameLimit - nameWidth) / 2));
  const [offset, width] = avatar ? [11, 117] : number < 10 ? [17, 106] : [24, 148];
  return {
    numberX: 128 - side * offset,
    numberY: 89,
    numberWidth: width,
    nameX: 128 - side * nameOffset,
    nameY: 155,
    nameWidth: nameLimit,
    badgeX: 128 - side * 94,
    badgeY: 81,
    badgeRadius: 20,
  };
}

export function saddleclothFor(grade: RaceGrade, name: string): Saddlecloth {
  if (grade === "G1") {
    if (/東京優駿|日本ダービー/.test(name)) return derby;
    if (/桜花賞|皐月賞|優駿牝馬|オークス|菊花賞/.test(name)) return classic;
  }
  return grades[grade];
}
