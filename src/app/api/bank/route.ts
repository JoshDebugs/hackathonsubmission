import { NextResponse } from "next/server";
import * as bank from "@/lib/bank";
import { AI_MODE, LLM_PROVIDER, activeModel, checkGemini, llmEnabled, llmStatus } from "@/lib/llm";
import { clearContext } from "@/lib/assistant";
import { currentSession, unauthorized } from "@/lib/http";
import { Category, addMonths, daysInMonth, parseISO, todayISO, ymd } from "@/lib/shared";

export async function GET(req: Request) {
  const s = await currentSession();
  if (!s) return unauthorized();
  const q = new URL(req.url).searchParams;
  const op = q.get("op") ?? "overview";
  try {
    if (op === "overview") {
      const t = parseISO(todayISO());
      const p = addMonths(t.y, t.m, -1);
      const thisM = bank.analyse_expenses(s, { start: ymd(t.y, t.m, 1), end: todayISO(), prevStart: ymd(p.y, p.m, 1), prevEnd: ymd(p.y, p.m, daysInMonth(p.y, p.m)) });
      return NextResponse.json({
        profile: bank.getProfile(s),
        balance: bank.get_balance(s),
        recent: bank.get_transactions(s, { limit: 6 }).items,
        spending: { total: thisM.total, byCategory: thisM.byCategory, previousTotal: thisM.previous?.total ?? 0 },
        cards: bank.list_cards(s),
        beneficiaries: bank.list_beneficiaries(s).map(({ aliases: _a, ...b }) => b),
        tickets: bank.list_tickets(s),
        ai: { llm: llmEnabled(), model: activeModel(), status: llmStatus(), provider: LLM_PROVIDER, mode: AI_MODE },
      });
    }
    if (op === "transactions") {
      const num = (k: string) => (q.get(k) ? Number(q.get(k)) : undefined);
      return NextResponse.json(bank.get_transactions(s, {
        start: q.get("start") || undefined, end: q.get("end") || undefined,
        category: (q.get("category") as Category) || undefined,
        minAmount: num("min"), maxAmount: num("max"),
        type: (q.get("type") as "debit" | "credit") || undefined, limit: num("limit"),
      }));
    }
    if (op === "aicheck") return NextResponse.json(await checkGemini());
    if (op === "statements") return NextResponse.json({ months: bank.list_statements(s) });
    if (op === "statement") return NextResponse.json(bank.get_statement(s, Number(q.get("month")), Number(q.get("year"))));
    return NextResponse.json({ error: "Unknown op" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}

export async function POST(req: Request) {
  const s = await currentSession();
  if (!s) return unauthorized();
  const body = await req.json().catch(() => ({}));
  try {
    if (body.op === "card") {
      // Manual (non-voice) path. The UI shows its own confirmation dialog before calling this.
      if (body.confirmed !== true) return NextResponse.json({ error: "Confirmation required" }, { status: 400 });
      const r = body.action === "unblock" ? bank.unblock_card(s, String(body.cardId)) : bank.execute_block_card(s, String(body.cardId)).card;
      return NextResponse.json({ card: r });
    }
    if (body.op === "reset") {
      bank.resetDemo();
      clearContext(s.token);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unknown op" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
