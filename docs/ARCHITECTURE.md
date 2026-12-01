# Architecture

MediFast is deliberately **one process, one database, one bot codebase**. That is enough for a city pilot, easy to explain, and easy to deploy on a single small instance.

## Components

```mermaid
flowchart LR
  subgraph Channels
    TG[Telegram Bot API]:::ext
    ST[Demo Studio<br/>in-process Bot API]
    WEB[Web + Mini App<br/>React]
  end
  TG -- webhook / polling --> BOT
  ST --> BOT
  BOT[grammY bot<br/>src/telegram/bot.ts] --> DOM
  WEB -- REST --> HTTP[Express API<br/>src/http/server.ts] --> DOM
  DOM[Domain service<br/>src/domain/medifast.ts] --> DB[(SQLite<br/>node:sqlite)]
  DOM --> CAT[Catalog resolver<br/>src/catalog]
  DOM -- events --> NOT[Notifier<br/>src/telegram/notifier.ts]
  DOM -- events --> SSE[SSE] --> WEB
  DOM -- events --> SIM[Simulator<br/>demo pharmacies]
  SIM --> DOM
  NOT --> TG
  NOT --> ST
  EXT[Prescription reader<br/>Tesseract / Claude vision] --> BOT
  classDef ext fill:#eef,stroke:#88a
```

| Layer | Responsibility | Never does |
| --- | --- | --- |
| Catalog (`src/catalog`) | Parse identity (name, strength, form, release), resolve text to products | Guess, or swap a strength/form |
| Domain (`src/domain/medifast.ts`) | Every business rule, authorization and state transition, in SQLite transactions; emits events | Know about Telegram or HTTP |
| Bot (`src/telegram/bot.ts`) | Turn chat input into domain calls; conversation state (onboarding, price entry) | Render updates for other users |
| Notifier (`src/telegram/notifier.ts`) | Render domain events as Telegram sends and edits | Change state |
| HTTP (`src/http`) | REST + SSE for the web, Mini App auth, Studio endpoints, webhook | Contain rules |
| Simulator (`src/studio/simulator.ts`) | Play fictional pharmacies through the same domain calls as humans | Quote prices or invent anything beyond yes/no answers |

Because the notifier is the only renderer, an answer submitted from the web desk, from Telegram, or by the simulator updates the customer's board message and map the same way.

## v5 additions

![Architecture](architecture.svg)

![One request, end to end](sequence.svg)

| Piece | Where | Notes |
| --- | --- | --- |
| Pharmacist console | `web/src/pages/Pharmacy.tsx`, `POST /api/web/pharmacy` | Demo only. A web session claims (or moves) one fictional "(demo)" pharmacy ~150 m from a point, then uses the same `/api/desk/*` routes as the Mini App desk. `asks.invite` adds it to open requests it is now in range of. |
| Split-screen demo | `web/src/pages/Demo.tsx` | Two frames: `/?embed=demo` and `/pharmacy?embed=demo`. Each role has its own browser token (`medifast.webToken`, `medifast.pharmacyToken`), so the two sides are different users. The customer page writes its search location to `localStorage`; the console follows it. |
| Answer channel | `recipients.channel` (migration v5) | `simulated`, `web` or `telegram`, recorded at submit and shown on the board without naming anyone. |
| Unattended demo desks | `simulator.onUnattended`, `app.present` | Presence = open SSE connections per user (and the Studio stream for the Studio pharmacist). After 20 s (≈7 s if nobody is connected) the simulator answers for a demo desk. Never for a real pharmacy. |
| Map before asking | `GET /api/pharmacies/near` | Every approved pharmacy within 5 km with open-now status; demo mode makes sure a network exists (`ensureDemoNear`). |
| Pack illustrations | `src/packs/pack.ts`, `GET /api/pack/:id/{front,back}.{svg,png}` | Generated from catalog data; hue per therapeutic category; "Illustration, not the actual pack". PNG via `@resvg/resvg-js` for Telegram. Team photos in `data/packs/<id>-front.jpg` override. |
| Demo controls | `/api/demo/*` (demo only, locked by `STUDIO_PASSWORD`) | Reset all activity, move the clock to 2 AM IST (`app.clock.offset`), pause simulated shops, change simulator speed. |
| Web design system | `web/src/styles.css`, `components/ui.tsx`, `components/Icon.tsx`, `i18n.ts`, `theme.ts` | CSS-variable tokens (light, dark, Telegram theme params), inline SVG icons, English/Hindi, WAI-ARIA tabs, error boundary. |

## The core loop

```mermaid
sequenceDiagram
  participant C as Customer (Telegram)
  participant D as Domain
  participant P as Pharmacists (nearby)
  C->>D: confirmed list + location + radius
  D->>D: snapshot items, pick ≤12 nearest approved & open pharmacies
  D-->>P: request card (items + distance only)
  P->>D: per-item marks, then send (optional price)
  D-->>C: board message edited live (ranked, split suggestion)
  C->>D: reserve one shop or the split
  D-->>P: chosen shop: reservation + code<br/>others: "customer chose another pharmacy"
  P->>D: ready → collected
  D-->>C: ready / collected (+ save for refills)
```

