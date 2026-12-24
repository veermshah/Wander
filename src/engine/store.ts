/** Routes live in this browser. Sharing makes a file; nothing is uploaded. */
import { del, get, keys, set } from "idb-keyval";
import { PLACE, type Route } from "./types";

const KEY = "route:";
const ARRAYS = { s: Float32Array, yaw: Float32Array, places: Int8Array, mean: Float32Array, cloud: Int16Array, shade: Uint8Array } as const;

export async function listRoutes(): Promise<Route[]> {
  const ids = (await keys()).filter((k): k is string => typeof k === "string" && k.startsWith(KEY));
  const all = await Promise.all(ids.map((k) => get<Route>(k)));
  return all.filter((r): r is Route => !!r && r.version === 1).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const getRoute = (id: string) => get<Route>(KEY + id);
export async function saveRoute(route: Route) {
  await set(KEY + route.id, route);
  // Ask the browser not to clear routes when space runs low.
  await navigator.storage?.persist?.().catch(() => false);
}
export const deleteRoute = (id: string) => del(KEY + id);

const toBase64 = (a: ArrayBufferView) => {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function packRoute(route: Route): Promise<Blob> {
  const plain: Record<string, unknown> = { ...route, app: "wander" };
  for (const k of Object.keys(ARRAYS) as (keyof typeof ARRAYS)[]) plain[k] = toBase64(route[k]);
  const stream = new Blob([JSON.stringify(plain)]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Blob([await new Response(stream).arrayBuffer()], { type: "application/octet-stream" });
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Reads a shared file. Files come from other people, so every field is checked. */
export async function unpackRoute(file: Blob): Promise<Route> {
  const bad = new Error("That file isn't a Wander route.");
  if (file.size > 12_000_000) throw bad;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).text());
  } catch {
    throw bad;
  }
  if (raw?.app !== "wander") throw bad;
  if (raw.version !== 1) throw new Error("That route was made by a newer version of Wander. Reload this page and try again.");
  const arrays = {} as Record<keyof typeof ARRAYS, Route[keyof typeof ARRAYS]>;
  try {
    for (const k of Object.keys(ARRAYS) as (keyof typeof ARRAYS)[]) arrays[k] = new ARRAYS[k](fromBase64(raw[k] as string).buffer) as never;
  } catch {
    throw bad;
  }
  const n = arrays.s.length;
  const length = Number(raw.length);
  if (n < 2 || n > 20000 || arrays.yaw.length !== n || arrays.places.length !== n * PLACE || arrays.mean.length !== PLACE || arrays.cloud.length !== arrays.shade.length * 3) throw bad;
  if (!(length > 0 && length < 20000)) throw bad;
  const landmarks = (Array.isArray(raw.landmarks) ? raw.landmarks : []).slice(0, 200).flatMap((l) => {
    const s = Number(l?.s);
    const side = l?.side;
    if (!(s >= 0 && s <= length) || !text(l?.name, 80)) return [];
    return [{ id: Math.random().toString(36).slice(2, 9), s, name: text(l.name, 80), side: side === "left" || side === "right" ? side : ("ahead" as const) }];
  });
  return {
    ...(arrays as Pick<Route, keyof typeof ARRAYS>),
    version: 1,
    id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
    name: text(raw.name, 80) || "Shared route",
    from: text(raw.from, 80) || "the start",
    createdAt: new Date().toISOString(),
    length,
    landmarks,
    ...(raw.practice === true ? { practice: true } : {}),
  };
}
