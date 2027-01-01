"""Regression checks for comparing two angle tracks against one source video."""

import csv
import json

import pytest
from compare_face import (
    BEFORE_ANGLE,
    VIEWS,
    combine,
    export_csv,
    export_points,
    summarize,
)


@pytest.fixture
def sources():
    return {
        view: {
            "units": "source px",
            "crop": [576, 28, 134],
            "origin": "upper left of crop",
            "labels": {"mouth": "口", "eyeGap": "目頭間"},
            "indices": {"mouth": [13, 14, 61, 291], "eyeGap": [133, 362]},
            "coverage": {"total": 3, "detected": 3, "profile": 0},
            "frames": [
                {
                    "id": i,
                    "angle": angle,
                    "points": [[0, 0]] * 478,
                    "parts": {"mouth": [0, 0, 10, 4], "eyeGap": [0, 0, 20, 0]},
                }
                for i, angle in enumerate((7, 352, 353))
            ],
        }
        for view in VIEWS
    }


def write_sources(sources, folder):
    paths = [folder / f"{view}.json" for view in VIEWS]
    for view, path in zip(VIEWS, paths, strict=True):
        path.write_text(json.dumps(sources[view]))
    return paths


def test_original_mode_accepts_sparse_frames_but_requires_the_same_angle(sources, tmp_path):
    before = sources["before"]
    before["frames"].pop()
    before["coverage"]["total"] -= 1
    data = combine(write_sources(sources, tmp_path))
    assert data["frames"][2]["before"] is None
    assert "angle" not in data["frames"][0]["before"]
    assert "pooled" not in summarize(data)
    before["frames"][0]["angle"] = 12
    with pytest.raises(ValueError, match="angle"):
        combine(write_sources(sources, tmp_path))


@pytest.mark.parametrize("export", [export_csv, export_points])
def test_aligned_exports_preserve_the_original_angle_by_id(sources, tmp_path, export):
    before = sources["before"]["frames"]
    before[0]["angle"] = 12
    before.reverse()
    data = combine(write_sources(sources, tmp_path), align_by_frame=True)
    assert [f["before"]["angle"] for f in data["frames"]] == [12, 352, 353]
    path = tmp_path / "rows.csv"
    export(data, path)
    with path.open(encoding="utf-8-sig") as file:
        rows = csv.reader(file)
        header = next(rows)
        assert header[-1] == BEFORE_ANGLE
        assert {(row[0], row[1], row[-1]) for row in rows} == {
            ("0", "7", "12"),
            ("1", "352", "352"),
            ("2", "353", "353"),
        }


@pytest.mark.parametrize(
    ("view", "key", "value"),
    [
        ("before", "crop", [577, 28, 134]),
        ("now", "indices", {}),
        ("before", "units", "mm"),
        ("now", "origin", "center"),
        ("before", "labels", {}),
        ("before", "frames", []),
        ("now", "frames", []),
    ],
)
def test_alignment_rejects_incompatible_sources(sources, tmp_path, view, key, value):
    sources[view][key] = value
    with pytest.raises(ValueError, match=view):
        combine(write_sources(sources, tmp_path), align_by_frame=True)


@pytest.mark.parametrize(
    ("view", "key", "value"),
    [("before", "id", 1), ("now", "id", 5), ("now", "angle", 8), ("before", "angle", 361)],
)
def test_alignment_rejects_duplicate_or_foreign_ids_and_wrong_angles(sources, tmp_path, view, key, value):
    sources[view]["frames"][0][key] = value
    with pytest.raises(ValueError, match=view):
        combine(write_sources(sources, tmp_path), align_by_frame=True)


def test_pool_uses_reference_angles_and_only_complete_triplets(sources, tmp_path):
    first, outside, missed = sources["before"]["frames"]
    first.update(angle=10, points=[[3, 4]] * 400 + [[6, 8]] * 78)
    first["parts"]["mouth"] = [3, 4, 9, 6]
    outside["angle"] = 360
    missed.update(points=[], parts={})
    data = combine(write_sources(sources, tmp_path), align_by_frame=True)
    summary = summarize(data)
    assert summary["parts"]["eyeGap"]["count"] == 1
    pool = summary["pooled"]
    assert (pool["frames"], pool["pointCount"], pool["boxCount"]) == (1, 478, 1)
    assert "eyeGap" not in pool["boxParts"]
    assert pool["before"] == {
        "pointMedian": 5,
        "pointP90": 10,
        "centerMedian": 5,
        "widthMedianAbsoluteError": 1,
        "heightMedianAbsoluteError": 2,
    }
    assert set(pool["now"].values()) == {0}


def test_each_visible_box_contributes_one_observation(sources, tmp_path):
    for source in sources.values():
        source["frames"][0]["parts"]["nose"] = [1, 1, 5, 5]
    sources["now"]["frames"][0]["parts"]["nose"] = [1, 8, 5, 5]
    data = combine(write_sources(sources, tmp_path), align_by_frame=True)
    pool = summarize(data)["pooled"]
    # Two exact mouth matches and one 7 px nose error.
    assert pool["boxCount"] == 3
    assert pool["now"]["centerMedian"] == 0


def test_missing_detections_do_not_look_like_zero_error(sources, tmp_path):
    for frame in sources["now"]["frames"]:
        frame.update(points=[], parts={})
    data = combine(write_sources(sources, tmp_path), align_by_frame=True)
    pool = summarize(data)["pooled"]
    assert pool["frames"] == 0
    assert set(pool["now"].values()) == {None}
    assert set(pool["before"].values()) == {None}
