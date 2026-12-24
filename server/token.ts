/** Checking that a sign-in token really came from our sign-in service and is still good. */
import { createPublicKey, verify, type JsonWebKey, type KeyObject } from "node:crypto";

type Keys = Map<string, KeyObject>;
const bytes = (s: string) => Buffer.from(s, "base64url");

export class Tokens {
  private keys: Keys | null = null;
  private fetchedAt = 0;

  constructor(
    private jwks: string,
    /** Both the issuer and the audience of every token. */
    private origin: string,
    private load: (url: string) => Promise<{ keys: (JsonWebKey & { kid?: string })[] }> = async (url) => (await fetch(url)).json(),
  ) {}

  private async key(kid: string, now: number): Promise<KeyObject | undefined> {
    const age = now - this.fetchedAt;
    // A new key gets looked up once a minute at most, so made-up key names cannot cause a flood.
    if (!this.keys || age > 3600_000 || (!this.keys.has(kid) && age > 60_000)) {
      const { keys } = await this.load(this.jwks);
      this.keys = new Map(keys.filter((k) => k.kty === "OKP" && k.crv === "Ed25519" && k.kid).map((k) => [k.kid!, createPublicKey({ key: k, format: "jwk" })]));
      this.fetchedAt = now;
    }
    return this.keys.get(kid);
  }

  /** The user's id, or null for anything that does not check out. */
  async user(token: string, now = Date.now()): Promise<string | null> {
    const parts = token.split(".");
    if (parts.length !== 3 || token.length > 4096) return null;
    try {
      const head = JSON.parse(bytes(parts[0]).toString());
      if (head.alg !== "EdDSA" || typeof head.kid !== "string") return null;
      const key = await this.key(head.kid, now);
      if (!key || !verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), key, bytes(parts[2]))) return null;
      const p = JSON.parse(bytes(parts[1]).toString());
      const aud = Array.isArray(p.aud) ? p.aud : [p.aud];
      if (p.iss !== this.origin || !aud.includes(this.origin) || typeof p.exp !== "number" || p.exp * 1000 <= now) return null;
      if (p.banned === true) return null;
      return typeof p.sub === "string" && /^[0-9a-f-]{36}$/.test(p.sub) ? p.sub : null;
    } catch {
      return null;
    }
  }
}
