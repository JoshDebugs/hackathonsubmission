// Conversational orchestrator:
// text -> language detection -> intent/entity extraction (Gemini function calling + rule cross-check) -> session context
// -> structured function call -> API gateway (auth + permission checks) -> mock DB -> templated reply.
// Financial figures in replies ALWAYS come from gateway results, never from the language model.
import * as bank from "./bank";
import { Entities, Intent, NluResult, Period, confirmation, detectLanguage, extractEntities, normalize, understand } from "./nlu";
import { AI_MODE, activeModel, llmEnabled, llmUnderstand } from "./llm";
import {
  AssistantReply, CATEGORY_META, Card, Category, Lang, MONTHS, SCREEN_META, TraceStep, UiAction, Visual,
  addMonths, daysInMonth, inr, parseISO, todayISO, ymd,
} from "./shared";

type L4 = { en: string; hinglish: string; hi: string; pa: string };

interface Pending { id: string; kind: "transfer" | "block_card" | "support"; params: Record<string, string | number>; createdAt: number }
interface Ctx {
  lang: Lang;
  lastIntent?: Intent;
  category?: Category;
  period?: Period;
  minAmount?: number;
  maxAmount?: number;
  pending?: Pending;
  awaiting?: { intent: "initiate_transfer" | "block_card"; entities: Entities };
  history: { role: "user" | "assistant"; text: string }[];
  last?: AssistantReply;
  rate: number;
  simple: boolean;
}

const g = globalThis as unknown as { __bvctx?: Record<string, Ctx> };
function ctxFor(token: string): Ctx {
  g.__bvctx ??= {};
  g.__bvctx[token] ??= { lang: "en", history: [], rate: 1, simple: false };
  return g.__bvctx[token];
}
export function clearContext(token: string) {
  if (g.__bvctx) delete g.__bvctx[token];
}

// ---------------- language helpers ----------------
const LANG_NAME: Record<Lang, string> = { en: "English", hi: "Hindi (Devanagari)", hinglish: "Hinglish (Hindi + English, Latin script)", pa: "Punjabi" };

export function guruToDeva(s: string): string {
  const ch = [...s];
  let out = "";
  for (let i = 0; i < ch.length; i++) {
    const cp = ch[i].codePointAt(0)!;
    if (cp < 0x0a00 || cp > 0x0a7f) { out += ch[i]; continue; }
    const next = ch[i + 1]?.codePointAt(0);
    if (cp === 0x0a71) { // addak doubles the following consonant
      if (next && next >= 0x0a15 && next <= 0x0a5e) out += String.fromCodePoint(next - 0x100) + "्";
      continue;
    }
    if (cp === 0x0a70 || cp === 0x0a01) { out += "ं"; continue; }
    if (cp === 0x0a72) {
      const map: Record<number, string> = { 0x0a3f: "इ", 0x0a40: "ई", 0x0a47: "ए", 0x0a48: "ऐ" };
      if (next && map[next]) { out += map[next]; i++; } else out += "इ";
      continue;
    }
    if (cp === 0x0a73) {
      const map: Record<number, string> = { 0x0a41: "उ", 0x0a42: "ऊ", 0x0a4b: "ओ", 0x0a4c: "औ" };
      if (next && map[next]) { out += map[next]; i++; } else out += "उ";
      continue;
    }
    out += String.fromCodePoint(cp - 0x100);
  }
  return out;
}

function speakify(s: string, lang: "en" | "hi" | "pa") {
  const word = lang === "en" ? "rupees" : lang === "hi" ? "रुपये" : "ਰੁਪਏ";
  return s.replace(/₹\s?([\d,]+(?:\.\d+)?)/g, (_m, n) => `${n} ${word}`).replace(/[•·]/g, ",");
}

const cat4 = (c: Category): L4 => ({ en: CATEGORY_META[c].en.toLowerCase(), hinglish: CATEGORY_META[c].en.toLowerCase(), hi: CATEGORY_META[c].hi, pa: CATEGORY_META[c].pa });
const scr4 = (s: keyof typeof SCREEN_META): L4 => ({ en: SCREEN_META[s].en, hinglish: SCREEN_META[s].en, hi: SCREEN_META[s].hi, pa: SCREEN_META[s].pa });
const monthName = (m: number, y: number): L4 => ({ en: `${MONTHS.en[m - 1]} ${y}`, hinglish: `${MONTHS.en[m - 1]} ${y}`, hi: `${MONTHS.hi[m - 1]} ${y}`, pa: `${MONTHS.pa[m - 1]} ${y}` });

function periodLabel(p: Period): L4 {
  const mn = p.month && p.year ? monthName(p.month, p.year) : null;
  switch (p.kind) {
    case "this_month": return { en: `this month (${mn!.en})`, hinglish: `is mahine (${mn!.en})`, hi: `इस महीने (${mn!.hi})`, pa: `ਇਸ ਮਹੀਨੇ (${mn!.pa})` };
    case "last_month": return { en: `last month (${mn!.en})`, hinglish: `pichhle mahine (${mn!.en})`, hi: `पिछले महीने (${mn!.hi})`, pa: `ਪਿਛਲੇ ਮਹੀਨੇ (${mn!.pa})` };
    case "month": return { en: `in ${mn!.en}`, hinglish: `${mn!.en} mein`, hi: `${mn!.hi} में`, pa: `${mn!.pa} ਵਿੱਚ` };
    case "today": return { en: "today", hinglish: "aaj", hi: "आज", pa: "ਅੱਜ" };
    case "yesterday": return { en: "yesterday", hinglish: "kal", hi: "कल", pa: "ਕੱਲ੍ਹ" };
    case "this_week": return { en: "this week", hinglish: "is hafte", hi: "इस हफ़्ते", pa: "ਇਸ ਹਫ਼ਤੇ" };
    case "last_week": return { en: "last week", hinglish: "pichhle hafte", hi: "पिछले हफ़्ते", pa: "ਪਿਛਲੇ ਹਫ਼ਤੇ" };
    case "last_n_days": return { en: `in the last ${p.n} days`, hinglish: `pichhle ${p.n} dinon mein`, hi: `पिछले ${p.n} दिनों में`, pa: `ਪਿਛਲੇ ${p.n} ਦਿਨਾਂ ਵਿੱਚ` };
    case "last_n_months": return { en: `in the last ${p.n} months`, hinglish: `pichhle ${p.n} mahinon mein`, hi: `पिछले ${p.n} महीनों में`, pa: `ਪਿਛਲੇ ${p.n} ਮਹੀਨਿਆਂ ਵਿੱਚ` };
    case "this_year": return { en: "this year", hinglish: "is saal", hi: "इस साल", pa: "ਇਸ ਸਾਲ" };
    default: return { en: `from ${p.start} to ${p.end}`, hinglish: `${p.start} se ${p.end} tak`, hi: `${p.start} से ${p.end} तक`, pa: `${p.start} ਤੋਂ ${p.end} ਤੱਕ` };
  }
}

function thisMonth(): Period {
  const { y, m } = parseISO(todayISO());
  return { kind: "this_month", start: ymd(y, m, 1), end: todayISO(), month: m, year: y };
}
function prevMonthOf(p: Period): { start: string; end: string; label: L4 } | undefined {
  if (!p.month || !p.year || !["this_month", "last_month", "month"].includes(p.kind)) return undefined;
  const q = addMonths(p.year, p.month, -1);
  return { start: ymd(q.y, q.m, 1), end: ymd(q.y, q.m, daysInMonth(q.y, q.m)), label: monthName(q.m, q.y) };
}

const cardLabel = (c: Card): L4 => c.kind === "debit"
  ? { en: `debit card ending ${c.last4}`, hinglish: `debit card (ending ${c.last4})`, hi: `डेबिट कार्ड (अंतिम अंक ${c.last4})`, pa: `ਡੈਬਿਟ ਕਾਰਡ (ਆਖਰੀ ਅੰਕ ${c.last4})` }
  : { en: `credit card ending ${c.last4}`, hinglish: `credit card (ending ${c.last4})`, hi: `क्रेडिट कार्ड (अंतिम अंक ${c.last4})`, pa: `ਕ੍ਰੈਡਿਟ ਕਾਰਡ (ਆਖਰੀ ਅੰਕ ${c.last4})` };

