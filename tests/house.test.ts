import { beforeAll, describe, expect, it } from "vitest";
import { bearingOf } from "@/engine/body";
import { Guide, type Cue } from "@/engine/guide";
import { Locator } from "@/engine/locator";
import { deg, gaussian, rad, rng, wrap } from "@/engine/math";
import { Pilot } from "@/engine/pilot";
import { planTo } from "@/engine/plan";
import { Recorder } from "@/engine/recorder";
import { stopsOf } from "@/engine/route";
import { pack, unpack } from "@/engine/store";
import { Surveyor } from "@/engine/surveyor";
import { PLACE, TAN, VIEW, type House, type Sight } from "@/engine/types";
import { Square, square, uprights, wallAngle } from "@/engine/walls";
import { NAMED, sampleAt, through, TOUR, UP, walkThrough, type Place } from "@/world/house";

const HOLD = { height: 1.3, tilt: 0.15, roll: 0 };
const { w: W, h: H } = VIEW;

/** What a phone sees standing in a hallway 1.8 m wide, turned `yaw` from straight along it. */
function hallway(yaw: number): Float32Array {
  const out = new Float32Array(W * H);
  const [ct, st, cy, sy] = [Math.cos(HOLD.tilt), Math.sin(HOLD.tilt), Math.cos(yaw), Math.sin(yaw)];
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const u = (((c + 0.5) / W) * 2 - 1) * TAN * (W / H);
      const v = (((r + 0.5) / H) * 2 - 1) * TAN;
      const [up, ahead] = [-st - v * ct, ct - v * st];
      const [x, z] = [u * cy + ahead * sy, ahead * cy - u * sy];
      const hit = [up < 0 ? -HOLD.height / up : 1.3 / up, x > 0 ? 0.9 / x : -0.9 / x, z > 0 ? 9 / z : 99];
      out[r * W + c] = Math.min(...hit.filter((d) => d > 0));
    }
  return out;
}

describe("walls", () => {
  it.each([-35, -12, 0, 8, 30])("tell which way the phone faces, turned %i degrees", (a) => {
    const wall = wallAngle(uprights(hallway(rad(a)), HOLD))!;
    expect(wall.sure).toBeGreaterThan(0.45);
    expect(Math.abs(deg(square(wall.angle + rad(a))))).toBeLessThan(2);
  });
  it("take the drift out of the motion sensor", () => {
    const s = new Square();
    let yaw = 0;
    for (let i = 0; i < 400; i++) yaw = s.update(rad(i * 0.1), wallAngle(uprights(hallway(0), HOLD)));
    expect(s.works).toBe(true);
    expect(Math.abs(deg(yaw))).toBeLessThan(4);
  });
});

describe("compass", () => {
  it("reads iPhone and Android phones, and ignores one that can't be trusted", () => {
    const upright = { alpha: 90, beta: 80, gamma: 0 };
    expect(deg(bearingOf({ ...upright, webkitCompassHeading: 45, webkitCompassAccuracy: 15 })!)).toBeCloseTo(45);
    expect(bearingOf({ ...upright, webkitCompassHeading: 45, webkitCompassAccuracy: -1 })).toBeNull();
    expect(deg(bearingOf({ ...upright, absolute: true })!)).toBeCloseTo(-90);
    expect(bearingOf(upright)).toBeNull();
    expect(bearingOf({ ...upright, beta: 2, absolute: true })).toBeNull();
  });
});

/** Every spot in the practice house looks like itself: smooth over a step or so, and different facing the other way. */
const waves = (() => {
  const g = gaussian(rng(4));
  return Array.from({ length: PLACE }, () => [g() * 0.9, g() * 0.9, g() * 2, g() * 0.8, g() * 0.8, g() * 3]);
})();
const looksLike = (p: { x: number; y: number; z: number; yaw: number }, noise: () => number) =>
  Float32Array.from(waves, ([a, b, c, d, e, f]) => 3 + Math.sin(a * p.x + b * p.z + c * p.y + d * Math.sin(p.yaw) * 2 + e * Math.cos(p.yaw) * 2 + f) + noise() * 0.35);

