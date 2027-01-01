"""Tailoring details for the male presenter. Pattern dimensions are in metres."""

import numpy as np
from geometry import curve, unit
from scipy.interpolate import LinearNDInterpolator, PchipInterpolator


def trouser_seat(body, neutral, upright, rest, blend):
    # The suit is cut on an upright form. Shaping the two legs separately in the
    # seated bind pose gives the front rise an inverted V as the wearer stands.
    x, y, z = rest.T
    _, hip, depth = body.legs[1][0, :3]
    forward = np.clip((z - 0.008) / 0.082, 0, 1)
    front = blend * forward**2 * (3 - 2 * forward)
    axis = np.interp(y, [0.74, 0.8, 0.88, 0.95, 1], [0.013, 0, 0.01, 0.024, 0.036])
    width = 0.772 + 0.050 * np.exp(-(((y - 0.739) / 0.079) ** 2))
    neutral[:, 0] = upright[:, 0] + front * (x * width - upright[:, 0])
    neutral[:, 1] = upright[:, 1] + front * (hip + 0.89 * (y - 0.904) - upright[:, 1])
    # Leave room over each thigh. A fitted crotch is joined at the inseam,
    # but the wool above it bridges to the fly before the first pressed fold.
    side = x / 0.100
    thigh = 1 - np.exp(-((side / 0.54) ** 2))
    ease = (0.012 + 0.022 * thigh) * np.exp(-(((y - 0.704) / 0.083) ** 2))
    fly = np.clip((y - 0.782) / 0.042, 0, 1) * np.exp(-(((x - 0.005) / 0.025) ** 4))
    tension = y - 0.794 - 0.38 * np.abs(x) - 0.008 * side
    fold = 0.0066 * np.exp(-((tension / 0.015) ** 2)) - 0.0042 * np.exp(-(((tension + 0.016) / 0.013) ** 2))
    fold += 0.0038 * np.exp(-(((tension - 0.039) / 0.019) ** 2))
    # The press continues past the top of the thigh and fades at the hip.
    # Incidental folds gather obliquely where the pocket meets the quarter.
    crease = np.abs(x) - 0.108 + 0.089 * (y - 0.71)
    press = np.exp(-np.abs(crease) / 0.010) * np.clip((0.847 - y) / 0.067, 0, 1)
    pocket = y - 0.748 - 0.63 * np.abs(x) + 0.005 * side
    ripple = np.exp(-(((np.abs(x) - 0.118) / 0.047) ** 2)) * np.sin(136 * pocket)
    fold += 0.006 * ripple * np.exp(-((pocket / 0.051) ** 2))
    face = depth + 0.002 + 0.67 * (z - axis) + ease + 0.0025 * fly + fold * thigh + 0.009 * press
    # The raised inseam of the body scan produces a sharp horizontal pinch.
    # Drop the fork into the space between the two pressed creases, leaving
    # the waist and the outside leg lengths unchanged.
    fork = np.exp(-(((y - 0.752) / 0.085) ** 2) - (x / 0.124) ** 2)
    neutral[:, 1] -= blend * 0.012 * fork
    neutral[:, 2] = upright[:, 2] + front * (face + 0.004 * fork - upright[:, 2])

    # Releasing the pleat below the pocket throws short diagonal folds
    # across the pressed crease. Relaxing them with the seat flattens the
    # yarn into a continuous smooth cylinder.
    draw = y - 0.779 + 0.39 * (np.abs(x) - 0.057) + 0.005 * side
    gather = np.exp(-((draw / 0.013) ** 2)) - 0.72 * np.exp(-(((draw - 0.014) / 0.011) ** 2))
    gather += 0.58 * np.exp(-(((draw + 0.025 + 0.112 * x) / 0.012) ** 2))
    slack = np.exp(-(((np.abs(x) - 0.104) / 0.062) ** 2))
    return front * (0.0045 * gather * slack + 0.0030 * press)


