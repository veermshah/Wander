import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { together, type Cue } from "@/engine/guide";
import { Voice } from "@/engine/voice";

const cue = (kind: Cue["kind"], text: string, rank: number, late?: Cue["late"]): Cue => ({ kind, text, rank, late });

describe("one voice", () => {
  let said: string[];
  let v: Voice;
  beforeEach(() => {
    vi.useFakeTimers();
    said = [];
    v = new Voice();
    v.onSay = (t) => said.push(t);
  });
  afterEach(() => vi.useRealTimers());

  it("never loses a turn that comes due during a warning", () => {
    v.say(cue("hazard", "Watch your head, 1 step ahead.", 4));
    v.say(cue("turn", "Turn right now.", 3));
    expect(said).toEqual(["Watch your head, 1 step ahead."]);
    vi.advanceTimersByTime(4000);
    expect(said.at(-1)).toBe("Turn right now.");
  });
  it("repeats a turn that a warning cut off", () => {
    v.say(cue("turn", "Turn right now, then straight on.", 3));
    vi.advanceTimersByTime(200);
    v.say(cue("hazard", "Chair, 2 steps ahead.", 4));
    vi.advanceTimersByTime(4000);
    expect(said).toEqual(["Turn right now, then straight on.", "Chair, 2 steps ahead.", "Turn right now, then straight on."]);
  });
  it("does not count steps from a moment that has passed", () => {
    v.say(cue("hazard", "Chair, 2 steps ahead. Clear on the right.", 4));
    v.say(cue("turn", "In 7 steps, turn left.", 3, "Coming up, turn left."));
    vi.advanceTimersByTime(4000);
    expect(said.at(-1)).toBe("Coming up, turn left.");
  });
  it("drops a line that is no longer true by the time it can be spoken", () => {
    let onStairs = false;
    v.say(cue("stop", "Slow down. Turn left, then stairs going down, about 15.", 5));
    v.say({ ...cue("turn", "Turn left now.", 3), good: () => !onStairs });
    v.say(cue("info", "Bedroom, on your right.", 1));
    onStairs = true;
    vi.advanceTimersByTime(4500);
    expect(said).not.toContain("Turn left now.");
  });
  it("asks the guide again for the words when a line had to wait", () => {
    let turned = false;
    v.say(cue("stop", "Slow down. Turn left, then stairs going down, about 15.", 5));
    v.say({ ...cue("turn", "Turn left now. Feel for the first stair.", 3), late: () => (turned ? "Feel for the first stair." : "Turn left now. Feel for the first stair.") });
    turned = true;
    vi.advanceTimersByTime(4500);
    expect(said.at(-1)).toBe("Feel for the first stair.");
  });
  it("keeps the parts of a line that are still true", () => {
    v.say(cue("hazard", "Chair, 2 steps ahead.", 4));
    v.say(together([{ ...cue("turn", "Turn left now.", 3), good: () => false }, cue("info", "Office in 5 steps.", 1, "Office is just ahead.")]));
    vi.advanceTimersByTime(4000);
    expect(said.at(-1)).toBe("Office is just ahead.");
  });
  it("drops everything waiting when it says stop", () => {
    v.say(cue("hazard", "Chair, 2 steps ahead.", 4));
    v.say(cue("turn", "Turn left now.", 3));
    v.say(cue("stop", "Stop. I've lost my place.", 5));
    vi.advanceTimersByTime(9000);
    expect(said.at(-1)).toBe("Stop. I've lost my place.");
  });
});
