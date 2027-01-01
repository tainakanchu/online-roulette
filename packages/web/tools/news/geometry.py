"""Indexed surfaces in metres, Y up, front +Z. Emit only the glTF features used by the game."""

import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicSpline

ROOT = Path(__file__).resolve().parents[2] / "public" / "models"
COLORS = {
    "Face": "d59e82",
    "Skin": "d59e82",
    "Teeth": "fbede1",
    "MouthInner": "401621",
    "Cornea": "f6ebe2",
    "HairF": "67493a",
    "HairLocks": "533426",
    "HairM": "211b19",
    "Fibers": "261e1c",
    "Gold": "d8a85c",
    "Headset": "20232a",
    "EarPad": "242226",
    "RadioPanel": "4e5660",
    "Radio": "333643",
    "Mic": "15151a",
    "Clip": "4d4b4e",
    "IntercomMount": "494d50",
    "CableClip": "23262b",
    "Shirt": "f0eeed",
    "Blouse": "f7f4f0",
    "StudioBlouse": "81a6d6",
    "StudioSleeve": "79a2d4",
    "ShirtSleeve": "f0eeed",
    "BlouseSleeve": "f7f4f0",
    "Tie": "965f40",
    "SuitM": "28334a",
    "JacketF": "8fb8d0",
    "SleeveM": "28334a",
    "SleeveF": "8fb8d0",
    "StaffSleeve": "232630",
    "StaffShirt": "232630",
    "StaffPants": "454f47",
    "Skirt": "4d4e58",
    "Trousers": "28334a",
    "Belt": "241f20",
    "Buckle": "706a62",
    "BaseLayer": "38414c",
    "Shoes": "211e20",
    "Outsole": "141316",
    "Welt": "312a29",
    "Hosiery": "40373b",
    "Lace": "161419",
    "Sneakers": "646566",
    "Rubber": "cac7c0",
    "Lanyard": "51809a",
    "PassCard": "eae8df",
    "PassSleeve": "d4e4ee",
    "CueCover": "c4a451",
    "CuePaper": "f1ede4",
    "CuePage": "ffffff",
    "CueSpiral": "9ca4ac",
}


def unit(a):
    return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-12)


def curve(control, steps):
    points = np.asarray(control)
    return CubicSpline(np.arange(len(points)), points, bc_type="natural")(
        np.linspace(0, len(points) - 1, steps + 1)
    )


def grid(rows, cols, closed=False):
    a = np.arange((rows - 1) * cols).reshape(rows - 1, cols)
    b = np.roll(a, -1, axis=1)
    if not closed:
        a, b = a[:, :-1], b[:, :-1]
    return np.stack([a, b, b + cols, a, b + cols, a + cols], axis=-1).reshape(-1, 3)


def normals(v, f):
    face = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    n = np.zeros_like(v)
    for col in f.T:
        np.add.at(n, col, face)
    n = unit(n)
    n[np.linalg.norm(n, axis=1) < 0.1] = [0, 1, 0]
    return n


def split_patch(faces, active):
    """Split edges between active vertices, preserving all original indices."""
    # An edge predicate based on both endpoints allows only 0, 1 or 3
    # cuts per triangle. Reuse the same midpoint on both sides of each cut.
    pairs = np.stack((faces, np.roll(faces, -1, axis=1)), axis=2)
    split = active[pairs].all(2)
    edges, labels = np.unique(np.sort(pairs[split], axis=1), axis=0, return_inverse=True)
    mid = np.full_like(faces, -1)
    mid[split] = labels.ravel() + len(active)
    outside = ~split.any(1)
    inside = split.all(1)
    border = ~outside & ~inside
    i, j = np.nonzero(split & border[:, None])
    a, b, c = (faces[i, (j + k) % 3] for k in range(3))
    m = mid[i, j]
    rim = np.vstack([np.c_[a, m, c], np.c_[m, b, c]])
    a, b, c = faces[inside].T
    p, q, r = mid[inside].T
    patch = np.vstack([np.c_[a, p, r], np.c_[b, q, p], np.c_[c, r, q], np.c_[p, q, r]])
    return np.vstack([faces[outside], rim, patch]), edges


