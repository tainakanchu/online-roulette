"""Flat skin must not shadow itself; a nearby lock can only reduce visibility."""

import numpy as np

from head_visibility import exposure, surface_samples


def square(z):
    points = np.array([[-20, -20, z], [-20, 20, z], [20, -20, z], [20, 20, z]]) * 0.001
    return surface_samples([({"POSITION": points}, np.array([[0, 1, 2], [2, 1, 3]]))])


def test_blocker_between_light_and_surface_is_separate_from_self_shadow():
    points = np.array([[0, 0, 0], [0, 0, 0]])
    normals = np.array([[0, 0, 1], [0, 0, -1]])
    blocked = exposure(points, normals, square(0), square(10))
    assert np.isfinite(blocked).all()
    assert np.all((0 <= blocked) & (blocked <= 1))
    assert np.max(blocked[:, 0]) < 0.02
    assert blocked[0, 1] > 0.6
    assert blocked[1, 1] < 0.02


def test_occlusion_of_face_is_not_counted_twice_by_the_hair_layer():
    blocked = exposure(np.zeros((1, 3)), np.array([[0, 0, 1]]), square(10), square(10))
    assert blocked[0, 0] > 0.6
    np.testing.assert_allclose(blocked[:, 0], blocked[:, 1])
