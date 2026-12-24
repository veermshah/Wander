"""The shape of the house from depth pictures: what is solid, where someone can walk,
where the stairs are and how many steps they have, and what the rooms are.

Stairs are found from their shape alone. Nobody has to say they are there.
"""

from __future__ import annotations

import heapq
import struct
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import torch
from scipy.spatial import cKDTree

from .features import device
from .scan import Scan

VOXEL = 0.05
TRUNC = 0.12
CELL = 0.10
STEP_UP = 0.23
"""The highest single step anyone is expected to take."""
HEAD = 1.75
AROUND = [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)]


@dataclass
class Volume:
    origin: np.ndarray
    sdf: np.ndarray
    """x, y, z: metres to the nearest surface, negative just behind one."""
    weight: np.ndarray


@dataclass
class Stairs:
    bottom: np.ndarray
    top: np.ndarray
    steps: int
    width: float
    nodes: np.ndarray


@dataclass
class Home:
    nodes: np.ndarray
    """Everywhere someone can stand: grid x, grid z, as integers of CELL."""
    y: np.ndarray
    room_to_wall: np.ndarray
    """Metres from each node to the nearest thing that is not floor."""
    level: np.ndarray
    on_stairs: np.ndarray
    links: list[np.ndarray]
    stairs: list[Stairs]
    floors: list[dict]
    solid: np.ndarray
    solid_origin: np.ndarray
    rooms: list[dict] = field(default_factory=list)
    room: np.ndarray = field(default_factory=lambda: np.zeros(0, int))

    @property
    def at(self) -> np.ndarray:
        return np.stack([(self.nodes[:, 0] + 0.5) * CELL, self.y, (self.nodes[:, 1] + 0.5) * CELL], 1)


def fuse(scan: Scan, far: float = 4.2) -> Volume:
    """Averages every depth picture into one volume, so noise in any one of them cancels out."""
    dev = device()
    at = np.stack([f.pose[:3, 3] for f in scan.frames])
    lo = np.floor((at.min(0) - [far, 2.6, far]) / CELL) * CELL
    hi = at.max(0) + [far, 2.2, far]
    n = np.ceil((hi - lo) / VOXEL).astype(int)
    if n.prod() > 400_000_000:
        raise ValueError("this scan covers too large an area")
    sdf = torch.zeros(*n, device=dev)
    weight = torch.zeros(*n, device=dev)
    axes = [torch.arange(k, device=dev) * VOXEL + VOXEL / 2 + float(l) for k, l in zip(n, lo)]
    for f in scan.frames:
        d = torch.from_numpy(scan.depth(f)).to(dev)
        c = f.pose[:3, 3]
        a = np.clip(((c - far - lo) / VOXEL).astype(int), 0, n)
        b = np.clip(((c + far - lo) / VOXEL).astype(int) + 1, 0, n)
        box = tuple(slice(int(i), int(j)) for i, j in zip(a, b))
        r = torch.from_numpy(f.pose[:3, :3].astype(np.float32)).to(dev)
        rel = [axes[k][box[k]] - float(c[k]) for k in range(3)]
        cam = [r[0, k] * rel[0][:, None, None] + r[1, k] * rel[1][None, :, None] + r[2, k] * rel[2][None, None, :] for k in range(3)]
        z = cam[2]
        ok = z > 0.15
        safe = torch.where(ok, z, 1.0)
        u = ((cam[0] / safe * f.fx + f.cx) * scan.depth_w / f.w).floor().long()
        v = ((cam[1] / safe * f.fy + f.cy) * scan.depth_h / f.h).floor().long()
        ok &= (u >= 0) & (v >= 0) & (u < scan.depth_w) & (v < scan.depth_h)
        got = d[v.clamp(0, scan.depth_h - 1), u.clamp(0, scan.depth_w - 1)]
        s = got - z
        ok &= (got > 0.2) & (got < far) & (s > -TRUNC)
        w = torch.where(ok, 1 / (0.3 + got), 0.0)
        old = weight[box]
        sdf[box] = torch.where(ok, (sdf[box] * old + s.clamp(max=TRUNC) * w) / (old + w).clamp(min=1e-6), sdf[box])
        weight[box] = old + w
    return Volume(lo, sdf.cpu().numpy(), weight.cpu().numpy())


