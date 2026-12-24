"""Making the phone's own idea of where it was good enough for a sharp splat.

ARKit is right to a centimetre or two and drifts slowly. Here every picture is matched with
others that show the same place, and all the camera positions are adjusted together until the
same spots land on the same pixels.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import torch
from scipy.spatial.transform import Rotation

from .features import Eyes, Seen
from .rigid import ransac
from .scan import Scan


@dataclass
class Match:
    i: int
    j: int
    a: np.ndarray
    b: np.ndarray


def neighbours(poses: np.ndarray, each: int = 14, ahead: int = 3) -> list[tuple[int, int]]:
    """Pairs of pictures likely to show the same thing: taken in turn, or close by and facing the same way."""
    n = len(poses)
    at, look = poses[:, :3, 3], poses[:, :3, 2]
    pairs = {(i, i + k) for k in range(1, ahead + 1) for i in range(n - k)}
    for i in range(n):
        far = np.linalg.norm((at - at[i]) * [1, 1.5, 1], axis=1)
        same = look @ look[i]
        cost = far + 1.6 * (1 - same)
        cost[(far > 3) | (same < 0.6) | (np.abs(np.arange(n) - i) <= ahead)] = np.inf
        # Prefer ones from another time in the walk: they are what pins the drift.
        cost -= 0.4 * (np.abs(np.arange(n) - i) > 25)
        for j in np.argsort(cost)[:each]:
            if np.isfinite(cost[j]):
                pairs.add((min(i, int(j)), max(i, int(j))))
    return sorted(pairs)


@torch.inference_mode()
def match_pairs(eyes: Eyes, seen: list[Seen], pairs: list[tuple[int, int]], least: float = 0.8, twin: float = 0.95) -> list[tuple[np.ndarray, np.ndarray]]:
    """Spots that are each other's best match, and clearly better than the second best: tiles all look alike."""
    most = max(len(s.desc) for s in seen)
    bank = torch.zeros(len(seen), most, 64, device=eyes.dev)
    size = torch.tensor([len(s.desc) for s in seen], device=eyes.dev)
    for i, s in enumerate(seen):
        bank[i, : len(s.desc)] = torch.from_numpy(s.desc).to(eyes.dev)
    out = []
    col = torch.arange(most, device=eyes.dev)
    for k in range(0, len(pairs), 64):
        ij = torch.tensor(pairs[k : k + 64], device=eyes.dev)
        like = torch.bmm(bank[ij[:, 0]], bank[ij[:, 1]].transpose(1, 2))
        top, at = like.topk(2, 2)
        best, to = top[..., 0], at[..., 0]
        back = like.max(1).indices
        clear = (1 - best) < twin**2 * (1 - top[..., 1])
        ok = (torch.gather(back, 1, to) == col) & (best > least) & clear & (col < size[ij[:, 0]][:, None])
        ok, to = ok.cpu().numpy(), to.cpu().numpy()
        out += [(np.flatnonzero(o), t[o]) for o, t in zip(ok, to)]
    return out


def verify(scan: Scan, poses: np.ndarray, seen: list[Seen], pairs, found, drift: float = 0.015) -> list[Match]:
    """Only matches that agree on one way the two pictures could fit together, and only a way
    ARKit could have been wrong by: it drifts by a percent or so of the distance walked."""
    from concurrent.futures import ThreadPoolExecutor

    walked = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(poses[:, :3, 3], axis=0), axis=1))])

    def one(k: int) -> Match | None:
        (i, j), (a, b) = pairs[k], found[k]
        if len(a) < 12:
            return None
        pa, pb = seen[i].xyz[a], seen[j].xyz[b]
        wa, wb = pa @ poses[i, :3, :3].T + poses[i, :3, 3], pb @ poses[j, :3, :3].T + poses[j, :3, 3]
        mid = poses[i, :3, 3]
        reach = min(1.2, 0.08 + drift * (walked[j] - walked[i]))
        near = np.linalg.norm(wa - wb, axis=1) < reach + 0.1 + 0.05 * pa[:, 2]
        a, b, pa, pb, wa, wb = (x[near] for x in (a, b, pa, pb, wa, wb))
        got = ransac(wa - mid, wb - mid, 0.02 + 0.012 * np.maximum(pa[:, 2], pb[:, 2]), 200)
        if got is None:
            return None
        yaw, shift, inside = got
        if inside.sum() < 12 or inside.mean() < 0.3 or np.linalg.norm(shift) > reach or abs(yaw) > 0.03 + 0.1 * reach:
            return None
        return Match(i, j, a[inside], b[inside])

    with ThreadPoolExecutor(8) as pool:
        return [m for m in pool.map(one, range(len(pairs))) if m]


