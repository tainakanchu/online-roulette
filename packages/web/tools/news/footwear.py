"""Shape lasts around the ankle pivot. Local dimensions are in metres."""

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import map_coordinates

from geometry import curve, grid, normals, unit


def profile_rows(points, tolerance):
    """Keep a whole cross section if any of its tracks veers off the chord."""
    keep = {0, len(points) - 1}
    intervals = [(0, len(points) - 1)]
    while intervals:
        a, b = intervals.pop()
        consecutive = b <= a + 1
        if consecutive:
            continue
        edge = points[b] - points[a]
        span = np.sum(edge**2, axis=1)
        delta = points[a + 1 : b] - points[a]
        t = np.clip(np.sum(delta * edge, axis=2) / np.maximum(span, 1e-20), 0, 1)
        error = np.sum((delta - edge * t[:, :, None]) ** 2, axis=2).max(axis=1)
        i = error.argmax()
        straight = error[i] <= tolerance**2
        if straight:
            continue
        mid = a + 1 + i
        keep.add(mid)
        intervals.extend([(a, mid), (mid, b)])
    return np.array(sorted(keep))


def fit_last(mesh, panel, material, tolerance, closed=False):
    # Simplify whole rings, not isolated triangles. Adjacent stations still
    # share the same side edges at the toe, the heel and the bound opening.
    rows, columns = panel.shape[:2]
    along = profile_rows(panel, tolerance)
    tracks = panel.transpose(1, 0, 2)
    if closed:
        across = profile_rows(np.concatenate([tracks, tracks[:1]]), tolerance)[:-1]
    else:
        across = profile_rows(tracks, tolerance)
    ids = (along[:, None] * columns + across).ravel()
    points = panel.reshape(-1, 3)
    # Preserve the original normals. Long flat runs must not pull the
    # highlight away from the rounded edge of a three-millimetre welt.
    shading = normals(points, grid(rows, columns, closed))
    # The opening needs two tracks but they coincide over the closed toe.
    # Share normals there so a moving highlight cannot split down the centre.
    if not closed:
        joined = np.linalg.norm(panel[:, 0] - panel[:, -1], axis=1) < 1e-9
        edge = shading.reshape(rows, columns, 3)
        edge[joined, 0] = edge[joined, -1] = unit(edge[joined, 0] + edge[joined, -1])
    faces = grid(len(along), len(across), closed)
    selected = points[ids]
    a, b, c = selected[faces].transpose(1, 0, 2)
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    mesh.add(selected, faces[area > 1e-14], material, normal=shading[ids])


def seam(length, panel, depth, track):
    """Sample the lasted leather itself so sewing cannot float above the vamp."""
    stations = np.interp(depth, length, np.arange(len(length)))
    return np.column_stack(
        [map_coordinates(axis, (stations, track), order=1) for axis in np.moveaxis(panel, 2, 0)]
    )


