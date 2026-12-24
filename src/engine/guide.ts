/** Decides what to say and when. Quiet is the default. */
import { clamp } from "./math";
import { stairWords, stopsOf, turnList, turnWords, type Stop } from "./route";
import { openSide, type Way } from "./space";
import type { Fix } from "./follower";
import { STRIDE, TREAD, type Route, type Side, type Stairs } from "./types";

export type Cue = {
  text: string;
  kind: "stop" | "turn" | "hazard" | "info" | "arrive";
  /** Higher interrupts lower. */
  rank: number;
  /** What to say instead when it had to wait its turn. */
  late?: string | (() => string);
  /** Checked when a line that had to wait is about to be spoken: false when it is no longer true. */
  good?: () => boolean;
  /** Several lines spoken as one. */
  parts?: Cue[];
};

/** What to say for a line that waited, or "" when the moment has gone. */
export function wording(c: Cue, late: boolean): string {
  if (c.parts) return c.parts.map((p) => wording(p, late)).filter(Boolean).join(" ");
  if (c.good && !c.good()) return "";
  const later = typeof c.late === "function" ? c.late() : c.late;
  return late && later ? later : c.text;
}
/** Lines due together are one sentence after another, not a race. */
export const together = (cues: Cue[]): Cue => (cues.length === 1 ? cues[0] : { ...cues[0], text: cues.map((c) => c.text).join(" "), parts: cues });

/** How far onto a staircase, by the map, someone may still be looking for its first step. Metres. */
const STAIR_SLACK = 0.5;
const RANK = { stop: 5, hazard: 4, turn: 3, arrive: 4, info: 1 } as const;
export const cue = (kind: Cue["kind"], text: string, late?: Cue["late"]): Cue => ({ kind, text, rank: RANK[kind], ...(late ? { late } : {}) });

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export type Moment = {
  /** ms */
  now: number;
  fix: Fix;
  /** Radians off the route's heading, positive is right. */
  off: number;
  /** Traveller step length in metres. */
  stride: number;
  way: Way | null;
  /** Name of the thing ahead, if the camera recognised one. */
  thing?: string | null;
  /** "upstairs, near Bedroom": known only in a mapped house. */
  here?: string;
};

/** What to do first when not facing the way the route goes. */
export function faceWords(off: number): string {
  const a = Math.abs(off);
  if (a > 2.3) return "Turn around first.";
  if (a > 0.8) return `Turn to your ${off > 0 ? "left" : "right"} first.`;
  return "";
}

export class Guide {
  readonly stops: Stop[];
  phase: "finding" | "walking" | "lost" | "arrived" = "finding";
  private said = new Set<string>();
  private unsureSince: number | null = null;
  private sureSince: number | null = null;
  private veerSince: number | null = null;
  private lastVeer = -Infinity;
  private lastHazard: { at: number; d: number; steps: number; side: Side | null } = { at: -Infinity, d: Infinity, steps: Infinity, side: null };
  private hazardSeen = -Infinity;
  private hazardLooks = 0;
  private afterTurn: Stop | null = null;
  private lastSaid = "";
  private at = 0;
  private top = 0;

  /** How far one stair moves someone along this route. Routes recorded by step count use a whole step. */
  private tread: number;

  /** `home` is true for a way planned across a mapped home: measured in real metres, with doors close together. */
  constructor(
    readonly route: Route,
    private home = false,
  ) {
    this.tread = home ? TREAD : STRIDE;
    this.stops = stopsOf(route);
  }

  /** The staircase someone is on, or about to be on. */
  stairs(s: number, before = 0) {
    return this.route.stairs?.find((x) => s > x.s - before && s < x.end) ?? null;
  }

  steps(metres: number, stride: number) {
    return Math.max(1, Math.round(metres / clamp(stride, 0.3, 1.1)));
  }

  /** Steps still to take between two points on the route. A stair is one step, however short. */
  count(from: number, to: number, stride: number) {
    let [flat, climbing] = [Math.max(0, to - from), 0];
    for (const x of this.route.stairs ?? []) {
      const part = Math.max(0, Math.min(to, x.end) - Math.max(from, x.s));
      flat -= part;
      climbing += (part / Math.max(0.1, x.end - x.s)) * x.steps;
    }
    return Math.max(1, Math.round(climbing + Math.max(0, flat) / clamp(stride, 0.3, 1.1)));
  }

