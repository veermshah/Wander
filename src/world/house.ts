/**
 * A small two-storey house for practice and for testing: tight hallways, tight
 * doorways and an enclosed staircase. Same units as the hallway: metres, y up.
 */
import type { Box, Paint, Slab, Vec3, World } from "./building";
import { wrap } from "./building";

const TALL = 2.5;
/** Height of the upstairs floor. */
export const UP = 2.8;
export const RISERS = 15;
/** Where the stairs start and end, walking towards +z. */
export const STAIR_Z: [number, number] = [-5.0, -1.36];
const STAIR_X: [number, number] = [0.55, 1.4];

type Room = { name: string; rect: [number, number, number, number]; y: number; h: number; wall: Paint; floor: Slab["kind"] };
/** A way through a wall. `runs` is the direction the wall runs in. */
type Gap = { x: number; z: number; y: number; w: number; runs: "x" | "z" };

const ROOMS: Room[] = [
  { name: "hall", rect: [-0.45, -7, 0.45, 1], y: 0, h: TALL, wall: "wallE", floor: "wood" },
  { name: "living", rect: [-4.6, -4.4, -0.55, 1], y: 0, h: TALL, wall: "wallD", floor: "carpet" },
  { name: "kitchen", rect: [-2.6, -11, 2.3, -7.1], y: 0, h: TALL, wall: "wall", floor: "terrazzo" },
  { name: "stairs", rect: [STAIR_X[0], -6, STAIR_X[1], -0.4], y: 0, h: UP + TALL, wall: "wallE", floor: "wood" },
  { name: "landing", rect: [-0.45, -7, 0.45, 0.6], y: UP, h: TALL, wall: "wallC", floor: "carpet" },
  { name: "bedroom", rect: [-4.6, -3.6, -0.55, 0.6], y: UP, h: TALL, wall: "wallB", floor: "carpet" },
  { name: "bathroom", rect: [-3.2, -6.6, -0.55, -3.7], y: UP, h: TALL, wall: "white", floor: "terrazzo" },
  { name: "office", rect: [-2.2, -10.8, 2.2, -7.1], y: UP, h: TALL, wall: "wallD", floor: "wood" },
];

const GAPS: Gap[] = [
  { x: -0.5, z: -1.7, y: 0, w: 0.8, runs: "z" },
  { x: 0, z: -7.05, y: 0, w: 0.8, runs: "x" },
  { x: 0.5, z: -5.5, y: 0, w: 0.85, runs: "z" },
  { x: 0.5, z: -0.88, y: UP, w: 0.85, runs: "z" },
  { x: -0.5, z: -2.6, y: UP, w: 0.8, runs: "z" },
  { x: -0.5, z: -5.3, y: UP, w: 0.78, runs: "z" },
  { x: 0, z: -7.05, y: UP, w: 0.8, runs: "x" },
];
const DOOR = 2.05;

