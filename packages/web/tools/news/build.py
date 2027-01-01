# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5","scipy==1.16.3"]
# ///
"""Generate the people, clothes and equipment independently. No DCC runtime required."""

import numpy as np
from body import Body, card_point
from geometry import Mesh, curve, glb
from hair import bind_head_contact, build_hair
from head import INPUTS, build_head, checked
from head_visibility import bake_visibility
from headset import equipment
from menswear import lapel_microphone
from tailoring import outfit


def surface_depth(mesh, material, x, y):
    # Intersect a camera-facing ray with the finished lapel and take the outer fold.
    hits = []
    for attrs, triangles in mesh.parts[material]:
        a, b, c = np.moveaxis((attrs["POSITION"] + mesh.origin)[triangles], 1, 0)
        ab, ac = b - a, c - a
        dx, dy = x - a[:, 0], y - a[:, 1]
        det = ab[:, 0] * ac[:, 1] - ac[:, 0] * ab[:, 1]
        valid = np.abs(det) > 1e-11
        det = np.where(valid, det, 1)
        u = (dx * ac[:, 1] - dy * ac[:, 0]) / det
        v = (dy * ab[:, 0] - dx * ab[:, 1]) / det
        inside = valid & (u >= 0) & (v >= 0) & (u + v <= 1)
        hits.extend((a[:, 2] + u * ab[:, 2] + v * ac[:, 2])[inside])
    return max(hits)


def microphone(body, jacket):
    if not body.female:
        return lapel_microphone(body, jacket, surface_depth)
    mic = body.layer("Microphone")
    # A blouse has no lapel edge to hide a cut cable. Pin the spring to a gather
    # and bring the slack back through its keeper, behind the front leaf.
    x, y = 0.0635, body.shoulder - 0.0885
    point = np.array([x, y, surface_depth(jacket, "JacketF", x, y)])
    mic.extras["lapelPoint"] = (point - mic.origin).tolist()
    a = np.radians(7.0)
    basis = np.array([[np.cos(a), np.sin(a), 0], [-np.sin(a), np.cos(a), 0], [0, 0, 1]]) / 1000

    def place(mm):
        return point + mm @ basis

    # Roll both lips of the spring so that even grazing light catches its rim.
    leaf = curve(
        [
            [4, -1.3, 1.55],
            [-3, -1.1, 1.35],
            [-8.9, 0.6, 1.62],
            [-10.3, 1.2, 1.58],
            [-8.0, 2.1, 1.69],
            [-3.1, 2.7, 2.06],
            [2, 3.0, 2.31],
            [6.7, 2.85, 2.12],
            [9, 2.52, 1.28],
        ],
        25,
    )
    theta = np.arange(12) * np.pi / 6
    dx, dz = np.gradient(leaf[:, :2], axis=0).T
    norm = np.hypot(dx, dz)[:, None]
    lx, lz, radius = leaf.T[:, :, None]
    curve_z = 0.41 * np.sin(theta) * (1 + 0.42 * np.cos(theta) ** 2)
    rolled = np.stack(
        [lx - dz[:, None] * curve_z / norm, radius * np.cos(theta), lz + dx[:, None] * curve_z / norm], axis=2
    )
    mic.surface(place(rolled), "Clip", True)
    mic.tube(
        place([[0, 0, -1.5], [0, 0, 0.3], [0, 0, 2.7], [0, 0, 3.8]]),
        [0.0019, 0.00165, 0.00155, 0.0018],
        "Clip",
    )
    mic.tube(place([[0, 0, 3.7], [0, 0, 4.0]]), 0.00102, "Mic")
    mic.tube(place([[6.5, 0, 2.5], [6.5, 0, 5.5]]), 0.00216, "Clip")

    # Keep the grille and stem coaxial. An ellipsoid buried in a cone makes
    # a sawtooth seam where the oblique triangles of the two shells meet.
    def barrel(profile, material):
        h, r = np.asarray(profile).T[:, :, None]
        angle = np.arange(24) * np.pi / 12
        section = np.stack(np.broadcast_arrays(7 + r * np.sin(angle), h, 6 + r * np.cos(angle)), axis=-1)
        mic.surface(place(section), material, True)

    barrel([[-4.9, 0.78], [-4.2, 1.00], [-3.26, 1.16], [-2.9, 1.21]], "Mic")
    barrel(
        [[-3.14, 1.22], [-3.1, 1.42], [-2.78, 1.60], [4.25, 1.8], [4.94, 2.22], [5.48, 2.31], [5.67, 2.21]],
        "Clip",
    )
    barrel(
        [
            [5.67, 2.21],
            [5.79, 2.92],
            [6.3, 3.42],
            [7.35, 3.84],
            [10.9, 3.95],
            [12.4, 3.72],
            [13.6, 3.12],
            [14.57, 2.1],
            [15.1, 1.05],
            [15.24, 0.01],
        ],
        "Mic",
    )
    slack = [
        [7, -4.62, 6.0],
        [6.83, -7.81, 5.8],
        [5.32, -11.36, 5.42],
        [2.54, -13.24, 5.12],
        [-1.18, -13.13, 4.94],
        [-4.49, -11.1, 4.39],
        [-6.45, -7.31, 3.35],
        [-6.92, -2.75, 1.87],
        [-6.13, 0.34, -1.16],
    ]
    # The cable must turn behind the keeper even on the thick lapel.
    lead = curve(slack, 28)
    lead[-2:] += [[0.74, 0, -0.65], [2.15, 0, -1.7]]
    mic.tube(place(lead), 0.000565, "Mic", 8)
    mic.tube(place(lead[-5:-2]), [0.00072, 0.00102, 0.001], "Clip")
    return mic


