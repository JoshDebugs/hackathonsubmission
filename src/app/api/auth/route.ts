import { NextResponse } from "next/server";
import { getProfile, login, logout } from "@/lib/bank";
import { clearContext } from "@/lib/assistant";
import { COOKIE, currentSession, unauthorized } from "@/lib/http";

export async function GET() {
  const s = await currentSession();
  if (!s) return unauthorized();
  return NextResponse.json({ profile: getProfile(s) });
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const r = login(String(body.customerId ?? ""), String(body.pin ?? ""));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 401 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, r.token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 30 });
  return res;
}

export async function DELETE() {
  const s = await currentSession();
  if (s) { clearContext(s.token); logout(s.token); }
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE);
  return res;
}