function wallsOf(room: Room): Box[] {
  const [x0, z0, x1, z1] = room.rect;
  const out: Box[] = [];
  const sides: { runs: "x" | "z"; at: number; from: number; to: number; out: number }[] = [
    { runs: "x", at: z0, from: x0, to: x1, out: -1 },
    { runs: "x", at: z1, from: x0, to: x1, out: 1 },
    { runs: "z", at: x0, from: z0, to: z1, out: -1 },
    { runs: "z", at: x1, from: z0, to: z1, out: 1 },
  ];
  for (const s of sides) {
    const panel = (from: number, to: number, low: number, high: number) => {
      if (to - from < 0.01 || high - low < 0.01) return;
      const mid = (from + to) / 2;
      const across = s.at + s.out * 0.025;
      out.push({
        at: [s.runs === "x" ? mid : across, (low + high) / 2, s.runs === "x" ? across : mid],
        size: s.runs === "x" ? [to - from, high - low, 0.05] : [0.05, high - low, to - from],
        rotY: 0,
        paint: room.wall,
        thin: true,
      });
    };
    const top = room.y + room.h;
    const gaps = GAPS.filter((g) => g.runs === s.runs && Math.abs((s.runs === "x" ? g.z : g.x) - s.at) < 0.12 && g.y >= room.y - 0.1 && g.y < top)
      .map((g) => ({ ...g, c: s.runs === "x" ? g.x : g.z }))
      .filter((g) => g.c > s.from && g.c < s.to)
      .sort((a, b) => a.c - b.c);
    let at = s.from;
    for (const g of gaps) {
      panel(at, g.c - g.w / 2, room.y, top);
      panel(g.c - g.w / 2, g.c + g.w / 2, room.y, g.y);
      panel(g.c - g.w / 2, g.c + g.w / 2, g.y + DOOR, top);
      at = g.c + g.w / 2;
      // Frame.
      const across = s.at - s.out * 0.012;
      for (const side of [-1, 1]) {
        const c = g.c + side * (g.w / 2 + 0.035);
        out.push({ at: [s.runs === "x" ? c : across, g.y + (DOOR + 0.07) / 2, s.runs === "x" ? across : c], size: s.runs === "x" ? [0.07, DOOR + 0.07, 0.03] : [0.03, DOOR + 0.07, 0.07], rotY: 0, paint: "white" });
      }
      out.push({ at: [s.runs === "x" ? g.c : across, g.y + DOOR + 0.035, s.runs === "x" ? across : g.c], size: s.runs === "x" ? [g.w, 0.07, 0.03] : [0.03, 0.07, g.w], rotY: 0, paint: "white" });
    }
    panel(at, s.to, room.y, top);
    // Skirting board.
    at = s.from;
    const board = (from: number, to: number) => {
      if (to - from < 0.05) return;
      const across = s.at - s.out * 0.008;
      const mid = (from + to) / 2;
      out.push({ at: [s.runs === "x" ? mid : across, room.y + 0.05, s.runs === "x" ? across : mid], size: s.runs === "x" ? [to - from, 0.1, 0.02] : [0.02, 0.1, to - from], rotY: 0, paint: "white" });
    };
    if (room.name !== "stairs") {
      for (const g of gaps) {
        board(at, g.c - g.w / 2);
        at = g.c + g.w / 2;
      }
      board(at, s.to);
    }
  }
  return out;
}

const box = (x: number, y: number, z: number, w: number, h: number, d: number, paint: Paint, extra: Partial<Box> = {}): Box => ({ at: [x, y, z], size: [w, h, d], rotY: 0, paint, ...extra });
/** A flat picture on a wall. `face` is the way it looks. */
const picture = (x: number, y: number, z: number, w: number, h: number, face: "+x" | "-x" | "+z" | "-z", label: string, paint: Paint = "glass"): Box => ({
  at: [x, y, z],
  size: [w, h, 0.03],
  rotY: { "+z": 0, "-z": Math.PI, "+x": Math.PI / 2, "-x": -Math.PI / 2 }[face],
  paint,
  label,
});
const chair = (x: number, z: number, y: number, back: 1 | -1, paint: Paint): Box[] => [
  ...[-0.19, 0.19].flatMap((dx) => [-0.19, 0.19].map((dz) => box(x + dx, y + 0.22, z + dz, 0.04, 0.44, 0.04, "metal"))),
  box(x, y + 0.46, z, 0.44, 0.05, 0.44, paint),
  box(x + back * 0.2, y + 0.74, z, 0.04, 0.5, 0.44, paint),
];

const STAIRS: Box[] = Array.from({ length: RISERS - 1 }, (_, i) => {
  const tread = (STAIR_Z[1] - STAIR_Z[0]) / (RISERS - 1);
  const h = ((i + 1) * UP) / RISERS;
  return [
    box((STAIR_X[0] + STAIR_X[1]) / 2, h / 2, STAIR_Z[0] + (i + 0.5) * tread, STAIR_X[1] - STAIR_X[0], h, tread, "white"),
    box((STAIR_X[0] + STAIR_X[1]) / 2, h - 0.01, STAIR_Z[0] + (i + 0.5) * tread - 0.012, STAIR_X[1] - STAIR_X[0], 0.035, tread + 0.025, "wood"),
  ];
}).flat();
const slope = Math.atan2(UP, STAIR_Z[1] - STAIR_Z[0]);

