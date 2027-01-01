# /// script
# requires-python = ">=3.12"
# dependencies = ["opencv-python-headless==4.13.0.92","numpy==2.3.5","scipy==1.16.3"]
# ///
"""Extract the 14 annotated joints and camera of MOTION / 05 without redistributing the video."""

import argparse
import hashlib
import json
from functools import cache
from itertools import product
from math import hypot
from pathlib import Path

import cv2 as cv
import numpy as np
from scipy.ndimage import gaussian_filter1d, median_filter


@cache
def mark(r, inside, border=2):
    size = int(r + border)
    y, x = np.mgrid[-size : size + 1, -size : size + 1]
    d = np.hypot(y, x)
    return (np.clip(r + 0.5 - d, 0, 1) * np.clip(d - inside + 0.5, 0, 1)).astype("float32")


def scores(im, radius, hole, border=2):
    template = mark(radius, hole, border)
    margin = template.shape[0] // 2
    match = cv.matchTemplate(im, template, cv.TM_CCOEFF_NORMED)
    return cv.copyMakeBorder(match, margin, margin, margin, margin, cv.BORDER_CONSTANT)


def peaks(field, x0, y0, x1, y1, n=1, low=0.25):
    x0, y0 = max(int(x0), 0), max(int(y0), 0)
    region = field[y0 : int(y1), x0 : int(x1)]
    if region.size == 0:
        return []
    if n == 1:
        _, s, _, (x, y) = cv.minMaxLoc(region)
        return [(x + x0, y + y0, s)]
    y, x = np.nonzero((region >= low) & (region == cv.dilate(region, np.ones((7, 7), "uint8"))))
    ranking = region[y, x].argsort()[::-1][:n]
    return [(int(x[i] + x0), int(y[i] + y0), float(region[y[i], x[i]])) for i in ranking]


def line_support(im, a, b):
    # Both ends have a black outline around a round dot.
    vx, vy = b[0] - a[0], b[1] - a[1]
    length = hypot(vx, vy)
    if length < 13:
        return 0.8
    n = int((length - 12) / 2) + 3
    covered = sum(
        im[round(a[1] + t * vy), round(a[0] + t * vx)]
        for t in ((6 + (length - 12) * i / (n - 1)) / length for i in range(n))
    )
    return float(covered / n)


def pair(im, dots, center, dx, dy, span, spread):
    x, y = center
    sides = [[p for p in dots if 7 < side * (p[0] - x) < dx * 1.5 and abs(p[1] - y) < dy] for side in [-1, 1]]

    def score(a, b):
        ax, ay, ca = a
        bx, by, cb = b
        err = (
            ((ax + bx - 2 * x) / 22) ** 2
            + ((ay + by - 2 * y) / 10) ** 2
            + ((bx - ax - span) / spread) ** 2
            + ((ay - by) / 13) ** 2
        )
        return ca + cb + 0.58 * line_support(im, a, b) - 0.24 * err

    return max(
        product(*sides), key=lambda q: score(*q), default=((int(x - dx), int(y), 0), (int(x + dx), int(y), 0))
    )


def arm_candidates(im, joint, shoulder, side, used, core):
    sx, sy = shoulder[:2]
    points = [p for p in joint if p not in used and p[1] > sy - 12 and -57 < (p[0] - sx) * side < 74]
    choices = []
    for a in points:
        x, y, ca = a
        upper = hypot(x - sx, y - sy)
        if not 12 < upper < 59 or y < sy + 5 or (x - sx) * side < -20:
            continue
        base = (
            ca * 2.4
            + 0.65 * (ca > 0.815)
            + 1.7 * line_support(im, shoulder, a)
            - 0.35 * ((upper - 39) / 16) ** 2
        )
        for b in points:
            if a == b:
                continue
            u, v, cb = b
            lower = hypot(u - x, v - y)
            if not 5 < lower <= 57:
                continue
            # Dashes on an upper arm should never be interpreted as its wrist.
            back = ((x - u) * (x - sx) + (y - v) * (y - sy)) / (upper * lower)
            if back > 0.91 and cb < 0.84:
                continue
            if hypot(u - sx, v - sy) < 12 and cb < 0.83:
                continue
            score = (
                base
                + 2.15 * cb
                + 1.9 * line_support(im, a, b)
                + 0.42 * (cb > 0.865)
                + 0.19 * (ca > 0.85)
                - 0.14 * ((lower - 30) / 20) ** 2
            )
            score -= 0.15 * max(0, lower - 48) / 7
            if v > core[1] + 20:
                score -= 0.4
            choices.append((score, a, b))
    if not choices:
        return [(0.0, (int(sx + side * 9), sy + 40, 0), (int(sx + side * 6), sy + 63, 0))]
    return sorted(choices, reverse=True)[:12]


