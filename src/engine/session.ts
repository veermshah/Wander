/**
 * One outing with Wander: recording a route or mapping a home, following the
 * way somewhere, or just looking.
 * It joins the phone (or the practice walker) to the model, the guide and the
 * voice, and publishes a small snapshot for the screen.
 */
import type { Body } from "./body";
import { PhoneBody } from "./body";
import { closest, understand } from "./commands";
import { Bearing, Follower, yawAt } from "./follower";
import { describe, Guide, hazardCue, plural, type Cue, together } from "./guide";
import { StairSense, type Climb } from "./climb";
import { clamp, median } from "./math";
import { Pilot } from "./pilot";
import { PracticeBody } from "./practice";
import { Recorder } from "./recorder";
import { Overhead, readWay, Ruler, type Hold, type Way } from "./space";
import { Surveyor } from "./surveyor";
import { HOME_STRIDE, RISE, STRIDE, TREAD, VIEW, type House, type Landmark, type Route, type Side, type Sight, type Spot, type Thing } from "./types";
import { vision } from "./vision";
import { listen, Voice } from "./voice";
import { uprights, wallAngle } from "./walls";
import { FLAT } from "./words";

export type Mode = "walk" | "record" | "map" | "look";
/** Where a walk goes: along a recorded route, or to a spot in a mapped home from wherever they are. */
export type Goal = { route: Route; from?: "start" | "anywhere" } | { house: House; spot: Spot };

export type Snapshot = {
  status: "idle" | "loading" | "running" | "arrived" | "stopped" | "error";
  /** 0-1 while loading */
  progress: number;
  error: string | null;
  said: { text: string; kind: Cue["kind"]; n: number } | null;
  /** Walking: "finding", "walking", "lost" or "arrived". */
  phase: Guide["phase"];
  /** What comes next, for the screen. */
  next: string;
  stepsLeft: number;
  /** 0-1 along the route. */
  along: number;
  /** Steps taken while recording. */
  steps: number;
  landmarks: Landmark[];
  /** Mapping: rooms named so far, floors walked, and whether they are on stairs right now. */
  rooms: { id: string; name: string }[];
  floors: number;
  climbing: Climb;
  /** The way the last stairs went. */
  climbed: Climb;
  /** Goes up when the way changes, so the screen redraws it. */
  plan: number;
  listening: boolean;
};

/** Fast-changing state, read by the live view on every frame. */
export type Live = {
  frame: number;
  sight: Sight | null;
  scale: number;
  hold: Hold;
  way: Way | null;
  /** Where the look was taken from, in the walk's own coordinates. */
  x: number;
  z: number;
  /** Height of the floor being stood on, where it is known. */
  y: number;
  yaw: number;
  s: number;
  off: number;
  sure: number;
  hazard: { d: number; head: boolean } | null;
  /** What the camera recognised, and when. */
  things: Thing[];
  thingsAt: number;
};

const EVERY = 130;
/** Naming things shares the processor with looking, so it runs less often where there is no GPU. */
const nameEvery = () => (vision.backend === "webgpu" ? 1300 : 5000);

export class Session {
  readonly voice = new Voice();
  readonly live: Live = { frame: 0, sight: null, scale: 0.6, hold: { height: 1.3, tilt: 0.15 }, way: null, x: 0, z: 0, y: 0, yaw: 0, s: 0, off: 0, sure: 0, hazard: null, things: [], thingsAt: 0 };
  snapshot: Snapshot = {
    status: "idle",
    progress: 0,
    error: null,
    said: null,
    phase: "finding",
    next: "",
    stepsLeft: 0,
    along: 0,
    steps: 0,
    landmarks: [],
    rooms: [],
    floors: 1,
    climbing: 0,
    climbed: 0,
    plan: 0,
    listening: false,
  };
  private listeners = new Set<() => void>();
  private ruler = new Ruler();
  private overhead = new Overhead();
  private sense = new StairSense();
  private climbFrom = 0;
  private follower: Follower | null = null;
  private bearing = new Bearing();
  private guiding: Guide | null = null;
  private recorder: Recorder | null = null;
  private pilot: Pilot | null = null;
  private surveyor: Surveyor | null = null;
  private things: (Thing & { d: number })[] = [];
  private thingsAt = -Infinity;
  private naming = false;
  private lastSteps = 0;
  private walked = 0;
  private going = false;
  private lock: { release(): Promise<void> } | null = null;
  private lastHazard: { at: number; d: number; steps: number; side: Side | null } = { at: -Infinity, d: Infinity, steps: Infinity, side: null };
  private hazardLooks = 0;
  private known = { name: "", at: -Infinity };
  private n = 0;
  private startedAt = 0;

