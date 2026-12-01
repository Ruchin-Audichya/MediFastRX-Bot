# Demo script and viva preparation

> **v5:** the full 5-minute script (split-screen demo, pharmacist console, demo controls), backups and 20 viva questions are in [PRESENTATION.md](PRESENTATION.md). This page keeps the Telegram-only script.

## The 2-minute demo

**Before the viva:** `npm start` on your laptop with the bot token in `.env`. Wait for `Bot ✅ https://t.me/… is live`. Open the bot on your phone, and `http://localhost:3000` on the projector. No internet or token? Use `/studio` on the projector instead: it's the same bot, running in the browser.

1. **The problem (15 s).** "It's 11 pm and the doctor wrote Telma 40. Which shop near me is open and has it? What should it cost?"
2. **Telegram (45 s).** On your phone send `/start`. Tap **🔎 Find a medicine** and type `Telma 40`. The card already shows the **Jan Aushadhi generic ₹12.38 for 10** and the **legal maximum ₹6.92 per tablet**. Tap **💰 Price & generic**: "The generic costs about 82% less. Every number has a source: PMBJP and NPPA S.O. 1575(E)."
3. **Ask pharmacies (30 s).** Tap **✚ Add to list**, then **Ask pharmacies nearby**, type your pincode, then **Send**. Pharmacies that are **open now** answer one by one in the same message. Reserve, and you get a pickup code.
4. **Kendras (15 s).** Tap **🏪 Kendras near me**: nearest Jan Aushadhi Kendras with directions.
5. **Web (15 s).** On the projector, search `Dolo 650` with your pincode: price cards, pharmacies answering live, a map, and Kendras. "It's the same data; the web page also works inside Telegram as a Mini App."
6. **Safety (optional).** Type `how much dolo should I take?` and the bot refuses and refers you to a doctor. Type `chest pain`: it says call 112 / 108.

## What's real vs. simulated

| Real | Simulated / fictional |
| --- | --- |
| The bot code, every message and button | The 12 Jaipur pharmacies, and the "(demo)" pharmacies and Kendras created in other cities |
| Jan Aushadhi MRPs (official PMBJP list, 2,445 items) | Pharmacy replies (simulated, deterministic per shop, product and day) |
| NPPA ceiling prices (S.O. 1575(E), 1581(E)) | Phone numbers and addresses of demo shops |
| Matching, broadcast, open-now hours, ranking, reservations | |
| Knowledge answers (FTS5 retrieval over our data) | |

## Likely viva questions

**Why not show inventory like 1mg/PharmEasy?** Inventory listings need constant data entry that neighbourhood chemists don't do, so they go stale. Asking at request time is always current and costs the pharmacy one tap. It's a different trade-off: answers take seconds to minutes instead of being instant, in exchange for being true.

**Why Telegram and not an app?** Zero install for both sides, free push notifications, and an editable message works as a live board. The domain layer has no Telegram code; WhatsApp would be another adapter (like the studio transport already is).

**What stops a pharmacy from lying or ignoring requests?** Reliability is measured per pharmacy (answer rate, median reply time, reservations collected vs. declined) and visible on their desk and to admins. The next step would be ranking by reliability and suspending shops that repeatedly decline holds.

**How do you avoid wrong medicines?** Identity is matched on name *and* strength, form and release. Anything fuzzy is a suggestion that needs a tap. Asks store immutable snapshots. Alternatives are only ever *flagged* by the pharmacist; nothing is substituted.

**Prescription medicines?** They're marked ℞ everywhere and the pharmacist checks the prescription at handover, as today. MediFast doesn't sell or deliver, so it stays an information and reservation service. Habit-forming products can't be broadcast at all.

**Where is AI used?** Two places, both optional and both checked. (1) Reading a prescription photo into text (local Tesseract, free). Each line still goes through the exact-match resolver and needs a tap. (2) RAG answers: retrieval is SQLite full-text search (BM25) over our own data; a free local model (Ollama) may rephrase the retrieved facts, but it must cite them, or the answer falls back to the facts themselves. Doses, symptoms and emergencies are handled by fixed rules before any model runs.

**Do you predict prices?** No. A predicted price is a guess, and in medicine a wrong number does harm. We show three things with sources: the official Jan Aushadhi MRP, the NPPA legal maximum per unit, and prices pharmacists actually quoted on MediFast. The "saving" is computed only between those numbers.

**Where does the data come from?** The PMBJP product MRP list (janaushadhi.gov.in) and NPPA's notified ceiling prices (S.O. 1575(E) and 1581(E), effective 1 Apr 2026; parsed rows from the MIT-licensed bill-lens project, with the source PDFs' SHA-256 hashes kept). Kendras come from PMBJP's public store directory. Everything is listed in `data/SOURCES.md`.

**How does the live board stay consistent?** All state changes happen in SQLite transactions in one domain service, which emits events. One notifier renders events to Telegram with per-message serialization and coalescing (so rapid taps never render out of order and edits respect Telegram's rate limits). The web uses SSE that carries ids only and refetches through authorized endpoints.

**How would it scale?** Move SQLite to Postgres and the in-process event bus to a queue (Redis/NATS), then run several instances behind the webhook. The domain API stays the same. Geo queries would move to PostGIS.

**How did you test it?** 68 automated tests, including complete Telegram conversations driven through the studio transport (the same bot code that runs in production), HTTP authorization boundaries, and Mini App signature verification. CI also boots the production server and smoke-tests it.

**What would a real pilot need?** One or two willing pharmacies in one area, licence verification, a reviewed catalog for what they stock, and a privacy notice. Then measure: answer rate, time to first answer, and pickups per request.