def shoe(body, lower, ankle):
    if body.crew:
        sneaker(body, lower, ankle)
        return
    x, _, z = ankle
    floor = body.origin[1]
    pump = body.female
    side = np.sign(x)
    # Stations from the back of the heel to the toe. Each gives a half width,
    # outsole height and upper height. The waist of the shoe clears the floor.
    samples = np.array(
        [
            [-0.061, 0.001, 0.0660, 0.113],
            [-0.057, 0.016, 0.0655, 0.118],
            [-0.048, 0.025, 0.0645, 0.121],
            [-0.031, 0.029, 0.0630, 0.114],
            [-0.011, 0.029, 0.0590, 0.098],
            [0.018, 0.030, 0.0440, 0.078],
            [0.046, 0.033, 0.0200, 0.061],
            [0.076, 0.039, 0.0065, 0.046],
            [0.086, 0.039, 0.0054, 0.042],
            [0.104, 0.037, 0.0054, 0.038],
            [0.125, 0.030, 0.0061, 0.034],
            [0.143, 0.018, 0.0080, 0.029],
            [0.151, 0.009, 0.0096, 0.024],
            [0.153, 0.001, 0.0102, 0.021],
        ]
        if pump
        else [
            [-0.074, 0.003, 0.026, 0.089],
            [-0.066, 0.026, 0.026, 0.093],
            [-0.039, 0.037, 0.025, 0.084],
            [0.009, 0.039, 0.022, 0.106],
            [0.044, 0.041, 0.017, 0.111],
            [0.082, 0.046, 0.011, 0.082],
            [0.122, 0.051, 0.010, 0.053],
            [0.151, 0.05, 0.010, 0.043],
            [0.184, 0.04, 0.013, 0.037],
            [0.204, 0.026, 0.018, 0.034],
            [0.211, 0.015, 0.020, 0.033],
            [0.214, 0.003, 0.021, 0.030],
        ]
    )
    last = PchipInterpolator(samples[:, 0], samples[:, 1:])
    length = np.linspace(samples[0, 0], samples[-1, 0], 87)
    # Hit both lips exactly. Ending between two stations leaves an upright
    # bridge across the toe opening and a spike at the top of the counter.
    start, end = (-0.052, 0.089) if pump else (-0.058, 0.025)
    for edge in (start, end):
        length[np.argmin(np.abs(length - edge))] = edge
    if pump:
        length = np.sort(np.r_[length, start + 0.00038, end - 0.00038])
    else:
        length = np.sort(np.r_[length, 0.2128, 0.2137])
    width, rise, upper = last(length).T
    center = x - side * 0.005 * np.exp(-(((length - 0.153) / 0.047) ** 2))
    phi = np.linspace(-np.pi, np.pi, 48, endpoint=False)
    cross = np.sin(phi)
    # The stitched welt protrudes slightly beyond the leather.
    flare = 0.0003 if pump else 0.0014

    def band(a, b, w, material):
        xx = center[:, None] + w[:, None] * np.sign(cross) * np.abs(cross) ** 0.43
        level = 0.5 + 0.5 * np.sign(np.cos(phi)) * np.abs(np.cos(phi)) ** 0.25
        yy = a[:, None] + (b - a)[:, None] * level
        shell = np.stack((xx, floor + yy, z + np.broadcast_to(length[:, None], xx.shape)), axis=2)
        shell[[0, -1], :, 0] = center[[0, -1], None]
        if not pump:
            # Let the welt project beyond the turn-under at both ends, not
            # just along the sides where it follows the measured half width.
            front = np.clip((length - 0.167) / 0.047, 0, 1)
            back = np.clip((-length - 0.042) / 0.032, 0, 1)
            shell[:, :, 2] += flare * (front**2 - back**2)[:, None]
        fit_last(lower, shell, material, 0.00012, True)

    bottom = np.maximum(0, rise - (0.006 if pump else 0.010))
    band(bottom, rise, width + flare, "Outsole")
    band(rise - 0.0008, rise + (0.0009 if pump else 0.0017), width + flare * 0.84, "Welt")
    # The heel is a separate block, narrower towards the heel lift.
    t = np.linspace(0, 1, 8)[:, None]
    heel_y = 0.064 if pump else 0.025
    heel_z = -0.042 + 0.003 * t**2 if pump else -0.031
    hx, hz = (0.016, 0.014) if pump else (0.033, 0.031)
    exponent = 0.51 if pump else 0.62
    taper = (0.312 + 0.89 * t**2.7) if pump else (0.89 + 0.1 * t)
    heel = np.stack(
        np.broadcast_arrays(
            x + hx * taper * np.sign(cross) * np.abs(cross) ** exponent,
            floor + t * heel_y,
            z + heel_z + hz * taper * np.sign(np.cos(phi)) * np.abs(np.cos(phi)) ** exponent,
        ),
        axis=2,
    )
    cap = np.broadcast_to(heel[0].mean(axis=0), (1, len(phi), 3))
    fit_last(lower, np.concatenate([cap, heel]), "Shoes" if pump else "Outsole", 0.00014, True)
    # Cut the opening into the top, leaving a visible bound edge on both sides.
    opening = 2 * np.sqrt(np.maximum(0, (length - start) * (end - length))) / (end - start)
    gap = np.arcsin(np.clip((0.0305 if pump else 0.027) * opening / width, 0, 0.95))
    angle = gap[:, None] + np.linspace(0, 1, 49) * (2 * np.pi - 2 * gap[:, None])
    above = np.cos(angle)
    height = 0.5 + 0.5 * np.sign(above) * np.abs(above) ** 0.79
    # A symmetric oval would touch the sole only along its centre, exposing
    # a wide ledge. Wrap both uppers over the feather edge of the last.
    if pump:
        height /= height[:, :1]
    height = np.where(above < 0, 0.5 * (1 - np.abs(above) ** 0.11), height)
    leather = np.stack(
        np.broadcast_arrays(
            center[:, None] + width[:, None] * np.sin(angle),
            floor + rise[:, None] + height * (upper - rise)[:, None],
            z + length[:, None],
        ),
        axis=2,
    )
    # Compression at the ball only reaches across the vamp. A sinusoid
    # around the whole shoe reads like ridged plastic on the cap and quarters.
    across = side * np.sin(angle)
    flex = length[:, None] + 0.006 * across**2 - 0.0037 * across
    wrinkle = 0.72 * np.exp(-(((flex - 0.103) / 0.0038) ** 2))
    wrinkle += np.exp(-(((flex - 0.116 - 0.004 * across) / 0.0034) ** 2))
    wrinkle += 0.55 * np.exp(-(((flex - 0.126) / 0.0027) ** 2))
    leather[:, :, 1] -= (0.00035 if pump else 0.0015) * wrinkle * height**2 * (1 - 0.67 * across**2)
    if pump:
        leather[[0, -1], :, 0] = center[[0, -1], None]
        leather[:, :, 1] -= 0.0022 * (1 - height) ** 4
        # Keep the back seam on the inside of the rounded heel counter.
        radius = np.exp(-(((length + 0.060) / 0.018) ** 2))[:, None]
        leather[:, :, 2] += radius * (0.014 * (height - 0.46) ** 2 - 0.002)
    upper_panel = leather
    if not pump:
        # The rounded last still has a non-zero width at each end. Join
        # the open cross sections so the floor cannot show through the calfskin.
        leather[:, :, 1] -= 0.0045 * (1 - height) ** 3
        ends = leather[[0, -1]].copy()
        ends[:, :, 0] = center[[0, -1], None]
        ends[:, :, 2] += np.array([[-0.0004], [0.000135]])
        upper_panel = np.concatenate([ends[:1], leather, ends[1:]])
    fit_last(lower, upper_panel, "Shoes", 0.00014)

    def at(value):
        return int(np.argmin(np.abs(length - value)))

    first, last_row = at(start), at(end)
    lips = leather[first : last_row + 1][:, [0, -1]]
    lower.tube(np.concatenate((lips[:, 0], lips[-2::-1, 1])), 0.00069 if pump else 0.0012, "Welt", 7)
    # Stocking or sock visible through the opening, fitted to the instep.
    u = np.linspace(0, 1, 18)[None, :, None]
    lining = lips[:, 0, None, :] * (1 - u) + lips[:, 1, None, :] * u
    # The pump already contains the continuous scanned instep. Keep the lining
    # below it or the two surfaces meet in a sharp, upright ring at the ankle.
    crown = -0.011 if pump else 0.004
    lining[:, :, 1] += crown * np.sin(u[0, :, 0] * np.pi) - 0.0015
    fit_last(lower, lining, "Hosiery", 0.000105)
    if pump:
        return
    # Cap-toe double seam, side panels, closed facings and five pairs of eyelets.
    for row in [at(0.143), at(0.146)]:
        lower.tube(np.concatenate((leather[row, -13:], leather[row, :14])), 0.00063, "Welt", 6)
    for sign in (-1, 1):
        # Sew the quarter seam on the curved vamp. A line between a few
        # world-space control points cuts into the leather near the eyelets.
        depth = np.linspace(0.009, 0.0815, 23)
        track = np.interp(depth, [0.009, 0.031, 0.055, 0.074, 0.0815], [13.2, 10.2, 7.3, 6, 3])
        track = track if sign > 0 else leather.shape[1] - 1 - track
        lower.tube(seam(length, leather, depth, track), 0.00084, "Welt", 6)
        lower.tube([leather[at(s), 3 * sign] for s in np.linspace(0.025, 0.084, 17)], 0.00085, "Welt", 6)
    for depth in np.linspace(0.027, 0.075, 5):
        row = at(depth)
        ends = leather[row, [2, -3]]
        mid = ends.mean(0)
        mid[1] = floor + upper[row] + 0.0023
        for point in ends:
            lower.ellipsoid(point, (0.0023, 0.0014, 0.0023), "Outsole", 10, 6)
        lower.tube(curve([ends[0], mid, ends[1]], 9), 0.0012, "Lace", 7)