  constructor(
    readonly mode: Mode,
    readonly body: Body,
    readonly goal: Goal | null = null,
  ) {
    const seed = Math.floor(Math.random() * 1e6);
    if (goal && mode === "walk") {
      if ("house" in goal) this.pilot = new Pilot(goal.house, goal.spot, { seed });
      else {
        this.follower = new Follower(goal.route, { from: goal.from, seed });
        this.guiding = new Guide(goal.route);
      }
    }
    if (mode === "record") this.recorder = new Recorder();
    if (mode === "map") this.surveyor = new Surveyor();
    this.voice.onSay = (text, kind) => {
      this.guide?.remember(text);
      this.set({ said: { text, kind, n: ++this.n } });
    };
  }

  /** The way being followed right now. In a mapped home it changes when they go another way. */
  get route(): Route | null {
    return this.pilot ? (this.pilot.plan?.route ?? null) : this.goal && "route" in this.goal ? this.goal.route : null;
  }
  private get guide(): Guide | null {
    return this.pilot?.guide ?? this.guiding;
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  get = () => this.snapshot;
  private set(part: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...part };
    this.listeners.forEach((f) => f());
  }

  /** Call straight from a tap: phones only grant camera, motion and speech then. */
  async begin() {
    if (this.snapshot.status === "loading" || this.going) return;
    this.voice.unlock();
    this.set({ status: "loading", error: null, progress: vision.progress });
    this.going = true;
    try {
      const body = this.body.start();
      await Promise.all([body, vision.load((progress) => this.going && this.set({ progress }))]);
    } catch (e) {
      this.going = false;
      this.body.stop();
      const message = e instanceof Error ? e.message : String(e);
      const ours = /^(Wander needs|No camera|The camera|This browser)/.test(message);
      this.set({ status: "error", error: ours ? message : "Wander couldn't load its vision model. Check your connection, then try again." });
      return;
    }
    if (!this.going) return this.body.stop();
    if (this.body instanceof PracticeBody) this.body.waiting = false;
    this.lastSteps = this.body.steps();
    this.startedAt = performance.now();
    this.set({ status: "running", phase: this.guide?.phase ?? "walking" });
    if (this.mode === "record") this.say("info", "Recording. Walk at your normal pace.");
    if (this.mode === "map") this.say("info", "Mapping. Walk through every room, and name each one when you're standing in it.");
    if (this.mode === "look") this.say("info", "Looking. I'll warn you if something is close.");
    void this.keepAwake();
    document.addEventListener("visibilitychange", this.keepAwake);
    void this.run();
  }

  private keepAwake = async () => {
    if (document.hidden || !this.going) return;
    const nav = navigator as Navigator & { wakeLock?: { request(kind: "screen"): Promise<{ release(): Promise<void> }> } };
    this.lock = (await nav.wakeLock?.request("screen").catch(() => null)) ?? null;
  };

  private say(kind: Cue["kind"], text: string, rank = 2) {
    this.voice.say({ kind, text, rank });
  }

