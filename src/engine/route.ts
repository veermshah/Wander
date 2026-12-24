import { deg, wrap } from "./math";
import { pathOf } from "./recorder";
import { RISE, type Landmark, type Route, type Stairs } from "./types";

export type Turn = { s: number; /** radians, positive is right */ angle: number };

/** Keeps only the points a path really bends at. */
function corners(p: { x: number; z: number }[], a: number, b: number, slack: number): number[] {
  let [far, at] = [slack, -1];
  const [dx, dz] = [p[b].x - p[a].x, p[b].z - p[a].z];
  const len = Math.hypot(dx, dz);
  for (let i = a + 1; i < b; i++) {
    const [ex, ez] = [p[i].x - p[a].x, p[i].z - p[a].z];
    const t = len ? Math.min(1, Math.max(0, (ex * dx + ez * dz) / (len * len))) : 0;
    const d = Math.hypot(ex - t * dx, ez - t * dz);
    if (d > far) [far, at] = [d, i];
  }
  return at < 0 ? [] : [...corners(p, a, at, slack), at, ...corners(p, at, b, slack)];
}

/** Finds the corners from the shape of the path, so a left soon after a right still counts as two. */
export function findTurns(route: Pick<Route, "s" | "yaw" | "length">): Turn[] {
  const p = pathOf(route);
  if (p.length < 3) return [];
  const keep = [0, ...corners(p, 0, p.length - 1, 0.32), p.length - 1];
  const bends: Turn[] = [];
  for (let k = 1; k < keep.length - 1; k++) {
    const [a, b, c] = [p[keep[k - 1]], p[keep[k]], p[keep[k + 1]]];
    const angle = wrap(Math.atan2(c.x - b.x, b.z - c.z) - Math.atan2(b.x - a.x, a.z - b.z));
    const last = bends[bends.length - 1];
    // One rounded corner can show up as two smaller ones.
    // Two real corners add up to more: those stay separate, like the turn back onto a staircase.
    if (last && b.s - last.s < 1.5 && Math.sign(last.angle) === Math.sign(angle) && Math.abs(last.angle + angle) < 2.1) {
      const sum = Math.abs(last.angle) + Math.abs(angle);
      last.s = (last.s * Math.abs(last.angle) + b.s * Math.abs(angle)) / sum;
      last.angle += angle;
    } else bends.push({ s: b.s, angle });
  }
  // A turn right back can come out as either side; the way the path swung settles which.
  for (const t of bends) {
    if (Math.abs(t.angle) < 2.3) continue;
    let sum = 0;
    for (let i = 1; i < route.s.length; i++) if (route.s[i] > t.s - 1.1 && route.s[i] < t.s + 1.1) sum += wrap(route.yaw[i] - route.yaw[i - 1]);
    if (Math.abs(sum) > 1.5) t.angle = Math.sign(sum) * Math.abs(t.angle);
  }
  return bends.filter((t) => Math.abs(t.angle) > 0.5 && t.s > 0.5 && t.s < route.length - 0.4);
}

export function turnWords(angle: number): string {
  const a = Math.abs(deg(angle));
  const side = angle > 0 ? "right" : "left";
  if (a > 150) return `turn back around to the ${side}`;
  if (a < 55) return `bear ${side}`;
  if (a > 118) return `turn sharply ${side}`;
  return `turn ${side}`;
}

export type Stop = { kind: "turn"; s: number; angle: number } | { kind: "landmark"; s: number; landmark: Landmark } | { kind: "stairs"; s: number; stairs: Stairs } | { kind: "end"; s: number };

export function stopsOf(route: Route): Stop[] {
  const stairs = route.stairs ?? [];
  return [
    // A staircase that bends is still just a staircase: follow the railing.
    ...findTurns(route).filter((t) => !stairs.some((x) => t.s > x.s + 0.2 && t.s < x.end - 0.2)).map((t): Stop => ({ kind: "turn", ...t })),
    ...stairs.map((x): Stop => ({ kind: "stairs", s: x.s, stairs: x })),
    ...route.landmarks.map((l): Stop => ({ kind: "landmark", s: l.s, landmark: l })),
    { kind: "end" as const, s: route.length },
  ].sort((a, b) => a.s - b.s);
}

/** How far up someone is after `s` metres of a route, counting its stairs. */
export function heightAt(route: Pick<Route, "stairs">, s: number): number {
  let y = 0;
  for (const x of route.stairs ?? []) y += Math.min(1, Math.max(0, (s - x.s) / Math.max(0.01, x.end - x.s))) * x.steps * RISE * (x.up ? 1 : -1);
  return y;
}

export const stairWords = (x: Stairs) => `stairs going ${x.up ? "up" : "down"}`;

/** "turn right, then right": the corners between two points, in order. */
export const turnList = (stops: Stop[], from: number, to: number) =>
  stops
    .filter((x): x is Stop & { kind: "turn" } => x.kind === "turn" && x.s >= from && x.s <= to)
    .map((x, i) => (i ? turnWords(x.angle).replace("turn ", "") : turnWords(x.angle)))
    .join(", then ");
