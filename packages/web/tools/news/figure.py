"""Pose the GNM topology once, then split the draw calls at material boundaries.

The opaque fitting garment and the visible hands share edge loops. Replacing
each limb with a separate extrusion would leave open ends at the hip and wrist.
"""

from functools import lru_cache

import numpy as np
from geometry import normals, unit
from hands import add_exposed_skin, fit_forearms
from head import checked
from menswear import trouser_seat, waistband
from scipy.interpolate import PchipInterpolator
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation


@lru_cache(maxsize=2)
def template(collar=1.42):
    with np.load(checked("body.npz"), allow_pickle=False) as data:
        vertices = data["template_vertex_positions"].astype(float)
        groups = dict(zip(data["vertex_group_names"], data["vertex_groups"]))
        valid = (groups["skin"] > 0) & (vertices[:, 1] < collar)
        triangles = data["triangles"]
        faces = triangles[valid[triangles].all(1)]
        a, b = faces.ravel(), np.roll(faces, 1, axis=1).ravel()
        graph = coo_matrix((np.ones(len(a)), (a, b)), shape=(len(vertices), len(vertices))).tocsr()
        graph = graph + graph.T
        _, labels = connected_components(graph, directed=False)
        if len(np.unique(labels[faces])) != 1:
            raise ValueError("GNM fitting form is not connected")
        smooth = diags(1 / np.maximum(1, graph.sum(1).A1)) @ graph
        return (
            vertices,
            faces,
            smooth,
            list(data["joint_names"]),
            data["template_joint_positions"],
            data["skinning_weights"],
        )


def align(points, source, target, radius_scale):
    start, end = source
    joint, tip = target
    direction = unit(end - start)
    aim = unit(tip - joint)
    axis = np.cross(direction, aim)
    angle = np.arctan2(np.linalg.norm(axis), direction @ aim)
    rotation = Rotation.from_rotvec(unit(axis) * angle)
    local = points - start
    length = local @ direction
    along = length / np.linalg.norm(end - start)
    radial = local - length[:, None] * direction
    return joint + along[:, None] * (tip - joint) + rotation.apply(radial) * radius_scale, along


def roll_forearm(placed, along, axis, hand):
    """Distribute pronation along the radius instead of twisting at the wrist."""
    elbow, wrist = axis
    indices, target, _, _, _, blend, _, _ = hand
    direction = unit(wrist - elbow)
    near = (blend > 0.19) & (blend < 0.97)

    def radial(vertices):
        offset = vertices - wrist
        return offset - (offset @ direction)[:, None] * direction

    start = unit(radial(placed[indices[near]]))
    end = unit(radial(target[near]))
    roll = np.arctan2(np.cross(start, end).dot(direction).mean(), (start * end).sum(1).mean())
    phase = np.clip((along - 0.07) / 0.78, 0, 1)
    angle = roll * (phase * phase * (3 - 2 * phase))[:, None]
    r = radial(placed)
    return placed + (np.cos(angle) - 1) * r + np.sin(angle) * np.cross(direction, r)


def straight_arm(upper, lower, w1, w2, pivots, average):
    """Fit the extended GNM arm in the humerus frame before closing the elbow."""
    shoulder, elbow, wrist = pivots
    axis = unit(elbow - shoulder)
    forearm = unit(wrist - elbow)
    hinge = unit(np.cross(forearm, axis))
    open_joint = Rotation.from_rotvec(hinge * np.arccos(np.clip(forearm @ axis, -1, 1)))
    # A hand already holding the board has a compressed elbow crease. Opening
    # that crease with skin weights alone leaves a second bend in the biceps.
    lower = open_joint.apply(lower - elbow)
    local = ((upper - elbow) * w1[:, None] + lower * w2[:, None]) / np.maximum((w1 + w2)[:, None], 1e-8)
    length = local @ axis
    radial = local - length[:, None] * axis
    joint = np.exp(-((length / 0.047) ** 2))
    biceps = np.exp(-(((length + 0.099) / 0.069) ** 2))
    local += (0.13 * joint + 0.09 * biceps)[:, None] * radial
    # The back edge of the ulna runs from the olecranon to the wrist.
    # Spreading the extensor belly around that edge gives a second elbow.
    inside = np.cross(axis, hinge)
    back = np.clip(-(radial @ inside) / 0.028, 0, 1)
    tip = np.exp(-(((length + 0.006) / 0.028) ** 2))
    belly = np.exp(-(((length - 0.038) / 0.036) ** 2))
    local += (back * (0.0058 * belly - 0.0052 * tip))[:, None] * inside
    # Keep the arm's cross section while relaxing the transition between
    # the original upper and lower arm skinning weights.
    ease = np.exp(-((length / 0.083) ** 2)) * (w1 + w2 > 0.95)
    for _ in range(6):
        local += 0.51 * ease[:, None] * (average @ local - local)
    center = np.exp(-(((length + 0.043) / 0.119) ** 2))
    return local + (0.006 * np.sign(shoulder[0]) * center)[:, None] * hinge


def relax_seated_hips(body, base, rest, hips, average, faces, wool=False):
    """Relax the seated fold in an upright frame and return it to the bind pose."""
    # A second hip rotation at runtime compounds the volume loss of the seated
    # scan. Smoothing only in bind space leaves a notch when the leg straightens.
    y = rest[:, 1]
    # The wool has to change direction along the entire upper thigh. Using
    # the skin's short transition folds several rows back over the inseam.
    start, span = (0.648, 0.139) if wool else (0.718, 0.069)
    region = (y > start) & (y < 0.986) & (np.abs(rest[:, 0]) < 0.22)
    blend = np.clip(np.minimum((y - start) / span, (0.986 - y) / 0.082), 0, 1) * region
    blend *= blend * (3 - 2 * blend)
    weight = hips.max(1)
    primary = hips.argmax(1)
    upright = base.copy()
    inverse = []
    for column, side in enumerate((-1, 1)):
        ids = np.flatnonzero((primary == column) & (weight > 0))
        pivot, knee = body.legs[side][[0, 22], :3]
        axis = unit(knee - pivot)
        down = unit(np.array([-0.06 * side, -1.0, 0.08]))
        rotation = Rotation.from_rotvec(unit(np.cross(axis, down)) * np.arccos(axis @ down)).as_matrix()
        linear = np.eye(3) + (rotation - np.eye(3)) * weight[ids, None, None]
        upright[ids] = pivot + np.einsum("nij,nj->ni", linear, base[ids] - pivot)
        inverse.append((ids, np.linalg.inv(linear)))

    neutral = upright.copy()
    if wool:
        folds = trouser_seat(body, neutral, upright, rest, blend)
    else:
        _, hip, depth = body.legs[1][0, :3]
        axis_z = np.interp(y, [0.8, 0.88, 0.95, 1], [0, 0.01, 0.024, 0.036])
        front = blend * np.clip((rest[:, 2] - 0.01) / 0.095, 0, 1)
        neutral[:, 1] += 0.78 * front * (hip + 0.83 * (y - 0.875) - 0.019 - upright[:, 1])
        neutral[:, 2] += 0.84 * front * (depth - 0.012 + 0.65 * (rest[:, 2] - axis_z) - upright[:, 2])
    for _ in range(9):
        neutral += (average @ neutral - neutral) * (0.52 * blend)[:, None]
    if wool:
        neutral[:, 2] += folds
    correction = neutral - upright
    shading = normals(neutral, faces)
    # Three.js skins vertex normals with the same linear transform as positions.
    # Recomputing all normals after bending would bake the crease back in.
    for ids, matrix in inverse:
        correction[ids] = np.einsum("nij,nj->ni", matrix, correction[ids])
        shading[ids] = unit(np.einsum("nij,nj->ni", matrix, shading[ids]))
    base += correction
    n = normals(base, faces)
    n[region] = unit(n[region] + 0.92 * blend[region, None] * (shading[region] - n[region]))
    return n