const BLANK = { depth: new Float32Array(W * H), luma: new Uint8Array(W * H) };

/** What the sensors report on a walk: a heading that drifts, a compass bent by the building, and steps that aren't quite even. */
function* sensors(places: Place[], seed: number, dt = 0.25) {
  const { samples, reached } = walkThrough(places);
  const g = gaussian(rng(seed));
  const turned = g() * 2;
  let steps = 0;
  let before = 0;
  for (let t = 0; t <= samples[samples.length - 1].t + 2; t += dt) {
    const p = sampleAt(samples, t);
    steps += (p.steps - before) * (1 + g() * 0.08);
    before = p.steps;
    const compass = wrap(p.yaw + 0.6 + 0.25 * Math.sin(p.x * 1.3 + p.z) + g() * 0.06);
    yield { t, p, steps, yaw: wrap(p.yaw + turned + rad(4) * (t / 60)), compass, sight: { ...BLANK, at: t * 1000, place: looksLike(p, g) } as unknown as Sight, reached };
  }
}

let house: House;
let truth: { x: number; y: number; z: number; yaw: number }[];

beforeAll(() => {
  const s = new Surveyor();
  truth = [];
  let going = 0;
  let last = 0;
  const named = new Set<string>();
  for (const l of sensors(TOUR, 11)) {
    const rise = l.p.y - last;
    last = l.p.y;
    const way = rise > 0.004 ? 1 : rise < -0.004 ? -1 : 0;
    if (way !== going) s.stairs((going = way) as -1 | 0 | 1);
    if (s.add(l.sight, { steps: l.steps, yaw: l.yaw, compass: l.compass, scale: 1, hold: HOLD, sharp: true })) truth.push(l.p);
    for (const { place, name } of NAMED) if (!named.has(name) && l.t >= l.reached.get(place)!) {
      named.add(name);
      s.name(name);
    }
  }
  expect(s.progress).toMatchObject({ floors: 2, stairs: 0 });
  house = s.finish("Home", false);
});

/** How the map is turned and shifted from the real house. */
function fit() {
  const n = truth.length;
  const mean = (f: (i: number) => number) => truth.reduce((a, _, i) => a + f(i), 0) / n;
  const [mx, mz, tx, tz] = [mean((i) => house.x[i]), mean((i) => house.z[i]), mean((i) => truth[i].x), mean((i) => truth[i].z)];
  let [a, b] = [0, 0];
  truth.forEach((t, i) => {
    const [x, z, u, v] = [house.x[i] - mx, house.z[i] - mz, t.x - tx, t.z - tz];
    a += x * u + z * v;
    b += x * v - z * u;
  });
  const turn = Math.atan2(b, a);
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return { turn, to: (x: number, z: number) => [tx + c * (x - mx) - s * (z - mz), tz + s * (x - mx) + c * (z - mz)] };
}

