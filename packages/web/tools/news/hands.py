"""Pose the GNM Body hand regions with their own joint centers and skin weights."""

from functools import lru_cache

import numpy as np
from geometry import cubic_midpoints, normals, split_patch, unit
from head import checked
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation


@lru_cache(maxsize=2)
def hand_template(side):
    with np.load(checked("body.npz"), allow_pickle=False) as body:
        names = list(body["joint_names"])
        prefix = "left" if side > 0 else "right"
        wrist = names.index(prefix + "_hand")
        joints = body["template_joint_positions"] * [side, 1, 1]
        fingers = ["thumb", "index", "middle", "ring", "pinky"]
        chains = [[names.index(f"{prefix}_hand_{finger}_{n}") for n in range(1, 4)] for finger in fingers]
        forward = unit(joints[chains[2][1]] - joints[chains[2][0]])
        across = joints[chains[1][0]] - joints[chains[4][0]]
        dorsal = unit(np.cross(across, forward))
        frame = np.array([forward, np.cross(forward, dorsal), dorsal])
        # Keep the end of the forearm inside the cuff, even when the wrist bends.
        groups = dict(zip(body["vertex_group_names"], body["vertex_groups"]))
        local = (body["template_vertex_positions"] * [side, 1, 1] - joints[wrist]) @ frame.T
        region = (groups[prefix + "_hand"] > 0) | ((groups[prefix + "_forearm"] > 0) & (local[:, 0] > -0.064))
        triangles = body["triangles"]
        triangles = triangles[region[triangles].all(1)]
        selected, faces = np.unique(triangles, return_inverse=True)
        return (
            selected,
            local[selected],
            faces.reshape(-1, 3),
            chains,
            (joints - joints[wrist]) @ frame.T,
            body["skinning_weights"][:, selected],
        )


@lru_cache(maxsize=2)
def nail_beds(side):
    """Locate the cuticle, sidewalls and free edge before posing the fingers."""
    _, vertices, faces, chains, joints, weights = hand_template(side)
    outward = -side * normals(vertices, faces)
    uv = np.zeros((len(vertices), 2))
    support = np.zeros(len(vertices))
    # Half-width, half-length and flesh beyond the free edge in template mm.
    bounds = [(5.75, 6.66, 2.0), (4.75, 5.89, 1.15), (4.62, 5.8, 1.42), (4.49, 5.62, 1.23), (4.18, 4.7, 1.26)]
    for finger, (chain, (width, length, edge)) in enumerate(zip(chains, bounds)):
        distal = weights[chain[-1]] > 0.15
        axis = unit(joints[chain[-1]] - joints[chain[-2]])
        # The opposed thumb rolls towards the palm. The palm normal would
        # place its nail on the pulp, exactly where the book rests.
        top = [-0.65, 0.43, -0.62] if finger == 0 else [0, -0.13, 1]
        across = unit(np.cross(top, axis))
        frame = np.stack([axis, across, np.cross(axis, across)])
        along, lateral, height = 1000 * frame @ (vertices[distal] - joints[chain[-1]]).T
        y = (along - along.max() + edge + length) / length
        band = np.abs(y) < 1.25
        x = (lateral - 0.5 * (lateral[band].min() + lateral[band].max())) / width
        z = (height - 0.5 * (height[band].min() + height[band].max())) / width
        uv[distal] = np.stack([x, y], axis=1)
        rim = np.maximum(abs(x), abs(y))
        visible = np.clip((outward[distal] @ frame[2] - 0.15) / 0.34, 0, 1)
        support[distal] = visible * np.clip((z - 0.13) / 0.55, 0, 1) * np.clip((1.56 - rim) / 1.12, 0, 1)
    return uv, support


