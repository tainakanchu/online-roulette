# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "opencv-python-headless==4.13.0.92"]
# ///
"""Bake the presenter's jacquard from the supplied 24 fps turntable.

uv run tools/news/jacquard.py /path/to/announcer-tpose-360-ref-outfit-final.mp4
"""

import argparse
import hashlib
from pathlib import Path

import cv2 as cv
import numpy as np
from video_landmarks import FRAME_COUNT, VIDEO_SHA256

# Nearest frames to the eight compass points in newsTurntable.ts.
VIEWS = (0, 64, 108, 161, 216, 272, 324, 378)
RADIUS = 4
WIDTH, HEIGHT = 2048, 1280
TARGET = Path(__file__).parents[2] / "public/models/news/jacquard.webp"


def samples(path):
    wrong_video = hashlib.sha256(path.read_bytes()).hexdigest() != VIDEO_SHA256
    if wrong_video:
        raise ValueError("Expected announcer-tpose-360-ref-outfit-final.mp4")
    keep = {(v + i) % FRAME_COUNT for v in VIEWS for i in range(-RADIUS, RADIUS + 1)}
    capture = cv.VideoCapture(str(path))
    images = {}
    try:
        for index in range(FRAME_COUNT):
            available = capture.grab()
            missing_frame = not available
            if missing_frame:
                raise ValueError(f"Missing frame {index}")
            unused = index not in keep
            if unused:
                continue
            ok, frame = capture.retrieve()
            corrupt_frame = not ok
            if corrupt_frame:
                raise ValueError(f"Cannot decode frame {index}")
            images[index] = frame[270:520, 540:740].copy()
    finally:
        capture.release()
    return images


def register(images, center):
    # The hem moves independently of the waistband. A single rigid alignment
    # would retain a double image of the folds at oblique angles.
    ref = images[center]
    yy, xx = np.indices(ref.shape, dtype=np.float32)
    base = ref.astype(np.float32)
    color = base.copy()
    weight = np.ones_like(color)
    for delta in range(-RADIUS, RADIUS + 1):
        reference = delta == 0
        if reference:
            continue
        frame = images[(center + delta) % FRAME_COUNT]
        flow = cv.calcOpticalFlowFarneback(ref, frame, None, 0.5, 3, 17, 4, 5, 1.1, 0)
        aligned = cv.remap(frame, xx + flow[..., 0], yy + flow[..., 1], cv.INTER_CUBIC)
        confidence = 1 / (1 + ((aligned - base) / 9) ** 2)
        color += aligned * confidence
        weight += confidence
    return color / weight


def project_panel(sector, fraction, v):
    # The belt occupies rows 0–12 and the skirt starts below its seam in
    # the 200×250 crop. Borrowing another strip would repeat a body motif.
    y = np.where(v < 0.08, 0.5 + 145 * v, 15.8 + 230 * (v - 0.08) / 0.92)
    # Half widths, depths and centre offsets in pixels, measured at the
    # corresponding rows of the fitted turntable. An outline alone misses
    # the horizontal shift at the hips between front and oblique views.
    knots = (16, 28, 41, 56, 76, 106, 135, 189, 245)
    width = np.interp(y, knots, (48, 55, 60, 63, 66, 69, 70, 76, 82))
    depth = np.interp(y, knots, (37, 42, 45, 47, 50, 52, 53, 56, 60))
    axis = np.interp(y, knots, (5, 5, 5, 3, 1.5, 0, -0.5, -0.75, -1))
    yaw = 2 * np.pi * sector / len(VIEWS)
    arc = 2 * np.pi * fraction
    x = width * np.sin(arc)
    z = depth * np.cos(arc) + axis
    px = 99.5 + x * np.cos(yaw) - z * np.sin(yaw)
    # At the front and back the flare projects slightly lower.
    py = y + 2.3 * (y / 246) ** 2 * np.cos(arc) ** 2
    return px.astype(np.float32), py.astype(np.float32)


