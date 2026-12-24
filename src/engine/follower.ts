/**
 * Works out how far along a remembered route the traveller is.
 *
 * It keeps many guesses at once. Each step moves every guess forward by a
 * slightly different amount; each camera view then favours the guesses standing
 * where the view fits. When the guesses bunch together, we know where we are.
 * When they scatter, we say so instead of guessing.
 */
import { compare } from "./place";
import { clamp, gaussian, rng, wrap } from "./math";
import { STRIDE, type Route } from "./types";

const COUNT = 700;
const CELL = 0.25;
/** How sharply a better-looking match wins. */
const HEAT = 0.075;

export type Fix = {
  /** Metres from the start. */
  s: number;
  /** 0-1: share of guesses that agree, scaled by how familiar the view looks. */
  sure: number;
  /** Best similarity to anywhere on the route. */
  match: number;
};

export class Follower {
  private s = new Float32Array(COUNT);
  private pace = new Float32Array(COUNT);
  private weight = new Float32Array(COUNT).fill(1 / COUNT);
  private random: () => number;
  private g: () => number;
  private cells: number;
  private familiar = 0.5;
  private taken = 0;
  fix: Fix = { s: 0, sure: 0, match: 0 };

  constructor(
    private route: Pick<Route, "s" | "places" | "mean" | "length">,
    { from = "start", seed = 1 }: { from?: "start" | "anywhere"; seed?: number } = {},
  ) {
    this.random = rng(seed);
    this.g = gaussian(this.random);
    this.cells = Math.max(2, Math.ceil(route.length / CELL) + 1);
    for (let i = 0; i < COUNT; i++) {
      // Most people start at the start, but a few guesses cover the rest just in case.
      const anywhere = from === "anywhere" || i % 6 === 0;
      this.s[i] = anywhere ? this.random() * route.length : Math.abs(this.g()) * 0.8;
      this.pace[i] = clamp(1 + this.g() * 0.16, 0.5, 1.6);
    }
  }

  /** The traveller took `n` steps (fractions are fine). */
  step(n: number) {
    this.taken += Math.abs(n);
    for (let i = 0; i < COUNT; i++) {
      this.s[i] = clamp(this.s[i] + n * STRIDE * this.pace[i] + this.g() * 0.09 * Math.sqrt(Math.abs(n)), 0, this.route.length);
    }
  }

  see(place: Float32Array): Fix {
    const sims = compare(place, this.route);
    let match = -1;
    const cells = new Float32Array(this.cells).fill(-1);
    for (let k = 0; k < sims.length; k++) {
      match = Math.max(match, sims[k]);
      const c = Math.round(this.route.s[k] / CELL);
      for (let d = -1; d <= 1; d++) {
        const i = c + d;
        if (i >= 0 && i < this.cells) cells[i] = Math.max(cells[i], sims[k] - Math.abs(d) * 0.02);
      }
    }
    // Fill cells with no keyframe from their neighbours.
    for (let i = 1; i < this.cells; i++) if (cells[i] < -0.99) cells[i] = cells[i - 1] - 0.03;
    for (let i = this.cells - 2; i >= 0; i--) if (cells[i] < -0.99) cells[i] = cells[i + 1] - 0.03;

    let total = 0;
    for (let i = 0; i < COUNT; i++) {
      const sim = cells[clamp(Math.round(this.s[i] / CELL), 0, this.cells - 1)];
      // The floor keeps one odd frame, such as a passer-by, from wiping out good guesses.
      this.weight[i] *= Math.exp((sim - match) / HEAT) + 0.02;
      total += this.weight[i];
    }
    let spread = 0;
    for (let i = 0; i < COUNT; i++) {
      this.weight[i] /= total;
      spread += this.weight[i] ** 2;
    }
    this.fix = this.summarise(match);
    if (1 / spread < COUNT * 0.55) this.resample(cells, match);
    return this.fix;
  }