def panel(src):
    im = np.clip((src.max(2).astype("float32") - 82) / 121, 0, 1)
    if im.sum() < 370:
        return None
    head = peaks(scores(im[:110], 14.5, 9.1, 3), 45, 16, 249, 92)[0]
    core = peaks(scores(im[:205], 7.5, 2.7), 55, 108, 230, 183)[0]
    if max(head[2], core[2]) < 0.5:
        return None
    x, y, _ = core
    dot = scores(im[:205], 3.4, 0)
    joint = peaks(dot, 25, 45, 269, y + 24, 28, 0.57)
    neck = (head[0] * 0.68 + x * 0.32, head[1] * 0.62 + y * 0.38)
    shoulders = pair(im, joint, neck, 31, 17, 53, 28)
    hips = pair(im, joint, (x, y + 13), 17, 12, 31, 11)
    arms = [arm_candidates(im, joint, a, d, shoulders + hips, core) for a, d in zip(shoulders, (-1, 1))]
    knee = scores(im[159:251], 8.5, 3.3)
    foot = scores(im[201:299], 4.6, 0)

    def legs(field, offset, y0):
        pts = peaks(field, 26, y0, 261, 292, 6, 0.29)
        if not pts:
            return [(113, offset + 30, 0), (173, offset + 30, 0)]
        a = pts[0]
        b = next((p for p in pts[1:] if abs(p[0] - a[0]) >= 11), (144, 30, 0))
        return sorted([(p[0], p[1] + offset, p[2]) for p in (a, b)])

    knees = legs(knee, 159, 20)
    ankles = legs(foot, 201, 26)
    return [head, core, *shoulders, *([None] * 4), *hips, *knees, *ankles], arms


def arm_path(track, side):
    # Viterbi chooses the same branch through a brief overlap of wrist and elbow.
    costs = []
    links = []
    prev = None
    for data in track:
        now = data[1][side]
        quality = np.array([v[0] for v in now])
        xy = np.array([[a[0], a[1], b[0], b[1]] for _, a, b in now])
        if prev is not None:
            delta = xy[:, None, :] - prev[None, :, :]
            penalty = (
                np.linalg.norm(delta[:, :, :2], axis=2) * 0.047
                + np.linalg.norm(delta[:, :, 2:], axis=2) * 0.018
            )
            score = costs[-1][None, :] - penalty
            quality += score.max(axis=1)
            links.append(score.argmax(axis=1))
        costs.append(quality)
        prev = xy
    index = costs[-1].argmax()
    for f in reversed(range(len(track))):
        part, arms = track[f]
        _, part[4 + side], part[6 + side] = arms[side][index]
        if f > 0:
            index = links[f - 1][index]


def read_tracks(frames):
    result = np.full((len(frames), 3, 14, 3), np.nan)
    for k in range(3):
        panels = [panel(im[:, k * 288 : (k + 1) * 288]) for im in frames]
        valid = [v for v in panels if v is not None]
        for side in range(2):
            arm_path(valid, side)
        for i, frame in enumerate(panels):
            if frame is not None:
                result[i, k] = np.array(frame[0])
    return result


