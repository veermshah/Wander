/**
 * Turns the model's rough depth into metres, and metres into "what's in the way".
 *
 * On its own the model can be off by half or more. But a phone knows its own
 * tilt, and people hold it at about the same height, so the true distance to
 * every visible bit of floor is plain geometry. Comparing the two gives a scale
 * correction on every frame.
 */
import { clamp, median, percentile } from "./math";
import { TAN, VIEW, type Side } from "./types";

const { w: W, h: H } = VIEW;
const ASPECT = W / H;

export type Hold = {
  /** Phone height above the floor, metres. */
  height: number;
  /** How far the camera looks down, radians. */
  tilt: number;
  /** Sideways lean, radians. */
  roll?: number;
};

/** What the raw depth must be multiplied by, or null when too little floor is in view. */
export function floorScale(depth: Float32Array, hold: Hold): number | null {
  const ratios: number[] = [];
  const row: number[] = [];
  for (let r = H >> 1; r < H; r += 4) {
    const v = (((r + 0.5) / H) * 2 - 1) * TAN;
    const below = Math.atan(v) + hold.tilt;
    if (below < 0.157) continue;
    const truth = (hold.height / Math.sin(below)) * Math.cos(Math.atan(v));
    if (truth > 7) continue;
    row.length = 0;
    for (let c = Math.floor(W * 0.2); c < W * 0.8; c += 3) row.push(depth[r * W + c]);
    // Anything standing on the floor is nearer than the floor behind it, so take the far side.
    ratios.push(truth / Math.max(0.05, percentile(row, 0.8)));
  }
  if (ratios.length < 8) return null;
  const m = median(ratios);
  // Disagreement between rows means those rows are not floor.
  const spread = median(ratios.map((x) => Math.abs(x - m))) / m;
  return spread > 0.25 ? null : clamp(m, 0.25, 3);
}

/** Keeps the scale steady between frames. */
export class Ruler {
  scale = 0.6;
  private seen = 0;
  update(depth: Float32Array, hold: Hold) {
    const s = floorScale(depth, hold);
    if (s !== null) {
      this.seen++;
      this.scale += (s - this.scale) * Math.max(0.25, 1 / this.seen);
    }
    return this.scale;
  }
  get ready() {
    return this.seen > 0;
  }
}

/** Pixel -> metres to the right, above the floor, and ahead. */
export function unproject(c: number, r: number, z: number, hold: Hold): [number, number, number] {
  let u = (((c + 0.5) / W) * 2 - 1) * TAN * ASPECT;
  let v = (((r + 0.5) / H) * 2 - 1) * TAN;
  if (hold.roll) {
    const cr = Math.cos(hold.roll);
    const sr = Math.sin(hold.roll);
    [u, v] = [u * cr + v * sr, v * cr - u * sr];
  }
  const ct = Math.cos(hold.tilt);
  const st = Math.sin(hold.tilt);
  return [z * u, hold.height + z * (-st - v * ct), z * (ct - v * st)];
}

export type Way = {
  /** Metres to the nearest solid thing in each lane; Infinity when clear. */
  left: number;
  centre: number;
  right: number;
  /** Nearest thing at face height with nothing under it. A cane passes below these. */
  head: number;
  /** All three lanes end together: a wall, not an object. */
  wall: boolean;
};

const REACH = 5;
const BIN = 0.1;
const BINS = REACH / BIN;
const LANE = 0.34;

export function readWay(depth: Float32Array, scale: number, hold: Hold): Way {
  const area = [new Float32Array(BINS), new Float32Array(BINS), new Float32Array(BINS)];
  const high = new Float32Array(BINS);
  const low = new Float32Array(BINS);
  const step = 3;
  const pixel = ((2 * TAN) / H) * step;
  for (let r = 0; r < H; r += step)
    for (let c = 0; c < W; c += step) {
      const z = depth[r * W + c] * scale;
      if (z < 0.25 || z > REACH + 1) continue;
      const [x, y, ahead] = unproject(c, r, z, hold);
      if (ahead < 0.25 || ahead >= REACH || y < 0.16 + ahead * 0.02 || y > 1.95) continue;
      const lane = x < -LANE ? 0 : x > LANE ? 2 : 1;
      if (Math.abs(x) > LANE * 3) continue;
      const a = (pixel * z) ** 2;
      const b = Math.floor(ahead / BIN);
      area[lane][b] += a;
      if (lane === 1) (y > 1.3 ? high : low)[b] += a;
    }
  const first = (bins: Float32Array, need: number) => {
    for (let b = 0; b < BINS - 2; b++) if (bins[b] + bins[b + 1] + bins[b + 2] >= need) return (b + 0.5) * BIN;
    return Infinity;
  };
  // Side lanes run along the wall in a hallway, so they need more evidence.
  const left = first(area[0], 0.05);
  const right = first(area[2], 0.05);
  const centre = first(area[1], 0.014);
  let head = first(high, 0.02);
  if (head < Infinity) {
    const b = Math.floor(head / BIN);
    let under = 0;
    for (let k = Math.max(0, b - 3); k < Math.min(BINS, b + 5); k++) under += low[k];
    if (under > 0.03) head = Infinity;
  }
  // A wall fills the centre lane from low to high.
  let filled = 0;
  if (centre < Infinity) {
    const b = Math.floor(centre / BIN);
    for (let k = b; k < Math.min(BINS, b + 6); k++) filled += area[1][k];
  }
  return { left, centre, right, head, wall: filled > 0.68 };
}

/**
 * Something overhead slides out of the top of the picture as you reach it, and
 * the model then reads it as further away. So once seen twice, its distance only
 * shrinks, by the steps walked since, until it has been passed.
 */
export class Overhead {
  private d = Infinity;
  private walked = 0;
  private yaw = 0;
  private hits = 0;
  private misses = 0;

  update(way: Way, walked: number, yaw: number): Way {
    const carried = this.d - (walked - this.walked);
    this.walked = walked;
    // Facing somewhere new: what was overhead there says nothing about here.
    if (Math.abs(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw))) > 0.5) {
      this.d = Infinity;
      this.hits = 0;
      this.yaw = yaw;
    } else this.d = carried;
    if (way.head < 3.2) {
      this.hits++;
      this.misses = 0;
      if (this.hits === 1) this.yaw = yaw;
      this.d = Math.min(this.d, way.head);
    } else if (++this.misses > 4 && this.d > 1.4) this.hits = 0;
    if (this.d < -0.4 || this.hits === 0) {
      this.d = Infinity;
      this.hits = 0;
    }
    return this.hits >= 2 && this.d < way.head ? { ...way, head: Math.max(0.2, this.d) } : way;
  }
}

/** Which way round something is open, if either. */
export function openSide(way: Way): Side | null {
  const need = Math.min(way.centre, way.head) + 0.7;
  const l = way.left >= need;
  const r = way.right >= need;
  if (l && r) return way.left >= way.right ? "left" : "right";
  return l ? "left" : r ? "right" : null;
}