def waistband(body, base, panel, y, average, cloth):
    # Cutting the closest triangle to the top leaves a saw-toothed edge. Block
    # the open loop to the height of the facing, relaxing the last few rows.
    edges = np.stack((panel, np.roll(panel, 1, axis=1)), axis=2).reshape(-1, 2)
    unique, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    boundary = np.unique(unique[counts == 1])
    rim = boundary[y[boundary] > 0.90]
    _, hip, depth = body.legs[1][0, :3]
    x, _, z = base[rim].T
    angle = np.arctan2(x / 0.143, (z - depth + 0.012) / 0.101)
    goal = np.column_stack(
        (0.144 * np.sin(angle), hip + 0.054 - 0.003 * np.cos(angle), depth - 0.012 + 0.101 * np.cos(angle))
    )
    delta = np.zeros_like(base)
    for _ in range(26):
        delta[rim] = goal - base[rim]
        delta = average @ delta
    delta[rim] = goal - base[rim]
    base += delta
    # Keep the woven stripe on the blocked edge, even across short triangles.
    band = np.clip((y - 0.916) / 0.036, 0, 1)
    cloth[:, 3] += band * (base[:, 1] - hip + 0.796 - cloth[:, 3])


def belt(body, bottoms):
    # The leather sits over the blocked waistband. The inside edge returns
    # below the shirt so the band stays open at the top when viewed from above.
    _, hip, depth = body.legs[1][0, :3]
    phi = np.linspace(0, 2 * np.pi, 112, endpoint=False)
    profile = np.array(
        [
            [-0.0016, 0.037],
            [0.000, 0.036],
            [0.0011, 0.0365],
            [0.0017, 0.038],
            [0.0017, 0.064],
            [0.0011, 0.066],
            [0.000, 0.0665],
            [-0.0016, 0.066],
            [-0.0016, 0.037],
        ]
    )
    radius, height = profile.T[:, :, None]
    x = (0.146 + radius) * np.sin(phi)
    y = hip + height - 0.003 * np.cos(phi)
    z = depth - 0.012 + (0.103 + radius) * np.cos(phi)
    bottoms.surface(np.stack((x, y, z), axis=2), "Belt", True)

    # A snug leather keeper wraps both edges of the strap. A detached
    # tube would stand clear of the leather at the top and the back.
    angle = np.linspace(0.186, 0.248, 8)
    r, h = np.array(
        [
            [-0.002, 0.034],
            [0.002, 0.034],
            [0.0037, 0.035],
            [0.0048, 0.037],
            [0.0048, 0.065],
            [0.0037, 0.067],
            [0.002, 0.068],
            [-0.002, 0.068],
        ]
    ).T[:, :, None]
    keeper = np.stack(
        (
            (0.146 + r) * np.sin(angle),
            hip + h - 0.003 * np.cos(angle),
            depth - 0.012 + (0.103 + r) * np.cos(angle),
        ),
        axis=2,
    )
    bottoms.surface(keeper, "Belt")

    # Brushed, rounded rectangular frame. The prong turns on the left bar.
    corners = []
    for i in range(4):
        a = np.linspace(i, i + 1, 6) * np.pi / 2
        cx = 0.017 if i in (0, 3) else -0.017
        cy = 0.014 if i in (0, 1) else -0.014
        corners.append(np.column_stack([cx + 0.0028 * np.cos(a), cy + 0.0028 * np.sin(a), np.zeros_like(a)]))
    center = np.array([0.002, hip + 0.048, depth + 0.094])
    path = np.concatenate(corners + [corners[0][:1]])
    bottoms.tube(center + path, 0.0015, "Buckle", 10, caps=False)
    bottoms.tube(center + [[-0.019, 0, 0], [-0.006, 0, 0.001], [0.020, 0, 0.001]], 0.00087, "Buckle", 8)
    bottoms.tube(center + [[-0.019, -0.0032, 0], [-0.019, 0.0032, 0]], 0.0020, "Buckle", 12)
    # Zero limb ownership keeps the belt on the pelvis. Without it the rig
    # classifies every rigid part of the bottoms as footwear.
    for material in ("Belt", "Buckle"):
        for attrs, _ in bottoms.parts[material]:
            attrs["TEXCOORD_0"] = np.zeros((len(attrs["POSITION"]), 2))
            attrs["TEXCOORD_1"] = np.zeros((len(attrs["POSITION"]), 2))


def waist_taper(body, y, span=0.097):
    # The fitted waistband tapers inward over the pelvis. The cotton runs
    # inside the trousers while the wool skims their outer surface.
    t = np.clip(1 + (body.hip + 0.085 - y) / span, 0, 1)
    return t**2 * (3 - 2 * t)


