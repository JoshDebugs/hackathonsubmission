// Mock banking backend: database + auth + API gateway with permission checks.
// FICTIONAL DATA ONLY. Nothing here connects to a real bank.
import crypto from "crypto";
import {
  Beneficiary, Card, Category, Lang, Txn, TxnFilters,
  addMonths, daysInMonth, parseISO, todayISO, ymd,
} from "./shared";

// ---------------- Types ----------------
interface Profile {
  id: string;
  name: string;
  firstName: string;
  salt: string;
  pinHash: string;
  accountNumber: string;
  accountType: string;
  branch: string;
  preferredLang: Lang;
}
interface CustomerData {
  profile: Profile;
  balance: number;
  txns: Txn[]; // newest first
  cards: Card[];
  beneficiaries: Beneficiary[];
}
export interface Session {
  token: string;
  customerId: string;
  createdAt: number;
  lastSeen: number;
}
export interface SupportTicket {
  id: string;
  customerId: string;
  createdAt: string;
  summary: string;
  transcript: string[];
  status: "open (simulated)";
}
interface Store {
  customers: Record<string, CustomerData>;
  sessions: Record<string, Session>;
  failedLogins: Record<string, number>;
  tickets: SupportTicket[];
  audit: { at: string; customerId: string; fn: string; ok: boolean; note?: string }[];
  seq: number;
}

// ---------------- Seed data ----------------
function hashPin(pin: string, salt: string) {
  return crypto.createHash("sha256").update(salt + ":" + pin).digest("hex");
}

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Tpl = [day: number, desc: string, cat: Category, amount: number, type: "debit" | "credit", channel: string, opts?: { fixed?: boolean; every?: number }];

const HARPREET_TPL: Tpl[] = [
  [1, "Monthly pension credit", "income", 48000, "credit", "NEFT", { fixed: true }],
  [2, "Dairy booth – monthly milk", "groceries", 1560, "debit", "UPI", { fixed: true }],
  [3, "FreshMart Supermarket", "groceries", 2340, "debit", "Debit Card"],
  [4, "Electricity bill – City Power Co.", "utilities", 1850, "debit", "NetBanking"],
  [5, "Mobile recharge – prepaid", "utilities", 399, "debit", "UPI", { fixed: true }],
  [6, "Wellness Pharmacy", "health", 1180, "debit", "UPI"],
  [7, "Sharma Kirana Store", "groceries", 860, "debit", "UPI"],
  [9, "Auto rickshaw fare", "transport", 140, "debit", "UPI"],
  [10, "FiberNet broadband", "utilities", 799, "debit", "Auto-debit", { fixed: true }],
  [11, "GreenBasket Online Grocery", "groceries", 1240, "debit", "UPI"],
  [12, "ATM cash withdrawal", "cash", 3000, "debit", "ATM", { fixed: true }],
  [14, "Punjabi Rasoi Restaurant", "food", 760, "debit", "UPI"],
  [15, "Sabzi Mandi – vegetables", "groceries", 380, "debit", "UPI"],
  [16, "Gurudwara langar seva donation", "donations", 501, "debit", "UPI", { fixed: true }],
  [17, "City Care Diagnostics – lab tests", "health", 1450, "debit", "Debit Card", { every: 2 }],
  [18, "Phulkari Handloom House", "shopping", 2650, "debit", "Debit Card"],
  [19, "Received from Amit Kumar (son)", "income", 10000, "credit", "IMPS", { fixed: true }],
  [20, "LPG cylinder refill", "utilities", 903, "debit", "UPI", { fixed: true }],
  [21, "FreshMart Supermarket", "groceries", 1890, "debit", "Debit Card"],
  [22, "CityCabs ride", "transport", 320, "debit", "UPI"],
  [24, "Sharma Kirana Store", "groceries", 640, "debit", "UPI"],
  [25, "Life insurance premium", "insurance", 4820, "debit", "Auto-debit", { fixed: true, every: 3 }],
  [26, "Gift to Simran (granddaughter)", "transfers", 2100, "debit", "UPI", { every: 2 }],
  [27, "Bhatia Fruit Co. – fresh fruits", "groceries", 450, "debit", "UPI"],
  [28, "Galaxy Cinemas – movie tickets", "entertainment", 600, "debit", "Debit Card", { every: 2 }],
];

