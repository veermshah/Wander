"""Turning posed pictures into a Gaussian splat with Brush, and packing it for the browser."""

from __future__ import annotations

import gzip
import os
import re
import struct
import subprocess
from collections.abc import Callable
from pathlib import Path

import numpy as np

from .scan import Scan

BRUSH = Path(__file__).parent.parent / ".tools" / "brush" / "brush_app"


def quaternion(r: np.ndarray) -> np.ndarray:
    """w, x, y, z of a rotation matrix."""
    from scipy.spatial.transform import Rotation

    x, y, z, w = Rotation.from_matrix(r).as_quat()
    return np.array([w, x, y, z])


def cloud(scan: Scan, voxel: float = 0.025, stride: int = 2) -> tuple[np.ndarray, np.ndarray]:
    """Every surface the depth sensor saw, one coloured point per small cube."""
    points, colors = [], []
    for f in scan.frames:
        d = scan.depth(f)[::stride, ::stride]
        keep = (d > 0.25) & (d < 4.5)
        rays = scan.rays(f)[::stride, ::stride]
        p = (rays * d[..., None])[keep] @ f.pose[:3, :3].T + f.pose[:3, 3]
        rgb = scan.rgb(f, scan.depth_w)[::stride, ::stride][keep]
        key = np.unique(np.floor(p / voxel).astype(np.int64), axis=0, return_index=True)[1]
        points.append(p[key].astype(np.float32))
        colors.append(rgb[key])
    p, c = np.concatenate(points), np.concatenate(colors).astype(np.float64)
    cell = np.floor(p / voxel).astype(np.int64)
    cell -= cell.min(0)
    span = cell.max(0) + 1
    flat = cell[:, 0] * span[1] * span[2] + cell[:, 1] * span[2] + cell[:, 2]
    _, where, n = np.unique(flat, return_inverse=True, return_counts=True)
    mean = lambda a: np.stack([np.bincount(where, a[:, i]) for i in range(3)], 1) / n[:, None]
    solid = n >= 2
    return mean(p)[solid].astype(np.float32), mean(c)[solid].astype(np.uint8)


def write_colmap(scan: Scan, out: Path, points: np.ndarray, colors: np.ndarray) -> None:
    """The dataset layout Brush reads: one camera per lens setting, one pose per picture."""
    sparse = out / "sparse" / "0"
    sparse.mkdir(parents=True, exist_ok=True)
    images = out / "images"
    images.mkdir(exist_ok=True)
    for f in scan.frames:
        to = images / f.image.name
        if to.exists():
            continue
        # Brush 0.3 gives up on files under 16 KB, which is what a picture of a blank wall can come to.
        # It does not follow symbolic links either; a hard link takes no space.
        if (size := f.image.stat().st_size) < 40_000:
            to.write_bytes(f.image.read_bytes() + bytes(40_000 - size))
        else:
            os.link(f.image, to)
    cameras: dict[tuple, int] = {}
    with open(sparse / "images.bin", "wb") as fh:
        fh.write(struct.pack("<Q", len(scan.frames)))
        for i, f in enumerate(scan.frames):
            # ARKit refocuses, so the lens drifts by a pixel or two; a pixel's rounding keeps the list short.
            lens = (f.w, f.h, round(f.fx), round(f.fy), round(f.cx * 2) / 2, round(f.cy * 2) / 2)
            cam = cameras.setdefault(lens, len(cameras) + 1)
            r = f.pose[:3, :3].T
            t = -r @ f.pose[:3, 3]
            fh.write(struct.pack("<I4d3dI", i + 1, *quaternion(r), *t, cam))
            fh.write(f.image.name.encode() + b"\0" + struct.pack("<Q", 0))
    with open(sparse / "cameras.bin", "wb") as fh:
        fh.write(struct.pack("<Q", len(cameras)))
        for (w, h, fx, fy, cx, cy), cam in cameras.items():
            fh.write(struct.pack("<IiQQ4d", cam, 1, w, h, fx, fy, cx, cy))
    with open(sparse / "points3D.bin", "wb") as fh:
        fh.write(struct.pack("<Q", len(points)))
        rec = np.zeros(len(points), np.dtype([("id", "<u8"), ("xyz", "<f8", 3), ("rgb", "u1", 3), ("err", "<f8"), ("n", "<u8")]))
        rec["id"], rec["xyz"], rec["rgb"], rec["err"] = np.arange(1, len(points) + 1), points, colors, 0.5
        fh.write(rec.tobytes())


