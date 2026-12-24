/**
 * Works out where in a mapped home someone is, which floor they are on and
 * which way they face, without being told where they started.
 *
 * Like the Follower, it keeps many guesses and lets the evidence thin them out:
 * steps move every guess, the compass and the walls favour the ones facing the
 * right way, and the camera favours the ones standing where the view fits.
 */
import type { Fix } from "./follower";
import { clamp, gaussian, rng, wrap } from "./math";
import { compare } from "./place";
import { HOME_STRIDE, TREAD, type House } from "./types";
import { square } from "./walls";

const COUNT = 900;
const CELL = 0.5;
const HEAT = 0.1;
/** What a guess scores where nobody has looked this way before: neither proof nor disproof. */
const UNKNOWN = 0.3;

export type Position = {
  x: number;
  y: number;
  z: number;
  /** Heading on the map, radians clockwise from its top. */
  yaw: number;
  sure: number;
  match: number;
  /** Nearest remembered view. */
  node: number;
  onStairs: boolean;
};

export type Sense = { place: Float32Array; yaw: number; compass: number | null; wall: { angle: number; sure: number } | null };

export class Locator {
  private x = new Float32Array(COUNT);
  private z = new Float32Array(COUNT);
  /** The view each guess stands nearest to; it carries the floor and the height. */
  private node = new Int32Array(COUNT);
  /** Map heading minus phone heading. */
  private turn = new Float32Array(COUNT);
  private pace = new Float32Array(COUNT);
  private weight = new Float32Array(COUNT).fill(1 / COUNT);
  private grid = new Map<number, number[]>();
  private random: () => number;
  private g: () => number;
  private familiar = 0.4;
  private taken = 0;
  private begun = false;
  at: Position = { x: 0, y: 0, z: 0, yaw: 0, sure: 0, match: 0, node: 0, onStairs: false };

  /** `start` is the view they say they are standing at, if they know. */
  constructor(
    readonly house: House,
    { start = null, seed = 1 }: { start?: number | null; seed?: number } = {},
  ) {
    this.random = rng(seed);
    this.g = gaussian(this.random);
    for (let i = 0; i < house.x.length; i++) {
      const [cx, cz] = [Math.round(house.x[i] / CELL), Math.round(house.z[i] / CELL)];
      for (let a = -2; a <= 2; a++)
        for (let b = -2; b <= 2; b++) {
          const k = key(cx + a, cz + b);
          const list = this.grid.get(k);
          if (list) list.push(i);
          else this.grid.set(k, [i]);
        }
    }
    for (let i = 0; i < COUNT; i++) {
      // A few guesses cover the rest of the house, in case the start was wrong.
      const known = start !== null && i % 5 !== 0;
      this.put(i, known ? start : Math.floor(this.random() * house.x.length), known ? 0.5 : 0.25);
      this.pace[i] = clamp(1 + this.g() * 0.15, 0.6, 1.5);
    }
  }

  private put(i: number, node: number, spread: number) {
    const { house } = this;
    this.x[i] = house.x[node] + this.g() * spread;
    this.z[i] = house.z[node] + this.g() * spread;
    this.node[i] = node;
  }

  /** The nearest view on the same floor, and how far off it is. */
  private near(x: number, z: number, y: number): [number, number] {
    const { house } = this;
    let best = Infinity;
    let at = -1;
    for (const k of this.grid.get(key(Math.round(x / CELL), Math.round(z / CELL))) ?? []) {
      if (Math.abs(house.y[k] - y) > 0.5) continue;
      const d = (house.x[k] - x) ** 2 + (house.z[k] - z) ** 2;
      if (d < best) [best, at] = [d, k];
    }
    return [at, Math.sqrt(best)];
  }

  /** The phone turned to `yaw` while its owner took `n` steps. */
  step(n: number, yaw: number) {
    if (!this.begun || n <= 0) return;
    this.taken += n;
    const { house } = this;
    const drift = 0.012 * Math.sqrt(n);
    for (let i = 0; i < COUNT; i++) {
      const stairs = house.onStairs[this.node[i]];
      const d = n * (stairs ? TREAD * (1 + this.g() * 0.05) : HOME_STRIDE * this.pace[i]);
      const h = yaw + this.turn[i];
      this.turn[i] += this.g() * drift;
      this.x[i] += Math.sin(h) * d + this.g() * 0.07 * Math.sqrt(n);
      this.z[i] -= Math.cos(h) * d - this.g() * 0.07 * Math.sqrt(n);
      const [k, off] = this.near(this.x[i], this.z[i], house.y[this.node[i]]);
      if (k < 0) {
        this.weight[i] *= Math.pow(0.05, n);
        continue;
      }
      this.node[i] = k;
      // Rooms are wider than the one path walked through them, but nobody walks through walls for long.
      const slack = house.onStairs[k] ? 0.3 : 0.55;
      if (off > slack) this.weight[i] *= Math.exp(-(((off - slack) / 0.45) ** 2) * n);
    }
  }

