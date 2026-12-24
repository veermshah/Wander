/** A recorded route as a smooth line on the floor. */
import { wrap } from "@/engine/math";
import { pathOf } from "@/engine/recorder";
import type { Route } from "@/engine/types";
import type { Spot } from "./floor";

const STEP = 0.2;

export class Line {
  private spots: Spot[] = [];
  readonly length: number;
  constructor(route: Pick<Route, "s" | "yaw" | "length">) {
    const raw = pathOf(route);
    this.length = route.length;
    const even: Spot[] = [];
    let k = 0;
    for (let d = 0; d <= route.length + STEP; d += STEP) {
      while (k < raw.length - 2 && raw[k + 1].s < d) k++;
      const a = raw[k];
      const b = raw[Math.min(raw.length - 1, k + 1)];
      const f = b.s > a.s ? Math.min(1.5, Math.max(0, (d - a.s) / (b.s - a.s))) : 0;
      even.push({ x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, yaw: 0 });
    }
    // People weave a little; the line should not.
    const n = even.length;
    this.spots = even.map((_, i) => {
      const r = Math.min(4, i, n - 1 - i);
      let x = 0;
      let z = 0;
      for (let j = i - r; j <= i + r; j++) {
        x += even[j].x;
        z += even[j].z;
      }
      return { x: x / (2 * r + 1), z: z / (2 * r + 1), yaw: 0 };
    });
    this.spots.forEach((p, i) => {
      const a = this.spots[Math.max(0, i - 1)];
      const b = this.spots[Math.min(n - 1, i + 1)];
      p.yaw = Math.atan2(b.x - a.x, a.z - b.z);
    });
  }
  /** Carries on straight past either end. */
  at(d: number): Spot {
    const last = this.spots.length - 1;
    const i = Math.min(last, Math.max(0, d / STEP));
    const a = this.spots[Math.floor(i)];
    const b = this.spots[Math.min(last, Math.floor(i) + 1)];
    const f = i % 1;
    const yaw = a.yaw + wrap(b.yaw - a.yaw) * f;
    const over = d < 0 ? d : Math.max(0, d - last * STEP);
    return { x: a.x + (b.x - a.x) * f + Math.sin(yaw) * over, z: a.z + (b.z - a.z) * f - Math.cos(yaw) * over, yaw };
  }
  get box() {
    const xs = this.spots.map((p) => p.x);
    const zs = this.spots.map((p) => p.z);
    return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  }
}
