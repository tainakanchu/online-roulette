# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Join three measure_face.py exports by frame and write the offline comparison."""

import argparse
import csv
import json
from math import dist
from pathlib import Path
from statistics import median, quantiles

VIEWS = ("ref", "before", "now")
PREVIEW = (
    0,
    45,
    66,
    85,
    99,
    106,
    108,
    110,
    118,
    136,
    218,
    290,
    306,
    318,
    323,
    324,
    329,
    340,
    352,
    376,
    404,
)
FRONT_DEGREES = 7
FIELDS = ("中心X", "中心Y", "幅", "高さ")
POINTS = {"profileNose", "profileMouth", "profileChin"}
BEFORE_ANGLE = "修正前の回転角 (度)"
# A span (e.g. pupil spacing) has no meaningful thickness. Keep it and
# occluded features in the per-part table, outside the pooled box errors.
BOX_PARTS = (
    "face",
    "jaw",
    "chin",
    "leftCheek",
    "rightCheek",
    "leftBrow",
    "rightBrow",
    "leftEye",
    "rightEye",
    "leftIris",
    "rightIris",
    "nose",
    "noseBridge",
    "noseTip",
    "mouth",
    "upperLip",
    "lowerLip",
)


def combine(paths, *, align_by_frame=False):
    sources = {
        view: json.loads(path.read_text(encoding="utf-8")) for view, path in zip(VIEWS, paths, strict=True)
    }
    reference = sources["ref"]
    metadata = {k: reference[k] for k in ("units", "crop", "origin", "labels", "indices")}
    frames = {
        item["id"]: {"id": item["id"], "angle": item["angle"], **dict.fromkeys(VIEWS)}
        for item in reference["frames"]
    }
    for view, source in sources.items():
        incompatible = any(source.get(key) != value for key, value in metadata.items())
        if incompatible:
            raise ValueError(f"Inconsistent coordinate system or part definitions in {view}")
        keep_angle = align_by_frame and view == "before"
        for item in source["frames"]:
            number = item["id"]
            frame = frames.get(number)
            mismatch = frame is None or frame[view] is not None
            if mismatch:
                raise ValueError(f"Unmatched or duplicate frame {number} in {view}")
            wrong_angle = not keep_angle and frame["angle"] != item["angle"]
            invalid_angle = align_by_frame and not 0 <= item["angle"] <= 360
            if wrong_angle or invalid_angle:
                raise ValueError(f"Unexpected angle at frame {number} in {view}")
            frame[view] = {k: v for k, v in item.items() if k not in ("id", "angle")}
            if keep_angle:
                frame[view]["angle"] = item["angle"]
        # Strict-angle mode also supports sparse preview exports.
        incomplete = align_by_frame and (
            len(source["frames"]) != len(frames) or source["coverage"]["total"] != len(frames)
        )
        if incomplete:
            raise ValueError(f"Incomplete frame set in {view}")
    return {
        **metadata,
        **({"alignedByFrame": True} if align_by_frame else {}),
        "views": {"ref": "元動画", "before": "3D修正前", "now": "3D修正後"},
        "coordinates": list(FIELDS),
        "pointOnly": sorted(POINTS),
        "coverage": reference["coverage"],
        "coverageByView": {key: source["coverage"] for key, source in sources.items()},
        "frames": list(frames.values()),
    }


def pooled_errors(selected):
    """Pool observations across matched frames before taking any quantiles."""
    common = [f for f in selected if all(len(f[v]["points"]) == 478 for v in VIEWS)]
    boxes = [(f, name) for f in common for name in BOX_PARTS if all(name in f[v]["parts"] for v in VIEWS)]
    result = {
        "frames": len(common),
        "pointCount": len(common) * 478,
        "boxCount": len(boxes),
        "boxParts": list(BOX_PARTS),
    }
    for view in ("before", "now"):
        distances = [
            dist(p, q) for f in common for p, q in zip(f["ref"]["points"], f[view]["points"], strict=True)
        ]
        pairs = [(f["ref"]["parts"][name], f[view]["parts"][name]) for f, name in boxes]
        result[view] = {
            "pointMedian": round(median(distances), 3) if distances else None,
            "pointP90": round(quantiles(distances, n=10, method="inclusive")[8], 3) if distances else None,
            "centerMedian": round(median(dist(p[:2], q[:2]) for p, q in pairs), 3) if pairs else None,
            "widthMedianAbsoluteError": round(median(abs(p[2] - q[2]) for p, q in pairs), 3) if pairs else None,
            "heightMedianAbsoluteError": round(median(abs(p[3] - q[3]) for p, q in pairs), 3)
            if pairs
            else None,
        }
    return result


