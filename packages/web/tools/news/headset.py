"""Single-ear intercom, belt pack and crew pass for the floor director."""

import numpy as np
from geometry import Mesh, curve, unit
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree


def local(mesh, mm):
    # Small hardware is dimensioned in millimetres around the same pivot
    # as the GNM head. The AD rig lowers this pivot after binding.
    return mesh.origin + np.asarray(mm) * 0.001


def headband(mesh):
    # HairContact and the groom in hair.py stop at this inner ellipse.
    # A circular tube leaves a gap at the crown and a line across the hair.
    arc = np.linspace(0, np.pi - np.arcsin(20 / 116), 65)
    c, s = np.cos(arc), np.sin(arc)
    temple = np.maximum(0, (-c - 0.86) / 0.14) ** 2
    base = np.column_stack((86 * c, 131 + 116 * s, 8 + 8 * temple))
    normal = unit(np.column_stack((c / 86, s / 116, np.zeros_like(c))))
    taper = np.minimum(1.17, 0.70 + 0.83 * s)
    loft = 1.14 + 1.12 * np.minimum(1, 2.45 * s)
    profile = [
        (0, -7),
        (0, 7),
        (0.5, 8.6),
        (1.6, 9.2),
        (3.8, 9.2),
        (5.2, 8.4),
        (5.7, 6),
        (5.9, 0),
        (5.7, -6),
        (5.2, -8.4),
        (3.8, -9.2),
        (1.6, -9.2),
        (0.5, -8.6),
    ]
    surface = []
    for height, width in profile:
        line = base + normal * (height * loft[:, None])
        line[:, 2] += width * taper
        surface.append(line)
    mesh.surface(local(mesh, np.stack(surface, axis=1)), "Headset", closed=True)
    for side in (-1, 1):
        line = base + normal * (4.1 * loft[:, None])
        line[:, 2] += side * 9.28 * taper
        mesh.tube(local(mesh, line), 0.00079, "Clip", 8)

    # The counter-pad sits forward of the temple, clear of the bare helix.
    # A small rigid ball here looks like a second plug on the ear.
    angle = np.arange(36) * 2 * np.pi / 36
    contour = np.column_stack(
        (13.8 * np.cos(angle) + 1.2 * np.sin(angle), 19.5 * np.sin(angle) - 1.7 * np.cos(angle))
    )

    def temple_pad(profile, material):
        layers = []
        for depth, radius in profile:
            face = [151, 15] + contour * radius
            x = -depth - 0.075 * (face[:, 1] - 15)
            layers.append(np.column_stack((x, face)))
        mesh.surface(local(mesh, layers), material, closed=True, flip=True)

    temple_pad(
        [
            (83.1, 0.008),
            (83, 0.21),
            (82.9, 0.42),
            (82.9, 0.6),
            (83.3, 0.82),
            (84.5, 0.94),
            (87, 1),
            (92.4, 1),
            (94.3, 0.95),
            (95.3, 0.84),
            (95.3, 0.02),
        ],
        "EarPad",
    )
    temple_pad([(94.5, 0.90), (95.9, 0.88), (97, 0.81), (98.5, 0.6), (99.8, 0.01)], "Headset")
    mesh.tube(local(mesh, [[-99.2, 151, 15], [-100.3, 151, 15]]), 0.0036, "Clip", 16)
    mesh.tube(local(mesh, [[-100, 151, 15], [-100.8, 151, 15]]), 0.0026, "Radio", 16)


def contact_envelope(head, cap, yz):
    # Estimate the lateral envelope through the helix and temple. Projecting
    # only onto the nearest vertex can pull the pad into the ear canal.
    layers = [head.parts["Face"][0][0]["POSITION"]]
    layers.extend(part["POSITION"] for sections in cap.parts.values() for part, _ in sections)
    samples = np.concatenate(layers) * 1000
    lateral = samples[samples[:, 0] > 47]
    distances, indices = cKDTree(lateral[:, 1:]).query(yz, k=32)
    support = np.max(lateral[indices, 0] - 0.081 * distances**2, axis=-1)
    return np.maximum(support, gaussian_filter1d(support, 2, axis=-1, mode="wrap"))


