"""Separate shell patterns. Distances in metres, with a collision form inside each layer."""

from itertools import pairwise

import menswear
import numpy as np
from drape import COTTON, KNIT, SUITING, drape
from geometry import grid, rings, unit
from footwear import shoe
from presenter import blouse, skirt
from scipy.interpolate import LinearNDInterpolator, PchipInterpolator, make_interp_spline

# Finished widths at folded edges, independent of the ease around the body.
JACKET_EDGE = 0.0016
SHIRT_EDGE = 0.00075
CREW_SIDES = 48


def hem_return(panel, phi, thickness):
    # The fold turns in twice. A solid cap would seal the inside of the garment.
    edge = panel[0]
    inset = edge - thickness * np.stack((np.sin(phi), np.zeros_like(phi), np.cos(phi)), axis=1)
    return np.stack((edge, inset, inset + [0, 0.006, 0]))


def crew_armholes(mesh, panel, contact, collar):
    """Keep the 80-column body grid for the pass and headset, cutting just the triangles."""
    rows, cols = panel.shape[:2]
    faces = grid(rows, cols, True).reshape(rows - 1, cols, 2, 3)
    keep = np.ones(faces.shape[:3], dtype=bool)
    # 袖の一周に合わせて丸く切る。格子に沿って直角に切ると、肩が上がるたびに
    # 脇から肩甲骨まで階段状のしわが浮き出る。
    widths = [3, 5, 6, 7, 8, 9, 9, 9, 9]
    span = widths + widths[-2::-1]
    start = rows - len(span) - 2
    for mid in (cols // 4, 3 * cols // 4):
        for row, (a, b) in enumerate(pairwise(span), start):
            width = min(a, b)
            left, right = mid - width, mid + width
            keep[row, left:right] = False
            if a == b:
                continue
            lo, hi = row * cols + left, row * cols + right
            keep[row, [left - 1, right], 1] = False
            faces[row, left - 1, 0] = [lo - 1, lo if a < b else lo + cols, lo + cols - 1]
            faces[row, right, 0] = [hi if a < b else hi + cols, hi + 1, hi + cols + 1]
    cut = faces[keep]
    edges = np.stack([cut, np.roll(cut, -1, axis=1)], axis=2).reshape(-1, 2)
    pairs, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    rim = np.unique(pairs[counts == 1])
    rim = rim[(rim // cols >= start) & (rim // cols < start + len(span))]
    tags = np.zeros((rows * cols, 4))
    for side, center in ((1, cols // 4), (-1, 3 * cols // 4)):
        ids = rim[np.abs(rim % cols - center) < cols // 4]
        row, col = np.divmod(ids, cols)
        angle = np.arctan2(side * (start + len(span) // 2 - row), side * (center - col))
        order = ids[np.argsort(angle % (2 * np.pi))]
        # 胸側から袖のUVと同じ向きに振る。襟リブが使う 0〜1 とは重ねない。
        tags[order, 2] = side * np.arange(2, CREW_SIDES + 2)
    # Matching the rib and the shoulder in the rest pose alone opens a slit
    # under the lanyard when the arm moves across the chest. Share that row.
    rib, weave = collar
    collar_faces = grid(len(rib), cols, True) + (rows - 1) * cols
    surface = np.concatenate((panel, rib[1:]))
    faces = np.concatenate((cut, collar_faces))
    marking = np.concatenate((tags[:-cols], weave.reshape(-1, 4)))
    clearance = np.concatenate((contact, np.zeros_like(weave[1:])))
    mesh.add(surface, faces, "StaffShirt", contact=clearance)
    mesh.parts["StaffShirt"][-1][0]["_CLOTH"] = marking


def bodice(body, mesh, material, placed, y, phi, cloth):
    # Front halves and back share both underarm seams.
    pin = np.zeros(placed.shape[:2], dtype=bool)
    pin[-3:] = True
    obstacle = body.torso(np.clip(placed[:, :, 1], body.hip, body.shoulder + 0.023), phi, -0.003)
    normal = body.torso(y, phi, 0.01) - body.torso(y, phi)
    tucked = material == "Shirt"
    if tucked:
        tuck = menswear.shirt_tuck(body, y, phi)
        placed -= tuck
        obstacle -= tuck
    n = len(phi)
    panel, contact = drape(placed, obstacle, normal, pin, cloth, [0, n // 4, 3 * n // 4, n])
    if tucked:
        weight = np.maximum(0, np.cos(phi)) ** 2 * np.clip((y - body.shoulder + 0.12) / 0.057, 0, 1)
        menswear.press(panel, contact, 0.56 * weight)
    if not body.crew:
        mesh.surface(panel, material, True, contact=contact)
    else:
        # Press the courses below the ribbing. Extending this through the
        # armholes would flatten the folds that form when the arms rise.
        chest = np.maximum(0, np.cos(phi)) ** 2 * np.clip((y - body.shoulder + 0.16) / 0.082, 0, 1)
        # The back breaks at the base of the collar. Keep the press narrower
        # here so the shoulder blades can still move independently.
        back = np.maximum(0, -np.cos(phi)) ** 3 * np.clip((y - body.shoulder + 0.08) / 0.052, 0, 1)
        menswear.press(panel, contact, 0.61 * chest + 0.58 * back)
        crew_armholes(mesh, panel, contact, crew_collar(body, panel[-1], phi))
        rim = hem_return(panel, phi, 0.00115)
        cloth = np.zeros((*rim.shape[:2], 4))
        cloth[1:, :, 3] = 0.29
        mesh.surface(rim, material, True, flip=True, cloth=cloth)
    return panel


def horn_button(coat, mat, center, slope=None, backing=None):
    angle = np.arange(32) * 2 * np.pi / 32
    radius = np.array([0.004, 0.0086, 0.0094, 0.0091, 0.0078, 0.0067, 0.0054, 0.0001])[:, None]
    depth = np.array([-0.003, -0.0003, 0.0005, 0.0032, 0.0039, 0.0034, 0.0024, 0.0022])[:, None]
    loose = slope is not None
    if loose:
        # The thread shank stays on the underlap when the lower button is
        # undone. Keeping the disc flush with the wool hides its whole rim.
        radius = np.vstack(([0.00135], [0.00112], [0.00142], radius))
        depth[1] = -0.0014
        depth = np.vstack(([-0.00465], [-0.0036], [-0.0030], depth))
    ring = np.stack(np.broadcast_arrays(radius * np.cos(angle), radius * np.sin(angle), depth), axis=2)
    if loose:
        ring[:, :, 2] += ring[:, :, :2] @ slope
    cut = np.zeros((*ring.shape[:2], 4))
    cut[:, :, :2] = ring[:, :, :2]
    cut[:, :, 2] = -1
    shape = ring + center
    # Give the shank the same collision plane as the wool beneath it. If
    # only the panel is pressed out by the shirt, it covers the button.
    contact = backing(shape[:, :, :2]) if backing is not None else None
    coat.surface(shape, mat, True, contact=contact, cloth=cut)


def tailored_front(body, coat, mat):
    top = body.shoulder
    button = 0.875 if body.female else 0.91
    # The two front edges meet at the button. A single strip wraps the back
    # between them, so the shirt remains visible inside the V at every yaw.
    y = np.linspace(body.hip - 0.017, top + 0.018, 72)[:, None]
    lower = np.clip((button - 0.011 - y) / (button - 0.011 - body.hip + 0.017), 0, 1)
    if body.female:
        width = np.interp(
            y,
            [0.59, button - 0.02, button, top - 0.087, top - 0.04, top + 0.018],
            [0.0004, 0.0004, 0.0001, 0.045, 0.049, body.neck - 0.003],
        )
        width += 0.023 * lower**1.5 + 0.037 * lower**7
    else:
        # Positive widths expose the shirt. At the button the two cut edges
        # pass each other, leaving a real overlap beneath the fastening.
        width = PchipInterpolator(
            [0.583, 0.618, 0.682, 0.716, 0.769, 0.826, button, 0.944, 0.99, 1.046, 1.109, 1.162, top + 0.018],
            [
                0.056,
                0.031,
                0.014,
                0.0047,
                -0.0007,
                -0.0028,
                -0.0135,
                0.0015,
                0.013,
                0.0275,
                0.0375,
                0.047,
                0.054,
            ],
        )(y)
    radius = body.form(np.clip(y, body.hip, top + 0.023))[..., 2]
    opening = np.arcsin(np.clip(width / (radius + 0.012), -0.98, 0.98))
    phi = opening + np.linspace(0, 1, 129) * (2 * np.pi - 2 * opening)
    gap = 0.0115 + 0.002 * np.exp(-(((y - top + 0.09) / 0.086) ** 2))
    base = body.torso(y, phi, 0.005)
    shell = body.torso(y, phi, gap)
    # Add a curved shoulder pad over the armhole and shape the roll at the neck.
    pad = np.exp(-(((y - top + 0.038) / 0.035) ** 2)) * np.abs(np.sin(phi)) ** 4
    shell[:, :, 1] += 0.005 * pad
    shell[:, :, 0] += 0.005 * pad * np.sin(phi)
    shell[:, :, 1] -= 0.012 * np.maximum(0, np.cos(phi)) ** 2 * np.clip(1 - (top + 0.018 - y) / 0.041, 0, 1)
    x = shell[:, :, 0]
    front = np.cos(phi)
    # Shorter centre fronts shape the lower quarters when they roll over the lap.
    hem = np.maximum(0, 1 - (y - body.hip + 0.017) / 0.104) ** 2
    side = np.where(phi > np.pi, -1, 1)
    edge = np.maximum(0, side * x - width)
    roll = np.exp(-((edge / 0.012) ** 2)) * np.maximum(0, front)
    shell[:, :, 1] += hem * (0.011 * np.maximum(0, front) ** 9 + 0.009 * roll)
    shell[:, :, 2] += roll * (0.0017 + lower**2 * (0.006 + 0.002 * np.sign(x)))
    dart = np.exp(-(((np.abs(x) - (0.087 + 0.023 * (y - 0.92))) / 0.0026) ** 2))
    waistline = np.exp(-(((y - 0.864) / 0.127) ** 2))
    shape = 0.0032 * waistline * np.sin(64 * y + 26 * x + 1.8 * np.sin(41 * x)) + 0.0011 * np.sin(
        99 * x + 7 * y
    )
    if not body.female:
        shape = 0.37 * shape + menswear.coat_front(body, shell, base, y, phi, button, width)
        # The outer wool clears the crease of each trouser leg. A straight
        # quarter would catch behind the knee as the wearer steps forward.
        shell[:, :, 1] -= hem * 0.0058 * roll
        thigh = np.exp(-(((np.abs(x) - 0.099) / 0.045) ** 2))
        shell[:, :, 2] += hem * (0.0075 * np.maximum(front, 0) ** 1.3 + 0.014 * np.maximum(0, front) * thigh)
    shell[:, :, 2] += front * (shape - 0.0018 * dart)
    pin = np.zeros(phi.shape, dtype=bool)
    pin[-4:] = True
    pin[:, [0, -1]] = True
    # Fit over the inner shirt. Its opening, pleats and placket add depth
    # only on the front. Stop the gathers above the closure.
    normal = body.torso(y, phi, 0.01) - body.torso(y, phi)
    base[:, :, 2] += 0.0037 * np.maximum(0, front) ** 4
    shell, contact = drape(shell, base, normal, pin, SUITING, [0, 31, 97, 128], closed=False)
    # Soften the shoulder transition across several courses of the wool.
    for _ in range(3):
        current = shell[-10:-1, 2:-2]
        current += 0.19 * (shell[-11:-2, 2:-2] + shell[-9:, 2:-2] - 2 * current)
    if not body.female:
        weight = np.maximum(0, front) * np.clip(edge / 0.026, 0, 1)
        fused = np.clip((0.816 - y) / 0.144, 0, 1)
        stiff = np.maximum(fused, np.exp(-(((y - button) / 0.19) ** 2)))
        # The front interfacing holds the lapel roll flat. Without it, the
        # first two columns inherit compression ripples from the loose wool.
        roll_support = np.clip((y - top + 0.168) / 0.073, 0, 1) * np.maximum(0, front)
        closure = 0.74 * np.exp(-(((y - button + 0.043) / 0.062) ** 2))
        roll_support = np.maximum(roll_support, closure * np.maximum(0, front)) * np.exp(-((edge / 0.038) ** 2))
        menswear.press(shell, contact, np.maximum(0.48 * weight * stiff, 0.86 * roll_support), turn_hem=True)
    # Arc length in metres keeps the yarn spacing constant across the side seams.
    arcs = np.linalg.norm(np.diff(shell, axis=1), axis=2).cumsum(axis=1)
    across = np.pad(arcs, ((0, 0), (1, 0)))
    across -= across[:, 64:65]
    tailoring = np.zeros((*phi.shape, 4))
    # A tapered front is cut across the grain. Measuring only along each
    # shrinking ring would smear the weave over the entire shoulder.
    blend = np.clip((y - top + 0.16) / 0.085, 0, 1)
    tailoring[:, :, 0] = across * (1 - blend) + across[-19:-18] * blend
    tailoring[:, :, 1] = y
    tailoring[:, :, 3] = 0.46 * roll * np.exp(-edge / 0.004)
    if not body.female:
        loose_y = button - 0.089
        loose_x = shell[np.argmin(np.abs(y[:, 0] - loose_y)), -1, 0] - 0.0224
        rim = np.hypot(shell[:, :, 0] - loose_x, shell[:, :, 1] - loose_y + 0.001)
        tailoring[:, :, 3] += 1.15 * np.exp(-((rim / 0.0109) ** 2)) * np.maximum(0, front)
        # The top front casts onto the other panel. Measure from the top
        # edge, since the two cut edges separate towards the hem.
        underlap = (side < 0) * np.maximum(front, 0) * np.exp(-(((y - loose_y) / 0.080) ** 2))
        exposed = shell[:, :, 0] - shell[:, :1, 0] + 0.0024
        tailoring[:, :, 3] += 0.86 * underlap * np.exp(-((exposed / 0.0062) ** 2))
    coat.surface(shell, mat, contact=contact, cloth=tailoring)
    # The front quarters carry an extra layer of facing. Roll the wool
    # around it rather than exposing a paper-thin edge during a high step.
    thickness = JACKET_EDGE if body.female else 0.00255
    rim = hem_return(shell, phi[0], thickness)
    turn = np.repeat(tailoring[:1], 3, axis=0)
    turn[1:, :, 3] = 0.4
    turn[1:, :, 1] -= thickness
    turn[2, :, 1] -= 0.006
    if not body.female:
        bend = (rim[0] + rim[1]) * 0.5 - [0, 0.00094, 0]
        rim = np.insert(rim, 1, bend, axis=0)
        turn = np.insert(turn, 1, (turn[0] + turn[1]) * 0.5, axis=0)
    coat.surface(rim, mat, flip=True, cloth=turn)
    if body.female:
        collar(body, coat, mat, shell[-1], outer=True)
    else:
        menswear.jacket_collar(body, coat, shell[-1])
    for col in [0, -1]:
        edge = shell[:, col]
        if body.female:
            coat.surface(np.stack((edge, edge - [0, 0, JACKET_EDGE]), axis=1), mat)
            continue
        lip = np.repeat(tailoring[:, [col]], 2, axis=1)
        lip[:, 1, 0] += (-1 if col == 0 else 1) * thickness
        lip[:, 1, 3] = 0.4
        coat.surface(np.stack((edge, edge - [0, 0, thickness]), axis=1), mat, cloth=lip)

    # Pick the actual front panel at each height. The lapel is sewn into the
    # first column and folds back over the wool, including the gorge notch.
    lip = shell[np.argmin(np.abs(y[:, 0] - button)), :6]
    horn_button(coat, mat, [0, button, np.interp(0, lip[:, 0], lip[:, 2]) + 0.0034])
    if not body.female:
        # Match the lean of the underlap. Sampling its nearest row alone
        # leaves the low edge of a loose button hovering above the wool.
        cloth = shell[:, -7:].reshape(-1, 3)
        support = LinearNDInterpolator(cloth[:, :2], cloth[:, 2])
        axis = 0.005 * np.eye(2)
        center = np.array([loose_x, loose_y])
        slope = (support(center + axis) - support(center - axis)) / 0.010
        height = float(support(*center)) + 0.0040
        backing = LinearNDInterpolator(cloth[:, :2], contact[:, -7:].reshape(-1, 4))
        horn_button(coat, mat, [*center, height], slope, backing)
    start = np.searchsorted(y[:, 0], button if body.female else button + 0.021)
    # Insert extra rows only around the notch so smoothing the roll cannot
    # round off the two points where the upper and lower collars meet.
    rows = y[start:, 0]
    if body.female:
        depth_from_neck = np.array([0.095, 0.078, 0.070, 0.060, 0.039])
        cuts = np.r_[button, button + 0.057, top - depth_from_neck, top + 0.018]
        widths = [0.002, 0.026, 0.060, 0.069, 0.046, 0.062, 0.048, 0.001]
    else:
        # Keep the gorge near the clavicle even in profile. A low notch
        # leaves the upper collar disconnected from the knot.
        depth_from_neck = np.array([0.097, 0.029, 0.0165, 0.008, -0.003])
        cuts = np.r_[button + 0.021, button + 0.063, top - depth_from_neck, top + 0.018]
        widths = [0.002, 0.026, 0.053, 0.070, 0.042, 0.0605, 0.034, 0.002]
    height = np.unique(np.r_[rows, top - depth_from_neck])
    breadth = np.interp(height, cuts, widths)
    u = np.linspace(0, 1, 24)
    for side in (-1, 1):
        panel = shell[start:, ::side][:, :31]
        if body.female:
            panel = make_interp_spline(rows, panel, k=1)(height)
        else:
            # A straight interpolation at the closely spaced gorge rows causes
            # the normal of the roll to jump from one course to the next.
            panel = PchipInterpolator(rows, panel)(height)
        depth = np.linalg.norm(np.diff(panel, axis=1), axis=2).cumsum(axis=1)
        along = np.pad(depth, ((0, 0), (1, 0)))
        # Determine the roll on the uncut panel. Taking its normal across
        # the two tips of a notch introduces a false twist at the gorge.
        tangents = np.cross(np.gradient(panel, axis=1), np.gradient(panel, height, axis=0))
        field = np.concatenate([panel, unit(tangents) * side], axis=-1)
        cut = np.array(
            [
                np.stack([np.interp(u * w, d, axis) for axis in row.T], axis=-1)
                for row, d, w in zip(field, along, breadth)
            ]
        )
        lapel, direction = cut[:, :, :3], unit(cut[:, :, 3:])
        lift = 0.0013 * np.minimum(1, 12 * u) + 0.0011 * u + 0.0041 * np.sin(np.pi * u)
        facing = JACKET_EDGE
        structured = not body.female
        if structured:
            # The collar compresses the canvas near the gorge. Carrying the
            # full chest roll through both points makes the notch balloon.
            gorge = np.clip((height - top + 0.110) / 0.090, 0, 1)
            break_line = np.exp(-(((height - button - 0.098) / 0.052) ** 2))
            edge = (0.00196 + 0.00047 * gorge + 0.00121 * break_line)[:, None] * (1 - np.exp(-17 * u))
            roll = 0.0049 * np.sin(np.pi * u**0.80) * (1 - 0.43 * u)
            lift = edge + roll * (1 - 0.29 * gorge[:, None] ** 2)
            facing = (0.00172 + 0.00043 * gorge + 0.0007 * break_line)[:, None]
        lapel += direction * lift[..., None] * np.clip(breadth[:, None, None] / 0.023, 0, 1)
        depth_to_edge = breadth[:, None] * (1 - u)
        grain = np.zeros((*lapel.shape[:2], 4))
        grain[:, :, 0] = lapel[:, :, 0]
        grain[:, :, 1] = height[:, None]
        grain[:, :, 2] = 1
        grain[:, :, 3] = depth_to_edge
        reverse = side > 0 if body.female else side < 0
        coat.surface(lapel, mat, flip=reverse, cloth=grain)
        breast = not body.female and side > 0
        if breast:
            menswear.buttonhole(coat, lapel, (0.083, top - 0.041), 0.014, -0.41)
        edge = lapel[:, -1]
        coat.surface(np.stack([edge, edge - direction[:, -1] * facing], axis=1), mat)
        # Occlusion on the body belongs under the folded lapel, not on the sleeve.
        shadow = np.exp(-np.abs(along - breadth[:, None]) / 0.009)
        tailoring[start:, ::side][:, :31, 3] = shadow[np.searchsorted(height, rows)]
    # A thin flap is cut from the same rows as each quarter, so that the
    # pocket follows both the tailored curve and the seated drape.
    row = np.searchsorted(y[:, 0], button - 0.078)
    for side in (1, -1):
        pocket = shell[row - 4 : row + 1, ::side][:, 7:22].copy()
        depth = np.linspace(0.0037, 0.0011, 5)[:, None]
        pocket[:, :, 2] += depth
        pocket[:, :, 0] += side * depth * 0.46
        pocket[:, :, 1] += np.linspace(0, 0.004, 15)
        details = tailoring[row - 4 : row + 1, ::side][:, 7:22].copy()
        details[0, :, 3] = 0.36
        coat.surface(pocket, mat, flip=side < 0, cloth=details)
        welt = np.stack([pocket[0], pocket[0] - [side * 0.0015, 0, 0.0037]])
        coat.surface(welt, mat, flip=side > 0)
    if not body.female:
        menswear.buttonhole(coat, shell[:, :12], (0.020, loose_y), 0.021, 0)
        # The breast welt follows the same triangular surface as the left lapel.
        front = shell[:, :28].reshape(-1, 3)
        support = LinearNDInterpolator(front[:, :2], front[:, 2])
        px = np.linspace(0.078, 0.142, 24)
        py = top - 0.152 + 0.221 * (px - 0.08) + np.linspace(0, 0.015, 6)[:, None]
        pz = support(px, py)
        if np.isfinite(pz).all():
            pz += 0.0012 + 0.0017 * np.sin(np.linspace(0, np.pi, 6))[:, None]
            coat.surface(np.stack(np.broadcast_arrays(px, py, pz), axis=2), mat, flip=True)


def crew_collar(body, edge, phi):
    # The throat sits behind the circular GNM seam and drops towards the
    # sternum. A dress-shirt stand leaves a rigid shelf under the chin.
    c, s = np.cos(phi), np.sin(phi)
    front = np.maximum(0, c) ** 2
    back = np.maximum(0, -c) ** 2
    seat = 0.0556 - 0.0061 * front - 0.0011 * back
    turn = body.shoulder + 0.0275 - 0.0096 * front + 0.00185 * back
    roll = 0.00076
    opening = np.stack((s * seat, turn, body.center + c * seat), axis=1)
    # Sew the first row to the polo and roll the double knit under at the
    # opening. A flat return catches the entire key light in a single line.
    t = np.array([0, 0.055, 0.13, 0.24, 0.39, 0.56, 0.73, 0.87, 0.96, 1.0])[:, None]
    # As the strap passes over the trapezius, its weight presses the
    # binding into the shoulder. The throat remains rounder and softer.
    inset = t + (1 - front) * 0.91 * t * (1 - t)
    strip = edge[None] + inset[:, :, None] * (opening - edge)
    strip[:, :, 1] = edge[:, 1] + t * (turn - edge[:, 1])
    bevel = 0.00049 * np.exp(-(((t - 0.13) / 0.078) ** 2))
    strip[:, :, 1] += np.sin(t * np.pi) * (0.00033 + 0.0011 * front + 0.00019 * np.cos(8 * phi))
    strip[:, :, 1] += bevel * np.minimum(1, t / 0.09)
    normal = np.stack((s, np.zeros_like(s), c), axis=1)
    dip = np.array([0.18, 0.71, 1.27, 3.14])[:, None, None]
    inset = np.array([0.52, 0.96, 0.98, -0.26])[:, None, None]
    fold = opening - roll * (inset * normal + dip * [0, 1, 0])
    ring = np.concatenate([strip, fold])
    weave = np.zeros((*ring.shape[:2], 4))
    weave[:, :, 0] = s
    weave[:, :, 1] = c
    weave[:, :, 2] = np.vstack([t, np.ones((4, 1))])
    weave[:, :, 3] = 1
    return ring, weave


def collar(body, mesh, mat, edge, outer=False):
    # Sew the stand directly to the neckline, carrying each lower vertex with
    # its panel. An independently placed cylinder leaves a gap at the shoulder.
    t = np.linspace(0, 1, 13)[:, None]
    a = np.arctan2(edge[:, 0], edge[:, 2] - body.center)
    front = np.maximum(0, np.cos(a))
    rise = 0.026 if outer else 0.029 if body.female else 0.034
    top = body.shoulder + rise - front**2 * (0.038 if outer else 0.021)
    if body.female and not outer:
        top -= 0.014 * front**2
    top = np.maximum(edge[:, 1] + 0.001, top)
    thickness = JACKET_EDGE if outer else SHIRT_EDGE
    radius = body.neck + (0.004 if outer else 0.0012)
    r = radius + 0.0011 * np.sin(t * np.pi)
    h = edge[None, :, 1] + (top - edge[:, 1]) * t
    lip = np.stack(np.broadcast_arrays(r * np.sin(a), h, body.center + r * np.cos(a)), axis=2)
    weight = (1 - t) ** 2
    lip[:, :, [0, 2]] = (1 - weight[:, :, None]) * lip[:, :, [0, 2]] + weight[:, :, None] * edge[:, [0, 2]]
    if outer:
        ease = np.minimum(1, np.minimum(np.arange(len(a)), np.arange(len(a))[::-1]) / 7)
        lip[:] = edge[None] + (lip - edge[None]) * ease[None, :, None]
    hem = lip[-1] - thickness * np.stack((np.sin(a), np.zeros_like(a), np.cos(a)), axis=1)
    mesh.surface(np.concatenate([lip, hem[None]]), mat, not outer)


def shirt(body, inner, mat):
    top = body.shoulder
    y = np.linspace(body.hip + (0.134 if body.female else 0.073), top + 0.009, 58)[:, None]
    phi = np.linspace(0, 2 * np.pi, 92, endpoint=False)
    points = body.torso(y, phi, 0.004)
    around = np.abs(np.sin(phi)) ** 4
    trim = np.clip((y - top + 0.13) / 0.055, 0, 1) * around
    points[:, :, 0] *= 1.0 - 0.03 * trim
    points[:, :, 1] -= 0.009 * trim
    points[:, :, 1] -= (
        0.005
        * np.clip((np.abs(points[:, :, 0]) - 0.043) / 0.012, 0, 1)
        * np.clip(1 - (top + 0.009 - y) / 0.04, 0, 1)
    )
    points[:, :, 2] += 0.004 * np.maximum(0, np.cos(phi)) ** 3
    points[:, :, 1] -= 0.002 * np.maximum(0, np.cos(phi)) ** 2 * np.clip(1 - (top - y) / 0.033, 0, 1)
    # The ivory blouse is gathered under the neckband. Fade the pleats out
    # below the bust so the placket never pokes through the jacket.
    if body.female:
        x = points[:, :, 0]
        weight = (
            np.exp(-((x / 0.058) ** 4)) * np.maximum(0, np.cos(phi)) ** 4 * np.clip((y - 0.86) / 0.10, 0, 1)
        )
        points[:, :, 2] += 0.00145 * weight * np.sin(361 * x + np.sin(32 * y + x * 29))
        points[:, :, 1] -= 0.003 * weight * np.clip(1 - (top - y) / 0.053, 0, 1)
        points[:, :, 1] -= (
            0.016 * np.clip((y - top + 0.054) / 0.063, 0, 1) ** 2 * np.maximum(0, np.cos(phi)) ** 3
        )
    else:
        menswear.shape_neckline(body, points, phi)
    points = bodice(body, inner, mat, points, y, phi, COTTON)
    if body.female:
        # The blouse finishes beneath the waistband rather than over the lap.
        v = inner.parts[mat][-1][0]["POSITION"]
        v[:, 2] -= 0.014 * np.clip((0.702 - v[:, 1]) / 0.038, 0, 1) * np.clip(v[:, 2] / 0.04, 0, 1)
        collar(body, inner, mat, points[-1])
        return None
    front = points[:, np.cos(phi) > 0.63].reshape(-1, 3)
    support = LinearNDInterpolator(front[:, :2], front[:, 2])
    menswear.placket(body, inner, support)
    wings = menswear.shirt_collar(body, inner, points[-1], phi, support, SHIRT_EDGE)
    return menswear.necktie(body, support, wings)


def sleeves(body, jacket, shirt_mesh):
    for side, arm in body.arms.items():
        crew = body.crew
        sleeve = arm[:22].copy() if crew else arm.copy()
        if crew:
            sleeve[:, 3] += 0.002 * np.sin(np.linspace(0, np.pi, len(sleeve))) ** 2
            sleeve[:, 3] -= 0.003 * np.linspace(0, 1, len(sleeve)) ** 4
        if not crew:
            sleeve[-1, :3] = arm[-1, :3] * 0.06 + arm[-2, :3] * 0.94
        path = sleeve[:, :3]
        count = CREW_SIDES if crew else 36
        t = np.linspace(0, 1, len(path))[:, None]
        phi = np.linspace(0, 2 * np.pi, count, endpoint=False)
        uv = np.stack(np.broadcast_arrays(phi / (2 * np.pi), t), axis=-1)
        inner = rings(path, sleeve[:, 3] + 0.0012, count)
        ease = np.interp(t[:, 0], [0, 0.13, 0.35, 0.56, 0.72, 1], [0.004, 0.008, 0.006, 0.008, 0.006, 0.006])
        outer = rings(path, sleeve[:, 3] + ease, count)
        normal = unit(outer - inner)
        # The sleeve head lies under the shoulder seam. Match its crown to
        # the actual shoulder slope instead of adding a second rounded pad.
        for layer in (inner, outer):
            x = np.abs(layer[:, :, 0])
            slope = body.shoulder - 0.007 - 0.275 * (x - (0.107 if body.female else 0.12))
            slope -= 0.01 * (1 - np.exp(-(((layer[:, :, 2] - body.center) / 0.045) ** 2)))
            layer[:, :, 1] -= 0.006 * np.logaddexp(0, (layer[:, :, 1] - slope) / 0.006)
        elbow = np.exp(-(((t - 0.55) / 0.20) ** 2))
        # Elbow flexion crowds cloth on the inner crease and stretches the outside.
        crease = np.clip(normal[:, :, 1] + normal[:, :, 2], 0, 1)
        folds = np.sin(76 * t + 3.1 * np.cos(phi) + side * 0.86) + 0.47 * np.cos(118 * t + 2 * np.sin(phi))
        slack = (0.00055 + 0.0029 * elbow * (0.25 + 0.75 * crease)) * folds * np.sin(t * np.pi) ** 0.37
        outer += normal * slack[:, :, None]
        pin = np.zeros(outer.shape[:2], dtype=bool)
        pin[:2] = True
        pin[-3:] = True
        if not crew:
            liner = inner - 0.003 * normal
            inner, contact = drape(
                inner + 0.23 * normal * slack[:, :, None], liner, normal, pin, COTTON, [0, count // 2, count]
            )
            shirt_mesh.surface(
                inner, "BlouseSleeve" if body.female else "ShirtSleeve", True, uv=uv, contact=contact
            )
        # The inner and outer sleeve have separate flat cuts at the elbow.
        rolled, contact = drape(outer, inner, normal, pin, KNIT if crew else SUITING, [0, count // 2, count])
        # Limit short wavelength buckling on the compressed half of the sleeve.
        # Ease at the bent elbow must still clear the inside arm.
        for _ in range(3):
            mean = 0.25 * (
                np.roll(rolled, 1, axis=1)
                + np.roll(rolled, -1, axis=1)
                + np.roll(rolled, 1, axis=0)
                + np.roll(rolled, -1, axis=0)
            )
            rolled[2:-3] += 0.46 * (mean[2:-3] - rolled[2:-3])
        cloth = KNIT if crew else SUITING
        if not crew:
            fold = np.exp(-(((t - 0.565) / 0.123) ** 2))
            roll = 0.0026 * np.sin(86 * t + 3 * np.sin(phi + 2)) + 0.0016 * np.sin(
                113 * t - 0.9 * np.sin(3 * phi)
            )
            # Ease is taken up in diagonal folds along the inside of a bent elbow.
            bias = t + side * 0.036 * normal[:, :, 0] + 0.022 * np.sin(phi * 2 + side)
            ridge = 0.0047 * np.exp(-(((bias - 0.415) / 0.033) ** 2))
            ridge += 0.0032 * np.exp(-(((bias - 0.326) / 0.049) ** 2))
            ridge += 0.0040 * np.exp(-(((bias - 0.706) / 0.039) ** 2))
            ridge += 0.0024 * np.exp(-(((bias - 0.805) / 0.045) ** 2))
            rolled += normal * (fold * roll + ridge * (0.48 + 0.52 * crease))[:, :, None]
        gap = np.sum((rolled - inner) * normal, axis=2) - cloth.clearance
        rolled += np.maximum(0, -gap)[:, :, None] * normal
        contact[:, :, 3] = np.maximum(gap, 0)
        mat = "StaffSleeve" if crew else "SleeveF" if body.female else "SleeveM"
        # The return of a hem goes up inside the sleeve. A radial cap would
        # look like a solid block and intersect the skin at the wrist.
        edge = SHIRT_EDGE if crew else JACKET_EDGE
        lining = rolled[-1] - edge * normal[-1]
        folded = rolled[-2] - edge * normal[-2]
        length = np.r_[0, np.linalg.norm(np.diff(path, axis=0), axis=1).cumsum()]
        suit = mat == "SleeveM"
        if suit:
            # The cuff clears the palm in the bind pose. Reusing its compressed
            # last interval stretches 0.6 mm of wool across a 9 mm moving ring.
            elbow = 32
            forearm = arm[-1, :3] - arm[elbow, :3]
            span = np.linalg.norm(forearm) - 0.014
            length[elbow:] = length[elbow] + np.linspace(0, span, len(arm) - elbow)
        weave = np.zeros((*rolled.shape[:2], 4))
        weave[:, :, 0] = phi * 0.29 / (2 * np.pi)
        weave[:, :, 1] = length[:, None]
        weave[:, :, 2] = 2
        weave[:, :, 3] = length[-1] - length[:, None]

        def slit(array):
            return np.concatenate([array, array[:, :1]], axis=1)

        cut = slit(np.concatenate([weave, weave[[-1, -2]]]))
        cut[:, -1, 0] = 0.29
        if suit or crew:
            # Carry the warp around the turned edge. The negative allowance
            # separates the two sides even when their follow weights match.
            turn = edge + length[-1] - length[[-1, -2], None]
            cut[-2:, :, 1] = length[-1] + turn
            cut[-2:, :, 3] = -turn
        jacket.surface(
            slit(np.concatenate([rolled, lining[None], folded[None]])),
            mat,
            uv=slit(np.concatenate([uv, uv[[-1, -2]]])),
            contact=slit(np.concatenate([contact, contact[[-1, -2]]])),
            cloth=cut,
        )
        if not crew:
            # Suit sleeves already extend under the armscye. A second patch
            # between the sleeve and chest would pop out during abduction.
            wrist = arm[-3:]
            if suit:
                # Equal physical lengths on both sleeves. The two arm scans
                # have different distances between their last three cuts.
                distance = np.array([0.050, 0.020, 0.0])
                axis = unit(forearm)
                wrist = wrist.copy()
                wrist[:, :3] = arm[-1, :3] - distance[:, None] * axis
                reference = arm[elbow:][::-1]
                depth = (arm[-1, :3] - reference[:, :3]) @ axis
                wrist[:, 3] = np.interp(distance, depth, reference[:, 3])
            cuff = rings(wrist[:, :3], wrist[:, 3] + 0.0021, 36)
            cuff[:, :, 1] = wrist[:, None, 1] + 0.905 * (cuff[:, :, 1] - wrist[:, None, 1])
            hem = cuff[-1] - SHIRT_EDGE * unit(cuff[-1] - arm[-1, :3])
            band = np.concatenate([cuff, hem[None]])
            if body.female:
                shirt_mesh.surface(band, "Blouse", True)
            else:
                # Encode the sleeve opening independently of collar and placket
                # so the inner return cannot collapse onto the outside fabric.
                facing = np.zeros((*band.shape[:2], 4))
                facing[:, :, :2] = np.column_stack([np.sin(phi), np.cos(phi)])
                facing[:, :, 2] = 4
                facing[:3, :, 3] = np.linalg.norm(wrist[:, :3] - wrist[-1, :3], axis=1)[:, None]
                facing[3, :, 3] = -SHIRT_EDGE
                shirt_mesh.surface(band, "Shirt", True, cloth=facing)


def outfit(body):
    jacket = body.layer("Jacket" if not body.crew else "Polo")
    lower = body.layer("Bottoms")
    pieces = [jacket, lower]
    if body.crew:
        inner = jacket
        y = np.linspace(body.hip + 0.005, body.shoulder + 0.015, 54)[:, None]
        phi = np.linspace(0, 2 * np.pi, 80, endpoint=False)
        flare = np.clip((body.hip + 0.13 - y) / 0.145, 0, 1)
        shell = body.torso(y, phi, 0.011 + 0.004 * flare)
        shell[:, :, 0] -= 0.009 * flare * np.sin(phi) ** 3
        shell[:, :, 1] += 0.004 * flare * np.sin(5 * phi + 0.6)
        shell[:, :, 2] += (
            0.003 * np.cos(phi) * np.sin(61 * y + 1.6 * np.sin(4 * phi)) * np.exp(-(((y - 1.04) / 0.21) ** 2))
        )
        neckline = np.clip((y - body.shoulder + 0.044) / 0.059, 0, 1)
        shell[:, :, 1] -= 0.0056 * np.maximum(0, np.cos(phi)) ** 2 * neckline**2
        bodice(body, jacket, "StaffShirt", shell, y, phi, KNIT)
    else:
        mat = "JacketF" if body.female else "SuitM"
        inner = body.layer("Blouse" if body.female else "Shirt")
        pieces.append(inner)
        tie = shirt(body, inner, "Blouse" if body.female else "Shirt")
        tailored_front(body, jacket, mat)
        if tie is not None:
            pieces.append(tie)
    sleeves(body, jacket, inner)
    if body.female:
        pieces.append(blouse(body, inner))
        skirt(body, lower)
    else:
        mat = "StaffPants" if body.crew else "Trousers"
        garment, panel, binding, weave, air, hips, shading = body.trousers
        lower.add(garment, panel, mat, uv=air, extra=binding, normal=shading)
        lower.parts[mat][-1][0]["_CLOTH"] = weave
        if hips is not None:
            lower.parts[mat][-1][0]["_HIP"] = hips
        if not body.crew:
            menswear.belt(body, lower)
    for leg in body.legs.values():
        shoe(body, lower, leg[-1, :3])
    return pieces, jacket
