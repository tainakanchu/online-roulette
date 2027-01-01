import type { Person } from "./newsHead";

interface Persona {
  name: string;
  reading: string;
  age: number;
  gender: "男性" | "女性";
  nationality: string;
  hometown: string;
  heightCm: number;
  role: string;
  background: string;
  manner: string;
  wardrobe: string;
  performance: {
    breathRate: number;
    speechRate: number;
    blinkInterval: number;
    glance: number;
    seed: number;
  };
}

// NEWS R の架空の出演者。名前や人物設定は確認画面だけで表示し、放送には演技の差を反映する。
export const newsCast = {
  AnchorM: {
    name: "杉浦 直人",
    reading: "すぎうら なおと",
    age: 52,
    gender: "男性",
    nationality: "日本",
    hometown: "神奈川県横浜市",
    heightCm: 170.5,
    role: "メインキャスター",
    background:
      "地方局の競馬実況を経て、夜のスポーツニュースへ。写真判定で着順を読み違えた新人時代の経験から、確定の合図を見てから馬名を読む。",
    manner: "低めの声で勝ち馬を伝え、ひと呼吸置いて藤沢に渡す。両手を軽く組み、相手の話には小さくうなずく。",
    wardrobe: "濃紺のウールスーツ、白いシャツ、銅色のストライプタイ、黒の内羽根靴。分け目とこめかみに少し白髪。",
    performance: { breathRate: 1.45, speechRate: 6.3, blinkInterval: 3.75, glance: 0.024, seed: 7 },
  },
  AnchorF: {
    name: "藤沢 真紀",
    reading: "ふじさわ まき",
    age: 29,
    gender: "女性",
    nationality: "日本",
    hometown: "京都府京都市",
    heightCm: 158.1,
    role: "アナウンサー・サブキャスター",
    background:
      "入社7年目。朝の情報番組での中継を経て、夕方のスポーツニュースを担当。枠順や着差を、初めて見る人にも伝わる言葉で解説する。",
    manner: "数字の前で原稿へ目を落とし、読み終えるとカメラに戻る。展開を説明するときだけ片手を開く。",
    wardrobe:
      "水色の立ち襟ブラウスとチャコールの柄スカート。袖口にギャザー、スカートの中央後ろにスリット。ベージュのパンプス。栗色の内巻きボブ。",
    performance: { breathRate: 1.61, speechRate: 7.1, blinkInterval: 3.3, glance: 0.039, seed: 19 },
  },
  AD: {
    name: "森下 陸",
    reading: "もりした りく",
    age: 27,
    gender: "男性",
    nationality: "日本",
    hometown: "埼玉県さいたま市",
    heightCm: 168.1,
    role: "AD・フロア進行",
    background:
      "中継のタイム管理を任されている制作スタッフ。杉浦の話が伸びたら、藤沢がコメントを縮められるよう早めに残り時間を出す。",
    manner:
      "本番では声を出さず、副調整室の指示を聞きながら時計と二人の顔を交互に見る。右手でカンペを支え、左手で合図する。",
    wardrobe: "黒い半袖ポロ、暗色のパンツ、グレーのスニーカー。ヘッドセットと腰の無線機、首からスタッフ証。",
    performance: { breathRate: 1.78, speechRate: 0, blinkInterval: 3.8, glance: 0.07, seed: 31 },
  },
} as const satisfies Record<Person, Persona>;