## State machines

**Ask**: `open → reserved | expired (30 min) | cancelled`

**Recipient** (one per pharmacy per ask): `pending ⇄ answered → chosen | closed | expired`. A sent answer can be re-opened for editing while the ask is open; the customer keeps seeing the previous answer until it's re-sent.

**Reservation**: `held → ready → collected`, and `held|ready → cancelled (customer) | declined (pharmacy) | expired (hold time)`. Repeating the same transition is idempotent; anything else is rejected.

## Data model

```mermaid
erDiagram
  users ||--o| pharmacies : owns
  users ||--o{ asks : sends
  asks ||--|{ recipients : "broadcast to"
  pharmacies ||--o{ recipients : receives
  recipients ||--o| reservations : "chosen as"
  asks ||--o{ events : "audit trail"
  users ||--o| drafts : "list in progress"
  users ||--o{ saved : "my medicines"
```

- `asks.items` stores **identity snapshots** (brand, composition, form, schedule, qty). Catalog edits later can never change what a pharmacist answered.
- `recipients.draft` holds a pharmacist's private marks; `recipients.answers` is what the customer sees.
- `users.ref` is transport-qualified (`live:<telegram id>`, `studio:1001`, `sim:<key>`), so live users, studio personas and simulated pharmacists share one schema without collisions.
- `events` is an append-only audit log per ask.

## Matching rules

1. **Ingredient names** (`paracetamol 650`) list every product containing that ingredient, filtered by any strength or form given. The person picks the brand.
2. **Brand or alias names** must also agree with any explicit strength, form or release (`SR`, `XL`…). A mismatch returns `no-such-variant` with the variants that do exist.
3. Otherwise there's a **bounded fuzzy** pass (edit distance scaled to length, phonetic key, prefix). It only ever *suggests*.
4. Lists are split on newlines, commas, semicolons, "and"/"aur", with trailing quantities (`x2`, `3 strips`).
5. Products with schedule `restricted` (habit-forming) can't be added or broadcast.

## Security and privacy

- **Authorization in the domain:** pharmacists act only on requests sent to their pharmacy; customers only on their own asks and reservations; admin actions need `is_admin`.
- **Pharmacists never see competitors' answers.** The board API is customer/admin-only, and SSE events carry ids only, so clients refetch through authorized endpoints.
- **Mini App auth:** `initData` is verified with HMAC-SHA256 against the bot token and expires after 24 hours.
- **Webhook:** Telegram's secret-token header is required.
- **Prescription photos:** downloaded, read once, discarded. Only the extracted lines continue, and only after the customer confirms them.
- **Rate limits** on HTTP; per-customer limits on open asks (2) and daily asks (12); bounded inputs everywhere.
- CSP, helmet headers, and framing allowed only for Telegram's web client.

## Knowledge base (no LLM)

`src/kb/kb.ts` answers medicine questions deterministically. A small pattern matcher recognises the intent (*about*, *brands*, *generic*, *strengths*; English and common Hinglish). The resolver finds the product or salt, and the answer is assembled from the catalog plus the optional Jan Aushadhi list (`data/janaushadhi.json`, created by `npm run import:janaushadhi`). Every fact shown is traceable to a row of data, and unknown names produce "no information" instead of a guess.

## Find: medicine + pincode → where to get it

`GET /api/find?q=…&pin=…` (`src/find/find.ts`) runs in three steps:

1. **Confirm the product.** The same exact-match resolver used by the bot. If the name is
   ambiguous, it returns a `choose` stage, so strength is never guessed.
2. **Resolve the pincode** (`src/geo/pincode.ts`):
   - first from the `pincodes` table, which is filled by `npm run import:pincodes` from the India
     Post directory, or seeded with the demo areas;
   - otherwise from OpenStreetMap Nominatim. Lookups are rate-paced at 1 per second, the result is
     checked against India's bounds, and it is cached, including "not found" for 7 days.
3. **Run the providers in parallel** (`src/find/providers.ts`). Each has a timeout and error
   isolation, and each returns `ok | empty | unavailable | skipped` plus a **verification label**:

| Provider | Source | Verification |
| --- | --- | --- |
| `network` | Participating pharmacies within 2, then 5 km | `pharmacist-confirms`. The user sends an ask, and pharmacists answer it |
| `directory` | OpenStreetMap Overpass `amenity=pharmacy` within 3 km, cached for 24 hours | `location-only`. Stock is unknown |
| `online` | Search links for 1mg, PharmEasy, Apollo 24\|7 and Netmeds, with Blinkit last | `not-checked`. No scraping. Optional affiliate parameters are disclosed |

Restricted (habit-forming) products skip `network` and `online`.