def earpiece(mesh, head, cap):
    angle = np.arange(60) * 2 * np.pi / 60
    c, s = np.cos(angle), np.sin(angle)
    contour = np.column_stack((36.2 * c + 2 * s, 27 * s - 4.4 * c))
    centre = np.array([102.5, 1.5])

    # A recessed acoustic cavity clears the ear. Let the annular cushion
    # conform to the outer ridge; its hard backing must stay rigid.
    radii = np.array([0.33, 0.47, 0.58, 0.68, 0.79, 0.90, 0.973, 1, 0.993, 0.928, 0.82])
    yz = centre + radii[:, None, None] * contour
    support = contact_envelope(head, cap, yz)
    tilt = (yz[:, :, 0] - centre[0]) * 0.075 - (yz[:, :, 1] - centre[1]) * 0.29
    contact = np.maximum(support + 0.84, 81.4 + tilt)
    spacing = np.array([10, 6, 2, 0, 0, 1, 3, 6, 10, 13, 15])[:, None]
    foam = np.maximum(contact, gaussian_filter1d(contact, 1, axis=0)) + spacing
    seat = 100.2 + tilt * 0.43
    blend = np.array([1, 0.36, 0, 0, 0, 0, 0, 0.19, 0.60, 0.89, 1])[:, None]
    x = foam + blend * (seat - foam)
    # Soft leather puckers where it turns under the injection-moulded shell.
    x += (0.2 * np.sin(23 * angle) + 0.13 * np.cos(17 * angle)) * np.maximum(radii[:, None] - 0.70, 0) * 3
    mesh.surface(local(mesh, np.dstack([x, yz])), "EarPad", closed=True)

    def housing(profile, material):
        layers = []
        for depth, radius in profile:
            outline = centre + contour * radius
            x = depth + (outline[:, 0] - centre[0]) * 0.035 - (outline[:, 1] - centre[1]) * 0.12
            layers.append(np.column_stack((x, outline)))
        mesh.surface(local(mesh, layers), material, closed=True)

    housing([(96, 0.007), (96, 0.7), (98, 0.91), (99, 0.93), (101, 0.93), (102, 0.92)], "Headset")
    housing([(101, 0.918), (102.8, 0.925), (103.6, 0.905)], "Clip")
    housing(
        [
            (103, 0.90),
            (105, 0.91),
            (107, 0.89),
            (111, 0.80),
            (114, 0.63),
            (114.8, 0.58),
            (114.6, 0.54),
            (113.6, 0.52),
            (113.6, 0.01),
        ],
        "Headset",
    )
    housing([(113.7, 0.528), (114.9, 0.514), (115.9, 0.44), (116.5, 0.29), (116.9, 0.001)], "Radio")

    # Two slider rails sit in a sleeve at the top of the swivel.
    for z in (2, 11):
        guide = curve([[88, 157, z], [94, 142, z], [101, 132, z]], 8)
        mesh.tube(local(mesh, guide), 0.0015, "Clip", 8)
    mesh.ellipsoid(local(mesh, [99.8, 134, 6]), [0.006, 0.0064, 0.011], "Headset", 16, 8)
    mesh.tube(local(mesh, [[103, 134, 6], [107, 134, 6]]), 0.0035, "Clip", 14)
    mesh.tube(local(mesh, [[106.6, 134, 6], [107.7, 134, 6]]), 0.0022, "Radio", 12)


def microphone(mesh):
    # A metal pivot, flexible gooseneck and foam windshield, all in the
    # head frame so a lip or cheek expression cannot drag the boom.
    mesh.tube(local(mesh, [[101, 95, 19], [109, 95, 19], [111, 95, 19]]), [0.008, 0.008, 0.0067], "Headset", 18)
    mesh.tube(local(mesh, [[110, 95, 19], [112, 95, 19]]), 0.0047, "Clip", 18)
    mesh.tube(local(mesh, [[111.3, 95, 19], [112.8, 95, 19]]), 0.0034, "Headset", 18)
    path = curve(
        [[106, 95, 20], [103, 83, 42], [96, 70, 68], [82, 60, 91], [73, 49.5, 112], [60, 42.8, 123]], 48
    )
    mesh.tube(local(mesh, path), 0.00195, "Headset", 12)
    mesh.tube(local(mesh, path[:8]), np.linspace(0.0038, 0.0027, 8), "Radio")
    mesh.tube(local(mesh, path[6:8]), 0.00295, "Clip")
    mesh.tube(local(mesh, path[-7:]), np.linspace(0.0025, 0.0031, 7), "Clip")
    for index in range(9, 17, 2):
        mesh.tube(local(mesh, path[index : index + 2]), 0.00228, "Radio", 10)
    axis = unit(path[-1] - path[-2])
    profile = [(-6, 2), (-5, 4.2), (-3.2, 5.7), (0, 6.1), (6.2, 6), (11, 5), (13.5, 3.5), (14.5, 1.2)]
    distance, radius = np.array(profile).T
    tube = path[-1] + distance[:, None] * axis
    mesh.tube(local(mesh, tube), radius * 0.00091, "Mic", 24)