def shirt_tuck(body, y, phi):
    # The cotton is gathered all around the waist. A front-only adjustment
    # would expose the shirt over the waistband at the sides and back.
    side, front = np.sin(phi), np.cos(phi)
    depth = np.where(front > 0, 0.033 + 0.010 * side**2, 0.032)
    offset = np.stack((0.040 * side, np.zeros_like(side), depth * front), axis=1)
    span = 0.213 - 0.104 * np.maximum(0, front) ** 3
    return waist_taper(body, y, span)[:, :, None] * offset


def coat_front(body, shell, base, y, phi, button, width):
    x = shell[:, :, 0]
    front = np.cos(phi)
    side = np.where(phi > np.pi, -1, 1)
    top = body.shoulder
    # Light canvas over the chest carries the roll of the lapel. Press
    # the lower fronts towards the fastening, with one crease per dart.
    chest = np.exp(-(((y - 1.092) / 0.101) ** 2)) * np.maximum(0, front)
    opening_band = np.clip((y - top + 0.041) / 0.059, 0, 1) ** 1.7
    front_edge = np.maximum(0, front) ** 2
    shell[:, :, 1] += opening_band * front_edge * 0.019
    shell[:, :, 2] += opening_band * (0.011 * front_edge - 0.004 * np.minimum(0, front) ** 4)
    shell[:, :, 0] += opening_band * np.sin(phi) * 0.0045
    shell[:, :, 2] += 0.0068 * chest * (0.75 + 0.25 * np.cos(41 * x + 2.8))
    shell[:, :, 2] -= 0.005 * np.maximum(0, -front) ** 2 * np.exp(-(((y - 1.084) / 0.093) ** 2))
    across_button = np.exp(-(((y - button) / 0.064) ** 2)) * front_edge
    shell[:, :, 2] += 0.0055 * across_button * np.exp(-((x / 0.076) ** 4))
    overlap = np.clip((0.011 - width) / 0.014, 0, 1)
    shell[:, :, 2] += 0.0053 * overlap * (side > 0) * np.exp(-((x / 0.048) ** 4))
    # Keep a little spring in the unfastened edge, strongest at the hole.
    lip = np.exp(-(((y - button + 0.089) / 0.065) ** 2)) * (side > 0) * front_edge
    shell[:, :, 2] += 0.0019 * lip * np.exp(-(((x - width) / 0.016) ** 2))
    taper = 0.0155 * waist_taper(body, y) * np.maximum(0, front) ** 3
    # Leave room for the buckle and ease out the lower corners before
    # pressing. The waistband is narrower than the thigh directly below it.
    waist = body.legs[1][0, 1]
    belt = np.exp(-(((y - waist - 0.047) / 0.047) ** 2) - (x / 0.066) ** 4)
    quarter = np.exp(-(((np.abs(x) - 0.104) / 0.070) ** 2)) * np.clip((body.hip + 0.056 - y) / 0.081, 0, 1)
    taper -= np.maximum(0, front) * (0.0053 * belt + 0.007 * quarter)
    shell[:, :, 2] -= taper
    base[:, :, 2] -= taper
    line = y - button - 0.007 - np.abs(x) * (0.59 + 0.072 * side)
    folds = 0.0021 * np.exp(-((line / 0.018) ** 2)) - 0.0014 * np.exp(-(((line + 0.023) / 0.015) ** 2))
    folds -= 0.0017 * np.exp(-(((y - button - 0.011 + 0.43 * np.abs(x)) / 0.014) ** 2))
    return folds * np.exp(-(((np.abs(x) - 0.080) / 0.060) ** 2))


def press(panel, contact, amount, turn_hem=False):
    """Smooth compression between courses, preserving clearance over the form."""
    # Press along the grain, preserving the curved darts across it. The lapel
    # fold lines and the shirt opening must keep their cut positions.
    rest = panel.copy()
    low, middle, high = panel[:-2], panel[1:-1], panel[2:]
    weight = amount[1:-1, :, None]
    for _ in range(7):
        spacing = np.maximum(high[:, :, 1] - low[:, :, 1], 0.001)
        t = np.clip((middle[:, :, 1] - low[:, :, 1]) / spacing, 0, 1)
        midpoint = low + (high - low) * t[:, :, None]
        middle += weight * (midpoint - middle)
    if turn_hem:
        # On the rounded quarters the grain changes direction at the corner.
        # Pressing only down the warp leaves a notch at the end of each row.
        weight = 0.29 * np.linspace(1, 0, 12)[:, None, None]
        for side in (-1, 1):
            hem = panel[:12, ::side][:, :13]
            for _ in range(6):
                hem[:, 1:-1] += weight * (hem[:, :-2] + hem[:, 2:] - 2 * hem[:, 1:-1])
                hem[0, 0] += 0.24 * (hem[1, 0] + hem[0, 1] - 2 * hem[0, 0])
    normal = contact[:, :, :3]
    travel = contact[:, :, 3] + np.sum(normal * (panel - rest), axis=2)
    panel -= normal * np.minimum(travel, 0)[:, :, None]
    contact[:, :, 3] = np.maximum(travel, 0)