  next(s: number, kinds: Stop["kind"][] = ["turn", "stairs", "end"]): Stop {
    return this.stops.find((x) => x.s > s + 0.2 && kinds.includes(x.kind)) ?? this.stops[this.stops.length - 1];
  }

  /** So close to a corner that only the corner is worth talking about. */
  private cornerBy(s: number) {
    return this.stops.some((x) => x.kind === "turn" && x.s > s - 0.6 && x.s - s < 1.4);
  }

  /** Corners between here and a staircase: "turn right, then right". Empty when it is straight ahead. */
  private turnsTo(s: number, stairs: Stairs): (Stop & { kind: "turn" })[] {
    return this.stops.filter((x, i): x is Stop & { kind: "turn" } => x.kind === "turn" && x.s > s - 0.3 && x.s < stairs.s + 0.6 && !this.said.has(`${i}:now`));
  }

  /** "Straight on for about 12 steps, then turn left." */
  ahead(s: number, stride: number): string {
    const n = this.next(s);
    const steps = plural(this.steps(n.s - s, stride), "step");
    const on = this.stairs(s);
    if (on) return `${on.up ? "Up" : "Down"} the stairs, about ${plural(Math.max(1, Math.round((on.end - s) / this.tread)), "stair")} left.`;
    const soon = this.route.stairs?.find((x) => s <= x.s && x.s - s < (this.home ? 0.9 : 1.6));
    if (soon) {
      const turns = this.turnsTo(s, soon).map((x, i) => (i ? turnWords(x.angle).replace("turn ", "") : turnWords(x.angle)));
      const words = `${turns.length ? `${turns.join(", then ")}, to ` : ""}${stairWords(soon)}, about ${soon.steps}.`;
      return `${words[0].toUpperCase()}${words.slice(1)}`;
    }
    if (n.kind === "turn") {
      const stairs = this.route.stairs?.find((x) => x.s > n.s - 0.6 && x.s < n.s + 2.4);
      return `Straight on for about ${steps}, then ${stairs ? `${turnList(this.stops, n.s - 0.1, stairs.s + 0.6)}, to ${stairWords(stairs)}` : turnWords(n.angle)}.`;
    }
    if (n.kind === "stairs") return `Straight on for about ${steps} to ${stairWords(n.stairs)}.`;
    return `Straight on for about ${steps} to ${this.route.name}.`;
  }

  /** Answers "where am I?" */
  where({ fix, stride, here }: Pick<Moment, "fix" | "stride" | "here">): string {
    if (this.phase === "arrived") return `You're at ${this.route.name}.`;
    if (this.phase !== "walking") return "I'm not sure yet. Hold the phone up and turn slowly.";
    const left = plural(this.count(fix.s, this.route.length, stride), "step");
    if (here) return `You're ${here}. ${left} to ${this.route.name}. ${this.ahead(fix.s, stride)}`;
    const near = [...this.route.landmarks].sort((a, b) => Math.abs(a.s - fix.s) - Math.abs(b.s - fix.s))[0];
    let place = fix.s < 3 ? `You're near the start, ${this.route.from}.` : "You're on the route.";
    if (near && Math.abs(near.s - fix.s) < 4) {
      const d = near.s - fix.s;
      place = Math.abs(d) < 1.2 ? `You're beside ${near.name}.` : `You're ${plural(this.steps(Math.abs(d), stride), "step")} ${d > 0 ? "before" : "past"} ${near.name}.`;
    }
    return `${place} ${left} to ${this.route.name}. ${this.ahead(fix.s, stride)}`;
  }

