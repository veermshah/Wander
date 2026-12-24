/** Short-lived links to private files (AWS Signature Version 4, which Neon's storage speaks). */
import { createHash, createHmac } from "node:crypto";

export type Store = { endpoint: string; region: string; id: string; secret: string; bucket: string };

const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const mac = (key: Buffer | string, s: string) => createHmac("sha256", key).update(s).digest();
const safe = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

export function link(store: Store, method: "GET" | "PUT" | "HEAD" | "DELETE", key: string, seconds: number, now = new Date(), headers: Record<string, string> = {}): string {
  const base = new URL(store.endpoint);
  const path = [base.pathname.replace(/\/$/, ""), safe(store.bucket), ...key.split("/").map(safe)].join("/");
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const scope = `${stamp.slice(0, 8)}/${store.region}/s3/aws4_request`;
  const signed: Record<string, string> = { host: base.host, ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])) };
  const names = Object.keys(signed).sort();
  const query = Object.entries({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${store.id}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(seconds),
    "X-Amz-SignedHeaders": names.join(";"),
  })
    .map(([k, v]) => `${safe(k)}=${safe(v)}`)
    .sort()
    .join("&");
  const request = [method, path, query, ...names.map((n) => `${n}:${signed[n]}`), "", names.join(";"), "UNSIGNED-PAYLOAD"].join("\n");
  const key4 = [stamp.slice(0, 8), store.region, "s3", "aws4_request"].reduce<Buffer | string>((k, s) => mac(k, s), `AWS4${store.secret}`);
  const signature = mac(key4, ["AWS4-HMAC-SHA256", stamp, scope, hex(request)].join("\n")).toString("hex");
  return `${base.origin}${path}?${query}&X-Amz-Signature=${signature}`;
}
