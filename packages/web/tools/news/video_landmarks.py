# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5"]
# ///
"""Register the presenter's video crop against the 60 visible GNM anchors.

Source: announcer-tpose-360-ref-outfit-final.mp4

From this directory, use the original MP4 and the model pinned in measure_face.py.
    uv run turn_angles.py "$VIDEO" angles.json
    uv run measure_face.py "$VIDEO" marks.json --angles angles.json --model "$MODEL"
    uv run video_landmarks.py marks.json
"""

import argparse
import json
from pathlib import Path

import numpy as np

CENTRE = np.array([430.0, 477.0])
PIXELS_PER_MM = 3.17
MM_PER_VIDEO_PIXEL = 2.5
VIDEO_SHA256 = "23c95427b5f27a65e0d622b616b920beaa8e3f7bce6f79854103acde2bbd073d"
FRAME_COUNT = 477


def video_projection(points):
    """Map the 134 pixel crop at (576,28) into the 864 x 1152 face atlas."""
    left, right = np.asarray(points)[[468, 473]]
    delta = right - left
    span = np.linalg.norm(delta)
    invalid = not np.isfinite(span) or span < 1
    if invalid:
        raise ValueError("Missing iris centres")
    u, v = delta / span
    scale = PIXELS_PER_MM * MM_PER_VIDEO_PIXEL
    linear = scale * np.array([[u, v], [-v, u]])
    return np.column_stack((linear, CENTRE - linear @ ((left + right) * 0.5)))


def visible_points(points):
    p = np.asarray(points)
    transform = video_projection(p)
    aligned = p @ transform[:, :2].T + transform[:, 2]

    # GNM has eight intervals from each temple to the chin. MediaPipe
    # samples this contour more densely near the chin. Follow arc length.
    def side(ids):
        chain = aligned[ids]
        distance = np.r_[0.0, np.linalg.norm(np.diff(chain, axis=0), axis=1).cumsum()]
        stations = np.linspace(0.0, distance[-1], 9)
        return np.column_stack([np.interp(stations, distance, col) for col in chain.T])

    left = side([127, 234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152])
    right = side([356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152])
    # The brow anchor is on the centreline between the two measured rims.
    upper = aligned[[70, 63, 105, 66, 107, 336, 296, 334, 293, 300]]
    lower = aligned[[46, 53, 52, 65, 55, 285, 295, 282, 283, 276]]
    # The most projecting point on the nasal ridge is 4. Point 1 lies
    # lower, and 129/358 mark the cheeks outside the nostril bases.
    nose = aligned[[168, 197, 5, 4, 98, 97, 2, 326, 327]]
    # Each lid has two intermediate anchors in addition to its canthi.
    lids = aligned[[33, 160, 157, 133, 154, 144, 362, 384, 387, 263, 373, 381]]
    lips = aligned[[61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91]]
    return np.vstack((left, right[-2::-1], (upper + lower) * 0.5, nose, lids, lips))


def frontal_frames(measurements):
    wrong_source = measurements.get("sourceSha256") != VIDEO_SHA256
    if wrong_source:
        raise ValueError("Run measure_face.py on announcer-tpose-360-ref-outfit-final.mp4")
    wrong_crop = measurements["crop"] != [576, 28, 134] or measurements["units"] != "source px"
    if wrong_crop:
        raise ValueError("Expected measure_face.py source coordinates")
    ids = [item["id"] for item in measurements["frames"]]
    if ids != list(range(FRAME_COUNT)):
        raise ValueError("Expected the complete 477-frame rotation in source order")
    frames = [item for item in measurements["frames"] if abs((item["angle"] + 180) % 360 - 180) <= 7]
    incomplete = len(frames) != 42 or any(
        np.shape(item["points"]) != (478, 2) or not np.isfinite(item["points"]).all() for item in frames
    )
    if incomplete:
        raise ValueError("Expected 42 frontal video frames with 478 landmarks each")
    return frames


def extract(measurements):
    points = np.median([visible_points(f["points"]) for f in frontal_frames(measurements)], axis=0)
    return points.round(2).tolist()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("measurements", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).with_name("presenter_points.json"))
    args = parser.parse_args()
    points = extract(json.loads(args.measurements.read_text()))
    args.output.write_text("[\n" + ",\n".join("  " + json.dumps(point) for point in points) + "\n]\n")


if __name__ == "__main__":
    main()