  see(sense: Sense): Position {
    const { house } = this;
    const { yaw, compass, wall } = sense;
    const alike = compare(sense.place, house);
    if (!this.begun) {
      this.begun = true;
      for (let i = 0; i < COUNT; i++) this.turn[i] = wrap(this.guess(this.node[i], compass, yaw) - yaw);
    }
    let match = -1;
    for (const a of alike) match = Math.max(match, a);
    // Best view near each spot, for each of eight headings, worked out once per look.
    const memo = new Map<number, number>();
    const fit = (i: number) => {
      const h = yaw + this.turn[i];
      const sector = Math.round((wrap(h) / (2 * Math.PI)) * 16 + 16) % 16;
      const [cx, cz] = [Math.round(this.x[i] / 0.25), Math.round(this.z[i] / 0.25)];
      const id = ((cx + 2048) * 4096 + cz + 2048) * 16 * 64 + sector * 64 + Math.round(house.y[this.node[i]] * 4 + 32);
      const had = memo.get(id);
      if (had !== undefined) return had;
      const facing = (sector / 16) * 2 * Math.PI;
      let best = -1;
      for (const k of this.grid.get(key(Math.round((cx * 0.25) / CELL), Math.round((cz * 0.25) / CELL))) ?? []) {
        if (Math.abs(house.y[k] - house.y[this.node[i]]) > 0.5) continue;
        const d = Math.hypot(house.x[k] - cx * 0.25, house.z[k] - cz * 0.25);
        const a = Math.abs(wrap(house.yaw[k] - facing));
        if (d > 0.8 || a > 0.65) continue;
        best = Math.max(best, alike[k] - Math.max(0, d - 0.25) * 0.15 - Math.max(0, a - 0.2) * 0.2);
      }
      memo.set(id, best);
      return best;
    };
    let total = 0;
    for (let i = 0; i < COUNT; i++) {
      const f = fit(i);
      let w = Math.exp(((f < -0.9 ? UNKNOWN : f) - match) / HEAT) + 0.02;
      const h = yaw + this.turn[i];
      if (wall && wall.sure > 0.4 && house.square) w *= Math.pow(0.15 + Math.exp(-((square(wall.angle + h) / 0.16) ** 2) / 2), 0.5);
      if (compass !== null && house.north !== null) {
        const bend = house.bend[this.node[i]];
        w *= Math.pow(0.1 + Math.exp(-((wrap(compass - h - house.north - (Number.isNaN(bend) ? 0 : bend)) / 0.45) ** 2) / 2), 0.25);
      }
      total += this.weight[i] *= w;
    }
    if (!(total > 0)) {
      this.weight.fill(1 / COUNT);
      total = 1;
    }
    let spread = 0;
    for (let i = 0; i < COUNT; i++) {
      this.weight[i] /= total;
      spread += this.weight[i] ** 2;
    }
    this.at = this.summarise(yaw, match, fit);
    if (1 / spread < COUNT * 0.5) this.resample(alike, match, yaw, compass);
    return this.at;
  }

  /** Which way someone standing here is probably facing. */
  private guess(node: number, compass: number | null, yaw: number): number {
    const { house } = this;
    if (compass !== null && house.north !== null) return compass - house.north - (Number.isNaN(house.bend[node]) ? 0 : house.bend[node]) + this.g() * 0.35;
    // With no compass, either as it was faced when mapped, or any way at all.
    return this.random() < 0.6 ? house.yaw[node] + this.g() * 0.2 : yaw + this.random() * 2 * Math.PI;
  }