const FURNITURE: Box[] = [
  // Hall.
  picture(0, 1.05, 0.985, 0.88, 2.06, "-z", "door", "doorBlue"),
  picture(0.435, 1.55, -0.6, 0.5, 0.65, "-x", "poster"),
  box(0.35, 0.28, -3.3, 0.2, 0.56, 0.9, "wood"),
  picture(0.435, 1.5, -3.3, 0.8, 0.5, "-x", "map"),
  ...[-0.2, 0, 0.2].map((d, i) => box(-0.37, 1.35, -3.4 + d, 0.14, 0.75, 0.17, (["blanket", "sofa", "leaf"] as Paint[])[i])),
  picture(-0.435, 1.55, -4.9, 0.6, 0.45, "+x", "board:h", "cork"),
  // Living room.
  box(-4.15, 0.24, -1.9, 0.85, 0.42, 2.1, "sofa"),
  box(-4.45, 0.58, -1.9, 0.24, 0.6, 2.1, "sofa"),
  box(-4.12, 0.36, -0.8, 0.85, 0.6, 0.2, "sofa"),
  box(-4.12, 0.36, -3.0, 0.85, 0.6, 0.2, "sofa"),
  box(-2.7, 0.25, 0.72, 1.6, 0.5, 0.42, "wood"),
  picture(-2.7, 1.02, 0.9, 1.35, 0.78, "-z", "tv", "black"),
  ...[0.3, 0.75, 1.2, 1.65].map((y, i) => box(-2.4, y, -4.22, 1.5, 0.36, 0.28, (["blanket", "doorBlue", "cork", "doorGreen"] as Paint[])[i])),
  box(-2.4, 0.95, -4.36, 1.6, 1.9, 0.06, "wood"),
  box(-4.2, 0.75, 0.55, 0.06, 1.5, 0.06, "black"),
  box(-4.2, 1.6, 0.55, 0.36, 0.3, 0.36, "linen"),
  picture(-4.585, 1.6, -1.9, 1.1, 0.7, "+x", "poster"),
  // Kitchen.
  box(-0.2, 0.45, -10.7, 3.4, 0.9, 0.58, "white"),
  box(-0.2, 0.92, -10.69, 3.44, 0.04, 0.62, "counter"),
  picture(0.1, 1.6, -10.985, 1.5, 0.9, "+z", "window"),
  box(-1.55, 1.8, -10.83, 0.8, 0.65, 0.32, "white"),
  box(1.35, 1.8, -10.83, 0.8, 0.65, 0.32, "white"),
  box(-2.25, 0.9, -10.6, 0.66, 1.8, 0.66, "steel"),
  box(1.55, 0.74, -8.7, 1.1, 0.05, 0.8, "wood"),
  ...[-0.48, 0.48].flatMap((dx) => [-0.33, 0.33].map((dz) => box(1.55 + dx, 0.36, -8.7 + dz, 0.05, 0.72, 0.05, "wood"))),
  ...chair(1.55, -9.4, 0, 1, "doorGreen"),
  picture(2.285, 1.5, -8.7, 0.9, 0.6, "-x", "board:k", "cork"),
  picture(-2.585, 1.5, -8.6, 0.7, 0.9, "+x", "poster"),
  // Stairs.
  ...STAIRS,
  box(STAIR_X[1] - 0.05, UP / 2 + 0.95, (STAIR_Z[0] + STAIR_Z[1]) / 2, 0.05, 0.06, Math.hypot(UP, STAIR_Z[1] - STAIR_Z[0]), "wood", { rotX: -slope }),
  picture(0.975, UP + 1.5, -0.415, 0.5, 0.6, "-z", "poster"),
  picture(0.975, 1.5, -5.985, 0.5, 0.6, "+z", "map"),
  // Upstairs hall.
  picture(0.435, UP + 1.5, -2.9, 0.6, 0.45, "-x", "poster"),
  picture(0.435, UP + 1.5, -4.6, 0.45, 0.6, "-x", "board:u", "cork"),
  picture(0, UP + 1.4, 0.585, 0.6, 1.0, "-z", "window"),
  box(0.38, UP + 0.35, -5.9, 0.12, 0.6, 0.8, "white"),
  // Bedroom.
  box(-3.5, UP + 0.27, -2.0, 2.0, 0.5, 1.5, "linen"),
  box(-3.1, UP + 0.54, -2.0, 1.25, 0.08, 1.54, "blanket"),
  box(-4.52, UP + 0.6, -2.0, 0.08, 1.2, 1.6, "wood"),
  box(-4.3, UP + 0.27, -0.9, 0.42, 0.54, 0.42, "wood"),
  box(-1.9, UP + 1.0, 0.3, 1.5, 2.0, 0.55, "doorOak"),
  picture(-3.4, UP + 1.5, 0.585, 1.1, 1.0, "-z", "window"),
  picture(-2.2, UP + 1.5, -3.585, 0.9, 0.6, "+z", "poster"),
  // Bathroom.
  box(-2.9, UP + 0.28, -5.1, 0.55, 0.56, 2.7, "white"),
  box(-1.9, UP + 0.2, -6.3, 0.38, 0.4, 0.5, "white"),
  box(-1.9, UP + 0.58, -6.5, 0.42, 0.42, 0.18, "white"),
  box(-1.6, UP + 0.78, -3.95, 0.6, 0.16, 0.45, "white"),
  picture(-1.6, UP + 1.5, -3.72, 0.6, 0.7, "-z", "map"),
  box(-1.0, UP + 1.1, -6.56, 0.5, 0.6, 0.06, "blanket"),
  // Office.
  box(0.1, UP + 0.73, -10.4, 1.6, 0.05, 0.7, "wood"),
  box(-0.62, UP + 0.36, -10.4, 0.06, 0.72, 0.66, "black"),
  box(0.82, UP + 0.36, -10.4, 0.06, 0.72, 0.66, "black"),
  picture(0.1, UP + 1.05, -10.5, 0.7, 0.42, "+z", "tv", "black"),
  picture(0.1, UP + 1.75, -10.785, 1.3, 0.7, "+z", "window"),
  ...[0.3, 0.75, 1.2, 1.65].map((y, i) => box(-2.05, UP + y, -9, 0.28, 0.36, 1.4, (["doorRed", "cork", "sofa", "leaf"] as Paint[])[i])),
  box(1.9, UP + 0.4, -8.6, 0.55, 0.8, 1.2, "doorGreen"),
];

