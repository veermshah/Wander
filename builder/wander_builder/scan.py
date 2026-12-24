"""Reading a scan as the phone recorded it. The format is described in docs/scan-format.md."""

from __future__ import annotations

import io
import json
import tarfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image

# A phone sends JPEGs of a couple of megapixels. Anything far larger is not a scan.
Image.MAX_IMAGE_PIXELS = 30_000_000
MAX_FRAMES = 6000
MAX_PART = 200_000_000

# ARKit looks along -z with y up; COLMAP, Brush and every formula here look along +z with y down.
FLIP = np.diag([1.0, -1.0, -1.0, 1.0])


@dataclass
class Frame:
    index: int
    t: float
    image: Path
    depth: Path
    w: int
    h: int
    fx: float
    fy: float
    cx: float
    cy: float
    pose: np.ndarray
    """Camera to world, 4x4, looking along +z with y down."""
    alt: float | None = None

    @property
    def k(self) -> np.ndarray:
        return np.array([[self.fx, 0, self.cx], [0, self.fy, self.cy], [0, 0, 1.0]])


@dataclass
class Scan:
    root: Path
    name: str
    frames: list[Frame]
    depth_w: int
    depth_h: int
    spots: list[dict] = field(default_factory=list)
    meta: dict = field(default_factory=dict)

    def rgb(self, f: Frame, width: int | None = None) -> np.ndarray:
        with Image.open(f.image) as im:
            im = im.convert("RGB")
            if width and width != im.width:
                im = im.resize((width, round(im.height * width / im.width)), Image.Resampling.BILINEAR)
            return np.asarray(im)

    def depth(self, f: Frame) -> np.ndarray:
        """Metres along the view axis, 0 where the sensor was not sure."""
        raw = zlib.decompressobj(-15).decompress(f.depth.read_bytes(), self.depth_w * self.depth_h * 2)
        d = np.frombuffer(raw, "<u2")
        if d.size != self.depth_w * self.depth_h:
            raise ValueError(f"{f.depth.name} is not {self.depth_w} x {self.depth_h}")
        return (np.cumsum(d, dtype=np.uint16).astype(np.float32) / 1000).reshape(self.depth_h, self.depth_w)

    def rays(self, f: Frame) -> np.ndarray:
        """Direction of every depth pixel in the camera, scaled so z = 1."""
        sx, sy = self.depth_w / f.w, self.depth_h / f.h
        u = (np.arange(self.depth_w) + 0.5 - f.cx * sx) / (f.fx * sx)
        v = (np.arange(self.depth_h) + 0.5 - f.cy * sy) / (f.fy * sy)
        g = np.ones((self.depth_h, self.depth_w, 3), np.float32)
        g[..., 0] = u[None, :]
        g[..., 1] = v[:, None]
        return g


def unpack(parts: list[Path], into: Path) -> None:
    """Opens the tar files a phone uploaded, taking only the plain files a scan is made of."""
    into.mkdir(parents=True, exist_ok=True)
    for part in parts:
        if part.stat().st_size > MAX_PART:
            raise ValueError(f"{part.name} is too large")
        with tarfile.open(part, "r:") as tar:
            for m in tar:
                folder, _, name = m.name.rpartition("/")
                ok = m.isreg() and m.size < 20_000_000 and folder in ("frames", "depth") and name.replace(".", "").isalnum()
                if not ok:
                    raise ValueError(f"unexpected entry in {part.name}")
                (into / folder).mkdir(exist_ok=True)
                src = tar.extractfile(m)
                assert src is not None
                (into / folder / name).write_bytes(src.read())


def load(root: Path) -> Scan:
    meta = json.loads((root / "scan.json").read_text())
    if meta.get("version") != 1:
        raise ValueError("this scan was made by a newer app; update the builder")
    frames = []
    for i, f in enumerate(meta["frames"][:MAX_FRAMES]):
        image, depth = (root / "frames" / Path(f["image"]).name), (root / "depth" / Path(f["depth"]).name)
        if not image.exists() or not depth.exists():
            continue
        pose = np.array(f["pose"], float).reshape(4, 4).T @ FLIP
        if not np.isfinite(pose).all():
            continue
        # Close to a rotation is not close enough after a few multiplications.
        u, _, vt = np.linalg.svd(pose[:3, :3])
        pose[:3, :3] = u @ vt
        frames.append(Frame(i, f["t"], image, depth, f["w"], f["h"], f["fx"], f["fy"], f["cx"], f["cy"], pose, f.get("alt")))
    if len(frames) < 20:
        raise ValueError("there are not enough pictures in this scan to build a house from")
    return Scan(root, str(meta.get("name", "Home"))[:80], frames, meta["depth"]["w"], meta["depth"]["h"], meta.get("spots", []), meta)


def open_image(data: bytes) -> np.ndarray:
    with Image.open(io.BytesIO(data)) as im:
        return np.asarray(im.convert("RGB"))