const RAMESH_TPL: Tpl[] = [
  [1, "Salary credit – Sunrise Tech Pvt Ltd", "income", 92000, "credit", "NEFT", { fixed: true }],
  [2, "House rent", "rent", 24000, "debit", "NetBanking", { fixed: true }],
  [4, "Metro Superstore", "groceries", 3120, "debit", "Debit Card"],
  [6, "Electricity bill – City Power Co.", "utilities", 2240, "debit", "NetBanking"],
  [8, "Udupi Cafe", "food", 540, "debit", "UPI"],
  [11, "GreenBasket Online Grocery", "groceries", 1460, "debit", "UPI"],
  [13, "Fuel station – petrol", "transport", 3000, "debit", "Debit Card"],
  [16, "StreamPlus subscription", "entertainment", 649, "debit", "Auto-debit", { fixed: true }],
  [19, "Trendz Apparel", "shopping", 4280, "debit", "Debit Card"],
  [22, "Metro Superstore", "groceries", 2780, "debit", "Debit Card"],
  [25, "Health insurance premium", "insurance", 2150, "debit", "Auto-debit", { fixed: true }],
  [27, "Weekend dinner – Spice Route", "food", 1890, "debit", "Debit Card"],
];

function genTxns(cid: string, tpl: Tpl[], opening: number, seed: number) {
  const r = rng(seed);
  const today = todayISO();
  const t = parseISO(today);
  const raw: Omit<Txn, "balanceAfter" | "id">[] = [];
  for (let back = 5; back >= 0; back--) {
    const { y, m } = addMonths(t.y, t.m, -back);
    const dim = daysInMonth(y, m);
    for (const [day, desc, cat, amt, type, channel, opts] of tpl) {
      if (opts?.every && (y * 12 + m) % opts.every !== 0) continue;
      let d = Math.min(day, dim);
      if (back === 0) {
        // Current month: squeeze the month's activity into the days elapsed so far.
        d = Math.max(1, Math.min(t.d, Math.round((day * t.d) / 31)));
      }
      const variation = opts?.fixed ? 1 : 0.8 + r() * 0.4;
      const amount = opts?.fixed ? amt : Math.round((amt * variation) / 10) * 10;
      const hh = 8 + Math.floor(r() * 12);
      const mm = Math.floor(r() * 60);
      raw.push({ date: ymd(y, m, d), time: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`, description: desc, category: cat, amount, type, channel });
    }
  }
  raw.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  let bal = opening;
  const txns: Txn[] = raw.map((x, i) => {
    bal += x.type === "credit" ? x.amount : -x.amount;
    return { ...x, id: `TXN${cid.slice(-4)}${String(i + 1).padStart(4, "0")}`, balanceAfter: Math.round(bal * 100) / 100 };
  });
  return { txns: txns.reverse(), balance: Math.round(bal * 100) / 100 };
}

function makeCustomer(p: { id: string; name: string; firstName: string; pin: string; acct: string; lang: Lang; tpl: Tpl[]; opening: number; seed: number; cards: Card[]; bens: Beneficiary[] }): CustomerData {
  const salt = crypto.randomBytes(8).toString("hex");
  const { txns, balance } = genTxns(p.id, p.tpl, p.opening, p.seed);
  return {
    profile: {
      id: p.id, name: p.name, firstName: p.firstName, salt, pinHash: hashPin(p.pin, salt),
      accountNumber: p.acct, accountType: "Savings Account", branch: "Model Town (Demo)", preferredLang: p.lang,
    },
    balance, txns, cards: p.cards, beneficiaries: p.bens,
  };
}

function createStore(): Store {
  return {
    customers: {
      BV1001: makeCustomer({
        id: "BV1001", name: "Harpreet Kaur", firstName: "Harpreet", pin: "1234", acct: "5021 7730 4821", lang: "pa",
        tpl: HARPREET_TPL, opening: 86450.75, seed: 42,
        cards: [
          { id: "card_dc", kind: "debit", name: "Platinum Debit Card", network: "RuPay", last4: "7712", expiry: "08/29", status: "active" },
          { id: "card_cc", kind: "credit", name: "Signature Credit Card", network: "Visa", last4: "3390", expiry: "03/28", status: "active" },
        ],
        bens: [
          { id: "ben_amit", name: "Amit Kumar", relation: "Son", bank: "Demo Bank", accountMasked: "XX4410", aliases: ["amit", "amit kumar", "son", "beta", "bete", "puttar", "putt", "अमित", "बेटे", "बेटा", "ਅਮਿਤ", "ਪੁੱਤਰ", "ਪੁੱਤ"] },
          { id: "ben_simran", name: "Simran Kaur", relation: "Granddaughter", bank: "Demo Bank", accountMasked: "XX9083", aliases: ["simran", "granddaughter", "poti", "सिमरन", "पोती", "ਸਿਮਰਨ", "ਪੋਤੀ"] },
          { id: "ben_rajesh", name: "Rajesh Electricals", relation: "Electrician", bank: "Demo Bank", accountMasked: "XX1276", aliases: ["rajesh", "electrician", "electricals", "राजेश", "ਰਾਜੇਸ਼"] },
        ],
      }),
      BV1002: makeCustomer({
        id: "BV1002", name: "Ramesh Iyer", firstName: "Ramesh", pin: "5678", acct: "5021 7730 9156", lang: "en",
        tpl: RAMESH_TPL, opening: 154200.0, seed: 7,
        cards: [
          { id: "card_dc2", kind: "debit", name: "Classic Debit Card", network: "Visa", last4: "5521", expiry: "11/27", status: "active" },
        ],
        bens: [
          { id: "ben_lakshmi", name: "Lakshmi Iyer", relation: "Mother", bank: "Demo Bank", accountMasked: "XX3012", aliases: ["lakshmi", "mother", "amma", "mom"] },
        ],
      }),
    },
    sessions: {}, failedLogins: {}, tickets: [], audit: [], seq: 1000,
  };
}

const g = globalThis as unknown as { __bankvoice?: Store };
export function db(): Store {
  if (!g.__bankvoice) g.__bankvoice = createStore();
  return g.__bankvoice;
}
export function resetDemo() {
  const sessions = g.__bankvoice?.sessions ?? {};
  g.__bankvoice = createStore();
  g.__bankvoice.sessions = sessions; // keep people logged in
}

// ---------------- Authentication (simulates the bank's own login) ----------------
const SESSION_TTL = 30 * 60 * 1000;

export function login(customerId: string, pin: string): { ok: true; token: string } | { ok: false; error: string } {
  const s = db();
  const id = (customerId || "").trim().toUpperCase();
  if ((s.failedLogins[id] ?? 0) >= 5) return { ok: false, error: "Too many failed attempts. This demo account is locked — restart the server to reset." };
  const c = s.customers[id];
  if (!c || !/^\d{4}$/.test(pin || "")) {
    s.failedLogins[id] = (s.failedLogins[id] ?? 0) + 1;
    return { ok: false, error: "Invalid customer ID or PIN." };
  }
  const a = Buffer.from(hashPin(pin, c.profile.salt));
  const b = Buffer.from(c.profile.pinHash);
  if (!crypto.timingSafeEqual(a, b)) {
    s.failedLogins[id] = (s.failedLogins[id] ?? 0) + 1;
    return { ok: false, error: "Invalid customer ID or PIN." };
  }
  s.failedLogins[id] = 0;
  const token = crypto.randomBytes(24).toString("hex");
  s.sessions[token] = { token, customerId: id, createdAt: Date.now(), lastSeen: Date.now() };
  return { ok: true, token };
}

export function getSession(token?: string | null): Session | null {
  if (!token) return null;
  const s = db().sessions[token];
  if (!s) return null;
  if (Date.now() - s.lastSeen > SESSION_TTL) {
    delete db().sessions[token];
    return null;
  }
  s.lastSeen = Date.now();
  return s;
}

export function logout(token?: string | null) {
  if (token) delete db().sessions[token];
}

// ---------------- API gateway ----------------
export class GatewayError extends Error {
  constructor(public code: "FORBIDDEN" | "NOT_FOUND" | "INVALID" | "LIMIT" | "FUNDS", message: string) {
    super(message);
  }
}

function customer(session: Session, requestedId?: string): CustomerData {
  // Customer-level access control: the session decides whose data can be read.
  if (requestedId && requestedId.toUpperCase() !== session.customerId) {
    audit(session.customerId, "access_check", false, `attempt to read ${requestedId}`);
    throw new GatewayError("FORBIDDEN", "You can only access your own accounts.");
  }
  const c = db().customers[session.customerId];
  if (!c) throw new GatewayError("NOT_FOUND", "Customer not found");
  return c;
}

function audit(customerId: string, fn: string, ok: boolean, note?: string) {
  const s = db();
  s.audit.unshift({ at: new Date().toISOString(), customerId, fn, ok, note });
  if (s.audit.length > 200) s.audit.pop();
}

const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

export function maskAccount(acct: string) {
  return "XXXX XXXX " + acct.replace(/\s/g, "").slice(-4);
}

export function getProfile(session: Session) {
  const c = customer(session);
  return {
    id: c.profile.id, name: c.profile.name, firstName: c.profile.firstName,
    account: maskAccount(c.profile.accountNumber), accountType: c.profile.accountType,
    branch: c.profile.branch, preferredLang: c.profile.preferredLang,
  };
}

export function get_balance(session: Session, customer_id?: string) {
  const c = customer(session, customer_id);
  audit(c.profile.id, "get_balance", true);
  return { account: maskAccount(c.profile.accountNumber), accountType: c.profile.accountType, available: c.balance, currency: "INR", asOf: todayISO() };
}

export function get_transactions(session: Session, f: TxnFilters & { customer_id?: string }) {
  const c = customer(session, f.customer_id);
  if (f.start && !isDate(f.start)) throw new GatewayError("INVALID", "Bad start date");
  if (f.end && !isDate(f.end)) throw new GatewayError("INVALID", "Bad end date");
  let items = c.txns.filter((t) =>
    (!f.start || t.date >= f.start) &&
    (!f.end || t.date <= f.end) &&
    (!f.category || t.category === f.category) &&
    (f.minAmount == null || t.amount >= f.minAmount) &&
    (f.maxAmount == null || t.amount <= f.maxAmount) &&
    (!f.type || t.type === f.type));
  const totalDebit = items.filter((t) => t.type === "debit").reduce((a, t) => a + t.amount, 0);
  const totalCredit = items.filter((t) => t.type === "credit").reduce((a, t) => a + t.amount, 0);
  const count = items.length;
  if (f.limit && f.limit > 0) items = items.slice(0, Math.min(f.limit, 200));
  audit(c.profile.id, "get_transactions", true);
  return { items, count, totalDebit, totalCredit };
}

export function analyse_expenses(session: Session, p: { start: string; end: string; category?: Category | null; prevStart?: string; prevEnd?: string; customer_id?: string }) {
  const c = customer(session, p.customer_id);
  if (!isDate(p.start) || !isDate(p.end)) throw new GatewayError("INVALID", "Bad date range");
  const pick = (s: string, e: string) => c.txns.filter((t) => t.type === "debit" && t.date >= s && t.date <= e && (!p.category || t.category === p.category));
  const items = pick(p.start, p.end);
  const total = items.reduce((a, t) => a + t.amount, 0);
  const byCat = new Map<Category, number>();
  const byMerchant = new Map<string, number>();
  for (const t of items) {
    byCat.set(t.category, (byCat.get(t.category) ?? 0) + t.amount);
    const name = t.description.split(" – ")[0];
    byMerchant.set(name, (byMerchant.get(name) ?? 0) + t.amount);
  }
  let previous: { start: string; end: string; total: number } | undefined;
  if (p.prevStart && p.prevEnd) {
    previous = { start: p.prevStart, end: p.prevEnd, total: pick(p.prevStart, p.prevEnd).reduce((a, t) => a + t.amount, 0) };
  }
  audit(c.profile.id, "analyse_expenses", true);
  return {
    total, count: items.length, items,
    byCategory: [...byCat.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
    byMerchant: [...byMerchant.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    previous,
  };
}

export function list_statements(session: Session) {
  const t = parseISO(todayISO());
  const out: { month: number; year: number }[] = [];
  for (let i = 0; i < 6; i++) out.push((({ y, m }) => ({ month: m, year: y }))(addMonths(t.y, t.m, -i)));
  customer(session);
  return out;
}

export function get_statement(session: Session, month: number, year: number, customer_id?: string) {
  const c = customer(session, customer_id);
  const avail = list_statements(session);
  if (!avail.some((a) => a.month === month && a.year === year)) {
    throw new GatewayError("NOT_FOUND", "Statement not available for that month");
  }
  const start = ymd(year, month, 1);
  const end = ymd(year, month, daysInMonth(year, month));
  const items = c.txns.filter((x) => x.date >= start && x.date <= end);
  const chronological = [...items].reverse();
  const first = chronological[0];
  const opening = first ? first.balanceAfter + (first.type === "debit" ? first.amount : -first.amount) : c.balance;
  const closing = items[0]?.balanceAfter ?? opening;
  const credits = items.filter((x) => x.type === "credit").reduce((a, x) => a + x.amount, 0);
  const debits = items.filter((x) => x.type === "debit").reduce((a, x) => a + x.amount, 0);
  audit(c.profile.id, "get_statement", true);
  return {
    month, year, opening: Math.round(opening * 100) / 100, closing: Math.round(closing * 100) / 100, credits, debits, items,
    account: maskAccount(c.profile.accountNumber), name: c.profile.name, partial: month === parseISO(todayISO()).m && year === parseISO(todayISO()).y,
  };
}

export function list_cards(session: Session) {
  return customer(session).cards;
}
export function list_beneficiaries(session: Session) {
  return customer(session).beneficiaries;
}

export const TRANSFER_LIMIT = 50000;

/** Validates a transfer. Does NOT move money — execution happens only after explicit confirmation. */
export function validate_transfer(session: Session, beneficiaryId: string, amount: number) {
  const c = customer(session);
  const ben = c.beneficiaries.find((b) => b.id === beneficiaryId);
  if (!ben) throw new GatewayError("NOT_FOUND", "Beneficiary not found");
  if (!Number.isFinite(amount) || amount <= 0) throw new GatewayError("INVALID", "Invalid amount");
  if (amount > TRANSFER_LIMIT) throw new GatewayError("LIMIT", `Per-transfer limit is ₹${TRANSFER_LIMIT.toLocaleString("en-IN")}`);
  if (amount > c.balance) throw new GatewayError("FUNDS", "Insufficient balance");
  return { beneficiary: ben, amount, from: maskAccount(c.profile.accountNumber) };
}

export function execute_transfer(session: Session, beneficiaryId: string, amount: number) {
  const { beneficiary } = validate_transfer(session, beneficiaryId, amount);
  const c = customer(session);
  const s = db();
  c.balance = Math.round((c.balance - amount) * 100) / 100;
  const now = new Date();
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }).format(now);
  const ref = `BVT${++s.seq}`;
  c.txns.unshift({
    id: ref, date: todayISO(), time, description: `Transfer to ${beneficiary.name} (simulated)`, category: "transfers",
    amount, type: "debit", channel: "IMPS", balanceAfter: c.balance,
  });
  audit(c.profile.id, "initiate_transfer", true, `${amount} to ${beneficiary.id}`);
  return { reference: ref, beneficiary, amount, newBalance: c.balance };
}

export function execute_block_card(session: Session, cardId: string) {
  const c = customer(session);
  const card = c.cards.find((x) => x.id === cardId);
  if (!card) throw new GatewayError("NOT_FOUND", "Card not found");
  if (card.status === "blocked") return { card, already: true, reference: card.reference ?? "" };
  card.status = "blocked";
  card.reference = `BVC${++db().seq}`;
  audit(c.profile.id, "block_card", true, cardId);
  return { card, already: false, reference: card.reference };
}

export function unblock_card(session: Session, cardId: string) {
  const c = customer(session);
  const card = c.cards.find((x) => x.id === cardId);
  if (!card) throw new GatewayError("NOT_FOUND", "Card not found");
  card.status = "active";
  card.reference = undefined;
  audit(c.profile.id, "unblock_card", true, cardId);
  return card;
}

export function create_support_ticket(session: Session, summary: string, transcript: string[]) {
  const s = db();
  const t: SupportTicket = {
    id: `SR-${++s.seq}`, customerId: session.customerId, createdAt: new Date().toISOString(),
    summary, transcript: transcript.slice(-12), status: "open (simulated)",
  };
  s.tickets.unshift(t);
  audit(session.customerId, "support_handoff", true, t.id);
  return t;
}

export function list_tickets(session: Session) {
  return db().tickets.filter((t) => t.customerId === session.customerId);
}
