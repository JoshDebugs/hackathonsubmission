<div align="center">

# 🎙️ BankVoice

### Your Bank. Your Voice. Your Way.

**An accessibility-first, multilingual voice layer that lets anyone in India bank just by talking — in English, हिन्दी, Hinglish or ਪੰਜਾਬੀ.**

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini-function%20calling-8E75B2?logo=googlegemini&logoColor=white)
![Languages](https://img.shields.io/badge/languages-EN%20%7C%20HI%20%7C%20Hinglish%20%7C%20PA-F59E0B)
![Data](https://img.shields.io/badge/data-100%25%20fictional-lightgrey)

<img src="docs/screenshots/02-hinglish-expense.jpg" alt="BankVoice dashboard with the voice assistant answering a Hinglish question about grocery spending with a merchant breakdown chart" width="860" />

</div>

> **Prototype notice:** every customer, balance, transaction and card in this project is fictional. BankVoice never connects to a real bank and never moves real money.

---

## 💡 The problem

Banking apps and phone menus make simple things hard. Customers dig through screens to find a balance, fight rigid IVR menus, and repeat themselves when speech recognition fails. The people hit hardest are **elderly customers, people new to smartphones, and anyone more comfortable in a regional language than in English**. They meet these barriers every time they check a balance, look for a transaction, download a statement or manage a card.

## ✨ The solution

BankVoice is **not** another bank and **not** a generic chatbot. It is an intelligent voice layer a bank can drop into its existing app through an SDK or API. After the customer signs in through the bank's usual login, they can simply say what they need, and BankVoice **runs the real banking function and updates the screen**. It does not just tell them where to click.

| | |
|---|---|
| 🗣️ **Speak naturally, in any mix** | Understands English, Hindi, Hinglish and Punjabi in Latin, Devanagari and Gurmukhi scripts, including code-switching mid-sentence, and replies in the language you used. |
| 🧠 **Remembers the conversation** | Follow-ups like *"What about last month?"* keep the category, date range and pending task, so you never repeat yourself. |
| ⚡ **Does the task, not just the talking** | Balance, filtered transactions, spending analysis with charts, statements with download, voice navigation, transfers and card blocking. |
| 🛡️ **Safe by design** | Sensitive actions are validated, explained, and held until you explicitly say yes. Voice is never used as a password. |
| ♿ **Built for accessibility** | Large readable type, high contrast, adjustable speech speed (*"thoda dheere bolo"*), simple-answer mode, stop and repeat, and clear on-screen states. |
| 🤝 **Human handoff** | Creates a support request with a summary of the conversation, so the customer doesn't have to start over. |

---

## 🎬 The 60-second demo

All of these are one-tap chips in the assistant, so the demo also works without a microphone.

<table>
<tr>
<td width="50%" valign="top">

**1 · Hinglish question**<br/>
*"Mera is month groceries pe kitna kharcha hua?"*<br/>
BankVoice detects the category and date range, calls `analyse_expenses`, and shows the total, a merchant breakdown and a comparison with last month.

<img src="docs/screenshots/02-hinglish-expense.jpg" alt="Hinglish grocery spending answer with chart" />
</td>
<td width="50%" valign="top">

**2 · Punjabi follow-up**<br/>
*"Te pichhle mahine kinne paise kharch kite?"*<br/>
It keeps *groceries* from context, switches the period to last month, and **answers in Punjabi** (Gurmukhi on screen, spoken aloud).

<img src="docs/screenshots/04-punjabi-followup.jpg" alt="Punjabi follow-up answered in Gurmukhi" />
</td>
</tr>
<tr>
<td width="50%" valign="top">

**3 · Interruption in English**<br/>
*"Actually, show me all transactions above ₹1,000."*<br/>
Speech stops at once. *"All"* clears the category, the date range is kept, `get_transactions` runs, and the app **navigates to Transactions** with the filters applied.

<img src="docs/screenshots/05-interrupt-transactions.jpg" alt="Transactions screen filtered to last month above 1000 rupees" />
</td>
<td width="50%" valign="top">

**4 · Card blocking with consent**<br/>
*"Mera debit card block kar do"* → *"Haan"*<br/>
It identifies the card, explains the consequences and waits. The card turns **BLOCKED** only after an explicit yes.

<img src="docs/screenshots/06-card-confirm.jpg" alt="Card block confirmation card with warning" />
</td>
</tr>
<tr>
<td width="50%" valign="top">

**Status changes only after approval**

<img src="docs/screenshots/07-card-blocked.jpg" alt="Cards screen showing the debit card blocked" />
</td>
<td width="50%" valign="top">

**Every answer is explainable.** Open *"How this was handled"* to see the Gemini function call, the rule-engine cross-check, the gateway check and the database result.

<img src="docs/screenshots/03-pipeline-trace.jpg" alt="Pipeline trace showing Gemini function call and rule cross-check" />
</td>
</tr>
</table>

More to try: *"What's my balance?"* · *"Amit ko 2000 bhej do"* · *"पिछले महीने का स्टेटमेंट दिखाओ"* · *"Thoda dheere bolo"* · *"dobara bolo"* · *"I want to talk to a human"*

---

## 🏗️ How it works

```mermaid
flowchart LR
    U["🎙️ Customer speaks or types<br/>EN · हिन्दी · Hinglish · ਪੰਜਾਬੀ"] --> STT["Speech-to-text<br/>browser Web Speech API"]
    STT --> O["Conversation orchestrator"]
    O --> L["Language detection<br/>script + Hindi/Punjabi markers"]
    O --> N["Intent + entities<br/>Gemini function calling"]
    R["Deterministic multilingual<br/>rule engine"] -.->|cross-check and fallback| N
    O --> C["Session context<br/>language · category · dates · pending action"]
    C --> G["Banking API gateway<br/>session · customer-level access · validation · audit"]
    G --> D[("Mock database<br/>fictional customers, cards, 6 months of transactions")]
    G --> T["Reply templates in 4 languages<br/>figures only from backend results"]
    T --> UI["UI actions<br/>navigate · filter · refresh · charts"]
    T --> TTS["Text-to-speech<br/>adjustable speed · stop · repeat"]
```

**Why Gemini and a rule engine?** Gemini (`gemini-2.5-flash`) routes every request through a typed function declaration, `route_banking_request`, with function-calling mode `ANY`. That handles open-ended phrasing. A deterministic multilingual rule engine checks every Gemini call: exact rupee amounts, explicit "all / sab / ਸਾਰੇ", and script-based language detection. It also takes over instantly if Gemini is slow (over 4.5 s), overloaded or offline. The result is AI flexibility with demo-day reliability, and each answer's trace shows whether the two engines agreed.

### Safe actions, step by step

```mermaid
sequenceDiagram
    participant C as Customer
    participant B as BankVoice
    participant G as API gateway
    C->>B: Mera debit card block kar do
    B->>G: block_card(card_dc) — validate only
    G-->>B: Held as pending action (card still active)
    B-->>C: Explains consequences, asks for yes or no
    C->>B: Haan
    Note over B: Deterministic yes/no parser — never the AI model
    B->>G: Execute pending action (single use)
    G-->>B: Card blocked, reference BVC1001
    B-->>C: Confirms aloud and opens the Cards screen
```

---

## 🛡️ Safety by design

- **Voice is never authentication.** The simulated PIN login stands in for the bank's own login. In production, authentication, permissions and execution stay bank-controlled.
- **Customer-level access control.** The gateway takes the customer ID from the server session, never from the AI model or the browser. A request for another customer is rejected and audited.
- **Two-step sensitive actions.** Transfers, card blocks and support handoffs are validated, held as pending, and run only after an explicit yes. A deterministic parser checks the yes, never the LLM, and each pending action runs at most once.
- **Repeat never repeats an action.** "Repeat" replays the last answer only.
- **No invented numbers.** Every amount the assistant says comes from a gateway result. Gemini only picks the function and its arguments and never sees balances.
- **Ask, don't guess.** Missing or ambiguous details (which card? how much? to whom?) get a clarifying question. Transfers go only to saved beneficiaries, with a ₹50,000 per-transfer limit and a balance check.
- **Honest failures.** Microphone denial, unclear speech, an AI outage and backend errors are all reported plainly, with no fabricated results.
- **Secrets stay server-side.** The Gemini key lives in `.env.local` and is only used by the server.

## ♿ Accessibility

Large readable type · large-text and high-contrast modes · speech speed from 0.6× to 1.4× (also by voice) · simple-answer mode · stop, repeat and tap-to-interrupt · clear **IDLE / LISTENING / PROCESSING / RESPONDING** states · text fallback with one-tap suggestions · normal visual navigation kept alongside voice · mobile-first layout with a large mic button.

<p align="center"><img src="docs/screenshots/08-mobile.jpg" alt="BankVoice mobile layout with bottom navigation and central microphone button" width="300" /></p>

---

## 🧰 Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Speech | Browser Web Speech API: speech-to-text (`hi-IN`, `en-IN`, `pa-IN`) and `speechSynthesis` text-to-speech |
| AI | Google Gemini function calling (REST, server-side) + deterministic multilingual rule engine |
| Backend | Next.js route handlers: auth, banking gateway, assistant orchestrator |
| Data | In-memory mock database with consistent fictional customers, cards, beneficiaries, transactions and statements |

Punjabi speech: when the device has no Punjabi voice, BankVoice transliterates the Gurmukhi reply to Devanagari automatically so a Hindi voice can read it aloud.

## 🚀 Run it locally

```bash
git clone https://github.com/JoshDebugs/hackathonsubmission.git
cd hackathonsubmission
npm install
cp .env.example .env.local   # add your GEMINI_API_KEY (optional)
npm run dev                  # open http://localhost:3000
```

| Demo customer | Customer ID | PIN |
|---|---|---|
| Harpreet Kaur (primary demo) | `BV1001` | `1234` |
| Ramesh Iyer | `BV1002` | `5678` |

- Click **Use demo account** on the login screen to sign in instantly.
- Use **Chrome or Edge** for voice input. Any browser works with typing and the suggestion chips.
- Check your Gemini key in **Settings → Test Gemini connection**. Without a key, BankVoice runs fully offline on the rule engine.
- Use **Settings → Reset demo data** to restore the starting state between demos.

<details>
<summary><b>Optional environment variables</b></summary>

| Variable | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | none | Enables Gemini. Get one at [Google AI Studio](https://aistudio.google.com/apikey). |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Preferred model. Falls back to `gemini-flash-latest`, then `gemini-flash-lite-latest` when it is busy or missing. |
| `GEMINI_TIMEOUT_MS` | `4500` | Longest wait for Gemini before the rule engine answers. |
| `BANKVOICE_AI_MODE` | `primary` | `primary`: Gemini routes everything and the rules cross-check. `fallback`: rules first, Gemini only for what they can't parse. |

</details>

## 📁 Project structure

```
src/
├── app/
│   ├── page.tsx                 # Simulated bank login
│   ├── bank/page.tsx            # Authenticated app
│   └── api/
│       ├── auth/route.ts        # Login / logout / session
│       ├── bank/route.ts        # Overview, transactions, statements, cards, AI health check
│       └── assistant/route.ts   # Conversational endpoint
├── components/BankApp.tsx       # Dashboard, screens, voice assistant, charts
└── lib/
    ├── assistant.ts             # Orchestrator, context manager, 4-language replies
    ├── nlu.ts                   # Multilingual language, intent and entity rules
    ├── llm.ts                   # Gemini function calling with timeouts and model fallback
    ├── bank.ts                  # Mock DB, auth sessions, permission-checked gateway
    └── shared.ts                # Shared types and formatting
```

---

## 📈 Impact and how we'd measure it

**Who benefits:** all Indian banking customers. Everyday users get faster banking without menus. Elderly customers, people with limited digital literacy and regional-language speakers get a more independent way to bank. An initial **1,000-customer pilot** could prove the impact before banks roll it out to millions through their existing apps.

| Pilot target | How we'd measure it |
|---|---|
| **≥ 80%** of supported voice tasks completed successfully | Task completion rate per intent and per language |
| **30% less time** on common banking tasks vs. tapping through screens | Time-to-complete, voice vs. conventional navigation |
| Equal quality across languages and user groups | Language-wise accuracy, satisfaction scores, results by age group and digital-literacy level |

**Main risk:** speech recognition can struggle with regional accents, background noise and mixed-language speech, and a misheard banking request matters. **Mitigation:** bank-controlled authentication, permission-checked operations, clarifying questions, explicit confirmation for sensitive actions, and conventional navigation always available as a fallback.

## 🗺️ Roadmap

- More Indian languages (Tamil, Bengali, Marathi, Gujarati, …) and Indic speech models tuned for accents and noisy environments
- A packaged SDK and API for banks' Android, iOS and web apps
- A phone-banking (IVR) channel using the same conversational core
- Live integration with a bank's real APIs, with the bank's own authentication and consent flows

---

<div align="center">

**BankVoice** · Banking should be a conversation, not a maze of menus. 🇮🇳

<sub>Prototype for demonstration only · fictional data · no real accounts or transactions</sub>

</div>