// ---------------- fixed phrases ----------------
const T = {
  cancelled: { en: "Okay, cancelled. Nothing was changed.", hinglish: "Theek hai, cancel kar diya. Kuch bhi change nahi hua.", hi: "ठीक है, रद्द कर दिया। कुछ भी नहीं बदला गया।", pa: "ਠੀਕ ਹੈ, ਰੱਦ ਕਰ ਦਿੱਤਾ। ਕੁਝ ਵੀ ਨਹੀਂ ਬਦਲਿਆ।" },
  nothingPending: { en: "There's nothing waiting for your confirmation right now.", hinglish: "Abhi confirm karne ke liye kuch pending nahi hai.", hi: "अभी पुष्टि के लिए कुछ भी बाकी नहीं है।", pa: "ਹੁਣੇ ਪੁਸ਼ਟੀ ਲਈ ਕੁਝ ਵੀ ਬਾਕੀ ਨਹੀਂ ਹੈ।" },
  pendingDropped: { en: "(I've cancelled the earlier request — nothing was changed.) ", hinglish: "(Pichhli request cancel kar di — kuch change nahi hua.) ", hi: "(पिछला अनुरोध रद्द कर दिया — कुछ नहीं बदला।) ", pa: "(ਪਿਛਲੀ ਬੇਨਤੀ ਰੱਦ ਕਰ ਦਿੱਤੀ — ਕੁਝ ਨਹੀਂ ਬਦਲਿਆ।) " },
  slower: { en: "Okay, I'll speak more slowly.", hinglish: "Theek hai, ab dheere bola jayega.", hi: "ठीक है, बोलने की गति कम कर दी है।", pa: "ਠੀਕ ਹੈ, ਬੋਲਣ ਦੀ ਰਫ਼ਤਾਰ ਘੱਟ ਕਰ ਦਿੱਤੀ ਹੈ।" },
  faster: { en: "Okay, I'll speak a little faster.", hinglish: "Theek hai, speed thodi badha di hai.", hi: "ठीक है, बोलने की गति बढ़ा दी है।", pa: "ਠੀਕ ਹੈ, ਬੋਲਣ ਦੀ ਰਫ਼ਤਾਰ ਵਧਾ ਦਿੱਤੀ ਹੈ।" },
  simple: { en: "Okay, I'll keep my answers short and simple.", hinglish: "Theek hai, ab jawab chhote aur aasaan rahenge.", hi: "ठीक है, अब जवाब छोटे और आसान रहेंगे।", pa: "ਠੀਕ ਹੈ, ਹੁਣ ਜਵਾਬ ਛੋਟੇ ਤੇ ਸੌਖੇ ਰਹਿਣਗੇ।" },
  thanks: { en: "You're welcome! Anything else?", hinglish: "Koi baat nahi! Aur kuch?", hi: "आपका स्वागत है! और कुछ?", pa: "ਕੋਈ ਗੱਲ ਨਹੀਂ ਜੀ! ਹੋਰ ਕੁਝ?" },
  unknown: {
    en: "Sorry, I didn't quite get that. You can ask things like “What's my balance?” or “How much did I spend on groceries this month?”",
    hinglish: "Maaf kijiye, samajh nahi aaya. Aap pooch sakte hain: “Mera balance kitna hai?” ya “Is month groceries pe kitna kharcha hua?”",
    hi: "माफ़ कीजिए, समझ नहीं आया। आप पूछ सकते हैं: “मेरा बैलेंस कितना है?” या “इस महीने ग्रोसरी पर कितना खर्च हुआ?”",
    pa: "ਮਾਫ਼ ਕਰਨਾ, ਸਮਝ ਨਹੀਂ ਆਇਆ। ਤੁਸੀਂ ਪੁੱਛ ਸਕਦੇ ਹੋ: “ਮੇਰਾ ਬਕਾਇਆ ਕਿੰਨਾ ਹੈ?” ਜਾਂ “ਇਸ ਮਹੀਨੇ ਗਰੋਸਰੀ ਉੱਤੇ ਕਿੰਨਾ ਖਰਚ ਹੋਇਆ?”",
  },
  error: {
    en: "Sorry, I couldn't reach the bank system just now. No action was taken — please try again.",
    hinglish: "Maaf kijiye, abhi bank system se connect nahi ho paya. Koi action nahi liya gaya — dobara try kijiye.",
    hi: "माफ़ कीजिए, अभी बैंक सिस्टम से संपर्क नहीं हो पाया। कोई कार्रवाई नहीं की गई — कृपया दोबारा कोशिश करें।",
    pa: "ਮਾਫ਼ ਕਰਨਾ, ਹੁਣੇ ਬੈਂਕ ਸਿਸਟਮ ਨਾਲ ਸੰਪਰਕ ਨਹੀਂ ਹੋ ਸਕਿਆ। ਕੋਈ ਕਾਰਵਾਈ ਨਹੀਂ ਕੀਤੀ ਗਈ — ਕਿਰਪਾ ਕਰਕੇ ਦੁਬਾਰਾ ਕੋਸ਼ਿਸ਼ ਕਰੋ।",
  },
  supportOffer: {
    en: "I can create a support request for the bank's team with a short summary of our conversation, so you won't have to repeat yourself. Shall I create it? Say yes or no.",
    hinglish: "Bank ki support team ke liye hamari baatcheet ki short summary ke saath request banayi ja sakti hai, taaki aapko sab dobara na batana pade. Kya request bana di jaye? Haan ya nahi boliye.",
    hi: "बैंक की सपोर्ट टीम के लिए हमारी बातचीत के छोटे सारांश के साथ अनुरोध बनाया जा सकता है, ताकि आपको सब दोबारा न बताना पड़े। क्या अनुरोध बना दिया जाए? हाँ या नहीं कहें।",
    pa: "ਬੈਂਕ ਦੀ ਸਪੋਰਟ ਟੀਮ ਲਈ ਸਾਡੀ ਗੱਲਬਾਤ ਦੇ ਛੋਟੇ ਸਾਰ ਨਾਲ ਬੇਨਤੀ ਬਣਾਈ ਜਾ ਸਕਦੀ ਹੈ, ਤਾਂ ਜੋ ਤੁਹਾਨੂੰ ਸਭ ਦੁਬਾਰਾ ਨਾ ਦੱਸਣਾ ਪਵੇ। ਕੀ ਬੇਨਤੀ ਬਣਾ ਦਿੱਤੀ ਜਾਵੇ? ਹਾਂ ਜਾਂ ਨਹੀਂ ਕਹੋ।",
  },
};

function greet(name: string): L4 {
  return {
    en: `Hello ${name}! You can ask me about your balance, spending, transactions, statements, transfers or cards — in English, Hindi, Hinglish or Punjabi.`,
    hinglish: `Namaste ${name} ji! Aap balance, kharcha, transactions, statement, transfer ya card ke baare mein pooch sakte hain.`,
    hi: `नमस्ते ${name} जी! आप बैलेंस, खर्च, लेन-देन, स्टेटमेंट, ट्रांसफर या कार्ड के बारे में पूछ सकते हैं।`,
    pa: `ਸਤ ਸ੍ਰੀ ਅਕਾਲ ${name} ਜੀ! ਤੁਸੀਂ ਬਕਾਇਆ, ਖਰਚ, ਲੈਣ-ਦੇਣ, ਸਟੇਟਮੈਂਟ, ਟ੍ਰਾਂਸਫਰ ਜਾਂ ਕਾਰਡ ਬਾਰੇ ਪੁੱਛ ਸਕਦੇ ਹੋ।`,
  };
}

// ---------------- reply builder ----------------
function build(ctx: Ctx, lang: Lang, s: L4, trace: TraceStep[], engine: string, extra: Partial<AssistantReply> = {}): AssistantReply {
  const text = s[lang];
  const spokenLang = lang === "hinglish" ? "hi" : lang;
  const speech = speakify(lang === "hinglish" ? s.hi : s[lang], spokenLang);
  const speechLang = lang === "en" ? "en-IN" : lang === "pa" ? "pa-IN" : "hi-IN";
  trace.push({ stage: "Response", detail: `${LANG_NAME[lang]} reply · voice ${speechLang}${lang === "pa" ? " (falls back to hi-IN reading Punjabi in Devanagari)" : ""}` });
  const r: AssistantReply = { text, speech, speechLang, speechFallback: lang === "pa" ? guruToDeva(speech) : undefined, lang, ui: [], trace, engine, ...extra };
  ctx.lang = lang;
  ctx.last = r;
  ctx.history.push({ role: "assistant", text });
  if (ctx.history.length > 40) ctx.history.splice(0, ctx.history.length - 40);
  return r;
}

