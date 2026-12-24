import { describe, expect, it } from "vitest";
import { StairSense, type Change } from "@/engine/climb";
import { Recorder } from "@/engine/recorder";
import { STRIDE } from "@/engine/types";

/** Slope in front of the feet, how clearly it was seen, and which way they were climbing: what the network made of a filmed-like walk down and up a flight of 15. */
const DOWN = [
  [0.05, 0.9, 0], [0.24, 0.93, 0], [0.05, 0.9, 0], [0.05, 0.93, 0], [0.47, 0.8, 0], [26.69, 0.7, 0], [2.31, 0.77, 0], [99, 0.6, -1], [2.25, 0.77, -1], [2.24, 0.97, -1], [3.6, 1, -1], [5.55, 1, -1], [2.51, 0.93, -1], [2.99, 0.7, -1], [3.47, 0.67, -1],
  [3.03, 1, -1], [7.36, 1, -1], [99, 1, -1], [99, 1, -1], [5.44, 0.77, -1], [6.2, 1, 0], [6.16, 1, 0], [0.2, 0.63, 0], [0, 1, 0], [0, 1, 0], [-0.01, 1, 0], [0, 1, 0],
];
const UP = [
  [0.05, 0.77, 0], [-0.04, 0.63, 0], [0.02, 0.9, 0], [99, 1, 0], [9.94, 1, 0], [0.93, 0.87, 1], [0.99, 0.87, 1], [0.73, 0.9, 1], [0.93, 0.93, 1], [0.9, 0.7, 1], [1.06, 0.6, 1], [1.38, 0.7, 1], [0.24, 0.43, 1], [0.62, 0.73, 1], [4.26, 1, 1], [11.33, 1, 1],
  [14.98, 1, 0], [0.94, 0.6, 0], [0, 1, 0], [0, 1, 0], [0.02, 1, 0],
];

function walk(looks: number[][]) {
  const sense = new StairSense();
  const heard: (Change & { said: number })[] = [];
  const truth: number[] = [];
  let steps = 0;
  let before = 0;
  for (const [rise, share, way] of looks) {
    const stairs = looks.filter((l) => l[2]).length;
    if (way !== before) truth.push(steps);
    before = way;
    steps += way ? 15 / stairs : 0.7;
    const change = sense.see({ rise, share }, steps);
    if (change) heard.push({ ...change, said: steps });
  }
  return { heard, truth };
}

describe("noticing stairs without being told", () => {
  it.each([["down", DOWN, -1], ["up", UP, 1]] as const)("going %s", (_, looks, way) => {
    const { heard, truth } = walk(looks as unknown as number[][]);
    expect(heard.map((h) => h.way)).toEqual([way, 0]);
    expect(Math.abs(heard[0].at - truth[0])).toBeLessThan(3);
    expect(Math.abs(heard[1].at - truth[1])).toBeLessThan(3);
  });
  it("isn't fooled by facing a wall, turning round, or a slow walk past furniture", () => {
    const level = [[0, 1, 0], [0.02, 0.9, 0], [12, 1, 0], [99, 1, 0], [3, 0.8, 0], [2.4, 0.4, 0], [0.9, 0.7, 0], [0, 1, 0], [0.05, 0.9, 0]];
    expect(walk([...level, ...level, ...level]).heard).toEqual([]);
    const sense = new StairSense();
    for (let i = 0; i < 200; i++) expect(sense.see({ rise: 99, share: 1 }, 3)).toBeNull();
  });
  it("doesn't count steps taken with the phone pointed away", () => {
    const sense = new StairSense();
    let steps = 0;
    for (let i = 0; i < 60; i++) expect(sense.see(i % 10 < 7 ? null : { rise: 0, share: 1 }, (steps += 0.6))).toBeNull();
  });
  it("puts the flight where it was on a recorded route, or takes it off again", () => {
    const r = new Recorder();
    r.distance = 20 * STRIDE;
    r.stairs(-1, 11);
    r.distance = 30 * STRIDE;
    r.stairs(0, 26);
    expect(r.flights).toEqual([{ s: 11 * STRIDE, end: 26 * STRIDE, up: false, steps: 15 }]);
    r.distance = 50 * STRIDE;
    r.stairs(1, 41);
    r.level();
    expect(r.flights).toHaveLength(1);
  });
});
