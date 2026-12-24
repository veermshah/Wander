import { describe, expect, it } from "vitest";
import { Bearing, Follower, yawAt } from "@/engine/follower";
import { Guide, type Cue } from "@/engine/guide";
import { gaussian, rad, rng } from "@/engine/math";
import { findTurns, turnWords } from "@/engine/route";
import { appearance, makeRoute } from "./helpers";

const look = appearance();
const route = makeRoute(look);

function walk({ pace = 1, start = 0, noise = 0.5, from = "start" as "start" | "anywhere", blind = [-1, -1] } = {}) {
  const f = new Follower(route, { from, seed: 3 });
  const guide = new Guide(route);
  const bearing = new Bearing();
  const g = gaussian(rng(8));
  const other = appearance(99);
  const cues: (Cue & { s: number })[] = [];
  const errors: number[] = [];
  let now = 0;
  for (let s = start; s <= route.length && guide.phase !== "arrived"; s += 0.25) {
    now += 260;
    f.step(0.25 / 0.7 / pace);
    const hidden = s > blind[0] && s < blind[1];
    const fix = f.see(hidden ? other(s, 1, g) : look(s, noise, g));
    const off = bearing.update(yawAt(route, s), yawAt(route, fix.s), fix.sure);
    if (fix.sure > 0.42) errors.push(Math.abs(fix.s - s));
    for (const c of guide.update({ now, fix, off, stride: 0.7 * f.paceRatio, way: null })) cues.push({ ...c, s });
  }
  errors.sort((a, b) => a - b);
  return { guide, cues, errors, median: errors[errors.length >> 1], p95: errors[Math.floor(errors.length * 0.95)] };
}

describe("following a route", () => {
  it("keeps its place and arrives", () => {
    const r = walk();
    expect(r.guide.phase).toBe("arrived");
    expect(r.median).toBeLessThan(0.4);
    expect(r.p95).toBeLessThan(1);
  });

  it("adapts to someone who takes much shorter steps than the person who recorded it", () => {
    const r = walk({ pace: 0.7 });
    expect(r.guide.phase).toBe("arrived");
    expect(r.median).toBeLessThan(0.5);
  });

  it("finds its place when started partway along without being told", () => {
    const r = walk({ start: 14, from: "anywhere" });
    expect(r.guide.phase).toBe("arrived");
    expect(r.cues[0].text).toMatch(/I know this spot/);
    expect(r.cues[0].s).toBeLessThan(17);
  });

  it("says stop when nothing looks familiar, then recovers", () => {
    const r = walk({ blind: [8, 14] });
    const lost = r.cues.find((c) => c.kind === "stop");
    expect(lost?.text).toMatch(/^Stop\. I've lost my place/);
    expect(lost!.s).toBeLessThan(13.5);
    expect(r.cues.some((c) => c.s > lost!.s && /Found it/.test(c.text))).toBe(true);
    expect(r.guide.phase).toBe("arrived");
  });

  it("gives directions in order, once each, before they are needed", () => {
    const said = walk().cues.map((c) => c.text);
    const at = (re: RegExp) => said.findIndex((t) => re.test(t));
    const order = [/steps to Room 3B\. Straight on/, /Water fountain, on your right/, /^In \d+ steps, turn left/, /^Turn left now/, /^In \d+ steps, turn right/, /^Turn right now/, /You've arrived/].map(at);
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(said.filter((t) => /^Turn left now/.test(t))).toHaveLength(1);
  });
});

describe("turns", () => {
  it("finds both corners and nothing else", () => {
    const turns = findTurns(route);
    expect(turns.map((t) => Math.sign(t.angle))).toEqual([-1, 1]);
    expect(turns[0].s).toBeGreaterThan(18);
    expect(turns[0].s).toBeLessThan(20.5);
  });
  it("names angles the way people do", () => {
    expect(turnWords(rad(-90))).toBe("turn left");
    expect(turnWords(rad(40))).toBe("bear right");
    expect(turnWords(rad(170))).toBe("turn back around to the right");
  });
});
