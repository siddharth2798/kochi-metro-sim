# SPDX-License-Identifier: GPL-3.0-or-later
"""Sculpts, reduces and bakes the crowd.

    Blender -b --python build_people.py -- <out_dir> figure <name> [<name> ...]
    Blender -b --python build_people.py -- <out_dir> pack <public_dir>
    Blender -b --python build_people.py -- <out_dir> face <public_dir> <name> [<name> ...]
    Blender -b --python build_people.py -- <out_dir> packfaces <public_dir>

`figure` writes one .npz plus its baked images; `pack` joins them into people.bin.gzip, people.json and
the two texture sheets the game loads. `face` bakes a head and its hair alone, finely enough to fill the
screen, and works out which triangles of the packed figure it stands in for; `packfaces` joins those into
faces.bin, faces.json and two more sheets, which the game fetches only for a close-up. `run.sh` does the lot.
"""
import gzip
import json
import os
import sys
import time

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from cast import CAST, make, parts  # noqa: E402
from sculpt import mesh  # noqa: E402

TILE = 640
DENSITY = {"head": 2.6, "hair": 1.2, "arm1": 1.15, "arm-1": 1.15, "cap": 1.5, "glasses": 0.6, "earrings": 1.2}


def to_blender(p):
    return np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1)


def from_blender(p):
    return np.stack([p[:, 0], p[:, 2], -p[:, 1]], 1)


def make_obj(name, pts, quads, col=None):
    me = bpy.data.meshes.new(name)
    q = np.asarray(quads).astype("i4")
    me.vertices.add(len(pts))
    me.vertices.foreach_set("co", to_blender(pts).astype("f4").ravel())
    me.loops.add(q.size)
    me.loops.foreach_set("vertex_index", q.ravel())
    me.polygons.add(len(q))
    me.polygons.foreach_set("loop_start", np.arange(len(q), dtype="i4") * 4)
    me.update(calc_edges=True)
    if col is not None:
        a = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
        a.data.foreach_set("color", np.concatenate([col, np.ones((len(col), 1))], 1).astype("f4").ravel())
    me.shade_smooth()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    return o


def select(objs, active):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = active


def reduce_to(o, tris):
    m = o.modifiers.new("d", "DECIMATE")
    m.use_collapse_triangulate = True
    n = sum(len(p.vertices) - 2 for p in o.data.polygons)
    m.ratio = min(1, tris / n)
    select([o], o)
    bpy.ops.object.modifier_apply(modifier="d")


def face_first(t, y):
    """Layout for a close-up: most of the sheet goes to the front of the face, little to the neck and the back."""
    u = np.sign(t) * np.where(np.abs(t) < 1, np.abs(t) * 2.1, 2.1 + (np.abs(t) - 1) * 0.45)
    v = np.interp(y, [-1, -0.115, 0.06, 1], [-0.885 * 0.7, 0, 0.175 * 2.1, 0.175 * 2.1 + 0.94 * 0.5])
    return u, v


def unwrap(o, name, fig, close=False):
    """Heads get one island wrapped round them with the seam at the back; everything else is split by angle."""
    me = o.data
    if name == "head":
        uv = me.uv_layers.new(name="UVMap")
        co = np.empty(len(me.vertices) * 3, "f4")
        me.vertices.foreach_get("co", co)
        p = from_blender(co.reshape(-1, 3)) / fig.scale
        q = (p - fig.head_at) @ fig.head_rot
        a = np.arctan2(q[:, 0], q[:, 2] + 0.02)
        # Down the neck and out over the chest, keep measuring along the skin
        out = np.maximum(np.hypot(q[:, 0], q[:, 2] + 0.02) - 0.055, 0) * np.clip((-0.10 - q[:, 1]) / 0.03, 0, 1)
        high = q[:, 1] - 0.9 * out
        # The nose hangs over its own underside, so there the depth has to count as height
        x, y, z = np.abs(q[:, 0]), q[:, 1], q[:, 2]
        under = np.interp(y, [-0.080, -0.045, -0.031, -0.021], [0, 1, 1, 0]) * np.interp(x, [0.016, 0.034], [1, 0])
        high = high - 0.8 * under * np.clip(0.108 - z, 0, 0.022)
        for poly in me.polygons:
            ang = np.array([a[v] for v in poly.vertices])
            if ang.max() - ang.min() > np.pi:
                ang = np.where(ang < 0, ang + 2 * np.pi, ang)
            for li, v, t in zip(poly.loop_indices, poly.vertices, ang):
                if close:
                    u, w = face_first(t, high[v])
                    uv.data[li].uv = (u * 0.078, w)
                else:
                    uv.data[li].uv = ((t + 0.55 * np.sin(t)) * 0.078, high[v])
        return
    select([o], o)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.25, island_margin=0.0)
    bpy.ops.object.mode_set(mode="OBJECT")


