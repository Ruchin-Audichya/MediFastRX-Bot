<div align="center">

<img src="docs/logo.svg" width="88" alt="MediFast logo" />

# MediFast

**Find your medicine near you, on Telegram.**

Type a medicine name. Pharmacies **open right now** near you answer live.<br />
See the official **Jan Aushadhi generic price**, the **legal maximum**, and the nearest **Kendra**.

[![CI](https://github.com/Ruchin-Audichya/MediFastRX-Bot/actions/workflows/test.yml/badge.svg)](https://github.com/Ruchin-Audichya/MediFastRX-Bot/actions/workflows/test.yml)
![Node](https://img.shields.io/badge/Node-22.18+-339933?logo=nodedotjs&logoColor=white)
[![Telegram](https://img.shields.io/badge/Telegram-@MediFast2__bot-26A5E4?logo=telegram&logoColor=white)](https://t.me/MediFast2_bot)
![SQLite](https://img.shields.io/badge/SQLite-built--in-003B57?logo=sqlite&logoColor=white)

<img src="docs/screenshots/home.png" alt="MediFast web: Telma 40 with its Jan Aushadhi price and NPPA legal maximum, pharmacies answering live, and a map" />

</div>

---

## 💡 What it does

| | |
| --- | --- |
| 🔎 **Find a medicine** | Type `Dolo 650`. MediFast confirms the exact strength, then asks every participating pharmacy **open now** within 2 km. Each pharmacist checks the shelf and taps ✅ have · ⏳ tomorrow · 🔁 other brand · ❌ no. You watch the answers arrive and reserve with a pickup code. |
| 💊 **Cheaper generic** | The **Jan Aushadhi** generic with the same salt and strength, at its official MRP (2,445 medicines, PMBJP list). |
| ⚖️ **What it should cost** | The **NPPA ceiling price**: the legal maximum per tablet (840 formulations, S.O. 1575(E) and 1581(E)), plus prices that pharmacists actually quoted. **Nothing is predicted or made up.** |
| 🏪 **Kendras near me** | Jan Aushadhi Kendras near you, with directions. |
| ❓ **Ask** | "Is Dolo same as Crocin?" gets answers from our own data, with sources (RAG, free and offline). Doses and emergencies are never answered by a model: you get 112 / 108 and "ask your doctor". |

<p align="center">
  <img src="docs/screenshots/telegram-price.png" width="300" alt="Telegram: price guide for Telma 40" />
  &nbsp;
  <img src="docs/screenshots/home-phone.png" width="260" alt="Web on a phone: Dolo 650 with prices" />
</p>

## 🚀 Run it

You need [Node.js 22.18+](https://nodejs.org).

```bash
npm ci
```

```bash
npm start
```

That one command starts the server and connects your Telegram bot. It prints:

```
  💊 MediFast
  Web     http://localhost:3000
  Data    105 medicines · 2636 knowledge passages
  Bot     ✅ https://t.me/YourBot is live. Open it on your phone and send /start
```

**Connect your bot (one time):** in Telegram, open **@BotFather** → `/newbot` → copy the token. Create a file named `.env` next to `package.json` with one line, then run `npm start` again:

```
TELEGRAM_BOT_TOKEN=123456789:your-token-here
```

Never share the token or commit `.env`. No token yet? Everything still works offline: the web page at `http://localhost:3000` and a full Telegram simulator at `/studio`.

**Demo mode** is on by default: fictional pharmacies (all marked "demo") answer as simulated pharmacists, in any city you search. Real prices are always real. For a real pilot set `DEMO_MODE=false`. See [Go live](docs/GO_LIVE.md).

## 🗂 Data (all official, all cited)

| What | Source |
| --- | --- |
| Generic medicines and MRPs | PMBJP product MRP list, janaushadhi.gov.in |
| Legal maximum prices | NPPA S.O. 1575(E) and S.O. 1581(E), effective 1 Apr 2026 |
| Kendra locations | PMBJP store directory: `npm run import:kendras -- --state Rajasthan` |
| Pincodes | India Post directory: `npm run import:pincodes -- file.csv` |

Details and licences: [data/SOURCES.md](data/SOURCES.md).

## 🧱 How it's built

```
Telegram bot ─┐                                   ┌─ Pharmacies (live answers)
Web + Mini App ┼─▶ One server ─▶ Domain rules ─▶ SQLite ─┼─ Price guide (PMBJP, NPPA)
Demo Studio ──┘   (Node 22, TS)                   └─ Knowledge search (FTS5 RAG)
```

- **One process, one SQLite file.** Node runs TypeScript directly, grammY drives the bot, and React + Leaflet serve the web page.
- **Honest by design.** Every number has a source; strength is never guessed; habit-forming medicines are never broadcast.
- **Tested.** 52 tests, including whole Telegram conversations; CI runs them on every push.

📖 [2-minute demo script](docs/DEMO_AND_VIVA.md) · [Architecture](docs/ARCHITECTURE.md) · [Go live](docs/GO_LIVE.md) · [Business model](docs/BUSINESS.md) · [Pilot kit](docs/PILOT_KIT.md)

## 📝 Good to know

MediFast is a 7th-semester major project. It isn't a pharmacy: it doesn't sell, prescribe or deliver, and it isn't medical advice. Demo pharmacies and Kendras marked "demo" are fictional; prices are from the official lists named above.

<div align="center"><sub>MIT licensed · Made in Jaipur 🩷</sub></div>
