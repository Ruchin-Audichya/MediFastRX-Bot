# Handoff prompt: MediFast v5 (bugs, pharmacist flow, simulation, UI/UX, presentation)

> Paste everything below the line into a new Claude Code session that has the repository
> **Ruchin-Audichya/MediFastRX-Bot** (branch `main`) checked out.

---

You are taking over **MediFast**, my 7th-semester major project. It works end to end, but the demo feels rough. Your job, in this order:

1. find and fix the core bugs;
2. make the user ↔ pharmacist flow work every time;
3. make the simulation show pharmacies everywhere;
4. redesign the frontend UI/UX;
5. prepare the project for a strong major-project presentation.

Work autonomously: decide, implement, test, fix. Explain choices briefly. Don't hand me a long plan.

## 1. What MediFast is (read this first)

A **Telegram-first medicine finder** for India, with a web page that also runs as a Telegram Mini App.

- **Find a medicine:** a user types a medicine (e.g. `Telma 40`). MediFast confirms the exact strength and form, then **broadcasts one request to participating pharmacies that are open now** within 1/2/5 km.
  - Each pharmacist taps ✅ have · ⏳ by tomorrow · 🔁 other brand · ❌ no, and can add a price.
  - The user watches the answers live and reserves at one pharmacy, which gives a 4-digit pickup code.
- **Price guide (official data only):**
  - the Jan Aushadhi generic's MRP (2,445 items, PMBJP list, `data/janaushadhi.json`);
  - the NPPA legal maximum per unit (840 rows, S.O. 1575(E)/1581(E), `data/nppa-ceiling.json`);
  - prices pharmacists quoted on MediFast.
  Sources are in `data/SOURCES.md`.
- **Jan Aushadhi Kendras near you:** imported from PMBJP's directory, OpenStreetMap as a fallback, and labelled demo Kendras in demo mode.
- **Ask (RAG):** SQLite FTS5 retrieval over our own data, with an optional free OpenAI-compatible model (Ollama). It must cite its sources. Deterministic safety gates run first (112/108, no doses, no "medicine for a symptom").
- **Demo mode** (default): fictional pharmacies, all labelled "(demo)", answer through a simulator; a fictional network is generated around any searched location. **Demo Studio** (`/studio`) runs the real bot in the browser: a customer chat, a map and a pharmacist chat side by side.

**Stack:**
- Node 22.18+ runs TypeScript directly (type stripping: erasable syntax only, `.ts` imports).
- `node:sqlite` with versioned migrations; grammY; Express 5; SSE for live updates.
- Vite + React 19 + React Router + Leaflet; node:test; Playwright is preinstalled for browser QA.

**Run and check:**
```bash
npm ci
npm start                 # web on :3000, Telegram bot if TELEGRAM_BOT_TOKEN is in .env
npm test                  # 52 tests, all must stay green
npm run typecheck
npm run build
```

**Map of the code:**

| Area | Files |
|---|---|
| Domain rules (asks, answers, reservations, limits, hours) | `src/domain/medifast.ts`, `hours.ts`, `seed.ts` (demo network + `ensureDemoNear`) |
| Simulator (demo pharmacists) | `src/studio/simulator.ts`, fake Telegram `src/studio/fakeTelegram.ts` |
| Telegram bot | `src/telegram/bot.ts`, `views.ts`, `notifier.ts` |
| HTTP API + SSE | `src/http/server.ts` |
| Finder (medicine + location → providers) | `src/find/find.ts`, `providers.ts` |
| Prices, Kendras | `src/generic/prices.ts`, `kendras.ts`, `pmbjp.ts` |
| RAG | `src/rag/rag.ts`, `data/faq.md` |
| Web | `web/src/pages/Home.tsx` (main page), `Board.tsx` (live board / reserve), `Desk.tsx` (pharmacy desk), `Studio.tsx`; `web/src/components/MapView.tsx`; `web/src/styles.css` |
| Docs | `README.md`, `docs/ARCHITECTURE.md`, `docs/DEMO_AND_VIVA.md`, `docs/BUSINESS.md`, `docs/GO_LIVE.md` |

## 2. Non-negotiable rules

- **Never show fake real-world data.** No predicted or estimated prices, no invented stock, no invented Kendras or pharmacies outside demo mode. Everything simulated must be visibly labelled "demo" or "simulated". Real numbers must name their source.
- **Medicine safety:**
  - strength and form are never guessed; ambiguous names ask the user to choose;
  - ℞ is shown, and the pharmacist checks it at the counter;
  - habit-forming medicines are never broadcast or linked online;
  - no dosing or diagnosis.
