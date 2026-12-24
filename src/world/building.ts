/**
 * One small building, described once. The landing page samples it into dots, and
 * the practice walk renders it as an ordinary lit scene that the real vision
 * model looks at. Units are metres: x right, y up, and you set off facing -z.
 */

export type Vec3 = [number, number, number];

export type Paint =
  | "wall"
  | "wallB"
  | "wallC"
  | "floor"
  | "ceiling"
  | "trim"
  | "doorOak"
  | "doorBlue"
  | "doorGreen"
  | "doorRed"
  | "dark"
  | "metal"
  | "steel"
  | "light"
  | "paper"
  | "cork"
  | "plate"
  | "leaf"
  | "pot"
  | "seat"
  | "red"
  | "glass"
  | "yellow"
  | "wallD"
  | "wallE"
  | "wood"
  | "carpet"
  | "tile"
  | "sofa"
  | "linen"
  | "blanket"
  | "white"
  | "black"
  | "counter";

export type Box = {
  /** Centre of the box. */
  at: Vec3;
  size: Vec3;
  rotY: number;
  /** Slope, for things like a handrail. */
  rotX?: number;
  paint: Paint;
  /** Text or picture painted on the face that looks into the hallway. */
  label?: string;
  /** Dots per metre relative to a wall. Door frames are dense, ceilings sparse. */
  weight?: number;
  /** Faces to skip when sampling because nothing can see them. */
  thin?: boolean;
  /** Belongs to a named thing, so the landing page can light it up. */
  tag?: string;
  shape?: "box" | "ball";
};

export const HEIGHT = 2.7;
export const HALF = 1.3;

/** The middle of the hallway from the lobby to Room 3B. */
export const ROUTE: [number, number][] = [
  [0, 0],
  [0, -20],
  [-12, -20],
  [-12, -27.2],
];

/** Hallway outline, walked so the interior is always on the right-hand side of travel. */
const OUTLINE: [number, number][] = [
  [HALF, 2.4],
  [HALF, -20 - HALF],
  [-12 + HALF, -20 - HALF],
  [-12 + HALF, -28.6],
  [-12 - HALF, -28.6],
  [-12 - HALF, -20 + HALF],
  [-HALF, -20 + HALF],
  [-HALF, 2.4],
];

export type Wall = { a: [number, number]; b: [number, number]; length: number; rotY: number; dir: [number, number]; normal: [number, number] };

export const WALLS: Wall[] = OUTLINE.map((a, i) => {
  const b = OUTLINE[(i + 1) % OUTLINE.length];
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  const dir: [number, number] = [dx / length, dz / length];
  // Interior side of the outline.
  const normal: [number, number] = [dir[1], -dir[0]];
  return { a, b, length, dir, normal, rotY: Math.atan2(normal[0], normal[1]) };
});

/** Floor rectangles: [minX, minZ, maxX, maxZ]. They do not overlap. */
export const FLOORS: [number, number, number, number][] = [
  [-HALF, -20 + HALF, HALF, 2.4],
  [-12 - HALF, -20 - HALF, HALF, -20 + HALF],
  [-12 - HALF, -28.6, -12 + HALF, -20 - HALF],
];

const paintOf: Paint[] = ["wall", "wallB", "wallC", "wallC", "wallC", "wallB", "wall", "wall"];

function onWall(
  wall: number,
  along: number,
  y: number,
  size: Vec3,
  paint: Paint,
  extra: Partial<Box> & { out?: number } = {},
): Box {
  const w = WALLS[wall];
  const { out = 0, ...rest } = extra;
  const depth = size[2] / 2 + out;
  return {
    at: [w.a[0] + w.dir[0] * along + w.normal[0] * depth, y, w.a[1] + w.dir[1] * along + w.normal[1] * depth],
    size,
    rotY: w.rotY,
    paint,
    ...rest,
  };
}

function door(wall: number, along: number, paint: Paint, plate: string, tag?: string): Box[] {
  const w = 0.96;
  const h = 2.08;
  const t = 0.09;
  return [
    onWall(wall, along, h / 2, [w, h, 0.03], paint, { weight: 0.75, tag, label: "door" }),
    onWall(wall, along - w / 2 - t / 2, (h + t) / 2, [t, h + t, 0.08], "trim", { weight: 3.1, tag }),
    onWall(wall, along + w / 2 + t / 2, (h + t) / 2, [t, h + t, 0.08], "trim", { weight: 3.1, tag }),
    onWall(wall, along, h + t / 2, [w, t, 0.08], "trim", { weight: 3.1, tag }),
    onWall(wall, along + 0.36, 1.02, [0.13, 0.035, 0.1], "steel", { weight: 3, tag }),
    onWall(wall, along - w / 2 - 0.3, 1.52, [0.24, 0.17, 0.02], "plate", { weight: 3, label: plate, tag }),
  ];
}