def rounded_case(mesh, frame, size, radius, bevel, material, printed=False):
    # Straight sides and a small bevel in depth leave a flat print surface.
    x, y, z = np.asarray(size) * 0.5
    corners = [((x - radius) * a, (y - radius) * b) for a, b in ((1, 1), (-1, 1), (-1, -1), (1, -1))]
    angles = (np.arange(4)[:, None] + np.linspace(0, 1, 6)) * np.pi / 2
    outline = np.stack([np.cos(angles), np.sin(angles)], axis=2)
    loops = []
    for h, inset in [
        (-z, bevel),
        (-z + 0.34 * bevel, 0.28 * bevel),
        (bevel - z, 0),
        (z - bevel, 0),
        (z - 0.34 * bevel, 0.28 * bevel),
        (z, bevel),
    ]:
        contour = (np.array(corners)[:, None] + (radius - inset) * outline).reshape(-1, 2)
        loops.append(np.column_stack((contour, np.full(len(contour), h))))
    uv = np.full((*np.shape(loops)[:2], 2), 0.985) if printed else None
    mesh.surface(frame(loops), material, closed=True, uv=uv)
    sleeve = material == "PassSleeve"
    if sleeve:
        # Narrow moulded seam catches a much smaller highlight than the
        # broad clear sheet. The upper edge stands proud where the card slides in.
        seam = []
        rim = loops[-1]
        for inset, height in [(0.0005, 0), (0.0007, 0.00032), (0.0010, 0.00038), (0.0013, 0)]:
            lip = rim.copy()
            lip[:, :2] *= 1 - inset / np.array([x, y])
            lip[:, 2] += height * (1 + 0.65 * np.maximum(lip[:, 1] / y, 0) ** 4)
            seam.append(lip)
        mesh.surface(frame(seam), material, closed=True, uv=np.full((*np.shape(seam)[:2], 2), 0.0167))
    n = len(contour)
    faces = np.array([(n, j, (j + 1) % n) for j in range(n)])
    for side, loop in [(-1, loops[0]), (1, loops[-1])]:
        points = np.vstack([loop, np.mean(loop, axis=0)])
        tex = None
        if printed:
            front = side == 1
            tex = points[:, :2] / (2 * np.array([x, y])) + 0.5 if front else np.full((len(points), 2), 0.985)
        mesh.add(frame(points), faces[:, ::side], material, tex)