def camera_marks(image, frame):
    b, g, r = cv.split(image.astype("float32"))
    channels = (np.minimum(g - r, b - r), np.minimum(r - b, g - b), np.minimum(b - g, r - g))
    targets = np.full((3, 4, 3), np.nan)
    for k, a in enumerate(channels):
        src = frame[k]
        if not np.isfinite(src[0, 0]) or min(src[0, 2], src[1, 2]) < 0.54:
            continue
        mask = np.clip((a - (15 if k == 2 else 48)) / (32 if k == 2 else 76), 0, 1)
        head = peaks(scores(mask[:386], 17.6, 12.4, 3), 0, 12, 864, 380)[0]
        scale = (targets[0, 1, 1] - targets[0, 0, 1]) / (frame[0, 1, 1] - frame[0, 0, 1]) if k else 2.66
        if not 1.4 < scale < 4.7:
            scale = 2.66
        if k == 2:
            scale *= 0.93
        x, y = head[:2]
        x += scale * (src[1, 0] - src[0, 0])
        y += scale * (src[1, 1] - src[0, 1])
        width, height = (102, 116) if k == 0 else (70, 59)
        ox, oy = max(0, int(x - width)), max(0, int(y - height))
        if not -45 < x < 910 or not 154 < y < 746:
            continue
        field = scores(mask[oy : int(y + height), ox : int(x + width)], 11.7, 4.2, 3)
        mid = peaks(field, 0, 0, 2 * width, 2 * height)[0]
        waist = (mid[0] + ox, mid[1] + oy, mid[2])
        targets[k, :2] = [head, waist]
        if head[2] < 0.49 or mid[2] < 0.54:
            continue
        scale = (waist[1] - head[1]) / (src[1, 1] - src[0, 1])
        if not 1.1 < scale < 5.2:
            continue
        for idx in range(2):
            x, y = np.rint(waist[:2] + scale * (src[10 + idx, :2] - src[1, :2])).astype(int)
            if not 8 < x < 857 or not 30 < y < 950:
                continue
            ox, oy = max(0, x - 39), max(0, y - 39)
            knee = peaks(scores(mask[oy : y + 40, ox : x + 40], 10.9, 4, 3), 0, 0, 79, 79)[0]
            targets[k, 2 + idx] = (knee[0] + ox, knee[1] + oy, knee[2])
    return targets


def recover(net, image, frame, marks, details=False):
    # Use the annotations to crop the correct dancer even when another person
    # crosses behind them. Only the real-action viewport goes to the model.
    result = np.full((3, 133 if details else 17, 3), np.nan)
    w, h = (288, 384) if details else (192, 256)
    for k, markers in enumerate(marks):
        p = frame[k]
        if not np.isfinite(p[0, 0]) or not np.isfinite(markers[1, 0]):
            continue
        src = p[[0, 1, 10, 11], :2]
        ok = (markers[:, 2] > 0.5) & np.isfinite(markers[:, 0]) & (p[[0, 1, 10, 11], 2] > 0.48)
        if ok.sum() < 2:
            continue
        u = src[ok]
        v = markers[ok, :2]
        dx = u - u.mean(0)
        scale = (dx * (v - v.mean(0))).sum() / (dx * dx).sum()
        if not 1.35 < scale < 4.3:
            continue
        shift = (v - scale * u).mean(0)
        y = (p[1, 1] + p[0, 1]) * 0.5 + 34
        x = (p[0, 0] + p[1, 0]) * 0.5
        if details:
            y -= 30
        unit = scale * (196 if details else 246) / h
        center = np.array([x, y]) * scale + shift
        offset = center - unit * np.array([w / 2, h / 2])
        m = np.array([[unit, 0, offset[0]], [0, unit, offset[1]]])
        crop = cv.warpAffine(image, m, (w, h), flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP)
        pix = (crop[:, :, ::-1].astype(np.float32) - [123.675, 116.28, 103.53]) / [58.395, 57.12, 57.375]
        net.setInput(pix.transpose(2, 0, 1)[None].astype(np.float32))
        a, b = net.forward(net.getUnconnectedOutLayersNames())
        points = np.column_stack((a[0].argmax(1), b[0].argmax(1))) * 0.5
        result[k, :, :2] = (points * unit + offset - shift) / scale
        result[k, :, 2] = np.minimum(a[0].max(1), b[0].max(1))
    return result


