"""Rest-pose visibility for the presenter's face, neck, and the underside of the bob."""

import numpy as np
from scipy.ndimage import maximum_filter


def surface_samples(parts):
    # Mesh density differs by orders of magnitude between the nose and
    # throat. Sampling vertices alone leaves holes in the shadow of the jaw.
    samples = []
    for data, faces in parts:
        points = data["POSITION"][faces]
        longest = np.linalg.norm(points - np.roll(points, 1, axis=1), axis=-1).max(axis=1)
        steps = np.clip(np.ceil(longest / 0.003), 1, 16).astype(int)
        for count in np.unique(steps):
            u, v = np.triu_indices(count + 1)
            bary = np.stack((u, v - u, count - v), axis=-1) / count
            sampled = (bary @ points[steps == count]).reshape(-1, 3)
            samples.append(sampled)
    # A finer lattice than the depth map avoids directional bands at the ear.
    return np.unique(np.rint(np.vstack(samples) * 1000).astype(int), axis=0) * 0.001


def exposure(pos, normals, face, hair, directions=160):
    """Cosine-weighted fraction of blocked sky, with and without hair."""
    blocked = np.zeros((len(pos), 2))
    weights = np.zeros(len(pos))
    spacing = 0.002
    points = np.vstack((face, hair))
    radius = int(np.ceil(np.linalg.norm(np.vstack((points, pos)), axis=1).max() / spacing)) + 4
    size = radius * 2 + 1
    depth = np.empty((size, size))
    for i in range(directions):
        # Fibonacci samples avoid the concentration of probes at the zenith.
        up = 1 - (2 * i + 1) / directions
        a = i * np.pi * (3 - np.sqrt(5))
        tangent = np.array([np.cos(a), 0, np.sin(a)])
        direction = np.cross([0, 1, 0], tangent) * np.sqrt(1 - up * up) + [0, up, 0]
        axes = np.stack((tangent, np.cross(direction, tangent), direction), axis=1)
        cosine = np.clip(normals @ direction, 0, 1)
        weight = cosine * (1 + 0.55 * up)
        weights += weight
        cx, cy, level = (pos @ axes).T
        x, y, z = (points @ axes).T
        xx = np.rint(cx / spacing).astype(int) + radius
        yy = np.rint(cy / spacing).astype(int) + radius
        u = np.rint(x / spacing).astype(int) + radius
        v = np.rint(y / spacing).astype(int) + radius
        depth.fill(-1)
        # In a 3x3 gather, the extremes including rounding are two cells
        # apart on each axis. Project that distance onto the tangent plane;
        # a constant upper limit casts false shadows at grazing angles.
        slope = np.sqrt(1 - cosine**2) / np.maximum(0.001, cosine)
        bias = np.maximum(0.002, 2 * np.sqrt(2) * spacing * slope)
        for layer, selection in enumerate((slice(len(face)), slice(len(face), None))):
            np.maximum.at(depth, (v[selection], u[selection]), z[selection])
            front = maximum_filter(depth, size=3)[yy, xx]
            blocked[:, layer] += weight * np.clip((front - level - bias) / 0.004, 0, 1)
    return blocked / np.maximum(weights[:, None], 1e-9)


def bake_visibility(head, cap):
    data, faces = head.parts["Face"][0]
    ids = np.unique(faces)
    samples = surface_samples(head.parts["Face"])
    bob = surface_samples([part for parts in cap.parts.values() for part in parts])
    visibility = np.zeros((len(data["POSITION"]), 2))
    visibility[ids] = exposure(data["POSITION"][ids], data["NORMAL"][ids], samples, bob)
    # Blend adjacent probes on the same side of the skin. Spatial blur
    # alone would leak the inside of the mouth onto the lower lip.
    src, dst = faces.ravel(), np.roll(faces, 1, axis=1).ravel()
    counts = np.bincount(src, minlength=len(visibility))
    for _ in range(3):
        total = np.zeros_like(visibility)
        np.add.at(total, src, visibility[dst])
        visibility = 0.46 * visibility + 0.54 * total / np.maximum(1, counts[:, None])
    data["TEXCOORD_2"] = visibility
