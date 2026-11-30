// Rule-based multilingual NLU (English, Hindi, Hinglish, Punjabi — Latin, Devanagari, Gurmukhi).
// Deterministic and offline: used as the primary fast path and as the fallback when the LLM is unavailable.
import { Category, Lang, Screen, addDays, addMonths, daysInMonth, parseISO, todayISO, ymd } from "./shared";

export type Intent =
  | "greeting" | "help" | "thanks" | "get_balance" | "get_transactions" | "analyse_expenses"
  | "navigate" | "get_statement" | "initiate_transfer" | "block_card" | "support"
  | "repeat" | "slower" | "faster" | "simplify" | "unknown";

export type PeriodKind = "this_month" | "last_month" | "month" | "today" | "yesterday" | "this_week" | "last_week" | "last_n_days" | "last_n_months" | "this_year" | "custom";
export interface Period { kind: PeriodKind; start: string; end: string; month?: number; year?: number; n?: number }

export interface Entities {
  category?: Category;
  allCategories?: boolean;
  period?: Period;
  minAmount?: number;
  maxAmount?: number;
  amount?: number;
  txnType?: "debit" | "credit";
  limit?: number;
  screen?: Screen;
  cardKind?: "debit" | "credit";
  cardLast4?: string;
  beneficiaryId?: string;
  recipientRaw?: string;
  month?: number;
  year?: number;
}

export interface NluResult { lang: Lang; intent: Intent; isCorrection: boolean; entities: Entities; matched: string[] }

// ---------- normalisation ----------
export function normScript(s: string) {
  return s
    .replace(/[़਼]/g, "") // nukta
    .replace(/ँ/g, "ं") // chandrabindu -> anusvara
    .replace(/ੰ/g, "ਂ") // tippi -> bindi
    .replace(/ਁ/g, "ਂ");
}

