"""Contact of GNM lip margins and the local coordinates of individual crowns."""

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def _ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def _loops(faces, groups):
    """Number the five GNM loops from the red border to the buccal mucosa."""
    upper, lower = groups["upper_lip"] > 0, groups["lower_lip"] > 0
    src, dst = faces.ravel(), np.roll(faces, -1, axis=1).ravel()
    graph = coo_matrix((np.ones_like(src), (src, dst)), shape=(len(upper),) * 2).tocsr()
    ring = np.zeros(len(upper), dtype=int)
    edge = groups["mouth_sock"] > 0
    for band in range(5, 0, -1):
        adjacent = graph @ edge > 0
        edge = adjacent & (upper | lower) & (ring == 0)
        ring[edge] = band
    missing = (upper | lower) & (ring == 0)
    if missing.any():
        raise ValueError("OpenXR lip topology changed")
    # Use the ordering on the surface. A nearest point test would jump from
    # the upper to the lower lip in the fitted, closed-mouth identity.
    return np.where(upper, ring, -ring), graph


def _seal(vertices, loops, groups, role):
    """Roll the two lips into contact. Positions here are local millimetres."""
    x, y, z = vertices.T
    lip = loops != 0
    mid = 0.5 * (x[lip].min() + x[lip].max())
    half = 0.5 * np.ptp(x[lip])
    if role == "AnchorF":
        # The video commissures lie at -24.0 and +24.4 mm from the eye line.
        # The GNM markers lie inside the lip border, not on the cheek fold.
        margin = np.abs(loops) == 4
        mid = 0.5 * (x[margin].max() + x[margin].min())
        half = np.ptp(x[margin]) * 0.5
        edge = _ease((64 - np.abs(x - mid)) / 34) * _ease((21 - np.abs(y - 33)) / 12)
        edge *= _ease((z - 68) / 21) * groups["skin"]
        x += ((x - mid) * (24.2 / half - 1) + 0.2 - mid) * edge
        mid, half = 0.2, 24.2
        # Lateral tissue hides the ends of the seal in frontal projection.
        # The right corner is slightly higher in the registered frames.
        station = (x - mid) / half
        corner = _ease((np.abs(station) - 0.38) / 0.61) * edge
        y += corner * (-0.57 + 0.76 * np.sign(station))
        x += 0.54 * station * edge + 0.66 * corner
        half += 0.54

    width = np.clip(np.abs(x - mid) / half, 0, 1)
    inner = np.abs(loops) == 4
    ids = np.where(inner)[0]
    # Follow asymmetry and the shallow Cupid's bow. A flat contact plane
    # closes at the centre but leaves sharply cut slits at both corners.
    heights, depths = [], []
    for sign in [-1, 1]:
        indices = ids[loops[ids] * sign > 0]
        indices = indices[np.argsort(x[indices])]
        heights.append(np.interp(x, x[indices], y[indices]))
        depths.append(np.interp(x, x[indices], z[indices]))
    contact = 0.5 * (heights[0] + heights[1])
    depth = 0.5 * (depths[0] + depths[1])
    centre = np.exp(-(((x - mid) / 4.4) ** 2))
    contact -= 0.38 * centre
    profile = (1 - width**2) ** 0.67
    amount = _ease((1.04 - width) / 0.29)
    for sign in (1, -1):
        # Contact is at the fourth loop. The fifth turns back into the mouth.
        # Keeping a small overlap here prevents cracks after mesh quantisation.
        for row, offset, forward in [(2, 3.74, 2.47), (3, 1.24, 1.31), (4, -0.155, 0), (5, 0.61, -1.24)]:
            pick = loops == sign * row
            rate = amount[pick] * {2: 0.38, 3: 0.86, 4: 1.0, 5: 0.93}[row]
            target = contact[pick] + sign * offset * profile[pick]
            y[pick] += rate * (target - y[pick])
            projection = depth[pick] + (forward + 0.15 * sign) * profile[pick]
            z[pick] += (0.35 if row == 2 else 0.76) * rate * (projection - z[pick])
    # Give the lower vermilion a convex profile and roll the upper lip
    # over the lateral contact. A flat last loop leaves razor-thin corners.
    upper = loops > 0
    bottom = loops < 0
    fullness = _ease((1.0 - width) / 0.28)
    lo = bottom * _ease((4.1 - np.abs(loops)) / 2.5)
    hi = upper * _ease((3.8 - np.abs(loops)) / 2.5)
    z += fullness * (0.72 * lo + 0.44 * hi)
    if role == "AnchorF":
        y -= 0.64 * hi * np.exp(-((x / 13) ** 2))
        y += 0.38 * lo * np.exp(-((x / 11) ** 2))
    else:
        y += 0.84 * hi * fullness
    return mid, half


