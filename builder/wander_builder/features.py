"""What the camera can recognise: small distinctive spots, each with a fingerprint of 64 numbers.

The network is XFeat (Potje et al., CVPR 2024, https://github.com/verlab/accelerated_features),
used under the Apache License 2.0. The layers are laid out as in the original so its published
weights load unchanged. The same network runs on the phone, so a spot seen while scanning and
the same spot seen on a later walk get the same fingerprint.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from .scan import Frame, Scan

WEIGHTS = Path(__file__).parent.parent / ".models" / "xfeat" / "xfeat.pt"
# Upright pictures of this size go in, on the Mac and on the phone alike.
W, H = 480, 640
FLOOR = 0.03


def device() -> torch.device:
    return torch.device("mps" if torch.backends.mps.is_available() else "cpu")


class Layer(nn.Module):
    def __init__(self, a: int, b: int, kernel: int = 3, stride: int = 1, padding: int = 1):
        super().__init__()
        self.layer = nn.Sequential(nn.Conv2d(a, b, kernel, padding=padding, stride=stride, bias=False), nn.BatchNorm2d(b, affine=False), nn.ReLU())

    def forward(self, x):
        return self.layer(x)


class XFeat(nn.Module):
    """Picture in (1 x H x W, any brightness), fingerprints and spots out at an eighth of the size."""

    def __init__(self):
        super().__init__()
        self.skip1 = nn.Sequential(nn.AvgPool2d(4, stride=4), nn.Conv2d(1, 24, 1))
        self.block1 = nn.Sequential(Layer(1, 4), Layer(4, 8, stride=2), Layer(8, 8), Layer(8, 24, stride=2))
        self.block2 = nn.Sequential(Layer(24, 24), Layer(24, 24))
        self.block3 = nn.Sequential(Layer(24, 64, stride=2), Layer(64, 64), Layer(64, 64, 1, padding=0))
        self.block4 = nn.Sequential(Layer(64, 64, stride=2), Layer(64, 64), Layer(64, 64))
        self.block5 = nn.Sequential(Layer(64, 128, stride=2), Layer(128, 128), Layer(128, 128), Layer(128, 64, 1, padding=0))
        self.block_fusion = nn.Sequential(Layer(64, 64), Layer(64, 64), nn.Conv2d(64, 64, 1))
        self.heatmap_head = nn.Sequential(Layer(64, 64, 1, padding=0), Layer(64, 64, 1, padding=0), nn.Conv2d(64, 1, 1), nn.Sigmoid())
        self.keypoint_head = nn.Sequential(Layer(64, 64, 1, padding=0), Layer(64, 64, 1, padding=0), Layer(64, 64, 1, padding=0), nn.Conv2d(64, 65, 1))

    def forward(self, x: torch.Tensor):
        x = x - x.mean((2, 3), keepdim=True)
        x = x / torch.sqrt((x * x).mean((2, 3), keepdim=True) + 1e-5)
        b, _, h, w = x.shape
        cells = x.reshape(b, 1, h // 8, 8, w // 8, 8).permute(0, 3, 5, 1, 2, 4).reshape(b, 64, h // 8, w // 8)
        x2 = self.block2(self.block1(x) + self.skip1(x))
        x3 = self.block3(x2)
        x4 = self.block4(x3)
        x5 = self.block5(x4)
        size = (h // 8, w // 8)
        x4 = F.interpolate(x4, size, mode="bilinear", align_corners=False)
        x5 = F.interpolate(x5, size, mode="bilinear", align_corners=False)
        feats = self.block_fusion(x3 + x4 + x5)
        sure = self.heatmap_head(feats)
        spots = torch.softmax(self.keypoint_head(cells), 1)[:, :64]
        heat = F.pixel_shuffle(spots, 8)
        # Keep only the peak of each bump, so finding spots afterwards is a plain scan.
        heat = heat * (heat >= F.max_pool2d(heat, 5, 1, 2)).to(heat.dtype)
        return F.normalize(feats, dim=1), heat, sure


def network(weights: Path = WEIGHTS) -> XFeat:
    net = XFeat()
    state = torch.load(weights, map_location="cpu", weights_only=True)
    net.load_state_dict({k: v for k, v in state.items() if not k.startswith("fine_matcher")})
    return net.eval()


def quarter_turns(pose: np.ndarray) -> int:
    """How many quarter turns clockwise stand this picture upright."""
    down = pose[:3, :3].T @ np.array([0, -1.0, 0])
    if abs(down[0]) > abs(down[1]):
        return 1 if down[0] > 0 else 3
    return 0 if down[1] > 0 else 2


def upright_to_sensor(u: np.ndarray, v: np.ndarray, turns: int) -> tuple[np.ndarray, np.ndarray]:
    """Where a point of the upright picture is on the sensor, both as 0-1 across."""
    return [(u, v), (v, 1 - u), (1 - u, 1 - v), (1 - v, u)][turns]


@dataclass
class Seen:
    """Spots found in one picture."""

    uv: np.ndarray
    """Pixels in the scan's own picture."""
    xyz: np.ndarray
    """Metres from the camera, +z ahead and y down."""
    desc: np.ndarray
    score: np.ndarray


