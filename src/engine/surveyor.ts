/**
 * Turns one walk through a home into a map of it.
 *
 * Counting steps and turns gives a rough path that slowly goes wrong. Three
 * things pull it straight again once the walk is over: walls run square, a
 * staircase is the same staircase going up and coming down, and a hallway
 * measured twice has its walls in the same place both times.
 *
 * Looking alike is not enough to join two places. Homes repeat themselves: in
 * the practice house most of the best lookalikes are different rooms. So a
 * lookalike only counts where the path already says it could be the same spot.
 */
import { compare, packPlaces } from "./place";
import { median, wrap } from "./math";
import { cm, dots } from "./recorder";
import { settle, type Tie } from "./solve";
import type { Hold } from "./space";
import { HOME_STRIDE, RISE, TREAD, type House, type Sight, type Spot } from "./types";
import { PATCH, square, Square, SURE, uprights, wallAngle } from "./walls";

/** A piece of wall on a map lined up with the walls: it faces east, west, south or north. */
type Wall = { x: number; y: number; z: number; face: 0 | 1 | 2 | 3 };
const EAST_WEST = [0, 1] as const;
const NORTH_SOUTH = [2, 3] as const;

/** One remembered view, and what was measured from it. */
type View = {
  /** index into the trail */
  at: number;
  yaw: number;
  place: Float32Array;
  compass: number | null;
  /** Upright patches in metres, as the camera saw them. */
  patches: Float32Array;
  dots: [number, number, number, number][];
};
/** One camera look: how far the feet had gone and which way they faced. */
type Tick = { steps: number; yaw: number; /** what the walls say the heading is off by */ wall: number | null; /** 1 going up, -1 going down */ stairs: -1 | 0 | 1 };

export type Progress = { steps: number; floors: number; spots: { id: string; name: string }[]; stairs: -1 | 0 | 1; views: number };

export class Surveyor {
  private trail: Tick[] = [];
  private views: View[] = [];
  private square = new Square();
  private going: -1 | 0 | 1 = 0;
  private spots: { id: string; name: string; view: number }[] = [];
  private same: [number, number][] = [];
  private first = 0;
  private lastLook = -Infinity;
  private drawn = { steps: -Infinity, yaw: 0 };
  /** Heading on the map at the latest look. */
  yaw = 0;

  /** Feed every camera look, with the sensors as they were at that moment. */
  add(sight: Sight, now: { steps: number; yaw: number; compass: number | null; scale: number; hold: Hold; /** the scale came from floor in view just now */ sharp: boolean }) {
    const { steps, scale, hold } = now;
    if (!this.trail.length) this.first = steps;
    const patches = uprights(sight.depth, hold);
    const wall = wallAngle(patches);
    this.yaw = this.square.update(now.yaw, wall);
    this.trail.push({ steps: steps - this.first, yaw: this.yaw, wall: wall && wall.sure > SURE ? square(wall.angle + this.yaw) : null, stairs: this.going });
    const last = this.views.at(-1);
    const gap = last ? steps - this.first - this.trail[last.at].steps : Infinity;
    if (last && gap < 0.5 && Math.abs(wrap(this.yaw - last.yaw)) < 0.2 && sight.at - this.lastLook < 4000) return false;
    this.lastLook = sight.at;
    const near: number[][] = [];
    if (now.sharp && !this.going)
      for (let i = 0; i < patches.length; i += PATCH) {
        const [right, up, ahead] = [patches[i] * scale, hold.height + patches[i + 1] * scale, patches[i + 2] * scale];
        if (up > 0.3 && up < 2 && Math.hypot(right, ahead) < 3) near.push([right, up, ahead, patches[i + 3]]);
      }
    // Dots are only for the picture, so one look per step is plenty.
    const draw = steps - this.drawn.steps >= 1 || Math.abs(wrap(this.yaw - this.drawn.yaw)) > 0.5;
    if (draw) this.drawn = { steps, yaw: this.yaw };
    this.views.push({
      at: this.trail.length - 1,
      yaw: this.yaw,
      place: sight.place,
      compass: now.compass,
      patches: Float32Array.from(thin(near, 110).flat()),
      dots: draw ? dots(sight, this.yaw, scale, hold, 420) : [],
    });
    return true;
  }

