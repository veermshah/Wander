/// <reference lib="webworker" />
/** Runs the vision models off the main thread. Frames never leave the device. */
import type * as Ort from "onnxruntime-web";
import { poolPatches } from "./place";
import { VIEW, type Sight, type Thing } from "./types";
import { WORDS } from "./words";

type Request =
  | { id: number; kind: "load" }
  | { id: number; kind: "look"; frame: ImageBitmap; at: number }
  | { id: number; kind: "name"; frame: ImageBitmap };

const { w: W, h: H } = VIEW;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const CACHE = "wander-models-1";

let ort: typeof Ort;
let see: Ort.InferenceSession | null = null;
let objects: Ort.InferenceSession | null = null;
let backend: "webgpu" | "wasm" = "wasm";
let half = false;

const canvas = new OffscreenCanvas(W, H);
const g = canvas.getContext("2d", { willReadFrequently: true })!;

/** Download once, then keep it on the phone so Wander also works offline. */
async function fetchModel(path: string, progress?: (part: number) => void): Promise<Uint8Array> {
  const cache = await caches.open(CACHE).catch(() => null);
  const hit = await cache?.match(path);
  if (hit) {
    progress?.(1);
    return new Uint8Array(await hit.arrayBuffer());
  }
  let bytes: Uint8Array | null = null;
  for (let tries = 1; !bytes; tries++) {
    bytes = await download(path, progress).catch((e) => {
      if (tries === 3) throw e;
      return null;
    });
  }
  await cache?.put(path, new Response(bytes as BodyInit, { headers: { "content-type": "application/octet-stream" } })).catch(() => {});
  progress?.(1);
  return bytes;
}

/** Building Wi-Fi often stalls without failing, so give up when nothing has arrived for a while. */
const STALL = 12_000;

async function download(path: string, progress?: (part: number) => void): Promise<Uint8Array> {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), STALL);
  try {
    return await receive(path, stop.signal, progress, () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), STALL);
    });
  } catch {
    throw new Error("The download stopped partway. Check your connection, then start again.");
  } finally {
    clearTimeout(timer);
  }
}

