# /// script
# requires-python = ">=3.12"
# dependencies = ["mediapipe==0.10.32", "opencv-contrib-python==5.1.0.95", "numpy==2.5.5"]
# ///
"""Compare the announcer turntable with WebGL frames in source-pixel coordinates."""

import argparse
import hashlib
import json
from pathlib import Path

import cv2 as cv
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import vision

MODEL_SHA = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"
ROI = (576, 28, 134)
# Image left/right, not anatomical left/right. Interior landmarks are kept
# separate from the contour because the latter slides as the head turns.
PARTS = {
    "face": (
        "顔の外周",
        [
            10,
            338,
            297,
            332,
            284,
            251,
            389,
            356,
            454,
            323,
            361,
            288,
            397,
            365,
            379,
            378,
            400,
            377,
            152,
            148,
            176,
            149,
            150,
            136,
            172,
            58,
            132,
            93,
            234,
            127,
            162,
            21,
            54,
            103,
            67,
            109,
        ],
    ),
    "jaw": ("下顎の輪郭", [172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397]),
    "chin": ("あご先", [149, 176, 148, 152, 377, 400, 378, 18, 199, 175]),
    "chinBelowLip": ("下唇下端〜あご先", [17, 152]),
    "lowerFace": ("鼻下〜あご先", [2, 152]),
    "midFace": ("眉間〜鼻下", [168, 2]),
    "eyeToChin": ("目頭〜あご先", [133, 362, 152]),
    "forehead": ("額（髪の内側は推定）", [10, 151, 9, 107, 336]),
    "leftCheek": ("左頬", [234, 93, 132, 123, 50, 205, 187]),
    "rightCheek": ("右頬", [454, 323, 361, 352, 280, 425, 411]),
    "leftBrow": ("左眉", [46, 53, 52, 65, 55, 70, 63, 105, 66, 107]),
    "rightBrow": ("右眉", [276, 283, 282, 295, 285, 300, 293, 334, 296, 336]),
    "browGap": ("眉間", [107, 336]),
    "leftEye": ("左目", [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]),
    "rightEye": ("右目", [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398]),
    "leftIris": ("左虹彩（推定）", [469, 470, 471, 472]),
    "rightIris": ("右虹彩（推定）", [474, 475, 476, 477]),
    "pupilSpan": ("瞳の中心間", [468, 473]),
    "eyeGap": ("目頭間", [133, 362]),
    "outerSpan": ("目尻間", [33, 263]),
    "nose": ("鼻全体", [168, 6, 197, 5, 4, 1, 2, 98, 327, 129, 358]),
    "noseBridge": ("鼻筋", [168, 6, 197, 195, 5, 4]),
    "noseTip": ("鼻先", [4, 45, 275, 1, 19]),
    "nostrils": ("小鼻の幅", [98, 327, 129, 358]),
    "philtrum": ("鼻下〜上唇", [2, 0]),
    "mouth": ("口", [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91]),
    "upperLip": ("上唇", [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 13]),
    "lowerLip": ("下唇", [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 14]),
    "lipGap": ("唇の開き", [13, 14]),
}
PROFILES = {
    "profileNose": "横顔・鼻先",
    "profileMouth": "横顔・唇の前端",
    "profileChin": "横顔・あご先",
    "profileHeight": "横顔・口〜あご下",
}
LABELS = {
    **{key: title for key, (title, _) in PARTS.items()},
    **PROFILES,
    "leftEar": "左耳（髪で遮蔽）",
    "rightEar": "右耳（髪で遮蔽）",
}


def rect(points):
    low, high = np.min(points, axis=0), np.max(points, axis=0)
    return np.r_[(low + high) * 0.5, high - low].round(2).tolist()