const LIGHTS: Vec3[] = [
  [0, 2.45, -0.8],
  [0, 2.45, -4.6],
  [-2.6, 2.45, -1.8],
  [-0.1, 2.45, -9],
  [0.97, UP + 2.45, -3.4],
  [0, UP + 2.45, -1.6],
  [0, UP + 2.45, -5.4],
  [-2.6, UP + 2.45, -1.6],
  [-1.7, UP + 2.45, -5.1],
  [0, UP + 2.45, -8.9],
];

export const HOUSE: World = {
  shell: ROOMS.flatMap(wallsOf),
  slabs: [
    ...ROOMS.flatMap((r): Slab[] => [
      { rect: r.rect, y: r.y, kind: r.floor },
      { rect: r.rect, y: r.y + r.h, kind: "tile" },
    ]),
    { rect: [STAIR_X[0], STAIR_Z[1], STAIR_X[1], -0.4], y: UP, kind: "carpet" },
    // Thresholds, so doorways are not holes.
    ...GAPS.map((g): Slab => ({ rect: g.runs === "x" ? [g.x - g.w / 2, g.z - 0.06, g.x + g.w / 2, g.z + 0.06] : [g.x - 0.06, g.z - g.w / 2, g.x + 0.06, g.z + g.w / 2], y: g.y, kind: "wood" })),
  ],
  fixtures: [...FURNITURE, ...LIGHTS.map(([x, y, z]) => box(x, y + 0.03, z, 0.4, 0.05, 0.4, "light", { tag: "light" }))],
  clutter: [
    // A laundry basket upstairs and a bag in the downstairs hall.
    box(0.12, UP + 0.24, -4.1, 0.42, 0.48, 0.42, "yellow"),
    box(-0.2, 0.2, -4.2, 0.34, 0.4, 0.3, "doorRed"),
  ],
  lamps: LIGHTS.map(([x, y, z]) => [x, y - 0.25, z]),
};

/** Height of the floor under a point, for someone currently standing at height `near`. Null where nobody can stand. */
export function groundAt(x: number, z: number, near: number, radius = 0.2): number | null {
  for (const r of ROOMS) {
    if (r.name === "stairs" || Math.abs(r.y - near) > 0.5) continue;
    const [x0, z0, x1, z1] = r.rect;
    if (x >= x0 + radius && x <= x1 - radius && z >= z0 + radius && z <= z1 - radius) return r.y;
  }
  for (const g of GAPS) {
    if (Math.abs(g.y - near) > 0.5) continue;
    const [u, v] = g.runs === "x" ? [x - g.x, z - g.z] : [z - g.z, x - g.x];
    if (Math.abs(u) < g.w / 2 - radius * 0.7 && Math.abs(v) < 0.05 + radius + 0.02) return g.y;
  }
  if (x >= STAIR_X[0] + radius && x <= STAIR_X[1] - radius && z >= -6 + radius && z <= -0.4 - radius) {
    const y = climb(z);
    if (Math.abs(y - near) < 0.5) return y;
  }
  return null;
}
/** Height of the stairs at z, as the smooth path a head follows. */
const climb = (z: number) => UP * Math.min(1, Math.max(0, (z - STAIR_Z[0]) / (STAIR_Z[1] - STAIR_Z[0])));

