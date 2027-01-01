"""Hair meshes in millimetres around the eye line. UV V runs from root to tip."""

import math
import random
from itertools import chain

import numpy as np
from geometry import Mesh, normals, unit
from geometry import grid as faces_for_grid
from scipy.interpolate import CubicSpline, LinearNDInterpolator
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree


def ease(x):
    t = np.clip(x, 0, 1)
    return t * t * (3 - 2 * t)


class Scalp:
    """Project onto the fitted GNM triangles in head-local metres."""

    def __init__(self, head, eye_offset):
        skin, faces = head.parts["Face"][0]
        vertices = skin["POSITION"]
        x, y, z = vertices.T
        # Restrict follicles to the scalp. A nearest-skin query alone would
        # also grow the short side wisps from the ears and cheeks.
        floor = np.interp(z, [-0.065, -0.036, 0, 0.045, 0.075], [-0.064, -0.032, 0.003, 0.017, 0.039])
        temple = ease((np.abs(x) - 0.033) / 0.028)
        scalp = (y - eye_offset >= floor - 0.008 * temple) & (skin["TEXCOORD_1"][:, 0] > -0.01)
        self.triangles = vertices[faces[scalp[faces].all(axis=1)]]
        self.tree = cKDTree(self.triangles.mean(axis=1))

    def project(self, points):
        # Interpolate inside triangles instead of snapping adjacent strands
        # to one vertex on the sparsely tessellated crown.
        p = np.asarray(points).reshape(-1, 3)
        _, indices = self.tree.query(p, k=12)
        triangles = self.triangles[indices]
        a, b, c = triangles.transpose(2, 0, 1, 3)
        ab, ac, ap = b - a, c - a, p[:, None] - a
        n = np.cross(ab, ac)
        area = np.maximum(np.sum(n * n, axis=2), 1e-24)
        u = np.sum(np.cross(ap, ac) * n, axis=2) / area
        v = np.sum(np.cross(ab, ap) * n, axis=2) / area
        bary = np.maximum(np.stack((1 - u - v, u, v), axis=2), 0)
        bary /= bary.sum(axis=2, keepdims=True)
        samples = np.einsum("ijk,ijkl->ijl", bary, triangles)
        nearest = np.sum((samples - p[:, None]) ** 2, axis=2).argmin(axis=1)
        return samples[np.arange(len(p)), nearest].reshape(points.shape)


def guide_samples(points, tolerance=0.00050):
    """Keep both ends and any bend more than half a millimetre off its chord."""
    span = points[2:] - points[:-2]
    delta = points[1:-1] - points[:-2]
    u = np.sum(span * delta, axis=1) / np.maximum(1e-15, np.sum(span * span, axis=1))
    deviation = np.linalg.norm(delta - span * u[:, None], axis=1)
    # 隣り合う2点を落とすと長い弦になり誤差の上限を守れない。
    candidates = np.flatnonzero((u > 0.23) & (u < 0.77) & (deviation <= tolerance)) + 1
    keep = np.ones(len(points), bool)
    for i in candidates:
        if keep[i - 1]:
            keep[i] = False
    return keep


def trim_fibers(strands):
    ribbons = strands.parts["Fibers"]
    for index, (attributes, _) in enumerate(ribbons):
        keep = guide_samples(attributes["POSITION"][::2])
        selected = np.repeat(keep, 2)
        # 毛束の接線と先端までの距離は元の密なカーブから引き継ぐ。
        reduced = {name: values[selected] for name, values in attributes.items()}
        ribbons[index] = reduced, faces_for_grid(keep.sum(), 2)


def bind_head_contact(head, *layers):
    """Store the local skin plane beneath each hair sample, including the pinna."""
    data, faces = head.parts["Face"][0]
    used = np.unique(faces)
    skin = data["POSITION"][used]
    normals = data["NORMAL"][used]
    tree = cKDTree(skin)
    for layer in layers:
        for material, parts in layer.parts.items():
            # Ribbon edges are coincident until the GPU separates the fibres.
            stride = 2 if material == "Fibers" else 1
            points = np.concatenate([attributes["POSITION"][::stride] for attributes, _ in parts])
            distances, indices = tree.query(points, 6)
            weights = 1 / (distances**2 + 0.002**2)
            weights /= weights.sum(axis=1, keepdims=True)
            base = np.einsum("ij,ijk->ik", weights, skin[indices])
            axis = unit(np.einsum("ij,ijk->ik", weights, normals[indices]))
            # Preserve roots under the hairline. Motion tangent to skin
            # stays free, and only the inward displacement is restricted.
            gap = np.maximum(0, np.sum((points - base) * axis, axis=1) - 0.0012)
            # 頭皮へのめり込みを許さない向きに丸める。法線は僅かに長く、
            # 余白は最大約 4 µm だけ短くし、接触の閾値を保つ。
            direction = np.sign(axis) * (np.ceil(np.abs(axis) * 1024) / 1024)
            margin = np.floor(gap * 262144) / 262144
            contact = np.column_stack([direction, margin]) + 0.0
            # The solver limits excursions to 21 mm. Constant records for
            # distant samples avoid encoding unrelated face normals.
            contact[gap > 0.025] = [0, 0, 0, 0.03]
            contact = np.repeat(contact, stride, axis=0)
            start = 0
            for attributes, _ in parts:
                end = start + len(attributes["POSITION"])
                attributes["_CONTACT"] = contact[start:end]
                start = end


def settle(points, bob):
    """Trim excess lift over the forehead without shortening free ends (mm)."""
    x, y, z = points.T
    front = ease((z - 12) / 64)
    brow = front * ease((y + 4) / 49)
    lift = ease((y - 32) / 82)
    depth = z - (8 if bob else 7) * brow
    width = x * (1 - 0.05 * ease((y - 4) / 47))
    height = y - lift * (5 if bob else 7)
    if bob:
        # Above the jaw the bob frames the cheek. The same guides must
        # clear the chin below it, including the shorter inner layers.
        ends = ease((-y - 32) / 64) * ease((z + 26) / 83)
        depth -= 11 * ends
        width *= 1 - 0.052 * ends
        # Preserve volume to the sides. The front and back frames both
        # span 86–88 px around the jaw, narrowing at the last few mm.
        fullness = ease((15 - y) / 62) * ease((np.abs(x) - 38) / 49)
        curl = ease((-y - 62) / 64)
        width *= 1 + 0.066 * fullness - 0.124 * curl
        # Below the ear the cut rolls forward around the collar. A purely
        # radial tuck leaves a vertical gap behind the jaw in both profiles.
        depth += 11 * curl * ease((z + 12) / 51)
        nape = ease((-z - 15) / 87)
        depth -= (7 - 5 * curl - 9 * ease((-y - 24) / 90)) * nape
        # The side view needs a turn towards the neck in the final few
        # centimetres. Scaling the cap would also narrow the rear view.
        turn = ease((-y - 88) / 33)
        depth += nape * (4.4 * ease((-y - 18) / 62) + 4.5 * turn**2)
        width *= 1 - 0.055 * turn**3 * ease((abs(x) - 49) / 25)
        depth += 5.2 * turn * ease((z + 25) / 60)
        part = ease((y - 35) / 38) * (1 - ease((abs(x) - 18) / 44)) * ease((z + 34) / 47)
        width -= (3.1 + 0.8 * np.sin(z * 0.16)) * part
        temple = ease((x - 37) / 30) * front * np.exp(-(((y + 9) / 48) ** 2))
        width -= 3.1 * temple
        bangs = ease((-x + 15) / 40) * front * np.exp(-(((y - 24) / 29) ** 2))
        width += 0.6 * bangs
        height -= 1.2 * bangs + 5 * front * np.exp(-(((y - 54) / 19) ** 2))
        depth -= (3 + 4 * ease((-x - 24) / 30)) * bangs
    return np.column_stack([width, height, depth])


def hairline(guides, scalp, offset, bob, rng):
    """Fine, irregular roots swept up from the forehead into the longer locks."""
    count = 298 if bob else 188
    x = rng.uniform(-60, 60, count)
    side = np.sign(x - (13 if bob else -11) + rng.normal(0, 4, count))
    y = (61 if bob else 69) - 0.008 * x**2 + 1.1 * np.sin(0.2 * x) + rng.normal(0, 1.7, count)
    z = 104 * np.sqrt(np.maximum(0, 1 - (x / 78) ** 2 - ((y - 13) / 94) ** 2))
    samples = np.column_stack([x, y, z]) * 0.001 + offset
    roots = (scalp.project(samples) - offset) * 1000
    t = np.linspace(0, 1, 13)[:, None]
    for root, sign in zip(roots, side, strict=True):
        radial = unit(root - [0, 13, 6])
        length = rng.uniform(5, 19)
        sweep = sign * rng.uniform(8, 22)
        rise = length * 0.36 if bob else length
        middle = root + [0.42 * sweep, rise * 0.66, -2] + radial * rng.uniform(3, 7)
        end = root + [sweep, rise, -9] + radial * rng.uniform(2, 7)
        curve = (1 - t) ** 2 * root + 2 * (1 - t) * t * middle + t**2 * end
        guides.append((curve, rng.uniform(0.20, 0.58 if bob else 0.44), rng.random()))

    if not bob:
        return
    # The long fringe in the front and profile frames grows from the side
    # part. It passes over one brow while leaving the opposite temple open.
    t = np.linspace(0, 1, 24)
    for right, count in [(False, 514), (True, 362)]:
        for i in range(count):
            f = (i + rng.random()) / count
            edge = 1 - ease(f / 0.44)
            reach = rng.uniform(0.78, 1.04)
            u = t * (reach - edge * (0.13 + 0.11 * math.sin(67 * f)))
            curve = fringe_lock(u, right, f)
            phase = rng.uniform(-math.pi, math.pi)
            # Adjacent hairs follow a lock, but its inner edge breaks up
            # where the shortest hairs curl away just above the brow.
            bow = 1.6 * np.sin(39 * f + 2 * u) + 0.75 * np.cos(71 * f - 4 * u)
            curve[:, 0] += rng.normal(0, 2.2) + 2.6 * np.sin(4 * u + phase) + bow
            curve[:, 1] += rng.normal(0, 2.9) + rng.normal(0, 6) * u**3
            curve[:, 2] += rng.normal(0, 1.3) + 1.3 * np.sin(5 * u + phase) + 0.64 * bow
            guides.append((curve, rng.uniform(0.28, 1.87), rng.random()))

    # The longer guides start under the cap. Stagger the shorter hairs
    # emerging beside the part so they blend into the same descending arc.
    for sign in (-1, 1):
        for _ in range(118):
            layer = rng.random()
            u = t * rng.uniform(0.68, 1)
            x = 10 - 6 * layer + rng.normal(0, 3.9) + sign * (23 + 9 * layer) * u
            y = 63 + layer * 31 + rng.normal(0, 1.7) + 2 * np.sin(math.pi * u) - 11 * u**2
            z = 6 + 101 * np.sqrt(np.maximum(0, 1 - (x / 94) ** 2 - ((y - 13) / 106) ** 2))
            z += rng.uniform(-1.5, 2.5) - 5 * u**3
            guides.append((np.column_stack([x, y, z]), rng.uniform(0.44, 1.1), rng.random()))


