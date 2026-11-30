"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AssistantReply, CATEGORY_META, Card, Category, MONTHS, SCREEN_META, Screen, Txn, TxnFilters, UiAction, Visual,
  addDays, daysInMonth, inr, prettyDate, todayISO,
} from "@/lib/shared";

type Phase = "idle" | "listening" | "processing" | "responding";
type Msg = { id: string; role: "user" | "assistant"; text: string; reply?: AssistantReply; status?: "done" | "cancelled" };
interface Overview {
  profile: { name: string; firstName: string; account: string; accountType: string; branch: string };
  balance: { available: number; account: string };
  recent: Txn[];
  spending: { total: number; previousTotal: number; byCategory: { category: Category; amount: number }[] };
  cards: Card[];
  beneficiaries: { id: string; name: string; relation: string; accountMasked: string }[];
  tickets: { id: string; createdAt: string; summary: string; status: string }[];
  ai: { llm: boolean; model: string; status?: string };
}
interface Settings { rate: number; simple: boolean; large: boolean; contrast: boolean; micLang: string }

const uid = () => Math.random().toString(36).slice(2);
const SUGGESTIONS = [
  "Mera is month groceries pe kitna kharcha hua?",
  "Te pichhle mahine kinne paise kharch kite?",
  "Actually, show me all transactions above ₹1,000",
  "Mera debit card block kar do",
  "Haan, block kar do",
  "What's my balance?",
  "Amit ko 2000 bhej do",
  "पिछले महीने का स्टेटमेंट दिखाओ",
  "Thoda dheere bolo",
  "I want to talk to a human",
];
const MIC_LANGS = [
  { v: "hi-IN", l: "हिन्दी / Hinglish" },
  { v: "en-IN", l: "English (India)" },
  { v: "pa-IN", l: "ਪੰਜਾਬੀ" },
];
const PHASE_LABEL: Record<Phase, string> = { idle: "IDLE · Tap the mic to speak", listening: "LISTENING…", processing: "PROCESSING…", responding: "RESPONDING · tap mic to interrupt" };

