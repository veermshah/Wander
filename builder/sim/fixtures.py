"""Writes the small files the phone's tests compare themselves with, from a simulated walk through a built home.

    uv run --project builder python builder/sim/fixtures.py <walk scan> <built home> ios/WanderKit/Tests/WanderKitTests/Fixtures
"""

import json
import shutil
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent.parent))
from wander_builder import landmarks, scan  # noqa: E402
from wander_builder.features import Eyes  # noqa: E402

walk, home, out = scan.load(Path(sys.argv[1])), Path(sys.argv[2]), Path(sys.argv[3])
out.mkdir(parents=True, exist_ok=True)
for name in ("walk.bin", "home.json"):
    shutil.copy(home / name, out / name)
at, look, n = landmarks.read(home / "place.wmap")
frames = [walk.frames[i] for i in (40, 210, 330, 440)]
seen = Eyes().look(walk, frames)
answers = []
near = np.zeros(len(at), bool)
for f, s in zip(frames, seen):
    near |= np.linalg.norm(at - f.pose[:3, 3], axis=1) < 3.5
keep = np.flatnonzero(near)[:: max(1, near.sum() // 6000)]
landmarks.write(out / "place.wmap", at[keep], look[keep], n[keep])
at, look, _ = landmarks.read(out / "place.wmap")
for i, (f, s) in enumerate(zip(frames, seen)):
    s.xyz, s.desc = s.xyz[:400], s.desc[:400]
    desc = np.round(s.desc * 127).astype(np.int8)
    s.desc = desc.astype(np.float32) / 127
    got = landmarks.locate(at, look, s, f.pose[:3, :3], most=400)
    print(f.index, len(s.xyz), got and (got[2], round(float(got[3]), 2), np.round(got[1] - f.pose[:3, 3], 3)))
    (out / f"seen{i}.bin").write_bytes(s.xyz.astype("<f4").tobytes() + desc.tobytes())
    answers.append({"count": len(s.xyz), "pose": (f.pose @ scan.FLIP).T.reshape(-1).tolist(), "agree": got[2]})
f = frames[0]
shutil.copy(f.depth, out / "depth.bin")
d = np.round(walk.depth(f) * 1000).astype(int)
(out / "answers.json").write_text(json.dumps({"seen": answers, "depth": {"sum": int(d.sum()), "at": [[r, c, int(d[r, c])] for r, c in ((5, 5), (96, 128), (150, 30), (190, 250))]}}))