  /** Call with the way they go, and with 0 on reaching the next floor. `from` is the step count it began at, when that is only known later. */
  stairs(way: -1 | 0 | 1, from = Infinity) {
    this.going = way;
    for (let i = this.trail.length - 1; i >= 0 && this.trail[i].steps >= from - this.first; i--) this.trail[i].stairs = way;
  }
  /** The latest view, to name once there is time to type. */
  get here() {
    return Math.max(0, this.views.length - 1);
  }
  name(name: string, view = this.here): Spot {
    const spot = { id: Math.random().toString(36).slice(2, 9), name, view };
    this.spots.push(spot);
    return { id: spot.id, name, node: spot.view };
  }
  /** "I'm back at the front door": the surest way to pull the map straight. */
  back(id: string) {
    const spot = this.spots.find((s) => s.id === id);
    if (spot && this.here !== spot.view) this.same.push([spot.view, this.here]);
    return spot?.name ?? null;
  }

  get progress(): Progress {
    let [level, before] = [0, 0 as -1 | 0 | 1];
    const seen = new Set([0]);
    for (const t of this.trail) {
      if (before && !t.stairs) seen.add((level += before));
      before = t.stairs;
    }
    return { steps: Math.round(this.trail.at(-1)?.steps ?? 0), floors: seen.size, spots: this.spots.map(({ id, name }) => ({ id, name })), stairs: this.going, views: this.views.length };
  }

  /** With the whole walk to look at, headings can be corrected from the walls seen after as well as before. */
  private straighten() {
    const { trail, views } = this;
    if (!this.square.works) return;
    // Point 0 is "no correction"; point i + 1 is the correction at look i.
    const ties: Tie[] = trail.flatMap((t, i): Tie[] => [
      ...(i ? [{ a: i, b: i + 1, d: 0, w: 1 / 0.004 ** 2 }] : []),
      ...(t.wall !== null && Math.abs(t.wall) < 0.24 ? [{ a: 0, b: i + 1, d: -t.wall, w: 1 / 0.06 ** 2 }] : []),
    ]);
    const fix = settle(new Float64Array(trail.length + 1), ties, 1500);
    trail.forEach((t, i) => (t.yaw = wrap(t.yaw + fix[i + 1])));
    for (const v of views) v.yaw = trail[v.at].yaw;
  }

  /** Where every look was taken from, by steps and headings alone. */
  private reckon() {
    const { trail } = this;
    const n = trail.length;
    const still = new Uint8Array(n);
    // Turning right round in a few steps means turning on the spot: those steps went nowhere.
    for (let i = 0, j = 0; i < n; i++) {
      j = Math.max(j, i);
      let turned = 0;
      let k = i;
      while (k < n - 1 && trail[k + 1].steps - trail[i].steps < 5 && !trail[k].stairs) {
        turned += wrap(trail[k + 1].yaw - trail[k].yaw);
        k++;
        if (Math.abs(turned) > 2.5) break;
      }
      if (Math.abs(turned) > 2.5) for (let q = i + 1; q <= k; q++) if (Math.abs(wrap(trail[q].yaw - trail[q - 1].yaw)) > 0.08) still[q] = 1;
    }
    const x = new Float64Array(n);
    const z = new Float64Array(n);
    const far = new Float64Array(n);
    const level = new Int8Array(n);
    const climb = new Float64Array(n);
    let [from, up] = [0, 0];
    const flights: { first: number; last: number; way: number; steps: number }[] = [];
    for (let i = 1; i < n; i++) {
      const { stairs, yaw } = trail[i];
      const took = Math.max(0, trail[i].steps - trail[i - 1].steps);
      const d = still[i] ? 0 : took * (stairs ? TREAD : HOME_STRIDE);
      x[i] = x[i - 1] + Math.sin(yaw) * d;
      z[i] = z[i - 1] - Math.cos(yaw) * d;
      far[i] = far[i - 1] + d;
      if (stairs && !trail[i - 1].stairs) from = i - 1;
      if (!stairs && trail[i - 1].stairs) {
        const way = trail[i - 1].stairs;
        flights.push({ first: from, last: i - 1, way, steps: trail[i - 1].steps - trail[from].steps });
        up += way;
      }
      level[i] = up;
    }
    // Someone who stopped on the stairs still gets a floor to stand on.
    if (trail[n - 1]?.stairs) flights.push({ first: from, last: n - 1, way: trail[n - 1].stairs, steps: trail[n - 1].steps - trail[from].steps });
    // Each floor's height is the average of every climb between it and the next.
    const rises = new Map<number, number[]>();
    for (const f of flights) {
      const low = Math.min(level[f.first], level[f.first] + f.way);
      rises.set(low, [...(rises.get(low) ?? []), Math.max(2, f.steps) * RISE]);
    }
    const heights = new Map([[0, 0]]);
    for (let l = 0; rises.has(l); l++) heights.set(l + 1, heights.get(l)! + mean(rises.get(l)!));
    for (let l = -1; rises.has(l); l--) heights.set(l, heights.get(l + 1)! - mean(rises.get(l)!));
    for (let i = 0; i < n; i++) climb[i] = heights.get(level[i]) ?? 0;
    for (const f of flights) {
      const [a, b] = [heights.get(level[f.first])!, heights.get(level[f.first] + f.way)!];
      for (let i = f.first; i <= f.last; i++) climb[i] = a + (b - a) * ((trail[i].steps - trail[f.first].steps) / Math.max(0.01, f.steps));
    }
    return { x, z, far, level, climb, flights, heights };
  }

