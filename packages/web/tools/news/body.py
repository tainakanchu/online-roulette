"""Build a clothed fitting form from GNM Body cross sections and pose the arms and hands."""

from functools import lru_cache

import numpy as np
from figure import fit_figure
from geometry import Mesh, curve
from hands import pose_hand
from head import checked
from scipy.interpolate import PchipInterpolator


@lru_cache(maxsize=1)
def body_sections():
    # Smooth over the scan at the scale of an undershirt. The arm and neck
    # weights remove limbs and head from the chest measurements.
    with np.load(checked("body.npz"), allow_pickle=False) as model:
        names = list(model["joint_names"])
        joints = [
            names.index(n) for n in ("hips", "spine_1", "spine_2", "spine_3", "right_shoulder", "left_shoulder")
        ]
        torso = model["skinning_weights"][joints].sum(0) > 0.56
        points = model["template_vertex_positions"][torso]
    measurements = []
    for height in (0.88, 0.95, 1.0, 1.07, 1.14, 1.21, 1.28, 1.34, 1.39):
        section = points[np.abs(points[:, 1] - height) < 0.019]
        front, back = np.percentile(section[:, 2], [99, 1])
        measurements.append([np.percentile(np.abs(section[:, 0]), 99), (front - back) / 2])
    return np.array(measurements)


def card_point(point):
    x, y, z = point
    angle = np.radians(10)
    c, s = np.cos(angle), np.sin(angle)
    z -= 0.0015
    return np.array([x, 1.32 + c * y + s * z, 0.42 - s * y + c * z])


