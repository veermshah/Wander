/** `npm run backend`: sign-in, database, file store and API on this computer. Nothing is kept when it stops. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { api } from "../api";
import { Tokens } from "../token";
import { startPostgres } from "./pg";
import { fakeAuth, fakeStore, listen } from "./services";

const dir = mkdtempSync(join(tmpdir(), "wander-files-"));
const [db, auth, files] = await Promise.all([startPostgres("server/schema.sql"), fakeAuth(4311), fakeStore(dir, 4312)]);
const handle = api({ sql: db.sql, tokens: new Tokens(`${auth.url}/.well-known/jwks.json`, auth.origin), store: files.store, http: fetch });
await listen(4313, async (q, s) => {
  const parts: Buffer[] = [];
  for await (const p of q) parts.push(p as Buffer);
  const r = await handle(new Request(`http://localhost:4313${q.url}`, { method: q.method, headers: q.headers as Record<string, string>, body: parts.length ? Buffer.concat(parts) : undefined }));
  s.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
});
console.log("sign-in 4311, files 4312, API 4313");
const stop = () => {
  db.stop();
  rmSync(dir, { recursive: true, force: true });
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