def summarize(data, angle=0):
    # Synchronized samples prevent a detector failure on one view from shifting
    # that view's median towards a different range of head angles.
    selected = [
        f
        for f in data["frames"]
        if abs((f["angle"] - angle + 180) % 360 - 180) <= FRONT_DEGREES and all(f[v] for v in VIEWS)
    ]
    parts = {}
    for name in data["labels"]:
        paired = [f for f in selected if all(name in f[v]["parts"] for v in VIEWS)]
        if not paired:
            continue
        stats = {"count": len(paired)}
        for view in VIEWS:
            stats[view] = [
                round(median(f[view]["parts"][name][i] for f in paired), 3) for i in range(len(FIELDS))
            ]
            if view == "ref":
                continue
            stats[view + "MedianAbsoluteError"] = [
                round(
                    median(abs(f[view]["parts"][name][i] - f["ref"]["parts"][name][i]) for f in paired),
                    3,
                )
                for i in range(len(FIELDS))
            ]
        parts[name] = stats
    summary = {"angle": angle, "degrees": FRONT_DEGREES, "frames": len(selected), "parts": parts}
    aligned_front = angle == 0 and data.get("alignedByFrame")
    if aligned_front:
        summary["pooled"] = pooled_errors(selected)
    return summary


def export_csv(data, path):
    columns = ["コマ番号", "回転角 (度)", "部位ID", "部位"]
    for title in (*data["views"].values(), "修正前−元動画", "修正後−元動画"):
        columns.extend(f"{title} {field} (px)" for field in FIELDS)
    aligned = data.get("alignedByFrame")
    if aligned:
        columns.append(BEFORE_ANGLE)
    with path.open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow(columns)
        for frame in data["frames"]:
            for part, label in data["labels"].items():
                row = [frame["id"], frame["angle"], part, label]
                boxes = [frame[v]["parts"].get(part) if frame[v] else None for v in VIEWS]
                ref = boxes[0]
                for box in boxes[1:]:
                    diff = [round(m - r, 2) for m, r in zip(box, ref, strict=True)] if box and ref else None
                    boxes.append(diff)
                for box in boxes:
                    if box and part in POINTS:
                        box = [*box[:2], None, None]
                    row.extend(box or [None] * len(FIELDS))
                if aligned:
                    row.append(frame["before"]["angle"])
                writer.writerow(row)


def export_points(data, path):
    """Keep the model outputs, including inferred points, separate from the visible contour."""
    header = ["コマ番号", "回転角 (度)", "MediaPipe 点ID"]
    for title in data["views"].values():
        header.extend([f"{title} X (px)", f"{title} Y (px)"])
    aligned = data.get("alignedByFrame")
    if aligned:
        header.append(BEFORE_ANGLE)
    with path.open("w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow(header)
        for frame in data["frames"]:
            sets = [frame[v]["points"] if frame[v] else [] for v in VIEWS]
            for i in range(max(map(len, sets))):
                row = [frame["id"], frame["angle"], i]
                for points in sets:
                    row.extend(points[i] if i < len(points) else (None, None))
                if aligned:
                    row.append(frame["before"]["angle"])
                writer.writerow(row)


def encode(data):
    return json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for argument in ("reference", "before", "after"):
        parser.add_argument(argument, type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument(
        "--align-by-frame",
        action="store_true",
        help="Compare identical frame sets while preserving a different angle track for before only",
    )
    args = parser.parse_args()
    data = combine((args.reference, args.before, args.after), align_by_frame=args.align_by_frame)
    data["summary"] = summarize(data)
    data["profiles"] = [summarize(data, degrees) for degrees in (90, 270)]
    by_id = {frame["id"]: frame for frame in data["frames"]}
    preview = {k: data[k] for k in ("labels", "coverage", "summary", "profiles")}
    preview["frames"] = [by_id[i] for i in PREVIEW if i in by_id and all(by_id[i][v] for v in VIEWS)]
    args.output.mkdir(parents=True, exist_ok=True)
    export_csv(data, args.output / "face-check.csv")
    export_points(data, args.output / "face-points.csv")
    (args.output / "face-measurements.json").write_text(encode(data) + "\n", encoding="utf-8")
    (args.output / "face-check-data.js").write_text(
        "window.faceCheck=" + encode(preview) + ";\n", encoding="utf-8"
    )
    print(
        encode(
            {
                "frames": len(by_id),
                "preview": len(preview["frames"]),
                "front": data["summary"]["frames"],
            }
        )
    )


if __name__ == "__main__":
    main()