def fit_neckline(body, base, rest, average):
    """Carry the fitted shirt over the trapezius to the base of the throat."""
    x, y, z = rest.T
    # The scan's neck opening is centred at z = 22 mm. Keeping the arm
    # transform here leaves an open crescent below the chin.
    across, depth = unit(np.column_stack((x, z - 0.022))).T
    front = np.maximum(0, depth) ** 2
    back = np.maximum(0, -depth) ** 2
    drop = np.maximum(0, 1.466 - y)
    # A level opening would hide the hollow above the sternum.
    rise = 0.026 if body.female else 0.032
    opening = body.neck - 0.007 - 0.006 * front
    opening -= (0.007 if body.female else 0) * across**2
    spread = 1 - np.exp(-drop / 0.021)
    radius = opening + spread * (0.038 - 0.017 * back - 0.018 * front)
    # The neck tilts independently of the seam, which follows the chest.
    # Tuck the edge farther in on the narrower, more mobile female neck.
    inset = 0.006 if body.crew else 0.013
    radius -= (inset + (0.006 if body.female else 0) * across**2) * np.exp(-drop / 0.009)
    radius += 0.005 * back * np.exp(-(((drop - 0.049) / 0.021) ** 2))
    height = rise + 0.003 * back - (rise + 0.001) * front
    height -= drop * (0.62 + 0.41 * back - 0.13 * front)
    target = np.column_stack((radius * across, body.shoulder + height, body.center + radius * depth))
    # Blend along the original loops, keeping the chest and armhole fixed.
    slope = np.clip((0.113 - abs(x)) / 0.049, 0, 1)
    amount = np.clip((y - 1.387) / 0.061, 0, 1) * (y < 1.468)
    weight = slope**2 * (3 - 2 * slope) * amount**2 * (3 - 2 * amount)
    base += (target - base) * weight[:, None]
    # The shoulder fit recedes behind the throat. Ease the collar into the
    # upper chest so its front edge does not stand proud in profile.
    bridge = np.exp(-(((drop - 0.068) / 0.025) ** 2))
    base[:, 2] += 0.008 * front * bridge * slope * (y < 1.468)
    for _ in range(8):
        base += (average @ base - base) * (0.52 * weight)[:, None]


def relax_armholes(body, base, rest, turn, region, average, faces):
    """Fair the armhole in a T pose, then carry only the correction back."""
    # The underarm folds in the bind pose. Only smoothing that fold would
    # leave a ledge when the three shoulder bones rotate apart.
    work = base.copy()
    inverse = []
    active = (region > 0) | (average @ region > 0)
    for side in (-1, 1):
        ids = np.flatnonzero((side * rest[:, 0] > 0) & active)
        start, end = body.arms[side][[8, 32], :3]
        axis = unit(end - start)
        lateral = unit(np.array([side, -0.03, -0.04]))
        arc = unit(np.cross(axis, lateral)) * np.arccos(axis @ lateral)
        upper = Rotation.from_rotvec(arc).as_matrix()
        mid = Rotation.from_rotvec(0.43 * arc).as_matrix()
        t = turn[ids, None, None] - 1
        matrix = np.eye(3) + (mid - np.eye(3)) * np.clip(t / 0.43, 0, 1)
        matrix += (upper - mid) * np.clip((t - 0.43) / 0.57, 0, 1)
        work[ids] = start + np.einsum("nij,nj->ni", matrix, base[ids] - start)
        inverse.append((ids, np.linalg.inv(matrix)))
    reference = work.copy()
    for _ in range(10):
        work += (average @ work - work) * (0.42 * region)[:, None]
    shading = normals(work, faces)
    for ids, matrix in inverse:
        base[ids] += np.einsum("nij,nj->ni", matrix, work[ids] - reference[ids])
        shading[ids] = unit(np.einsum("nij,nj->ni", matrix, shading[ids]))
    return shading


def fit_crew_underarm(body, base, turn, seam, average):
    """Give the inner sleeve room to close around the side of the chest."""

    def ease(x, a, b):
        t = np.clip((x - a) / (b - a), 0, 1)
        return t * t * (3 - 2 * t)

    # The fitting layer and exposed arms share a loop. Taper over one extra ring
    # so the last covered faces don't take the full displacement.
    free = np.where(seam, 0, np.where(average @ seam > 0, 0.5, 1))
    shoulder = body.arms[1][8, :3]
    x, y, z = np.abs(base[:, 0]), base[:, 1] - shoulder[1], base[:, 2] - shoulder[2]
    flank = ease(x, 0.06, 0.135) * ease(y, -0.22, -0.124) * ease(y, 0.003, -0.068)
    flank *= ease(turn, 1.51, 0.73) * np.exp(-((z / 0.085) ** 2))
    fold = ease(x, 0.066, 0.132) * ease(x, 0.204, 0.166) * ease(y, -0.175, -0.106) * ease(y, 0.007, -0.041)
    sleeve = fold * ease(turn, 1.34, 1.85) * ease(x, 0.184, 0.164)
    base[:, 0] += np.sign(base[:, 0]) * free * (0.009 * sleeve - 0.015 * flank)
    # A horizontal gap alone closes again when the deltoid drops below
    # the upper arm. Round the return at the crest of the skinning blend.
    base[:, 1] += 0.014 * free * fold * np.exp(-(((turn - 1.33) / 0.45) ** 2))

    # The AD leans on one hip. Keeping the measured lateral offset all the
    # way to the armhole leaves less room than the thickness of the folded
    # sleeve on the weight-bearing side. Ease the ribs back towards the spine.
    x = np.abs(base[:, 0])
    y = base[:, 1] - shoulder[1]
    offset = body.form(np.clip(base[:, 1], body.hip, body.shoulder))[:, 0]
    lean = np.clip(np.sign(base[:, 0]) * offset / 0.0097, 0, 1)
    ribs = ease(x, 0.052, 0.108) * ease(y, -0.24, -0.13) * ease(y, -0.025, -0.075)
    base[:, 0] -= np.sign(base[:, 0]) * 0.028 * lean * ribs * ease(turn, 1.27, 0.52) * free

    # Recenter the cap around the joint. A uniform translation would also
    # move the front fold and the shared skin boundary beyond the cuff.
    rear = ease(z, 0.025, -0.053)
    cap = ease(x, 0.055, 0.123) * ease(x, 0.213, 0.175) * ease(y, -0.052, 0.012) * ease(y, 0.09, 0.058)
    blade = ease(x, 0.063, 0.145) * ease(x, 0.198, 0.16) * ease(y, -0.092, -0.037) * ease(y, 0.058, 0.013)
    chest = ease(x, 0.056, 0.089) * ease(x, 0.147, 0.119) * ease(y, -0.082, -0.037) * ease(y, 0.06, 0.019)
    crest = ease(x, 0.042, 0.088) * ease(x, 0.192, 0.152) * ease(y, 0.004, 0.046) * ease(y, 0.087, 0.069)
    base[:, 1] -= 0.016 * crest * free
    base[:, 2] += free * (
        0.026 * cap * (0.4 + 0.6 * rear) + 0.016 * rear * blade - 0.011 * chest * ease(z, 0.025, 0.066)
    )

    # Taper the front and back into the axillary fold. Scaling the entire
    # torso to clear the sleeve would also narrow the waist and the neck.
    x, y, z = np.abs(base[:, 0]), base[:, 1] - shoulder[1], base[:, 2] - shoulder[2]
    arc = ease(x, 0.035, 0.077) * ease(x, 0.178, 0.134) * ease(turn, 1.35, 1.0)
    pressure = arc * ease(y, -0.167, -0.084) * ease(y, 0.025, -0.021)
    depth = ease(x, 0.027, 0.072) * ease(x, 0.182, 0.141) * ease(turn, 1.30, 0.95)
    depth *= ease(y, -0.145, -0.062) * ease(y, 0.041, -0.011)
    base[:, 0] -= np.sign(base[:, 0]) * 0.014 * pressure * free
    base[:, 2] += depth * free * (0.014 * ease(-z, 0.014, 0.082) - 0.010 * ease(z, 0.022, 0.078))

    # Spread the change of curvature over the adjoining rings, or all
    # the stretch of an abducted arm ends up in the last axillary edge.
    transition = ease(turn, 0.35, 0.75) * ease(turn, 1.76, 1.32)
    transition *= ease(y, -0.14, -0.08) * ease(y, 0.012, -0.025) * free
    for _ in range(6):
        base += (average @ base - base) * (0.46 * transition[:, None])