  update(m: Moment): Cue[] {
    const out: Cue[] = [];
    if (this.phase === "arrived") return out;
    const { fix, now } = m;

    if (fix.sure >= 0.5) {
      this.unsureSince = null;
      this.sureSince ??= now;
    } else if (fix.sure < 0.36) {
      this.sureSince = null;
      this.unsureSince ??= now;
    }

    if (this.phase === "finding" || this.phase === "lost") {
      if (this.sureSince !== null && now - this.sureSince > 700) {
        const again = this.phase === "lost";
        this.phase = "walking";
        this.top = fix.s;
        // Do not read out things already behind us.
        for (const [i, x] of this.stops.entries()) if (x.s < fix.s - 0.3) this.said.add(`${i}:near`).add(`${i}:now`);
        const total = this.count(fix.s, this.route.length, m.stride);
        if (m.here && this.route.length - fix.s < 1) {
          this.phase = "arrived";
          return [cue("arrive", `You're already at ${this.route.name}.`)];
        }
        const face = m.here || again ? faceWords(m.off) : "";
        const rest = `${face ? `${face} Then ` : ""}${face ? this.ahead(fix.s, m.stride).replace(/^./, (c) => c.toLowerCase()) : this.ahead(fix.s, m.stride)}`;
        out.push(
          m.here && !again
            ? cue("turn", `You're ${m.here}. ${plural(total, "step")} to ${this.route.name}. ${rest}`)
            : again || fix.s > 3
              ? cue("turn", `${again ? "Found it." : "I know this spot."} ${plural(total, "step")} to go. ${rest}`)
              : cue("turn", `${plural(total, "step")} to ${this.route.name}. ${rest}`),
        );
      }
      return [...out, ...this.hazards(m)];
    }

    if (this.unsureSince !== null && now - this.unsureSince > 2600) {
      this.phase = "lost";
      this.veerSince = null;
      return [cue("stop", "Stop. I've lost my place. Turn slowly while I look.")];
    }

    const s = fix.s;
    // Stairs fill the picture: the steps are the way, not something in it.
    if (!this.stairs(s, 1.6)) out.push(...this.hazards(m));
    this.top = Math.max(this.top, s);
    this.at = s;
    // Below here everything depends on knowing where we are.
    if (fix.sure < 0.42) return out;

    if (this.route.length - s < 1.0) {
      this.phase = "arrived";
      return [cue("arrive", `You've arrived. ${this.route.name}.`)];
    }

    const flight = this.stairs(s);
    this.stops.forEach((x, i) => {
      // On the stairs, only the stairs matter. "Turn now" halfway up could hurt someone.
      if (flight && x.kind !== "stairs") return;
      // Nothing beyond the next staircase is worth hearing before it.
      if (this.route.stairs?.some((y) => s <= y.s && x.s > y.s + 0.6)) return;
      const d = x.s - s;
      /** `until`: how far along it stops being true, for a line that has to wait its turn to be spoken. */
      const once = (key: string, until: number, make: () => Cue) => {
        if (this.said.has(`${i}:${key}`)) return;
        this.said.add(`${i}:${key}`);
        out.push({ ...make(), good: () => this.at < until && (x.kind === "stairs" || !this.stairs(this.at - STAIR_SLACK)) });
      };
      if (x.kind === "turn") {
        const leads = this.route.stairs?.find((y) => y.s > x.s - 0.6 && y.s < x.s + 2.4);
        // Said together with the stairs it leads to.
        if (d < 5 && d > 2.2 && !leads) once("near", x.s - 0.7, () => cue("turn", `In ${plural(this.steps(d, m.stride), "step")}, ${turnWords(x.angle)}.`, `Coming up, ${turnWords(x.angle)}.`));
        const before = this.stops[i - 1];
        const waiting = before?.kind === "turn" && !this.said.has(`${i - 1}:now`);
        // Stairs are the one place where turning early is worse than turning late.
        const ready = leads ? 0.6 : 1.15;
        if (d < (before?.kind === "turn" ? Math.min(ready, (x.s - before.s) * 0.7) : ready) && d > -0.6 && !waiting)
          once("now", x.s + 0.8, () => {
            this.said.add(`${i}:near`);
            this.afterTurn = x;
            const words = turnWords(x.angle);
            // The next one may come before there is time to say it.
            const soon = this.stops.find((y): y is Stop & { kind: "turn" } => y.kind === "turn" && y.s > x.s && y.s - x.s < 2);
            if (soon) this.said.add(`${this.stops.indexOf(soon)}:near`);
            const now = `${words[0].toUpperCase()}${words.slice(1)} now${soon ? `, then ${turnWords(soon.angle).replace("turn ", "")}` : ""}.`;
            if (!leads || soon) return cue("turn", now);
            // Held up behind the longer warning, they may have turned by now. The edge still matters.
            return cue("turn", `${now} Feel for the first stair.`, () => (this.at < leads.s ? `${now} Feel for the first stair.` : "Feel for the first stair."));
          });
      } else if (x.kind === "stairs") {
        const { stairs } = x;
        const left = (x.stairs.end - s) / this.tread;
        const turns = this.turnsTo(s, stairs);
        const way = turns.length ? turnList(this.stops, turns[0].s - 0.1, stairs.s + 0.6) : "";
        const first = (turns[0]?.s ?? x.s) - s;
        if (d < 5 && d > (first < 2 ? 3.2 : 1.9)) once("near", x.s - 1.5, () => cue("turn", `In ${plural(this.steps(first, m.stride), "step")}, ${way ? `${way}, to ` : ""}${stairWords(stairs)}. Find the railing.`, `${stairs.up ? "Up" : "Down"} stairs coming up. Find the railing.`));
        // Said early on purpose: the map can be out by a step or so, and a cane or foot has to find the edge.
        if ((d < 1.7 || (first < 2 && d < 3.2)) && left > 2)
          once("now", stairs.end, () => {
            this.said.add(`${i}:near`);
            const ahead = way ? `${way}, then ${stairWords(stairs)}, about ${stairs.steps}.` : `${stairWords(stairs)} just ahead, about ${stairs.steps}. Feel for the first one.`;
            return cue("stop", `Slow down. ${ahead.replace(/^./, (c) => c.toUpperCase())}`);
          });
        if (left < 3.6 && left > 0.4 && stairs.steps > 5 && this.said.has(`${i}:now`)) once("last", stairs.end - 0.15, () => {
            const next = this.stops.find((y): y is Stop & { kind: "turn" } => y.kind === "turn" && y.s > stairs.end - 0.4 && y.s < stairs.end + 1);
            return cue("turn", `About 3 stairs left, so feel for the floor.${next ? ` Then ${turnWords(next.angle)}.` : ""}`);
          });
        if (left < -2.2 && left > -8 && this.said.has(`${i}:now`) && !this.cornerBy(s)) once("off", Infinity, () => cue("info", this.ahead(s, m.stride)));
      } else if (x.kind === "landmark") {
        if (d < (this.home ? 1.3 : 2.4) && d > -0.4) once("near", x.s + 1, () => cue("info", `${x.landmark.name}, ${x.landmark.side === "ahead" ? "straight ahead" : `on your ${x.landmark.side}`}.`));
      } else if (d < 4.5 && d > 1.4) {
        once("near", Infinity, () => cue("info", `${this.route.name} in ${plural(this.steps(d, m.stride), "step")}.`, `${this.route.name} is just ahead.`));
      }
    });

    if (this.afterTurn && s > this.afterTurn.s + 1 && Math.abs(m.off) < 0.4) {
      this.afterTurn = null;
      if (!this.cornerBy(s)) out.push({ ...cue("info", `Good. ${this.ahead(s, m.stride)}`), good: () => this.at < s + 1.2 });
    }

    const nearTurn = this.stops.some((x) => x.kind === "turn" && Math.abs(x.s - s) < (Math.abs(m.off) > 2.3 ? 1 : 2.4));
    if (!nearTurn && Math.abs(m.off) > 0.42) {
      this.veerSince ??= now;
      if (now - this.veerSince > 1300 && now - this.lastVeer > 5000) {
        this.lastVeer = now;
        const side = m.off > 0 ? "left" : "right";
        out.push(cue("turn", Math.abs(m.off) > 2.3 ? "Turn around." : Math.abs(m.off) > 1 ? `Turn to your ${side}.` : `Bear ${side}.`));
      }
    } else this.veerSince = null;
    return out;
  }