def uv_scale(o, target):
    """Sets how many UV units a metre of surface gets."""
    me = o.data
    me.calc_loop_triangles()
    uv = np.empty(len(me.loops) * 2, "f4")
    me.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    t = np.array([lt.loops for lt in me.loop_triangles])
    a, b, c = uv[t[:, 0]], uv[t[:, 1]], uv[t[:, 2]]
    ua = np.abs((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]).sum() / 2
    sa = sum(lt.area for lt in me.loop_triangles)
    uv = uv * (target * np.sqrt(sa / max(ua, 1e-9)))
    me.uv_layers.active.data.foreach_set("uv", uv.astype("f4").ravel())


def drop_hidden(objs):
    """Deletes faces that cannot be seen from any side: linings, caps, skin under clothes and hair.

    A face counts as seen if any of seven points on it is, and every face touching a seen one is
    kept as well, so no gap can open where one layer meets the next.
    """
    import bmesh
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    verts, tris = [], []
    for o in objs:
        base = len(verts)
        verts += [v.co.copy() for v in o.data.vertices]
        tris += [tuple(base + i for i in p.vertices) for p in o.data.polygons]
    tree = BVHTree.FromPolygons(verts, tris)
    n = 96
    k = np.arange(n) + 0.5
    ph, y = np.pi * (1 + 5 ** 0.5) * k, 1 - 2 * k / n
    r = np.sqrt(1 - y * y)
    dirs = [Vector(d) for d in np.stack([np.cos(ph) * r, np.sin(ph) * r, y], 1)]
    mix = [(1, 1, 1), (8, 1, 1), (1, 8, 1), (1, 1, 8), (5, 5, 1), (1, 5, 5), (5, 1, 5)]
    for o in objs:
        co = o.data.vertices
        seen_verts = set()
        for p in o.data.polygons:
            if all(i in seen_verts for i in p.vertices):
                continue
            a, b, c = (co[i].co for i in p.vertices[:3])
            out = [d for d in dirs if d.dot(p.normal) > 0.03]
            for u, v, w in mix:
                start = (a * u + b * v + c * w) / (u + v + w) + p.normal * 0.0008
                if any(tree.ray_cast(start, d, 1.5)[0] is None for d in out):
                    seen_verts.update(p.vertices)
                    break
        gone = [p.index for p in o.data.polygons if not any(i in seen_verts for i in p.vertices)]
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[i] for i in gone], context="FACES")
        # A small gap in the middle of the cloth was seen after all, from somewhere the rays did not start
        part = bm.faces.layers.int.get("part")
        made = bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=12)["faces"]
        if made:
            own = next((f[part] for f in bm.faces if f not in made), 0) if part else 0
            for f in bmesh.ops.triangulate(bm, faces=made)["faces"]:
                if part:
                    f[part] = own
        bm.to_mesh(o.data)
        bm.free()


COVERS = {"shirt": ("trousers", "mundu"), "top": ("trousers",), "kurta": ("leggings",), "saree": ("foot1", "foot-1"),
          "mundu": ("foot1", "foot-1"), "trousers": ("foot1", "foot-1"), "leggings": ("foot1", "foot-1")}


def tears(name, low, seated):
    """Finds inner faces that poke through the garment over them once the meshes are reduced.

    A tucked-in shirt and a sitter's lap are meant to show the trousers, so those pairs are skipped.
    Where the cloth lies directly beneath such a face, the face goes. Returns how many remain.
    """
    import bmesh
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    bad = 0
    for outer, inners in COVERS.items():
        o = low.get(outer)
        if not o:
            continue
        o.data.calc_loop_triangles()
        ov = [v.co.copy() for v in o.data.vertices]
        tree = BVHTree.FromPolygons(ov, [tuple(t.vertices) for t in o.data.loop_triangles])
        hem = min(v.z for v in ov) + 0.03
        for inner in inners:
            i = low.get(inner)
            if not i or (outer == "shirt" and "belt" in low) or (seated and inner == "trousers"):
                continue
            n, poke = 0, []
            top = 1.33
            for t in i.data.polygons:
                c, nn = t.center, Vector((t.normal.x, t.normal.y, 0))
                if not hem < c.z < top or nn.length < 0.6 or (outer == "kurta" and abs(c.x) > 0.09 and abs(c.y) < 0.05):
                    continue
                if tree.ray_cast(c, nn.normalized(), 0.15)[0] is None:
                    if tree.ray_cast(c, -nn.normalized(), 0.03)[0] is None:
                        n += 1
                    else:
                        poke.append(t.index)
            if poke:
                bm = bmesh.new()
                bm.from_mesh(i.data)
                bm.faces.ensure_lookup_table()
                bmesh.ops.delete(bm, geom=[bm.faces[k] for k in poke], context="FACES")
                bm.to_mesh(i.data)
                bm.free()
            if n:
                print("TEAR", name, inner, "through", outer, n, flush=True)
                bad += n
    return bad


