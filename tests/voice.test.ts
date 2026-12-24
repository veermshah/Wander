import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Cue } from "@/engine/guide";
import { Voice } from "@/engine/voice";

const cue = (kind: Cue["kind"], text: string, rank: number, late?: string): Cue => ({ kind, text, rank, late });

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
  it("drops everything waiting when it says stop", () => {
    v.say(cue("hazard", "Chair, 2 steps ahead.", 4));
    v.say(cue("turn", "Turn left now.", 3));
    v.say(cue("stop", "Stop. I've lost my place.", 5));
    vi.advanceTimersByTime(9000);
    expect(said.at(-1)).toBe("Stop. I've lost my place.");
  });
});