def pose_hand(side, wrist, forward, across, *, grip=False, scale=1):
    indices, vertices, faces, chains, joints, weights = hand_template(side)
    positions = vertices.copy()
    masks = np.zeros((len(vertices), 2))
    back_hand = side > 0
    masks[:, 0] = nail_beds(side)[1]
    for chain in chains:
        for joint in chain:
            radius = np.linalg.norm(vertices - joints[joint], axis=1)
            masks[:, 1] += np.exp(-((radius / 0.014) ** 2))
    masks[:, 1] = np.clip(masks[:, 1], 0, 1)
    # Relative joint rotations accumulate down each finger. Skin weights avoid
    # a hard hinge at the knuckles. The thumbs stay behind the cue card.
    pivots = []
    rotations = []
    for finger, chain in enumerate(chains):
        curl = (22 + finger, 27, 17) if back_hand else (8 + 3 * finger, 16, 12)
        if grip:
            curl = (44 + 2 * finger, 33 + 3 * finger, 18 + finger * 2)
        if finger == 0:
            curl = (40, 0, 0) if grip else (-6, 2, 0) if back_hand else (-16, -4, 0)
        rotation = np.eye(3)
        offset = np.zeros(3)
        for joint, angle in zip(chain, curl):
            pivot = joints[joint]
            rotated = rotation @ pivot + offset
            pivots.append(rotated)
            # Adduct the resting fingers around the base of each phalanx.
            if joint == chain[0]:
                angle_z = ([0, -3, -0.8, 1, 4] if grip else [-15, -6.5, -2, 2.5, 8])[finger]
                c, s = np.cos(np.radians(angle_z)), np.sin(np.radians(angle_z))
                rotation = rotation @ [[c, -s, 0], [s, c, 0], [0, 0, 1]]
            c, s = np.cos(np.radians(angle)), np.sin(np.radians(angle))
            rotation = rotation @ [[c, 0, s], [0, 1, 0], [-s, 0, c]]
            rotations.append(rotation)
            offset = rotated - rotation @ pivot
            delta = vertices @ rotation.T + offset - vertices
            positions += weights[joint, :, None] * delta
    direction = unit(np.array(forward))
    back = unit(np.cross(across, direction))
    basis = np.array([direction, np.cross(direction, back), back])
    points = positions @ basis * [side * scale, scale, scale] + wrist
    # Approximate the occlusion in the grooves between fingers with neighbouring
    # vertices inside the outward hemisphere, in posed coordinates.
    n = normals(points, faces)
    distances, others = cKDTree(points).query(points, 96)
    direction = unit(points[others] - points[:, None])
    cosine = np.maximum(0, np.sum(direction * n[:, None], axis=2))
    masks[:, 1] = 0.62 * masks[:, 1] + 0.66 * np.max(cosine * np.maximum(0, 1 - distances / 0.024), axis=1)
    finger_weights = weights[np.ravel(chains)]
    # Preserve which wrist owns a vertex even where the hands overlap.
    joint = finger_weights.argmax(0)
    # Keep the two strongest influences on the same finger. Blending every
    # knuckle directly to the wrist straightens the distal phalanges.
    current = finger_weights.max(0)
    previous = finger_weights[np.maximum(joint - 1, 0), np.arange(len(vertices))]
    following = finger_weights[np.minimum(joint + 1, 14), np.arange(len(vertices))]
    blend_next = (joint % 3 < 2) & (following > np.where(joint % 3 == 0, 1 - current - following, previous))
    index = np.where(blend_next, joint + 1, joint)
    strength = np.where(blend_next, following, current)
    strength /= np.where(
        index % 3 == 0, 1, np.maximum(1e-7, current + np.where(blend_next, following, previous))
    )
    binding = np.column_stack((side * (1 + index), strength))
    # Skin folds run across the proximal and distal knuckles.
    for chain in chains:
        for last, joint_id in zip(chain, chain[1:]):
            direct = unit(joints[joint_id] - joints[last])
            rel = vertices - joints[joint_id]
            across_joint = np.abs(rel @ direct)
            distance = np.linalg.norm(rel, axis=1)
            fold = np.clip((0.014 - distance) / 0.006, 0, 1) * np.exp(-((across_joint / 0.0032) ** 2))
            masks[:, 0] = np.where(masks[:, 0] > 0.04, masks[:, 0], np.minimum(masks[:, 0], -fold))
    grip_points = np.asarray(pivots) @ basis * [side * scale, scale, scale] + wrist
    weight = np.clip((vertices[:, 0] + 0.055) / 0.049, 0, 1)
    axes = basis * [side, 1, 1]
    # Bone coordinates are the posed grip. Invert each local rotation to
    # return to the original, open GNM hand with a true phalanx chain.
    opened = []
    prev = np.eye(3)
    for i, r in enumerate(rotations):
        placed = axes.T @ r @ axes
        if i % 3 == 0:
            prev = np.eye(3)
        opened.append(Rotation.from_matrix(prev @ placed.T).as_quat())
        prev = placed
    vertical = np.array([[0, 1, 0], [-1, 0, 0], [0, 0, -1]])
    wave = Rotation.from_matrix(vertical.T @ basis).as_quat()
    return indices, points, masks, binding, grip_points, weight, opened, wave