- **No scraping** of 1mg, PharmEasy, Blinkit, etc. **No copyrighted pack photos or brand logos.**
- **Secrets:** never in tracked files or chat; `.env` only.
- Keep tests green and add tests for every fix. Commit in small steps with clear messages. Work on a branch (`v5`) and ask me before merging to `main` or opening a PR.

## 3. Core bugs: reproduce, fix, add a regression test

Start with these, which are confirmed:

1. **The third web search fails.**
   - Repro: open `/?q=Dolo%20650&pin=302021`, then `/?q=Pan%2040&pin=302021`, then `/?q=Telma%2040&pin=302021`. The third shows "You already have requests waiting for answers"; a fourth search doesn't render the medicine card at all.
   - Cause: `Home.tsx` auto-starts an ask on every search in demo mode, and `LIMITS.openAsksPerCustomer = 2` (`src/domain/medifast.ts`).
   - Fix: when the same web session starts a new search, cancel its previous open ask. Make demo mode lenient: higher per-IP `webAskLimit` and daily limits, since a whole classroom shares one IP. Also fix the error state so a failed ask never hides the medicine card.
2. **A demo pharmacy stays on "Checking…" forever.** Pinkcity Care Chemist is the "studio" pharmacy that a person drives in Demo Studio, so on the web it never answers. Fix: if no human answers within ~20 s in demo mode, let the simulator answer for it. Or better, route it to the pharmacist console from section 4.
3. **Two SSE connections per web search** (`Live` and `MapPane` both call `useLive` for the same ask). Lift the subscription into one hook.
4. **Reserve on the web jumps to a different page** (`/app/ask/:id`, the Mini App board). Reserve should happen in place, showing the pickup code and directions.

Then **hunt for more**, as a real user and as an attacker:
- Use Playwright on desktop and a phone size. Cover:
  - many searches in a row;
  - refresh and the back button;
  - two browsers at once;
  - an expired ask (30 min TTL) and an expired hold (3 h);
  - a pincode with a space;
  - location denied;
  - no network for OSM, and a slow network.
- Server-side, check:
  - authorisation on every `/api` route;
  - rate limits;
  - the SQLite migration path from an old database file;
  - time zones (hours are IST);
  - the cap on generated demo shops (600);
  - startup with no `.env`.
- Fix everything you find. Keep a short `docs/BUGS_FIXED.md` listing what was broken, why, and the test that now covers it.

## 4. The user ↔ pharmacist flow must always work

Whenever a request is made, it must visibly reach pharmacists, and the user must see them answer.

- **Simulated pharmacists** keep answering, as now.
- **A human pharmacist on the web:** add a **Pharmacist console** page (e.g. `/pharmacy`) where I can act as one demo pharmacy.
  - Choose "be a pharmacy near me". This creates or claims a labelled demo pharmacy at that location, so it is always in range.
  - Requests arrive live (SSE) with a sound or vibration and a visible timer.
  - Mark each item, add an optional price, and send.
  - See the reservation, then mark it Ready, then Collected.
  - Reuse the domain calls in `src/domain/medifast.ts` (answers.mark/submit/setPrice, reservations.update). Don't duplicate rules.
- **Demo layout:** a split-screen "Demo" page with the customer (web) on the left and the pharmacist console on the right. One laptop can show both sides of the story without Telegram.
- **Telegram:** the same request also reaches a real pharmacist account linked through `/partner`, as now. Make sure all three paths (simulated, web console, Telegram) can answer the same request at once. Show on the board which channel each answer came from (no names leaked).

## 5. Simulation everywhere

- **Pharmacies on the map before any request:** the map shows simulated pharmacies around **any** location as soon as the user shares a location or pincode.
  - Add `GET /api/pharmacies/near?lat&lng|pin` that calls `ensureDemoNear` in demo mode and returns open, closed and 24×7 status.
  - Pins show open-now status; tapping a pin shows the name, hours, distance and "demo".