def _articulate(vertices, loops, shapes, groups, mid, half, role):
    """Couple upper and lower tissue at the corners, retaining a mobile jaw."""
    x = vertices[:, 0]
    u = np.abs(x - mid) / half
    selected = np.where(loops != 0)[0]
    # Smooth tissue outside the vermilion must travel with the lip. Pulling
    # just the rim leaves a vertical pinch on both sides of a rounded vowel.
    centre = np.median(vertices[np.abs(loops) == 4, 1])
    height = vertices[:, 1] - centre
    tissue = (groups["skin_exterior"] > 0) | (loops != 0) | (groups["mouth_sock"] > 0)
    falloff = _ease((vertices[:, 2] - 68) / 19) * tissue
    patch = _ease((1.86 - u) / 0.87) * _ease((22 - np.abs(height)) / 16) * falloff
    shapes["Round"][:, 0] -= 0.000235 * (x - mid) * patch
    # The corner relaxes towards the vertical midpoint on rounded vowels.
    # Otherwise a neutral, asymmetric pose becomes a grin as the lips narrow.
    relax = {"AnchorF": 3.43, "AnchorM": 2.94, "AD": 1.64}[role]
    lateral = _ease((u - 0.22) / 0.74)
    shapes["Round"][:, 1] -= (1.49 + relax * lateral) * 0.001 * patch
    shapes["Round"][:, 2] += 0.00094 * patch * _ease((height + 1.0) / 4.0)
    lower = np.where(loops != 0, loops < 0, _ease((1.2 - height) / 3.5))
    fullness = np.exp(-((u / 0.61) ** 4)) * _ease((22 + height) / 16) * falloff
    shapes["Speech"][:, 1] -= 0.0033 * fullness * lower

    # Lip opening alone stretches the chin pad. Carry the soft tissue below
    # the lip crease with the mandible, fading out towards its hinge. Keep
    # the five lip loops, the teeth and the upper face on their fitted paths.
    if role in ("AnchorM", "AnchorF"):
        skin = (groups["skin_exterior"] > 0) & (loops == 0)
        depth = _ease((vertices[:, 2] - 3) / 69)
        neck = _ease((height + 87) / 46)
        jaw = skin * depth * neck * _ease((-height - 7) / 21)
        travel = (0.00385 if role == "AnchorF" else 0.00328) * jaw
        shapes["Speech"][:, 1] -= travel
        shapes["Speech"][:, 2] -= 0.24 * travel

        # Draw the cheek down on an open vowel. The oral commissure
        # stretches it sideways on a wide vowel and releases it on rounding.
        side = np.abs(x - mid)
        malar = _ease((side - half) / 16) * _ease((63 - side) / 23)
        pad = malar * depth * skin * np.exp(-(((height - 7) / 22) ** 2))
        pull = pad * np.sign(x - mid)
        shapes["Speech"][:, 0] -= 0.0017 * pull
        shapes["Speech"][:, 1] -= 0.00215 * pad
        shapes["Wide"][:, 0] += 0.00143 * pull
        shapes["Wide"][:, 1] += 0.00156 * pad
        shapes["Round"][:, 2] += 0.00153 * pad
    tongue = groups["tongue"] > 0
    shapes["Speech"][tongue, 1] += 0.0021 * _ease((vertices[tongue, 2] - 67) / 18)
    shapes["Funnel"] = np.zeros_like(shapes["Speech"])
    # Teeth and gums have no lip weights. Pair the corresponding loops by
    # physical station rather than index: the two arc lengths differ.
    for key in ("Speech", "Smile", "Round", "Wide", "Reveal", "Concern", "Focus"):
        delta = shapes[key]
        opposite = np.zeros_like(delta)
        for index in (1, 2, 3, 4, 5):
            for signed in (index, -index):
                ids = selected[loops[selected] == signed]
                other = selected[loops[selected] == -signed]
                other = other[np.argsort(x[other])]
                for axis in range(3):
                    opposite[ids, axis] = np.interp(x[ids], x[other], delta[other, axis])
        opening = delta[selected] - opposite[selected]
        reach = u[selected]
        side = _ease((reach - 0.41) / 0.56)
        blend = side[:, None] * np.array([0.78, 0.965, 0.86])
        if key == "Round":
            blend[:, 1] = 0.84 + 0.16 * _ease((reach - 0.11) / 0.62)
        elif key == "Speech":
            blend[:, 1] = 0.25 + 0.745 * side
            # Combine jaw opening with lip rounding in a separate corrective
            # shape. Using Round alone would cross the lips on a closed 'u'.
            spread = 0.495 if role == "AnchorF" else 0.44
            close = 1 - np.exp(-((reach / spread) ** 2.75))
            inner = _ease((np.abs(loops[selected]) + 0.45) / 3.45)
            change = -0.5 * opening[:, 1] * (1 - blend[:, 1]) * close * 1.21
            # While saying 'o' the opening stays centred: the upper lip
            # tilts down at the sides, and the lower centre relaxes.
            arc = np.exp(-((reach / 0.38) ** 2))
            raise_lip = np.where(loops[selected] > 0, 0.00127, 0.00047)
            change += raise_lip * arc - 0.00076 * _ease((reach - 0.09) / 0.58)
            shapes["Funnel"][selected, 1] = change * (0.44 + 0.56 * inner)
        elif key == "Reveal":
            blend[:, 1] = 0.25 + 0.73 * side
        elif key == "Smile":
            blend[:, 1] = 0.72 + 0.26 * side
        delta[selected] -= 0.5 * opening * blend