def restore_elbow(p, t, upper, lower, side):
    bend = unit(lower - upper)
    across = unit(np.cross(lower, upper))
    # A deeply flexed elbow has lost most of its outer pad in the
    # original skinned pose. Restore its volume before shaping the inner crease.
    local = np.exp(-(((t - 0.57) / 0.117) ** 2))
    pad = local * np.clip((0.040 - p @ bend) / 0.038, 0, 1)
    p -= (0.0185 * pad)[:, None] * bend
    p += (0.166 * local * (p @ across))[:, None] * across
    # Keep the rounded tip just distal to the hinge as it rolls out from the upper arm.
    along = unit(upper + lower)
    tip = np.exp(-(((p @ along - 0.020) / 0.018) ** 2) - ((p @ across + 0.004 * side) / 0.018) ** 2)
    tip *= np.clip((0.015 - p @ bend) / 0.021, 0, 1)
    p -= (0.010 * tip)[:, None] * bend
    lateral = np.clip((side * (p @ across) - 0.002) / 0.014, 0, 1)
    radius = np.exp(-(((p @ along - 0.002) / 0.022) ** 2)) * np.clip((0.011 - p @ bend) / 0.020, 0, 1)
    p -= (0.003 * radius * lateral * side)[:, None] * across
    roll = np.clip((side * (p @ across) + 0.009) / 0.025, 0, 1)
    roll = roll * roll * (3 - 2 * roll)
    p += (0.0085 * radius * roll)[:, None] * bend
    # Keep the olecranon at the joint as the triceps tendon tightens. Moving
    # the whole section outwards also digs a second notch into the inner fold.
    posterior = np.clip((0.019 - p @ bend) / 0.029, 0, 1)
    prominence = np.exp(-(((p @ along - 0.002) / 0.026) ** 2) - ((p @ across + 0.005 * side) / 0.022) ** 2)
    p -= (0.015 * posterior * prominence)[:, None] * bend
    # Preserve the breadth of the two epicondyles at the end of the humerus.
    # Scaling the entire ring would also deepen the fold on the flexor side.
    condyles = np.exp(-(((p @ along + 0.006) / 0.035) ** 2) - ((p @ bend - 0.006) / 0.028) ** 2)
    p += (0.136 * condyles * (p @ across))[:, None] * across

    # When the board is held high, the biceps press against the flexors.
    # Space the rings along the fold before restoring the inner volume,
    # otherwise the crease is replaced by two sharp edges.
    x, y, z = p @ along + 0.003, side * (p @ across), p @ bend
    lift = np.exp(-((x / 0.019) ** 2) - ((z - 0.036) / 0.033) ** 2)
    release = np.clip((z - 0.005) / 0.033, 0, 1)
    spread = np.exp(-((x / 0.029) ** 2) - ((z - 0.061) / 0.053) ** 2)
    target = (0.20 + 0.095 * (y / 0.040) ** 2) * (t - 32 / 56)
    spacing = 0.60 * (target - x) * spread * release**2 * (3 - 2 * release)
    # Broaden the bottom of the crease on its tangent only. Inflating
    # the flexor pad further rounds the arm even when it is extended.
    p += (spacing + 0.16 * x * lift)[:, None] * along
    p += lift[:, None] * (0.024 * bend + (0.004 * side * roll)[:, None] * across)