class Eyes:
    def __init__(self, weights: Path = WEIGHTS):
        self.dev = device()
        self.net = network(weights).to(self.dev)

    @torch.inference_mode()
    def find(self, grays: list[np.ndarray], most: int) -> list[tuple[np.ndarray, np.ndarray, np.ndarray]]:
        """Spots in upright pictures of one size: x, y in pixels, fingerprint, how good each is."""
        x = torch.from_numpy(np.stack(grays)).to(self.dev).float()[:, None]
        feats, heat, sure = self.net(x)
        h, w = x.shape[-2:]
        out = []
        for b in range(len(grays)):
            v, u = torch.nonzero(heat[b, 0] > FLOOR, as_tuple=True)
            peak = heat[b, 0, v, u]
            # The network's cells are 8 pixels; its own code maps corner to corner, and so does the phone.
            at = torch.stack([u / (w - 1), v / (h - 1)], 1).float()[None, :, None] * 2 - 1
            r = F.grid_sample(sure[b : b + 1], at, align_corners=False)[0, 0, :, 0]
            score = peak * r
            keep = torch.argsort(score, descending=True)[:most]
            d = F.normalize(F.grid_sample(feats[b : b + 1], at[:, keep], align_corners=False)[0, :, :, 0].T, dim=1)
            out.append((torch.stack([u, v], 1)[keep].cpu().numpy().astype(np.float32), d.cpu().numpy(), score[keep].cpu().numpy()))
        return out

    def look(self, scan: Scan, frames: list[Frame], most: int = 1000) -> list[Seen]:
        out: list[Seen | None] = [None] * len(frames)
        groups: dict[bool, list[tuple[int, int, np.ndarray]]] = {}
        from concurrent.futures import ThreadPoolExecutor

        def prepare(i: int):
            f = frames[i]
            turns = quarter_turns(f.pose)
            wide = turns % 2 == 0
            from PIL import Image

            with Image.open(f.image) as im:
                small = im.convert("L").resize((H, W), Image.Resampling.BOX)
            return wide, (i, turns, np.ascontiguousarray(np.rot90(np.asarray(small), -turns)))

        with ThreadPoolExecutor(8) as pool:
            for wide, item in pool.map(prepare, range(len(frames))):
                groups.setdefault(wide, []).append(item)
        for items in groups.values():
            for k in range(0, len(items), 16):
                part = items[k : k + 16]
                for (i, turns, g), (uv, desc, score) in zip(part, self.find([g for _, _, g in part], most)):
                    f = frames[i]
                    a, b = upright_to_sensor((uv[:, 0] + 0.5) / g.shape[1], (uv[:, 1] + 0.5) / g.shape[0], turns)
                    z = sample_depth(scan.depth(f), a, b)
                    px = np.stack([a * f.w, b * f.h], 1)
                    xyz = np.stack([(px[:, 0] - f.cx) / f.fx * z, (px[:, 1] - f.cy) / f.fy * z, z], 1)
                    ok = z > 0
                    out[i] = Seen(px[ok].astype(np.float32), xyz[ok].astype(np.float32), desc[ok], score[ok])
        return out  # type: ignore[return-value]


def sample_depth(d: np.ndarray, a: np.ndarray, b: np.ndarray, near: float = 0.25, far: float = 5.0) -> np.ndarray:
    """Depth under each point, or 0 on an edge, where it could be either surface."""
    h, w = d.shape
    x = np.clip((a * w).astype(int), 1, w - 2)
    y = np.clip((b * h).astype(int), 1, h - 2)
    patch = np.stack([d[y + j, x + i] for j in (-1, 0, 1) for i in (-1, 0, 1)])
    lo, hi, mid = patch.min(0), patch.max(0), np.median(patch, 0)
    return np.where((lo > near) & (hi < far) & (hi - lo < 0.04 + 0.06 * mid), mid, 0)
