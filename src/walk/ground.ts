/** Where someone can stand in a scanned home, and how to get from one place to another. */

export type Point = { x: number; y: number; z: number };
/** Same order as AROUND in the builder. */
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const ELBOW = 0.16;
const TURNS = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.1, -1.1, 1.35, -1.35];

export class Ground {
  readonly count: number;
  readonly cell: number;
  readonly x: Int16Array;
  readonly z: Int16Array;
  readonly y: Float32Array;
  /** Metres to the nearest thing that is not floor. */
  readonly gap: Float32Array;
  readonly floor: Uint8Array;
  readonly stairs: Uint8Array;
  readonly room: Uint8Array;
  private links: Uint8Array;
  private columns = new Map<number, number[]>();

  constructor(data: ArrayBuffer) {
    const v = new DataView(data);
    if (v.byteLength < 16 || v.getUint32(0) !== 0x57414c4b || v.getUint32(4, true) !== 1) throw new Error("This home was made by a newer version of Wander. Reload the page.");
    const n = (this.count = v.getUint32(8, true));
    this.cell = v.getFloat32(12, true);
    if (v.byteLength !== 16 + n * 10) throw new Error("This home’s floor plan is damaged.");
    this.x = new Int16Array(n);
    this.z = new Int16Array(n);
    this.y = new Float32Array(n);
    this.gap = new Float32Array(n);
    this.floor = new Uint8Array(n);
    this.stairs = new Uint8Array(n);
    this.room = new Uint8Array(n);
    this.links = new Uint8Array(n);
    for (let i = 0, at = 16; i < n; i++, at += 10) {
      this.x[i] = v.getInt16(at, true);
      this.z[i] = v.getInt16(at + 2, true);
      this.y[i] = v.getInt16(at + 4, true) / 250;
      this.gap[i] = v.getUint8(at + 6) / 50;
      this.floor[i] = v.getUint8(at + 7) & 127;
      this.stairs[i] = v.getUint8(at + 7) >> 7;
      this.room[i] = v.getUint8(at + 8);
      this.links[i] = v.getUint8(at + 9);
      const k = this.key(this.x[i], this.z[i]);
      const c = this.columns.get(k);
      if (c) c.push(i);
      else this.columns.set(k, [i]);
    }
  }

  private key = (x: number, z: number) => (x + 32768) * 65536 + z + 32768;
  private in(x: number, z: number, y: number, reach: number): number {
    let best = -1;
    let far = reach;
    for (const i of this.columns.get(this.key(x, z)) ?? []) {
      const d = Math.abs(this.y[i] - y);
      if (d < far) [best, far] = [i, d];
    }
    return best;
  }
  /** The spot underfoot, or -1. */
  under(p: Point, reach = 0.35): number {
    return this.in(Math.floor(p.x / this.cell), Math.floor(p.z / this.cell), p.y, reach);
  }
  at(i: number): Point {
    return { x: (this.x[i] + 0.5) * this.cell, y: this.y[i], z: (this.z[i] + 0.5) * this.cell };
  }
  /** The closest place to stand with room for a body, for landing somewhere sensible. */
  nearest(p: Point, room = 0.25): number {
    let best = -1;
    let far = Infinity;
    for (let i = 0; i < this.count; i++) {
      const q = this.at(i);
      const d = (q.x - p.x) ** 2 + (q.z - p.z) ** 2 + 9 * (q.y - p.y) ** 2 + (this.gap[i] < room ? 1 : 0);
      if (d < far) [best, far] = [i, d];
    }
    return best;
  }
  /** One step over, if nothing is in the way. */
  next(i: number, way: number): number {
    if (!(this.links[i] & (1 << way))) return -1;
    return this.in(this.x[i] + AROUND[way][0], this.z[i] + AROUND[way][1], this.y[i], 0.3);
  }

  /** Smooths the ground over a stride, so stairs feel like a climb and not like a ladder. */
  height(p: Point): number {
    const [cx, cz] = [Math.floor(p.x / this.cell), Math.floor(p.z / this.cell)];
    let sum = 0;
    let weight = 0;
    for (let dx = -3; dx <= 3; dx++)
      for (let dz = -3; dz <= 3; dz++) {
        const i = this.in(cx + dx, cz + dz, p.y, 0.55);
        if (i < 0) continue;
        const w = Math.exp(-((((cx + dx + 0.5) * this.cell - p.x) ** 2 + ((cz + dz + 0.5) * this.cell - p.z) ** 2) / 0.045));
        sum += w * this.y[i];
        weight += w;
      }
    return weight ? sum / weight : p.y;
  }