function join(a: L4 | null, b: L4): L4 {
  if (!a) return b;
  return { en: a.en + b.en, hinglish: a.hinglish + b.hinglish, hi: a.hi + b.hi, pa: a.pa + b.pa };
}

function newPending(ctx: Ctx, kind: Pending["kind"], params: Pending["params"]): Pending {
  const p = { id: "P" + Math.random().toString(36).slice(2, 10), kind, params, createdAt: Date.now() };
  ctx.pending = p;
  return p;
}

const fnCall = (name: string, args: Record<string, unknown>) =>
  `${name}(${Object.entries(args).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${k}=${typeof v === "string" ? `"${v}"` : v}`).join(", ")})`;

// ---------------- main entry ----------------
export interface AssistantInput { text?: string; action?: "confirm" | "cancel"; pendingId?: string; source?: "voice" | "text" | "button" }

export async function handle(session: bank.Session, input: AssistantInput): Promise<AssistantReply> {
  const ctx = ctxFor(session.token);
  const trace: TraceStep[] = [];
  const auth = `session valid · customer ${session.customerId} · customer-level access enforced`;
  const profile = bank.getProfile(session);
  const bens = bank.list_beneficiaries(session);

  // --- confirmation via on-screen buttons ---
  if (input.action) {
    trace.push({ stage: "Input", detail: `On-screen ${input.action} button` });
    if (!ctx.pending || ctx.pending.id !== input.pendingId) return build(ctx, ctx.lang, T.nothingPending, trace, "Deterministic confirmation");
    return input.action === "confirm" ? executePending(session, ctx, ctx.lang, trace, auth) : cancelPending(ctx, ctx.lang, trace);
  }

  const text = (input.text || "").replace(/[\u0000-\u001f]/g, " ").slice(0, 400).trim();
  if (!text) return build(ctx, ctx.lang, T.unknown, trace, "—");
  ctx.history.push({ role: "user", text });
  trace.push({ stage: input.source === "voice" ? "Speech-to-text" : "Text input", detail: `“${text}”` });

  let lang = detectLanguage(text);

  // --- pending sensitive action: only an explicit yes/no (or a slot correction) resolves it ---
  if (ctx.pending) {
    const c = confirmation(text);
    if (c) {
      if (text.split(/\s+/).length <= 3 && (lang === "en" || lang === "hinglish") && ctx.lang !== "en") lang = ctx.lang;
      trace.push({ stage: "Confirmation parser", detail: `Deterministic match: “${c}” for pending ${ctx.pending.kind} (${ctx.pending.id}) — never decided by the AI model` });
      if (c === "yes") return executePending(session, ctx, lang, trace, auth);
      const ents = extractEntities(normalize(text), bens);
      const p = ctx.pending;
      if (p.kind === "block_card" && (ents.cardKind || ents.cardLast4)) {
        ctx.pending = undefined;
        trace.push({ stage: "Context manager", detail: "Correction: switching to a different card" });
        return blockCardFlow(session, ctx, lang, ents, trace, auth, "Rule-based NLU");
      }
      if (p.kind === "transfer" && (ents.amount != null || ents.beneficiaryId)) {
        ctx.pending = undefined;
        trace.push({ stage: "Context manager", detail: "Correction: updating transfer details" });
        return transferFlow(session, ctx, lang, { beneficiaryId: String(p.params.beneficiaryId), amount: Number(p.params.amount), ...stripUndef(ents) }, trace, auth, "Rule-based NLU");
      }
      return cancelPending(ctx, lang, trace);
    }
  }

  // --- understanding: Gemini structured function call, cross-checked by the deterministic multilingual rules ---
  const rules: NluResult = understand(text, bens);
  let nlu: NluResult = rules;
  let engine = "Rule-based multilingual NLU";
  if (llmEnabled() && !ctx.awaiting && (AI_MODE === "primary" || rules.intent === "unknown")) {
    try {
      const t0 = Date.now();
      const llm = await llmUnderstand(text, ctx, bens.map((b) => ({ id: b.id, name: b.name, relation: b.relation })), bank.list_cards(session));
      const ms = Date.now() - t0;
      if (llm && llm.intent !== "unknown") {
        const generic: Intent[] = ["navigate", "greeting", "help", "thanks"];
        const agree = llm.intent === rules.intent;
        if (!agree && generic.includes(llm.intent) && rules.intent !== "unknown" && !generic.includes(rules.intent)) {
          trace.push({ stage: "AI intent extraction", detail: `Gemini (${activeModel()}) → ${llm.intent} in ${ms} ms · rule engine found the more specific ${rules.intent} → using rules` });
        } else {
          nlu = mergeNlu(rules, llm, agree);
          engine = `Gemini (${activeModel()}) function call`;
          trace.push({ stage: "AI intent extraction", detail: `Gemini function call route_banking_request(intent=${llm.intent}) in ${ms} ms · rule cross-check: ${agree ? "agrees ✓" : rules.intent === "unknown" ? "no rule match" : `rules said ${rules.intent}, using Gemini`}` });
        }
      } else {
        trace.push({ stage: "AI intent extraction", detail: `Gemini returned no usable intent in ${ms} ms → using rule engine (${rules.intent})` });
      }
    } catch (err) {
      trace.push({ stage: "AI intent extraction", detail: `Gemini unavailable (${(err as Error).message.slice(0, 90)}) → rule engine fallback`, ok: false });
    }
  }
  lang = nlu.lang;
  trace.push({ stage: "Language detection", detail: LANG_NAME[lang] });

  // --- slot filling for a multi-turn task ---
  if (ctx.awaiting && (nlu.intent === "unknown" || nlu.intent === ctx.awaiting.intent)) {
    nlu = { ...nlu, intent: ctx.awaiting.intent, entities: { ...ctx.awaiting.entities, ...stripUndef(nlu.entities) } };
    trace.push({ stage: "Context manager", detail: `Filled missing details for ${ctx.awaiting.intent}` });
  }
  ctx.awaiting = undefined;

  // --- follow-up questions ("What about last month?") ---
  const family: Intent[] = ["analyse_expenses", "get_transactions", "get_statement"];
  if (nlu.intent === "unknown" && (nlu.entities.period || nlu.entities.category || nlu.entities.minAmount != null || nlu.entities.allCategories)) {
    const reuse = ctx.lastIntent && family.includes(ctx.lastIntent) && !(ctx.lastIntent === "get_statement" && nlu.entities.category);
    nlu.intent = reuse ? ctx.lastIntent! : "analyse_expenses";
    trace.push({ stage: "Context manager", detail: reuse ? `Follow-up detected → reusing previous intent ${ctx.lastIntent}` : "Category/period without a verb → treating as a spending question" });
  }
  trace.push({ stage: "Intent & entities", detail: `${nlu.intent}${nlu.isCorrection ? " · correction/interruption" : ""}${describeEntities(nlu.entities)}` });

  let prefix: L4 | null = null;
  if (ctx.pending && !["repeat", "slower", "faster", "simplify"].includes(nlu.intent)) {
    trace.push({ stage: "Context manager", detail: `New request → cancelled pending ${ctx.pending.kind} without executing it` });
    ctx.pending = undefined;
    prefix = T.pendingDropped;
  }

  try {
    switch (nlu.intent) {
      case "repeat": {
        if (!ctx.last) return build(ctx, lang, T.unknown, trace, engine);
        trace.push({ stage: "Repeat", detail: "Replaying the last answer only — no function is executed again" });
        const r: AssistantReply = { ...ctx.last, ui: [], visual: undefined, trace, repeated: true, pendingId: undefined };
        ctx.history.push({ role: "assistant", text: r.text });
        return r;
      }
      case "slower":
      case "faster": {
        ctx.rate = Math.max(0.6, Math.min(1.5, Math.round((ctx.rate + (nlu.intent === "slower" ? -0.2 : 0.2)) * 10) / 10));
        return build(ctx, lang, T[nlu.intent], trace, engine, { ui: [{ type: "set_rate", rate: ctx.rate }] });
      }
      case "simplify":
        ctx.simple = true;
        return build(ctx, lang, T.simple, trace, engine, { ui: [{ type: "set_simple", on: true }] });
      case "greeting":
      case "help":
        return build(ctx, lang, join(prefix, greet(profile.firstName)), trace, engine);
      case "thanks":
        return build(ctx, lang, T.thanks, trace, engine);
      case "get_balance": {
        trace.push({ stage: "Function call", detail: fnCall("get_balance", { customer_id: session.customerId }) });
        trace.push({ stage: "API gateway", detail: auth, ok: true });
        const b = bank.get_balance(session);
        trace.push({ stage: "Mock DB result", detail: `available ${inr(b.available, true)}` });
        ctx.lastIntent = "get_balance";
        const acct = b.account.replace(/X|\s/g, "").slice(-4);
        return build(ctx, lang, join(prefix, {
          en: `Your available balance in savings account ending ${acct} is ${inr(b.available, true)}.`,
          hinglish: `Aapke savings account (ending ${acct}) mein ${inr(b.available, true)} available hain.`,
          hi: `आपके बचत खाते (अंतिम अंक ${acct}) में ${inr(b.available, true)} उपलब्ध हैं।`,
          pa: `ਤੁਹਾਡੇ ਬਚਤ ਖਾਤੇ (ਆਖਰੀ ਅੰਕ ${acct}) ਵਿੱਚ ${inr(b.available, true)} ਮੌਜੂਦ ਹਨ।`,
        }), trace, engine, { visual: { kind: "balance", account: b.account, amount: b.available } });
      }
      case "analyse_expenses":
        return expenseFlow(session, ctx, lang, nlu, trace, auth, engine, prefix);
      case "get_transactions":
        return txnFlow(session, ctx, lang, nlu, trace, auth, engine, prefix);
      case "navigate": {
        const screen = nlu.entities.screen ?? "dashboard";
        trace.push({ stage: "Function call", detail: fnCall("navigate_to_screen", { screen_name: screen }) });
        ctx.lastIntent = "navigate";
        const s = scr4(screen);
        return build(ctx, lang, join(prefix, { en: `Opening ${s.en}.`, hinglish: `${s.hinglish} khol diya hai.`, hi: `${s.hi} खोल दिया है।`, pa: `${s.pa} ਖੋਲ੍ਹ ਦਿੱਤਾ ਹੈ।` }), trace, engine, { ui: [{ type: "navigate", screen }] });
      }
      case "get_statement":
        return statementFlow(session, ctx, lang, nlu, trace, auth, engine, prefix);
      case "initiate_transfer":
        return transferFlow(session, ctx, lang, nlu.entities, trace, auth, engine, prefix);
      case "block_card":
        return blockCardFlow(session, ctx, lang, nlu.entities, trace, auth, engine, prefix);
      case "support": {
        const p = newPending(ctx, "support", {});
        trace.push({ stage: "Human handoff", detail: "Asking for explicit consent before creating a support request" });
        return build(ctx, lang, join(prefix, T.supportOffer), trace, engine, {
          pendingId: p.id,
          visual: { kind: "confirm", pendingId: p.id, title: "Create support request?", rows: [{ label: "Includes", value: "Short summary of this conversation" }, { label: "Mode", value: "Simulated — no real agent is contacted" }], status: "pending" },
        });
      }
      default:
        return build(ctx, lang, join(prefix, T.unknown), trace, engine);
    }
  } catch (err) {
    const e = err as Error;
    trace.push({ stage: "API gateway", detail: `Error: ${e.message}`, ok: false });
    return build(ctx, lang, T.error, trace, engine);
  }
}

/** Combine Gemini's routing with the rule engine's exact keyword matches (exact amounts, explicit "all", script-based language). */
function mergeNlu(rules: NluResult, llm: NluResult, agree: boolean): NluResult {
  const entities: Entities = agree ? { ...llm.entities, ...stripUndef(rules.entities) } : { ...llm.entities };
  if (agree) {
    entities.allCategories = rules.entities.allCategories; // only an explicit "all / sab / ਸਾਰੇ" clears the category
    if (rules.entities.allCategories && !rules.entities.category) delete entities.category;
  }
  // Script and Punjabi/Hindi marker detection is deterministic, so it wins over the model for pa/hi.
  const lang = rules.lang === "pa" || rules.lang === "hi" ? rules.lang : llm.lang;
  return { ...llm, lang, isCorrection: llm.isCorrection || rules.isCorrection, entities, matched: ["gemini", ...rules.matched] };
}

function stripUndef<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function describeEntities(e: Entities) {
  const parts: string[] = [];
  if (e.category) parts.push(`category=${e.category}`);
  if (e.allCategories) parts.push("all categories");
  if (e.period) parts.push(`period=${e.period.start}→${e.period.end}`);
  if (e.minAmount != null) parts.push(`min=₹${e.minAmount}`);
  if (e.maxAmount != null) parts.push(`max=₹${e.maxAmount}`);
  if (e.amount != null) parts.push(`amount=₹${e.amount}`);
  if (e.cardKind) parts.push(`card=${e.cardKind}`);
  if (e.beneficiaryId) parts.push(`recipient=${e.beneficiaryId}`);
  if (e.screen) parts.push(`screen=${e.screen}`);
  return parts.length ? " · " + parts.join(" · ") : "";
}

// ---------------- flows ----------------
function expenseFlow(session: bank.Session, ctx: Ctx, lang: Lang, nlu: NluResult, trace: TraceStep[], auth: string, engine: string, prefix: L4 | null) {
  const e = nlu.entities;
  const inheritedCat = !e.category && !e.allCategories && ctx.category && (ctx.lastIntent === "analyse_expenses" || ctx.lastIntent === "get_transactions");
  const category = e.category ?? (e.allCategories ? undefined : inheritedCat ? ctx.category : undefined);
  const period = e.period ?? ctx.period ?? thisMonth();
  if (inheritedCat) trace.push({ stage: "Context manager", detail: `Kept category “${category}” from the previous question` });
  if (!e.period && ctx.period) trace.push({ stage: "Context manager", detail: "Kept the previous date range" });
  const prev = prevMonthOf(period);
  trace.push({ stage: "Function call", detail: fnCall("analyse_expenses", { customer_id: session.customerId, start_date: period.start, end_date: period.end, category }) });
  trace.push({ stage: "API gateway", detail: auth, ok: true });
  const r = bank.analyse_expenses(session, { start: period.start, end: period.end, category, prevStart: prev?.start, prevEnd: prev?.end });
  trace.push({ stage: "Mock DB result", detail: `${r.count} debit transactions · total ${inr(r.total)}${r.previous ? ` · previous period ${inr(r.previous.total)}` : ""}` });
  ctx.lastIntent = "analyse_expenses";
  ctx.category = category;
  ctx.period = period;
  ctx.minAmount = undefined; ctx.maxAmount = undefined;
  const pl = periodLabel(period);
  const metaLang = lang === "hinglish" ? "en" : lang;
  if (r.count === 0) {
    const c = category ? cat4(category) : { en: "", hinglish: "", hi: "", pa: "" };
    return build(ctx, lang, join(prefix, {
      en: `I found no ${c.en ? c.en + " " : ""}spending ${pl.en}.`,
      hinglish: `${cap(pl.hinglish)} ${c.hinglish ? c.hinglish + " par " : ""}koi kharcha nahi mila.`,
      hi: `${pl.hi} ${c.hi ? c.hi + " पर " : ""}कोई खर्च नहीं मिला।`,
      pa: `${pl.pa} ${c.pa ? c.pa + " ਉੱਤੇ " : ""}ਕੋਈ ਖਰਚ ਨਹੀਂ ਮਿਲਿਆ।`,
    }), trace, engine);
  }
  let cmp: L4 = { en: "", hinglish: "", hi: "", pa: "" };
  if (r.previous && prev && !ctx.simple && r.previous.total > 0) {
    const diff = Math.abs(r.total - r.previous.total);
    const more = r.total > r.previous.total;
    cmp = {
      en: ` That's ${inr(diff)} ${more ? "more" : "less"} than ${prev.label.en} (${inr(r.previous.total)}).`,
      hinglish: ` Ye ${prev.label.en} (${inr(r.previous.total)}) se ${inr(diff)} ${more ? "zyada" : "kam"} hai.`,
      hi: ` यह ${prev.label.hi} (${inr(r.previous.total)}) से ${inr(diff)} ${more ? "ज़्यादा" : "कम"} है।`,
      pa: ` ਇਹ ${prev.label.pa} (${inr(r.previous.total)}) ਨਾਲੋਂ ${inr(diff)} ${more ? "ਵੱਧ" : "ਘੱਟ"} ਹੈ।`,
    };
  }
  let body: L4;
  let bars: { label: string; amount: number }[];
  if (category) {
    const c = cat4(category);
    body = {
      en: `You spent ${inr(r.total)} on ${c.en} ${pl.en}, across ${r.count} transactions.`,
      hinglish: `Aapne ${pl.hinglish} ${c.hinglish} par ${inr(r.total)} kharch kiye, ${r.count} transactions mein.`,
      hi: `आपने ${pl.hi} ${c.hi} पर ${inr(r.total)} खर्च किए, कुल ${r.count} लेन-देन में।`,
      pa: `ਤੁਸੀਂ ${pl.pa} ${c.pa} ਉੱਤੇ ${inr(r.total)} ਖਰਚ ਕੀਤੇ, ਕੁੱਲ ${r.count} ਲੈਣ-ਦੇਣ ਵਿੱਚ।`,
    };
    bars = r.byMerchant.slice(0, 6).map((m) => ({ label: m.name, amount: m.amount }));
  } else {
    const [a, b] = r.byCategory;
    const n = (x?: { category: Category; amount: number }, l: keyof L4 = "en") => (x ? `${cat4(x.category)[l]} ${inr(x.amount)}` : "");
    body = {
      en: `You spent ${inr(r.total)} in total ${pl.en} (${r.count} payments). Biggest: ${n(a)}${b ? ", " + n(b) : ""}.`,
      hinglish: `${cap(pl.hinglish)} aapka total kharcha ${inr(r.total)} raha (${r.count} payments). Sabse zyada: ${n(a, "hinglish")}${b ? ", " + n(b, "hinglish") : ""}.`,
      hi: `${pl.hi} आपका कुल खर्च ${inr(r.total)} रहा (${r.count} भुगतान)। सबसे ज़्यादा: ${n(a, "hi")}${b ? ", " + n(b, "hi") : ""}।`,
      pa: `${pl.pa} ਤੁਹਾਡਾ ਕੁੱਲ ਖਰਚ ${inr(r.total)} ਰਿਹਾ (${r.count} ਭੁਗਤਾਨ)। ਸਭ ਤੋਂ ਵੱਧ: ${n(a, "pa")}${b ? ", " + n(b, "pa") : ""}।`,
    };
    bars = r.byCategory.slice(0, 7).map((x) => ({ label: `${CATEGORY_META[x.category].icon} ${CATEGORY_META[x.category][metaLang]}`, amount: x.amount }));
  }
  const visual: Visual = {
    kind: "expense",
    title: category ? `${CATEGORY_META[category].icon} ${CATEGORY_META[category][metaLang]}` : "All spending",
    total: r.total, count: r.count, periodLabel: `${period.start} → ${period.end}`, bars,
    previous: r.previous && prev ? { label: prev.label[lang], total: r.previous.total } : undefined,
  };
  return build(ctx, lang, join(prefix, join(body, cmp)), trace, engine, { visual });
}

