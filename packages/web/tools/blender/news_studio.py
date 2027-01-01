# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Deterministic metre-scale news studio, authored in game coordinates (Y up, Z front).

Blender -b --factory-startup -noaudio --python news_studio.py -- [--skip-previews]
Export precedes preview shading: procedural wood, city and screen graphics are
preview-only. No images, lights, cameras or modifiers enter the GLB.
"""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import random
import struct
import sys
import tempfile
import time

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.geometry import interpolate_bezier

ROOT = Path(__file__).resolve().parents[4]
PREVIEW_DIR = Path(os.environ.get("BLENDER_PREVIEW_DIR", Path(tempfile.gettempdir()) / "online-roulette-blender")) / "news-studio"
TAU = math.tau
RNG = random.Random(73017)
MESHES = {}
SCREEN_SIZES = {}


def game_to_blender(p):
    return Vector((p[0], -p[2], p[1]))


def bounds(points):
    return {"min": [round(min(p[i] for p in points), 6) for i in range(3)],
            "max": [round(max(p[i] for p in points), 6) for i in range(3)]}


class Frame:
    def __init__(self, center=(0, 0, 0), yaw=0, normal=None):
        self.center = Vector(center)
        has_normal = normal is not None
        if has_normal:
            z = Vector(normal).normalized()
            reference = Vector((0, 1, 0))
            is_vertical = abs(z.dot(reference)) > 0.98
            if is_vertical:
                reference = Vector((0, 0, -1))
            x = reference.cross(z).normalized()
            y = z.cross(x).normalized()
            self.rotation = Matrix((x, y, z)).transposed()
            return
        self.rotation = Matrix.Rotation(yaw, 3, "Y")

    def point(self, p):
        return self.center + self.rotation @ Vector(p)


class Mesh:
    def __init__(self, name, origin=(0, 0, 0)):
        self.name = name
        self.origin = Vector(origin)
        self.vertices, self.faces, self.materials, self.smooth, self.uvs = [], [], [], [], []
        self.extras = {}

    def add(self, vertices, faces, material, frame=None, smooth=False, uvs=None):
        offset = len(self.vertices)
        self.vertices.extend(frame.point(p) if frame else Vector(p) for p in vertices)
        self.faces.extend(tuple(offset + i for i in f) for f in faces)
        self.materials.extend([material] * len(faces))
        self.smooth.extend(smooth if isinstance(smooth, list) else [smooth] * len(faces))
        self.uvs.extend(uvs if uvs else [None] * len(faces))

    def box(self, center, size, material, bevel=0, frame=None, segments=3):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        for v in bm.verts:
            v.co = Vector(tuple(v.co[i] * size[i] for i in range(3)))
        has_bevel = bevel > 0
        if has_bevel:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=segments, affect="EDGES")
        bm.verts.ensure_lookup_table()
        bm.verts.index_update()
        bm.normal_update()
        vertices = [v.co + Vector(center) for v in bm.verts]
        faces = [[v.index for v in f.verts] for f in bm.faces]
        smoothing = [max(abs(x) for x in f.normal) < 0.999 for f in bm.faces]
        self.add(vertices, faces, material, frame, smoothing)
        bm.free()

    def pipe(self, start, end, radius, material, sides=16, end_radius=None, frame=None):
        a, b = Vector(start), Vector(end)
        axis = (b - a).normalized()
        reference = Vector((0, 1, 0))
        is_vertical = abs(axis.dot(reference)) > 0.95
        if is_vertical:
            reference = Vector((1, 0, 0))
        u = axis.cross(reference).normalized()
        v = axis.cross(u)
        r2 = radius if end_radius is None else end_radius
        vertices = [p + r * (u * math.cos(i * TAU / sides) + v * math.sin(i * TAU / sides))
                    for p, r in ((a, radius), (b, r2)) for i in range(sides)]
        faces = [(i, (i + 1) % sides, (i + 1) % sides + sides, i + sides) for i in range(sides)]
        faces.extend([tuple(reversed(range(sides))), tuple(range(sides, sides * 2))])
        self.add(vertices, faces, material, frame, [True] * sides + [False, False])

    def tube(self, points, radius, material, frame, sides=7, closed=False):
        # A continuous section avoids caps and hard seams at every bend.
        path = [Vector(p) for p in points]
        vertices, faces = [], []
        previous = None
        count = len(path)
        for i, point in enumerate(path):
            prev = (i - 1) % count if closed else max(i - 1, 0)
            nxt = (i + 1) % count if closed else min(i + 1, count - 1)
            tangent = (path[nxt] - path[prev]).normalized()
            # Projecting the previous section through a right angle can
            # collapse it. Carry the frame around sharp bends by rotation.
            first = previous is None
            if first:
                reference = Vector((0, 1, 0)) if abs(tangent.y) < 0.95 else Vector((1, 0, 0))
                normal = (reference - tangent * reference.dot(tangent)).normalized()
            else:
                normal = previous.rotation_difference(tangent) @ normal
            previous = tangent
            across = tangent.cross(normal)
            has_next = i != nxt
            for j in range(sides):
                a = j * TAU / sides
                vertices.append(point + radius * (normal * math.cos(a) + across * math.sin(a)))
                if has_next:
                    k = (j + 1) % sides
                    faces.append((i * sides + j, i * sides + k, nxt * sides + k, nxt * sides + j))
        self.add(vertices, faces, material, frame, True)

    def sphere(self, center, radii, material, segments=20, rings=12, frame=None):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=1)
        bm.verts.ensure_lookup_table()
        bm.verts.index_update()
        # UV-sphere BMesh allocation order varies across processes, including normal accumulation order.
        ordered = sorted(bm.verts, key=lambda vertex: tuple(vertex.co))
        indices = {vertex: i for i, vertex in enumerate(ordered)}
        vertices = []
        for v in ordered:
            p = v.co
            vertices.append(Vector(center) + Vector(tuple(p[i] * radii[i] for i in range(3))))
        faces = []
        for face in bm.faces:
            face_indices = [indices[v] for v in face.verts]
            first = face_indices.index(min(face_indices))
            faces.append(tuple(face_indices[first:] + face_indices[:first]))
        self.add(vertices, sorted(faces), material, frame, True)
        bm.free()

    def ring(self, radius, width, low, high, material, segments=192, start=0, end=TAU):
        vertices = []
        for i in range(segments + 1):
            a = start + (end - start) * i / segments
            for r, y in ((radius - width / 2, low), (radius + width / 2, low),
                         (radius + width / 2, high), (radius - width / 2, high)):
                vertices.append((r * math.sin(a), y, -r * math.cos(a)))
        faces, smooth = [], []
        for i in range(segments):
            for j in range(4):
                faces.append((4 * i + j, 4 * i + (j + 1) % 4, 4 * (i + 1) + (j + 1) % 4, 4 * (i + 1) + j))
                smooth.append(j in (1, 3))
        faces.extend([(3, 2, 1, 0), tuple(4 * segments + i for i in range(4))])
        self.add(vertices, faces, material, smooth=smooth)

    def finish(self, materials):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata([game_to_blender(v - self.origin) for v in self.vertices], [], self.faces)
        names = list(dict.fromkeys(self.materials))
        for name in names:
            data.materials.append(materials[name])
        for f, material, smooth in zip(data.polygons, self.materials, self.smooth):
            f.material_index = names.index(material)
            f.use_smooth = smooth
        has_uv = any(uv is not None for uv in self.uvs)
        if has_uv:
            uv_layer = data.uv_layers.new(name="UVMap")
            for polygon, values in zip(data.polygons, self.uvs):
                for i, loop in enumerate(polygon.loop_indices):
                    # The exporter flips V; compensate to preserve the requested GLB bottom-left UV.
                    uv_layer.data[loop].uv = (values[i][0], 1 - values[i][1]) if values else (0, 0)
        data.update()
        obj = bpy.data.objects.new(self.name, data)
        bpy.context.collection.objects.link(obj)
        obj.location = game_to_blender(self.origin)
        for key, value in self.extras.items():
            obj[key] = value
        return obj


def group(material):
    name = "Studio_" + material
    is_new = name not in MESHES
    if is_new:
        MESHES[name] = Mesh(name)
    return MESHES[name]


def node(name, origin):
    mesh = Mesh(name, origin)
    MESHES[name] = mesh
    return mesh


def box(center, size, material, bevel=0, frame=None):
    group(material).box(center, size, material, bevel, frame)


def pipe(start, end, radius, material, sides=16, end_radius=None, frame=None):
    group(material).pipe(start, end, radius, material, sides, end_radius, frame)


def screen(name, center, width, height, frame=None, material="Screen"):
    f = frame or Frame(center)
    mesh = node(name, f.point((0, 0, 0)))
    mesh.add([(-width / 2, -height / 2, 0), (width / 2, -height / 2, 0),
              (width / 2, height / 2, 0), (-width / 2, height / 2, 0)], [(0, 1, 2, 3)], material,
             f, uvs=[[(0, 0), (1, 0), (1, 1), (0, 1)]])
    mesh.extras["screen_size"] = [width, height]
    SCREEN_SIZES[name] = (width, height)
    return mesh


def border(frame, width, height, trim, depth, material, z=-0.04, bevel=0.01):
    for x in (-width / 2 - trim / 2, width / 2 + trim / 2):
        box((x, 0, z), (trim, height + 2 * trim, depth), material, bevel, frame)
    for y in (-height / 2 - trim / 2, height / 2 + trim / 2):
        box((0, y, z), (width, trim, depth), material, bevel, frame)


def curved_desk_band(low, high, depth, material, bevel=0, offset=0):
    n = 64
    front = [(x, 0.32 + offset - 0.36 * (x / 2.1) ** 2) for x in (-2.1 + 4.2 * i / n for i in range(n + 1))]
    back = [(x, z - depth) for x, z in reversed(front)]
    if material == "DeskTop":
        # The upper edge must leave room for the presenters to bow without moving their papers.
        back = [(x, z + (0.088 if x < 0 else 0.043) * max(0, 1 - ((abs(x) - 0.85) / 0.42) ** 2) ** 2) for x, z in back]
    outline = front + back
    vertices = [(x, y, z) for y in (low, high) for x, z in outline]
    count = len(outline)
    faces = [tuple(reversed(range(count))), tuple(range(count, count * 2))]
    faces.extend((i, (i + 1) % count, (i + 1) % count + count, i + count) for i in range(count))
    mesh = group(material)
    has_bevel = bevel > 0
    if has_bevel:
        bm = bmesh.new()
        vs = [bm.verts.new(v) for v in vertices]
        for face in faces:
            bm.faces.new([vs[i] for i in face])
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        # Only perimeter edges need a fillet; beveling subdivision edges scars the arc.
        bm.normal_update()
        edges = [e for e in bm.edges if e.calc_face_angle(0) > 0.3]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=3, affect="EDGES")
        bm.verts.ensure_lookup_table()
        bm.verts.index_update()
        bm.normal_update()
        mesh.add([v.co for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], material,
                 smooth=[abs(f.normal.y) < 0.999 for f in bm.faces])
        bm.free()
        return
    # The desk outline runs clockwise when seen from above.
    bm = bmesh.new()
    vs = [bm.verts.new(v) for v in vertices]
    for face in faces:
        bm.faces.new([vs[i] for i in face])
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.verts.ensure_lookup_table()
    bm.verts.index_update()
    mesh.add([v.co for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], material,
             smooth=[abs(f.normal.z) > 0.1 and abs(f.normal.y) < 0.9 for f in bm.faces])
    bm.free()


def script_pages(side):
    # Keep a flat centre under both palms. The memo pad supports a few loose sheets,
    # whose already turned outer edge lifts away from the desk.
    paper = group("Paper")
    stack = Frame((side * 0.85, 0.82, -0.12), yaw=math.radians(side * 5))
    # Tiny offsets along the cut edge catch light without leaving air gaps
    # or drawing the hidden faces of every sheet in the stack.
    rng = random.Random(317 + side)
    folds = 19
    section, edges = [], [(3, 2, 1, 0)]
    for layer in range(folds + 1):
        dx = rng.uniform(-0.00008, 0.00008) + 0.00022 * math.sin(layer * 0.63 + side)
        dz = rng.uniform(-0.00006, 0.00006) + 0.00019 * math.cos(layer * 0.47)
        yaw = 0.0015 * math.sin(layer * 0.83) + rng.uniform(-0.0004, 0.0004)
        is_top = layer == folds
        inside = 0 < layer < folds
        height = layer + (rng.uniform(-0.29, 0.29) if inside else 0)
        for x, z in ((-1, -1), (-1, 1), (1, 1), (1, -1)):
            px = dx + 0.105 * x + yaw * 0.1485 * z
            pz = dz + 0.1485 * z - yaw * 0.105 * x
            section.append((px, 0.00629 * height / folds, pz))
        if is_top:
            edges.append(tuple(range(layer * 4, layer * 4 + 4)))
            break
        for i in range(4):
            a, b = layer * 4 + i, layer * 4 + (i + 1) % 4
            edges.append((a, b, b + 4, a + 4))
    paper.add(section, edges, "Paper", stack)
    columns = (0, 0.032, 0.073, 0.145, 0.24, 0.76, 0.855, 0.927, 0.968, 1)
    rows = (0, 0.03, 0.065, 0.13, 0.19, 0.81, 0.87, 0.935, 0.97, 1)
    for layer in (1, 2, 3):
        frame = Frame((side * 0.85 + 0.0017 * layer, 0.82630 + layer * 0.00015, -0.12 + layer * 0.0013),
                      yaw=math.radians(side * 5 + layer * 0.52))
        vertices, uv, faces = [], [], []
        for v in rows:
            for u in columns:
                outer = u if side == 1 else 1 - u
                corner = max(0, (outer - 0.76) / 0.24) ** 1.55
                far = max(0, (v - 0.81) / 0.19) ** 1.52
                near = max(0, (0.19 - v) / 0.19) ** 1.65
                wave = 0.00089 + 0.00054 * math.cos(TAU * (u + 0.23 * side))
                lift = (0.0035 * corner * far + wave * far + 0.00078 * near + 0.00021 * corner) * (layer / 3) ** 2
                vertices.append(((u - 0.5) * 0.21, lift, (v - 0.5) * 0.297))
                uv.append(((1 - u) * 0.5 + (0.5 if side > 0 else 0), v))
        n = len(columns)
        for j in range(len(rows) - 1):
            for i in range(n - 1):
                k = j * n + i
                faces.append((k, k + n, k + n + 1, k + 1))
        paper.add(vertices, faces, "Paper", frame, True, [[uv[i] for i in face] for face in faces])


def pen(side):
    # A capped ballpoint rests on the desk, beside the script packet.
    near = Vector((side * 0.85 - 0.145, 0.8245, -0.21))
    far = Vector((side * 0.85 - 0.13, 0.8245, -0.06))
    axis = (far - near).normalized()
    frame = Frame(near, normal=axis)
    length = (far - near).length
    pipe((0, 0, 0), (0, 0, length), 0.0044, "Tablet", 12, frame=frame)
    pipe((0, 0, -0.014), (0, 0, 0), 0.00065, "ChairMetal", 12, 0.0044, frame)
    for z in (0.034, length - 0.045, length):
        pipe((0, 0, z), (0, 0, z + 0.0022), 0.0045, "ChairMetal", 12, frame=frame)
    box((0, 0.005, length - 0.018), (0.003, 0.0012, 0.034), "ChairMetal", frame=frame)


def rounded_outline(x, y, radius, steps=4):
    for i, (dx, dy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for j in range(steps + 1):
            angle = (i + j / steps) * TAU / 4
            yield (dx * (x - radius) + radius * math.cos(angle),
                   dy * (y - radius) + radius * math.sin(angle))


def tablet_body(frame, half, thickness):
    # Round the corners in the screen plane independently of the casing's thickness.
    layers = [(-thickness, 0.0012), (0.0012 - thickness, 0), (-0.001, 0), (0, 0.0009)]
    vertices, faces = [], []
    for z, inset in layers:
        vertices.extend((x, y, z) for x, y in rounded_outline(0.145 - inset, half - inset, 0.011 - inset))
    n = len(vertices) // len(layers)
    for i in range(len(layers) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    group("Tablet").add(vertices, faces + [tuple(reversed(range(n)))], "Tablet", frame,
                        [True] * len(faces) + [False])
    group("LightBody").add(vertices[-n:], [tuple(range(n))], "LightBody", frame)


def tablet():
    # Tilt the display towards the second seat. Its near lip and the foot of
    # the folding folio both touch the stone instead of dangling from a single pivot.
    normal = Vector((-0.288, 0.947, -0.143)).normalized()
    height = 0.205
    thickness = 0.0085
    half = height / 2
    base = 0.82
    centre_y = base + half * math.sqrt(1 - normal.y ** 2) + thickness * normal.y
    f = Frame((1.5, centre_y, -0.408), normal=normal)
    tablet_body(f, half, thickness)
    display = Frame(f.point((0, 0, 0.0006)), normal=normal)
    screen("TabletScreen", display.center, 0.263, 0.174, display)
    pipe((0, 0.095, 0.0002), (0, 0.095, 0.0007), 0.0022, "CameraLens", 12, frame=f)
    # The bevel stops short of the ideal corner. The rubber lip fills that gap.
    lip = f.point((0, -half + 0.002, -thickness + 0.001))
    edge = f.rotation @ Vector((0.123, 0, 0))
    pipe(lip - edge, lip + edge, lip.y - base, "LightBody", 12)
    # The stand and the hinge span much of the back, supporting the full width.
    top = f.point((0, 0.038, -thickness - 0.002))
    foot = f.point((0, half + 0.018, -thickness))
    foot.y = base + 0.002
    support = top - foot
    stand = Frame((top + foot) / 2, normal=support)
    box((0, 0, 0), (0.172, 0.004, support.length), "Tablet", 0.0014, stand)
    pipe((-0.093, 0.038, -thickness - 0.002), (0.093, 0.038, -thickness - 0.002), 0.004, "Truss", 12, frame=f)
    edge = f.rotation @ Vector((0.086, 0, 0))
    pipe(foot - edge, foot + edge, 0.002, "LightBody", 12)


def build_desk():
    curved_desk_band(0.78, 0.82, 0.75, "DeskTop", bevel=0.015)
    # The diffusers have their own channels. Sharing the face of the wood
    # or the plinth causes the LED strips to break up as the camera moves.
    curved_desk_band(0.767, 0.78, 0.107, "DeskNavy", offset=-0.003)
    curved_desk_band(0.42, 0.756, 0.095, "DeskWood", bevel=0.004)
    curved_desk_band(0.142, 0.42, 0.10, "DeskNavy", bevel=0.004)
    curved_desk_band(0.12, 0.142, 0.103, "NeonLine", offset=0.0015)
    curved_desk_band(0.756, 0.767, 0.098, "NeonLine", offset=0.0015)
    for x in (-1.75, 1.75):
        box((x, 0.425, -0.365), (0.10, 0.69, 0.40), "DeskNavy", 0.025)
        box((x, 0.103, -0.37), (0.38, 0.046, 0.53), "ScreenFrame", 0.018)
    logo_frame = Frame((0, 0.494, 0.344))
    border(logo_frame, 1.2, 0.32, 0.022, 0.035, "ScreenFrame", z=-0.012, bevel=0.007)
    screen("DeskLogo", (0, 0.494, 0.349), 1.2, 0.32, material="DeskLogo")
    for side in (-1, 1):
        script_pages(side)
        pen(side)
    tablet()


def chair_cushion(mesh, frame):
    # Contoured side bolsters leave the actual seat height at 0.48 m in
    # the centre, where the seated skeleton and the back of the skirt rest.
    layers = [(0.79, 0.400), (0.92, 0.406), (0.975, 0.419), (1, 0.440),
              (0.997, 0.448), (0.983, 0.450), (0.994, 0.453), (0.978, 0.464),
              (0.948, 0.475), (0.882, 0.480), (0.75, 0.48), (0.52, 0.48), (0.24, 0.48)]
    sides = 44
    vertices, faces = [], []
    for r, y in layers:
        for j in range(sides):
            a = j * TAU / sides
            u = r * math.copysign(abs(math.cos(a)) ** 0.4, math.cos(a))
            v = r * math.copysign(abs(math.sin(a)) ** 0.4, math.sin(a))
            top = max(0, (y - 0.45) / 0.03)
            bolster = 0.019 * abs(u) ** 5
            waterfall = 0.014 * max(v, 0) ** 4
            vertices.append((0.26 * u, y + top * (bolster - waterfall), 0.24 * v))
    for layer in range(len(layers) - 1):
        for i in range(sides):
            a, b = layer * sides + i, layer * sides + (i + 1) % sides
            faces.append((a, a + sides, b + sides, b))
    first = tuple(range(sides))
    last = tuple(reversed(range(len(vertices) - sides, len(vertices))))
    mesh.add(vertices, faces + [first, last], "ChairLeather", frame, True)


def chair_backrest(mesh, frame):
    low, high = 0.45, 1.10
    seams = (0.61, 0.765, 0.92)
    rows = {i / 20 for i in range(1, 20)}
    for t in (0.001, 0.003, 0.007, 0.015, 0.025):
        rows.update((t, 1 - t))
    for seam in seams:
        rows.update((seam + offset - low) / (high - low)
                    for offset in (-0.012, -0.007, -0.003, 0, 0.003, 0.007, 0.012))
    vertices = [(0, low, -0.255)]
    angles = {i * TAU / 48 for i in range(48)}
    for inset in (0.786, 0.82, 0.856):
        a = math.acos(inset ** (4 / 3))
        angles.update((a, math.pi - a, math.pi + a, TAU - a))
    angles = sorted(angles)
    sides = len(angles)
    for t in sorted(rows):
        y = low + (high - low) * t
        profile = (1 - abs(2 * t - 1) ** 8) ** 0.125
        half_width = 0.235 * (0.92 + 0.08 * t)
        for angle in angles:
            c, s = math.cos(angle), math.sin(angle)
            x = half_width * profile * math.copysign(abs(c) ** 0.75, c)
            thickness = 0.038 * profile * math.copysign(abs(s) ** 0.40, s)
            wrap = 0.085 * (x / half_width) ** 2
            lumbar = 0.010 * math.exp(-((y - 0.60) / 0.12) ** 2)
            # The central pads stop at the two side seams. The bolsters
            # continue round the corners, rather than ending in sharp steps.
            panel = abs(c) ** 0.75
            groove = 0.006 * sum(math.exp(-((y - seam) / 0.0045) ** 2) for seam in seams)
            pad = 0.0048 * math.sin(math.pi * (y - seams[0]) / 0.155) ** 2
            border = 0.005 * math.exp(-((panel - 0.82) / 0.025) ** 2)
            bolster = 0.007 * math.exp(-((panel - 0.934) / 0.062) ** 2)
            centre = min(1, max(0, (0.825 - panel) / 0.069))
            relief = (pad - groove) * centre + bolster if s > 0 else 0
            z = -0.255 + wrap + lumbar + thickness + profile ** 4 * (relief - math.copysign(border, s))
            vertices.append((x, y, z))
    top = len(vertices)
    vertices.append((0, high, -0.255))
    faces = []
    for i in range(sides):
        nxt = (i + 1) % sides
        faces.append((0, 1 + i, 1 + nxt))
        for row in range(len(rows) - 1):
            a, b = 1 + row * sides + i, 1 + row * sides + nxt
            faces.append((a, a + sides, b + sides, b))
        last = 1 + (len(rows) - 1) * sides
        faces.append((top, last + nxt, last + i))
    # One continuous padded shell avoids the stepped silhouette of overlapping bevelled boxes.
    mesh.add(vertices, faces, "ChairLeather", frame, smooth=True)


def build_chairs():
    for side, name in ((-1, "ChairL"), (1, "ChairR")):
        origin = (side * 0.85, 0.08, -0.55)
        f = Frame(origin)
        m = node(name, origin)
        chair_cushion(m, f)
        m.box((0, 0.38, -0.02), (0.39, 0.045, 0.35), "LightBody", 0.018, f)
        chair_backrest(m, f)
        m.pipe((0, 0.12, 0), (0, 0.385, 0), 0.035, "ChairMetal", 20, frame=f)
        m.pipe((0, 0.115, 0), (0, 0.26, 0), 0.053, "LightBody", 20, frame=f)
        for i in range(5):
            a = i * TAU / 5
            p = Vector((0.29 * math.cos(a), 0.087, 0.29 * math.sin(a)))
            m.pipe((0, 0.13, 0), p, 0.019, "ChairMetal", 12, frame=f)
            tangent = Vector((-math.sin(a), 0, math.cos(a))) * 0.03
            wheel = Vector((p.x, 0.033, p.z))
            m.pipe(wheel - tangent, wheel + tangent, 0.033, "LightBody", 14, frame=f)
            m.pipe(p, wheel, 0.012, "ChairMetal", 10, frame=f)
        for x in (-0.273, 0.273):
            m.pipe((x * 0.7, 0.38, -0.08), (x, 0.608, -0.10), 0.012, "ChairMetal", 12, frame=f)
            m.sphere((x, 0.62, -0.10), (0.022, 0.016, 0.12), "ChairLeather", 24, 12, frame=f)


def build_video():
    f = Frame((0, 2.15, -3.2))
    screen("VideoWallScreen", f.center, 4.8, 2.7, f)
    border(f, 4.8, 2.7, 0.13, 0.25, "ScreenFrame", z=-0.08, bevel=0.018)
    border(f, 4.81, 2.71, 0.014, 0.018, "NeonLine", z=0.051, bevel=0.004)
    box((0, 2.15, -3.332), (4.82, 2.72, 0.035), "ScreenFrame", 0.01)
    for x in (-1.62, 1.62):
        box((x, 0.435, -3.29), (0.19, 0.71, 0.20), "ScreenFrame", 0.017)
        box((x, 0.095, -3.20), (0.68, 0.07, 0.70), "WhiteFrame", 0.025)
    for side, name in ((-1, "SideScreenL"), (1, "SideScreenR")):
        f = Frame((side * 3.75, 1.88, -2.5), yaw=math.radians(-side * 25))
        screen(name, f.center, 1.1, 1.96, f)
        border(f, 1.1, 1.96, 0.042, 0.10, "WhiteFrame", z=-0.025, bevel=0.012)
        box((0, 0, -0.081), (1.15, 2.0, 0.035), "ScreenFrame", 0.012, f)
        box((0, -1.40, -0.025), (0.095, 0.84, 0.095), "WhiteFrame", 0.01, f)
        box((0, -1.843, 0), (0.67, 0.07, 0.51), "WhiteFrame", 0.025, f)
    for side, name in ((-1, "FloorMonitorL"), (1, "FloorMonitorR")):
        f = Frame((side * 1.2, 0.293, 2.2), normal=(0, 0.74, -0.673))
        screen(name, f.center, 0.60, 0.3375, f)
        border(f, 0.60, 0.3375, 0.027, 0.10, "ScreenFrame", z=-0.035, bevel=0.01)
        box((0, 0, -0.09), (0.636, 0.374, 0.06), "ScreenFrame", 0.012, f)
        box((side * 1.2, 0.107, 2.25), (0.46, 0.054, 0.29), "LightBody", 0.018)
        pipe((side * 1.2, 0.125, 2.25), (side * 1.2, 0.235, 2.24), 0.023, "ScreenFrame")


def build_stage():
    pipe((0, 0.004, 0), (0, 0.073, 0), 3.6, "StageFloor", 256)
    group("StageRim").ring(3.603, 0.015, 0.027, 0.052, "StageRim", 256)
    # Individual raised tiles leave real 3 mm radial and concentric recessed joints.
    mesh = group("StageFloor")
    for ring, (r0, r1) in enumerate(((0.004, 1.196), (1.2, 2.396), (2.4, 3.586))):
        for sector in range(24):
            angle0 = sector * TAU / 24 + 0.0015 / max(r0, 0.5)
            angle1 = (sector + 1) * TAU / 24 - 0.0015 / max(r0, 0.5)
            points = []
            for r, direction in ((r0, range(13)), (r1, reversed(range(13)))):
                points.extend((r * math.sin(angle0 + (angle1 - angle0) * i / 12),
                               -r * math.cos(angle0 + (angle1 - angle0) * i / 12)) for i in direction)
            vertices = [(x, y, z) for y in (0.073, 0.08) for x, z in points]
            n = len(points)
            faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
            faces.extend((i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n))
            bm = bmesh.new()
            vs = [bm.verts.new(v) for v in vertices]
            for face in faces:
                bm.faces.new([vs[i] for i in face])
            bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
            bm.verts.ensure_lookup_table()
            bm.verts.index_update()
            mesh.add([v.co for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], "StageFloor")
            bm.free()
    pipe((0, -0.09, 0), (0, 0, 0), 12, "StudioFloor", 256)
    group("NeonLine").ring(7.86, 0.035, 0.06, 0.084, "NeonLine", 192,
                           math.radians(-110), math.radians(110))
    group("WhiteFrame").ring(7.9, 0.13, 0, 0.06, "WhiteFrame", 192,
                             math.radians(-110), math.radians(110))


def cylinder_surface(mesh, radius, low, high, start, end, segments, material, uv=False):
    vertices = []
    for i in range(segments + 1):
        angle = start + (end - start) * i / segments
        vertices.extend([(radius * math.sin(angle), low, -radius * math.cos(angle)),
                         (radius * math.sin(angle), high, -radius * math.cos(angle))])
    faces = [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(segments)]
    uvs = [[(i / segments, 0), ((i + 1) / segments, 0), ((i + 1) / segments, 1), (i / segments, 1)]
           for i in range(segments)] if uv else None
    mesh.add(vertices, faces, material, smooth=True, uvs=uvs)


def build_enclosure():
    start, end = math.radians(-110), math.radians(110)
    cylinder_surface(group("Glass"), 8, 0.12, 5, start, end, 160, "Glass")
    for i in range(27):
        a = start + (end - start) * i / 26
        x, z = 8 * math.sin(a), -8 * math.cos(a)
        f = Frame((x, 2.5, z), yaw=-a)
        box((0, 0, 0), (0.052, 5, 0.09), "Mullion", 0.009, f)
    for y, depth in ((0.11, 0.18), (2.6, 0.05), (4.98, 0.09)):
        group("Mullion").ring(8, 0.085, y - depth / 2, y + depth / 2, "Mullion", 160, start, end)
    group("DeskNavy").ring(8.07, 0.28, 5, 5.8, "DeskNavy", 160, start, end)
    group("NeonLine").ring(7.92, 0.022, 5.03, 5.052, "NeonLine", 160, start, end)
    # The opaque audience-side arc closes the reverse/crane shots without a black void.
    cylinder_surface(group("Acoustic"), 10.7, 0, 6, end, TAU + start, 112, "Acoustic")
    # Radial returns close the setback between the glass and the larger front wall radius.
    for angle in (start, end):
        f = Frame((9.35 * math.sin(angle), 3, -9.35 * math.cos(angle)), yaw=-angle)
        box((0, 0, 0), (0.12, 6, 2.82), "DeskNavy", 0.012, f)
        box((0.07, 0, 1.26), (0.035, 5.6, 0.035), "WhiteFrame", 0.004, f)
    for y in (0.18, 2.65, 5.15):
        group("WhiteFrame").ring(10.65, 0.10, y, y + 0.10, "WhiteFrame", 112, end, TAU + start)
    for i in range(17):
        a = end + (TAU + start - end) * i / 16
        f = Frame((10.64 * math.sin(a), 2.7, -10.64 * math.cos(a)), yaw=-a)
        box((0, 0, 0), (0.075, 5.4, 0.075), "Mullion", 0.01, f)
        box((0.12, 0, 0.035), (0.017, 3.0, 0.02), "NeonLine", frame=f)
    city = node("CityBackdrop", (0, 0, 0))
    cylinder_surface(city, 11, -1, 8, -math.pi, math.pi, 256, "CityBackdrop", uv=True)
    city.extras["uv_direction"] = "u: left-to-right viewed from inside, v: bottom-to-top"
    box((0, 6.07, 0), (24, 0.14, 24), "Ceiling")


def blade(f, rng, base, angle, reach, rise, arch, width, shade, potted=False):
    direction = Vector((math.cos(angle), 0, math.sin(angle)))
    across = Vector((-direction.z, 0, direction.x))
    roll = rng.uniform(-0.86, 0.86)
    curl = rng.uniform(-0.82, 0.82)
    drift = rng.uniform(-0.48, 0.48) * width
    vertices, coords = [], []
    ribs = (-1, -0.46, 0, 0.46, 1)
    # The tall, isolated blades show the complete silhouette against
    # the window. The low ground cover hides most of the shorter blades.
    rows = (0, 0.13, 0.32, 0.54, 0.75, 0.89, 0.963, 1)
    if potted:
        rows = (0, 0.07, 0.16, 0.28, 0.42, 0.57, 0.71, 0.82, 0.91, 0.97, 1)
    for t in rows:
        bow = 4 * t * (1 - t)
        centre = base + direction * (reach * t ** 1.16) + across * (drift * bow)
        centre.y += rise * t + arch * bow
        # Roll each cross-section around the actual curved midrib. A fixed
        # horizontal cross-section turns a drooping leaf into a flat paddle.
        tangent = direction * (reach * 1.16 * t ** 0.16) + across * (4 * drift * (1 - 2 * t))
        tangent.y = rise + 4 * arch * (1 - 2 * t)
        normal = across.cross(tangent).normalized()
        twist = roll + curl * t + 0.15 * math.sin(8 * t + angle)
        rotation = Matrix.Rotation(twist, 3, tangent)
        rib = rotation @ tangent.cross(normal).normalized()
        normal = rotation @ normal
        half = width * math.sin(t * math.pi) ** 0.68
        for s in ((0,) if t in (0, 1) else ribs):
            ripple = 0.19 * math.sin(15 * t + angle + s * 1.4)
            fold = 0.83 * abs(s) - (0.76 + ripple) * s * s
            vertices.append(centre + half * (rib * s + normal * fold))
            # A gutter around each variety keeps neighbouring tiles out of the filtered edges.
            coords.append(((shade + 0.5 + 0.46 * s) / 4, t))
    n = len(ribs)
    faces = [(0, j + 1, j) for j in range(1, n)]
    tip = len(vertices) - 1
    for k in range(1, tip - n, n):
        faces.extend((j, j + 1, j + n + 1, j + n) for j in range(k, k + n - 1))
    faces.extend((j, j + 1, tip) for j in range(tip - n, tip - 1))
    group("Leaf").add(vertices, faces, "Leaf", f, True, [[coords[i] for i in face] for face in faces])


def trough(f):
    # A turned-in rim hides the edge of the soil and catches the studio lights.
    profile = [(1.023, 0.448, 0, 0.035), (1.046, 0.471, 0.008, 0.048),
               (1.05, 0.475, 0.021, 0.052), (1.05, 0.475, 0.337, 0.052),
               (1.046, 0.471, 0.352, 0.048), (1.036, 0.461, 0.357, 0.038),
               (0.994, 0.419, 0.357, 0.025), (0.987, 0.412, 0.351, 0.019),
               (0.987, 0.412, 0.317, 0.019)]
    vertices, faces = [], []
    for x, z, y, radius in profile:
        vertices.extend((px, y, 0.63 + pz) for px, pz in rounded_outline(x, z, radius))
    n = len(vertices) // len(profile)
    for i in range(len(profile) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, a + n, b + n, b))
    group("WhiteFrame").add(vertices, faces, "WhiteFrame", f, True)


def soil(f, coords, faces, level, roots):
    # Stems partially occlude even the fill light. Bake that broad falloff
    # and the relief into the UVs; no additional shadow pass or texture.
    rng = random.Random(5981)
    vertices, uv = [], []
    for x, z in coords:
        gap = min(math.hypot(x - root.x, z - root.z) for root in roots)
        light = 1 - 0.9 * math.exp(-(gap / 0.098) ** 2)
        height = rng.uniform(0, 1)
        vertices.append((x, level + height * 0.012, z))
        uv.append((light, height))
    group("Moss").add(vertices, faces, "Moss", f, True, [[uv[i] for i in face] for face in faces])


def fill_trough(f, roots):
    nx, nz = 31, 13
    coords = [(1.988 * i / (nx - 1) - 0.994, 0.211 + 0.838 * j / (nz - 1))
              for j in range(nz) for i in range(nx)]
    faces = []
    for j in range(nz - 1):
        for i in range(nx - 1):
            a = nx * j + i
            faces.append((a, a + nx, a + nx + 1, a + 1))
    soil(f, coords, faces, 0.325, roots)


def planter(f, x, z):
    profile = [(0.166, 0), (0.167, 0.015), (0.181, 0.021), (0.250, 0.419),
               (0.248, 0.429), (0.243, 0.432), (0.231, 0.432), (0.227, 0.428), (0.226, 0.394)]
    n = 32
    circle = [(math.cos(i * TAU / n), math.sin(i * TAU / n)) for i in range(n)]
    vertices = [(x + r * c, y, z + r * s) for r, y in profile for c, s in circle]
    faces = []
    for i in range(len(profile) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            faces.append((a, a + n, b + n, b))
    group("Pot").add(vertices, faces, "Pot", f, True)
    coords = [(x, z)] + [(x + r * c, z + r * s) for r in (0.061, 0.108, 0.158, 0.23) for c, s in circle]
    faces = [(0, 1 + (j + 1) % n, 1 + j) for j in range(n)]
    for i in range(3):
        for j in range(n):
            a, b = 1 + i * n + j, 1 + i * n + (j + 1) % n
            faces.append((a, b, b + n, a + n))
    soil(f, coords, faces, 0.412, [Vector((x, 0, z))])


def ground_cover(f, rng, roots):
    # Narrow, arched leaves fill the gaps between the taller crowns.
    for clump in range(10):
        x = -0.913 + 0.203 * clump + rng.uniform(-0.018, 0.018)
        root = Vector((x, 0.321, rng.uniform(0.84, 0.98)))
        roots.append(root)
        phase = rng.uniform(0, TAU)
        for k in range(13):
            angle = phase + k * 2.4
            axis = Vector((math.cos(angle), 0, math.sin(angle)))
            across = Vector((-axis.z, 0, axis.x))
            reach = rng.uniform(0.09, 0.29)
            height = rng.uniform(0.048, 0.224)
            bend = rng.uniform(0.044, 0.098)
            width = rng.uniform(0.008, 0.025)
            start = root + rng.uniform(0, 0.054) * axis
            shade = rng.choice((0, 1, 2, 2))
            vertices, coords, faces = [], [], []
            for t in (0, 0.3, 0.59, 0.82):
                centre = start + axis * (reach * t * t)
                centre.y += height * t + 4 * bend * t * (1 - t)
                # Grass turns along its length; aligned normals read as
                # straight, uniformly lit strips against the darker soil.
                rolled = across.copy()
                rolled.y = 0.86 * t * math.sin(5.5 * t + angle)
                for sign in (-1, 1):
                    vertices.append(centre + rolled * (sign * width * (1 - t * t)))
                    coords.append(((shade + 0.5 + sign * 0.46) / 4, t))
            for i in (0, 2, 4):
                faces.append((i, i + 1, i + 3, i + 2))
            vertices.append(start + axis * reach + Vector((0, height, 0)))
            coords.append(((shade + 0.5) / 4, 1))
            faces.append((6, 7, 8))
            group("Leaf").add(vertices, faces, "Leaf", f, True, [[coords[i] for i in face] for face in faces])


def hinoki_slats(f):
    # Only the long edges catch light; the endgrain is under the two rails.
    # Extrude a rounded cross-section rather than tessellating hidden caps.
    outline = list(rounded_outline(0.02, 0.02, 0.003, steps=2))
    n = len(outline)
    quads = [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
    faces = quads + [tuple(range(n)), tuple(reversed(range(n, 2 * n)))]
    smooth = [i % 3 != 2 for i in range(n)] + [False, False]
    for i in range(27):
        offset = -1.17 + i * 0.09
        vertices = [(x + offset, y, z) for y in (0.08, 3.28) for x, z in outline]
        group("Hinoki").add(vertices, faces, "Hinoki", f, smooth)


def build_botanicals():
    rng = random.Random(73017)
    for side in (-1, 1):
        f = Frame((side * 5.5, 0, -4.7), yaw=math.radians(-side * 45))
        hinoki_slats(f)
        for y in (0.105, 3.26):
            box((0, y, -0.025), (2.4, 0.05, 0.08), "Hinoki", 0.009, f)
        trough(f)
        roots = []
        ground_cover(f, rng, roots)
        # Offset crowns and turn successive leaves by the golden angle, so that
        # neither camera sees rows of identical bushes.
        turn = math.pi * (3 - math.sqrt(5))
        for j, x in enumerate((-0.78, -0.49, -0.17, 0.15, 0.44, 0.77)):
            tall = j in ((1, 2, 5) if side > 0 else (0, 2, 4))
            z = rng.uniform(0.41, 0.56) if tall else rng.uniform(0.62, 0.81)
            height = rng.uniform(0.51, 0.70) if tall else rng.uniform(0.27, 0.47)
            base = Vector((x, 0.324, z))
            roots.append(base)
            angle = rng.uniform(0, TAU)
            for k in range(13):
                t = k / 12
                radius = rng.uniform(0.34, 0.46) * (1 - 0.75 * t)
                rise = height * (0.07 + 0.93 * t) * rng.uniform(0.84, 1.06)
                a = angle + k * turn
                root = base + rng.uniform(0.015, 0.069) * Vector((math.cos(a), 0, math.sin(a)))
                blade(f, rng, root, a, radius, rise, radius * rng.uniform(0.31, 0.54),
                      rng.uniform(0.045, 0.093) * (1 - t * 0.19), rng.randrange(2) + (0 if tall else 1))

        fill_trough(f, roots)
        px, pz = side * 1.40, 0.65
        planter(f, px, pz)
        for k in range(15):
            t = k / 14
            angle = k * turn + side * 0.81
            outward = Vector((math.cos(angle), 0, math.sin(angle)))
            root = Vector((px, 0.407, pz)) + 0.055 * outward
            base = root + rng.uniform(0.21, 0.32) * (1 - 0.72 * t) * outward
            base.y += (0.14 + 0.82 * t) * rng.uniform(0.79, 1.03)
            mid = root.lerp(base, 0.5) - outward * 0.025
            group("Leaf").tube([root, mid, base], 0.0065, "Leaf", f, 5)
            blade(f, rng, base, angle + rng.uniform(-0.48, 0.48), 0.38 - 0.15 * t, 0.38 * t - 0.052,
                  rng.uniform(0.09, 0.14), rng.uniform(0.077, 0.122), 3 if k % 3 else 1, potted=True)


def build_lighting():
    group("WhiteFrame").ring(2.3, 0.35, 4.1, 4.22, "WhiteFrame", 192)
    group("Halo").ring(2.3, 0.29, 4.088, 4.102, "Halo", 192)
    for i in range(3):
        a = i * TAU / 3
        pipe((2.3 * math.sin(a), 4.22, 2.3 * math.cos(a)),
             (2.3 * math.sin(a), 6.0, 2.3 * math.cos(a)), 0.004, "Truss", 8)
    for i in range(-5, 6):
        offset = i * 1.5
        extent = math.sqrt(9 ** 2 - offset ** 2)
        pipe((offset, 5.60, -extent), (offset, 5.60, extent), 0.025, "Truss", 12)
        pipe((-extent, 5.66, offset), (extent, 5.66, offset), 0.025, "Truss", 12)
    for row in range(4):
        for col in range(5):
            x, z = (col - 2) * 2.25, -4.5 + row * 3
            center = Vector((x, 5.21, z))
            direction = Vector(((col % 2 - 0.5) * 1.7, 0.95, -0.25)) - center
            f = Frame(center, normal=direction)
            pipe((0, 0, -0.16), (0, 0, 0.15), 0.14, "LightBody", 24, frame=f)
            pipe((0, 0, 0.154), (0, 0, 0.163), 0.119, "LightLens", 24, frame=f)
            for zz in (-0.13, -0.05, 0.04, 0.125):
                pipe((0, 0, zz - 0.009), (0, 0, zz + 0.009), 0.15, "LightBody", 24, frame=f)
            for side in (-1, 1):
                box((side * 0.177, 0.09, -0.035), (0.024, 0.23, 0.045), "Truss", 0.006, f)
                box((side * 0.177, 0, 0.216), (0.12, 0.29, 0.017), "LightBody", 0.007, f)
            box((0, 0.205, -0.035), (0.37, 0.025, 0.045), "Truss", 0.005, f)
            for yy in (-0.174, 0.174):
                box((0, yy, 0.208), (0.28, 0.10, 0.016), "LightBody", 0.007, f)
            pipe(center + Vector((0, 0.18, 0)), (x, 5.60, z), 0.013, "Truss", 10)
    for x in (-2.25, -0.75, 0.75, 2.25):
        center = Vector((x, 4.97, 2.7))
        f = Frame(center, normal=Vector((x * 0.25, 1, -0.2)) - center)
        box((0, 0, -0.041), (1.0, 0.58, 0.09), "LightBody", 0.025, f)
        box((0, 0, 0.01), (0.94, 0.52, 0.012), "SoftPanel", 0.012, f)
        pipe(center, (x, 5.60, 2.7), 0.016, "Truss", 12)


def camera_lens(mesh, frame):
    # Lathe a recessed barrel. The upper rim clears the sloping glass, even
    # where the glass passes closest to the objective.
    rings = [(0.119, 0.080), (0.15, 0.080), (0.153, 0.085), (0.19, 0.085),
             (0.193, 0.078), (0.218, 0.078), (0.221, 0.089), (0.26, 0.089),
             (0.262, 0.083), (0.27, 0.083), (0.272, 0.085), (0.287, 0.085),
             (0.29, 0.082), (0.29, 0.078), (0.286, 0.076), (0.278, 0.076),
             (0.276, 0.073), (0.276, 0.071), (0.268, 0.068), (0.268, 0.061)]
    sides = 28
    vertices = [(radius * math.cos(j * TAU / sides), 1.2 + radius * math.sin(j * TAU / sides), z)
                for z, radius in rings for j in range(sides)]
    faces = []
    for i in range(len(rings) - 1):
        for j in range(sides):
            a = i * sides + j
            b = i * sides + (j + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    mesh.add(vertices, faces, "LensBarrel", frame, True)
    mesh.pipe((0, 1.2, 0.204), (0, 1.2, 0.211), 0.080, "Truss", sides, frame=frame)
    mesh.sphere((0, 1.2, 0.266), (0.064, 0.064, 0.009), "Objective", sides, 8, frame=frame)


def camera_shell(mesh, panels, f, number):
    # The upper edge of the beamsplitter leans towards the presenters, so that
    # their sightline reflects down to the monitor rather than up to the grid.
    mesh.box((0, 1.029, 0.386), (0.43, 0.044, 0.346), "LightBody", 0.01, f, 2)
    monitor = [(-0.197, 1.053, 0.239), (0.197, 1.053, 0.239), (0.197, 1.053, 0.533), (-0.197, 1.053, 0.533)]
    panels.add(monitor, [(0, 3, 2, 1)], "PromptPanel", f, uvs=[[(0, 0), (0, 1), (1, 1), (1, 0)]])
    mirror = [(-0.21, 1.061, 0.251), (0.21, 1.061, 0.251), (0.21, 1.34, 0.518), (-0.21, 1.34, 0.518)]
    mesh.add(mirror, [(0, 1, 2, 3)], "Prompter", f)
    mesh.box((0, 1.352, 0.331), (0.45, 0.018, 0.428), "LightBody", 0.005, f, 2)
    mesh.box((0, 1.334, 0.529), (0.154, 0.024, 0.028), "CameraBody", 0.004, f, 2)
    mesh.box((0, 1.335, 0.546), (0.128, 0.015, 0.007), "Tally", 0.002, f, 1)
    mesh.box((0, 1.185, 0.127), (0.433, 0.325, 0.016), "LightBody", frame=f)
    for side in (-1, 1):
        x = side * 0.215
        panel = [(x, 1.025, 0.12), (x, 1.025, 0.252), (x, 1.347, 0.532), (x, 1.347, 0.12)]
        inside = [(px - side * 0.004, py, pz) for px, py, pz in panel]
        faces = [(3, 2, 1, 0), (4, 5, 6, 7)]
        faces.extend((j, (j + 1) % 4, (j + 1) % 4 + 4, j + 4) for j in range(4))
        left_panel = side < 0
        if left_panel:
            faces = [tuple(reversed(face)) for face in faces]
        mesh.add(panel + inside, faces, "LightBody", f)
        mesh.tube([panel[j] for j in (0, 1, 2, 3)], 0.007, "CameraBody", f, 6, True)
        mesh.pipe((x, 1.061, 0.251), (x, 1.34, 0.518), 0.008, "CameraBody", 8, frame=f)
        mesh.pipe((side * 0.207, 1.061, 0.251), (side * 0.207, 1.34, 0.518), 0.002, "Truss", 6, frame=f)
        mesh.pipe((x, 1.117, 0.193), (x + side * 0.015, 1.117, 0.193), 0.024, "CameraBody", 12, frame=f)
        mesh.pipe((x, 1.117, 0.193), (x + side * 0.017, 1.117, 0.193), 0.009, "Truss", 8, frame=f)
        sticker = [(x + side * 0.0006, 1.272 + dy * 0.092, 0.218 - side * dx * 0.092)
                   for dx, dy in ((-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5))]
        left, right = (number - 1) / 3, number / 3
        # A single UV mesh avoids carrying blank coordinates on every camera part.
        panels.add(sticker, [(0, 1, 2, 3)], "CameraLabel", f,
                   uvs=[[(left, 0), (right, 0), (right, 1), (left, 1)]])


def cable_plug(mesh, f, point, start, radius):
    # A hex socket, locking collar and tapered rubber strain relief.
    x, y, z = point
    mesh.pipe((start, y, z), (x - 0.021, y, z), radius + 0.007, "Truss", 6, frame=f)
    mesh.pipe((x - 0.021, y, z), (x - 0.013, y, z), radius + 0.006, "ChairMetal", 9, frame=f)
    mesh.pipe((x - 0.013, y, z), point, radius + 0.004, "LightBody", 9, radius + 0.001, f)


def camera_controls(mesh, f):
    for side in (-1, 1):
        mesh.box((side * 0.15, 1.22, -0.084), (0.017, 0.135, 0.29), "LightBody", 0.005, f, 2)
        for j in range(6):
            mesh.box((side * 0.159, 1.226, -0.083 + j * 0.023), (0.008, 0.087, 0.008), "Truss", frame=f)
        for y, z, radius in ((1.251, -0.186, 0.028), (1.25, -0.124, 0.016), (1.186, -0.124, 0.017)):
            mesh.pipe((side * 0.157, y, z), (side * 0.175, y, z), radius, "CameraBody", 10, frame=f)
            mesh.pipe((side * 0.174, y, z), (side * 0.18, y, z), radius * 0.78, "LightBody", 10, frame=f)

    # The prompter and return feed loop out to the side, clear of the pan handle.
    for y, radius, wire in ((1.194, 0.006, "LightBody"), (1.147, 0.0045, "Truss")):
        p = Vector((0.213, y, -0.194))
        q = Vector((0.249, 1.023, y - 0.81))
        # Offset the lower bends laterally so the two looms pass clear.
        mid = Vector((0.25 + 16 * radius, y - 0.258, y - 1.071))
        tangent = Vector((0, -0.024, 0.142))
        cable = interpolate_bezier(p, p + Vector((0.15, 0, 0)), mid - tangent, mid, 13)
        cable += interpolate_bezier(mid, mid + tangent, q + Vector((0.119, 0, 0)), q, 12)[1:]
        mesh.tube(cable, radius, wire, f)
        cable_plug(mesh, f, p, 0.152, radius)
        cable_plug(mesh, f, q, 0.213, radius)


def build_cameras():
    panels = node("StudioCameraLabels", (0, 0, 0))
    # Keep all three pedestals on an arc around the desk. In a straight
    # line the centre prompter cuts into the wider vertical phone framing.
    lateral = 1.6
    radius = math.hypot(lateral, 4.6)
    for i, x in enumerate((-lateral, 0, lateral), 1):
        z = math.sqrt(radius ** 2 - x ** 2)
        origin = (x, 0, z)
        f = Frame(origin, normal=(-x, 0, -z))
        m = node("StudioCamera" + str(i), origin)
        for leg in range(3):
            a = leg * TAU / 3
            endpoint = Vector((0.39 * math.sin(a), 0.10, 0.39 * math.cos(a)))
            m.pipe((0, 0.15, 0), endpoint, 0.039, "CameraBody", 12, frame=f)
            tangent = Vector((math.cos(a), 0, -math.sin(a))) * 0.053
            wheel = Vector((endpoint.x, 0.066, endpoint.z))
            m.pipe(wheel - tangent, wheel + tangent, 0.066, "LightBody", 16, frame=f)
        m.pipe((0, 0.135, 0), (0, 0.74, 0), 0.104, "CameraBody", 24, frame=f)
        m.pipe((0, 0.74, 0), (0, 1.073, 0), 0.064, "ChairMetal", 24, frame=f)
        steering = [(0.235 * math.sin(k * TAU / 48), 0.78, 0.235 * math.cos(k * TAU / 48)) for k in range(48)]
        m.tube(steering, 0.013, "CameraBody", f, 8, True)
        for point in steering[::16]:
            m.pipe((0, 0.766, 0), point, 0.01, "CameraBody", 6, frame=f)
        m.box((0, 1.072, 0), (0.26, 0.11, 0.29), "CameraBody", 0.03, f)
        m.box((0, 1.20, -0.075), (0.29, 0.24, 0.41), "CameraBody", 0.032, f)
        camera_lens(m, f)
        camera_controls(m, f)
        for dx in (-0.09, 0.09):
            m.pipe((dx, 1.1, -0.19), (dx, 1.05, -0.53), 0.012, "Truss", 10, frame=f)
            m.pipe((dx, 1.05, -0.49), (dx, 1.045, -0.58), 0.019, "LightBody", 10, frame=f)
        m.box((0, 1.378, -0.18), (0.21, 0.12, 0.035), "CameraBody", 0.009, f)
        m.box((0, 1.378, -0.202), (0.179, 0.085, 0.008), "CameraLens", frame=f)
        camera_shell(m, panels, f, i)


def create_materials():
    specs = {
        "DeskTop": ((0.86, 0.90, 0.91), 0.05, 0.20),
        "DeskWood": ((0.65, 0.43, 0.22), 0, 0.44),
        "DeskNavy": ((0.012, 0.029, 0.065), 0.32, 0.31),
        "Acoustic": ((0.034, 0.048, 0.073), 0.04, 0.78),
        "DeskLogo": ((0.018, 0.052, 0.095), 0.18, 0.32),
        "NeonLine": ((0.28, 0.69, 1.0), 0.1, 0.28, 3.5),
        "StageRim": ((0.24, 0.66, 1.0), 0.1, 0.25, 4.0),
        "StageFloor": ((0.019, 0.041, 0.079), 0.30, 0.22),
        "StudioFloor": ((0.008, 0.014, 0.025), 0.25, 0.25),
        "Screen": ((0.016, 0.075, 0.20), 0, 0.40),
        "ScreenFrame": ((0.011, 0.028, 0.055), 0.70, 0.28),
        "WhiteFrame": ((0.81, 0.86, 0.88), 0.15, 0.30),
        "Glass": ((0.14, 0.25, 0.34), 0.05, 0.12),
        "Mullion": ((0.014, 0.029, 0.044), 0.65, 0.28),
        "CityBackdrop": ((0.007, 0.019, 0.039), 0, 0.85),
        "Hinoki": ((0.71, 0.49, 0.27), 0, 0.48),
        "Moss": ((0.039, 0.022, 0.012), 0, 0.91),
        "Leaf": ((0.043, 0.17, 0.055), 0, 0.55),
        "Pot": ((0.67, 0.72, 0.70), 0, 0.62),
        "Truss": ((0.045, 0.063, 0.079), 0.75, 0.33),
        "LightBody": ((0.009, 0.013, 0.018), 0.3, 0.44),
        "LightLens": ((0.77, 0.87, 1), 0.05, 0.23, 2.5),
        "SoftPanel": ((0.90, 0.94, 1), 0, 0.30, 3.0),
        "Halo": ((0.79, 0.91, 1), 0, 0.24, 4.0),
        "PromptPanel": ((0.018, 0.023, 0.033), 0.2, 0.11),
        "LensBarrel": ((0.011, 0.015, 0.020), 0.35, 0.4),
        "Objective": ((0.003, 0.007, 0.015), 0.4, 0.06),
        "CameraLabel": ((0.9, 0.9, 0.89), 0, 0.61),
        "Tally": ((0.46, 0.015, 0.019), 0.16, 0.24),
        "CameraLens": ((0.006, 0.019, 0.031), 0.30, 0.08),
        "CameraBody": ((0.040, 0.055, 0.069), 0.45, 0.38),
        "Prompter": ((0.14, 0.24, 0.29), 0.20, 0.12),
        "ChairLeather": ((0.012, 0.016, 0.022), 0, 0.38),
        "ChairMetal": ((0.55, 0.62, 0.68), 0.92, 0.20),
        "Paper": ((0.88, 0.88, 0.82), 0, 0.80),
        "Tablet": ((0.029, 0.040, 0.056), 0.68, 0.29),
        "Ceiling": ((0.005, 0.007, 0.011), 0, 0.87),
    }
    result = {}
    for name, spec in specs.items():
        rgb, metal, rough = spec[:3]
        mat = bpy.data.materials.new(name)
        mat.diffuse_color = (*rgb, 1)
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (*rgb, 1)
        bsdf.inputs["Metallic"].default_value = metal
        bsdf.inputs["Roughness"].default_value = rough
        is_emissive = len(spec) == 4
        if is_emissive:
            bsdf.inputs["Emission Color"].default_value = (*rgb, 1)
            bsdf.inputs["Emission Strength"].default_value = spec[3]
        is_glass = name in ("Glass", "Prompter")
        if is_glass:
            bsdf.inputs["Alpha"].default_value = 0.12 if name == "Glass" else 0.24
            mat.surface_render_method = "DITHERED"
            mat.diffuse_color = (*rgb, bsdf.inputs["Alpha"].default_value)
        mat.use_backface_culling = name not in ("Glass", "Prompter", "Leaf", "LightBody")
        result[name] = mat
    return result


def read_glb(path):
    raw = path.read_bytes()
    magic, version, size = struct.unpack_from("<4sII", raw)
    assert (magic, version, size) == (b"glTF", 2, len(raw))
    length, kind = struct.unpack_from("<I4s", raw, 12)
    assert kind == b"JSON"
    return json.loads(raw[20:20 + length]), raw[28 + length:]


def accessor_values(doc, binary, index):
    acc = doc["accessors"][index]
    view = doc["bufferViews"][acc["bufferView"]]
    channels = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[acc["type"]]
    code = {5126: "f", 5125: "I", 5123: "H", 5121: "B"}[acc["componentType"]]
    fmt = "<" + code * channels
    stride = view.get("byteStride", struct.calcsize(fmt))
    offset = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    return [struct.unpack_from(fmt, binary, offset + i * stride) for i in range(acc["count"])]


def validate_export(path, objects):
    doc, binary = read_glb(path)
    assert not any(doc.get(key) for key in ("animations", "cameras", "images", "textures", "skins"))
    assert "KHR_lights_punctual" not in doc.get("extensionsUsed", [])
    assert "KHR_draco_mesh_compression" not in doc.get("extensionsUsed", [])
    assert {n["name"] for n in doc["nodes"]} == set(MESHES)
    result = {}
    for n in doc["nodes"]:
        name = n["name"]
        assert not any(key in n for key in ("rotation", "scale", "matrix", "children")), n
        translation = n.get("translation", [0, 0, 0])
        assert all(abs(translation[i] - MESHES[name].origin[i]) < 1e-5 for i in range(3))
        positions, materials, triangles = [], [], 0
        for prim in doc["meshes"][n["mesh"]]["primitives"]:
            assert prim.get("mode", 4) == 4
            assert not prim.get("extensions")
            attrs = prim["attributes"]
            pts = accessor_values(doc, binary, attrs["POSITION"])
            positions.extend(pts)
            indices = accessor_values(doc, binary, prim["indices"])
            triangles += len(indices) // 3
            materials.append(doc["materials"][prim["material"]]["name"])
            is_screen = name in SCREEN_SIZES
            if is_screen:
                assert len(pts) == 4 and len(indices) == 6
                uv = accessor_values(doc, binary, attrs["TEXCOORD_0"])
                assert set(uv) == {(0, 0), (1, 0), (1, 1), (0, 1)}
                source = MESHES[name]
                for p, t in zip(pts, uv):
                    world = Vector(p) + Vector(translation)
                    corner = min(range(4), key=lambda j: (source.vertices[j] - world).length)
                    assert t == ((0, 0), (1, 0), (1, 1), (0, 1))[corner]
            is_main_screen = name == "VideoWallScreen"
            if is_main_screen:
                normals = accessor_values(doc, binary, attrs["NORMAL"])
                assert all(p[2] > 0.999 for p in normals)
            is_city = name == "CityBackdrop"
            if is_city:
                normals = accessor_values(doc, binary, attrs["NORMAL"])
                assert all(p[0] * normal[0] + p[2] * normal[2] < -10.9 for p, normal in zip(pts, normals))
            is_floor = name in ("Studio_StageFloor", "Studio_StudioFloor")
            if is_floor:
                assert "TEXCOORD_0" not in attrs
        source_obj = next(o for o in objects if o.name == name)
        assert len(source_obj.modifiers) == 0
        result[name] = {"triangles": triangles, "vertices": len(positions),
                        "source_vertices": len(source_obj.data.vertices), "materials": sorted(set(materials)),
                        "translation": [round(v, 6) for v in translation],
                        "bbox_local": bounds(positions),
                        "bbox_world": bounds([tuple(p[i] + translation[i] for i in range(3)) for p in positions]),
                        "extras": n.get("extras", {})}
    for name, size in SCREEN_SIZES.items():
        assert result[name]["extras"]["screen_size"] == list(size)
    assert sum(n["triangles"] for n in result.values()) <= 150000
    assert path.stat().st_size <= 4000000, path.stat().st_size
    return result


def preview_materials(materials):
    for name in ("DeskWood", "Hinoki"):
        mat = materials[name]
        nodes, links = mat.node_tree.nodes, mat.node_tree.links
        coord = nodes.new("ShaderNodeTexCoord")
        mapping = nodes.new("ShaderNodeVectorMath")
        mapping.operation = "MULTIPLY"
        mapping.inputs[1].default_value = (3, 80, 2) if name == "DeskWood" else (85, 85, 1.7)
        links.new(coord.outputs["Object"], mapping.inputs[0])
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 2.8
        noise.inputs["Detail"].default_value = 2
        links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.18
        ramp.color_ramp.elements[0].color = (0.26, 0.14, 0.055, 1)
        ramp.color_ramp.elements[1].position = 0.82
        ramp.color_ramp.elements[1].color = (0.79, 0.58, 0.33, 1)
        links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        bsdf = nodes.get("Principled BSDF")
        links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    mat = materials["Screen"]
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    coord = nodes.new("ShaderNodeTexCoord")
    split = nodes.new("ShaderNodeSeparateXYZ")
    links.new(coord.outputs["UV"], split.inputs["Vector"])
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.003, 0.026, 0.12, 1)
    ramp.color_ramp.elements[1].color = (0.027, 0.23, 0.53, 1)
    links.new(split.outputs["Y"], ramp.inputs["Fac"])
    # Preview displays use emission alone so studio key lights cannot wash out the signal.
    shader = nodes.new("ShaderNodeEmission")
    links.new(ramp.outputs["Color"], shader.inputs["Color"])
    shader.inputs["Strength"].default_value = 0.9
    links.new(shader.outputs["Emission"], nodes.get("Material Output").inputs["Surface"])
    moss = materials["Moss"]
    nodes, links = moss.node_tree.nodes, moss.node_tree.links
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 85
    noise.inputs["Detail"].default_value = 3
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.5
    bump.inputs["Distance"].default_value = 0.015
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], nodes.get("Principled BSDF").inputs["Normal"])
    preview_city(materials["CityBackdrop"])


def preview_city(material):
    # A generated review-only skyline makes glass readable without shipping a texture.
    width, height = 2048, 512
    pixels = [0.0] * (width * height * 4)
    for y in range(height):
        t = y / height
        color = (0.008 + 0.008 * t, 0.020 + 0.013 * t, 0.047 + 0.027 * t, 1)
        for x in range(width):
            k = (y * width + x) * 4
            pixels[k:k + 4] = color
    for b in range(145):
        x0 = RNG.randrange(width)
        w, h = RNG.randrange(6, 30), RNG.randrange(75, 290)
        for y in range(35, h):
            for x in range(x0, min(width, x0 + w)):
                k = (y * width + x) * 4
                is_window = (x - x0) % 5 < 2 and y % 9 < 3 and RNG.random() > 0.28
                color = (0.20, 0.32, 0.39, 1) if is_window else (0.009, 0.017, 0.029, 1)
                is_warm = is_window and b % 4 == 0
                if is_warm:
                    color = (0.45, 0.30, 0.13, 1)
                pixels[k:k + 4] = color
    image = bpy.data.images.new("PreviewCityOnly", width=width, height=height)
    image.pixels.foreach_set(pixels)
    nodes, links = material.node_tree.nodes, material.node_tree.links
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    shader = nodes.new("ShaderNodeEmission")
    links.new(tex.outputs["Color"], shader.inputs["Color"])
    shader.inputs["Strength"].default_value = 0.8
    links.new(shader.outputs["Emission"], nodes.get("Material Output").inputs["Surface"])


def setup_preview(materials, samples):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.seed = 73017
    scene.cycles.max_bounces = 6
    scene.cycles.transparent_max_bounces = 12
    scene.render.image_settings.file_format = "PNG"
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.world.use_nodes = True
    background = scene.world.node_tree.nodes.get("Background")
    background.inputs["Color"].default_value = (0.055, 0.086, 0.15, 1)
    background.inputs["Strength"].default_value = 0.20
    # Review materials use Blender's native bottom-left UV convention after export.
    for obj in bpy.data.objects:
        has_uv = obj.type == "MESH" and obj.data.uv_layers.active is not None
        if has_uv:
            for loop in obj.data.uv_layers.active.data:
                loop.uv.y = 1 - loop.uv.y
    preview_materials(materials)
    for i, (position, target, power, size, color) in enumerate([
        ((-2.3, 4.8, 2.5), (0, 0.8, -0.4), 950, 3, (0.86, 0.92, 1)),
        ((2.3, 4.8, 2.5), (0, 0.8, -0.4), 850, 3, (0.86, 0.92, 1)),
        ((0, 4.8, -2.2), (0, 0.8, -0.2), 650, 2, (0.55, 0.72, 1)),
        ((-5, 4.6, -2.0), (-5.5, 1.4, -4.7), 650, 2.5, (1, 0.83, 0.64)),
        ((5, 4.6, -2.0), (5.5, 1.4, -4.7), 650, 2.5, (1, 0.83, 0.64)),
        ((0, 5.3, 6.5), (0, 1, 3.5), 1400, 5, (0.66, 0.78, 1)),
        ((0, 3.6, 4.3), (0, 0.45, 0), 250, 3, (0.80, 0.89, 1)),
    ]):
        data = bpy.data.lights.new("PreviewArea" + str(i), "AREA")
        data.energy, data.shape, data.size, data.color = power, "DISK", size, color
        obj = bpy.data.objects.new(data.name, data)
        bpy.context.collection.objects.link(obj)
        obj.location = game_to_blender(position)
        obj.rotation_euler = (game_to_blender(target) - obj.location).to_track_quat("-Z", "Y").to_euler()
    camera_data = bpy.data.cameras.new("PreviewCamera")
    camera = bpy.data.objects.new("PreviewCamera", camera_data)
    bpy.context.collection.objects.link(camera)
    scene.camera = camera
    return camera


def render_previews(objects, materials, directory, samples, selected):
    camera = setup_preview(materials, samples)
    scene = bpy.context.scene
    shots = [
        ("main_front", (0, 1.25, 4.6), (0, 1.35, -2), 45),
        ("main_two_shot_side", (3, 1.6, 3.6), (-0.2, 1.2, -1), 40),
        ("wide_crane", (5.2, 3.4, 7.8), (0, 1.2, -1), 55),
        ("wide_reverse", (-2.5, 2.2, 1), (2.5, 1.4, 6), 60),
        ("desk_close", (0.9, 1.15, 1.6), (0.85, 0.85, 0), 40),
        ("top", (0, 26, 0.001), (0, 0, 0), 60),
        ("review_anchor_close", (-1.08, 1.36, 3.95), (-0.6, 1.2, -0.55), 12.5),
        ("review_two_shot", (0, 1.45, 4.4), (0, 1.15, -0.6), 24),
        ("review_chair_detail", (-0.25, 1.22, 0.72), (-0.85, 0.83, -0.72), 32),
    ]
    info = {}
    for name, eye, target, angle in shots:
        should_skip = selected and name not in selected
        if should_skip:
            continue
        is_top = name == "top"
        for obj in objects:
            obj.hide_render = is_top and obj.name == "Studio_Ceiling"
        camera.location = game_to_blender(eye)
        camera.rotation_euler = (game_to_blender(target) - camera.location).to_track_quat("-Z", "Y").to_euler()
        camera.data.type = "ORTHO" if is_top else "PERSP"
        # three.js PerspectiveCamera.fov is vertical; Blender's angle defaults to horizontal.
        camera.data.sensor_fit = "VERTICAL"
        camera.data.sensor_height = 24
        camera.data.lens = 12 / math.tan(math.radians(angle) / 2)
        camera.data.ortho_scale = 25
        is_camera_station = name in ("main_front", "review_two_shot")
        camera.data.clip_start = 0.8 if is_camera_station else 0.025
        camera.data.clip_end = 100
        scene.render.resolution_x, scene.render.resolution_y = (1600, 1600) if is_top else (1600, 900)
        scene.render.filepath = str(directory / (name + ".png"))
        bpy.ops.render.render(write_still=True)
        info[name] = {"eye": eye, "target": target, "vertical_fov_degrees": angle,
                      "clip_start": camera.data.clip_start, "ceiling_cutaway": is_top,
                      "resolution": [scene.render.resolution_x, scene.render.resolution_y]}
    return info


def main():
    started = time.monotonic()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skip-previews", action="store_true")
    parser.add_argument("--verify-repeat", action="store_true",
                        help="Rebuild and verify the previous GLB hash while preserving rendered preview statistics.")
    parser.add_argument("--samples", type=int, choices=range(32, 65), default=32)
    parser.add_argument("--views", nargs="*", default=[])
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    stats_path = PREVIEW_DIR / "stats.json"
    previous_stats = json.loads(stats_path.read_text()) if stats_path.exists() else {}
    previous_previews = {}
    has_selected_views = bool(args.views) and stats_path.exists()
    if has_selected_views:
        previous_previews = previous_stats.get("previews", {})
    output = ROOT / "packages/web/public/models/news-studio.glb"
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1
    materials = create_materials()
    for build in (build_stage, build_desk, build_chairs, build_video, build_enclosure,
                  build_botanicals, build_lighting, build_cameras):
        build()
    objects = [mesh.finish(materials) for mesh in MESHES.values()]
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(filepath=str(output), export_format="GLB", use_selection=True,
                              export_yup=True, export_extras=True, export_texcoords=True,
                              export_normals=True, export_materials="EXPORT", export_attributes=False,
                              export_animations=False, export_cameras=False, export_lights=False,
                              export_draco_mesh_compression_enable=False)
    nodes = validate_export(output, objects)
    for name in ("ChairL", "ChairR"):
        assert abs(nodes[name]["bbox_world"]["max"][1] - 1.18) < 1e-5, name
    for side, name in ((-1, "FloorMonitorL"), (1, "FloorMonitorR")):
        expected = (side * 1.2, 0.293, 2.2)
        assert all(abs(a - b) < 1e-5 for a, b in zip(nodes[name]["translation"], expected)), name
    review1 = {"chair_backrest_top_above_stage_m": 1.10, "chair_backrest_top_above_seat_m": 0.62,
               "chair_backrest_center_thickness_m": 0.076, "chair_backrest_seam_count": 3,
               "chair_armrest_top_world_m": 0.716, "desktop_underside_world_m": 0.78,
               "tablet_support": "folio hinge and resting tablet lip",
               "floor_monitor_centres": [[-1.2, 0.293, 2.2], [1.2, 0.293, 2.2]],
               "exported_chair_height_and_floor_monitor_position_checks": "pass"}
    glb_sha256 = hashlib.sha256(output.read_bytes()).hexdigest()
    if args.verify_repeat:
        assert previous_stats.get("glb_sha256") == glb_sha256, "Fresh export must match the previous GLB byte-for-byte"
        previous_stats["reproducibility"] = {"previous_glb_sha256": glb_sha256, "matches_previous_export": True,
                                              "method": "Independent factory-startup Blender process; fresh GLB SHA-256 comparison"}
        previous_stats["review1"] = review1
        previous_stats["repeat_check_seconds"] = round(time.monotonic() - started, 3)
        stats_path.write_text(json.dumps(previous_stats, indent=2) + "\n")
        print(json.dumps(previous_stats, indent=2), flush=True)
        return
    stats = {"coordinate_system": "+X right, +Y up, +Z front; metres", "seed": 73017,
             "review1": review1,
             "nodes": nodes, "node_count": len(nodes), "material_count": len(materials),
             "total_triangles": sum(n["triangles"] for n in nodes.values()),
             "total_vertices": sum(n["vertices"] for n in nodes.values()),
             "glb_bytes": output.stat().st_size, "glb_sha256": glb_sha256,
             "geometry_export_seconds": round(time.monotonic() - started, 3),
             "validation": {"budget": "pass", "node_origins_and_identity_rotation_scale": "pass",
                            "screen_uv_orientation_and_extras": "pass", "city_inward_normals": "pass",
                            "no_floor_uv": "pass", "no_cameras_lights_animation_compression_images": "pass"},
             "preview_notes": ["Main front and review two-shot near clip 0.8m avoid the co-located physical centre camera.",
                               "Perspective FOV is vertical, matching three.js PerspectiveCamera.fov.",
                               "Top is a ceiling-only cutaway; rig and halo remain visible.",
                               "Wood, moss, blue gradients and placeholder skyline shading are preview-only.",
                               "Exported screen and city UVs use the requested bottom-left (0,0), top-right (1,1)."]}
    stats["previews"] = previous_previews
    stats["reproducibility"] = {
        "previous_glb_sha256": previous_stats.get("glb_sha256"),
        "matches_previous_export": previous_stats.get("glb_sha256") == stats["glb_sha256"],
    }
    stats["reused_preview_names"] = sorted(set(previous_previews) - set(args.views))
    stats_path.write_text(json.dumps(stats, indent=2) + "\n")
    if not args.skip_previews:
        stats["previews"].update(render_previews(objects, materials, PREVIEW_DIR, args.samples, args.views))
    stats["total_seconds"] = round(time.monotonic() - started, 3)
    stats_path.write_text(json.dumps(stats, indent=2) + "\n")
    print(json.dumps(stats, indent=2), flush=True)


if __name__ == "__main__":
    main()