  private async run() {
    let misses = 0;
    while (this.going) {
      const started = performance.now();
      const view = this.body.view();
      if (view && !document.hidden) {
        try {
          // Read the sensors at the moment of the picture, not after the model has run.
          const at = { steps: this.body.steps(), yaw: this.body.yaw(), compass: this.body.compass(), hold: { height: this.body.height, tilt: this.body.tilt(), roll: this.body.roll() } };
          const sight = await vision.look(view);
          if (!this.going) return;
          this.take(sight, at);
          void this.name(view);
          misses = 0;
        } catch (e) {
          console.warn(e);
          misses++;
          if (misses === 3) await vision.restart().catch(() => {});
          if (misses > 6) {
            this.stop();
            this.set({ status: "error", error: "Wander lost the camera view. Stand still, then start again." });
            return;
          }
        }
      }
      await new Promise((r) => setTimeout(r, Math.max(document.hidden ? 400 : 8, EVERY - (performance.now() - started))));
    }
  }

  /** Where the traveller is this instant, between looks. */
  pose() {
    const { live } = this;
    const yaw = this.body.yaw();
    const since = this.going ? clamp(this.body.steps() - this.lastSteps, 0, 3) * this.stride : 0;
    return { x: live.x + Math.sin(yaw) * since, z: live.z - Math.cos(yaw) * since, yaw };
  }

  private get stride() {
    if (this.pilot) return this.pilot.stride;
    if (this.surveyor) return HOME_STRIDE;
    return STRIDE * (this.follower?.paceRatio ?? 1);
  }
  /** Which way they are climbing right now, as far as the map or their own taps say. */
  private get climb(): Climb {
    if (this.pilot) {
      const flight = this.pilot.guide.stairs(this.pilot.fix.s);
      return this.pilot.locator.at.onStairs ? (flight && !flight.up ? -1 : 1) : 0;
    }
    if (this.follower && this.guiding) {
      const flight = this.guiding.stairs(this.follower.fix.s);
      return flight ? (flight.up ? 1 : -1) : 0;
    }
    return this.snapshot.climbing;
  }

