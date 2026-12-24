/**
 * The only thing that can reach people's homes. Runs as a Neon Function next to the
 * database and the private file store, and answers three kinds of caller:
 *
 *   the website and the iPhone app   with the signed-in person's 15 minute token
 *   the builder on someone's Mac     with a key it was given when they connected it
 *   anyone                           only to ask for a new builder key, useless until approved
 *
 * Every query names the owner, so asking for someone else's home looks the same as
 * asking for one that does not exist.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { link, type Store } from "./files";
import { Tokens } from "./token";

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Deps = {
  sql: (query: string, params?: unknown[]) => Promise<Row[]>;
  tokens: { user(token: string): Promise<string | null> };
  store: Store;
  /** Talks to the file store. */
  http: typeof fetch;
};

const GB = 1e9;
export const LIMITS = { home: 1.2 * GB, person: 2.5 * GB, everyone: 4.4 * GB, homes: 12, part: 100e6, parts: 60 };
const ORIGINS = ["https://wander.veermshah.com", "http://localhost:4310"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** What a builder may hand back. */
const RESULTS = new Set(["home.json", "walk.bin", "solid.bin", "place.wmap", "house.spz"]);

class No extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const text = (v: unknown, most: number, fallback = "") => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, most) : "") || fallback;
const bell = (owner: string) => `bell/${owner}`;
const key = (home: string, name: string) => `homes/${home}/${name}`;

