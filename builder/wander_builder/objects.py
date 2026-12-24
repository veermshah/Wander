"""Naming the things in the house and where each one is.

OWLv2 (Minderer et al., Google, Apache License 2.0) looks for anything it is given a name for,
so the list below is simply the things worth telling someone about indoors. A thing has to be
seen from several places, at the same spot, before it goes on the map.
"""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path

import numpy as np
import torch

from .features import device, quarter_turns
from .scan import Frame, Scan

MODEL = Path(__file__).parent.parent / ".models" / "owlv2-l"

# What to say: what to look for. The first group matters most for getting around.
THINGS: dict[str, list[str]] = {
    "door": ["a door", "a closed door", "an open door"],
    "front door": ["a front door of a house"],
    "sliding door": ["a sliding glass door"],
    "stairs": ["a staircase", "stairs"],
    "railing": ["a stair railing", "a handrail"],
    "elevator": ["an elevator door"],
    "doormat": ["a doormat"],
    "light switch": ["a light switch on a wall"],
    "outlet": ["an electrical outlet on a wall"],
    "thermostat": ["a thermostat on a wall"],
    "door handle": ["a door handle", "a doorknob"],
    "window": ["a window"],
    "curtain": ["a curtain"],
    "mirror": ["a mirror"],
    "fireplace": ["a fireplace"],
    "radiator": ["a radiator"],
    "smoke alarm": ["a smoke detector on a ceiling"],
    "fire extinguisher": ["a fire extinguisher"],
    "toilet": ["a toilet"],
    "sink": ["a sink"],
    "faucet": ["a faucet"],
    "shower": ["a shower"],
    "bathtub": ["a bathtub"],
    "towel": ["a towel hanging"],
    "toilet paper": ["a roll of toilet paper"],
    "fridge": ["a refrigerator"],
    "oven": ["an oven", "a stove"],
    "microwave": ["a microwave"],
    "dishwasher": ["a dishwasher"],
    "kettle": ["a kettle"],
    "coffee maker": ["a coffee machine"],
    "toaster": ["a toaster"],
    "counter": ["a kitchen counter"],
    "kitchen island": ["a kitchen island"],
    "cabinet": ["a cabinet"],
    "washing machine": ["a washing machine"],
    "dryer": ["a clothes dryer"],
    "trash can": ["a trash can"],
    "couch": ["a sofa"],
    "armchair": ["an armchair"],
    "chair": ["a chair"],
    "stool": ["a stool"],
    "bench": ["a bench"],
    "table": ["a table", "a dining table"],
    "coffee table": ["a coffee table"],
    "desk": ["a desk"],
    "bed": ["a bed"],
    "crib": ["a baby crib"],
    "nightstand": ["a nightstand"],
    "dresser": ["a dresser with drawers"],
    "closet": ["a closet", "a wardrobe"],
    "bookshelf": ["a bookshelf", "a shelf"],
    "coat rack": ["a coat rack"],
    "TV": ["a television"],
    "computer": ["a computer monitor", "a laptop"],
    "printer": ["a printer"],
    "game console": ["a game console"],
    "speaker": ["a loudspeaker"],
    "piano": ["a piano"],
    "guitar": ["a guitar"],
    "lamp": ["a floor lamp", "a table lamp"],
    "fan": ["a standing fan"],
    "clock": ["a wall clock"],
    "picture": ["a picture frame on a wall", "a poster"],
    "plant": ["a potted plant"],
    "rug": ["a rug"],
    "shoes": ["a pair of shoes"],
    "backpack": ["a backpack"],
    "suitcase": ["a suitcase"],
    "box": ["a cardboard box"],
    "laundry basket": ["a laundry basket"],
    "vacuum": ["a vacuum cleaner"],
    "bicycle": ["a bicycle"],
    "stroller": ["a stroller"],
    "treadmill": ["a treadmill"],
    "pet bed": ["a dog bed"],
    "pet bowl": ["a pet food bowl"],
    "litter box": ["a cat litter box"],
    "cat tree": ["a cat tree"],
}
# One thing with two names is still one thing. Earlier names win when the scores are close.
SAME = [
    {"front door", "sliding door", "door", "elevator", "closet"},
    {"couch", "armchair", "chair", "stool", "bench"},
    {"table", "coffee table", "desk", "nightstand", "kitchen island", "counter"},
    {"cabinet", "dresser", "closet", "bookshelf", "nightstand", "counter"},
    {"washing machine", "dryer", "dishwasher", "oven"},
    {"TV", "computer", "picture", "mirror", "window"},
    {"box", "laundry basket", "suitcase", "trash can"},
    {"bed", "couch", "crib", "pet bed"},
    {"light switch", "outlet", "thermostat"},
]
LEAST = 0.22
# Longest side in metres that still makes sense, for things that get mistaken for bigger ones.
LARGEST = {"light switch": 0.28, "outlet": 0.28, "thermostat": 0.3, "smoke alarm": 0.35, "door handle": 0.35, "faucet": 0.6, "toilet paper": 0.35, "kettle": 0.5, "coffee maker": 0.7, "toaster": 0.6, "shoes": 0.8, "backpack": 0.9, "pet bowl": 0.6, "clock": 0.9, "game console": 0.6, "trash can": 1.3, "box": 1.3, "laundry basket": 1.0, "suitcase": 1.1, "microwave": 0.9, "printer": 0.9, "speaker": 1.4, "stool": 1.2, "doormat": 1.6, "sink": 1.8, "toilet": 1.3, "computer": 1.4, "lamp": 2.2, "fire extinguisher": 0.9, "towel": 1.6}
TALLEST_ONLY = {"door": 1.5, "front door": 1.5, "sliding door": 1.5, "elevator": 1.5, "closet": 0.9, "fridge": 0.6}