function cap(s: string) { return s.charAt(0).toUpperCase() + s.slice(1); }

function txnFlow(session: bank.Session, ctx: Ctx, lang: Lang, nlu: NluResult, trace: TraceStep[], auth: string, engine: string, prefix: L4 | null) {
  const e = nlu.entities;
  const fam = ctx.lastIntent === "analyse_expenses" || ctx.lastIntent === "get_transactions";
  const category = e.category ?? (e.allCategories ? undefined : fam ? ctx.category : undefined);
  const today = todayISO();
  const period: Period = e.period ?? ctx.period ?? { kind: "last_n_days", start: addDaysLocal(today, -29), end: today, n: 30 };
  const keepAmounts = ctx.lastIntent === "get_transactions" && e.minAmount == null && e.maxAmount == null;
  const minAmount = e.minAmount ?? (keepAmounts ? ctx.minAmount : undefined);
  const maxAmount = e.maxAmount ?? (keepAmounts ? ctx.maxAmount : undefined);
  if (!e.period && ctx.period) trace.push({ stage: "Context manager", detail: "Kept the date range from the conversation" });
  if (e.allCategories) trace.push({ stage: "Context manager", detail: "“all” → cleared the category filter" });
  const args = { customer_id: session.customerId, start_date: period.start, end_date: period.end, category, min_amount: minAmount, max_amount: maxAmount, type: e.txnType, limit: e.limit };
  trace.push({ stage: "Function call", detail: fnCall("get_transactions", args) });
  trace.push({ stage: "API gateway", detail: auth, ok: true });
  const r = bank.get_transactions(session, { start: period.start, end: period.end, category, minAmount, maxAmount, type: e.txnType, limit: e.limit });
  trace.push({ stage: "Mock DB result", detail: `${r.count} matching transactions` });
  trace.push({ stage: "Function call", detail: fnCall("navigate_to_screen", { screen_name: "transactions" }) });
  ctx.lastIntent = "get_transactions";
  ctx.category = category; ctx.period = period; ctx.minAmount = minAmount; ctx.maxAmount = maxAmount;
  const pl = periodLabel(period);
  const total = r.totalDebit + r.totalCredit;
  const f: L4 = { en: "", hinglish: "", hi: "", pa: "" };
  if (minAmount != null) { f.en += ` above ${inr(minAmount)}`; f.hinglish += ` ${inr(minAmount)} se upar`; f.hi += ` ${inr(minAmount)} से ऊपर के`; f.pa += ` ${inr(minAmount)} ਤੋਂ ਵੱਧ ਦੇ`; }
  if (maxAmount != null) { f.en += ` below ${inr(maxAmount)}`; f.hinglish += ` ${inr(maxAmount)} se kam`; f.hi += ` ${inr(maxAmount)} से कम के`; f.pa += ` ${inr(maxAmount)} ਤੋਂ ਘੱਟ ਦੇ`; }
  if (category) { const c = cat4(category); f.en += ` for ${c.en}`; f.hinglish += ` ${c.hinglish} ke`; f.hi += ` ${c.hi} के`; f.pa += ` ${c.pa} ਦੇ`; }
  const filters = { start: period.start, end: period.end, category: category ?? null, minAmount, maxAmount, type: e.txnType, label: pl.en };
  const ui: UiAction[] = [{ type: "set_txn_filters", filters }, { type: "navigate", screen: "transactions" }];
  const visual: Visual = { kind: "transactions", title: "Matching transactions", count: r.count, total, items: r.items.slice(0, 5) };
  if (r.count === 0) {
    return build(ctx, lang, join(prefix, {
      en: `I found no transactions${f.en} ${pl.en}.`,
      hinglish: `${cap(pl.hinglish)}${f.hinglish} koi transaction nahi mila.`,
      hi: `${pl.hi}${f.hi} कोई लेन-देन नहीं मिला।`,
      pa: `${pl.pa}${f.pa} ਕੋਈ ਲੈਣ-ਦੇਣ ਨਹੀਂ ਮਿਲਿਆ।`,
    }), trace, engine, { ui });
  }
  return build(ctx, lang, join(prefix, {
    en: `I found ${r.count} transactions${f.en} ${pl.en}, worth ${inr(total)} in total. They're open on the Transactions screen.`,
    hinglish: `${cap(pl.hinglish)}${f.hinglish} ${r.count} transactions mile, total ${inr(total)}. Transactions screen par khol diye hain.`,
    hi: `${pl.hi}${f.hi} ${r.count} लेन-देन मिले, कुल ${inr(total)}। इन्हें ट्रांज़ैक्शन स्क्रीन पर खोल दिया है।`,
    pa: `${pl.pa}${f.pa} ${r.count} ਲੈਣ-ਦੇਣ ਮਿਲੇ, ਕੁੱਲ ${inr(total)}। ਇਹਨਾਂ ਨੂੰ ਟ੍ਰਾਂਜੈਕਸ਼ਨ ਸਕ੍ਰੀਨ ਉੱਤੇ ਖੋਲ੍ਹ ਦਿੱਤਾ ਹੈ।`,
  }), trace, engine, { ui, visual });
}

