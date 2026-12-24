import type { NextRequest } from "next/server";
import { account, answer, COOKIE, whoami } from "@/server/auth";

const away = () => answer({ status: 502, body: { error: "Wander can’t reach the sign-in service. Try again in a moment." } });

export async function GET(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  if ((await params).action !== "session") return answer({ status: 404, body: { error: "There is nothing here." } });
  return whoami(request.cookies.get(COOKIE)?.value ?? null).then(answer, away);
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ action: string }> }) {
  // Forms on other sites cannot send this kind of request without asking first, and they are not allowed to.
  const origin = request.headers.get("origin");
  if ((origin && new URL(origin).host !== request.headers.get("host")) || !request.headers.get("content-type")?.startsWith("application/json")) return answer({ status: 403, body: { error: "That request came from somewhere else." } });
  const raw = await request.text();
  let body: Record<string, unknown> = {};
  try {
    body = raw.length < 4000 ? ((JSON.parse(raw || "{}") as Record<string, unknown>) ?? {}) : {};
  } catch {
    return answer({ status: 400, body: { error: "That request makes no sense." } });
  }
  return account((await params).action, request.cookies.get(COOKIE)?.value ?? null, body).then(answer, away);
}