class Namer:
    def __init__(self, model: Path = MODEL):
        from transformers import AutoTokenizer, Owlv2ForObjectDetection

        self.dev = device()
        self.kind = torch.float16 if self.dev.type == "mps" else torch.float32
        self.net = Owlv2ForObjectDetection.from_pretrained(model, local_files_only=True, dtype=self.kind).to(self.dev).eval()
        words = [w for v in THINGS.values() for w in v]
        self.word_of = np.array([i for i, v in enumerate(THINGS.values()) for _ in v])
        self.names = list(THINGS)
        tokens = AutoTokenizer.from_pretrained(model, local_files_only=True)(words, padding="max_length", max_length=16, truncation=True, return_tensors="pt").to(self.dev)
        with torch.inference_mode():
            text = self.net.owlv2.text_model(input_ids=tokens.input_ids, attention_mask=tokens.attention_mask)
            q = self.net.owlv2.text_projection(text.pooler_output)
            self.query = (q / q.norm(dim=-1, keepdim=True))[None]
        self.mean = torch.tensor([0.48145466, 0.4578275, 0.40821073], device=self.dev, dtype=self.kind)[None, :, None, None]
        self.std = torch.tensor([0.26862954, 0.26130258, 0.27577711], device=self.dev, dtype=self.kind)[None, :, None, None]

    @torch.inference_mode()
    def look(self, pictures: list[np.ndarray], least: float = LEAST) -> list[list[tuple[str, float, np.ndarray]]]:
        """Name, score and box (left, top, right, bottom as 0-1) of each thing in upright pictures of one size."""
        size = 1008
        h, w = pictures[0].shape[:2]
        k = size / max(h, w)
        x = torch.from_numpy(np.stack(pictures)).to(self.dev).permute(0, 3, 1, 2).float() / 255
        x = torch.nn.functional.interpolate(x, (round(h * k), round(w * k)), mode="bilinear", antialias=False, align_corners=False)
        full = torch.full((len(pictures), 3, size, size), 0.5, device=self.dev)
        full[:, :, : x.shape[2], : x.shape[3]] = x
        feature, _ = self.net.image_embedder(pixel_values=(full.to(self.kind) - self.mean) / self.std)
        b, ph, pw, d = feature.shape
        flat = feature.reshape(b, ph * pw, d)
        logits, _ = self.net.class_predictor(flat, self.query.expand(b, -1, -1))
        boxes = self.net.box_predictor(flat, feature).float().cpu().numpy()
        score = torch.sigmoid(logits.float()).cpu().numpy()
        out = []
        for i in range(b):
            best = score[i].argmax(1)
            s = score[i][np.arange(len(best)), best]
            got = []
            for j in np.argsort(-s):
                if s[j] < least:
                    break
                cx, cy, bw, bh = boxes[i, j]
                box = np.array([(cx - bw / 2) * size / (w * k), (cy - bh / 2) * size / (h * k), (cx + bw / 2) * size / (w * k), (cy + bh / 2) * size / (h * k)]).clip(0, 1)
                name = self.names[self.word_of[best[j]]]
                if any(alike(name, n) and overlap(box, o) > 0.5 for n, _, o in got):
                    continue
                got.append((name, float(s[j]), box))
            out.append(got)
        return out


def alike(a: str, b: str) -> bool:
    return a == b or any(a in g and b in g for g in SAME)


def overlap(a: np.ndarray, b: np.ndarray) -> float:
    i = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    area = lambda q: max(1e-9, (q[2] - q[0]) * (q[3] - q[1]))
    return i / (area(a) + area(b) - i)


def pick(frames: list[Frame], most: int = 260) -> list[Frame]:
    """Enough pictures to see everything from a few sides, without looking at the same wall twenty times."""
    out: list[Frame] = []
    for f in frames:
        look, at = f.pose[:3, 2], f.pose[:3, 3]
        if all(np.linalg.norm(at - g.pose[:3, 3]) > 0.35 or look @ g.pose[:3, 2] < 0.94 for g in out[-60:]):
            out.append(f)
    step = max(1.0, len(out) / most)
    return [out[int(i * step)] for i in range(int(len(out) / step))]