function addDaysLocal(iso: string, d: number) {
  const { y, m, d: dd } = parseISO(iso);
  return new Date(Date.UTC(y, m - 1, dd + d)).toISOString().slice(0, 10);
}

function statementFlow(session: bank.Session, ctx: Ctx, lang: Lang, nlu: NluResult, trace: TraceStep[], auth: string, engine: string, prefix: L4 | null) {
  const e = nlu.entities;
  const t = parseISO(todayISO());
  let month = e.month, year = e.year;
  if (!month) { const p = addMonths(t.y, t.m, -1); month = p.m; year = p.y; }
  trace.push({ stage: "Function call", detail: fnCall("get_statement", { customer_id: session.customerId, month, year }) });
  trace.push({ stage: "API gateway", detail: auth, ok: true });
  ctx.lastIntent = "get_statement";
  const mn = monthName(month, year!);
  try {
    const s = bank.get_statement(session, month, year!);
    trace.push({ stage: "Mock DB result", detail: `${s.items.length} entries · opening ${inr(s.opening, true)} · closing ${inr(s.closing, true)}` });
    return build(ctx, lang, join(prefix, {
      en: `Your ${mn.en} statement: opening balance ${inr(s.opening)}, money in ${inr(s.credits)}, money out ${inr(s.debits)}, closing balance ${inr(s.closing)}. I've opened it on the Statements screen, where you can download it.`,
      hinglish: `${mn.en} ki statement: opening balance ${inr(s.opening)}, jama ${inr(s.credits)}, nikasi ${inr(s.debits)}, closing balance ${inr(s.closing)}. Statements screen par khol di hai, wahan se download kar sakte hain.`,
      hi: `${mn.hi} का स्टेटमेंट: शुरुआती बैलेंस ${inr(s.opening)}, जमा ${inr(s.credits)}, निकासी ${inr(s.debits)}, अंतिम बैलेंस ${inr(s.closing)}। स्टेटमेंट स्क्रीन पर खोल दिया है, वहाँ से डाउनलोड कर सकते हैं।`,
      pa: `${mn.pa} ਦੀ ਸਟੇਟਮੈਂਟ: ਸ਼ੁਰੂਆਤੀ ਬਕਾਇਆ ${inr(s.opening)}, ਜਮ੍ਹਾਂ ${inr(s.credits)}, ਨਿਕਾਸੀ ${inr(s.debits)}, ਆਖਰੀ ਬਕਾਇਆ ${inr(s.closing)}। ਸਟੇਟਮੈਂਟ ਸਕ੍ਰੀਨ ਉੱਤੇ ਖੋਲ੍ਹ ਦਿੱਤੀ ਹੈ, ਉੱਥੋਂ ਡਾਊਨਲੋਡ ਕਰ ਸਕਦੇ ਹੋ।`,
    }), trace, engine, {
      ui: [{ type: "open_statement", month, year: year! }, { type: "navigate", screen: "statements" }],
      visual: { kind: "statement", title: `Statement · ${mn.en}`, opening: s.opening, closing: s.closing, credits: s.credits, debits: s.debits, count: s.items.length },
    });
  } catch {
    trace.push({ stage: "Mock DB result", detail: "No statement for that month", ok: false });
    return build(ctx, lang, join(prefix, {
      en: `A statement for ${mn.en} isn't available. Statements are available for the last 6 months.`,
      hinglish: `${mn.en} ki statement available nahi hai. Pichhle 6 mahine ki statements mil sakti hain.`,
      hi: `${mn.hi} का स्टेटमेंट उपलब्ध नहीं है। पिछले 6 महीनों के स्टेटमेंट मिल सकते हैं।`,
      pa: `${mn.pa} ਦੀ ਸਟੇਟਮੈਂਟ ਉਪਲਬਧ ਨਹੀਂ ਹੈ। ਪਿਛਲੇ 6 ਮਹੀਨਿਆਂ ਦੀਆਂ ਸਟੇਟਮੈਂਟਾਂ ਮਿਲ ਸਕਦੀਆਂ ਹਨ।`,
    }), trace, engine, { ui: [{ type: "navigate", screen: "statements" }] });
  }
}

