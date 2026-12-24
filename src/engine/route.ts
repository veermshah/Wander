import { deg, wrap } from "./math";
import { yawAt } from "./follower";
import type { Landmark, Route } from "./types";

export type Turn = { s: number; /** radians, positive is right */ angle: number };

/** Finds the corners by looking at how the heading changed along the way. */
export function findTurns(route: Pick<Route, "s" | "yaw" | "length">): Turn[] {
  const step = 0.25;
  const n = Math.floor(route.length / step) + 1;
  const yaw = Array.from({ length: n }, (_, i) => yawAt(route, i * step));
  const k = Math.round(1.25 / step);
  const change = yaw.map((_, i) => wrap(yaw[Math.min(n - 1, i + k)] - yaw[Math.max(0, i - k)]));
  const turns: Turn[] = [];
  for (let i = 0; i < n; i++) {
    if (Math.abs(change[i]) < 0.6) continue;
    let end = i;
    let peak = i;
    while (end < n && Math.abs(change[end]) >= 0.45 && Math.sign(change[end]) === Math.sign(change[i])) {
      if (Math.abs(change[end]) > Math.abs(change[peak])) peak = end;
      end++;
    }
    const mid = (i + end - 1) / 2;
    const s = (Math.abs(peak - mid) > 4 ? peak : mid) * step;
    const angle = wrap(yawAt(route, Math.min(route.length, s + 1.8)) - yawAt(route, Math.max(0, s - 1.8)));
    if (Math.abs(angle) > 0.5 && s > 0.6 && s < route.length - 0.4) turns.push({ s, angle });
    i = end;
  }
  return turns;
}

export function turnWords(angle: number): string {
  const a = Math.abs(deg(angle));
  const side = angle > 0 ? "right" : "left";
  if (a > 150) return "turn all the way around";
  if (a < 55) return `bear ${side}`;
  if (a > 118) return `turn sharply ${side}`;
  return `turn ${side}`;
}

export type Stop = { kind: "turn"; s: number; angle: number } | { kind: "landmark"; s: number; landmark: Landmark } | { kind: "end"; s: number };

export function stopsOf(route: Route): Stop[] {
  return [
    ...findTurns(route).map((t): Stop => ({ kind: "turn", ...t })),
    ...route.landmarks.map((l): Stop => ({ kind: "landmark", s: l.s, landmark: l })),
    { kind: "end" as const, s: route.length },
  ].sort((a, b) => a.s - b.s);
}