NAMES = [
    "head",
    "waist",
    "shoulderR",
    "shoulderL",
    "elbowR",
    "elbowL",
    "wristR",
    "wristL",
    "hipR",
    "hipL",
    "kneeR",
    "kneeL",
    "ankleR",
    "ankleL",
]
ORIGIN = np.array([144.0, 286.0])


def interpolate(points, valid):
    f = np.arange(len(valid))
    return np.stack([np.interp(f, f[valid], p[valid]) for p in points.T], axis=1)


def camera_path(tracks, marks):
    # The master A remains visible throughout. Using B or C's apparent height
    # for the master zoom would introduce a jump on each entrance.
    p = tracks[:, 0, [0, 1, 10, 11], :2] - ORIGIN
    top = marks[:, 0, :, :2]
    u, v = (pts - pts.mean(1, keepdims=True) for pts in [p, top])
    scale = (u * v).sum((1, 2)) / (u * u).sum((1, 2))
    xy = top.mean(1) - scale[:, None] * p.mean(1)
    good = (marks[:, 0, :, 2].min(1) > 0.51) & (scale > 1.45) & (scale < 4.1)
    path = interpolate(np.column_stack([xy, scale]), good)
    motion = gaussian_filter1d(path, 0.75, axis=0, mode="nearest")
    fitted = motion[:, None, :2] + motion[:, None, 2:] * p
    errors = np.linalg.norm(top - fitted, axis=-1)
    print(
        json.dumps(
            {
                "cameraFrames": int(good.sum()),
                "medianReprojectionPx": round(float(np.nanmedian(errors)), 2),
                "p95ReprojectionPx": round(float(np.nanpercentile(errors, 95)), 2),
                "zoomMinMax": [round(float(f(motion[:, 2])), 3) for f in (min, max)],
            }
        )
    )
    return motion


def reject_cropped_arm(body, valid):
    # Only C leaves the picture on the right. With the left arm cropped,
    # the two independent paths can follow the same dots in reverse.
    right_elbow, left_elbow, right_wrist, left_wrist = body[:, 4:8, :2].transpose(1, 0, 2)
    reversed_arm = np.all(left_elbow == right_wrist, axis=1) & np.all(left_wrist == right_elbow, axis=1)
    shared_wrist = np.all(left_wrist == right_wrist, axis=1)
    valid[:, 5] &= valid[:, 3] & ~reversed_arm

    # The first dash of the thigh has nearly the same radius as a wrist.
    # Measure along the leg in the 288 px panel so leaning poses still work.
    hip = body[:, 9, :2]
    thigh = body[:, 11, :2] - hip
    wrist = left_wrist - hip
    length = np.maximum(np.linalg.norm(thigh, axis=1), 1)
    along = np.sum(wrist * thigh, axis=1) / length
    offset = np.abs(wrist[:, 0] * thigh[:, 1] - wrist[:, 1] * thigh[:, 0]) / length
    dash = valid[:, 9] & valid[:, 11] & (along > 2) & (along < 16) & (offset < 4)
    valid[:, 7] &= ~reversed_arm & ~shared_wrist & ~dash


