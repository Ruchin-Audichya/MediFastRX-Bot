<div align="center">

<img src="docs/logo.svg" width="88" alt="MediFast logo" />

# MediFast

**Need a medicine at 2 AM? Find who has it.**

Type the medicine. MediFast asks every pharmacy near you that is open right now,<br />
and you watch them answer live. Then call, reserve, or walk in.

[![CI](https://github.com/Ruchin-Audichya/MediFastRX-Bot/actions/workflows/test.yml/badge.svg)](https://github.com/Ruchin-Audichya/MediFastRX-Bot/actions/workflows/test.yml)
![Node](https://img.shields.io/badge/Node-24-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
[![Telegram](https://img.shields.io/badge/Telegram-@MediFast2__bot-26A5E4?logo=telegram&logoColor=white)](https://t.me/MediFast2_bot)
![SQLite](https://img.shields.io/badge/SQLite-built--in-003B57?logo=sqlite&logoColor=white)

<img src="docs/screenshots/studio.png" alt="Demo Studio: customer chat, live map of answers, and pharmacist chat side by side" />

</div>

---

## 💡 The idea

You have a prescription. The first chemist doesn't have one of the medicines. Neither does the second.

Apps that list pharmacy stock don't fix this, because small chemists can't keep a stock database up to date.

**MediFast asks the pharmacist instead.** Your list goes to every participating pharmacy near you at the same time. Each one answers in a few taps. You know where to go before you leave home.

## 🔎 Medicine + pincode → where to get it

Search on the website (`/find`) or type a 6-digit pincode to the bot. MediFast first confirms the exact product; strength and form are never guessed. Then it asks three sources in parallel. Each source says exactly how much it knows:

| Option | What you see | How sure we are |
| --- | --- | --- |
| **1. Ask pharmacies near you** | How many participating chemists are within 2–5 km. One tap sends them your request, no sign-up needed. | ✅ **Pharmacist confirms.** Nothing is shown until a pharmacist answers. |
| **2. Pharmacies on the map** | Real pharmacies from OpenStreetMap, with distance, phone, opening hours and directions | 🟡 **Stock unknown.** Call before you go. |
| **3. Buy online** | Tata 1mg, PharmEasy, Apollo 24\|7 and Netmeds, then Blinkit last as the quick-delivery fallback | ⚪ **Not checked by MediFast.** The platform shows its own price, stock and delivery. |

A source that fails or times out shows as *unavailable*; the others still answer. Habit-forming medicines are never broadcast to pharmacies or linked to online platforms. Prescription medicines carry a ℞ note on every option.

**Why no Blinkit or 1mg stock check?** None of these platforms has a public availability API. The community Blinkit MCP server uses a reverse-engineered endpoint, and its browser fallback marks every result `in_stock: true`. So MediFast opens each platform's own search page instead, and labels it honestly.

Pincodes come from the India Post directory (`npm run import:pincodes -- all_india_pincode.csv`). For anything not imported, MediFast falls back to OpenStreetMap Nominatim and caches the result.

## ✨ How asking nearby works

| | |
| --- | --- |
| **1. 🧾 Make your list** | Type `Dolo 650`, paste a list, or send a photo of your prescription. You confirm the exact strength and form. |
| **2. 📡 Ask nearby** | Pick 1, 2 or 5 km. Your list goes to every participating pharmacy in that circle. |
| **3. ⚡ Watch answers arrive** | Pharmacists tap ✅ have · ⏳ by tomorrow · 🔁 other brand · ❌ no. One message in your chat updates itself. |
| **4. 🎟 Reserve and pick up** | Reserve the best shop, or split your list across two. Show your 4-digit code and pay at the counter. |

<p align="center">
  <img src="docs/screenshots/board-phone.png" width="250" alt="Live answers" />
  &nbsp;
  <img src="docs/screenshots/pickup-phone.png" width="250" alt="Pickup code" />
  &nbsp;
  <img src="docs/screenshots/desk-phone.png" width="250" alt="Pharmacy desk" />
</p>
<p align="center"><sub>Live answers · Pickup code · Pharmacy desk</sub></p>

## 🏪 For pharmacies

- Requests arrive in **Telegram**, on the phone already at the counter. No new app.
- **One tap per medicine.** No stock spreadsheets, ever.
- Customers walk in with a code and their items already set aside.
- Sign up by sending `/partner` to the bot. An admin checks the licence before you go live.

## 🌙 Late-night medicine finder (the demo in 30 seconds)

1. Open the website, type `Dolo 650`, and enter pincode `302021` or tap **📍 Use my location**.
2. MediFast asks the pharmacies near you **that are open now** (hours are stored per shop; some are 24×7).
3. The answers arrive live on the same page: ✅ Available · ⏳ by tomorrow · 🔁 other brand · ❌ no. Call, get directions, or reserve for a pickup code.

In demo mode it works in **any city**: if fewer than 3 participating pharmacies are open nearby, MediFast creates a small *fictional* network around you, named "(demo)" and answered by the simulator. Outside demo mode nothing is ever invented. A 112/108 notice is always shown for real emergencies.

## 🧠 Ask questions: RAG, free and grounded

Ask "Is Dolo same as Crocin?", "Difference between Pan 40 and Pan D?" or "Are pharmacies open at night?" on Telegram or the Medicines page.

- **Retrieve:** SQLite full-text search (FTS5, BM25 ranking, stemming) over our own data: the catalog, per-salt facts, the Jan Aushadhi list when imported, and the help FAQ. Free, offline, no API key.
- **Generate (optional):** any **free** OpenAI-compatible model. [Ollama](https://ollama.com) on your laptop (`LLM_BASE_URL=http://localhost:11434/v1`, `LLM_MODEL=qwen2.5:3b`), or Groq's or OpenRouter's free tiers. The model sees only the numbered sources and must cite them; an uncited or dose-like reply is thrown away.
- **Without a model,** the answer is the retrieved facts themselves, with sources. The demo never depends on an AI service.
- **Safety first, no AI involved:** emergency words get 112/108, self-harm gets Tele-MANAS 14416, and dosing or "which medicine for fever" questions are never answered.

## 💊 Medicine knowledge, without an AI

Ask the bot `what is Pan D`, `brands of paracetamol`, `generic of Telma 40` or `Thyronorm 50 kya hai`, or search on the website's **Medicines** page. Answers are built from structured data, not a language model: exact composition, other brands with the *same* composition, strengths, therapeutic group, ℞ status and, once imported, the official **Jan Aushadhi** generic with its MRP. Every answer names its source and never recommends a medicine for a symptom.

Load the official PMBJP list (about 2,100 generics) with one command:

```bash
npm run import:janaushadhi -- path/to/janaushadhi-list.csv --as-of 2025-12-31
```


## 🛡️ Built to be careful

- **Exact matches only.** `Pan 20` never quietly becomes `Pan 40`. Anything unsure needs your tap.
- **℞ stays ℞.** Prescription medicines are marked, and the pharmacist checks the prescription at pickup.
- **No silent swaps.** A pharmacist can say "other brand available"; you decide at the counter.
- **Habit-forming medicines are never broadcast.**
- **Private.** Pharmacies see your list and distance, not who you are. Prescription photos are read once and thrown away.

## 🚀 Try it in one minute

**Easiest: double-click a launcher** in the [`launcher`](launcher/) folder.

| Your computer | Double-click |
| --- | --- |
| Windows | `launcher/MediFast Demo (Windows).cmd` |
| macOS | `launcher/MediFast Demo (Mac).command` (first time: right-click → Open) |
| Linux | `launcher/medifast-demo-linux.sh` |

The launcher checks Node.js (and opens the download page if it's missing), installs and builds on the first run, starts MediFast on a free port with a fresh demo, and opens **Demo Studio** in your browser. Keep the window open while you demo; close it to stop. After the first run it works without internet; only the map background and web fonts need a connection.

**Or from a terminal** (Node 22.18 or newer, no database, no API keys):

```bash
npm ci
```

```bash
npm run demo
```

Demo Studio runs the real bot with a customer, a pharmacist and an admin side by side, plus a live map. Type `Dolo 650` and follow along.

**Want the real Telegram bot?** [docs/GO_LIVE.md](docs/GO_LIVE.md) takes you from a [@BotFather](https://t.me/BotFather) token to a public bot in about 30 minutes (`npm run bot:check` verifies your token). To run a pilot with real pharmacies, use the [pilot kit](docs/PILOT_KIT.md) and its printable [pharmacist guide](docs/pilot/pharmacist-guide.pdf).

## 🧱 Under the hood

```
Telegram  ─┐
Studio    ─┼─▶  Bot  ─┐
Web app   ─┴─▶  API  ─┼─▶  Domain rules  ─▶  SQLite
                      │        │
                      │        └─▶ Notifier ─▶ live message edits
                      └─▶ Catalog matcher (exact strength & form)
```

- **One process, one database.** Node 24 runs TypeScript directly; SQLite is built in.
- **One brain.** Every rule lives in `src/domain/medifast.ts`. Telegram, the web and the demo all call it.
- **Tested end to end.** 48 tests, including full Telegram conversations. CI runs them on every push.

📖 More: [Business model](docs/BUSINESS.md) · [Architecture](docs/ARCHITECTURE.md) · [Go live](docs/GO_LIVE.md) · [Deploy](docs/DEPLOY.md) · [Pilot kit](docs/PILOT_KIT.md) · [Demo script & viva notes](docs/DEMO_AND_VIVA.md)

## 📝 Good to know

MediFast is a 7th-semester major project. It isn't a pharmacy: it doesn't sell, prescribe or deliver medicines, and it isn't medical advice. The pharmacies in the demo are fictional and their replies are simulated. The medicine catalog is a starter set and should be checked against pack labels before a real pilot.

<div align="center"><sub>MIT licensed · Made with care in Jaipur 🩷</sub></div>
