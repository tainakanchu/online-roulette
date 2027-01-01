"""Fujisawa's fitted costume, measured on the front, side and back of the turntable."""

import numpy as np
from geometry import grid, unit
from scipy.interpolate import PchipInterpolator
from scipy.spatial import Delaunay


def ease(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def sew_sleeves(top, shirt, bodice, lining):
    def edge(panel, rim):
        u, v = rim.astype(int).T
        a, b = (rim - rim.astype(int)).T[:, :, None]
        low = (1 - a) * panel[v, u] + a * panel[v, u + 1]
        high = (1 - a) * panel[v + 1, u] + a * panel[v + 1, u + 1]
        return low * (1 - b) + high * b

    def dense(values):
        rings = values.reshape(57, 36, -1)
        mid = (np.roll(rings, -1, axis=1) + rings) * 0.5
        return np.stack((rings, mid), axis=2).reshape(57, 72, -1)

    rows, cols = bodice.shape[:2]
    positions = [bodice.reshape(-1, 3)]
    contacts = [lining.reshape(-1, 4)]
    texcoords = [np.zeros((rows * cols, 2))]
    cut = [np.zeros((rows * cols, 4))]
    cells = grid(rows, cols, True).reshape(rows - 1, cols, 6)
    keep = np.ones((rows - 1, cols), dtype=bool)
    faces = []
    # Cut each ellipse in the flat (angle, height) grid before draping the
    # sleeve. Welding two closed tubes leaves a second layer under the arm.
    for source, _ in shirt.parts["BlouseSleeve"]:
        side = np.sign(source["POSITION"][0, 0])
        center = cols // 4 if side > 0 else 3 * cols // 4
        phi = np.arange(72) * (2 * np.pi / 72)
        phase = side * phi - np.pi / 18
        radii = np.array([18.5, 17.5])
        origin = np.array([center, 57.8])
        rim = origin - radii * np.column_stack((side * np.cos(phase), np.sin(phase)))
        # Leave a full stitch allowance between the existing grid and the
        # first sleeve ring. Both are boundaries of the same triangulation.
        keep[37:77, center - 22 : center + 22] = False
        patch = np.mgrid[center - 22 : center + 23, 37:78].reshape(2, -1).T
        patch = patch[np.linalg.norm((patch - origin) / radii, axis=1) > 1.057]
        triangles = Delaunay(np.vstack((patch, rim))).simplices
        outside = np.any(triangles < len(patch), axis=1)
        offset = sum(map(len, positions))
        ids = np.r_[patch[:, 1] * cols + patch[:, 0], offset + np.arange(72)]
        faces.append(ids[triangles[outside]])
        faces.append(grid(57, 72, True) + offset)

        sleeve = dense(source["POSITION"]) + top.origin
        contact = dense(source["_CONTACT"])
        t = np.arange(57)[:, None] / 56
        blend = ease(0, 14, 56 * t)
        # The first row belongs to both patterns. The following rows carry
        # the original UVs so the elbow and cuff retain their joint stations.
        join = edge(bodice, rim)
        along = np.minimum(1, np.arange(14)[:, None, None] / 14)
        sleeve[:14] = join + along * (sleeve[14] - join)
        sleeve[:14, :, 0] += side * 0.025 * np.sin(np.pi * along[:, :, 0])
        contact = edge(lining, rim) * (1 - blend[:, :, None]) + contact * blend[:, :, None]
        contact[:, :, :3] = unit(contact[:, :, :3])
        positions.append(sleeve.reshape(-1, 3))
        contacts.append(contact.reshape(-1, 4))
        texcoords.append(np.stack(np.broadcast_arrays(phi / (2 * np.pi), t), axis=2).reshape(-1, 2))
        cut.append(
            np.stack(np.broadcast_arrays(blend, side, np.cos(phase), np.sin(phase)), axis=2).reshape(-1, 4)
        )

    faces.append(cells[keep].reshape(-1, 3))
    used, indices = np.unique(np.vstack(faces), return_inverse=True)
    top.add(
        np.vstack(positions)[used],
        indices.reshape(-1, 3),
        "StudioBlouse",
        uv=np.vstack(texcoords)[used],
        contact=np.vstack(contacts)[used],
    )
    top.parts["StudioBlouse"][-1][0]["_CLOTH"] = np.vstack(cut)[used]


WAIST = 0.837
LENGTH = 0.628


def skirt_section(t, a, folds=0):
    profile = np.array(
        [
            [0, 116, 91, -568],
            [0.004, 117, 92, -568],
            [0.072, 120, 93, -568],
            [0.074, 120, 93, -568],
            [0.078, 119, 92, -568],
            [0.08, 120, 93, -568],
            [0.18, 150, 112, -558],
            [0.32, 165, 126, -561],
            [0.44, 171, 129, -565],
            [0.77, 204, 140, -565],
            [1, 225, 152, -565],
        ]
    )
    width, depth, center = np.moveaxis(PchipInterpolator(profile[:, 0], profile[:, 1:])(t) * 0.001, -1, 0)
    x = np.sin(a) * (width + folds)
    z = center + np.cos(a) * (depth + folds)
    # 帯幅を広げず、インナーの後ろ脇と重なる縫い代だけを逃がす。
    back_dart = np.exp(-(((np.abs(np.sin(a)) - 0.65) / 0.22) ** 2)) * np.maximum(-np.cos(a), 0)
    z -= 0.0045 * back_dart * (1 - ease(0.06, 0.16, t))
    return x, z


def blouse(body, shirt):
    top = body.layer("StudioTop")
    # Height, half breadth, front depth, back depth and centre line, in millimetres.
    # The tucked edge below the band follows its actual inside contour.
    sections = (
        np.array(
            [
                [800, 119, 92, 92, -568],
                [837, 116, 91, 91, -568],
                [851, 131, 103, 101, -569],
                [878, 153, 106, 98, -565],
                [937, 182, 110, 96, -557],
                [977, 193, 116, 96, -556],
                [998, 191, 111, 93, -555],
                [1035, 175, 95, 86, -552],
                [1083, 154, 80, 76, -547],
                [1105, 140, 67, 65, -543],
                [1114, 115, 60, 58, -540],
                [1121, 55, 55, 54, -539],
            ]
        )
        * 0.001
    )
    y = np.linspace(sections[0, 0], sections[-1, 0], 78)[:, None]
    rx, front, back, center = np.moveaxis(PchipInterpolator(sections[:, 0], sections[:, 1:])(y), -1, 0)
    a = np.linspace(0, 2 * np.pi, 144, endpoint=False)
    s, c = np.sin(a), np.cos(a)
    normal = np.stack(np.broadcast_arrays(0.73 * s, np.zeros_like(y), c), axis=-1)
    normal = unit(normal)
    # The pleats radiate out from the stand collar. Alternating deep and shallow
    # folds disappear into the chest instead of continuing down as vertical ribs.
    neck = ease(0.964 + 0.029 * np.sin(7 * a + 0.8), 1.106, y)
    waist = ease(0.999, 0.863, y) * ease(0.825, 0.853, y)
    pinch = 1.02 * np.sin(3 * a) + 0.76 * np.cos(7 * a + 0.2) - 0.39 * np.sin(11 * a - 0.7)
    gather = 29 * a + pinch + (1.2 * np.cos(4 * a + 0.3) - 1.7 * np.sin(2 * a)) * (1 - neck)
    fan = (0.0046 * np.cos(gather) - 0.0013 * np.cos(2 * gather - 0.6)) * neck
    fan *= (0.68 + 0.26 * np.sin(11 * a) + 0.19 * np.cos(5 * a + 1.3)) * (0.78 + 0.22 * np.maximum(c, 0))
    # The waistband traps the excess at a few tucks. In the reference the
    # front creases run towards the armholes, while the back sags between them.
    rise = np.clip((y - 0.83) / 0.17, 0, 1)
    tuck = 15 * a + pinch - 4.6 * rise * np.sin(2 * a)
    slack = waist * (0.0045 * np.cos(tuck) + 0.0028 * np.sin(21 * a + 17 * y))
    slack *= (1 - ease(0.855, 0.927, y)) * (1 + 0.27 * c + 0.21 * np.cos(5 * a))
    # The fabric pools above the waistband, with the longer folds at the
    # sides reaching around the back. Keep the tucked panel itself flat.
    pooling = 0.861 + 0.009 * np.sin(4 * a) - 0.006 * c
    slack += waist * 0.006 * np.exp(-(((y - pooling) / 0.029) ** 2))
    diagonal = (np.abs(s) - 0.34 - 0.61 * rise - 0.056 * s) / (0.062 + 0.079 * rise)
    side = 0.012 * np.exp(-((diagonal - 1.45) ** 2)) - 0.011 * np.exp(-(diagonal**2))
    side += 0.007 * np.exp(-(((s + 0.23 + 0.23 * rise) / 0.13) ** 2) - ((y - 0.861) / 0.021) ** 2)
    across = (y - 0.849 - 0.123 * s**2 - 0.006 * s) / (0.018 + 0.02 * rise)
    sag = 0.011 * np.exp(-(across**2)) - 0.007 * np.exp(-((across - 1.4) ** 2))
    slack += waist * (side * np.maximum(c, 0) + sag * np.maximum(-c, 0))
    # A shallow pair of folds hangs from the armholes. A uniform increase
    # in back depth rounds the torso without leaving any slack in the cloth.
    fall = (y - 0.916 - 0.084 * s**2 - 0.011 * s) / (0.024 + 0.012 * c**2)
    drape = 0.0067 * np.exp(-(fall**2)) - 0.0039 * np.exp(-(((fall - 1.5) / 0.78) ** 2))
    slack += np.maximum(-c, 0) ** 2 * drape
    diagonal = (np.abs(s) - 0.29 - 0.43 * rise + 0.04 * s) / 0.105
    pull = 0.0051 * np.exp(-(diagonal**2)) - 0.0027 * np.exp(-((diagonal - 1.36) ** 2))
    slack += np.maximum(c, 0) * pull * np.exp(-(((y - 0.957) / 0.069) ** 2))
    arm = ease(0.45, 0.99, np.abs(s)) * ease(0.879, 0.98, y) * (1 - ease(1.033, 1.1, y))
    underarm = (c - 0.08 - 0.58 * (1 - rise)) / 0.18
    drag = arm * (0.007 * np.exp(-((underarm - 1.4) ** 2)) - 0.006 * np.exp(-(underarm**2)))
    # Bring the panels in just inside the armhole. Narrowing the entire section
    # would expose the edge of the sleeve where it meets the side seam.
    dart = (np.abs(s) - 0.67 - 0.22 * rise + 0.014 * s) / (0.056 + 0.03 * rise)
    drag -= 0.011 * np.exp(-(dart**2) - ((y - 0.955) / 0.089) ** 2)
    bust = 0.0047 * np.exp(-(((y - 0.978 + 0.006 * s) / 0.049) ** 2)) * np.cos(6 * a - 2.7) * np.maximum(c, 0)
    shell = np.stack(
        (
            rx * s,
            y + waist * (0.0029 * np.sin(8 * a) - 0.003 * c**2),
            center + np.where(c > 0, front, back) * np.sign(c) * np.abs(c) ** 0.85,
        ),
        axis=-1,
    )
    shell += normal * (fan * (1 - 0.82 * ease(1.105, 1.121, y)) + slack + drag + bust)[:, :, None]
    # 胴を細く絞って隠すと、斜め後ろでシャツが体を横切る。
    # 帯裏との隙間を確保し、外へ出る位置からギャザーを戻す。
    u = np.maximum(0, (WAIST - y) / LENGTH)
    band_x, band_z = skirt_section(u, a)
    under = np.stack(np.broadcast_arrays(band_x, y, band_z), axis=2) - 0.0013 * normal
    shell = under + (shell - under) * ease(WAIST - 0.003, WAIST + 0.009, y)[:, :, None]
    # A minimum distance from the GNM torso prevents the wind solver from
    # dragging the loose front through the chest. The tucked edge stays pinned.
    lining = body.torso(y, a, 0.002)
    room = np.sum(normal * (shell - lining), axis=2)
    contact = np.concatenate((normal, np.clip(room, 0, 0.028)[:, :, None]), axis=2)

    # Gathered collar with a folded return, sharing its edge with the neckline.
    profile = (
        np.array(
            [
                [0, 0],
                [1, 1],
                [3, 1],
                [4, 0],
                [6, 1],
                [18, 0],
                [20, 1],
                [22, 0],
                [28, 1],
                [32, 2],
                [33, 1],
                [32, 0],
                [27, -1],
            ]
        )
        * 0.001
    )
    h, r = profile[:, 0, None], profile[:, 1, None]
    # The stand is held flat between two rows of stitching. Only the free
    # return can flare out and slip sideways relative to the gathered neck.
    free = ease(0.019, 0.032, h)
    ridge = np.cos(29 * a + pinch + free * (0.59 * np.sin(5 * a) - 0.38 * np.cos(9 * a)))
    ridge *= 0.72 + 0.24 * np.sin(8 * a - 0.7) + 0.14 * np.cos(13 * a)
    r = r + ridge * (0.00029 + 0.00131 * free)
    # The ruffle opens out around the throat so the jaw can rotate over it.
    r += (0.001 + 0.002 * np.clip(c, 0, 1)) * ease(0.018, 0.031, h)
    line = 1.121 + h * 0.78 + free * (0.00074 * ridge + 0.00055 * np.sin(6 * a + 0.4))
    collar = np.stack(((0.054 + r) * s, line, body.center + (0.055 + r) * c), axis=2)
    collar[0] = shell[-1]
    collar[1] = 0.5 * (collar[0] + collar[2])
    neckline = np.concatenate((shell, collar[1:]))
    lining = np.concatenate((contact, np.repeat(contact[-1:], len(collar) - 1, axis=0)))
    sew_sleeves(top, shirt, neckline, lining)
    return top


def skirt(body, lower):
    # A single panel loop through both hips. Only the centre-back seam below
    # the vent is split. Cutting the whole loop makes the waist come apart.
    cols = 96
    a = np.linspace(0, 2 * np.pi, cols, endpoint=False)
    levels = np.unique(np.r_[np.linspace(0, 1, 59), 0.004, 0.072, 0.074, 0.078, 0.080, 0.76])
    t = levels[:, None]
    length = LENGTH
    flare = ease(0.12, 1, t)
    folds = (
        0.0057 * np.cos(9 * a + 0.78 * t)
        + 0.0025 * np.sin(11 * a - 1.5 * t)
        + 0.0015 * np.sin(18 * a + 1.4 * t)
    ) * flare
    x, z = skirt_section(t, a, folds)
    # 裾の折り返しにも同じ地の目と波を引き継ぐ。全周を同じ高さで
    # 切ると斜めから見た時だけ、裏の縁が一直線にのぞく。
    ripple = 0.0034 * np.sin(5 * a + 1.3) - 0.0048 * np.cos(2 * a) + 0.0016 * np.sin(9 * a - 0.9)
    rise = (0.0012 * np.sin(2 * a + 0.6) - 0.0005 * np.cos(3 * a)) * (1 - ease(0.08, 0.25, t))
    y = WAIST - length * t + rise + flare**2 * ripple
    panel = np.stack((x, y, z), axis=-1)
    turned = panel[-1] - 0.0018 * np.stack((np.sin(a), np.zeros_like(a), np.cos(a)), axis=1)
    turned[:, 1] -= 0.0008
    panel = np.concatenate((panel, turned[None], (turned + [0, 0.006, 0])[None]))
    v = np.r_[levels, 1, 1][:, None]
    rows = len(v)
    uv = np.stack(np.broadcast_arrays(a / (2 * np.pi), v), axis=2)
    cut = np.zeros((rows, cols, 4))
    cut[:, :, 0] = 0.152 * np.arccos(np.cos(a))
    cut[:, :, 1] = v * length
    cut[:, :, 2] = 4
    cut[:, :, 3] = length * (1 - v)
    cut[-2:, :, 3] = np.array([[-0.001], [-0.006]])
    half = cols // 2
    split = np.flatnonzero(v[:, 0] > 0.76)
    vent = (v[split, 0] - 0.76) / 0.24
    opening = 0.012 * vent**1.6
    # Distribute the gap across several seam allowances so the edge triangles
    # retain their winding when the hem swings forward.
    for i in range(-4, 5):
        panel[split, half + i, 0] += opening * (1 - abs(i) / 5) * (-1 if i >= 0 else 1)
    other = panel[split, half].copy()
    other[:, 0] = opening
    # ベンツの持ち出しは外側の縁に縫い付けない。縁をつなぐと脚を
    # 開いたときにスリットごと引き伸ばされ、後ろ身頃が突っ張る。
    other[:, 0] -= 0.006 * np.sin(np.pi * vent)
    other[:, 2] += 0.004 * ease(0, 0.26, vent)
    panel[split, half, 2] -= 0.0016 * ease(0, 0.26, vent)
    faces = grid(rows, cols, True).reshape(rows - 1, cols, 6)
    cells = faces[:, half - 1]
    boundary = (cells % cols == half) & (cells // cols >= split[0])
    cells[boundary] = rows * cols + cells[boundary] // cols - split[0]

    lining = other.copy()
    lining[:, 0] -= (0.024 - 0.009 * ease(0.66, 1, vent)) * ease(0, 0.26, vent)
    lining[:, 2] += 0.0038 * ease(0, 0.26, vent)
    start = rows * cols
    flap = np.arange(start, start + 2 * len(split)).reshape(2, -1).T
    join = [int(split[0] - 1) * cols + half, flap[0, 1], flap[0, 0]]
    faces = np.vstack((faces.reshape(-1, 3), join, flap.ravel()[grid(len(split), 2)]))

    def seam(attr):
        return np.vstack((attr.reshape(-1, attr.shape[-1]), attr[split, half], attr[split, half]))

    lower.add(np.vstack((panel.reshape(-1, 3), other, lining)), faces[:, ::-1], "Skirt", uv=seam(uv))
    lower.parts["Skirt"][-1][0]["_CLOTH"] = seam(cut)
