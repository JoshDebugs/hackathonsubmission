// Shared types + helpers (safe for both client and server)

export type Lang = "en" | "hi" | "hinglish" | "pa";
export type Screen = "dashboard" | "transactions" | "statements" | "cards" | "settings";
export type Category =
  | "groceries" | "food" | "shopping" | "utilities" | "transport" | "health"
  | "entertainment" | "rent" | "insurance" | "donations" | "cash" | "transfers" | "income";

export interface Txn {
  id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  description: string;
  category: Category;
  amount: number;
  type: "debit" | "credit";
  channel: string;
  balanceAfter: number;
}

export interface Card {
  id: string;
  kind: "debit" | "credit";
  name: string;
  network: string;
  last4: string;
  expiry: string;
  status: "active" | "blocked";
  reference?: string;
}

export interface Beneficiary {
  id: string;
  name: string;
  relation: string;
  bank: string;
  accountMasked: string;
  aliases: string[];
}

export interface TxnFilters {
  start?: string;
  end?: string;
  category?: Category | null;
  minAmount?: number;
  maxAmount?: number;
  type?: "debit" | "credit";
  limit?: number;
  label?: string;
}

export interface TraceStep { stage: string; detail: string; ok?: boolean }

export type UiAction =
  | { type: "navigate"; screen: Screen }
  | { type: "set_txn_filters"; filters: TxnFilters }
  | { type: "open_statement"; month: number; year: number }
  | { type: "refresh" }
  | { type: "set_rate"; rate: number }
  | { type: "set_simple"; on: boolean };

export type Visual =
  | {
      kind: "expense";
      title: string;
      total: number;
      count: number;
      periodLabel: string;
      bars: { label: string; amount: number }[];
      previous?: { label: string; total: number };
    }
  | { kind: "transactions"; title: string; count: number; total: number; items: Txn[] }
  | { kind: "balance"; account: string; amount: number }
  | {
      kind: "confirm";
      pendingId: string;
      title: string;
      rows: { label: string; value: string }[];
      warning?: string;
      status?: "pending" | "done" | "cancelled";
    }
  | { kind: "receipt"; title: string; rows: { label: string; value: string }[] }
  | {
      kind: "statement";
      title: string;
      opening: number;
      closing: number;
      credits: number;
      debits: number;
      count: number;
    };

export interface AssistantReply {
  text: string;
  speech: string;
  speechLang: string; // BCP-47 for TTS
  speechFallback?: string; // Devanagari version of Punjabi for hi-IN voices
  lang: Lang;
  ui: UiAction[];
  visual?: Visual;
  trace: TraceStep[];
  engine: string;
  repeated?: boolean;
  pendingId?: string;
  resolvedPendingId?: string;
  resolvedStatus?: "done" | "cancelled";
}

export const CATEGORY_META: Record<Category, { en: string; hi: string; pa: string; color: string; icon: string }> = {
  groceries: { en: "Groceries", hi: "ग्रोसरी", pa: "ਗਰੋਸਰੀ", color: "#0f766e", icon: "🛒" },
  food: { en: "Food & dining", hi: "खाना-पीना", pa: "ਖਾਣ-ਪੀਣ", color: "#ea580c", icon: "🍽️" },
  shopping: { en: "Shopping", hi: "शॉपिंग", pa: "ਸ਼ਾਪਿੰਗ", color: "#7c3aed", icon: "🛍️" },
  utilities: { en: "Bills & utilities", hi: "बिल", pa: "ਬਿੱਲ", color: "#2563eb", icon: "💡" },
  transport: { en: "Transport", hi: "आना-जाना", pa: "ਆਵਾਜਾਈ", color: "#0891b2", icon: "🛺" },
  health: { en: "Health", hi: "सेहत व दवाइयाँ", pa: "ਸਿਹਤ ਤੇ ਦਵਾਈਆਂ", color: "#db2777", icon: "💊" },
  entertainment: { en: "Entertainment", hi: "मनोरंजन", pa: "ਮਨੋਰੰਜਨ", color: "#9333ea", icon: "🎬" },
  rent: { en: "Rent", hi: "किराया", pa: "ਕਿਰਾਇਆ", color: "#475569", icon: "🏠" },
  insurance: { en: "Insurance", hi: "बीमा", pa: "ਬੀਮਾ", color: "#4f46e5", icon: "🛡️" },
  donations: { en: "Donations", hi: "दान", pa: "ਦਾਨ", color: "#ca8a04", icon: "🙏" },
  cash: { en: "Cash withdrawal", hi: "नकद निकासी", pa: "ਨਕਦ ਨਿਕਾਸੀ", color: "#64748b", icon: "🏧" },
  transfers: { en: "Transfers", hi: "ट्रांसफर", pa: "ਟ੍ਰਾਂਸਫਰ", color: "#0d9488", icon: "↗️" },
  income: { en: "Income", hi: "आमदनी", pa: "ਆਮਦਨ", color: "#16a34a", icon: "💰" },
};

export const SCREEN_META: Record<Screen, { en: string; hi: string; pa: string; icon: string }> = {
  dashboard: { en: "Home", hi: "होम", pa: "ਹੋਮ", icon: "🏠" },
  transactions: { en: "Transactions", hi: "ट्रांज़ैक्शन", pa: "ਟ੍ਰਾਂਜੈਕਸ਼ਨ", icon: "📜" },
  statements: { en: "Statements", hi: "स्टेटमेंट", pa: "ਸਟੇਟਮੈਂਟ", icon: "📄" },
  cards: { en: "Cards", hi: "कार्ड", pa: "ਕਾਰਡ", icon: "💳" },
  settings: { en: "Settings", hi: "सेटिंग्स", pa: "ਸੈਟਿੰਗਾਂ", icon: "⚙️" },
};

export const MONTHS: Record<"en" | "hi" | "pa", string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  hi: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
  pa: ["ਜਨਵਰੀ", "ਫ਼ਰਵਰੀ", "ਮਾਰਚ", "ਅਪ੍ਰੈਲ", "ਮਈ", "ਜੂਨ", "ਜੁਲਾਈ", "ਅਗਸਤ", "ਸਤੰਬਰ", "ਅਕਤੂਬਰ", "ਨਵੰਬਰ", "ਦਸੰਬਰ"],
};

export function inr(n: number, decimals = false): string {
  const v = Math.abs(n);
  return "₹" + v.toLocaleString("en-IN", {
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  });
}

export const pad = (n: number) => String(n).padStart(2, "0");
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function todayISO(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

export function parseISO(s: string) {
  const [y, m, d] = s.split("-").map(Number);
  return { y, m, d };
}

export function addMonths(y: number, m: number, delta: number) {
  const idx = y * 12 + (m - 1) + delta;
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 };
}

export function addDays(iso: string, delta: number): string {
  const { y, m, d } = parseISO(iso);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

export function prettyDate(iso: string): string {
  const { y, m, d } = parseISO(iso);
  return `${d} ${MONTHS.en[m - 1].slice(0, 3)} ${y}`;
}