  private hazards(m: Moment): Cue[] {
    if (!m.way) return [];
    // Walls are meant to be there at corners and at the end of the route.
    const turnSoon = this.phase === "walking" && this.stops.some((x) => x.kind !== "landmark" && x.kind !== "stairs" && x.s - m.fix.s < 3.2 && x.s - m.fix.s > -1.4);
    // Once told "clear on the right", someone is already moving right: do not change sides on them.
    const c = hazardCue(m.way, m.stride, m.thing ?? null, turnSoon, this.lastHazard.side);
    if (!c) {
      this.hazardLooks = 0;
      if (m.now - this.hazardSeen > 900) this.lastHazard = { at: -Infinity, d: Infinity, steps: Infinity, side: null };
      return [];
    }
    this.hazardSeen = m.now;
    // A door frame crosses the view for a moment; a real obstacle stays. Close ones get less benefit of the doubt.
    if (++this.hazardLooks < (c.d < 0.9 ? 2 : 3)) return [];
    // Say it once, then again only when it has become much closer.
    const closer = c.d < this.lastHazard.d * 0.55 && c.steps < this.lastHazard.steps;
    if (!closer && m.now - this.lastHazard.at < 9000) return [];
    this.lastHazard = { at: m.now, d: c.d, steps: c.steps, side: c.side ?? this.lastHazard.side };
    return [cue("hazard", c.text)];
  }