describe("mapping a whole home", () => {
  it("draws every room about where it is, on the right floor", () => {
    const { to, turn } = fit();
    const errors = truth.map((t, i) => Math.hypot(to(house.x[i], house.z[i])[0] - t.x, to(house.x[i], house.z[i])[1] - t.z)).sort((a, b) => a - b);
    expect(errors[errors.length >> 1]).toBeLessThan(0.9);
    expect(errors[Math.floor(errors.length * 0.95)]).toBeLessThan(1.6);
    const facing = truth.map((t, i) => Math.abs(deg(wrap(house.yaw[i] + turn - t.yaw)))).sort((a, b) => a - b);
    expect(facing[facing.length >> 1]).toBeLessThan(8);
    expect(house.floors).toHaveLength(2);
    expect(house.floors[1].y - house.floors[0].y).toBeCloseTo(UP, 0);
    const floor = Object.fromEntries(house.spots.map((s) => [s.name, Math.round(house.y[s.node] / UP)]));
    expect(floor).toEqual({ "Front door": 0, "Living room": 0, Kitchen: 0, Bedroom: 1, Bathroom: 1, Office: 1 });
  });

  it("joins places passed twice, but never rooms that only look alike or sit above each other", () => {
    let again = 0;
    for (let i = 0; i < house.links.length; i += 2) {
      const [a, b] = [truth[house.links[i]], truth[house.links[i + 1]]];
      if (house.links[i + 1] - house.links[i] > 1) again++;
      expect(Math.abs(a.y - b.y)).toBeLessThan(0.7);
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(2.6);
    }
    expect(again).toBeGreaterThan(40);
  });

  it("finds a way between any two rooms, by the stairs when they are on different floors", () => {
    for (const a of house.spots)
      for (const b of house.spots) {
        if (a === b) continue;
        const { route } = planTo(house, { x: house.x[a.node], y: house.y[a.node], z: house.z[a.node], node: a.node }, b)!;
        const rise = house.y[b.node] - house.y[a.node];
        expect(route.stairs?.map((x) => x.up)).toEqual(Math.abs(rise) < 1 ? [] : [rise > 0]);
        for (const x of route.stairs!) expect(Math.abs(x.steps - 15)).toBeLessThanOrEqual(2);
      }
  });

  it("says why a map can't be made", () => {
    expect(() => new Surveyor().finish("Home", false)).toThrow();
  });
});

describe("finding your way in it", () => {
  const at = (name: string) => {
    const { node } = house.spots.find((x) => x.name === name)!;
    return { x: house.x[node], y: house.y[node], z: house.z[node], node };
  };

  it("works out the floor and the way you face from anywhere, without being told", () => {
    const { turn, to } = fit();
    for (const places of [["office", "bathroom"], ["kitchen", "living"], ["bedroom", "front"]] as Place[][]) {
      const l = new Locator(house, { seed: 5 });
      let before = 0;
      const errors: number[] = [];
      for (const now of sensors(through(...places), 23)) {
        l.step(now.steps - before, now.yaw);
        before = now.steps;
        const at = l.see({ place: now.sight.place, yaw: now.yaw, compass: now.compass, wall: null });
        if (now.t < 4 || at.sure < 0.5) continue;
        expect(Math.abs(at.y - now.p.y)).toBeLessThan(1);
        const [x, z] = to(at.x, at.z);
        errors.push(Math.hypot(x - now.p.x, z - now.p.z));
        if (now.t > 8) expect(Math.abs(deg(wrap(at.yaw + turn - now.p.yaw)))).toBeLessThan(50);
      }
      errors.sort((a, b) => a - b);
      expect(errors.length).toBeGreaterThan(12);
      expect(errors[errors.length >> 1]).toBeLessThan(1.1);
    }
  });

  function guided(places: Place[], to: string) {
    const pilot = new Pilot(house, house.spots.find((s) => s.name === to)!, { seed: 3 });
    const cues: (Cue & { y: number; t: number })[] = [];
    let before = 0;
    let first = 0;
    for (const now of sensors(through(...places), 31)) {
      pilot.step(now.steps - before, now.yaw);
      before = now.steps;
      if (!first && now.p.y > 0.05 && now.p.y < UP - 0.05) first = now.t;
      for (const c of pilot.update({ now: now.t * 1000, place: now.sight.place, yaw: now.yaw, compass: now.compass, wall: null, way: null })) cues.push({ ...c, y: now.p.y, t: now.t });
    }
    return { pilot, cues, first };
  }

  it("warns about stairs going down before the first one, counts them, and arrives", () => {
    const { pilot, cues, first } = guided(["office", "kitchen"], "Kitchen");
    const slow = cues.find((c) => /stairs going down, about 1\d/.test(c.text) && c.kind === "stop")!;
    expect(slow.y).toBeCloseTo(UP);
    expect(slow.t).toBeLessThan(first - 1);
    const turn = cues.find((c) => /^(Turn|Bear) .*\bnow\b/.test(c.text))!;
    expect(turn.t).toBeLessThan(first);
    const end = cues.find((c) => /stairs left, so feel for the floor/.test(c.text))!;
    expect(end.y).toBeGreaterThan(0.1);
    expect(end.y).toBeLessThan(1.3);
    expect(pilot.guide.phase).toBe("arrived");
    expect(cues[cues.length - 1].text).toMatch(/arrived/i);
  });

  it("goes up as well", () => {
    const { pilot, cues } = guided(["living", "office"], "Office");
    expect(cues.some((c) => /stairs going up/.test(c.text))).toBe(true);
    expect(pilot.guide.phase).toBe("arrived");
  });

  it("never leaves the stairs out of what's next, right up to the first one", () => {
    const way = planTo(house, at("Office"), house.spots.find((x) => x.name === "Kitchen")!)!.route;
    const g = new Guide(way, true);
    const [stairs] = way.stairs!;
    for (let s = 0; s < stairs.s; s += 0.05) expect(g.ahead(s, 0.6), `${(stairs.s - s).toFixed(2)} m before`).toMatch(/stairs going down/);
    expect(g.ahead(stairs.s + 0.1, 0.6)).toMatch(/^Down the stairs, about 1\d stairs left/);
  });

  it("calls a room at the end of a hallway straight ahead, though the way in bends", () => {
    const { landmarks } = planTo(house, at("Front door"), house.spots.find((x) => x.name === "Office")!)!.route;
    expect(landmarks.find((l) => l.name === "Kitchen")?.side).toBe("ahead");
  });

  it("finds a new way when they walk off somewhere else, or change their mind", () => {
    const { cues } = guided(["living", "front", "kitchen"], "Front door");
    expect(cues.length).toBeGreaterThan(0);
    const pilot = new Pilot(house, house.spots[0], { seed: 1 });
    pilot.to(house.spots[2]);
    expect(pilot.guide.route.name).toBe(house.spots[2].name);
  });
});