def _support_corners(points, loops, graph, groups, shapes):
    """Carry the adjacent cheek with the lip commissure on the fitted portrait."""
    lip = loops != 0
    exterior = (groups["skin_exterior"] > 0) & ~lip
    # The first skin strip nearly coincides with the lip after fitting. Leave
    # both contact loops fixed and give the next two strips room to stretch.
    spacing = np.where(graph @ lip > 0, 0.5, 1.0) * exterior
    moving = exterior | lip | (groups["mouth_sock"] > 0)
    rim = np.abs(loops) == 1
    for side in (-1, 1):
        corner = points[np.argmax(np.where(rim, side * points[:, 0], -np.inf))]
        dx, dy, dz = (points - corner).T
        local = _ease((11 - np.abs(dx)) / 7) * _ease((12 - np.abs(dy)) / 7)
        local *= _ease((points[:, 2] - 80) / 9)
        points[:, 0] += side * 0.64 * local * spacing
        # Independent offsets can pull this thin strip inside out at full
        # smile. Transport it with the rim, fading to the fitted cheek.
        radius = np.sqrt(dx**2 + dy**2 + (0.82 * dz) ** 2)
        influence = (_ease((16.5 - radius) / 15.5) * moving)[:, None]
        weights = rim * np.exp(-(radius**2) / 7)
        # Preserve the vertical opening on rounded vowels and the inner
        # contact profile. The correction only needs to span the outer rim.
        outer = 1 - 0.67 * _ease((np.abs(loops) - 1) / 3)
        influence *= outer[:, None]
        for name, delta in shapes.items():
            shared = np.average(delta, weights=weights, axis=0)
            strength = 0.47 if name == "Funnel" else 1.0
            delta += strength * influence * (shared - delta)
        # The corners turn in toward the incisors on rounded vowels.
        turn = np.exp(-((radius / 11) ** 2)) * moving
        shapes["Round"][:, 0] -= side * 0.0033 * turn
        shapes["Round"][:, 1] += 0.00046 * turn
        # Carry the depth change into the cheek. A sharp falloff leaves a
        # vertical dimple when the jaw opens independently of the smile.
        fade = _ease((25 - radius) / 17) * exterior
        selected = np.flatnonzero(fade > 0)
        neighbors = graph[selected]
        count = np.asarray(neighbors.sum(axis=1)).reshape(-1)
        for name in ("Speech", "Smile", "Round", "Wide", "Cheek"):
            depth = shapes[name][:, 2]
            for _ in range(7):
                mean = (neighbors @ depth) / np.maximum(1, count)
                depth[selected] += 0.55 * fade[selected] * (mean - depth[selected])


