import io
import json
import os
import subprocess
import sys
import tarfile
import time
import zlib
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent.parent))
from wander_builder import landmarks, scan, space  # noqa: E402
from wander_builder.__main__ import awake  # noqa: E402
from wander_builder.features import Seen  # noqa: E402
from wander_builder.rigid import ransac, turn  # noqa: E402

W, H = 256, 192
LENS = {"w": 1440, "h": 1080, "fx": 1072.0, "fy": 1072.0, "cx": 720.0, "cy": 540.0}
ROOM = np.array([[-2.5, 0.0, -2.0], [2.5, 2.4, 2.0]])
TABLE = np.array([[0.6, 0.0, -0.5], [1.6, 0.75, 0.5]])
EYE = 1.4


def camera(x, z, yaw, tilt):
    """An upright phone, in ARKit's axes: the picture's x points down the phone, and it looks along -z."""
    ahead = np.array([np.sin(yaw) * np.cos(tilt), -np.sin(tilt), -np.cos(yaw) * np.cos(tilt)])
    down = np.array([-np.sin(yaw) * np.sin(tilt), -np.cos(tilt), np.cos(yaw) * np.sin(tilt)])
    m = np.eye(4)
    m[:3, 0], m[:3, 2], m[:3, 3] = down, -ahead, [x, EYE, z]
    m[:3, 1] = np.cross(m[:3, 2], m[:3, 0])
    return m


def distances(pose):
    """What the depth sensor would read in a room with one table, along the view axis."""
    u = ((np.arange(W) + 0.5) * LENS["w"] / W - LENS["cx"]) / LENS["fx"]
    v = ((np.arange(H) + 0.5) * LENS["h"] / H - LENS["cy"]) / LENS["fy"]
    ray = np.stack([np.tile(u, (H, 1)), -np.tile(v[:, None], (1, W)), -np.ones((H, W))], -1) @ pose[:3, :3].T
    with np.errstate(divide="ignore", invalid="ignore"):
        walls = np.maximum(*((side - pose[:3, 3]) / ray for side in ROOM)).min(-1)
        a, b = ((side - pose[:3, 3]) / ray for side in TABLE)
        near, far = np.minimum(a, b).max(-1), np.maximum(a, b).min(-1)
    return np.where((near < far) & (near > 0), near, walls)


@pytest.fixture(scope="module")
def room(tmp_path_factory):
    root = tmp_path_factory.mktemp("scan")
    (root / "frames").mkdir()
    (root / "depth").mkdir()
    picture = io.BytesIO()
    Image.new("RGB", (LENS["w"], LENS["h"]), (120, 110, 100)).save(picture, "JPEG")
    frames = []
    for i in range(48):
        a = i / 48 * 2 * np.pi
        pose = camera(-0.9 + 0.7 * np.cos(a), 1.0 * np.sin(a), a * 2, 0.45)
        mm = np.round(distances(pose) * 1000).astype(np.uint16).reshape(-1)
        pack = zlib.compressobj(6, zlib.DEFLATED, -15)
        (root / f"depth/{i:05d}.bin").write_bytes(pack.compress(np.diff(mm, prepend=np.uint16(0)).astype("<u2").tobytes()) + pack.flush())
        (root / f"frames/{i:05d}.jpg").write_bytes(picture.getvalue())
        frames.append({"t": i * 0.4, "image": f"frames/{i:05d}.jpg", "depth": f"depth/{i:05d}.bin", **LENS, "pose": pose.T.reshape(-1).tolist()})
    (root / "scan.json").write_text(json.dumps({"version": 1, "name": "Test room", "depth": {"w": W, "h": H}, "frames": frames, "spots": []}))
    return scan.load(root)


def test_reads_back_what_the_phone_measured(room):
    f = room.frames[7]
    truth = distances(f.pose @ scan.FLIP)
    assert np.abs(room.depth(f) - truth).max() < 0.001
    # Every measured point has to land on the room's own walls, floor, ceiling or table.
    p = (room.rays(f) * room.depth(f)[..., None]).reshape(-1, 3) @ f.pose[:3, :3].T + f.pose[:3, 3]
    assert (np.abs(p[:, None] - ROOM).min((1, 2)) < 0.01).mean() > 0.6
    assert (p > ROOM[0] - 0.01).all() and (p < ROOM[1] + 0.01).all()


