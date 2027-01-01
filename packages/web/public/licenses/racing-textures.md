# 観客と馬の画像素材

次の5点は競馬モード用に OpenAI の画像生成ツール（Codex の `image_gen`）で作成し、`cwebp` で WebP に変換した画像です。観客は架空の人物です。

| ファイル（`textures/race/` 内） | 内容 |
| --- | --- |
| `stand-portraits.webp` | 観客の顔を並べた画像 |
| `stand-supporter-faces.webp` | `stand-portraits.webp` をもとに生成した応援中の表情 |
| `stand-supporters.webp` | スタンドで応援する観客の全身 |
| `thoroughbred-coat.webp` | 競走馬の胴体の毛並み |
| `thoroughbred-neck.webp` | 競走馬の首の毛並み |

この5点は本プロジェクトの [MIT ライセンス](https://github.com/tainakanchu/online-roulette/blob/master/LICENSE) で配布します。

## ニュースの出演者

メインキャスターとADの正面の肌（`main-skin.webp`、`ad-skin.webp`）および側面・背面（`main-views.webp`、`ad-views.webp`）には、架空の人物の参考画像をもとに AGY で生成したテクスチャを使用しています。

藤沢真紀（29歳）のモデリング資料は提供動画 `announcer-tpose-360-ref-outfit-final.mp4` です。`sub-skin.webp` は `tools/news/presenter_texture.py` で同動画の正面付近42コマを位置合わせし、統合した顔のテクスチャです。前髪の影は同じ顔の対側から補い、鼻の下の影は頬の色から補正しています。`sub-views.webp` は同動画の110、218、323フレーム目（先頭を0とする）の左右と背面、`jacquard.webp` は同動画のスカートを8方向から各9コマずつ位置合わせし、全周に展開した生地の濃淡です。`tools/news/jacquard.py` で元動画の陰影を抑え、撮影解像度より細かな糸の交差を手続き的に補いました。これらの素材は GNM のライセンス対象外です。

出演者の形状は [Google GNM](https://github.com/google/GNM) の Body と OpenXR Head をもとに、体格、姿勢、表情、UV、衣装を本作用に調整しています。[配布元のライセンス](GNM.txt) を同梱しています。

スーツの生地には Poly Haven の [Poly Wool Herringbone](https://polyhaven.com/a/poly_wool_herringbone)（撮影 colormass、処理 Rico Cilliers、[CC0](https://polyhaven.com/license)）を使用しています。`wool-diff.webp`、`wool-nor_gl.webp`、`wool-rough.webp` は配布元の 1K JPEG を同解像度で `cwebp -m 6 -sharp_yuv` により変換しました。色・法線・粗さの順で品質は 87、92、80 です。