async function receive(path: string, signal: AbortSignal, progress: ((part: number) => void) | undefined, alive: () => void) {
  const res = await fetch(path, { signal });
  if (!res.ok || !res.body) throw new Error(`Could not download ${path} (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 31_000_000;
  const parts: Uint8Array[] = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    alive();
    parts.push(value);
    got += value.length;
    progress?.(Math.min(0.99, got / total));
  }
  const bytes = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    bytes.set(p, o);
    o += p.length;
  }
  return bytes;
}

/** The first model's part of the whole download. */
const SHARE = 0.6;

async function load(progress: (part: number) => void) {
  if (see) return;
  type Gpu = { requestAdapter(): Promise<{ features: Set<string> } | null> };
  const adapter = self.name === "cpu" ? null : await (navigator as unknown as { gpu?: Gpu }).gpu?.requestAdapter().catch(() => null);
  backend = adapter ? "webgpu" : "wasm";
  half = !!adapter?.features.has("shader-f16");
  const start = async (kind: "webgpu" | "wasm") => {
    const file = kind === "webgpu" ? "/ort/ort.webgpu.min.mjs" : "/ort/ort.wasm.min.mjs";
    ort = (await import(/* turbopackIgnore: true */ /* webpackIgnore: true */ file)) as typeof Ort;
    ort.env.wasm.wasmPaths = new URL("/ort/", self.location.origin).href;
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
    ort.env.logLevel = "error";
    const model = await fetchModel(kind === "webgpu" && half ? "/models/wander-vision-f16.onnx" : "/models/wander-vision-f32.onnx", (p) => progress(p * SHARE));
    const session = await ort.InferenceSession.create(model, { executionProviders: [kind], graphOptimizationLevel: "all", logSeverityLevel: 3 });
    // The first run compiles shaders; do it now rather than on someone's first step.
    await session.run({ image: new ort.Tensor("float32", new Float32Array(3 * W * H), [1, 3, H, W]) });
    return session;
  };
  try {
    see = await start(backend);
  } catch (error) {
    if (backend === "wasm") throw error;
    backend = "wasm";
    half = false;
    see = await start("wasm");
  }
  // Fetched now so nobody waits for it on the move. Guiding works without it.
  await loadObjects((p) => progress(SHARE + p * (1 - SHARE))).catch(() => {});
}

function draw(frame: ImageBitmap) {
  // Centre-crop to 3:4 and shrink.
  const fw = frame.width;
  const fh = frame.height;
  const sw = Math.min(fw, (fh * W) / H);
  const sh = (sw * H) / W;
  g.drawImage(frame, (fw - sw) / 2, (fh - sh) / 2, sw, sh, 0, 0, W, H);
  frame.close();
  return g.getImageData(0, 0, W, H).data;
}

async function look(frame: ImageBitmap, at: number): Promise<Sight> {
  const t = performance.now();
  const px = draw(frame);
  const n = W * H;
  const input = new Float32Array(3 * n);
  const luma = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    input[i] = (px[p] / 255 - MEAN[0]) / STD[0];
    input[n + i] = (px[p + 1] / 255 - MEAN[1]) / STD[1];
    input[2 * n + i] = (px[p + 2] / 255 - MEAN[2]) / STD[2];
    luma[i] = (px[p] * 54 + px[p + 1] * 183 + px[p + 2] * 19) >> 8;
  }
  const out = await see!.run({ image: new ort.Tensor("float32", input, [1, 3, H, W]) });
  const depth = new Float32Array(out.depth.data as Float32Array);
  const place = poolPatches(out.patches.data as Float32Array);
  for (const o of Object.values(out)) o.dispose?.();
  return { at, depth, luma, place, ms: performance.now() - t };
}

const NAMES =
  "person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush".split(
    ",",
  );
/** Things worth telling someone about indoors. */
const USEFUL = new Set("person,bicycle,bench,cat,dog,backpack,umbrella,handbag,suitcase,chair,couch,potted plant,bed,dining table,toilet,sink,skateboard".split(","));
const SIZE = 640;
let bigCanvas: OffscreenCanvas | null = null;

/** The one that knows 365 kinds of things needs a phone with room for it. The small one knows 80, and runs on anything. */
const MANY = "/models/wander-things-f16.onnx";
let many = false;
/** Left in the cache while the big one loads. Finding it later means the page died trying, so don't try again. */
const TRYING = "/models/trying";

async function loadObjects(progress?: (part: number) => void) {
  if (objects) return objects;
  const gpu = backend === "webgpu" && half;
  const start = async (path: string) => {
    const model = await fetchModel(path, progress);
    const session = await ort.InferenceSession.create(model, { executionProviders: [gpu ? "webgpu" : "wasm"], logSeverityLevel: 3 });
    if (gpu) {
      const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", new Float32Array(3 * SIZE * SIZE), [1, 3, SIZE, SIZE]) });
      for (const o of Object.values(out)) o.dispose?.();
    }
    return session;
  };
  const cache = await caches.open(CACHE).catch(() => null);
  if (gpu && !(await cache?.match(TRYING))) {
    await cache?.put(TRYING, new Response("")).catch(() => {});
    try {
      objects = await start(MANY);
      many = true;
      // It can also run out of room a little later, once everything is going.
      setTimeout(() => void cache?.delete(TRYING), 15_000);
      void cache?.delete("/models/wander-objects-f16.onnx");
      return objects;
    } catch (error) {
      console.warn("Using the smaller object network", error);
    }
  }
  return (objects = await start(gpu ? "/models/wander-objects-f16.onnx" : "/models/wander-objects-q8.onnx"));
}

async function name(frame: ImageBitmap): Promise<Thing[]> {
  const objects = await loadObjects();
  bigCanvas ??= new OffscreenCanvas(SIZE, SIZE);
  const b = bigCanvas.getContext("2d", { willReadFrequently: true })!;
  const sw = Math.min(frame.width, (frame.height * W) / H);
  const sh = (sw * H) / W;
  b.drawImage(frame, (frame.width - sw) / 2, (frame.height - sh) / 2, sw, sh, 0, 0, SIZE, SIZE);
  frame.close();
  const px = b.getImageData(0, 0, SIZE, SIZE).data;
  const n = SIZE * SIZE;
  const input = new Float32Array(3 * n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    input[i] = px[p] / 255;
    input[n + i] = px[p + 1] / 255;
    input[2 * n + i] = px[p + 2] / 255;
  }
  const feed = objects.inputNames[0];
  const out = await objects.run({ [feed]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
  const found: Thing[] = [];
  const add = (name: string, matters: Thing["matters"], score: number, [cx, cy, w, h]: Float32Array) => {
    if (!found.some((f) => f.name === name && Math.abs(f.x + f.w / 2 - cx) < f.w / 2 && Math.abs(f.y + f.h / 2 - cy) < f.h / 2)) found.push({ name, matters, score, x: cx - w / 2, y: cy - h / 2, w, h });
  };
  if (many) {
    const [scores, kinds, boxes] = [out.score.data as Float32Array, out.kind.data as Int32Array, out.box.data as Float32Array];
    const order = Array.from(scores.keys()).sort((a, z) => scores[z] - scores[a]);
    for (const q of order) {
      if (scores[q] < 0.42) break;
      const word = WORDS.get(kinds[q]);
      if (word) add(word.name, word.matters, scores[q], boxes.slice(q * 4, q * 4 + 4));
    }
  } else {
    const [logits, boxes] = [out.logits.data as Float32Array, out.pred_boxes.data as Float32Array];
    const classes = logits.length / (boxes.length / 4);
    for (let q = 0; q < boxes.length / 4; q++) {
      let best = 0;
      for (let c = 1; c < classes; c++) if (logits[q * classes + c] > logits[q * classes + best]) best = c;
      const score = 1 / (1 + Math.exp(-logits[q * classes + best]));
      // Seats seen from above are often mistaken for tables.
      if (score < (NAMES[best] === "dining table" ? 0.78 : 0.62) || !USEFUL.has(NAMES[best])) continue;
      add(NAMES[best] === "dining table" ? "table" : NAMES[best], 2, score, boxes.slice(q * 4, q * 4 + 4));
    }
  }
  for (const o of Object.values(out)) o.dispose?.();
  return found.sort((a, z) => z.score - a.score);
}

async function handle(data: Request) {
  try {
    if (data.kind === "load") {
      await load((part) => self.postMessage({ id: data.id, progress: part }));
      self.postMessage({ id: data.id, result: { backend, half } });
    } else if (data.kind === "look") {
      const result = await look(data.frame, data.at);
      self.postMessage({ id: data.id, result }, [result.depth.buffer, result.luma.buffer, result.place.buffer]);
    } else {
      self.postMessage({ id: data.id, result: await name(data.frame) });
    }
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) });
  }
}

// One at a time. The runtime shares its memory between models, and two runs at once corrupt it.
let queue: Promise<void> = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Request>) => {
  queue = queue.then(() => handle(data));
};