def train(data: Path, out: Path, steps: int, max_splats: int, evaluate: int = 0, resolution: int = 1440, sh: int = 1, said: Callable[[str], None] = print) -> Path:
    out.mkdir(parents=True, exist_ok=True)
    cmd = [str(BRUSH), str(data), "--total-steps", str(steps), "--max-splats", str(max_splats), "--sh-degree", str(sh)]
    cmd += ["--max-resolution", str(resolution), "--export-every", str(steps), "--export-path", str(out.resolve()), "--export-name", "splat.ply"]
    cmd += ["--growth-stop-iter", str(int(steps * 0.6))]
    if evaluate:
        cmd += ["--eval-split-every", str(evaluate), "--eval-every", str(steps), "--eval-save-to-disk"]
    env = {k: v for k, v in os.environ.items() if k in ("HOME", "PATH", "TMPDIR", "LANG")} | {"RUST_LOG": "info", "NO_COLOR": "1"}
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True, errors="replace", bufsize=1) as p:
        assert p.stdout
        for line in p.stdout:
            line = re.sub(r"\x1b\[[0-9;?]*[a-zA-Z]", "", line).strip()
            if line:
                said(line)
    ply = out / "splat.ply"
    if p.returncode or not ply.exists():
        raise RuntimeError(f"Brush stopped early (exit code {p.returncode})")
    return ply


def read_ply(path: Path) -> dict[str, np.ndarray]:
    with open(path, "rb") as fh:
        names, count = [], 0
        while (line := fh.readline().decode("ascii", "replace").strip()) != "end_header":
            if line.startswith("element vertex"):
                count = int(line.split()[-1])
            elif line.startswith("property float"):
                names.append(line.split()[-1])
            elif line.startswith("property"):
                raise ValueError(f"unexpected {line}")
        data = np.frombuffer(fh.read(count * 4 * len(names)), "<f4").reshape(count, len(names))
    return {n: data[:, i] for i, n in enumerate(names)}


def tidy(s: dict[str, np.ndarray], points: np.ndarray, beyond: float = 12.0) -> dict[str, np.ndarray]:
    """Drops splats nobody would see, and ones flung far outside the house."""
    xyz = np.stack([s["x"], s["y"], s["z"]], 1)
    big = np.exp(np.stack([s["scale_0"], s["scale_1"], s["scale_2"]], 1)).max(1)
    lo, hi = points.min(0) - beyond, points.max(0) + beyond
    keep = (s["opacity"] > -3.6) & (big < 4) & np.isfinite(xyz).all(1) & (xyz > lo).all(1) & (xyz < hi).all(1)
    return {k: v[keep] for k, v in s.items()}


def write_spz(path: Path, s: dict[str, np.ndarray], sh_degree: int = 1) -> int:
    """Niantic's open SPZ layout, version 2: about a tenth of the size of the .ply."""
    n = len(s["x"])
    bits = 11  # half a millimetre, up to 4 km from the origin
    xyz = np.stack([s["x"], s["y"], s["z"]], 1).astype(np.float64)
    fixed = np.round(xyz * (1 << bits)).astype(np.int32)
    pos = np.stack([(fixed >> 0) & 255, (fixed >> 8) & 255, (fixed >> 16) & 255], 2).astype(np.uint8)
    alpha = np.round(255 / (1 + np.exp(-s["opacity"].astype(np.float64)))).astype(np.uint8)
    dc = np.stack([s["f_dc_0"], s["f_dc_1"], s["f_dc_2"]], 1)
    color = np.clip(np.round(dc * (0.15 * 255) + 0.5 * 255), 0, 255).astype(np.uint8)
    scale = np.stack([s["scale_0"], s["scale_1"], s["scale_2"]], 1)
    scale = np.clip(np.round((scale + 10) * 16), 0, 255).astype(np.uint8)
    q = np.stack([s["rot_1"], s["rot_2"], s["rot_3"], s["rot_0"]], 1).astype(np.float64)
    q /= np.linalg.norm(q, axis=1, keepdims=True) + 1e-12
    q *= np.where(q[:, 3:] < 0, -1, 1)
    rot = np.clip(np.round(q[:, :3] * 127.5 + 127.5), 0, 255).astype(np.uint8)
    k = {0: 0, 1: 3, 2: 8, 3: 15}[sh_degree]
    have = sum(1 for name in s if name.startswith("f_rest_")) // 3
    parts = [pos.tobytes(), alpha.tobytes(), color.tobytes(), scale.tobytes(), rot.tobytes()]
    if k:
        rest = np.zeros((n, k, 3), np.float64)
        for i in range(min(k, have)):
            for ch in range(3):
                rest[:, i, ch] = s[f"f_rest_{ch * have + i}"]
        raw = np.round(rest * 128) + 128
        # Five bits for the first band and four for the rest, as Niantic's own encoder does.
        step = np.where(np.arange(k) < 3, 8, 16)[None, :, None]
        parts.append(np.clip(np.floor((raw + step / 2) / step) * step, 0, 255).astype(np.uint8).tobytes())
    head = struct.pack("<IIIBBBB", 0x5053474E, 2, n, sh_degree, bits, 0, 0)
    path.write_bytes(gzip.compress(head + b"".join(parts), 6))
    return n
