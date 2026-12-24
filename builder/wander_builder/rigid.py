"""Lining up two sets of matched points when both already know which way is down.

Gravity settles two of the three rotations, so two matches are enough for a guess and
wrong matches are cheap to rule out. The phone app has the same routine in Swift.
"""

from __future__ import annotations

import numpy as np


def turn(yaw: float) -> np.ndarray:
    c, s = np.cos(yaw), np.sin(yaw)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def fit(a: np.ndarray, b: np.ndarray, w: np.ndarray | None = None) -> tuple[float, np.ndarray]:
    """The turn about the vertical and the shift that best take a to b."""
    w = np.ones(len(a)) if w is None else w
    ca, cb = (a * w[:, None]).sum(0) / w.sum(), (b * w[:, None]).sum(0) / w.sum()
    p, q = a - ca, b - cb
    yaw = np.arctan2((w * (q[:, 0] * p[:, 2] - q[:, 2] * p[:, 0])).sum(), (w * (q[:, 0] * p[:, 0] + q[:, 2] * p[:, 2])).sum())
    return float(yaw), cb - turn(yaw) @ ca


def ransac(a: np.ndarray, b: np.ndarray, slack: np.ndarray, tries: int = 400, seed: int = 0) -> tuple[float, np.ndarray, np.ndarray] | None:
    """Yaw, shift and which matches agree, or None. `slack` is how far apart each match may land."""
    n = len(a)
    if n < 4:
        return None
    rng = np.random.default_rng(seed)
    i, j = rng.integers(0, n, tries), rng.integers(0, n, tries)
    da, db = a[j] - a[i], b[j] - b[i]
    la, lb = np.linalg.norm(da, axis=1), np.linalg.norm(db, axis=1)
    flat = np.minimum(np.hypot(da[:, 0], da[:, 2]), np.hypot(db[:, 0], db[:, 2]))
    ok = (np.abs(la - lb) < slack[i] + slack[j]) & (np.abs(da[:, 1] - db[:, 1]) < slack[i] + slack[j]) & (flat > 0.25)
    if not ok.any():
        return None
    i, da, db = i[ok], da[ok], db[ok]
    yaw = np.arctan2(db[:, 0] * da[:, 2] - db[:, 2] * da[:, 0], db[:, 0] * da[:, 0] + db[:, 2] * da[:, 2])
    c, s = np.cos(yaw), np.sin(yaw)
    rx = c[:, None] * a[None, :, 0] + s[:, None] * a[None, :, 2]
    rz = -s[:, None] * a[None, :, 0] + c[:, None] * a[None, :, 2]
    k = np.arange(len(i))
    dx = rx - rx[k, i][:, None] - (b[None, :, 0] - b[i, 0][:, None])
    dz = rz - rz[k, i][:, None] - (b[None, :, 2] - b[i, 2][:, None])
    dy = a[None, :, 1] - a[i, 1][:, None] - (b[None, :, 1] - b[i, 1][:, None])
    near = dx * dx + dy * dy + dz * dz < (slack * slack)[None]
    best = int(near.sum(1).argmax())
    inside = near[best]
    for _ in range(3):
        if inside.sum() < 3:
            return None
        angle, shift = fit(a[inside], b[inside], 1 / slack[inside] ** 2)
        inside = np.linalg.norm(a @ turn(angle).T + shift - b, axis=1) < slack
    return angle, shift, inside