def shape_bob(points):
    """Shape the part, temple and back in the same eye-centred frame (mm)."""
    x, y, z = points.T
    front = ease((z - 15) / 49)
    part = front * ease((y - 9) / 52) * (1 - ease((abs(x - 6) - 11) / 45))
    lift = part * (1 - ease((y - 66) / 32))
    # A uniform translation would widen the temple. Return the shorter
    # fringe towards the outer brow before it sweeps behind the ear.
    temple = front * ease((x - 17) / 24) * (1 - ease((x - 45) / 26)) * np.exp(-(((y - 31) / 23) ** 2))
    # At eye level the shorter fringe sweeps outwards above the outer
    # corner. The longer side locks still reach the cheek in profile.
    brow = ease((-x - 14) / 26) * ease((z - 55) / 31) * np.exp(-(((y - 1) / 27) ** 2))
    # In both profile views the top of the back overhangs the reference
    # by 2–3 px, but the ends fall short by 3–5 px in the 134 px crop.
    # A single depth scale moves the top and the ends the same way.
    back = ease((-z - 42) / 53)
    occiput = np.exp(-(((y - 27) / 43) ** 2))
    nape = np.exp(-(((y + 104) / 43) ** 2))
    rear = back * (5.3 * occiput - 9.8 * nape)
    # The long side stands higher at the temple, whereas the shorter
    # side has more volume below the ear in the front and rear views.
    high = np.exp(-(((y - 42) / 35) ** 2))
    lower = ease((64 - y) / 90)
    balance = ease((-x - 47) / 35) * (4.4 * high - 2.7 * nape - 1.3 * lower)
    balance += ease((x - 46) / 37) * (1.6 * high + 4.4 * lower)
    arch = ease((-x + 11) / 35) * ease((z - 59) / 33) * np.exp(-(((y - 40) / 27) ** 2))
    # The short side sweeps back from the temple. On the longer side only
    # draw the cheek section back, so the fringe still crosses the brow.
    cheek = ease((x - 30) / 33) * ease((z - 18) / 35)
    turn = cheek * ease((y + 114) / 52) * (1 - ease((y - 14) / 58))
    jaw = ease((-x - 35) / 28) * ease((z - 28) / 32) * np.exp(-(((y + 36) / 34) ** 2))
    # Scaling the whole cap would shrink both the front and the profile.
    # Round only the diagonals, leaving the widest points and collar alone.
    return_corner = ease((-x - 28) / 43) * ease((-z - 29) / 45) * ease((y + 5) / 55)
    round_back = ease((x - 23) / 44) * ease((-z - 24) / 36) * (1 - ease((y - 44) / 44))
    width = x + balance + 8.3 * part - 3.8 * temple - 3.1 * brow + 3.3 * arch
    depth = z + rear - 2.8 * lift + 3.4 * brow + 8.6 * arch
    # The part opens high on the short side. Raising the whole sweep
    # also uncovers the far eye between frames 306 and 324.
    opening = lift * ease((x + 14) / 35)
    ends = ease((-y - 75) / 37) * ease((abs(x) - 53) / 27)
    curl = ease((-y - 45) / 36) * ease((abs(x) - 43) / 29) * ease((z + 15) / 36)
    wing = front * ease((-x - 13) / 32) * np.exp(-(((y + 41) / 19) ** 2))
    chin = ease((-y - 70) / 41) * ease((z - 12) / 33) * ease((-x - 23) / 31)
    width += 4.6 * opening - np.sign(x) * (1.5 * ends + 2.9 * curl)
    depth += -9.5 * wing + 8.1 * curl - 4.5 * chin
    # The lower edge in profile extends forward below the ear. Rotating
    # the whole side would cover the eye and undo the temple registration.
    hem = ease((-y - 61) / 57)
    wrap = hem * ease((z - 7) / 38) * ease((abs(x) - 33) / 31)
    depth += 10.6 * wrap
    under = ease((abs(x) - 49) / 30) * hem**2
    width += np.sign(x) * (under * (4.6 + 3.5 * back) - 3.3 * wrap)
    width -= 2.6 * jaw
    y = y - hem * (6.5 - 4.9 * back - 2.1 * wrap)
    return np.column_stack(
        [
            width + 2.3 * jaw + 2.8 * return_corner + 2.8 * round_back,
            y + 13.4 * lift - 2.1 * brow + 3.7 * ends + 1.8 * chin,
            depth - 14 * turn - 14 * jaw + 2.8 * return_corner - 2.9 * round_back,
        ]
    )


def baby_hairs(guides, undercoat, offset, rng):
    """Short, lightly curved hairs trace the exposed edge of the part (mm)."""
    # Start inside the actual rolled edge. A separate forehead parabola
    # can leave a line of skin between the part and the new growth.
    count = 212
    surface = (undercoat.reshape(-1, 193, 3) - offset) * 1000
    col = rng.uniform(-15, 6, count)
    side = np.sign(col + 5 + rng.normal(0, 0.65, count))
    reach = side * rng.uniform(2.2, 7, count)
    roots = sample_surface(surface, col % 192, rng.uniform(29, 33, count))
    ends = sample_surface(surface, (col + reach) % 192, rng.uniform(31, 35.5, count))
    # Stagger the follicles themselves below the rolled edge. Moving
    # only the tips leaves a continuous dark boundary underneath.
    roots[:, 1] -= rng.uniform(3, 12, count)
    t = np.linspace(0, 1, 11)[:, None]
    for root, end in zip(roots, ends, strict=True):
        outward = unit(root - [0, 13, 7])
        lift = rng.uniform(1.8, 4.2) * np.sin(t * 2.3)
        path = root * (1 - t) + end * t + lift * outward
        path[:, 1] -= rng.uniform(1.0, 6.6) * np.sin(t[:, 0] * 3.1)
        guides.append((path, rng.uniform(0.11, 0.31), rng.random()))
    # A few loose strands arc beyond each side of the dense fringe. Their
    # tips turn towards the temple before reaching the pupil in profile.
    for side in (-1, 1):
        long_side = side < 0
        control = (
            [[18, 73, 74], [-1, 56, 96], [-23, 25, 102], [-48, 7, 96], [-64, -9, 75]]
            if long_side
            else [[17, 73, 73], [32, 51, 86], [46, 27, 84], [62, 5, 72], [69, -19, 56]]
        )
        arc = CubicSpline(np.linspace(0, 1, 5), control, bc_type="natural")
        for i in range(58):
            u = np.linspace(0, rng.uniform(0.38, 0.94), 18)
            if long_side:
                u *= 0.85
            path = arc(u)
            wave = 1.7 * np.sin(6 * u + 0.48 * i)
            path[:, 0] += rng.normal(0, 2.6) + wave + side * rng.uniform(0, 6) * u
            path[:, 1] += rng.normal(0, 2.5) + rng.uniform(-6, 5) * u**2
            path[:, 2] += rng.normal(0, 1.7) + wave
            if long_side:
                # Bend the short hairs away from the pupil, including
                # the few outliers at the inside edge of the lock.
                margin = path[:, 0] - 0.88 * path[:, 1] + 44
                path[:, 0] -= 2.4 * np.logaddexp(0, margin / 2.4) * ease((39 - path[:, 1]) / 23)
            guides.append((path, rng.uniform(0.19, 0.48), rng.random()))


def nape_wisps(undercoat, offset, rng):
    """Carry fine tips past the fold in the lining, around the collar (mm)."""
    surface = (undercoat.reshape(-1, 193, 3) - offset) * 1000
    t = np.linspace(0, 1, 17)
    for i in range(376):
        col = 42 + (i + rng.random()) * 108 / 376
        phase = rng.uniform(-np.pi, np.pi)
        angle = col + 1.5 * np.sin(t * 3 + phase)
        path = sample_surface(surface, angle, 17 + 19 * t)
        direction = unit(path * [1, 0, 1] + [0, 0, 8])
        lift = rng.uniform(1.7, 4.8) * np.sin(np.pi * t) + 0.65 * np.sin(6 * t + phase)
        path += direction * lift[:, None]
        middle = ease((40 - abs(col - 96)) / 24)
        path[:, 1] -= (rng.uniform(1, 9) + 1.8 * np.sin(col * 0.51)) * t**3 * middle
        path -= direction * ((1 - middle) * t**5 * 3.8)[:, None]
        path[:, 2] += ease((-path[:, 2] - 30) / 40) * rng.uniform(2, 8) * t**5
        yield path, rng.uniform(0.35, 1.14), rng.random()


def temple_wisps(guides, rng):
    """Sweep the outer tips from the brow around the temple (mm)."""
    # A single hem across the eyebrow meets the vertical side locks at
    # a hard corner. Stagger the shorter tips along the curve instead.
    arc = CubicSpline(
        [0, 0.25, 0.52, 0.70, 0.84, 1],
        [[12, 68, 84], [-9, 36, 109], [-38, 14, 103], [-58, 4, 92], [-74, -6, 80], [-82, -28, 61]],
        bc_type="natural",
    )
    for i in range(74):
        phase = i * 0.46
        layer = 0.45 * np.sin(phase) + rng.normal(0, 0.25)
        t = np.linspace(0, rng.uniform(0.58, 1.07), 21)
        path = arc(t)
        path[:, 0] += rng.normal(0, 1.8) - 5 * layer
        path[:, 1] += 6 * layer + 2 * np.sin(8 * t + phase) + rng.normal(0, 6) * t**2
        path[:, 2] += 3.3 * layer + rng.normal(0, 1.6)
        guides.append((path, rng.uniform(0.24, 0.75), rng.random()))


def hem_lift(y, z):
    """Rise over the shoulder between the longer jaw and nape locks (mm)."""
    shoulder = np.exp(-(((z + 9) / 27) ** 2))
    corner = ease((-z - 47) / 22)
    return ease((-y - 98) / 26) * (4.7 * shoulder + 3.2 * corner)