export default function BankApp() {
  const [ov, setOv] = useState<Overview | null>(null);
  const [screen, setScreen] = useState<Screen>("dashboard");
  const [filters, setFilters] = useState<TxnFilters>({});
  const [txns, setTxns] = useState<{ items: Txn[]; count: number; totalDebit: number; totalCredit: number } | null>(null);
  const [months, setMonths] = useState<{ month: number; year: number }[]>([]);
  const [stmtSel, setStmtSel] = useState<{ month: number; year: number } | null>(null);
  const [stmt, setStmt] = useState<{ items: Txn[]; opening: number; closing: number; credits: number; debits: number; month: number; year: number; account: string; name: string; partial: boolean } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [settings, setSettings] = useState<Settings>({ rate: 1, simple: false, large: false, contrast: false, micLang: "hi-IN" });
  const [phase, setPhase] = useState<Phase>("idle");
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [interim, setInterim] = useState("");
  const [input, setInput] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [highlightCard, setHighlightCard] = useState(false);
  const recRef = useRef<{ abort: () => void; start: () => void } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastRef = useRef<AssistantReply | null>(null);
  const settingsRef = useRef(settings);
  const listRef = useRef<HTMLDivElement>(null);
  settingsRef.current = settings;

  // ---------- data ----------
  const loadOverview = useCallback(async () => {
    const r = await fetch("/api/bank?op=overview");
    if (r.status === 401) { window.location.href = "/"; return; }
    setOv(await r.json());
  }, []);
  useEffect(() => {
    loadOverview();
    fetch("/api/bank?op=statements").then((r) => r.json()).then((d) => d.months && setMonths(d.months));
    try {
      const s = localStorage.getItem("bv-settings");
      if (s) setSettings((x) => ({ ...x, ...JSON.parse(s) }));
    } catch {}
    window.speechSynthesis?.getVoices();
  }, [loadOverview]);
  useEffect(() => {
    try { localStorage.setItem("bv-settings", JSON.stringify(settings)); } catch {}
    document.body.classList.toggle("large-text", settings.large);
    document.body.classList.toggle("high-contrast", settings.contrast);
  }, [settings]);
  useEffect(() => {
    const q = new URLSearchParams({ op: "transactions" });
    if (filters.start) q.set("start", filters.start);
    if (filters.end) q.set("end", filters.end);
    if (filters.category) q.set("category", filters.category);
    if (filters.minAmount != null) q.set("min", String(filters.minAmount));
    if (filters.maxAmount != null) q.set("max", String(filters.maxAmount));
    if (filters.type) q.set("type", filters.type);
    fetch("/api/bank?" + q).then((r) => r.json()).then((d) => d.items && setTxns(d));
  }, [filters, refreshKey]);
  useEffect(() => {
    if (!stmtSel) return;
    fetch(`/api/bank?op=statement&month=${stmtSel.month}&year=${stmtSel.year}`).then((r) => r.json()).then((d) => d.items && setStmt(d));
  }, [stmtSel, refreshKey]);
  useEffect(() => { listRef.current?.scrollTo({ top: 1e6, behavior: "smooth" }); }, [msgs, interim]);

  // ---------- speech output ----------
  const speak = useCallback((r: AssistantReply) => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) { setPhase("idle"); return; }
    synth.cancel();
    const voices = synth.getVoices();
    const norm = (l: string) => l.replace("_", "-").toLowerCase();
    let text = r.speech;
    let lang = r.speechLang;
    let voice = voices.find((v) => norm(v.lang) === norm(lang)) || voices.find((v) => norm(v.lang).startsWith(lang.slice(0, 2)));
    if (!voice && lang === "pa-IN" && r.speechFallback) {
      text = r.speechFallback;
      lang = "hi-IN";
      voice = voices.find((v) => norm(v.lang) === "hi-in") || voices.find((v) => norm(v.lang).startsWith("hi"));
    }
    if (!voice && lang.startsWith("en")) voice = voices.find((v) => norm(v.lang).startsWith("en"));
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = settingsRef.current.rate;
    u.onend = () => setPhase((p) => (p === "responding" ? "idle" : p));
    u.onerror = () => setPhase((p) => (p === "responding" ? "idle" : p));
    setPhase("responding");
    setTimeout(() => synth.speak(u), 60);
  }, []);

  const stopAll = useCallback(() => {
    window.speechSynthesis?.cancel();
    recRef.current?.abort();
    abortRef.current?.abort();
    setInterim("");
    setPhase("idle");
  }, []);

  // ---------- applying assistant actions to the real UI ----------
  const applyUi = useCallback((a: UiAction) => {
    switch (a.type) {
      case "navigate": setScreen(a.screen); if (a.screen === "cards") { setHighlightCard(true); setTimeout(() => setHighlightCard(false), 2500); } break;
      case "set_txn_filters": setFilters(a.filters); break;
      case "open_statement": setStmtSel({ month: a.month, year: a.year }); break;
      case "refresh": loadOverview(); setRefreshKey((k) => k + 1); break;
      case "set_rate": setSettings((s) => ({ ...s, rate: a.rate })); settingsRef.current = { ...settingsRef.current, rate: a.rate }; break;
      case "set_simple": setSettings((s) => ({ ...s, simple: a.on })); break;
    }
  }, [loadOverview]);

  const onReply = useCallback((r: AssistantReply) => {
    setMsgs((m) => {
      let mm = m;
      if (r.resolvedPendingId) {
        mm = mm.map((x) => (x.reply?.visual?.kind === "confirm" && x.reply.visual.pendingId === r.resolvedPendingId ? { ...x, status: r.resolvedStatus ?? "done" } : x));
      }
      return [...mm, { id: uid(), role: "assistant", text: r.text, reply: r }];
    });
    r.ui.forEach(applyUi);
    lastRef.current = r;
    speak(r);
  }, [applyUi, speak]);

  const post = useCallback(async (body: Record<string, unknown>, userText?: string) => {
    window.speechSynthesis?.cancel(); // interruption: a new request always silences the previous answer
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    if (userText) setMsgs((m) => [...m, { id: uid(), role: "user", text: userText }]);
    setPhase("processing");
    setNotice(null);
    try {
      const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: ac.signal });
      if (res.status === 401) { window.location.href = "/"; return; }
      if (!res.ok) throw new Error("Server error " + res.status);
      onReply(await res.json());
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setMsgs((m) => [...m, { id: uid(), role: "assistant", text: "Sorry — I couldn't reach the server. No action was taken. Please try again." }]);
      setPhase("idle");
    }
  }, [onReply]);

  const send = useCallback((text: string, source: "voice" | "text") => {
    if (!text.trim()) return;
    post({ text, source }, text);
  }, [post]);

  // ---------- speech input ----------
  const listen = useCallback(() => {
    window.speechSynthesis?.cancel(); // barge-in: stop speaking immediately
    abortRef.current?.abort();
    const w = window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setPhase("idle");
      setNotice("Voice input isn't supported in this browser. Please type your request below (Chrome or Edge recommended for voice).");
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rec = new SR() as any;
    rec.lang = settingsRef.current.micLang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    let finalText = "";
    rec.onresult = (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => {
      let partial = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript; else partial += res[0].transcript;
      }
      setInterim(finalText + partial);
    };
    rec.onerror = (e: { error: string }) => {
      const m: Record<string, string> = {
        "not-allowed": "Microphone access is blocked. Allow the microphone in your browser, or type your request below.",
        "service-not-allowed": "Microphone access is blocked. Allow the microphone in your browser, or type your request below.",
        "no-speech": "I didn't hear anything. Tap the mic and try again, or type below.",
        "network": "The speech service is unreachable (it needs internet). Please type your request.",
        "language-not-supported": "This browser can't recognise that language. Try हिन्दी / English, or type.",
        "audio-capture": "No microphone was found. Please type your request.",
      };
      if (e.error !== "aborted") setNotice(m[e.error] ?? `Voice error: ${e.error}. You can type instead.`);
    };
    rec.onend = () => {
      setInterim("");
      if (finalText.trim()) send(finalText.trim(), "voice");
      else setPhase((p) => (p === "listening" ? "idle" : p));
    };
    recRef.current = rec;
    setNotice(null);
    setInterim("");
    setPhase("listening");
    try { rec.start(); } catch { setPhase("idle"); }
  }, [send]);

  const micPress = () => {
    if (phase === "listening") { recRef.current?.abort(); setPhase("idle"); return; }
    setSheet(true);
    listen();
  };

  const repeat = () => {
    if (lastRef.current) speak(lastRef.current); // client-side replay only — never re-runs an action
  };

  const logout = async () => { await fetch("/api/auth", { method: "DELETE" }); window.location.href = "/"; };

  if (!ov) return <div className="flex min-h-screen items-center justify-center text-xl">Loading BankVoice…</div>;

  // ---------- screens ----------
  const nav: Screen[] = ["dashboard", "transactions", "statements", "cards", "settings"];

  return (
    <div className="min-h-screen pb-28 lg:pb-6">
      <header className="sticky top-0 z-30 bg-[#0b1f3a] text-white shadow">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400 text-xl text-[#0b1f3a]">🎙️</div>
          <div className="mr-auto">
            <div className="text-lg font-bold leading-tight">BankVoice</div>
            <div className="text-xs text-blue-200">Voice layer for BankVoice Demo Bank</div>
          </div>
          <span className="hidden rounded-full bg-amber-400/20 px-3 py-1 text-xs font-semibold text-amber-200 ring-1 ring-amber-300/40 sm:inline">SIMULATED · fictional data</span>
          <button onClick={logout} className="rounded-lg px-3 py-2 text-sm text-blue-100 hover:bg-white/10">Log out</button>
        </div>
        <nav className="mx-auto hidden max-w-7xl gap-1 px-4 pb-2 lg:flex" aria-label="Main">
          {nav.map((s) => (
            <button key={s} onClick={() => setScreen(s)} aria-current={screen === s}
              className={`rounded-lg px-4 py-2 text-base font-medium ${screen === s ? "bg-white text-[#0b1f3a]" : "text-blue-100 hover:bg-white/10"}`}>
              {SCREEN_META[s].icon} {SCREEN_META[s].en}
            </button>
          ))}
        </nav>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-5 lg:grid-cols-[1fr_440px]">
        <main className="min-w-0">
          {screen === "dashboard" && <Dashboard ov={ov} go={setScreen} onAsk={(t) => { setSheet(true); send(t, "text"); }} />}
          {screen === "transactions" && <Transactions txns={txns} filters={filters} setFilters={setFilters} />}
          {screen === "statements" && <Statements months={months} sel={stmtSel} setSel={setStmtSel} stmt={stmt} />}
          {screen === "cards" && <Cards cards={ov.cards} highlight={highlightCard} onChange={() => { loadOverview(); }} />}
          {screen === "settings" && <SettingsScreen settings={settings} setSettings={setSettings} ov={ov} onReset={async () => { await fetch("/api/bank", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "reset" }) }); setMsgs([]); setFilters({}); loadOverview(); setRefreshKey((k) => k + 1); }} />}
        </main>

        {/* Assistant: sidebar on desktop, bottom sheet on mobile */}
        <aside className={`${sheet ? "flex" : "hidden"} fixed inset-x-0 bottom-0 top-14 z-40 flex-col rounded-t-3xl bg-white shadow-2xl lg:sticky lg:top-28 lg:z-auto lg:flex lg:h-[calc(100vh-8.5rem)] lg:rounded-3xl lg:ring-1 lg:ring-slate-200`} aria-label="Voice assistant">
          <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
            <div className="mr-auto">
              <div className="font-bold">Voice assistant</div>
              <div className="muted text-xs text-slate-500">AI: {ov.ai.llm ? `Gemini ${ov.ai.model} (${ov.ai.status})` : ov.ai.status ?? "offline rule engine"} · STT/TTS: browser</div>
            </div>
            <label className="sr-only" htmlFor="rate">Speech speed</label>
            <select id="rate" value={settings.rate} onChange={(e) => setSettings((s) => ({ ...s, rate: Number(e.target.value) }))} className="rounded-lg border border-slate-200 px-2 py-1 text-sm" title="Speech speed">
              {[0.6, 0.8, 1, 1.2, 1.4].map((r) => <option key={r} value={r}>{r}× speed</option>)}
            </select>
            <button onClick={() => setSheet(false)} className="rounded-lg px-2 py-1 text-xl lg:hidden" aria-label="Close assistant">✕</button>
          </div>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
            {msgs.length === 0 && (
              <div className="rounded-2xl bg-teal-50 p-4 text-teal-900">
                <div className="font-semibold">Sat Sri Akal, {ov.profile.firstName} ji 🙏</div>
                <p className="mt-1 text-sm">Speak or type in English, हिन्दी, Hinglish or ਪੰਜਾਬੀ. Try one of these:</p>
              </div>
            )}
            {msgs.map((m) => <Bubble key={m.id} m={m} onConfirm={(id, a) => post({ action: a, pendingId: id })} />)}
            {interim && <div className="ml-auto max-w-[85%] rounded-2xl bg-amber-50 px-4 py-2 italic text-amber-900 ring-1 ring-amber-200">{interim}…</div>}
            {phase === "processing" && <div className="muted text-sm text-slate-500">Thinking…</div>}
          </div>

          <div className="border-t border-slate-100 px-4 pb-4 pt-3">
            {notice && <div role="alert" className="mb-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">{notice}</div>}
            <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => send(s, "text")} className="shrink-0 rounded-full bg-slate-100 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-200">{s}</button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <button onClick={micPress} aria-label={phase === "listening" ? "Stop listening" : "Speak"}
                className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-full text-3xl text-white shadow-lg transition ${phase === "listening" ? "mic-listening bg-amber-500" : phase === "responding" ? "bg-teal-600" : phase === "processing" ? "bg-slate-500" : "bg-[#0b1f3a] hover:bg-[#13305a]"}`}>
                {phase === "responding" ? <span className="wave text-white" aria-hidden><span /><span /><span /><span /></span> : "🎤"}
              </button>
              <div className="min-w-0 flex-1">
                <div className={`text-sm font-bold tracking-wide ${phase === "listening" ? "text-amber-600" : phase === "responding" ? "text-teal-700" : phase === "processing" ? "text-slate-600" : "text-slate-500"}`}>{PHASE_LABEL[phase]}</div>
                <div className="mt-1 flex flex-wrap gap-2">
                  <button onClick={stopAll} className="rounded-lg bg-rose-50 px-3 py-1.5 text-sm font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100">■ Stop</button>
                  <button onClick={repeat} disabled={!lastRef.current} className="rounded-lg bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100 disabled:opacity-40">↻ Repeat</button>
                  <select value={settings.micLang} onChange={(e) => setSettings((s) => ({ ...s, micLang: e.target.value }))} className="rounded-lg border border-slate-200 px-2 py-1 text-sm" aria-label="Microphone language">
                    {MIC_LANGS.map((l) => <option key={l.v} value={l.v}>🎙 {l.l}</option>)}
                  </select>
                </div>
              </div>
            </div>
            <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); send(input, "text"); setInput(""); }}>
              <label htmlFor="ask" className="sr-only">Type your request</label>
              <input id="ask" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Or type here… (any language)"
                className="min-w-0 flex-1 rounded-xl border border-slate-300 px-4 py-2.5 focus:outline-none focus:ring-4 focus:ring-teal-100" />
              <button className="rounded-xl bg-teal-700 px-4 font-semibold text-white hover:bg-teal-800">Send</button>
            </form>
          </div>
        </aside>
      </div>

      {/* Mobile bottom navigation with a prominent mic */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-end justify-around border-t border-slate-200 bg-white px-2 pb-3 pt-2 lg:hidden" aria-label="Main mobile">
        {nav.slice(0, 2).map((s) => <NavBtn key={s} s={s} active={screen === s} onClick={() => { setScreen(s); setSheet(false); }} />)}
        <button onClick={micPress} aria-label="Speak to BankVoice" className={`-mt-8 flex h-16 w-16 items-center justify-center rounded-full text-3xl text-white shadow-xl ${phase === "listening" ? "mic-listening bg-amber-500" : "bg-[#0b1f3a]"}`}>🎤</button>
        {nav.slice(3, 5).map((s) => <NavBtn key={s} s={s} active={screen === s} onClick={() => { setScreen(s); setSheet(false); }} />)}
      </nav>
    </div>
  );
}

function NavBtn({ s, active, onClick }: { s: Screen; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`flex flex-col items-center rounded-lg px-3 py-1 text-xs ${active ? "font-bold text-teal-800" : "text-slate-600"}`}>
      <span className="text-xl">{SCREEN_META[s].icon}</span>{SCREEN_META[s].en}
    </button>
  );
}

// ---------------- chat bubble + visuals ----------------
function Bubble({ m, onConfirm }: { m: Msg; onConfirm: (id: string, a: "confirm" | "cancel") => void }) {
  if (m.role === "user") return <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-[#0b1f3a] px-4 py-2 text-white">{m.text}</div>;
  const r = m.reply;
  return (
    <div className="max-w-[95%]">
      <div className="rounded-2xl rounded-bl-md bg-slate-100 px-4 py-2.5 text-slate-900">
        {r?.repeated && <span className="mr-1 rounded bg-slate-200 px-1.5 text-xs">repeat</span>}
        {m.text}
      </div>
      {r?.visual && <VisualCard v={r.visual} status={m.status} onConfirm={onConfirm} />}
      {r && (
        <details className="mt-1 text-xs text-slate-500">
          <summary className="cursor-pointer select-none">How this was handled · {r.engine}</summary>
          <ol className="mt-1 space-y-0.5 border-l-2 border-slate-200 pl-3">
            {r.trace.map((t, i) => (
              <li key={i}><span className={`font-semibold ${t.ok === false ? "text-rose-600" : "text-slate-700"}`}>{t.stage}:</span> <span className="break-words font-mono">{t.detail}</span></li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}

function Bars({ bars, total }: { bars: { label: string; amount: number }[]; total: number }) {
  const max = Math.max(...bars.map((b) => b.amount), 1);
  return (
    <ul className="space-y-1.5">
      {bars.map((b) => (
        <li key={b.label} className="text-sm">
          <div className="flex justify-between gap-2"><span className="truncate">{b.label}</span><span className="font-semibold tabular-nums">{inr(b.amount)}</span></div>
          <div className="mt-0.5 h-2.5 rounded-full bg-slate-100" role="img" aria-label={`${b.label} ${Math.round((b.amount / (total || 1)) * 100)} percent`}>
            <div className="h-2.5 rounded-full bg-teal-600" style={{ width: `${(b.amount / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function VisualCard({ v, status, onConfirm }: { v: Visual; status?: "done" | "cancelled"; onConfirm: (id: string, a: "confirm" | "cancel") => void }) {
  const box = "mt-2 rounded-2xl bg-white p-4 ring-1 ring-slate-200";
  if (v.kind === "expense") {
    const diff = v.previous ? v.total - v.previous.total : 0;
    return (
      <div className={box}>
        <div className="flex items-baseline justify-between"><div className="font-semibold">{v.title}</div><div className="muted text-xs text-slate-500">{v.periodLabel}</div></div>
        <div className="mt-1 text-3xl font-bold tabular-nums">{inr(v.total)}</div>
        <div className="muted mb-3 text-sm text-slate-600">
          {v.count} transactions
          {v.previous && <> · <span className={diff > 0 ? "text-rose-700" : "text-emerald-700"}>{diff > 0 ? "▲" : "▼"} {inr(Math.abs(diff))}</span> vs {v.previous.label} ({inr(v.previous.total)})</>}
        </div>
        <Bars bars={v.bars} total={v.total} />
      </div>
    );
  }
  if (v.kind === "transactions") {
    return (
      <div className={box}>
        <div className="mb-2 flex justify-between font-semibold"><span>{v.count} transactions</span><span className="tabular-nums">{inr(v.total)}</span></div>
        <ul className="divide-y divide-slate-100">{v.items.map((t) => <TxnRow key={t.id} t={t} compact />)}</ul>
        {v.count > v.items.length && <div className="muted mt-1 text-xs text-slate-500">+{v.count - v.items.length} more on the Transactions screen</div>}
      </div>
    );
  }
  if (v.kind === "balance") return <div className={box}><div className="muted text-sm text-slate-500">Available balance · {v.account}</div><div className="text-3xl font-bold tabular-nums">{inr(v.amount, true)}</div></div>;
  if (v.kind === "statement") {
    return (
      <div className={box}>
        <div className="mb-2 font-semibold">{v.title}</div>
        <dl className="grid grid-cols-2 gap-2 text-sm">
          <div><dt className="muted text-slate-500">Opening</dt><dd className="font-semibold">{inr(v.opening, true)}</dd></div>
          <div><dt className="muted text-slate-500">Closing</dt><dd className="font-semibold">{inr(v.closing, true)}</dd></div>
          <div><dt className="muted text-slate-500">Money in</dt><dd className="font-semibold text-emerald-700">{inr(v.credits)}</dd></div>
          <div><dt className="muted text-slate-500">Money out</dt><dd className="font-semibold text-rose-700">{inr(v.debits)}</dd></div>
        </dl>
      </div>
    );
  }
  if (v.kind === "confirm") {
    const st = status ?? "pending";
    return (
      <div className={`${box} ring-2 ${st === "pending" ? "ring-amber-400" : "ring-slate-200"}`}>
        <div className="mb-2 font-semibold">⚠️ {v.title}</div>
        <dl className="space-y-1 text-sm">{v.rows.map((r) => <div key={r.label} className="flex justify-between gap-3"><dt className="muted text-slate-500">{r.label}</dt><dd className="text-right font-medium">{r.value}</dd></div>)}</dl>
        {v.warning && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">{v.warning}</p>}
        {st === "pending" ? (
          <div className="mt-3 flex gap-2">
            <button onClick={() => onConfirm(v.pendingId, "confirm")} className="flex-1 rounded-xl bg-teal-700 py-2.5 font-semibold text-white hover:bg-teal-800">Yes, confirm</button>
            <button onClick={() => onConfirm(v.pendingId, "cancel")} className="flex-1 rounded-xl bg-slate-100 py-2.5 font-semibold text-slate-800 hover:bg-slate-200">No, cancel</button>
          </div>
        ) : (
          <div className={`mt-3 text-sm font-semibold ${st === "done" ? "text-emerald-700" : "text-slate-500"}`}>{st === "done" ? "✓ Confirmed" : "✕ Cancelled"}</div>
        )}
      </div>
    );
  }
  return (
    <div className={`${box} ring-emerald-300`}>
      <div className="mb-2 font-semibold text-emerald-800">✓ {v.title}</div>
      <dl className="space-y-1 text-sm">{v.rows.map((r) => <div key={r.label} className="flex justify-between gap-3"><dt className="muted shrink-0 text-slate-500">{r.label}</dt><dd className="text-right font-medium">{r.value}</dd></div>)}</dl>
    </div>
  );
}

function TxnRow({ t, compact }: { t: Txn; compact?: boolean }) {
  const meta = CATEGORY_META[t.category];
  return (
    <li className={`flex items-center gap-3 ${compact ? "py-1.5 text-sm" : "py-3"}`}>
      <span className={`flex shrink-0 items-center justify-center rounded-xl bg-slate-100 ${compact ? "h-8 w-8" : "h-11 w-11 text-xl"}`} aria-hidden>{meta.icon}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium">{t.description}</div>
        <div className="muted text-xs text-slate-500">{prettyDate(t.date)} · {t.time} · {meta.en} · {t.channel}</div>
      </div>
      <div className={`shrink-0 text-right font-semibold tabular-nums ${t.type === "credit" ? "text-emerald-700" : "text-slate-900"}`}>
        {t.type === "credit" ? "+" : "−"}{inr(t.amount)}
      </div>
    </li>
  );
}

// ---------------- screens ----------------
function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="mb-5 rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-xl font-bold">{title}</h2>{right}</div>
      {children}
    </section>
  );
}

function Dashboard({ ov, go, onAsk }: { ov: Overview; go: (s: Screen) => void; onAsk: (t: string) => void }) {
  const [show, setShow] = useState(true);
  const diff = ov.spending.total - ov.spending.previousTotal;
  return (
    <div>
      <div className="mb-5 rounded-3xl bg-gradient-to-br from-[#0b1f3a] to-[#134e4a] p-6 text-white shadow-lg">
        <div className="text-blue-100">Sat Sri Akal / Namaste,</div>
        <div className="text-3xl font-bold">{ov.profile.name}</div>
        <div className="mt-4 text-sm text-blue-200">{ov.profile.accountType} · {ov.profile.account}</div>
        <div className="mt-1 flex items-center gap-3">
          <div className="text-4xl font-bold tabular-nums">{show ? inr(ov.balance.available, true) : "₹ • • • • •"}</div>
          <button onClick={() => setShow(!show)} className="rounded-lg bg-white/10 px-3 py-1 text-sm hover:bg-white/20">{show ? "Hide" : "Show"}</button>
        </div>
        <div className="text-sm text-blue-200">Available balance</div>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(["transactions", "statements", "cards", "settings"] as Screen[]).map((s) => (
          <button key={s} onClick={() => go(s)} className="rounded-2xl bg-white p-4 text-left shadow-sm ring-1 ring-slate-200 hover:ring-teal-400">
            <div className="text-2xl">{SCREEN_META[s].icon}</div>
            <div className="mt-1 font-semibold">{SCREEN_META[s].en}</div>
            <div className="muted text-xs text-slate-500">{SCREEN_META[s].hi} · {SCREEN_META[s].pa}</div>
          </button>
        ))}
      </div>

      <Section title="Spending this month" right={<span className={`text-sm font-semibold ${diff > 0 ? "text-rose-700" : "text-emerald-700"}`}>{diff > 0 ? "▲" : "▼"} {inr(Math.abs(diff))} vs last month</span>}>
        <div className="mb-3 text-3xl font-bold tabular-nums">{inr(ov.spending.total)}</div>
        <Bars total={ov.spending.total} bars={ov.spending.byCategory.slice(0, 7).map((c) => ({ label: `${CATEGORY_META[c.category].icon} ${CATEGORY_META[c.category].en}`, amount: c.amount }))} />
        <button onClick={() => onAsk("Is mahine ka total kharcha kitna hua?")} className="mt-4 rounded-full bg-teal-50 px-4 py-2 text-sm font-semibold text-teal-800 ring-1 ring-teal-200">🎤 Ask: “Is mahine ka total kharcha kitna hua?”</button>
      </Section>

      <Section title="Recent transactions" right={<button onClick={() => go("transactions")} className="text-sm font-semibold text-teal-700">View all →</button>}>
        <ul className="divide-y divide-slate-100">{ov.recent.map((t) => <TxnRow key={t.id} t={t} />)}</ul>
      </Section>
    </div>
  );
}

