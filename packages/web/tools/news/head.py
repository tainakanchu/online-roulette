"""Fit the studio cast to Google GNM OpenXR Head 4.0 (Apache-2.0)."""

import hashlib
import json
import os
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from auricle import fit_ears
from geometry import Mesh, cubic_midpoints, normals, split_patch, unit
from mouth import fit_mouth
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.spatial import cKDTree
from video_landmarks import CENTRE, PIXELS_PER_MM

CACHE = Path(os.getenv("GNM_DIR", Path.home() / ".cache" / "gnm" / "news"))
GOOGLE = "https://raw.githubusercontent.com/google/GNM/69a73d4e70c0daacdb2af9e71cc8e52260868781/gnm/shape/data"
MODEL = "https://huggingface.co/google/gnm-v4/resolve/8d61589a34a9d2edbaf29a36bf280421f3aab632/v4_0"
INPUTS = {
    "body.npz": (
        f"{MODEL}/gnm_body.npz",
        "262c7a3ff1a3b28926b3b251324a58c465eace7a8d1950c9da28f41db3556353",
    ),
    "head.npz": (
        f"{MODEL}/gnm_openxr_head.npz",
        "92b12b276fa9612c529ff58ff68847691ba31ec3551f498f8f7e32a5dc544229",
    ),
    "landmarks.txt": (
        f"{GOOGLE}/landmarks/head_sparse_68.txt",
        "d8b6066a87ca37c48bcf4d0834542db841709b65cb983e873fa1e441a22219d0",
    ),
}


def checked(name, download=False):
    path = CACHE / name
    url, expected = INPUTS[name]
    missing = not path.is_file()
    if missing and not download:
        raise FileNotFoundError(f"Missing GNM data in {CACHE}")
    data = urlopen(url, timeout=120).read() if missing else path.read_bytes()
    corrupt = hashlib.sha256(data).hexdigest() != expected
    if corrupt:
        raise ValueError(f"GNM checksum mismatch for {name}")
    if missing:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return path


# Pixel landmarks on the 864 x 1152 face atlases, in head_sparse_68 order.
# The last eight are inside the mouth, invisible with closed lips.
PORTRAITS = {
    "AnchorM": (
        436,
        556,
        3.82,
        [
            (170, 591),
            (177, 661),
            (184, 740),
            (199, 804),
            (219, 855),
            (251, 900),
            (306, 948),
            (371, 985),
            (438, 995),
            (505, 982),
            (566, 953),
            (618, 905),
            (655, 854),
            (674, 801),
            (688, 739),
            (699, 662),
            (701, 592),
            (223, 500),
            (273, 481),
            (323, 484),
            (367, 496),
            (397, 515),
            (480, 515),
            (519, 497),
            (564, 487),
            (609, 485),
            (655, 501),
            (438, 545),
            (439, 594),
            (441, 632),
            (443, 690),
            (382, 729),
            (409, 736),
            (441, 747),
            (470, 736),
            (500, 728),
            (253, 568),
            (290, 539),
            (343, 538),
            (381, 573),
            (342, 575),
            (293, 573),
            (500, 574),
            (531, 541),
            (580, 542),
            (623, 569),
            (580, 577),
            (529, 576),
            (334, 819),
            (368, 816),
            (404, 812),
            (439, 818),
            (474, 812),
            (509, 816),
            (547, 818),
            (507, 836),
            (473, 851),
            (439, 855),
            (404, 851),
            (368, 839),
        ],
    ),
    "AnchorF": (
        *CENTRE,
        PIXELS_PER_MM,
        json.loads(Path(__file__).with_name("presenter_points.json").read_text()),
    ),
    "AD": (
        431,
        496,
        3.5,
        [
            (189, 523),
            (192, 580),
            (199, 648),
            (213, 707),
            (231, 753),
            (270, 797),
            (313, 835),
            (369, 874),
            (430, 887),
            (496, 875),
            (552, 839),
            (594, 798),
            (635, 750),
            (652, 704),
            (666, 646),
            (675, 583),
            (677, 522),
            (238, 447),
            (280, 427),
            (321, 428),
            (356, 433),
            (390, 450),
            (473, 448),
            (502, 432),
            (543, 425),
            (580, 425),
            (612, 438),
            (430, 486),
            (430, 529),
            (431, 568),
            (431, 625),
            (378, 655),
            (402, 657),
            (431, 668),
            (460, 656),
            (487, 655),
            (268, 506),
            (300, 484),
            (341, 484),
            (370, 511),
            (343, 514),
            (300, 511),
            (491, 511),
            (519, 481),
            (558, 481),
            (594, 505),
            (560, 511),
            (518, 512),
            (348, 744),
            (377, 736),
            (408, 718),
            (432, 724),
            (454, 717),
            (485, 732),
            (518, 741),
            (486, 754),
            (461, 769),
            (432, 774),
            (402, 769),
            (376, 759),
        ],
    ),
}


