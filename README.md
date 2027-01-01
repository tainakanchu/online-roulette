# 🎲 Online Roulette

遊び心満載のオンラインルーレット！友達と一緒に使って、今日のランチを決めたり、誰が掃除当番になるかを決めたり...使い方は無限大です！

## ✨ デモ

[オンラインルーレットを試す](https://online-roulette-mu.vercel.app/)

## 🌟 特徴

- 🎯 シンプルで使いやすいインターフェース
- 🎨 カラフルで楽しいアニメーション
- 🎡 ルーレットは「シンプル」と「ガチ」の切り替え式。ガチでは本物さながらの盤を転がる球の物理演算で当選が決まる
- 🎰 どれかの入賞口に入るまで球を打ち続け、入った 1 個が回転するクルーンの穴を選ぶ、物理演算のパチンコモード（釘のシャッフル付き）
- 🪐 ガチルーレットとパチンコは球の種類を、ガチルーレットは重力も選べる（どの選択肢にも同じ条件でかかる）
- ✏️ カスタマイズ可能な選択肢
- 📱 スマートフォン対応
- 🚀 高速な動作

## 🛠️ 開発者向け情報

### 技術スタック

- React + TypeScript
- Vite
- CSS Modules
- Canvas API

### ローカルでの実行方法

```bash
# パッケージのインストール
pnpm install

# 開発サーバーの起動
pnpm dev

# ビルド
pnpm build

# テストの実行（vitest）
pnpm test

# 型チェック・lint（oxlint）・フォーマット（oxfmt）
pnpm type-check
pnpm lint
pnpm format        # 書き換え
pnpm format:check  # 確認のみ（CI で実行）
```

### 競馬モードの画質

コースの設定の「画質」は、初期値が「自動」です。レース画面のフレーム間隔を測り、60fps に届かない状態が続く端末でだけ、見た目の損が小さい順に4段まで下げます。「最高画質」では下げず、「軽量」では初めから下げておきます。選んだ値は端末に保存します。一時的に切り替えて確かめるときは、URL に `?quality=high`（または `light`・`auto`）を付けます。

### 競馬モードの 3D モデル

Blender などで書き出した glb は `packages/web/public/models` に、ゲームが読み込む圧縮版は `packages/web/src/assets/models` に置きます。モデルを書き出し直したら、次のコマンドで圧縮版を作り直し、元のモデルとのずれを確かめます。圧縮版が古いままだと `pnpm test` が失敗します。

```bash
pnpm --filter @tainakanchu/roulette-web exec tsx tools/compressModels.ts
pnpm --filter @tainakanchu/roulette-web exec tsx tools/checkModels.ts
```

### ニュースの出演者と衣装

キャスター2人とADの再生成には `uv run packages/web/tools/news/build.py` を使い、その後に上の圧縮と検査を実行します。旧版の `tools/blender/news_anchors.py` と `news_ad.py` は旧モデル用です。初回だけ [Google GNM](https://github.com/google/GNM) の Body、OpenXR Head、ランドマークを取得し、SHA-256 を確認して `~/.cache/gnm/news` に保存します。`GNM_DIR` で保存先を指定できます。ゲーム中に GNM 本体を取得する処理はありません。

- `news-anchors.glb` と `news-ad.glb` は、首の下から手足まで連続した身体と、表情を持つ頭部、髪のガイドを含みます。フィッティング用のインナーは3人の体格に合わせて胸・腹・背中の厚みを個別に調整し、股関節では骨盤と太ももの動きを滑らかにつなぎます。
- 3人とも、肩・上腕・胸・背中・腹部に筋肉と皮下組織の変形を加えています。骨に固定した2点の距離で筋肉の伸縮と厚みを求め、重力と加減速に対する皮下脂肪の揺れを減衰ばねで計算します。2つの変位を合成したインナーに身頃を合わせ、藤沢の袖には肩と上腕が外側へ押す分を伝えます。衣装に隠れた体形や硬さは、着衣時の輪郭から決めた近似値です。
- `news-wardrobe.glb` には放送で着るキャスターの服と靴を収めました。AD の衣装は本人と一緒に `news-ad.glb` で届きます。試着画面だけで使う藤沢の別衣装と杉浦の上着の下の長袖は `news-fitting.glb` に分け、放送とダンスでの読み込みと物理演算を省きます。`news-equipment.glb` はマイクやヘッドセットなどの機材です。上半身の布は [GarmentCodeData](https://igl.ethz.ch/projects/GarmentCodeData/) のパネルの縫合と [XPBD](https://matthias-research.github.io/pages/publications/XPBD.pdf) を参考に、身体の断面に合わせた型紙の辺を共有し、重力下で着せます。パンツは腰から脚までの連続した形状を基に作ります。
- ブラウザでは身体と袖に同じ骨格を使い、布と髪の揺れを 120 Hz で計算します。[UC San Diego の布シミュレーションの資料](https://cseweb.ucsd.edu/classes/wi18/cse169-a/slides/CSE169_11.pdf)を参考に、風と布の相対速度、三角形の面積と向き、素材の面密度から各頂点の変位を求めます。胴、袖、パンツの裾、ネクタイ、髪のガイドに部位ごとの格子を使い、描画時に細い毛を補います。
- 藤沢の立ち襟ブラウスは襟・身頃・両袖が頂点を共有する単一のスキンメッシュです。身頃の格子（周方向24分割、縦10分割）と各袖の格子（周方向12分割、長さ14分割）を袖ぐりでつなぎ、張力を双方に伝えます。襟・腰・袖口を留め、横風で身頃が外へ膨らむ力も近似します。
- 着衣時も、腕と脚を除いたインナーの三角形から胸・腹の前後の深さを 6 mm 間隔で求め、接触した身頃を前後に最大 18 mm 押し戻します。首元・脇の輪郭・腰では補正を弱めるため、細かいしわや深い食い込みでは貫通が残ることがあります。
- 髪の土台、毛束、繊維のガイドをそれぞれ GNM 頭皮の三角形に固定します。前髪の内側は額の形に沿わせ、毛先は風に応じて動きます。頭と耳には肌の接平面、首、肩、襟、ヘッドセットには動きに追従する当たり判定を使います。隣り合う毛束が重なるのを抑え、拡大時はガイドごとに最大18本の繊維を描画します。杉浦と森下のもみあげは、それぞれのこめかみの形状に合わせています。森下の前髪は `floor-director.webp` の分け目と眉間の細い毛束を基に作り、頭頂ではヘッドバンドの内側に合わせて毛束を押さえます。
- 重力の向きは関節の姿勢に合わせてローカル座標へ変換します。ジャケットのボタンより下は左右の前身頃を別々に動かします。袖は鎖骨と上腕に沿わせ、腕を上げたときの袖山と脇を補正します。肘の前後では断面の向きを順に伝え、長袖の袖口は手首付近の肌を計測して合わせます。
- 腰の周囲では毎フレーム、身体に密着したインナー、ボトムス、シャツ、上着の順に断面を採取し、内側の服を突き抜けた頂点を外へ戻します。着座では股関節から膝までの軸を求め、裾を太ももに沿わせます。藤沢のスカートは腰を固定した一枚の布で、両脚を包む範囲を求めて膝やすねの貫通を抑えます。これらはリアルタイム用の近似で、任意の布同士や髪の毛一本ずつの総当たりの衝突、室内の気流の回り込みは扱いません。
- サブキャスターの標準衣装は水色の立ち襟ブラウス、チャコールの柄スカート、ベージュのパンプスです。提供された360度映像の正面・側面・背面を参照して `tools/news/presenter.py` の断面を決めました。藤沢の顔と髪の参照元はこの動画だけです。正面付近42コマから GNM の60点を求め、顔の色をフレーム間で位置合わせして `sub-skin.webp` に統合します。髪の左右と後頭部、スカートの織り柄も同じ動画から切り出します。単眼映像で見えない形状や肌の細部、素材の反射特性は推定です。
- 表情は GNM OpenXR Head から作った12種類の変形を合成します。口角とまばたきが独立し、頬、まぶた、歯を見せる上唇の動きを変えられます。確認画面の「表情と発声を再生」は9秒間の無音の見本です。通常放送の発話は音節テンポから推定し、ダンスでは動画に記録された顎、閉眼、口角の値を優先します。
- 手のひらの模様は、握っている各指を開いた基準姿勢で設定します。掌線と屈曲部のしわは指関節に追従し、手の甲と爪には描きません。しわの配置と深さは演者ごとに調整した近似です。
- スタジオの間接光はモニターの色、床、壁、天井からの光を球面調和関数で近似します。足元の接触影はかかととつま先の位置・高さに追従します。

`pnpm dev` で表示された URL の末尾に `/tools/news-review.html` を付けると、開発用の全周プレビューを開けます。ドラッグで視点を変え、「関節」「衣装」「上着」「髪」「マイク」「小物」で重なりを確認できます。被写体の選択で本番カメラにも切り替えられます。

森下の「立ち姿」「歩く」「椅子に座る・立つ」は手ぶらで始まります。「カンペを持つ」を切り替えると、ヘッドセットや名札を残したまま両腕の動きを比べられます。`?subject=AD&action=sit&time=1.5&paused=1&azimuth=55` で腰を下ろす途中を表示し、`&card=1` を付けると同じ姿勢でカンペを持ちます。

「衣装」を外すとインナー全体が見えます（`?subject=AnchorF&clothes=0`）。藤沢を選び、「衣装」をオン、「上着」をオフにして「衣装メッシュ」をオンにすると、ブラウスとスカートに変形中の三角形の辺を重ねて表示します（`?subject=AnchorF&jacket=0&clothWire=1`）。

「筋肉・皮下脂肪」では両方の変形を個別に切り替えられます。`?subject=AnchorF&action=raise&crop=collar&azimuth=327&play=1&tissueMap=1` で、骨格の動きに加わる変位をインナー上に色で示します。紺が0 mm、緑が1.5 mm、黄が3 mm、赤が4.5 mm以上です。各部の最大値と合成変位の最大値は別の頂点に現れることがあります。`tissue=1` で衣装を着たまま数値を表示し、`muscle=0` と `fat=0` でそれぞれの初期状態をオフにできます。

数値を再現するには `pnpm --filter @tainakanchu/roulette-web exec tsx tools/measureTissue.ts tissue-motion.csv` を実行します。圧縮後のモデルを読み、毎秒30コマで挙手・お辞儀・歩行を各3秒、着座から起立までを5.8秒、3人で計1,332コマ測ります。部位ごとの値は各変形の最大の寄与、合成最大は1頂点の移動量の最大値です。

「髪の表示」で仕上がり、メッシュ、土台、毛束、ガイド線、繊維の表示を切り替えられます。`?subject=AnchorF&action=turn&crop=head&hairView=mesh&wind=12&play=1` で強風下の首振りを確認できます。`newsAnchors.test.ts` は圧縮済みモデルの毛根と頭皮の距離が 0.10 mm 以内に収まり、首振りとお辞儀の間も固定されることを3人分検査します。

#### サブキャスターの顔と元動画の照合

提供された `announcer-tpose-360-ref-outfit-final.mp4` の477コマについて、`turn_angles.py` が左右の袖口と指先の間隔から回転角を推定します。正面付近では幅の変化が小さいため、両目・鼻・口の動きも追います。`measure_face.py` は元動画の (576, 28) から 134 × 134 px を切り出し、正面と斜めでは MediaPipe Face Landmarker の478点から各部の外接矩形を計算します。左右は画面基準です。横顔では背景との差から輪郭を取り、唇の合わせ目からあご先の輪郭が5 px 奥に入るまでの高さを測ります。髪で隠れた耳などは欠測にします。顔幅は約53 px で、拡大後の点や小数桁から実寸を推定することはできません。

全周プレビューの藤沢の T ポーズでは「動画の首と視線」を有効にすると、体の向きに合わせて頭と目を動かします。`newsTurntable.ts` のキーフレームには、顔の特徴点と投影位置の差から推定した頭の回転、目頭と目尻の中点から推定した虹彩の移動量を記録しています。両目が見えない区間は基本姿勢に戻します。URL に `&tracking=0` を付けると首と目を固定し、形状や光の影響を切り分けられます。発話やダンスは独自の表情と視線を使います。

`head_visibility.py` は顔と髪が光を遮る割合を別々に求めて頂点に保存します。幾何形状の傾きに応じて深度判定を調整し、平面が自分自身に影を落とす誤差を抑えます。口元は上下の唇の近さと開口量に応じて影の濃さを変えます。

再計測には [Face Landmarker のモデル](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task) を使います。スクリプトがモデルの SHA-256 を確認します。全周プレビューの `?subject=AnchorF&action=tpose&crop=head&time=0&elevation=-6&wind=0` で、動画から最初に復元した版と調整後の版の両方に `face-angles.json` の体の角度を度数で与えます。各版の正方形のレンダーをそれぞれ `before` と `after` に `000.jpg` から順に置きます。

```sh
uv run packages/web/tools/news/turn_angles.py announcer-tpose-360-ref-outfit-final.mp4 face-angles.json
uv run packages/web/tools/news/measure_face.py announcer-tpose-360-ref-outfit-final.mp4 ref.json --angles face-angles.json --model face_landmarker.task
uv run packages/web/tools/news/video_landmarks.py ref.json
uv run packages/web/tools/news/presenter_texture.py announcer-tpose-360-ref-outfit-final.mp4 ref.json packages/web/public/models/news/sub-skin.webp
uv run packages/web/tools/news/measure_face.py before before.json --angles face-angles.json --model face_landmarker.task
uv run packages/web/tools/news/measure_face.py after after.json --angles face-angles.json --model face_landmarker.task
uv run packages/web/tools/news/compare_face.py ref.json before.json after.json --align-by-frame --output comparison
uv run packages/web/tools/news/compare_appearance.py announcer-tpose-360-ref-outfit-final.mp4 after comparison/appearance.csv --landmarks ref.json
```

藤沢の体形は、胸郭、腰、ひざ、足首の位置を別々に確認します。ヒールで立つときは骨盤から足首までの前後差と足幅から脚の到達高を計算します。腰を曲げる `Waist` の影響度はインナー・ブラウス下端・スカートで共通です。腰帯の内側でブラウスを重ね、後ろのベンツは片側にだけ持ち出しを縫い付けています。

元動画と同じ大きさ、回転角、時刻の全身レンダーを2組用意すると、着衣時の輪郭を再計測できます。各組は `subject=AnchorF&action=tpose&crop=full&wind=0`、1280 × 720、24 fps の `000.jpg` から `476.jpg` です。顔の比較用の切り出し画像とは寸法が異なります。

```sh
uv run packages/web/tools/news/compare_figure.py announcer-tpose-360-ref-outfit-final.mp4 full-before full-after fit-errors.csv
```

青い身頃・濃色のスカート・膝下の外縁を元動画の画素座標のまま比較します。比較範囲は上からの行番号を0始まりで 226〜264、271〜285、291〜365、366〜507、529〜623 に固定し、袖や裾の切り替わりと靴を除外します。`edge_mae` は左右端、`width_mae` は幅、`centre_mae` は中央位置の平均絶対誤差です。脚は左右の外縁を測ります。回転角の推定誤差も含みます。服の内側の寸法は推定値です。

`compare_appearance.py` は顔の検出にかかわらず、後頭部も含めて477コマを計測します。元動画の頭部の内側を共通範囲とし、同じ位置での CIELAB 色差 ΔE76 と明度差をコマごとに平均します。連続コマに共通の画素では元動画と描画の明度変化量の差も記録します。回転によるずれも含むため、ちらつきだけを表す値ではありません。

`--landmarks ref.json` を指定すると、元動画の鼻筋6点（168、6、197、195、5、4）を通る横13画素の範囲も各コマで比較します。`bridge_luma_mae` は元動画とレンダーを同じ座標で測った輝度の平均絶対差です。8ビットRGBに係数 0.2126、0.7152、0.0722 を掛けて足し合わせます。元動画で顔を検出できなかったコマは空欄です。

正面画像を生成する前に、元動画の SHA-256 と、計測値から復元した座標が `presenter_points.json` と一致するか検査します。正面 ±7° の42コマで瞳を水平にそろえ、目・鼻・口の動きを補正し、画素ごとに外れ値を除いて平均します。前髪に隠れた肌は同じ顔の反対側を使って補い、鼻孔は陰影が重ならないよう頬の色を使って下地の影を弱めています。顔の3D形状を更新する場合は、その後に人物モデルを再生成します。

`--align-by-frame` は3系統のコマ番号の集合と座標系、部位の定義が一致し、元動画と修正後の角度が同じ場合に、修正前だけ旧角度での比較を許可します。今回は両版を同じ角度で描画し、比較データの両方に角度を記録しています。

`face-check.csv` は部位別の中心・幅・高さと元動画との差、`face-points.csv` は推定点の座標、`face-measurements.json` は全コマと集計値です。正面と左右の横顔の各 ±7° で、同じ番号の3画像すべてに対象部位がある場合だけ比較します。中心のずれには撮影位置のずれも含まれます。`newsAnchors.test.ts` ではカメラの影響を受けない圧縮後の形状で、鼻下からあご先の高さと、あごの裏から喉に向かう高低差を検査します。

フラグ使用時は両 CSV の末尾と JSON の各コマの `before.angle` に修正前の角度を残します。`summary.pooled` は新角度で正面 ±7° に入り、3系統で478点すべてを検出できたコマをまとめて集計します。各点の元動画との距離の中央値と90パーセンタイル、`boxParts` に列挙した17部位の中心距離の中央値と幅・高さの絶対誤差の中央値を、元動画の px 単位で示します。`summary.parts` の部位別中央値とは別に、各コマで測れた個々の点・矩形を1件ずつ数えます。

#### 出演者とスタジオの設定

「人物設定」には [newsCast.ts](packages/web/src/components/horse-race/scene/newsCast.ts) で定義した架空の日本人3人のプロフィールを表示します。杉浦直人（52歳・男性）が進行、藤沢真紀（29歳・女性アナウンサー）がレース解説、森下陸（27歳・男性）がフロア進行を担当します。呼吸やまばたきのタイミングにも人物ごとの設定を使います。

スタジオの設定は平均風速 0.6 m/s です。プレビューでは風速を 0〜12 m/s、風向を8方向から選べます。正面から見て左から吹く風が 0°、手前からが 90° です。「強弱をつける」で風の変動を、「突風」で一時的に風を強めたときの応答を確認できます。

体格の検証には産総研の [日本人人体寸法データベース1997-98](https://www.airc.aist.go.jp/dhrt/97-98/index.html) の公開統計を参照しました。肩峰など体表の計測点と骨格の回転中心は異なるため、統計値を参考に役ごとの関節位置を決めています。靴はリーガルの [01DR](https://www.regal.co.jp/shop/g/g01DRDFA____B____230/) と [F23R](https://www.regal.co.jp/shop/g/gF23RAH_____BL___220/) の写真を参考に形状を作りました。スーツは [Poly Haven のヘリンボーン](https://polyhaven.com/a/poly_wool_herringbone) を使い、型紙の織り方向に沿って染色、粗さ、凹凸を反映します。

「動作」で直立、挙手、歩行、椅子への着座と起立、お辞儀、左右の確認、原稿読み、説明、カンペ操作、重心移動を再生できます。「連続動作」はキャスターなら視線移動からお辞儀まで、ADならカンペ操作から重心移動までを繰り返します。「動きを再生」を外すと姿勢を止めて回り込めます。歩行は人物を追うカメラで床の目盛りを動かし、接地中の足の滑りを確認できます。本番では締めにお辞儀をして、ダンスのある回は椅子を引いて立ち上がり、机の左右を回って前に出ます。

カンペの文字はAGYが描いた184字分の筆跡から、平芯の黒マジックの太さと紙の凹凸に沿ったかすれを描きます。5言語の放送用定型文はすべて手書きです。自由入力で原画のない字は端末の書体で補います。紙の繊維と握りじわは凹凸マップを共有し、数字だけが変わる間は折れと擦れの位置を固定しています。

「カンペを持つ」はメイン、サブ、ADの3人に対応します。「紙面」に入力すると残り秒数の代わりに文面を表示し、空欄で秒数に戻ります。「本番・二人」では「カンペ」で持ち主を切り替えられます。本編側は `NewsWallInfo.cueCardHolder` に `main`、`sub`、`AD` のいずれかを渡します。省略時はADです。共通のスケッチブックは `news-equipment.glb` にあり、キャスターは各自の指の長さに合わせて表に4本の指、裏に親指を添えます。

| 確認内容                     | URL の末尾に付けるパラメーター                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| 映像と同じTポーズで一周      | `?subject=AnchorF&action=tpose&crop=full&orbit=1`                                         |
| 顔のアップで表情と発声を再生 | `?subject=AnchorF&action=stand&crop=head&expression=reel&play=1`                          |
| スカートの全周と風           | `?subject=AnchorF&action=stand&crop=full&wind=5&from=315&orbit=1`                         |
| 3人の人物設定                | `?subject=AnchorM&crop=bust&cast=1`                                                       |
| 風とネクタイ                 | `?subject=AnchorM&crop=collar&wind=6&from=315`                                            |
| パンツの織りと裾             | `?subject=AnchorM&crop=trousers&wind=4&azimuth=40`                                        |
| 着席時の上着と太もも         | `?subject=AnchorF&action=sit&jacket=1&crop=lap&time=2.8&paused=1&azimuth=40&elevation=10` |
| 襟とウールの質感             | `?subject=AnchorM&crop=collar&azimuth=29`                                                 |
| 挙手と指の関節               | `?subject=AD&action=raise&crop=hands&joints=1`                                            |
| 靴と裾                       | `?subject=AnchorF&crop=shoes&azimuth=40&elevation=19`                                     |
| 手を上げる                   | `?subject=AnchorM&action=raise&crop=bust&azimuth=24`                                      |
| 歩行と足の接地               | `?subject=AnchorM&action=walk&azimuth=65`                                                 |
| 着座と起立                   | `?subject=AnchorF&action=sit&azimuth=68`                                                  |
| ADの連続動作                 | `?subject=AD&action=sequence&crop=bust&orbit=1`                                           |
| メインの発話と髪             | `?subject=AnchorM&crop=head&play=1&talk=1`                                                |
| 立ち襟のブラウス             | `?subject=AnchorF&jacket=0&azimuth=30`                                                    |
| ADの全身とカンペの追従       | `?subject=AD&crop=full&joints=1&play=1&orbit=1`                                           |
| メインのカンペと両手         | `?subject=AnchorM&action=cue&crop=bust&play=1`                                            |
| サブのカンペの握り方         | `?subject=AnchorF&action=cue&crop=hands&azimuth=40&time=1.3&paused=1`                     |
| 本番の2人画面でサブが掲げる  | `?subject=twoShot&holder=sub&cueText=まもなく本番&paused=1`                               |
| 微笑みから大笑いまでの強さ   | `?subject=AD&crop=head&action=tpose&expression=laugh&strength=85&paused=1`                |
| 挙手中の手のひらと指先       | `?subject=AnchorF&action=raise&crop=hands&time=1.3&azimuth=20&paused=1`                   |

### スタジオダンスと動作データ

レース後のニュースは放送ごとに一度だけ抽選し、1/3 の確率でダンスを追加します。通常の締めの5秒のあとに、起立と歩行7.4秒、元映像の601コマ、最後のポーズ1.1秒が続きます。ADのカンペは通常の締めまでをカウントし、エンドカードと暗転は実際の終了時刻に合わせます。ADや動作データを締めまでに読み込めなければ通常の終了に戻ります。途中でスキップしても椅子、照明、モニターと3人の位置を復元します。

`/news-dance.html?ending` で抽選を待たずに締めから確認できます。`?ending&frame=150&pause` が立ち上がる直前、`?ending&frame=372&pause` がダンスの先頭です。

`/news-dance.html?wide&trio` で3人がそろう410コマ目から全景をループ再生します。`/news-dance.html` では最初からカメラの寄り引きも含めて再生します。`?frame=426&pause=1` で3人が映った状態から開始し、左右キーでコマ送り、スペースで再生・停止ができます。`?wide&bones` でカメラを固定し、骨格を重ねて確認できます。音声と参照映像はサイトに含めていません。

全周プレビューの `/tools/news-review.html?subject=AD&action=dance&crop=handsBoth&frame=515.25&paused=1` は、森下の両手がすれ違うところで止まります。ドラッグで回り込み、コマのスライダーを選んで左右キーで1/8コマずつ、画面の「−1」「+1」で1コマずつ動かせます。「左手・指」「右手・指」に切り替えると片手を追えます。

参照映像（MOTION / 05、864 × 1536、30 fps、601コマ）の下段の色別マーカーと上段の画を使います。Aを杉浦、Bを藤沢、Cを森下に割り当て、上段のマーカーを使ってカメラの移動とズームを推定します。各人で1点以上のマーカーを採用できたのは順に601、536、176コマです。奥行き、画面外の関節、顔や指が隠れた区間は姿勢推定、前後のフレームや他のダンサーの動作で補います。

- [dance.json](packages/web/public/models/news/dance.json) の `tracks` は各コマのカメラと3人分の14関節の平面座標です。`markerBits` と `poseModelBits` は `joints` の先頭を最下位ビットとし、マーカーと姿勢推定の採用を区別します。`details` は顔の向き、首の傾き、左右の手首と5指、口とまぶたの開閉量、口角の上がり具合を持ちます。`validBits` の 1、2、4 は頭、右手、左手の推定を採用したコマを示します。
- 3Dの動作は `pnpm --filter @tainakanchu/roulette-web exec tsx tools/exportDance.ts /tmp/dance-3d.json` で書き出せます。各コマに表示状態、全ボーンとカメラのワールド座標（メートル、Y軸が上）、回転（クォータニオン x, y, z, w）、カメラの垂直画角を保存します。
- 出力先の後に `--studio` を付けると、横長の放送（1920 × 1080）に合わせて藤沢の待機位置と森下の入場も含めます。各コマの `camera` で寄り引きを再現し、全景固定ならファイル先頭の `wideCamera` を全コマで使います。`visible` はモデルを表示する設定で、画面の外で待機中も真になります。どちらの形式も0コマ目はダンスの先頭です。
- 再抽出には元映像と、OpenMMLabの [RTMPose-m body7](https://download.openmmlab.com/mmpose/v1/projects/rtmposev1/onnx_sdk/rtmpose-m_simcc-body7_pt-body7_420e-256x192-e48f03d0_20230504.zip) と [RTMW-l](https://download.openmmlab.com/mmpose/v1/projects/rtmw/onnx_sdk/rtmw-dw-x-l_simcc-cocktail14_270e-384x288_20231122.zip) を展開した各 `end2end.onnx` を使います。リポジトリ直下で `uv run packages/web/tools/news/track_dance.py <元映像.mp4> packages/web/public/models/news/dance.json <body7/end2end.onnx> <rtmw/end2end.onnx>` を実行します。スクリプトはこの映像の画面配置に合わせており、推定モデルの SHA-256 を検証します。

### 競走馬モデルの WebGL / WebGPU 比較

競馬モードでは出走前の「風」で、馬場に合わせた自動設定、無風、平均6 m/sの向かい風・追い風・左右の横風を選べます。向きはゴール前の直線が基準です。風はときどき強まったり弱まったりしながら向きを変え、風下へ伝わります。パドックと本走のたてがみや尻尾、コースの旗・芝・樹冠、ダートの砂煙に反映されます。手動設定は共有URLにも含まれます。

「2016年皐月賞」では、発走時刻の15時40分に船橋観測点で記録された南南西の10分平均風速7.2 m/sを使います。ゲーム内の直線では追い風に近似しています。同じ観測区間の最大瞬間風速は15.5 m/sでした。[JRAのレース結果](https://www.jra.go.jp/datafile/seiseki/g1/satsuki/result/satsuki2016.html)・[気象庁の10分ごとの観測値](https://ds.data.jma.go.jp/stats/etrn/view/10min_a1.php?block_no=1236&day=17&month=04&prec_no=45&view=p1s&year=2016)

比較ページでは、競馬モードと同じ馬体と騎手のモデルを走らせます。8頭・1280 × 720 と18頭・2560 × 1440 の各条件で、カメラ、照明、描画解像度を固定します。どちらの描画方式でも標準の材質を使い、中継用の GLSL、影、ポストプロセス、録画は計測から外します。

```bash
pnpm --filter @tainakanchu/roulette-web exec vite build --mode benchmark
pnpm --filter @tainakanchu/roulette-web exec vite preview --mode benchmark
```

表示されたローカル URL の `/renderer-benchmark.html` を開き、同じ頭数で WebGL と WebGPU を順に選びます。現在の比較ページでは、両方式で平均6 m/sの同じ横風を使います。シェーダーの準備後に 2.5 秒ウォームアップし、続く 6 秒間の平均 FPS とフレーム間隔の 95 パーセンタイルを表示します。タブが非表示になった試行と、自動的に WebGL にフォールバックした WebGPU の試行は無効です。

#### 旧モデルの計測記録

以下は馬体と毛の描画を変更する前の記録です。現在の比較ページで計測するモデルとは条件が異なります。

2026-12-10 に Apple M2 Max、headless Chrome 158、three.js r187 で各条件を 3 回ずつ計測しました。通常設定ではすべて 60 FPS でした。下表は Chrome のフレームレート上限と VSync を解除したときの中央値です。WebGPU は Metal バックエンドを使用しました。

| 実モデルの描画条件 | WebGL 平均 FPS | WebGPU 平均 FPS | FPS 差 | p95 フレーム間隔（WebGL / WebGPU） |
| ------------------ | -------------: | --------------: | -----: | ---------------------------------: |
| 8 頭・1280 × 720   |         528.17 |          709.23 |   +34% |                       3.4 / 1.8 ms |
| 18 頭・2560 × 1440 |         429.15 |          313.42 |   −27% |                       3.8 / 4.1 ms |

18 頭・1440p では WebGL が優位でした。頭数と解像度は同時に変えており、差の原因は切り分けていません。観客・中継エフェクトを含む本編は当面 WebGL を使用します。

2026-12-11 に M2 Max の headless Chrome で、たてがみと前髪を専用シェーダー・毛束テクスチャに変更した影響を計測しました。同じ18頭・1440pで変更前後を交互に実行し、通常設定では両方式とも変更前後で60 FPSでした。上限とVSyncを解除した各3回の中央値は以下の通りです。

| 描画方式 | 変更前の FPS | 変更後の FPS | p95 フレーム間隔（前 → 後） |
| -------- | -----------: | -----------: | --------------------------: |
| WebGL    |       296.33 |       261.20 |                4.3 → 4.7 ms |
| WebGPU   |       252.79 |       226.07 |                5.2 → 5.8 ms |

当時のモデルでは、首のたてがみと前髪の各毛束を根元固定の5質点で表し、重力、走行風、首・頭の動きを1/60秒刻みで積分していました。首・頭の断面と騎手の胸・両手で衝突を解き、遠景では計算・描画する毛束を約4分の1に減らしました。近景に戻る毛束には、同じ側・同じ層で動いていた毛束の変位と速度を引き継ぎました。

2026-12-11 の物理化後の計測では、M2 Max・headless Chrome・18頭・2560 × 1440で、通常設定は WebGL と WebGPU がともに60.00 FPSでした。上限とVSyncを解除し、各6秒・3回の平均FPSの中央値を取ると、WebGL は105.28 FPS、WebGPU は78.74 FPSでした。この条件では本編のWebGLを継続します。

同日に毛の反射を調整し、平均6 m/sの横風が強弱と向きを変える条件で再計測しました。同じ18頭・1440p・通常設定で各6秒の平均は WebGL が60.00 FPS、WebGPU が59.84 FPS、p95フレーム間隔はともに16.80 msでした。

## 🤝 コントリビューション

バグ報告や機能要望は大歓迎です！プルリクエストもお待ちしています。

## 📝 ライセンス

[MIT](./LICENSE) © 2024 tainakanchu

## 🌈 作者より

「決められない...」そんな時の救世主になれれば幸いです。
楽しく使っていただけると嬉しいです！