  private summarise(yaw: number, match: number, fit: (i: number) => number): Position {
    const { house } = this;
    const mass = new Map<number, number>();
    const cell = (i: number, a = 0, b = 0) => (key(Math.round(this.x[i] / 0.6) + a, Math.round(this.z[i] / 0.6) + b) + 0.5) * 64 + Math.round(house.y[this.node[i]] / 1.2);
    for (let i = 0; i < COUNT; i++) mass.set(cell(i), (mass.get(cell(i)) ?? 0) + this.weight[i]);
    let lead = 0;
    for (let i = 1; i < COUNT; i++) if (mass.get(cell(i))! > mass.get(cell(lead))! + 1e-9) lead = i;
    // Centre on the heaviest spot, then gather everything within reach of it.
    let [cx, cz, cy] = [this.x[lead], this.z[lead], house.y[this.node[lead]]];
    let [n, c, s, seen] = [0, 0, 0, 0];
    for (const reach of [0.9, 1.1]) {
      let [x, z, y] = [0, 0, 0];
      [n, c, s, seen] = [0, 0, 0, 0];
      for (let i = 0; i < COUNT; i++) {
        const w = this.weight[i];
        const h = house.y[this.node[i]];
        if (Math.hypot(this.x[i] - cx, this.z[i] - cz) > reach || Math.abs(h - cy) > 0.9) continue;
        n += w;
        x += this.x[i] * w;
        z += this.z[i] * w;
        y += h * w;
        c += Math.cos(yaw + this.turn[i]) * w;
        s += Math.sin(yaw + this.turn[i]) * w;
      }
      if (n) [cx, cz, cy] = [x / n, z / n, y / n];
    }
    const heading = Math.atan2(s, c);
    let best = -1;
    for (let i = 0; i < COUNT; i += 3) if (Math.hypot(this.x[i] - cx, this.z[i] - cz) < 0.7) best = Math.max(best, fit(i));
    seen = best;
    // A view that fits builds trust, one that doesn't loses it, and a direction never looked in before slowly wears it down.
    this.familiar += seen < -0.9 ? (0.55 - this.familiar) * 0.02 : (clamp((seen - 0.12) / 0.26, 0, 1) - this.familiar) * 0.18;
    // Guesses that face different ways do not agree, wherever they stand.
    const agree = n ? Math.hypot(c, s) / n : 0;
    const sure = clamp(n * clamp((agree - 0.5) * 2.2, 0, 1), 0, 1) * this.familiar;
    const [node] = this.near(cx, cz, cy);
    const k = node < 0 ? this.node[lead] : node;
    return { x: cx, y: cy, z: cz, yaw: heading, sure, match, node: k, onStairs: house.onStairs[k] === 1 };
  }

  private resample(alike: Float32Array, match: number, yaw: number, compass: number | null) {
    const old = { x: this.x.slice(), z: this.z.slice(), node: this.node.slice(), turn: this.turn.slice(), pace: this.pace.slice() };
    let u = this.random() / COUNT;
    let sum = this.weight[0];
    let j = 0;
    for (let i = 0; i < COUNT; i++, u += 1 / COUNT) {
      while (u > sum && j < COUNT - 1) sum += this.weight[++j];
      this.x[i] = old.x[j] + this.g() * 0.04;
      this.z[i] = old.z[j] + this.g() * 0.04;
      this.node[i] = old.node[j];
      this.turn[i] = old.turn[j] + this.g() * 0.015;
      this.pace[i] = clamp(old.pace[j] + this.g() * 0.012, 0.6, 1.5);
    }
    // A few guesses jump to other views that look right, so a wrong start or being moved is recoverable.
    const jumps = Math.round(COUNT * (this.at.sure > 0.5 ? 0.015 : 0.05));
    for (let k = 0; k < jumps; k++) {
      let node = 0;
      for (let tries = 0; tries < 30; tries++) {
        node = Math.floor(this.random() * alike.length);
        if (this.random() < Math.exp((alike[node] - match) / HEAT)) break;
      }
      // Reject lookalikes that would mean facing somewhere the compass says is wrong.
      const facing = this.house.yaw[node] + this.g() * 0.08;
      if (compass !== null && Math.abs(wrap(facing - this.guess(node, compass, yaw))) > 1.3) continue;
      const i = Math.floor(this.random() * COUNT);
      this.put(i, node, 0.15);
      this.turn[i] = wrap(facing - yaw);
    }
    this.weight.fill(1 / COUNT);
  }

  /** Their step compared with the mapper's, learned over the first thirty. */
  get paceRatio() {
    let p = 0;
    for (let i = 0; i < COUNT; i++) p += this.pace[i] * this.weight[i];
    return 1 + (p - 1) * Math.min(1, this.taken / 30);
  }
  get fix(): Fix {
    return { s: 0, sure: this.at.sure, match: this.at.match };
  }
}

const key = (a: number, b: number) => (a + 2048) * 4096 + b + 2048;