function transferFlow(session: bank.Session, ctx: Ctx, lang: Lang, e: Entities, trace: TraceStep[], auth: string, engine: string, prefix: L4 | null = null): AssistantReply {
  const bens = bank.list_beneficiaries(session);
  const list = bens.map((b) => `${b.name} (${b.relation})`).join(", ");
  const ben = bens.find((b) => b.id === e.beneficiaryId);
  ctx.lastIntent = "initiate_transfer";
  if (!ben && e.recipientRaw) {
    ctx.awaiting = { intent: "initiate_transfer", entities: { amount: e.amount } };
    trace.push({ stage: "Clarification", detail: `“${e.recipientRaw}” is not a saved beneficiary` });
    return build(ctx, lang, join(prefix, {
      en: `I couldn't find “${e.recipientRaw}” in your saved beneficiaries. For your safety I can only send money to saved beneficiaries: ${list}. Who should receive it?`,
      hinglish: `“${e.recipientRaw}” aapke saved beneficiaries mein nahi mila. Suraksha ke liye sirf saved beneficiaries ko paise bheje ja sakte hain: ${list}. Kise bhejna hai?`,
      hi: `“${e.recipientRaw}” आपके सेव किए गए लाभार्थियों में नहीं मिला। सुरक्षा के लिए केवल सेव किए गए लाभार्थियों को पैसे भेजे जा सकते हैं: ${list}। किसे भेजना है?`,
      pa: `“${e.recipientRaw}” ਤੁਹਾਡੇ ਸੇਵ ਕੀਤੇ ਲਾਭਪਾਤਰੀਆਂ ਵਿੱਚ ਨਹੀਂ ਮਿਲਿਆ। ਸੁਰੱਖਿਆ ਲਈ ਸਿਰਫ਼ ਸੇਵ ਕੀਤੇ ਲਾਭਪਾਤਰੀਆਂ ਨੂੰ ਪੈਸੇ ਭੇਜੇ ਜਾ ਸਕਦੇ ਹਨ: ${list}। ਕਿਸ ਨੂੰ ਭੇਜਣੇ ਹਨ?`,
    }), trace, engine);
  }
  if (!ben) {
    ctx.awaiting = { intent: "initiate_transfer", entities: { amount: e.amount } };
    trace.push({ stage: "Clarification", detail: "Recipient missing — asking instead of guessing" });
    const amt = e.amount != null ? inr(e.amount) + " " : "";
    return build(ctx, lang, join(prefix, {
      en: `Who should I send ${amt || "the money "}to? Your saved beneficiaries are: ${list}.`,
      hinglish: `${amt ? amt : "Paise "}kise bhejne hain? Aapke saved beneficiaries: ${list}.`,
      hi: `${amt ? amt : "पैसे "}किसे भेजने हैं? आपके सेव किए गए लाभार्थी: ${list}।`,
      pa: `${amt ? amt : "ਪੈਸੇ "}ਕਿਸ ਨੂੰ ਭੇਜਣੇ ਹਨ? ਤੁਹਾਡੇ ਸੇਵ ਕੀਤੇ ਲਾਭਪਾਤਰੀ: ${list}।`,
    }), trace, engine);
  }
  if (e.amount == null) {
    ctx.awaiting = { intent: "initiate_transfer", entities: { beneficiaryId: ben.id } };
    trace.push({ stage: "Clarification", detail: "Amount missing — asking instead of guessing" });
    return build(ctx, lang, join(prefix, {
      en: `How much would you like to send to ${ben.name}?`,
      hinglish: `${ben.name} ko kitne paise bhejne hain?`,
      hi: `${ben.name} को कितने पैसे भेजने हैं?`,
      pa: `${ben.name} ਨੂੰ ਕਿੰਨੇ ਪੈਸੇ ਭੇਜਣੇ ਹਨ?`,
    }), trace, engine);
  }
  trace.push({ stage: "Function call", detail: fnCall("initiate_transfer", { customer_id: session.customerId, recipient: ben.id, amount: e.amount }) + " → validate only" });
  trace.push({ stage: "API gateway", detail: auth, ok: true });
  try {
    const v = bank.validate_transfer(session, ben.id, e.amount);
    const p = newPending(ctx, "transfer", { beneficiaryId: ben.id, amount: e.amount });
    trace.push({ stage: "Safety", detail: `Sensitive action → awaiting explicit confirmation (${p.id}). Nothing has been sent.` });
    const who = `${ben.name} (${ben.bank} ${ben.accountMasked})`;
    return build(ctx, lang, join(prefix, {
      en: `Please confirm: send ${inr(e.amount)} to ${who} from your savings account. Say “yes” to confirm or “no” to cancel.`,
      hinglish: `Confirm kijiye: ${who} ko ${inr(e.amount)} bhejne hain. “Haan” bolkar confirm karein ya “nahi” bolkar cancel karein.`,
      hi: `कृपया पुष्टि करें: ${who} को ${inr(e.amount)} भेजने हैं। पुष्टि के लिए “हाँ” कहें या रद्द करने के लिए “नहीं”।`,
      pa: `ਕਿਰਪਾ ਕਰਕੇ ਪੁਸ਼ਟੀ ਕਰੋ: ${who} ਨੂੰ ${inr(e.amount)} ਭੇਜਣੇ ਹਨ। ਪੁਸ਼ਟੀ ਲਈ “ਹਾਂ” ਕਹੋ ਜਾਂ ਰੱਦ ਕਰਨ ਲਈ “ਨਹੀਂ”।`,
    }), trace, engine, {
      pendingId: p.id,
      visual: { kind: "confirm", pendingId: p.id, title: "Confirm transfer", rows: [{ label: "To", value: who }, { label: "Amount", value: inr(e.amount) }, { label: "From", value: `Savings ${v.from}` }, { label: "Mode", value: "IMPS (simulated)" }], status: "pending" },
    });
  } catch (err) {
    const ge = err as bank.GatewayError;
    trace.push({ stage: "API gateway", detail: `Rejected: ${ge.message}`, ok: false });
    const why: L4 = ge.code === "FUNDS"
      ? { en: "your balance is not enough", hinglish: "balance kaafi nahi hai", hi: "बैलेंस पर्याप्त नहीं है", pa: "ਬਕਾਇਆ ਕਾਫ਼ੀ ਨਹੀਂ ਹੈ" }
      : { en: `the per-transfer limit is ${inr(bank.TRANSFER_LIMIT)}`, hinglish: `ek transfer ki limit ${inr(bank.TRANSFER_LIMIT)} hai`, hi: `एक ट्रांसफर की सीमा ${inr(bank.TRANSFER_LIMIT)} है`, pa: `ਇੱਕ ਟ੍ਰਾਂਸਫਰ ਦੀ ਸੀਮਾ ${inr(bank.TRANSFER_LIMIT)} ਹੈ` };
    return build(ctx, lang, join(prefix, {
      en: `I can't send ${inr(e.amount)}: ${why.en}. Nothing was sent.`,
      hinglish: `${inr(e.amount)} nahi bheje ja sakte: ${why.hinglish}. Kuch nahi bheja gaya.`,
      hi: `${inr(e.amount)} नहीं भेजे जा सकते: ${why.hi}। कुछ नहीं भेजा गया।`,
      pa: `${inr(e.amount)} ਨਹੀਂ ਭੇਜੇ ਜਾ ਸਕਦੇ: ${why.pa}। ਕੁਝ ਨਹੀਂ ਭੇਜਿਆ ਗਿਆ।`,
    }), trace, engine);
  }
}