def fit_undercoat(surface, scalp, eye_offset, bob):
    """Curl the backing into the scalp while keeping the fringe free."""
    columns = 192 if bob else 144
    dome = np.asarray(surface).reshape(-1, columns + 1, 3).copy()
    end = dome[36].copy()
    edge_height = end[:, 1] - eye_offset
    forehead = ease((edge_height + 0.018) / 0.049) * ease((end[:, 2] - 0.012) / 0.040)
    # The edge turns underneath the swept fringe. Only the return touches
    # skin. Pulling the outer locks into the brow would flatten the part.
    target = end.copy()
    target[:, 1] += (0.004 if bob else 0.008) * forehead
    if bob:
        angle = np.linspace(0, math.tau, columns + 1)
        stagger = 0.0015 * np.sin(22 * angle) + 0.001 * np.sin(40 * angle + 0.7)
        taper = ease((0.055 - abs(end[:, 0] - 0.012)) / 0.030)
        target[:, 1] += (stagger + 0.004 * taper) * forehead
    inset = scalp.project(target)
    row = np.arange(len(dome))[:, None]
    fold = ease((row - 23) / 10) if bob else ease((row - 21) / 9)
    dome += ((fold * forehead)[..., None]) * (inset - end)
    if bob:
        # The angular samples meet at the part. Filter across it as a closed
        # ring so the last column doesn't form a second ridge at the join.
        dome[:, :-1] = gaussian_filter1d(dome[:, :-1], 0.84, axis=1, mode="wrap")
        dome[:, -1] = dome[:, 0]
        # Tuck the opaque lining inside the last layer of hair so the free
        # tips can separate around the collar without exposing an open ring.
        hem = ease((eye_offset - dome[:, :, 1] - 0.080) / 0.037)
        nape = ease((0.035 - dome[:, :, 2]) / 0.088)
        dome[:, :, 1] -= (0.002 + 0.0055 * nape) * hem
        dome[:, :, ::2] *= (1 - 0.024 * hem)[..., None]
        # Keep the skin contact at the return. The rest of the cap should
        # sit behind the diagonal sweep, including along the central part.
        x, y, z = dome.transpose(2, 0, 1)
        # The return must clear the 50 mm neck before simulation. Leaving
        # it buried makes the collar push an entire row out during a turn.
        radius = np.hypot(x, z + 0.008)
        # A level backing shows through the tapered tips as a dark strip.
        # Leave the shorter outer layers free to break up its edge.
        y += 0.001 * hem_lift(1000 * (y - eye_offset), 1000 * z)
        edge = np.arctan2(x, z + 0.008)
        uneven = np.sin(13 * edge + 0.5 * np.sin(4 * edge)) + 0.63 * np.sin(23 * edge + 0.6)
        y += 0.001 * hem * (0.3 + 1.4 * uneven)
        # The head pivot sits forward of the collar. The rear face of the
        # bob needs room for this offset before it curls back underneath.
        collar = ease((-z - 0.011) / 0.049)
        y -= 0.0025 * collar * hem * (1 - ease((abs(x) - 0.018) / 0.030))
        lip = 0.019 - 0.008 * ease((row - 35) / 6)
        clearance = 0.004 * np.logaddexp(0, (0.055 + lip * collar - radius) / 0.004)
        expand = 1 + hem * clearance / np.maximum(radius, 0.001)
        x *= expand
        z[:] = (z + 0.008) * expand - 0.008
        brow = ease((z - 0.033) / 0.043) * ease((y - eye_offset - 0.015) / 0.035)
        z -= 0.005 * brow * (1 - fold * forehead) * (1 - ease((abs(x) - 0.037) / 0.030))
        # Where the part opens, sink the last rows into the hairline to
        # avoid a dark raised rim between the two layers of short growth.
        root = brow * fold * forehead * ease((0.036 - abs(x - 0.017)) / 0.023)
        y -= 0.0015 * root
        z -= 0.0023 * root
    # Close the crown along a curved part. A single depressed pole leaves
    # a circular hole and concentrates every specular highlight at one UV.
    depth = np.cos(np.linspace(0, math.tau, columns + 1))
    seam = dome[0].copy()
    seam[:, 0] += (1 if bob else -1) * (0.007 * depth + 0.002 * depth**2)
    seam[:, 1] -= 0.003 * depth**2
    seam[:, 2] += 0.026 * depth
    blend = np.maximum(0, (11 - row) / 10) ** 2
    dome[1:] += blend[1:, :, None] * (seam - dome[1])
    # The backing sits slightly below the visible combed strands so that
    # they emerge gradually rather than at a hard intersection in mid-lock.
    normal = unit(dome - [0, eye_offset + 0.013, 0.006])
    crown = ease((dome[:, :, 1] - eye_offset - 0.014) / 0.058)
    dome -= ((0.0012 + 0.0014 * ease((row - 1) / 8)) * crown * (1 - fold * forehead))[..., None] * normal
    dome[0] = scalp.project(dome[1])
    return dome.reshape(-1, 3)


def comb_normals(points, triangles, eye_offset):
    # Smooth the highlights over neighbouring ribbons without blurring
    # the change of direction in the ends curling underneath the bob.
    radial = unit(points - [0, eye_offset + 0.014, 0.007])
    geometric = normals(points, np.asarray(triangles))
    upper = ease((points[:, 1:2] - eye_offset + 0.022) / 0.091)
    return unit(geometric + (radial - geometric) * 0.85 * upper)


def attach_guides(guides, scalp, offset):
    """Give even the short wisps around the ears a real path back to skin."""
    starts = np.array([path[0] for path, _, _ in guides]) * 0.001 + offset
    roots = (scalp.project(starts) - offset) * 1000
    for (path, width, seed), root in zip(guides, roots, strict=True):
        delta = root - path[0]
        # A wisp sometimes starts halfway down a longer lock. Extend it
        # inside the haircut instead of pulling its visible tip upwards.
        distant = np.linalg.norm(delta) > 32
        if distant:
            t = np.linspace(0, 1, 5, endpoint=False)[:, None]
            mid = path[0] - 0.35 * np.linalg.norm(delta) * unit(path[1] - path[0])
            stem = (1 - t) ** 2 * root + 2 * (1 - t) * t * mid + t**2 * path[0]
            path = np.concatenate((stem, path))
        else:
            falloff = 1 - ease(np.linspace(0, 1, len(path)) / (0.18 + 0.13 * seed))
            path = path + delta * falloff[:, None]
        yield path, width, seed


def comb_bob(path, seed):
    # Abrupt bends between adjacent angular samples form bright zigzags,
    # especially where the lock wraps behind the temple. Preserve both ends.
    path[1:-1] = gaussian_filter1d(path, 0.83, axis=0)[1:-1]
    x, y, z = path.T
    # A shallow bend shared by nearby locks breaks up the vertical grooves
    # on the back. Keep the follicles fixed and stop before the collar.
    arc = np.arctan2(x, 7 - z)
    bend = 0.041 * np.sin(8 * arc + 0.032 * y) + 0.017 * np.sin(0.058 * y + 6.28 * seed)
    sweep = bend * ease((30 - z) / 57) * ease((76 - y) / 67) * ease((y + 110) / 48)
    sweep *= ease(np.linspace(0, 1, len(path)) / 0.28)
    x[:], z[:] = x * np.cos(sweep) - z * np.sin(sweep), z * np.cos(sweep) + x * np.sin(sweep)
    # Keep the outer tips turning in under the bob. Straight extensions
    # beyond the hem turn into spikes against the collar in silhouette.
    below = np.maximum(-y - 111, 0)
    outside = ease((np.hypot(x, z) - 51) / 37)
    roll = (0.00020 + 0.00015 * seed) * below**2 * outside
    x *= 1 - roll
    z *= 1 - roll
    y += (0.48 + 0.32 * seed) * np.maximum(below - 9, 0)
    nape = ease((35 - z) / 88)
    y -= ease((-y - 83) / 36) * (5 + 5 * nape - 5 * seed)
    y += (0.48 + 0.32 * seed) * hem_lift(y, z)
    shift = ease((-y - 69) / 47)
    # Nearby locks share the same cut, but the loose tips vary in length.
    y += shift * 1.8 * ease((abs(x) - 41) / 36)
    local = np.sin(17 * arc + 0.63 * np.sin(8 * arc)) + 0.42 * np.sin(39 * arc)
    y += shift * (3.1 * local + 6.3 * (seed - 0.5) + 1.3 - 1.6 * nape)
    # Tips on the exposed side turn in a little later than the lining.
    # Vary the bend over the lock, without moving the roots of short hairs.
    release = ease(np.linspace(0, 1, len(path)) / 0.63) * shift
    sweep_out = (1.9 * local + 3.5 * (seed - 0.5)) * release
    x += np.sin(arc) * sweep_out
    z -= np.cos(arc) * sweep_out
    z += 4.6 * release * ease((z - 12) / 41)
    # Only the outer few millimetres turn under. Tightening every layer
    # pushes the innermost tips into the collar during a head turn.
    radius = np.hypot(x, z + 8)
    curl = ease((radius - 62) / 13) * ease((-y - 109) / 15) * (1.8 + 2.5 * seed)
    scale = 1 - curl / np.maximum(radius, 1)
    x *= scale
    z[:] = (z + 8) * scale - 8
    return path


def sample_surface(dome, col, row):
    a, b = col.astype(int), row.astype(int)
    dx = (col - a)[:, None]
    dy = (row - b)[:, None]
    lower = (1 - dx) * dome[b, a] + dx * dome[b, a + 1]
    upper = (1 - dx) * dome[b + 1, a] + dx * dome[b + 1, a + 1]
    return (1 - dy) * lower + dy * upper


def fringe_lock(t, right, f):
    """Interpolate the inner, centre and outer tracks of each swept fringe (mm)."""
    # A separate trajectory for the backing would clip a straight line
    # across the fibres as they descend over the forehead.
    if right:
        inner = [[13, 68, 73], [24, 59, 89], [41, 42, 85], [55, 23, 76], [65, 1, 60], [68, -24, 50]]
        middle = [[13, 86, 55], [30, 80, 80], [54, 57, 77], [67, 31, 72], [77, 1, 55], [80, -40, 42]]
        outer = [[10, 96, 34], [34, 98, 48], [65, 71, 51], [78, 38, 54], [88, -5, 40], [91, -55, 28]]
    else:
        # The brow is shallow at the temple. Turn the tips around it
        # instead of letting the whole lock stand proud of the cheek.
        inner = [[18, 70, 70], [5, 61, 93], [-9, 42, 100], [-29, 17, 103], [-52, 4, 92], [-66, -15, 69]]
        middle = [[13, 86, 56], [-7, 79, 80], [-32, 58, 90], [-51, 31, 88], [-65, 0, 78], [-76, -44, 51]]
        outer = [[8, 97, 35], [-26, 99, 45], [-61, 70, 50], [-81, 34, 48], [-91, -9, 38], [-91, -70, 22]]
    weights = np.array([(1 - f) * (1 - 2 * f), 4 * f * (1 - f), f * (2 * f - 1)])
    points = np.einsum("i,ijk->jk", weights, [inner, middle, outer])
    line = CubicSpline(np.linspace(0, 1, len(points)), points, bc_type="natural")(t)
    line[:, 0] -= 3.1 * (1 - ease(t / 0.61))
    return line


