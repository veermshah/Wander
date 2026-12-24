/** The way from anywhere in a mapped home to a named spot, as a route the guide can read out. */
import type { Position } from "./locator";
import { wrap } from "./math";
import { RISE, type House, type Landmark, type Route, type Side, type Spot, type Stairs } from "./types";

export type Point = { s: number; x: number; y: number; z: number };
export type Plan = { route: Route; path: Point[] };

type Tree = { cost: Float64Array; from: Int32Array };

function neighbours(house: House): [number, number][][] {
  const out: [number, number][][] = Array.from(house.x, () => []);
  for (let k = 0; k < house.links.length; k += 2) {
    const [a, b] = [house.links[k], house.links[k + 1]];
    const d = Math.hypot(house.x[a] - house.x[b], house.z[a] - house.z[b], house.y[a] - house.y[b]);
    // Someone really walked from one view to the next. Stepping across between visits is a guess, so it costs more.
    const cost = b - a === 1 ? d + 0.01 : d * 1.5 + 0.12;
    out[a].push([b, cost]);
    out[b].push([a, cost]);
  }
  return out;
}

/** Shortest ways from any of the given views to every other. */
function spread(house: House, starts: [number, number][]): Tree {
  const near = neighbours(house);
  const cost = new Float64Array(house.x.length).fill(Infinity);
  const from = new Int32Array(house.x.length).fill(-1);
  const heap: [number, number][] = [];
  const push = (item: [number, number]) => {
    heap.push(item);
    for (let i = heap.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  for (const [node, d] of starts)
    if (d < cost[node]) {
      cost[node] = d;
      push([d, node]);
    }
  while (heap.length) {
    const [d, a] = pop();
    if (d > cost[a]) continue;
    for (const [b, w] of near[a])
      if (d + w < cost[b]) {
        cost[b] = d + w;
        from[b] = a;
        push([d + w, b]);
      }
  }
  return { cost, from };
}

const trace = (tree: Tree, to: number) => {
  const out: number[] = [];
  for (let k = to; k >= 0; k = tree.from[k]) out.unshift(k);
  return out;
};

export function planTo(house: House, at: Pick<Position, "x" | "y" | "z" | "node">, spot: Spot, from = "here"): Plan | null {
  const tree = spread(house, [[at.node, 0]]);
  // The spot itself, or any view taken standing at it.
  let goal = spot.node;
  for (let i = 0; i < house.x.length; i++)
    if (Math.hypot(house.x[i] - house.x[spot.node], house.z[i] - house.z[spot.node]) < 0.4 && Math.abs(house.y[i] - house.y[spot.node]) < 0.3 && tree.cost[i] < tree.cost[goal]) goal = i;
  if (tree.cost[goal] === Infinity) return null;
  const nodes = trace(tree, goal);
  const raw = nodes.map((k) => ({ x: house.x[k], y: house.y[k], z: house.z[k], stairs: house.onStairs[k] === 1 }));
  if (Math.hypot(at.x - raw[0].x, at.z - raw[0].z) > 0.15) raw.unshift({ x: at.x, y: raw[0].y, z: at.z, stairs: raw[0].stairs });
  if (raw.length === 1) raw.push({ ...raw[0], x: raw[0].x + 0.01 });

  /* An even path, without the weave of whoever mapped it. */
  const even: (Point & { stairs: boolean })[] = [];
  const STEP = 0.1;
  let s = 0;
  for (let i = 0; i < raw.length - 1; i++) {
    const [a, b] = [raw[i], raw[i + 1]];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.round(d / STEP));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      even.push({ s: s + d * t, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, stairs: a.stairs || b.stairs });
    }
    s += d;
  }
  even.push({ s, ...raw[raw.length - 1] });
  const smooth = even.map((p, i) => {
    const r = Math.min(4, i, even.length - 1 - i);
    let [x, z] = [0, 0];
    for (let j = i - r; j <= i + r; j++) [x, z] = [x + even[j].x, z + even[j].z];
    return { ...p, x: x / (2 * r + 1), z: z / (2 * r + 1) };
  });
  s = 0;
  smooth.forEach((p, i) => {
    if (i) s += Math.hypot(p.x - smooth[i - 1].x, p.z - smooth[i - 1].z);
    p.s = s;
  });
  const length = Math.max(0.1, s);
  const heading = (i: number) => {
    const [a, b] = [smooth[Math.max(0, i - 3)], smooth[Math.min(smooth.length - 1, i + 3)]];
    return Math.atan2(b.x - a.x, a.z - b.z);
  };
  const yaw = smooth.map((_, i) => heading(i));

  /* Staircases on the way. */
  const stairs: Stairs[] = [];
  for (let i = 0; i < smooth.length; i++) {
    if (!smooth[i].stairs) continue;
    let j = i;
    while (j < smooth.length - 1 && (smooth[j + 1].stairs || (smooth[j + 2]?.stairs ?? false))) j++;
    const rise = smooth[Math.min(smooth.length - 1, j + 1)].y - smooth[Math.max(0, i - 1)].y;
    if (Math.abs(rise) > RISE * 1.5) stairs.push({ s: smooth[i].s, end: smooth[j].s, up: rise > 0, steps: Math.max(2, Math.round(Math.abs(rise) / RISE)) });
    i = j;
  }

  /* Rooms passed: where the way to each one leaves this path, and on which side. */
  const nearest = nodes.map((k) => {
    let best = 0;
    for (let i = 1; i < smooth.length; i++) if (gap(smooth[i], house, k) < gap(smooth[best], house, k)) best = i;
    return best;
  });
  const branches = spread(house, nodes.map((k) => [k, 0]));
  const landmarks: Landmark[] = [];
  for (const other of house.spots) {
    if (other.id === spot.id || branches.cost[other.node] > 5) continue;
    const way = trace(branches, other.node);
    const i = nearest[nodes.indexOf(way[0])] ?? 0;
    const here = smooth[i];
    if (here.s < 1.2 || length - here.s < 0.8 || here.stairs) continue;
    const out = way.find((k) => Math.hypot(house.x[k] - here.x, house.z[k] - here.z) > 0.8) ?? other.node;
    const [dx, dz] = [house.x[out] - here.x, house.z[out] - here.z];
    // Sides are as seen walking up to it: at a corner, straight on is still ahead.
    const facing = yaw[Math.max(0, i - 7)];
    const right = dx * Math.cos(facing) + dz * Math.sin(facing);
    const side: Side = Math.abs(right) < 0.35 ? "ahead" : right > 0 ? "right" : "left";
    landmarks.push({ id: other.id, s: here.s, name: other.name, side });
  }
  landmarks.sort((a, b) => a.s - b.s);

  return {
    path: smooth.map(({ s, x, y, z }) => ({ s, x, y, z })),
    route: {
      version: 1,
      id: `${house.id}:${spot.id}`,
      name: spot.name,
      from,
      createdAt: house.createdAt,
      length,
      s: Float32Array.from(smooth, (p) => p.s),
      yaw: Float32Array.from(yaw),
      places: new Int8Array(0),
      mean: new Float32Array(0),
      landmarks,
      stairs,
      cloud: new Int16Array(0),
      shade: new Uint8Array(0),
    },
  };
}