function blockCardFlow(session: bank.Session, ctx: Ctx, lang: Lang, e: Entities, trace: TraceStep[], auth: string, engine: string, prefix: L4 | null = null): AssistantReply {
  const cards = bank.list_cards(session);
  ctx.lastIntent = "block_card";
  let candidates = cards;
  if (e.cardLast4) candidates = cards.filter((c) => c.last4 === e.cardLast4);
  else if (e.cardKind) candidates = cards.filter((c) => c.kind === e.cardKind);
  if (candidates.length !== 1) {
    const opts = (candidates.length ? candidates : cards);
    ctx.awaiting = { intent: "block_card", entities: {} };
    trace.push({ stage: "Clarification", detail: "Card is ambiguous — asking which one instead of guessing" });
    const l = opts.map(cardLabel);
    const or = (k: keyof L4, w: string) => l.map((x) => x[k]).join(` ${w} `);
    return build(ctx, lang, join(prefix, {
      en: `Which card should I block — your ${or("en", "or your")}?`,
      hinglish: `Kaunsa card block karna hai — ${or("hinglish", "ya")}?`,
      hi: `कौन सा कार्ड ब्लॉक करना है — ${or("hi", "या")}?`,
      pa: `ਕਿਹੜਾ ਕਾਰਡ ਬਲਾਕ ਕਰਨਾ ਹੈ — ${or("pa", "ਜਾਂ")}?`,
    }), trace, engine);
  }
  const card = candidates[0];
  const cl = cardLabel(card);
  trace.push({ stage: "Card identified", detail: `${card.name} •••• ${card.last4} (${card.status})` });
  if (card.status === "blocked") {
    return build(ctx, lang, join(prefix, { en: `Your ${cl.en} is already blocked.`, hinglish: `Aapka ${cl.hinglish} pehle se block hai.`, hi: `आपका ${cl.hi} पहले से ब्लॉक है।`, pa: `ਤੁਹਾਡਾ ${cl.pa} ਪਹਿਲਾਂ ਹੀ ਬਲਾਕ ਹੈ।` }), trace, engine, { ui: [{ type: "navigate", screen: "cards" }] });
  }
  trace.push({ stage: "Function call", detail: fnCall("block_card", { customer_id: session.customerId, card_id: card.id }) + " → held for confirmation" });
  trace.push({ stage: "API gateway", detail: auth, ok: true });
  const p = newPending(ctx, "block_card", { cardId: card.id });
  trace.push({ stage: "Safety", detail: `Consequences explained · awaiting explicit confirmation (${p.id}). Card is still active.` });
  return build(ctx, lang, join(prefix, {
    en: `You're about to block your ${cl.en}. Once blocked, it can't be used for ATM withdrawals, shop payments or online purchases, and auto-debits set up on this card will fail. You can request a replacement from the Cards screen. Should I block it? Say yes or no.`,
    hinglish: `Aap apna ${cl.hinglish} block karne wale hain. Block hone ke baad is card se ATM withdrawal, dukaan par payment ya online payment nahi ho payega, aur is card ke auto-debit fail ho jayenge. Naya card Cards screen se mangwa sakte hain. Kya ise block kar diya jaye? Haan ya nahi boliye.`,
    hi: `आप अपना ${cl.hi} ब्लॉक करने वाले हैं। ब्लॉक होने के बाद इससे एटीएम निकासी, दुकान पर भुगतान या ऑनलाइन भुगतान नहीं हो पाएगा, और इस कार्ड के ऑटो-डेबिट फेल हो जाएंगे। नया कार्ड, कार्ड स्क्रीन से मंगवा सकते हैं। क्या इसे ब्लॉक कर दिया जाए? हाँ या नहीं कहें।`,
    pa: `ਤੁਸੀਂ ਆਪਣਾ ${cl.pa} ਬਲਾਕ ਕਰਨ ਜਾ ਰਹੇ ਹੋ। ਬਲਾਕ ਹੋਣ ਤੋਂ ਬਾਅਦ ਇਸ ਨਾਲ ਏਟੀਐਮ ਤੋਂ ਪੈਸੇ ਕਢਵਾਉਣਾ, ਦੁਕਾਨ ਉੱਤੇ ਭੁਗਤਾਨ ਜਾਂ ਆਨਲਾਈਨ ਭੁਗਤਾਨ ਨਹੀਂ ਹੋ ਸਕੇਗਾ, ਅਤੇ ਇਸ ਕਾਰਡ ਦੇ ਆਟੋ-ਡੈਬਿਟ ਫੇਲ੍ਹ ਹੋ ਜਾਣਗੇ। ਨਵਾਂ ਕਾਰਡ ਕਾਰਡ ਸਕ੍ਰੀਨ ਤੋਂ ਮੰਗਵਾ ਸਕਦੇ ਹੋ। ਕੀ ਇਸਨੂੰ ਬਲਾਕ ਕਰ ਦਿੱਤਾ ਜਾਵੇ? ਹਾਂ ਜਾਂ ਨਹੀਂ ਕਹੋ।`,
  }), trace, engine, {
    pendingId: p.id,
    visual: {
      kind: "confirm", pendingId: p.id, title: "Block this card?",
      rows: [{ label: "Card", value: `${card.name} •••• ${card.last4}` }, { label: "Network", value: card.network }, { label: "Current status", value: "Active" }],
      warning: "ATM, shop, online payments and auto-debits on this card will stop. A replacement can be requested later.",
      status: "pending",
    },
  });
}

