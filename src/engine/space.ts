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

/**
 * Median 1/depth of the middle of each row, near rows last. A flat surface makes
 * these a straight line. `far` below 0.5 looks past things standing on the floor.
 */
function middleRows(depth: Float32Array, from: number, half: number, far: number): { v: number; q: number }[] {
  const rows: { v: number; q: number }[] = [];
  const row: number[] = [];
  for (let r = Math.floor(H * from); r < H; r += 5) {
    row.length = 0;
    for (let c = Math.floor(W * (0.5 - half)); c < W * (0.5 + half); c += 4) row.push(1 / Math.max(0.05, depth[r * W + c]));
    rows.push({ v: (((r + 0.5) / H) * 2 - 1) * TAN, q: percentile(row, far) });
  }
  return rows;
}

/**
 * The surface in front of someone's feet: how steeply it rises (0 is level
 * floor, a wall is very steep) and the scale that makes its distance true.
 */
export function groundPlane(depth: Float32Array, hold: Hold): { scale: number; rise: number; share: number } | null {
  const rows = middleRows(depth, 0.56, 0.3, 0.2);
  let best = { n: 0, a: 0, b: 0 };
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 6; j < rows.length; j++) {
      const b = (rows[j].q - rows[i].q) / (rows[j].v - rows[i].v);
      const a = rows[i].q - b * rows[i].v;
      let n = 0;
      for (const p of rows) if (Math.abs(a + b * p.v - p.q) < 0.03 * p.q) n++;
      if (n > best.n) best = { n, a, b };
    }
  if (!best.n) return null;
  const [ct, st] = [Math.cos(hold.tilt), Math.sin(hold.tilt)];
  const [i, j] = [best.a * hold.height, best.b * hold.height];
  const scale = i * st + j * ct;
  return { scale, rise: scale > 0.02 ? (i * ct - j * st) / scale : 99, share: best.n / rows.length };
}

