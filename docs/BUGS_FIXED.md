# Bugs fixed in v5

Each row: what was broken, why, and the test that now covers it. Tests are in `tests/v5.test.ts` unless noted; browser checks are in `scripts/qa/shots.mjs` (`npm run qa -- http://localhost:3000`).

## The four confirmed bugs

| # | Broken | Why | Fix | Covered by |
|---|---|---|---|---|
| 1 | The third web search showed "You already have requests waiting for answers"; a fourth didn't render the medicine card. | In demo mode every search auto-starts a request, and `LIMITS.openAsksPerCustomer = 2`. The error replaced the whole result. Per-IP limits (6 asks/hour) also blocked a classroom sharing one IP. | A new web search cancels that browser's previous open request (`asks.cancelOpenOf`). Demo mode raises per-IP and daily limits (real mode keeps them strict). Request errors now show inside "Where to get it", never instead of the medicine card. | "bug 1: many web searches in a row…", "bug 1: demo mode is lenient…", browser QA (4 searches in a row, desktop and phone) |
| 2 | A demo pharmacy (Pinkcity Care Chemist) stayed on "Checking…" forever on the web. | It is the Studio pharmacist, driven by a person in Demo Studio; nothing answered when nobody was there. | `simulator.onUnattended`: a human-driven demo desk gets 20 s if someone is connected (Studio stream or console SSE), about 7 s if nobody is; then the simulator answers, labelled "via simulated". Real pharmacies are never answered for. Presence is checked when the timer fires, not when the request is created. | "bug 2: a demo pharmacy whose person isn't at the desk…", "bug 2b: presence is checked when the fallback fires…" |
| 3 | Two SSE connections per web search. | `Live` and `MapPane` both called `useLive` for the same ask. | One `useLive` per request in `Home`, its data passed to the live panel, the list and the map. The hook also reconnects when its credential changes. | Code structure; browser QA counts one `/api/events` connection |
| 4 | Reserve on the web jumped to `/app/ask/:id` (the Mini App board). | The button was a link to the Mini App. | Reserve happens in place: the live panel turns into a pickup card (big code, status steps, directions, call, cancel), updated live. | Browser QA: "reserve navigated away" check; "section 4: … reserve, Ready, Collected" |

## Found while hunting

| Broken | Why | Fix | Covered by |
|---|---|---|---|
| The phone page went blank after a search. | Leaflet throws `Invalid LatLng (NaN, NaN)` when `fitBounds` runs on a hidden (0×0) map, and the error unmounted React. | The map fits only once it has a size (retries on resize). An error boundary shows a recovery card instead of a blank page. | Browser QA, phone size |
| CARTO map tiles showed "API KEY REQUIRED". | CARTO basemaps now need a key. | Default tiles are OpenStreetMap's own (keyless; `MAP_TILE_URL` still overrides). CSP allows `tile.openstreetmap.org`. | Screenshots |
| At 2 AM (or with shops paused) the demo invented a fresh network of open shops, hiding the open-now filter. | `ensureDemoNear` counted only *open, accepting* shops. | It counts *listed* shops within 2 km; only if fewer than 3 are open by their hours within 5 km does it add 3 labelled 24×7 shops. | "section 7: demo controls move the clock to 2 AM…", `tests/find.test.ts` "late at night…" |
| A request in a new city could fail with "no pharmacy within 2 km" although the map showed shops. | Demo networks were built per ~3.7 km cell with shops up to 2.9 km away, while requests use 2 km. | Networks per ~1 km cell, shops 0.2–1.8 km away; at least 3 within 2 km. | "section 5: the map shows simulated pharmacies… around any location" |
| The generated-shop cap could be exceeded by up to 7. | The cap was checked once before creating 8 shops. | Create only `AUTO_CAP − existing`. | "generated demo shops never exceed the cap" |
| A pharmacist console that claimed its shop after opening its live connection never got requests. | The SSE handler looked up the user's pharmacy once, at connection time. | Looked up per event. | "an SSE desk connection that claims its pharmacy after connecting…" |
| A console that moved next to a customer *after* they asked missed that request. | Recipients are chosen when the ask is created. | `asks.invite` adds the shop to open asks it is now in range of (same rules: approved, accepting, open, radius, cap). | "a console that moves next to a customer after they asked…" |
| `POST /desk/recipients/:id/mark`, `/desk/reservations/:id` and `/admin/pharmacies/:id` answered 400 (not 401) to anonymous callers. | Input was validated before authentication. | Authenticate first. | "every private /api route refuses anonymous callers" (18 routes) |
| A search waited up to 9 s when OpenStreetMap's Overpass API was slow. | Each provider had an 8 s fetch and a 9 s race. | 3.5 s fetch, 4.5 s race; the directory is optional and marked "stock unknown". | Browser QA timing |
| The simulator's "same shelf all day" changed at 5:30 am IST. | It used the UTC date. | Uses the IST date. | Code (`istDay`) |
| Console chime and vibration errored before the first tap. | Browsers block audio/vibration without a user gesture. | Only after `navigator.userActivation.hasBeenActive`. | Lighthouse "errors in console" |
| After relaunching the demo, the pharmacist pane showed "This page belongs to a different session" and never got requests. | The launcher starts a fresh database, but the browser kept its old console token. The client dropped the stale token on 401 and never made a new one, so the pane stayed stuck. | On a 401 with a web token, the client starts one new session (shared by parallel requests) and retries once. | Browser QA: "stale browser tokens… both panes must recover" |
| Low contrast on "Checking…" rows. | Rows were faded with `opacity: .72`. | No opacity; muted colours meet AA. | Lighthouse accessibility 100 |

## Checked and fine

- **Pincode with a space** (`302 021`): normalised everywhere (find, map, console). Test: "section 5…".
- **Location denied**: a clear message and the pincode field stay usable. Browser QA.
- **No network for map tiles**: grid background and a "Map tiles offline" note; pins still placed. Browser QA (tiles blocked).
- **Expired ask (30 min) and hold (3 h)**: the live panel says "This request expired" with a one-tap re-ask; reserving an expired ask returns a clear error. Test: "expired requests and holds read clearly on the web".
- **Two browsers at once**: each has its own token; another browser gets 403 on someone else's request. Test: "every private /api route…".
- **Old database file**: a v4 database migrates to v5 in place and keeps its rows. Test: "an old v4 database migrates in place…".
- **Time zones**: opening hours are IST; the 2 AM demo control is tested against IST.
- **Startup with no `.env`**: demo on, bot off, server starts. Test: "the server starts with no .env at all".
- **Rate limits**: demo mode is generous; real mode keeps 6 web asks per IP per hour and 60 searches per minute.