class Body:
    def __init__(self, role):
        self.role = role
        self.crew = role == "AD"
        self.female = role == "AnchorF"
        self.x = 0 if self.crew else 0.85 if self.female else -0.85
        self.shoulder = 1.396 if self.crew else 1.129 if self.female else 1.181
        self.eye = 1.578 if self.crew else 1.273 if self.female else 1.330
        self.neck = 0.054 if self.crew else 0.050 if self.female else 0.057
        self.joint = (
            (self.x, 1.455, 0.095)
            if self.crew
            else (self.x, 1.178, -0.524)
            if self.female
            else (self.x, 1.238, -0.542)
        )
        self.center = self.joint[2] - (0.004 if self.crew else 0.015)
        self.origin = (0, 0, 0) if self.crew else (0, 0.08, -0.55)
        self.hip = 0.88 if self.crew else 0.60
        self.arms = {}
        self.legs = {}
        self.hands = {}
        self.form = self.measure()
        self.mesh = self.layer("Body")
        self.mesh.extras["joints"] = []
        for side in (-1, 1):
            self.arm(side)
            self.leg(side)
            knee = 18 if self.crew else 22
            self.mesh.extras["joints"][-1]["leg"] = (self.legs[side][[0, knee, 36], :3] - self.origin).tolist()

        self.trousers = fit_figure(self)

    def layer(self, name):
        return Mesh(f"{self.role}_{name}", self.origin, (self.x, *self.origin[1:]))

    def measure(self):
        # Fit the trunk to the seated and standing skeletons. The neck opening
        # and armholes are independent of the chest and waist circumferences.
        # The scanned sections include clothing allowance only after fitting.
        # Retain a distinct chest, abdomen and shoulder slope for each presenter.
        sections = body_sections() * [0.784 if self.female else 0.872, 0.791 if self.female else 0.84]
        sections[:, 0] += np.array([0.011, 0.012, 0.014, 0.012, 0.008, 0.005, 0.004, 0.001, 0.002]) * (
            0.47 if self.female else 0.67 if self.crew else 1
        )
        bottom = self.hip
        shoulder = self.shoulder
        ys = np.linspace(bottom, shoulder - 0.054, len(sections))
        ys = np.r_[ys, shoulder - 0.025, shoulder, shoulder + 0.023]
        half = 0.137 if self.female else 0.153
        sections = np.vstack([sections, [half, 0.075], [0.100, 0.063], [self.neck - 0.002, self.neck - 0.002]])
        z = np.interp(
            ys,
            [bottom, shoulder - 0.28, shoulder - 0.10, shoulder],
            [0.072, 0.072, 0.076, self.center]
            if self.crew
            else [-0.574, -0.584, self.center - 0.015, self.center],
        )
        x = np.interp(ys, [bottom, shoulder], [-0.04 if self.crew else 0.0, 0.0])
        return PchipInterpolator(ys, np.column_stack((x, z, sections)))

    def torso(self, y, phi, allowance=0.0):
        x, z, rx, rz = np.moveaxis(self.form(np.clip(y, self.hip, self.shoulder + 0.023)), -1, 0)
        c = np.cos(phi)
        return np.stack(
            np.broadcast_arrays(
                x + (rx + allowance) * np.sin(phi), y, z + (rz + allowance) * np.sign(c) * np.abs(c) ** 0.82
            ),
            axis=-1,
        )

    def arm(self, side):
        top = self.shoulder
        if self.crew:
            wrist = card_point((side * 0.206, -0.049, -0.085))
            control = [
                (0.097, 1.332, 0.085, 0.038),
                (0.174, 1.344, 0.093, 0.056),
                (0.197, 1.248, 0.119, 0.051),
                (0.222, 1.136, 0.148, 0.042),
                (0.231, 1.076, 0.184, 0.037),
                (0.226, 1.109, 0.237, 0.039),
                (0.215, 1.18, 0.293, 0.034),
                (*[side * wrist[0], wrist[1], wrist[2]], 0.025),
            ]
            self.hands[side] = pose_hand(side, wrist, (0.27, 0.17, 0.95), (0, 1, -0.18), grip=True, scale=0.94)
        else:
            wrist = (side * 0.097, (0.866 if self.female else 0.870) - side * 0.0035, -0.168 - side * 0.014)
            radius = 0.043 if self.female else 0.049
            x = 0.159 if self.female else 0.175
            elbow = 0.194 if self.female else 0.213
            elbow_y = 0.868 if self.female else 0.891
            elbow_z = -0.38 if self.female else -0.39
            control = [
                (x - 0.076, top - 0.064, self.center, 0.034),
                (x, top - 0.052, self.center + 0.008, radius + 0.007),
                (x + 0.016, top - 0.145, self.center + 0.047, radius * 1.04),
                (elbow, elbow_y + 0.051, elbow_z - 0.054, radius * 0.91),
                (elbow, elbow_y, elbow_z, 0.037 if self.female else 0.04),
                (elbow - 0.017, (elbow_y + 0.864) * 0.5, elbow_z + 0.062, 0.039),
                (0.143, 0.868, -0.251, 0.033),
                (0.097, wrist[1], wrist[2], 0.026),
            ]
            forward = (-0.765, -0.065 if side < 0 else 0.004, 0.64)
            self.hands[side] = pose_hand(
                side, wrist, forward, (-0.12, 1, -0.16), scale=0.86 if self.female else 0.94
            )
        sections = curve(control, 56)
        # Deltoid volume peaks below the acromion, forearm bulk on the thumb side of the elbow.
        u = np.arange(len(sections))
        sections[:, 3] += 0.0028 * np.exp(-(((u - 12) / 4.4) ** 2)) + 0.0018 * np.exp(-(((u - 40) / 3.7) ** 2))
        sections[:, 0] *= side
        self.arms[side] = sections
        joints = sections[[8, 32, 56], :3] - self.origin
        self.mesh.extras["joints"].append(
            {
                "arm": joints.tolist(),
                "palm": self.hands[side][7].tolist(),
                "open": np.asarray(self.hands[side][6]).tolist(),
                "fingers": (self.hands[side][4] - self.origin).tolist(),
            }
        )

    def leg(self, side):
        if self.crew:
            control = [
                (0.09, 0.92, 0.046, 0.082),
                (0.097, 0.73, 0.051, 0.074),
                (0.094, 0.48, 0.074, 0.052),
                (0.107, 0.29, 0.036, 0.043),
                (0.118, 0.095, 0.018, 0.031),
            ]
        else:
            control = [
                (0.079, 0.639, -0.56, 0.075),
                (0.085, 0.624, -0.41, 0.072),
                (0.092, 0.595, -0.227, 0.062),
                (0.096, 0.52, -0.136, 0.055),
                (0.099, 0.375, -0.14, 0.043),
                (0.1, 0.161, -0.157, 0.031),
            ]
        sections = curve(control, 36)
        sections[:, 0] *= side
        if not self.crew:
            # Seat and floor contact are set by the furniture. Set different
            # thigh and shank lengths while keeping both soles on that floor.
            hinge = 22
            target = [0.532, -0.181] if self.female else [0.563, -0.138]
            delta = target - sections[hinge, 1:3]
            blend = np.interp(np.arange(37), [0, hinge, 36], [0, 1, 0])
            sections[:, 1:3] += blend[:, None] * delta
        if self.crew:
            sections[:, 0] -= 0.04
            sections[:, 2] += 0.029 * side
        self.legs[side] = sections
