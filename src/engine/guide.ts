/** Decides what to say and when. Quiet is the default. */
import { clamp } from "./math";
import { stopsOf, turnWords, type Stop } from "./route";
import { openSide, type Way } from "./space";
import type { Fix } from "./follower";
import { STRIDE, type Route, type Side } from "./types";

export type Cue = {
  text: string;
  kind: "stop" | "turn" | "hazard" | "info" | "arrive";
  /** Higher interrupts lower. */
  rank: number;
  /** What to say instead when it had to wait its turn. */
  late?: string;
};

const RANK = { stop: 5, hazard: 4, turn: 3, arrive: 4, info: 1 } as const;
const cue = (kind: Cue["kind"], text: string, late?: string): Cue => ({ kind, text, rank: RANK[kind], ...(late ? { late } : {}) });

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
};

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
  private afterTurn: Stop | null = null;
  private lastSaid = "";
  private top = 0;

  constructor(readonly route: Route) {
    this.stops = stopsOf(route);
  }

  steps(metres: number, stride: number) {
    return Math.max(1, Math.round(metres / clamp(stride, 0.3, 1.1)));
  }

  next(s: number, kinds: Stop["kind"][] = ["turn", "end"]): Stop {
    return this.stops.find((x) => x.s > s + 0.2 && kinds.includes(x.kind)) ?? this.stops[this.stops.length - 1];
  }

  /** "Straight on for about 12 steps, then turn left." */
  ahead(s: number, stride: number): string {
    const n = this.next(s);
    const steps = plural(this.steps(n.s - s, stride), "step");
    if (n.kind === "turn") return `Straight on for about ${steps}, then ${turnWords(n.angle)}.`;
    return `Straight on for about ${steps} to ${this.route.name}.`;
  }

  /** Answers "where am I?" */
  where({ fix, stride }: Pick<Moment, "fix" | "stride">): string {
    if (this.phase === "arrived") return `You're at ${this.route.name}.`;
    if (this.phase !== "walking") return "I'm not sure yet. Hold the phone up and turn slowly.";
    const left = plural(this.steps(this.route.length - fix.s, stride), "step");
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
        const total = this.steps(this.route.length - fix.s, m.stride);
        out.push(
          again || fix.s > 3
            ? cue("turn", `${again ? "Found it." : "I know this spot."} ${plural(total, "step")} to go. ${this.ahead(fix.s, m.stride)}`)
            : cue("turn", `${plural(total, "step")} to ${this.route.name}. ${this.ahead(fix.s, m.stride)}`),
        );
      }
      return [...out, ...this.hazards(m)];
    }

    if (this.unsureSince !== null && now - this.unsureSince > 2600) {
      this.phase = "lost";
      this.veerSince = null;
      return [cue("stop", "Stop. I've lost my place. Turn slowly while I look.")];
    }

    out.push(...this.hazards(m));
    const s = fix.s;
    this.top = Math.max(this.top, s);
    // Below here everything depends on knowing where we are.
    if (fix.sure < 0.42) return out;

    if (this.route.length - s < 1.0) {
      this.phase = "arrived";
      return [cue("arrive", `You've arrived. ${this.route.name}.`)];
    }

    this.stops.forEach((x, i) => {
      const d = x.s - s;
      const once = (key: string, make: () => Cue) => {
        if (this.said.has(`${i}:${key}`)) return;
        this.said.add(`${i}:${key}`);
        out.push(make());
      };
      if (x.kind === "turn") {
        if (d < 5 && d > 2.2) once("near", () => cue("turn", `In ${plural(this.steps(d, m.stride), "step")}, ${turnWords(x.angle)}.`, `Coming up, ${turnWords(x.angle)}.`));
        if (d < 1.15 && d > -0.6)
          once("now", () => {
            this.said.add(`${i}:near`);
            this.afterTurn = x;
            const words = turnWords(x.angle);
            return cue("turn", `${words[0].toUpperCase()}${words.slice(1)} now.`);
          });
      } else if (x.kind === "landmark") {
        if (d < 2.4 && d > -0.4) once("near", () => cue("info", `${x.landmark.name}, ${x.landmark.side === "ahead" ? "straight ahead" : `on your ${x.landmark.side}`}.`));
      } else if (d < 4.5 && d > 1.4) {
        once("near", () => cue("info", `${this.route.name} in ${plural(this.steps(d, m.stride), "step")}.`, `${this.route.name} is just ahead.`));
      }
    });

    if (this.afterTurn && s > this.afterTurn.s + 1 && Math.abs(m.off) < 0.4) {
      this.afterTurn = null;
      out.push(cue("info", `Good. ${this.ahead(s, m.stride)}`));
    }

    const nearTurn = this.stops.some((x) => x.kind === "turn" && Math.abs(x.s - s) < 2.4);
    if (!nearTurn && Math.abs(m.off) > 0.42) {
      this.veerSince ??= now;
      if (now - this.veerSince > 1300 && now - this.lastVeer > 5000) {
        this.lastVeer = now;
        out.push(cue("turn", `Bear ${m.off > 0 ? "left" : "right"}.`));
      }
    } else this.veerSince = null;
    return out;
  }

  private hazards(m: Moment): Cue[] {
    if (!m.way) return [];
    // Walls are meant to be there at corners and at the end of the route.
    const turnSoon = this.phase === "walking" && this.stops.some((x) => x.kind !== "landmark" && x.s - m.fix.s < 3.2 && x.s - m.fix.s > -1.4);
    // Once told "clear on the right", someone is already moving right: do not change sides on them.
    const c = hazardCue(m.way, m.stride, m.thing ?? null, turnSoon, this.lastHazard.side);
    if (!c) {
      if (m.now - this.hazardSeen > 900) this.lastHazard = { at: -Infinity, d: Infinity, steps: Infinity, side: null };
      return [];
    }
    this.hazardSeen = m.now;
    // Say it once, then again only when it has become much closer.
    const closer = c.d < this.lastHazard.d * 0.55 && c.steps < this.lastHazard.steps;
    if (!closer && m.now - this.lastHazard.at < 9000) return [];
    this.lastHazard = { at: m.now, d: c.d, steps: c.steps, side: c.side ?? this.lastHazard.side };
    return [cue("hazard", c.text)];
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
