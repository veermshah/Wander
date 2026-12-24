"""From a phone's scan to a home someone can walk around in, on a laptop or for real."""

from __future__ import annotations

import json
import re
import shutil
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import landmarks, light, objects, polish, space, splat
from .features import Eyes
from .scan import Scan, load

ROOM_WORDS = [
    ("Bathroom", {"toilet": 3, "bathtub": 3, "shower": 3, "toilet paper": 1, "towel": 1}),
    ("Kitchen", {"fridge": 3, "oven": 3, "dishwasher": 2, "microwave": 2, "kitchen island": 2, "kettle": 1, "toaster": 1, "coffee maker": 1, "counter": 0.5, "sink": 0.5, "faucet": 0.5}),
    ("Bedroom", {"bed": 3, "nightstand": 1.5, "crib": 3, "dresser": 1}),
    ("Laundry room", {"washing machine": 3, "dryer": 3}),
    ("Living room", {"couch": 2.5, "TV": 1.5, "coffee table": 1.5, "fireplace": 1.5, "armchair": 1}),
    ("Office", {"desk": 2, "computer": 1.5, "printer": 1.5}),
    ("Dining room", {"table": 1.5, "chair": 0.4}),
]
# "Front door" is a place in a hallway, not the name of the hallway.
A_ROOM = re.compile(r"\b(room|bed ?room|bath ?room|kitchen|office|study|hall|hallway|landing|den|nursery|garage|basement|attic|pantry|laundry|closet|foyer|entry|entryway|lobby|gym|lounge|library|studio|patio|balcony|porch|toilet|washroom|restroom|playroom)\b", re.I)


@dataclass
class Quality:
    steps: int
    splats: int
    resolution: int


FULL = Quality(12000, 1_500_000, 1440)
QUICK = Quality(1500, 600_000, 720)


def name_rooms(home: space.Home, things: list[dict], spots: list[dict]) -> None:
    """The names people gave come first. Otherwise a room is named after what is in it."""
    used: dict[str, int] = {}
    order = sorted(range(len(home.rooms)), key=lambda i: -home.rooms[i]["area"])
    for i in order:
        r = home.rooms[i]
        given = [s["name"] for s in spots if s.get("room") == i and A_ROOM.search(s["name"])]
        r["given"] = bool(given)
        if given:
            r["name"] = given[0]
            continue
        inside = [t for t in things if t.get("room") == i]
        best, score = "", 0.0
        for name, words in ROOM_WORDS:
            s = sum(words.get(t["name"], 0) * min(1, t["score"] / 0.4) for t in {t["name"]: t for t in inside}.values())
            if s > score:
                best, score = name, s
        if r["hall"] or score < 1.5:
            best = "Hallway" if r["hall"] else "Room"
        used[best] = used.get(best, 0) + 1
        r["name"] = best if used[best] == 1 else f"{best} {used[best]}"


def stand(home: space.Home, at: np.ndarray, floor_only: bool = False) -> int | None:
    """The best place to stand to reach something: close, on the floor below it, not squeezed against a wall."""
    p = home.at
    drop = at[1] - p[:, 1]
    ok = (drop > -0.3) & (drop < 2.6) & (home.room_to_wall > 0.15)
    if floor_only:
        ok &= ~home.on_stairs
    if not ok.any():
        return None
    far = np.hypot(p[:, 0] - at[0], p[:, 2] - at[2]) + 0.35 * np.clip(0.3 - home.room_to_wall, 0, 1) + 0.12 * np.abs(drop - 1.0)
    far[~ok] = np.inf
    i = int(far.argmin())
    return i if np.hypot(p[i, 0] - at[0], p[i, 2] - at[2]) < 2.5 else None


