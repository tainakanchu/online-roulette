# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "opencv-python-headless==4.13.0.92"]
# ///
"""Compare a square head render sequence with the full turn, including the back of the head."""

import argparse
import csv
import hashlib
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from video_landmarks import FRAME_COUNT, VIDEO_SHA256

SIZE = 134
COLUMNS = ["frame", "pixels", "delta_e76", "abs_lightness", "lightness_bias", "temporal_lightness_error"]


def head_mask(source):
    # Use the reference alone. Intersection with the render would reward a missing lock of hair.
    pixels = source.astype(np.float32)
    background = pixels[:, :6].mean(axis=1, keepdims=True)
    contrast = np.linalg.norm(pixels - background, axis=2)
    y, x = np.indices(contrast.shape)
    foreground = (contrast > 0.44 * 86) & (y >= 22) & (y < 111)
    # Dark and bright strands can straddle the background luminance. Fill each scanline
    # before removing the two-pixel fringe most susceptible to background bleed.
    left = np.logical_and.accumulate(~foreground, axis=1)
    right = np.logical_and.accumulate(~foreground[:, ::-1], axis=1)[:, ::-1]
    inside = ~(left | right) & (x >= 6) & (x < SIZE - 6)
    return cv.erode(inside.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)


def compare(source, rendered, previous=None):
    mask = head_mask(source)
    empty = not mask.any()
    if empty:
        raise ValueError("No head visible in the reference crop")
    # Convert floating-point sRGB; the uint8 OpenCV variant scales L* to 255.
    ref = cv.cvtColor(source.astype(np.float32) / 255, cv.COLOR_BGR2Lab)
    image = cv.resize(rendered, (SIZE, SIZE), interpolation=cv.INTER_AREA)
    difference = cv.cvtColor(image.astype(np.float32) / 255, cv.COLOR_BGR2Lab) - ref
    lightness = difference[..., 0]
    temporal_error = None
    if previous is not None:
        last_mask, last_lightness = previous
        both = last_mask & mask
        if both.any():
            temporal_error = float(np.abs(lightness[both] - last_lightness[both]).mean())
    row = [
        int(mask.sum()),
        float(np.linalg.norm(difference[mask], axis=1).mean()),
        float(np.abs(lightness[mask]).mean()),
        float(lightness[mask].mean()),
        temporal_error,
    ]
    return row, (mask, lightness)


def bridge_error(source, rendered, points):
    """Sample 13 pixels across each of the six positions along the reference bridge."""
    missing = len(points) == 0
    if missing:
        return None
    # Fitting a separate axis to the render would hide lateral or vertical drift.
    sites = np.asarray(points, dtype=np.float32)[[168, 6, 197, 195, 5, 4]]
    grid = sites[:, None, :] - 0.5
    samples = grid + np.column_stack((np.arange(-6, 7), np.zeros(13))).astype(np.float32)
    outside = not np.all((samples >= 0) & (samples <= SIZE - 1))
    if outside:
        return None

    def luma(image):
        band = cv.remap(image, samples, None, cv.INTER_LINEAR)
        return band @ np.array([0.0722, 0.7152, 0.2126])

    render = cv.resize(rendered, (SIZE, SIZE), interpolation=cv.INTER_AREA)
    return float(np.mean(np.abs(luma(source) - luma(render))))


def evaluate(video, folder, landmarks=None):
    with video.open("rb") as file:
        wrong_source = hashlib.file_digest(file, "sha256").hexdigest() != VIDEO_SHA256
    if wrong_source:
        raise ValueError("Expected announcer-tpose-360-ref-outfit-final.mp4")
    measure_bridge = landmarks is not None
    if measure_bridge:
        data = json.loads(landmarks.read_text(encoding="utf-8"))
        frames = data["frames"]
        valid = (
            data.get("sourceSha256") == VIDEO_SHA256
            and data.get("crop") == [576, 28, SIZE]
            and [entry["id"] for entry in frames] == list(range(FRAME_COUNT))
        )
        if not valid:
            raise ValueError("Expected a complete measure_face.py export from the reference clip")
    capture = cv.VideoCapture(str(video))
    rows = []
    previous = None
    try:
        for index in range(FRAME_COUNT):
            ok, frame = capture.read()
            file = folder / f"{index:03}.jpg"
            rendered = cv.imread(str(file))
            invalid = not ok or rendered is None or rendered.shape[0] != rendered.shape[1]
            if invalid:
                raise ValueError(f"Expected video frame and square WebGL render at {file}")
            crop = frame[28 : 28 + SIZE, 576 : 576 + SIZE]
            row, previous = compare(crop, rendered, previous)
            if measure_bridge:
                row.append(bridge_error(crop, rendered, frames[index]["points"]))
            rows.append([index, *row])
    finally:
        capture.release()
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("csv", type=Path)
    parser.add_argument("--landmarks", type=Path, help="Reference measure_face.py JSON for nasal bridge luma")
    args = parser.parse_args()
    rows = evaluate(args.video, args.folder, args.landmarks)
    with args.csv.open("w", newline="", encoding="utf-8") as output:
        writer = csv.writer(output)
        writer.writerow([*COLUMNS, "bridge_luma_mae"] if args.landmarks else COLUMNS)
        writer.writerows(rows)


if __name__ == "__main__":
    main()