def test_finds_where_someone_can_stand(room, tmp_path):
    home = space.walkable(room, space.fuse(room))
    at = home.at
    assert len(home.floors) == 1 and not home.stairs
    assert np.abs(at[:, 1]).max() < 0.05
    inside = ((at[:, [0, 2]] > TABLE[0][[0, 2]]) & (at[:, [0, 2]] < TABLE[1][[0, 2]])).all(1)
    assert not inside.any()
    assert len(at) * space.CELL**2 > 5
    space.rooms(home)
    assert len(home.rooms) == 1
    space.write_walk(tmp_path / "walk.bin", home)
    raw = (tmp_path / "walk.bin").read_bytes()
    assert raw[:4] == b"WALK" and len(raw) == 16 + 10 * len(home.nodes)


@pytest.mark.parametrize("name", ["../../evil.jpg", "frames/../../evil.jpg", "/etc/evil", "other/a.jpg", "frames/a b.jpg"])
def test_refuses_files_that_do_not_belong_in_a_scan(tmp_path, name):
    part = tmp_path / "part-000.tar"
    with tarfile.open(part, "w") as tar:
        entry = tarfile.TarInfo(name)
        entry.size = 3
        tar.addfile(entry, io.BytesIO(b"abc"))
    with pytest.raises(ValueError):
        scan.unpack([part], tmp_path / "out")
    assert not (tmp_path.parent / "evil.jpg").exists()


def test_refuses_links(tmp_path):
    part = tmp_path / "part-000.tar"
    with tarfile.open(part, "w") as tar:
        entry = tarfile.TarInfo("frames/00000.jpg")
        entry.type, entry.linkname = tarfile.SYMTYPE, "/etc/hosts"
        tar.addfile(entry)
    with pytest.raises(ValueError):
        scan.unpack([part], tmp_path / "out")


def test_lines_up_points_when_most_matches_are_wrong():
    rng = np.random.default_rng(3)
    a = rng.uniform(-3, 3, (200, 3))
    b = a @ turn(1.1).T + [4, 0.2, -2] + rng.normal(0, 0.01, a.shape)
    b[:130] = rng.uniform(-6, 6, (130, 3))
    yaw, shift, inside = ransac(a, b, np.full(200, 0.06))
    assert abs(yaw - 1.1) < 0.01 and np.abs(shift - [4, 0.2, -2]).max() < 0.03
    assert inside[130:].mean() > 0.95 and inside[:130].mean() < 0.05


def test_finds_a_phone_from_one_picture(tmp_path):
    rng = np.random.default_rng(5)
    at = rng.uniform([-4, 0, -4], [4, 2.4, 4], (3000, 3)).astype(np.float32)
    look = rng.normal(size=(3000, 64)).astype(np.float32)
    look /= np.linalg.norm(look, axis=1, keepdims=True)
    landmarks.write(tmp_path / "place.wmap", at, look, np.full(3000, 3))
    kept, prints, _ = landmarks.read(tmp_path / "place.wmap")
    assert np.abs(kept - at).max() < 0.005

    pose = camera(0.5, 1.5, 0.7, 0.3) @ scan.FLIP
    near = (at - pose[:3, 3]) @ pose[:3, :3]
    pick = np.flatnonzero((near[:, 2] > 0.5) & (near[:, 2] < 4))[:150]
    seen = Seen(np.zeros((len(pick), 2)), near[pick] + rng.normal(0, 0.01, (len(pick), 3)), look[pick], np.ones(len(pick)))
    # The phone knows which way is down but not which way is north.
    yaw, place, agree, clear = landmarks.locate(kept, prints, seen, turn(-2.0) @ pose[:3, :3])
    assert np.linalg.norm(place - pose[:3, 3]) < 0.03 and abs(yaw - 2.0) < 0.01
    assert agree > 100 and clear > 5


def test_keeps_the_mac_awake_only_while_building():
    def held():
        said = subprocess.run(["/usr/bin/pmset", "-g", "assertions"], capture_output=True, text=True).stdout
        return f"Created for PID: {os.getpid()}." in said

    assert not held()
    with pytest.raises(RuntimeError), awake():
        for _ in range(50):
            if held():
                break
            time.sleep(0.1)
        assert held()
        raise RuntimeError("a build that goes wrong")
    assert not held()