  finish(name: string, practice = false): House {
    const { views, trail } = this;
    const n = views.length;
    if (n < 12 || (trail.at(-1)?.steps ?? 0) < 12) throw new Error("That walk was too short to make a map. Walk through at least two rooms.");
    if (!this.spots.length) throw new Error("Name at least one room, so Wander has somewhere to take you.");
    this.straighten();
    const path = this.reckon();
    const walls = views.map(wallsOf);
    const at = views.map((v) => v.at);
    const pick = (a: ArrayLike<number>) => Float64Array.from(at, (i) => a[i]);
    const far = pick(path.far);
    const level = Int8Array.from(at, (i) => path.level[i]);
    const y = pick(path.climb);
    const onStairs = Uint8Array.from(at, (i) => (trail[i].stairs ? 1 : 0));
    const { mean: average, places } = packPlaces(views.map((v) => v.place));

    /* ---- what we know about where views are, compared with each other */
    const base = { x: [] as Tie[], z: [] as Tie[] };
    const [x0, z0] = [pick(path.x), pick(path.z)];
    const tie = (into: typeof base, a: number, b: number, dx: number, dz: number, w: number) => {
      into.x.push({ a, b, d: dx, w });
      into.z.push({ a, b, d: dz, w });
    };
    for (let i = 1; i < n; i++) tie(base, i - 1, i, x0[i] - x0[i - 1], z0[i] - z0[i - 1], 1 / (0.012 * (far[i] - far[i - 1]) + 0.0015));
    for (const [a, b] of this.same) tie(base, a, b, 0, 0, 1 / 0.4 ** 2);
    const nearest = (i: number) => at.reduce((best, a, k) => (Math.abs(a - i) < Math.abs(at[best] - i) ? k : best), 0);
    /** The bottom and top of each climb. */
    const ends = path.flights.map((f) => {
      const [a, b] = [nearest(f.first), nearest(f.last)];
      return { low: Math.min(path.level[f.first], path.level[f.first] + f.way), bottom: f.way > 0 ? a : b, top: f.way > 0 ? b : a };
    });
    let [x, z] = [settle(x0, base.x), settle(z0, base.z)];
    for (let pass = 0; pass < 2; pass++) {
      const more = { x: [...base.x], z: [...base.z] };
      ends.forEach((e, i) => {
        for (const f of ends.slice(0, i)) {
          if (e.low !== f.low || Math.abs(far[e.bottom] - far[f.bottom]) < 1) continue;
          const apart = Math.hypot(x[e.bottom] - x[f.bottom], z[e.bottom] - z[f.bottom]);
          const allowed = 1.6 + 0.07 * Math.abs(far[e.bottom] - far[f.bottom]);
          // Same run and the same direction: a second staircase elsewhere fails one of these.
          const run = (s: typeof e) => Math.atan2(x[s.top] - x[s.bottom], -(z[s.top] - z[s.bottom]));
          if (apart > allowed || Math.abs(wrap(run(e) - run(f))) > 0.7) continue;
          tie(more, f.bottom, e.bottom, 0, 0, 1 / 0.3 ** 2);
          tie(more, f.top, e.top, 0, 0, 1 / 0.3 ** 2);
        }
      });
      [x, z] = [settle(x, more.x), settle(z, more.z)];
      if (pass === 1) [base.x, base.z] = [more.x, more.z];
    }

    /* ---- the same walls, seen on different visits, should line up */
    const flat = views.map((_, i) => i).filter((i) => !onStairs[i] && walls[i].length > 12);
    /** The middle of what a view can see: someone coming back faces the other way, so it isn't where they stand. */
    const seen = views.map((v) => [Math.sin(v.yaw) * 1.6, -Math.cos(v.yaw) * 1.6]);
    for (const reach of [1, 0.8, 0.6, 0.45, 0.35, 0.3, 0.3]) {
      const extra = { x: [...base.x], z: [...base.z] };
      const skip = Math.max(1, Math.round(flat.length / 500));
      for (let p = 0; p < flat.length; p += skip)
        for (let q = 0; q < p; q++) {
          const [i, j] = [flat[p], flat[q]];
          if (level[i] !== level[j] || far[i] - far[j] < 2.5) continue;
          const [dx, dz] = [x[i] - x[j], z[i] - z[j]];
          if (Math.hypot(dx + seen[i][0] - seen[j][0], dz + seen[i][1] - seen[j][1]) > 1.5) continue;
          const side = shift(walls[j], walls[i], dx, dz, EAST_WEST, reach);
          if (side) extra.x.push({ a: j, b: i, d: dx - side.by, w: side.share * 6 });
          const along = shift(walls[j], walls[i], dx, dz, NORTH_SOUTH, reach);
          if (along) extra.z.push({ a: j, b: i, d: dz - along.by, w: along.share * 6 });
        }
      this.lookalikes(extra, x, z, level, far, places, average, reach);
      [x, z] = [settle(x, extra.x), settle(z, extra.z)];
    }

    /* ---- the map */
    const links = join(walls, x, y, z, level, far, onStairs);
    const north = this.north();
    const cloud: number[] = [];
    const shade: number[] = [];
    views.forEach((v, i) => {
      for (const [dx, dy, dz, tone] of v.dots) {
        cloud.push(cm(x[i] + dx), cm(y[i] + dy), cm(z[i] + dz));
        shade.push(tone);
      }
    });
    return {
      version: 1,
      kind: "house",
      id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
      name,
      createdAt: new Date().toISOString(),
      x: Float32Array.from(x),
      y: Float32Array.from(y),
      z: Float32Array.from(z),
      yaw: Float32Array.from(views, (v) => v.yaw),
      level,
      onStairs,
      bend: Float32Array.from(views, (v) => (v.compass === null || north === null ? NaN : wrap(v.compass - v.yaw - north))),
      places,
      mean: average,
      links: Uint16Array.from(links.flat()),
      spots: this.spots.map((s) => ({ id: s.id, name: s.name, node: s.view })),
      floors: floorsOf(level, onStairs, far, path.heights, this.spots.map((s) => s.view)),
      north,
      square: this.square.works,
      cloud: Int16Array.from(cloud),
      shade: Uint8Array.from(shade),
      ...(practice ? { practice: true } : {}),
    };
  }