def shape_neckline(body, points, phi):
    # A horizontal neck opening leaves a white band above the tie knot. Drop the
    # centre front, but keep the yoke against the back of the neck.
    depth = np.maximum(0, np.cos(phi))
    height = np.clip((points[:, :, 1] - body.shoulder + 0.064) / 0.072, 0, 1)
    points[:, :, 1] -= 0.022 * depth**3 * height**2
    # Release the cotton from the collar points into the tucked placket.
    x, y, z = np.moveaxis(points, 2, 0)
    distance = np.abs(x) - 0.029 - 0.086 * (body.shoulder - y)
    slack = np.exp(-((distance / 0.017) ** 2) - (((y - body.shoulder + 0.11) / 0.108) ** 2))
    z += 0.00145 * depth**3 * slack * np.sin(367 * x + 16 * y + np.sin(54 * y))


def placket(body, shirt, support):
    """Overlap the centre fronts, with a topstitched facing and small shirt buttons."""
    x = np.linspace(-0.014, 0.014, 9)
    y = np.linspace(body.hip + 0.097, body.shoulder - 0.016, 65)[:, None]
    rim = 0.014 - np.abs(x)
    z = support(x, y) + 0.0009 + 0.00046 * np.exp(-((rim / 0.002) ** 2))
    panel = np.stack(np.broadcast_arrays(x, y, z), axis=2)
    facing = np.zeros((*panel.shape[:2], 4))
    facing[:, :, 0], facing[:, :, 1] = x - x[0], y
    facing[:, :, 2], facing[:, :, 3] = 3, x[-1] - x
    shirt.surface(panel, "Shirt", cloth=facing)
    for edge in (0, -1):
        fold = panel[:, edge]
        turnover = np.stack((fold, fold - [0, 0, 0.0015]), axis=1)
        cut = np.repeat(facing[:, edge, None], 2, axis=1)
        shirt.surface(turnover, "Shirt", flip=edge == 0, cloth=cut)
    for h in body.shoulder - 0.021 - np.arange(6) * 0.088:
        center = np.array([0, h, support(0, h) + 0.00169])
        shirt.ellipsoid(center, (0.0043, 0.0043, 0.00105), "Shirt", 14, 7)
        attrs = shirt.parts["Shirt"][-1][0]
        xy = (attrs["POSITION"] + shirt.origin - center)[:, :2]
        attrs["_CLOTH"] = np.column_stack((xy, np.full(len(xy), -1), np.zeros(len(xy))))