const gap = (p: Point, house: House, k: number) => Math.hypot(p.x - house.x[k], p.z - house.z[k], (p.y - house.y[k]) * 2);

/** How far along a planned path someone is, and how far off to the side. `last` keeps them from jumping between floors or passes. */
export function along(path: Point[], at: Pick<Position, "x" | "y" | "z">, last: number | null): { s: number; aside: number } {
  let best = { score: Infinity, s: 0, aside: Infinity };
  for (const p of path) {
    const aside = Math.hypot(p.x - at.x, p.z - at.z);
    const score = aside + Math.abs(p.y - at.y) * 0.8 + (last === null ? 0 : Math.max(0, Math.abs(p.s - last) - 1) * 0.35);
    if (score < best.score) best = { score, s: p.s, aside };
  }
  return best;
}

/** Radians from the way the path goes to the way they face; positive is too far right. */
export const astray = (route: Pick<Route, "s" | "yaw">, s: number, yaw: number) => {
  let i = 0;
  while (i < route.s.length - 1 && route.s[i] < s + 0.25) i++;
  return wrap(yaw - route.yaw[i]);
};

/** The top of every staircase, and which way it goes down. */
export function drops(house: House): { x: number; y: number; z: number; yaw: number }[] {
  const out: { x: number; y: number; z: number; yaw: number }[] = [];
  const add = (top: number, step: -1 | 1) => {
    // Three metres of stairs is plenty to tell the direction, and stays clear of a bend.
    let k = top;
    while (house.onStairs[k + step] && Math.hypot(house.x[k] - house.x[top], house.z[k] - house.z[top]) < 1.5) k += step;
    if (house.y[top] - house.y[k] < RISE * 1.5) return;
    const spot = { x: house.x[top], y: house.y[top], z: house.z[top], yaw: Math.atan2(house.x[k] - house.x[top], house.z[top] - house.z[k]) };
    if (!out.some((o) => Math.hypot(o.x - spot.x, o.z - spot.z) < 0.9 && Math.abs(o.y - spot.y) < 0.6 && Math.abs(wrap(o.yaw - spot.yaw)) < 0.8)) out.push(spot);
  };
  for (let i = 0; i < house.x.length; i++) {
    if (house.onStairs[i]) continue;
    if (house.onStairs[i + 1]) add(i, 1);
    if (house.onStairs[i - 1]) add(i, -1);
  }
  return out;
}

/** "Upstairs, near Bedroom": plain words for a position in the house. */
export function whereabouts(house: House, at: Pick<Position, "x" | "y" | "z" | "onStairs">): string {
  if (at.onStairs) return "on the stairs";
  const floor = house.floors.length > 1 ? house.floors.reduce((a, b) => (Math.abs(b.y - at.y) < Math.abs(a.y - at.y) ? b : a)) : null;
  const words = floor ? (/^Floor/.test(floor.name) ? `on ${floor.name.toLowerCase()}` : floor.name.toLowerCase()) : "";
  const close = house.spots
    .map((s) => ({ name: s.name, d: Math.hypot(house.x[s.node] - at.x, house.z[s.node] - at.z, (house.y[s.node] - at.y) * 3) }))
    .sort((a, b) => a.d - b.d)[0];
  const near = close && close.d < 3.5 ? (close.d < 1.2 ? `at ${close.name}` : `near ${close.name}`) : "";
  return [words, near].filter(Boolean).join(", ") || "in the house";
}