  private summarise(match: number): Fix {
    const mass = new Float32Array(this.cells);
    for (let i = 0; i < COUNT; i++) mass[clamp(Math.round(this.s[i] / CELL), 0, this.cells - 1)] += this.weight[i];
    const reach = Math.round(1.5 / CELL);
    let best = 0;
    let at = 0;
    let run = 0;
    for (let i = 0; i < this.cells + reach; i++) {
      if (i < this.cells) run += mass[i];
      if (i - 2 * reach - 1 >= 0) run -= mass[i - 2 * reach - 1];
      if (run > best + 1e-6) {
        best = run;
        at = i - reach;
      }
    }
    let s = 0;
    let n = 0;
    for (let i = 0; i < COUNT; i++)
      if (Math.abs(this.s[i] / CELL - at) <= reach + 0.5) {
        s += this.s[i] * this.weight[i];
        n += this.weight[i];
      }
    // A view that looks like nowhere on the route is worth less, however neatly the guesses agree.
    this.familiar += (clamp((match - 0.22) / 0.26, 0, 1) - this.familiar) * 0.3;
    return { s: n ? s / n : this.fix.s, sure: clamp(best, 0, 1) * this.familiar, match };
  }

  private resample(cells: Float32Array, match: number) {
    const s = new Float32Array(COUNT);
    const pace = new Float32Array(COUNT);
    const fresh = Math.round(COUNT * 0.04);
    let u = this.random() / COUNT;
    let sum = this.weight[0];
    let j = 0;
    for (let i = 0; i < COUNT; i++, u += 1 / COUNT) {
      while (u > sum && j < COUNT - 1) sum += this.weight[++j];
      s[i] = clamp(this.s[j] + this.g() * 0.05, 0, this.route.length);
      pace[i] = clamp(this.pace[j] + this.g() * 0.012, 0.5, 1.6);
    }
    // A few guesses jump to other places that look right, so being moved is recoverable.
    for (let k = 0; k < fresh; k++) {
      let c = 0;
      for (let tries = 0; tries < 24; tries++) {
        c = Math.floor(this.random() * this.cells);
        if (this.random() < Math.exp((cells[c] - match) / HEAT)) break;
      }
      const i = Math.floor(this.random() * COUNT);
      s[i] = clamp(c * CELL, 0, this.route.length);
    }
    this.s = s;
    this.pace = pace;
    this.weight.fill(1 / COUNT);
  }

  /** Traveller's step compared with the person who recorded the route. Assumed equal at first, then learned over the first thirty steps. */
  get paceRatio() {
    let p = 0;
    for (let i = 0; i < COUNT; i++) p += this.pace[i] * this.weight[i];
    return 1 + (p - 1) * Math.min(1, this.taken / 30);
  }
}

/** Heading the route had at a given distance. */
export function yawAt(route: Pick<Route, "s" | "yaw">, s: number): number {
  let x = 0;
  let y = 0;
  let n = 0;
  for (let k = 0; k < route.s.length; k++) {
    const d = Math.abs(route.s[k] - s);
    if (d > 0.75) continue;
    const w = 1 - d / 0.8;
    x += Math.cos(route.yaw[k]) * w;
    y += Math.sin(route.yaw[k]) * w;
    n += w;
  }
  if (n) return Math.atan2(y, x);
  let best = 0;
  for (let k = 1; k < route.s.length; k++) if (Math.abs(route.s[k] - s) < Math.abs(route.s[best] - s)) best = k;
  return route.yaw[best] ?? 0;
}

/** Lines up the phone's compass-free heading with the recorded one, and absorbs slow drift. */
export class Bearing {
  private offset: number | null = null;
  /** Radians the traveller points away from the route; positive means too far right. */
  off = 0;
  update(yaw: number, expected: number, sure: number) {
    if (this.offset === null) this.offset = wrap(yaw - expected);
    const off = wrap(yaw - expected - this.offset);
    if (sure > 0.6 && Math.abs(off) < 0.6) this.offset = wrap(this.offset + off * 0.03);
    this.off = off;
    return off;
  }
  reset() {
    this.offset = null;
  }
}
