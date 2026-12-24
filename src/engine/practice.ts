/** A walker inside a practice building, with the wobble and sensor error of a real one. */
import { along, CHAIR, HALLWAY, PATH_LENGTH, walkable, type World } from "@/world/building";
import { groundAt, HOUSE, NAMED, nearest, RISERS, sampleAt, through, TOUR, UP, walkThrough, type Place, type Sample } from "@/world/house";
import { SimCamera, type BuildingVariant } from "@/world/render";
import type { Body } from "./body";
import { clamp, gaussian, lerp, rng, wrap } from "./math";

export type Drive = { forward: number; turn: number };

/** Somewhere to practise: a path to follow and floors to stand on. */
export type Track = {
  world: World;
  /** How far the path goes, in metres or in seconds: whichever `at` takes. */
  length: number;
  at(s: number): { x: number; y: number; z: number; yaw: number; steps?: number };
  /** Floor height here, or null where nobody can stand. */
  ground(x: number, z: number, near: number, cluttered: boolean): number | null;
};

const HALL: Track = {
  world: HALLWAY,
  length: PATH_LENGTH,
  at: (s) => ({ ...along(s), y: 0 }),
  ground(x, z, _near, cluttered) {
    const [cx, , cz] = CHAIR[4].at;
    return walkable(x, z, 0.28) && !(cluttered && Math.hypot(x - cx, z - cz) < 0.42) ? 0 : null;
  },
};

/** A walk through the practice house. */
export const houseTrack = (samples: Sample[]): Track => ({
  world: HOUSE,
  length: samples[samples.length - 1].t,
  at: (t) => sampleAt(samples, t),
  ground: (x, z, near, cluttered) =>
    cluttered && HOUSE.clutter.some((b) => Math.abs(b.at[1] - b.size[1] / 2 - near) < 0.3 && Math.abs(x - b.at[0]) < b.size[0] / 2 + 0.15 && Math.abs(z - b.at[2]) < b.size[2] / 2 + 0.15) ? null : groundAt(x, z, near),
});

/** The walk someone mapping the practice house would take. */
export const mappingTrack = () => houseTrack(walkThrough(TOUR).samples);
/** To a named room, starting on the other floor so there are stairs to try. */
export function roomTrack(name: string, from?: Place): Track {
  const to = NAMED.find((x) => x.name === name)?.place ?? "kitchen";
  const upstairs = to === "bedroom" || to === "bathroom" || to === "office";
  return houseTrack(walkThrough(through(from ?? (upstairs ? "living" : "office"), to)).samples);
}

export class PracticeBody implements Body {
  readonly kind = "practice";
  height = 1.32;
  x = 0;
  /** Height of the floor being stood on. */
  y = 0;
  z = 0;
  heading = 0;
  /** null when someone is driving. */
  auto: { speed: number } | null;
  drive: Drive = { forward: 0, turn: 0 };
  /** True distance along the route; only for tests and the demo's own bookkeeping. */
  s = 0;
  /** Held still until the guide is ready. */
  waiting = true;
  private settle = 0;
  private walked = 0;
  private wobble = 0;
  private side = 0;
  private drift = 0;
  private camera: SimCamera | null = null;
  private last: number | null = null;
  private frame = 0;
  private track: Track;
  private g: () => number;
  private stride: number;
  private sway: number;

  constructor(
    private options: { auto?: number; variant?: BuildingVariant; stride?: number; seed?: number; start?: number; sway?: number; track?: Track; /** Radians the phone looks down. */ tilt?: number; /** Radians the motion sensor drifts every second. */ drift?: number } = {},
  ) {
    this.track = options.track ?? HALL;
    this.auto = options.auto ? { speed: options.auto } : null;
    this.stride = options.stride ?? 0.7;
    this.sway = options.sway ?? 1;
    this.g = gaussian(rng(options.seed ?? 5));
    this.s = options.start ?? 0;
    const p = this.track.at(this.s);
    [this.x, this.y, this.z, this.heading] = [p.x, p.y, p.z, p.yaw];
  }

  async start() {
    this.camera = new SimCamera(this.options.variant, this.track.world);
    this.last = performance.now();
    const loop = () => {
      const now = performance.now();
      if (!this.waiting) this.advance(Math.min(0.1, (now - (this.last ?? now)) / 1000));
      this.last = now;
      this.frame = requestAnimationFrame(loop);
    };
    this.frame = requestAnimationFrame(loop);
  }

