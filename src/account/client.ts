"use client";
import { useCallback, useEffect, useState } from "react";

const API = process.env.NEXT_PUBLIC_WANDER_API ?? "https://br-rough-sound-bmnh1i01-api.compute.c-18.us-east-1.aws.neon.tech";

export type User = { email: string; name: string };
export type CloudHome = {
  id: string;
  name: string;
  status: "uploading" | "waiting" | "building" | "ready" | "failed";
  /** Floors, rooms and positioning are done, even if the walkthrough is not. */
  usable: boolean;
  progress: number;
  note: string;
  frames: number;
  createdAt: string;
  updatedAt: string;
};
export type CloudFile = { name: string; bytes: number; url: string };
export type Machine = { id: string; name: string; connectedAt: string; seenAt: string | null };

let pass: { token: string; until: number } | null = null;
let checking: Promise<User | null> | null = null;

export async function whoIsIn(): Promise<User | null> {
  checking ??= (async () => {
    try {
      const r = await fetch("/api/account/session", { cache: "no-store" });
      const it = (await r.json()) as { user?: User | null; token?: string; error?: string };
      if (!r.ok) throw new Error(it.error);
      pass = it.token ? { token: it.token, until: Date.now() + 10 * 60_000 } : null;
      return it.user ?? null;
    } finally {
      checking = null;
    }
  })();
  return checking;
}

export async function account(action: "sign-in" | "sign-up" | "sign-out" | "forgot" | "reset", body: object = {}): Promise<void> {
  const r = await fetch(`/api/account/${action}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!r) throw new Error("There is no internet connection.");
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "That didn’t work. Try again.");
  pass = null;
}

/** Asks the homes service something as the person signed in. */
export async function wander<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: object): Promise<T> {
  for (let again = false; ; again = true) {
    if (!pass || pass.until < Date.now()) if (!(await whoIsIn())) throw new Error("Sign in first.");
    const r = await fetch(`${API}/${path}`, { method, headers: { authorization: `Bearer ${pass!.token}`, ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) }).catch(() => null);
    if (!r) throw new Error("There is no internet connection.");
    if (r.status === 401 && !again) {
      pass = null;
      continue;
    }
    const out = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new Error(out.error ?? "Something went wrong. Try again in a moment.");
    return out;
  }
}

/** The person signed in: undefined while finding out. */
export function useUser(): { user: User | null | undefined; refresh: () => Promise<void> } {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const refresh = useCallback(async () => setUser(await whoIsIn().catch(() => null)), []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer comes from the network
    void refresh();
  }, [refresh]);
  return { user, refresh };
}

/** The homes in the account, kept fresh while any of them is on its way. */
export function useHomes(user: User | null | undefined): { homes: CloudHome[] | null; error: string; reload: () => Promise<void> } {
  const [homes, setHomes] = useState<CloudHome[] | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    try {
      setHomes((await wander<{ homes: CloudHome[] }>("GET", "homes")).homes);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  const busy = homes?.some((h) => h.status === "building" || h.status === "waiting" || h.status === "uploading") ?? false;
  useEffect(() => {
    if (!user) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer comes from the network
    void reload();
    if (!busy) return;
    const id = setInterval(() => document.visibilityState === "visible" && void reload(), 15_000);
    return () => clearInterval(id);
  }, [user, busy, reload]);
  return { homes, error, reload };
}

const BOX = "kept-homes";
/** A finished home never changes, so each file is downloaded once per device and kept. */
export async function keepFile(home: CloudHome, file: CloudFile, heard?: (done: number) => void): Promise<ArrayBuffer> {
  const key = `/kept/${home.id}/${file.name}?v=${file.bytes}`;
  const box = await caches.open(BOX).catch(() => null);
  const have = await box?.match(key);
  if (have) {
    heard?.(1);
    return have.arrayBuffer();
  }
  const r = await fetch(file.url);
  if (!r.ok || !r.body) throw new Error("This home could not be downloaded. Reload to try again.");
  const out = new Uint8Array(file.bytes);
  let at = 0;
  const reader = r.body.getReader();
  for (let p = await reader.read(); !p.done; p = await reader.read()) {
    if (at + p.value.length > out.length) throw new Error("This home could not be downloaded. Reload to try again.");
    out.set(p.value, at);
    at += p.value.length;
    heard?.(at / file.bytes);
  }
  if (at !== file.bytes) throw new Error("The download stopped early. Reload to try again.");
  if (box) {
    for (const old of await box.keys()) if (new URL(old.url).pathname === `/kept/${home.id}/${file.name}`) await box.delete(old);
    await box.put(key, new Response(out)).catch(() => {});
  }
  return out.buffer;
}
/** Signing out or deleting a home leaves nothing of it on this computer. */
export async function forgetFiles(id?: string): Promise<void> {
  if (!id) await caches.delete(BOX).catch(() => {});
  else {
    const box = await caches.open(BOX).catch(() => null);
    for (const k of (await box?.keys()) ?? []) if (new URL(k.url).pathname.startsWith(`/kept/${id}/`)) await box!.delete(k);
  }
}