  private take(sight: Sight, at: { steps: number; yaw: number; compass: number | null; hold: Hold }) {
    const live = this.live;
    let took = at.steps - this.lastSteps;
    this.lastSteps = at.steps;
    // Without a motion sensor the camera has to find progress on its own, so let the guesses creep.
    if (this.body instanceof PhoneBody && !this.body.moving) took = 0.1;
    const writer = this.recorder ?? this.surveyor;
    const change = writer && this.sense.update(sight.depth, at.hold, at.steps);
    if (change) this.stairs(change.way, change.at);
    const { climb } = this;
    // A stair is a short step along, whoever is taking it.
    const moved = took * (climb ? TREAD : this.stride);
    this.walked += moved;
    live.x += Math.sin(at.yaw) * moved;
    live.z -= Math.cos(at.yaw) * moved;
    live.yaw = at.yaw;
    live.hold = at.hold;
    live.y = this.pilot ? this.pilot.locator.at.y : live.y + climb * took * RISE;
    live.scale = this.ruler.update(sight.depth, at.hold, climb !== 0);
    live.sight = sight;
    const way = this.overhead.update(readWay(sight.depth, live.scale, at.hold), this.walked, at.yaw);
    live.way = way;
    const now = performance.now();
    const thing = this.inFront(way, now);

    if (this.guide) {
      let cues: Cue[] = [];
      if (this.pilot) {
        this.pilot.step(took, at.yaw);
        cues = this.pilot.update({ now, place: sight.place, yaw: at.yaw, compass: at.compass, wall: wallAngle(uprights(sight.depth, at.hold)), way, thing });
        Object.assign(live, { s: this.pilot.fix.s, off: this.pilot.off, sure: this.pilot.fix.sure });
        if (this.pilot.stuck) {
          this.halt();
          this.set({ status: "error", error: `The map has no way from here to ${this.pilot.spot.name}. Map the home again and walk between the two.` });
          return;
        }
      } else if (this.follower && this.route) {
        this.follower.step(took);
        const fix = this.follower.see(sight.place);
        const off = this.bearing.update(at.yaw, yawAt(this.route, fix.s), fix.sure);
        Object.assign(live, { s: fix.s, off, sure: fix.sure });
        cues = this.guide.update({ now, fix, off, stride: this.stride, way, thing });
      }
      const { s } = live;
      const length = this.guide.route.length;
      // One voice: the most urgent goes first, and the rest wait for it to finish.
      cues.sort((a, b) => b.rank - a.rank);
      const urgent = cues.filter((c) => c.kind === "stop" || c.kind === "hazard" || c.kind === "arrive");
      const rest = cues.filter((c) => !urgent.includes(c));
      urgent.forEach((c) => this.voice.say(c));
      if (rest.length) this.voice.say(together(rest));
      const phase = this.guide.phase;
      this.set({
        phase,
        plan: this.pilot?.plans ?? 0,
        stepsLeft: phase === "arrived" ? 0 : this.guide.count(s, length, this.stride),
        along: phase === "arrived" ? 1 : clamp(s / length, 0, 1),
        next: phase === "walking" ? this.guide.ahead(s, this.stride) : phase === "arrived" ? "" : phase === "lost" ? "Stand still and turn slowly." : this.pilot ? "Working out where you are." : "Looking for the route.",
        ...(phase === "arrived" ? { status: "arrived" as const } : {}),
      });
      if (phase === "arrived") this.halt();
    } else {
      const last = this.lastHazard;
      const cue = climb ? null : hazardCue(way, this.stride, thing, false, last.side);
      this.hazardLooks = cue ? this.hazardLooks + 1 : 0;
      if (cue && this.hazardLooks > (cue.d < 0.9 ? 1 : 2) && ((cue.d < last.d * 0.55 && cue.steps < last.steps) || now - last.at > 9000)) {
        this.lastHazard = { at: now, d: cue.d, steps: cue.steps, side: cue.side ?? last.side };
        this.voice.say({ kind: "hazard", text: cue.text, rank: 4 });
      }
      if (!cue && now - this.lastHazard.at > 2500) this.lastHazard = { at: -Infinity, d: Infinity, steps: Infinity, side: null };
      if (writer) {
        if (this.body instanceof PhoneBody && !this.body.moving && now - this.startedAt > 3500) {
          this.halt();
          this.set({ status: "error", error: "Wander can't feel your steps, so it can't measure the way. Use a phone, and allow motion access when it asks." });
          return;
        }
      }
      if (this.recorder) {
        this.recorder.add(sight, at.steps, at.yaw, live.scale, at.hold);
        this.set({ steps: Math.round(this.recorder.distance / STRIDE), landmarks: [...this.recorder.landmarks] });
      }
      if (this.surveyor) {
        this.surveyor.add(sight, { steps: at.steps, yaw: at.yaw, compass: at.compass, scale: live.scale, hold: at.hold, sharp: this.ruler.stale < 4 });
        this.publish();
      }
    }
    const danger = climb ? null : hazardCue(way, this.stride, thing, false);
    live.hazard = danger && !way.wall ? { d: danger.d, head: way.head < way.centre } : null;
    if (live.hazard) this.voice.tick(live.hazard.d, way.left > way.right + 0.4 ? 0.7 : way.right > way.left + 0.4 ? -0.7 : 0);
    live.frame++;
  }

  /** Names what the camera sees every second or so: slower than looking, and never blocks it. */
  private async name(view: HTMLVideoElement | HTMLCanvasElement) {
    const now = performance.now();
    const close = this.live.way && Math.min(this.live.way.centre, this.live.way.head) < Infinity;
    if (this.naming || now - this.thingsAt < nameEvery() || (this.mode !== "look" && !close)) return;
    this.naming = true;
    try {
      await this.identify(view);
    } catch (e) {
      console.warn("Naming failed", e);
    } finally {
      this.thingsAt = performance.now();
      this.naming = false;
    }
  }

  private async identify(view: HTMLVideoElement | HTMLCanvasElement) {
    const { sight, scale } = this.live;
    const found = await vision.name(view);
    Object.assign(this.live, { things: found, thingsAt: performance.now() });
    if (!sight) return;
    this.things = found
      .map((t) => ({ ...t, d: this.distanceTo(t, sight, scale) }))
      .filter((t) => t.d < 7)
      .sort((a, b) => a.d - b.d);
  }

