/** Walks the practice building faster than real time and scores the engine against the truth. Used by /lab. */
import { along, PATH_LENGTH } from "@/world/building";
import type { BuildingVariant } from "@/world/render";
import { Bearing, Follower, yawAt } from "./follower";
import { Guide } from "./guide";
import { PracticeBody } from "./practice";
import { Recorder } from "./recorder";
import { Overhead, readWay, Ruler, type Hold } from "./space";
import { STRIDE, type Route } from "./types";
import { vision } from "./vision";

const holdOf = (b: PracticeBody): Hold => ({ height: b.height, tilt: b.tilt(), roll: b.roll() });

async function bodyFor(options: ConstructorParameters<typeof PracticeBody>[0]) {
  const b = new PracticeBody(options);
  const raf = window.requestAnimationFrame;
  window.requestAnimationFrame = () => 0;
  await b.start();
  window.requestAnimationFrame = raf;
  return b;
}

export async function teach(dt = 0.2, variant?: BuildingVariant): Promise<Route> {
  await vision.load();
  const b = await bodyFor({ auto: 1.15, seed: 3, sway: 0.4, variant });
  const rec = new Recorder();
  const ruler = new Ruler();
  let marked = 0;
  const marks = [
    [8.8, "Water fountain", "right"],
    [13.8, "Bench", "right"],
    [29.2, "Restroom", "left"],
  ] as const;
  while (b.s < PATH_LENGTH) {
    b.advance(dt);
    const sight = await vision.look(b.view()!);
    const hold = holdOf(b);
    rec.add(sight, b.steps(), b.yaw(), ruler.update(sight.depth, hold), hold);
    if (marked < marks.length && b.s >= marks[marked][0]) rec.mark(marks[marked][1], marks[marked++][2]);
  }
  b.stop();
  return rec.finish("Room 3B", "the lobby", true);
}

export async function follow(route: Route, options: ConstructorParameters<typeof PracticeBody>[0] & { from?: "start" | "anywhere" }, dt = 0.25) {
  const b = await bodyFor({ auto: 0.95, ...options });
  const follower = new Follower(route, { from: options?.from ?? "start", seed: 2 });
  const bearing = new Bearing();
  const ruler = new Ruler();
  const overhead = new Overhead();
  const guide = new Guide(route);
  const rows: { true: number; est: number; sure: number; match: number; off: number; centre: number }[] = [];
  const said: string[] = [];
  let last = 0;
  let walked = 0;
  let now = 0;
  let ms = 0;
  for (let i = 0; i < 400 && guide.phase !== "arrived"; i++) {
    b.advance(dt);
    now += dt * 1000;
    const sight = await vision.look(b.view()!);
    ms += sight.ms;
    walked += (b.steps() - last) * STRIDE * follower.paceRatio;
    follower.step(b.steps() - last);
    last = b.steps();
    const fix = follower.see(sight.place);
    const off = bearing.update(b.yaw(), yawAt(route, fix.s), fix.sure);
    const hold = holdOf(b);
    const way = overhead.update(readWay(sight.depth, ruler.update(sight.depth, hold), hold), walked, b.yaw());
    for (const c of guide.update({ now, fix, off, stride: STRIDE * follower.paceRatio, way })) said.push(`${b.s.toFixed(1)}m [${c.kind}] ${c.text}`);
    rows.push({ true: b.s, est: fix.s, sure: fix.sure, match: fix.match, off, centre: way.centre });
    if (b.s >= PATH_LENGTH - 0.16 && rows.length > 3 && i > 20 && rows.at(-4)!.true === b.s) break;
  }
  b.stop();
  const scale = route.length / PATH_LENGTH;
  const err = rows.filter((r) => r.sure > 0.42).map((r) => Math.abs(r.est / scale - r.true)).sort((a, z) => a - z);
  return {
    phase: guide.phase,
    looks: rows.length,
    sureShare: err.length / rows.length,
    median: err[err.length >> 1],
    p95: err[Math.floor(err.length * 0.95)],
    worst: err.at(-1),
    pace: follower.paceRatio,
    ms: ms / rows.length,
    end: along(b.s),
    said,
    rows,
  };
}
