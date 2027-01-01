"""耳の立体化は顔の描画面の中で閉じ、同じ頂点配列を使う歯や瞳を動かさない。"""

import numpy as np

from auricle import fit_ears
from geometry import grid, normals


def test_pinna_is_mirrored_but_does_not_copy_occlusion_across_draws():
    u, v = np.meshgrid(np.arange(-21, 22), np.arange(-27, 28))
    right = np.column_stack((76 + 0.493 * u.ravel(), 83 + v.ravel(), -0.87 * u.ravel())) * 0.001
    vertices = np.vstack((right, right * [-1, 1, 1], [0.018, 0.104, 0.098], [0, 0, 0]))
    faces = grid(*u.shape)
    both = np.vstack((faces, faces[:, ::-1] + len(right)))
    anatomy = np.tile([-1.0, 0.0], (len(vertices), 1))
    # 末尾の歯と瞳は別の描画面。UVは耳と同じ負の値を取ることがある。
    anatomy[-2:, 1] = [0.44, 0.28]
    before = vertices.copy()
    fit_ears(vertices, both, anatomy)
    np.testing.assert_array_equal(vertices[-2:], before[-2:])
    np.testing.assert_array_equal(anatomy[-2:, 1], [0.44, 0.28])
    n = len(right)
    np.testing.assert_allclose(vertices[:n], vertices[n : 2 * n] * [-1, 1, 1], atol=1e-6)
    np.testing.assert_allclose(anatomy[:n], anatomy[n : 2 * n], atol=1e-5)
    relief = (vertices[:n] - right) @ [0.87, 0, 0.493]
    edge = ((abs(u) == 21) | (abs(v) == 27)).ravel()
    np.testing.assert_allclose(relief[edge], 0, atol=1e-10)
    assert relief.min() < -0.001 and relief.max() > 0.002
    assert (normals(vertices, both)[:n] * normals(before, both)[:n]).sum(1).min() > 0
    canal = anatomy[:n, 1].argmax()
    assert u.ravel()[canal] < 0 and v.ravel()[canal] < 0
    assert 0.65 < anatomy[canal, 1] < 1
    assert relief[canal] < 0
