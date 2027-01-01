"""Selective trouser tessellation must leave a single continuous surface."""

from types import SimpleNamespace

import numpy as np
from figure import stitched_panel, turn_trouser_hems
from geometry import normals


def test_all_shared_edge_splits_preserve_area_and_winding():
    points = np.array([[0, 0], [2, 0], [2, 2], [0, 2], [1, 0], [2, 1], [1, 1], [1, 2], [0, 1]], dtype=float)
    coarse = np.array([[0, 1, 2], [0, 2, 3]])
    midpoints = np.array([[4, 5, 6], [6, 7, 8]])
    for mask in range(32):
        # 共有辺と外周4辺の全組合せで、選択した頂点だけに同じ向きの面が張られる。
        keep = np.ones(9, dtype=bool)
        keep[4:] = mask & (1 << np.arange(5))
        faces = stitched_panel(coarse, midpoints, keep, points)
        np.testing.assert_array_equal(np.unique(faces), np.flatnonzero(keep))
        a, b, c = points[faces].transpose(1, 0, 2)
        area = np.linalg.det(np.stack([b - a, c - a], axis=1)) / 2
        assert np.all(area > 0)
        np.testing.assert_allclose(area.sum(), 4)
        # 内側の辺は必ず逆向きの相手を持つ。T字の継ぎ目は膝を曲げたときに裂ける。
        edges = np.stack([faces, np.roll(faces, -1, axis=1)], axis=2).reshape(-1, 2)
        directed = set(map(tuple, edges))
        for start, end in directed:
            middle = (points[start] + points[end]) / 2
            inside = np.all((middle > 0) & (middle < 2))
            if inside:
                assert (end, start) in directed


def test_turned_cuffs_are_continuous_and_move_with_the_cut():
    # The two ankles of the scan have different boundary lengths. Each return
    # keeps the outer skin weights and fabric sample even when an edge is tilted.
    for crew in (False, True):
        body = SimpleNamespace(crew=crew, origin=np.zeros(3), legs={})
        points, faces, tags, air, edges = [], [], [], [], []
        for side, count in ((-1, 23), (1, 29)):
            ankle = np.array([side * 0.12, 0.095, 0.0])
            body.legs[side] = ankle[None, :]
            angles = np.arange(count) * 2 * np.pi / count
            calf = len(points) + np.arange(count)
            shin = calf + count
            rim = shin + count
            edges.extend(rim)
            for height, weight in ((0.12, 0.74), (0.06, 0.91), (0.01, 0.95)):
                for angle in angles:
                    points.append(
                        ankle
                        + [0.06 * np.sin(angle), height + 0.003 * np.cos(7 * angle), 0.06 * np.cos(angle)]
                    )
                    tags.append([2 * side, weight + 0.01 * np.sin(angle)])
                    air.append([angle / (2 * np.pi), 0.8])
            for a, b in ((calf, shin), (shin, rim)):
                faces.extend(np.column_stack([a, b, np.roll(b, -1)]))
                faces.extend(np.column_stack([a, np.roll(b, -1), np.roll(a, -1)]))

        base = np.asarray(points)
        cloth = np.ones((len(base), 4))
        hips = np.zeros((len(base), 2))
        p, f, skin, cut, wind, _, shading = turn_trouser_hems(
            body,
            base,
            np.asarray(faces),
            np.asarray(tags),
            cloth,
            np.asarray(air),
            hips,
            normals(base, np.asarray(faces)),
        )
        # Only the waistband side of these test panels and each inner lip stay open.
        directed = np.stack([f, np.roll(f, -1, axis=1)], axis=2).reshape(-1, 2)
        assert len(set(map(tuple, directed))) == len(directed)
        pairs, counts = np.unique(np.sort(directed, axis=1), axis=0, return_counts=True)
        boundary = pairs[counts == 1]
        assert len(boundary) == 2 * len(edges)
        assert not np.isin(boundary, edges).any()
        assert np.all(np.ptp(skin[f, 0], axis=1) == 0)
        np.testing.assert_allclose(np.linalg.norm(shading, axis=1), 1)
        assert np.all(cut[edges, 3] == 0)
        assert np.all(wind[edges, 1] == 1)
        # Near a planted heel, no point of the shin should follow the foot more
        # than the edge below. Otherwise a forward step doubles the cuff back.
        assert np.max(skin[: len(base)][cut[: len(base), 3] != 0, 1]) < np.min(skin[edges, 1])
        for i in edges:
            same = (skin[:, 0] == skin[i, 0]) & (wind[:, 0] == wind[i, 0]) & (cut[:, 3] == 0)
            assert same.sum() >= 3
            assert np.all(skin[same, 1] == skin[i, 1])
            assert np.all(wind[same, 1] == 1)
            delta = p[same] - p[i]
            assert delta[:, 1].max() > 0.003
            assert 0.001 < np.linalg.norm(delta[:, [0, 2]], axis=1).max() < 0.0045
