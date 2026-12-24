/** Stand-ins for the sign-in service and the file store, so everything can be tried on one computer. */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, scryptSync, sign } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { link, type Store } from "../files";

const read = async (r: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const p of r) parts.push(p as Buffer);
  return Buffer.concat(parts);
};
export const listen = (port: number, answer: (q: IncomingMessage, s: ServerResponse) => Promise<unknown>) =>
  new Promise<{ url: string; stop: () => void }>((done) => {
    const server = createServer((q, s) => void answer(q, s).catch(() => (s.headersSent ? s.destroy() : s.writeHead(500).end())));
    server.listen(port, () => done({ url: `http://localhost:${(server.address() as { port: number }).port}`, stop: () => (server.closeAllConnections(), server.close()) }));
  });

/** Behaves like an S3 store: a link works only for the method, file, time and size it was signed for. */
export async function fakeStore(dir: string, port = 0): Promise<{ store: Store; stop: () => void }> {
  const store: Store = { endpoint: "", region: "local", id: "local", secret: randomBytes(16).toString("hex"), bucket: "scans" };
  const it = await listen(port, async (q, s) => {
    const url = new URL(q.url!, store.endpoint);
    const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, PUT, HEAD, DELETE", "access-control-allow-headers": "*" };
    if (q.method === "OPTIONS") return s.writeHead(204, cors).end();
    const p = url.searchParams;
    const date = p.get("X-Amz-Date") ?? "";
    const at = new Date(date.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, "$1-$2-$3T$4:$5:$6Z"));
    const key = decodeURIComponent(url.pathname).replace(/^\/scans\//, "");
    const signed = (p.get("X-Amz-SignedHeaders") ?? "").split(";").filter((h) => h && h !== "host");
    const seconds = Number(p.get("X-Amz-Expires"));
    const want = Number.isNaN(+at) ? "" : link(store, q.method as "GET", key, seconds, at, Object.fromEntries(signed.map((h) => [h, String(q.headers[h] ?? "")])));
    if (want !== url.href || Date.now() > +at + seconds * 1000 || key.includes("..")) return s.writeHead(403, cors).end();
    const file = join(dir, key);
    if (q.method === "PUT") {
      mkdirSync(dirname(file), { recursive: true });
      const part = `${file}.${randomUUID()}`;
      await pipeline(q, createWriteStream(part));
      renameSync(part, file);
      return s.writeHead(200, cors).end();
    }
    if (q.method === "DELETE") {
      rmSync(file, { force: true });
      return s.writeHead(204, cors).end();
    }
    if (!existsSync(file)) return s.writeHead(404, cors).end();
    const { size, mtimeMs } = statSync(file);
    s.writeHead(200, { ...cors, "content-length": size, etag: `"${createHash("sha256").update(`${mtimeMs}`).digest("hex").slice(0, 16)}"` });
    if (q.method === "HEAD") return s.end();
    return pipeline(createReadStream(file), s);
  });
  store.endpoint = it.url;
  return { store, stop: it.stop };
}

/** The handful of Better Auth endpoints that Wander uses. */
export async function fakeAuth(port = 0): Promise<{ url: string; origin: string; token: (user: string, change?: object) => string; stop: () => void }> {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const kid = randomUUID();
  const users = new Map<string, { id: string; name: string; salt: string; hash: string }>();
  const sessions = new Map<string, string>();
  const resets = new Map<string, string>();
  let origin = "";
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const token = (user: string, change: object = {}) => {
    const text = `${b64({ alg: "EdDSA", kid })}.${b64({ sub: user, iss: origin, aud: origin, exp: Math.floor(Date.now() / 1000) + 900, ...change })}`;
    return `${text}.${sign(null, Buffer.from(text), privateKey).toString("base64url")}`;
  };
  const hash = (password: string, salt: string) => scryptSync(password, salt, 32).toString("hex");
  const it = await listen(port, async (q, s) => {
    const path = new URL(q.url!, "http://x").pathname.replace(/^\/auth/, "");
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => s.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
    if (path === "/.well-known/jwks.json") return send(200, { keys: [{ ...publicKey.export({ format: "jwk" }), kid, alg: "EdDSA" }] });
    if (!q.headers.origin) return send(403, { code: "MISSING_ORIGIN" });
    const cookie = /session_token=([\w-]+)/.exec(q.headers.cookie ?? "")?.[1] ?? "";
    const start = (email: string) => {
      const id = randomBytes(24).toString("base64url");
      sessions.set(id, email);
      const u = users.get(email)!;
      send(200, { user: { id: u.id, name: u.name, email } }, { "set-cookie": `__Secure-neon-auth.session_token=${id}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=604800` });
    };
    if (q.method === "POST") {
      const body = JSON.parse((await read(q)).toString() || "{}");
      const email = String(body.email ?? "").toLowerCase();
      if (path === "/sign-up/email") {
        if (users.has(email)) return send(422, { code: "USER_ALREADY_EXISTS", message: "User already exists" });
        if (String(body.password).length < 8) return send(400, { code: "PASSWORD_TOO_SHORT", message: "Password too short" });
        const salt = randomBytes(8).toString("hex");
        users.set(email, { id: randomUUID(), name: body.name, salt, hash: hash(body.password, salt) });
        return start(email);
      }
      if (path === "/sign-in/email") {
        const u = users.get(email);
        if (!u || u.hash !== hash(String(body.password), u.salt)) return send(401, { code: "INVALID_EMAIL_OR_PASSWORD", message: "Invalid email or password" });
        return start(email);
      }
      if (path === "/request-password-reset") {
        if (users.has(email)) {
          const id = randomBytes(12).toString("base64url");
          resets.set(id, email);
          console.log(`password link for ${email}: ${body.redirectTo}?token=${id}`);
        }
        return send(200, { status: true });
      }
      if (path === "/reset-password") {
        const u = users.get(resets.get(body.token) ?? "");
        if (!u || !resets.delete(body.token)) return send(400, { code: "INVALID_TOKEN", message: "Invalid token" });
        u.hash = hash(String(body.newPassword), u.salt);
        return send(200, { status: true });
      }
      if (path === "/sign-out") {
        sessions.delete(cookie);
        return send(200, { success: true }, { "set-cookie": "__Secure-neon-auth.session_token=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0" });
      }
    }
    const email = sessions.get(cookie);
    const u = email && users.get(email);
    if (path === "/get-session") return u ? send(200, { session: {}, user: { id: u.id, name: u.name, email } }, { "set-auth-jwt": token(u.id) }) : send(200, null);
    if (path === "/token") return u ? send(200, { token: token(u.id) }) : send(401, {});
    return send(404, {});
  });
  origin = it.url;
  return { url: `${it.url}/auth`, origin, token, stop: it.stop };
}