function Transactions({ txns, filters, setFilters }: { txns: { items: Txn[]; count: number; totalDebit: number; totalCredit: number } | null; filters: TxnFilters; setFilters: (f: TxnFilters) => void }) {
  const today = todayISO();
  const [y, m] = today.split("-").map(Number);
  const pm = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  const presets: { label: string; start?: string; end?: string }[] = [
    { label: "All time" },
    { label: "This month", start: `${y}-${String(m).padStart(2, "0")}-01`, end: today },
    { label: "Last month", start: `${pm.y}-${String(pm.m).padStart(2, "0")}-01`, end: `${pm.y}-${String(pm.m).padStart(2, "0")}-${daysInMonth(pm.y, pm.m)}` },
    { label: "Last 30 days", start: addDays(today, -29), end: today },
  ];
  const active = presets.find((p) => p.start === filters.start && p.end === filters.end);
  return (
    <Section title="Transactions" right={<span className="muted text-sm text-slate-500">{txns?.count ?? 0} found</span>}>
      <div className="mb-3 flex flex-wrap gap-2">
        <select aria-label="Period" value={active?.label ?? "custom"} onChange={(e) => { const p = presets.find((x) => x.label === e.target.value); if (p) setFilters({ ...filters, start: p.start, end: p.end }); }} className="rounded-xl border border-slate-300 px-3 py-2">
          {!active && <option value="custom">{filters.label ?? "Custom period"}</option>}
          {presets.map((p) => <option key={p.label}>{p.label}</option>)}
        </select>
        <select aria-label="Category" value={filters.category ?? ""} onChange={(e) => setFilters({ ...filters, category: (e.target.value || null) as Category | null })} className="rounded-xl border border-slate-300 px-3 py-2">
          <option value="">All categories</option>
          {(Object.keys(CATEGORY_META) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY_META[c].en}</option>)}
        </select>
        <input aria-label="Minimum amount" type="number" placeholder="Min ₹" value={filters.minAmount ?? ""} onChange={(e) => setFilters({ ...filters, minAmount: e.target.value ? Number(e.target.value) : undefined })} className="w-28 rounded-xl border border-slate-300 px-3 py-2" />
        <button onClick={() => setFilters({})} className="rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold">Clear</button>
      </div>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">
        {filters.start && <Chip>📅 {prettyDate(filters.start)} → {prettyDate(filters.end ?? today)}</Chip>}
        {filters.category && <Chip>{CATEGORY_META[filters.category].icon} {CATEGORY_META[filters.category].en}</Chip>}
        {filters.minAmount != null && <Chip>≥ {inr(filters.minAmount)}</Chip>}
        {filters.maxAmount != null && <Chip>≤ {inr(filters.maxAmount)}</Chip>}
        {txns && <Chip>Out {inr(txns.totalDebit)} · In {inr(txns.totalCredit)}</Chip>}
      </div>
      {txns && txns.items.length === 0 && <p className="muted py-6 text-center text-slate-500">No transactions match these filters.</p>}
      <ul className="divide-y divide-slate-100">{txns?.items.map((t) => <TxnRow key={t.id} t={t} />)}</ul>
    </Section>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return <span className="rounded-full bg-teal-50 px-3 py-1 font-medium text-teal-900 ring-1 ring-teal-200">{children}</span>;
}