describe("sharing a home", () => {
  it("survives a round trip", async () => {
    const back = (await unpack(await pack(house))) as House;
    expect(back.id).not.toBe(house.id);
    expect(back.links).toEqual(house.links);
    expect(back.places).toEqual(house.places);
    expect(back.spots.map((s) => [s.name, s.node])).toEqual(house.spots.map((s) => [s.name, s.node]));
    expect(back.floors).toEqual(house.floors);
    expect(back.north).toBeCloseTo(house.north!);
  });
  it("rejects maps that would lead somewhere wrong", async () => {
    const bad = "isn't a Wander route or home";
    await expect(unpack(await pack({ ...house, links: Uint16Array.from([0, 60000]) }))).rejects.toThrow(bad);
    await expect(unpack(await pack({ ...house, x: house.x.slice(1) }))).rejects.toThrow(bad);
    await expect(unpack(await pack({ ...house, z: house.z.map(() => NaN) }))).rejects.toThrow(bad);
    await expect(unpack(await pack({ ...house, spots: [{ id: "a", name: "Nowhere", node: 99999 }] }))).rejects.toThrow(bad);
  });
});

describe("stairs on a recorded route", () => {
  it("are kept, counted and announced", () => {
    const r = new Recorder();
    const g = gaussian(rng(2));
    for (let step = 0; step <= 40; step += 0.5) {
      if (step === 12) r.stairs(-1);
      if (step === 26) r.stairs(0);
      r.add({ ...BLANK, at: step * 500, place: looksLike({ x: step * 0.7, y: 0, z: 0, yaw: 0 }, g) } as unknown as Sight, step, 0, 1, HOLD);
    }
    const route = r.finish("Laundry", "the kitchen");
    expect(route.stairs).toHaveLength(1);
    expect(route.stairs![0]).toMatchObject({ up: false, steps: 14 });
    expect(stopsOf(route).some((s) => s.kind === "stairs")).toBe(true);
  });
});