def fit(model, role):
    """Fit identity in a weak perspective camera with a Gaussian prior on PCA weights."""
    cx, cy, pixels, marks = PORTRAITS[role]
    anchor = role != "AD"
    table = np.loadtxt(checked("landmarks.txt"))
    weights = table[:, 1::2]
    weights /= weights.sum(1, keepdims=True)
    indices = table[:, ::2].astype(int)

    def landmarks(vertices):
        return np.einsum("...ijk,ij->...ik", vertices[..., indices, :], weights)

    expr = dict(zip(model["expression_names"], model["expression_basis"]))
    smile = expr["lip_corner_puller_l"] + expr["lip_corner_puller_r"]
    eyes_closed = expr["eyes_closed_l"] + expr["eyes_closed_r"]
    relax = 0.025 if anchor else 0.08
    rest = model["template_vertex_positions"] + smile * (0.25 if anchor else 0.02) + eyes_closed * relax
    lift = 0
    if role == "AnchorF":
        # A restrained studio smile raises the cheeks under the eyes.
        # A full lip-corner pull alone pinches the nasolabial fold.
        rest -= 0.11 * smile
        rest += 0.095 * (expr["cheek_raiser_l"] + expr["cheek_raiser_r"])
        rest += 0.045 * (expr["outer_brow_raiser_l"] + expr["outer_brow_raiser_r"])
        lift = 0.33 * (expr["upper_lid_raiser_l"] + expr["upper_lid_raiser_r"])
        rest += lift
    # The openXR basis has separate modes for the eyeballs and dental arches.
    # Only constrain head modes with surface landmarks, leaving inner anatomy intact.
    basis = model["vertex_identity_basis"][np.char.startswith(model["identity_names"], "head_")]
    target = (np.asarray(marks) - [cx, cy]) / [pixels, -pixels] + [0, 303]
    is_presenter = role == "AnchorF"
    atlas = target.copy()
    if is_presenter:
        # A 2D lid contour runs through the lashes, whereas the sparse GNM
        # samples sit on the free margins. Interpolate along each lid towards
        # the iris centre before fitting. Preserve the film UVs separately.
        for outer, inner in ((36, 39), (45, 42)):
            centre = (target[outer] + target[inner]) * 0.5
            first = min(outer, inner)
            arc = [first + i for i in (1, 2, 4, 5)]
            target[arc, 0] = 0.82 * target[arc, 0] + 0.18 * centre[0]
            target[first + 1 : first + 3, 1] += 0.65
        # The GNM bridge starts at eye level. The video bridge starts above
        # it. Its tip falls between the brightest point and the lower cap.
        target[27, 1] = 303
        target[30, 1] -= 2.5
        target[33, 1] -= 2.0
    feature = landmarks(rest)[:60, :2] * 1000
    jac = landmarks(basis)[:, :60, :2].reshape(len(basis), -1) * 1000
    params = np.linalg.solve(jac @ jac.T + 6.5 * np.eye(len(jac)), jac @ (target - feature).ravel())
    vertices = rest + np.einsum("i,ijk->jk", params, basis)
    points = landmarks(vertices)
    closed = expr["lips_toward"]
    gap = points[62, 1] - points[66, 1]
    vertices += closed * np.clip((gap + 0.0005) / 0.031, 0, 0.35)
    blink = eyes_closed * (1 - relax) - lift
    speech = 0.39 * expr["jaw_drop"] + 0.18 * (expr["upper_lip_raiser_l"] + expr["upper_lip_raiser_r"])
    speech += 0.11 * (expr["lower_lip_depressor_l"] + expr["lower_lip_depressor_r"])

    # Smooth radial basis correction for the remaining offsets (brows, lids, lips).
    # Binding in the rest pose lets the actual eyelids and jaw carry their own texels.
    xy = vertices[:, :2] * 1000
    source = landmarks(vertices)[:60, :2] * 1000

    def kernel(points):
        return np.exp(-np.sum((points[:, None, :] - source) ** 2, axis=2) / (2 * 13**2))

    gram = kernel(source) + 0.009 * np.eye(60)
    offsets = np.linalg.solve(gram, atlas - source)
    radial = kernel(xy)
    pixel = (xy + radial @ offsets - [0, 303]) * [pixels, -pixels] + [cx, cy]
    if is_presenter:
        offsets = np.linalg.solve(gram, target - source)
        correction = radial @ offsets
        # Fit the visible landmarks in 3D as well. The correction is evaluated
        # on the closed eyelids too, so blinking still seals the palpebral fissure.
        z = vertices[:, 2]
        visible = np.clip((z + 0.008) / 0.062, 0, 1) * np.clip((xy[:, 1] - 177) / 43, 0, 1)
        # The frontal contour falls on different vertices when the head
        # turns. Constrain it less than the eyes, nose and mouth.
        central = np.clip((66 - np.abs(xy[:, 0])) / 21, 0, 1)
        central *= np.clip((xy[:, 1] - 218) / 23, 0, 1)
        central = central * central * (3 - 2 * central)
        gain = (0.075 + 0.765 * central[:, None]) * visible[:, None] * 0.001
        blink[:, :2] += (kernel(xy + 1000 * blink[:, :2]) @ offsets - correction) * gain
        vertices[:, :2] += correction * gain
        # Profile stations (ear, bridge, tip, lips, chin) from the left view.
        x = vertices[:, 0]
        h = vertices[:, 1] - 0.303
        nose = np.exp(-(((h + 0.035) / 0.024) ** 2) - (x / 0.017) ** 2)
        chin = np.exp(-(((h + 0.093) / 0.021) ** 2) - (x / 0.038) ** 2)
        cheek = np.exp(-(((h + 0.033) / 0.035) ** 2) - ((np.abs(x) - 0.041) / 0.027) ** 2)
        vertices[:, 2] += visible * (0.0004 * chin - 0.0094 * nose - 0.0010 * cheek)
        # The front view constrains the jawline but cannot measure the
        # volume below the cheekbone or the slope of the zygomatic arch.
        lower = np.exp(-(((h + 0.059) / 0.022) ** 2) - ((np.abs(x) - 0.039) / 0.026) ** 2)
        vertices[:, 2] += visible * lower * 0.0006
        ala = np.exp(-(((h + 0.041) / 0.013) ** 2) - (x / 0.023) ** 4)
        vertices[:, 0] *= 1 - (0.10 * ala + 0.018 * lower) * visible
        # The temples are covered by a tucked bob; the ears sit close to the head.
        vertices[:, 0] *= 1 - 0.100 * np.clip((np.abs(x) - 0.063) / 0.016, 0, 1)
    uv = pixel / [864, 1152]
    uv[:, 1] = 1 - uv[:, 1]
    corner = 0.57 * smile + 0.08 * (expr["dimpler_l"] + expr["dimpler_r"])
    return vertices, uv, speech, blink, corner