def cubic_midpoints(points, edges, shading, tension=1.0):
    """Evaluate cubic Hermite arcs with tangents projected onto the endpoint planes."""
    a, b = edges.T
    delta = points[b] - points[a]

    def offset(n):
        return (delta * n).sum(1)[:, None] * n

    return points[edges].mean(1) + (offset(shading[b]) - offset(shading[a])) * (tension / 8)


def rings(path, radii, count, depth=1.0):
    path = np.asarray(path)
    tangent = unit(np.gradient(path, axis=0))
    u = np.eye(3)[np.argmin(np.abs(tangent[0]))]
    basis = []
    for direction in tangent:
        u = unit(u - np.dot(direction, u) * direction)
        basis.append([u, np.cross(direction, u)])
    angle = np.arange(count) * 2 * np.pi / count
    offset = np.einsum("ij,kjl->kil", np.stack((np.cos(angle), depth * np.sin(angle)), axis=1), basis)
    return path[:, None, :] + offset * np.broadcast_to(radii, len(path))[:, None, None]


class Mesh:
    def __init__(self, name, origin=(0, 0, 0), location=None):
        self.name = name
        self.origin = np.array(origin)
        self.location = origin if location is None else location
        self.parts = defaultdict(list)
        self.extras = {}

    def add(self, v, f, mat, uv=None, extra=None, morph=None, normal=None, contact=None):
        v = np.asarray(v, dtype=float).reshape(-1, 3)
        f = np.asarray(f, dtype=int).reshape(-1, 3)
        n = normals(v, f) if normal is None else normal
        attrs = {"POSITION": v - self.origin, "NORMAL": n}
        if uv is not None:
            attrs["TEXCOORD_0"] = np.asarray(uv).reshape(-1, 2)
        if extra is not None:
            if uv is None:
                attrs["TEXCOORD_0"] = np.zeros((len(v), 2))
            attrs["TEXCOORD_1"] = np.asarray(extra).reshape(-1, 2)
        if contact is not None:
            attrs["_CONTACT"] = np.asarray(contact).reshape(-1, 4)
        for key, delta in (morph or {}).items():
            attrs[key + "/POSITION"] = delta
            attrs[key + "/NORMAL"] = normals(v + delta, f) - n
        self.parts[mat].append((attrs, f))

    def surface(self, points, mat, closed=False, flip=False, uv=None, extra=None, contact=None, cloth=None):
        rows, cols = points.shape[:2]
        faces = grid(rows, cols, closed)
        self.add(points, faces[:, ::-1] if flip else faces, mat, uv, extra, contact=contact)
        if cloth is not None:
            self.parts[mat][-1][0]["_CLOTH"] = cloth.reshape(-1, 4)

    def tube(self, points, widths, mat, sides=12, depth=1, caps=True, binding=None):
        shape = rings(points, widths, sides, depth)
        faces = grid(len(points), sides, True)
        if caps:
            edge = np.array([(0, i, i + 1) for i in range(1, sides - 1)])
            faces = np.concatenate([faces, edge[:, ::-1], edge + (len(points) - 1) * sides])
        extra = None if binding is None else np.broadcast_to(binding[:, None, :], (*shape.shape[:2], 2))
        self.add(shape, faces, mat, extra=extra)

    def ellipsoid(self, center, radii, mat, segments=24, bands=12):
        theta = np.arange(segments) * np.pi * 2 / segments
        a = np.linspace(0.001, np.pi - 0.001, bands + 1)[:, None]
        shape = np.stack([np.sin(a) * np.sin(theta), np.cos(a) + 0 * theta, np.sin(a) * np.cos(theta)], axis=-1)
        self.surface(np.asarray(center) + shape * radii, mat, True, True)

    def box(self, center, dimensions, mat, transform=None):
        for i in range(3):
            for sign in (-1, 1):
                quad = np.roll([[sign, -1, -1], [sign, 1, -1], [sign, 1, 1], [sign, -1, 1]], i, axis=1)
                v = np.asarray(center) + quad * dimensions * 0.5
                if transform:
                    v = [transform(p) for p in v]
                self.add(v[::sign], [[0, 1, 2], [0, 2, 3]], mat)


