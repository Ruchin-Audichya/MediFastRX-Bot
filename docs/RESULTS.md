# Results

Measured on 1 December 2026 on the development laptop (Windows 11, Node 26.13). The simulator and Lighthouse numbers come from a local server in demo mode. Reproduce them with the commands in each section.

## 1. Automated tests

`npm test`: **68 tests, 68 pass**, about 23 s. `npm run typecheck` and `npm run build` are clean.

| File | Tests | What it covers |
|---|---|---|
| `bot.test.ts` | 8 | Whole Telegram conversations through the Studio transport: list, ask, live board, reserve, pharmacist answer and handover, partner onboarding, admin review |
| `telegram-menu.test.ts` | 1 | Find, cheaper generic, Kendras near me, ask: all from the chat menu |
| `domain.test.ts` | 10 | Ask/answer/reservation state machines, limits, radius, open-now hours, split basket, expiry |
| `find.test.ts` | 8 | Medicine + pincode → providers; demo network anywhere; night mode; web visitors' privacy |
| `catalog.test.ts` | 7 | Exact matching on name, strength and form; misspellings; never guessing a strength |
| `generic.test.ts` | 3 | Jan Aushadhi and NPPA matching, price guide, Kendras |
| `kb.test.ts`, `rag.test.ts` | 11 | Retrieval over our own data, citations, safety gates (112/108, no doses, no "medicine for a symptom") |
| `http.test.ts` | 4 | Studio over HTTP, who can see what, Mini App signature check, Studio password |
| `v5.test.ts` | 16 | Every v5 fix and feature: repeated searches, demo limits, simulator fallback and presence, three answer channels on one request, web console, SSE after claiming, console joining open asks, map listing anywhere, demo cap, pack illustrations, demo controls (2 AM, busy, reset, lock), anonymous access to 18 private routes, expiry, v4→v5 migration, start with no `.env` |

Browser checks: `npm run qa -- http://localhost:3000` drives the real app with Playwright at **390×844** and **1366×768**. It runs:
- four searches in a row;
- a check that each request opens exactly one SSE connection;
- an in-place reserve;
- the tabs;
- dark mode with Hindi;
- the split demo: console answers, reserve at the console's pharmacy, Ready, Collected;
- blocked map tiles;
- denied location;
- demo controls;
- Studio.

It saves the screenshots in `docs/screenshots/`. Last run: **QA OK**.

## 2. Catalog coverage (official price data)

`npm run measure`, also written to `docs/results.json`:

| | Products (of 105) |
|---|---|
| Jan Aushadhi generic with the same composition, strength and form | **75** (71%) |
| NPPA ceiling (legal maximum per unit) | **53** (50%) |
| Both | 52 |
| Habit-forming (never broadcast) | 1 |

Unchanged from v4: v5 changed no matching rules. The missing ones are mostly combinations and brands whose exact strength or form isn't on the PMBJP list or in the NPPA schedules. We show "No official price data" rather than a guess.

Name matching, from `npm run evaluate` (`docs/evaluation.json`): **81/81 test queries** resolved correctly, **0 unsafe** (no wrong strength or form). The queries include misspellings, salt names and strengths that aren't in the catalog.

## 3. Simulator: how fast answers arrive (demo network)

`npm run measure`: 36 real requests (6 medicines × 6 cities: Jaipur, Delhi, Mumbai, Bengaluru, Chennai, Kolkata), 2 km radius, through the real domain and simulator.

| | At `DEMO_SPEED=1` (`npm start`) | At `DEMO_SPEED=0.5` (`npm run demo`) |
|---|---|---|
| Pharmacies asked per request (median) | 8 | 8 |
| **Time to first answer**, median | **6.9 s** | **3.4 s** |
| Time to first answer, 90th percentile | 9.9 s | 4.9 s |
| Time for each answer, median / p90 | 13.6 s / 24.8 s | 6.8 s / 12.4 s |
| Reply rate (answered / asked) | 92% | 92% |
| Requests with no answer at all | 0 of 36 | 0 of 36 |

These numbers describe the demo simulator, not real pharmacists. Its reply delays and shelf depth are assumed profiles, chosen to look realistic. A real pilot has to measure them again (see Limitations).

## 4. Web performance and quality

Lighthouse 12. Mobile uses Lighthouse's default emulation (Moto G-class phone, slow 4G). Desktop uses the desktop preset. Demo server running locally.

| Page | Device | Performance | Accessibility | Best practices | SEO | Page weight | LCP |
|---|---|---|---|---|---|---|---|
| Home `/` | mobile | 83 | **100** | **100** | 91 | 365 KB | 2.9 s |
| Home `/` | desktop | 99 | **100** | **100** | 91 | 365 KB | 0.6 s |
| Medicine `/?q=Telma 40&pin=302021` | mobile | 65 | **100** | **100** | 92 | 620 KB | 4.1 s |
| Medicine | desktop | 75 | **100** | **100** | 92 | 615 KB | 0.6 s |
| Pharmacist console `/pharmacy` | mobile | 89 | **100** | **100** | 91 | 377 KB | 3.1 s |
| Pharmacist console | desktop | 100 | **100** | **100** | 91 | 376 KB | 0.7 s |
| Split demo `/demo` | mobile | 88 | **100** | **100** | 91 | 404 KB | 3.2 s |
| Split demo | desktop | 100 | **100** | **100** | 91 | 404 KB | 0.7 s |

Goal met: accessibility and best practices are ≥ 90 on every page (all 100).

JavaScript after gzip:
- main bundle: 98 KB;
- map chunk (Leaflet), loaded only when a map is shown: 45 KB;
- CSS: 10 KB.

Fonts are system fonts, so nothing blocks rendering and the page works with no internet. On mobile, most of the medicine page's weight is map tiles and Leaflet, which is why its performance score is lower.

## 5. Limitations (stated honestly)

- **No field data yet.** Every pharmacy in the demo is fictional, and its answers are simulated. Reply speed, reply rate and stock levels in §3 are properties of the simulator. A pilot with 1–2 real pharmacies has to measure the real ones.
- **Catalog of 105 products.** Good enough to show the method. A real launch needs a reviewed catalog of what local shops stock (a few thousand SKUs) and a review process for new brands.
- **Price coverage is partial** (75 generic, 53 ceiling). Where an official number doesn't exist we show nothing. We don't estimate.
- **Kendra locations** come from PMBJP's directory and are placed by PIN code when there are no coordinates (marked "approx."). Demo Kendras outside imported states are fictional and labelled.
- **Single process, SQLite.** Fine for a city pilot. Scaling out needs Postgres, a shared event bus and PostGIS (see `docs/GO_LIVE.md`).
- **Web visitors are anonymous.** A browser token identifies them: no phone verification, so a reservation can't be recovered from another device. Telegram users don't have this limit.
- **OpenStreetMap tiles** are fine for a demo's light traffic. A public launch should use a tile provider with a key (`MAP_TILE_URL`), per OSM's tile usage policy.
- **Prescription checks** stay with the pharmacist at the counter. MediFast never verifies a prescription.
