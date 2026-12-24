/**
 * Signing in, for the website and the iPhone app alike. The sign-in service lives at another
 * address, so these few steps pass through here: that keeps its session in a cookie that
 * belongs to this site alone and that no script can read.
 */
const SERVICE = process.env.WANDER_AUTH_URL ?? "https://ep-purple-forest-bmx6j7tl.neonauth.c-18.us-east-1.aws.neon.tech/neondb/auth";
const SITE = "https://wander.veermshah.com";
const THEIRS = "__Secure-neon-auth.session_token";
const WEEK = 60 * 60 * 24 * 7;

type Answer = { status: number; body: Record<string, unknown>; cookie?: string | null };

const say = (status: number, error: string): Answer => ({ status, body: { error } });
const WORDS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don’t match an account.",
  USER_ALREADY_EXISTS: "There is already an account with that email. Sign in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "There is already an account with that email. Sign in instead.",
  PASSWORD_TOO_SHORT: "Use at least 8 characters for the password.",
  PASSWORD_TOO_LONG: "That password is too long.",
  INVALID_EMAIL: "That doesn’t look like an email address.",
  INVALID_TOKEN: "That link has been used or is too old. Ask for a new one.",
};

async function ask(path: string, session: string | null, body?: object): Promise<Response> {
  return fetch(`${SERVICE}/${path}`, {
    method: body ? "POST" : "GET",
    headers: { origin: SITE, ...(body && { "content-type": "application/json" }), ...(session && { cookie: `${THEIRS}=${encodeURIComponent(session)}` }) },
    body: body && JSON.stringify(body),
    cache: "no-store",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  });
}

const text = (v: unknown, most: number) => (typeof v === "string" ? v.slice(0, most) : "");
/** The session out of the service's own cookie. */
const given = (r: Response) => {
  for (const c of r.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const at = pair.indexOf("=");
    if (pair.slice(0, at).trim() === THEIRS && pair.length > at + 1) return pair.slice(at + 1).trim();
  }
  return null;
};
async function wrong(r: Response): Promise<Answer> {
  const { code } = (await r.json().catch(() => ({}))) as { code?: string };
  if (r.status === 429) return say(429, "Too many tries. Wait a minute, then try again.");
  if (code && WORDS[code]) return say(r.status, WORDS[code]);
  return say(r.status >= 500 ? 502 : r.status, "That didn’t work. Check what you typed and try again.");
}

export async function account(action: string, session: string | null, body: Record<string, unknown>): Promise<Answer> {
  const email = text(body.email, 254).trim().toLowerCase();
  const password = text(body.password, 200);
  switch (action) {
    case "sign-in":
    case "sign-up": {
      if (!email.includes("@")) return say(400, WORDS.INVALID_EMAIL);
      if (action === "sign-up" && password.length < 8) return say(400, WORDS.PASSWORD_TOO_SHORT);
      const r = await ask(`${action}/email`, null, { email, password, ...(action === "sign-up" && { name: text(body.name, 80).trim() || email.split("@")[0] }) });
      const cookie = r.ok && given(r);
      return cookie ? { status: 200, body: {}, cookie } : wrong(r);
    }
    case "sign-out":
      if (session) await ask("sign-out", session, {}).catch(() => null);
      return { status: 200, body: {}, cookie: null };
    case "forgot": {
      if (!email.includes("@")) return say(400, WORDS.INVALID_EMAIL);
      const r = await ask("request-password-reset", null, { email, redirectTo: `${SITE}/app/account` });
      // The same answer whether or not there is such an account.
      return r.status === 429 || r.status >= 500 ? wrong(r) : { status: 200, body: {} };
    }
    case "reset": {
      if (password.length < 8) return say(400, WORDS.PASSWORD_TOO_SHORT);
      const r = await ask("reset-password", null, { token: text(body.token, 500), newPassword: password });
      return r.ok ? { status: 200, body: {} } : wrong(r);
    }
    default:
      return say(404, "There is nothing here.");
  }
}

/** Who is signed in, with a pass for the homes service that lasts a few minutes. */
export async function whoami(session: string | null): Promise<Answer> {
  if (!session) return { status: 200, body: { user: null } };
  const r = await ask("get-session", session);
  if (!r.ok) return r.status >= 500 || r.status === 429 ? say(502, "Wander can’t check your account right now.") : { status: 200, body: { user: null } };
  const it = (await r.json()) as { user?: { email: string; name: string } } | null;
  const token = r.headers.get("set-auth-jwt");
  if (!it?.user || !token) return { status: 200, body: { user: null }, cookie: null };
  return { status: 200, body: { user: { email: it.user.email, name: it.user.name }, token }, cookie: given(r) ?? undefined };
}

export const COOKIE = process.env.NODE_ENV === "production" ? "__Host-wander" : "wander";
export function answer(a: Answer): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  const locks = `Path=/; HttpOnly; SameSite=Lax${COOKIE.startsWith("__Host-") ? "; Secure" : ""}`;
  if (a.cookie) headers.append("set-cookie", `${COOKIE}=${a.cookie}; Max-Age=${WEEK}; ${locks}`);
  else if (a.cookie === null) headers.append("set-cookie", `${COOKIE}=; Max-Age=0; ${locks}`);
  return Response.json(a.body, { status: a.status, headers });
}