def morph_delta(values, semantic):
    # 表情の差分は単位ベクトルでないため、法線の八面体圧縮では長さが失われる。
    # 位置は約 3.8 µm、法線は 1/4096 刻み。負のゼロもまとめて meshopt の予測を効かせる。
    scale = {"POSITION": 2**18, "NORMAL": 2**12}[semantic]
    return np.rint(values * scale) / scale + 0.0


def glb(filename, objects):
    payload = bytearray()
    doc = {
        "asset": {"version": "2.0", "generator": "News studio / NumPy / Google GNM v4"},
        "scenes": [{"nodes": list(range(len(objects)))}],
        "scene": 0,
        "materials": [],
        "meshes": [],
        "nodes": [],
        "accessors": [],
        "bufferViews": [],
    }
    materials = {}

    def accessor(data, semantic):
        if not np.isfinite(data).all():
            raise ValueError(f"Invalid values in {semantic}")
        index = semantic == "indices"
        dtype = ("<u2" if data.max() < 65535 else "<u4") if index else "<f4"
        values = np.asarray(data, dtype)
        item = {
            "count": len(values),
            "componentType": {"<u2": 5123, "<u4": 5125, "<f4": 5126}[dtype],
            "type": "SCALAR" if index else f"VEC{values.shape[1]}",
            "bufferView": len(doc["bufferViews"]),
        }
        if semantic == "POSITION":
            item.update(min=values.min(0).tolist(), max=values.max(0).tolist())
        doc["bufferViews"].append(
            {
                "buffer": 0,
                "byteOffset": len(payload),
                "byteLength": values.nbytes,
                "target": 34963 if index else 34962,
            }
        )
        payload.extend(values.tobytes())
        payload.extend(bytes(-len(payload) % 4))
        doc["accessors"].append(item)
        return len(doc["accessors"]) - 1

    for obj in objects:
        mesh = {"name": obj.name, "primitives": []}
        for mat, parts in obj.parts.items():
            if mat not in materials:
                materials[mat] = len(materials)
                color = np.frombuffer(bytes.fromhex(COLORS[mat]), np.uint8) / 255
                rgb = np.where(color > 0.04045, ((color + 0.055) / 1.055) ** 2.4, color / 12.92)
                doc["materials"].append(
                    {
                        "name": mat,
                        "pbrMetallicRoughness": {
                            "baseColorFactor": [*rgb.tolist(), 1],
                            "metallicFactor": 0,
                            "roughnessFactor": 0.63,
                        },
                    }
                )
            start = 0
            faces = []
            for group, indices in parts:
                faces.append(indices + start)
                start += len(group["POSITION"])
            tri = np.concatenate(faces)
            use, remap = np.unique(tri, return_inverse=True)
            prim = {"attributes": {}, "material": materials[mat], "indices": accessor(remap.ravel(), "indices")}
            targets = defaultdict(dict)
            for key in ("_CONTACT", "_CLOTH"):
                if any(key in a for a, _ in parts):
                    for a, _ in parts:
                        if key not in a:
                            a[key] = np.zeros((len(a["POSITION"]), 4))
            for attr in parts[0][0]:
                values = np.concatenate([a[attr] for a, _ in parts])[use]
                if "/" in attr:
                    key, semantic = attr.split("/")
                    targets[key][semantic] = accessor(morph_delta(values, semantic), semantic)
                else:
                    prim["attributes"][attr] = accessor(values, attr)
            if targets:
                prim["targets"] = list(targets.values())
                mesh["extras"] = {"targetNames": list(targets)}
                mesh["weights"] = [0.0] * len(targets)
            mesh["primitives"].append(prim)
        doc["nodes"].append({"name": obj.name, "mesh": len(doc["meshes"]), "translation": list(obj.location)})
        if obj.extras:
            doc["nodes"][-1]["extras"] = obj.extras
        doc["meshes"].append(mesh)
    doc["buffers"] = [{"byteLength": len(payload)}]
    data = json.dumps(doc, separators=(",", ":")).encode()
    data += b" " * (-len(data) % 4)
    stream = struct.pack("<4sIIII", b"glTF", 2, 28 + len(data) + len(payload), len(data), 0x4E4F534A)
    stream += data + struct.pack("<I4s", len(payload), b"BIN\0") + payload
    (ROOT / filename).write_bytes(stream)
    print(json.dumps({"file": filename, "bytes": len(stream), "nodes": len(objects)}))