  private distanceTo(t: Thing, sight: Sight, scale: number) {
    const near: number[] = [];
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 7; j++) {
        const c = Math.floor(clamp(t.x + t.w * (0.2 + 0.1 * i), 0, 0.999) * VIEW.w);
        const r = Math.floor(clamp(t.y + t.h * (0.2 + 0.1 * j), 0, 0.999) * VIEW.h);
        near.push(sight.depth[r * VIEW.w + c] * scale);
      }
    return median(near.sort((a, b) => a - b).slice(0, 30));
  }

  private inFront(way: Way, now: number): string | null {
    if (way.centre === Infinity || way.centre > 4) return null;
    // Up close only part of a thing is in the picture, so keep the name it had from further away.
    if (this.known.name && (now - this.known.at < 2500 || way.centre < 1.1)) {
      if (now - this.known.at < 6000) return this.known.name;
    }
    if (now - this.thingsAt > 3000 || way.centre < 1.1) return null;
    const t = this.things.find((x) => x.matters && x.score > 0.5 && !FLAT.has(x.name) && Math.abs(x.x + x.w / 2 - 0.5) < 0.2 + x.w / 2 && Math.abs(x.d - way.centre) < 1.1);
    if (t) this.known = { name: t.name, at: now };
    return t?.name ?? null;
  }

  /* ------------------------------------------------------- things to ask */

  where() {
    if (this.pilot) this.say("info", this.pilot.guide.where({ fix: this.pilot.fix, stride: this.stride, here: this.pilot.here }), 3);
    else if (this.guide && this.follower) this.say("info", this.guide.where({ fix: this.follower.fix, stride: this.stride }), 3);
    else if (this.surveyor) {
      const { rooms, floors, steps } = this.snapshot;
      this.say("info", `${plural(steps, "step")} mapped, ${plural(floors, "floor")}. ${rooms.length ? `Named so far: ${rooms.map((r) => r.name).join(", ")}.` : "No rooms named yet."}`, 3);
    } else if (this.recorder) this.say("info", `${plural(Math.round(this.recorder.distance / STRIDE), "step")} recorded.`, 3);
  }
  async ahead() {
    const view = this.body.view();
    this.thingsAt = -Infinity;
    if (view && this.going && !this.naming) {
      this.naming = true;
      try {
        await this.identify(view);
        this.thingsAt = performance.now();
      } catch {
        this.things = [];
      } finally {
        this.naming = false;
      }
    }
    // What could be in the way comes first, then furniture, then small things.
    const list = [...this.things].sort((a, b) => b.matters - a.matters || a.d - b.d).map((t) => {
        const x = t.x + t.w / 2;
        return { name: t.name, d: t.d, side: x < 0.36 ? "on the left" : x > 0.64 ? "on the right" : "ahead" };
      });
    this.say("info", describe(this.live.way, this.stride, list), 3);
  }
  repeat() {
    const text = this.snapshot.said?.text ?? "Nothing yet.";
    this.voice.hush();
    this.say("info", text, 3);
  }
  async ask() {
    if (this.snapshot.listening) return;
    this.voice.hush();
    this.set({ listening: true });
    let heard = "";
    try {
      heard = await listen();
    } catch (e) {
      this.set({ listening: false });
      return this.say("info", (e as Error).message, 3);
    }
    this.set({ listening: false });
    if (!heard) return this.say("info", "I didn't hear anything.", 3);
    const c = understand(heard, this.goal && "house" in this.goal ? this.goal.house.spots : []);
    if (c.kind === "where") this.where();
    else if (c.kind === "ahead") void this.ahead();
    else if (c.kind === "repeat") this.repeat();
    else if (c.kind === "stop") this.stop();
    else if (c.kind === "go" && this.pilot) this.redirect(c.place);
    else if (c.kind === "stairs" && (this.recorder || this.surveyor)) {
      this.sense.set(c.way, this.lastSteps);
      this.stairs(c.way, this.lastSteps);
    }
    else if (c.kind === "mark" && this.recorder) this.mark(c.name, "ahead");
    else if (c.kind === "mark" && this.surveyor) this.room(c.name);
    else if (c.kind === "back" && this.surveyor) {
      const spot = closest(c.name, this.snapshot.rooms);
      if (spot) this.backAt(spot.id);
      else this.say("info", `I don't have a room called ${c.name} yet.`, 3);
    } else this.say("info", this.help, 3);
  }
  private get help() {
    if (this.surveyor) return "You can say: this is the kitchen, going upstairs, end of stairs, I'm back at the front door, or stop.";
    if (this.recorder) return "Say “this is the elevator” to name a spot, or “stop”.";
    return `You can say: ${this.pilot ? "take me to, then a room, " : ""}where am I, what's ahead, repeat, or stop.`;
  }
  /** Change of mind partway: go to another room from here. */
  redirect(spot: Spot) {
    if (!this.pilot) return;
    this.pilot.to(spot);
    if (this.body instanceof PracticeBody) this.body.walkTo(spot.name);
    this.set({ plan: this.pilot.plans });
  }
  /** The room being walked to, which a spoken request can change. */
  get destination() {
    return this.pilot?.spot.name ?? (this.goal && "route" in this.goal ? this.goal.route.name : "");
  }

  /* ----------------------------------------------------------- recording */

  /** Remember this spot now; it can be named while walking on. */
  get here() {
    return this.recorder?.distance ?? this.surveyor?.here ?? 0;
  }
  /** The camera noticed stairs, or they said so. `at` is the step count where it began. */
  private stairs(way: Climb, at: number) {
    if (way === this.snapshot.climbing) return;
    // Noticed late, so catch the height up.
    this.live.y += (way || -this.snapshot.climbing) * Math.max(0, this.lastSteps - at) * RISE;
    (this.recorder ?? this.surveyor)?.stairs(way, at);
    if (way) this.climbFrom = at;
    this.set({ climbing: way });
    this.say("info", way ? `Stairs going ${way > 0 ? "up" : "down"}. Take one stair per step.` : `${this.snapshot.climbed > 0 ? "Top" : "Bottom"} of the stairs.`, 3);
    if (way) this.set({ climbed: way });
  }
  /** The camera got it wrong: they have been on a level floor all along. */
  notStairs() {
    this.sense.set(0, this.lastSteps);
    this.surveyor?.stairs(0, this.climbFrom);
    this.recorder?.level();
    this.set({ climbing: 0 });
    this.say("info", "All right, no stairs.", 3);
  }
  private publish() {
    const p = this.surveyor!.progress;
    this.set({ steps: p.steps, floors: p.floors, rooms: p.spots });
  }
  /** Name the room they are in, or were in when `view` was taken. */
  room(name: string, view?: number) {
    const clean = name.trim().slice(0, 80);
    if (!this.surveyor || !clean) return;
    this.surveyor.name(clean[0].toUpperCase() + clean.slice(1), view);
    this.publish();
    this.say("info", `${clean} saved.`);
  }
  backAt(id: string) {
    const name = this.surveyor?.back(id);
    if (name) this.say("info", `Back at ${name}. That helps line up the map.`);
  }
  finishHouse(name: string): House {
    return this.surveyor!.finish(name.trim().slice(0, 80) || "Home", this.body.kind === "practice");
  }
  mark(name: string, side: Side, s?: number) {
    if (!this.recorder || !name.trim()) return;
    const clean = name.trim().slice(0, 80);
    this.recorder.mark(clean[0].toUpperCase() + clean.slice(1), side, s);
    this.set({ landmarks: [...this.recorder.landmarks] });
    this.say("info", `${clean} saved.`);
  }
  finish(name: string, from: string): Route {
    return this.recorder!.finish(name.trim().slice(0, 80) || "New route", from.trim().slice(0, 80) || "the start", this.body.kind === "practice");
  }

  /** Stop looking but leave the last picture up. */
  private halt() {
    this.going = false;
    this.body.stop();
    void this.lock?.release().catch(() => {});
    document.removeEventListener("visibilitychange", this.keepAwake);
  }
  stop() {
    if (this.going) this.halt();
    if (this.snapshot.status !== "arrived") this.set({ status: "stopped" });
  }
  dispose() {
    this.halt();
    this.voice.hush();
    this.listeners.clear();
  }
}
