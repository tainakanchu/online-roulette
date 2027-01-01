"""The reduced last keeps the shoe silhouette and separate stitched details."""

from types import SimpleNamespace

import numpy as np
import pytest

from footwear import profile_rows, shoe
from geometry import Mesh


def test_straight_runs_leave_the_turn_of_every_track_intact():
    # 曲がる断面が列ごとにずれても、同じ断面で両方の曲がり角を保つ。
    length = np.linspace(0, 1, 101)
    points = np.zeros((len(length), 2, 3))
    points[:, :, 2] = length[:, None]
    points[:, 0, 0] = np.minimum(length, 0.23)
    points[:, 1, 1] = np.maximum(length, 0.78)
    np.testing.assert_array_equal(profile_rows(points, 0.0001), [0, 23, 78, 100])


@pytest.mark.parametrize(
    "role,sole,upper,laces,limit",
    [
        ("AnchorM", "Outsole", "Shoes", 5, 15000),
        ("AnchorF", "Outsole", "Shoes", 0, 12000),
        ("AD", "Rubber", "Sneakers", 6, 6500),
    ],
)
def test_reduced_shoes_keep_ground_contact_and_stitching(role, sole, upper, laces, limit):
    # 片足の描画量と、底・甲・縁・紐の独立した形状を保証する。
    body = SimpleNamespace(origin=(0, 0, 0), female=role == "AnchorF", crew=role == "AD")
    lower = Mesh("Bottoms")
    shoe(body, lower, np.array([0.1, 0.08, 0]))
    assert lower.parts[upper] and lower.parts["Welt"]
    assert len(lower.parts.get("Lace", [])) == laces
    assert min(part["POSITION"][:, 1].min() for part, _ in lower.parts[sole]) == pytest.approx(0)
    # 靴底のつま先・かかとでゴムや革がV字の一点につぶれない。
    bottom = lower.parts[sole][0][0]["POSITION"]
    for end in [bottom[:, 2].min(), bottom[:, 2].max()]:
        assert np.ptp(bottom[bottom[:, 2] == end, 1]) > 0.005
    total = 0
    for parts in lower.parts.values():
        for data, faces in parts:
            total += len(faces)
            assert np.isfinite(data["POSITION"]).all()
            np.testing.assert_allclose(np.linalg.norm(data["NORMAL"], axis=1), 1)
    assert total <= limit


def test_pump_heel_block_is_inside_the_back_of_the_sole():
    # 後ろから見てヒール付け根の角が靴底の外周にはみ出さない。
    body = SimpleNamespace(origin=(0, 0, 0), female=True, crew=False)
    lower = Mesh("Bottoms")
    shoe(body, lower, np.array([0.1, 0.08, 0]))
    sole = lower.parts["Outsole"][0][0]["POSITION"]
    heel = lower.parts["Shoes"][0][0]["POSITION"]
    stations = np.unique(sole[:, 2])
    width = [np.max(np.abs(sole[sole[:, 2] == z, 0] - 0.1)) for z in stations]
    assert heel[:, 2].min() > stations.min()
    assert (np.abs(heel[:, 0] - 0.1) < np.interp(heel[:, 2], stations, width)).all()


def test_cap_toe_shares_normals_across_the_centre_line():
    body = SimpleNamespace(origin=(0, 0, 0), female=False, crew=False)
    lower = Mesh("Bottoms")
    shoe(body, lower, np.array([0.1, 0.08, 0]))
    upper = lower.parts["Shoes"][0][0]
    points = upper["POSITION"]
    land = (points[:, 2] > 0.15) & (points[:, 1] > 0.034)
    # 面が同じ位置を覆っていても、左右の法線が違えば反射光で継ぎ目が割れる。
    _, group, counts = np.unique(points[land].round(8), axis=0, return_inverse=True, return_counts=True)
    shared = np.flatnonzero(counts == 2)
    assert len(shared) > 3
    for index in shared:
        left, right = upper["NORMAL"][land][group.ravel() == index]
        np.testing.assert_allclose(left, right, atol=1e-8)