def shirt_collar(body, shirt, edge, phi, support, thickness):
    # The inside of the fold follows the neck section, which tapers above
    # the clavicle. The nape and the front button do not share a height.
    azimuth = np.minimum(phi, 2 * np.pi - phi)
    a = np.deg2rad([0, 15, 30, 45, 60, 75, 90, 135, 180])
    height = body.shoulder + PchipInterpolator(
        a, [-0.001, 0.009, 0.019, 0.029, 0.038, 0.043, 0.045, 0.045, 0.045]
    )(azimuth)
    radius = body.neck + PchipInterpolator(
        a, [-0.003, -0.0018, -0.001, 0.0011, 0.0011, -0.0002, -0.0014, -0.0028, -0.0026]
    )(azimuth)
    radial = np.stack((np.sin(phi), np.zeros_like(phi), np.cos(phi)), axis=1)
    crease = radial * radius[:, None]
    crease[:, 1] = height
    crease[:, 2] += body.center
    t = np.linspace(0, 1, 10)[:, None, None]
    stand = edge[None] + (crease - edge)[None] * t
    # Roll the cotton inward at the shoulder. A straight line between
    # yoke and fold would cut through the wool at the sides of the neck.
    stand[:, :, [0, 2]] = crease[None, :, [0, 2]] + (edge - crease)[None, :, [0, 2]] * (1 - t) ** 2.55
    # A short return tucks into the neckline, under the turn of the head.
    lining = crease - radial * 0.0032 - [0, 0.0018, 0]
    panel = np.concatenate([stand, lining[None]])
    facing = np.zeros((*panel.shape[:2], 4))
    facing[:, :, 2] = 1
    shirt.surface(panel, "Shirt", True, cloth=facing)

    # Lay the points against the chest. Between the rolled edge and its tip
    # each wing arches over the silk and runs beneath the jacket at the side.
    mid = len(phi) // 2
    tail = PchipInterpolator(
        np.deg2rad([0, 15, 30, 45, 60, 75, 90, 120, 150, 180]),
        [
            [0.040, -0.048, 0.080],
            [0.052, -0.038, 0.077],
            [0.062, -0.027, 0.070],
            [0.068, -0.018, 0.062],
            [0.075, -0.009, 0.048],
            [0.079, -0.002, 0.026],
            [0.077, 0.005, 0.000],
            [0.062, 0.007, -0.039],
            [0.036, 0.008, -0.061],
            [0, 0.009, -0.070],
        ],
    )(phi[: mid + 1])
    tail += [0, body.shoulder, body.center]
    t = np.linspace(0, 1, 21)[:, None]
    roll = (1 - np.exp(-12 * t)) * (1 - t) ** 0.78
    arc = np.maximum(0, np.cos(phi[: mid + 1]))
    wings = []
    for side in (-1, 1):
        start = crease[np.arange(mid + 1) * side]
        hem = tail * [side, 1, 1]
        hem[:3, 2] = support(*hem[:3, :2].T) + 0.002
        wing = start[None] + (hem - start)[None] * t[:, :, None]
        wing[:, :, 2] += roll * (0.0215 * arc**2 + 0.0037 * arc)
        wing[:, :, 0] += side * np.sin(np.pi * t) * (0.004 * arc + 0.001 * np.sin(phi[: mid + 1]))
        # Follow the knot at the top of the fold. A straight V closes over
        # both its upper corners and leaves a diamond-shaped patch of silk.
        throat = (1 - np.exp(-14 * t)) * np.exp(-((t / 0.395) ** 2))
        wing[:, :, 0] += side * 0.0053 * throat * np.exp(-((phi[: mid + 1] / 0.33) ** 2))
        # Bend the point by less than the hem thickness to soften the
        # corner without lifting the cotton away from the chest.
        tip = np.exp(-(((1 - t) / 0.095) ** 2) - (phi[: mid + 1] / 0.073) ** 2)
        wing[:, :, 1] += 0.00072 * tip
        wing[:, :, 2] += 0.00067 * tip * side
        wings.append(wing[::-1, 0])
        # Only the free edges turn under. Capping the entire back would make
        # a solid triangular wedge in profile.
        normal = unit(np.cross(np.gradient(wing, axis=0), np.gradient(wing, axis=1))) * side
        # Keep the topstitching three millimetres from both exposed edges.
        across = np.cumsum(np.linalg.norm(np.diff(wing, axis=1), axis=2), axis=1)
        down = np.cumsum(np.linalg.norm(np.diff(wing, axis=0), axis=2), axis=0)
        cut = np.zeros((*wing.shape[:2], 4))
        cut[:, 1:, 0] = across
        cut[1:, :, 1] = down
        cut[:, :, 2] = 2
        cut[:, :, 3] = cut[[-1], :, 1] - cut[:, :, 1]
        shirt.surface(wing, "Shirt", flip=side > 0, cloth=cut)
        for section, outward in [(np.s_[:, 0], side < 0), (np.s_[-1, :], side < 0)]:
            fold = wing[section]
            facing = np.stack((cut[section], cut[section]))
            shirt.surface(
                np.stack((fold, fold - thickness * normal[section])), "Shirt", flip=outward, cloth=facing
            )
    return wings


