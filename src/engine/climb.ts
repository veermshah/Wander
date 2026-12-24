/**
 * Notices stairs from the camera alone, while someone maps or records.
 *
 * One camera can't measure a drop, but stairs still give themselves away. Hold
 * the phone at chest height on a level floor and the floor comes into view
 * every few steps. On stairs it stays out of view for a whole flight: going up,
 * the stairs rise in front like a ramp, and going down there is no floor at all.
 */
import { groundPlane, type Hold } from "./space";

export type Climb = -1 | 0 | 1;
/** They started (1 up, -1 down) or finished (0) climbing at this step count, which can be a little while ago. */
export type Change = { way: Climb; at: number };

/** Level walking goes about 5 steps without a view of the floor; a flight of stairs goes 15 or more. */
const BLIND = 9;
/** The floor was last seen about this many steps before the first stair, and is seen again as long after the last one. */
const BEFORE = 2;
const AFTER = 1.5;
/** Fewer stairs than this are a step or two, not a flight. */
const FLIGHT = 4;

export class StairSense {
  way: Climb = 0;
  /** Step count when level floor was last in view. */
  private floor: number | null = null;
  private level = 0;
  private looks = 0;
  private ramps = 0;
  /** Steps taken with the phone tipped up or right down, when not seeing the floor means nothing. */
  private away = 0;
  private last: number | null = null;
  private began = 0;

  update(depth: Float32Array, hold: Hold, steps: number): Change | null {
    return this.see(hold.tilt > 0.08 && hold.tilt < 0.75 ? groundPlane(depth, hold) : null, steps);
  }

  /** `ground` is the surface in front of their feet, or null when the phone isn't pointing at it. */
  see(ground: { rise: number; share: number } | null, steps: number): Change | null {
    const took = steps - (this.last ?? steps);
    this.last = steps;
    this.floor ??= steps;
    if (!ground) {
      this.away += took;
      return null;
    }
    const clear = ground.share > 0.6;
    this.level = clear && Math.abs(ground.rise) < 0.3 ? this.level + 1 : 0;
    if (this.level >= 2) {
      const { way } = this;
      this.floor = steps;
      this.looks = this.ramps = this.away = 0;
      this.way = 0;
      return way ? { way: 0, at: Math.max(this.began + FLIGHT, steps - AFTER) } : null;
    }
    if (took <= 0) return null;
    this.looks++;
    if (clear && ground.rise > 0.5 && ground.rise < 1.7) this.ramps++;
    const blind = steps - this.floor - this.away;
    if (this.way || blind < BLIND || this.looks < 6) return null;
    this.way = this.ramps / this.looks > 0.18 ? 1 : -1;
    this.began = this.floor + BEFORE;
    return { way: this.way, at: this.began };
  }

  /** They said so themselves, or said it was wrong. */
  set(way: Climb, steps: number) {
    this.way = way;
    this.began = this.floor = steps;
    this.level = this.looks = this.ramps = this.away = 0;
  }
}
