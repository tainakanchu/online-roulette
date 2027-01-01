import { MathUtils } from "three";

const { smoothstep, lerp } = MathUtils;

/** あ・い・う・え・おに対応する顎、口すぼめ（負は横開き）、上の歯の見え方。 */
interface Viseme {
  jaw: number;
  lips: number;
  teeth: number;
  tongue: number;
}
interface Beat extends Viseme {
  seal: boolean;
  length: number;
}

const rest = { jaw: 0, lips: 0, teeth: 0, tongue: 0 };
const vowels = [
  { text: "あぁかさたなはまやゃらわがざだばぱa", jaw: 0.768, lips: -0.12, teeth: 0.46 },
  { text: "いぃきしちにひみりぎじぢびぴiy", jaw: 0.24, lips: -0.68, teeth: 0.66 },
  { text: "うぅくすつぬふむゆゅるぐずづぶぷゔu", jaw: 0.27, lips: 0.68, teeth: 0.07 },
  { text: "えぇけせてねへめれげぜでべぺe", jaw: 0.425, lips: -0.49, teeth: 0.59 },
  { text: "おぉこそとのほもよょろをごぞどぼぽo", jaw: 0.572, lips: 0.849, teeth: 0.105 },
];

// 定型句は読みを優先。任意入力の馬名には読み仮名がないので音の数と開閉を近似する。
const phrases: Record<string, string> = {
  以上: "いじょう",
  競馬: "けいば",
  優勝: "ゆうしょう",
  波乱: "はらん",
  結果: "けっか",
  人気: "にんき",
  写真判定: "しゃしんはんてい",
  制した: "せいした",
  大接戦: "だいせっせん",
  圧勝: "あっしょう",
  後続: "こうぞく",
  馬身: "ばしん",
  最後: "さいご",
  勝ち: "かち",
  走り: "はしり",
  目の離せない: "めのはなせない",
  見事: "みごと",
  見ごたえ: "みごたえ",
  次の: "つぎの",
  強い: "つよい",
  驚き: "おどろき",
  楽しみ: "たのしみ",
  着は: "ちゃくは",
};
const phrase = new RegExp(Object.keys(phrases).join("|"), "gu");
const bilabial = /[まみむめもばびぶべぼぱぴぷぺぽbmp]/u;
const mora = /[ゃゅょぁぃぅぇぉ]/u;
const pause = /[、，,。.!！?？]/u;
const lingual = /[たちつてとだぢづでどなにぬねのらりるれろtdnrl]/u;
const fricative = /[さしすせそざじずぜぞsz]/u;
const unvoiced = /[んっ]/u;

function beats(line: string) {
  const text = line
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ァ-ヶ]/gu, c => String.fromCharCode(c.charCodeAt(0) - 96))
    .replace(phrase, match => phrases[match]);
  const result: Beat[] = [];
  let closed = false;
  for (const c of text) {
    const previous = result.at(-1);
    const held = c === "ー" && previous;
    if (held) {
      previous.length += 0.61;
      continue;
    }
    const stop = pause.test(c);
    const nasal = unvoiced.test(c);
    if (stop || nasal) {
      result.push({ ...rest, seal: true, length: stop ? 1.46 : 0.69 });
      closed = false;
      continue;
    }
    const pronounced = /[\p{L}\p{N}]/u.test(c);
    if (!pronounced) continue;
    const vowel = vowels.find(v => v.text.includes(c));
    closed ||= bilabial.test(c);
    const consonant = !vowel && /[a-z]/u.test(c);
    if (consonant) continue;
    const contracted = mora.test(c) && previous;
    if (contracted) {
      closed ||= previous.seal;
      result.pop();
    }
    const fallback = vowels[(c.codePointAt(0)! + result.length * 3) % 5];
    const { jaw, lips, teeth } = vowel ?? fallback;
    const tongue = contracted ? previous.tongue : lingual.test(c) ? 1 : fricative.test(c) ? 0.54 : 0;
    result.push({ jaw, lips, teeth, tongue, seal: closed, length: vowel ? 1 : 1.22 });
    closed = false;
  }
  return result;
}