def _enamel(vertices, graph, groups, shapes, mask, uv, role):
    """Store signed crown height and transverse position on each tooth."""
    x, y, z = vertices.T
    upper = groups["upper_teeth_and_gums"] > 0
    lower = groups["lower_teeth_and_gums"] > 0
    teeth = groups["teeth"] > 0
    arch = upper | lower
    # The fitted jaw blend was derived before the bind-pose affine warp.
    # The maxilla is rigid and must not follow a vowel's jaw translation.
    for delta in shapes.values():
        delta[upper] = 0
    if role == "AnchorF":
        # The facial landmark warp squeezes both central incisors while
        # stretching the laterals. Restore the taper behind the lips.
        distance = x[arch] - 1.22
        x[arch] = 1.22 + distance * (1 + 0.415 * np.exp(-((distance / 9.9) ** 2)))
    if role == "AnchorM":
        y[lower] += 0.63
    for side, sign in [(upper, 1), (lower, -1)]:
        ids = np.where(side & teeth)[0]
        count, component = connected_components(graph[ids][:, ids], directed=False)
        if count != 16:
            raise ValueError("Expected sixteen GNM teeth on each arch")
        pieces = [ids[component == i] for i in range(count)]
        pieces.sort(key=lambda piece: x[piece].mean())
        centers = np.array([vertices[piece].mean(axis=0) for piece in pieces])
        directions = np.gradient(centers[:, [0, 2]], axis=0)
        directions /= np.linalg.norm(directions, axis=1)[:, None]
        for i, piece in enumerate(pieces):
            span = vertices[piece][:, [0, 2]] @ directions[i]
            width = (span - span.min()) / np.ptp(span)
            height = sign * y[piece]
            fraction = (height - height.min()) / np.ptp(height)
            incisors = i in (6, 7, 8, 9)
            if incisors:
                # The ends of a cutting edge are blunter than the cusp of a
                # canine. Preserve the rear slope and the slant of the bite.
                bridge = _ease((0.29 - fraction) / 0.155)
                border = _ease((np.abs(width - 0.5) - 0.19) / 0.20)
                flatten = 0.64 if i in (7, 8) else 0.54
                shift = (height - height.min()) * bridge * flatten * (0.29 + 0.71 * border)
                y[piece] -= sign * shift
                fraction -= shift / np.ptp(height)
                if sign == 1 and i in (7, 8):
                    towards = 1 if i == 7 else -1
                    medial = width if i == 7 else 1 - width
                    x[piece] += (
                        towards
                        * (0.24 if role == "AnchorF" else 0.078)
                        * _ease((medial - 0.68) / 0.24)
                        * bridge
                    )
            mask[piece, 0] = width * 2 - 1
            mask[piece, 1] = sign * (0.01 + fraction)
            uv[piece, 0] = (i + 0.5) / count
            uv[piece, 1] = np.clip((z[piece] - z[ids].max() + 17) / 17, 0, 1)
            # Join adjacent crowns below their corners without erasing
            # the small embrasure between the cutting edges.
            widen = (span - span.mean()) * 0.036
            x[piece] += widen * directions[i, 0]
            z[piece] += widen * directions[i, 1]
            y[piece] += sign * 0.08 * np.sin(2.415 * i) * (0.65 - width) * (1 - fraction)


def fit_mouth(role, vertices, faces, groups, shapes, uv, mask):
    """Fit the GNM oral cavity in the same coordinate system as its lip seal."""
    points = vertices * 1000
    loops, graph = _loops(faces, groups)
    mid, half = _seal(points, loops, groups, role)
    _articulate(points, loops, shapes, groups, mid, half, role)
    if role == "AnchorF":
        _support_corners(points, loops, graph, groups, shapes)
    _enamel(points, graph, groups, shapes, mask, uv, role)
    changed = np.any(points != vertices * 1000, axis=1)
    vertices[changed] = points[changed] * 0.001
    lip = loops != 0
    mask[lip, 0] = 1.0 + (np.abs(loops[lip]) - 1) * 0.25
    mask[lip, 1] = np.sign(loops[lip]) * 0.04
    tongue = groups["tongue"] > 0
    mask[tongue, 0] = 1.0
    mask[tongue, 1] = np.clip((points[tongue, 2] - points[tongue, 2].max() + 16) / 16, 0, 1)
    # The atlas is a closed portrait. Pull the inner rim back onto its
    # own lip to avoid projecting the dark separation twice during speech.
    cy, scale, seam = {
        "AnchorF": (477, 3.17, 62.3),
        "AnchorM": (556, 3.76, 71.9),
        "AD": (496, 3.56, 69.0),
    }[role]
    reach = np.minimum(1, np.abs(points[:, 0] - mid) / half)
    for sign in (-1, 1):
        outer = loops == sign
        # Sampling the specular stripe of the closed lower lip would double the highlight.
        span = (1.0 - reach**2) ** 0.74
        rolled = np.maximum(0, np.abs(loops) - 1)
        offset = np.interp(rolled, [0, 1, 2, 3, 4], [0.0, 0.42, 0.77, 0.94, 1.0])
        outside = float(np.median((1152 * (1 - uv[outer, 1]) - cy) / scale))
        contact = seam + (0.46 if role == "AnchorF" else -1.31) * reach**2
        gap = max(1.4, abs(seam - outside) * 1.26)
        edge = contact - sign * (1.15 + gap * (1.0 - offset)) * span
        keep = loops * sign >= 2
        amount = _ease(np.abs(loops[keep]) - 1.5) * 0.86
        uv[keep, 1] += amount * (1.0 - (cy + scale * edge[keep]) / 1152.0 - uv[keep, 1])
