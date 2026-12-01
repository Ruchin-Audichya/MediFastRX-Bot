<div align="center">

<img src="docs/logo.svg" width="88" alt="MediFast logo" />

# MediFast

**Find your medicine near you, right now.**

Type a medicine. Pharmacies **open now** near you answer live, on Telegram or the web.<br />
See the official **Jan Aushadhi price**, the **legal maximum**, and the nearest **Kendra**. Reserve and pick up.

[![CI](https://github.com/Ruchin-Audichya/MediFastRX-Bot/actions/workflows/test.yml/badge.svg)](https://github.com/Ruchin-Audichya/MediFastRX-Bot/actions/workflows/test.yml)
![Node](https://img.shields.io/badge/Node-22.18+-339933?logo=nodedotjs&logoColor=white)
![Tests](https://img.shields.io/badge/tests-68%20passing-0b7f54)
![Lighthouse a11y](https://img.shields.io/badge/Lighthouse%20a11y-100-0b7f54)

<img src="docs/screenshots/demo.gif" alt="Split-screen demo: a customer searches Telma 40, pharmacies answer live, the pharmacist console answers and marks the reservation ready and collected" />

</div>

## ▶️ Try it in one command

You need [Node.js 22.18+](https://nodejs.org).

```bash
npm ci
npm run demo
```

The browser opens the **split-screen demo**: the customer on the left, a pharmacist console on the right. The database is fresh, demo mode is on, and no internet or Telegram is needed. Press **Shift+D** for the demo controls (reset, 2 AM, all busy, faster replies, jump to a city).

`npm start` runs the normal server. With `TELEGRAM_BOT_TOKEN` in `.env`, your Telegram bot runs alongside it ([how](#-connect-telegram)).

## 💡 What it does

| | |
|---|---|
| 🔎 **Ask every pharmacy at once** | MediFast confirms the exact strength and form, then asks every participating pharmacy **open now** within 1, 2 or 5 km. Pharmacists answer *have · by tomorrow · other brand · no*, from Telegram or the web console. You watch the answers arrive and **reserve in place** with a 4-digit pickup code. |
| 💊 **What it should cost** | The **Jan Aushadhi** generic's MRP (PMBJP list, 2,445 items) and the **NPPA legal maximum** per unit (840 rows), shown as bars with their sources, plus prices pharmacists quoted. **Nothing is predicted.** |
| 🗺️ **Where to get it** | A map and a list with *open now*, *24×7* and distance filters, plus tabs for Pharmacies, **Jan Aushadhi Kendras** and Online (each platform's own search; no scraping). |
| ❓ **Ask** | "Is Dolo the same as Crocin?" gets an answer from our own data, with citations. Doses, symptoms and emergencies get fixed safe answers (112 / 108) before any model runs. |

<p align="center">
  <img src="docs/screenshots/medicine-laptop.png" width="560" alt="Medicine page: pack illustration, Jan Aushadhi vs NPPA price bars, live answers" />
  <img src="docs/screenshots/pickup-phone.png" width="190" alt="Phone: pickup code card" />
  <img src="docs/screenshots/console-phone.png" width="190" alt="Phone: pharmacist console" />
</p>

## 🧱 How it's built

<img src="docs/architecture.svg" alt="Architecture: clients, server, domain, SQLite" />

- **One process, one SQLite file.** Node runs TypeScript directly. grammY drives the bot, Express 5 serves the API and SSE, and React 19 with Leaflet serves the web app.
- **One set of rules.** Telegram, the web, the Mini App, the pharmacist console, the simulator and Demo Studio all call `src/domain/medifast.ts`. Every answer records its channel (simulated, web or Telegram).
- **Honest by design.** Strength is never guessed. ℞ is checked at the counter. Habit-forming medicines are never broadcast. Pack images are generated illustrations, never brand photos. Everything simulated says "demo".

See the [request sequence](docs/sequence.svg) and the [architecture notes](docs/ARCHITECTURE.md).

## 📊 Results

68 automated tests, plus Playwright browser QA at phone and laptop sizes. Lighthouse **accessibility 100** and **best practices 100** on every page. First simulated answer in **6.9 s** median (3.4 s at demo speed). Official price coverage: 75/105 generic, 53/105 ceiling. Details and limitations: [docs/RESULTS.md](docs/RESULTS.md).

## 🎓 Presenting it

[docs/PRESENTATION.md](docs/PRESENTATION.md) has the slide outline, the exact 5-minute demo script, backup plans and 20 viva questions. [docs/BUGS_FIXED.md](docs/BUGS_FIXED.md) lists every v5 fix with its test.

## 🔌 Connect Telegram

In Telegram, open **@BotFather**, send `/newbot` and copy the token. Put it in a file named `.env` next to `package.json`, then run `npm start` again:

```
TELEGRAM_BOT_TOKEN=123456789:your-token-here
```

Never share the token or commit `.env`. Pharmacists join with `/partner`. Real Kendras for your state: `npm run import:kendras -- --state Rajasthan`. For a real pilot, set `DEMO_MODE=false` (see [Go live](docs/GO_LIVE.md)).

## 🗂 Data (official, cited)

| What | Source |
|---|---|
| Generic medicines and MRPs | PMBJP product MRP list, janaushadhi.gov.in |
| Legal maximum prices | NPPA S.O. 1575(E) and S.O. 1581(E), effective 1 Apr 2026 |
| Kendra locations | PMBJP store directory (`npm run import:kendras`) |
| Pincodes, map | India Post directory, © OpenStreetMap contributors |

Details and licences: [data/SOURCES.md](data/SOURCES.md).

<sub>MediFast is a 7th-semester major project. It isn't a pharmacy: it doesn't sell, prescribe or deliver, and it isn't medical advice. Pharmacies and Kendras marked "demo" are fictional and their replies are simulated; prices come from the official lists above. MIT licensed · Made in Jaipur.</sub>
