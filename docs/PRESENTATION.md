# Presenting MediFast (7th-semester major project)

Everything you need on the day: the slides, the exact 5-minute demo, what to do if something fails, and the questions examiners usually ask.

## Before you start (5 minutes before)

1. `npm run demo`. The browser opens the split-screen **Demo** page: customer on the left, pharmacist console on the right. The database is fresh every launch.
2. Optional: with `TELEGRAM_BOT_TOKEN` in `.env`, the line `Bot ✅ https://t.me/…` appears in the launcher window. Open the bot on your phone and send `/start`.
3. Press **Shift+D** once to check that the Demo controls open. Press it again to close them.
4. Click once inside the pharmacist pane, so the browser allows its chime.
5. Projector: browser zoom 110–125%. Dark mode looks better on some projectors (moon icon).

## Slides (11)

| # | Slide | What to say (one or two sentences) | Show |
|---|---|---|---|
| 1 | **MediFast: find your medicine near you, right now** | Team, guide, one-line pitch: "One request reaches every pharmacy open near you; you see who has it and what it should cost." | Logo, a screenshot of the split demo |
| 2 | **The problem** | At 11 pm a doctor writes Telma 40. Which shop near me is open and has it? Am I being overcharged? Today you call or walk shop to shop. | A short story; 3 pain points: availability, open now, fair price |
| 3 | **Research and existing solutions** | Online pharmacies (1mg, PharmEasy) deliver in hours to days and list their own warehouses, not the shop next door. Google Maps knows shops, not stock. Inventory apps for chemists go stale because nobody keeps them updated. The Jan Aushadhi and NPPA price data is public but hard to read. | A comparison table: delivery apps / maps / MediFast |
| 4 | **Our approach** | Don't keep inventory: *ask at request time*. Pharmacists answer with one tap (have / tomorrow / other brand / no). Show the official generic price and the legal maximum next to it. Telegram first: zero install for customers and chemists. | 3 pillars: ask live · official prices · Kendras |
| 5 | **Architecture** | One Node.js process and one SQLite file. All channels (Telegram, web, Mini App, pharmacist console, Studio) call the same domain rules, which emit events that each channel renders. | `docs/architecture.svg` |
| 6 | **One request, end to end** | Customer → server → simulated, web and Telegram pharmacists → live answers → reserve → Ready → Collected. SSE carries ids only. | `docs/sequence.svg` |
| 7 | **Data provenance** | PMBJP MRP list (2,445 items), NPPA S.O. 1575(E)/1581(E) (840 rows), PMBJP Kendra directory, India Post pincodes. Every number on screen names its source; nothing is predicted. Demo shops are labelled "demo". | `data/SOURCES.md`, the price bars with sources |
| 8 | **Safety by design** | Strength and form are never guessed (81/81 test queries, 0 unsafe). ℞ is shown, and the pharmacist checks it at the counter. Habit-forming medicines are never broadcast. No doses or diagnosis: fixed rules (112/108) run before any model. Pack images are generated illustrations, never brand photos. | Screenshot of "Which one exactly?" and the RAG refusal |
| 9 | **Live demo** | (switch to the browser; script below) | Split demo |
| 10 | **Testing and results** | 68 automated tests plus browser QA at phone and laptop size. Lighthouse: accessibility and best practices 100 on every page. First simulated answer in 6.9 s median (3.4 s in demo speed). Price coverage: 75/105 generic, 53/105 ceiling. | `docs/RESULTS.md` tables |
| 11 | **Limitations and future scope** | No field data yet; the next step is a pilot with 2 pharmacies in one area. Then: a bigger reviewed catalog, WhatsApp channel, pharmacy reliability ranking, Postgres/PostGIS for scale, verified Kendra coordinates. | Bullet list |

## The 5-minute demo script

Timings are cumulative. Say the words in *italics*.

**0:00 · Customer searches (left pane).** The Demo page already shows *Dolo 650* near *302021*. Type `telm` in the search box: suggestions appear. Pick **Telma 40 tablet**.
> *"MediFast never guesses: `telm` could be Telma 40, Telma-H or Telma-AM, different medicines, so you pick the exact one. Typing just `thyronorm` asks you to choose 25, 50, 75 or 100 mcg."*

**0:40 · What it should cost.** Point at the pack illustration (tap **Back**: composition and Jan Aushadhi equivalent), then the price bars.
> *"The Jan Aushadhi generic is ₹1.24 a tablet; the NPPA legal maximum is ₹6.92. Both are official numbers with their source. We never predict prices. The pack is a generated illustration, not a brand photo."*

**1:20 · Ask pharmacies (live).** The request has already gone out. Show the live panel filling: "Checking 8 · 3 answered", rows turning green, each labelled *via simulated*.
> *"One request reached every pharmacy open now within 2 km. Each pharmacist checks the shelf and taps an answer."*

**1:50 · Be the pharmacist (right pane).** The console chimed: **New request** with a 30-minute timer. Tap **Have**, type `118` as the price, tap **Send answer**.
> *"This is the pharmacist's side. The same request could reach a real pharmacist on Telegram at the same moment."*

The left pane shows your shop answering **via web console** with *quoted ₹118*.

**2:30 · Reserve.** On the left, tap **Reserve** on your shop. A pickup card appears: a big 4-digit code, directions, call, cancel.
> *"No account, no payment: the shop sets it aside for 3 hours. You pay at the counter, and ℞ medicines need the prescription there."*

**3:00 · Hand over.** On the right, the reservation shows the same code. Tap **Mark ready**: the left card updates to *Ready*. Tap **Collected**.