def bake_setup(reach):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.use_denoising = False
    s.render.bake.use_selected_to_active = True
    # Short, or the rays start beyond a nostril or the crook of an elbow and find the far side of it
    s.render.bake.cage_extrusion = reach
    s.render.bake.max_ray_distance = reach * 2.6
    s.render.bake.margin = 0
    s.render.bake.use_pass_direct = False
    s.render.bake.use_pass_indirect = False
    s.render.bake.use_pass_color = True


def spread(px, mask, times=8):
    """Grows the baked islands outwards so that filtering never picks up the gap between them."""
    px, mask = px * mask[..., None], mask.astype("f4")
    for _ in range(times):
        total, weight = np.zeros_like(px), np.zeros_like(mask)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            total += np.roll(px, (dy, dx), (0, 1))
            weight += np.roll(mask, (dy, dx), (0, 1))
        new = (mask == 0) & (weight > 0)
        px[new] = total[new] / weight[new][:, None]
        mask[new] = 1
    return px, mask > 0


def despeckle(a, bright, dark):
    """Takes out bright spots up to twice `bright` texels across, then dark ones of twice `dark`."""
    def grow(x, pick, times):
        for _ in range(times):
            for ax in (0, 1):
                x = pick(x, pick(np.roll(x, 1, ax), np.roll(x, -1, ax)))
        return x
    a = grow(grow(a, np.minimum, bright), np.maximum, bright)
    return grow(grow(a, np.maximum, dark), np.minimum, dark)


def bake(hi, low, names, reach):
    """Bakes each part from its own sculpt only, so a hem never picks up what lies under it."""
    m = bpy.data.materials.new("low")
    m.use_nodes = True
    node = m.node_tree.nodes.new("ShaderNodeTexImage")
    m.node_tree.nodes.active = node
    low.data.materials.clear()
    low.data.materials.append(m)
    bake_setup(reach)
    bpy.context.scene.world = bpy.data.worlds.new("w")
    hi = dict(zip(names, hi))
    part = np.empty(len(low.data.polygons), "i4")
    low.data.attributes["part"].data.foreach_get("value", part)
    out = {k: np.zeros((TILE, TILE, 3), "f4") for k in ("DIFFUSE", "NORMAL", "AO")}
    done = np.zeros((TILE, TILE), bool)
    low.hide_render = True
    import bmesh
    for i, pname in enumerate(names):
        if not (part == i).any():
            continue
        o = low.copy()
        o.data = low.data.copy()
        bpy.context.collection.objects.link(o)
        o.hide_render = False
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[k] for k in np.flatnonzero(part != i)], context="FACES")
        bm.to_mesh(o.data)
        bm.free()
        shots = {}
        for kind, samples in (("DIFFUSE", 1), ("NORMAL", 1), ("AO", 24)):
            im = bpy.data.images.new(kind, TILE, TILE, alpha=True, float_buffer=True)
            im.colorspace_settings.name = "Non-Color"
            im.generated_color = (0, 0, 0, 0)
            node.image = im
            bpy.context.scene.cycles.samples = samples
            select([hi[pname], o], o)
            bpy.ops.object.bake(type=kind)
            px = np.empty(TILE * TILE * 4, "f4")
            im.pixels.foreach_get(px)
            px = px.reshape(TILE, TILE, 4)
            # Only the colour pass leaves its alpha clear where nothing was hit. A normal that points inwards
            # means the ray came out at the back of something: both kinds are filled in from round about
            if kind == "DIFFUSE":
                got = (px[..., 3] > 0.5) & ~done
            elif kind == "NORMAL":
                got &= px[..., 2] > 0.55
                done |= got
            shots[kind] = px[..., :3]
            bpy.data.images.remove(im)
        for kind, px in shots.items():
            out[kind][got] = px[got]
        bpy.data.objects.remove(o)
    print(f"COVER {done.mean():.3f}")
    for k in out:
        out[k], got = spread(out[k], done)
        if k == "NORMAL":
            out[k][~got] = (0.5, 0.5, 1)
    return out


