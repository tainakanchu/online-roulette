# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "opencv-python-headless==4.13.0.92", "scipy==1.16.3"]
# ///
"""Recover a single yaw per frame from the 24 fps announcer T-pose reference."""

import argparse
import json
from itertools import pairwise
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.ndimage import gaussian_filter1d


def measure(video):
    capture = cv.VideoCapture(str(video))
    spans, faces = [], []
    try:
        for i in range(477):
            ok, frame = capture.read()
            invalid = not ok or frame.shape[:2] != (720, 1280)
            if invalid:
                raise ValueError(f"Expected a 1280 x 720 reference image at frame {i}")
            b, g, r = cv.split(frame[147:212].astype(np.int16))
            cuff = (b - r > 24) & (g - r > 8) & (b > 80)
            hand = (r - b > 23) & (r > 124)
            wrists = np.flatnonzero(cuff.sum(axis=0) > 6)
            fingers = np.flatnonzero(hand.sum(axis=0) > 4)
            no_cuffs = wrists.size == 0
            if no_cuffs:
                raise ValueError(f"Cannot locate the T-pose arms at frame {i}")
            spans.append([np.ptp(wrists), np.ptp(fingers) if fingers.size else 0])
            faces.append(cv.cvtColor(frame[28:162, 576:710], cv.COLOR_BGR2GRAY))
        extra, _ = capture.read()
        if extra:
            raise ValueError("Expected 477 reference frames")
    finally:
        capture.release()
    return np.array(spans, dtype=float), faces


def frontal_yaw(faces, projection):
    # At full extension a pixel of cuff-width noise can imply several degrees.
    # Track both eyes, nose and lips from the nearest frontal frame instead.
    points = np.array([[50, 64], [76, 64], [64, 79], [64, 91]], np.float32)
    offset = [0.0]
    for prev, curr in pairwise(faces):
        next_points, status, _ = cv.calcOpticalFlowPyrLK(prev, curr, points, None, winSize=(19, 19), maxLevel=2)
        lost = not status.all()
        if lost:
            raise ValueError("Lost a frontal optical flow track")
        offset.append(offset[-1] + np.mean(next_points[:, 0] - points[:, 0]))
        points = next_points
    # Calibrate x = radius * sin(yaw) separately at each end of the clip,
    # where both the foreshortening and the facial features are measurable.
    overlap = (projection >= 15) & (projection <= 25)
    offset = np.array(offset)
    radius = np.median(offset[overlap] / np.sin(np.radians(projection[overlap])))
    return np.degrees(np.arcsin(np.clip(offset / radius, 0, 1)))


def blend(a, b, weight):
    t = np.clip(weight, 0, 1)
    return a + (b - a) * t**2 * (3 - 2 * t)


def estimate(spans, faces):
    smooth = gaussian_filter1d(spans, 1.4, axis=0)
    cuffs = smooth[:, 0]
    back = 160 + np.argmax(cuffs[160:255])
    left = np.argmin(cuffs[:back])
    right = back + np.argmin(cuffs[back:])
    # Each sleeve minimum covers a plateau while a hand hides the other.
    # Their separation gives a half-turn. Centre it on the back maximum.
    quarter = (right - left) / 2
    frame = np.arange(len(spans))
    phase = (frame - back) * 90 / quarter
    front = np.abs(phase) > 90
    reference = np.where((frame < back)[:, None], smooth[0], smooth[-1])
    full = np.where(front[:, None], reference, smooth[back])
    # A single visible hand can be narrower than the sleeve. Reject those
    # measurements before smoothing so they don't bleed into adjacent frames.
    cuff, hand = (spans / full).T
    both_visible = spans[:, 1] > spans[:, 0]
    cosine = gaussian_filter1d(np.where(both_visible, (cuff + hand) / 2, cuff), 1.4)
    yaw = np.degrees(np.arccos(np.clip(cosine, 0, 1)))

    for edge in (slice(0, left), slice(None, right, -1)):
        # Stop before the far eye disappears behind the bridge of the nose.
        count = np.argmax(yaw[edge] > 30)
        arm = yaw[edge][:count]
        flow = frontal_yaw(faces[edge][:count], arm)
        arm[:] = blend(flow, arm, (arm - 12) / 13)

    observed = np.where(front, 180 - yaw, yaw)
    # Use the central rotation rate only at the two self-occlusions and
    # near the back maximum. The final approach to the front slows down.
    side = np.abs(np.abs(phase) - 90)
    weight = np.minimum((side - 10) / 30, (np.abs(phase) - 10) / 20)
    angle = 180 + np.sign(phase) * blend(np.abs(phase), observed, weight)
    padded = np.pad(angle, 8, mode="reflect", reflect_type="odd")
    return gaussian_filter1d(padded, 2)[8:-8].round(3)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    angles = estimate(*measure(args.video))
    valid = angles[0] == 0 and angles[-1] == 360 and np.all(np.diff(angles) > 0)
    if not valid:
        raise ValueError("Could not resolve a continuous 0 to 360 degree turn")
    args.output.write_text(json.dumps(angles.tolist()) + "\n")


if __name__ == "__main__":
    main()
