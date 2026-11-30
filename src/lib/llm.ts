// Gemini-powered intent & entity extraction using structured function calling (mode ANY).
// Gemini only ROUTES the request into one predefined banking function with typed arguments.
// It never sees balances and never writes financial figures — those always come from the API gateway.
// The API key stays on the server (GEMINI_API_KEY in .env.local).
import type { Entities, Intent, NluResult, Period } from "./nlu";
import { Card, addMonths, daysInMonth, parseISO, todayISO } from "./shared";

export const LLM_PROVIDER = "Gemini";
const apiKey = () => process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
const CONFIGURED_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const FALLBACK_MODELS = ["gemini-flash-latest", "gemini-flash-lite-latest"]; // tried when a model is missing or overloaded
const TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 4500); // voice UX: never keep the customer waiting long
const COOLDOWN_MS = 45_000; // after Gemini fails, answer from the rule engine instantly for a while
/** primary = Gemini routes every request, rule engine cross-checks it; fallback = rules first, Gemini only for what rules can't parse */
export const AI_MODE: "primary" | "fallback" = process.env.BANKVOICE_AI_MODE === "fallback" ? "fallback" : "primary";

const g = globalThis as unknown as { __bvGemini?: { rejectedKey?: string; model?: string; lastError?: string; coolUntil?: number } };
const st = () => (g.__bvGemini ??= {});
const keyRejected = () => !!apiKey() && st().rejectedKey === apiKey(); // a new key in .env.local is retried automatically
const coolingDown = () => !!st().coolUntil && Date.now() < st().coolUntil!;

export const activeModel = () => st().model || CONFIGURED_MODEL;
export const llmEnabled = () => !!apiKey() && process.env.BANKVOICE_DISABLE_LLM !== "1" && !keyRejected() && !coolingDown();
export function llmStatus() {
  if (!apiKey()) return "no GEMINI_API_KEY — offline rule engine";
  if (keyRejected()) return "Gemini key rejected — offline rule engine";
  if (coolingDown()) return "Gemini busy — rule engine answering, retrying shortly";
  return AI_MODE === "primary" ? "Gemini first, rule engine cross-check" : "rules first, Gemini for the rest";
}

const INTENTS: Intent[] = ["greeting", "help", "thanks", "get_balance", "get_transactions", "analyse_expenses", "navigate", "get_statement", "initiate_transfer", "block_card", "support", "repeat", "slower", "faster", "simplify", "unknown"];
const CATEGORIES = ["groceries", "food", "shopping", "utilities", "transport", "health", "entertainment", "rent", "insurance", "donations", "cash", "transfers", "income"];

// Gemini function declaration (OpenAPI schema subset).
const ROUTE_FN = {
  name: "route_banking_request",
  description: "Route the customer's request to exactly one BankVoice banking function and extract its arguments.",
  parameters: {
    type: "OBJECT",
    properties: {
      language: { type: "STRING", enum: ["en", "hi", "hinglish", "pa"], description: "Language of the customer's message: en=English, hi=Hindi in Devanagari, hinglish=Hindi written in Latin letters and/or mixed with English, pa=Punjabi in any script (Gurmukhi, Devanagari or Latin, e.g. 'kinne', 'kite', 'tusi')." },
      intent: {
        type: "STRING", enum: INTENTS,
        description: "get_balance; get_transactions (list/filter transactions); analyse_expenses (how much was spent, totals, breakdowns); navigate (open a screen); get_statement; initiate_transfer (send money); block_card; support (talk to a human); repeat; slower/faster (speech speed); simplify (simpler answers); greeting; help; thanks; unknown (not banking).",
      },
      category: { type: "STRING", enum: [...CATEGORIES, "none"], description: "Spending category, or none. groceries includes kirana, ration, sabzi, milk." },
      all_categories: { type: "BOOLEAN", description: "true only if the customer explicitly asks for all categories (e.g. 'all', 'sab', 'total')." },
      start_date: { type: "STRING", description: "Start of the date range as YYYY-MM-DD, or empty string if none." },
      end_date: { type: "STRING", description: "End of the date range as YYYY-MM-DD, or empty string if none." },
      min_amount: { type: "NUMBER", description: "Minimum transaction amount in rupees (e.g. 'above ₹1,000' → 1000), 0 if none." },
      max_amount: { type: "NUMBER", description: "Maximum transaction amount in rupees, 0 if none." },
      amount: { type: "NUMBER", description: "Amount to transfer in rupees, 0 if none." },
      screen: { type: "STRING", enum: ["dashboard", "transactions", "statements", "cards", "settings", "none"] },
      card_kind: { type: "STRING", enum: ["debit", "credit", "none"] },
      beneficiary_id: { type: "STRING", description: "Beneficiary id from the provided list, or empty string." },
      is_correction: { type: "BOOLEAN", description: "true if the customer is correcting or interrupting (e.g. 'actually', 'nahi nahi', 'I meant')." },
    },
    required: ["language", "intent", "category", "all_categories", "start_date", "end_date", "min_amount", "max_amount", "amount", "screen", "card_kind", "beneficiary_id", "is_correction"],
  },
};