export function normalize(input: string) {
  let s = normScript(input.normalize("NFC"));
  s = s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
  s = s.replace(/[੦-੯]/g, (d) => String(d.charCodeAt(0) - 0xa66));
  s = s.toLowerCase().replace(/₹/g, " rs ").replace(/(\d),(?=\d)/g, "$1");
  s = s.replace(/[।|?!,;:"“”'‘’()\[\]{}\-–—/]/g, " ").replace(/\.(?!\d)/g, " ");
  return " " + s.replace(/\s+/g, " ").trim() + " ";
}

const cache = new Map<string, RegExp>();
function rx(alts: string, flags = "u") {
  const key = alts + flags;
  let r = cache.get(key);
  if (!r) {
    r = new RegExp(`(?<=\\s)(?:${normScript(alts)})(?=\\s)`, flags);
    cache.set(key, r);
  }
  return r;
}
export const has = (t: string, alts: string) => rx(alts).test(t);

// ---------- keyword banks ----------
export const K = {
  correction: "actually|sorry|i mean|i meant|no wait|wait|nahi nahi|matlab|asal mein|असल में|मतलब|ਅਸਲ ਵਿੱਚ|ਮਤਲਬ|instead",
  repeat: "repeat|say that again|say it again|again|once more|dobara|dubara|phir se|fir se|firse|फिर से|दोबारा|दुबारा|ਦੁਬਾਰਾ|ਫਿਰ ਤੋਂ|ਮੁੜ ਤੋਂ",
  slower: "slow|slower|slowly|dheere|dhire|aaram se|धीरे|ਹੌਲੀ|holi|hauli",
  faster: "fast|faster|quick|quickly|jaldi|tez|तेज|जल्दी|ਤੇਜ|ਜਲਦੀ",
  simplify: "simple|simpler|simply|aasan|asaan|aasaan|samjhao|आसान|सरल|समझाओ|ਸੌਖਾ|ਸੌਖੇ|ਸਮਝਾਓ",
  support: "human|agent|representative|customer care|customer support|support|insaan|kisi se baat|complaint|shikayat|helpline|real person|इंसान|ग्राहक सेवा|शिकायत|सपोर्ट|ਸ਼ਿਕਾਇਤ|ਸਿਕਾਇਤ|ਗਾਹਕ ਸੇਵਾ|ਸਪੋਰਟ",
  block: "block\\S*|freeze|band|lost|stolen|chori|gum|kho|ब्लॉक|ब्लाक|बंद|चोरी|गुम|खो|ਬਲਾਕ|ਬਲੌਕ|ਬੰਦ|ਚੋਰੀ|ਗੁੰਮ|ਗੁਆਚ\\S*",
  card: "card\\S*|कार्ड\\S*|ਕਾਰਡ\\S*",
  transfer: "send|transfer|pay|bhej\\S*|भेज\\S*|ट्रांसफर|ਭੇਜ\\S*|ਟ੍ਰਾਂਸਫਰ|ਟਰਾਂਸਫਰ",
  statement: "statement\\S*|passbook|स्टेटमेंट|पासबुक|ਸਟੇਟਮੈਂਟ|ਪਾਸਬੁੱਕ",
  balance: "balance|bakaya|baaki|बैलेंस|बेलेंस|शेष|बकाया|ਬੈਲੇਂਸ|ਬਕਾਇਆ|how much money do i have|kitne paise hain|kitna paisa hai|kinne paise ne|kinne paise han|कितने पैसे हैं|ਕਿੰਨੇ ਪੈਸੇ ਹਨ",
  spend: "spen[dt]\\S*|expense\\S*|kharch\\S*|kharach\\S*|kharcha|खर्च\\S*|ਖਰਚ\\S*|breakdown|analy[sz]\\S*|cost|costs|purchases?|bought|lagaye|lage",
  txns: "transaction\\S*|txn\\S*|history|len den|lenden|लेन देन|लेनदेन|ट्रांजैक्शन\\S*|ट्रांजेक्शन\\S*|ਲੈਣ ਦੇਣ|ਲੈਣਦੇਣ|ਟ੍ਰਾਂਜੈਕਸ਼ਨ\\S*|ਟਰਾਂਜੈਕਸ਼ਨ\\S*|payments|debits|credits|entries",
  navOpen: "open|go to|goto|take me|show|dikhao|dikha\\S*|kholo|khol\\S*|खोलो|खोल\\S*|दिखाओ|दिखा\\S*|ਖੋਲ੍ਹੋ|ਖੋਲੋ|ਦਿਖਾਓ|ਵਿਖਾਓ",
  greeting: "hi|hello|hey|namaste|namaskar|sat sri akal|sat shri akal|नमस्ते|नमस्कार|ਸਤ ਸ੍ਰੀ ਅਕਾਲ|ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ|good morning|good evening",
  help: "help|madad|what can you do|kya kar sakte|मदद|सहायता|ਮਦਦ",
  thanks: "thank\\S*|shukriya|dhanyawad|dhanyavad|धन्यवाद|शुक्रिया|ਧੰਨਵਾਦ|ਸ਼ੁਕਰੀਆ",
  all: "all|sab|sabhi|saare|sare|saara|total|overall|kul|सब|सभी|सारे|कुल|ਸਾਰੇ|ਸਾਰਾ|ਕੁੱਲ|ਸਭ",
  credit: "credits|credited|received|income|jama|aaye|जमा|ਜਮ੍ਹਾਂ",
  debit: "debits|debited|payments|paid",
};

const CATS: [Category, string][] = [
  ["groceries", "grocer\\S*|grosery|groseri\\S*|ration|rashan|kirana|kiryana|sabzi|sabji|vegetables?|fruits?|doodh|milk|ग्रोसरी\\S*|ग्रॉसरी\\S*|किराना|किराने|राशन|सब्जी|दूध|ਕਰਿਆਨਾ|ਕਰਿਆਨੇ|ਰਾਸ਼ਨ|ਰਾਸਨ|ਗਰੋਸਰੀ|ਗ੍ਰੋਸਰੀ|ਸਬਜੀ|ਦੁੱਧ"],
  ["food", "food|restaurants?|dining|eating out|khana|khaana|खाना|खाने|रेस्टोरेंट|ਖਾਣਾ|ਖਾਣੇ|ਰੈਸਟੋਰੈਂਟ"],
  ["shopping", "shopping|clothes|kapde|kapda|शॉपिंग|शापिंग|कपड़े|कपडे|ਸ਼ਾਪਿੰਗ|ਸਾਪਿੰਗ|ਕੱਪੜੇ"],
  ["utilities", "bills?|electricity|bijli|recharge|internet|broadband|gas|lpg|utilit\\S*|बिजली|बिल|रिचार्ज|ਬਿਜਲੀ|ਬਿੱਲ|ਬਿਲ|ਰੀਚਾਰਜ"],
  ["transport", "transport|travel|petrol|diesel|fuel|cab|cabs|taxi|auto|rickshaw|bus|metro|पेट्रोल|ऑटो|टैक्सी|ਪੈਟਰੋਲ|ਆਟੋ|ਟੈਕਸੀ"],
  ["health", "health|medicines?|medical|dawai|dawa|davai|doctor|hospital|pharmacy|chemist|दवाई|दवा|डॉक्टर|अस्पताल|ਦਵਾਈ|ਦਵਾਈਆਂ|ਡਾਕਟਰ|ਹਸਪਤਾਲ"],
  ["entertainment", "entertainment|movies?|cinema|films?|मनोरंजन|फिल्म|ਫਿਲਮ|ਮਨੋਰੰਜਨ"],
  ["rent", "rent|kiraya|kiraaya|किराया|किराए|ਕਿਰਾਇਆ|ਕਿਰਾਏ"],
  ["insurance", "insurance|premium|bima|बीमा|ਬੀਮਾ"],
  ["donations", "donations?|daan|charity|gurudwara|दान|ਦਾਨ"],
  ["cash", "cash|atm|nakad|नकद|कैश|ਕੈਸ਼|ਨਕਦ"],
  ["transfers", "transfers|gifts?"],
  ["income", "salary|pension|पेंशन|सैलरी|ਪੈਨਸ਼ਨ|ਤਨਖਾਹ"],
];

const SCREENS: [Screen, string][] = [
  ["dashboard", "dashboard|home|main screen|होम|डैशबोर्ड|ਹੋਮ|ਡੈਸ਼ਬੋਰਡ"],
  ["transactions", K.txns],
  ["statements", K.statement],
  ["cards", K.card],
  ["settings", "settings?|सेटिंग\\S*|ਸੈਟਿੰਗ\\S*"],
];

const MONTH_WORDS: [number, string][] = [
  [1, "january|jan|जनवरी|ਜਨਵਰੀ"], [2, "february|feb|फरवरी|ਫਰਵਰੀ"], [3, "march|मार्च|ਮਾਰਚ"],
  [4, "april|apr|अप्रैल|ਅਪ੍ਰੈਲ|ਅਪਰੈਲ"], [5, "may|मई|ਮਈ"], [6, "june|jun|जून|ਜੂਨ"], [7, "july|jul|जुलाई|ਜੁਲਾਈ"],
  [8, "august|aug|अगस्त|ਅਗਸਤ"], [9, "september|sept|sep|सितंबर|सितम्बर|ਸਤੰਬਰ"], [10, "october|oct|अक्टूबर|ਅਕਤੂਬਰ"],
  [11, "november|nov|नवंबर|नवम्बर|ਨਵੰਬਰ"], [12, "december|dec|दिसंबर|दिसम्बर|ਦਸੰਬਰ"],
];

// ---------- language detection ----------
const PA_LATIN = "kinne|kinna|kinni|kite|kitte|kitta|tusi|tusin|tuhada|tuhadi|tuhade|tuhanu|tuhaanu|mainu|sanu|saanu|saada|kithe|dasso|daso|vich|hun|hunn|kidda|kiddan|kiven|te|nu|ton|hega|haiga|karo ji";
const PA_DEVA = "किन्ने|किन्ना|किन्नी|कीते|कित्ते|कित्ता|तुसीं|तुसी|तुहाडा|तुहाडी|तुहाडे|तुहानूं|मैनूं|सानूं|साडा|कित्थे|दस्सो|विच|नूं|हुण|तों|ते";
const HI_LATIN = "mera|meri|mere|mujhe|muje|mujhko|kitna|kitni|kitne|kya|kyaa|hai|hain|hua|hui|hue|huye|kharcha|kharche|dikhao|dikha|batao|bata|bataiye|karo|kar|kardo|pe|par|ka|ki|ke|ko|se|mein|aur|nahi|nahin|haan|paisa|paise|bhejo|bhej|band|wala|wali|abhi|kal|aaj|pichle|pichhle|mahine|mahina|hafte|saal|zyada|jyada|upar|sab|saare|sare|chahiye|kijiye|kariye|dijiye|bolo|accha|theek|thik|kaise|kaun|kaunsa|yeh|ye|woh|wo|kuch|maine|apna|apne|tha|thi|ji";

export function detectLanguage(raw: string): Lang {
  const t = normalize(raw);
  if (/[਀-੿]/.test(t)) return "pa";
  if (/[ऀ-ॿ]/.test(t)) return has(t, PA_DEVA) ? "pa" : "hi";
  if (has(t, PA_LATIN)) return "pa";
  if (has(t, HI_LATIN)) return "hinglish";
  return "en";
}

// ---------- entity extraction ----------
function periodFrom(t: string): Period | undefined {
  const today = todayISO();
  const { y, m } = parseISO(today);
  const monthRange = (yy: number, mm: number, kind: PeriodKind): Period => {
    const end = ymd(yy, mm, daysInMonth(yy, mm));
    return { kind, start: ymd(yy, mm, 1), end: end > today ? today : end, month: mm, year: yy };
  };
  if (has(t, "this month|is month|iss month|is mahine|iss mahine|is mahina|current month|इस महीने|इस महीना|इस मंथ|ਇਸ ਮਹੀਨੇ|ਐਸ ਮਹੀਨੇ|ਇਸ ਮੰਥ")) return monthRange(y, m, "this_month");
  if (has(t, "last month|previous month|pichle mahine|pichhle mahine|pichla mahina|pichhla mahina|pichle month|pichhle month|पिछले महीने|पिछला महीना|पिछले मंथ|ਪਿਛਲੇ ਮਹੀਨੇ|ਪਿਛਲਾ ਮਹੀਨਾ|ਪਿਛਲੇ ਮੰਥ")) {
    const p = addMonths(y, m, -1);
    return monthRange(p.y, p.m, "last_month");
  }
  const nDays = t.match(/(?:last|pichle|pichhle|पिछले|ਪਿਛਲੇ) (\d{1,3}) (?:days|din|दिन|ਦਿਨ)/u);
  if (nDays) { const n = +nDays[1]; return { kind: "last_n_days", start: addDays(today, -(n - 1)), end: today, n }; }
  const nMonths = t.match(/(?:last|pichle|pichhle|पिछले|ਪਿਛਲੇ) (\d{1,2}) (?:months|mahine|महीने|ਮਹੀਨੇ)/u);
  if (nMonths) { const n = +nMonths[1]; const p = addMonths(y, m, -(n - 1)); return { kind: "last_n_months", start: ymd(p.y, p.m, 1), end: today, n }; }
  if (has(t, "this week|is hafte|iss hafte|is week|इस हफ्ते|इस सप्ताह|ਇਸ ਹਫਤੇ")) {
    const dow = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7;
    return { kind: "this_week", start: addDays(today, -dow), end: today };
  }
  if (has(t, "last week|pichle hafte|pichhle hafte|पिछले हफ्ते|पिछले सप्ताह|ਪਿਛਲੇ ਹਫਤੇ")) {
    const dow = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7;
    const start = addDays(today, -dow - 7);
    return { kind: "last_week", start, end: addDays(start, 6) };
  }
  if (has(t, "today|aaj|आज|ਅੱਜ")) return { kind: "today", start: today, end: today };
  if (has(t, "yesterday|kal|कल|ਕੱਲ੍ਹ|ਕੱਲ")) { const d = addDays(today, -1); return { kind: "yesterday", start: d, end: d }; }
  if (has(t, "this year|is saal|iss saal|इस साल|ਇਸ ਸਾਲ")) return { kind: "this_year", start: ymd(y, 1, 1), end: today };
  for (const [mm, words] of MONTH_WORDS) {
    if (has(t, words)) {
      const yr = t.match(/\b(20\d{2})\b/);
      let yy = yr ? +yr[1] : y;
      if (!yr && mm > m) yy -= 1;
      return monthRange(yy, mm, "month");
    }
  }
  return undefined;
}

const NUM_WORDS: Record<string, number> = {
  one: 1, ek: 1, "एक": 1, "ਇੱਕ": 1, two: 2, do: 2, "दो": 2, "ਦੋ": 2, three: 3, teen: 3, "तीन": 3, "ਤਿੰਨ": 3,
  four: 4, char: 4, chaar: 4, "चार": 4, "ਚਾਰ": 4, five: 5, paanch: 5, panch: 5, "पांच": 5, "ਪੰਜ": 5,
  ten: 10, das: 10, "दस": 10, "ਦਸ": 10, twenty: 20, bees: 20, "बीस": 20, "ਵੀਹ": 20, fifty: 50, pachas: 50, "पचास": 50, "ਪੰਜਾਹ": 50,
};
const MULT = "k|thousand|hazar|hazaar|hajar|hajaar|हजार|ਹਜਾਰ|lakh|lac|lakhs|लाख|ਲੱਖ|hundred|sau|सौ|ਸੌ";
function multOf(w?: string) {
  if (!w) return 1;
  if (/^(k|thousand|hazar|hazaar|hajar|hajaar|हजार|ਹਜਾਰ)$/u.test(w)) return 1000;
  if (/^(lakh|lac|lakhs|लाख|ਲੱਖ)$/u.test(w)) return 100000;
  return 100;
}

interface NumHit { value: number; index: number; end: number; raw: string }
function numbers(t: string): NumHit[] {
  const out: NumHit[] = [];
  const re = new RegExp(`(\\d+(?:\\.\\d+)?)\\s?(${normScript(MULT)})?(?=\\s)`, "gu");
  for (const mt of t.matchAll(re)) out.push({ value: parseFloat(mt[1]) * multOf(mt[2]), index: mt.index!, end: mt.index! + mt[0].length, raw: mt[0] });
  const wre = new RegExp(`(?<=\\s)(${Object.keys(NUM_WORDS).map(normScript).join("|")}) (${normScript(MULT)})(?=\\s)`, "gu");
  for (const mt of t.matchAll(wre)) out.push({ value: NUM_WORDS[mt[1]] * multOf(mt[2]), index: mt.index!, end: mt.index! + mt[0].length, raw: mt[0] });
  return out;
}

export function extractEntities(t: string, beneficiaries: { id: string; aliases: string[] }[] = []): Entities {
  const e: Entities = {};
  for (const [c, words] of CATS) if (has(t, words)) { e.category = c; break; }
  if (has(t, K.all)) e.allCategories = true;
  const p = periodFrom(t);
  if (p) { e.period = p; if (p.month) { e.month = p.month; e.year = p.year; } }
  for (const [s, words] of SCREENS) if (has(t, words)) { e.screen = s; break; }

  if (has(t, "debit|डेबिट|ਡੈਬਿਟ|ਡੇਬਿਟ")) e.cardKind = "debit";
  if (has(t, "credit|क्रेडिट|ਕ੍ਰੈਡਿਟ|ਕਰੈਡਿਟ")) e.cardKind = e.cardKind ? undefined : "credit";
  const last4 = has(t, K.card)
    ? t.match(/(?:ending(?: in)?|last digits)\s(\d{4})(?=\s)/u) || t.match(/(?<=\s)(\d{4})\s(?:wala|vala|वाला|ਵਾਲਾ|card|कार्ड|ਕਾਰਡ)/u)
    : null;
  if (last4) e.cardLast4 = last4[1];

  // Amounts with context
  const nums = numbers(t).filter((n) => !(n.value >= 2000 && n.value <= 2100 && /20\d\d/.test(n.raw) && e.month) && n.raw.trim() !== e.cardLast4);
  for (const n of nums) {
    const before = t.slice(Math.max(0, n.index - 24), n.index);
    const after = t.slice(n.end, n.end + 26);
    if (/(above|over|more than|greater than|at least|atleast|minimum|upar|uper|zyada|jyada|adhik)\s(?:rs\s)?$/u.test(before) || /^\s?(?:rs\s|rupees?\s|rupaye\s|रुपये\s|ਰੁਪਏ\s)?(se zyada|se jyada|se upar|se adhik|plus|से ज्यादा|से जादा|से ऊपर|से अधिक|ਤੋਂ ਵੱਧ|ਤੋਂ ਜਿਆਦਾ|ਤੋਂ ਉੱਪਰ|ਤੋਂ ਉਪਰ|or more|and above)/u.test(after)) {
      e.minAmount = n.value; continue;
    }
    if (/(below|under|less than|upto|up to|within)\s(?:rs\s)?$/u.test(before) || /^\s?(?:rs\s|rupees?\s)?(se kam|से कम|ਤੋਂ ਘੱਟ|or less)/u.test(after)) {
      e.maxAmount = n.value; continue;
    }
    if (n.value <= 50 && /^\s?(transactions?|txns?|entries|payments|लेन|ਲੈਣ|ट्रांजैक्शन|ਟ੍ਰਾਂਜੈਕਸ਼ਨ)/u.test(after)) { e.limit = n.value; continue; }
    if (e.period?.n && n.value === e.period.n) continue;
    if (e.amount == null || n.value > e.amount) e.amount = n.value;
  }
  if (has(t, K.credit)) e.txnType = "credit";
  else if (has(t, K.debit)) e.txnType = "debit";

  for (const b of beneficiaries) {
    if (b.aliases.some((a) => has(t, a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))) { e.beneficiaryId = b.id; break; }
  }
  if (!e.beneficiaryId) {
    const m = t.match(/(?:to|ko|nu|को|नूं|ਨੂੰ)\s([^\s\d]+)/u) || t.match(/([^\s\d]+)\s(?:ko|nu|को|नूं|ਨੂੰ)\s/u);
    if (m && !/^(rs|me|my|the|send|bhej\S*|paise|rupees?)$/u.test(m[1])) e.recipientRaw = m[1];
  }
  return e;
}

// ---------- intent ----------
export function understand(raw: string, beneficiaries: { id: string; aliases: string[] }[] = []): NluResult {
  const t = normalize(raw);
  const lang = detectLanguage(raw);
  const entities = extractEntities(t, beneficiaries);
  const matched: string[] = [];
  const isCorrection = has(t, K.correction);
  const words = t.trim().split(" ").length;
  let intent: Intent = "unknown";

  const speakVerb = has(t, "speak|talk|bolo|boliye|bol|बोलो|बोलिए|ਬੋਲੋ|ਬੋਲੋ ਜੀ");
  if (has(t, K.repeat) && words <= 6 && !has(t, K.spend) && !has(t, K.txns)) intent = "repeat";
  else if (has(t, K.slower) && (speakVerb || words <= 4)) intent = "slower";
  else if (has(t, K.faster) && (speakVerb || words <= 4)) intent = "faster";
  else if (has(t, K.simplify) && words <= 8 && !has(t, K.spend)) intent = "simplify";
  else if (has(t, K.support)) intent = "support";
  else if (has(t, K.card) && has(t, K.block)) intent = "block_card";
  else if (has(t, K.transfer) && (entities.amount != null || entities.beneficiaryId || entities.recipientRaw)) intent = "initiate_transfer";
  else if (has(t, K.statement) && !has(t, "open|kholo|खोलो|ਖੋਲ੍ਹੋ") ) intent = "get_statement";
  else if (has(t, K.txns) && !(has(t, K.navOpen) && !entities.period && entities.minAmount == null && !entities.category && !entities.allCategories && words <= 4)) intent = "get_transactions";
  else if (has(t, K.spend)) intent = "analyse_expenses";
  else if (entities.minAmount != null || entities.maxAmount != null) intent = "get_transactions";
  else if (has(t, K.balance)) intent = "get_balance";
  else if (entities.screen && (has(t, K.navOpen) || words <= 3)) intent = "navigate";
  else if (has(t, K.transfer)) intent = "initiate_transfer";
  else if (has(t, K.statement)) intent = "get_statement";
  else if (has(t, K.help)) intent = "help";
  else if (has(t, K.greeting)) intent = "greeting";
  else if (has(t, K.thanks)) intent = "thanks";
  if (intent === "get_statement" && has(t, "open|kholo|खोलो|ਖੋਲ੍ਹੋ") && !entities.period) intent = "navigate";
  matched.push(intent);
  return { lang, intent, isCorrection, entities, matched };
}

// ---------- confirmation parsing (deterministic, never delegated to the LLM) ----------
const YES_START = "yes|yeah|yep|yup|haan|haa|han|ha|ji haan|haan ji|confirm|confirmed|ok|okay|sure|go ahead|proceed|theek hai|thik hai|हां|जी हां|हां जी|ठीक है|ਹਾਂ|ਹਾਂਜੀ|ਹਾਂ ਜੀ|ਠੀਕ ਹੈ|ਜੀ ਹਾਂ";
const YES_EXACT = /^(kar do|kardo|karo|do it|ok do it|कर दो|करो|ਕਰ ਦਿਓ|ਕਰ ਦਿਉ|ਕਰੋ|bhej do|भेज दो|ਭੇਜ ਦਿਓ|block kar do|ब्लॉक कर दो|ਬਲਾਕ ਕਰ ਦਿਓ)$/u;
const NO_ANY = "no|nope|nahi|nahin|nai|mat|cancel\\S*|don't|dont|stop|ruko|rehne do|रहने दो|नहीं|नही|मत|रुको|कैंसल|ਨਹੀਂ|ਨਹੀ|ਨਾ|ਰੁਕੋ|ਰਹਿਣ ਦਿਓ|ਕੈਂਸਲ";

export function confirmation(raw: string): "yes" | "no" | null {
  const t = normalize(raw);
  const trimmed = t.trim();
  if (has(t, NO_ANY)) return "no";
  if (YES_EXACT.test(trimmed)) return "yes";
  const startRe = new RegExp(`^(?:${normScript(YES_START)})(?=\\s|$)`, "u");
  if (startRe.test(trimmed)) {
    // Refuse to treat it as "yes" if the rest of the sentence is a different request.
    if (has(t, K.balance) || has(t, K.spend) || has(t, K.statement) || has(t, K.txns)) return null;
    return "yes";
  }
  return null;
}
