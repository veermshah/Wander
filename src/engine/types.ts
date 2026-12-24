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

export type Thing = { name: string; score: number; /** 0-1 across the frame */ x: number; y: number; w: number; h: number };

export type Side = "left" | "right" | "ahead";

export type Landmark = { id: string; /** metres from the start */ s: number; name: string; side: Side };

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
  /** The hallway as measured on the way: x, y, z in centimetres. */
  cloud: Int16Array;
  shade: Uint8Array;
  /** Recorded in the practice building rather than a real one. */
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