def cheek_wisps(guides, rng):
    """Bridge the short fringe and the locks falling in front of the ear (mm)."""
    # At jaw height the backing turns under. Extending it forward hides
    # the cheek. Only the finer, individually rooted hairs cross that edge.
    arc = CubicSpline(
        [0, 0.18, 0.36, 0.55, 0.70, 0.86, 1],
        [
            [-14, 70, 77],
            [-44, 29, 95],
            [-60, -6, 93],
            [-68, -34, 64],
            [-69, -60, 58],
            [-59, -91, 70],
            [-41, -118, 90],
        ],
        bc_type="natural",
    )
    for i in range(19):
        phase = i * 2.4
        end = rng.uniform(0.55, 1.01)
        t = np.linspace(0, end, 21)
        path = arc(t)
        layer = np.sin(phase) + rng.normal(0, 0.31)
        path[:, 0] += (5.8 * layer + 1.9 * np.sin(t * 8 + phase)) * ease(t / 0.36)
        path[:, 2] += (5.5 * layer + 4.8 * np.cos(t * 7 - phase)) * ease(t / 0.38)
        guides.append((path, rng.uniform(0.18, 0.47), rng.random()))


def jaw_wisps(guides, rng):
    """A light inner layer turns forward below the jaw in frames 340–376."""
    # Moving the cap would widen the whole hem. Only these fine ends
    # separate from the lining and turn back up in front of the collar.
    knots = [0, 0.23, 0.48, 0.69, 0.84, 0.94, 1]
    for side in (-1, 1):
        short_side = side > 0
        setback = 19 if short_side else 15
        for _ in range(72):
            layer = rng.normal()
            points = np.array(
                [
                    [46, 68, 67],
                    [73, 18, 65],
                    [76, -37, 53],
                    [69, -78, 54],
                    [59, -106, 62],
                    [47, -119, 78],
                    [36, -125, 94],
                ],
                dtype=float,
            )
            points[:, 0] = side * (points[:, 0] + 2.3 * layer)
            points[:, 1] += rng.normal(0, 2.2)
            points[:, 2] += 1.5 * layer + rng.normal(0, 1.5)
            t = np.linspace(0, rng.uniform(0.91, 1.025), 26)
            path = CubicSpline(knots, points, bc_type="natural")(t)
            # These fine locks are added after fitting the main bob. Carry
            # the sweep through the cheek but let the tips turn forwards.
            path[:, 2] -= setback * ease((70 - path[:, 1]) / 66) * ease((path[:, 1] + 94) / 44)
            path[:, 2] -= (5 if short_side else 8) * ease((-path[:, 1] - 78) / 35)
            guides.append((path, rng.uniform(0.32, 1.36), rng.random()))


def main_crown(points):
    # presenters.webp: the part sits about 1/2 an eye spacing left of
    # centre. The fuller right half folds back over it, clear of the root.
    x, y, z = points.T
    front = ease((z + 55) / 75)
    high = ease((y - 36) / 80)
    part = x + 28 + 0.094 * z
    crease = np.exp(-((part / 8) ** 2))
    crest = 6 + front * (9 * ease((part + 12) / 47) - 10 * crease)
    lift = high * (crest + 1.5 * np.sin(x / 8 + z / 13))
    roll = np.exp(-(((y - 73) / 37) ** 2)) * ease((np.abs(x) - 8) / 54)
    wide = x + np.sign(x) * roll * (10 - 2 * np.sign(x)) * (0.35 + 0.65 * front)
    # 肩に向かう長い平行な筋を避けるため、後頭部は毛先の流れに沿ってうねらせる。
    arc = np.arctan2(x, 7 - z)
    wave = np.sin(9 * arc - 0.065 * y) + 0.48 * np.sin(19 * arc + 0.081 * y)
    layer = ease((y + 9) / 39) * ease((23 - z) / 54) * ease(np.hypot(x, 7 - z) / 55)
    wide += 2.4 * np.sin(arc) * wave * layer
    depth = z - 2.7 * np.cos(arc) * wave * layer
    return np.column_stack([wide, y + lift, depth + high * front * 4])


def main_wave(t, right, layer):
    # The two edges follow the low sweep beside the brow and the
    # taller curl turning towards the ear. Distances are in mm.
    if right:
        edge = [
            [-26, 72, 67],
            [-7, 86, 91],
            [11, 75, 101],
            [25, 55, 98],
            [36, 34, 101],
            [46, 17, 94],
            [68, 11, 56],
        ]
        ridge = [
            [-33, 82, 31],
            [-12, 120, 42],
            [17, 127, 32],
            [49, 114, 27],
            [69, 85, 27],
            [78, 74, 23],
            [82, 59, 2],
        ]
    else:
        edge = [
            [-29, 72, 63],
            [-38, 78, 84],
            [-49, 70, 83],
            [-56, 49, 78],
            [-62, 32, 67],
            [-69, 20, 54],
            [-71, 4, 32],
        ]
        ridge = [
            [-31, 82, 33],
            [-47, 112, 44],
            [-67, 108, 41],
            [-82, 93, 34],
            [-89, 70, 25],
            [-86, 54, 16],
            [-82, 36, 7],
        ]
    curve = np.array(edge) * (1 - layer) + np.array(ridge) * layer
    path = CubicSpline(np.linspace(0, 1, len(curve)), curve)(t)
    wave = np.sin(np.pi * t) * np.sin(3.4 * t + layer * 13)
    path[:, 1] += 5.0 * wave * (1 - ease((t - 0.52) / 0.39))
    path[:, 2] += 19 * np.sin(t * np.pi) * np.sin(layer * np.pi) + 2.7 * wave
    # Keep the turn above the eyebrow until the fibres curl around the temple.
    if right:
        path[:, 2] += 7 * ease((t - 0.47) / 0.24) * (1 - ease((t - 0.86) / 0.14)) * (1 - ease(layer / 0.5))
        path[:, 1] -= 8 * np.sin(layer * np.pi) * ease((t - 0.41) / 0.45)
    return path


def main_guides(guides, rng):
    t = np.linspace(0, 1, 22)
    for right, count in [(False, 144), (True, 328)]:
        for i in range(count):
            layer = (i + rng.random()) / count
            path = main_wave(t * rng.uniform(0.84, 1.03), right, layer)
            path += np.clip(rng.normal(size=3), -1.8, 1.8) * [2.3, 2.8, 2.1]
            phase = rng.uniform(0, math.tau)
            path[:, 2] += 1.6 * np.sin(8 * t + phase)
            path[:, 1] += 2.0 * np.sin(7 * t + phase) - rng.uniform(-10, 8) * t**3
            path[:, 0] += rng.uniform(-7, 5) * t**3
            if not right:
                path[:, :2] += np.outer(np.sin(t * np.pi) * ease((layer - 0.93) / 0.07), [3, -5])
            spread = rng.uniform(0.36, 1.9) if i % 4 else rng.uniform(1.6, 3.6)
            guides.append((path, spread, rng.random()))

    # Shorter hair under the wave follows its bend into the temple.
    # Without this layer the space between the long locks forms stripes.
    for _ in range(112):
        layer = rng.random()
        x = 46 + 19 * t + 3 * layer - np.sin(3 * t) * 2
        y = 49 - 36 * t + 15 * layer - np.sin(3 * t) * 4
        z = 73 - 19 * t - 13 * layer + np.sin(3 * t) * 14
        path = np.column_stack((x, y, z)) + rng.uniform(-5, 5, size=3)
        guides.append((path, rng.uniform(0.47, 1.7), rng.random()))

    # Cross the crown in front of the part and continue the turn towards
    # the back. Short, radial strokes would expose the join in rear view.
    for _ in range(144):
        phase = rng.uniform(-np.pi, np.pi)
        sweep = rng.uniform(-1.46, 1.46)
        length = rng.uniform(0.74, 1.26)
        a = t * length
        radial = np.sin(a)
        x = -18 * (1 - t) + 87 * np.sin(sweep) * radial + 4 * np.sin(4 * t + phase)
        y = 18 + 108 * np.cos(a) + 3 * np.sin(4 * t + phase)
        z = 17 - 113 * np.cos(sweep) * radial + rng.uniform(-8, 5)
        path = main_crown(np.column_stack((x, y, z)))
        guides.append((path, rng.uniform(1.1, 3.1), rng.random()))

    sideburn_guides(guides, rng)


def sideburn_guides(guides, rng):
    # 浅い弧の先を頬に沿わせる。毛先を一点に集めると正面から
    # 鋭い三角に見え、離しすぎると耳の軟骨を横切ってしまう。
    t = np.linspace(0, 1, 12)
    for side in (-1, 1):
        for i in range(72):
            z = 15.5 + (i + rng.random()) * 28 / 72
            depth = z + rng.uniform(-2.4, 2.4)
            end = -4 - 23.5 * rng.random() ** 2.16 + 0.008 * (depth - 28) ** 2
            wave = rng.uniform(-2.8, 2.8) * np.sin(t * np.pi)
            start = rng.uniform(1, 18)
            path = np.column_stack(
                (
                    side * (71 + 3 * np.sin(t * np.pi)),
                    start + t * (end - start),
                    depth + (1 - t) * (3.6 - 0.16 * (z - 26)) + wave - 1.4 * np.sin(6 * t + 0.37 * z),
                )
            )
            guides.append((path, rng.uniform(0.68, 1.39), rng.random()))


def crew_crown(points):
    """Tousled layers above the AD's ears and a softer, less regular nape (mm)."""
    x, y, z = points.T
    arc = np.arctan2(x, 7 - z)
    wave = np.sin(10 * arc + y * 0.046) + 0.54 * np.cos(19 * arc - y * 0.025)
    upper = ease((y - 7) / 91)
    back = ease((-z - 5) / 52)
    # Leave a flat seat for the band, with more loft just in front of it.
    crest = np.exp(-(((z - 42) / 30) ** 2))
    height = y + upper * (13.4 + 3.6 * crest + 2.3 * np.sin(0.11 * x + 0.07 * z))
    height += back * ease((-y - 36) / 37) * (4.2 + 2.8 * wave)
    fullness = ease((y + 12) / 40) * (1 - ease((y - 61) / 61))
    width = x * (1 + 0.108 * fullness + 0.026 * wave * ease((y + 35) / 65))
    depth = z + 4.2 * upper * ease((z - 15) / 48) - back * (2.6 * wave + 2.6 * fullness)
    return np.column_stack([width, height, depth])