function errorMessage(raw: string) {
  try { return JSON.parse(raw)?.error?.message ?? raw.slice(0, 160); } catch { return raw.slice(0, 160); }
}

export async function llmUnderstand(
  text: string,
  ctx: { lastIntent?: string; category?: string; period?: { start: string; end: string }; lang: string },
  beneficiaries: { id: string; name: string; relation: string }[],
  cards: Card[],
): Promise<NluResult | null> {
  const today = todayISO();
  const system = [
    "You are the intent router inside BankVoice, a voice banking assistant for Indian customers who speak English, Hindi, Hinglish or Punjabi (often mixing them).",
    `Today is ${today} (Asia/Kolkata). Convert relative dates (this month, is mahine, pichhle mahine, ਪਿਛਲੇ ਮਹੀਨੇ, last week, kal, etc.) into concrete start_date and end_date.`,
    `Conversation context — previous intent: ${ctx.lastIntent ?? "none"}; previous category: ${ctx.category ?? "none"}; previous date range: ${ctx.period ? ctx.period.start + " to " + ctx.period.end : "none"}; previous language: ${ctx.lang}.`,
    "Follow-up questions (e.g. 'What about last month?', 'Te pichhle mahine kinne paise kharch kite?') keep the previous intent and category unless the customer changes them.",
    `Saved beneficiaries: ${beneficiaries.map((b) => `${b.id} = ${b.name} (${b.relation})`).join("; ") || "none"}.`,
    `Cards: ${cards.map((c) => `${c.kind} card ending ${c.last4} (${c.status})`).join("; ")}.`,
    "Always call route_banking_request exactly once. Never answer the customer yourself and never invent amounts or balances.",
  ].join("\n");

  const models = [...new Set([activeModel(), CONFIGURED_MODEL, ...FALLBACK_MODELS])];
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const result = await tryModels(models, system, text, beneficiaries, today, ac.signal);
    st().coolUntil = undefined;
    return result;
  } catch (err) {
    const timedOut = (err as Error).name === "AbortError";
    if (!keyRejected()) st().coolUntil = Date.now() + COOLDOWN_MS;
    throw timedOut ? new Error(`Gemini took longer than ${TIMEOUT_MS} ms`) : err;
  } finally {
    clearTimeout(timer);
  }
}