def refine_presenter(vertices, blink):
    """Fit the side silhouette without changing the relative lip seal or the collar."""

    # Units are mm, with h increasing down from the eye line. The same map
    # is applied inside the mouth to avoid leaving the teeth at their old height.
    def coordinates(points):
        return (points * [1000, -1000, 1000] + [0, 303, 0]).T

    x, h, z = coordinates(vertices)

    def ease(t):
        t = np.clip(t, 0, 1)
        return t * t * (3 - 2 * t)

    def bell(value, center, radius):
        return np.exp(-(((value - center) / radius) ** 2))

    front = ease((z - 38) / 40)
    central = np.exp(-((x / 41) ** 4)) * front

    def orbital_offset(x, h, z):
        # Lift the outer and inner corners gradually into the lower arc.
        # A uniform lift would leave a straight edge and move the brow.
        orbit = ease((z - 42) / 35)
        centre = np.exp(-(((np.abs(x) - 30) / 10) ** 4))
        dx = (0.59 + 0.25 * np.sign(x)) * centre * bell(h, 1, 11)
        brow = bell(h, -21, 10) * np.exp(-((x / 51) ** 4))
        lower = bell(h, 4, 5)
        canthus = 1.20 * bell(np.abs(x), 42, 7) + 0.92 * bell(np.abs(x), 19, 6)
        dy = brow * (0.85 + 0.45 * bell(x, 0, 24)) + 0.83 * centre * bell(h, 0, 9)
        dy += canthus * bell(h, 2, 7) + 0.32 * lower * centre
        # The lower lid sweeps upwards towards the temple. Keep the
        # medial junction round rather than mirroring the outer corner.
        dy += lower * (0.51 * bell(np.abs(x), 40, 5.8) - 0.48 * bell(np.abs(x), 23, 4.2))
        # The film opening is about a quarter of a source pixel lower
        # in height. Lift the central lid pad without raising the canthi.
        dy += 0.71 * bell(np.abs(x), 29.5, 7.2) * bell(h, 5.4, 3.6)
        return np.column_stack((dx, dy)) * orbit[:, None] * 0.001

    orbital = orbital_offset(x, h, z)
    # Full template closure carries this fitted upper lid 2–3 mm below the
    # lower lid. Keep a small overlap at the lash line through a smile.
    blink *= 0.81
    # A fixed offset from the open pose would leave a slit after a blink.
    closed = coordinates(vertices + blink)
    blink[:, :2] += orbital_offset(*closed) - orbital
    vertices[:, :2] += orbital
    # Subpixel subject-space residuals after the frontal fit. The two ends
    # of the lip seam and the teeth must move with the intervening surface.
    lift = PchipInterpolator(
        [-45, -8, 0, 14, 32, 45, 57, 66, 75, 90, 98, 124, 160],
        [0, 0, 0, 2.2, 3.65, 4.45, 4.0, 2.7, 4.15, -2.0, -4.1, 0, 0],
    )(h.clip(-45, 160))
    chin = ease((h - 73) / 20)
    lift *= central * (1 - chin * (1 - ease((z - 62) / 24)))
    # Raise the submental floor behind the pad, not the chin itself.
    # A circular neck cross-section reaching the lips hides the mandibular border.
    throat = bell(z, 53, 20) * bell(h, 105, 21) * np.exp(-((x / 39) ** 4))
    gonion = bell(h, 91, 23) * bell(z, 25, 39) * ease((np.abs(x) - 15) / 28)
    neck = ease((h - 76) / 30) * (1 - ease((h - 118) / 23)) * (1 - ease((z - 34) / 34))
    vertices[:, 1] += (lift + 6.8 * throat + 3.0 * gonion) * 0.001
    vertices[:, 0] *= 1 - 0.054 * gonion - 0.086 * neck
    # Widen the corners without stretching the skin above the upper lip.
    # The lower vermilion recedes slightly in both profile views.
    chin_pad = bell(h, 91, 11) * np.exp(-((x / 26) ** 4))
    tip = bell(h, 39, 13) * bell(x, 0, 17)
    lip = bell(h, 70, 14) * np.exp(-((x / 24) ** 4))
    cheek = bell(h, 62, 24) * bell(np.abs(x), 43, 17)
    ridge = bell(h, 23, 20) * bell(x, 0, 8.5)
    apex = bell(h, 36, 10) * bell(x, 0, 9)
    corners = bell(h, 65, 10) * bell(np.abs(x), 22, 8)
    alae = bell(h, 42, 11) * np.exp(-((x / 20) ** 4))
    vertices[:, 2] -= 0.001 * (
        4.1 * throat + front * (1.15 * tip - 1.95 * ridge + 3.0 * lip + 3.7 * chin_pad + 2.0 * cheek)
    )
    vertices[:, 0] *= 1 - front * (0.185 * alae + 0.04 * ridge + 0.135 * apex + 0.059 * cheek - 0.099 * corners)
    vertices[:, 0] -= 0.0006 * front * bell(h, 30, 19) * bell(x, 0, 16)

    # Taper the cheek and jaw measured on the visible contour. Moving both
    # sides equally would shift the midline away from the video's eye axis.
    lateral = ease((z - 10) / 15)
    arch = bell(h, 32, 27) * bell(np.abs(x), 62, 16) * bell(z, 33, 28) * lateral
    angle = bell(h, 56, 21) * bell(np.abs(x), 52, 15) * bell(z, 42, 27) * lateral
    jaw = bell(h, 87, 14) * bell(np.abs(x), 27, 14) * bell(z, 69, 24)
    vertices[:, 0] *= 1 + 0.012 * angle + 0.055 * jaw
    side = bell(h, 26, 48) * ease((np.abs(x) - 36) / 22) * ease((z - 3) / 23)
    vertices[:, 0] += 0.001 * side * (1.62 - 0.58 * np.sign(x))
    vertices[:, 1] += 0.001 * (2.9 * arch + 2.4 * angle - 0.9 * jaw + 0.7 * side)
    # The frontal jaw width already matches. Recess the cheek below the
    # cheekbone on the forward surface visible at 30–45 degrees.
    hollow = bell(h, 49, 23) * bell(np.abs(x), 43, 16) * ease((z - 48) / 31)
    taper = bell(h, 76, 15) * bell(np.abs(x), 36, 14) * bell(z, 72, 22)
    outside_mouth = ease((np.abs(x) - 24) / 12)
    vertices[:, 0] *= 1 - outside_mouth * (0.024 * hollow + 0.006 * taper)
    vertices[:, 2] -= 0.001 * outside_mouth * (1.9 * hollow + 0.55 * taper)
    # Preserve the nose tip and the lip apex in profile. The original fit
    # has a step under the nose and hides the far corner on a quarter turn.
    bridge = bell(h, 12, 10) * bell(x, 0, 8)
    brow = bell(h, -18, 10) * bell(np.abs(x), 24, 22)
    columella = bell(h, 49, 7) * bell(x, 0, 9)
    vertices[:, 2] += 0.001 * front * (1.9 * columella - 1.5 * bridge - 1.12 * corners - 0.65 * chin_pad)
    vertices[:, 2] -= 0.001 * front * (3.0 * brow + 1.45 * apex)
    wing = bell(h, 40, 8) * bell(np.abs(x), 13, 6)
    # Relax the Cupid's bow into the outer thirds of the upper lip.
    upper_lip = bell(h, 61, 5) * bell(np.abs(x), 15, 11) * front
    vertices[:, 2] += 0.00082 * upper_lip
    vertices[:, 1] += 0.001 * (1.05 * corners + 0.19 * upper_lip) * front
    # Avoid a sharp point beneath the closed seam in profile.
    lower_lip = bell(h, 75, 6) * np.exp(-((x / 18) ** 4)) * ease((h - 68.5) / 4) * front
    vertices[:, 1] += 0.00015 * lower_lip
    vertices[:, 2] -= 0.001 * (0.65 * front * wing + 1.35 * lower_lip)
    # Carry the teeth and lip seam together. Face roll is pose-dependent.
    mouth = np.exp(-((x / 32) ** 4) - ((h - 66) / 17) ** 4) * front
    vertices[:, 0] += 0.001 * mouth * (1.35 - 0.55 * bell(x, 0, 16) - 0.65 * np.tanh(x / 16))
    vertices[:, 1] -= 0.001 * (0.85 * mouth + 1.2 * bell(h, 97, 11) * central)

    x, h, z = coordinates(vertices)
    # From either side the old outline lost 6 mm in depth in one vertical
    # millimetre just behind the tip. Drop the septal base, not the tip
    # or the nostril rims, to ease that step into the upper lip.
    septum = bell(x, 0, 7.5) * bell(h, 38, 8) * bell(z, 105, 6)
    philtrum = bell(x, 0, 10) * bell(h, 42, 8) * bell(z, 102, 9)
    vertices[:, 1] -= 0.0021 * septum
    vertices[:, 2] += 0.0021 * philtrum
    # The profile mouth and lip seam agree on both sides. Round the slope
    # between them and the chin without shifting the whole lower face.
    pad = np.exp(-((x / 22) ** 4)) * ease((z - 70) / 20)
    fold = bell(h, 76, 6) * ease((h - 70) / 5)
    slope = bell(h, 84, 8)
    vertices[:, 2] += 0.001 * pad * (0.53 * fold - 0.92 * slope)
    vertices[:, 0] *= 1 + 0.023 * bell(np.abs(x), 23, 12) * bell(h, 92, 12) * front
    # Lift only the rear of the underside. The pad in front needs another
    # half source pixel of height to preserve the lip-to-chin distance.
    under = bell(h, 100, 16) * ease((z - 23) / 24) * (1 - ease((z - 48) / 30))
    chin_front = bell(h, 94, 15) * ease((z - 41) / 32) * np.exp(-((x / 38) ** 4))
    vertices[:, 1] += 0.001 * (2.1 * under - 1.0 * chin_front)
    # The profile constrains projection while the frontal views constrain
    # height. Keep the fold behind the jaw and the lower lip fixed.
    pad_front = chin_front * ease((h - 76) / 14) * ease((z - 56) / 19)
    vertices[:, 1] += 0.001 * (1.48 * bell(x, 0, 14) - 0.82 - 0.64 * np.tanh(x / 18)) * pad_front
    vertices[:, 2] += 0.00054 * pad_front
    # The cheek forms the far contour on a quarter turn. Ease its depth
    # into the lip corner while keeping the outer frontal silhouette.
    malar = bell(h, 33, 23) * bell(np.abs(x), 39, 20) * ease((z - 38) / 40)
    buccal = bell(h, 55, 20) * bell(np.abs(x), 45, 17) * ease((z - 29) / 39)
    corner = bell(h, 60, 12) * bell(np.abs(x), 24, 10) * ease((z - 66) / 21)
    vertices[:, 2] += 0.001 * (1.05 * corner - 2.3 * malar - 2.65 * buccal)
    vertices[:, 2] -= 0.0008 * malar * ease((h - 9) / 14)
    # Keep the seal together while turning the sharp end of each slit
    # into the cheek. Move both lips and the neighbouring skin together.
    seam = bell(h, 62, 4.4) * bell(np.abs(x), 23.5, 5) * front
    vertices[:, 2] += 0.00066 * seam
    vertices[:, 1] += 0.0005 * seam

    # At three-quarter angles the far cheek in the turntable runs into
    # the jaw in one curve. Restore the soft tissue below the cheekbone.
    # Leave the outer zygoma and the mobile contour beside the eye alone.
    x, h, z = coordinates(vertices)
    width = np.abs(x)
    cushion = bell(width, 41, 17) * bell(h, 56, 27) * ease((z - 16) / 40)
    ramus = bell(width, 37, 19) * bell(h, 81, 18) * bell(z, 57, 32)
    vertices[:, 0] += 0.001 * np.sign(x) * (1.32 * cushion + 1.76 * ramus)
    vertices[:, 2] += 0.001 * (2.36 * cushion + 1.40 * ramus)
    vertices[:, 1] -= 0.001 * (0.39 * cushion + 0.79 * ramus)

    # The corners in the frontal samples sit below the first fit. Carry
    # the seal and the inside of each lip through the same displacement.
    lips = np.exp(-((x / 30) ** 4) - ((h - 63) / 14) ** 4) * ease((z - 72) / 22)
    commissure = bell(width, 22, 9) * bell(h, 60, 8) * ease((z - 70) / 20)
    vertices[:, 0] += 0.001 * (0.69 * lips + 0.64 * commissure * np.sign(x))
    vertices[:, 1] -= 0.001 * (0.19 * lips + 1.08 * commissure)
    vertices[:, 2] += 0.00080 * commissure
    # Keep the centre of the lower lip just behind the upper one.
    vertices[:, 2] -= 0.00090 * lips * bell(h, 68, 4) * bell(x, 0, 13)
    vertices[:, 2] += 0.00083 * bell(x, 0, 9) * bell(h, 33, 9) * ease((z - 89) / 15)
    vertices[:, 1] += 0.00049 * bell(h, 99, 9) * bell(x, 0, 28) * ease((z - 54) / 18)

    # Preserve the apex in the two profiles. Pull the flanks of the dome
    # back into the bridge, without squeezing the two nostril openings.
    x, h, z = coordinates(vertices)
    offset = x + 1.5
    side = np.abs(offset)
    surface = ease((z - 89) / 14)

    dome = bell(h, 28, 9.6) * bell(z, 114, 9)
    flank = bell(side, 8.5, 5.4) * (1 - bell(offset, 0, 3.5))
    base = bell(h, 34, 8) * bell(side, 13, 6.5) * surface
    tip_underside = bell(offset, 0, 9) * bell(h, 34, 5.6) * bell(z, 113, 5.3)
    nasal_ridge = bell(offset, 0, 6.7) * bell(h, 24, 10) * surface
    vertices[:, 0] -= 0.001 * (0.82 * nasal_ridge + offset * (0.055 * dome + 0.070 * base))
    vertices[:, 2] -= 0.001 * (1.32 * dome * flank + 1.08 * base + 0.67 * tip_underside)
    vertices[:, 1] += 0.00044 * tip_underside

    # In both profiles the bridge leaves the eye socket farther back than
    # the tip. A uniform depth offset would also move the nostrils and lip.
    root = bell(h, -1.8, 7.4) * bell(x, -1.3, 13)
    axis = x + 1.35 + 0.041 * h
    dorsum = bell(h, 13, 10.3) * bell(axis, 0, 7.8)
    sidewall = bell(h, 12, 13) * bell(np.abs(axis), 9, 5.3) * (1 - bell(axis, 0, 4))
    crest = bell(h, 20, 8.0) * bell(axis, 0, 4.9)
    transition = bell(h, 30, 6.7) * bell(axis, 0, 6)
    exterior = ease((z - 84) / 15) * (1 - ease((np.abs(x) - 12) / 5))
    vertices[:, 0] += 0.00049 * exterior * bell(h, 19, 8) * bell(axis, 0, 8)
    vertices[:, 1] -= 0.00113 * exterior * transition
    vertices[:, 2] += (
        0.001 * exterior * (-2.76 * root - 1.21 * sidewall + 0.78 * dorsum + 0.49 * crest + 0.20 * transition)
    )

    # Across the two frontal passes, the outer cheek on camera left
    # rests lower than the other cheek. The cheek facing the camera in
    # profile has to keep its volume: move only the contour by the ear.
    side = ease((np.abs(x) - 29) / 23) * ease((z - 7) / 22)
    mass = bell(h, 29, 51) * bell(np.abs(x), 58, 22)
    border = bell(h, 79, 17) * bell(np.abs(x), 37, 19) * bell(z, 57, 36)
    side_view = 1 - ease((z - 40) / 22)
    vertices[:, 0] += 0.001 * side_view * (2.41 - 1.60 * np.sign(x)) * (side * mass + border)
    vertices[:, 1] += 0.001 * (1.54 * side * mass + 0.60 * border)

    # In both oblique views the soft tissue recedes too quickly under
    # the lower lip. Preserve the angle at the front of the chin.
    curve = bell(h, 91, 10) * bell(np.abs(x), 18, 17) * ease((z - 47) / 28)
    vertices[:, 2] += 0.00236 * curve
    lateral = ease((-x - 24) / 18) * bell(h, 38, 32) * bell(z, 72, 18)
    vertices[:, 0] -= 0.0037 * lateral
    vertices[:, 1] += 0.00096 * lateral
    lower_edge = bell(h, 86, 20) * bell(x, 37, 18) * ease((z - 27) / 30)
    vertices[:, 0] -= 0.00176 * lower_edge
    vertices[:, 1] -= 0.00120 * lower_edge


