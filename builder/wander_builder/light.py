"""Evening out brightness. A phone brightens dark rooms and dims bright windows as it moves, and a
splat built from that comes out blotchy. The same spot should be the same colour in every picture."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

from .features import Seen
from .polish import Match
from .scan import Scan


def gains(scan: Scan, seen: list[Seen], matches: list[Match], limit: float = 0.7) -> np.ndarray:
    """How much to brighten each picture's red, green and blue."""
    size = 360

    def colours(i: int) -> np.ndarray:
        f = scan.frames[i]
        small = scan.rgb(f, size).astype(np.float32)
        x = np.clip((seen[i].uv[:, 0] * size / f.w).astype(int), 0, size - 1)
        y = np.clip((seen[i].uv[:, 1] * size / f.w).astype(int), 0, small.shape[0] - 1)
        return small[y, x]

    with ThreadPoolExecutor(8) as pool:
        c = list(pool.map(colours, range(len(scan.frames))))
    n = len(scan.frames)
    A, b = np.eye(n) * 4.0, np.zeros((n, 3))
    for m in matches:
        p, q = c[m.i][m.a], c[m.j][m.b]
        ok = ((p > 12) & (p < 243) & (q > 12) & (q < 243)).all(1)
        if ok.sum() < 8:
            continue
        r = np.median(np.log(q[ok] / p[ok]), 0)
        w = min(ok.sum(), 60)
        A[m.i, m.i] += w
        A[m.j, m.j] += w
        A[m.i, m.j] -= w
        A[m.j, m.i] -= w
        b[m.i] += w * r
        b[m.j] -= w * r
    return np.exp(np.clip(np.linalg.solve(A, b), -limit, limit))


def even(scan: Scan, gain: np.ndarray, out: Path) -> None:
    """Writes corrected copies and points the scan at them. The phone's own pictures are left alone."""
    out.mkdir(parents=True, exist_ok=True)

    def one(i: int) -> None:
        f = scan.frames[i]
        if np.abs(np.log(gain[i])).max() < 0.012:
            return
        table = np.concatenate([np.clip(np.arange(256) * g + 0.5, 0, 255) for g in gain[i]]).astype(np.uint8)
        with Image.open(f.image) as im:
            im.convert("RGB").point(table.tolist()).save(out / f.image.name, quality=93)
        f.image = out / f.image.name

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(one, range(len(scan.frames))))
