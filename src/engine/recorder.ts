/** Turns one walk into a route. */
import { packPlaces } from "./place";
import { clamp, wrap } from "./math";
import { unproject, type Hold } from "./space";
import { STRIDE, VIEW, type Landmark, type Route, type Side, type Sight, type Stairs } from "./types";

const { w: W, h: H } = VIEW;

/** Metres to whole centimetres, within what a file can hold. */
export const cm = (v: number) => clamp(Math.round(v * 100), -32000, 32000);

/** A few hundred measured dots around the phone, more of them where the picture has edges: x, y, z in metres, and brightness. */
export function dots(sight: Sight, yaw: number, scale: number, hold: Hold, most = 460): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  for (let tries = 0; tries < most * 5.6 && out.length < most; tries++) {
    const col = 2 + Math.floor(Math.random() * (W - 4));
    const row = 2 + Math.floor(Math.random() * (H - 4));
    const i = row * W + col;
    const d = sight.depth[i];
    const z = d * scale;
    if (z < 0.4 || z > 4.6) continue;
    // Skip the smear between a near thing and the wall behind it.
    if (Math.abs(sight.depth[i + 2] - sight.depth[i - 2]) > d * 0.14 || Math.abs(sight.depth[i + 2 * W] - sight.depth[i - 2 * W]) > d * 0.2) continue;
    const edge = Math.abs(sight.luma[i + 1] - sight.luma[i - 1]) + Math.abs(sight.luma[i + W] - sight.luma[i - W]);
    if (Math.random() > 0.16 + edge / 60) continue;
    const [right, up, ahead] = unproject(col, row, z, hold);
    if (up < -0.15 || up > 2.8) continue;
    out.push([c * right + sn * ahead, Math.max(0, up), sn * right - c * ahead, clamp(90 + edge * 2.4, 0, 255)]);
  }
  return out;
}

export class Recorder {
  private s: number[] = [];
  private yaw: number[] = [];
  private places: Float32Array[] = [];
  private cloud: number[] = [];
  private shade: number[] = [];
  private lastAt = -Infinity;
  private x = 0;
  private z = 0;
  private walked = 0;
  private cloudAt = -1;
  landmarks: Landmark[] = [];
  flights: Stairs[] = [];
  distance = 0;

  /** Feed every camera look, with the step count and heading at that moment. */
  add(sight: Sight, steps: number, yaw: number, scale: number, hold: Hold) {
    this.distance = Math.max(this.distance, steps * STRIDE);
    const moved = this.distance - this.walked;
    this.x += Math.sin(yaw) * moved;
    this.z -= Math.cos(yaw) * moved;
    this.walked = this.distance;
    const last = this.s.length - 1;
    const far = last < 0 || this.distance - this.s[last] >= 0.35;
    const turned = last >= 0 && Math.abs(wrap(yaw - this.yaw[last])) > 0.2;
    if (!(far || turned || sight.at - this.lastAt > 4000)) return false;
    this.s.push(this.distance);
    this.yaw.push(yaw);
    this.places.push(sight.place);
    this.lastAt = sight.at;
    if (this.cloudAt < 0 || this.distance - this.cloudAt >= 0.6 || turned) {
      this.cloudAt = this.distance;
      for (const [x, y, z, tone] of dots(sight, yaw, scale, hold)) {
        this.cloud.push(cm(this.x + x), cm(y), cm(this.z + z));
        this.shade.push(tone);
      }
    }
    return true;
  }

  mark(name: string, side: Side, s = this.distance) {
    const l: Landmark = { id: Math.random().toString(36).slice(2, 9), s, name, side };
    this.landmarks.push(l);
    return l;
  }

  /** Call with the way they go, and with 0 on reaching the end. `from` is the step count it began at, when that is only known later. */
  stairs(way: -1 | 0 | 1, from = Infinity) {
    const s = clamp(from * STRIDE, 0, this.distance);
    const last = this.flights[this.flights.length - 1];
    if (last?.end === Infinity) {
      last.end = Math.max(last.s + STRIDE, s);
      last.steps = Math.max(1, Math.round((last.end - last.s) / STRIDE));
    }
    if (way) this.flights.push({ s: Math.max(s, last?.end ?? 0), end: Infinity, up: way > 0, steps: 0 });
  }
  /** It wasn't stairs after all. */
  level() {
    if (this.flights[this.flights.length - 1]?.end === Infinity) this.flights.pop();
  }

  get count() {
    return this.s.length;
  }

  finish(name: string, from: string, practice = false): Route {
    if (this.s.length < 6 || this.distance < 2) throw new Error("That walk was too short to follow later. Walk at least ten steps.");
    if (this.flights[this.flights.length - 1]?.end === Infinity) this.stairs(0);
    const { mean, places } = packPlaces(this.places);
    return {
      version: 1,
      id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
      name,
      from,
      createdAt: new Date().toISOString(),
      length: this.distance,
      s: Float32Array.from(this.s),
      yaw: Float32Array.from(this.yaw),
      mean,
      places,
      landmarks: this.landmarks,
      ...(this.flights.length ? { stairs: this.flights } : {}),
      cloud: Int16Array.from(this.cloud),
      shade: Uint8Array.from(this.shade),
      ...(practice ? { practice: true } : {}),
    };
  }
}

/** The path the recorder walked, rebuilt from distances and headings, in metres. */
export function pathOf(route: Pick<Route, "s" | "yaw">): { x: number; z: number; s: number; yaw: number }[] {
  let x = 0;
  let z = 0;
  let last = 0;
  return Array.from(route.s, (s, k) => {
    const d = s - last;
    x += Math.sin(route.yaw[k]) * d;
    z -= Math.cos(route.yaw[k]) * d;
    last = s;
    return { x, z, s, yaw: route.yaw[k] };
  });
}
