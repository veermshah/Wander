/** One look through the camera, as the on-device model sees it. */
export type Sight = {
  at: number;
  /** Distance along the camera axis for every pixel, straight from the model (uncorrected). */
  depth: Float32Array;
  /** Brightness of the same pixels, 0-255. */
  luma: Uint8Array;
  /** What this spot looks like: REGIONS x DIMS numbers. */
  place: Float32Array;
  /** Milliseconds the model took. */
  ms: number;
};

export type Thing = { name: string; score: number; /** 2 can be in the way, 1 is furniture, 0 is only worth saying when asked */ matters: 0 | 1 | 2; /** 0-1 across the frame */ x: number; y: number; w: number; h: number };

export type Side = "left" | "right" | "ahead";

export type Landmark = { id: string; /** metres from the start */ s: number; name: string; side: Side };

/** A staircase along a route: where it starts and ends, and about how many steps it has. */
export type Stairs = { s: number; end: number; up: boolean; steps: number };

export type Route = {
  version: 1;
  id: string;
  /** Where it goes. */
  name: string;
  /** Where it starts. */
  from: string;
  createdAt: string;
  /** Metres, from counting steps. */
  length: number;
  /** Keyframes: distance, heading (radians, clockwise) and appearance. */
  s: Float32Array;
  yaw: Float32Array;
  places: Int8Array;
  /** Average appearance of the whole route; what is left after removing it is what tells spots apart. */
  mean: Float32Array;
  landmarks: Landmark[];
  stairs?: Stairs[];
  /** The hallway as measured on the way: x, y, z in centimetres. */
  cloud: Int16Array;
  shade: Uint8Array;
  /** Recorded in the practice building rather than a real one. */
  practice?: boolean;
};

export type Spot = { id: string; name: string; /** index of the view it was named at */ node: number };

/** A whole home, walked through once: every view, where it was taken, and what leads where. */
export type House = {
  version: 1;
  kind: "house";
  id: string;
  name: string;
  createdAt: string;
  /** One entry per remembered view. Metres; y is the height of the floor there. */
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  yaw: Float32Array;
  /** Floor number, counted from where mapping started. */
  level: Int8Array;
  /** 1 where the view was taken on a staircase. */
  onStairs: Uint8Array;
  /** Compass error at each view, compared with `north`. Metal in walls bends it the same way every time. NaN without a compass. */
  bend: Float32Array;
  places: Int8Array;
  mean: Float32Array;
  /** Pairs of views someone can walk straight between. */
  links: Uint16Array;
  spots: Spot[];
  /** Floors worth naming, lowest first. */
  floors: { level: number; y: number; name: string }[];
  /** What the compass reads when facing the top of the map, or null if the phone had none. */
  north: number | null;
  /** True when the walls are square enough to steer by. */
  square: boolean;
  cloud: Int16Array;
  shade: Uint8Array;
  practice?: boolean;
};

export const VIEW = { w: 252, h: 336 } as const;
/** tan of half the vertical view angle: a phone's main camera, upright, cropped to 3:4. */
export const TAN = Math.tan((66 / 2) * (Math.PI / 180));
export const REGIONS = 9;
export const DIMS = 64;
export const PLACE = REGIONS * DIMS;
/** An average adult step. Distances are spoken in the traveller's own steps, learned while walking. */
export const STRIDE = 0.7;
/** People take shorter steps at home than down a long hallway. */
export const HOME_STRIDE = 0.6;
/** A typical stair: how far it goes up, and how far along. */
export const RISE = 0.18;
export const TREAD = 0.26;