  private slip(from: number, x: number, z: number): number {
    const [cx, cz] = [Math.floor(x / this.cell), Math.floor(z / this.cell)];
    const [dx, dz] = [cx - this.x[from], cz - this.z[from]];
    let to = from;
    if (dx || dz) {
      const way = AROUND.findIndex((a) => a[0] === dx && a[1] === dz);
      if (way < 0) return -1;
      to = this.next(from, way);
      if (to < 0) return -1;
    }
    // Keep a shoulder's width from walls, but never trap someone who is already too close.
    return this.gap[to] >= ELBOW || this.gap[to] >= this.gap[from] ? to : -1;
  }
  /** Walks by dx, dz as far as walls allow, sliding along them. */
  move(p: Point, dx: number, dz: number): Point {
    const far = Math.hypot(dx, dz);
    const steps = Math.ceil(far / 0.04);
    let { x, y, z } = p;
    let here = this.under(p);
    if (here < 0) {
      here = this.nearest(p);
      if (here < 0) return p;
      ({ x, y, z } = this.at(here));
    }
    for (let s = 0; s < steps; s++) {
      let moved = false;
      for (const a of TURNS) {
        const k = Math.cos(a) / steps;
        const nx = x + (dx * Math.cos(a) - dz * Math.sin(a)) * k;
        const nz = z + (dx * Math.sin(a) + dz * Math.cos(a)) * k;
        const to = this.slip(here, nx, nz);
        if (to < 0) continue;
        [x, z, here, moved] = [nx, nz, to, true];
        break;
      }
      if (!moved) break;
    }
    y = this.y[here];
    return { x, y, z };
  }

  /** The way to walk between two spots, down the middle of hallways. Empty when there is none. */
  path(from: number, to: number): Point[] {
    const cost = new Float32Array(this.count).fill(Infinity);
    const back = new Int32Array(this.count).fill(-1);
    const goal = this.at(to);
    const ahead = (i: number) => Math.hypot(this.at(i).x - goal.x, this.at(i).z - goal.z);
    const heap: [number, number][] = [[ahead(from), from]];
    cost[from] = 0;
    const push = (f: number, i: number) => {
      let k = heap.push([f, i]) - 1;
      for (let up = (k - 1) >> 1; k && heap[up][0] > heap[k][0]; k = up, up = (k - 1) >> 1) [heap[up], heap[k]] = [heap[k], heap[up]];
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let k = 0; ; ) {
          let c = 2 * k + 1;
          if (c >= heap.length) break;
          if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
          if (heap[c][0] >= heap[k][0]) break;
          [heap[c], heap[k]] = [heap[k], heap[c]];
          k = c;
        }
      }
      return top;
    };
    const done = new Uint8Array(this.count);
    while (heap.length) {
      const [, i] = pop();
      if (done[i]) continue;
      done[i] = 1;
      if (i === to) break;
      for (let w = 0; w < 8; w++) {
        const j = this.next(i, w);
        if (j < 0 || done[j]) continue;
        const c = cost[i] + this.cell * (w < 4 ? 1 : 1.414) * (1 + 3 * Math.max(0, 0.45 - this.gap[j]));
        if (c < cost[j]) {
          cost[j] = c;
          back[j] = i;
          push(c + ahead(j), j);
        }
      }
    }
    if (from !== to && back[to] < 0) return [];
    const nodes = [to];
    while (nodes[0] !== from) nodes.unshift(back[nodes[0]]);
    // Rounds off the corners of the grid, but never by stepping through something.
    const p = nodes.map((i) => this.at(i));
    const open = (a: number, b: number) => a === b || AROUND.some((_, w) => this.next(a, w) === b);
    for (let pass = 0; pass < 6; pass++)
      for (let i = 1; i < p.length - 1; i++) {
        const q = { x: (p[i - 1].x + 2 * p[i].x + p[i + 1].x) / 4, y: (p[i - 1].y + 2 * p[i].y + p[i + 1].y) / 4, z: (p[i - 1].z + 2 * p[i].z + p[i + 1].z) / 4 };
        const n = this.under({ ...q, y: this.y[nodes[i]] });
        if (n >= 0 && open(nodes[i - 1], n) && open(n, nodes[i + 1])) [p[i], nodes[i]] = [q, n];
      }
    return p;
  }
}

/** Which small cubes of the home are filled, for knowing whether a wall is in the way of a view. */
export class Solid {
  private n: [number, number, number];
  private cell: number;
  private o: [number, number, number];
  private bits: Uint8Array;
  constructor(data: ArrayBuffer) {
    const v = new DataView(data);
    if (v.byteLength < 36 || v.getUint32(0) !== 0x534f4c44) throw new Error("This home’s walls are damaged.");
    this.n = [v.getUint32(8, true), v.getUint32(12, true), v.getUint32(16, true)];
    this.cell = v.getFloat32(20, true);
    this.o = [v.getFloat32(24, true), v.getFloat32(28, true), v.getFloat32(32, true)];
    this.bits = new Uint8Array(data, 36);
  }
  filled(x: number, y: number, z: number): boolean {
    const [i, j, k] = [Math.floor((x - this.o[0]) / this.cell), Math.floor((y - this.o[1]) / this.cell), Math.floor((z - this.o[2]) / this.cell)];
    if (i < 0 || j < 0 || k < 0 || i >= this.n[0] || j >= this.n[1] || k >= this.n[2]) return false;
    const at = (i * this.n[1] + j) * this.n[2] + k;
    return ((this.bits[at >> 3] >> (at & 7)) & 1) === 1;
  }
  /** Whether b can be seen from a, ignoring whatever is right at b. */
  sees(a: Point, b: Point, spare = 0.35): boolean {
    const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    for (let t = 0.3; t < d - spare; t += this.cell * 0.7) {
      const k = t / d;
      if (this.filled(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k)) return false;
    }
    return true;
  }
}
