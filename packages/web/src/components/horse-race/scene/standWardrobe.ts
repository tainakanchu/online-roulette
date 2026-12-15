import { Vector4 } from "three";

// Ellipses in the two source sheets, in pixels from their upper left.
// Preserve each face, hands and held objects when re-dyeing outerwear.
// The last coordinate is the hem, measured from the top of the sheet.
type Region = [x: number, y: number, rx: number, ry: number];
type Cut = [head: Region, hands: Region, extra: Region | null, hem: number];
const cuts: Cut[] = [
  // spectators.webp
  [[132, 49, 40, 54], [164, 166, 73, 50], null, 291],
  [[396, 48, 37, 51], [394, 138, 33, 35], null, 294],
  [[639, 50, 40, 57], [636, 190, 44, 38], null, 319],
  [[880, 50, 42, 55], [882, 134, 31, 31], null, 282],
  [[137, 557, 48, 52], [106, 540, 36, 17], [205, 789, 16, 20], 843],
  [[391, 559, 41, 48], [376, 611, 48, 32], null, 861],
  [[638, 562, 42, 52], [665, 649, 66, 49], null, 811],
  [[898, 571, 46, 60], [919, 617, 39, 38], null, 886],
  [[115, 1114, 47, 48], [198, 1124, 62, 34], null, 1318],
  [[382, 1074, 51, 56], [397, 1176, 28, 79], null, 1421],
  [[633, 1074, 48, 55], [680, 1200, 66, 42], null, 1313],
  [[882, 1116, 43, 50], [970, 1054, 21, 38], [878, 1311, 17, 17], 1290],
  [[98, 1583, 44, 48], [201, 1598, 39, 30], null, 1804],
  [[451, 1593, 49, 57], [336, 1849, 26, 31], [434, 1838, 25, 27], 1822],
  [[616, 1588, 49, 56], [703, 1628, 40, 36], null, 1794],
  [[878, 1592, 48, 54], [924, 1563, 31, 17], [841, 1831, 19, 22], 1791],
  // stand-supporters.webp
  [[116, 66, 43, 60], [91, 169, 17, 22], [163, 162, 18, 23], 277],
  [[335, 63, 40, 52], [357, 166, 72, 52], null, 320],
  [[544, 70, 48, 58], [586, 118, 32, 42], null, 276],
  [[763, 60, 44, 53], [746, 93, 21, 29], null, 285],
  [[101, 576, 44, 53], [154, 593, 32, 39], null, 764],
  [[331, 565, 47, 50], [362, 571, 43, 32], null, 801],
  [[554, 573, 44, 50], [587, 688, 22, 24], [570, 675, 28, 73], 790],
  [[773, 567, 42, 53], [763, 656, 18, 22], [842, 780, 15, 18], 770],
  [[112, 1071, 44, 52], [145, 1205, 26, 20], null, 1347],
  [[326, 1063, 43, 50], [359, 1083, 41, 29], null, 1246],
  [[568, 1070, 44, 53], [541, 1168, 15, 14], [598, 1176, 13, 14], 1241],
  [[775, 1068, 45, 50], [806, 1117, 32, 38], null, 1255],
  // Seated spectators only. The final row ends at the lap.
  [[112, 1514, 43, 50], [114, 1541, 51, 27], null, 1765],
  [[338, 1505, 47, 49], [343, 1587, 41, 41], null, 1765],
  [[553, 1511, 48, 53], [557, 1663, 66, 45], [557, 1713, 42, 26], 1765],
  [[774, 1507, 45, 48], [832, 1512, 24, 27], [710, 1722, 19, 23], 1765],
];

export const standingCount = 28;
export const spectatorCount = cuts.length;
export const wardrobe = {
  uPortrait: { value: cuts.map(([head]) => new Vector4(...head)) },
  uHands: { value: cuts.map(([, hands]) => new Vector4(...hands)) },
  uHeld: { value: cuts.map(([, hands, extra]) => new Vector4(...(extra ?? hands))) },
  uHem: { value: new Float32Array(cuts.map(cut => cut[3])) },
};