def buttonhole(coat, panel, center, length, slope):
    # A narrow recessed channel and raised cord follow the actual lapel,
    # including its curvature. A straight strip would float at either end.
    p = panel.reshape(-1, 3)
    depth = LinearNDInterpolator(p[:, :2], p[:, 2])
    u = np.linspace(-1, 1, 13)
    v = np.array([-1, -0.61, -0.34, 0, 0.34, 0.61, 1])[:, None]
    x = center[0] + 0.5 * length * u
    y = center[1] + (x - center[0]) * slope + v * (0.00145 - 0.0013 * u**8)
    cord = np.exp(-(((np.abs(v) - 0.61) / 0.31) ** 2)) * (1 - u**8)
    z = depth(x, y) + 0.00028 + 0.00077 * cord
    cut = np.zeros((*z.shape, 4))
    cut[:, :, 0], cut[:, :, 1] = x, y
    cut[:, :, 3] = 1.31 * np.exp(-((v / 0.4) ** 2)) + 0.16 * cord
    coat.surface(np.stack(np.broadcast_arrays(x, y, z), axis=2), "SuitM", cloth=cut)


def jacket_collar(body, coat, edge):
    # The jacket collar turns down over the stand all the way round the
    # nape. Ease each end into the lapel roll so there is no vertical lip.
    p = np.linspace(0, 1, 13)[:, None]
    theta = np.arctan2(edge[:, 0], edge[:, 2] - body.center)
    facing = np.maximum(0, np.cos(theta))
    radial = np.stack((np.sin(theta), np.zeros_like(theta), np.cos(theta)), axis=1)
    peak = radial * (body.neck + 0.0067 + 0.012 * facing**2)[:, None]
    peak[:, 1] = body.shoulder + 0.037 - 0.017 * facing**2
    peak[:, 2] += body.center
    # The crown rolls behind the lapel, without crossing back over the cotton.
    gorge = np.minimum(np.abs(edge[:, 0]), 0.057)
    peak[:, 0] = np.sign(edge[:, 0]) * np.maximum(gorge, np.abs(peak[:, 0]))
    depth = np.minimum(np.arange(len(edge)), np.arange(len(edge))[::-1])
    taper = 1 - np.exp(-(depth + 0.6) / 6)
    lip = edge[None] + (peak - edge)[None] * (p * taper)[:, :, None]
    crown = (0.0038 - 0.0013 * facing) * np.sin(np.pi * p) * taper
    lip += radial[None] * (crown + 0.0019 * taper)[:, :, None]
    seam = edge - radial * 0.0003
    roll = lip[-1] + ([0, 0.001, 0] - radial * 0.0012) * taper[:, None]
    turn = lip[-1] - radial * 0.0034 * taper[:, None]
    lining = turn - (radial * 0.002 + [0, 0.005, 0]) * taper[:, None]
    panel = np.concatenate([seam[None], lip, roll[None], turn[None], lining[None]])
    arcs = np.cumsum(np.linalg.norm(np.diff(edge, axis=0), axis=1))
    cut = np.zeros((*panel.shape[:2], 4))
    cut[:, :, 0] = np.r_[0, arcs] - arcs[-1] / 2
    cut[:, :, 1] = panel[:, :, 1]
    cut[:, :, 2] = 1
    cut[:, :, 3] = np.linalg.norm(panel - lip[-1], axis=2)
    coat.surface(panel, "SuitM", cloth=cut)


