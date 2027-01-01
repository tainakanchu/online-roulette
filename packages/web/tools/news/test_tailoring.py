"""The short sleeves join two continuous holes, without extra open edges on the torso."""

from types import SimpleNamespace

import numpy as np

from geometry import Mesh
from tailoring import CREW_SIDES, crew_armholes, crew_collar


def test_crew_armhole_tags_follow_each_boundary_once():
    rows, cols = 54, 80
    phi = np.linspace(0, 2 * np.pi, cols, endpoint=False)
    y = np.linspace(0, 1, rows)[:, None]
    panel = np.stack(np.broadcast_arrays(np.sin(phi), y, np.cos(phi)), axis=-1)
    shirt = Mesh("Polo")
    form = SimpleNamespace(shoulder=1.396, center=0.091)
    collar = crew_collar(form, panel[-1], phi)
    crew_armholes(shirt, panel, np.zeros((rows, cols, 4)), collar)
    attrs, faces = shirt.parts["StaffShirt"][0]
    tags = attrs["_CLOTH"][:, 2]
    # 裾と襟を除く境界は袖に縫い込む二周だけ。タグに欠番や飛び越しがあると布がねじれる。
    edges = np.stack((faces, np.roll(faces, -1, axis=1)), axis=2).reshape(-1, 2)
    pairs, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    assert counts.max() == 2
    boundary = pairs[counts == 1]
    assert len(boundary) == 2 * (cols + CREW_SIDES)
    # No loose edge between the band and the shoulder, even under the strap.
    binding = (attrs["_CLOTH"][:, 3] == 1) & (tags == 0)
    assert binding.sum() == cols
    assert not binding[boundary].any()
    for side in [-1, 1]:
        indices = np.flatnonzero(side * tags > 1)
        order = indices[np.argsort(side * tags[indices])]
        np.testing.assert_array_equal(side * tags[order], np.arange(2, CREW_SIDES + 2))
        assert np.all(attrs["POSITION"][order, 0] * side > 0)
        seam = np.stack((order, np.roll(order, -1)), axis=1)
        actual = boundary[side * tags[boundary[:, 0]] > 1]
        assert set(map(tuple, np.sort(seam, axis=1))) == set(map(tuple, actual))