def smooth_bridge(vertices, skin):
    """Soften the shallow ridge between the medial canthi along the nasal bridge."""
    x, h, z = (vertices * [1000, -1000, 1000] + [0, 303, 0]).T
    patch = (skin > 0) & (np.abs(x) < 20) & (np.abs(h - 5) < 28) & (z > 81)
    # The nasal ridge has much denser topology near its base. Averaging by
    # ring index would keep a transverse line at the sampling transition.
    plane = np.column_stack((x[patch] / 1.7, h[patch] / 5.2))
    distance, ids = cKDTree(plane).query(plane, 96)
    area = np.clip(distance[:, 6], 0.16, 0.86) ** 2
    weights = np.exp(-(distance**2)) * area[ids]
    weights /= weights.sum(1, keepdims=True)
    # Fit a plane at each sample rather than blurring the tip into the
    # orbital rim. Its intercept removes the kink but preserves the slope.
    basis = np.ones((*ids.shape, 3))
    basis[:, :, :2] = plane[ids] - plane[:, None]
    weighted = basis.transpose(0, 2, 1) * weights[:, None]
    intercept = np.linalg.solve(weighted @ basis + 1e-6 * np.eye(3), weighted)[:, 2]
    blend = np.exp(-((x[patch] / 12.0) ** 4) - ((h[patch] - 5.0) / 12.0) ** 4)
    for _ in range(2):
        depth = vertices[patch, 2]
        vertices[patch, 2] += blend * ((intercept * depth[ids]).sum(1) - depth)


