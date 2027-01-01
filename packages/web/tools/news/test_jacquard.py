"""The skirt uses one continuous, non-mirrored design with scale-dependent detail."""

import cv2 as cv
import numpy as np
import pytest
from jacquard import (
    FRAME_COUNT,
    HEIGHT,
    RADIUS,
    TARGET,
    VIEWS,
    WIDTH,
    panel,
    project_panel,
    register,
    samples,
    weave,
)


def test_reject_unrelated_source(tmp_path):
    wrong = tmp_path / "announcer-tpose-360-ref-outfit-final.mp4"
    wrong.write_bytes(b"not the turntable")
    with pytest.raises(ValueError, match="Expected announcer"):
        samples(wrong)


def test_registration_keeps_shifted_yarn_in_focus_across_the_end_of_the_turn():
    rng = np.random.default_rng(7)
    signal = cv.GaussianBlur(rng.uniform(0, 255, (84, 128)).astype(np.uint8), (5, 5), 1)
    frames = {
        j % FRAME_COUNT: np.roll(signal, j, axis=1) for j in range(-RADIUS, RADIUS + 1)
    }
    registered = register(frames, 0)
    core = np.s_[16:-16, 16:-16]
    error = np.abs(registered[core] - signal[core].astype(float)).mean()
    unaligned = np.abs(
        np.mean(list(frames.values()), axis=0)[core] - signal[core]
    ).mean()
    assert error < 0.12 * unaligned


def test_waistband_and_body_land_on_opposite_sides_of_the_filmed_seam():
    v = np.array([[0], [0.079], [0.080], [1]], np.float32)
    _, y = project_panel(0, np.array([0]), v)
    assert 0 <= y[0, 0] < y[1, 0] < 13
    assert 15 <= y[2, 0] < 17
    assert 247 <= y[3, 0] < 249


def test_side_views_keep_the_hip_offset_and_do_not_reverse_the_pattern():
    v = np.array([[0.18], [0.95]], np.float32)
    left, _ = project_panel(2, np.array([0.24, 0.25, 0.26]), v)
    right, _ = project_panel(6, np.array([-0.26, -0.25, -0.24]), v)
    assert left[0, 1] < left[1, 1] < right[0, 1]
    assert right[0, 1] > right[1, 1] > left[0, 1]
    assert np.all(np.diff(left, axis=1) > 0)
    assert np.all(np.diff(right, axis=1) > 0)


def test_loom_is_repeatable_and_retains_the_underlying_pattern():
    image = np.zeros((96, 160), np.float32)
    image[:, :80] = -0.8
    image[:, 80:] = 0.8
    cloth = weave(image)
    np.testing.assert_array_equal(cloth, weave(image))
    assert cloth[:, 90:].mean() > cloth[:, :70].mean() + 16
    assert cloth[:, :70].std() > 3


def test_lifted_threads_change_direction_with_the_pattern():
    dark, light = [
        weave(np.full((128, 128), tone, dtype=np.float32)).astype(float)
        for tone in (-0.85, 0.85)
    ]
    assert np.diff(dark, axis=1).std() < 0.9 * np.diff(dark, axis=0).std()
    assert np.diff(light, axis=0).std() < 0.9 * np.diff(light, axis=1).std()


def test_the_filmed_slit_does_not_leave_a_skin_coloured_stripe_on_the_cloth():
    center = VIEWS[len(VIEWS) // 2]
    color = np.full((250, 200, 3), (75, 66, 66), np.uint8)
    color[209:247, 101:108] = (21, 26, 73)
    gray = cv.cvtColor(color, cv.COLOR_BGR2GRAY)
    frames = {center + i: gray for i in range(-RADIUS, RADIUS + 1)}
    relief_and_dye = panel(frames, center, color)
    vent = relief_and_dye[214:241, 103:106]
    nearby = relief_and_dye[214:241, 89:92]
    np.testing.assert_allclose(vent, nearby, atol=0.01)


def test_gradual_tone_changes_do_not_draw_false_contours_on_the_cloth():
    gradient = np.linspace(-1.4, 1.6, 240, dtype=np.float32)
    woven = weave(np.broadcast_to(gradient, (256, 240)))
    # Average over many crossings to measure the motif, not the yarn.
    tone = cv.GaussianBlur(woven.mean(axis=0), (1, 13), 2.1).ravel()
    assert np.max(np.maximum.accumulate(tone) - tone) < 2


def test_uniform_cloth_has_no_dominant_grid_frequency():
    for tone in (-0.85, 0.85):
        cloth = weave(np.full((128, 128), tone, dtype=np.float32)).astype(float)
        amplitude = np.abs(np.fft.rfft2(cloth - cloth.mean()))
        assert amplitude.max() < 10 * np.sqrt(np.mean(amplitude**2))


def test_delivered_texture_holds_the_dye_when_minified_and_has_a_distinct_back():
    image = cv.imread(str(TARGET), cv.IMREAD_GRAYSCALE)
    assert image.shape == (HEIGHT, WIDTH)
    linear = ((image.astype(np.float32) / 255 + 0.055) / 1.055) ** 2.4
    assert linear.mean() == pytest.approx(0.22, abs=0.005)
    # Check the motif independently of the individual thread crossings.
    motif = cv.GaussianBlur(linear, (9, 9), 1.8)
    assert np.std(linear - motif) > 0.015
    assert np.mean(abs(motif - motif[:, ::-1])) > 0.03
    assert np.mean(abs(motif - np.roll(motif, WIDTH // 2, axis=1))) > 0.03
    assert np.mean(abs(motif[:, 0] - motif[:, -1])) < 0.024


def test_delivered_dye_varies_over_motifs_without_single_pixel_colour_noise():
    image = cv.imread(str(TARGET))
    chroma = cv.cvtColor(image, cv.COLOR_BGR2YCrCb)[..., 1:].astype(np.float32) - 128
    smooth = cv.GaussianBlur(chroma, (9, 9), 1.8)
    assert np.all(smooth.std(axis=(0, 1)) > 0.8)
    assert (chroma - smooth).std() < 0.35 * smooth.std()