def skew(v: np.ndarray) -> np.ndarray:
    z = np.zeros(len(v))
    return np.stack([z, -v[:, 2], v[:, 1], v[:, 2], z, -v[:, 0], -v[:, 1], v[:, 0], z], 1).reshape(-1, 3, 3)


def adjust(scan: Scan, seen: list[Seen], matches: list[Match], rounds: int = 12) -> tuple[np.ndarray, list[float]]:
    """Moves every camera a little until matched spots land on each other. Gauss-Newton, with ARKit as a gentle prior."""
    frames = scan.frames
    start = np.stack([f.pose for f in frames])
    pose = start.copy()
    n = len(frames)
    lens = np.array([[f.fx, f.fy, f.cx, f.cy] for f in frames])
    # Each match counts both ways: from i's depth into j's picture, and back.
    src, dst, xyz, uv, pair = [], [], [], [], []
    for m in matches:
        for i, j, a, b in ((m.i, m.j, m.a, m.b), (m.j, m.i, m.b, m.a)):
            src.append(np.full(len(a), i))
            dst.append(np.full(len(a), j))
            xyz.append(seen[i].xyz[a])
            uv.append(seen[j].uv[b])
            pair.append(len(a))
    src, dst, xyz, uv = map(np.concatenate, (src, dst, xyz, uv))
    edge = np.concatenate([[0], np.cumsum(pair)[:-1]]).astype(int)
    pi, pj = src[edge], dst[edge]
    # Matches in one pair share their mistakes, so a hundred of them are not a hundred opinions.
    share = np.repeat(np.minimum(1, 25 / np.array(pair)), pair)
    L = lens[dst]
    width = frames[0].w
    errors = []
    for step in range(rounds):
        Ri, ti, Rj, tj = pose[src, :3, :3], pose[src, :3, 3], pose[dst, :3, :3], pose[dst, :3, 3]
        arm_i = np.einsum("nab,nb->na", Ri, xyz)
        world = arm_i + ti
        arm_j = world - tj
        c = np.einsum("nba,nb->na", Rj, arm_j)
        front = c[:, 2] > 0.1
        z = np.where(front, c[:, 2], 1)
        r = np.stack([c[:, 0] / z * L[:, 0] + L[:, 2], c[:, 1] / z * L[:, 1] + L[:, 3]], 1) - uv
        e = np.linalg.norm(r, axis=1)
        errors.append(float(np.median(e[front])) / width * 1440)
        # Start forgiving, then only believe matches that nearly fit. In pixels of a 1440 wide picture.
        knee = max(3.0, 40 * 0.6**step) * width / 1440
        weight = np.where(front, 1 / (1 + (e / knee) ** 2) ** 2, 0) / (2 * width / 1440) ** 2 * share
        P = np.zeros((len(z), 2, 3))
        P[:, 0, 0], P[:, 0, 2] = L[:, 0] / z, -L[:, 0] * c[:, 0] / z**2
        P[:, 1, 1], P[:, 1, 2] = L[:, 1] / z, -L[:, 1] * c[:, 1] / z**2
        PR = np.einsum("nab,ncb->nac", P, Rj)
        Ji = np.concatenate([PR, -np.einsum("nab,nbc->nac", PR, skew(arm_i))], 2)
        Jj = np.concatenate([-PR, np.einsum("nab,nbc->nac", PR, skew(arm_j))], 2)
        A = np.zeros((n, n, 6, 6))
        g = np.zeros((n, 6))
        for J1, p1, first in ((Ji, pi, True), (Jj, pj, False)):
            WJ = J1 * weight[:, None, None]
            np.add.at(g, p1, np.add.reduceat(np.einsum("nab,na->nb", WJ, r), edge))
            np.add.at(A, (p1, p1), np.add.reduceat(np.einsum("nab,nac->nbc", WJ, J1), edge))
            if first:
                cross = np.add.reduceat(np.einsum("nab,nac->nbc", WJ, Jj), edge)
                np.add.at(A, (pi, pj), cross)
                np.add.at(A, (pj, pi), cross.transpose(0, 2, 1))
        prior(A, g, pose, start, scan)
        M = A.transpose(0, 2, 1, 3).reshape(6 * n, 6 * n)
        M[np.diag_indices(6 * n)] += 1e-3
        d = np.linalg.solve(M, -g.reshape(-1)).reshape(n, 6)
        pose[:, :3, 3] += d[:, :3]
        pose[:, :3, :3] = Rotation.from_rotvec(d[:, 3:]).as_matrix() @ pose[:, :3, :3]
        if np.abs(d).max() < 1e-5 and step > 6:
            break
    return pose, errors