async function tryModels(models: string[], system: string, text: string, beneficiaries: { id: string }[], today: string, signal: AbortSignal): Promise<NluResult | null> {
  {
    for (const model of models) {
      const legacy = /gemini-(1\.|2\.)/.test(model);
      const body = {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text }] }],
        tools: [{ functionDeclarations: [ROUTE_FN] }],
        toolConfig: { functionCallingConfig: { mode: "ANY", allowedFunctionNames: [ROUTE_FN.name] } },
        generationConfig: {
          ...(legacy ? { temperature: 0 } : {}),
          ...(/2\.5-flash/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}), // lowest latency for voice
        },
      };
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey() },
        body: JSON.stringify(body),
        signal,
      });
      const raw = await res.text();
      if (res.status === 404 || res.status === 429 || res.status >= 500) {
        st().lastError = `${model}: ${res.status} ${errorMessage(raw)}`; // missing or overloaded → try the next model
        continue;
      }
      if (!res.ok) {
        if (/API_KEY_INVALID|API key not valid|PERMISSION_DENIED|SERVICE_DISABLED|API_KEY_SERVICE_BLOCKED/i.test(raw)) st().rejectedKey = apiKey();
        st().lastError = `${res.status}: ${errorMessage(raw)}`;
        throw new Error(`Gemini ${res.status}: ${errorMessage(raw)}`);
      }
      st().model = model;
      const data = JSON.parse(raw);
      const parts: { functionCall?: { name: string; args?: Record<string, unknown> } }[] = data?.candidates?.[0]?.content?.parts ?? [];
      const call = parts.find((p) => p.functionCall)?.functionCall;
      if (!call?.args) return null;
      return toNlu(call.args, beneficiaries, today);
    }
    throw new Error(`No Gemini model available right now (${st().lastError ?? "unknown"})`);
  }
}

function toNlu(inp: Record<string, unknown>, beneficiaries: { id: string }[], today: string): NluResult {
  const e: Entities = {};
  if (typeof inp.category === "string" && CATEGORIES.includes(inp.category)) e.category = inp.category as Entities["category"];
  if (inp.all_categories === true) e.allCategories = true;
  const isD = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (isD(inp.start_date) && isD(inp.end_date) && inp.start_date <= inp.end_date) {
    const sd = inp.start_date, ed = inp.end_date;
    const s = parseISO(sd), en = parseISO(ed);
    let p: Period = { kind: "custom", start: sd, end: ed > today ? today : ed };
    if (s.d === 1 && s.y === en.y && s.m === en.m && (en.d === daysInMonth(en.y, en.m) || ed >= today)) {
      const t = parseISO(today);
      const prev = addMonths(t.y, t.m, -1);
      const kind = s.y === t.y && s.m === t.m ? "this_month" : s.y === prev.y && s.m === prev.m ? "last_month" : "month";
      p = { ...p, kind, month: s.m, year: s.y };
      e.month = s.m;
      e.year = s.y;
    }
    e.period = p;
  }
  const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : undefined; };
  e.minAmount = num(inp.min_amount);
  e.maxAmount = num(inp.max_amount);
  e.amount = num(inp.amount);
  if (typeof inp.screen === "string" && inp.screen !== "none") e.screen = inp.screen as Entities["screen"];
  if (inp.card_kind === "debit" || inp.card_kind === "credit") e.cardKind = inp.card_kind;
  if (typeof inp.beneficiary_id === "string" && beneficiaries.some((b) => b.id === inp.beneficiary_id)) e.beneficiaryId = inp.beneficiary_id;
  const lang = ["en", "hi", "hinglish", "pa"].includes(inp.language as string) ? (inp.language as NluResult["lang"]) : "en";
  const intent = INTENTS.includes(inp.intent as Intent) ? (inp.intent as Intent) : "unknown";
  return { lang, intent, isCorrection: inp.is_correction === true, entities: e, matched: ["gemini"] };
}

/** Used by Settings → "Test Gemini connection". */
export async function checkGemini() {
  if (!apiKey()) return { ok: false, message: "GEMINI_API_KEY is not set. Add it to .env.local and restart the server." };
  const t0 = Date.now();
  try {
    const r = await llmUnderstand("Mera is month groceries pe kitna kharcha hua?", { lang: "en" }, [], []);
    return { ok: !!r, model: activeModel(), ms: Date.now() - t0, intent: r?.intent, language: r?.lang, category: r?.entities.category, message: r ? "Gemini function calling works." : "Gemini answered without a function call." };
  } catch (err) {
    return { ok: false, model: activeModel(), ms: Date.now() - t0, message: (err as Error).message };
  }
}