  /** Take over from the guide for an earlier plan, without repeating its warnings. */
  after(old: Guide): this {
    [this.lastHazard, this.hazardSeen, this.hazardLooks, this.lastSaid] = [old.lastHazard, old.hazardSeen, old.hazardLooks, old.lastSaid];
    return this;
  }
  /** Carry on straight away with another plan to the same place. */
  follow(said: string): Cue {
    this.phase = "walking";
    return cue("turn", said);
  }

  remember(text: string) {
    this.lastSaid = text;
  }
  get last() {
    return this.lastSaid || "Nothing yet.";
  }
}

export type Hazard = { text: string; d: number; steps: number; side: Side | null };

/** Words for what is in the way, or null when it is not worth interrupting. `told` is the open side already given for it. */
export function hazardCue(way: Way, stride: number, thing: string | null, expectWall = false, told: Side | null = null): Hazard | null {
  const cue = (what: string, d: number, sides: boolean): Hazard => {
    const steps = Math.max(1, Math.round(d / clamp(stride, 0.3, 1.1)));
    const open = sides ? openSide(way) : null;
    const side = told && open !== told ? null : open;
    const where = side ? ` Clear on the ${side}.` : "";
    return { d, steps, side, text: `${what}, ${plural(steps, "step")} ahead.${where}` };
  };
  if (way.head < 2.6 && way.head <= way.centre + 0.4) return cue("Watch your head", way.head, true);
  if (way.centre > 2.7) return null;
  // Mid-corner the camera sweeps across walls at odd angles; only speak up for a known object or something close.
  if (expectWall && !thing && way.centre > 0.75) return null;
  if (way.wall && !thing) return way.centre < 1.6 ? cue("Wall", way.centre, false) : null;
  return cue(thing ? `${thing[0].toUpperCase()}${thing.slice(1)}` : "Something in the way", way.centre, true);
}

/** Answers "what's ahead?" out loud, always. */
export function describe(way: Way | null, stride: number, things: { name: string; side: string; d: number }[]): string {
  const parts: string[] = [];
  const steps = (d: number) => plural(Math.max(1, Math.round(d / (stride || STRIDE))), "step");
  if (way) {
    const near = Math.min(way.centre, way.head);
    if (way.head < way.centre && way.head < 4) parts.push(`Something at head height, ${steps(way.head)} ahead.`);
    else if (near === Infinity) parts.push("The way ahead is clear for at least fifteen feet.");
    else parts.push(way.wall ? `A wall ${steps(near)} ahead.` : `Clear for ${steps(near)}.`);
    const side = near < 3 ? openSide(way) : null;
    if (side) parts.push(`Open on the ${side}.`);
  }
  const listed = things.slice(0, 4).map((t) => `${t.name} ${t.side}, ${steps(t.d)}`);
  if (listed.length) parts.push(`I can see: ${listed.join("; ")}.`);
  return parts.join(" ") || "I can't tell yet. Hold the phone up and steady.";
}