def strap(badge, polo, surface_depth):
    guides = [
        (0.006, 1.201, 0.199),
        (0.026, 1.244, 0.193),
        (0.046, 1.293, 0.178),
        (0.062, 1.349, 0.171),
        (0.070, 1.392, 0.1602),
        (0.073, 1.41375, 0.1193),
        (0.068, 1.4172, 0.078),
        (0.052, 1.4138, 0.038),
        (0.030, 1.405, 0.0205),
        (0, 1.399, 0.014),
    ]
    line = curve(guides + [(-x, y, z) for x, y, z in guides[-2::-1]], 162)
    for p in line:
        on_front = p[2] > 0.14 and p[1] < 1.396
        if on_front:
            clearance = np.interp(p[1], [1.22, 1.27, 1.34, 1.37], [0.0038, 0.0024, 0.0024, 0.0045])
            p[2] = max(p[2], surface_depth(polo, "StaffShirt", p[0], p[1]) + clearance)
    for _ in range(13):
        line[1:-1, 2] = np.maximum(line[1:-1, 2], 0.5 * (line[2:, 2] + line[:-2, 2]))
    # A pointwise maximum against the collar leaves a hard crease where
    # contact ends. Spread bending over the clavicle, then resample the arc.
    y, z = line[:, 1], line[:, 2]
    turn = np.exp(-(((y - 1.379) / 0.019) ** 4)) * (z > 0.145)
    z += turn * (gaussian_filter1d(z, 2) - z + 0.0016)
    line = curve(line, 216)
    # Seat the webbing into the jersey where it turns over the clavicle.
    # Moving the whole loop also moves the transmitter clip at the nape.
    y, z = line[:, 1], line[:, 2]
    clavicle = np.exp(-(((y - 1.395) / 0.015) ** 2) - ((z - 0.159) / 0.031) ** 2)
    crest = np.exp(-(((z - 0.116) / 0.023) ** 2)) * np.clip((y - 1.374) / 0.021, 0, 1)
    rear = np.exp(-(((z - 0.037) / 0.008) ** 2)) * np.clip((z - 0.029) / 0.006, 0, 1)
    roll = np.exp(-(((z - 0.082) / 0.018) ** 2))
    # Leave space for the neck when the head inclines towards the shoulder.
    turn = np.exp(-(((z - 0.077) / 0.018) ** 2)) * np.clip((z - 0.034) / 0.010, 0, 1)
    line[:, 0] += 0.0018 * np.sign(line[:, 0]) * turn
    line[:, 1] -= 0.00055 * roll + 0.00064 * turn + 0.00247 * clavicle + 0.00154 * crest + 0.00043 * rear
    line[:, 2] -= 0.00235 * clavicle + 0.00038 * crest
    tangent = unit(np.gradient(line, axis=0))
    x, y, z = line.T
    shoulder = np.maximum(0, y - 1.38) / 0.04
    normal = np.column_stack((x / 0.24, shoulder, (z - 0.09) / 0.09))
    across = unit(np.cross(tangent, normal))
    normal = unit(np.cross(across, tangent))
    # The outer edge rests on the shoulder but the inner one passes over
    # the binding. Turn the ribbon progressively rather than stretching it.
    chest = np.exp(-(((y - 1.387) / 0.012) ** 2) - ((z - 0.166) / 0.019) ** 2)
    twist = 0.259 * chest - 0.125 * roll + 0.078 * turn
    across = unit(across + twist[:, None] * normal)
    normal = unit(np.cross(across, tangent))
    section = np.array(
        [
            (-5.7, 0.11),
            (-5.35, 0.46),
            (0, 0.67),
            (5.35, 0.46),
            (5.7, 0.11),
            (5.7, -0.19),
            (5.35, -0.51),
            (0, -0.32),
            (-5.35, -0.51),
            (-5.7, -0.19),
        ]
    )
    ribbon = [line + (u * across + v * normal) * 0.001 for u, v in section]
    distance = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    uv = np.stack(np.meshgrid(0.5 + section[:, 0] / 11.4, distance), axis=2)
    woven = np.stack(ribbon, axis=1)
    badge.surface(woven, "Lanyard", closed=True, uv=uv)
    # The ribbon doubles back at the clip. Keep the same distance UV so
    # the selvedge stitches meet around the turn.
    for reverse, end in enumerate((woven[:7], woven[-1:-8:-1])):
        fold = end.copy()
        fold[:, :, 2] += np.linspace(0.0016, 0.00125, len(fold))[:, None]
        badge.surface(fold, "Lanyard", closed=True, flip=bool(reverse), uv=uv[: len(fold)])

    return woven


def tether(badge, woven):
    # Fold a spring over the blue ribbon at the neckline. A flat pad on
    # the back of a shirt has no edge to catch and moves as the knit stretches.
    i = 93
    dock = 0.5 * (woven[i, 2] + woven[i, 7])
    along = unit(woven[i - 1, 2] - woven[i + 1, 2])
    across = unit(woven[i, 0] - woven[i, 4])
    outside = unit(np.cross(across, along))
    axes = np.stack((np.cross(along, outside), along, outside))

    def base(points):
        return np.asarray(points) @ axes + dock

    leaf = np.array(
        [
            [4.8, 1.55],
            [6.1, 1.55],
            [6.6, 1.25],
            [6.8, 0.65],
            [6.8, -0.7],
            [6.6, -1.15],
            [6.0, -1.35],
            [2.5, -1.2],
            [-2, -1.2],
            [-5.3, -1.35],
        ]
    )
    edge = []
    for y, thickness in [(-4.5, -0.25), (4.5, -0.25), (4.5, 0.25), (-4.5, 0.25)]:
        section = np.column_stack([leaf[:, 0], np.full(len(leaf), y), leaf[:, 1]])
        direction = unit(np.gradient(leaf, axis=0))
        section[:, [0, 2]] += direction[:, ::-1] * [-thickness, thickness]
        edge.append(section)
    badge.surface(base(np.stack(edge, axis=1) * 0.001), "CableClip", closed=True)

    def face(points):
        return base(np.asarray(points) + [0, 0, 0.00164])

    rounded_case(badge, face, (0.012, 0.009, 0.0011), 0.0019, 0.00035, "CableClip")
    angle = np.linspace(0, np.pi, 13)
    x = 0.0035 * np.cos(angle)
    z = 0.00483 + 0.00325 * np.sin(angle)
    for side in (-0.0017, 0.0017):
        arc = np.column_stack([x, np.full(len(x), side), z])
        arch = np.vstack([[x[0], side, 0.0017], arc, [x[-1], side, 0.0017]])
        badge.tube(base(arch), 0.00092, "CableClip", 7)
    return base([[0, -0.006, 0.00483], [0, 0, 0.00483], [0, 0.006, 0.00483]])