def lapel_microphone(body, coat, surface_depth):
    """Locate the sprung jaw across the turned edge of the lapel."""
    mic = body.layer("Microphone")
    h = body.shoulder - 0.089

    def depth(x, y):
        return surface_depth(coat, "SuitM", x, y)

    # A through ray strikes the back panel inside the V. The first change
    # to the near surface locates the roll after the drape solver has run.
    inner, outer = 0.020, 0.059
    for _ in range(12):
        x = 0.5 * (inner + outer)
        on_lapel = depth(x, h) > body.center
        if on_lapel:
            outer = x
        else:
            inner = x
    pin = np.array([outer, h, depth(outer, h)])
    sample = outer + 0.012
    across = unit(np.array([0.018, -0.003, depth(outer + 0.018, h - 0.003) - pin[2]]))
    vertical = [0.002, 0.012, depth(sample + 0.002, h + 0.006) - depth(sample, h - 0.006)]
    normal = unit(np.cross(across, vertical))
    # Local offsets in mm share a rigid basis. Following the fabric normal
    # at each part independently would twist the hinge away from the capsule.
    basis = np.stack([across, np.cross(normal, across), normal]) / 1000

    def placed(offset):
        return pin + offset @ basis

    # A pressed spring wraps both sides of the wool. Its rounded shoulders
    # catch the key light along the bend rather than all over a flat box.
    spring = curve(
        [
            [11, -2.8, 1.2],
            [6, -4.0, 1.45],
            [1, -3.9, 1.55],
            [-1.3, -3.3, 1.55],
            [-2.3, -1.2, 1.55],
            [-1.2, 1.0, 1.55],
            [1, 1.8, 1.65],
            [7, 2.25, 1.8],
            [13, 1.85, 1.55],
            [16, 1.61, 1.1],
        ],
        28,
    )
    tangent = unit(np.gradient(spring[:, :2], axis=0))
    # Crown the front jaw and turn its edges under.
    theta = np.arange(14) * (2 * np.pi / 14)
    shoulder = np.cos(theta)
    crown = 0.45 * np.sin(theta) + 0.25 * (1 - shoulder**2)
    x, z, half_width = spring.T[:, :, None]
    jaw = np.stack(
        [x - tangent[:, 1, None] * crown, half_width * shoulder, z + tangent[:, 0, None] * crown], axis=2
    )
    mic.surface(placed(jaw), "Clip", True)
    mic.tube(placed([[15, 0, 1.9], [15, 0, 3.9]]), 0.0023, "Clip")
    mic.tube(placed([[15, 0, 3.7], [15, 0, 4.2]]), 0.00115, "Mic")
    mic.tube(placed([[17, -4, 4.3], [17, 5, 4.3], [17, 7, 4.3]]), [0.0017, 0.0021, 0.0030], "Clip")
    mic.ellipsoid(placed([17, 10.4, 4.7]), (0.0045, 0.0055, 0.0046), "Mic", 18, 12)
    # The strain-relief loop passes around the fold and ends behind it.
    slack = [[17, -3, 4.3], [15, -10, 5], [9, -12, 4], [1, -10, 2], [-2, -6, 0.3], [0, -5, -3.5], [6, -5, -4]]
    mic.tube(placed(curve(slack, 29)), 0.0008, "Mic", 8)
    return mic