- **Pack images, front and back,** like MediMap shows. Do **not** use real brand photos or logos (copyright and trademark).
  - Generate clean **SVG pack illustrations** per product. The **front** is a generic strip or bottle design with the medicine name, strength and form, a ℞ badge and a colour derived from the category. The **back** shows the composition, schedule, "Jan Aushadhi equivalent" when known, and an "Illustration, not the actual pack" footer.
  - Use them on the medicine card (flip front/back) and in the Telegram card as a photo, rendered to PNG on the server.
  - Optionally allow real photos that the team took themselves, dropped into `data/packs/<productId>-front.jpg`, with a note about rights.
- **Map tiles** need internet (CARTO/OSM). Add a graceful offline fallback: a subtle grid background and a "map offline" note, so pins still read well on a projector without Wi-Fi.

## 6. UI/UX: a real product feel

The current frontend works but looks plain. Redesign it **mobile-first** for a 2026 health product: calm, trustworthy, fast.

- **Information architecture:**
  - Home has a large search with suggestions as you type (`/api/public/resolve`), recent searches, and "Near me".
  - A **medicine page** with:
    - the pack illustration;
    - the price comparison as a clear visual (generic vs legal max vs quotes);
    - a "same composition" list;
    - an "Ask" box.
  - **Where to get it:** a map plus a sorted list, with filters for open now, 24×7 and distance, and tabs for Pharmacies, Kendras and Online.
  - **Live request** as a bottom sheet with progress, then answers, then reserve, then a pickup code card (big code, directions, call, cancel).
- **Design system:**
  - tokens for colour, type, spacing, radius and shadow, in CSS variables, with dark mode;
  - components for button, chip, card, sheet, tabs, list item, badge, price tile, map pin and skeleton loader;
  - one icon set (inline SVG); no emoji-only UI on the web.
- **States:** skeleton loading, empty, error with retry, offline, rate-limited, "demo" banners. Make every async action feel responsive (optimistic UI where safe).
- **Accessibility:**
  - keyboard navigation and focus rings;
  - labels and ARIA roles for tabs and sheets;
  - contrast AA;
  - reduced motion;
  - Hindi/English toggle for the main strings.
- **Telegram Mini App:** read Telegram theme params; respect the safe area and `BackButton`.
- **Verify** with Playwright screenshots at 390×844 and 1366×768 after each major change, and fix layout bugs. Aim for Lighthouse ≥ 90 for accessibility and best practices.

## 7. Presenting it as a 7th-semester major project

Make it easy to present and defend.

- **`npm run demo`:** one command, a fresh database, demo mode on, and the browser opens the split-screen Demo page. Add a **"Demo controls"** drawer (hidden behind `?demo=1` or a keyboard shortcut) with these actions:
  - reset;
  - set the time to 2 AM, to show the open-now filter;
  - make all pharmacies busy, to show the empty state;
  - speed up replies;
  - jump to a city.
- **`docs/PRESENTATION.md`:**
  - a 10–12 slide outline: problem, research and existing solutions, our approach, architecture, data provenance, safety design, live demo, testing and results, limitations, future scope;
  - the exact 5-minute demo script;
  - backup plans if Wi-Fi or Telegram fails;
  - 20 likely viva questions with short answers.
- **`docs/RESULTS.md`:** real measured numbers:
  - tests and what they cover;
  - catalog coverage (generic match 75/105, ceiling 53/105, as now; re-measure after your changes);
  - median time to first answer in the simulator;
  - page weight and Lighthouse scores;
  - and the limitations, stated honestly.
- **An architecture diagram** (SVG in `docs/`) and a request sequence diagram (user → server → pharmacists → user).
- **README:** keep it short and visual with fresh screenshots and a GIF of the split-screen demo.

## 8. Definition of done

- All bugs in section 3 are fixed, with regression tests. `npm test`, `npm run typecheck` and `npm run build` are green.
- On one laptop, `npm run demo` lets me:
  1. search any medicine in any city and see simulated pharmacies on the map;
  2. send a request and watch simulated and web-console pharmacists answer;
  3. reserve and get a pickup code;
  4. play the pharmacist marking it Ready, then Collected.
  All of this works on a phone-size screen too.
- With `TELEGRAM_BOT_TOKEN` in `.env`, the same flow works in real Telegram.
- The new UI is consistent, accessible and polished. Screenshots are in `docs/screenshots/`.
- `docs/PRESENTATION.md`, `docs/RESULTS.md`, `docs/BUGS_FIXED.md` and the diagrams exist and are accurate.
- Finish with a short report: what changed, how to run the demo, known limitations, and what I must do myself (bot token, Kendra import with `npm run import:kendras -- --state <name>`).
