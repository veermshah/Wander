/** A walker inside the practice building, with the wobble and sensor error of a real one. */
import { along, CHAIR, PATH_LENGTH, walkable } from "@/world/building";
import { SimCamera, type BuildingVariant } from "@/world/render";
import type { Body } from "./body";
import { clamp, gaussian, lerp, rng, wrap } from "./math";

export type Drive = { forward: number; turn: number };

export class PracticeBody implements Body {
  readonly kind = "practice";
  height = 1.32;
  x = 0;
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
  private g: () => number;
  private stride: number;
  private sway: number;

  constructor(
    private options: { auto?: number; variant?: BuildingVariant; stride?: number; seed?: number; start?: number; sway?: number } = {},
  ) {
    this.auto = options.auto ? { speed: options.auto } : null;
    this.stride = options.stride ?? 0.7;
    this.sway = options.sway ?? 1;
    this.g = gaussian(rng(options.seed ?? 5));
    this.s = options.start ?? 0;
    const p = along(this.s);
    [this.x, this.z, this.heading] = [p.x, p.z, p.yaw];
  }

  async start() {
    this.camera = new SimCamera(this.options.variant);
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
    const before = [this.x, this.z];
    if (this.auto) {
      const speed = this.s < PATH_LENGTH - 0.15 ? this.auto.speed : 0;
      this.s = Math.min(PATH_LENGTH, this.s + speed * dt);
      const p = along(this.s);
      const look = along(Math.min(PATH_LENGTH, this.s + 0.6));
      this.wobble += (-this.wobble * 0.5 + this.g() * 0.09 * this.sway * Math.sqrt(1 / dt) * 0.35) * dt * 3;
      // Step round the chair if it is there.
      const [cx, , cz] = CHAIR[4].at;
      const near = this.options.variant?.obstacles ? Math.exp(-(((p.x - cx) ** 2 + (p.z - cz) ** 2) / 1.6)) : 0;
      this.side = lerp(this.side, near * 0.75, clamp(dt * 3, 0, 1));
      const lateral = this.side + this.wobble;
      this.x = p.x + Math.cos(p.yaw) * lateral;
      this.z = p.z + Math.sin(p.yaw) * lateral;
      const facing = look.yaw + this.wobble * 0.35;
      this.settle = Math.max(0, this.settle - dt);
      this.heading = this.settle ? this.heading + wrap(facing - this.heading) * clamp(dt * 5, 0, 1) : facing;
    } else {
      this.heading += this.drive.turn * 1.7 * dt;
      const v = this.drive.forward * 1.15 * dt;
      const nx = this.x + Math.sin(this.heading) * v;
      const nz = this.z - Math.cos(this.heading) * v;
      const blocked = (x: number, z: number) => {
        if (!walkable(x, z, 0.28)) return true;
        const [cx, , cz] = CHAIR[4].at;
        return !!this.options.variant?.obstacles && Math.hypot(x - cx, z - cz) < 0.42;
      };
      if (!blocked(nx, nz)) [this.x, this.z] = [nx, nz];
      else if (!blocked(nx, this.z)) this.x = nx;
      else if (!blocked(this.x, nz)) this.z = nz;
    }
    const moved = Math.hypot(this.x - before[0], this.z - before[1]);
    this.walked += moved * (1 + this.g() * 0.03);
    this.drift += this.g() * 0.0009 * Math.sqrt(dt);
  }

  /** Stop walking by itself and wait to be steered. */
  takeOver() {
    this.auto = null;
    this.steer(0, 0);
  }
  steer(forward: number, turn: number) {
    this.drive = { forward, turn };
  }

  /** Hand the walk back: pick up the route at the nearest point. */
  resume(speed: number) {
    let best = Infinity;
    for (let s = 0; s <= PATH_LENGTH; s += 0.1) {
      const p = along(s);
      const d = Math.hypot(p.x - this.x, p.z - this.z);
      if (d < best) [best, this.s] = [d, s];
    }
    const p = along(this.s);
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
      height: this.height + this.bob() * 0.012,
      pitch: -this.tilt(),
      roll: Math.sin((this.walked / this.stride) * Math.PI) * 0.012,
    });
  }
  yaw() {
    return wrap(this.heading + this.drift);
  }
  tilt() {
    return 0.17 + this.bob() * 0.01;
  }
  roll() {
    return 0;
  }
  steps() {
    return this.walked / this.stride;
  }
}