def describe(scan: Scan, home: space.Home, things: list[dict]) -> dict:
    kept = []
    for t in things:
        if t["name"] == "stairs":
            continue
        i = stand(home, np.array(t["at"]), True)
        if i is None:
            continue
        kept.append({**t, "stand": np.round(home.at[i], 3).tolist(), "level": int(home.level[i]), "room": int(home.room[i])})
    spots = []
    for s in scan.spots:
        at = np.array(s["at"], float)
        i = stand(home, at)
        if i is not None:
            spots.append({"name": str(s["name"])[:60], "at": np.round(home.at[i], 3).tolist(), "level": int(home.level[i]), "room": int(home.room[i])})
    name_rooms(home, kept, spots)
    first = scan.frames[0].pose
    begin = stand(home, first[:3, 3])
    return {
        "version": 1,
        "name": scan.name,
        "floors": home.floors,
        "stairs": [{"bottom": np.round(s.bottom, 3).tolist(), "top": np.round(s.top, 3).tolist(), "steps": s.steps, "width": round(s.width, 2)} for s in home.stairs],
        "rooms": [{"name": r["name"], "given": r["given"], "at": np.round(r["at"], 3).tolist(), "level": r["level"], "area": round(float(r["area"]), 1)} for r in home.rooms],
        "things": kept,
        "spots": spots,
        "start": {"at": np.round(home.at[begin] if begin is not None else first[:3, 3], 3).tolist(), "yaw": round(float(np.arctan2(first[0, 2], -first[2, 2])), 3)},
        "eye": round(float(np.median([f.pose[1, 3] for f in scan.frames]) - np.median(home.y)), 2),
    }


def build(root: Path, out: Path, quality: Quality = FULL, said: Callable[[str, float], None] = lambda s, p: print(f"{p:4.0%} {s}"), ready: Callable[[list[Path]], None] = lambda files: None) -> dict:
    """`ready` is called with files as soon as they can be used: the phone does not have to wait for the splat."""
    began = time.time()
    out.mkdir(parents=True, exist_ok=True)
    work = out / "work"
    work.mkdir(exist_ok=True)
    said("Reading the pictures", 0.01)
    scan = load(root)
    said("Lining the pictures up", 0.03)
    eyes = Eyes()
    seen, matches = polish.polish(scan, eyes, lambda s: said(s, 0.08))
    said("Making the positioning map", 0.12)
    at, look, n = landmarks.gather(scan, seen, matches)
    if len(at) >= 200:
        landmarks.write(out / "place.wmap", at, look, n)
    said("Finding floors, walls and stairs", 0.14)
    volume = space.fuse(scan)
    home = space.walkable(scan, volume)
    del volume
    space.rooms(home)
    space.write_walk(out / "walk.bin", home)
    space.write_solid(out / "solid.bin", home)
    said("Naming what is in the house", 0.18)
    namer = objects.Namer()
    things = objects.find(scan, namer, lambda s: None)
    del namer
    info = describe(scan, home, things)
    info["landmarks"] = len(at)
    (out / "home.json").write_text(json.dumps(info, separators=(",", ":")))
    ready([p for p in (out / "home.json", out / "walk.bin", out / "solid.bin", out / "place.wmap") if p.exists()])

    said("Evening out the light", 0.27)
    light.even(scan, light.gains(scan, seen, matches), work / "even")
    points, colours = splat.cloud(scan, 0.03)
    if len(points) > quality.splats * 0.7:
        pick = np.random.default_rng(0).permutation(len(points))[: int(quality.splats * 0.7)]
        points, colours = points[pick], colours[pick]
    splat.write_colmap(scan, work / "colmap", points, colours)
    release()

    def heard(line: str) -> None:
        if "Refine iter" in line:
            step = int(line.split("Refine iter")[1].split(",")[0])
            said("Building the walkthrough", 0.3 + 0.66 * step / quality.steps)

    said("Building the walkthrough", 0.3)
    ply = splat.train(work / "colmap", work / "splat", quality.steps, quality.splats, 0, quality.resolution, 1, heard)
    said("Packing the walkthrough", 0.97)
    count = splat.write_spz(out / "house.spz", splat.tidy(splat.read_ply(ply), points))
    info |= {"splats": count, "minutes": round((time.time() - began) / 60, 1)}
    (out / "home.json").write_text(json.dumps(info, separators=(",", ":")))
    ready([out / "house.spz", out / "home.json"])
    shutil.rmtree(work)
    said("Done", 1.0)
    return info


def release() -> None:
    import gc

    import torch

    gc.collect()
    if torch.backends.mps.is_available():
        torch.mps.empty_cache()