External HTTP goes through `src/net/http.ts`, which provides a timeout, per-host pacing, an
identifying User-Agent, and a SQLite TTL cache (`cache` table). Set `EXTERNAL_LOOKUPS=false` to run
fully offline.

**Website visitors** can send an ask without Telegram:

- `POST /api/web/session` returns a random 48-hex token. It is kept in the browser, and only its
  SHA-256 is stored, as the user ref `web:<hash>`.
- `POST /api/web/asks` creates an ask (6 per hour per IP, plus the usual per-customer limits).
- The live board at `/app/ask/:id` is visible only to that token.

On Telegram, typing a 6-digit pincode sets the location, as an alternative to sharing it.

## Late-night mode: opening hours

Pharmacies store `hours` as `24x7` or `HH:MM-HH:MM`, in IST (`src/domain/hours.ts`). `pharmacies.nearby()` returns only shops open right now, so asks at 2 AM go only to shops that are open. Board rows show "Open 24 hours" or "Open till 11 pm". In demo mode, `ensureDemoNear()` (`src/domain/seed.ts`) creates 8 fictional, labelled shops (some 24×7) around any searched point with fewer than 3 open partners nearby. One network is made per ~3 km cell, with a hard cap.

## RAG: retrieval-augmented answers (`src/rag/rag.ts`)

```
question → safety gate → FTS5/BM25 retrieval → optional free LLM → citation check → answer + sources
```

1. **Safety gate.** Deterministic regexes, run before anything else:
   - emergency → 112/108;
   - self-harm → Tele-MANAS 14416;
   - dosing, combinations, pregnancy or children → refuse and refer to a doctor or pharmacist;
   - "medicine for <symptom>" → refuse to recommend.
   On Telegram, the emergency and self-harm checks run on every message.
2. **Corpus.** One document per product, per salt, per Jan Aushadhi item, and per FAQ section (`data/faq.md`). They are indexed at startup into an in-memory FTS5 table using the Porter stemmer. Brand names in the query are expanded to their salts.
3. **Generation (optional).** Uses any OpenAI-compatible `/chat/completions` endpoint (`LLM_BASE_URL`, `LLM_MODEL`, `LLM_API_KEY`), e.g. Ollama locally, which is free and offline. The system prompt allows only the numbered sources, and every sentence must be cited.
4. **Validation.** A reply with no citations, an out-of-range citation, dose-like text, an error or a timeout falls back to the extractive answer: the top passages verbatim, with sources.

Exposed as `GET /api/public/ask?q=` (rate-limited), on the Medicines page, and in the bot for any message that looks like a question.

## Price guide and Jan Aushadhi Kendras (`src/generic/`)

- **`prices.ts`** matches a catalog product to:
  - the **Jan Aushadhi generic**, which must have every salt, the same strengths (converted to mg), the same form, the same modified-release status and the same number of ingredients;
  - the **NPPA ceiling row** with the same salt+strength key and a tablet or capsule form.

  Spelling variants in the official lists are handled with a short synonym table (amoxycillin, frusemide, thyroxine…). Pack size comes from "10's" or "100's in Bottle", giving a per-unit price. Pharmacist quotes are the `recipients.price` of single-product asks, divided by quantity, over the last 30 days. Savings are computed only between these numbers. Coverage: 75 of 105 catalog products have a generic, 53 have a ceiling.
- **`kendras.ts`**: Kendras come from three places:
  - the `kendras` table, filled by `npm run import:kendras`;
  - OpenStreetMap features with a Jan Aushadhi or PMBJK name, as a cached fallback;
  - in demo mode, two labelled fictional Kendras near any searched point.
- **`pmbjp.ts`**: the client for PMBJP's public website API (guest token, then `POST /api/v1/website/getAllKendraByStateDistrict`). The directory has addresses but no coordinates, so imported Kendras are placed at their PIN code centre and marked "approx.".
- The finder adds a `kendras` provider and returns `prices` with every product-level stage. The bot shows the price on every medicine card (`/generic` and `pg:` open the full guide) and lists Kendras via `/kendra` or the `kn` button.

## Why these choices

- **Telegram first:** no install for either side, push notifications for free, and an editable message is a natural live board. In India the equivalent at scale would be WhatsApp Business; the domain is channel-agnostic, so that's a new adapter, not a rewrite.
- **Ask, don't index:** avoids the stale-inventory problem entirely and makes supply-side onboarding nearly free.
- **Not Supabase (yet):** a hosted Postgres would add an internet dependency (the offline demo would break), cloud credentials and a second service, without fixing any current limit. When multiple server instances are needed, move to PostgreSQL (Supabase is one host for it); the domain API stays the same.
- **SQLite + one process:** transactions keep reservations and state transitions consistent without a separate database server. Scaling to multiple instances would mean moving the event bus and SQLite to Postgres + a queue; the domain API wouldn't change.
- **Node type stripping:** the server runs `.ts` files directly (no build step); `tsc` is used only for type checking.
