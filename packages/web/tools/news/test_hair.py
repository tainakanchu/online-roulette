"""Guide simplification must not alter the hairline or the tips."""

import numpy as np

from hair import guide_samples


def test_guides_retain_endpoints_curls_and_uv_neighbors():
    t = np.arange(33)
    points = np.column_stack([0.003 * t, np.zeros_like(t), 0.001 * np.sin(t * 0.8)])
    points[13, 1] = 0.001
    keep = guide_samples(points)
    assert keep[0] and keep[-1] and keep[13]
    removed = np.flatnonzero(~keep)
    assert len(removed) >= 6
    assert np.all(np.diff(removed) >= 2)

    for i in removed:
        chord = points[i + 1] - points[i - 1]
        delta = points[i] - points[i - 1]
        nearest = chord * np.dot(chord, delta) / np.dot(chord, chord)
        assert np.linalg.norm(delta - nearest) <= 0.0005


def test_guides_do_not_cut_backtracking_or_folded_sections():
    points = np.array([[0, 0, 0], [0, 0.001, 0], [0, 0, 0], [0, 0.002, 0]])
    assert guide_samples(points).all()
