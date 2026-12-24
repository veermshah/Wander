/** Routes and homes mapped here live in this browser. Sharing makes a file; nothing is uploaded. */
import { del, get, keys, set } from "idb-keyval";
import { PLACE, type House, type Route, type Stairs } from "./types";

const ROUTE = "route:";
const HOUSE = "house:";
const ROUTE_ARRAYS = { s: Float32Array, yaw: Float32Array, places: Int8Array, mean: Float32Array, cloud: Int16Array, shade: Uint8Array } as const;
const HOUSE_ARRAYS = {
  x: Float32Array,
  y: Float32Array,
  z: Float32Array,
  yaw: Float32Array,
  level: Int8Array,
  onStairs: Uint8Array,
  bend: Float32Array,
  places: Int8Array,
  mean: Float32Array,
  links: Uint16Array,
  cloud: Int16Array,
  shade: Uint8Array,
} as const;

async function list<T extends { version: number; createdAt: string }>(prefix: string): Promise<T[]> {
  const ids = (await keys()).filter((k): k is string => typeof k === "string" && k.startsWith(prefix));
  const all = await Promise.all(ids.map((k) => get<T>(k)));
  return all.filter((r): r is Awaited<T> & T => !!r && r.version === 1).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
async function save(key: string, value: Route | House) {
  await set(key, value);
  // Ask the browser not to clear them when space runs low.
  await navigator.storage?.persist?.().catch(() => false);
}

export const listRoutes = () => list<Route>(ROUTE);
export const getRoute = (id: string) => get<Route>(ROUTE + id);
export const saveRoute = (route: Route) => save(ROUTE + route.id, route);
export const deleteRoute = (id: string) => del(ROUTE + id);
export const listHouses = () => list<House>(HOUSE);
export const getHouse = (id: string) => get<House>(HOUSE + id);
export const saveHouse = (house: House) => save(HOUSE + house.id, house);
export const deleteHouse = (id: string) => del(HOUSE + id);

const toBase64 = (a: ArrayBufferView) => {
  const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function pack(it: Route | House): Promise<Blob> {
  const plain: Record<string, unknown> = { ...it, app: "wander" };
  for (const k of Object.keys("kind" in it ? HOUSE_ARRAYS : ROUTE_ARRAYS)) plain[k] = toBase64(plain[k] as ArrayBufferView);
  const stream = new Blob([JSON.stringify(plain)]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Blob([await new Response(stream).arrayBuffer()], { type: "application/octet-stream" });
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const BAD = "That file isn't a Wander route or home.";

type Arrays<T extends Record<string, new (b: ArrayBuffer) => unknown>> = { [K in keyof T]: InstanceType<T[K]> };
function read<T extends Record<string, new (b: ArrayBuffer) => unknown>>(raw: Record<string, unknown>, kinds: T): Arrays<T> {
  const out = {} as Arrays<T>;
  try {
    for (const k of Object.keys(kinds) as (keyof T & string)[]) out[k] = new kinds[k](fromBase64(raw[k] as string).buffer) as Arrays<T>[typeof k];
  } catch {
    throw new Error(BAD);
  }
  return out;
}

/** Reads a shared file. Files come from other people, so every field is checked. */
export async function unpack(file: Blob): Promise<Route | House> {
  if (file.size > 40_000_000) throw new Error(BAD);
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).text());
  } catch {
    throw new Error(BAD);
  }
  if (raw?.app !== "wander") throw new Error(BAD);
  if (raw.version !== 1) throw new Error("That file was made by a newer version of Wander. Reload this page and try again.");
  return raw.kind === "house" ? houseFrom(raw) : routeFrom(raw);
}

function routeFrom(raw: Record<string, unknown>): Route {
  const arrays = read(raw, ROUTE_ARRAYS);
  const n = arrays.s.length;
  const length = Number(raw.length);
  if (n < 2 || n > 20000 || arrays.yaw.length !== n || arrays.places.length !== n * PLACE || arrays.mean.length !== PLACE || arrays.cloud.length !== arrays.shade.length * 3) throw new Error(BAD);
  if (!(length > 0 && length < 20000)) throw new Error(BAD);
  const landmarks = (Array.isArray(raw.landmarks) ? raw.landmarks : []).slice(0, 200).flatMap((l) => {
    const s = Number(l?.s);
    const side = l?.side;
    if (!(s >= 0 && s <= length) || !text(l?.name, 80)) return [];
    return [{ id: Math.random().toString(36).slice(2, 9), s, name: text(l.name, 80), side: side === "left" || side === "right" ? side : ("ahead" as const) }];
  });
  const stairs = (Array.isArray(raw.stairs) ? raw.stairs : []).slice(0, 50).flatMap((x): Stairs[] => {
    const [s, end, steps] = [Number(x?.s), Number(x?.end), Math.round(Number(x?.steps))];
    return s >= 0 && end > s && end <= length + 1 && steps > 0 && steps < 500 ? [{ s, end, up: x.up === true, steps }] : [];
  });
  return {
    ...arrays,
    version: 1,
    id: newId(),
    name: text(raw.name, 80) || "Shared route",
    from: text(raw.from, 80) || "the start",
    createdAt: new Date().toISOString(),
    length,
    landmarks,
    ...(stairs.length ? { stairs } : {}),
    ...(raw.practice === true ? { practice: true } : {}),
  };
}

function houseFrom(raw: Record<string, unknown>): House {
  const arrays = read(raw, HOUSE_ARRAYS);
  const { x, y, z, yaw, level, onStairs, bend, places, mean, links, cloud, shade } = arrays;
  const n = x.length;
  const sane = (a: Float32Array, most: number) => a.length === n && a.every((v) => Math.abs(v) < most);
  if (n < 12 || n > 20000 || !sane(x, 5000) || !sane(y, 500) || !sane(z, 5000) || !sane(yaw, 100)) throw new Error(BAD);
  if (level.length !== n || onStairs.length !== n || bend.length !== n || places.length !== n * PLACE || mean.length !== PLACE || cloud.length !== shade.length * 3) throw new Error(BAD);
  if (links.length % 2 || links.some((k) => k >= n)) throw new Error(BAD);
  const spots = (Array.isArray(raw.spots) ? raw.spots : []).slice(0, 300).flatMap((p) => {
    const node = Number(p?.node);
    return Number.isInteger(node) && node >= 0 && node < n && text(p?.name, 80) ? [{ id: Math.random().toString(36).slice(2, 9), name: text(p.name, 80), node }] : [];
  });
  if (!spots.length) throw new Error(BAD);
  const floors = (Array.isArray(raw.floors) ? raw.floors : []).slice(0, 60).flatMap((f) => {
    const [l, h] = [Number(f?.level), Number(f?.y)];
    return Number.isInteger(l) && Math.abs(l) < 127 && Math.abs(h) < 500 ? [{ level: l, y: h, name: text(f?.name, 40) || "Floor" }] : [];
  });
  const north = typeof raw.north === "number" && Math.abs(raw.north) < 10 ? raw.north : null;
  return {
    ...arrays,
    version: 1,
    kind: "house",
    id: newId(),
    name: text(raw.name, 80) || "Shared home",
    createdAt: new Date().toISOString(),
    spots,
    floors: floors.length ? floors : [{ level: 0, y: 0, name: "Ground floor" }],
    north,
    square: raw.square === true,
    ...(raw.practice === true ? { practice: true } : {}),
  };
}