def fit_shoulders(body, base, binding, blend, skin):
    # The jacket cutting plane passes through the deltoid. Keep the original
    # shoulder caps up to the base of the neck on the undershirt alone.
    rest, faces, average, names, joints, weights = template(1.468)
    x, y, _ = rest.T
    part, along = binding.T
    sleeve = np.abs(part) == 1
    wristward = np.clip(((0.285 if body.crew else 0.375) - along) / 0.136, 0, 1)
    high = np.clip((base[:, 1] - body.shoulder + 0.196) / 0.182, 0, 1)
    region = np.where(sleeve, wristward, high) * (y > 1.16)
    region[y >= 1.42] = 1
    seam = skin | (average @ skin > 0)
    region[seam] = 0
    region *= region * (3 - 2 * region)
    strength = weights[[names.index("left_arm"), names.index("right_arm")]].sum(0).astype(float)
    support = weights[[names.index("left_shoulder"), names.index("right_shoulder")]].sum(0) + strength
    for _ in range(7):
        strength += 0.48 * (average @ strength - strength)
        support += 0.48 * (average @ support - support)
        region += 0.42 * (average @ region - region)
        region[seam] = 0
    chest = np.clip((base[:, 1] - body.shoulder + 0.192) / 0.099, 0, 1)
    region *= chest * chest * (3 - 2 * chest)
    region[y >= 1.42] = 1
    region[region < 0.001] = 0
    for side, name in [(-1, "right"), (1, "left")]:
        ids = np.flatnonzero((side * x >= 0) & (region > 0))
        shoulder, elbow = joints[[names.index(name + "_arm"), names.index(name + "_elbow")]]
        start, end = body.arms[side][[8, 32], :3]
        source, target = unit(elbow - shoulder), unit(end - start)
        turn = unit(np.cross(source, target)) * np.arccos(source @ target)
        offset = rest[ids] - shoulder
        offset[:, 0] *= start[0] / shoulder[0] - 0.1 * strength[ids]
        offset[:, 1] *= 0.69
        offset[:, 2] *= 0.71 if body.female else 0.77
        offset[:, 2] -= (0.026 if body.crew else 0.031) * (1 - strength[ids])
        cap = start + Rotation.from_rotvec(turn * strength[ids, None]).apply(offset)
        high_arm = np.exp(-(((y[ids] - 1.408) / 0.052) ** 2 + ((abs(x[ids]) - 0.21) / 0.036) ** 2))
        cap[:, 1] += 0.006 * high_arm
        base[ids] += (cap - base[ids]) * region[ids, None]
    for _ in range(8):
        base += (average @ base - base) * (0.45 * region)[:, None]
    fit_neckline(body, base, rest, average)
    # UV1 remains categorical for collisions. The negative half of UV0.x
    # carries arm rotation independently of the seated leg weights.
    arc = np.clip((along - 0.14) / 0.175, 0, 1)
    previous = np.where(sleeve, 0.43 + 0.57 * arc * arc * (3 - 2 * arc), 0)
    lift = np.clip((support - 0.02) / 0.95, 0, 1)
    turn = lift * lift * (3 - 2 * lift) + strength
    reach = np.clip((0.4 - along) / 0.11, 0, 1)
    turn = np.where(sleeve, (1 + previous) * (1 - reach) + turn * reach, turn)
    turn[seam] = np.where(sleeve[seam], 1 + previous[seam], 0)
    for _ in range(9):
        turn += (average @ turn - turn) * 0.47 * (~seam)
    arm = (region > 0.001) & (turn > 0.001)
    blend[arm, 0] = -turn[arm].clip(0, 2)
    outer = np.clip((abs(x) - 0.085) / 0.052, 0, 1)
    transition = np.clip((y - 1.23) / 0.05, 0, 1) * outer
    motion = np.where(arm, turn, np.where(sleeve, 1 + previous, 0))
    amount = region**0.6 * transition
    shading = relax_armholes(body, base, rest, motion, amount, average, faces)
    if body.crew:
        fit_crew_underarm(body, base, -blend[:, 0], seam, average)
    return faces, shading, amount


def fit_presenter_trunk(body, base, trunk, blend, shading, faces):
    """Balance the fitting layer between the blouse panels and inside the waistband."""
    # The drafting stations, unlike the inset limb pivots, span the full
    # torso. The front of the blouse peaks below the armhole in the film.
    # These offsets fit the covered surface, not measurements of bare skin.
    # Columns: height fraction, half-width at the waist, front and back
    # displacement in mm. Both depth offsets point towards the front.
    stations = np.array(
        [
            [0.10, 0, 0, 0],
            [0.13, 0, 0, 0],
            [0.225, 3, 6, 2],
            [0.34, -2.5, 11, 10],
            [0.445, 0, 13, 11],
            [0.56, 3, 14, 10],
            [0.67, 4, 13, 7],
            [0.72, 2, 12, 5],
            [0.80, 0, 3, 1],
            [0.88, 0, 0, 0],
            [0.90, 0, 0, 0],
        ]
    )
    height = (base[:, 1] - body.hip) / (body.shoulder - body.hip)
    # The armhole carries a negative shoulder weight on both sides of the
    # seam. A hard cut at the sleeve label leaves a ledge when the arm lifts.
    ids = trunk & (height > 0.13) & (height < 0.88) & (blend[:, 0] > -0.8)
    profile = PchipInterpolator(stations[:, 0], stations[:, 1:])
    width, front, back = profile(height[ids]).T
    x, y, z = base[ids].T
    center = body.form(y)[:, 1]
    t = np.clip((z - center + 0.060) / 0.120, 0, 1)
    shift = back + (front - back) * t * t * (3 - 2 * t)
    # Bring the chest forward more than the side seam so that the
    # armpit can unfold without stretching the last few triangles.
    side = np.clip((np.abs(x) - 0.065) / 0.075, 0, 1)
    upper = np.clip((height[ids] - 0.55) / 0.17, 0, 1)
    shift *= 1 - 0.7 * side**2 * (3 - 2 * side) * upper**2 * (3 - 2 * upper)
    weight = np.clip((0.8 + blend[ids, 0]) / 0.69, 0, 1)
    amount = 0.001 * weight * weight * (3 - 2 * weight)
    # Replacing all normals would undo the upright hip and raised-arm
    # corrections. Carry only the local change in the surface slope.
    before = normals(base, faces)
    base[ids, 0] += amount * width * (x / 0.116)
    base[ids, 2] += amount * shift
    delta = normals(base, faces) - before
    shading[ids] = unit(shading[ids] + delta[ids])