def relax_surface(surface, patch, width, passes):
    # Use metric distance: the cheek has far more vertices than the throat.
    # A uniform average of mesh edges would pull the jaw towards the lip.
    for _ in range(passes):
        dist, ids = cKDTree(surface).query(surface, 128)
        mass = np.clip(dist[:, 7], 0.002, 0.010) ** 2
        weight = np.exp(-((dist / width) ** 2)) * mass[ids]
        weight /= weight.sum(1, keepdims=True)
        center = np.einsum("ij,ijk->ik", weight, surface[ids])
        delta = surface[ids] - center[:, None]
        cov = np.einsum("ijk,ijl->ikl", weight[:, :, None] * delta, delta)
        axis = np.linalg.eigh(cov)[1][:, :, 0]
        height = np.sum(axis * (center - surface), 1)
        surface += axis * (height * patch * 0.78)[:, None]


def shape_neck(vertices, role, collar, radius, groups, eye):
    # The presenter's jaw fit already tapers the neck. Keep the other
    # profiles below the scalp, fading to zero before the back hairline.
    fitted = role == "AnchorF"
    if fitted:
        return
    crew = role == "AD"
    x, y, z = vertices.T
    height = (y - collar) / (0.103 if crew else 0.078)
    contour = PchipInterpolator(
        [0, 0.22, 0.59, 0.78, 1],
        [0, 0.0003, -0.0035 if crew else -0.0034, -0.0021, 0],
    )
    # Widening every section would push the throat through the buttoned
    # collar. Only the sides and the nape curve out towards the shoulder.
    depth = z + (0.003 if crew else 0.015)
    side = np.clip((0.049 - depth) / 0.035, 0, 1)
    change = contour(np.clip(height, 0, 1)) * side**2 * (3 - 2 * side) / radius
    x *= 1 + change
    z += 0.62 * change * np.minimum(0, depth)

    def ease(t):
        t = np.clip(t, 0, 1)
        return t * t * (3 - 2 * t)

    # Leave the lip and the ear fixed. Fitting the entire ring would
    # shrink the skin under the collar and move the chin tip.
    h = eye - y
    outside = (groups["skin_exterior"] > 0) & (groups["ears"] == 0)
    selection = outside & (h > 0.035) & (z > -0.053) & (y > collar - 0.012)
    band = ease((h - 0.066) / 0.029) * ease((y - collar - 0.006) / 0.030)
    band *= ease((z + 0.030) / 0.037) * ease((0.083 - z) / 0.025)
    band *= 0.36 + 0.64 * ease(np.abs(x) / 0.030)
    surface = vertices[selection]
    relax_surface(surface, band[selection], 0.013, 4)
    vertices[selection] = surface

    # The sternocleidomastoid turns forwards between the ear and the collar.
    # A circular cross section here gives a single horizontal neck crease.
    span = ease((h - 0.055) / 0.039) * ease((y - collar - 0.006) / 0.045) * outside
    ridge = np.exp(-(((z - 0.024 + 0.52 * (y - collar)) / 0.015) ** 2))
    x *= 1 + 0.046 * span * ridge * ease((np.abs(x) - 0.029) / 0.018)

    if crew:
        # 首の付け根を円にそろえると、うなじの断面が一度太くなって
        # 再度くびれる。襟元と後頭部を固定し、側面から背面までを一つの弧で結ぶ。
        depth = z + 0.003
        length = np.maximum(0.001, np.hypot(x, depth))
        back = ease(-depth / length)
        t = np.clip(y, -0.045, 0.050)
        levels = [-0.045, -0.024, -0.006, 0.010, 0.024, 0.036, 0.050]
        side = CubicSpline(levels, [54.15, 52.9, 51.7, 51.65, 53.15, 56.5, 61.0])(t)
        nape = CubicSpline(levels, [54.15, 53.45, 51.6, 49.9, 48.95, 49.5, 54.2])(t)
        fitted_radius = (side + back * (nape - side)) * 0.001
        join = ease((y + 0.044) / 0.023) * ease((0.034 - y) / 0.012) * outside
        join *= ease((0.029 - depth) / 0.032)
        scale = join * (fitted_radius / length - 1)
        x += x * scale
        z += depth * scale