def surfaces(v: Volume) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Every place with something underfoot and room for a person above: column x, column z, height."""
    known = v.weight > 0.6
    solid = known & (v.sdf < 0)
    up = solid[:, :-1] & known[:, 1:] & (v.sdf[:, 1:] >= 0)
    x, k, z = np.nonzero(up)
    below, above = v.sdf[x, k, z], v.sdf[x, k + 1, z]
    y = v.origin[1] + (k + 0.5 + below / (below - above)) * VOXEL
    # Solid voxels between shin and head height, counted with a running sum.
    total = np.concatenate([np.zeros((solid.shape[0], 1, solid.shape[2]), np.int32), np.cumsum(solid, 1, dtype=np.int32)], 1)
    row = lambda h: np.clip(np.ceil((h - v.origin[1]) / VOXEL).astype(int), 0, solid.shape[1])
    clear = total[x, row(y + HEAD), z] - total[x, row(y + 0.14), z] == 0
    return x[clear], z[clear], y[clear]


class Body:
    """Whether someone standing at a point would have a wall or a cupboard inside them."""

    def __init__(self, v: Volume):
        solid = (v.weight > 0.6) & (v.sdf < 0)
        self.v = v
        self.total = np.concatenate([np.zeros((solid.shape[0], 1, solid.shape[2]), np.int32), np.cumsum(solid, 1, dtype=np.int32)], 1)

    def inside(self, x: np.ndarray, y: np.ndarray, z: np.ndarray, low: float = 0.3, high: float = 1.6) -> np.ndarray:
        o, n = self.v.origin, self.v.sdf.shape
        i = np.clip(((x - o[0]) / VOXEL).astype(int), 0, n[0] - 1)
        k = np.clip(((z - o[2]) / VOXEL).astype(int), 0, n[2] - 1)
        a, b = (np.clip(((y + h - o[1]) / VOXEL).astype(int), 0, n[1]) for h in (low, high))
        return self.total[i, b, k] - self.total[i, a, k] >= 3


def blocked(v: Volume, x: float, y: float, z: float) -> bool:
    i, k = int((x - v.origin[0]) / VOXEL), int((z - v.origin[2]) / VOXEL)
    a, b = int((y + 0.2 - v.origin[1]) / VOXEL), int((y + HEAD - v.origin[1]) / VOXEL)
    if not (0 <= i < v.sdf.shape[0] and 0 <= k < v.sdf.shape[2]):
        return True
    return bool(((v.weight[i, a:b, k] > 0.6) & (v.sdf[i, a:b, k] < 0)).any())


def walkable(scan: Scan, v: Volume) -> Home:
    sx, sz, sy = surfaces(v)
    ratio = round(CELL / VOXEL)
    base = np.round(v.origin / CELL).astype(int)
    cx, cz = sx // ratio + base[0], sz // ratio + base[2]
    columns: dict[tuple[int, int], list[float]] = {}
    order = np.lexsort((sy, cz, cx))
    # Average the finer columns inside each cell, keeping surfaces at different heights apart.
    group: list[float] = []
    last = None
    def close():
        if last is not None and len(group) >= 2:
            columns.setdefault(last, []).append(float(np.median(group)))
    for i in order:
        key = (int(cx[i]), int(cz[i]))
        if key != last or (group and sy[i] - group[-1] > 0.09):
            close()
            group = []
            last = key
        group.append(sy[i])
    close()

    # Whoever scanned the house stood on the floor the whole way, seen or not.
    path = np.stack([f.pose[:3, 3] for f in scan.frames])
    under = np.full(len(path), np.nan)
    for i, p in enumerate(path):
        c = (int(np.floor(p[0] / CELL)), int(np.floor(p[2] / CELL)))
        near = [h for dx in (-1, 0, 1) for dz in (-1, 0, 1) for h in columns.get((c[0] + dx, c[1] + dz), []) if 0.8 < p[1] - h < 2.1]
        if near:
            under[i] = np.median(near)
    if np.isfinite(under).sum() < 5:
        raise ValueError("the floor is not visible in this scan; hold the phone so it can see where you are walking")
    tall = np.interp(np.arange(len(path)), np.flatnonzero(np.isfinite(under)), (path[:, 1] - under)[np.isfinite(under)])
    under = np.where(np.isfinite(under), under, path[:, 1] - tall)
    dense = [(path[i] * (1 - t) + path[i + 1] * t, under[i] * (1 - t) + under[i + 1] * t) for i in range(len(path) - 1) if np.linalg.norm(path[i + 1] - path[i]) < 1.2 for t in np.linspace(0, 1, 6)[:-1]]
    for p, h in dense:
        for dx in range(-2, 3):
            for dz in range(-2, 3):
                if dx * dx + dz * dz > 5:
                    continue
                c = (int(np.floor(p[0] / CELL)) + dx, int(np.floor(p[2] / CELL)) + dz)
                have = columns.setdefault(c, [])
                if all(abs(h - q) > 0.45 for q in have) and not blocked(v, (c[0] + 0.5) * CELL, h, (c[1] + 0.5) * CELL):
                    have.append(float(h))
    patch(columns, v)

    nodes, ys = [], []
    index: dict[tuple[int, int], list[int]] = {}
    for c, hs in columns.items():
        for h in hs:
            index.setdefault(c, []).append(len(nodes))
            nodes.append(c)
            ys.append(h)
    y = np.array(ys)
    links = [[] for _ in nodes]
    for i, (a, b) in enumerate(nodes):
        for dx, dz in AROUND:
            to = [j for j in index.get((a + dx, b + dz), []) if abs(y[j] - y[i]) <= STEP_UP]
            if to:
                links[i].append(min(to, key=lambda j: abs(y[j] - y[i])))
    # A wall can be thinner than a cell, so look for one between every two neighbours.
    a = np.repeat(np.arange(len(nodes)), [len(l) for l in links])
    b = np.array([j for l in links for j in l], int)
    grid = (np.array(nodes) + 0.5) * CELL
    body = Body(v)
    wall = np.zeros(len(a), bool)
    for t in (0.2, 0.35, 0.5, 0.65, 0.8):
        p = grid[a] * (1 - t) + grid[b] * t
        wall |= body.inside(p[:, 0], y[a] * (1 - t) + y[b] * t, p[:, 1])
    links = [[] for _ in nodes]
    for i, j in zip(a[~wall], b[~wall]):
        links[i].append(int(j))

    # Keep what can be reached from where the person actually walked.
    todo = []
    for p, h in dense:
        todo += [j for j in index.get((int(np.floor(p[0] / CELL)), int(np.floor(p[2] / CELL))), []) if abs(y[j] - h) < 0.3]
    reach = set(todo)
    while todo:
        for j in links[todo.pop()]:
            if j not in reach:
                reach.add(j)
                todo.append(j)
    keep = np.array(sorted(reach))
    new = np.full(len(nodes), -1)
    new[keep] = np.arange(len(keep))
    cells = np.array(nodes)[keep]
    y = y[keep]
    joined = [np.array([new[j] for j in links[i] if new[j] >= 0], int) for i in keep]

    gap = clearance(cells, joined)
    stairs, on, level, floors = climb(v, cells, y, gap, joined)
    # A coarse picture of everything solid, for telling whether a view fits a place.
    solid = (v.weight > 0.6) & (np.abs(v.sdf) < 0.05)
    n = [s - s % ratio for s in solid.shape]
    coarse = solid[: n[0], : n[1], : n[2]].reshape(n[0] // ratio, ratio, n[1] // ratio, ratio, n[2] // ratio, ratio).any((1, 3, 5))
    return Home(cells, y, gap, level, on, joined, stairs, floors, coarse, v.origin.copy())


def patch(columns: dict[tuple[int, int], list[float]], v: Volume) -> None:
    """Fills small gaps the camera never looked at, such as the shadow of a chair leg."""
    for _ in range(3):
        extra: dict[tuple[int, int], list[float]] = {}
        edge = {(a + dx, b + dz) for a, b in columns for dx, dz in AROUND}
        for c in edge:
            near = [h for dx, dz in AROUND for h in columns.get((c[0] + dx, c[1] + dz), [])]
            for h in sorted(set(round(q, 1) for q in near)):
                same = [q for q in near if abs(q - h) < 0.12]
                if len(same) >= 5 and all(abs(np.mean(same) - q) > 0.45 for q in columns.get(c, []) + extra.get(c, [])):
                    if not blocked(v, (c[0] + 0.5) * CELL, float(np.mean(same)), (c[1] + 0.5) * CELL):
                        extra.setdefault(c, []).append(float(np.mean(same)))
        for c, hs in extra.items():
            columns.setdefault(c, []).extend(hs)


def clearance(cells: np.ndarray, links: list[np.ndarray]) -> np.ndarray:
    far = np.full(len(cells), np.inf)
    queue = [(0.05, i) for i, l in enumerate(links) if len(l) < 8]
    for d, i in queue:
        far[i] = d
    heapq.heapify(queue)
    while queue:
        d, i = heapq.heappop(queue)
        if d > far[i]:
            continue
        for j in links[i]:
            e = d + CELL * (1.414 if (cells[i] != cells[j]).all() else 1)
            if e < far[j] - 1e-6:
                far[j] = e
                heapq.heappush(queue, (e, j))
    return np.where(np.isfinite(far), far, 5.0)


def groups(members: np.ndarray, links: list[np.ndarray]) -> list[np.ndarray]:
    """Connected clumps of the marked nodes, largest first."""
    left = set(np.flatnonzero(members).tolist())
    out = []
    while left:
        todo = [left.pop()]
        clump = list(todo)
        while todo:
            for j in links[todo.pop()]:
                if j in left:
                    left.remove(j)
                    todo.append(int(j))
                    clump.append(int(j))
        out.append(np.array(clump))
    return sorted(out, key=len, reverse=True)


def climb(v: Volume, cells: np.ndarray, y: np.ndarray, gap: np.ndarray, links: list[np.ndarray]) -> tuple[list[Stairs], np.ndarray, np.ndarray, list[dict]]:
    """Finds stairs by the slope of the ground over the length of a stride, and numbers the floors they join."""
    at = np.stack([(cells[:, 0] + 0.5) * CELL, y * 0.6, (cells[:, 1] + 0.5) * CELL], 1)
    tree = cKDTree(at)
    slope = np.zeros(len(at))
    for i, near in enumerate(tree.query_ball_point(at, 0.48)):
        if len(near) < 8:
            continue
        p = at[near] - at[i]
        a = np.stack([p[:, 0], p[:, 2], np.ones(len(p))], 1)
        g = np.linalg.lstsq(a, y[near], rcond=None)[0]
        slope[i] = np.hypot(g[0], g[1])
    on = slope > 0.38
    stairs: list[Stairs] = []
    marked = np.zeros(len(cells), bool)
    fine = surfaces(v)
    fx, fz = v.origin[0] + (fine[0] + 0.5) * VOXEL, v.origin[2] + (fine[1] + 0.5) * VOXEL
    for clump in groups(on, links):
        if len(clump) < 12 or np.ptp(y[clump]) < 0.3:
            continue
        inside = np.zeros(len(cells), bool)
        inside[clump] = True
        rim = np.array(sorted({int(j) for i in clump for j in links[i] if not inside[j]}), int)
        low, high = np.percentile(y[clump], 5), np.percentile(y[clump], 95)
        ends = []
        for h, sign in ((low, -1), (high, 1)):
            r = rim[(y[rim] - h) * sign > -0.12] if len(rim) else rim
            if len(r) == 0:
                r = clump[np.argsort(sign * -y[clump])[:4]]
            flat = np.array(sorted({int(j) for i in r for j in tree.query_ball_point(at[i], 0.35) if slope[j] < 0.2}), int)
            ends.append((r, float(np.median(y[flat if len(flat) else r]))))
        (rb, yb), (rt, yt) = ends
        if yt - yb < 0.3:
            continue
        # The number of steps is whatever divides the climb so that every tread lands on a whole step.
        a = np.array([cells[clump, 0].min(), cells[clump, 1].min()]) * CELL
        b = np.array([cells[clump, 0].max() + 1, cells[clump, 1].max() + 1]) * CELL
        t = fine[2][(fx > a[0]) & (fx < b[0]) & (fz > a[1]) & (fz < b[1]) & (fine[2] > yb + 0.08) & (fine[2] < yt - 0.08)]
        rise = yt - yb
        options = range(max(2, int(np.ceil(rise / 0.225))), max(2, int(rise / 0.14)) + 1)
        fits = [abs(np.exp(2j * np.pi * (t - yb) * k / rise).mean()) - 0.12 * abs(rise / k - 0.18) / 0.04 for k in options] if len(t) > 30 else [-abs(rise / k - 0.18) for k in options]
        steps = list(options)[int(np.argmax(fits))]
        middle = lambda r, h: np.array([(cells[r, 0].mean() + 0.5) * CELL, h, (cells[r, 1].mean() + 0.5) * CELL])
        bottom, top = middle(rb, yb), middle(rt, yt)
        run = (top - bottom)[[0, 2]]
        side = np.array([-run[1], run[0]]) / (np.linalg.norm(run) + 1e-9)
        across = (cells[clump] + 0.5) * CELL @ side
        stairs.append(Stairs(bottom, top, steps, float(np.percentile(across, 98) - np.percentile(across, 2) + CELL), clump))
        marked[clump] = True
    # Floors are the flat parts between stairs.
    flat = [g for g in groups(~marked, links)]
    heights: list[list] = []
    for g in flat:
        if len(g) < 40:
            continue
        h = float(np.median(y[g]))
        for e in heights:
            if abs(e[0] - h) < 0.6:
                e[1] += len(g)
                break
        else:
            heights.append([h, len(g)])
    heights.sort()
    ys = np.array([h for h, n in heights if n * CELL * CELL > 1.2] or [float(np.median(y))])
    level = np.abs(y[:, None] - ys[None]).argmin(1)
    return stairs, marked, level, [{"level": i, "y": round(float(h), 3)} for i, h in enumerate(ys)]


def rooms(home: Home, narrow: float = 0.52, least: float = 1.6) -> None:
    """Cuts the floor at doorways. Long thin leftovers are hallways."""
    n = len(home.nodes)
    label = np.full(n, -1)
    found: list[dict] = []
    for g in groups((home.room_to_wall >= narrow) & ~home.on_stairs, home.links):
        if len(g) * CELL * CELL < 0.25:
            continue
        label[g] = len(found)
        found.append({"core": g})
    # Grow each room back out to its walls, all at the same speed.
    queue = [(0.0, i, label[i]) for i in np.flatnonzero(label >= 0)]
    heapq.heapify(queue)
    dist = np.where(label >= 0, 0.0, np.inf)
    while queue:
        d, i, l = heapq.heappop(queue)
        if d > dist[i] or d > 0.55:
            continue
        label[i] = l
        for j in home.links[i]:
            e = d + CELL
            if not home.on_stairs[j] and e < dist[j]:
                dist[j] = e
                heapq.heappush(queue, (e, int(j), l))
    for g in groups((label < 0) & ~home.on_stairs, home.links):
        if len(g) * CELL * CELL >= 0.6:
            label[g] = len(found)
            found.append({"core": g, "thin": True})
            continue
        near = [label[j] for i in g for j in home.links[i] if label[j] >= 0]
        if near:
            label[g] = np.bincount(near).argmax()
    # A nook that only opens onto one room is part of it.
    for l in np.argsort([(label == k).sum() for k in range(len(found))]):
        g = np.flatnonzero(label == l)
        if len(g) == 0 or len(g) * CELL * CELL > 2.6:
            continue
        near = np.array([label[j] for i in g for j in home.links[i] if label[j] >= 0 and label[j] != l], int)
        stairs = any(home.on_stairs[j] for i in g for j in home.links[i])
        if len(near) and len(set(near.tolist())) == 1 and not stairs:
            label[g] = near[0]
    out = []
    final = np.full(n, -1)
    for l in range(len(found)):
        g = np.flatnonzero(label == l)
        if len(g) == 0:
            continue
        p = home.at[g]
        area = len(g) * CELL * CELL
        span = np.sqrt(np.linalg.eigvalsh(np.cov(p[:, [0, 2]].T))[::-1] * 12) if len(g) > 5 else np.array([0.1, 0.1])
        # Stand at the roomiest spot near the middle, not at an average that could be inside a table.
        mid = g[np.argmax(home.room_to_wall[g] - 0.25 * np.linalg.norm(p[:, [0, 2]] - p[:, [0, 2]].mean(0), axis=1))]
        hall = span[1] < 1.6 and span[0] > 1.9 * span[1]
        if area < least and not hall and not found[l].get("thin"):
            continue
        final[g] = len(out)
        out.append({"at": home.at[mid], "level": int(np.bincount(home.level[g]).argmax()), "area": area, "hall": bool(hall), "nodes": g})
    home.rooms, home.room = out, final


def write_walk(path: Path, home: Home) -> None:
    """"WALK" | u32 version | u32 count | f32 cell | then per node: i16 x, i16 z, i16 height in 4 mm,
    u8 clearance in 2 cm, u8 floor (+ 128 on stairs), u8 room (255 for none), u8 one bit per neighbour that can be stepped to, in the order of AROUND"""
    rec = np.zeros(len(home.nodes), np.dtype([("x", "<i2"), ("z", "<i2"), ("y", "<i2"), ("gap", "u1"), ("level", "u1"), ("room", "u1"), ("links", "u1")]))
    rec["x"], rec["z"] = home.nodes[:, 0], home.nodes[:, 1]
    rec["y"] = np.round(home.y * 250)
    rec["gap"] = np.clip(home.room_to_wall * 50, 0, 255)
    rec["level"] = np.minimum(home.level, 127) + 128 * home.on_stairs
    rec["room"] = np.where((home.room >= 0) & (home.room < 255), home.room, 255)
    way = {d: 1 << i for i, d in enumerate(AROUND)}
    for i, to in enumerate(home.links):
        for d in home.nodes[to] - home.nodes[i]:
            rec["links"][i] |= way[(int(d[0]), int(d[1]))]
    path.write_bytes(b"WALK" + struct.pack("<IIf", 1, len(rec), CELL) + rec.tobytes())


def write_solid(path: Path, home: Home) -> None:
    """"SOLD" | u32 version | u32 nx, ny, nz | f32 cell | f32 origin[3] | one bit per cell, x slowest, z fastest"""
    s = home.solid
    path.write_bytes(b"SOLD" + struct.pack("<IIII4f", 1, *s.shape, CELL, *home.solid_origin) + np.packbits(s.reshape(-1), bitorder="little").tobytes())