def necktie(body, support, wings):
    tie = body.layer("Tie")
    u = np.sin(np.linspace(-np.pi / 2, np.pi / 2, 27))
    bevel = np.sqrt(np.maximum(0, 1 - u**2))
    top = body.shoulder

    def silk(x, y, front, back, wrap=None):
        face = np.stack(np.broadcast_arrays(x, y, front), axis=-1)
        lining = np.stack(np.broadcast_arrays(x, y, back), axis=-1)
        # Cut the knot on the bias, separately from the blade. Computing the
        # stripe orientation from height would switch it halfway up the knot.
        cloth = np.zeros((*face.shape[:2], 4))
        # Preserve the weft of the flat wrapping strip. Measuring the folded
        # silk itself at the wing tips forces the stripe to kink at the pinch.
        knot = wrap is not None
        weft = np.stack([x, wrap], axis=2) if knot else face
        lengths = np.cumsum(np.linalg.norm(np.diff(weft, axis=1), axis=2), axis=1)
        cloth[:, 1:, 0] = lengths
        cloth[:, :, 0] -= lengths[:, len(u) // 2 - 1 : len(u) // 2]
        cloth[:, :, 1] = top - y
        if knot:
            # Preserve the course across the upper turn. A projection onto
            # the front plane kinks the woven stripe as the knot rolls away.
            mid = len(u) // 2
            roll = np.r_[0, np.cumsum(np.linalg.norm(np.diff(face[:, mid], axis=0), axis=1))]
            cloth[:, :, 1] -= (roll - y[:, mid] + y[0, mid])[:, None]
        cloth[:, :, 2] = int(knot)
        cloth[:, :, 3] = np.minimum(cloth[:, :, 0] - cloth[:, :1, 0], cloth[:, -1:, 0] - cloth[:, :, 0])
        tie.surface(
            np.concatenate((face, lining[:, ::-1]), axis=1),
            "Tie",
            True,
            cloth=np.concatenate((cloth, cloth[:, ::-1]), axis=1),
        )
        for row in (0, -1):
            tie.surface(
                np.stack([face[row], lining[row]]),
                "Tie",
                flip=row == 0,
                cloth=np.stack((cloth[row], cloth[row])),
            )

    # Leave the full width of the blade intact behind the lapels. Only the
    # turned edge meets the shirt. Its small offset avoids a hard paper edge.
    turn = np.linspace(top - 0.071, top - 0.041, 21)
    y = np.r_[np.linspace(0.896, top - 0.071, 40, endpoint=False), turn][:, None]
    distance = top - y
    radius = PchipInterpolator(
        [0.041, 0.047, 0.052, 0.074, 0.106, 0.149, 0.21, 0.285],
        [0.0057, 0.0075, 0.0103, 0.019, 0.024, 0.027, 0.029, 0.031],
    )(distance)
    x = radius * u + 0.0014 * np.sin(17 * distance - 0.7)
    tucked = np.clip((y - 0.920) / 0.081, 0, 1)
    neck = np.exp(-(((distance - 0.048) / 0.035) ** 2))
    dimple = np.exp(-(((u + 0.106) / 0.247) ** 2) - (((distance - 0.053) / 0.022) ** 2))
    arch = 0.0044 * (1 - u**2) + 0.0009 * np.sin(6.7 * u + 22 * y)
    arch += 0.0012 * np.sin(5.2 * u + 4.5 * distance) * (1 - u**2)
    lift = tucked * (arch + neck * (0.0074 + 0.0016 * np.cos(u * 7)) - 0.0089 * dimple)
    lift += 0.00125 * bevel
    lift += 0.0015 * neck * np.exp(-(((np.abs(u + 0.106) - 0.40) / 0.22) ** 2))
    # Compress the blade inside the knot. With the full arch behind it,
    # the bright narrow stripe on the front blade pierced the lower turn.
    lift *= 1 - 0.72 * np.exp(-(((distance - 0.042) / 0.012) ** 2))
    front = support(x, y) + 0.0014 + lift
    silk(x, y, front, front - 0.0009 - 0.0016 * bevel)

    # A four-in-hand narrows just above the dimple. Its diagonal turn tucks
    # beneath the wing on one side instead of ending in a horizontal disc.
    s = np.sort(np.r_[0.009, 0.021, 0.061, 0.096, np.linspace(0, 0.9, 20), 0.938, 0.965, 0.982, 0.994, 1])[
        :, None
    ]
    width, height, depth = np.moveaxis(
        PchipInterpolator(
            [0, 0.06, 0.24, 0.58, 0.77, 0.89, 0.97, 1],
            [
                [0.0086, -0.0484, 0.0860],
                [0.0101, -0.047, 0.0893],
                [0.0113, -0.038, 0.0914],
                [0.0154, -0.025, 0.0896],
                [0.0180, -0.014, 0.0866],
                [0.0189, -0.0085, 0.0844],
                [0.0141, -0.0046, 0.073],
                [0.0099, -0.0018, 0.055],
            ],
        )(s),
        2,
        0,
    )
    x = width * u - 0.0008 * np.sin(3.5 * s)
    y = top + height - 0.0012 * s * u**2 + 0.0011 * u * (1 - 2 * s)
    # Turn the lower lip into the dimple. A flat cap would leave sharp
    # corners at both sides even though the knot narrows above the blade.
    lip = np.exp(-((s / 0.16) ** 2))
    y += lip * (0.0025 * (1 - bevel) + 0.0008 * u**2)
    radius = 0.0069 + 0.0038 * s
    front = body.center + depth - radius * (1 - bevel)
    front += 0.0005 * np.cos(4 * s + 3 * u) - 0.0006 * u
    front -= 0.00085 * np.exp(-(((s - 0.77 + 0.07 * u) / 0.043) ** 2))
    front -= 0.0026 * np.exp(-(((u + 0.112) / 0.266) ** 2) - ((s / 0.203) ** 2))
    # The shirt wings squeeze the sides of the knot. A uniform shift of the
    # silk towards the camera would expose the upper corners through the collar.
    for side, wing in zip((-1, 1), wings):
        clearance = side * (np.interp(y, wing[:, 1], wing[:, 0]) - x)
        limit = np.interp(y, wing[:, 1], wing[:, 2]) - 0.0028
        limit -= 0.0017 * np.exp(-(((top - y) / 0.005) ** 2))
        press = np.clip((0.008 - clearance) / 0.0062, 0, 1)
        front -= np.maximum(0, front - limit) * press**2 * (3 - 2 * press)
    back = np.minimum(front - 0.0009, body.center + 0.077 - 0.016 * s**2)
    silk(x, y, front, back, wrap=radius * bevel)
    return tie