def eyelid_rows(vertices, faces, groups, blink):
    """Outer margin on the GNM surface, in the exported face primitive's index space."""
    socket = groups["eye_sockets"] > 0.5
    adjacent = np.unique(faces[socket[faces].any(axis=1)])
    exterior = (groups["skin_exterior"] > 0.5) & ~socket
    rim = adjacent[exterior[adjacent]]
    used = np.unique(faces)
    rows = []
    for side in (-1, 1):
        eye = rim[side * vertices[rim, 0] > 0]
        eye = eye[np.argsort(side * vertices[eye, 0])]
        # The outer corner sits lower than the centre of the lid. Height
        # alone would put its lashes on the lower lid when the eye closes.
        upper = blink[eye, 1] < -0.0018
        for row in (eye[upper], eye[~upper]):
            if len(row) < 8:
                raise ValueError("GNM eyelid margin missing")
            rows.append(np.searchsorted(used, row).tolist())
    return rows


def add_head_surface(mesh, vertices, faces, mat, uv, mask, shapes, active):
    """Refine specular silhouettes without changing the GNM control cage."""
    if not active.any():
        mesh.add(vertices, faces, mat, uv, mask, shapes)
        return
    surface, edges = split_patch(faces, active)
    strength = 0.79 if mat == "Face" else 0.93

    def curves(points):
        return cubic_midpoints(points, edges, normals(points, faces), strength)

    def average(data):
        return np.vstack([data, data[edges].mean(1)])

    centre = curves(vertices)
    targets = {}
    for name, delta in shapes.items():
        # A curved bind pose with linear offsets would leave permanent
        # dimples when the original edges rotate away from the viewer.
        target = curves(vertices + delta) - centre if np.any(delta[active]) else np.zeros_like(centre)
        targets[name] = np.vstack([delta, target])
    fitted, anatomy = np.vstack([vertices, centre]), average(mask)
    if mat == "Face":
        fit_ears(fitted, surface, anatomy)
    mesh.add(fitted, surface, mat, average(uv), anatomy, targets)