def clean(raw, estimates):
    n = len(raw)
    flags = np.zeros((n, 3), dtype=int)
    result = np.zeros((n, 3, len(NAMES), 2))
    limits = np.array([0.77, 0.65, 0.73, 0.73, 0.71, 0.71, 0.74, 0.74, 0.72, 0.72, 0.49, 0.49, 0.70, 0.70])
    recovered = np.zeros_like(flags)
    for k in range(3):
        valid = raw[:, k, :, 2] > limits
        if k == 2:
            reject_cropped_arm(raw[:, k], valid)
        for j in range(len(NAMES)):
            p = raw[:, k, j, :2].copy()
            ok = valid[:, j].copy()
            if j >= 10:
                ok &= (p[:, 1] >= (188 if j < 12 else 242)) & (p[:, 1] <= 280)
            if j >= 12:
                ok &= (np.arange(n) < 174) | (np.abs(p[:, 0] - (116 if j == 12 else 172)) < 3)
            if j < 2:
                ok &= p[:, 0] > 65
            from_video = np.zeros(n, dtype=bool)
            if 2 <= j <= 7:
                # COCO stores left before right. A missing arm can otherwise
                # be misread as the other hand crossing the torso.
                estimate = estimates[:, k, [6, 5, 8, 7, 10, 9][j - 2]]
                delta = np.linalg.norm(estimate[:, :2] - p, axis=1)
                confidence = estimate[:, 2]
                threshold = 0.51 if j < 4 else 0.37 if j < 6 else 0.315
                confident = confidence > threshold
                plausible = (delta < 65) | (confidence > 0.48) | ~ok
                close = delta < (9 if j < 4 else 15)
                from_video = confident & plausible & (~ok | (~close & (confidence > threshold + 0.025)))
                p[from_video] = estimate[from_video, :2]
                ok |= from_video
            xy = interpolate(p, ok)
            speed = np.linalg.norm(xy - median_filter(xy, (5, 1), mode="nearest"), axis=1)
            ok &= speed < (19 if j in [6, 7] else 10)
            flags[:, k] |= (ok & ~from_video).astype(int) << j
            recovered[:, k] |= (ok & from_video).astype(int) << j
            xy = interpolate(p, ok)
            if k:
                # Unseen arms follow the same phrase as the visible lead. Blend
                # out the correction across the boundaries of missing sections.
                ref = result[:, 0, j]
                weight = np.convolve(ok.astype(float), np.ones(13) / 5, mode="same").clip(0, 1)
                if j in [4, 5, 6, 7]:
                    root = j % 2 + 2
                    ref = ref - result[:, 0, root] + result[:, k, root]
                xy = xy * weight[:, None] + ref * (1 - weight[:, None])
            result[:, k, j] = gaussian_filter1d(xy, 0.93 if j in [4, 5, 6, 7] else 0.8, axis=0, mode="nearest")
    # The reference changes to locked ankles on frame 174.
    result[174:, :, 12:] = [[116.0, 275.0], [172.0, 275.0]]
    return result, flags, recovered


def filtered(samples, valid, fallback, spread=1.35):
    # Outliers are usually a neighbouring face or a hand on the other side of the chest.
    if not valid.any():
        return fallback.copy()
    dense = interpolate(samples, valid)
    dense = median_filter(dense, (3, 1), mode="nearest")
    weight = gaussian_filter1d(valid.astype(float), 4, mode="constant").clip(0, 0.43) / 0.43
    return gaussian_filter1d(dense, spread, axis=0, mode="nearest") * weight[:, None] + fallback * (
        1 - weight[:, None]
    )


def facial_motion(src, pose):
    face = src[:, 23:91, :2]
    eyes = (face[:, 36:42].mean(1) + face[:, 42:48].mean(1)) * 0.5
    jaw = (face[:, 0] + face[:, 16]) * 0.5
    nose = face[:, 30]
    eye_line = face[:, 42:48].mean(1) - face[:, 36:42].mean(1)
    ears = face[:, 16] - face[:, 0]
    width = np.maximum(1, np.linalg.norm(ears, axis=1))
    across = ears / width[:, None]
    down = np.stack((-across[:, 1], across[:, 0]), axis=1)
    tilt = eye_line + 0.52 * ears + 0.43 * (face[:, 54] - face[:, 48])
    roll = -np.arctan2(tilt[:, 1], tilt[:, 0])
    # Use both cheeks for yaw. The tracker graphic frequently obscures the tip of the nose.
    yaw = ((0.68 * nose + 0.32 * eyes - jaw) * across).sum(1) / width * 2.25
    pitch = (((0.6 * nose + 0.4 * eyes - jaw) * down).sum(1) / width - 0.109) * 2.0
    base = (pose[:, 2] + pose[:, 3]) * 0.5
    axis = base - jaw
    neck = np.arctan2(axis[:, 0], np.maximum(12, axis[:, 1]))
    reliable = (np.median(src[:, 23:91, 2], axis=1) > 2.7) & (width > 12) & (width < 39)
    reliable &= (np.linalg.norm(eyes - pose[:, 0], axis=1) < 18) & (np.abs(roll) < 0.84)
    angles = np.stack((yaw, pitch, roll, neck), axis=1)
    limit = [0.76, 0.47, 0.65, 0.67]

    # Normalize by face width so zooming in does not open the jaw.
    def separation(i, j):
        return np.linalg.norm(face[:, i] - face[:, j], axis=1) / width

    lips = np.clip((separation(62, 66) - 0.026) * 9.2, 0, 0.7)
    eyes = 0.5 * (separation(37, 41) + separation(44, 46))
    closure = np.clip((0.041 - eyes) * 30, 0, 0.73)
    # Use the ear line as the horizontal. A nod or tilted head must not be
    # interpreted as one corner of the mouth pulling higher than the other.
    height = (face[:, 62] + face[:, 66] - face[:, 48] - face[:, 54]) * 0.5
    corners = np.clip(((height * down).sum(1) / width - 0.007) / 0.031, 0, 1)
    return np.clip(angles, -np.array(limit), limit), reliable, np.column_stack((lips, closure, corners))