/** What the raw depth must be multiplied by, or null when the floor isn't clearly in view. */
export function floorScale(depth: Float32Array, hold: Hold): number | null {
  const ground = groundPlane(depth, hold);
  // Only rule the floor out on good evidence of a slope or a wall, not because a chair hides part of it.
  if (ground && ground.share > 0.62 && Math.abs(ground.rise) > 0.32) return null;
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
  /** Looks since the floor was last seen clearly. */
  stale = 99;
  /** On stairs the floor is not where geometry says it is, so keep the last good answer. */
  update(depth: Float32Array, hold: Hold, onStairs = false) {
    const s = onStairs ? null : floorScale(depth, hold);
    this.stale++;
    if (s !== null) {
      this.stale = 0;
      this.seen++;
      // One odd frame should not double every distance.
      const step = this.seen > 4 ? clamp(s, this.scale * 0.8, this.scale * 1.25) : s;
      this.scale += (step - this.scale) * Math.max(0.25, 1 / this.seen);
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
  /** Metres to the nearest solid thing beside the lane; Infinity when clear. */
  left: number;
  /** How far someone could walk before something stops them. */
  centre: number;
  right: number;
  /** Nearest thing at face height with nothing under it. A cane passes below these. */
  head: number;
  /** What stops them is a wall, not an object. */
  wall: boolean;
  /** Which way round it is open, if either. */
  open?: Side | null;
};

const REACH = 5;
const BIN = 0.1;
const BINS = REACH / BIN;
const LANE = 0.34;
/** Half of what a person needs to walk through. */
const BODY = 0.25;
const COL = 0.05;
const COLS = 52;
const colOf = (x: number) => Math.floor(x / COL + COLS / 2);

/**
 * How far someone could walk, as a person-wide lane that follows the space.
 *
 * In a tight hallway a phone that points a few degrees off sees the wall slide
 * across the middle of the picture. That is not an obstacle: the lane can bend
 * with the wall, or line up with a doorway. It cannot jump sideways, so a chair
 * still stops it.
 */
export function readWay(depth: Float32Array, scale: number, hold: Hold): Way {
  const solid = Array.from({ length: BINS }, () => new Float32Array(COLS));
  const high = Array.from({ length: BINS }, () => new Float32Array(COLS));
  const low = Array.from({ length: BINS }, () => new Float32Array(COLS));
  const step = 3;
  const pixel = ((2 * TAN) / H) * step;
  for (let r = 0; r < H; r += step)
    for (let c = 0; c < W; c += step) {
      const z = depth[r * W + c] * scale;
      if (z < 0.25 || z > REACH + 1) continue;
      const [x, y, ahead] = unproject(c, r, z, hold);
      if (ahead < 0.25 || ahead >= REACH || y < 0.16 + ahead * 0.02 || y > 1.95) continue;
      const k = colOf(x);
      if (k < 0 || k >= COLS) continue;
      const a = (pixel * z) ** 2;
      const b = Math.floor(ahead / BIN);
      solid[b][k] += a;
      (y > 1.3 ? high : low)[b][k] += a;
    }
  const sum = (g: Float32Array[], b0: number, b1: number, x0: number, x1: number) => {
    let n = 0;
    for (let b = Math.max(0, b0); b < Math.min(BINS, b1); b++) for (let k = Math.max(0, colOf(x0)); k <= Math.min(COLS - 1, colOf(x1 - 1e-6)); k++) n += g[b][k];
    return n;
  };
  /** Open stretches across the hallway at one distance, in metres. */
  const gaps = (b: number): [number, number][] => {
    const out: [number, number][] = [];
    let from = -1;
    for (let k = 0; k <= COLS; k++) {
      const blocked = k === COLS || solid[b][k] + (solid[b + 1]?.[k] ?? 0) + (solid[b + 2]?.[k] ?? 0) > 0.0045;
      if (!blocked && from < 0) from = k;
      if (blocked && from >= 0) {
        out.push([(from - COLS / 2) * COL, (k - COLS / 2) * COL]);
        from = -1;
      }
    }
    return out;
  };

  let lane = 0;
  let centre = Infinity;
  let open: Side | null = null;
  let doors = 0.3;
  for (let b = 3; b < BINS - 2; b++) {
    if (sum(solid, b, b + 3, lane - BODY, lane + BODY) < 0.012) continue;
    const list = gaps(b).filter(([x0, x1]) => x1 - x0 >= BODY * 2);
    let move = Infinity;
    for (const [x0, x1] of list) {
      const want = clamp(lane, x0 + BODY, x1 - BODY) - lane;
      if (Math.abs(want) < Math.abs(move)) move = want;
    }
    // Walls drift across gradually. Doorways and tight spots have two sides close together.
    const tight = list.some(([x0, x1]) => x1 - x0 < 1.15 && lane + move >= x0 + BODY - 1e-6 && lane + move <= x1 - BODY + 1e-6);
    if (Math.abs(move) <= 0.055 || (tight && Math.abs(move) <= doors)) {
      if (Math.abs(move) > 0.055) doors -= Math.abs(move);
      lane += move;
      continue;
    }
    centre = (b + 0.5) * BIN;
    // Is there room to step round it, here and for a little way past?
    const room = (side: -1 | 1) => {
      for (let s = 0.3; s <= 1; s += 0.05) if (sum(solid, b - 3, b + 6, lane + side * s - 0.28, lane + side * s + 0.28) < 0.012) return s;
      return Infinity;
    };
    const [l, r] = [room(-1), room(1)];
    open = l === Infinity && r === Infinity ? null : l <= r ? "left" : "right";
    break;
  }

  const first = (x0: number, x1: number) => {
    for (let b = 0; b < BINS - 2; b++) if (sum(solid, b, b + 3, x0, x1) >= 0.05) return (b + 0.5) * BIN;
    return Infinity;
  };
  let head = Infinity;
  for (let b = 3; b < BINS - 2; b++)
    if (sum(high, b, b + 3, -BODY, BODY) >= 0.018) {
      head = (b + 0.5) * BIN;
      // Something standing under it means it is just a tall thing.
      if (sum(low, b - 3, b + 5, -BODY, BODY) > 0.025) head = Infinity;
      break;
    }
  let wall = false;
  if (centre < Infinity) {
    const b = Math.floor(centre / BIN);
    // A wall fills the lane from low to high.
    wall = sum(solid, b, b + 6, lane - LANE, lane + LANE) > 0.62 && sum(high, b, b + 6, lane - LANE, lane + LANE) > 0.18;
  }
  return { left: first(-LANE * 3, -LANE), centre, right: first(LANE, LANE * 3), head, wall, open };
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
export const openSide = (way: Way): Side | null => way.open ?? null;