  /** Move the walker forward by dt seconds. */
  advance(dt: number) {
    if (dt <= 0) return;
    const before = [this.x, this.z, this.y];
    const { track } = this;
    const hall = track === HALL;
    let counted: number | null = null;
    if (this.auto) {
      const speed = this.s < track.length - 0.15 ? this.auto.speed : 0;
      const from = track.at(this.s).steps;
      this.s = Math.min(track.length, this.s + speed * dt);
      const p = track.at(this.s);
      if (p.steps !== undefined && from !== undefined) counted = (p.steps - from) * (this.options.stride ? 0.6 / this.options.stride : 1);
      const look = hall ? along(Math.min(PATH_LENGTH, this.s + 0.6)) : p;
      this.wobble += (-this.wobble * 0.5 + this.g() * 0.09 * this.sway * Math.sqrt(1 / dt) * 0.35) * dt * 3;
      // Step round the chair if it is there.
      const [cx, , cz] = CHAIR[4].at;
      const near = hall && this.options.variant?.obstacles ? Math.exp(-(((p.x - cx) ** 2 + (p.z - cz) ** 2) / 1.6)) : 0;
      this.side = lerp(this.side, near * 0.75, clamp(dt * 3, 0, 1));
      // Tight places leave less room to wander.
      const lateral = this.side + this.wobble * (hall ? 1 : 0.6);
      this.x = p.x + Math.cos(p.yaw) * lateral;
      this.z = p.z + Math.sin(p.yaw) * lateral;
      this.y = p.y;
      const facing = look.yaw + this.wobble * 0.35;
      this.settle = Math.max(0, this.settle - dt);
      this.heading = this.settle ? this.heading + wrap(facing - this.heading) * clamp(dt * 5, 0, 1) : facing;
    } else {
      this.heading += this.drive.turn * 1.7 * dt;
      const v = this.drive.forward * 1.15 * dt;
      const nx = this.x + Math.sin(this.heading) * v;
      const nz = this.z - Math.cos(this.heading) * v;
      for (const [x, z] of [[nx, nz], [nx, this.z], [this.x, nz]]) {
        const y = track.ground(x, z, this.y, !!this.options.variant?.obstacles);
        if (y === null) continue;
        [this.x, this.y, this.z] = [x, y, z];
        break;
      }
      // On stairs every step is one stair, however short.
      const rise = Math.abs(this.y - before[2]);
      if (rise > 0.002) counted = (rise / UP) * RISERS;
    }
    const moved = Math.hypot(this.x - before[0], this.z - before[1]);
    this.walked += (counted === null ? moved : counted * this.stride) * (1 + this.g() * 0.03);
    this.drift += this.g() * 0.0009 * Math.sqrt(dt) + (this.options.drift ?? 0) * dt;
  }

  /** Stop walking by itself and wait to be steered. */
  takeOver() {
    this.auto = null;
    this.steer(0, 0);
  }
  steer(forward: number, turn: number) {
    this.drive = { forward, turn };
  }

  /** Change of mind partway through the practice house. */
  walkTo(name: string) {
    if (this.track.world !== HOUSE) return;
    this.track = roomTrack(name, nearest(this.x, this.z, this.y));
    if (this.auto) this.resume(this.auto.speed);
  }

  /** Hand the walk back: pick up the route at the nearest point. */
  resume(speed: number) {
    let best = Infinity;
    for (let s = 0; s <= this.track.length; s += 0.1) {
      const p = this.track.at(s);
      // The same spot is passed more than once in a house, so prefer the pass that is going this way.
      const d = Math.hypot(p.x - this.x, p.z - this.z, (p.y - this.y) * 3) + Math.abs(wrap(p.yaw - this.heading)) * 0.15;
      if (d < best) [best, this.s] = [d, s];
    }
    const p = this.track.at(this.s);
    this.side = (this.x - p.x) * Math.cos(p.yaw) + (this.z - p.z) * Math.sin(p.yaw);
    this.wobble = 0;
    this.settle = 1.5;
    this.auto = { speed };
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.camera?.dispose();
    this.camera = null;
  }

  private bob() {
    return Math.sin((this.walked / this.stride) * Math.PI * 2);
  }

  view() {
    if (!this.camera) return null;
    return this.camera.render({
      x: this.x,
      z: this.z,
      yaw: this.heading,
      height: this.y + this.height + this.bob() * 0.012,
      pitch: -this.tilt(),
      roll: Math.sin((this.walked / this.stride) * Math.PI) * 0.012,
    });
  }
  yaw() {
    return wrap(this.heading + this.drift);
  }
  tilt() {
    return (this.options.tilt ?? 0.17) + this.bob() * 0.01;
  }
  roll() {
    return 0;
  }
  steps() {
    return this.walked / this.stride;
  }
  /** Pipes and beams bend a compass indoors, by the same amount every time at the same spot. */
  compass() {
    const bend = 0.28 * Math.sin(this.x * 1.3 + this.y + 0.4) * Math.cos(this.z * 0.9 - 0.7 * this.y) + 0.16 * Math.sin(this.z * 2.3 + this.x);
    return wrap(this.heading + 0.7 + bend + this.g() * 0.07);
  }
}