def crew_fringe(t, right, layer):
    # The long locks bracket an off-centre opening in floor-director.webp.
    # Cross the brow before turning back towards the ear, leaving the iris clear.
    edge = (
        [[-22, 77, 59], [-16, 97, 82], [-3, 81, 103], [4, 53, 112], [17, 32, 111], [37, 17, 101], [55, -8, 83]]
        if right
        else [
            [-18, 77, 59],
            [-27, 95, 80],
            [-29, 77, 97],
            [-31, 56, 106],
            [-38, 28, 103],
            [-45, 7, 99],
            [-56, -10, 78],
        ]
    )
    ridge = (
        [[-21, 85, 34], [-5, 120, 38], [29, 122, 37], [62, 100, 29], [85, 78, 22], [95, 52, 15], [91, 19, 8]]
        if right
        else [
            [-19, 86, 35],
            [-44, 109, 42],
            [-66, 98, 34],
            [-81, 77, 25],
            [-92, 56, 21],
            [-95, 36, 15],
            [-87, 12, 8],
        ]
    )
    line = np.array(edge) * (1 - layer) + np.array(ridge) * layer
    path = CubicSpline(np.linspace(0, 1, len(line)), line)(t)
    # An intermediate lock curves around the forehead instead of cutting
    # through it along the chord between the centre part and the temple.
    arch = np.sin(t * np.pi)
    roll = np.sin(19 * layer + 4 * t) * arch
    path[:, 0] += (1 if right else -1) * (5.4 * roll + 4 * np.sin(9 * layer) * arch)
    path[:, 1] += 3.4 * roll - 8 * np.sin(np.pi * layer) * t**2
    path[:, 2] += 24 * arch * np.sin(layer * np.pi) + 2.2 * roll
    return path


def crew_guides(guides, rng):
    t = np.linspace(0, 1, 22)
    for side in (-1, 1):
        for i in range(237):
            layer = (i + rng.random()) / 237
            path = crew_fringe(t * rng.uniform(0.82, 1.045), side > 0, layer)
            phase = rng.uniform(-np.pi, np.pi)
            path += np.clip(rng.normal(size=3), -2, 2) * [2.6, 2.3, 2.1]
            path[:, 0] += 2.8 * np.sin(7 * t + phase) + rng.uniform(-7, 5) * t**3
            path[:, 1] += 2.4 * np.sin(9 * t + phase) + rng.uniform(-9, 8) * t**3
            path[:, 2] += 2.3 * np.sin(7 * t + phase)
            guides.append((path, rng.uniform(0.35, 2.5), rng.random()))

    # Stagger the shorter flyaways in clusters around each wave. Their
    # tips continue the local bend beyond the compact outer silhouette.
    for i in range(72):
        angle = (i + rng.random()) * math.tau / 72
        phase = rng.uniform(0, math.tau)
        reach = rng.uniform(0.62, 1.84)
        for _ in range(3):
            a = angle + rng.uniform(-0.066, 0.066) + 0.16 * np.sin(t * 4 + phase)
            s = t * (reach + rng.uniform(-0.09, 0.09))
            lift = np.sin(5.4 * t + phase) * 2.5 + rng.uniform(-1.3, 2.3)
            x = (91 + lift) * np.sin(a) * np.sin(s) - 6 * (1 - t)
            y = 16 + (106 + lift) * np.cos(s) - 4 * (1 - ease(t / 0.48))
            z = 8 + (108 + lift) * np.cos(a) * np.sin(s)
            path = crew_crown(np.column_stack([x, y, z]))
            guides.append((path, rng.uniform(0.22, 0.75), rng.random()))

    # Only a few fine groups fall in the gap between the two eyebrows.
    # A solid ribbon here looks like a line drawn on the face in close-up.
    for tip, bend, count in [(-9, -4, 5), (-2, 3, 7), (18, 10, 7), (-39, -32, 8)]:
        start = -29 if tip < -20 else -16 + bend * 0.31
        knots = [
            [start, 77, 60],
            [start, 87, 94],
            [(start + bend) / 2, 59, 113],
            [bend, 25, 112],
            [tip, 4, 108],
        ]
        line = CubicSpline(np.linspace(0, 1, len(knots)), knots)
        for _ in range(count):
            phase = rng.uniform(0, math.tau)
            path = line(t * rng.uniform(0.84, 1.065))
            path[:, 0] += rng.normal(0, 0.92) + 1.4 * np.sin(9 * t + phase)
            path[:, 2] += rng.uniform(-2, 2)
            guides.append((path, rng.uniform(0.18, 0.38), rng.random()))


def seat_headband(points):
    # バンドの内周から遠ざかるにつれて、押された毛束が徐々に厚みを取り戻す。
    # 幅のある毛束の中心だけを拘束すると端の毛が機材を突き抜ける。
    x, y, z = points.T
    radius = np.hypot(x / 86, (y - 8) / 116)
    limit = 0.989 + 0.00068 * np.maximum(0, abs(z - 8) - 11.5) ** 2
    dent = 0.048 * np.logaddexp(0, (radius - limit) / 0.048)
    scale = 1 - ease((y - 1) / 7) * dent / np.maximum(radius, 0.001)
    x = x * scale
    y = 8 + (y - 8) * scale

    # headset.py の片耳式の機材は左右で形が異なる。側頭部の薄い
    # パッドは前方に傾き、イヤーカップは耳の上の髪だけを押さえる。
    dy, dz = y - 28, z - 15
    pad = np.hypot((dy - 0.06 * dz) / 13.8, (dz + 0.12 * dy) / 19.5)
    lower = -81.3 - 0.06 * dz - 4.85 * np.maximum(0, pad - 0.82) ** 2
    x += 1.8 * np.logaddexp(0, (lower - x) / 1.8)
    dy, dz = y + 20.5, z - 1.5
    cup = np.hypot((dy - 0.074 * dz) / 36.2, (dz + 0.122 * dy) / 27)
    rim = 80.4 + 0.075 * dy - 0.26 * dz + 16 * np.maximum(0, cup - 0.84) ** 2
    slider = 84.5 + 0.002 * (z - 8) ** 2 + 0.011 * (y - 24) ** 2
    x -= ease((y + 19) / 10) * 1.8 * np.logaddexp(0, (x - np.minimum(rim, slider)) / 1.8)
    return np.column_stack([x, y, z])


def fit_nape(points, name, attributes, free, neck, surface):
    # 襟の衝突だけで押し出すと全ての毛先が同じ半径に揃う。
    # 首の中心からの方位と高さで実際の後頭部を引き、髪の層を残す。
    x, y, z = points.T
    # 後頭部は、下地がわずかに頭蓋の内側へ入るだけでも斜め後ろから地肌が透ける。
    backing = name == "HairM"
    region = free & (y < (72 if backing else -30)) & (z < -20)
    if not region.any():
        return False
    along, depth = y[region], neck - z[region]
    angle = np.arctan2(x[region], depth)
    radius = np.hypot(x[region], depth)
    blend = ease((-along - 30) / 18) * ease((-z[region] - 20) / 9)
    if name == "Fibers":
        seed = attributes["TEXCOORD_1"][region, 0]
        angle += (0.14 * (seed - 0.5) + 0.043 * np.sin(11 * angle)) * blend
    padding = {"HairM": 0.17, "HairLocks": 0.79, "Fibers": 1.26}[name]
    if backing:
        blend = np.maximum(blend, ease((72 - along) / 22) * ease((-z[region] - 21) / 16))
        padding += 1.45 * ease((along + 41) / 21)
    delta = surface(along, 60 * angle) + padding - radius
    radius += np.nan_to_num(np.logaddexp(0, delta)) * blend
    x[region] = np.sin(angle) * radius
    z[region] = neck - np.cos(angle) * radius
    return True


def ear_curve(y, z, ear):
    # 角度ごとに耳輪の最外点を拾い、細かな軟骨の起伏で毛先が跳ねるのを避ける。
    depth = z[ear] + 5
    height = y[ear] + 23
    angle = np.arctan2(depth, height)
    radius = np.hypot(depth, height)
    samples = np.linspace(-2.9, 2.9, 141)
    hull = np.max(radius - 77 * (samples[:, None] - angle) ** 2, axis=1)
    return samples, gaussian_filter1d(hull, 1.4)


def fit_sideburn(points, name, attributes, free, side, surface, contour):
    # 耳の手前を一律に切ると耳の上が空洞になり、耳の後ろでは頭皮に埋まる。
    x, y, z = points.T
    region = free & (side * x > 50) & (y < 34) & (z > -58) & (z < 73)
    if not region.any():
        return False
    along, front = y[region], z[region]
    around = ease((front + 42) / 16) * ease((21 - front) / 8) * ease((along + 39) / 14)
    theta = np.arctan2(front + 5, along + 23)
    hem = np.interp(theta, *contour)
    room = {"HairM": 1.96, "HairLocks": 2.8, "Fibers": 2.85}[name]
    delta = np.logaddexp(0, hem + room - np.hypot(front + 5, along + 23)) * around
    along += delta * np.cos(theta)
    front += delta * np.sin(theta)
    tuck = ease((front + 58) / 22) * ease((22 - front) / 9) * ease((along + 32) / 21)
    blend = np.maximum(
        ease((31 - along) / 25) * np.maximum(tuck, around), ease((34 - along) / 32) * ease((front - 7) / 9)
    )
    blend *= ease((73 - front) / 18) * ease((side * x[region] - 50) / 10)
    radius = surface(along, front)
    padding = {"HairM": 0.41, "HairLocks": 0.79, "Fibers": 0.98}[name]
    outer = padding + 0.25 * np.sin(0.37 * front + 0.06 * along) + 0.63 * ease((along + 18) / 23)
    length = attributes["TEXCOORD_0"][:, 1]
    if name == "HairM":
        outer *= 1 - 0.09 * around * ease((length[region] - 0.72) / 0.25)
    if name == "Fibers":
        # 同じ隙間で揃えると正面では数百本が1 mm未満に重なり黒い針になる。
        # 頬では毛先を寝かせ、耳の縁には短く細い毛だけを残す。
        seed = attributes["TEXCOORD_1"][region, 0]
        short = -18 < z[-1] < 49 and y[-1] < 6 and side * x[-1] > 54
        if short:
            length[:] = 1 - (1 - length) ** (2.11 + 1.47 * seed[0])
        curl = np.sin(np.pi * seed + 0.24 * front + 0.083 * along)
        lift = 0.41 + 1.33 * curl**2 * (1 - 0.35 * ease((-along - 8) / 15))
        outer += (lift - outer) * ease((6 - along) / 15) * ease((54 - front) / 12) * ease((front - 11) / 7)
        attributes["TEXCOORD_1"][region, 1] *= 1 - (0.46 + 0.3 * np.maximum(tuck, around)) * blend
    x[region] += side * np.nan_to_num(radius + outer - side * x[region]) * blend
    y[region] = along
    z[region] = front
    return True


