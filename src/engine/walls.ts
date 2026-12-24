/**
 * Upright surfaces in view: which way they run, and where they are.
 *
 * Rooms are mostly built square, so the walls give a heading that does not
 * drift, whatever the compass is doing. It only repeats every quarter turn, and
 * the compass or the last known heading is good enough to pick which one.
 */
import { wrap } from "./math";
import { TAN, VIEW } from "./types";
import type { Hold } from "./space";

const { w: W, h: H } = VIEW;
const BINS = 45;
const QUARTER = Math.PI / 2;
/** Numbers per patch: right, up from the phone, ahead (all in model units), and the way the surface faces, always towards the phone. */
export const PATCH = 4;

/** An angle within a quarter turn, from -45 to 45 degrees. */
export const square = (a: number) => wrap(a * 4) / 4;

/** Small upright pieces of surface, from the raw depth. Floors and ceilings are left out. */
export function uprights(depth: Float32Array, hold: Hold): Float32Array {
  const out: number[] = [];
  const [ct, st] = [Math.cos(hold.tilt), Math.sin(hold.tilt)];
  const [cr, sr] = [Math.cos(hold.roll ?? 0), Math.sin(hold.roll ?? 0)];
  const at = (c: number, r: number): [number, number, number] => {
    const z = depth[r * W + c];
    const u0 = (((c + 0.5) / W) * 2 - 1) * TAN * (W / H);
    const v0 = (((r + 0.5) / H) * 2 - 1) * TAN;
    const u = u0 * cr + v0 * sr;
    const v = v0 * cr - u0 * sr;
    return [z * u, z * (-st - v * ct), z * (ct - v * st)];
  };
  const G = 7;
  for (let r = 12; r < H - G - 12; r += 6)
    for (let c = 8; c < W - G - 8; c += 6) {
      const z = depth[r * W + c];
      // A jump in distance is the edge of something, not its face.
      if (Math.abs(depth[r * W + c + G] - z) > z * 0.16 || Math.abs(depth[(r + G) * W + c] - z) > z * 0.16) continue;
      const p = at(c, r);
      const a = at(c + G, r);
      const b = at(c, r + G);
      const [ax, ay, az] = [a[0] - p[0], a[1] - p[1], a[2] - p[2]];
      const [bx, by, bz] = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
      const [nx, ny, nz] = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
      if (Math.abs(ny) > Math.hypot(nx, nz) * 0.3) continue;
      const towards = nx * p[0] + nz * p[2] > 0 ? -1 : 1;
      out.push(p[0], p[1], p[2], Math.atan2(nx * towards, nz * towards));
    }
  return Float32Array.from(out);
}

const POSSIBLE = Math.ceil((H - 31) / 6) * Math.ceil((W - 23) / 6);

/** Radians the camera is turned from the nearest wall direction, and how strongly the walls agree (0-1). */
export function wallAngle(patches: Float32Array): { angle: number; sure: number } | null {
  const n = patches.length / PATCH;
  if (n < POSSIBLE * 0.08) return null;
  const mass = new Float32Array(BINS);
  const angles = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    angles[i] = square(patches[i * PATCH + 3]);
    mass[Math.min(BINS - 1, Math.floor(((angles[i] + QUARTER / 2) / QUARTER) * BINS))]++;
  }
  let [best, top] = [0, 0];
  for (let i = 0; i < BINS; i++) {
    let m = 0;
    for (let k = -2; k <= 2; k++) m += mass[(i + k + BINS) % BINS] * (3 - Math.abs(k));
    if (m > top) [top, best] = [m, i];
  }
  let angle = ((best + 0.5) / BINS) * QUARTER - QUARTER / 2;
  let near = 0;
  for (const reach of [0.16, 0.1]) {
    let sum = 0;
    near = 0;
    for (const a of angles) {
      const d = square(a - angle);
      if (Math.abs(d) >= reach) continue;
      sum += d;
      near++;
    }
    angle = square(angle + sum / Math.max(1, near));
  }
  return { angle, sure: near / n };
}

/** Turns the phone's own heading, which drifts, into one that stays lined up with the walls. */
export class Square {
  private offset = 0;
  private locked = false;
  private hits = 0;
  private tries = 0;
  update(yaw: number, wall: { angle: number; sure: number } | null): number {
    if (wall && wall.sure > SURE) {
      const off = square(wall.angle + yaw + this.offset);
      if (!this.locked) {
        this.offset = wrap(this.offset - off);
        this.locked = true;
      } else {
        this.tries++;
        if (Math.abs(off) < 0.24) {
          this.hits++;
          this.offset = wrap(this.offset - off * 0.1);
        }
      }
    }
    return wrap(yaw + this.offset);
  }
  /** False in buildings with walls at odd angles, where this should not be relied on. */
  get works() {
    return this.locked && (this.tries < 10 || this.hits / this.tries > 0.6);
  }
}
/** Walls have to agree this well before they are used to steer by. */
export const SURE = 0.45;