def cue():
    origin = (0, 1.32, 0.42)
    card = Mesh("CueCard", origin)
    card.box((0, 0, -0.011), (0.406, 0.306, 0.006), "CueCover", card_point)
    card.box((0, 0, -0.003), (0.4, 0.3, 0.007), "CuePaper", card_point)
    for cx in np.linspace(-0.182, 0.182, 14):
        points = [
            card_point((cx, 0.145 + 0.013 * np.sin(a), -0.005 + 0.014 * np.cos(a)))
            for a in np.linspace(0, np.pi * 2, 33)
        ]
        card.tube(points, 0.0016, "CueSpiral", 8)
    page = Mesh("CueCardPage", origin)
    uv = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])
    page.add(
        [card_point((x, y, 0.0015)) for x, y in (uv - 0.5) * [0.4, 0.3]], [[0, 1, 2], [0, 2, 3]], "CuePage", uv
    )
    return card, page


def main():
    for name in INPUTS:
        checked(name, download=True)
    anchors, crew, clothes, gear, fitting = [], [], [], [], []
    for role in ["AnchorM", "AnchorF", "AD"]:
        form = Body(role)
        head, ears = build_head(role, form.joint, form.eye, form.neck)
        cap, hairs = build_hair(role, form.joint, form.eye, head)
        bind_head_contact(head, cap, hairs)
        if form.female:
            bake_visibility(head, cap)
        people = crew if form.crew else anchors
        people.extend([form.mesh, head, cap, hairs])
        garments, jacket = outfit(form)
        # Fit the sleeve under the jacket before separating it. The fitting room
        # can remove the jacket, while neither broadcast camera can see through it.
        for garment in garments:
            if form.crew:
                crew.append(garment)
                continue
            if garment.name in {"AnchorF_Blouse", "AnchorF_Jacket"}:
                fitting.append(garment)
                continue
            if "ShirtSleeve" in garment.parts:
                sleeves = form.layer("ShirtSleeves")
                sleeves.parts["ShirtSleeve"] = garment.parts.pop("ShirtSleeve")
                fitting.append(sleeves)
            clothes.append(garment)
        if form.crew:
            gear.extend(equipment(form, jacket, head, cap, surface_depth))
            gear.extend(cue())
        else:
            gear.append(microphone(form, jacket))
        if form.female:
            jewelry = Mesh("AnchorF_Jewelry", location=form.joint)
            for side in [-1, 1]:
                lobe = ears[ears[:, 0] * side > 0]
                target = [0.075 * side, lobe[:, 1].min() + 0.0015, 0.012]
                index = np.argmin(np.linalg.norm(lobe - target, axis=1))
                jewelry.ellipsoid(
                    lobe[index] + [0.001 * side, -0.001, 0.002], (0.0034, 0.0045, 0.0035), "Gold", 16, 10
                )
            gear.append(jewelry)
    glb("news-anchors.glb", anchors)
    glb("news-ad.glb", crew)
    glb("news-wardrobe.glb", clothes)
    glb("news-fitting.glb", fitting)
    glb("news-equipment.glb", gear)


if __name__ == "__main__":
    main()