def prior(A: np.ndarray, g: np.ndarray, pose: np.ndarray, start: np.ndarray, scan: Scan) -> None:
    """ARKit is excellent from one picture to the next, and knows which way is down."""
    n = len(pose)
    i, j = np.arange(n - 1), np.arange(1, n)
    turned = pose[i, :3, :3] @ start[i, :3, :3].transpose(0, 2, 1)
    d = np.einsum("nab,nb->na", turned, start[j, :3, 3] - start[i, :3, 3])
    far = np.linalg.norm(d, axis=1)
    gap = np.diff([f.t for f in scan.frames])
    wt = 1 / (0.004 + 0.02 * far + 0.004 * np.clip(gap, 0, 5)) ** 2
    rt = pose[j, :3, 3] - pose[i, :3, 3] - d
    rel = start[j, :3, :3] @ start[i, :3, :3].transpose(0, 2, 1)
    want = np.einsum("nab,nbc->nac", turned, start[j, :3, :3])
    rr = Rotation.from_matrix(pose[j, :3, :3] @ want.transpose(0, 2, 1)).as_rotvec()
    ang = np.linalg.norm(Rotation.from_matrix(rel).as_rotvec(), axis=1)
    wr = 1 / (0.002 + 0.01 * ang) ** 2
    I = np.eye(3)[None]
    Ji = np.concatenate([np.concatenate([-I.repeat(n - 1, 0), skew(d)], 2), np.concatenate([np.zeros((n - 1, 3, 3)), -I.repeat(n - 1, 0)], 2)], 1)
    Jj = np.concatenate([np.concatenate([I.repeat(n - 1, 0), np.zeros((n - 1, 3, 3))], 2), np.concatenate([np.zeros((n - 1, 3, 3)), I.repeat(n - 1, 0)], 2)], 1)
    w = np.concatenate([np.repeat(wt[:, None], 3, 1), np.repeat(wr[:, None], 3, 1)], 1)
    r = np.concatenate([rt, rr], 1)
    np.add.at(g, i, np.einsum("nab,na,na->nb", Ji, w, r))
    np.add.at(g, j, np.einsum("nab,na,na->nb", Jj, w, r))
    np.add.at(A, (i, i), np.einsum("nab,na,nac->nbc", Ji, w, Ji))
    np.add.at(A, (j, j), np.einsum("nab,na,nac->nbc", Jj, w, Jj))
    cross = np.einsum("nab,na,nac->nbc", Ji, w, Jj)
    np.add.at(A, (i, j), cross)
    np.add.at(A, (j, i), cross.transpose(0, 2, 1))
    # Which way is down.
    tilt = Rotation.from_matrix(pose[:, :3, :3] @ start[:, :3, :3].transpose(0, 2, 1)).as_rotvec()
    k = np.arange(n)
    for axis in (0, 2):
        A[k, k, 3 + axis, 3 + axis] += 1 / 0.004**2
        g[:, 3 + axis] += tilt[:, axis] / 0.004**2
    # Something has to stay put.
    A[0, 0] += np.eye(6) * 1e8


def polish(scan: Scan, eyes: Eyes, said=print) -> tuple[list[Seen], list[Match]]:
    """Adjusts the scan's poses in place. Returns what was seen and matched, for the positioning map."""
    seen = eyes.look(scan, scan.frames)
    matches: list[Match] = []
    for turn_ in range(2):
        poses = np.stack([f.pose for f in scan.frames])
        pairs = neighbours(poses)
        matches = verify(scan, poses, seen, pairs, match_pairs(eyes, seen, pairs), 0.015 if turn_ == 0 else 0.002)
        if len(matches) < len(scan.frames) // 4:
            said("too little to go on; keeping the phone's own positions")
            return seen, matches
        fixed, errors = adjust(scan, seen, matches)
        said(f"lined up {len(matches)} pairs of pictures: {errors[0]:.1f} to {errors[-1]:.1f} pixels")
        for f, p in zip(scan.frames, fixed):
            f.pose = p
    return seen, matches