def ease_seat(body, points, rest, hips, drop):
    """Fit the crew's inseam in the seated pose and transfer the lift back."""
    # The centre line has very little thigh influence. Shifting the whole
    # crotch up in the bind pose only moves the point to a neighbouring row.
    x, y, z = rest.T
    band = np.clip((0.059 - np.abs(x)) / 0.042, 0, 1)
    band *= np.clip((0.057 - np.abs(y - 0.775)) / 0.029, 0, 1)
    band *= np.clip((0.114 - np.abs(z - 0.012)) / 0.045, 0, 1)
    ids = np.flatnonzero(band > 0)
    mid = np.stack([body.legs[side][0, 1:3] for side in (-1, 1)])
    pivot = mid[hips[ids].argmax(axis=1)]
    weight = hips[ids].max(axis=1)
    h, depth = (points[ids, 1:3] - pivot).T
    # A thigh falls 110 mm across the 441 mm link at the low point of the seat.
    angle = 1.255
    scale = 1 + (np.cos(angle) - 1) * weight
    sitting = scale * h + np.sin(angle) * depth * weight
    front = np.clip((z[ids] - 0.010) / 0.047, 0, 1)
    fly = 0.009 * front**2 * np.exp(-((x[ids] / 0.026) ** 2))
    excess = -drop - sitting + fly
    lift = 0.5 * (excess + np.hypot(excess, 0.005))
    points[ids, 1] += lift / scale * band[ids] ** 2 * (3 - 2 * band[ids])


def fit_base_layer(body, posed, rest, weights, names, average, binding, skin):
    """Keep the shared hand edges and the tailoring form at their original positions."""
    base = posed.copy()
    y = rest[:, 1]
    trunk = binding[:, 0] == 0
    # Fit front and back independently inside the measured clothing envelope.
    # Applying a single scale to the scan would give all three people the same profile.
    levels = [0.10, 0.23, 0.36, 0.52, 0.69, 0.80, 0.92]
    profiles = {
        "AnchorM": ([0, 6, 13, 11, 7, 4, 0], [0, 4, 5, 5, 7, 4, 0]),
        "AnchorF": ([0, 1, -3, -2, 5, 3, 0], [0, 2, -1, -1, 1, 0, 0]),
        "AD": ([0, 2, 2, 1, 3, 0, 0], [0, 1, 1, 2, 1, 0, 0]),
    }
    hip = body.legs[1][0, 1]
    height = (posed[:, 1] - hip) / (body.arms[1][8, 1] - hip)
    x, z, rx, _ = body.form(np.clip(posed[:, 1], body.hip, body.shoulder)).T
    curve = PchipInterpolator(levels, np.array(profiles[body.role]).T)
    profiles_mm = curve(np.clip(height, levels[0], levels[-1]))
    depth = posed[:, 2] - z
    profile = np.where(depth > 0, profiles_mm[:, 0], profiles_mm[:, 1])
    side = np.minimum(1, np.abs((posed[:, 0] - x) / rx))
    shift = profile * np.clip(depth / 0.075, -1, 1) * (1 - side**2)
    base[trunk, 2] += 0.001 * shift[trunk]

    # Preserve the original hip influence over the pelvis. The leg classification
    # in UV1 is shared with the collision solver and must remain discrete.
    hips = weights[[names.index("right_leg"), names.index("left_leg")]].T.copy()
    for _ in range(3):
        hips += 0.45 * (average @ hips - hips)
    pelvic = (y > 0.68) & (y < 1.01) & (np.abs(rest[:, 0]) < 0.22)
    hips[~pelvic] = 0
    # Smooth both sides of the hip crease without changing the trouser cutting surface.
    amount = np.clip(np.minimum((y - 0.68) / 0.085, (1.01 - y) / 0.09), 0, 1) * pelvic
    for _ in range(6):
        base += (average @ base - base) * (0.46 * amount)[:, None]
    if body.crew:
        x, y, z = rest.T
        inseam = np.exp(-((x / 0.048) ** 2) - (((y - 0.778) / 0.068) ** 2))
        base[:, 0] += 0.009 * np.tanh(x / 0.013) * inseam
        base[:, 2] -= 0.008 * inseam * np.clip((z - 0.010) / 0.047, 0, 1)
        ease_seat(body, base, rest, hips, 0.090)
    faces, shoulder_normals, amount = fit_shoulders(body, base, binding, hips, skin)
    shading = normals(base, faces) if body.crew else relax_seated_hips(body, base, rest, hips, average, faces)
    # Normals on both sides of the armpit point into the fold at rest. They
    # cannot open with the arm unless they also follow the extended surface.
    mask = amount > 0
    weight = np.minimum(0.95, 2.65 * amount[mask, None])
    shading[mask] = unit(shading[mask] + weight * (shoulder_normals[mask] - shading[mask]))
    if body.female:
        fit_presenter_trunk(body, base, trunk, hips, shading, faces)
    return base, hips, shading, faces[~skin[faces].any(1)]


def fit_pump_leg(body, posed, binding, side, foot):
    """Follow the measured lateral and sagittal calf profiles into the instep."""
    mask = (binding[:, 0] == 2 * side) & (posed[:, 1] < body.origin[1] + 0.429)
    origin = np.array([foot[0], body.origin[1], foot[2]])
    local = 1000 * (posed[mask] - origin)
    x, y, z = local.T
    x *= side
    # GNM starts with a bare foot on the floor. Tilt the sole inside
    # the last, allowing the instep to rise through the pump opening.
    # At each longitudinal station in mm, fit the insole height, height scale,
    # depth in the shoe, scan centre line and width scale.
    last = PchipInterpolator(
        [-45, -20, 0, 30, 50, 70, 90, 110, 140, 165],
        [
            [67, 0.65, -53, -1, 1],
            [66, 0.68, -25, 0, 1.13],
            [58, 0.71, 0, 1, 1.04],
            [45, 0.76, 29, 7, 0.93],
            [29, 0.81, 49, 11, 0.91],
            [19, 0.788, 70, 14, 0.915],
            [11, 0.74, 88, 15, 0.94],
            [10, 0.68, 102, 19, 0.90],
            [10, 0.64, 120, 22, 0.78],
            [10, 0.55, 130, 23, 0.65],
        ],
    )
    floor, scale, length, center, width = last(np.clip(z, -45, 165)).T
    # Keep the ball, instep and heel in a single surface.
    lifted = floor + scale * (y - 8)
    delta = lifted - y
    sole = np.clip((y - 52) / 36, 0, 1)
    # Ease the heel lift into the Achilles tendon without a horizontal crease.
    rounding = np.maximum(0, 9 - abs(delta)) ** 2 / 36
    y += delta + sole * (np.maximum(0, -delta) + rounding)
    # Height, width gain, outward offset, depth gain, depth axis and
    # posterior offset in mm. The Achilles and the knee remain fixed.
    calf = PchipInterpolator(
        [100, 124, 146, 177, 221, 275, 330, 370, 405, 429],
        [
            [1.19, 4, 1.12, -4, 0],
            [1.20, 4, 1.13, -7, 0],
            [1.17, 5, 1.13, -10, 0],
            [1.14, 7.5, 1.18, -16, 0],
            [1.09, 9, 1.22, -19, 4],
            [1.11, 8, 1.2, -25, 10],
            [1.17, 11, 1.29, -31, 14],
            [1.19, 13, 1.3, -32, 14],
            [1.14, 9, 1.17, -32, 10],
            [1, 0, 1, -32, 0],
        ],
    )
    wide, shift, deep, axis, offset = calf(np.maximum(100, y)).T
    ankle = np.clip((y - 75) / 85, 0, 1)
    ankle = ankle**2 * (3 - 2 * ankle)
    x[:] = (1 - ankle) * (x - center) * width + ankle * (x * wide + shift)
    z[:] = (1 - ankle) * length + ankle * ((z - axis) * deep + axis - offset)
    instep = np.clip((y + 0.57 * z - 64) / 20, 0, 1) * np.exp(-(((z - 56) / 32) ** 2))
    x += (1 - ankle) * instep * (5.5 + 0.04 * x)
    # The lateral malleolus sits lower and farther back than the medial.
    outer = np.clip(x / 24, -1, 1)
    x += 2.4 * outer * np.exp(-(((y - 133 + 6 * outer) / 16) ** 2 + ((z + 12 + 6 * outer) / 17) ** 2))
    x *= side
    posed[mask] = local * 0.001 + origin


