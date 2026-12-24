/**
 * Evenly scattered points where every prefix is also evenly scattered, so a
 * surface can be drawn with fewer dots just by drawing the first few.
 */
import { rng } from "@/engine/math";

/** Points on a unit square that tiles without seams: x, y pairs. */
export function blueTile(count: number, seed = 7): Float32Array {
  const random = rng(seed);
  const out = new Float32Array(count * 2);
  const g = Math.max(4, Math.floor(Math.sqrt(count / 2)));
  const cells: number[][] = Array.from({ length: g * g }, () => []);
  const nearest = (x: number, y: number, n: number) => {
    let best = 9;
    const test = (i: number) => {
      let dx = Math.abs(out[i * 2] - x);
      let dy = Math.abs(out[i * 2 + 1] - y);
      if (dx > 0.5) dx = 1 - dx;
      if (dy > 0.5) dy = 1 - dy;
      best = Math.min(best, dx * dx + dy * dy);
    };
    if (n < 160) {
      for (let i = 0; i < n; i++) test(i);
      return best;
    }
    const cx = Math.floor(x * g);
    const cy = Math.floor(y * g);
    for (let ring = 0; ring < g; ring++) {
      if (best < ((ring - 1) / g) ** 2 && ring > 0) break;
      for (let dy = -ring; dy <= ring; dy++)
        for (let dx = -ring; dx <= ring; dx++)
          if (Math.max(Math.abs(dx), Math.abs(dy)) === ring) for (const i of cells[((cy + dy + g) % g) * g + ((cx + dx + g) % g)]) test(i);
    }
    return best;
  };
  for (let n = 0; n < count; n++) {
    let bx = 0;
    let by = 0;
    let far = -1;
    for (let k = 0; k < 14; k++) {
      const x = random();
      const y = random();
      const d = nearest(x, y, n);
      if (d > far) [far, bx, by] = [d, x, y];
    }
    out[n * 2] = bx;
    out[n * 2 + 1] = by;
    cells[Math.floor(by * g) * g + Math.floor(bx * g)].push(n);
  }
  return out;
}