def lift(scan: Scan, f: Frame, d: np.ndarray, rays: np.ndarray, box: np.ndarray, turns: int) -> tuple[np.ndarray, np.ndarray, float] | None:
    """The middle and size, in the house, of whatever fills a box in an upright picture."""
    from .features import upright_to_sensor

    u, v = upright_to_sensor(box[[0, 2]], box[[1, 3]], turns)
    x0, x1 = sorted((u * scan.depth_w).astype(int))
    y0, y1 = sorted((v * scan.depth_h).astype(int))
    if x1 - x0 < 3 or y1 - y0 < 3:
        return None
    mx, my = (x1 - x0) // 5, (y1 - y0) // 5
    core = d[y0 + my : y1 - my, x0 + mx : x1 - mx]
    core = core[core > 0]
    if len(core) < 8:
        return None
    z = float(np.percentile(core, 40))
    reach = max(0.25, 0.6 * z * (x1 - x0) / (f.fx * scan.depth_w / f.w))
    part = d[y0:y1, x0:x1]
    keep = (part > 0) & (np.abs(part - z) < min(reach, 1.1))
    if keep.sum() < 12:
        return None
    p = (rays[y0:y1, x0:x1][keep] * part[keep][:, None]) @ f.pose[:3, :3].T + f.pose[:3, 3]
    lo, hi = np.percentile(p, 4, axis=0), np.percentile(p, 96, axis=0)
    return (lo + hi) / 2, hi - lo, z


def find(scan: Scan, namer: Namer, said=print) -> list[dict]:
    frames = pick(scan.frames)
    said(f"looking for things in {len(frames)} pictures")
    seen: dict[str, list[tuple[np.ndarray, np.ndarray, float, int]]] = defaultdict(list)
    for k in range(0, len(frames), 4):
        part = frames[k : k + 4]
        turns = [quarter_turns(f.pose) for f in part]
        pictures = [np.ascontiguousarray(np.rot90(scan.rgb(f, 1008 if t % 2 else 756), -t)) for f, t in zip(part, turns)]
        same = {p.shape for p in pictures}
        looks = namer.look(pictures) if len(same) == 1 else [namer.look([p])[0] for p in pictures]
        for f, t, things in zip(part, turns, looks):
            d, rays = scan.depth(f), scan.rays(f)
            for name, score, box in things:
                # Cut off by the edge of the picture, its middle would be in the wrong place.
                cut = (box[0] < 0.01) + (box[1] < 0.01) + (box[2] > 0.99) + (box[3] > 0.99)
                got = lift(scan, f, d, rays, box, t)
                if got and cut < 3:
                    seen[name].append((got[0], got[1], score * (0.6 if cut else 1), f.index))
    return merge(seen)


def merge(seen: dict[str, list[tuple[np.ndarray, np.ndarray, float, int]]], views: int = 2) -> list[dict]:
    """Sightings of one thing from different places become one thing."""
    all_ = sorted(((n, *s) for n, v in seen.items() for s in v), key=lambda s: -s[3])
    clumps: list[dict] = []
    for name, at, size, score, frame in all_:
        best = None
        for c in clumps:
            if not alike(name, c["names"][0][0]):
                continue
            far = np.linalg.norm((at - c["at"]) * [1, 0.7, 1])
            if far < max(0.35, 0.45 * float(np.max(c["size"]))) and (best is None or far < best[0]):
                best = (far, c)
        if best is None:
            clumps.append({"names": [(name, score)], "ats": [at], "sizes": [size], "w": [score], "frames": {frame}, "at": at, "size": size})
            continue
        c = best[1]
        c["names"].append((name, score))
        c["ats"].append(at)
        c["sizes"].append(size)
        c["w"].append(score)
        c["frames"].add(frame)
        c["at"] = np.average(c["ats"], axis=0, weights=c["w"])
        c["size"] = np.percentile(c["sizes"], 70, axis=0)
    out = []
    for c in clumps:
        votes: dict[str, float] = defaultdict(float)
        for n, s in c["names"]:
            votes[n] += s
        name = max(votes, key=lambda n: votes[n])
        top = max(c["w"])
        n = len(c["frames"])
        if max(c["size"]) > LARGEST.get(name, 9) or c["size"][1] < TALLEST_ONLY.get(name, 0):
            continue
        if n < views and top < 0.55 or n < 2 and top < 0.7 or top < 0.28:
            continue
        out.append({"name": name, "at": np.round(c["at"], 3).tolist(), "size": np.round(c["size"], 3).tolist(), "seen": n, "score": round(float(top), 3)})
    return sorted(out, key=lambda t: -t["score"] * min(t["seen"], 6))
