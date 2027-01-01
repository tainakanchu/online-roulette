"""Local subdivision retains the topology and winding of the control cage."""

import numpy as np

from geometry import cubic_midpoints, morph_delta, normals, split_patch


def test_partial_patch_has_no_duplicate_or_dangling_midpoints():
    # 三角形の全辺を分割する内側と、境界の一辺だけを分割する外側を区別する。
    points = np.array([[0.0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]])
    faces = np.array([[0, 1, 2], [1, 3, 2]])
    plane = normals(points, faces)
    surface, edges = split_patch(faces, np.array([True, True, True, False]))
    assert len(edges) == 3
    assert len(surface) == 6
    midpoints = cubic_midpoints(points, edges, plane)
    np.testing.assert_allclose(midpoints, points[edges].mean(1))
    result = np.vstack((points, midpoints))
    a, b, c = result[surface].transpose(1, 0, 2)
    area = np.cross(b - a, c - a)[:, 2]
    assert np.all(area > 0)
    assert np.isclose(area.sum(), 2)
    centre = len(points) + np.where((edges == [1, 2]).all(1))[0].item()
    assert (surface == centre).sum() == 5
    assert not np.any((surface == 1).any(1) & (surface == 2).any(1))


def test_cubic_midpoint_preserves_convexity_and_orientation_independence():
    # 円弧の弦の中央を残すと細分化しても輪郭は変わらない。
    arc = np.array([[0.6, 0.8, 0], [-0.6, 0.8, 0]])
    edges = np.array([[0, 1], [1, 0]])
    middle = cubic_midpoints(arc, edges, arc)
    np.testing.assert_allclose(middle[0], middle[1])
    assert 0.9 < middle[0, 1] < 1
    assert np.isclose(middle[0, 0], 0)


def test_morph_target_deltas_preserve_motion_and_normal_magnitude():
    values = np.linspace(-0.05, 0.05, 30003).reshape(-1, 3)
    for semantic, limit in (("POSITION", 3.31e-6), ("NORMAL", 2.12e-4)):
        encoded = morph_delta(values, semantic)
        assert np.linalg.norm(encoded - values, axis=1).max() < limit
        np.testing.assert_array_equal(morph_delta(encoded, semantic), encoded)
        assert not np.signbit(encoded[encoded == 0]).any()
