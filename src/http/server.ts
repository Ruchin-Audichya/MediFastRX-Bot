import express, { type Request, type Response, type NextFunction } from "express";
import { pointPlace } from "../find/find.ts";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { webhookCallback } from "grammy";
import { DomainError, ANSWERS, type Answer, type User } from "../domain/medifast.ts";
import { AREAS, DEMO_PHARMACIES } from "../domain/seed.ts";
import { label } from "../catalog/catalog.ts";
import { PERSONAS, type App, type PersonaKey } from "../app.ts";
import { verifyInitData } from "./auth.ts";
import { createKnowledgeBase } from "../kb/kb.ts";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { packPhoto, packPng, packSvg, readPhoto, type PackSide } from "../packs/pack.ts";
import { GROUPS } from "../kb/kb.ts";

type Req = Request & { user?: User };
const WEB_DIST = fileURLToPath(new URL("../../web/dist", import.meta.url));
const SAMPLE_RX = fileURLToPath(new URL("../../data/demo-prescription.png", import.meta.url));

export function createServer(app: App) {
  const { mf, config } = app;
  const demo = config.demo.enabled;
  /** Demo mode is shared by a whole classroom behind one IP, so its per-IP limits are generous. */
  const per = (realLimit: number, demoLimit: number) => (demo ? demoLimit : realLimit);
  const kb = createKnowledgeBase(mf.catalog);
  // Allow images from the configured tile server ({s} subdomains become a wildcard).
  const tileHost = (() => { try { return new URL(config.map.tileUrl.replace("{s}", "a")).origin.replace(/^https:\/\/a\./, "https://*."); } catch { return ""; } })();
  const http = express();
  http.disable("x-powered-by");
  http.set("trust proxy", 1);
  http.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "https://telegram.org"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "https://fonts.gstatic.com"],
          imgSrc: ["'self'", "data:", "blob:", "https://*.basemaps.cartocdn.com", "https://tile.openstreetmap.org", "https://*.tile.openstreetmap.org", ...(tileHost ? [tileHost] : [])],
          connectSrc: ["'self'"],
          frameAncestors: ["'self'", "https://web.telegram.org", "https://*.telegram.org"],
          // Only on HTTPS deployments; on a LAN demo over http it would break every asset.
          upgradeInsecureRequests: config.publicUrl.startsWith("https://") ? [] : null,
        },
      },
      frameguard: false, // Mini Apps render inside Telegram's web client
      crossOriginEmbedderPolicy: false,
    }),
  );

  // ── Telegram webhook (live bot, webhook mode)
  if (app.live && config.telegram.webhookSecret)
    http.post("/telegram/webhook", express.json({ limit: "1mb" }), webhookCallback(app.live, "express", { secretToken: config.telegram.webhookSecret }));

  http.get("/healthz", (_req, res) => res.json({ ok: true, demo: config.demo.enabled, live: !!app.live }));

  const api = express.Router();
  api.use(express.json({ limit: "64kb" }));
  api.use(rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: "draft-8", legacyHeaders: false }));

  // ── Demo Studio lock: with STUDIO_PASSWORD set, studio routes and personas need the key.
  const digest = (v: string) => createHash("sha256").update(v).digest();
  const studioOpen = (req: Request) => {
    const want = config.demo.studioPassword;
    if (!want) return true;
    const got = String(req.headers["x-studio-key"] ?? req.query.key ?? "");
    return timingSafeEqual(digest(got), digest(want));
  };
  api.use("/studio", (req, res, next) =>
    studioOpen(req) ? next() : res.status(401).json({ error: { code: "studio-locked", message: "Demo Studio is password-protected." } }));

  const webRef = (token: string) => `web:${createHash("sha256").update(token).digest("hex").slice(0, 32)}`;

  // ── Identity: Telegram Mini App initData, or a demo persona in demo mode.
  api.use((req: Req, _res, next) => {
    // EventSource can't set headers, so /events may carry the same credential as ?auth=.
    const auth = String(req.headers.authorization ?? (req.path === "/events" ? req.query.auth ?? "" : ""));
    if (auth.startsWith("tma ") && config.telegram.token) {
      const tg = verifyInitData(auth.slice(4), config.telegram.token);
      if (tg) req.user = mf.users.upsert({ ref: `live:${tg.id}`, transport: "live", chatId: String(tg.id), name: [tg.first_name, tg.last_name].filter(Boolean).join(" "), username: tg.username });
    } else if (auth.startsWith("studio ") && config.demo.enabled && studioOpen(req)) {
      const p = PERSONAS[auth.slice(7) as PersonaKey];
      if (p) req.user = mf.users.byRef(p.ref);
    } else if (auth.startsWith("web ")) {
      // Anonymous website visitor: a random token kept in their browser; we store only its hash.
      const t = auth.slice(4);
      if (/^[a-f0-9]{48}$/.test(t)) req.user = mf.users.byRef(webRef(t));
    }
    next();
  });
  const need = (req: Req) => req.user ?? fail(401, "auth", "This page belongs to a different session. Open it from Telegram, or from the browser where you made the request.");
  const fail = (status: number, code: string, message: string): never => { throw Object.assign(new DomainError(code, message), { status }); };
  const wrap = (fn: (req: Req, res: Response) => unknown) => (req: Req, res: Response, next: NextFunction) => {
    try {
      const out = fn(req, res);
      if (out instanceof Promise) out.then((v) => v !== undefined && !res.headersSent && res.json(v), next);
      else if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) { next(e); }
  };

  // ── Public
  api.get("/public/overview", wrap(() => ({
    demo: config.demo.enabled,
    studioLocked: !!config.demo.studioPassword,
    bot: { live: !!app.live, username: app.live?.botInfo?.username ?? (config.botUsername || null) },
    map: config.map,
    knowledge: { catalog: mf.catalog.size, janAushadhi: kb.janCount, source: kb.janSource },
    catalogSize: mf.catalog.size,
    areas: AREAS,
    pharmacies: mf.pharmacies.list("approved").map((p) => ({ name: p.name, area: p.area, lat: p.lat, lng: p.lng, demo: !!p.demo })),
    metrics: mf.history.metrics(),
  })));
  // ── Find: medicine + pincode → where to get it (the core flow).
  const tooMany = (_req: Request, res: Response) => res.status(429).json({ error: { code: "rate-limited", message: "Too many requests from this connection. Please wait a minute and try again." } });
  const findLimit = rateLimit({ windowMs: 60_000, limit: per(60, 600), standardHeaders: "draft-8", legacyHeaders: false, handler: tooMany });
  api.get("/find", findLimit, wrap(async (req) => app.finder({
    q: String(req.query.q ?? ""), productId: String(req.query.id ?? "") || undefined, pin: String(req.query.pin ?? "") || undefined,
    ...(req.query.lat && req.query.lng ? { lat: Number(req.query.lat), lng: Number(req.query.lng) } : {}),
  })));
  api.get("/kendras", findLimit, wrap(async (req) => {
    const here = req.query.lat && req.query.lng ? pointPlace(Number(req.query.lat), Number(req.query.lng)) : null;
    const loc = here ? { ok: true as const, place: here } : await app.pincodes.lookup(String(req.query.pin ?? ""));
    if (!loc.ok) return fail(400, "bad-location", "Enter a valid 6-digit pincode, or share your location.");
    app.demoNear?.(loc.place);
    return { place: loc.place, kendras: await app.kendras.nearby(loc.place, 10, 10) };
  }));
  api.get("/medicine/:id", wrap((req) => {
    const p = mf.catalog.get(String(req.params.id)) ?? fail(404, "not-found", "That medicine isn't in our catalog.");
    return { product: { id: p.id, label: label(p), brand: p.brand, composition: p.composition, form: p.form, schedule: p.schedule }, prices: app.prices.guide(p), sameAs: kb.sameAs(p).map((o) => ({ id: o.id, label: label(o) })) };
  }));
  api.get("/pincode/:pin", findLimit, wrap(async (req) => {
    const r = await app.pincodes.lookup(String(req.params.pin));
    return r.ok ? r.place : fail(r.reason === "invalid" ? 400 : 404, r.reason, r.reason === "unavailable" ? "Couldn't look up that pincode right now." : "We couldn't find that pincode.");
  }));

  // ── Website visitors can ask pharmacies too (no Telegram needed). Limits stop abuse.
  const sessionLimit = rateLimit({ windowMs: 3_600_000, limit: per(20, 400), standardHeaders: "draft-8", legacyHeaders: false, handler: tooMany });
  const webAskLimit = rateLimit({ windowMs: 3_600_000, limit: per(6, 400), standardHeaders: "draft-8", legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: { code: "rate-limited", message: "Too many requests from this connection. Please try again in an hour." } }) });
  api.post("/web/session", sessionLimit, wrap(() => {
    const token = randomBytes(24).toString("hex");
    mf.users.upsert({ ref: webRef(token), transport: "web", chatId: "", name: "Web customer" });
    return { token };
  }));
  api.post("/web/asks", webAskLimit, wrap(async (req) => {
    const u = need(req);
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 10).map((i: any) => ({ productId: String(i?.productId ?? ""), qty: Math.min(20, Math.max(1, Number(i?.qty) || 1)) })) : [];
    const here = req.body?.lat != null && req.body?.lng != null ? pointPlace(Number(req.body.lat), Number(req.body.lng)) : null;
    const loc = here ? { ok: true as const, place: here } : await app.pincodes.lookup(String(req.body?.pin ?? ""));
    if (!loc.ok) return fail(400, "bad-pincode", "Enter a valid 6-digit pincode, or share your location.");
    const radiusKm = [1, 2, 5].includes(Number(req.body?.radiusKm)) ? Number(req.body.radiusKm) : 2;
    app.demoNear?.(loc.place);
    // One browser, one live request: a new search replaces the previous open one.
    mf.asks.cancelOpenOf(u.id);
    const ask = mf.asks.create(u.id, { items, lat: loc.place.lat, lng: loc.place.lng, place: loc.place.pincode ? `${loc.place.place} (${loc.place.pincode})` : "your location", radiusKm });
    return { askId: ask.id };
  }));

  // ── Map before any request: participating pharmacies around a point, with open-now status.
  api.get("/pharmacies/near", findLimit, wrap(async (req) => {
    const here = req.query.lat && req.query.lng ? pointPlace(Number(req.query.lat), Number(req.query.lng)) : null;
    const loc = here ? { ok: true as const, place: here } : await app.pincodes.lookup(String(req.query.pin ?? ""));
    if (!loc.ok) return fail(400, "bad-location", "Enter a valid 6-digit pincode, or share your location.");
    app.demoNear?.(loc.place);
    const radiusKm = [1, 2, 5].includes(Number(req.query.radiusKm)) ? Number(req.query.radiusKm) : 5;
    const list = mf.pharmacies.around(loc.place, radiusKm, 40);
    return {
      place: loc.place, radiusKm, demo,
      pharmacies: list.map(({ pharmacy: p, distance, open }) => ({
        id: p.id, name: p.name, area: p.area, lat: p.lat, lng: p.lng, distanceM: Math.round(distance), demo: !!p.demo,
        hours: p.hours, open: open.open && !!p.accepting, allDay: open.allDay, openLabel: p.accepting ? open.label : "Not taking requests now",
      })),
    };
  }));

  // ── Pack illustrations (generated; never brand photos). A team photo in data/packs/ wins if present.
  api.get(/^\/pack\/([a-z0-9-]+)\/(front|back)\.(svg|png)$/, wrap(async (req, res) => {
    const [id, side, ext] = [req.params[0], req.params[1] as PackSide, req.params[2]];
    const p = mf.catalog.get(String(id)) ?? fail(404, "not-found", "That medicine isn't in our catalog.");
    const photo = packPhoto(p.id, side);
    res.setHeader("cache-control", "public, max-age=86400");
    if (photo) { res.type(photo.mime).send(readPhoto(photo.path)); return; }
    const g = app.prices.guide(p).generic;
    const svg = packSvg(p, side, { genericName: g?.name, genericMrp: g?.mrp, genericPack: g?.pack, group: GROUPS[p.category] ?? null });
    if (ext === "svg") { res.type("image/svg+xml").send(svg); return; }
    const png = await packPng(svg);
    if (!png) return fail(503, "no-renderer", "PNG rendering isn't available on this server.");
    res.type("image/png").send(png);
  }));
  api.get("/pack/:id", wrap((req) => {
    const p = mf.catalog.get(String(req.params.id)) ?? fail(404, "not-found", "That medicine isn't in our catalog.");
    return { front: `/api/pack/${p.id}/front.svg`, back: `/api/pack/${p.id}/back.svg`, photo: { front: !!packPhoto(p.id, "front"), back: !!packPhoto(p.id, "back") } };
  }));

  api.get("/public/ask", findLimit, wrap(async (req) => app.rag.answer(String(req.query.q ?? ""))));
  api.get("/public/kb", wrap((req) => {
    const raw = String(req.query.q ?? "").trim().slice(0, 80);
    if (!raw) return { query: raw, found: false };
    const it = kb.intent(raw);
    const subject = it?.subject ?? raw;
    const r = mf.catalog.resolve(subject);
    const focus = r.kind === "exact" ? r.product : null;
    const salts = focus ? focus.ingredients.map((i) => i.name) : kb.salts(subject);
    const view = (p: any) => ({ id: p.id, label: label(p), brand: p.brand, composition: p.composition, form: p.form, schedule: p.schedule, generic: p.generic });
    return {
      query: raw, intent: it?.intent ?? "about", found: salts.length > 0,
      focus: focus ? { ...view(focus), sameAs: kb.sameAs(focus).map(view) } : null,
      salts: salts.map((s) => { const i = kb.info(s); return { salt: i.salt, groups: i.groups, prescription: i.prescription, restricted: i.restricted, products: i.products.map(view), jan: i.jan }; }),
      sources: ["MediFast catalog", ...(kb.janSource ? [kb.janSource] : [])],
    };
  }));
  api.get("/public/resolve", wrap((req) => {
    const r = mf.catalog.resolve(String(req.query.q ?? "").slice(0, 80));
    const view = (p: any) => ({ id: p.id, label: label(p), composition: p.composition, schedule: p.schedule });
    return r.kind === "exact" ? { kind: r.kind, product: view(r.product) } : r.kind === "choose" ? { kind: r.kind, reason: r.reason, options: r.options.map(view) } : r;
  }));

  // ── Web pharmacist console (demo only): play one fictional pharmacy placed near you.
  api.post("/web/pharmacy", sessionLimit, wrap(async (req) => {
    if (!demo) return fail(403, "demo-only", "The web pharmacist console is part of the demo. Real pharmacies join through /partner in Telegram.");
    const u = need(req);
    if (u.transport !== "web") return fail(403, "web-only", "Use the pharmacist console from a browser session.");
    const here = req.body?.lat != null && req.body?.lng != null ? pointPlace(Number(req.body.lat), Number(req.body.lng)) : null;
    const loc = here ? { ok: true as const, place: here } : await app.pincodes.lookup(String(req.body?.pin ?? ""));
    if (!loc.ok) return fail(400, "bad-location", "Enter a valid 6-digit pincode, or share your location.");
    // ~150 m north-east of the point: always inside a 1 km request, never on top of the customer's pin.
    const lat = +(loc.place.lat + 0.0011).toFixed(5), lng = +(loc.place.lng + 0.0011).toFixed(5);
    app.demoNear?.(loc.place);
    const ph = mf.pharmacies.claimDemo(u.id, { lat, lng, area: loc.place.pincode ? `${loc.place.place} (${loc.place.pincode})` : "Near you" }, req.body?.name);
    const joined = mf.asks.invite(ph.id);
    return { pharmacy: { id: ph.id, name: ph.name, area: ph.area, lat: ph.lat, lng: ph.lng, demo: true }, joined };
  }));

  // ── Me
  api.get("/me", wrap((req) => {
    const u = need(req);
    const ph = mf.pharmacies.byOwner(u.id);
    return { user: { id: u.id, name: u.name, admin: !!u.is_admin, transport: u.transport }, pharmacy: ph ? { id: ph.id, name: ph.name, status: ph.status, accepting: !!ph.accepting, demo: !!ph.demo } : null };
  }));

  // ── Customer
  const ownAsk = (req: Req) => {
    const u = need(req);
    const ask = mf.asks.get(String(req.params.id)) ?? fail(404, "not-found", "Request not found.");
    if (ask.customer_id !== u.id && !u.is_admin) fail(403, "forbidden", "That isn't your request.");
    return { u, ask };
  };
  api.get("/asks/:id", wrap((req) => {
    const { ask } = ownAsk(req);
    const b = mf.asks.board(ask.id);
    return { ...b, now: mf.now(), reservations: b.reservations.map((r) => ({ ...r, customer_ref: undefined, pharmacy_ref: undefined })) };
  }));
  api.post("/asks/:id/reserve", wrap((req) => {
    const { u, ask } = ownAsk(req);
    const plan = req.body?.split ? mf.asks.board(ask.id).split?.parts ?? fail(400, "no-split", "That split is no longer available.") : mf.asks.planFor(ask.id, Number(req.body?.recipientId));
    return { reservations: mf.asks.reserve(ask.id, u.id, plan).map((r) => r.id) };
  }));
  api.post("/asks/:id/cancel", wrap((req) => { const { u, ask } = ownAsk(req); mf.asks.cancel(ask.id, u.id); return { ok: true }; }));
  api.post("/reservations/:id/cancel", wrap((req) => { mf.reservations.update(String(req.params.id), need(req).id, "cancelled"); return { ok: true }; }));
  api.get("/my", wrap((req) => {
    const u = need(req);
    return {
      asks: mf.history.asksOf(u.id, 10).map((a) => {
        const b = mf.asks.board(a.id);
        return { id: a.id, status: a.status, place: a.place, created_at: a.created_at, items: a.items.map((i) => i.label), answered: b.counts.answered, asked: b.counts.asked };
      }),
      saved: mf.saved.list(u.id).map((s) => ({ id: s.product.id, label: label(s.product), qty: s.qty })),
    };
  }));

  // ── Pharmacy desk
  const myPharmacy = (req: Req) => {
    const u = need(req);
    return { u, ph: mf.pharmacies.byOwner(u.id) ?? fail(403, "not-pharmacist", "This account has no pharmacy. Send /partner to the bot.") };
  };
  api.get("/desk", wrap((req) => {
    const { ph } = myPharmacy(req);
    const inbox = mf.history.inbox(ph.id);
    return {
      pharmacy: { ...ph, sim: undefined },
      stats: mf.pharmacies.stats(ph.id),
      now: mf.now(),
      open: inbox.open.map(({ recipient: r, ask }) => ({
        recipientId: r.id, state: r.state, distanceM: r.distance_m, draft: r.draft, answers: r.answers, price: r.price, notifiedAt: r.notified_at,
        ask: { id: ask.id, place: ask.place, items: ask.items, expiresAt: ask.expires_at },
      })),
      holds: inbox.holds.map(({ reservation: h, ask }) => ({
        id: h.id, code: h.code, status: h.status, holdUntil: h.hold_until, createdAt: h.created_at,
        customer: mf.users.get(h.customer_id)!.name.split(" ")[0],
        items: h.items.map((i) => ({ ...ask.items[i.index], when: i.when })),
      })),
      recent: inbox.recent.map((h) => ({ id: h.id, code: h.code, status: h.status, updatedAt: h.updated_at })),
    };
  }));
  const rid = (req: Req) => Number(req.params.id);
  api.post("/desk/recipients/:id/mark", wrap((req) => {
    const u = need(req);
    const answer = String(req.body?.answer) as Answer;
    if (!ANSWERS.includes(answer)) fail(400, "bad-answer", "Unknown answer.");
    mf.answers.mark(rid(req), u.id, Number(req.body?.index), answer);
    return { ok: true };
  }));
  api.post("/desk/recipients/:id/submit", wrap((req) => {
    const b = req.body ?? {};
    const opt = (v: unknown) => (ANSWERS.includes(v as Answer) ? (v as Answer) : undefined);
    mf.answers.submit(rid(req), need(req).id, { all: opt(b.all), fill: opt(b.fill), price: b.price === undefined ? undefined : b.price === null ? null : Number(b.price) });
    return { ok: true };
  }));
  api.post("/desk/recipients/:id/edit", wrap((req) => { mf.answers.edit(rid(req), need(req).id); return { ok: true }; }));
  api.post("/desk/recipients/:id/price", wrap((req) => { mf.answers.setPrice(rid(req), need(req).id, req.body?.price == null ? null : Number(req.body.price)); return { ok: true }; }));
  api.post("/desk/reservations/:id", wrap((req) => {
    const u = need(req);
    const to = String(req.body?.status);
    if (!["ready", "collected", "declined"].includes(to)) fail(400, "bad-status", "Unknown status.");
    mf.reservations.update(String(req.params.id), u.id, to as "ready");
    return { ok: true };
  }));
  api.post("/desk/accepting", wrap((req) => ({ accepting: !!mf.pharmacies.setAccepting(need(req).id, !!req.body?.on).accepting })));

  // ── Admin
  const admin = (req: Req) => { const u = need(req); if (!u.is_admin) fail(403, "forbidden", "Admins only."); return u; };
  api.get("/admin", wrap((req) => {
    admin(req);
    return { metrics: mf.history.metrics(), pharmacies: mf.pharmacies.list().map((p) => ({ ...p, sim: undefined, stats: mf.pharmacies.stats(p.id) })) };
  }));
  api.post("/admin/pharmacies/:id", wrap((req) => {
    const a = admin(req);
    const d = String(req.body?.decision);
    if (!["approved", "rejected", "suspended"].includes(d)) fail(400, "bad-decision", "Unknown decision.");
    return mf.pharmacies.review(Number(req.params.id), a.id, d as "approved");
  }));

  // ── Live updates (SSE). Events carry ids only; clients refetch what they're allowed to see.
  api.get("/events", (req: Req, res) => {
    const u = req.user;
    if (!u) return res.status(401).end();
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write("retry: 2000\n\n");
    const leave = app.present.enter(u.id);
    // Looked up per event: a console may claim its pharmacy after connecting.
    const phNow = () => mf.pharmacies.byOwner(u.id);
    const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    const mineAsk = (askId: string) => {
      const a = mf.asks.get(askId);
      if (!a) return false;
      if (a.customer_id === u.id || u.is_admin) return true;
      const ph = phNow();
      return !!ph && mf.asks.recipients(askId).some((r) => r.pharmacy_id === ph.id);
    };
    const offs: (() => void)[] = [];
    const sub = (k: any, fn: (e: any) => void) => { mf.on(k, fn); offs.push(() => mf.off(k, fn)); };
    for (const k of ["ask.created", "ask.updated", "ask.closed"]) sub(k, (e) => mineAsk(e.askId) && send("ask", e));
    sub("recipient.changed", (e) => { const r = mf.answers.get(e.recipientId); r && mineAsk(r.ask_id) && send("ask", { askId: r.ask_id }); });
    sub("reservation.changed", (e) => { const r = mf.reservations.get(e.reservationId); r && (r.customer_id === u.id || r.pharmacy_id === phNow()?.id || u.is_admin) && send("reservation", e); });
    const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
    req.on("close", () => { clearInterval(ping); offs.forEach((f) => f()); leave(); });
  });

  // ── Demo Studio: drives the real bot over the in-process transport.
  if (app.studio) {
    const studio = app.studio;
    const studioLimit = rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: "draft-8", legacyHeaders: false });
    const persona = (req: Req) => PERSONAS[String(req.params.persona) as PersonaKey] ?? fail(404, "persona", "Unknown persona.");
    const keyOf = (chatId: number) => (Object.keys(PERSONAS) as PersonaKey[]).find((k) => PERSONAS[k].id === chatId);
    api.get("/studio/state", wrap(() => ({
      personas: Object.fromEntries((Object.keys(PERSONAS) as PersonaKey[]).map((k) => [k, { name: PERSONAS[k].first_name, chat: studio.fake.snapshot(PERSONAS[k].id) }])),
      bot: { username: "MediFastDemoBot" },
      pharmacies: mf.pharmacies.list("approved").map((p) => ({ id: p.id, name: p.name, area: p.area, lat: p.lat, lng: p.lng, demo: !!p.demo, studio: DEMO_PHARMACIES.find((d) => d.name === p.name)?.studio ?? false })),
      areas: AREAS,
      asks: mf.history.asksOf(mf.users.byRef(PERSONAS.customer.ref)!.id, 3).map((a) => a.id),
    })));
    const act = (fn: (req: Req) => Promise<unknown>) => wrap(async (req) => { await fn(req); return { ok: true }; });
    api.post("/studio/:persona/text", studioLimit, act((req) => studio.input.text(persona(req), String(req.body?.text ?? "").slice(0, 600))));
    api.post("/studio/:persona/press", studioLimit, act((req) => studio.input.press(persona(req), Number(req.body?.messageId), String(req.body?.data ?? "").slice(0, 64))));
    api.post("/studio/:persona/location", studioLimit, act((req) => studio.input.location(persona(req), Number(req.body?.lat), Number(req.body?.lng))));
    api.post("/studio/:persona/sample-photo", studioLimit, act((req) => studio.input.photo(persona(req), readFileSync(SAMPLE_RX), "image/png")));
    api.post("/studio/:persona/photo", studioLimit, express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "8mb" }), act((req) => {
      if (!Buffer.isBuffer(req.body) || !req.body.length) fail(400, "no-image", "Send a JPG or PNG.");
      return studio.input.photo(persona(req), req.body, String(req.headers["content-type"]));
    }));
    api.get("/studio/stream", (req, res) => {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
      res.write("retry: 1500\n\n");
      const onChange = (chatId: number) => {
        const k = keyOf(chatId);
        if (k) res.write(`event: chat\ndata: ${JSON.stringify({ persona: k, chat: studio.fake.snapshot(chatId) })}\n\n`);
      };
      const onAsk = (e: { askId: string }) => res.write(`event: ask\ndata: ${JSON.stringify(e)}\n\n`);
      studio.fake.events.on("change", onChange);
      const pharmacist = mf.users.byRef(PERSONAS.pharmacist.ref);
      const leave = pharmacist ? app.present.enter(pharmacist.id) : () => {};
      mf.on("ask.updated", onAsk); mf.on("ask.created", onAsk); mf.on("ask.closed", onAsk);
      const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
      req.on("close", () => {
        clearInterval(ping);
        studio.fake.events.off("change", onChange);
        leave();
        mf.off("ask.updated", onAsk); mf.off("ask.created", onAsk); mf.off("ask.closed", onAsk);
      });
    });
    api.post("/studio/reset", studioLimit, wrap(() => { app.resetStudio(); return { ok: true }; }));
  }
  // ── Demo controls (demo mode only; locked with STUDIO_PASSWORD like Studio).
  if (demo) {
    const ctl = express.Router();
    ctl.use((req, res, next) => (studioOpen(req) ? next() : res.status(401).json({ error: { code: "studio-locked", message: "Demo controls are password-protected." } })));
    ctl.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false, handler: tooMany }));
    const state = () => {
      const sims = mf.pharmacies.list("approved").filter((p) => p.demo && p.sim);
      return {
        now: mf.now(), offsetMs: app.clock.offset, speed: app.sim?.speed ?? 1,
        busy: sims.length > 0 && sims.every((p) => !p.accepting),
        pharmacies: mf.pharmacies.list("approved").length, metrics: mf.history.metrics(),
      };
    };
    ctl.get("/state", wrap(() => state()));
    ctl.post("/reset", wrap(() => { mf.resetAllActivity(); app.resetStudio(); app.clock.offset = 0; app.sim?.setSpeed(config.demo.speed); return state(); }));
    ctl.post("/clock", wrap((req) => {
      // {at: "02:00"} jumps to that time today in IST; {at: null} goes back to real time.
      const at = req.body?.at == null ? null : String(req.body.at);
      if (at === null) { app.clock.offset = 0; return state(); }
      const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(at) ?? fail(400, "bad-time", "Use HH:MM, e.g. 02:00.");
      const real = mf.now() - app.clock.offset;
      const istMidnight = Math.floor((real + 330 * 60_000) / 86_400_000) * 86_400_000 - 330 * 60_000;
      app.clock.offset = istMidnight + (Number(m[1]) * 60 + Number(m[2])) * 60_000 - real;
      return state();
    }));
    ctl.post("/busy", wrap((req) => { mf.pharmacies.setSimulatedAccepting(!req.body?.on); return state(); }));
    ctl.post("/speed", wrap((req) => { const s = Number(req.body?.speed); if (!(s >= 0 && s <= 4)) fail(400, "bad-speed", "Speed is 0–4."); app.sim?.setSpeed(s); return state(); }));
    api.use("/demo", ctl);
  }

  api.get("/sample-prescription.png", (_req, res) => res.sendFile(SAMPLE_RX));

  api.use((_req, res) => res.status(404).json({ error: { code: "not-found", message: "No such endpoint." } }));
  api.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      const status = (err as any).status ?? (err.code === "forbidden" ? 403 : err.code === "not-found" ? 404 : 400);
      return res.status(status).json({ error: { code: err.code, message: err.message } });
    }
    if (err?.type === "entity.parse.failed") return res.status(400).json({ error: { code: "bad-json", message: "Malformed JSON." } });
    console.error("[http]", err);
    res.status(500).json({ error: { code: "internal", message: "Something went wrong." } });
  });
  http.use("/api", api);

  // ── Web app (built by Vite). SPA fallback for client routes.
  if (existsSync(WEB_DIST)) {
    http.use(express.static(WEB_DIST, { index: false, maxAge: "1h", setHeaders: (res, path) => /\/assets\//.test(path) && res.setHeader("cache-control", "public, max-age=31536000, immutable") }));
    http.get(/^\/(?!api|telegram).*/, (_req, res) => res.sendFile(`${WEB_DIST}/index.html`));
  }
  return http;
}
