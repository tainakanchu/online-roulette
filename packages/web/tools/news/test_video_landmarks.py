"""The announcer's fit must come from the same turntable as the skin atlas."""

import numpy as np
import pytest

from video_landmarks import (
    CENTRE,
    FRAME_COUNT,
    MM_PER_VIDEO_PIXEL,
    PIXELS_PER_MM,
    VIDEO_SHA256,
    extract,
    visible_points,
    video_projection,
)


@pytest.fixture
def measurements():
    points = np.random.default_rng(0).uniform(30, 90, (478, 2))
    points[[468, 473]] = [[53, 63], [77, 64]]
    frames = [{"id": i, "angle": 90, "points": []} for i in range(FRAME_COUNT)]
    for i in [*range(12), *range(447, FRAME_COUNT)]:
        frames[i].update(angle=7 if i < 12 else 353, points=points.tolist())
    return {
        "crop": [576, 28, 134],
        "units": "source px",
        "sourceSha256": VIDEO_SHA256,
        "frames": frames,
    }


def test_alignment_preserves_eye_spacing_and_removes_roll(measurements):
    points = np.array(measurements["frames"][0]["points"])
    rotated = points @ np.array([[0.6, -0.8], [0.8, 0.6]]) + [8, 9]
    np.testing.assert_allclose(visible_points(points), visible_points(rotated))
    transform = video_projection(rotated)
    eyes = rotated[[468, 473]] @ transform[:, :2].T + transform[:, 2]
    np.testing.assert_allclose(eyes.mean(0), CENTRE)
    delta = np.linalg.norm(points[468] - points[473]) * PIXELS_PER_MM * MM_PER_VIDEO_PIXEL
    np.testing.assert_allclose(eyes[1] - eyes[0], [delta, 0], atol=1e-10)


def test_matching_anchors_on_both_sides_of_the_turn(measurements):
    points = np.array(measurements["frames"][0]["points"])
    matrix = video_projection(points)
    projected = points @ matrix[:, :2].T + matrix[:, 2]
    landmarks = np.array(extract(measurements))
    assert landmarks.shape == (60, 2)
    np.testing.assert_allclose(
        landmarks[[0, 8, 16, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57]],
        projected[[127, 152, 356, 4, 2, 33, 133, 362, 263, 61, 0, 291, 17]],
        atol=0.005,
    )


@pytest.mark.parametrize("field", ["sourceSha256", "crop", "units"])
def test_other_sources_cannot_replace_the_female_reference(measurements, field):
    measurements[field] = None
    with pytest.raises(ValueError):
        extract(measurements)


@pytest.mark.parametrize("field, value", [("id", 1), ("angle", 8), ("points", [])])
def test_missing_or_duplicate_frontal_observations_are_rejected(measurements, field, value):
    measurements["frames"][0][field] = value
    with pytest.raises(ValueError):
        extract(measurements)