function bench(wall: number, along: number): Box[] {
  return [
    onWall(wall, along, 0.45, [1.5, 0.07, 0.42], "seat", { weight: 2, out: 0.04, tag: "bench" }),
    onWall(wall, along - 0.62, 0.21, [0.07, 0.42, 0.38], "metal", { weight: 2, out: 0.06, tag: "bench" }),
    onWall(wall, along + 0.62, 0.21, [0.07, 0.42, 0.38], "metal", { weight: 2, out: 0.06, tag: "bench" }),
    onWall(wall, along, 0.72, [1.5, 0.28, 0.05], "seat", { weight: 2, out: 0.02, tag: "bench" }),
  ];
}

function plant(wall: number, along: number): Box[] {
  return [
    onWall(wall, along, 0.2, [0.36, 0.4, 0.36], "pot", { weight: 1.8, out: 0.06, tag: "plant" }),
    onWall(wall, along, 0.86, [0.62, 1.0, 0.56], "leaf", { weight: 1.7, out: 0, tag: "plant", shape: "ball" }),
  ];
}

function board(wall: number, along: number, width: number, seed: string): Box[] {
  return [
    onWall(wall, along, 1.5, [width, 0.95, 0.03], "cork", { weight: 1.2, label: `board:${seed}`, tag: "board" }),
    onWall(wall, along, 1.995, [width + 0.08, 0.05, 0.05], "trim", { weight: 2.6, tag: "board" }),
    onWall(wall, along, 1.005, [width + 0.08, 0.05, 0.05], "trim", { weight: 2.6, tag: "board" }),
    onWall(wall, along - width / 2, 1.5, [0.05, 0.95, 0.05], "trim", { weight: 2.6, tag: "board" }),
    onWall(wall, along + width / 2, 1.5, [0.05, 0.95, 0.05], "trim", { weight: 2.6, tag: "board" }),
  ];
}

function opening(wall: number, along: number, width: number): Box[] {
  const h = 2.3;
  const t = 0.12;
  return [
    onWall(wall, along, h / 2, [width, h, 0.02], "dark", { weight: 0 }),
    onWall(wall, along - width / 2 - t / 2, h / 2, [t, h, 0.14], "trim", { weight: 3.1 }),
    onWall(wall, along + width / 2 + t / 2, h / 2, [t, h, 0.14], "trim", { weight: 3.1 }),
    onWall(wall, along, h + t / 2, [width + t * 2, t, 0.14], "trim", { weight: 3.1 }),
  ];
}

function lockers(wall: number, along: number, count: number): Box[] {
  return Array.from({ length: count }, (_, i) =>
    onWall(wall, along + i * 0.34, 0.95, [0.32, 1.86, 0.36], i % 3 === 1 ? "doorBlue" : "metal", {
      weight: 1.25,
      tag: "lockers",
    }),
  );
}

function fountain(wall: number, along: number): Box[] {
  return [
    onWall(wall, along, 0.86, [0.46, 0.3, 0.36], "steel", { weight: 2.4, tag: "fountain" }),
    onWall(wall, along, 1.28, [0.5, 0.52, 0.03], "steel", { weight: 1.8, tag: "fountain" }),
    onWall(wall, along, 1.68, [0.24, 0.17, 0.02], "plate", { weight: 2.4, label: "Water", tag: "fountain" }),
  ];
}

function ceilingLight(x: number, z: number, along: "x" | "z"): Box {
  return {
    at: [x, HEIGHT - 0.03, z],
    size: along === "z" ? [0.6, 0.05, 1.2] : [1.2, 0.05, 0.6],
    rotY: 0,
    paint: "light",
    weight: 2.7,
    tag: "light",
  };
}

const skirting: Box[] = WALLS.map((w, i) =>
  onWall(i, w.length / 2, 0.06, [w.length, 0.12, 0.025], "trim", { weight: 1.5, thin: true }),
);