def fit_forearms(body, points, binding, fingers, average):
    """Restore the flexor volume lost to smoothing the scan at the elbow and wrist."""
    # The original pose is a firm grip. Enlarging the ring at the wrist alone
    # flares the exposed skin at the shirt hem and disturbs the fingertip fit.
    station = [0.31, 0.38, 0.45, 0.53, 0.57, 0.635, 0.71, 0.79, 0.855, 0.91, 0.94, 0.973]
    profile = (
        [0, 0.09, 0.17, 0.18, 0.145, 0.135, 0.124, 0.142, 0.163, 0.16, 0.135, 0]
        if body.crew
        else [0, 0, 0, 0, 0, 0, 0, 0, 0.052, 0.105, 0.075, 0]
    )
    medial = np.zeros(len(points))
    wrist_band = np.zeros(len(points))
    for side in (-1, 1):
        region = (binding[:, 0] == side) & (fingers[:, 0] == 0)
        t = binding[region, 1]
        shoulder, elbow, wrist = body.arms[side][[8, 32, 56], :3]
        upper = unit(elbow - shoulder)
        lower = unit(wrist - elbow)
        bend = unit(lower - upper)
        p = points[region] - elbow
        local = np.clip((t - 0.51) / 0.12, 0, 1)
        mix = local * local * (3 - 2 * local)
        before = (p @ upper)[:, None] * upper
        after = (p @ lower)[:, None] * lower
        radius = p - before - (after - before) * mix[:, None]
        gain = np.interp(t, station, profile)
        if body.crew:
            # Retain the inside crease. The brachioradialis swells on the
            # outer side of the proximal forearm when supporting the book.
            outside = unit(np.cross(lower, upper))
            lateral = np.clip((unit(radius) @ outside) * side, -1, 1)
            gain += 0.072 * np.exp(-(((t - 0.69) / 0.115) ** 2)) * np.maximum(0, lateral)
            gain += 0.040 * np.exp(-(((t - 0.704) / 0.104) ** 2))
            inside = np.clip((p @ bend - 0.005) / 0.028, 0, 1)
            gain *= 1 - 0.88 * inside * np.exp(-(((t - 0.57) / 0.086) ** 2))
        p += radius * gain[:, None]
        if body.crew:
            # A scan posed in a tight grip already folds back through itself
            # inside the elbow. Spread just that fold before baking normals.
            along = unit(upper + lower)
            distance = p @ along
            middle = t - 32 / 56
            edge = np.clip((p @ outside) ** 2 / 0.04**2, 0, 1)
            target = (0.20 + 0.24 * edge) * middle - 0.003
            influence = np.clip((p @ bend + 0.010) / 0.025, 0, 1)
            influence *= np.clip((0.14 - abs(middle)) / 0.115, 0, 1)
            influence *= np.clip((0.055 - abs(distance)) / 0.041, 0, 1)
            p += ((target - distance) * influence)[:, None] * along
            medial[region] = np.clip((-side * (p @ outside) - 0.010) / 0.025, 0, 1)
            forearm = binding[:, 0] == side
            offset = points[forearm] - wrist
            reach = np.linalg.norm(offset, axis=1)
            wrist_band[forearm] = np.clip((0.065 - reach) / 0.030, 0, 1)
        points[region] = elbow + p

    if not body.crew:
        return
    # The inside of the elbow compresses against the biceps. Smoothing every
    # surface equally would also erase the olecranon and narrow the forearm.
    t = binding[:, 1]
    elbow = (abs(binding[:, 0]) == 1) & (abs(t - 0.58) < 0.22)
    area = elbow * np.exp(-(((t - 0.58) / 0.094) ** 2))
    ease = 0.66 * area * (0.20 + 0.80 * medial)
    for _ in range(8):
        points += (average @ points - points) * (0.6 * area + 0.4 * wrist_band)[:, None]
        t += (average @ t - t) * 0.67 * area
    fingers[elbow, 1] = t[elbow]
    for _ in range(16):
        points += (average @ points - points) * ease[:, None]

    for side in (-1, 1):
        region = (binding[:, 0] == side) & (binding[:, 1] > 0.31)
        shoulder, elbow, wrist = body.arms[side][[8, 32, 56], :3]
        upper = unit(elbow - shoulder)
        lower = unit(wrist - elbow)
        p = points[region] - elbow
        restore_elbow(p, binding[region, 1], upper, lower, side)
        # The scan and the detailed palm meet just behind the wrist.
        d = p + elbow - wrist
        axial = d @ lower
        width = np.exp(-(((axial + 0.019) / 0.022) ** 2)) * np.clip(
            (0.06 - np.linalg.norm(d, axis=1)) / 0.02, 0, 1
        )
        p += (0.222 * width)[:, None] * (d - axial[:, None] * lower)
        # After rolling the forearm its centre moves 6-7 mm towards the
        # thumb at the seam. Shift just the base back towards the ulna,
        # fading out before the metacarpals so the pinch still fits the pad.
        cross = unit(np.cross([0, 1, 0], lower))
        up = np.cross(lower, cross)
        align = np.exp(-(((axial + 0.023) / 0.019) ** 2))
        align *= np.clip((0.066 - np.linalg.norm(d, axis=1)) / 0.025, 0, 1)
        p += align[:, None] * (0.0025 * side * cross - 0.003 * up)
        # The palm fans out towards the little finger. Its heel meets the
        # forearm before the thumb, about one wrist radius behind the joint.
        ulna = unit(0.5 * side * cross - 0.86 * up)
        underside = np.clip(((p + elbow - wrist) @ ulna - 0.004) / 0.012, 0, 1)
        support = np.exp(-(((axial + 0.027) / 0.012) ** 2))
        p += (0.0075 * support * underside)[:, None] * ulna
        points[region] = elbow + p
        # Preserve the fleshy hypothenar transition below the little finger.
        ids, _, _, _, pivots, *_ = body.hands[side]
        x, y, _ = hand_template(side)[1].T
        mound = np.exp(-(((x - 0.053) / 0.024) ** 2) - ((y + 0.040) / 0.014) ** 2)
        toward_little = unit(pivots[12] - pivots[3])
        points[ids] += (0.00245 * mound)[:, None] * toward_little

    # Redistribute the medial triangles after the rings have moved. In
    # that narrow patch a few nearly collinear edges would crease on lift.
    for _ in range(12):
        points += (average @ points - points) * ease[:, None]

    # Stopping at the elbow crease leaves a ridge on the raised biceps.
    # A reverse pass keeps the wrist and upper arm from losing volume.
    biceps = (abs(binding[:, 0]) == 1) * np.exp(-(((t - 0.457) / 0.064) ** 2))
    band = np.maximum.reduce([area, wrist_band, biceps])
    for _ in range(14):
        points += (average @ points - points) * (0.67 * band)[:, None]
        points -= (average @ points - points) * (0.44 * band)[:, None]