**3:30 · Night mode (Demo controls).** Press **Shift+D** → **Set time to 2 AM**, then search `Pan 40`.
> *"At 2 AM only 24×7 shops are open, and only they get the request. The map shows the others as closed."*

Then **Back to real time**.

**4:00 · Kendras and Online.** Open the **Kendras** tab (government generic stores, with directions), then **Online** (opens each platform's own search; no scraping, no fake stock).

**4:20 · Telegram (optional, phone).** Send `Telma 40` to the bot: the same card with the pack image, then **Ask pharmacies nearby**. Or open `/studio` on the projector: the same bot running in the browser.

**4:40 · Safety.** In the Ask box type `how much dolo should I take?` The app gives no dose and refers you to a doctor or pharmacist.
> *"Doses, symptoms and emergencies are fixed rules that run before any AI."*

**5:00 · Close.**
> *"Ask live, show official prices, never guess. Thank you."*

## Backup plans

| If this fails | Do this |
|---|---|
| **Wi-Fi** | Nothing in the demo needs the internet. Map tiles show a grid with a "Map tiles offline" note, and the pins still show positions. Searches, the simulator, prices (local files) and the console all work offline. Before the viva, you can also set `EXTERNAL_LOOKUPS=false` in `.env`. |
| **Telegram** (blocked network, no token) | Use `/studio`: the real bot code over an in-browser Telegram, with customer and pharmacist chats side by side. |
| **The laptop's browser** | Any phone on the same network can open `http://<laptop-ip>:3000/demo`. The split view becomes a Customer / Pharmacist switch. |
| **The demo database got messy** | Shift+D → **Reset demo**, or close the launcher and run `npm run demo` again (fresh database every launch). |
| **Answers come too slowly while you talk** | Shift+D → **Speed up replies**. |
| **Everything** | Screenshots and the GIF are in `docs/screenshots/`. |

## 20 likely viva questions (short answers)

1. **Why not keep an inventory like 1mg?** Neighbourhood chemists don't keep stock data up to date, so it goes stale. Asking at request time is always current and costs the pharmacist one tap.
2. **Why Telegram?** No install for either side, free push notifications, and inline buttons. Telegram code is confined to adapters and the domain has none, so WhatsApp would be another adapter.
3. **How do you avoid giving the wrong medicine?** Matching uses name *and* strength, form and release. Anything ambiguous asks the user to choose. Requests store an immutable snapshot of the product. Substitutes are only *flagged* by the pharmacist, never swapped.
4. **Do you predict prices?** No. We show the PMBJP MRP, the NPPA legal maximum and prices pharmacists actually quoted, each with its source. Savings are computed only between those numbers.
5. **Where does the data come from?** PMBJP (janaushadhi.gov.in) MRP list and Kendra directory, NPPA S.O. 1575(E)/1581(E), India Post pincodes. See `data/SOURCES.md`.
6. **Prescription medicines?** They're marked ℞, and the pharmacist checks the prescription at the counter. MediFast doesn't sell or deliver.
7. **Habit-forming medicines?** They're never broadcast, linked online or reserved. The app tells you to see a pharmacist with your prescription.
8. **Where is AI used?** Two optional places. OCR of a prescription photo (every line still needs an exact match and a tap). RAG: SQLite FTS5 retrieval over our own data, rephrased by a local model only if it cites its sources. Safety rules run first.
9. **What is RAG here, exactly?** BM25 full-text search over our catalog, the Jan Aushadhi list, NPPA rows and an FAQ. The answer cites passage numbers; if a model's answer isn't supported, we fall back to the retrieved facts.
10. **How is the live board kept consistent?** Every change is a SQLite transaction in one domain service, which emits an event. The Telegram notifier serialises and coalesces edits per message. The web uses SSE with ids only and refetches through authorised endpoints.
11. **Can a pharmacist see other shops' answers?** No. They see only their own request card. The board is only for the customer (403 otherwise; tested).
12. **How do web visitors log in?** They don't. A random 48-hex token is kept in the browser, and the server stores only its SHA-256 hash. Inside Telegram, the Mini App's `initData` is verified with HMAC and expires.
13. **What stops abuse?** Rate limits per IP and per customer (open requests, daily requests), a recipient cap of 12, a 600-shop cap on generated demo shops, and a password on Studio and the demo controls.
14. **How does "open now" work?** Hours are stored per shop in IST ("24x7" or "09:00-23:00", including overnight ranges). Only shops open at that minute are asked. The 2 AM control demonstrates it.
15. **What happens if nobody answers?** The request expires after 30 minutes, and the customer can ask again or widen the radius. In the demo, an unattended demo desk is answered by the simulator after 20 s, labelled "simulated".
16. **How are the demo pharmacies made?** Around any searched point, the demo creates a small fictional network, deterministic per ~1 km grid cell, every shop labelled "(demo)". It is never created outside demo mode.
17. **How did you test it?** 68 automated tests, including whole Telegram conversations through the in-process transport, authorisation on 18 private routes, migrations and time zones. Playwright browser QA at phone and laptop size. Lighthouse.
18. **How would it scale?** Postgres instead of SQLite, a shared event bus (Redis/NATS) instead of the in-process emitter, several instances behind the webhook, PostGIS for geo queries. The domain API stays the same.
19. **Business model?** Free for customers. Pharmacies pay a small monthly fee for the desk and analytics once they get footfall, plus disclosed affiliate links for online platforms (see `docs/BUSINESS.md`). We never sell rankings or data.
20. **Biggest limitation?** No field data yet: demo replies are simulated. The next step is a pilot with 2 pharmacies to measure the real reply rate, time to first answer and pickups.