export function api(d: Deps) {
  const home = async (id: string, owner: string) => {
    const [h] = UUID.test(id) ? await d.sql("select * from homes where id = $1 and owner = $2", [id, owner]) : [];
    if (!h) throw new No(404, "There is no such home.");
    return h;
  };
  const show = (h: Row) => ({ id: h.id, name: h.name, status: h.status, usable: h.usable, progress: h.progress, note: h.note, frames: h.frames, createdAt: h.created_at, updatedAt: h.updated_at });
  const ring = (owner: string) => d.http(link(d.store, "PUT", bell(owner), 60), { method: "PUT", body: String(Date.now()) });
  const remove = async (keys: string[]) => {
    for (let i = 0; i < keys.length; i += 10) await Promise.all(keys.slice(i, i + 10).map((k) => d.http(link(d.store, "DELETE", k, 60), { method: "DELETE" })));
  };
  /** The size a file really arrived with, or null. */
  const arrived = async (k: string) => {
    const r = await d.http(link(d.store, "HEAD", k, 60), { method: "HEAD" });
    return r.ok ? Number(r.headers.get("content-length")) : null;
  };
  const listed = (v: unknown, ok: (name: string) => boolean, most: number) => {
    if (!Array.isArray(v) || !v.length || v.length > most) throw new No(400, "That list of files is not right.");
    const files = v.map((f) => ({ name: String(f?.name), bytes: Number(f?.bytes) }));
    if (new Set(files.map((f) => f.name)).size !== files.length || !files.every((f) => ok(f.name) && Number.isSafeInteger(f.bytes) && f.bytes > 0)) throw new No(400, "That list of files is not right.");
    return files;
  };
  const put = (id: string, f: { name: string; bytes: number }) => ({ name: f.name, url: link(d.store, "PUT", key(id, f.name), 6 * 3600, new Date(), { "content-length": String(f.bytes) }) });

  /** What someone signed in can do. */
  async function person(owner: string, method: string, path: string[], body: Row): Promise<unknown> {
    const at = `${method} ${path.map((p, i) => (i % 2 ? "_" : p)).join("/")}`;
    if (at === "GET homes") {
      const rows = await d.sql("select * from homes where owner = $1 order by created_at desc", [owner]);
      return { homes: rows.map(show) };
    }
    if (at === "POST homes") {
      const files = listed(body.files, (n) => n === "scan.json" || /^part-\d{3}\.tar$/.test(n), LIMITS.parts);
      if (!files.some((f) => f.name === "scan.json") || files.some((f) => f.bytes > LIMITS.part)) throw new No(400, "That scan is not complete.");
      const size = files.reduce((n, f) => n + f.bytes, 0);
      if (size > LIMITS.home) throw new No(413, "This scan is too large to send. Scan the home in two parts.");
      // Uploads nobody finished should not hold on to space.
      const old = await d.sql("with gone as (delete from homes where status = 'uploading' and updated_at < now() - interval '2 days' returning id) select home, name from files where home in (select id from gone)");
      await remove(old.map((f) => key(f.home, f.name)));
      const [used] = await d.sql(
        "select count(distinct h.id) filter (where h.owner = $1)::int as homes, coalesce(sum(f.bytes) filter (where h.owner = $1), 0)::float8 as mine, coalesce(sum(f.bytes), 0)::float8 as everyone from homes h left join files f on f.home = h.id",
        [owner],
      );
      if (used.homes >= LIMITS.homes || used.mine + size > LIMITS.person) throw new No(413, "Your account is full. Delete a home you no longer need, then send this one again.");
      if (used.everyone + size > LIMITS.everyone) throw new No(507, "Wander has run out of room for new scans. Your scan is still on your phone.");
      const [h] = await d.sql(
        "with h as (insert into homes (owner, name, device, frames) values ($1, $2, $3, $4) returning *), f as (insert into files (home, name, kind, bytes) select h.id, x.name, 'scan', x.bytes from h, jsonb_to_recordset($5::jsonb) as x(name text, bytes bigint)) select * from h",
        [owner, text(body.name, 80, "Home"), text(body.device, 60), Math.max(0, Math.min(100000, Math.trunc(Number(body.frames)) || 0)), JSON.stringify(files)],
      );
      return { home: show(h), uploads: files.map((f) => put(h.id, f)) };
    }
    if (at === "GET homes/_") {
      const h = await home(path[1], owner);
      const files = await d.sql("select name, bytes::float8 as bytes from files where home = $1 and kind = 'home' and stored", [h.id]);
      return { home: show(h), files: files.map((f) => ({ name: f.name, bytes: f.bytes, url: link(d.store, "GET", key(h.id, f.name), 900) })) };
    }
    if (at === "PATCH homes/_") {
      const h = await home(path[1], owner);
      const [n] = await d.sql("update homes set name = $2, updated_at = now() where id = $1 returning *", [h.id, text(body.name, 80, h.name)]);
      return { home: show(n) };
    }
    if (at === "DELETE homes/_") {
      const h = await home(path[1], owner);
      const files = await d.sql("with gone as (delete from homes where id = $1) select name from files where home = $1", [h.id]);
      await remove(files.map((f) => key(h.id, f.name)));
      return {};
    }
    if (at === "POST homes/_/uploads") {
      const h = await home(path[1], owner);
      if (h.status !== "uploading") return { uploads: [] };
      const files = await d.sql("select name, bytes::float8 as bytes from files where home = $1 and kind = 'scan'", [h.id]);
      const sizes = await Promise.all(files.map((f) => arrived(key(h.id, f.name))));
      return { uploads: files.filter((f, i) => sizes[i] !== f.bytes).map((f) => put(h.id, f as { name: string; bytes: number })) };
    }
    if (at === "POST homes/_/sent") {
      const h = await home(path[1], owner);
      if (h.status !== "uploading") return { home: show(h) };
      const files = await d.sql("select name, bytes::float8 as bytes from files where home = $1 and kind = 'scan'", [h.id]);
      const sizes = await Promise.all(files.map((f) => arrived(key(h.id, f.name))));
      const missing = files.filter((f, i) => sizes[i] !== f.bytes).map((f) => f.name);
      if (missing.length) throw new No(409, `${missing.length} of ${files.length} pieces have not arrived yet.`);
      await d.sql("update files set stored = true where home = $1 and kind = 'scan'", [h.id]);
      const [n] = await d.sql("update homes set status = 'waiting', updated_at = now() where id = $1 returning *", [h.id]);
      await ring(owner);
      return { home: show(n) };
    }
    if (at === "POST homes/_/retry") {
      const h = await home(path[1], owner);
      const [n] = await d.sql("update homes set status = 'waiting', progress = 0, note = '', updated_at = now() where id = $1 and status = 'failed' and exists (select 1 from files where home = $1 and kind = 'scan' and stored) returning *", [h.id]);
      if (!n) throw new No(409, "This home cannot be built again. Scan it once more.");
      await ring(owner);
      return { home: show(n) };
    }
    if (at === "GET machines") {
      const rows = await d.sql("select id, name, approved_at, seen_at from machines where owner = $1 order by approved_at", [owner]);
      return { machines: rows.map((m) => ({ id: m.id, name: m.name, connectedAt: m.approved_at, seenAt: m.seen_at })) };
    }
    if (at === "POST machines/_" && path[1] === "approve") {
      const code = text(body.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, "");
      const [m] = await d.sql("update machines set owner = $1, approved_at = now(), code = null where code = $2 and owner is null and created_at > now() - interval '15 minutes' returning id, name", [owner, code]);
      if (!m) throw new No(404, "That code is not right, or it has run out. Start again on your Mac to get a new one.");
      return { machine: { id: m.id, name: m.name } };
    }
    if (at === "DELETE machines/_") {
      if (UUID.test(path[1])) await d.sql("delete from machines where id = $1 and owner = $2", [path[1], owner]);
      return {};
    }
    throw new No(404, "There is nothing here.");
  }

  /** What a connected Mac can do: build its owner's homes, and nothing else. */
  async function machine(m: Row, method: string, path: string[], body: Row): Promise<unknown> {
    const at = `${method} ${path.map((p, i) => (i % 2 && p !== "next" ? "_" : p)).join("/")}`;
    if (at === "GET machine") return { connected: !!m.owner, name: m.name };
    if (!m.owner) throw new No(403, "This Mac has not been connected yet.");
    if (at === "POST work/next") {
      // Picks up where it left off if it was switched off halfway.
      const [h] = await d.sql(
        "update homes set status = 'building', builder = $2, progress = 0, note = '', updated_at = now() where id = (select id from homes where owner = $1 and (status = 'waiting' or (status = 'building' and (builder = $2 or updated_at < now() - interval '2 hours'))) order by created_at limit 1 for update skip locked) returning *",
        [m.owner, m.id],
      );
      const files = h ? await d.sql("select name, bytes::float8 as bytes from files where home = $1 and kind = 'scan' and stored order by name", [h.id]) : [];
      return {
        home: h ? { id: h.id, name: h.name, files: files.map((f) => ({ name: f.name, bytes: f.bytes, url: link(d.store, "GET", key(h.id, f.name), 6 * 3600) })) } : null,
        bell: link(d.store, "GET", bell(m.owner), 24 * 3600),
      };
    }
    const [h] = UUID.test(path[1] ?? "") ? await d.sql("select * from homes where id = $1 and owner = $2 and builder = $3 and status = 'building'", [path[1], m.owner, m.id]) : [];
    if (!h) throw new No(404, "That home is no longer being built.");
    if (at === "PATCH work/_") {
      await d.sql("update homes set progress = $2, note = $3, updated_at = now() where id = $1", [h.id, Math.max(0, Math.min(1, Number(body.progress) || 0)), text(body.note, 120)]);
      return {};
    }
    if (at === "POST work/_/files") {
      const files = listed(body.files, (n) => RESULTS.has(n), RESULTS.size);
      if (files.some((f) => f.bytes > 400e6)) throw new No(413, "That file is too large.");
      await d.sql("insert into files (home, name, kind, bytes) select $1, x.name, 'home', x.bytes from jsonb_to_recordset($2::jsonb) as x(name text, bytes bigint) on conflict (home, name) do update set bytes = excluded.bytes, stored = false", [h.id, JSON.stringify(files)]);
      return { uploads: files.map((f) => put(h.id, f)) };
    }
    if (at === "POST work/_/stored") {
      const files = await d.sql("select name, bytes::float8 as bytes from files where home = $1 and kind = 'home'", [h.id]);
      const sizes = await Promise.all(files.map((f) => arrived(key(h.id, f.name))));
      const here = files.filter((f, i) => sizes[i] === f.bytes).map((f) => f.name);
      await d.sql("update files set stored = name = any($2::text[]) where home = $1 and kind = 'home'", [h.id, here]);
      const can = ["home.json", "walk.bin", "solid.bin"].every((n) => here.includes(n));
      const done = can && here.includes("house.spz") && body.done === true;
      await d.sql("update homes set usable = $2, status = case when $3 then 'ready' else status end, progress = case when $3 then 1 else progress end, note = case when $3 then '' else note end, name = name, updated_at = now() where id = $1", [h.id, can, done]);
      if (body.done === true && !done) throw new No(409, "Some of the finished home has not arrived.");
      if (done) {
        // The pictures have done their job. They were of the inside of someone's home, so they go.
        const scan = await d.sql("delete from files where home = $1 and kind = 'scan' returning name", [h.id]);
        await remove(scan.map((f) => key(h.id, f.name)));
      }
      return { usable: can, done };
    }
    if (at === "POST work/_/failed") {
      await d.sql("update homes set status = 'failed', note = $2, updated_at = now() where id = $1", [h.id, text(body.note, 200, "Something went wrong while building this home.")]);
      return {};
    }
    throw new No(404, "There is nothing here.");
  }

  /** A Mac asking to be connected gets a key straight away, but the key opens nothing until someone signed in types the code. */
  async function introduce(body: Row): Promise<unknown> {
    const [n] = await d.sql("with old as (delete from machines where owner is null and created_at < now() - interval '1 hour') select count(*)::int as waiting from machines where owner is null and created_at > now() - interval '15 minutes'");
    if (n.waiting > 100) throw new No(429, "Too many Macs are asking to connect. Try again in a few minutes.");
    const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const code = Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join("");
    const secret = `wm_${randomBytes(32).toString("base64url")}`;
    await d.sql("insert into machines (code, secret, name) values ($1, decode($2, 'hex'), $3)", [code, digest(secret), text(body.name, 60, "A Mac")]);
    return { code, secret };
  }

  return async function handle(request: Request): Promise<Response> {
    const origin = request.headers.get("origin");
    const headers: Record<string, string> = { "cache-control": "no-store", vary: "origin", "x-content-type-options": "nosniff" };
    if (origin && ORIGINS.includes(origin)) Object.assign(headers, { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST, PATCH, DELETE", "access-control-max-age": "7200", "cross-origin-resource-policy": "cross-origin" });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      const path = new URL(request.url).pathname.split("/").filter(Boolean);
      let body: Row = {};
      if (["POST", "PATCH"].includes(request.method)) {
        const raw = await request.text();
        if (raw.length > 50_000) throw new No(413, "That is too much at once.");
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          throw new No(400, "That request makes no sense.");
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new No(400, "That request makes no sense.");
      }
      const token = /^Bearer ([\w.-]+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
      let out: unknown;
      if (!token && request.method === "POST" && path.join("/") === "machines") out = await introduce(body);
      else if (token.startsWith("wm_")) {
        const [m] = await d.sql("update machines set seen_at = now() where secret = decode($1, 'hex') returning *", [digest(token)]);
        if (!m) throw new No(401, "This Mac is no longer connected.");
        out = await machine(m, request.method, path, body);
      } else {
        const owner = token && (await d.tokens.user(token));
        if (!owner) throw new No(401, "Sign in first.");
        out = await person(owner, request.method, path, body);
      }
      return Response.json(out, { headers });
    } catch (e) {
      if (e instanceof No) return Response.json({ error: e.message }, { status: e.status, headers });
      console.error(e instanceof Error ? e.message : "failed");
      return Response.json({ error: "Something went wrong. Try again in a moment." }, { status: 500, headers });
    }
  };
}

/** Neon answers SQL over HTTPS, one request per statement. */
export function sqlOver(url: string, http: typeof fetch = fetch): Deps["sql"] {
  const endpoint = `https://${new URL(url).hostname.replace(/^[^.]+\./, "api.")}/sql`;
  return async (query, params = []) => {
    const r = await http(endpoint, { method: "POST", headers: { "Neon-Connection-String": url }, body: JSON.stringify({ query, params }) });
    const out = (await r.json()) as { rows?: Row[]; message?: string };
    if (!r.ok || !out.rows) throw new Error(`database: ${out.message ?? r.status}`);
    return out.rows;
  };
}

let ready: ((r: Request) => Promise<Response>) | null = null;
const handler = {
  fetch(request: Request) {
    const e = process.env as Record<string, string>;
    ready ??= api({
      sql: sqlOver(e.DATABASE_URL),
      tokens: new Tokens(e.NEON_AUTH_JWKS_URL, new URL(e.NEON_AUTH_BASE_URL).origin),
      store: { endpoint: e.AWS_ENDPOINT_URL_S3, region: e.AWS_REGION, id: e.AWS_ACCESS_KEY_ID, secret: e.AWS_SECRET_ACCESS_KEY, bucket: "scans" },
      http: fetch,
    });
    return ready(request);
  },
};
export default handler;
