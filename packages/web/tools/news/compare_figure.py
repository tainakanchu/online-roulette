# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "opencv-python-headless==4.13.0.92"]
# ///
"""Measure the clothed silhouette in the original full-frame turntable coordinates."""

import argparse
import csv
import hashlib
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from video_landmarks import FRAME_COUNT, VIDEO_SHA256

# Ignore the moving boundary between colours, the sleeve line and the shoes.
# The vertical intervals are fixed before comparing either model.
REGIONS = {"blouse": (226, 265), "belt": (271, 286), "hip": (291, 366), "skirt": (366, 508), "calf": (529, 624)}
TOP, BOTTOM = 225, 625
LEFT, RIGHT = 498, 782
ROWS = np.concatenate([np.arange(start, end) for start, end in REGIONS.values()])
MEASURES = ["edge_mae", "width_mae", "centre_mae"]


def outline(image):
    """Return the outer left and exclusive right x for each selected scanline."""
    invalid = image is None or image.shape != (720, 1280, 3)
    if invalid:
        raise ValueError("Expected an uncropped 1280×720 BGR frame")
    roi = image[TOP:BOTTOM, LEFT:RIGHT].astype(np.int16)
    blue, green, red = roi.transpose(2, 0, 1)
    dark = (green < 125) & (red < 134) & (blue < 144)
    fabric = (blue - red > 12) | (green < 129)
    calf = (red - blue > 19) & (green < 174)
    mask = dark.copy()
    mask[: 282 - TOP] = fabric[: 282 - TOP]
    mask[514 - TOP :] |= calf[514 - TOP :]
    clean = cv.morphologyEx(mask.astype(np.uint8), cv.MORPH_OPEN, np.ones((2, 3), np.uint8), anchor=(1, 0))
    selected = clean[ROWS - TOP]
    valid = selected.any(axis=1) & ~selected[:, [0, -1]].any(axis=1)
    if not valid.all():
        raise ValueError(f"Missing or clipped silhouette at row {ROWS[~valid][0]}")
    left = LEFT + selected.argmax(axis=1)
    right = RIGHT - selected[:, ::-1].argmax(axis=1)
    return np.column_stack((left, right))


def errors(reference, model):
    # Measuring width alone hides an entire body section drifting backwards.
    delta = model - reference
    return np.column_stack((np.abs(delta).mean(1), np.abs(delta[:, 1] - delta[:, 0]), np.abs(delta.mean(1))))


def measure(video, folders):
    valid = hashlib.sha256(video.read_bytes()).hexdigest() == VIDEO_SHA256
    if not valid:
        raise ValueError("Expected the original 477-frame announcer video")
    stream = cv.VideoCapture(str(video))
    try:
        for i in range(FRAME_COUNT):
            ok, frame = stream.read()
            if not ok:
                raise ValueError(f"Short reference video at frame {i}")
            ref = outline(frame)
            result = []
            for directory in folders:
                path = directory / f"{i:03}.jpg"
                try:
                    result.append(errors(ref, outline(cv.imread(str(path)))))
                except ValueError as exc:
                    raise ValueError(f"{path} — {exc}") from exc
            yield np.hstack(result)
    finally:
        stream.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("video", "before", "after", "csv"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    data = np.array(list(measure(args.video, [args.before, args.after])))
    names = [f"{version}_{metric}" for version in ("before", "after") for metric in MEASURES]
    ranges = {**REGIONS, "all": (TOP, BOTTOM)}
    summary = {}
    with args.csv.open("w", encoding="utf-8-sig", newline="") as output:
        writer = csv.writer(output)
        writer.writerow(["frame", "region", "rows", *names])
        for part, (start, end) in ranges.items():
            selected = (ROWS >= start) & (ROWS < end)
            means = data[:, selected].mean(axis=1)
            summary[part] = dict(zip(names, means.mean(axis=0).round(4).tolist(), strict=True))
            for i, row in enumerate(means):
                writer.writerow([i, part, int(selected.sum()), *row.round(4)])
    print(json.dumps({"frames": len(data), "rows": len(ROWS), "pixels": summary}))


if __name__ == "__main__":
    main()
