/**
 * Place recognition. This is the job Niantic's VPS used to do.
 *
 * The vision model's middle layers describe what each patch of the image looks
 * like. We average those patches over a 3x3 grid and squeeze each cell to 64
 * numbers. Two photos of the same spot give nearly the same 576 numbers, even
 * after the lights change or a chair moves.
 */
import { gaussian, rng } from "./math";
import { DIMS, PLACE, REGIONS, type Route } from "./types";

const CHANNELS = 384;
const ROWS = 24;
const COLS = 18;

let projection: Float32Array | null = null;
/** Fixed for good: changing the seed would make saved routes unreadable. */
function getProjection() {
  if (!projection) {
    const g = gaussian(rng(20261223));
    projection = Float32Array.from({ length: CHANNELS * DIMS }, () => g() / Math.sqrt(DIMS));
  }
  return projection;
}

/** 24x18 patches of 384 numbers -> 9 regions of 64. */
export function poolPatches(patches: Float32Array): Float32Array {
  const P = getProjection();
  const out = new Float32Array(PLACE);
  const mean = new Float32Array(CHANNELS);
  for (let region = 0; region < REGIONS; region++) {
    const r0 = Math.floor(region / 3) * (ROWS / 3);
    const c0 = (region % 3) * (COLS / 3);
    mean.fill(0);
    for (let r = r0; r < r0 + ROWS / 3; r++)
      for (let c = c0; c < c0 + COLS / 3; c++) {
        const o = (r * COLS + c) * CHANNELS;
        let n = 0;
        for (let k = 0; k < CHANNELS; k++) n += patches[o + k] * patches[o + k];
        n = 1 / (Math.sqrt(n) || 1);
        for (let k = 0; k < CHANNELS; k++) mean[k] += patches[o + k] * n;
      }
    for (let d = 0; d < DIMS; d++) {
      let sum = 0;
      for (let k = 0; k < CHANNELS; k++) sum += mean[k] * P[k * DIMS + d];
      out[region * DIMS + d] = sum / ((ROWS / 3) * (COLS / 3));
    }
  }
  return out;
}

/** Remove the route's average look and scale each region to unit length. */
function centre(place: ArrayLike<number>, mean: Float32Array): Float32Array {
  const out = new Float32Array(PLACE);
  for (let r = 0; r < REGIONS; r++) {
    let n = 0;
    for (let d = 0; d < DIMS; d++) {
      const i = r * DIMS + d;
      out[i] = place[i] - mean[i];
      n += out[i] * out[i];
    }
    n = 1 / (Math.sqrt(n) || 1);
    for (let d = 0; d < DIMS; d++) out[r * DIMS + d] *= n;
  }
  return out;
}

export function packPlaces(places: Float32Array[]): { mean: Float32Array; places: Int8Array } {
  const mean = new Float32Array(PLACE);
  for (const p of places) for (let i = 0; i < PLACE; i++) mean[i] += p[i] / places.length;
  const packed = new Int8Array(places.length * PLACE);
  places.forEach((p, k) => {
    const c = centre(p, mean);
    for (let i = 0; i < PLACE; i++) packed[k * PLACE + i] = Math.round(c[i] * 127);
  });
  return { mean, places: packed };
}

/** How much this view looks like each remembered spot: 1 is identical, 0 is unrelated. */
export function compare(place: Float32Array, route: Pick<Route, "mean" | "places">): Float32Array {
  const q = centre(place, route.mean);
  const n = route.places.length / PLACE;
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let sum = 0;
    const o = k * PLACE;
    for (let i = 0; i < PLACE; i++) sum += q[i] * route.places[o + i];
    out[k] = sum / 127 / REGIONS;
  }
  return out;
}