def staff_pass(body, polo, surface_depth):
    badge = body.layer("Pass")
    woven = strap(badge, polo, surface_depth)
    guide = tether(badge, woven)
    # The sleeve and swivel hang from the ends of the ribbon.
    theta = np.linspace(0, 2 * np.pi, 25)
    buckle = np.column_stack(
        [0.011 * np.cos(theta), 1.201 + 0.0065 * np.sin(theta), np.full_like(theta, 0.199)]
    )
    badge.tube(buckle, 0.00125, "Clip", 8, caps=False)
    # Crimp the two ends of the strap over the same steel ring.
    for side in (-1, 1):
        x = side * 0.0076
        rot = np.arctan2(side * 20, 43)
        c, s = np.cos(rot), np.sin(rot)
        basis = np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])
        badge.box(
            (0, 0, 0),
            (0.0122, 0.0078, 0.0059),
            "Radio",
            lambda p, axes=basis, end=x: p @ axes + [end, 1.204, 0.1999],
        )
        badge.tube([(x, 1.204, 0.2023), (x, 1.204, 0.2035)], 0.00127, "Clip", 10)
    badge.tube([(0, 1.188, 0.199), (0, 1.197, 0.199)], 0.003, "Clip", 10)

    def clasp(points):
        return np.asarray(points) + [0, 1.184, 0.199]

    rounded_case(badge, clasp, (0.014, 0.014, 0.005), 0.0019, 0.0008, "Clip")
    badge.tube([(0, 1.186, 0.201), (0, 1.186, 0.2027)], 0.0023, "Radio", 12)

    def laminate(points):
        x, y, z = np.moveaxis(np.asarray(points), -1, 0)
        return np.stack(
            (
                x + y * 0.034 - 0.0016,
                1.136 + y - x * 0.034,
                0.196 + z + y * 0.06 + 0.00065 * (x / 0.035) ** 2,
            ),
            axis=-1,
        )

    # 表の印刷を透明なケースに直接載せると、裏から見たとき中身が透ける。
    # 前後のフィルムと台紙の間に 0.45 mm ずつ空け、縁だけを透かす。
    rounded_case(badge, laminate, (0.064, 0.092, 0.0005), 0.0016, 0.00012, "PassCard", printed=True)
    rounded_case(badge, laminate, (0.070, 0.098, 0.0014), 0.004, 0.00046, "PassSleeve", printed=True)
    return badge, guide