function executePending(session: bank.Session, ctx: Ctx, lang: Lang, trace: TraceStep[], auth: string): AssistantReply {
  const p = ctx.pending!;
  ctx.pending = undefined; // single use: a repeat or double-tap can never run it twice
  const resolved = { resolvedPendingId: p.id };
  trace.push({ stage: "API gateway", detail: auth + " · explicit confirmation received", ok: true });
  try {
    if (p.kind === "transfer") {
      trace.push({ stage: "Function call", detail: fnCall("initiate_transfer", { customer_id: session.customerId, recipient: String(p.params.beneficiaryId), amount: Number(p.params.amount) }) + " → execute" });
      const r = bank.execute_transfer(session, String(p.params.beneficiaryId), Number(p.params.amount));
      trace.push({ stage: "Mock DB result", detail: `Transfer recorded · ref ${r.reference} · new balance ${inr(r.newBalance, true)}` });
      return build(ctx, lang, {
        en: `Done. ${inr(r.amount)} sent to ${r.beneficiary.name} (simulated). Reference ${r.reference}. Your new balance is ${inr(r.newBalance, true)}.`,
        hinglish: `Ho gaya. ${r.beneficiary.name} ko ${inr(r.amount)} bhej diye gaye (simulated). Reference ${r.reference}. Naya balance ${inr(r.newBalance, true)} hai.`,
        hi: `हो गया। ${r.beneficiary.name} को ${inr(r.amount)} भेज दिए गए (सिम्युलेटेड)। रेफ़रेंस ${r.reference}। नया बैलेंस ${inr(r.newBalance, true)} है।`,
        pa: `ਹੋ ਗਿਆ। ${r.beneficiary.name} ਨੂੰ ${inr(r.amount)} ਭੇਜ ਦਿੱਤੇ ਗਏ (ਸਿਮੂਲੇਟਡ)। ਰੈਫਰੈਂਸ ${r.reference}। ਨਵਾਂ ਬਕਾਇਆ ${inr(r.newBalance, true)} ਹੈ।`,
      }, trace, "Deterministic confirmation", {
        ...resolved, ui: [{ type: "refresh" }],
        visual: { kind: "receipt", title: "Transfer successful (simulated)", rows: [{ label: "Reference", value: r.reference }, { label: "To", value: r.beneficiary.name }, { label: "Amount", value: inr(r.amount) }, { label: "New balance", value: inr(r.newBalance, true) }] },
      });
    }
    if (p.kind === "block_card") {
      trace.push({ stage: "Function call", detail: fnCall("block_card", { customer_id: session.customerId, card_id: String(p.params.cardId) }) + " → execute" });
      const r = bank.execute_block_card(session, String(p.params.cardId));
      trace.push({ stage: "Mock DB result", detail: `Card status → ${r.card.status} · ref ${r.reference}` });
      const cl = cardLabel(r.card);
      return build(ctx, lang, {
        en: `Your ${cl.en} is now blocked (simulated). Reference ${r.reference}. No new payments or withdrawals will be allowed on it.`,
        hinglish: `Aapka ${cl.hinglish} ab block ho gaya hai (simulated). Reference ${r.reference}. Is par ab koi naya payment ya withdrawal nahi hoga.`,
        hi: `आपका ${cl.hi} अब ब्लॉक हो गया है (सिम्युलेटेड)। रेफ़रेंस ${r.reference}। इस पर अब कोई नया भुगतान या निकासी नहीं होगी।`,
        pa: `ਤੁਹਾਡਾ ${cl.pa} ਹੁਣ ਬਲਾਕ ਹੋ ਗਿਆ ਹੈ (ਸਿਮੂਲੇਟਡ)। ਰੈਫਰੈਂਸ ${r.reference}। ਇਸ ਉੱਤੇ ਹੁਣ ਕੋਈ ਨਵਾਂ ਭੁਗਤਾਨ ਜਾਂ ਨਿਕਾਸੀ ਨਹੀਂ ਹੋਵੇਗੀ।`,
      }, trace, "Deterministic confirmation", {
        ...resolved, ui: [{ type: "refresh" }, { type: "navigate", screen: "cards" }],
        visual: { kind: "receipt", title: "Card blocked (simulated)", rows: [{ label: "Reference", value: r.reference }, { label: "Card", value: `${r.card.name} •••• ${r.card.last4}` }, { label: "Status", value: "Blocked" }] },
      });
    }
    // support handoff
    ctx.lastIntent = "support";
    const userTurns = ctx.history.filter((h) => h.role === "user").map((h) => h.text).slice(-6);
    const summary = `Customer ${bank.getProfile(session).name} (${session.customerId}) asked BankVoice for help. Recent requests: ${userTurns.map((u) => `“${u}”`).join("; ")}. Conversation language: ${LANG_NAME[ctx.lang]}.`;
    const tk = bank.create_support_ticket(session, summary, ctx.history.map((h) => `${h.role}: ${h.text}`));
    trace.push({ stage: "Mock DB result", detail: `Support request ${tk.id} created with conversation summary` });
    return build(ctx, lang, {
      en: `Support request ${tk.id} created (simulated) with a summary of our conversation. In this demo no real representative is contacted.`,
      hinglish: `Support request ${tk.id} ban gayi hai (simulated), baatcheet ki summary ke saath. Is demo mein kisi asli representative ko contact nahi kiya gaya.`,
      hi: `सपोर्ट अनुरोध ${tk.id} बना दिया गया है (सिम्युलेटेड), बातचीत के सारांश के साथ। इस डेमो में किसी असली प्रतिनिधि से संपर्क नहीं किया गया।`,
      pa: `ਸਪੋਰਟ ਬੇਨਤੀ ${tk.id} ਬਣ ਗਈ ਹੈ (ਸਿਮੂਲੇਟਡ), ਗੱਲਬਾਤ ਦੇ ਸਾਰ ਨਾਲ। ਇਸ ਡੈਮੋ ਵਿੱਚ ਕਿਸੇ ਅਸਲੀ ਪ੍ਰਤੀਨਿਧੀ ਨਾਲ ਸੰਪਰਕ ਨਹੀਂ ਕੀਤਾ ਗਿਆ।`,
    }, trace, "Deterministic confirmation", {
      ...resolved, ui: [{ type: "refresh" }],
      visual: { kind: "receipt", title: `Support request ${tk.id} (simulated)`, rows: [{ label: "Summary", value: summary }] },
    });
  } catch (err) {
    trace.push({ stage: "API gateway", detail: `Rejected: ${(err as Error).message}`, ok: false });
    return build(ctx, lang, T.error, trace, "Deterministic confirmation", resolved);
  }
}

function cancelPending(ctx: Ctx, lang: Lang, trace: TraceStep[]): AssistantReply {
  const id = ctx.pending?.id;
  ctx.pending = undefined;
  ctx.awaiting = undefined;
  trace.push({ stage: "Safety", detail: "Pending action cancelled — nothing executed" });
  return build(ctx, lang, T.cancelled, trace, "Deterministic confirmation", { resolvedPendingId: id, resolvedStatus: "cancelled" });
}
