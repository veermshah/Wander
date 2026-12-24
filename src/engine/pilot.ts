/** Takes someone from wherever they are in a mapped home to a named spot, and plans again when they go another way. */
import type { Fix } from "./follower";
import { cue, faceWords, Guide, type Cue } from "./guide";
import { Locator, type Sense } from "./locator";
import { wrap } from "./math";
import { along, astray, drops, planTo, whereabouts, type Plan } from "./plan";
import type { Way } from "./space";
import { HOME_STRIDE, type House, type Route, type Spot } from "./types";

/** Stands in until we know where they are. */
const nowhere = (name: string): Route => ({
  version: 1, id: "", name, from: "here", createdAt: "", length: 100, landmarks: [],
  s: Float32Array.of(0, 100), yaw: Float32Array.of(0, 0),
  places: new Int8Array(0), mean: new Float32Array(0), cloud: new Int16Array(0), shade: new Uint8Array(0),
});

export class Pilot {
  readonly locator: Locator;
  guide: Guide;
  plan: Plan | null = null;
  fix: Fix = { s: 0, sure: 0, match: 0 };
  /** Radians they face away from the way to go; positive is too far right. */
  off = 0;
  /** Goes up every time the way changes, so the screen can redraw it. */
  plans = 0;
  /** Set when no mapped way leads there. */
  stuck = false;
  private strayed: number | null = null;
  private drops: ReturnType<typeof drops>;
  private warned: { at: number; drop: number } = { at: -Infinity, drop: -1 };

  constructor(
    readonly house: House,
    public spot: Spot,
    options: { start?: number | null; seed?: number } = {},
  ) {
    this.locator = new Locator(house, options);
    this.guide = new Guide(nowhere(spot.name), true);
    this.drops = drops(house);
  }

  /** Go somewhere else instead. */
  to(spot: Spot) {
    this.spot = spot;
    this.plan = null;
    this.plans++;
    this.guide = new Guide(nowhere(spot.name), true).after(this.guide);
  }
  get stride() {
    return HOME_STRIDE * this.locator.paceRatio;
  }
  get here() {
    return whereabouts(this.house, this.locator.at);
  }

  step(n: number, yaw: number) {
    this.locator.step(n, yaw);
  }

  update(m: Sense & { now: number; way: Way | null; thing?: string | null }): Cue[] {
    const at = this.locator.see(m);
    const { now } = m;
    const sure = at.sure >= 0.5;
    const out: Cue[] = [];
    let where = this.plan ? along(this.plan.path, at, this.fix.s) : { s: 0, aside: Infinity };
    const { phase } = this.guide;
    if (sure && phase !== "walking" && phase !== "arrived" && where.aside > 0.8) {
      this.replan();
      this.guide.phase = phase;
      where = { s: 0, aside: 0 };
    } else if (sure && phase === "walking" && where.aside > 1.2) {
      this.strayed ??= now;
      if (now - this.strayed > 1500) {
        this.replan();
        where = { s: 0, aside: 0 };
        if (this.plan) {
          const face = faceWords(astray(this.plan.route, 0, at.yaw));
          const ahead = this.guide.ahead(0, this.stride);
          out.push(this.guide.follow(`New way. ${face ? `${face} Then ${ahead[0].toLowerCase()}${ahead.slice(1)}` : ahead}`));
        }
      }
    } else this.strayed = null;

    this.fix = { s: where.s, sure: this.plan ? at.sure : 0, match: at.match };
    if (this.plan) {
      this.off = astray(this.plan.route, where.s, at.yaw);
      // Well off to the side, the way back to the path matters more than which way the path runs.
      if (where.aside > 0.6) {
        const to = this.plan.path.find((p) => p.s > where.s + 1.5) ?? this.plan.path[this.plan.path.length - 1];
        this.off = wrap(at.yaw - Math.atan2(to.x - at.x, at.z - to.z));
      }
    }
    out.push(...this.guide.update({ now, fix: this.fix, off: this.off, stride: this.stride, way: m.way, thing: m.thing, here: this.here }));
    const drop = this.unplanned(now);
    return drop ? [drop] : out;
  }

  private replan() {
    this.strayed = null;
    this.plan = planTo(this.house, this.locator.at, this.spot);
    this.stuck = !this.plan;
    this.plans++;
    this.guide = new Guide(this.plan?.route ?? nowhere(this.spot.name), true).after(this.guide);
  }

  /** Stairs down that are close ahead but not on the way: the camera can't see a drop, so the map has to. */
  private unplanned(now: number): Cue | null {
    const { at } = this.locator;
    if (at.sure < 0.36 || at.onStairs) return null;
    if (this.guide.phase === "walking" && this.guide.stairs(this.fix.s, 2.5)) return null;
    const i = this.drops.findIndex((d) => {
      const [dx, dz] = [d.x - at.x, d.z - at.z];
      const far = Math.hypot(dx, dz);
      return Math.abs(d.y - at.y) < 0.6 && far < 1.7 && (far < 0.5 ? Math.abs(wrap(at.yaw - d.yaw)) < 1.1 : Math.abs(wrap(Math.atan2(dx, -dz) - at.yaw)) < 0.7 && Math.abs(wrap(at.yaw - d.yaw)) < 1.4);
    });
    if (i < 0 || (this.warned.drop === i && now - this.warned.at < 7000)) return null;
    this.warned = { at: now, drop: i };
    return cue("stop", "Stop. Stairs going down just ahead, and they're not on your way.");
  }
}