def waist_belt(radio, polo):
    # Wrap the equipment belt over the knit, rather than hanging a short
    # loop through the hem. Use the same grid on both layers so that the
    # runtime can carry each part of the belt with the fabric beneath it.
    fabric = polo.parts["StaffShirt"][0][0]["POSITION"].reshape(-1, 80, 3)
    ribbon, texture = [], []
    # The flat spring pinches only the layers directly beneath its jaws.
    pinch = np.exp(-(((np.arange(fabric.shape[1]) - 26) / 2) ** 4))
    # The raised end and its keeper must keep the same pins as the
    # webbing. Extra ribs at each turn keep the edges crisp under load.
    columns, shift, relief = [], [], []
    for i in range(fabric.shape[1]):
        profile = [(0, 2.3 if 2 <= i <= 9 else 0)]
        if i == 5:
            profile = [(-5.7, 2.3), (-5.4, 4.4), (-4.6, 5.3), (4.6, 5.3), (5.4, 4.4), (5.7, 2.3)]
        elif i == 10:
            profile = [(-1.4, 4.2), (-0.4, 4.35), (0.3, 3.6), (0.65, 0.5), (1.2, 0)]
        for offset, height in profile:
            columns.append(i)
            shift.append(offset * 0.001)
            relief.append(height * 0.001)
    shift, relief = np.asarray(shift), np.asarray(relief)
    for row, thickness, rise in [
        (3, 0.0035, 0),
        (3, 0.0055, 0.0015),
        (4, 0.0057, 0),
        (5, 0.0057, 0),
        (6, 0.0057, 0),
        (7, 0.0055, -0.0015),
        (7, 0.0035, 0),
        (7, 0.0017, -0.0015),
        (6, 0.0017, 0),
        (5, 0.0017, 0),
        (4, 0.0017, 0),
        (3, 0.0017, 0.0015),
        (3, 0.0035, 0),
    ]:
        band = fabric[row]
        along = np.roll(band, -1, axis=0) - np.roll(band, 1, axis=0)
        outward = unit(np.cross(along, [0, 1, 0]))
        bevel = thickness == 0.0035
        lift = thickness + pinch * (0.0011 if bevel else max(0, 0.00355 - thickness))
        face = np.clip((thickness - 0.0017) / 0.0038, 0, 1)
        depth = lift[columns] + face * relief
        rake = shift + (np.asarray(columns) == 10) * (row - 5) * 0.00094
        points = band[columns] + outward[columns] * depth[:, None] + unit(along[columns]) * rake[:, None]
        ribbon.append(points + [0, rise, 0])
        u = np.asarray(columns) / len(band)
        texture.append(np.column_stack((u, np.full(len(u), (row - 3) * 0.25 + rise / 0.040))))
    radio.surface(np.stack(ribbon), "Belt", closed=True, uv=np.stack(texture))
    center = fabric[5, 1]
    axis = unit((fabric[5, 3] - fabric[5, -1]) * [1, 0, 1])
    front = np.cross(axis, [0, 1, 0])

    def buckle(points):
        return np.asarray(points) @ np.stack((axis, [0, 1, 0], front)) + center + front * 0.0088

    rounded_case(radio, buckle, (0.050, 0.037, 0.0055), 0.005, 0.001, "Buckle")
    for x in (-0.018, 0.018):
        radio.box((x, 0, 0.0034), (0.0018, 0.022, 0.0018), "Buckle", buckle)
    radio.box((0, 0, 0.0036), (0.020, 0.014, 0.002), "Buckle", buckle)


