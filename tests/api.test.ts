import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, LIMITS } from "../server/api";
import { havePostgres, startPostgres } from "../server/local/pg";
import { fakeAuth, fakeStore } from "../server/local/services";
import { Tokens } from "../server/token";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe.skipIf(!havePostgres)("the private API", () => {
  let handle: (r: Request) => Promise<Response>;
  let auth: Awaited<ReturnType<typeof fakeAuth>>;
  let db: Awaited<ReturnType<typeof startPostgres>>;
  let files: Awaited<ReturnType<typeof fakeStore>>;
  const dir = mkdtempSync(join(tmpdir(), "wander-test-"));
  const [ana, ben] = [randomUUID(), randomUUID()];

  beforeAll(async () => {
    [db, auth, files] = await Promise.all([startPostgres("server/schema.sql"), fakeAuth(), fakeStore(dir)]);
    handle = api({ sql: db.sql, tokens: new Tokens(`${auth.url}/.well-known/jwks.json`, auth.origin), store: files.store, http: fetch });
  }, 30_000);
  afterAll(() => {
    db?.stop();
    auth?.stop();
    files?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async (token: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; json: Json }> => {
    const r = await handle(new Request(`http://x/${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: r.status, json: (await r.json()) as Json };
  };
  const as = (user: string) => auth.token(user);
  const scan = { name: "Our house", device: "iPhone", frames: 12, files: [{ name: "scan.json", bytes: 7 }, { name: "part-000.tar", bytes: 5 }] };
  const send = (uploads: { name: string; url: string }[]) => Promise.all(uploads.map((u) => fetch(u.url, { method: "PUT", body: u.name === "scan.json" ? "{\"a\":1}" : "12345" })));
  const connect = async (owner: string) => {
    const m = (await call(null, "POST", "machines", { name: "A Mac" })).json;
    expect((await call(as(owner), "POST", "machines/approve", { code: m.code })).status).toBe(200);
    return m.secret as string;
  };

  it("turns away anyone who is not signed in, and tokens that are not ours", async () => {
    expect((await call(null, "GET", "homes")).status).toBe(401);
    expect((await call("wm_made-up", "GET", "machine")).status).toBe(401);
    expect((await call(auth.token(ana, { exp: 1 }), "GET", "homes")).status).toBe(401);
    expect((await call(auth.token(ana, { iss: "https://elsewhere.example" }), "GET", "homes")).status).toBe(401);
    expect((await call(auth.token(ana, { aud: "https://elsewhere.example" }), "GET", "homes")).status).toBe(401);
    const [h, p, s] = as(ana).split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, "base64url").toString()), sub: ben })).toString("base64url");
    expect((await call(`${h}.${forged}.${s}`, "GET", "homes")).status).toBe(401);
    expect((await call(`${Buffer.from("{\"alg\":\"none\"}").toString("base64url")}.${p}.`, "GET", "homes")).status).toBe(401);
    expect((await call(as(ana), "GET", "homes")).status).toBe(200);
  });

  it("takes a scan from the phone to the Mac and back to the laptop, then forgets the pictures", async () => {
    const made = await call(as(ana), "POST", "homes", scan);
    expect(made.status).toBe(200);
    const id = made.json.home.id;
    // Not finished: the server checks for itself instead of taking the phone's word for it.
    expect((await call(as(ana), "POST", `homes/${id}/sent`)).status).toBe(409);
    await send(made.json.uploads.slice(0, 1));
    expect((await call(as(ana), "POST", `homes/${id}/uploads`)).json.uploads.map((u: Json) => u.name)).toEqual(["part-000.tar"]);
    await send(made.json.uploads.slice(1));
    expect((await call(as(ana), "POST", `homes/${id}/sent`)).json.home.status).toBe("waiting");

    const mac = await connect(ana);
    const work = (await call(mac, "POST", "work/next")).json;
    expect(work.home.id).toBe(id);
    expect(work.home.files.map((f: Json) => f.name)).toEqual(["part-000.tar", "scan.json"]);
    expect(await (await fetch(work.home.files[0].url)).text()).toBe("12345");
    expect((await fetch(work.bell)).status).toBe(200);
    await call(mac, "PATCH", `work/${id}`, { progress: 0.4, note: "Naming what is in the house" });
    expect((await call(as(ana), "GET", `homes/${id}`)).json.home).toMatchObject({ status: "building", progress: 0.4, usable: false });

    const put = async (names: string[]) => {
      const { uploads } = (await call(mac, "POST", `work/${id}/files`, { files: names.map((name) => ({ name, bytes: 4 })) })).json;
      await Promise.all(uploads.map((u: Json) => fetch(u.url, { method: "PUT", body: "home" })));
    };
    await put(["home.json", "walk.bin", "solid.bin", "place.wmap"]);
    expect((await call(mac, "POST", `work/${id}/stored`, {})).json).toEqual({ usable: true, done: false });
    expect((await call(mac, "POST", `work/${id}/stored`, { done: true })).status).toBe(409);
    expect(readdirSync(join(dir, "homes", id))).toContain("part-000.tar");
    await put(["house.spz", "home.json"]);
    expect((await call(mac, "POST", `work/${id}/stored`, { done: true })).json).toEqual({ usable: true, done: true });
    expect(readdirSync(join(dir, "homes", id)).sort()).toEqual(["home.json", "house.spz", "place.wmap", "solid.bin", "walk.bin"]);

    const seen = (await call(as(ana), "GET", `homes/${id}`)).json;
    expect(seen.home).toMatchObject({ status: "ready", usable: true, name: "Our house" });
    expect(await (await fetch(seen.files.find((f: Json) => f.name === "house.spz").url)).text()).toBe("home");
    expect((await call(mac, "POST", "work/next")).json.home).toBeNull();
  });

  it("keeps each person's homes from everyone else", async () => {
    const { json } = await call(as(ana), "POST", "homes", scan);
    const id = json.home.id;
    await send(json.uploads);
    for (const [method, path, body] of [["GET", `homes/${id}`], ["PATCH", `homes/${id}`, { name: "Mine now" }], ["DELETE", `homes/${id}`], ["POST", `homes/${id}/sent`, {}], ["POST", `homes/${id}/uploads`, {}], ["POST", `homes/${id}/retry`, {}]] as const)
      expect((await call(as(ben), method, path, body)).status, `${method} ${path}`).toBe(404);
    expect((await call(as(ben), "GET", "homes")).json.homes).toEqual([]);
    await call(as(ana), "POST", `homes/${id}/sent`);
    const bens = await connect(ben);
    expect((await call(bens, "POST", "work/next")).json.home).toBeNull();
    for (const [method, path, body] of [["PATCH", `work/${id}`, {}], ["POST", `work/${id}/files`, { files: [{ name: "home.json", bytes: 1 }] }], ["POST", `work/${id}/stored`, { done: true }], ["POST", `work/${id}/failed`, {}]] as const)
      expect((await call(bens, method, path, body)).status).toBe(404);
    // Ana has two Macs. One must not touch what the other is building.
    const [one, two] = [await connect(ana), await connect(ana)];
    expect((await call(one, "POST", "work/next")).json.home.id).toBe(id);
    expect((await call(two, "POST", "work/next")).json.home).toBeNull();
    expect((await call(two, "PATCH", `work/${id}`, {})).status).toBe(404);
    // A builder's key opens the builder's door only.
    expect((await call(one, "GET", "homes")).status).toBe(404);
    expect((await call(as(ana), "DELETE", `homes/${id}`)).status).toBe(200);
    expect(readdirSync(join(dir, "homes", id))).toEqual([]);
    expect((await call(as(ana), "GET", `homes/${id}`)).status).toBe(404);
  });

  it("connects a Mac only with a fresh code, once, and disconnects it for good", async () => {
    const m = (await call(null, "POST", "machines", { name: "Studio" })).json;
    expect(m.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect((await call(m.secret, "GET", "machine")).json.connected).toBe(false);
    expect((await call(m.secret, "POST", "work/next")).status).toBe(403);
    expect((await call(as(ana), "POST", "machines/approve", { code: "WRONG234" })).status).toBe(404);
    expect((await call(as(ana), "POST", "machines/approve", { code: `${m.code.slice(0, 4).toLowerCase()}-${m.code.slice(4)}` })).json.machine.name).toBe("Studio");
    expect((await call(as(ben), "POST", "machines/approve", { code: m.code })).status).toBe(404);
    const mine = (await call(as(ana), "GET", "machines")).json.machines.find((x: Json) => x.name === "Studio");
    await call(as(ben), "DELETE", `machines/${mine.id}`);
    expect((await call(m.secret, "GET", "machine")).json.connected).toBe(true);
    await call(as(ana), "DELETE", `machines/${mine.id}`);
    expect((await call(m.secret, "GET", "machine")).status).toBe(401);
    const late = (await call(null, "POST", "machines", {})).json;
    await db.sql("update machines set created_at = now() - interval '16 minutes' where code = $1", [late.code]);
    expect((await call(as(ana), "POST", "machines/approve", { code: late.code })).status).toBe(404);
  });

  it("refuses files it did not ask for", async () => {
    const bad = (files: unknown) => call(as(ana), "POST", "homes", { ...scan, files });
    for (const files of [undefined, [], [{ name: "../x", bytes: 1 }], [{ name: "part-000.tar", bytes: 5 }], [{ name: "scan.json", bytes: 0 }], [{ name: "scan.json", bytes: 1 }, { name: "scan.json", bytes: 1 }], [{ name: "scan.json", bytes: LIMITS.part + 1 }]])
      expect((await bad(files)).status).toBe(400);
    const { json } = await call(as(ana), "POST", "homes", scan);
    const part = json.uploads.find((u: Json) => u.name === "part-000.tar");
    expect((await fetch(part.url, { method: "PUT", body: "more than was promised" })).status).toBe(403);
    expect((await fetch(part.url)).status).toBe(403);
    expect((await fetch(part.url.replace("part-000", "part-001"), { method: "PUT", body: "12345" })).status).toBe(403);
  });

  it("stops before the free storage runs out", async () => {
    const cat = randomUUID();
    const big = { ...scan, files: [{ name: "scan.json", bytes: 100 }, ...Array.from({ length: 11 }, (_, i) => ({ name: `part-${String(i).padStart(3, "0")}.tar`, bytes: 1e8 }))] };
    expect((await call(as(cat), "POST", "homes", big)).status).toBe(200);
    expect((await call(as(cat), "POST", "homes", big)).status).toBe(200);
    expect((await call(as(cat), "POST", "homes", big)).json.error).toMatch(/account is full/);
    expect((await call(as(randomUUID()), "POST", "homes", big)).status).toBe(200);
    expect((await call(as(randomUUID()), "POST", "homes", big)).status).toBe(507);
    // Uploads that were given up on make room again.
    await db.sql("update homes set updated_at = now() - interval '3 days' where status = 'uploading'");
    expect((await call(as(cat), "POST", "homes", big)).status).toBe(200);
    expect((await call(as(cat), "GET", "homes")).json.homes).toHaveLength(1);
  });

  it("lets the website in and no other site", async () => {
    const ask = (origin: string) => handle(new Request("http://x/homes", { method: "OPTIONS", headers: { origin } }));
    expect((await ask("https://wander.veermshah.com")).headers.get("access-control-allow-origin")).toBe("https://wander.veermshah.com");
    expect((await ask("https://evil.example")).headers.get("access-control-allow-origin")).toBeNull();
  });
});