def hand_motion(src, pose, side):
    # COCO-WholeBody order is anatomical left then right. The optical axis of
    # a single camera does not resolve the depth of a closed fist.
    start = 112 if side == 0 else 91
    hand = src[:, start : start + 21]
    wrist = hand[:, 0, :2]
    fingers = hand[:, 1:, :2].reshape(-1, 5, 4, 2)
    knuckle = fingers[:, 1:, 0].mean(1)
    axis = knuckle - wrist
    span = fingers[:, 4, 0] - fingers[:, 1, 0]
    palm = np.linalg.norm(axis, axis=1)
    breadth = np.linalg.norm(span, axis=1)
    forearm = pose[:, 6 + side] - pose[:, 4 + side]

    def cross(a, b):
        return a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]

    delta = -np.arctan2(cross(forearm, axis), np.sum(forearm * axis, axis=1))
    pronation = cross(axis, span) / np.maximum(palm * 9, 1) * (-1 if side else 1)
    reliable = (np.median(hand[:, :, 2], axis=1) > 2.45) & (palm > 3.0) & (palm < 20)
    reliable &= (np.linalg.norm(wrist - pose[:, 6 + side], axis=1) < 22) & (breadth < 16)
    # A flexed finger shortens in projection and folds back on itself. Use both
    # the fingertip distance and the change of direction of the phalanges.
    lengths = np.linalg.norm(np.diff(fingers, axis=2), axis=3)
    reach = np.linalg.norm(fingers[:, :, 3] - fingers[:, :, 0], axis=2)
    relative = reach / [9.4, 10.5, 11.3, 10.8, 8.9]
    straight = reach / np.maximum(lengths.sum(2), 0.5)
    curl = np.clip(1.32 - 0.88 * relative - 0.38 * straight, 0.03, 1)
    curl[relative > 1.65] = np.nan
    curl = np.where(np.isfinite(curl), curl, 0.66)
    # Finger separations are only meaningful for an open palm.
    spread = np.clip((breadth - 4.7) / 5, 0, 1) * (1 - curl[:, 1:].mean(1))
    angles = np.column_stack((np.clip(delta, -0.68, 0.68), np.clip(pronation, -1, 1), spread, curl))
    return angles, reliable


def articulation(estimates, pose):
    n = len(pose)
    result = np.zeros((n, 3, 24))
    for k in range(3):
        src = estimates[:, k]
        face, valid, expression = facial_motion(src, pose[:, k])
        result[:, k, 21:23] = filtered(expression[:, :2], valid, result[:, 0, 21:23], 0.84)
        result[:, k, 23:] = filtered(expression[:, 2:], valid, result[:, 0, 23:], 2.2)
        result[:, k, 0] = valid
        result[:, k, 1:5] = filtered(face, valid, result[:, 0, 1:5])
        for side in range(2):
            angles, valid = hand_motion(src, pose[:, k], side)
            result[:, k, 0] += valid * (2 << side)
            target = slice(5 + side * 8, 13 + side * 8)
            fallback = result[:, 0, target].copy()
            if k == 0:
                fallback[:, 3:] = 0.68
            result[:, k, target] = filtered(angles, valid, fallback, 1.14)
    counts = ((result[:, :, 0, None].astype(int) >> np.arange(3)) & 1).sum(0)
    print(json.dumps({"headRightLeft": counts.tolist()}))
    return [[[int(row[0]), *np.round(row[1:], 4).tolist()] for row in frame] for frame in result]