def belt_pack(body, polo, guide):
    radio = body.layer("Radio")
    waist_belt(radio, polo)
    # Behind the left hip, the lead can follow the near shoulder and the
    # push-to-talk button remains accessible without reaching behind.
    yaw, tilt = np.deg2rad([-55, 2])
    c, s, u, v = np.cos(yaw), np.sin(yaw), np.cos(tilt), np.sin(tilt)
    axes = np.array([[c, 0, -s], [s * v, u, c * v], [s * u, -v, c * u]])

    def frame(points):
        return np.asarray(points) @ axes + [0.14175, 0.8954, -0.01328]

    def panel(points):
        return frame(np.asarray(points) * [-1, 1, -1] + [0, 0.024, -0.0183])

    def rod(x, z, y, radii, material, sides=14):
        line = [(x, h, z) for h in y]
        radio.tube(frame(line), radii, material, sides)

    rounded_case(radio, frame, (0.061, 0.101, 0.034), 0.010, 0.004, "Radio")
    rounded_case(radio, panel, (0.044, 0.019, 0.0036), 0.0029, 0.0013, "RadioPanel", printed=True)

    # Fold a thin spring around the outer edge, with a return leaf on
    # the shirt side of the belt and a steel hinge against the housing.
    profile = np.array(
        [
            [0.030, 0.015],
            [0.038, 0.0175],
            [0.042, 0.0185],
            [0.052, 0.0183],
            [0.055, 0.0185],
            [0.0575, 0.0193],
            [0.0585, 0.0214],
            [0.0583, 0.0231],
            [0.057, 0.0245],
            [0.054, 0.02506],
            [0.048, 0.02555],
            [0.039, 0.0255],
            [0.032, 0.0256],
            [0.0305, 0.02585],
            [0.029, 0.02515],
        ]
    )
    edges = []
    for x, h in [(-0.0065, -0.00035), (0.0065, -0.00035), (0.0065, 0.00035), (-0.0065, 0.00035)]:
        edges.append(np.column_stack((np.full(len(profile), x), profile[:, 0], profile[:, 1] + h)))
    radio.surface(frame(np.stack(edges, axis=1)), "IntercomMount", closed=True)
    radio.tube(frame([(-0.014, 0.042, 0.017), (0.014, 0.042, 0.017)]), 0.00265, "IntercomMount", 12)
    radio.tube(frame([(-0.015, 0.042, 0.017), (0.015, 0.042, 0.017)]), 0.0019, "IntercomMount", 10)

    # Graduated speaker slots, sealed push-to-talk, channel and volume keys.
    for index, y in enumerate(np.linspace(-0.032, -0.013, 6)):
        length = 0.042 - (index - 2.5) ** 2 * 0.0012
        radio.box((0, y, -0.017), (length, 0.0021, 0.0013), "Mic", frame)
        radio.box((0, y - 0.0012, -0.017), (length, 0.0008, 0.0018), "Radio", frame)
    for x in (-0.016, 0, 0.016):
        radio.box((x, 0.003, -0.017), (0.012, 0.008, 0.0042), "EarPad", frame)
    for x in (-0.016, 0.016):
        radio.box((x, 0.003, -0.0192), (0.005, 0.001, 0.0007), "Clip", frame)
    radio.box((-0.016, 0.003, -0.0192), (0.001, 0.005, 0.0007), "Clip", frame)
    radio.tube(frame([(0, 0.003, -0.019), (0, 0.003, -0.0197)]), 0.0014, "Clip", 10)
    radio.box((0.029, 0.012, 0.0), (0.005, 0.035, 0.015), "EarPad", frame)
    for y in np.linspace(0.002, 0.022, 6):
        radio.box((0.0315, y, 0), (0.0015, 0.0013, 0.013), "EarPad", frame)
    rod(-0.019, 0, [0.048, 0.054, 0.061, 0.112, 0.116], [0.008, 0.008, 0.005, 0.003, 0.002], "EarPad")
    rod(0.019, 0, [0.048, 0.054], 0.008, "Clip")
    rod(0.019, 0, [0.054, 0.066, 0.068], [0.009, 0.009, 0.007], "Radio")
    for angle in np.arange(12) * np.pi / 6:
        rod(0.019 + np.sin(angle) * 0.009, np.cos(angle) * 0.009, [0.055, 0.066], 0.0008, "Radio", 6)
    radio.box((0.019, 0.068, -0.004), (0.0015, 0.001, 0.005), "Clip", frame)
    rod(0, 0, [0.048, 0.057], 0.006, "Clip")
    rod(0, 0, [0.056, 0.064, 0.072], [0.005, 0.005, 0.0028], "EarPad")
    lead = curve(
        [
            frame([0, 0.071, 0]),
            frame([0, 0.084, 0.003]),
            [0.133, 0.994, -0.002],
            [0.124, 1.005, -0.0013],
            [0.107, 1.024, -0.014],
            [0.095, 1.048, -0.020],
            [0.086, 1.098, -0.026],
            [0.084, 1.176, -0.033],
            [0.068, 1.252, -0.0395],
            [0.047, 1.303, -0.026],
            [0.030, 1.348, -0.010],
            [0.023, 1.383, -0.0014],
            [0.023, 1.399, 0.0085],
            *guide,
            [0.060, 1.423, 0.0305],
            [0.078, 1.437, 0.0325],
            [0.092, 1.456, 0.041],
            [0.094, 1.505, 0.050],
            [0.098, 1.529, 0.070],
        ],
        128,
    )
    radio.tube(lead, 0.00165, "Headset", 8)
    return radio


def equipment(body, polo, head, cap, surface_depth):
    band = Mesh("AD_Headset", body.joint)
    headband(band)
    earpiece(band, head, cap)
    band.tube(local(band, [[102, 82, -12], [101, 79, -16], [98, 74, -25]]), [0.0049, 0.004, 0.0026], "Radio")
    boom = Mesh("AD_Microphone", body.joint)
    microphone(boom)
    badge, guide = staff_pass(body, polo, surface_depth)
    return band, boom, badge, belt_pack(body, polo, guide)