def fit_figure(body):
    rest, faces, average, names, joints, weights = template()
    y = rest[:, 1]
    h = np.interp(
        y,
        [0, 0.897, 1.38, 1.42],
        [body.hip - 0.88, body.hip + 0.012, body.shoulder - 0.008, body.shoulder + 0.002],
    )
    x, z, rx, rz = body.form(np.clip(h, body.hip, body.shoulder + 0.023)).T
    # Smooth the GNM measurements under a fitted undershirt.
    axis = np.interp(
        y,
        [0.8, 0.88, 0.95, 1, 1.07, 1.14, 1.21, 1.28, 1.34, 1.39],
        [0, 0.01, 0.024, 0.036, 0.054, 0.048, 0.039, 0.029, 0.01, 0],
    )
    px = rest[:, 0] * (0.711 if body.female else 0.751)
    pz = (rest[:, 2] - axis) * 0.645
    distance = np.hypot(px / (rx - 0.007), pz / (rz - 0.007))
    scale = 1 / np.maximum(1, distance)
    trunk = np.stack([x + px * scale, h, z + pz * scale], axis=1)
    posed = trunk.copy()
    binding = np.zeros((len(y), 2))
    skin = np.zeros(len(y), dtype=bool)
    fingers = np.zeros_like(binding)
    extension = np.zeros_like(rest) if body.crew else None
    shading = np.zeros_like(binding)
    lower = np.zeros(len(y), dtype=bool)
    relax = np.zeros_like(y)
    for side, prefix in [(-1, "right"), (1, "left")]:
        arm = names.index(prefix + "_arm")
        elbow = names.index(prefix + "_elbow")
        wrist = names.index(prefix + "_hand")
        leg = names.index(prefix + "_leg")
        knee = names.index(prefix + "_knee")
        ankle = names.index(prefix + "_foot")
        toe = names.index(prefix + "_toe_base")
        # Rotating both segments about the same positioned joint keeps the
        # original vertex neighbours and joint weights across a bent limb.
        sections = body.arms[side]
        pivots = sections[[8, 32, 56], :3]
        upper, s = align(rest, joints[[arm, elbow]], pivots[:2], 0.78)
        lower_arm, t = align(rest, joints[[elbow, wrist]], pivots[1:], 0.84 if body.crew else 0.72)
        lower_arm = roll_forearm(lower_arm, t, pivots[1:], body.hands[side])
        w1 = weights[arm]
        w2 = weights[elbow] + weights[wrist : wrist + 21].sum(0)
        weight = w1 + w2
        placed = (upper * w1[:, None] + lower_arm * w2[:, None]) / np.maximum(weight[:, None], 1e-8)
        progress = ((8 + 24 * s) * w1 + (32 + 24 * t) * w2) / (56 * np.maximum(weight, 1e-8))
        progress = progress.clip(0, 1)
        # Preserve volume where the two bone rotations oppose each other.
        # Plain linear blending collapses the inner elbow holding the board.
        radius = (
            np.linalg.norm(upper - pivots[1], axis=1) * w1 + np.linalg.norm(lower_arm - pivots[1], axis=1) * w2
        )
        radius /= np.maximum(weight, 1e-8)
        offset = placed - pivots[1]
        shrink = np.maximum(0, radius - np.linalg.norm(offset, axis=1))
        placed += unit(offset) * np.minimum(shrink, 0.012)[:, None]
        # Constrain the covered part of the arm to the same sections used
        # when cutting the sleeves. Preserve the elbow and wrist outside.
        _, index = cKDTree(sections[:, :3]).query(placed)
        axis_points = sections[index, :3]
        radial = placed - axis_points
        limit = sections[index, 3] - 0.006
        limit -= 0.011 * np.clip((0.29 - progress) / 0.17, 0, 1)
        compression = np.minimum(1, limit / np.maximum(np.linalg.norm(radial, axis=1), 1e-8))
        covered = progress < (0.392 if body.crew else 0.98)
        inside = axis_points + radial * compression[:, None]
        placed[covered] = inside[covered]
        over = np.maximum(0, placed[:, 1] - body.shoulder + 0.027)
        placed[:, 1] -= over * np.clip((0.25 - progress) / 0.1, 0, 1)
        posed += (placed - trunk) * weight[:, None]
        attached = weight > 0.3
        binding[attached, 0] = side
        binding[attached, 1] = progress[attached]
        relax[attached] = 0.63 if body.crew else 0.32
        if extension is not None:
            skin |= attached & (progress > 0.28)
            straight = straight_arm(upper, lower_arm, w1, w2, pivots, average)
            extension[attached] = straight[attached]
        else:
            # The gathered cuff slides up to 63 mm from the wrist on a raised arm.
            # Cutting at the jacket cuff would expose the hidden sleeve lining.
            skin |= attached & (progress > (0.84 if body.female else 0.92))
        fingers[attached, 1] = progress[attached]
        ids, target, mask, phalanges, _, blend, _, _ = body.hands[side]
        posed[ids] += (target - posed[ids]) * (blend * blend * (3 - 2 * blend))[:, None]
        shading[ids] = mask
        anchored = blend > 0.78
        fingers[ids[anchored]] = phalanges[anchored]
        relax[ids] *= 1 - blend
        skin[ids[blend > 0.39]] = True

        path = body.legs[side]
        bend = 18 if body.crew else 22
        hip, hinge, foot = path[[0, bend, 36], :3]
        thigh, s = align(rest, joints[[leg, knee]], (hip, hinge), 0.78 if body.female else 0.82)
        calf, t = align(rest, joints[[knee, ankle]], (hinge, foot), 0.737 if body.female else 0.81)
        shoe = (rest - joints[ankle]) * [0.75, 0.94, 0.8] + foot
        foot_weights = weights[ankle] + weights[toe]
        for target, w in ((thigh, weights[leg]), (calf, weights[knee]), (shoe, foot_weights)):
            posed += (target - trunk) * w[:, None]
        is_leg = weights[leg] + weights[knee] + foot_weights > 0.22
        along = np.where(s < 0.94, s * bend, (bend + (36 - bend) * t)) / 36
        binding[is_leg, 0] = 2 * side
        binding[is_leg, 1] = along[is_leg].clip(0, 1)
        relax[is_leg] = 0.32
        lower |= is_leg
    for _ in range(5):
        posed += (average @ posed - posed) * relax[:, None]
    fit_forearms(body, posed, binding, fingers, average)
    # The bare scan spreads at the ball of the foot. Fit that part to the
    # actual last and account for the height of the heel under the calcaneus.
    for side in [-1, 1]:
        foot = body.legs[side][-1, :3]
        if body.female:
            fit_pump_leg(body, posed, binding, side, foot)
            continue
        mask = (binding[:, 0] == 2 * side) & (y < 0.166)
        local = posed[mask] - foot
        x, z = local[:, 0], local[:, 2]
        alpha = np.clip((0.153 - y[mask]) / 0.065, 0, 1)
        toe = np.clip((z + 0.024) / 0.115, 0, 1)
        x -= alpha * side * (0.004 + 0.019 * toe)
        x *= 1 - 0.14 * alpha
        limit = 0.032
        x[:] = x * (1 - alpha) + alpha * np.clip(x, -limit, limit)
        if not body.crew:
            base = 0.027
            floor = body.origin[1] + base * (1 - toe) + 0.014 * toe
            top = body.origin[1] + 0.10 - 0.056 * toe
            fit = np.clip((z - 0.018) / 0.063, 0, 1)
            surface = local[:, 1] + foot[1]
            height = floor + 0.55 * np.maximum(0, surface - body.origin[1] - 0.008)
            height = np.minimum(height, top + 0.064 * (1 - fit))
            local[:, 1] += (height - surface) * alpha
        posed[mask] = local + foot
    # The neutral shoulder is raised for the A pose. Lower the deltoid when
    # the upper arm hangs down, before fitting the set-in sleeve.
    shoulder = np.exp(-(((np.abs(posed[:, 0]) - 0.126) / 0.035) ** 2))
    top = np.clip((posed[:, 1] - body.shoulder + 0.08) / 0.055, 0, 1)
    posed[:, 1] -= 0.022 * shoulder * top
    exposed = skin[faces].any(1)
    # Material seams share the exact same rest position and bone weights.
    boundary = np.intersect1d(faces[exposed], faces[~exposed])
    fingers[boundary, 0] = 0
    fingers[boundary, 1] = binding[boundary, 1]
    n = normals(posed, faces)
    base, blend, layer_normals, inner = fit_base_layer(
        body, posed, rest, weights, names, average, binding, skin
    )
    body.mesh.add(base, inner, "BaseLayer", uv=blend, extra=binding, normal=layer_normals)
    add_exposed_skin(body, posed, faces[exposed], shading, fingers, n, extension)

    if body.female:
        return None

    # Start from the connected hip and leg topology, including the crotch.
    # Cut only the waistband and two hems, in the neutral pose.
    outside = ((y < 0.969) & (y > 0.118)) & (lower | (np.abs(rest[:, 0]) < 0.22))
    panel = faces[outside[faces].all(1)]
    smooth = posed.copy()
    for _ in range(7):
        smooth += 0.5 * (average @ smooth - smooth)
    normal = normals(smooth, faces)
    allowance = np.interp(y, [0.118, 0.24, 0.44, 0.65, 0.9], [0.028, 0.021, 0.016, 0.016, 0.011])
    # Diagonal compression folds above the shoe, behind the knee, and at the
    # lap. Vary their pitch around the circumference of each trouser leg.
    x, z = rest[:, 0], rest[:, 2]
    knee = np.exp(-(((y - 0.46) / 0.089) ** 2))
    cuff = np.exp(-(((y - 0.179) / 0.054) ** 2))
    lap = np.exp(-(((y - 0.787) / 0.068) ** 2))
    folds = (
        0.0035 * np.sin(103 * y + 34 * x + 1.4 * np.sin(39 * z)) + 0.0022 * np.sin(157 * y - 38 * x)
    ) * knee
    folds += 0.0014 * np.cos(135 * y + 31 * z + 0.9 * np.sin(39 * x)) * cuff
    folds += 0.0037 * np.sin(122 * y - 68 * np.abs(x) + 19 * z) * lap
    # The pressed crease is cut after refining the fabric below.
    garment = smooth + (allowance + folds)[:, None] * normal
    # Never flute an inward fold through the fitting form.
    gap = np.sum((garment - posed) * n, axis=1)
    garment += np.maximum(0.004 - gap, 0)[:, None] * n
    # Trim the two open loops of the trousers on the same cutting plane.
    edges = np.stack([panel, np.roll(panel, -1, axis=1)], axis=2).reshape(-1, 2)
    edges, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True)
    boundary = np.unique(edges[counts == 1])
    for side in [-1, 1]:
        hem = boundary[(y[boundary] < 0.2) & (binding[boundary, 0] == 2 * side)]
        ankle = body.legs[side][-1, :3]
        near = (binding[:, 0] == side * 2) & (y < 0.22) & (y >= 0.118)
        bias = np.clip((0.21 - y[near]) / 0.07, 0, 1)
        radius = garment[near][:, [0, 2]] - ankle[[0, 2]]
        offset = unit(radius) * [0.053 if body.female else 0.059, 0.063]
        garment[near, 0] += bias * (offset[:, 0] - radius[:, 0])
        garment[near, 2] += bias * (offset[:, 1] - radius[:, 1])

        def cuffs(ids):
            radial = unit(garment[ids][:, [0, 2]] - ankle[[0, 2]])
            return trouser_drop(body, side, radial)

        cut = cuffs(near)
        old = body.origin[1] + 0.102 + 0.054 * (garment[near, 2] - ankle[2])
        garment[near, 1] += bias**2 * (cut - old)
        garment[near, 1] = np.maximum(garment[near, 1], cut + 0.005)
        garment[hem, 1] = cuffs(hem)
        # Compression over the laces turns into a short, oblique fold.
        direction = unit(radius)
        rise = garment[near, 1] - cut - 0.011 * side * direction[:, 0]
        fold = 0.005 * np.exp(-(((rise - 0.038) / 0.015) ** 2))
        fold -= 0.002 * np.exp(-(((rise - 0.060) / 0.012) ** 2))
        relief = fold * np.clip(1.25 * direction[:, 1], 0, 1)
        garment[near, 0] += relief * direction[:, 0]
        garment[near, 2] += relief * direction[:, 1]
        if body.crew:
            # The trainer has a raised heel counter. Leave enough clearance
            # for the inner turn when the foot rolls under a planted shin.
            garment[near, 2] -= 0.0066 * bias**2 * np.maximum(-direction[:, 1], 0) ** 4
        else:
            # The vamp is well ahead of the ankle. Without extra length here,
            # only a sharply arched hem can clear the laces.
            garment[near, 2] += 0.0054 * bias**2 * np.maximum(direction[:, 1], 0) ** 3
    return trouser_pattern(body, rest, garment, panel, binding, blend)


