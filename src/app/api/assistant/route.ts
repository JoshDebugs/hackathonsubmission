import { NextResponse } from "next/server";
import { handle } from "@/lib/assistant";
import { currentSession, unauthorized } from "@/lib/http";

export async function POST(req: Request) {
  const s = await currentSession();
  if (!s) return unauthorized();
  const body = await req.json().catch(() => ({}));
  const t0 = Date.now();
  const reply = await handle(s, {
    text: typeof body.text === "string" ? body.text : undefined,
    action: body.action === "confirm" || body.action === "cancel" ? body.action : undefined,
    pendingId: typeof body.pendingId === "string" ? body.pendingId : undefined,
    source: body.source === "voice" ? "voice" : body.action ? "button" : "text",
  });
  return NextResponse.json({ ...reply, latencyMs: Date.now() - t0 });
}