def fit_short_hair(head, offset, crew, *layers):
    face = head.parts["Face"][0][0]
    x, y, z = ((face["POSITION"] - offset) * 1000).T
    neck = -4 if crew else -8
    ear = face["TEXCOORD_1"][:, 0] < -0.01
    back = ~ear & (z < neck + 5) & (y < 82) & (y > -116)
    samples = np.column_stack((y[back], 60 * np.arctan2(x[back], neck - z[back])))
    nape = LinearNDInterpolator(samples, np.hypot(x[back], neck - z[back]))
    temples = []
    for side in (-1, 1):
        region = ~ear & (z > -58) & (z < 85) & (y > -63) & (y < 52) & (side * x > 41)
        surface = LinearNDInterpolator(np.column_stack((y[region], z[region])), side * x[region])
        temples.append((side, surface, ear_curve(y, z, ear & (side * x > 68))))

    # 下地から毛束、毛束からガイドを作る途中で何度も押すと、
    # 実際のバンドより深い溝になる。毛根を除く完成形に一度だけ当てる。
    for layer in layers:
        for name, parts in layer.parts.items():
            for attributes, faces in parts:
                vertices = attributes["POSITION"]
                points = (vertices - offset) * 1000
                free = attributes["TEXCOORD_0"][:, 1] > 0
                if crew:
                    points[free] = seat_headband(points[free])
                    if name == "Fibers":
                        # パッドの少し外から風で滑り込む束もあるため、太い束だけ幅を抑える。
                        width = attributes["TEXCOORD_1"][:, 1]
                        ax, ay, az = points.T
                        contact = ease((np.abs(ax) - 54) / 16) * ease((ay + 17) / 22)
                        contact *= ease((51 - np.abs(az - 7)) / 15)
                        width -= contact * np.maximum(0, width - 0.0014)
                changed = fit_nape(points, name, attributes, free, neck, nape)
                for temple in temples:
                    changed |= fit_sideburn(points, name, attributes, free, *temple)
                if not crew and not changed:
                    continue
                vertices[free] = points[free] * 0.001 + offset
                if name == "Fibers":
                    attributes["NORMAL"] = np.repeat(unit(np.gradient(vertices[::2], axis=0)), 2, axis=0)
                else:
                    attributes["NORMAL"] = comb_normals(vertices, faces, offset[1])


def crop_sweep(angle, t, phase):
    # 側頭部は耳の上から後ろに、後頭部は左右から緩く重ねる。
    # 全ての層を頭頂から放射状に垂らすと、後ろ姿に縦筋が通ってしまう。
    side = np.sin(angle)
    side_flow = side * (0.99 * t - 0.75)
    wave = (0.15 * np.sin(6.5 * t + phase) + 0.085 * np.sin(4 * t + angle * 9)) * np.sin(np.pi * t)
    near_ear = ease((abs(angle) - 1.46) / 0.46)
    return near_ear * (side_flow + wave) * ease((1.06 - t) / 0.36)


def add_locks(mesh, role, surface, guides, eye_offset, scalp):
    """Drape arched locks along the combed surface. All distances in metres."""
    bob = role == "AnchorF"
    rng = np.random.default_rng({"AnchorF": 42, "AnchorM": 47, "AD": 83}[role])
    # The last rows of the bob turn underneath the haircut. Going past
    # them reverses the fibre direction and sends the tips back to the scalp.
    columns, rows = (192, 36) if bob else (144, 36)
    dome = np.asarray(surface).reshape(-1, columns + 1, 3)[: rows + 1]
    count = 168 if bob else 108
    samples = 24 if bob else 18
    t = np.linspace(0, 1, samples)
    across = np.linspace(-1, 1, 5)
    for i in range(count):
        u = (i + rng.uniform(0.08, 0.92)) / count
        phase = rng.uniform(-np.pi, np.pi)
        sweep = rng.uniform(-0.015, 0.015)
        start = rng.uniform(1.0, 1.5) / rows
        reach = rng.uniform(0.825, 0.999)
        angle = (u - round(u)) * math.tau
        sway = 0.48 if bob else 1
        theta = u + sway * sweep * np.sin(np.pi * t) + 0.002 * np.sin(6 * t + phase)
        # Keep guide roots and tips on the actual shaped hairline. Sampling
        # the original ellipsoid would lose the asymmetric part in profile.
        if not bob:
            theta += crop_sweep(angle, t, phase) / math.tau
        col = (theta % 1) * columns
        row = (start + t * (reach - start)) * rows
        line = sample_surface(dome, col, row)
        fringe = bob and abs(angle) < 0.85
        if role == "AnchorM" and abs(angle) < 1.03:
            line = main_wave(t, angle >= 0, abs(angle) / 1.03) * 0.001 + [0, eye_offset, 0]
            line[:, 2] += 0.0017 * np.sin(7 * t + phase)
        elif role == "AD" and abs(angle) < 1.15:
            line = crew_fringe(t, angle >= 0, abs(angle) / 1.15) * 0.001 + [0, eye_offset, 0]
            line[:, 2] += 0.0017 * np.sin(7 * t + phase)
        elif fringe:
            line = shape_bob(fringe_lock(t, angle < 0, abs(angle) / 0.85)) * 0.001 + [0, eye_offset, 0]
            line[:, 2] -= 0.005 + 0.0015 * np.sin(4 * t + phase)
        elif bob:
            line[1:-1] = gaussian_filter1d(line, 0.74, axis=0)[1:-1]
        outward = unit(line - [0, eye_offset + 0.01, 0.006])
        length = np.linalg.norm(np.diff(line, axis=0), axis=1).sum()
        scale = np.clip(length / 0.14, 0.4, 1.0)
        height = rng.uniform(0.00045, 0.0015) * scale
        line += outward * ((height + 0.0002) * np.sin(t * 2.65))[:, None]
        lengthen = rng.uniform(0.001, 0.006) * scale
        line[:, 1] -= lengthen * t**5
        long_lock = bob and line[-1, 1] < eye_offset - 0.072
        if long_lock:
            line[:, 0] *= 1 - rng.uniform(0.04, 0.14) * t**6
            line[:, 2] += rng.uniform(-0.002, 0.008) * t**6
        tangent = unit(np.gradient(line, axis=0))
        lateral = unit(np.cross(tangent, outward))
        crown = unit(np.cross(lateral, tangent))
        half = rng.uniform(0.0014 if bob else 0.0022, 0.0033 if fringe else 0.0063) * scale
        width = half * (0.25 + 0.72 * np.sin(2.65 * t) - 0.54 * t**6)
        section = across[:, None] * lateral[:, None] + (1 - across[:, None] ** 2) * 0.18 * crown[:, None]
        band = line[:, None] + section * width[:, None, None]
        band += (1 - ease(t / rng.uniform(0.09, 0.16)))[:, None, None] * (scalp.project(band[0]) - band[0])
        # Keep one integer interval per lock for the shader's edge taper.
        seed = rng.integers(0, 92)
        uv = np.stack(np.meshgrid(seed + 0.5 + 0.48 * across, t), axis=-1)
        points = band.reshape(-1, 3)
        tris = faces_for_grid(samples, len(across))
        mesh.add(points, tris, "HairLocks", uv=uv, normal=comb_normals(points, tris, eye_offset))
        # Flyaways share the same root and bend instead of hovering in a
        # separate layer. Give each guide a different spread and phase.
        for j in [1, 2, 3]:
            strand = band[:, j] + crown * rng.uniform(0.0001, 0.0007)
            path = (strand - [0, eye_offset, 0]) * 1000
            guides.append((path, rng.uniform(0.18, 0.82), rng.random()))