function Statements({ months, sel, setSel, stmt }: { months: { month: number; year: number }[]; sel: { month: number; year: number } | null; setSel: (s: { month: number; year: number }) => void; stmt: { items: Txn[]; opening: number; closing: number; credits: number; debits: number; month: number; year: number; account: string; name: string; partial: boolean } | null }) {
  const download = () => {
    if (!stmt) return;
    const rows = [["Date", "Description", "Category", "Channel", "Debit", "Credit", "Balance"], ...[...stmt.items].reverse().map((t) => [t.date, t.description, CATEGORY_META[t.category].en, t.channel, t.type === "debit" ? t.amount : "", t.type === "credit" ? t.amount : "", t.balanceAfter])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `BankVoice-statement-${stmt.year}-${String(stmt.month).padStart(2, "0")}-SIMULATED.csv`;
    a.click();
  };
  return (
    <Section title="Statements">
      <div className="mb-4 flex flex-wrap gap-2">
        {months.map((mo) => (
          <button key={`${mo.year}-${mo.month}`} onClick={() => setSel(mo)} className={`rounded-xl px-4 py-2 font-medium ring-1 ${sel?.month === mo.month && sel?.year === mo.year ? "bg-[#0b1f3a] text-white ring-[#0b1f3a]" : "bg-white ring-slate-300 hover:ring-teal-500"}`}>
            {MONTHS.en[mo.month - 1].slice(0, 3)} {mo.year}
          </button>
        ))}
      </div>
      {!stmt && <p className="muted text-slate-500">Choose a month, or say “pichhle mahine ki statement dikhao”.</p>}
      {stmt && (
        <div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div><div className="text-lg font-bold">{MONTHS.en[stmt.month - 1]} {stmt.year}{stmt.partial ? " (month to date)" : ""}</div><div className="muted text-sm text-slate-500">{stmt.name} · {stmt.account} · Simulated statement</div></div>
            <div className="flex gap-2">
              <button onClick={download} className="rounded-xl bg-teal-700 px-4 py-2 font-semibold text-white">⬇ Download CSV</button>
              <button onClick={() => window.print()} className="rounded-xl bg-slate-100 px-4 py-2 font-semibold">🖨 Print / PDF</button>
            </div>
          </div>
          <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[["Opening", inr(stmt.opening, true)], ["Money in", inr(stmt.credits)], ["Money out", inr(stmt.debits)], ["Closing", inr(stmt.closing, true)]].map(([l, v]) => (
              <div key={l} className="rounded-2xl bg-slate-50 p-3"><dt className="muted text-sm text-slate-500">{l}</dt><dd className="text-lg font-bold tabular-nums">{v}</dd></div>
            ))}
          </dl>
          <ul className="divide-y divide-slate-100">{stmt.items.map((t) => <TxnRow key={t.id} t={t} />)}</ul>
        </div>
      )}
    </Section>
  );
}

