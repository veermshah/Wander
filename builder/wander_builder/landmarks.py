"""The visual positioning map: a few tens of thousands of spots around the house, where each
one is and what it looks like. The phone compares what it sees now with these to know exactly
where it is, to a few centimetres, without being told where it started.

File layout (little endian), read by ios/WanderKit/Sources/WanderKit/Positioning.swift:
  "WMAP" | u32 version=1 | u32 count | u32 dims=64 | f32 origin[3] | f32 step
  i16 x,y,z [count]      position = origin + step * value
  u8  seen [count]       how many pictures saw it, up to 255
  i8  fingerprint[64] [count]
"""

from __future__ import annotations

import struct
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from .features import Seen
from .polish import Match
from .rigid import ransac
from .scan import Scan

STEP = 0.002


def gather(scan: Scan, seen: list[Seen], matches: list[Match], most: int = 60000) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Joins sightings of the same spot into one landmark: position, fingerprint, how often seen."""
    start = np.concatenate([[0], np.cumsum([len(s.desc) for s in seen])])
    total = int(start[-1])
    i = np.concatenate([start[m.i] + m.a for m in matches]) if matches else np.zeros(0, int)
    j = np.concatenate([start[m.j] + m.b for m in matches]) if matches else np.zeros(0, int)
    _, track = connected_components(coo_matrix((np.ones(len(i), np.int8), (i, j)), (total, total)), directed=False)
    where = np.concatenate([s.xyz @ f.pose[:3, :3].T + f.pose[:3, 3] for s, f in zip(seen, scan.frames)])
    deep = np.concatenate([s.xyz[:, 2] for s in seen])
    desc = np.concatenate([s.desc for s in seen])
    n = np.bincount(track)
    good = n[track] >= 3
    ids, track = np.unique(track[good], return_inverse=True)
    where, deep, desc, n = where[good], deep[good], desc[good], n[ids]
    w = 1 / (0.01 + 0.012 * deep) ** 2
    mean = lambda v: np.stack([np.bincount(track, w * v[:, k]) for k in range(v.shape[1])], 1) / np.bincount(track, w)[:, None]
    at = mean(where)
    # A spot that moves around is two spots that look alike.
    spread = np.sqrt(np.bincount(track, w * ((where - at[track]) ** 2).sum(1)) / np.bincount(track, w))
    look = mean(desc)
    firm = np.linalg.norm(look, axis=1)
    keep = (spread < 0.08) & (firm > 0.75)
    at, look, n = at[keep], look[keep] / firm[keep, None], n[keep]
    if len(at) > most:
        # Spread the budget over the house instead of spending it all on one bookshelf.
        cell = np.unique(np.floor(at / 0.5).astype(int), axis=0, return_inverse=True)[1]
        order = np.lexsort((-n, cell))
        rank = np.empty(len(at), int)
        first = np.concatenate([[0], np.flatnonzero(np.diff(cell[order])) + 1])
        rank[order] = np.arange(len(at)) - np.repeat(first, np.diff(np.append(first, len(at))))
        best = np.argsort(rank, kind="stable")[:most]
        at, look, n = at[best], look[best], n[best]
    return at.astype(np.float32), look.astype(np.float32), n


def write(path: Path, at: np.ndarray, look: np.ndarray, n: np.ndarray) -> None:
    origin = (at.min(0) + at.max(0)) / 2
    head = b"WMAP" + struct.pack("<III3ff", 1, len(at), 64, *origin, STEP)
    xyz = np.clip(np.round((at - origin) / STEP), -32767, 32767).astype("<i2")
    path.write_bytes(head + xyz.tobytes() + np.minimum(n, 255).astype(np.uint8).tobytes() + np.round(look * 127).astype(np.int8).tobytes())


def read(path: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    raw = path.read_bytes()
    magic, version, count, dims, ox, oy, oz, step = struct.unpack("<4sIII4f", raw[:32])
    if magic != b"WMAP" or version != 1 or dims != 64:
        raise ValueError("not a positioning map")
    a = 32 + count * 6
    at = np.frombuffer(raw[32:a], "<i2").reshape(-1, 3) * np.float32(step) + np.array([ox, oy, oz], np.float32)
    return at, np.frombuffer(raw[a + count :], np.int8).reshape(-1, 64).astype(np.float32) / 127, np.frombuffer(raw[a : a + count], np.uint8)


def locate(at: np.ndarray, look: np.ndarray, seen: Seen, level: np.ndarray, most: int = 700, least: float = 0.72) -> tuple[float, np.ndarray, int, float] | None:
    """Where a phone is, from one picture. `level` is its rotation as the motion sensors know it: right about
    which way is down, wrong about which way is north. Returns yaw, position, how many spots agree and how
    clearly better that is than the next best place."""
    d, p = seen.desc[:most], seen.xyz[:most]
    if len(d) < 12:
        return None
    like = d @ look.T
    # Up to four candidates each, because kitchens have more than one identical cupboard door.
    top = np.argpartition(-like, 4, axis=1)[:, :4]
    val = np.take_along_axis(like, top, 1)
    a, k = np.nonzero(val > least)
    if len(a) < 10:
        return None
    m, v = top[a, k], val[a, k]
    keep = np.argsort(-v)[:1200]
    a, m = a[keep], m[keep]
    local = p[a] @ level.T
    slack = 0.04 + 0.02 * p[a][:, 2]
    got = ransac(local, at[m], slack, 3000)
    if got is None:
        return None
    yaw, shift, inside = got
    count = len(np.unique(a[inside]))
    # Two identical doors fit the same view equally well, so look for a second answer among the matches left over.
    rest = ~inside
    other = ransac(local[rest], at[m][rest], slack[rest], 2000, 1) if rest.sum() > 10 else None
    second = len(np.unique(a[rest][other[2]])) if other else 0
    return yaw, shift, count, count / max(1, second)