  /** Views that look the same, face the same way and are already close on the map are the same place. */
  private lookalikes(into: { x: Tie[]; z: Tie[] }, x: Float64Array, z: Float64Array, level: Int8Array, far: Float64Array, places: Int8Array, average: Float32Array, reach: number) {
    const { views } = this;
    for (let i = 0; i < views.length; i++) {
      const near: number[] = [];
      for (let j = 0; j < i; j++)
        if (level[i] === level[j] && far[i] - far[j] > 3 && Math.abs(wrap(views[i].yaw - views[j].yaw)) < 0.4 && Math.hypot(x[i] - x[j], z[i] - z[j]) < reach * 2) near.push(j);
      if (!near.length) continue;
      const alike = compare(views[i].place, { mean: average, places });
      const j = near.reduce((a, b) => (alike[b] > alike[a] ? b : a));
      if (alike[j] < 0.55) continue;
      into.x.push({ a: j, b: i, d: 0, w: 6 * alike[j] });
      into.z.push({ a: j, b: i, d: 0, w: 6 * alike[j] });
    }
  }

  /** What the compass reads facing the top of the map: the average over the whole walk, so one steel beam doesn't matter. */
  private north(): number | null {
    const off = this.views.flatMap((v) => (v.compass === null ? [] : [wrap(v.compass - v.yaw)]));
    if (off.length < this.views.length * 0.3) return null;
    let mid = Math.atan2(mean(off.map(Math.sin)), mean(off.map(Math.cos)));
    for (let k = 0; k < 4; k++) mid = wrap(mid + median(off.map((o) => wrap(o - mid))));
    return mid;
  }
}

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);

function thin<T>(list: T[], most: number): T[] {
  if (list.length <= most) return list;
  return Array.from({ length: most }, (_, i) => list[Math.floor((i * list.length) / most)]);
}