/**
 * 映像に音声トラックはない。字幕の文節と放送尺から連続した口形を作る。
 * 顎は子音の手前で閉じ、唇は次の母音に先に移る。フレーム落ちで読点を飛ばしても
 * 文字を一つずつ進める方式と違って時刻と口形がずれない。
 */
export function speechTrack(caption: string, seconds: number) {
  const notes = beats(caption.trim().replace(/[、，,。.!！?？]+$/u, ""));
  const units = notes.reduce((sum, n) => sum + n.length, 0);
  const start = 0.084;
  const span = Math.max(0.01, seconds - start - 0.145);
  const count = notes.length;
  const points: number[] = [0];
  for (const note of notes) points.push(points[points.length - 1] + note.length);
  const sample = (time: number): Viseme => {
    const beat = ((time - start) * units) / span;
    const silent = !count || beat < 0 || beat >= units;
    if (silent) return rest;
    const i = points.findIndex(p => p > beat) - 1;
    const note = notes[i];
    const prev = notes[i - 1] ?? rest;
    const next = notes[i + 1] ?? rest;
    const phase = (beat - points[i]) / note.length;
    // 歯茎へ寄せる舌先は次の子音より先に上げ、後続母音で戻す。
    // 閉口の間も姿勢を更新し、次の音で舌が途中から現れるのを避ける。
    const tongue = note.tongue * (1 - smoothstep(phase, 0.11, 0.63)) + next.tongue * smoothstep(phase, 0.66, 1);
    const silentMora = note.jaw === 0;
    if (silentMora) return { ...rest, tongue };
    const seal = notes[i + 1]?.seal || !next.jaw;
    const from = note.seal ? 0 : Math.min(prev.jaw, note.jaw) * 0.57;
    const to = seal ? 0 : Math.min(note.jaw, next.jaw) * 0.57;
    const rise = smoothstep(phase, note.seal ? 0.16 : 0, 0.51);
    const fall = smoothstep(phase, 0.6, 1);
    const accent = 0.9 + 0.094 * Math.cos(1.84 * i + 0.32);
    const jaw = lerp(lerp(from, note.jaw * accent, rise), to, fall);
    const lips = lerp(
      lerp((prev.lips + note.lips) * 0.5, note.lips, smoothstep(phase, 0, 0.27)),
      (note.lips + next.lips) * 0.5,
      smoothstep(phase, 0.53, 1)
    );
    const weight = smoothstep(jaw, 0, 0.18);
    const teeth = lerp(lerp((prev.teeth + note.teeth) * 0.5, note.teeth, rise), (note.teeth + next.teeth) * 0.5, fall);
    return { jaw, lips: lips * weight, teeth: teeth * weight, tongue };
  };

  // 頬は唇より遅れて張り、次の母音へ移ってもしばらく残る。再生速度や
  // シークで表情が変わらないよう、直前の描画フレームには依存しない。
  const stretch = (v: Viseme) => 0.58 * Math.max(0, -v.lips) - 0.19 * Math.max(0, v.lips) + 0.15 * v.jaw;
  return (time: number) => {
    const v = sample(time);
    const past = sample(time - 0.041);
    const cheek =
      0.12 * stretch(v) +
      0.22 * stretch(sample(time - 0.02)) +
      0.28 * stretch(past) +
      0.23 * stretch(sample(time - 0.062)) +
      0.15 * stretch(sample(time - 0.085));
    // 唇を閉じる子音では隙間を作らず、開口中だけ顎の急な切り返しを抑える。
    const supported = 0.62 * v.jaw + 0.2 * past.jaw + 0.18 * sample(time + 0.031).jaw;
    const jaw = lerp(v.jaw, supported, smoothstep(v.jaw, 0, 0.12));
    return { ...v, jaw, cheek };
  };
}
