"""Checks for measurements where a face detector cannot supply landmarks."""

import numpy as np
import pytest
from compare_appearance import SIZE, bridge_error, compare


def reference():
    image = np.full((SIZE, SIZE, 3), 177, np.uint8)
    image[25:108, 21:113] = 77
    return image


def test_equal_frames_ignore_background_and_have_no_temporal_sample_at_start():
    source = reference()
    render = source.copy()
    render[:, :21] = 12
    row, previous = compare(source, np.repeat(np.repeat(render, 2, axis=1), 2, axis=0))
    assert 0 < row[0] < 92 * 83
    assert row[1:] == [0, 0, 0, None]
    assert compare(source, render, previous)[0][-1] == 0


def test_missing_hair_counts_as_error_and_a_constant_bias_does_not_flicker():
    source = reference()
    render = source.copy()
    render[:, 21:50] = 177
    _, initial = compare(source, source)
    row, shifted = compare(source, render, initial)
    assert row[1] > 0
    assert row[2] == pytest.approx(row[3])
    assert row[-1] == pytest.approx(row[2])
    assert compare(source, render, shifted)[0][-1] == 0


def test_bridge_error_is_measured_at_the_reference_axis_and_uses_bgr_weights():
    source = reference()
    points = [[66.5, 70.5]] * 478
    render = source.copy()
    render[70, 60:73, 2] += 100
    render[71] = 255
    assert bridge_error(source, render, points) == pytest.approx(21.26)
    render[70, 60:73, 2] -= 100
    render[70, 73:86, 2] += 100
    assert bridge_error(source, render, points) == 0


def test_no_bridge_score_for_hidden_or_partially_outside_regions():
    image = reference()
    assert bridge_error(image, image, []) is None
    assert bridge_error(image, image, [[5, 9]] * 478) is None


def test_blank_reference_is_not_reported_as_a_perfect_match():
    blank = np.zeros_like(reference())
    with pytest.raises(ValueError, match="No head visible"):
        compare(blank, blank)
