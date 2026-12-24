import { gaussian, rng } from "@/engine/math";
import { packPlaces } from "@/engine/place";
import { PLACE, type Route } from "@/engine/types";
import { along, PATH_LENGTH } from "@/world/building";

/** A made-up look for every spot: smooth along the route, different everywhere. */
export function appearance(seed = 1) {
  const g = gaussian(rng(seed));
  const knots = Array.from({ length: 80 }, () => Float32Array.from({ length: PLACE }, () => g()));
  return (s: number, noise = 0, n = g) => {
    const f = Math.max(0, Math.min(78, s / 0.8));
    const i = Math.floor(f);
    const t = f - i;
    return Float32Array.from({ length: PLACE }, (_, k) => 3 + knots[i][k] * (1 - t) + knots[i + 1][k] * t + (noise ? n() * noise : 0));
  };
}

export function makeRoute(look = appearance()): Route {
  const s: number[] = [];
  for (let d = 0; d <= PATH_LENGTH; d += 0.4) s.push(d);
  const { mean, places } = packPlaces(s.map((d) => look(d)));
  return {
    version: 1,
    id: "r1",
    name: "Room 3B",
    from: "the lobby",
    createdAt: "2026-12-23T00:00:00.000Z",
    length: PATH_LENGTH,
    s: Float32Array.from(s),
    yaw: Float32Array.from(s, (d) => along(d).yaw),
    mean,
    places,
    landmarks: [{ id: "a", s: 8.8, name: "Water fountain", side: "right" }],
    cloud: Int16Array.from([1, 2, 3, -4, 5, -600]),
    shade: Uint8Array.from([9, 200]),
  };
}
