import { describe, expect, it } from "vitest";
import { cameraDirection, StepCounter } from "@/engine/body";
import { hazardCue } from "@/engine/guide";
import { deg } from "@/engine/math";
import { floorScale, openSide, Overhead, readWay, unproject } from "@/engine/space";
import { TAN, VIEW } from "@/engine/types";

const { w: W, h: H } = VIEW;
const hold = { height: 1.3, tilt: 0.17 };

/** Exact depth for an empty hallway 2.6 m wide, plus boxes. */
function hallway(boxes: { x: [number, number]; y: [number, number]; ahead: number }[] = [], end = 9) {
  const d = new Float32Array(W * H);
  for (let r = 0; r < H; r++)
    for (let c = 0; c < W; c++) {
      const [x, up, ahead] = unproject(c, r, 1, hold);
      const rise = up - hold.height;
      let z = end / ahead;
      if (rise < 0) z = Math.min(z, -hold.height / rise);
      if (rise > 0) z = Math.min(z, (2.7 - hold.height) / rise);
      if (x) z = Math.min(z, 1.3 / Math.abs(x));
      for (const b of boxes) {
        const t = b.ahead / ahead;
        const [bx, by] = [x * t, hold.height + rise * t];
        if (bx >= b.x[0] && bx <= b.x[1] && by >= b.y[0] && by <= b.y[1]) z = Math.min(z, t);
      }
      d[r * W + c] = z;
    }
  return d;
}

describe("distance", () => {
  it("uses the floor to correct a model that is off by nearly two times", () => {
    const wrong = hallway().map((z) => z * 1.8);
    expect(floorScale(wrong, hold)).toBeCloseTo(1 / 1.8, 1);
  });
  it("still works with a chair standing in view", () => {
    const wrong = hallway([{ x: [-0.25, 0.25], y: [0, 0.9], ahead: 2 }]).map((z) => z * 1.8);
    expect(floorScale(wrong, hold)! * 1.8).toBeGreaterThan(0.85);
    expect(floorScale(wrong, hold)! * 1.8).toBeLessThan(1.1);
  });
  it("refuses to guess when no floor is visible", () => {
    expect(floorScale(new Float32Array(W * H).fill(0.6), { height: 1.3, tilt: -0.6 })).toBeNull();
  });
});

describe("what's in the way", () => {
  it("calls an empty hallway clear", () => {
    const way = readWay(hallway(), 1, hold);
    expect(way.centre).toBe(Infinity);
    expect(hazardCue(way, 0.7, null)).toBeNull();
  });
  it("finds a chair and the open side", () => {
    const way = readWay(hallway([{ x: [-0.9, 0.25], y: [0, 0.9], ahead: 2 }]), 1, hold);
    expect(way.centre).toBeCloseTo(2, 0);
    expect(openSide(way)).toBe("right");
    expect(hazardCue(way, 0.7, "chair")?.text).toBe("Chair, 3 steps ahead. Clear on the right.");
  });
  it("warns about something at head height that a cane would pass under", () => {
    const way = readWay(hallway([{ x: [-1.3, 1.3], y: [1.5, 1.8], ahead: 2 }]), 1, hold);
    expect(way.head).toBeCloseTo(2, 0);
    expect(hazardCue(way, 0.7, null)?.text).toMatch(/^Watch your head, 3 steps ahead/);
  });
  it("tells a wall from an object, and stays quiet about walls at corners", () => {
    const way = readWay(hallway([], 1.4), 1, hold);
    expect(way.wall).toBe(true);
    expect(hazardCue(way, 0.7, null)?.text).toBe("Wall, 2 steps ahead.");
    expect(hazardCue(way, 0.7, null, true)).toBeNull();
  });
});

describe("something overhead", () => {
  const clear = { left: Infinity, centre: Infinity, right: Infinity, head: Infinity, wall: false };
  it("never seems to move away as you walk up to it", () => {
    const o = new Overhead();
    // What the model really reported in the practice building: too near, then too far.
    o.update({ ...clear, head: 1.8 }, 0, 0);
    expect(o.update({ ...clear, head: 1.75 }, 0.05, 0).head).toBeCloseTo(1.75);
    expect(o.update({ ...clear, head: 2.35 }, 0.8, 0).head).toBeCloseTo(1.0);
    expect(o.update({ ...clear, head: 2.15 }, 1.4, 0).head).toBeCloseTo(0.4);
    expect(o.update(clear, 2.3, 0).head).toBe(Infinity);
  });
  it("ignores a single odd reading, and forgets when you turn away", () => {
    const o = new Overhead();
    o.update({ ...clear, head: 1.8 }, 0, 0);
    expect(o.update(clear, 0.1, 0).head).toBe(Infinity);
    o.update({ ...clear, head: 1.6 }, 0.2, 0);
    expect(o.update(clear, 0.3, 1.2).head).toBe(Infinity);
  });
});

describe("phone sensors", () => {
  it("counts steps and ignores standing still", () => {
    const c = new StepCounter();
    let t = 0;
    for (; t < 3; t += 1 / 60) c.push(9.81 + Math.sin(t * 40) * 0.12, t);
    expect(c.count).toBe(0);
    const from = t;
    for (; t < from + 20; t += 1 / 60) {
      const p = (t - from) * 2 * Math.PI * 1.8;
      c.push(9.81 + 2.4 * Math.sin(p) + 0.7 * Math.sin(2 * p + 1) + Math.sin(t * 90) * 0.3, t);
    }
    expect(c.count).toBeGreaterThanOrEqual(34);
    expect(c.count).toBeLessThanOrEqual(38);
  });
  it("reads heading and tilt from an upright phone", () => {
    const north = cameraDirection(0, 90, 0);
    expect(deg(north.yaw)).toBeCloseTo(0);
    expect(deg(north.tilt)).toBeCloseTo(0);
    // alpha counts anticlockwise, so 90 means facing west.
    expect(deg(cameraDirection(90, 90, 0).yaw)).toBeCloseTo(-90);
    expect(deg(cameraDirection(0, 75, 0).tilt)).toBeCloseTo(15);
  });
  it("agrees with the pinhole model used to measure distance", () => {
    const [, up, ahead] = unproject(W / 2 - 0.5, H - 0.5, 1, hold);
    expect(Math.atan2(hold.height - up, ahead)).toBeCloseTo(Math.atan(TAN) + hold.tilt, 1);
  });
});