def build_head(role, joint, eye_y, neck_radius):
    model = np.load(checked("head.npz"), allow_pickle=False)
    vertices, uv, speech, blink, corner = fit(model, role)
    groups = dict(zip(model["vertex_group_names"], model["vertex_groups"]))
    teeth = groups["upper_teeth_and_gums"] > 0
    eyes = groups["eye_exteriors"] > 0
    # The corneal dome must stay below the closing eyelid after the identity fit.
    blink[eyes, 2] -= 0.0022
    eye_uv = np.zeros_like(uv)
    for side in ("left_eye", "right_eye"):
        iris = (groups[side] * groups["irises"]) > 0
        center = vertices[iris].mean(axis=0)
        selected = eyes & (groups[side] > 0)
        eye_uv[selected] = (vertices[selected, :2] - center[:2]) / (0.00586 if role == "AnchorF" else 0.0061)
    # At the collar the stock shoulder scan would project through the jacket.
    # Follow its contour down into the fabric and leave the upper neck free.
    y = vertices[:, 1]
    collar = {"AnchorM": 1.183, "AnchorF": 1.131, "AD": 1.401}[role]
    offset = eye_y - 0.303
    neck = np.clip((0.228 - y) / 0.033, 0, 1) * np.clip((0.094 - vertices[:, 2]) / 0.034, 0, 1)
    neck *= neck * (3 - 2 * neck)
    radius = neck_radius
    vertices[:, 2] -= 0.019
    ring = vertices[:, [0, 2]]
    ring[:, 1] += 0.018 * neck
    length = np.maximum(0.001, np.linalg.norm(ring, axis=1))
    ring *= (1 + neck * (radius / length - 1))[:, None]
    vertices[:, 0] = ring[:, 0]
    vertices[:, 2] = ring[:, 1] - neck * (0.003 if role == "AD" else 0.015)
    # Lift the submental fold behind the chin before joining the collar.
    # The painted mouth and the expression basis stay at their fitted height.
    under = np.clip((0.222 - y) / 0.052, 0, 1)
    under *= under * (3 - 2 * under)
    throat = np.clip((vertices[:, 2] - 0.013) / 0.057, 0, 1)
    vertices[:, 1] += (0.014 if role == "AnchorF" else 0.011) * under * throat
    vertices[:, 2] -= (
        0.013
        * under
        * np.clip((vertices[:, 2] - 0.024) / 0.035, 0, 1)
        * np.clip((0.099 - vertices[:, 2]) / 0.024, 0, 1)
    )
    if role == "AnchorF":
        # Blend the underside of the jaw into the throat. Shrinking the entire
        # scan would separate the base of the neck from the blouse.
        t = np.clip((0.222 - y) / 0.048, 0, 1)
        t = t * t * (3 - 2 * t)
        face = np.clip((vertices[:, 2] - 0.012) / 0.056, 0, 1)
        vertices[:, 2] -= 0.008 * t * face
        vertices[:, 0] *= 1 - 0.075 * t * np.clip((y - 0.157) / 0.03, 0, 1)
        # Front projection can fit the chin but misses the part of the jaw
        # behind it. Taper the mandibular angle into the upper neck only.
        depth = vertices[:, 2]
        gonion = np.exp(-(((y - 0.223) / 0.027) ** 2) - ((depth - 0.019) / 0.043) ** 2)
        vertices[:, 0] *= 1 - 0.118 * gonion
        # The video profile has a shallow chin-to-throat slope. The shape
        # offset vanishes at the collar and at the rigid front of the chin.
        throat = np.clip((0.226 - y) / 0.045, 0, 1)
        throat = throat * throat * (3 - 2 * throat)
        base = np.clip((y - 0.146) / 0.039, 0, 1)
        base = base * base * (3 - 2 * base)
        jaw = np.exp(-(((np.abs(vertices[:, 0]) - 0.04) / 0.026) ** 2) - ((y - 0.22) / 0.029) ** 2)
        vertices[:, 0] *= 1 - base * (0.114 * throat + 0.022 * jaw)
        band = base * throat * np.exp(-(((depth - 0.045) / 0.032) ** 2))
        vertices[:, 1] += 0.009 * band
        vertices[:, 2] -= 0.013 * band
        # The cervical transition is fitted in rings. Soften the normals at
        # the joins without moving the lip, ear, or the neck at the collar.
        band = np.clip((0.242 - y) / 0.024, 0, 1) * np.clip((y - 0.156) / 0.026, 0, 1)
        band *= np.clip((0.101 - depth) / 0.022, 0, 1) * groups["skin_exterior"]
        faces = model["triangles"]
        src, dst = faces.ravel(), np.roll(faces, -1, axis=1).ravel()
        count = np.maximum(1, np.bincount(src, minlength=len(vertices)))
        cheek = np.exp(-(((np.abs(vertices[:, 0]) - 0.047) / 0.023) ** 2) - ((y - 0.254) / 0.036) ** 2)
        band = np.maximum(band, cheek * np.clip((depth - 0.016) / 0.041, 0, 1) * groups["skin"])
        for _ in range(16):
            sums = np.zeros_like(vertices)
            np.add.at(sums, src, vertices[dst])
            vertices += (sums / count[:, None] - vertices) * (0.47 * band[:, None])
        # The local plane only relaxes the normal component of the residual.
        selection = (groups["skin_exterior"] > 0) & (y < 0.264) & (depth > -0.012)
        surface = vertices[selection]
        h, z = surface[:, 1], surface[:, 2]
        patch = np.exp(-(((h - 0.208) / 0.030) ** 4) - ((z - 0.048) / 0.044) ** 4)
        relax_surface(surface, patch, 0.015, 6)
        # Match the reference profile at the chin tip and beneath the mandible.
        # Restrict the adjustment to the exterior skin, away from the lower lip.
        x, h, z = surface.T
        chin = np.exp(-(((z - 0.095) / 0.017) ** 2) - ((h - 0.211) / 0.013) ** 2 - (x / 0.031) ** 4)
        ramus = np.exp(-(((z - 0.073) / 0.034) ** 2) - ((h - 0.218) / 0.019) ** 2 - (x / 0.041) ** 4)
        # Recess the tip but preserve the soft pad on either side. A uniform
        # offset across the entire width makes the jaw look flat in profile.
        pad = np.exp(-(((np.abs(x) - 0.024) / 0.015) ** 2))
        surface[:, 2] -= 0.0017 * chin
        surface[:, 0] *= 1 + 0.062 * ramus
        surface[:, 1] -= 0.0018 * chin + 0.0011 * ramus * pad
        vertices[selection] = surface
        # The exterior fit narrows the mandible but the OpenXR dental arch
        # still has the template width. Seat the lower gums behind the cheek
        # and above the jawline without moving the incisors at the lip opening.
        dental = groups["lower_teeth_and_gums"] > 0
        jawline = np.clip((0.237 - vertices[dental, 1]) / 0.018, 0, 1)
        jawline *= jawline * (3 - 2 * jawline)
        vertices[dental, 0] *= 1 - 0.074 * jawline
        vertices[dental, 1] += 0.008 * jawline
        vertices[dental, 2] -= 0.009 * jawline
        # The closed mouth in the film projects part of the upper lip onto the rolled
        # inner rim of the lower lip. Bind that rim to its own side of the
        # vermilion border so it stays there when the jaw rotates.
        contour = np.asarray(PORTRAITS[role][3])
        half_width = (contour[54, 0] - contour[48, 0]) / (2000 * PIXELS_PER_MM)
        commissure = contour[[48, 54], 1].mean()
        middle = contour[[51, 57], 1].mean()
        upper = groups["upper_lip"] > 0
        span = np.clip(1 - (vertices[upper, 0] / half_width) ** 2, 0, 1)
        line = (1 - uv[upper, 1]) * 1152
        seam = commissure + (middle - commissure) * span
        edge = np.maximum(line - seam + 13, 0)
        uv[upper, 1] = 1 - (line - edge * edge / (11 + edge)) / 1152
        lower = groups["lower_lip"] > 0
        span = np.clip(1 - (vertices[lower, 0] / half_width) ** 2, 0, 1)
        rim = np.clip((vertices[lower, 1] - 0.227) / 0.014, 0, 1) * span
        vertices[lower, 1] -= 0.0032 * rim
        vertices[lower, 2] -= 0.0008 * rim
        seam = commissure + (middle - commissure) * span + 1
        line = (1 - uv[lower, 1]) * 1152
        uv[lower, 1] = 1 - np.maximum(seam, line + 10 * rim**1.6) / 1152
        vertices[teeth | dental, 2] -= 0.0023
        # At a broad smile the template canines cross the narrower lower
        # lip of the fitted face. Seat the sides of the arch farther back
        # while keeping the central incisors behind the lip opening.
        arch = teeth | dental
        lateral = np.clip((np.abs(vertices[arch, 0]) - 0.005) / 0.014, 0, 1)
        lateral *= lateral * (3 - 2 * lateral)
        vertices[arch, 2] -= 0.0007 + 0.0043 * lateral
        vertices[arch, 0] *= 1 - 0.068 * lateral
        speech[lower, 1] *= 0.95
        # The lip seam rises towards both corners at rest. Do not pull
        # the lower incisors with it when fitting a softer closure.
        corners = np.exp(
            -(((np.abs(vertices[:, 0]) - 0.024) / 0.011) ** 2) - ((vertices[:, 1] - 0.239) / 0.011) ** 2
        )
        corners *= np.clip((vertices[:, 2] - 0.079) / 0.016, 0, 1) * groups["skin_exterior"]
        vertices[:, 1] += 0.001 * corners
        refine_presenter(vertices, blink)
        smooth_bridge(vertices, groups["skin_exterior"])
    vertices[:, 1] += offset - joint[1]
    shape_neck(vertices, role, collar - joint[1], neck_radius, groups, eye_y - joint[1])

    tris = model["triangles"]
    keep = ((vertices[tris, 1].max(1) + joint[1]) > collar - 0.018) & ~groups["eye_interiors"][tris].any(1)
    faces = tris[keep]
    mask = np.column_stack(
        (
            groups["upper_lip"] + groups["lower_lip"],
            np.maximum(groups["mouth_sock"], groups["eye_sockets"]),
        )
    )
    mask[:, 0] -= groups["ears"]
    # Occlusion on the real nose interior replaces the two printed nostrils.
    # Only neighbours inside the local normal hemisphere can obstruct light.
    x, y, z = vertices.T
    near = (
        (np.abs(x) < 0.024)
        & (np.abs(y - eye_y + joint[1] + (0.037 if role == "AnchorF" else 0.043)) < 0.021)
        & (z > 0.091)
        & (groups["skin"] > 0)
    )
    sample = vertices[near]
    n = normals(vertices, faces)[near]
    distance, other = cKDTree(sample).query(sample, 128)
    direction = unit(sample[other] - sample[:, None])
    horizon = (direction * n[:, None]).sum(2).clip(0, 1) * np.maximum(0, 1 - distance / 0.016)
    cavity = np.partition(horizon, -16, axis=1)[:, -16:].mean(1)
    mask[near, 1] = -np.clip((cavity - 0.19) * 1.55, 0, 1)
    mask[eyes] = eye_uv[eyes]
    labels = np.zeros(len(faces), dtype=np.int32)
    labels[eyes[faces].any(1)] = 1
    labels[(groups["tongue"] + groups["gums"])[faces].any(1)] = 2
    labels[groups["teeth"][faces].sum(1) >= 2] = 3

    expr = dict(zip(model["expression_names"], model["expression_basis"]))

    def pair(key):
        return expr[key + "_l"] + expr[key + "_r"]

    funnel = sum(expr["lip_funneler_" + side] for side in ["lt", "lb", "rt", "rb"])
    # Blend the shape of a vowel independently from jaw opening. Keep eyebrow
    # motion separate from the eyelids so it does not prevent a complete blink.
    shapes = {
        "Blink": blink,
        "Speech": speech,
        "Smile": corner,
        "Round": 0.39 * pair("lip_pucker") + 0.23 * funnel,
        "Wide": 0.38 * pair("lip_stretcher") + 0.08 * pair("dimpler"),
        "Brow": 0.48 * pair("inner_brow_raiser") + 0.38 * pair("outer_brow_raiser"),
        "Focus": 0.42 * pair("brow_lowerer") + 0.09 * pair("lip_corner_depressor"),
        # A blink must be able to seal the lids without relaxing the mouth.
        # Isolate the cheek and the eyelid from the lip-corner pull.
        "Cheek": 0.48 * pair("cheek_raiser"),
        "Reveal": 0.34 * pair("upper_lip_raiser") + 0.13 * pair("lower_lip_depressor"),
        "Alert": 0.38 * pair("upper_lid_raiser"),
        "Concern": 0.48 * pair("inner_brow_raiser") + 0.32 * pair("lip_corner_depressor"),
        "Tighten": 0.47 * pair("lid_tightener"),
        # A lingual consonant can raise the tip without lifting the jaw.
        "Tongue": (0.365 * expr["tongue_up"] + 0.089 * expr["tongue_out"]) * groups["tongue"][:, None],
    }
    if role == "AnchorF":
        # The brow-lowering morph folds the open lid under the lash line.
        # Adding those normals to Blink reverses the front of the closed
        # lid. Let Blink carry the lid margin while retaining the brow arc.
        def ramp(u):
            u = np.clip(u, 0, 1)
            return u * u * (3 - 2 * u)

        x, y, z = vertices.T * 1000
        h = y - 1000 * (eye_y - joint[1])
        lid = (
            ramp((z - 67) / 14)
            * ramp((h + 3) / 5)
            * ramp((14 - h) / 7)
            * ramp((21 - np.abs(np.abs(x) - 31)) / 9)
        )
        shapes["Focus"] *= 1 - 0.74 * lid[:, None]
        # When rounding the lips the lateral seal closes first. The corner
        # vertices on the cheek follow the lips, never the dental arch.
        # A hard change in depth at the lip mask folds a dark triangle
        # over the cheek in three-quarter view. Blend the pucker across
        # the commissure and gradually release the seal towards the skin.
        seal = corners * np.minimum(1, groups["lower_lip"] + groups["upper_lip"])
        shapes["Round"][:, 1] += seal * (0.0015 * groups["lower_lip"] - 0.0008 * groups["upper_lip"])
        shapes["Round"][:, 2] += 0.0021 * corners
    # The projected texture includes the relaxed commissure. Raising the
    # upper lip alone straightens it into a grimace when the jaw opens.
    # Keep the lip margins together at both ends without bending the teeth.
    lip = (groups["upper_lip"] + groups["lower_lip"]) > 0
    half = np.percentile(np.abs(vertices[lip, 0]), 98)
    height = np.median(vertices[lip, 1])
    x, y, z = vertices.T
    tissue = (groups["teeth"] + groups["gums"] + groups["tongue"]) == 0
    surface = np.clip((z - 0.057) / 0.025, 0, 1) * tissue
    sweep = np.exp(-(((np.abs(x) - half) / 0.015) ** 2) - ((y - height) / 0.021) ** 2)
    arc = surface * sweep * np.minimum(np.abs(x) / half, 1)
    shapes["Smile"][:, 1] += (0.0042 if role == "AnchorF" else 0.0051) * arc
    shapes["Smile"][:, 2] -= 0.0015 * arc
    tongue = groups["tongue"] > 0
    speech[tongue] += 0.108 * expr["tongue_up"][tongue] + 0.071 * expr["tongue_out"][tongue]
    fit_mouth(role, vertices, faces, groups, shapes, uv, mask)
    mesh = Mesh(f"{role}_Head", location=joint)
    mesh.extras["eyelids"] = eyelid_rows(vertices, faces[labels == 0], groups, blink)
    # Add one ring of neighbouring tissue to avoid a sharp transition
    # from the vermilion to the cheek. Preserve original eyelid indices.
    mouth = lip.copy()
    mouth[faces[lip[faces].any(1)]] = True
    enamel = (groups["teeth"] > 0) & (np.abs(x) < 0.020) & (np.abs(mask[:, 1]) < 0.63)
    refinement = {"Face": mouth | (groups["ears"] > 0), "Teeth": enamel}
    for index, mat in enumerate(("Face", "Cornea", "MouthInner", "Teeth")):
        active = refinement.get(mat, np.zeros(len(vertices), dtype=bool))
        add_head_surface(mesh, vertices, faces[labels == index], mat, uv, mask, shapes, active)
    lobes = (groups["ears"] > 0.9) & (np.abs(vertices[:, 0]) > 0.062) & (vertices[:, 2] < 0.03)
    return mesh, vertices[lobes]