def add_exposed_skin(body, points, faces, masks, joints, shading, extension=None):
    nail_map = np.zeros((len(points), 2))
    for side, hand in body.hands.items():
        nail_map[hand[0]] = nail_beds(side)[0]
    # Only subdivide the nail bed. Changing the pad opposite the nail
    # would also change the grip and the height of the hand on the desk.
    distal = (masks[:, 0] > 0.005) & (joints[:, 0] != 0) & (joints[:, 0] % 3 == 0)
    t = joints[:, 1]
    exposed = (joints[:, 0] == 0) & (((0.37 < t) & (t < 0.68)) | ((0.891 < t) & (t < 0.985)))
    active = distal | (body.crew & exposed)
    surface, edges = split_patch(faces, active)
    vertices = np.vstack([points, cubic_midpoints(points, edges, shading)])
    detail = np.vstack([masks, masks[edges].mean(1)])
    bones = np.vstack([joints, joints[edges].mean(1)])
    uv = np.vstack([nail_map, nail_map[edges].mean(1)])
    tip = detail[:, 0] > 0
    x, y = uv[tip].T
    # The plate rises slightly from the bed. The folds partly cover the
    # sides and base, but the free edge has no crease underneath.
    inset = np.cbrt(abs(x) ** 3 + abs(y + 0.08 * x * x) ** 3) - 1
    # The plate is more curved across the finger than along it. Uniform
    # lift makes the bed read as a flat sticker under a moving key light.
    crown = np.clip(1 - 0.92 * x * x - 0.38 * y * y, 0, 1)
    lift = (0.00017 + 0.00029 * crown) * np.clip(0.5 - 3.6 * inset, 0, 1)
    groove = np.exp(-(((inset - 0.088) / 0.103) ** 2)) * np.clip(2.6 - 3 * y, 0, 1)
    offset = (lift - 0.000085 * groove) * np.clip(4 * detail[tip, 0], 0, 1)
    normal = np.vstack([shading, unit(shading[edges].sum(1))])
    vertices[tip] += offset[:, None] * normal[tip]
    n = normals(vertices, surface)
    unchanged = np.flatnonzero(~active)
    n[unchanged] = shading[unchanged]
    body.mesh.add(vertices, surface, "Skin", detail, bones, normal=n)
    body.mesh.parts["Skin"][-1][0]["_NAIL"] = uv
    if extension is not None:
        # The added crease vertices must open with the same edge loops.
        straight = np.vstack([extension, extension[edges].mean(1)])
        arm = (bones[:, 0] == 0) & (bones[:, 1] > 0.32) & (bones[:, 1] < 0.86)
        straight[~arm] = 0
        body.mesh.parts["Skin"][-1][0]["_STRAIGHT"] = np.rint(straight * 65536) / 65536