/** Everything fixed to the building. */
export const FIXTURES: Box[] = [
  ...skirting,
  // Wall 0: right-hand side of the first hallway. Distance grows as you walk.
  ...door(0, 3.9, "doorOak", "1A"),
  ...board(0, 6.3, 1.7, "a"),
  ...door(0, 8.7, "doorOak", "1B"),
  ...fountain(0, 11.2),
  ...door(0, 13.4, "doorBlue", "1C"),
  ...bench(0, 16.2),
  ...door(0, 19.4, "doorOak", "1D"),
  onWall(0, 21.6, 1.2, [0.2, 0.5, 0.16], "red", { weight: 3 }),
  // Wall 7: left-hand side of the first hallway, measured from the far corner back.
  ...opening(7, 18.1, 1.5),
  ...door(7, 15.2, "doorOak", "1E"),
  ...lockers(7, 10.4, 8),
  ...door(7, 8.1, "doorRed", "Stairs"),
  ...board(7, 5.4, 1.2, "b"),
  ...door(7, 2.6, "doorOak", "1F"),
  // Wall 1: the wall you face at the first corner, then the right side of the second hallway.
  onWall(1, 1.3, 1.62, [1.15, 0.8, 0.04], "glass", { weight: 1.8, label: "map" }),
  ...plant(1, 3.0),
  ...door(1, 4.7, "doorGreen", "2A"),
  ...board(1, 7.0, 1.5, "c"),
  ...door(1, 9.4, "doorGreen", "2B"),
  // Wall 5: left side of the second hallway, measured from the far end back.
  ...door(5, 10.4, "doorGreen", "2C"),
  ...opening(5, 7.4, 1.3),
  ...bench(5, 5.0),
  ...door(5, 2.7, "doorBlue", "WC"),
  // Wall 4: the wall you face at the second corner, then the left side of the last hallway.
  onWall(4, 8.6, 1.5, [1.0, 1.2, 0.04], "glass", { weight: 1.8, label: "poster" }),
  ...door(4, 5.4, "doorRed", "3A"),
  ...lockers(4, 2.0, 4),
  // Wall 2: right side of the last hallway.
  ...door(2, 1.9, "doorBlue", "3C"),
  ...door(2, 5.9, "doorOak", "3B", "room3b"),
  // Wall 3: the end of the last hallway.
  onWall(3, 1.3, 1.55, [1.5, 1.3, 0.05], "glass", { weight: 1.9, label: "window" }),
  ...plant(3, 2.25),
  // Lights.
  ...[1, -2, -5, -8, -11, -14, -17].map((z) => ceilingLight(0, z, "z")),
  ...[0, -3, -6, -9, -12].map((x) => ceilingLight(x, -20, "x")),
  ...[-23, -26].map((z) => ceilingLight(-12, z, "z")),
];

/** A chair left in the second hallway. */
export const CHAIR: Box[] = (() => {
  const x = -6.1;
  const z = -20.12;
  const leg = (dx: number, dz: number): Box => ({
    at: [x + dx, 0.225, z + dz],
    size: [0.04, 0.45, 0.04],
    rotY: 0,
    paint: "metal",
    weight: 4,
    tag: "chair",
  });
  return [
    leg(-0.2, -0.2),
    leg(0.2, -0.2),
    leg(-0.2, 0.2),
    leg(0.2, 0.2),
    { at: [x, 0.47, z], size: [0.46, 0.05, 0.46], rotY: 0, paint: "yellow", weight: 3.4, tag: "chair" },
    { at: [x - 0.21, 0.76, z], size: [0.04, 0.46, 0.46], rotY: 0, paint: "yellow", weight: 3.4, tag: "chair" },
  ];
})();

/** A low beam across the second hallway: exactly what a cane passes under. */
export const BEAM: Box[] = [
  { at: [-9.3, 1.68, -20], size: [0.22, 0.2, 2.6], rotY: 0, paint: "yellow", weight: 3, tag: "beam" },
  { at: [-9.3, 1.68, -21.2], size: [0.3, 0.34, 0.16], rotY: 0, paint: "metal", weight: 3, tag: "beam" },
  { at: [-9.3, 1.68, -18.8], size: [0.3, 0.34, 0.16], rotY: 0, paint: "metal", weight: 3, tag: "beam" },
];

/** Walls, floors and ceilings as thin boxes, with paint by hallway. */
export const SHELL: Box[] = [
  ...WALLS.map((w, i): Box => ({
    at: [
      (w.a[0] + w.b[0]) / 2 - w.normal[0] * 0.05,
      HEIGHT / 2,
      (w.a[1] + w.b[1]) / 2 - w.normal[1] * 0.05,
    ],
    size: [w.length + 0.1, HEIGHT, 0.1],
    rotY: w.rotY,
    paint: paintOf[i],
    weight: 0.62,
    thin: true,
  })),
];

/** Landmarks someone would name on this walk, in metres from the start. */
export const LANDMARKS: { s: number; name: string; side: "left" | "right" }[] = [
  { s: 8.8, name: "Water fountain", side: "right" },
  { s: 13.8, name: "Bench", side: "right" },
  { s: 29.2, name: "Restroom", side: "left" },
];