def vertex_rows(o, extra):
    """Position, normal, uv and the `extra` values of every distinct vertex, and the triangles over them."""
    me = o.data
    me.calc_loop_triangles()
    n = len(me.loops)
    vi = np.empty(n, "i4")
    me.loops.foreach_get("vertex_index", vi)
    co = np.empty(len(me.vertices) * 3, "f4")
    me.vertices.foreach_get("co", co)
    no = np.empty(n * 3, "f4")
    me.corner_normals.foreach_get("vector", no)
    uv = np.empty(n * 2, "f4")
    me.uv_layers.active.data.foreach_get("uv", uv)
    cols = [from_blender(co.reshape(-1, 3))[vi], from_blender(no.reshape(-1, 3)), uv.reshape(-1, 2)]
    for k in extra:
        a = np.empty(len(me.vertices), "f4")
        me.attributes[k].data.foreach_get("value", a)
        cols.append(a[vi, None])
    rows = np.concatenate(cols, 1).astype("f4")
    key = np.round(rows * np.array([2e4] * 3 + [60] * 3 + [4096] * 2 + [1] * len(extra))).astype("i8")
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return rows[first], inv.reshape(-1)[np.array([lt.loops for lt in me.loop_triangles])]


def number(o, k):
    """Marks which part of the figure these faces belong to, so that it survives joining."""
    a = o.data.attributes.new("part", "INT", "FACE")
    a.data.foreach_set("value", np.full(len(o.data.polygons), k, "i4"))


# Triangles each part keeps in the copy seen from afar, and by everybody on board a train. Reduced as one piece,
# the figure would lose its small parts first: fingers, spectacles, the edge of a sleeve
FAR = {"head": 290, "hair": 170, "earrings": 16, "arm": 150, "shirt": 260, "top": 230, "kurta": 250, "saree": 430, "blouse": 190,
       "trousers": 110, "leggings": 70, "mundu": 90, "dupatta": 190, "shoe": 30, "foot": 34, "sandal": 24, "phone": 12,
       "pack": 80, "bag": 70, "tote": 60, "cap": 60, "belt": 30, "case_shell": 60, "case_hardware": 60}


def far_glasses(fig):
    """Spectacles drawn with as few triangles as keep their shape: two bent rims, a bridge and the sides."""
    H, k = fig.head, 0.955 if fig.female else 1.0
    pts, tris = [], []

    def tube(path, r, closed=False):
        path = [np.array(a, dtype=float) for a in path]
        base, n = len(pts), len(path)
        for i, a in enumerate(path):
            way = path[(i + 1) % n if closed else min(i + 1, n - 1)] - path[i - 1 if closed or i else 0]
            way /= np.linalg.norm(way)
            u = np.cross(way, (0, 0, 1) if abs(way[2]) < 0.8 else (0, 1, 0))
            u /= np.linalg.norm(u)
            w = np.cross(way, u)
            pts.extend((a + r * (np.cos(t) * u + np.sin(t) * w), np.cos(t) * u + np.sin(t) * w) for t in (0.5, 2.6, 4.7))
        for i in range(n if closed else n - 1):
            a, b = base + i * 3, base + (i + 1) % n * 3
            for j in range(3):
                l = (j + 1) % 3
                tris.extend([(a + j, a + l, b + l), (a + j, b + l, b + j)])

    for s in (1, -1):
        rim = []
        for t in np.arange(10) / 10 * 2 * np.pi:
            c, d = np.cos(t), np.sin(t)
            x, y = 0.0335 + 0.0235 * np.sign(c) * abs(c) ** (2 / 2.6), 0.0015 + 0.0180 * np.sign(d) * abs(d) ** (2 / 2.6)
            rim.append((s * x, y, 0.0945 - 3.6 * x ** 2))
        tube(rim, 0.0017, True)
        tube([(s * 0.0565, 0.0065, 0.0830), (s * 0.0745, 0.0085, 0.012), (s * 0.0770, 0.006, -0.008)], 0.0017)
    tube([(-0.0115, 0.0060, 0.0940), (0, 0.0075, 0.0970), (0.0115, 0.0060, 0.0940)], 0.0017)
    q, no = (np.array([a[i] for a in pts]) for i in (0, 1))
    q[:, 0] *= H.wide
    R = fig.head_rot.T
    t = np.array(tris)
    # Wound so that every face looks the way its corners do
    flat = np.cross(q[t[:, 1]] - q[t[:, 0]], q[t[:, 2]] - q[t[:, 0]])
    back = (flat * no[t].sum(1)).sum(1) < 0
    t[back] = t[back][:, ::-1]
    return ((q * k) @ R + fig.head_at) * fig.scale, no @ R, t