function Cards({ cards, highlight, onChange }: { cards: Card[]; highlight: boolean; onChange: () => void }) {
  const act = async (c: Card, action: "block" | "unblock") => {
    const msg = action === "block"
      ? `Block ${c.name} •••• ${c.last4}?\n\nATM withdrawals, shop and online payments, and auto-debits on this card will stop.`
      : `Unblock ${c.name} •••• ${c.last4}? (demo reset)`;
    if (!window.confirm(msg)) return;
    await fetch("/api/bank", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "card", cardId: c.id, action, confirmed: true }) });
    onChange();
  };
  return (
    <Section title="Cards">
      <div className="grid gap-4 sm:grid-cols-2">
        {cards.map((c) => (
          <div key={c.id} className={`rounded-3xl p-5 text-white shadow-lg transition ${c.status === "blocked" ? "bg-slate-500" : c.kind === "debit" ? "bg-gradient-to-br from-[#0b1f3a] to-teal-700" : "bg-gradient-to-br from-indigo-900 to-fuchsia-700"} ${highlight ? "ring-4 ring-amber-400" : ""}`}>
            <div className="flex justify-between"><span className="font-semibold">{c.name}</span><span className="text-sm">{c.network}</span></div>
            <div className="mt-6 font-mono text-2xl tracking-widest">•••• •••• •••• {c.last4}</div>
            <div className="mt-4 flex items-center justify-between text-sm">
              <span>Exp {c.expiry}</span>
              <span className={`rounded-full px-3 py-1 font-bold ${c.status === "blocked" ? "bg-rose-600" : "bg-emerald-500"}`}>{c.status === "blocked" ? "BLOCKED" : "ACTIVE"}</span>
            </div>
            {c.reference && <div className="mt-2 text-xs text-white/80">Ref {c.reference} · simulated</div>}
            <button onClick={() => act(c, c.status === "blocked" ? "unblock" : "block")} className="mt-4 w-full rounded-xl bg-white/15 py-2 font-semibold hover:bg-white/25">
              {c.status === "blocked" ? "Unblock (demo reset)" : "Block card"}
            </button>
          </div>
        ))}
      </div>
    </Section>
  );
}