/* ------------------------------------------------------------------ path */

export type PathPoint = { x: number; z: number; /** Heading in radians, clockwise from -z. */ yaw: number };

/** The route with its corners rounded, sampled every few centimetres. */
function buildPath(radius: number, step: number): { points: PathPoint[]; length: number } {
  const dense: [number, number][] = [];
  const push = (x: number, z: number) => dense.push([x, z]);
  for (let i = 0; i < ROUTE.length; i++) {
    const p = ROUTE[i];
    if (i === 0 || i === ROUTE.length - 1) {
      push(p[0], p[1]);
      continue;
    }
    const a = ROUTE[i - 1];
    const b = ROUTE[i + 1];
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const from: [number, number] = [p[0] + ((a[0] - p[0]) / la) * radius, p[1] + ((a[1] - p[1]) / la) * radius];
    const to: [number, number] = [p[0] + ((b[0] - p[0]) / lb) * radius, p[1] + ((b[1] - p[1]) / lb) * radius];
    for (let k = 0; k <= 16; k++) {
      const t = k / 16;
      const u = 1 - t;
      push(u * u * from[0] + 2 * u * t * p[0] + t * t * to[0], u * u * from[1] + 2 * u * t * p[1] + t * t * to[1]);
    }
  }
  const points: PathPoint[] = [];
  let length = 0;
  let carry = 0;
  for (let i = 1; i < dense.length; i++) {
    const [x0, z0] = dense[i - 1];
    const [x1, z1] = dense[i];
    const seg = Math.hypot(x1 - x0, z1 - z0);
    if (seg < 1e-6) continue;
    const yaw = Math.atan2(x1 - x0, -(z1 - z0));
    let d = carry;
    while (d < seg) {
      points.push({ x: x0 + ((x1 - x0) * d) / seg, z: z0 + ((z1 - z0) * d) / seg, yaw });
      d += step;
    }
    carry = d - seg;
    length += seg;
  }
  // Smooth headings so nobody snaps round a corner.
  const n = 14;
  const smooth = points.map((p, i) => {
    let sum = 0;
    let count = 0;
    for (let k = -n; k <= n; k++) {
      const q = points[Math.min(points.length - 1, Math.max(0, i + k))];
      sum += p.yaw + wrap(q.yaw - p.yaw);
      count++;
    }
    return { x: p.x, z: p.z, yaw: sum / count };
  });
  return { points: smooth, length };
}

export function wrap(a: number): number {
  return ((((a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

const STEP = 0.04;
const built = buildPath(1.1, STEP);
export const PATH = built.points;
export const PATH_LENGTH = built.length;

/** Position and heading `s` metres into the route. */
export function along(s: number): PathPoint {
  const f = Math.min(PATH.length - 1.001, Math.max(0, s / STEP));
  const i = Math.floor(f);
  const t = f - i;
  const a = PATH[i];
  const b = PATH[Math.min(PATH.length - 1, i + 1)];
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, yaw: a.yaw + wrap(b.yaw - a.yaw) * t };
}

/** True when a person of the given radius can stand here. */
export function walkable(x: number, z: number, radius = 0.25): boolean {
  return FLOORS.some(([x0, z0, x1, z1], i) => {
    // Shared edges between hallways are open, so only shrink against real walls.
    const open = 0.5;
    const shrink = (v: number, edgeOpen: boolean) => (edgeOpen ? -open : v);
    const r = radius;
    const [l, t, rr, b] = [
      x0 + shrink(r, false),
      z0 + shrink(r, i === 0),
      x1 - shrink(r, false),
      z1 - shrink(r, i === 2),
    ];
    return x >= l && x <= rr && z >= t && z <= b;
  });
}

/* ----------------------------------------------------------------- world */

export type Slab = { rect: [number, number, number, number]; y: number; kind: "terrazzo" | "tile" | "wood" | "carpet" };

/** Everything the pretend camera needs to draw somewhere. */
export type World = {
  shell: Box[];
  slabs: Slab[];
  fixtures: Box[];
  /** Things left in the way, for a harder walk. */
  clutter: Box[];
  lamps: Vec3[];
};

export const HALLWAY: World = {
  shell: SHELL,
  slabs: FLOORS.flatMap((rect): Slab[] => [
    { rect, y: 0, kind: "terrazzo" },
    { rect, y: HEIGHT, kind: "tile" },
  ]),
  fixtures: FIXTURES,
  clutter: [...CHAIR, ...BEAM],
  lamps: FIXTURES.filter((b) => b.tag === "light").map((b): Vec3 => [b.at[0], HEIGHT - 0.35, b.at[2]]),
};
