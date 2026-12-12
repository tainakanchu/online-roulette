# /// script
# requires-python = ">=3.11"
# dependencies = ["mapbox-vector-tile==2.2.0", "shapely==2.1.2"]
# ///
"""国土地理院最適化ベクトルタイルの建築物と道路中心線を中山の走路座標に変換する。

uv run --exclude-newer 2026-11-01 packages/web/tools/bake_nakayama.py
再実行時は第1引数に既存の z16 タイルのディレクトリを指定できる。
出典・加工内容は public/licenses/nakayama.md を参照。
"""

import json
import math
import sys
from collections import defaultdict
from itertools import pairwise
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlretrieve

import mapbox_vector_tile
from shapely import affinity, get_parts, union_all
from shapely.geometry import box, shape

SOURCE = "https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/16"
DEST = (
    Path(__file__).resolve().parents[1]
    / "src/components/horse-race/scene/nakayama.json"
)
EXTENT = box(-485, -510, 785, 745)
# 地理院の全国最新写真 Z18 (232986,103185) 左上基準。ゴール付近の芝中央とホーム直線の向き。
ORIGIN = (667, 355)
BEARING = math.radians(15.25)
METRES = 40075016.69 * math.cos(math.radians(35.725)) / (256 * 2**18)


def world(x, y, size):
    s, c = METRES * math.sin(BEARING), METRES * math.cos(BEARING)
    u, v = (4 * x - 232986) * 256 - ORIGIN[0], (4 * y - 103185) * 256 - ORIGIN[1]
    k = 1024 / size
    return [s * k, -c * k, c * k, s * k, 260 + u * s - v * c, u * c + v * s]


def features(cache):
    buildings = defaultdict(list)
    streets = defaultdict(list)
    for x in range(58245, 58250):
        for y in range(25795, 25800):
            file = cache / f"{x}-{y}.pbf"
            if not file.exists():
                urlretrieve(f"{SOURCE}/{x}/{y}.pbf", file)
            tile = mapbox_vector_tile.decode(
                file.read_bytes(), default_options={"y_coord_down": True}
            )
            for name in ("BldA", "RdCL"):
                layer = tile.get(name)
                if not layer:
                    continue
                size = layer["extent"]
                transform = world(x, y, size)
                for feature in layer["features"]:
                    attr = feature["properties"]
                    # 隣のタイルに重複するバッファを除く。切断された建物は後で接合する。
                    geom = shape(feature["geometry"]).intersection(
                        box(0, 0, size, size)
                    )
                    item = affinity.affine_transform(geom, transform)
                    if not EXTENT.intersects(item):
                        continue
                    code = attr["vt_code"]
                    if name == "BldA":
                        buildings[code].append(item)
                    elif code == 2701:
                        width = {
                            "3m未満": 2.5,
                            "3m-5.5m未満": 4,
                            "5.5m-13m未満": 7,
                        }.get(attr["vt_rnkwidth"], 13)
                        streets[
                            max(width, 12 if attr["vt_rdctg"] == "都道府県道" else 0)
                        ].append(item)
    return buildings, streets


def footprint(poly, code):
    # スタンド、中央門、検量室と馬場内は別途、写真を基に各棟を造形する。
    x, z = poly.centroid.coords[0]
    in_course = -220 < x < 530 and -20 < z < 365
    outer_course = 0 < x < 420 and 365 <= z < 430
    in_stand = -75 < x < 335 and -160 < z <= -20
    central_gate = -80 < x < 160 and -218 < z < -135
    weighing_room = 340 < x < 435 and -80 < z < -20
    modeled_separately = (
        in_course or outer_course or in_stand or central_gate or weighing_room
    )
    if modeled_separately:
        return None
    # 凸包の各辺を軸にした最小外接矩形。ほぼ平行な辺を含むタイル境界でも
    # 辺同士の交点を使わず、正射影だけで棟の向きと奥行きを求める。
    hull = list(poly.convex_hull.exterior.coords)
    candidates = []
    for (ax, az), (bx, bz) in pairwise(hull):
        yaw = math.atan2(az - bz, bx - ax)
        c, s = math.cos(yaw), math.sin(yaw)
        along = [px * c - pz * s for px, pz in hull]
        across = [px * s + pz * c for px, pz in hull]
        w, d = max(along) - min(along), max(across) - min(across)
        u, v = (max(along) + min(along)) / 2, (max(across) + min(across)) / 2
        candidates.append((w * d, w, d, yaw, u * c + v * s, v * c - u * s))
    area, w, d, yaw, x, z = min(candidates)
    if w < d:
        w, d = d, w
        yaw += math.pi / 2
    k = math.sqrt(poly.area / area)
    return [
        round(x, 1),
        round(z, 1),
        round(w * k, 1),
        round(d * k, 1),
        round(math.degrees(yaw) % 180, 1),
        code,
    ]


def bake(cache):
    buildings, streets = features(cache)
    blocks, roads = [], []
    for code, parts in buildings.items():
        for poly in get_parts(union_all(parts, grid_size=0.1)):
            if poly.area < 21 or poly.geom_type != "Polygon":
                continue
            item = footprint(poly, code)
            if item:
                blocks.append(item)
    for width, parts in streets.items():
        for line in get_parts(union_all(parts, grid_size=0.1)):
            if line.length < 1:
                continue
            # 芝1600mの引込線は模式図から起こしたため、先端に接する細街路を省く。
            if line.intersects(box(492, 40, 521, 95)):
                continue
            points = [round(n, 1) for p in line.simplify(0.7).coords for n in p]
            roads.append([width, *points])
    result = {"buildings": sorted(blocks), "roads": sorted(roads)}
    DEST.write_text(json.dumps(result, separators=(",", ":")) + "\n")
    print(f"{len(blocks)} buildings, {len(roads)} road sections")


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        bake(Path(sys.argv[1] if len(sys.argv) > 1 else folder))