/* ------------------------------------------------------------- walking it */

/** Places people walk between, and which join up. */
const SPOTS = {
  front: [0, 0.2, 0],
  hall1: [0, -1.7, 0],
  living1: [-1.3, -1.7, 0],
  living: [-2.7, -2.0, 0],
  hall2: [0, -5.5, 0],
  foot: [0.97, -5.5, 0],
  up0: [0.97, STAIR_Z[0], 0],
  up1: [0.97, STAIR_Z[1], UP],
  head: [0.97, -0.88, UP],
  land0: [0, -0.88, UP],
  kitchen1: [0, -7.7, 0],
  kitchen: [-0.3, -9.4, 0],
  land1: [0, -2.6, UP],
  bed1: [-1.25, -2.6, UP],
  bedroom: [-2.1, -1.2, UP],
  land2: [0, -5.3, UP],
  bath1: [-1.2, -5.3, UP],
  bathroom: [-1.8, -5.1, UP],
  office1: [0, -7.8, UP],
  office: [0.2, -9.4, UP],
} as const satisfies Record<string, Vec3>;
export type Place = keyof typeof SPOTS;
const JOINS: [Place, Place][] = [
  ["front", "hall1"],
  ["hall1", "living1"],
  ["living1", "living"],
  ["hall1", "hall2"],
  ["hall2", "foot"],
  ["foot", "up0"],
  ["up0", "up1"],
  ["up1", "head"],
  ["head", "land0"],
  ["hall2", "kitchen1"],
  ["kitchen1", "kitchen"],
  ["land0", "land1"],
  ["land1", "bed1"],
  ["bed1", "bedroom"],
  ["land1", "land2"],
  ["land2", "bath1"],
  ["bath1", "bathroom"],
  ["land2", "office1"],
  ["office1", "office"],
];
/** SPOTS entries are [x, z, y]. */
const spotAt = (p: Place) => ({ x: SPOTS[p][0], z: SPOTS[p][1], y: SPOTS[p][2] });

/** The place closest to here, on this floor. */
export function nearest(x: number, z: number, y: number): Place {
  const far = (p: Place) => Math.hypot(SPOTS[p][0] - x, SPOTS[p][1] - z, (SPOTS[p][2] - y) * 4);
  return (Object.keys(SPOTS) as Place[]).reduce((a, b) => (far(b) < far(a) ? b : a));
}

/** The shortest way between places, through every stop in order. */
export function through(...stops: Place[]): Place[] {
  const out: Place[] = [stops[0]];
  for (let i = 1; i < stops.length; i++) {
    const from = new Map<Place, Place | null>([[stops[i - 1], null]]);
    const queue: Place[] = [stops[i - 1]];
    while (queue.length && !from.has(stops[i])) {
      const at = queue.shift()!;
      for (const [a, b] of JOINS) {
        const next = a === at ? b : b === at ? a : null;
        if (next && !from.has(next)) {
          from.set(next, at);
          queue.push(next);
        }
      }
    }
    const leg: Place[] = [];
    for (let p: Place | null = stops[i]; p; p = from.get(p) ?? null) leg.unshift(p);
    out.push(...leg.slice(1));
  }
  return out;
}

/** Into every room and back out again: what someone mapping the house would do. */
export const TOUR: Place[] = through("front", "living", "kitchen", "bedroom", "bathroom", "office", "front");
/** What they would name, and where along the tour. */
export const NAMED: { place: Place; name: string }[] = [
  { place: "front", name: "Front door" },
  { place: "living", name: "Living room" },
  { place: "kitchen", name: "Kitchen" },
  { place: "bedroom", name: "Bedroom" },
  { place: "bathroom", name: "Bathroom" },
  { place: "office", name: "Office" },
];

export type Sample = { /** seconds at a normal indoor pace */ t: number; x: number; y: number; z: number; yaw: number; /** footsteps so far, for someone with a 0.6 m step */ steps: number };

