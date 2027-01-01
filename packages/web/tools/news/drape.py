"""Drape made-to-measure panels onto an already posed fitting form, in metres.

The pattern edges share particle indices at the seam (GarmentCodeData, ECCV 2024).
Each distance constraint carries its own multiplier within a time step (XPBD,
Macklin et al. 2016). At runtime only the much coarser secondary motion is solved.
"""

from dataclasses import dataclass

import numpy as np
from geometry import unit


@dataclass(frozen=True)
class Fabric:
    warp: float
    weft: float
    shear: float
    bend: float
    ease: float
    clearance: float


# Compliance per unit particle mass for length, cross-grain, bias and bending.
SUITING = Fabric(2e-7, 4e-7, 6e-6, 5e-5, 0.006, 0.0018)
COTTON = Fabric(5e-7, 1e-6, 1e-5, 1.7e-4, 0.011, 0.001)
KNIT = Fabric(1.2e-6, 3.6e-6, 1.9e-5, 2.4e-4, 0.019, 0.0012)
DT = 1 / 180


def cut_panel(placed, ease):
    """Draft a flat panel from section widths and the length along its grainline."""
    widths = np.linalg.norm(np.diff(placed, axis=1), axis=2)
    length = np.median(np.linalg.norm(np.diff(placed, axis=0), axis=2), axis=1)
    # Independently unrolling every column would bake wrinkles into the cut.
    grain = np.r_[0.0, np.cumsum(length) * (1 + ease)]
    across = np.pad(np.cumsum(widths, axis=1), ((0, 0), (1, 0)))
    across -= 0.5 * across[:, -1:]
    return np.stack(np.broadcast_arrays(across, grain[:, None]), axis=2)


def sew(placed, seams, closed, fabric):
    rows, cols = placed.shape[:2]
    ids = np.arange(rows * cols).reshape(rows, cols)
    edges = []
    for start, end in zip(seams, seams[1:]):
        columns = np.arange(start, end + 1)
        if closed:
            columns %= cols
        panel = cut_panel(placed[:, columns], fabric.ease)
        grid = ids[:, columns]
        # The seam has a single warp constraint even when the pattern pieces
        # have different widths. Cross-grain and bias edges meet at its nodes.
        limit = None if not closed and end == cols - 1 else -1

        def edge(p, q, compliance):
            rest = np.linalg.norm(panel[p] - panel[q], axis=2)
            edges.append((grid[p].ravel(), grid[q].ravel(), rest.ravel(), np.full(rest.size, compliance)))

        edge(np.s_[:-1, :limit], np.s_[1:, :limit], fabric.warp)
        edge(np.s_[:, :-1], np.s_[:, 1:], fabric.weft)
        edge(np.s_[:-1, :-1], np.s_[1:, 1:], fabric.shear)
        edge(np.s_[1:, :-1], np.s_[:-1, 1:], fabric.shear)
        edge(np.s_[:-2, :limit], np.s_[2:, :limit], fabric.bend)
        edge(np.s_[:, :-2], np.s_[:, 2:], fabric.bend)
    return tuple(np.concatenate(group) for group in zip(*edges))


def drape(placed, obstacle, normal, pinned, fabric, seams, *, closed=True):
    """Fit in a local chart per body part, keeping both sides of a bent elbow distinct."""
    a, b, rest, compliance = sew(placed, seams, closed, fabric)
    inverse = np.logical_not(pinned).astype(float).ravel()
    x = placed.copy().reshape(-1, 3)
    last = x.copy()
    # A normal and a signed offset remain valid after skinning because
    # the arm and its sleeve use the same chain and longitudinal parameters.
    n = unit(normal).reshape(-1, 3)
    boundary = obstacle.reshape(-1, 3) + fabric.clearance * n
    smooth = compliance / (DT * DT)
    scale = 1 / (inverse[a] + inverse[b] + smooth)
    base = placed.reshape(-1, 3)
    for _ in range(24):
        v = (x - last) * 0.75
        last[:] = x
        v[:, 1] -= 9.81 * DT * DT
        x += v * inverse[:, None]
        multiplier = np.zeros_like(rest)
        for _ in range(3):
            delta = x[b] - x[a]
            distance = np.maximum(np.linalg.norm(delta, axis=1), 1e-9)
            change = (rest - distance - smooth * multiplier) * scale * 0.22
            multiplier += change
            correction = delta * (change / distance)[:, None]
            for k, axis in enumerate(correction.T):
                x[:, k] += inverse * (np.bincount(b, axis, len(x)) - np.bincount(a, axis, len(x)))
            # Limit sliding to the neighbourhood of the sampled body section.
            offset = x - base
            x[:] = (
                base + offset * np.minimum(1, 0.006 / np.maximum(np.linalg.norm(offset, axis=1), 1e-9))[:, None]
            )
            depth = np.sum((boundary - x) * n, axis=1)
            x += np.maximum(0.0, depth)[:, None] * n
    # Store the remaining inward travel for the browser's contact projection.
    travel = np.sum((x - boundary) * n, axis=1)
    if not np.isfinite(x).all() or travel.min() < -1e-8:
        raise ValueError("Invalid cloth contact after dressing")
    contact = np.column_stack((n, np.maximum(0.0, travel)))
    return x.reshape(placed.shape), contact.reshape((*placed.shape[:2], 4))
