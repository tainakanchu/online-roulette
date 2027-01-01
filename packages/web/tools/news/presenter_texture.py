# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "opencv-python-headless==4.13.0.92"]
# ///
"""Bake the frontal WebGL texture from the supplied turntable and its landmarks."""

import argparse
import hashlib
import json
from pathlib import Path

import cv2 as cv
import numpy as np

from video_landmarks import FRAME_COUNT, VIDEO_SHA256, extract, frontal_frames, video_projection

WIDTH, HEIGHT = 864, 1152


def frontal_samples(video, measurements, marks):
    with video.open("rb") as source:
        wrong_source = hashlib.file_digest(source, "sha256").hexdigest() != VIDEO_SHA256
    if wrong_source:
        raise ValueError("Expected announcer-tpose-360-ref-outfit-final.mp4")
    different_fit = extract(measurements) != marks
    if different_fit:
        raise ValueError("Regenerate presenter_points.json with video_landmarks.py first")
    selected = {frame["id"]: frame["points"] for frame in frontal_frames(measurements)}
    capture = cv.VideoCapture(str(video))
    x, y, size = measurements["crop"]
    try:
        for index in range(FRAME_COUNT):
            ok, frame = capture.read()
            if not ok:
                raise ValueError(f"Missing source frame {index}")
            if index not in selected:
                continue
            points = np.asarray(selected[index])
            transform = video_projection(points)
            aligned = points @ transform[:, :2].T + transform[:, 2]
            yield frame[y : y + size, x : x + size].copy(), transform, aligned
    finally:
        capture.release()


def register(samples):
    # A single eye alignment doubles the lip line because the subject changes
    # expression during the turn. Interpolate residual motion on a coarse grid.
    anchors = [
        10,
        33,
        133,
        362,
        263,
        468,
        473,
        105,
        334,
        1,
        2,
        98,
        327,
        61,
        291,
        0,
        13,
        17,
        152,
        234,
        454,
        172,
        397,
        50,
        280,
    ]
    tracks = np.asarray([points[anchors] for _, _, points in samples])
    target = np.median(tracks, axis=0)
    grid = np.mgrid[0:HEIGHT:8, 0:WIDTH:8][::-1].reshape(2, -1).T + 3.5
    distance = np.square(grid[:, None] - target).sum(axis=2)
    weights = np.exp(-distance / (2 * 39**2))
    weights /= weights.sum(axis=1, keepdims=True) + 0.05
    yy, xx = np.mgrid[:HEIGHT, :WIDTH].astype(np.float32)
    for (frame, transform, _), positions in zip(samples, tracks, strict=True):
        delta = (weights @ (positions - target)).reshape(HEIGHT // 8, WIDTH // 8, 2)
        flow = cv.resize(delta.astype(np.float32), (WIDTH, HEIGHT), interpolation=cv.INTER_CUBIC)
        x, y = xx + flow[..., 0], yy + flow[..., 1]
        u, v = cv.invertAffineTransform(transform).astype(np.float32)
        yield cv.remap(
            frame,
            u[0] * x + u[1] * y + u[2],
            v[0] * x + v[1] * y + v[2],
            cv.INTER_LANCZOS4,
            borderMode=cv.BORDER_REPLICATE,
        )


def fuse(samples):
    stack = np.stack(list(register(samples)))
    # A trimmed mean suppresses occasional compression artifacts and moving
    # locks without giving a single video frame control over the mouth.
    trim = len(stack) // 5
    stack.partition([trim, len(stack) - trim], axis=0)
    return stack[trim:-trim].mean(axis=0, dtype=np.float32)


def remove_cast_shadows(atlas, marks):
    # Occluders have their own geometry. Reprojecting a second copy of the
    # fringe onto the temple leaves a fixed brown stripe during a head turn.
    y, x = np.mgrid[:HEIGHT, :WIDTH].astype(np.float32)
    left, right = marks[[36, 45], 0]
    width = right - left
    bridge = marks[27, 0]
    axis = (marks[36, 1] + marks[45, 1]) / 2
    reflected = cv.remap(atlas, 2 * bridge - x, y, cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
    shadow = np.clip((reflected[..., 2] - atlas[..., 2] - 14) / 64, 0, 1)
    shadow = cv.GaussianBlur(shadow, (0, 0), 9.0)
    temple = np.clip((bridge - x) / (0.22 * width), 0, 1) * np.clip(1 + (x - left) / (0.12 * width), 0, 1)
    temple *= np.clip((axis + 0.24 * width - y) / (0.13 * width), 0, 1)
    temple *= np.clip((y - axis + 0.42 * width) / (0.21 * width), 0, 1)
    # The only available estimate behind the hair is the other side of
    # this same face. Do not mirror the visible iris or eyelid.
    eye = np.exp(-(((x - marks[37:39, 0].mean()) / (0.16 * width)) ** 4 + ((y - axis) / (0.085 * width)) ** 4))
    lift = 0.82 * temple * shadow * (1 - eye)
    atlas += (reflected - atlas) * lift[..., None]
    # Only neutralize the baked underside. The actual nostril walls still
    # provide view-dependent occlusion, even in the two profile views.
    u = (x - marks[33, 0]) / (marks[35, 0] - marks[31, 0])
    v = (y - marks[33, 1]) / (marks[33, 1] - marks[30, 1])
    mask = np.exp(-((u / 0.57) ** 4 + ((v + 0.29) / 0.58) ** 4))
    cheeks = [
        atlas[int(marks[33, 1]) - 6 : int(marks[33, 1]) + 6, int(cx) - 6 : int(cx) + 6]
        for cx in [marks[39, 0] - 20, marks[42, 0] + 20]
    ]
    tint = np.median(np.concatenate(cheeks), axis=(0, 1))
    mask = cv.GaussianBlur(mask, (0, 0), 4.0)
    atlas += (tint - atlas) * (0.84 * mask)[..., None]
    # The compression loss at this face scale is largest on the lip line
    # and brows. Recover local luminance only, without sharpening chroma.
    luminance = cv.cvtColor(atlas, cv.COLOR_BGR2GRAY)
    detail = luminance - cv.GaussianBlur(luminance, (0, 0), 4.0)
    return atlas + np.clip(0.46 * detail, -7, 7)[..., None]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("measurements", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    marks = json.loads(Path(__file__).with_name("presenter_points.json").read_text())
    samples = list(frontal_samples(args.video, json.loads(args.measurements.read_text()), marks))
    atlas = remove_cast_shadows(fuse(samples), np.asarray(marks, dtype=np.float32))
    saved = cv.imwrite(
        str(args.output), np.clip(atlas.round(), 0, 255).astype(np.uint8), [cv.IMWRITE_WEBP_QUALITY, 101]
    )
    if not saved:
        raise OSError(args.output)


if __name__ == "__main__":
    main()