/** A walk through the given places: rounded corners, a step per stair, and turning on the spot at dead ends. */
export function walkThrough(places: Place[]): { samples: Sample[]; length: number; reached: Map<Place, number> } {
  const pts = places.map(spotAt);
  const dense: { x: number; y: number; z: number }[] = [];
  const marks: { place: Place; i: number }[] = [];
  const same = (a: { x: number; z: number; y: number }, b: { x: number; z: number; y: number }) => Math.hypot(a.x - b.x, a.z - b.z, a.y - b.y) < 1e-6;
  pts.forEach((p, i) => {
    const a = pts[i - 1];
    const b = pts[i + 1];
    if (!a || !b || same(a, b)) dense.push(p);
    else {
      const [la, lb] = [Math.hypot(a.x - p.x, a.z - p.z), Math.hypot(b.x - p.x, b.z - p.z)];
      const r = Math.min(0.32, la / 2, lb / 2);
      const [fx, fz, tx, tz] = [p.x + ((a.x - p.x) / la) * r, p.z + ((a.z - p.z) / la) * r, p.x + ((b.x - p.x) / lb) * r, p.z + ((b.z - p.z) / lb) * r];
      const flat = a.y === p.y && b.y === p.y;
      if (!flat) dense.push(p);
      else
        for (let k = 0; k <= 8; k++) {
          const t = k / 8;
          const u = 1 - t;
          dense.push({ x: u * u * fx + 2 * u * t * p.x + t * t * tx, z: u * u * fz + 2 * u * t * p.z + t * t * tz, y: p.y });
        }
    }
    marks.push({ place: places[i], i: dense.length - 1 });
  });
  const samples: Sample[] = [];
  let [t, steps, length] = [0, 0, 0];
  const head = (i: number) => {
    // Look a little further on than the next few centimetres.
    let d = 0;
    let j = i;
    while (j < dense.length - 1 && d < 0.35) {
      d += Math.hypot(dense[j + 1].x - dense[j].x, dense[j + 1].z - dense[j].z);
      j++;
      const p = dense[j - 1];
      const n = dense[j + 1];
      if (n && Math.hypot(dense[j].x - p.x, dense[j].z - p.z) > 1e-6 && (dense[j].x - p.x) * (n.x - dense[j].x) + (dense[j].z - p.z) * (n.z - dense[j].z) < -1e-6) break;
    }
    const e = dense[j];
    return Math.atan2(e.x - dense[i].x, -(e.z - dense[i].z));
  };
  let yaw = head(0);
  const push = (p: { x: number; y: number; z: number }) => samples.push({ t, x: p.x, y: p.y, z: p.z, yaw, steps });
  push(dense[0]);
  const reached = new Map<Place, number>([[places[0], 0]]);
  for (let i = 0; i < dense.length - 1; i++) {
    const a = dense[i];
    const b = dense[i + 1];
    const flat = Math.hypot(b.x - a.x, b.z - a.z);
    const stair = Math.abs(b.y - a.y) > 0.01;
    const target = head(i);
    // A sharp change means turning on the spot.
    if (Math.abs(wrap(target - yaw)) > 1.9) {
      const by = wrap(target - yaw) || Math.PI;
      const n = Math.ceil(Math.abs(by) / 0.1);
      for (let k = 0; k < n; k++) {
        yaw += by / n;
        t += Math.abs(by) / n / 1.6;
        steps += Math.abs(by) / n / 0.95;
        push(a);
      }
    }
    if (flat < 1e-6) continue;
    const n = Math.max(1, Math.ceil(flat / 0.04));
    for (let k = 1; k <= n; k++) {
      const p = { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, z: a.z + ((b.z - a.z) * k) / n };
      const d = flat / n;
      yaw += wrap(target - yaw) * Math.min(1, d / 0.13);
      t += stair ? d / 0.45 : d / 0.9;
      steps += stair ? (Math.abs(b.y - a.y) / n / UP) * RISERS : d / 0.6;
      length += d;
      push(p);
    }
    for (const m of marks) if (m.i === i + 1 && !reached.has(m.place)) reached.set(m.place, t);
  }

  return { samples, length, reached };
}

export function sampleAt(samples: Sample[], t: number): Sample {
  let lo = 0;
  let hi = samples.length - 1;
  if (t >= samples[hi].t) return samples[hi];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (samples[m].t <= t) lo = m;
    else hi = m;
  }
  const [a, b] = [samples[lo], samples[hi]];
  const k = Math.min(1, Math.max(0, (t - a.t) / Math.max(1e-6, b.t - a.t)));
  const mix = (p: number, q: number) => p + (q - p) * k;
  return { t, x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), yaw: a.yaw + wrap(b.yaw - a.yaw) * k, steps: mix(a.steps, b.steps) };
}
