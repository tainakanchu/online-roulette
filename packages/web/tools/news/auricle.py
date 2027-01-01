"""Local ear folds in the fitted GNM pinna, without a separate seam at the temple."""

import numpy as np
from geometry import normals
from scipy.interpolate import CubicSpline
from scipy.spatial import cKDTree


def _ribbon(uv, controls):
    # A single circular falloff makes the thin forks as broad as the
    # antihelix trunk. Interpolate local radii and taper at the free ends.
    knots = np.asarray(controls)
    length = np.r_[0, np.cumsum(np.linalg.norm(np.diff(knots[:, :2], axis=0), axis=1))]
    samples = CubicSpline(length, knots, bc_type="natural")(np.linspace(0, length[-1], int(length[-1] * 8) + 1))
    distance, index = cKDTree(samples[:, :2]).query(uv)
    radius, weight = samples[index, 2:].T
    return weight * np.exp(-((distance / np.maximum(radius, 0.5)) ** 2))


def _folds(uv):
    # Coordinates run from the tragus to the posterior edge, in a local
    # 42 by 54 mm chart. Depth follows the cartilage, not the view ray.
    u, v = uv.T
    helix = _ribbon(
        uv,
        [
            (-15, 9, 3, 0.45),
            (-12, 17, 3.6, 0.6),
            (-4, 22, 3.3, 0.38),
            (6, 23.1, 2.9, 0.51),
            (14.2, 19.6, 2.8, 0.84),
            (17.7, 12, 2.4, 1.05),
            (17.6, 4, 2.35, 1.11),
            (13.6, -6.3, 2.4, 0.94),
            (7.5, -13.7, 2.8, 0.62),
            (0, -19.5, 3.1, 0.12),
        ],
    )
    scapha = _ribbon(
        uv,
        [
            (-6, 17, 2.1, 0.12),
            (3.1, 18.1, 1.65, 0.68),
            (11, 16.5, 1.65, 1.4),
            (13.2, 9, 1.8, 1.64),
            (13, 4, 1.6, 1.47),
            (10.2, -4.4, 1.8, 1.21),
            (5, -11.9, 2.1, 0.92),
            (-1, -18, 2.3, 0.06),
        ],
    )
    stem = _ribbon(
        uv,
        [
            (-4, -10.4, 2.2, 1.43),
            (1.5, -9, 2.5, 1.22),
            (6, -4, 3.1, 1.9),
            (7.2, 3.6, 3.4, 2.6),
            (5.1, 8.1, 3.1, 2.67),
            (0.7, 12.7, 2.55, 2.32),
            (-2.6, 16.4, 2, 0.38),
        ],
    )
    lower_fork = _ribbon(
        uv, [(4.5, 8, 2.6, 1.3), (0.1, 8.1, 2.13, 3.06), (-4.8, 9.9, 1.97, 2.22), (-8.1, 13, 1.7, 0.13)]
    )
    root = _ribbon(
        uv,
        [
            (-15.2, 12.3, 2.3, 0.05),
            (-14, 6.9, 2.9, 1.64),
            (-11, 4.6, 2.4, 2.44),
            (-7.2, 3.9, 1.85, 2.01),
            (-3.6, 2.5, 1.31, 0.41),
        ],
    )

    def pad(x, y, w, h):
        return np.exp(-(((u - x) / w) ** 2 + ((v - y) / h) ** 2))

    stem = np.hypot(stem, lower_fork)
    fossa = pad(6.7, 13.7, 3.8, 2.6)
    tragus = pad(-16.2, -3.1, 3.7, 4.2)
    antitragus = pad(-5.2, -10.6, 3.6, 2.85)
    notch = pad(-11.8, -10.4, 2.9, 3.7)
    canal = pad(-11.6 + 0.33 * (v + 3), -3.1, 3.3, 5.1) * (1.0 - 0.94 * tragus)
    lobe = pad(-10, -19.7, 7.6, 5.7)
    emboss = helix - scapha + stem + root - fossa
    emboss += 3.67 * tragus + 1.21 * antitragus - 1.78 * notch - 1.19 * canal + 0.82 * lobe
    shade = (
        0.65 * canal
        + 0.29 * pad(-8, -1.8, 8.2, 7.6)
        + 0.27 * notch
        + 0.159 * scapha
        + 0.135 * fossa
        + 0.17 * pad(-6.7, 6.2, 3.9, 1.8)
    )
    return emboss, np.clip(shade, 0, 1)


def fit_ears(vertices, faces, mask):
    """Keep the headset and earring contacts fixed on the outer contour."""
    # GNM reuses TEXCOORD_1 on the teeth and eyes. At this stage those
    # vertices still share storage with the face but belong to other draws.
    ear = np.zeros(len(vertices), dtype=bool)
    ear[faces] = True
    ear &= mask[:, 0] < -0.99
    if not np.any(ear):
        return
    shading = normals(vertices, faces)
    for side in (-1, 1):
        selected = ear & (vertices[:, 0] * side > 0)
        if not np.any(selected):
            continue
        outward = np.array([0.87 * side, 0, 0.493])
        posterior = np.array([0.493 * side, 0, -0.87])
        points = vertices[selected] * 1000
        plane = np.c_[points @ posterior, points[:, 1]]
        extent = np.ptp(plane, axis=0)
        uv = (plane - plane.min(0)) / extent - 0.5
        height, blocked = _folds(uv * [42, 54])
        incidence = shading[selected] @ outward
        full = np.zeros(len(vertices))
        full[selected] = incidence
        patch = faces[selected[faces].any(1)]
        a, b = patch.ravel(), np.roll(patch, 1, axis=1).ravel()
        counts = np.maximum(1, np.bincount(a, minlength=len(full)))
        for _ in range(2):
            mean = np.bincount(a, full[b], minlength=len(full)) / counts
            full += 0.67 * (mean - full)
        incidence = full[selected]
        facing = np.clip((incidence + 0.41) / 1.05, 0, 1)
        facing *= facing * (3 - 2 * facing)
        # Keep the back of the ear out of the conchal bowl and do not
        # pull the recessed skin through to the far side on thin ears.
        envelope = np.clip((0.5 - np.abs(uv)) * [12, 17], 0, 1).min(1)
        # The upper attachment can face outward behind the free rim.
        # A normal test alone folds its thin triangles through the pinna.
        depth = points @ outward
        distance, index = cKDTree(plane).query(plane, k=48)
        cover = (depth[index] - depth[:, None] - 0.97 * distance).max(1)
        visible = 1 - np.clip((cover - 2.0) / 3.6, 0, 1)
        visible *= visible * (3 - 2 * visible)
        height *= (extent[1] / 54) ** 1.55 * facing * envelope * visible
        vertices[selected] += height[:, None] * outward * 0.001
        mask[selected, 1] = blocked * np.clip(incidence + 0.46, 0, 1)
