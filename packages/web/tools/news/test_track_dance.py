"""Source attribution when the dancer on the right is partly out of shot."""

import numpy as np
from track_dance import clean


def test_missing_left_arm_never_reuses_the_right_arm_or_leg_as_markers():
    tracks = np.broadcast_to([144.0, 120.0, 0.97], (27, 3, 14, 3)).copy()
    tracks[:, :, 10:12, 1] = 212
    tracks[:, :, 12:, 1] = 275
    body = tracks[:, 2]
    body[:, 4:8, :2] = [[152, 126], [192, 126], [188, 118], [185, 151]]
    body[:, 9, :2] = [201, 153]
    body[:, 11, :2] = [169, 212]
    body[8, 3, 2] = 0  # No shoulder, but a dot was found for the elbow.
    body[10, 5] = body[10, 6]
    body[10, 7] = body[10, 4]
    body[12, 7] = body[12, 6]
    body[14, 7, :2] = [196, 162]  # First dash on the sloping thigh.
    body[16, 7, :2] = [197, 164]
    body[18, 7, :2] = [187, 161]  # Real hand level with the hip, off the dashed line.
    estimates = np.full((len(body), 3, 17, 3), np.nan)
    estimates[16, 2, 9] = [180, 149, 0.37]

    _, markers, recovered = clean(tracks, estimates)
    elbow, wrist = 1 << 5, 1 << 7
    assert not markers[8, 2] & elbow
    assert not markers[10, 2] & (elbow | wrist)
    assert markers[10, 2] & (1 << 4) and markers[10, 2] & (1 << 6)
    assert not np.any(markers[[12, 14, 16], 2] & wrist)
    assert recovered[16, 2] & wrist
    assert markers[18, 2] & wrist