/** The walls a view saw, turned to line up with the map. */
function wallsOf(v: View): Wall[] {
  const [c, s] = [Math.cos(v.yaw), Math.sin(v.yaw)];
  const out: Wall[] = [];
  for (let i = 0; i < v.patches.length; i += PATCH) {
    const [right, up, ahead, facing] = v.patches.subarray(i, i + PATCH);
    const [nx, nz] = [c * Math.sin(facing) + s * Math.cos(facing), s * Math.sin(facing) - c * Math.cos(facing)];
    if (Math.max(Math.abs(nx), Math.abs(nz)) < 0.96) continue;
    out.push({ x: c * right + s * ahead, y: up, z: s * right - c * ahead, face: Math.abs(nx) > 0.96 ? (nx > 0 ? 0 : 1) : nz > 0 ? 2 : 3 });
  }
  return out;
}

/** Pairs of views someone can walk straight between: along the path, and across where visits meet with no wall in the way. */
function join(walls: Wall[][], x: Float64Array, y: Float64Array, z: Float64Array, level: Int8Array, far: Float64Array, onStairs: Uint8Array): [number, number][] {
  const n = x.length;
  const links: [number, number][] = [];
  for (let i = 1; i < n; i++) links.push([i - 1, i]);
  const CELL = 0.1;
  const solid = new Map<string, number>();
  walls.forEach((list, i) => {
    for (const w of list) {
      const key = `${level[i]},${Math.round((x[i] + w.x) / CELL)},${Math.round((z[i] + w.z) / CELL)}`;
      solid.set(key, (solid.get(key) ?? 0) + 1);
    }
  });
  const blocked = (i: number, j: number) => {
    const d = Math.hypot(x[j] - x[i], z[j] - z[i]);
    let hits = 0;
    // Walls sit between two paths, not on them.
    for (let t = 0.12; t <= d - 0.12; t += CELL / 2) {
      const [px, pz] = [x[i] + ((x[j] - x[i]) * t) / d, z[i] + ((z[j] - z[i]) * t) / d];
      hits += solid.get(`${level[i]},${Math.round(px / CELL)},${Math.round(pz / CELL)}`) ?? 0;
    }
    return hits > 5;
  };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < i - 1; j++) {
      const d = Math.hypot(x[i] - x[j], z[i] - z[j]);
      if (d > 0.75 || far[i] - far[j] < 1.2 || Math.abs(y[i] - y[j]) > 0.3) continue;
      // A staircase is only ever entered at its ends, the way it was walked: never across from the hallway beside it.
      if (onStairs[i] !== onStairs[j]) continue;
      if (!onStairs[i] && !onStairs[j] && level[i] !== level[j]) continue;
      if (!blocked(i, j)) links.push([j, i]);
    }
  return links;
}

/** How far the walls seen from one view must move to land on the same walls seen from another, along one axis. */
function shift(a: Wall[], b: Wall[], dx: number, dz: number, faces: readonly number[], reach: number): { by: number; share: number } | null {
  const sideways = faces === EAST_WEST;
  const off: number[] = [];
  let tried = 0;
  for (const w of b) {
    if (!faces.includes(w.face)) continue;
    tried++;
    const [u, v] = sideways ? [w.x + dx, w.z + dz] : [w.z + dz, w.x + dx];
    let best = reach;
    for (const o of a) {
      if (o.face !== w.face || Math.abs(o.y - w.y) > 0.35) continue;
      const [ou, ov] = sideways ? [o.x, o.z] : [o.z, o.x];
      if (Math.abs(ov - v) < 0.3 && Math.abs(u - ou) < Math.abs(best)) best = u - ou;
    }
    if (best !== reach) off.push(best);
  }
  if (off.length < 6 || off.length < tried * 0.25) return null;
  const by = median(off);
  // Only believe it when most of the wall moves by the same amount.
  const agree = off.filter((o) => Math.abs(o - by) < 0.12).length / off.length;
  return agree < 0.5 ? null : { by, share: agree * Math.min(1, off.length / 25) };
}

/** Floors people would name. A landing halfway up is not one of them. */
function floorsOf(level: Int8Array, onStairs: Uint8Array, far: Float64Array, heights: Map<number, number>, named: number[]): House["floors"] {
  const walked = new Map<number, number>();
  for (let i = 1; i < level.length; i++) if (!onStairs[i]) walked.set(level[i], (walked.get(level[i]) ?? 0) + far[i] - far[i - 1]);
  const kept = [...walked].filter(([l, d]) => d > 5 || named.some((i) => level[i] === l && !onStairs[i])).map(([l]) => l).sort((a, b) => a - b);
  const names = kept.length === 1 ? ["Ground floor"] : kept.length === 2 ? ["Downstairs", "Upstairs"] : kept.map((_, i) => `Floor ${i + 1}`);
  return kept.map((l, i) => ({ level: l, y: heights.get(l) ?? 0, name: names[i] }));
}