function SettingsScreen({ settings, setSettings, ov, onReset }: { settings: Settings; setSettings: (f: (s: Settings) => Settings) => void; ov: Overview; onReset: () => void }) {
  const [check, setCheck] = useState<string | null>(null);
  const toggle = (k: "simple" | "large" | "contrast", label: string, hint: string) => (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-3">
      <span><span className="font-semibold">{label}</span><span className="muted block text-sm text-slate-500">{hint}</span></span>
      <input type="checkbox" checked={settings[k]} onChange={(e) => setSettings((s) => ({ ...s, [k]: e.target.checked }))} className="h-6 w-6 accent-teal-700" />
    </label>
  );
  return (
    <div>
      <Section title="Accessibility & voice">
        <label className="block py-2">
          <span className="font-semibold">Speech speed: {settings.rate}×</span>
          <input type="range" min={0.6} max={1.4} step={0.1} value={settings.rate} onChange={(e) => setSettings((s) => ({ ...s, rate: Number(e.target.value) }))} className="mt-2 w-full accent-teal-700" />
          <span className="muted text-sm text-slate-500">You can also say “thoda dheere bolo” or “speak faster”.</span>
        </label>
        <div className="divide-y divide-slate-100">
          {toggle("simple", "Simple explanations", "Shorter answers without comparisons")}
          {toggle("large", "Large text", "Bigger, easier-to-read text everywhere")}
          {toggle("contrast", "High contrast", "Stronger text contrast")}
        </div>
        <label className="block py-2">
          <span className="font-semibold">Microphone language</span>
          <select value={settings.micLang} onChange={(e) => setSettings((s) => ({ ...s, micLang: e.target.value }))} className="mt-1 block w-full rounded-xl border border-slate-300 px-3 py-2">
            {MIC_LANGS.map((l) => <option key={l.v} value={l.v}>{l.l}</option>)}
          </select>
          <span className="muted text-sm text-slate-500">Replies follow the language you actually speak, whatever is chosen here.</span>
        </label>
      </Section>
      <Section title="Support requests (simulated)">
        {ov.tickets.length === 0 ? <p className="muted text-slate-500">None yet. Say “I want to talk to a human”.</p> : (
          <ul className="space-y-2">{ov.tickets.map((t) => <li key={t.id} className="rounded-xl bg-slate-50 p-3 text-sm"><div className="font-semibold">{t.id} · {t.status}</div><div className="muted text-slate-600">{t.summary}</div></li>)}</ul>
        )}
      </Section>
      <Section title="Security & demo">
        <ul className="muted mb-4 list-disc space-y-1 pl-5 text-sm text-slate-600">
          <li>Fictional data only. No real accounts, no real money movement.</li>
          <li>Login is simulated and stands in for the bank&apos;s own authentication. Voice is never treated as authentication.</li>
          <li>Every banking function runs through an API gateway that checks the session and only allows access to the logged-in customer&apos;s data.</li>
          <li>Transfers, card blocks and support handoffs need explicit confirmation. Repeating an answer never repeats an action.</li>
          <li>AI: {ov.ai.llm ? `Gemini (${ov.ai.model}) routes each request with structured function calling, and the multilingual rule engine cross-checks it and takes over if Gemini fails. The API key stays on the server.` : `Offline rule engine — ${ov.ai.status ?? "add GEMINI_API_KEY to .env.local to enable Gemini"}.`}</li>
        </ul>
        <div className="flex flex-wrap gap-2">
          <button onClick={async () => { setCheck("Testing Gemini…"); try { const r = await fetch("/api/bank?op=aicheck").then((x) => x.json()); setCheck(r.ok ? `✓ ${r.message} Model ${r.model}, ${r.ms} ms → intent ${r.intent}, language ${r.language}, category ${r.category}.` : `✕ ${r.message}`); } catch { setCheck("✕ Could not reach the server."); } }} className="rounded-xl bg-teal-50 px-4 py-2 font-semibold text-teal-800 ring-1 ring-teal-200">Test Gemini connection</button>
          <button onClick={onReset} className="rounded-xl bg-rose-50 px-4 py-2 font-semibold text-rose-700 ring-1 ring-rose-200">Reset demo data</button>
        </div>
        {check && <p role="status" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm">{check}</p>}
      </Section>
    </div>
  );
}