def build_hair(role, joint, eye_y, head):
    offset = np.array([0, eye_y - joint[1], 0])
    scalp = Scalp(head, offset[1])
    female = role == "AnchorF"
    crew = role == "AD"
    rng = random.Random(77 if female else 9 if crew else 17)
    guides = []
    vertices, uvs, faces = [], [], []

    def grid(rows, cols, sample):
        first = len(vertices)
        for i in range(rows + 1):
            for j in range(cols + 1):
                point, uv = sample(i / rows, j / cols)
                vertices.append(point * 0.001 + [0, eye_y - joint[1], 0])
                uvs.append(uv)
                interior = i < rows and j < cols
                if interior:
                    a = first + i * (cols + 1) + j
                    faces.extend([(a, a + cols + 1, a + cols + 2), (a, a + cols + 2, a + 1)])

    # The temples dip in front of the ears. A bob falls behind the jaw and
    # curls under at the nape, while short cuts taper into the hairline.
    def cap(angle, t):
        a = (angle + math.pi) % math.tau - math.pi
        degrees = abs(math.degrees(a))
        if female:
            # Asymmetric parting. Keep the undercoat continuous under the
            # moving locks at the ears and turn the tips in under the jaw.
            bottom = np.interp(
                math.degrees(a),
                [-180, -124, -94, -70, -56, -49, -41, -32, -18, -10, 0, 15, 27, 37, 46, 56, 73, 100, 132, 180],
                [
                    -123,
                    -125,
                    -127,
                    -125,
                    -112,
                    -66,
                    -8,
                    30,
                    68,
                    71,
                    61,
                    42,
                    19,
                    -6,
                    -55,
                    -115,
                    -130,
                    -127,
                    -125,
                    -123,
                ],
            )
        else:
            bottom = np.interp(
                degrees,
                [0, 20, 36, 51, 59, 65, 73, 78, 85, 96, 106, 118, 145, 180],
                [72, 70, 60, 36, 10, 0, -6, -4, 3, 3, -23, -59, -72, -76],
            )
            if crew:
                bottom -= 24 * math.exp(-(((degrees - 36) / 21) ** 2))
            elif a > 0:
                bottom -= 19 * math.exp(-(((degrees - 41) / 17) ** 2))
        ripple = 1.2 * math.sin(7 * a) + 1.1 * math.cos(15 * a)
        bottom += 0.48 * ripple if female else ripple
        bottom += (0.23 if female else 1.0) * (0.8 * math.cos(33 * a) + 0.6 * math.sin(57 * a))
        top = 118 if female else 121 if crew else 131
        y = (top + bottom) * 0.5 + (top - bottom) * 0.5 * math.cos(t * math.pi)
        bend = 0.15 * math.sin(t * math.pi) * math.sin(a + 0.46)
        theta = a + bend + 0.065 * math.sin(6 * t + a) * math.sin(t * math.pi)
        upper = min(1, max(0, (y - 15) / (top - 15)))
        crown = math.sqrt(max(0, 1 - upper**2))
        wave = (math.sin(12 * a + 3 * t) + 0.44 * math.cos(25 * a - 5 * t)) * 1.65 * crown
        if female:
            rx = np.interp(
                y, [-133, -128, -119, -110, -95, -55, 0, 50, 125], [67, 77, 88, 94, 98, 102, 100, 96, 93]
            )
            rz = np.interp(y, [-125, -85, -40, 0, 70, 125], [83, 109, 117, 117, 111, 105])
        else:
            rx = np.interp(y, [-85, -60, -20, 5, 50, 130], [48, 67, 81, 87, 92, 93])
            rz = np.interp(y, [-85, -60, -20, 5, 50, 130], [52, 73, 94, 106, 111, 110])
        roll = max(0, (t - 0.836) / 0.164) ** 2 * (4 if female else 6)
        depth = math.cos(theta)
        if female:
            curl = np.clip((-y - 62) / 65, 0, 1)
            curl *= curl * (3 - 2 * curl)
            swept = math.exp(-(((degrees - 61) / 27) ** 2))
            theta -= math.copysign(0.125 * swept * curl, a)
            depth = math.cos(theta)
            rz += 7 * curl * swept
        return np.array(
            (
                (rx * crown + wave - roll) * math.sin(theta) - 9 * upper**3,
                y + 0.7 * wave,
                (rz * crown + wave - roll) * depth + 7 + 3 * upper - (14 if female else 5) * max(0, -y / 100),
            )
        )

    def surface(t, u):
        return cap(math.tau * u, t), (u * 32, t)

    if female:

        def bob(t, u):
            # Fold the edge of the undercoat underneath the loose ends. A
            # single open surface leaves a bright slit between cheek and ear.
            along = min(1, t * 44 / 36)
            point = cap(math.tau * u, along)
            turn = max(0, t * 44 - 36) / 8
            bend = math.sin(turn * math.pi / 2)
            low = np.clip((-point[1] - 58) / 52, 0, 1)
            low *= low * (3 - 2 * low)
            # Leave the fringe as a free tapered edge, with a turn-under
            # only where the longer locks curl around the neck.
            bend *= low
            point[0] *= 1 - 0.25 * bend
            point[2] -= (point[2] + 3) * 0.29 * bend
            point[1] += low * (turn**2 * 13 - 3.5 * math.sin(math.pi * turn)) - 0.5 * turn
            return point, (u * 32, (1 - 0.10 * low) * along + 0.10 * low * turn)

        grid(44, 192, bob)
    else:
        grid(36, 144, surface)

    def lock(points, width):
        # The GPU interpolates nearby strands around this guide. Every pair
        # of vertices is a center sample with opposite sides of a strand.
        path = np.asarray(points)
        if female:
            # Constrain the upper envelope of the combed locks, retaining
            # only a fine layer of flyaways beyond the crown.
            x, y, z = path.T
            ellipsoid = np.sqrt(((x + 4) / 100) ** 2 + ((y - 13) / 109) ** 2 + ((z - 7) / 118) ** 2)
            slack = np.clip((y - 44) / 35, 0, 1) * np.maximum(0, 1 - 1 / np.maximum(ellipsoid, 0.01))
            path -= (path - [-4, 13, 7]) * slack[:, None]
        guides.append((path, width, rng.random()))

    # Sample paths on the same continuous surface as the roots. Varying
    # their pitch prevents rows of regularly spaced grooves around the crown.
    for i in range(390):
        angle = (i + rng.random()) * math.tau / 390
        if female:
            angle = 0.83 + angle * (1 - 1.66 / math.tau)
        loose = i % 3 != 0
        start = rng.uniform(0.03, 0.50)
        end = rng.uniform(0.78, 1.025)
        layered = not female and 1.2 < angle < math.tau - 1.2 and i % 5 in (1, 2, 3)
        if layered:
            start = 0.13 + 0.88 * start
            end = min(0.94, start + 0.22 + 0.68 * (end - 0.78))
        path = []
        for t in np.linspace(0, 1, 16):
            s = min(0.97, start + t * (end - start))
            turn = (0.07 if female else 0.14) * math.sin(4 * t + angle)
            if not female:
                turn += crop_sweep((angle + math.pi) % math.tau - math.pi, t, i * 2.4)
            p = cap(angle + turn, s)
            n = unit(np.array((p[0], max(0, p[1] - 10), p[2] - 7)))
            lift = 4.0 if loose else 2.2
            if layered:
                lift += 3.2 + 2.6 * math.sin(i * 1.13)
            p += n * (lift * math.sin(t * math.pi) - (0.25 if layered else 1.0))
            p[1] -= max(0, end - 1) * t**5 * 110
            path.append(p)
        lock(path, rng.uniform(0.08, 0.31) if loose else rng.uniform(3, 7))

    # Loose hairs break the hard boundary of the swept part, including at
    # the nape where the side photographs no longer cover the silhouette.
    for i in range(155):
        angle = rng.uniform(-1.45, 1.45) if i < 115 else rng.uniform(1.72, 4.57)
        if female:
            angle = math.copysign(0.92 + 0.49 * abs(angle), angle)
        arc = rng.uniform(1.0, 4.5)
        length = rng.uniform(3, 14) if female or crew else rng.uniform(2, 9)
        sweep = rng.uniform(0.04, 0.31) * (1 if angle > -0.23 else -1)
        points = []
        for t in np.linspace(0, 1, 10):
            p = cap(angle - sweep * (1 - t), 0.61 + 0.32 * t)
            n = unit(np.array((p[0], 0, p[2] - 6)))
            p += n * (arc * math.sin(t * math.pi) + 0.3)
            p[1] -= length * t**3 * (1.0 if abs(angle) > 1.0 else 0.44)
            points.append(p)
        lock(points, rng.uniform(0.07, 0.19))

    # A part running along the crown has a finite width. Vary the parting
    # and the curvature of each guide so the roots do not meet at a pole.
    for side in (-1, 1):
        for i in range(148):
            z = rng.uniform(-66, 61 if female else 85)
            ends = rng.uniform(0.45, 0.93)
            start = -11 - 0.14 * z + rng.uniform(-7, 9) - side * 8.5
            wave = rng.uniform(0.8, 3.3)
            path = []
            for t in np.linspace(0, 1, 19):
                arc = math.sin(t * math.pi)
                a = side * ends * t * 1.55
                depth = z * (1 - 0.24 * t) - 13 * arc
                top = 118 if female else 121 if crew else 131
                radius = math.sqrt(max(0, 1 - ((depth - 9) / 111) ** 2))
                x = math.sin(a) * 92 * radius + start * (1 - t)
                y = 15 + (top - 15) * math.cos(a) * radius + wave * arc - 0.7
                path.append(np.array([x, y, depth]))
            lock(path, rng.uniform(1.4, 4.8))

    # Short broken hairs at the ear and nape soften the boundary of the dense undercoat.
    for i in range(298):
        side = 1 if i % 2 else -1
        angle = side * rng.uniform(0.82, math.pi)
        sweep = side * rng.uniform(-0.03, 0.088)
        reach = rng.uniform(2, 8) if female else rng.uniform(2, 10)
        curve = []
        for t in np.linspace(0, 1, 11):
            p = cap(angle + sweep * t, 0.714 + 0.233 * t)
            n = unit(np.array([p[0], 0, p[2] - 7]))
            p += n * (1.6 * math.sin(math.pi * t) + 0.38)
            p[1] -= reach * t**2
            curve.append(p)
        lock(curve, rng.uniform(0.35, 1.6))
    # Short tapered wisps in front of and behind the pinna overlap the
    # transition to skin. Stagger lengths independently of the cap edge.
    for side in (-1, 1):
        for i in range(74):
            angle = side * rng.uniform(1.02, 1.28) if i < 42 else side * rng.uniform(1.63, 1.96)
            sweep = side * rng.uniform(-0.024, 0.095)
            reach = rng.uniform(4, 18 if female else 12)
            curve = []
            for t in np.linspace(0, 1, 12):
                p = cap(angle + sweep * t, 0.585 + 0.349 * t)
                p[1] -= reach * t**2
                p[0] += side * (2.1 * math.sin(t * math.pi) - rng.random() * 0.24)
                curve.append(p)
            lock(curve, rng.uniform(0.07, 0.39))
    if female:
        # Locks travel from the temple towards the nape, with a rounded
        # edge under both ears. Uneven tips interrupt the undercoat outline.
        for side in (-1, 1):
            for i in range(88):
                u = rng.random()
                root = np.array([side * (43 + u * 21), 78 - 16 * u, 79 - 37 * u])
                outer = rng.uniform(-4, 4)
                length = rng.uniform(118, 134)
                reach = rng.uniform(-6, 21)
                start = np.array([side * (101 + outer), 24, 56 - 26 * u])
                mid = np.array([side * (102 + outer), -26 - length * 0.39, 25 - 33 * u])
                end = np.array([side * (50 + outer + 16 * u), -length, 38 - 55 * u + reach])
                path = []
                for t in np.linspace(0, 1, 19):
                    s = 1 - t
                    p = s**3 * root + 3 * s**2 * t * start + 3 * s * t**2 * mid + t**3 * end
                    p[0] += side * 4 * math.sin(t * math.pi)
                    path.append(p)
                lock(path, rng.uniform(0.18, 1.7))

        for side in [-1, 1]:
            for _ in range(128):
                a = side * rng.uniform(0.86, 1.49)
                from_t = rng.uniform(0.38, 0.62)
                lift = rng.uniform(0.5, 4)
                path = []
                for t in np.linspace(0, 1, 16):
                    p = cap(a, from_t + (1 - from_t) * t)
                    p[0] += side * (lift * math.sin(t * math.pi) - 4 * t**5)
                    p[2] += lift * (1 + 0.25 * t)
                    p[1] -= 3 * t**4
                    path.append(p)
                lock(path, rng.uniform(0.1, 1.1))
        # Frame each temple with descending guides; end them independently
        # of the circumferential rings on the supporting mesh.
        for side in (-1, 1):
            for i in range(152):
                angle = rng.uniform(0.97, 1.28)
                reach = rng.uniform(-5, 7)
                seed = rng.uniform(0, 1)
                path = []
                for t in np.linspace(0, 1, 22):
                    p = cap(side * angle, 0.33 + 0.67 * t)
                    p[0] -= side * (5 + 11 * seed) * t * t
                    p[2] += 9 * math.sin(t * math.pi) + reach * t
                    p[1] -= (2 + seed * 7) * t**3
                    path.append(p)
                lock(path, rng.uniform(0.16, 1.35))
        # A few wisps sweep past the outer brow and down to the ear.
        # Avoid a straight cutoff shared by all guides at the hairline.
        for side in [-1, 1]:
            for _ in range(82):
                root = np.array([side * rng.uniform(35, 61), 79, rng.uniform(58, 72)])
                depth = rng.uniform(19, 39)
                bow = rng.uniform(73, 86)
                end = np.array([side * rng.uniform(63, 78), rng.uniform(-37, -7), depth - 7])
                path = []
                for t in np.linspace(0, 1, 18):
                    c = 1 - t
                    p = c * c * root + t * t * end
                    p += 2 * t * c * np.array([side * bow, 15, 47])
                    path.append(p)
                lock(path, rng.uniform(0.08, 0.93))
    if female:
        # The reference part is on camera right. Mirror the guides and their
        # supporting surface together, keeping outward normals on the cap.
        def sweep(points):
            # The two profiles in the turntable are asymmetric. At frame
            # 110 the temple clears the eye, at 323 the opposite fringe
            # covers the brow. Apply the same turn to roots and free ends.
            x, y, z = points.T
            side = np.clip((-x - 8) / 42, 0, 1)
            side *= side * (3 - 2 * side)
            front = np.clip((z + 5) / 99, 0, 1)
            fall = np.exp(-(((y + 24) / 77) ** 4))
            # A short fringe sweeps past the outer brow and then curves
            # back towards the ear. A symmetric part hides both eyes in profile.
            fringe = ease((x - 7) / 44) * np.exp(-(((y + 56) / 51) ** 2))
            turn = 0.34 * side * front * fall - 0.14 * fringe * front
            depth = z * np.cos(turn) + x * np.sin(turn)
            width = x * np.cos(turn) - z * np.sin(turn)
            shape = np.exp(-(((y + 30) / 83) ** 2))
            tuck = np.clip((y + 114) / 31, 0, 1) * np.clip((40 - y) / 56, 0, 1)
            width *= 1 - 0.075 * shape - (0.105 * side + 0.155 * fringe) * front * tuck
            depth += (4 - 10 * side) * shape * front
            depth += 13 * np.clip((-z - 24) / 84, 0, 1)
            taper = np.clip((-y - 42) / 80, 0, 1)
            curl = taper * taper * (3 - 2 * taper)
            width *= 1 - 0.115 * curl * front
            depth += (15 - 5 * side) * curl * front
            hem = y + curl * (10 - 4 * front + 0.5 * np.sin(x * 0.18 + z * 0.04))
            return np.column_stack((-width, hem, depth))

        # Strands cross the boundary of the undercoat in profile. Keeping a
        # range of lengths leaves the temple visible through the fine ends.
        for side in (-1, 1):
            for _ in range(54):
                phase = rng.uniform(-0.06, 0.11)
                reach = rng.uniform(0.42, 0.98)
                inset = rng.uniform(-2, 5)
                drop = rng.uniform(-7, 8)
                points = []
                for t in np.linspace(0, reach, 22):
                    angle = side * (0.56 + 0.47 * t + phase)
                    p = cap(angle, 0.56 + 0.43 * t)
                    p[0] -= side * inset * t
                    p[1] += drop * t
                    p[2] += inset * math.sin(t * math.pi)
                    points.append(p)
                lock(points, rng.uniform(0.08, 0.55))

        vertices = sweep((np.asarray(vertices) - offset) * 1000) * 0.001 + offset
        faces = np.asarray(faces)[:, ::-1]
        guides = [(sweep(path), width, seed) for path, width, seed in guides]
        # Shorter inner layers lie behind the earlobe and curl against
        # the neck. Loose ends do not share a single silhouette or length.
        for sign in [-1, 1]:
            for _ in range(184):
                layer = rng.random()
                bend = rng.uniform(-6, 7)
                u = np.linspace(0, 1, 18)
                path = np.array(
                    [
                        [sign * (68 + 8 * layer), 33, 46 + bend],
                        [sign * (73 + 11 * layer), -21, 26 + bend],
                        [sign * (73 + 12 * layer), -94, 12 + 24 * layer],
                        [sign * (34 + 25 * layer), -116 + rng.uniform(-9, 9), 43 + 18 * layer + bend],
                    ]
                )
                v = 1 - u
                basis = np.column_stack([v**3, 3 * u * v**2, 3 * u**2 * v, u**3])
                guides.append((basis @ path, rng.uniform(0.29, 1.59), rng.random()))
    vertices = offset + settle((np.asarray(vertices) - offset) * 1000, female) * 0.001
    guides = [(settle(path, female), width, seed) for path, width, seed in guides]
    groom_rng = np.random.default_rng(341 if female else 982 if crew else 457)
    hairline(guides, scalp, offset, female, groom_rng)
    if female:
        # Cross the joins between neighbouring locks from the crown to the
        # nape. Never extrude the already folded inner rows around the chin.
        surface = vertices.reshape(-1, 193, 3)[:37]
        t = np.linspace(0, 1, 21)
        for i in range(476):
            phase = groom_rng.uniform(-np.pi, np.pi)
            angle = (i + groom_rng.random()) * 141 / 476 + 26
            sweep = np.sin(angle * 0.31 + 5 * t) + 0.52 * np.sin(angle * 0.53 - 7 * t)
            col = angle + groom_rng.uniform(1.5, 6) * np.sin(4 * t + phase) + 2.1 * sweep
            row = 1.5 + t * groom_rng.uniform(30, 34.49)
            path = (sample_surface(surface, col, row) - offset) * 1000
            normal = unit(path - [0, 15, 7])
            lift = groom_rng.uniform(0.5, 4.4) * np.sin(t * np.pi) + 0.87 * np.sin(8 * t + phase)
            lift += 1.6 * sweep * np.sin(t * np.pi)
            flyaway = abs(phase) > 2.95
            if flyaway:
                lift += 4.5 * np.sin(t * np.pi) ** 2
            path += normal * lift[:, None]
            spread = groom_rng.uniform(0.62, 2.8)
            guides.append((path, 0.21 if flyaway else spread, groom_rng.random()))
        # Let a thin inner layer follow the cheek down past the ear.
        # Extending the thick temple locks would cover the outer eye.
        t = np.linspace(0, 1, 24)[:, None]
        s = 1 - t
        for side in (-1, 1):
            for _ in range(129):
                u, phase = groom_rng.random(2)
                start = np.array([side * (42 + 11 * u), 67 - 9 * u, 77 - 18 * u])
                outer = np.array([side * (78 + 7 * u), 23, 72 - 15 * u])
                ear = np.array([side * (75 + 7 * u), -50, 48 - 18 * u])
                end = np.array([side * (56.5 + 12 * u), -74 - 31 * phase, 23 + 12 * u])
                path = s**3 * start + 3 * s**2 * t * outer + 3 * s * t**2 * ear + t**3 * end
                path[:, 2] += 4 * np.sin(t[:, 0] * 6 + 6 * phase)
                guides.append((path, groom_rng.uniform(0.28, 1.32), phase))
        vertices = shape_bob((vertices - offset) * 1000) * 0.001 + offset
        guides = [(shape_bob(path), width, seed) for path, width, seed in guides]
    if role == "AnchorM":
        vertices = main_crown((vertices - offset) * 1000) * 0.001 + offset
        guides = [(main_crown(path), width, seed) for path, width, seed in guides]
        main_guides(guides, groom_rng)
    if crew:
        vertices = crew_crown((vertices - offset) * 1000) * 0.001 + offset
        guides = [(crew_crown(path), width, seed) for path, width, seed in guides]
        crew_guides(guides, groom_rng)
        sideburn_guides(guides, groom_rng)
    cap_mesh = Mesh(f"{role}_Hair", location=joint)
    undercoat = fit_undercoat(vertices, scalp, offset[1], female)
    cap_mesh.add(
        undercoat, faces, "HairF" if female else "HairM", uvs, normal=comb_normals(undercoat, faces, offset[1])
    )
    add_locks(cap_mesh, role, undercoat, guides, offset[1], scalp)
    # Short overlapping hairs cover the seam even when the head bows.
    # Their follicles are spread across the same part as the backing.
    seam = undercoat.reshape(-1, 193 if female else 145, 3)[1]
    t = np.linspace(0, 1, 16)
    for i in range(184):
        sign = 1 if i % 2 else -1
        root = (seam[groom_rng.integers(len(seam))] - offset) * 1000
        bow = groom_rng.uniform(0.5, 1.7) * np.sin(t * math.pi)
        x = sign * (groom_rng.uniform(24, 43) * t - groom_rng.uniform(2, 11))
        y = bow + groom_rng.uniform(-1.9, 0.8) - (x**2 / 145)
        z = groom_rng.uniform(-10, 7) * t + groom_rng.normal(0, 4)
        guide = root + np.column_stack((x, y, z))
        if female:
            guide[:, 1] -= 0.8 + 0.6 * bow
            guide[:, 2] -= 4 * t
        else:
            # 分け目の直上で止まる短い毛に、反対側に倒れる細い束を混ぜる。
            curl = np.sin(np.pi * t) * np.sin(5 * t + i * 2.38)
            guide[:, 1] += 3.8 * curl
            guide[:, 2] += 4.7 * curl
        guides.append((guide, groom_rng.uniform(0.45, 0.84), groom_rng.random()))
    if female:
        jaw_wisps(guides, groom_rng)
        baby_hairs(guides, undercoat, offset, groom_rng)
        temple_wisps(guides, groom_rng)
        cheek_wisps(guides, np.random.default_rng(71))
    strands = Mesh(f"{role}_Strands", location=joint)
    rooted = attach_guides(guides, scalp, offset)
    if female:
        # The fine nape hairs follow the finished fold, so applying the
        # main curl twice would bury them back inside the lining.
        curled = ((comb_bob(path, seed), width, seed) for path, width, seed in rooted)
        tips = list(nape_wisps(undercoat, offset, groom_rng))
        rooted = chain(curled, attach_guides(tips, scalp, offset))
    for path, width, seed in rooted:
        if crew:
            # Avoid sharp corners where the pinned roots meet the lifted
            # locks. Preserve the exact follicle and free end coordinates.
            path[1:-1] = gaussian_filter1d(path, 0.81, axis=0)[1:-1]
        if not female:
            # 正面から耳の後ろを見たとき、外周の長い線分が直線のまま空中を横切る。
            # 側頭部で曲がる区間だけ当たり判定前のサンプルを補う。
            x, y, z = ((path[:-1] + path[1:]) / 2).T
            near = (abs(x) > 58) & (y > -24) & (y < 33) & (abs(z + 17) < 45)
            length = np.linalg.norm(np.diff(path, axis=0), axis=1)
            refine = np.flatnonzero(near & (length > 7.5))
            if refine.size:
                t = np.arange(len(path))
                samples = [
                    np.arange(1, count) / count + i for i, count in zip(refine, np.ceil(length[refine] / 7.5))
                ]
                path = CubicSpline(t, path)(np.sort(np.concatenate([t, *samples])))
        rows = len(path)
        direction = np.repeat(unit(np.gradient(path, axis=0)), 2, axis=0)
        points = np.repeat(path, 2, axis=0) * 0.001 + offset
        uv = np.column_stack((np.tile([-1.0, 1.0], rows), np.repeat(np.linspace(0, 1, rows), 2)))
        spread = min(0.006, max(0.00018, width * 0.001))
        params = np.tile([seed, spread], (rows * 2, 1))
        strands.add(points, faces_for_grid(rows, 2), "Fibers", uv, params, normal=direction)
    if not female:
        fit_short_hair(head, offset, crew, cap_mesh, strands)
    trim_fibers(strands)
    return cap_mesh, strands