def export(output, tracks, marks, estimates, details):
    motion, flags, recovered = clean(tracks, estimates)
    camera = camera_path(tracks, marks)
    print(
        json.dumps(
            {
                "markerFrames": (flags != 0).sum(axis=0).tolist(),
                "accepted": np.sum((flags[:, :, None] >> np.arange(14)) & 1, axis=0).tolist(),
            }
        )
    )
    doc = {
        "format": 3,
        "detailLayout": [
            "validBits(head,right,left)",
            "yaw,pitch,roll,neckRoll(rad)",
            "R then L: wristRoll(rad),pronation,spread,curl[thumb,index,middle,ring,little]",
            "lipOpening,eyeClosure,cornerLift",
        ],
        "details": articulation(details, motion),
        "fps": 30,
        "imageSize": [864, 972],
        "panelOrigin": ORIGIN.tolist(),
        "name": ["AnchorM", "AnchorF", "AD"],
        "joints": NAMES,
        "footLock": 174,
        "camera": ["originX", "originY", "pixelsPerUnit"],
        "person": ["markerBits", "14 x (x,y)", "poseModelBits"],
        "tracks": [],
    }
    for i, frame in enumerate(motion):
        poses = [
            [int(flags[i, k]), *np.round(person, 1).flatten().tolist(), int(recovered[i, k])]
            for k, person in enumerate(frame)
        ]
        doc["tracks"].append([[round(float(v), 4 if j == 2 else 1) for j, v in enumerate(camera[i])], *poses])
    output.write_text(json.dumps(doc, separators=(",", ":")) + "\n")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("video", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("model", type=Path, help="RTMPose-m body7 256x192 end2end.onnx")
    parser.add_argument("whole", type=Path, help="RTMW-l 384x288 end2end.onnx")
    args = parser.parse_args()
    if (
        hashlib.sha256(args.whole.read_bytes()).hexdigest()
        != "bd033156e5104c4f5d2edfe0453e02661e30a2f3da453ec93c8764d561b83054"
    ):
        raise ValueError("Unexpected whole-body model")
    whole = cv.dnn.readNetFromONNX(str(args.whole))
    if (
        hashlib.sha256(args.model.read_bytes()).hexdigest()
        != "5c0a4bf67953e6d2ac43ce15e77dc9d5d354ae18430a47d2c5963a7bc5683e3c"
    ):
        raise ValueError("Unexpected pose model")
    net = cv.dnn.readNetFromONNX(str(args.model))
    cap = cv.VideoCapture(str(args.video))
    if not cap.isOpened() or abs(cap.get(cv.CAP_PROP_FPS) - 30) > 0.01:
        raise ValueError("Expected MOTION / 05 at 30 fps")
    data = []
    cv.setNumThreads(1)
    for _ in range(601):
        ok, image = cap.read()
        if not ok or image.shape[:2] != (1536, 864):
            raise ValueError("Expected 601 frames of size 864 by 1536")
        data.append(image[1140:1440].copy())
    if cap.read()[0]:
        raise ValueError("Unexpected extra frames")
    cap.release()
    tracks = read_tracks(data)
    cap = cv.VideoCapture(str(args.video))
    points = []
    estimates = []
    details = []
    cv.setNumThreads(5)
    for frame in tracks:
        ok, image = cap.read()
        if not ok:
            raise ValueError("Cannot reopen the recording")
        points.append(camera_marks(image[94:1066], frame))
        estimates.append(recover(net, image[94:1066], frame, points[-1]))
        details.append(recover(whole, image[94:1066], frame, points[-1], True))
    cap.release()
    export(args.output, tracks, np.array(points), np.array(estimates), np.array(details))


if __name__ == "__main__":
    main()