def trouser_drop(body, side, radial):
    # A level hem floats above the heel and collides with the instep.
    face, flank = radial[:, 1], side * radial[:, 0]
    if body.crew:
        drape = 0.100 + 0.0054 * face + 0.0079 * face**2
    else:
        # The welt at the instep rises above the vamp when the toe lifts.
        drape = 0.098 + 0.0046 * face + 0.006 * face**2 + 0.0009 * np.maximum(face, 0) ** 4
    return body.origin[1] + drape + 0.002 * flank * (1 - 1.5 * face)


def ease_shins(body, base, tags, ring, edges):
    # Very long, narrow triangles fold back at the heel. Redistribute the
    # interior samples on the fitted cylinder without shrinking its radius.
    graph = coo_matrix((np.ones(len(edges)), edges.T), shape=(len(base), len(base))).tocsr()
    for side in (-1, 1):
        near = np.flatnonzero((tags[:, 0] == 2 * side) & (tags[:, 1] > 0.8))
        neighbors = graph[near]
        average = diags(1 / neighbors.sum(1).A1) @ neighbors
        ankle = body.legs[side][-1, :3]
        ray = unit((base[near] - ankle)[:, [0, 2]])
        hem = trouser_drop(body, side, ray)
        rise = np.maximum(0, base[near, 1] - hem)
        amount = np.clip((0.097 - rise) / 0.063, 0, 1)
        rim = np.isin(near, ring)
        amount[rim] = 0
        for _ in range(3):
            delta = average @ base - base[near]
            delta[:, [0, 2]] -= (ray * delta[:, [0, 2]]).sum(axis=1)[:, None] * ray
            base[near] += 0.43 * amount[:, None] * delta

        # The skin bends around the foot. A hanging panel must lose the
        # ankle's influence gradually along the shin, even on the inside.
        mix = np.clip((0.14 - rise) / 0.065, 0, 1)
        mix[rim] = 0
        distance = np.maximum(0, base[near, 1] - hem)
        end = np.median(tags[near[rim], 1])
        tags[near, 1] += mix**2 * (3 - 2 * mix) * (end - 0.75 * distance - tags[near, 1])


