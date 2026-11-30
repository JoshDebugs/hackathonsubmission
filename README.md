# BankVoice: Your Bank. Your Voice. Your Way.

A working, mobile-first prototype of an accessibility-first, multilingual voice layer for Indian banking apps.
It understands **English, हिन्दी, Hinglish and ਪੰਜਾਬੀ** (Latin, Devanagari and Gurmukhi scripts, including code-switching), keeps conversational context, and runs **real backend functions** that update the UI. It does not just tell you where to click.

> ⚠️ Prototype only. All customers, balances, transactions and cards are **fictional**. Nothing connects to a real bank and no real money moves.

## Run it

```bash
git clone https://github.com/JoshDebugs/hackathonsubmission.git
cd hackathonsubmission
npm install
cp .env.example .env.local   # then paste your GEMINI_API_KEY (optional)
npm run dev                  # http://localhost:3000
```

Log in with **Use demo account** (Harpreet Kaur, `BV1001` / PIN `1234`). A second customer, `BV1002` / `5678`, shows that each customer sees only their own data.

Use **Chrome or Edge** for voice input. They provide the Web Speech API, which needs internet. Every other browser can use the text box and the suggestion chips.

**Gemini AI (recommended):** copy `.env.example` to `.env.local`, set `GEMINI_API_KEY=` to your key from Google AI Studio, then restart `npm run dev`. Check it with **Settings → Test Gemini connection**.
Gemini routes every request through structured function calling (`route_banking_request`, function-calling mode `ANY`). The deterministic multilingual rule engine cross-checks each call and takes over instantly if Gemini is slow, unavailable or the key is rejected. Without a key, the app runs fully offline on the rule engine, and the assistant header shows which mode is active. Optional settings: `GEMINI_MODEL` (default `gemini-flash-latest`, with `gemini-2.5-flash` as fallback) and `BANKVOICE_AI_MODE=fallback` (rules first, Gemini only for requests the rules can't parse — lowest latency).

## Demo script (also available as one-tap chips in the assistant)

1. **Hinglish:** "Mera is month groceries pe kitna kharcha hua?" → detects groceries and this month, calls `analyse_expenses`, and shows the total, a merchant breakdown chart and a comparison with last month.
2. **Punjabi:** "Te pichhle mahine kinne paise kharch kite?" → keeps *groceries* from context, switches to last month, and **replies in Punjabi** (Gurmukhi text, spoken aloud).
3. **Interruption:** tap the mic while it is speaking (or type), then say "Actually, show me all transactions above ₹1,000" → speech stops, "all" clears the category, the date range is kept, `get_transactions` runs, and the app **navigates to Transactions** with the filters applied.
4. **Card block:** "Mera debit card block kar do" → identifies the debit card (or asks which card if it's ambiguous), explains the consequences and asks for confirmation. Say "Haan" or tap *Yes, confirm*. Only then does the card status change to **BLOCKED**, and the app opens the Cards screen.

More to try: "What's my balance?", "Amit ko 2000 bhej do" (transfer with confirmation), "पिछले महीने का स्टेटमेंट दिखाओ", "Thoda dheere bolo", "dobara bolo" (repeat), "I want to talk to a human" (support handoff with conversation summary).

Use **Settings → Reset demo data** to restore the starting state between runs.

## Architecture

```
Mic (Web Speech STT, hi-IN / en-IN / pa-IN)  or  text box
        │
        ▼
POST /api/assistant ──► src/lib/assistant.ts (orchestrator)
        │   1. Language detection (script + lexical markers)       src/lib/nlu.ts
        │   2. Intent + entity extraction: Gemini function calling (route_banking_request),
        │      cross-checked by deterministic multilingual rules       src/lib/llm.ts
        │   3. Session context manager (language, category, date range,
        │      amount filters, pending actions, missing details)
        │   4. Structured function call ──► API gateway               src/lib/bank.ts
        │        • session check, customer-level access control, input validation, audit log
        │        • get_balance, get_transactions, analyse_expenses, get_statement,
        │          navigate_to_screen, initiate_transfer, block_card, support handoff
        │   5. Mock database (fictional customers, accounts, 6 months of consistent
        │      transactions with running balances, cards, beneficiaries, statements)
        │   6. Response templates in 4 languages, filled ONLY from gateway results
        ▼
JSON reply: text + speech + UI actions (navigate, filter, refresh) + visual + pipeline trace
        │
        ▼
Browser TTS (speechSynthesis) with adjustable speed. Punjabi falls back to a Hindi voice
reading an automatic Gurmukhi→Devanagari transliteration when no pa-IN voice exists.
```

Every assistant reply has a **"How this was handled"** panel that shows the detected language, intent, entities, context decisions, the exact function call, the gateway check and the database result.

## Safety and accessibility choices

- Voice is **never** used for authentication. The simulated login stands in for the bank's own login.
- The gateway decides whose data can be read from the session. A request for another customer ID is rejected.
- Transfers, card blocks and support handoffs are **two-step**. The function validates first and holds the action as pending. It runs only after an explicit yes, which is checked by deterministic code, never by the AI model. Each pending action can run only once.
- **Repeat never re-runs an action.** It replays the last answer only, either on the device or as a text-only reply from the server.
- Missing or ambiguous details (which card? how much? to whom?) lead to a **clarifying question**, not a guess. Transfers go only to saved beneficiaries, with a limit and a balance check.
- Financial figures always come from backend results. Gemini only routes requests into predefined functions and never sees balances.
- Accessibility: large readable type, high-contrast and large-text modes, adjustable speech speed (also by voice), simple-answer mode, stop and repeat controls, clear IDLE / LISTENING / PROCESSING / RESPONDING states, honest handling of microphone, speech-service and backend errors, and normal visual navigation kept alongside voice.

## Project layout

- `src/lib/shared.ts`: shared types and formatting
- `src/lib/bank.ts`: mock DB, auth sessions, API gateway functions
- `src/lib/nlu.ts`: multilingual language, intent and entity rules, confirmation parser
- `src/lib/llm.ts`: Gemini function calling for intent routing (REST, key stays server-side)
- `src/lib/assistant.ts`: orchestrator, context manager, 4-language responses
- `src/app/api/*`: auth, bank and assistant routes
- `src/components/BankApp.tsx`: dashboard, transactions, statements, cards, settings, voice assistant
