"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export default function Login() {
  const router = useRouter();
  const [customerId, setCustomerId] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(id = customerId, p = pin) {
    setBusy(true);
    setError("");
    const r = await fetch("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ customerId: id, pin: p }) });
    setBusy(false);
    if (r.ok) router.push("/bank");
    else setError((await r.json()).error ?? "Login failed");
  }

  return (
    <main className="min-h-screen bg-[#0b1f3a] text-white flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-400 text-3xl text-[#0b1f3a] shadow-lg">🎙️</div>
          <h1 className="text-4xl font-bold tracking-tight">BankVoice</h1>
          <p className="mt-2 text-lg text-blue-100">Your Bank. Your Voice. Your Way.</p>
          <p className="mt-1 text-blue-200">English · हिन्दी · Hinglish · ਪੰਜਾਬੀ</p>
        </div>
        <form
          onSubmit={(e) => { e.preventDefault(); submit(); }}
          className="rounded-3xl bg-white p-6 text-slate-900 shadow-2xl"
        >
          <div className="mb-4 rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
            Simulated bank login with fictional data only. In production, the bank&apos;s own login handles this step. Voice is never used to sign you in.
          </div>
          <label className="block text-base font-semibold" htmlFor="cid">Customer ID</label>
          <input id="cid" value={customerId} onChange={(e) => setCustomerId(e.target.value)} autoComplete="username"
            className="mt-1 mb-4 w-full rounded-xl border border-slate-300 px-4 py-3 text-lg focus:outline-none focus:ring-4 focus:ring-teal-200" placeholder="e.g. BV1001" />
          <label className="block text-base font-semibold" htmlFor="pin">4-digit PIN</label>
          <input id="pin" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} type="password" inputMode="numeric" autoComplete="current-password"
            className="mt-1 mb-4 w-full rounded-xl border border-slate-300 px-4 py-3 text-lg tracking-[0.5em] focus:outline-none focus:ring-4 focus:ring-teal-200" placeholder="••••" />
          {error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-rose-700">{error}</p>}
          <button disabled={busy} className="w-full rounded-xl bg-teal-700 py-3 text-lg font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
            {busy ? "Signing in…" : "Sign in"}
          </button>
          <button type="button" disabled={busy} onClick={() => submit("BV1001", "1234")}
            className="mt-3 w-full rounded-xl border-2 border-teal-700 py-3 text-lg font-semibold text-teal-800 hover:bg-teal-50">
            Use demo account (Harpreet Kaur)
          </button>
          <p className="mt-3 text-center text-sm text-slate-500">Second demo customer: BV1002 · PIN 5678</p>
        </form>
      </div>
    </main>
  );
}