def turn_trouser_hems(body, base, faces, tags, cloth, air, hips, shading):
    # The fitted ankles have unequal vertex counts. Use the oriented open
    # edges, which can wind around the shoe nonuniformly.
    edges = np.stack((faces, np.roll(faces, -1, axis=1)), axis=-1).reshape(-1, 2)
    _, first, count = np.unique(np.sort(edges, axis=1), axis=0, return_index=True, return_counts=True)
    boundary = edges[first[count == 1]]
    cuffs = boundary[tags[boundary[:, 0], 1] > 0.8]
    ring, pairs = np.unique(cuffs, return_inverse=True)
    a, b = pairs.reshape(-1, 2).T
    radial = np.zeros((len(ring), 3))
    # Smoothing the shin lifted a few points of the original cut. Recut
    # after fitting and bind the entire lip to the same ankle blend.
    for side in (-1, 1):
        mask = tags[ring, 0] == 2 * side
        rim = ring[mask]
        ankle = body.legs[side][-1, :3]
        u = unit((base[rim] - ankle)[:, [0, 2]])
        radial[mask, 0] = u[:, 0]
        radial[mask, 2] = u[:, 1]
        if body.crew:
            base[rim, 0] -= 0.0011 * u[:, 0] ** 3
        base[rim, 1] = trouser_drop(body, side, u)
        tags[rim, 1] = np.median(tags[rim, 1])
    if body.crew:
        ease_shins(body, base, tags, ring, edges)
    air[ring, 1] = 1
    cloth[ring, 3] = 0
    # Round the side seams a little more for heavy cotton. Keep the return shallow
    # over the instep so it clears the raised tongue when the ankle turns.
    flank = radial[:, 0] ** 2 * (1 if body.crew else 0.8)
    base[ring, 1] += 0.002 * flank
    sections = [
        (0.00044, -0.00051 - 0.00093 * flank),
        (0.00095 + 0.00085 * flank, -0.00051 - 0.00145 * flank),
        (0.00143 + 0.00186 * flank, -0.00015 - 0.00085 * flank),
        (0.00152 + 0.00265 * flank, 0.0055),
    ]
    points = [base]
    pieces = [faces]
    outer = ring
    for k, (inset, rise) in enumerate(sections):
        inner = len(base) + k * len(ring) + np.arange(len(ring))
        line = base[ring] - np.reshape(inset, (-1, 1)) * radial
        line[:, 1] += rise
        points.append(line)
        pieces.append(np.column_stack([outer[b], outer[a], inner[a]]))
        pieces.append(np.column_stack([outer[b], inner[a], inner[b]]))
        outer = inner
    points, pieces = np.concatenate(points), np.concatenate(pieces)

    def extend(data):
        # Separate wind or bone samples let a gust pull the inner lip through.
        return np.concatenate([data] + [data[ring]] * len(sections))

    n = normals(points, pieces)
    untouched = np.flatnonzero(tags[:, 1] <= 0.8)
    n[untouched] = shading[untouched]
    return points, pieces, extend(tags), extend(cloth), extend(air), extend(hips), n


def ease_knee(body, base, tags, y, grain):
    # A folded knee is the rest pose of the presenter. Offsetting that shape
    # along its normals also bakes a deep crease into the *straight* shin.
    # Cut the leg in its unfolded frame, then wrap it around the hinge.
    pivot = 18 if body.crew else 22
    bend = pivot / 36
    decay = np.clip((0.177 - np.abs(y - 0.465)) / 0.115, 0, 1)
    for side in (-1, 1):
        part = (tags[:, 0] == side * 2) & (decay > 0)
        hip, knee, ankle = body.legs[side][[0, pivot, 36], :3]
        up, down = unit(knee - hip), unit(ankle - knee)
        axes = np.array([up, down])
        angle = np.arctan2(axes[:, 2], -axes[:, 1])
        d = 0.465 - y[part]
        axial = d * np.where(d < 0, bend / 0.43, (1 - bend) / 0.40)
        t = np.clip((axial + 0.126) / 0.252, 0, 1)
        pitch = angle[0] + (angle[1] - angle[0]) * t**2 * (3 - 2 * t)
        c, s = np.cos(pitch), np.sin(pitch)
        shin = np.clip((d + 0.024) / 0.085, 0, 1)
        shin = shin**2 * (3 - 2 * shin)
        width = 0.063 - 0.023 * d + 0.007 * np.clip(-d / 0.127, 0, 1) ** 2
        depth = 0.067 - 0.030 * d + 0.008 * np.clip(-d / 0.136, 0, 1) ** 2
        gx, gz = grain[part].T
        press = np.exp(-np.abs(gx) * 7.1) * gz
        fold = 0.0017 * np.sin(107 * d + 1.7 * gx) * np.maximum(0, -gz)
        fold += 0.0011 * np.sin(153 * d + 2.5 * gx - 0.6) * np.exp(-(((d + 0.008) / 0.044) ** 2))
        if not body.crew:
            fold += 0.004 * np.maximum(0, -gz) * np.exp(-(((d + 0.008) / 0.039) ** 2))
            fold += 0.007 * np.maximum(0, -gz) * np.exp(-(((d - 0.071) / 0.047) ** 2))
        side_seam = np.where(d < 0, up[0], down[0]) * d
        x = side_seam + (0.004 * shin - 0.002) * side + gx * (width + fold)
        z = gz * (depth + fold) - 0.045 * d + (0.0014 if body.crew else 0.0035) * press
        z -= shin * ((0.005 if body.crew else 0.012) - 0.002 * gz)
        target = knee + np.column_stack([x, -c * d + s * z, s * d + c * z])
        w = decay[part, None]
        base[part] += (target - base[part]) * w**2 * (3 - 2 * w)


def stitched_panel(coarse, midpoints, keep, points):
    """Adjacent faces make the same split on every common edge."""
    triangles = []
    split = keep[midpoints]
    triangles.append(coarse[~split.any(axis=1)])
    full = split.all(axis=1)
    triangles.append(midpoints[full])
    for offset in range(3):
        a, b, c = np.roll(coarse, offset, axis=1).T
        p, q, r = np.roll(midpoints, offset, axis=1).T
        first, second, third = np.roll(split, offset, axis=1).T
        single = first & ~second & ~third
        pair = first & second & ~third

        def add(mask, i, j, k):
            triangles.append(np.column_stack((i[mask], j[mask], k[mask])))

        add(full | pair, b, q, p)
        add(single, a, p, c)
        add(single, p, b, c)
        # A fixed diagonal makes long skinny slivers when the knee turns.
        short = np.sum((points[a] - points[q]) ** 2, axis=1) < np.sum((points[p] - points[c]) ** 2, axis=1)
        add(pair & short, a, p, q)
        add(pair & short, a, q, c)
        add(pair & ~short, a, p, c)
        add(pair & ~short, p, q, c)
    return np.concatenate(triangles)