def sneaker(body, lower, ankle):
    # Keep a broad rolling toe and an inset heel. A flat, pointed extrusion
    # gives the outsole a vertical notch at each end and exposes the big toe.
    x, _, z = ankle
    u = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, 54))
    length = -0.066 + 0.254 * u
    width, top = PchipInterpolator(
        [-0.066, -0.062, -0.050, -0.022, 0.019, 0.072, 0.118, 0.145, 0.166, 0.183, 0.188],
        [
            [0.001, 0.078],
            [0.018, 0.092],
            [0.035, 0.104],
            [0.041, 0.110],
            [0.042, 0.121],
            [0.045, 0.091],
            [0.050, 0.066],
            [0.049, 0.056],
            [0.041, 0.049],
            [0.021, 0.042],
            [0.001, 0.035],
        ],
    )(length).T
    toe = np.clip((length - 0.112) / 0.076, 0, 1)
    heel = np.clip((-length - 0.037) / 0.029, 0, 1)
    bottom = body.origin[1] + 0.011 * toe**2 + 0.003 * heel**2
    edge = bottom + 0.018 - 0.003 * u
    center = x - np.sign(x) * 0.006 * toe
    angle = np.linspace(0, np.pi * 2, 32, endpoint=False)
    lateral, rise = np.sin(angle), -np.cos(angle)
    for sole in [True, False]:
        r = width + (0.0015 if sole else -0.0003)
        across = np.sign(lateral) * np.abs(lateral) ** (0.39 if sole else 0.82)
        h = 0.5 + 0.5 * np.sign(rise) * np.abs(rise) ** (0.32 if sole else 0.88)
        if sole:
            base, cap = bottom, edge
        else:
            h = np.where(rise < 0, 0.5 * (1 - np.abs(rise) ** 0.135), h)
            base, cap = edge - 0.004, body.origin[1] + top
        v = np.stack(
            np.broadcast_arrays(
                center[:, None] + r[:, None] * across,
                base[:, None] + (cap - base)[:, None] * h,
                z + length[:, None],
            ),
            axis=-1,
        )
        # Draw the full vertical edge at both ends. Collapsing it to the
        # centroid leaves a V-shaped notch where the rubber meets the toe.
        v[[0, -1], :, 0] = center[[0, -1], None]
        if sole:
            v[:, :, 2] += (0.0013 * toe**2 - 0.001 * heel**2)[:, None]
        fit_last(lower, v, "Rubber" if sole else "Sneakers", 0.00019 if sole else 0.00022, True)
        if sole:
            continue
        # The two quarters and the cap wrap down to the sole.
        for station in (-0.042, 0.122):
            path = v[np.argmin(abs(length - station)), 6:27]
            lower.tube(path, 0.00084, "Welt", 6)
        for sign in [-1, 1]:
            stations = np.array([0.019, 0.036, 0.065, 0.089, 0.108])
            path = seam(length, v, stations, 16 + sign * np.array([4.2, 4.1, 4.05, 4.1, 4.35]))
            lower.tube(path, 0.0012, "Welt", 6)
        hole = np.linspace(0, 2 * np.pi, 9)
        across = np.linspace(-1, 1, 10)
        for depth in [0.041, 0.066, 0.091]:
            for sign in (-1, 1):
                at = depth + sign * 0.009 * across
                path = seam(length, v, at, 16 + 3.08 * across)
                path[:, 1] += (0.0011 + 0.0018 * sign) * (1 - across**2) + 0.0013
                lower.tube(path, 0.00175, "Lace", 7)
                for i in (-1, 1):
                    ring = seam(
                        length,
                        v,
                        depth + 0.009 * sign * i + 0.004 * np.sin(hole),
                        16 + 3.08 * i + 0.41 * np.cos(hole),
                    )
                    ring[:, 1] += 0.0007
                    lower.tube(ring, 0.00075, "Welt", 6, caps=False)
