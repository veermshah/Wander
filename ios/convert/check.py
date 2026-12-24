"""Compares the converted models with the originals on real pictures: `uv run python check.py picture.jpg ...`"""
import sys, time
from pathlib import Path
import coremltools as ct, numpy as np, torch
from PIL import Image
import convert as C

pics = [Image.open(p) for p in sys.argv[1:]]
def times(m, x, n=20):
    m.predict(x); t = time.time()
    for _ in range(n): m.predict(x)
    return round((time.time() - t) / n * 1000, 1)

from wander_builder.features import network
net = network().eval()
m = ct.models.MLModel(str(C.OUT / "Spots.mlpackage"), compute_units=ct.ComputeUnit.CPU_AND_NE)
for p in pics:
    g = p.convert("L").resize((C.W, C.H))
    with torch.no_grad(): f, h, s = net(torch.from_numpy(np.asarray(g, np.float32))[None, None])
    o = m.predict({"picture": g}); a, b = h[0, 0].numpy() > 0.03, o["peaks"][0, 0] > 0.03
    cos = (f[0].numpy() * o["prints"][0]).sum(0) / np.linalg.norm(o["prints"][0], axis=0)
    print("spots", int(a.sum()), int(b.sum()), "shared", round((a & b).sum() / max(1, a.sum()), 3), "fingerprint likeness", round(float(cos.min()), 4), round(float(cos.mean()), 5))
print("spots ms, neural engine", times(m, {"picture": g}))

import transformers.models.d_fine.modeling_d_fine as D
keep = D.DFineIntegral.forward
from transformers import DFineForObjectDetection
full = DFineForObjectDetection.from_pretrained(C.BUILDER / ".models" / "dfine-m-365", local_files_only=True).eval()
names = full.config.id2label
for unit in (ct.ComputeUnit.CPU_AND_GPU, ct.ComputeUnit.CPU_AND_NE):
    m = ct.models.MLModel(str(C.OUT / "Things.mlpackage"), compute_units=unit)
    for p in pics:
        x = p.convert("RGB").resize((640, 640), Image.Resampling.BILINEAR)
        with torch.no_grad(): r = full(pixel_values=torch.from_numpy(np.asarray(x, np.float32) / 255).permute(2, 0, 1)[None])
        sc, k = r.logits[0].sigmoid().max(-1); keepers = sc > 0.35
        want = sorted((round(float(v), 2), names[int(i)]) for v, i in zip(sc[keepers], k[keepers]))[::-1]
        o = m.predict({"picture": x}); q = o["scores"][0] > 0.35
        got = sorted((round(float(v), 2), names[int(i)]) for v, i in zip(o["scores"][0][q], o["kinds"][0][q]))[::-1]
        print(unit.name, Path(p.filename).name, len(want), len(got), "\n   original ", want[:8], "\n   converted", got[:8])
    print(unit.name, "ms", times(m, {"picture": x}, 10))
