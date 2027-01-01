import numpy as np
import pytest
from compare_figure import REGIONS, ROWS, errors, outline


def test_same_width_does_not_hide_a_shift():
    ref = np.array([[590, 690], [605, 675]])
    np.testing.assert_equal(errors(ref, ref + 16), [[16, 0, 16], [16, 0, 16]])
    np.testing.assert_equal(errors(ref, ref + [5, -5]), [[5, 10, 0], [5, 10, 0]])


def test_both_calves_are_included_but_background_and_isolated_pixels_are_ignored():
    image = np.full((720, 1280, 3), 174, dtype=np.uint8)
    image[200:269, 570:710] = [195, 151, 106]
    image[269:520, 580:700] = 85
    image[520:640, 596:630] = [108, 132, 166]
    image[520:640, 650:684] = [108, 132, 166]
    image[270:624, 520] = 32
    result = outline(image)
    for region, (start, end) in REGIONS.items():
        span = {"blouse": [570, 710], "calf": [596, 684]}.get(region, [580, 700])
        np.testing.assert_equal(result[(ROWS >= start) & (ROWS < end)], np.tile(span, (end - start, 1)))


def test_missing_body_or_incompatible_frame_is_an_error():
    for height in [720, 960]:
        with pytest.raises(ValueError):
            outline(np.zeros((height, 1280, 3), dtype=np.uint8))
