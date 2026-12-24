/** Just enough of Postgres's protocol to run the real queries against a throwaway database on this computer. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Deps } from "../api";

const BIN = ["/opt/homebrew/opt/postgresql@18/bin", "/opt/homebrew/opt/postgresql@16/bin", "/usr/lib/postgresql/18/bin", "/usr/lib/postgresql/16/bin"].find((d) => existsSync(join(d, "initdb")));
export const havePostgres = !!BIN;

type Row = Record<string, unknown>;
const cstr = (s: string) => Buffer.from(s + "\0");
const i32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n);
  return b;
};
const i16 = (n: number) => i32(n).subarray(2);
const message = (type: string, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from(type), i32(body.length + 4), body]);
};
const value = (oid: number, s: string): unknown => (oid === 16 ? s === "t" : [21, 23, 700, 701].includes(oid) ? Number(s) : s);
const asText = (v: unknown): string | null => (v === null || v === undefined ? null : Array.isArray(v) ? `{${v.map((x) => JSON.stringify(String(x))).join(",")}}` : String(v));

export async function startPostgres(schema: string): Promise<{ sql: Deps["sql"]; stop: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), "wander-pg-"));
  const env = { ...process.env, LC_ALL: "C" };
  execFileSync(join(BIN!, "initdb"), ["-D", join(dir, "db"), "-U", "wander", "-A", "trust", "--no-sync"], { stdio: "ignore", env });
  execFileSync(join(BIN!, "pg_ctl"), ["-D", join(dir, "db"), "-w", "-l", join(dir, "log"), "-o", `-k ${dir} -c listen_addresses='' -c fsync=off`, "start"], { stdio: "ignore", env });
  const socket: Socket = connect(join(dir, ".s.PGSQL.5432"));
  let waiting: { done: (rows: Row[]) => void; fail: (e: Error) => void; rows: Row[]; columns: { name: string; oid: number }[]; error?: Error } | null = null;
  let buffer: Buffer = Buffer.alloc(0);
  let up: () => void = () => {};
  const isUp = new Promise<void>((r) => (up = r));
  socket.on("data", (d) => {
    buffer = Buffer.concat([buffer, d as Buffer]);
    while (buffer.length >= 5 && buffer.length >= 1 + buffer.readInt32BE(1)) {
      const type = String.fromCharCode(buffer[0]);
      const size = buffer.readInt32BE(1);
      const b = buffer.subarray(5, 1 + size);
      buffer = buffer.subarray(1 + size);
      if (type === "T" && waiting) {
        let at = 2;
        waiting.columns = Array.from({ length: b.readInt16BE(0) }, () => {
          const end = b.indexOf(0, at);
          const name = b.toString("utf8", at, end);
          const oid = b.readInt32BE(end + 7);
          at = end + 19;
          return { name, oid };
        });
      } else if (type === "D" && waiting) {
        let at = 2;
        const row: Row = {};
        for (const c of waiting.columns) {
          const n = b.readInt32BE(at);
          at += 4;
          row[c.name] = n < 0 ? null : value(c.oid, b.toString("utf8", at, at + n));
          at += Math.max(n, 0);
        }
        waiting.rows.push(row);
      } else if (type === "E") {
        const error = new Error(b.toString("utf8").split("\0").find((s) => s.startsWith("M"))?.slice(1) ?? "database error");
        if (waiting) waiting.error = error;
      } else if (type === "Z") {
        const w = waiting;
        waiting = null;
        if (!w) up();
        else if (w.error) w.fail(w.error);
        else w.done(w.rows);
      }
    }
  });
  const hello = Buffer.concat([i32(196608), cstr("user"), cstr("wander"), cstr("database"), cstr("postgres"), Buffer.from([0])]);
  socket.write(Buffer.concat([i32(hello.length + 4), hello]));
  await isUp;
  let last: Promise<unknown> = Promise.resolve();
  const sql: Deps["sql"] = (query, params = []) => {
    const run = () =>
      new Promise<Row[]>((done, fail) => {
        waiting = { done, fail, rows: [], columns: [] };
        const values = params.map(asText).flatMap((s) => (s === null ? [i32(-1)] : [i32(Buffer.byteLength(s)), Buffer.from(s)]));
        socket.write(Buffer.concat([message("P", cstr(""), cstr(query), i16(0)), message("B", cstr(""), cstr(""), i16(0), i16(params.length), ...values, i16(0)), message("D", Buffer.from("P"), cstr("")), message("E", cstr(""), i32(0)), message("S")]));
      });
    const next = last.then(run, run);
    last = next.catch(() => {});
    return next;
  };
  for (const s of readFileSync(schema, "utf8").replace(/--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean)) await sql(s);
  return {
    sql,
    stop() {
      socket.destroy();
      execFileSync(join(BIN!, "pg_ctl"), ["-D", join(dir, "db"), "-m", "immediate", "stop"], { stdio: "ignore", env });
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