def far_uv(v, t, full, ft):
    """Gives every corner its place on the picture afresh, from the patch of it that the triangle lies on.

    Reducing a mesh moves corners from one patch to the next, which would smear the cloth across the triangle."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    _, weld = np.unique(np.round(np.concatenate([full[:, :3] * 2e4, full[:, 6:8] * 4096], 1)).astype("i8"), axis=0, return_inverse=True)
    w = weld.reshape(-1)[ft]
    root = np.arange(w.max() + 1)
    while True:
        new = root.copy()
        for k in range(3):
            np.minimum.at(new, w[:, k], root[w].min(1))
        new = new[new]
        if (new == root).all():
            break
        root = new
    patch = root[w[:, 0]]
    size = np.bincount(patch, minlength=len(root))
    points = [Vector(a) for a in full[:, :3].astype(float)]
    whole = BVHTree.FromPolygons(points, [tuple(map(int, a)) for a in ft])
    trees = {}
    flat = np.cross(full[ft[:, 1], :3] - full[ft[:, 0], :3], full[ft[:, 2], :3] - full[ft[:, 0], :3])
    rows = []
    for a, b, c in t:
        mid = (v[a, :3] + v[b, :3] + v[c, :3]) / 3
        way = np.cross(v[b, :3] - v[a, :3], v[c, :3] - v[a, :3])
        # A patch of a few triangles is only taken when nothing larger is at hand
        near = [(d + (0.01 if size[patch[j]] < 6 else 0), j) for _, _, j, d in whole.find_nearest_range(Vector(mid.astype(float)), 0.05) if flat[j] @ way > 0]
        j = min(near)[1] if near else whole.find_nearest(Vector(mid.astype(float)))[2]
        k = patch[j]
        if k not in trees:
            of = np.flatnonzero(patch == k)
            trees[k] = of, BVHTree.FromPolygons(points, [tuple(map(int, ft[i])) for i in of])
        of, tree = trees[k]
        for i in (a, b, c):
            at, _, f, _ = tree.find_nearest(Vector(v[i, :3].astype(float)))
            x, y, z = (full[q] for q in ft[of[f]])
            m = np.stack([y[:3] - x[:3], z[:3] - x[:3]], 1).astype(float)
            s = np.clip(np.linalg.lstsq(m, np.array(at) - x[:3], rcond=None)[0], 0, 1)
            s /= max(1, s.sum())
            row = v[i].copy()
            row[6:8] = x[6:8] + s[0] * (y[6:8] - x[6:8]) + s[1] * (z[6:8] - x[6:8])
            rows.append(row)
    rows = np.array(rows, "f4")
    _, first, inv = np.unique(np.round(rows[:, :8] * np.array([2e4] * 3 + [60] * 3 + [4096] * 2)).astype("i8"), axis=0, return_index=True, return_inverse=True)
    return rows[first], inv.reshape(-1, 3)


def tuck(v, pname, fig):
    """Keeps the order of the layers, which a coarse surface would break: sleeves over arms, a scarf over a dress."""
    if pname.startswith("arm"):
        cuff = fig.cuffs.get(-1 if pname.endswith("-1") else 1)
        if cuff:
            end, way = np.array(cuff[0]) * fig.scale, np.array(cuff[1])
            q = v[:, :3] - end
            along = q @ way
            off = q - along[:, None] * way
            inside = (along < 0.004) & (np.linalg.norm(off, axis=1) < 0.08)
            v[inside, :3] -= off[inside] * 0.35
    elif pname == "head":
        low = v[:, 1] < (fig.neck[1] + 0.01) * fig.scale
        v[low, :3] -= v[low, 3:6] * 0.004
        wide = low & (np.hypot(v[:, 0] - fig.neck[0] * fig.scale, v[:, 2] - fig.neck[2] * fig.scale) > 0.08)
        v[wide, :3] -= v[wide, 3:6] * 0.008
    elif pname in ("dupatta", "bag", "pack"):
        v[:, :3] += v[:, 3:6] * 0.004
    elif pname == "saree":
        over = v[:, 1] > 1.0 * fig.scale
        v[over, :3] += v[over, 3:6] * 0.005


def far_copy(low, names, fig, picture):
    """The figure with few triangles. Each part is reduced by itself and takes its shading from the full one."""
    import bmesh
    from mathutils.kdtree import KDTree
    part = np.empty(len(low.data.polygons), "i4")
    low.data.attributes["part"].data.foreach_get("value", part)
    rows, tris, base = [], [], 0
    for i, pname in enumerate(names):
        if not (part == i).any():
            continue
        o = low.copy()
        o.data = low.data.copy()
        bpy.context.collection.objects.link(o)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[k] for k in np.flatnonzero(part != i)], context="FACES")
        bm.to_mesh(o.data)
        bm.free()
        full, ft = vertex_rows(o, ("tint", "gloss"))
        if pname == "glasses":
            p, n, t = far_glasses(fig)
            v = np.concatenate([p, n, np.repeat(np.median(full[:, 6:], 0)[None], len(p), 0)], 1)
            # The darkest of its own texels: between two islands there may be something else
            x, y = np.clip((full[:, 6:8] * TILE).astype(int), 0, TILE - 1).T
            v[:, 6:8] = full[np.argmin(picture[y, x, :3].sum(1)), 6:8]
        else:
            reduce_to(o, FAR[pname.rstrip("-1")])
            v, t = vertex_rows(o, ("tint", "gloss"))
            tree = KDTree(len(full))
            for j, a in enumerate(full[:, :3]):
                tree.insert(a, j)
            tree.balance()
            for a in v:
                near = tree.find_n(a[:3], 4)
                m = sum(full[j, 3:6] / (d + 0.002) for _, j, d in near)
                # A fold has two sides: never take the shading of the other one
                if m @ a[3:6] > 0.3 * np.linalg.norm(m):
                    a[3:6] = m / np.linalg.norm(m)
            v, t = far_uv(v, t, full, ft)
            tuck(v, pname, fig)
        rows.append(v.astype("f4"))
        tris.append(t + base)
        base += len(v)
        bpy.data.objects.remove(o)
    return np.concatenate(rows), np.concatenate(tris)


def build(name, out):
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    fig, garments = make(name)
    src = bpy.data.materials.new("src")
    src.use_nodes = True
    v = src.node_tree.nodes.new("ShaderNodeVertexColor")
    v.layer_name = "Col"
    src.node_tree.links.new(v.outputs[0], src.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
    hi, lo = [], []
    for pname, fn, bb, step, paint, tint, tris in parts(fig, garments):
        pts, quads = mesh(fn, bb[0], bb[1], step)
        if len(pts) < 8:
            print("EMPTY", name, pname)
            continue
        col = np.clip(paint(pts.astype("f4"), fig), 0, 1)
        h = make_obj("hi_" + pname, pts * fig.scale, quads, col)
        h.data.materials.append(src)
        hi.append(h)
        l = make_obj("lo_" + pname, pts * fig.scale, quads)
        reduce_to(l, tris)
        a = l.data.attributes.new("tint", "FLOAT", "POINT")
        a.data.foreach_set("value", np.full(len(l.data.vertices), float(tint), "f4"))
        g = l.data.attributes.new("gloss", "FLOAT", "POINT")
        g.data.foreach_set("value", np.full(len(l.data.vertices), 1.0 if pname in ("hair", "glasses", "earrings") or pname.startswith("shoe") else 0.0, "f4"))
        number(l, len(lo))
        lo.append(l)
    names = [o.name[3:] for o in hi]
    holes = tears(name, {o.name[3:]: o for o in lo}, fig.sit)
    drop_hidden(lo)
    for l in [o for o in lo if not len(o.data.polygons)]:
        lo.remove(l)
        bpy.data.objects.remove(l)
    for l in lo:
        unwrap(l, l.name[3:], fig)
        l.data.uv_layers.active.name = "UVMap"
        uv_scale(l, DENSITY.get(l.name[3:], 1.0))
    select(lo, lo[0])
    bpy.ops.object.join()
    low = bpy.context.view_layer.objects.active
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin=0.006, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")
    low.data.shade_smooth()
    t1 = time.time()

    img = bake(hi, low, names, 0.005)
    # Where one garment lies against another the shade comes out in flecks
    img["AO"] = np.maximum(despeckle(img["AO"], 3, 2), 0.3)

    lods = [vertex_rows(low, ("tint", "gloss")), far_copy(low, names, fig, img["DIFFUSE"])]
    bones = {}
    for (kind, s), v in fig.limbs.items():
        bones[f"{kind}{'L' if s == 1 else 'R'}"] = [list(map(float, np.array(j) * fig.scale)) for j in v[:3]]
    np.savez_compressed(os.path.join(out, name + ".npz"), v0=lods[0][0], t0=lods[0][1], v1=lods[1][0], t1=lods[1][1],
                        diff=img["DIFFUSE"].astype("f2"), norm=img["NORMAL"].astype("f2"), ao=img["AO"][..., 0].astype("f2"),
                        meta=json.dumps({"walk": bool(fig.rest), "sit": bool(fig.sit), "floor": float(fig.floor * fig.scale), "hip": float(0.895 * fig.scale), "bones": bones, "neck": list(map(float, fig.neck * fig.scale)),
                                         "head": {"at": list(map(float, fig.head_at * fig.scale)), "turn": list(map(float, fig.look)), "size": float((0.955 if fig.female else 1.0) * fig.scale)}}))
    print(f"BUILT {name} tears {holes} hi {len(lods[0][1])} tris lo {len(lods[1][1])} sculpt {t1 - t0:.0f}s bake {time.time() - t1:.0f}s", flush=True)


PEOPLE_BIN = "people.bin.gzip"
FACES = [n for n in CAST if n != "guard" and not n.startswith("walk") and not n.endswith("_suitcase")]
FACE_TRIS = {"head": 5000, "hair": 2400, "glasses": 700, "earrings": 200}
FACE_STEP = {"head": 0.0013, "hair": 0.0018}


def figure_without_head(public, name, near):
    """Triangles of the packed figure that are left once its own head and hair are taken off."""
    entry = next(p for p in json.load(open(os.path.join(public, "people.json")))["people"] if p["name"] == name)
    raw, l = gzip.open(os.path.join(public, PEOPLE_BIN), "rb").read(), entry["lod"][0]
    pos = np.frombuffer(raw, "<i2", l["count"] * 3, l["pos"]).reshape(-1, 3) / 32767 * 2
    tri = np.frombuffer(raw, "<u2", l["tris"] * 3, l["idx"]).reshape(-1, 3).astype("i8")
    # Pieces joined by position, since vertices are split along texture seams
    _, weld = np.unique(np.round(pos * 2e4).astype("i8"), axis=0, return_inverse=True)
    w = weld.reshape(-1)[tri]
    root = np.arange(w.max() + 1)
    while True:
        low = root[w].min(1)
        new = root.copy()
        for k in range(3):
            np.minimum.at(new, w[:, k], low)
        new = new[new]
        if (new == root).all():
            break
        root = new
    piece = root[w[:, 0]]
    keep = np.ones(len(tri), bool)
    d = near(pos.astype("f4"))
    for c in np.unique(piece):
        of = piece == c
        if np.median(d[np.unique(tri[of])]) < 0.006:
            keep[of] = False
    return tri[keep]


def build_face(name, out, public):
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    fig, garments = make(name)
    src = bpy.data.materials.new("src")
    src.use_nodes = True
    v = src.node_tree.nodes.new("ShaderNodeVertexColor")
    v.layer_name = "Col"
    src.node_tree.links.new(v.outputs[0], src.node_tree.nodes["Principled BSDF"].inputs["Base Color"])
    hi, lo, fields = [], [], []
    for pname, fn, bb, step, paint, tint, tris in parts(fig, garments):
        if pname not in FACE_TRIS:
            continue
        fields.append(fn)
        pts, quads = mesh(fn, bb[0], bb[1], FACE_STEP.get(pname, step))
        h = make_obj("hi_" + pname, pts * fig.scale, quads, np.clip(paint(pts.astype("f4"), fig), 0, 1))
        h.data.materials.append(src)
        hi.append(h)
        l = make_obj("lo_" + pname, pts * fig.scale, quads)
        reduce_to(l, FACE_TRIS[pname])
        g = l.data.attributes.new("gloss", "FLOAT", "POINT")
        g.data.foreach_set("value", np.full(len(l.data.vertices), 0.0 if pname == "head" else 1.0, "f4"))
        number(l, len(lo))
        lo.append(l)
    names = [o.name[3:] for o in hi]
    drop_hidden(lo)
    for l in lo:
        unwrap(l, l.name[3:], fig, True)
        l.data.uv_layers.active.name = "UVMap"
        uv_scale(l, {"head": 5.0, "hair": 1.4, "glasses": 0.8, "earrings": 1.4}[l.name[3:]])
    select(lo, lo[0])
    bpy.ops.object.join()
    low = bpy.context.view_layer.objects.active
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin=0.006, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")
    low.data.shade_smooth()
    img = bake(hi, low, names, 0.0025)
    # Skin only takes a light shade: where it touches a neckline the rays start inside the cloth
    ao = np.maximum(despeckle(img["AO"], 0, 5), 0.78)
    for ax in (0, 1):
        ao = sum(np.roll(ao, k, ax) for k in range(-3, 4)) / 7
    img["AO"] = ao
    rows, tri = vertex_rows(low, ("gloss",))
    body = figure_without_head(public, name, lambda p: np.abs(np.minimum.reduce([f(p / fig.scale) for f in fields])) * fig.scale)
    np.savez_compressed(os.path.join(out, name + "_face.npz"), v=rows, t=tri, body=body, diff=img["DIFFUSE"].astype("f2"),
                        norm=img["NORMAL"].astype("f2"), ao=img["AO"][..., 0].astype("f2"))
    print(f"FACE {name} {len(rows)} points {len(tri)} tris, body {len(body)} tris, {time.time() - t0:.0f}s", flush=True)


def pack_faces(out, public):
    n = 5
    rows = (len(FACES) + n - 1) // n
    colour, normal = blank_sheets(n, rows)
    blob, index = bytearray(), {"faces": []}
    for i, name in enumerate(FACES):
        d = np.load(os.path.join(out, name + "_face.npz"))
        cx, cy = i % n, i // n
        lay_tile(d, colour, normal, cx, cy)
        v, t = d["v"], d["t"]
        uv = (v[:, 6:8] + [cx, cy]) / [n, rows]
        put = lambda a: append(blob, a)
        index["faces"].append({
            "name": name, "count": len(v), "tris": len(t), "bodyTris": len(d["body"]),
            "pos": put(np.round(v[:, :3] / 2 * 32767).astype("<i2")),
            "nor": put(np.concatenate([np.round(v[:, 3:6] * 127), np.zeros((len(v), 1))], 1).astype("i1")),
            "uv": put(np.round(np.clip(uv, 0, 1) * 65535).astype("<u2")),
            "mask": put(np.stack([np.zeros(len(v)), np.round(v[:, 8] * 255)], 1).astype("u1")),
            "idx": put(t.astype("<u2")),
            "body": put(d["body"].astype("<u2")),
        })
    open(os.path.join(public, "faces.bin"), "wb").write(bytes(blob))
    json.dump(index, open(os.path.join(public, "faces.json"), "w"), separators=(",", ":"))
    save_sheet("faces_colour.webp", colour, 86, public)
    save_sheet("faces_normal.webp", normal, 82, public)
    print("PACKED faces", len(blob) // 1024, "kB")


def srgb(x):
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.maximum(x, 1e-9) ** (1 / 2.4) - 0.055)


def blank_sheets(n, rows):
    colour = np.zeros((rows * TILE, n * TILE, 4), "f4")
    normal = np.zeros((rows * TILE, n * TILE, 4), "f4")
    colour[..., 3] = normal[..., 3] = 1
    normal[..., :3] = (0.5, 0.5, 1)
    return colour, normal


def lay_tile(d, colour, normal, cx, cy):
    s = (slice(cy * TILE, (cy + 1) * TILE), slice(cx * TILE, (cx + 1) * TILE))
    ao = np.clip(d["ao"].astype("f4"), 0, 1)
    colour[s][..., :3] = srgb(np.clip(d["diff"].astype("f4") * (0.30 + 0.70 * ao[..., None] ** 1.15), 0, 1))
    normal[s][..., :3] = np.clip(d["norm"].astype("f4"), 0, 1)


def append(blob, a):
    while len(blob) % 4:
        blob.append(0)
    at = len(blob)
    blob.extend(a.tobytes())
    return at


def save_sheet(fname, a, quality, public):
    im = bpy.data.images.new(fname, a.shape[1], a.shape[0], alpha=False)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(a.ravel())
    im.filepath_raw = os.path.join(public, fname)
    im.file_format = "WEBP"
    im.save(quality=quality)


def pack(out, public):
    n = 5
    rows = (len(CAST) + n - 1) // n
    colour, normal = blank_sheets(n, rows)
    blob, index = bytearray(), {"people": []}

    def put(a):
        return append(blob, a)

    for i, name in enumerate(CAST):
        d = np.load(os.path.join(out, name + ".npz"))
        cx, cy = i % n, i // n
        lay_tile(d, colour, normal, cx, cy)
        meta = json.loads(str(d["meta"]))
        entry = {"name": name, **meta, "lod": []}
        for k in (0, 1):
            v, t = d[f"v{k}"], d[f"t{k}"]
            uv = (v[:, 6:8] + [cx, cy]) / [n, rows]
            entry["lod"].append({
                "count": len(v), "tris": len(t),
                "pos": put(np.round(v[:, :3] / 2 * 32767).astype("<i2")),
                "nor": put(np.concatenate([np.round(v[:, 3:6] * 127), np.zeros((len(v), 1))], 1).astype("i1")),
                "uv": put(np.round(np.clip(uv, 0, 1) * 65535).astype("<u2")),
                "mask": put(np.round(v[:, 8:10] * 255).astype("u1")),
                "idx": put(t.astype("<u2")),
            })
        index["people"].append(entry)
    os.makedirs(public, exist_ok=True)
    # Packed here, as web hosts do not pack binary files on the way; without the time, so the same people give the same file
    open(os.path.join(public, PEOPLE_BIN), "wb").write(gzip.compress(bytes(blob), 9, mtime=0))
    json.dump(index, open(os.path.join(public, "people.json"), "w"), separators=(",", ":"))
    save_sheet("people_colour.webp", colour, 88, public)
    save_sheet("people_normal.webp", normal, 86, public)
    print("PACKED", len(blob) // 1024, "kB")


args = sys.argv[sys.argv.index("--") + 1:]
if args[1] == "figure":
    for who in args[2:]:
        build(who, args[0])
elif args[1] == "face":
    for who in args[3:]:
        build_face(who, args[0], args[2])
elif args[1] == "packfaces":
    pack_faces(args[0], args[2])
else:
    pack(args[0], args[2])
