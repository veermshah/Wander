import { describe, expect, it } from "vitest";
import { Ground, Solid } from "@/walk/ground";

const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
type Cell = { x: number; z: number; y: number; floor?: number; stairs?: boolean; room?: number };

/** Packs cells the way the builder does. `wall` says which neighbouring cells have something between them. */
function walkFile(cells: Cell[], wall: (a: Cell, b: Cell) => boolean = () => false): ArrayBuffer {
  const v = new DataView(new ArrayBuffer(16 + cells.length * 10));
  v.setUint32(0, 0x57414c4b);
  v.setUint32(4, 1, true);
  v.setUint32(8, cells.length, true);
  v.setFloat32(12, 0.1, true);
  cells.forEach((c, i) => {
    const at = 16 + i * 10;
    let links = 0;
    AROUND.forEach(([dx, dz], w) => {
      const to = cells.find((o) => o.x === c.x + dx && o.z === c.z + dz && Math.abs(o.y - c.y) <= 0.23);
      if (to && !wall(c, to)) links |= 1 << w;
    });
    // Room to the nearest missing neighbour, roughly.
    let gap = 0;
    for (let r = 1; r <= 6; r++) {
      if (!cells.some((o) => o.x === c.x + r && o.z === c.z) || !cells.some((o) => o.x === c.x - r && o.z === c.z) || !cells.some((o) => o.x === c.x && o.z === c.z + r) || !cells.some((o) => o.x === c.x && o.z === c.z - r)) break;
      gap = r * 0.1;
    }
    v.setInt16(at, c.x, true);
    v.setInt16(at + 2, c.z, true);
    v.setInt16(at + 4, Math.round(c.y * 250), true);
    v.setUint8(at + 6, Math.round(gap * 50));
    v.setUint8(at + 7, (c.floor ?? 0) | (c.stairs ? 128 : 0));
    v.setUint8(at + 8, c.room ?? 255);
    v.setUint8(at + 9, links);
  });
  return v.buffer as ArrayBuffer;
}
const floor = (w: number, d: number, y = 0, x0 = 0, z0 = 0, more: Partial<Cell> = {}): Cell[] => Array.from({ length: w * d }, (_, i) => ({ x: x0 + (i % w), z: z0 + Math.floor(i / w), y, ...more }));

describe("walking in a scanned home", () => {
  it("stops at walls and slides along them", () => {
    const g = new Ground(walkFile(floor(30, 30)));
    let p = { x: 1.5, y: 0, z: 1.5 };
    for (let i = 0; i < 100; i++) p = g.move(p, 0.05, 0);
    expect(p.x).toBeGreaterThan(2.6);
    expect(p.x).toBeLessThan(2.9);
    const before = p.z;
    for (let i = 0; i < 10; i++) p = g.move(p, 0.05, 0.05);
    expect(p.z).toBeGreaterThan(before + 0.3);
    expect(p.x).toBeLessThan(2.9);
  });

  it("does not go through a thin wall between two rooms, only through the door", () => {
    // A wall with no thickness between x=14 and x=15, open for z 10 to 19.
    const wall = (a: Cell, b: Cell) => a.x < 15 !== b.x < 15 && (Math.min(a.z, b.z) < 10 || Math.max(a.z, b.z) > 19);
    const g = new Ground(walkFile(floor(30, 30), wall));
    let p = { x: 1, y: 0, z: 0.5 };
    for (let i = 0; i < 60; i++) p = g.move(p, 0.05, 0);
    expect(p.x).toBeLessThanOrEqual(1.5);
    p = { x: 1, y: 0, z: 1.5 };
    for (let i = 0; i < 30; i++) p = g.move(p, 0.05, 0);
    expect(p.x).toBeGreaterThan(2.3);
    const path = g.path(g.under({ x: 0.55, y: 0, z: 0.55 }), g.under({ x: 2.55, y: 0, z: 0.55 }));
    const door = path.find((q, i) => i && path[i - 1].x < 1.5 && q.x >= 1.5)!;
    expect(door.z).toBeGreaterThan(1);
    expect(door.z).toBeLessThan(2);
  });

  it("climbs stairs to the floor above and stays on the right one", () => {
    const steps: Cell[] = Array.from({ length: 14 }, (_, s) => floor(9, 3, (s + 1) * 0.19, 0, 20 + s * 3, { stairs: true })).flat();
    const top = floor(20, 20, 2.85, 0, 62, { floor: 1 });
    // Upstairs also has a room right above the one we start in.
    const above = floor(9, 42, 2.85, 12, 20, { floor: 1 });
    const g = new Ground(walkFile([...floor(9, 20), ...steps, ...top, ...above]));
    let p = { x: 0.45, y: 0, z: 0.5 };
    const heights: number[] = [];
    for (let i = 0; i < 170; i++) {
      p = g.move(p, 0, 0.04);
      heights.push(g.height(p));
    }
    expect(p.y).toBeCloseTo(2.85, 1);
    expect(g.floor[g.under(p)]).toBe(1);
    // The eye rises smoothly, never by a whole step at once.
    expect(Math.max(...heights.slice(1).map((h, i) => Math.abs(h - heights[i])))).toBeLessThan(0.07);
  });

  it("refuses files that are cut short", () => {
    expect(() => new Ground(walkFile(floor(4, 4)).slice(0, 50))).toThrow();
    expect(() => new Ground(new ArrayBuffer(3))).toThrow();
  });
});

it("knows when a wall is in the way of something", () => {
  const v = new DataView(new ArrayBuffer(36 + 125));
  v.setUint32(0, 0x534f4c44);
  v.setUint32(4, 1, true);
  [10, 10, 10].forEach((n, i) => v.setUint32(8 + i * 4, n, true));
  v.setFloat32(20, 0.2, true);
  for (let y = 0; y < 10; y++) for (let z = 0; z < 10; z++) {
    const at = (5 * 10 + y) * 10 + z;
    v.setUint8(36 + (at >> 3), v.getUint8(36 + (at >> 3)) | (1 << (at & 7)));
  }
  const s = new Solid(v.buffer as ArrayBuffer);
  expect(s.filled(1.1, 0.5, 0.5)).toBe(true);
  expect(s.sees({ x: 0.1, y: 1, z: 1 }, { x: 1.9, y: 1, z: 1 })).toBe(false);
  expect(s.sees({ x: 0.1, y: 1, z: 1 }, { x: 0.9, y: 1, z: 1.4 })).toBe(true);
});