def profile(frame, right):
    """Trace the actual visible edge instead of inventing the hidden eye."""
    width = ROI[2]
    image = cv.resize(frame, (width, width), interpolation=cv.INTER_AREA).astype(float)
    if right:
        image = image[:, ::-1]
    background = np.median(image[:, 2:11], axis=1)
    contrast = np.max(np.abs(image - background[:, None]), axis=2)
    # Reject isolated JPEG ringing in the studio backdrop. Both the side
    # fringe and the top of the collar can obscure the contour outside here.
    edge = contrast[:, 12:58] > 19
    mask = edge[:, :-1] & edge[:, 1:]
    xs = 12 + np.argmax(mask, axis=1)
    xs[~mask.any(axis=1)] = 58

    def ridge(rows, tolerance=0):
        # Compression flattens the tip across several scanlines. Taking
        # the first minimum consistently moves it up, towards the lip.
        closest = xs[rows].min()
        indices = rows[xs[rows] <= closest + tolerance]
        return int(indices[len(indices) // 2])

    tip = ridge(np.arange(74, 87))
    lip_range = np.arange(tip + 6, min(tip + 18, 99))
    # The dark seam of the lips gives a more stable vertical origin than
    # either lip tip when skin and background have similar lightness.
    reds = image[:, :, 2]
    line = np.array([reds[y, x + 1 : x + 6].mean() for y, x in enumerate(xs)])
    lip = int(lip_range[np.argmin(line[lip_range])])
    lip_x = int(np.min(xs[lip - 2 : lip + 3]))
    # The lower lip and the chin overlap in projection. Skip the lip
    # before locating the anterior surface of the chin pad.
    chin = ridge(np.arange(lip + 8, min(lip + 19, 117)), tolerance=1)
    chin_x = int(xs[chin])
    boundary = chin_x + 5
    end = np.where((np.arange(width) > chin) & (xs >= boundary))[0]
    truncated = len(end) == 0 or chin_x > 48 or lip_x > 46 or xs[tip] > 44
    if truncated:
        return {}, []
    # After the chin the first dark pixel may already be a distant lock
    # of hair. Intersect the line segment with the contour at a fixed
    # recession from the chin rather than counting that lock as jaw width.
    beyond = int(end[0])
    previous = xs[beyond - 1]
    underside = beyond - 1 + (boundary - previous) / (xs[beyond] - previous)
    visible_chin = 5 <= underside - lip <= 25
    if not visible_chin:
        return {}, []

    def screen(x):
        return width - 0.5 - float(x) if right else float(x) + 0.5

    outline = [[screen(xs[y]), y + 0.5] for y in range(72, beyond) if xs[y] < 58]
    outline.append([screen(boundary), round(float(underside) + 0.5, 2)])

    def point(x, y):
        return [screen(x), y + 0.5, 0, 0]

    return {
        "profileNose": point(xs[tip], tip),
        "profileMouth": point(lip_x, lip),
        "profileChin": point(chin_x, chin),
        "profileHeight": rect([[screen(lip_x), lip + 0.5], outline[-1]]),
    }, outline


def measure(detector, frame, angle):
    result = {"points": [], "parts": {}}
    yaw = min(angle, 360 - angle)
    near_profile = 80 <= yaw <= 97
    if near_profile:
        result["parts"], result["outline"] = profile(frame, angle > 180)
    face_hidden = yaw > 73
    if face_hidden:
        return result
    # Upsampling provides the crop size needed by the detector. All results
    # are converted back to the 134 source pixels, never reported as sub-mm.
    crop = cv.resize(frame, (536, 536), interpolation=cv.INTER_CUBIC)
    data = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv.cvtColor(crop, cv.COLOR_BGR2RGB))
    out = detector.detect(data)
    has_landmarks = bool(out.face_landmarks)
    if not has_landmarks:
        return result
    points = np.array([(p.x, p.y) for p in out.face_landmarks[0]]) * ROI[2]
    outside = not (16 < points[1, 0] < 118 and 50 < points[1, 1] < 98 and 86 < points[152, 1] < 123)
    if outside:
        return result
    result["points"] = points.round(2).tolist()
    for key, (_, ids) in PARTS.items():
        hidden = yaw > 39 and (
            key.startswith("left" if angle < 180 else "right")
            or key in ("eyeGap", "pupilSpan", "outerSpan", "browGap")
        )
        if not hidden:
            result["parts"][key] = rect(points[ids])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "input", type=Path, help="Original MP4 or a directory of 000.jpg, 001.jpg, ... head renders"
    )
    parser.add_argument("output", type=Path)
    parser.add_argument("--model", required=True, type=Path)
    parser.add_argument(
        "--angles", required=True, type=Path, help="One yaw angle per frame in degrees, as JSON"
    )
    parser.add_argument(
        "--sample", action="store_true", help="Directory contains only selected NNN-render.jpg views"
    )
    args = parser.parse_args()
    valid_model = hashlib.sha256(args.model.read_bytes()).hexdigest() == MODEL_SHA
    if not valid_model:
        raise ValueError("Unexpected MediaPipe Face Landmarker model")
    angles = json.loads(args.angles.read_text())
    invalid_angles = not angles or not all(np.isfinite(a) and 0 <= a <= 360 for a in angles)
    if invalid_angles:
        raise ValueError("Expected one angle in degrees between 0 and 360 per frame")
    capture = None if args.input.is_dir() else cv.VideoCapture(str(args.input))
    wrong_format = capture and (
        not capture.isOpened()
        or capture.get(cv.CAP_PROP_FRAME_WIDTH) != 1280
        or capture.get(cv.CAP_PROP_FRAME_HEIGHT) != 720
        or capture.get(cv.CAP_PROP_FRAME_COUNT) != len(angles)
    )
    if wrong_format:
        raise ValueError("Expected the 1280 x 720 turntable and an angle for each frame")
    frames = []
    options = vision.FaceLandmarkerOptions(
        base_options=mp.tasks.BaseOptions(
            model_asset_path=str(args.model), delegate=mp.tasks.BaseOptions.Delegate.CPU
        ),
        min_face_detection_confidence=0.20,
        min_face_presence_confidence=0.24,
    )
    with vision.FaceLandmarker.create_from_options(options) as detector:
        for i, angle in enumerate(angles):
            x, y, w = ROI
            if capture:
                ok, raw = capture.read()
                if not ok:
                    raise ValueError(f"Cannot read frame {i}")
                frame = raw[y : y + w, x : x + w]
            else:
                file = args.input / (f"{i:03}-render.jpg" if args.sample else f"{i:03}.jpg")
                missing_preview = args.sample and not file.is_file()
                if missing_preview:
                    continue
                frame = cv.imread(str(file))
                if frame is None:
                    raise ValueError(f"Cannot read {file}")
                square = frame.shape[0] == frame.shape[1]
                if not square:
                    raise ValueError(f"Expected a square face crop for {file}")
            frames.append({"id": i, "angle": float(angle), **measure(detector, frame, float(angle))})
    if capture:
        capture.release()
    detected = sum(bool(item["points"]) for item in frames)
    profile_frames = sum(bool(item.get("outline")) for item in frames)
    data = {
        "units": "source px",
        "crop": ROI,
        "origin": "upper left of crop",
        "labels": LABELS,
        "indices": {k: v[1] for k, v in PARTS.items()},
        "coverage": {"total": len(frames), "detected": detected, "profile": profile_frames},
        "frames": frames,
    }
    if capture is not None:
        with args.input.open("rb") as video:
            data["sourceSha256"] = hashlib.file_digest(video, "sha256").hexdigest()
    args.output.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(json.dumps(data["coverage"]))


if __name__ == "__main__":
    main()