def panel(images, center, color):
    merged = register(images, center)
    # Flow can miss part of a narrow motif during the turn. Only the
    # horizontal detail lost to that motion comes from the centre frame.
    loss = images[center] - merged
    merged += 1.19 * (loss - cv.GaussianBlur(loss, (7, 1), 1.35))
    # Skin and lining are separate surfaces in the rig. Extend the cloth
    # just above the filmed slit into its allowance, or a second opening
    # stays on the fabric when the real vent moves.
    rows = np.arange(merged.shape[0])[:, None]
    rear = center == VIEWS[len(VIEWS) // 2]
    if rear:
        # In the original crop the opening starts at (104, 174).
        depth = np.clip((rows - 174) / 74, 0, 1)
        gap = 2.65 + 5.93 * depth - abs(np.arange(merged.shape[1]) - 104)
        lining = (np.clip(gap * 0.5 + 1, 0, 1) * np.clip(depth * 16, 0, 1)).astype(
            np.float32
        )
        merged += (np.roll(merged, 89, axis=0) - merged) * lining
        color = color.astype(np.float32)
        color += (np.roll(color, 89, axis=0) - color) * lining[..., None]
    # A broad blur across the set, hem and belt seam produces a dark halo.
    cloth = (((rows >= 16) | (rows <= 13)) & (rows <= 247) & (merged < 125)).astype(
        np.float32
    )

    def ground(sx, sy):
        mass = cv.GaussianBlur(cloth, (0, 0), sx, sigmaY=sy)
        signal = cv.GaussianBlur(merged * cloth, (0, 0), sx, sigmaY=sy)
        return signal / np.maximum(mass, 1e-5)

    # Isotropic high-pass filtering also removes long vertical runs of
    # warp. Retain those runs but attenuate the broad studio lighting.
    yarn = merged - ground(5.1, 5.1)
    contrast = cv.GaussianBlur(np.square(yarn) * cloth, (0, 0), 10)
    backing = ground(24, 17)
    ribs = ground(3.6, 17) - backing
    # Full-height bands are mostly illumination. Keeping all of them
    # would pin a stripe to the moving cloth as the real folds swing.
    ribs -= 0.25 * (ground(4, 47) - ground(24, 47))
    relief = (yarn + 1.51 * ribs + 0.447 * (backing - 67)) / np.sqrt(contrast + 62)
    # The video subsamples chroma. Preserve only broad dye variation and
    # use luminance for the height field to avoid noisy coloured specks.
    tone = cv.GaussianBlur(color.astype(np.float32) * cloth[..., None], (0, 0), 2.25)
    gray = cv.cvtColor(tone, cv.COLOR_BGR2GRAY)
    dye = tone / np.maximum(gray[..., None], 2) - 1
    return np.dstack((relief, np.clip(dye, -0.18, 0.26)))


def unwrap(frames):
    images = {i: cv.cvtColor(frame, cv.COLOR_BGR2GRAY) for i, frame in frames.items()}
    # Keep the centre of each view. A full-width crossfade would superpose
    # two different parts of the pattern wherever the silhouette departs
    # from the ellipse. The last join wraps across the centre-back vent.
    u = (np.arange(WIDTH, dtype=np.float32) + 0.5) / WIDTH - 0.5
    v = (np.arange(HEIGHT, dtype=np.float32)[:, None] + 0.5) / HEIGHT
    value = np.zeros((HEIGHT, WIDTH, 4), np.float32)
    norm = np.zeros(WIDTH, np.float32)
    for sector, center in enumerate(VIEWS):
        distance = np.abs((u - sector / len(VIEWS) + 0.5) % 1 - 0.5) * len(VIEWS)
        use = distance < 0.84
        t = np.clip((0.84 - distance[use]) / 0.68, 0, 1)
        w = t * t * (3 - 2 * t)
        px, py = project_panel(sector, u[use], v)
        source = panel(images, center, frames[center])
        value[:, use] += cv.remap(source, px, py, cv.INTER_CUBIC) * w[:, None]
        norm[use] += w * w
    # Neighbouring views share the folds. Full variance compensation at
    # the joins would brighten them twice. Chroma needs no compensation.
    pattern = value[..., 0] / norm**0.31
    dye = value[..., 1:]
    return pattern - pattern.mean(), dye - dye.mean(
        axis=(0, 1), dtype=np.float64
    ).astype(np.float32)


def weave(value, dye=None):
    # The source resolves the motif, not individual threads. Reconstruct
    # crossings on a fixed loom so the raised parts follow its contours.
    rng = np.random.default_rng(20261228)
    y, x = np.indices(value.shape, dtype=np.float32)
    # Continuous stripes look like scanner lines. Vary the twist over short
    # runs of each yarn and change which yarn is exposed along the motif.
    fibers = rng.standard_normal(value.shape, dtype=np.float32)
    # A constant twill phase leaves a diagonal grid even after mip filtering.
    # Let neighbouring yarns bend together, without displacing the film motif.
    tension = rng.standard_normal((*value.shape, 2), dtype=np.float32)
    bend = cv.GaussianBlur(tension, (0, 0), 4.2) * 12
    u, v = x + bend[..., 0], y + bend[..., 1]
    warp = cv.GaussianBlur(fibers, (1, 21), 3.5)
    weft = cv.GaussianBlur(fibers, (19, 1), 3.17)
    warp = cv.remap(warp, u, v, cv.INTER_CUBIC, borderMode=cv.BORDER_WRAP)
    weft = cv.remap(weft, u, v, cv.INTER_CUBIC, borderMode=cv.BORDER_WRAP)
    ridge = value + 1.08 * (value - cv.GaussianBlur(value, (0, 0), 2.35))
    # Shorter runs across the hips cover fewer source pixels per radian.
    # Restore horizontal contrast along the side panels only.
    side = np.sin(2 * np.pi * x / value.shape[1]) ** 2
    ridge += 1.23 * side * (value - cv.GaussianBlur(value, (19, 1), 3.12))
    # The lighting of a long fold cannot change which yarn passes above.
    local = ridge - 0.7 * cv.GaussianBlur(value, (0, 0), 8)
    exposed = 0.5 + 0.44 * np.tanh(local)
    stitch = 3.23 * (warp * exposed + weft * (1 - exposed)) + 0.108 * fibers
    # Recover the thread crossings without outlining the whole motif.
    stitch += 0.412 * (stitch - cv.GaussianBlur(stitch, (0, 0), 1.15))
    lift = np.tanh(3.6 * ridge + 0.56 * stitch)
    twill = np.cos(np.pi * 0.5 * (u + v) + 0.58 * stitch)
    raised = 0.668 * ridge + 0.092 * lift + 0.073 * (ridge**2 - 1.5)
    # The sRGB texture stores a relative reflectance. Its linear average
    # is held fixed, so lower mip levels preserve the original dye.
    reflectance = 1 + 0.335 * raised + 0.14 * stitch + 0.082 * twill * lift
    linear = 0.22 * np.clip(reflectance, 0.21, 2.35)
    has_dye = dye is not None
    if has_dye:
        linear = linear[..., None] * np.clip(1 + 1.8 * dye, 0.74, 1.26)
    return np.rint(255 * (1.055 * linear ** (1 / 2.4) - 0.055)).astype(np.uint8)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--output", type=Path, default=TARGET)
    args = parser.parse_args()
    pattern, dye = unwrap(samples(args.video))
    result = weave(pattern, dye)
    saved = cv.imwrite(str(args.output), result, [cv.IMWRITE_WEBP_QUALITY, 85])
    if not saved:
        raise OSError(args.output)


if __name__ == "__main__":
    main()