def trouser_pattern(body, rest, garment, panel, binding, blend):
    # A single midpoint for both edges of every neighbouring pair preserves
    # the connected crotch and leg loops. Bone ownership is categorical.
    ids, faces = np.unique(panel, return_inverse=True)
    f = faces.reshape(-1, 3)
    pairs = np.stack((f, np.roll(f, -1, axis=1)), axis=-1)
    edges, inverse = np.unique(np.sort(pairs.reshape(-1, 2), axis=1), axis=0, return_inverse=True)
    a, b, c = f.T
    p, q, r = inverse.reshape(-1, 3).T + len(ids)
    panel = np.stack([[a, p, r], [b, q, p], [c, r, q], [p, q, r]], axis=0).transpose(0, 2, 1).reshape(-1, 3)

    def refine(values):
        source = values[ids]
        return np.concatenate([source, source[edges].mean(axis=1)])

    tags = refine(binding)
    ownership = binding[ids[edges], 0]
    tags[len(ids) :, 0] = np.where(ownership[:, 0] == ownership[:, 1], ownership[:, 0], 0)
    base = refine(garment)
    sewn = np.stack([panel, np.roll(panel, 1, axis=1)], axis=2).reshape(-1, 2)
    graph = coo_matrix((np.ones(len(sewn)), sewn.T), shape=(len(base), len(base))).tocsr()
    graph = graph + graph.T
    average = diags(1 / graph.sum(1).A1) @ graph
    x, y, z = refine(rest).T
    # GNM's A-pose places the ankles farther apart than the fitted pose.
    # Measure grain and press lines before bending the knee, in that same frame.
    h = [0.118, 0.22, 0.33, 0.465, 0.58, 0.71, 0.8, 0.94]
    mid_x = np.interp(y, h, [0.17, 0.162, 0.153, 0.131, 0.117, 0.108, 0.099, 0.094])
    mid_z = np.interp(y, h, [-0.049, -0.049, -0.044, -0.009, 0.009, 0.017, 0.012, 0.014])
    grain = unit(np.stack([x - np.sign(x) * mid_x, z - mid_z], axis=1))
    angle = np.arctan2(grain[:, 0], grain[:, 1])
    length = np.maximum(0, y - 0.118) * (0.90 if body.female else 0.99)
    cloth = np.column_stack([grain, np.full(len(y), 3), length])
    air = np.column_stack([np.mod(angle / (2 * np.pi), 1), np.clip(1 - length / 0.34, 0, 1)])
    strength = np.clip((y - 0.123) / 0.029, 0, 1) * np.clip((0.836 - y) / 0.09, 0, 1)
    for _ in range(4):
        base += 0.42 * strength[:, None] * (average @ base - base)
    direction = normals(base, panel)
    crease = np.exp(-np.abs(grain[:, 0]) * 6.8)
    # Light pressure across the kneecap flattens the crease locally.
    bend = np.exp(-(((y - 0.467) / 0.063) ** 2))
    pressed = (0.0012 if body.crew else 0.0051) * crease * (1 - 0.71 * bend)
    hem = np.exp(-(((y - 0.195) / 0.052) ** 2))
    buckle = 0.0018 * hem * np.sin(y * 129 + 1.9 * grain[:, 0] + 2.5 * grain[:, 1] + 0.68 * np.sign(x))
    buckle += 0.0016 * np.exp(-(((y - 0.396) / 0.053) ** 2)) * np.sin(141 * y + 2.6 * grain[:, 0])
    easing = 0.004 * np.exp(-(((y - 0.25) / 0.12) ** 2))
    base += direction * ((easing + pressed + buckle) * strength)[:, None]
    # The midpoint belongs to the same continuous hip blend as its neighbours.
    # Picking just one leg stretches individual edges when the legs cross.
    hips = refine(blend)

    def finish(shading):
        # Fit folds, normals and skinning at full resolution. The hem, crotch
        # and pelvis stay exact so the seat and jacket contact charts still agree.
        left, right = edges.T
        mid = np.arange(len(ids), len(base))
        error = np.linalg.norm(base[mid] - 0.5 * (base[left] + base[right]), axis=1)
        turn = np.linalg.norm(shading[mid] - 0.5 * (shading[left] + shading[right]), axis=1)
        closed = np.bincount(inverse.ravel()) == 2
        # A straight edge in the bind pose can still bow under knee or ankle
        # rotation. Keep samples where the endpoint weights differ appreciably.
        t = tags[mid, 1]
        hinge = 0.5 if body.crew else 22 / 36
        flex = (np.abs(t - hinge) < 0.14) | (t > 0.80)
        joint = flex & (np.abs(tags[left, 1] - tags[right, 1]) > 0.032)
        flat = (error < 0.00096) & (turn < 0.081)
        span = (y[mid] > 0.125) & (y[mid] < 0.684)
        keep = np.ones(len(base), dtype=bool)
        keep[mid] = ~(flat & span & closed & ~joint)
        faces = stitched_panel(f, inverse.reshape(-1, 3) + len(ids), keep, base)
        order = np.cumsum(keep) - 1
        return turn_trouser_hems(
            body, base[keep], order[faces], tags[keep], cloth[keep], air[keep], hips[keep], shading[keep]
        )

    if body.crew:
        # The crew member is cut standing. Keep the same pelvis/leg blend as
        # his base layer, or a deep step can pull the cloth inside the seat.
        # The cloth turns under the seat before running between the thighs.
        # Carry the back seam to the midline without pressing the front fold
        # into the moving leg when the two thighs twist in opposite directions.
        gusset = np.exp(-((x / 0.038) ** 2) - (((y - 0.772) / 0.035) ** 2))
        forward = np.clip((z - 0.010) / 0.057, 0, 1)
        mid = 0.5 * (body.legs[1][0, 0] + body.legs[-1][0, 0])
        press = np.exp(-((x / 0.051) ** 2) - (((y - 0.780) / 0.045) ** 2)) * forward
        base[:, 0] += gusset * (1 - forward) * (mid - 0.005 + 1.12 * x - base[:, 0])
        # The left thigh is forward of the right in this standing form.
        # Spread the crease onto that side instead of pinching the fly.
        turning = np.clip((x + 0.005) / 0.024, 0, 1)
        base[:, 0] -= (0.006 + 0.010 * turning) * press * np.tanh(x / 0.020)
        base[:, 1] += (0.009 + 0.011 * turning) * press - 0.006 * gusset
        base[:, 2] += 0.005 * press - 0.009 * gusset
        crease = np.exp(-(((x - 0.039) / 0.035) ** 2) - (((y - 0.819) / 0.028) ** 2)) * forward
        base[:, 0] -= 0.0065 * crease
        ease_knee(body, base, tags, y, grain)
        ease_seat(body, base, refine(rest), hips, 0.105)
        hips[y < 0.70] = 0
        return finish(normals(base, panel))
    for side in (-1, 1):
        # Extend the moving leg into the smoothing stencil. Otherwise fixed
        # vertices below the blend would pinch the cloth above each thigh.
        full = (y < 0.722) & (y > 0.61) & (tags[:, 0] == 2 * side)
        hips[full] = [side < 0, side > 0]
    # Ease tapers into the leg above the knee. A simple offset of the whole
    # surface closes the inseam and makes the two legs rub through each other.
    fullness = np.exp(-(((y - 0.634) / 0.142) ** 2))
    outer = np.clip(np.abs(x) / 0.074, 0, 1)
    front = np.maximum(0, grain[:, 1])
    extra = 0.007 * fullness * (0.26 + 0.74 * outer)
    extra += 0.0029 * np.exp(-np.abs(grain[:, 0]) * 13) * front * strength * (1 - 0.64 * bend)
    # Across the lower thigh the fabric gives at the sides. The top stays
    # flat under a resting hand instead of swelling into the palm.
    extra += 0.009 * fullness * outer * grain[:, 0] ** 2
    base += direction * extra[:, None]
    ease_knee(body, base, tags, y, grain)
    shading = relax_seated_hips(body, base, refine(rest), hips, average, panel, wool=True)
    hips[y < 0.72] = 0
    waistband(body, base, panel, y, average, cloth)
    return finish(shading)
