// Regression tests for the v5 fixes and features (see docs/BUGS_FIXED.md).
import { dayClock, world, flush } from "./helpers.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createServer } from "../src/http/server.ts";
import { MIGRATIONS, openDatabase } from "../src/db/db.ts";
import { AUTO_CAP, ensureDemoNear } from "../src/domain/seed.ts";
import { createSimulator, FALLBACK_MS } from "../src/studio/simulator.ts";
import { packSvg } from "../src/packs/pack.ts";
import { catalog } from "./helpers.ts";

const JAIPUR_PIN = "302021";
const BENGALURU = { lat: 12.9716, lng: 77.5946 };

async function boot(extra: Record<string, string> = {}, opts: { now?: () => number } = {}) {
  const app = createApp(loadConfig({ DATABASE_PATH: ":memory:", DEMO_SPEED: "0", TELEGRAM_BOT_TOKEN: "", PUBLIC_URL: "", STUDIO_PASSWORD: "", EXTERNAL_LOOKUPS: "false", ...extra }), { extract: async () => "", now: opts.now ?? dayClock });
  const server = createServer(app).listen(0);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, o: { auth?: string; body?: unknown; method?: string } = {}) => {
    const res = await fetch(`${origin}/api${path}`, {
      method: o.method ?? (o.body !== undefined ? "POST" : "GET"),
      headers: { "content-type": "application/json", ...(o.auth ? { authorization: o.auth } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, type, json: (type.includes("json") ? await res.json() : null) as any, text: type.includes("json") ? "" : await res.text() };
  };
  const session = async () => `web ${(await call("/web/session", { body: {} })).json.token}`;
  return { app, origin, call, session, close: () => { server.close(); app.stop(); } };
}
const settle = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 2)); };

test("bug 1: many web searches in a row all start a live request; the previous one is cancelled", async () => {
  const t = await boot();
  const me = await t.session();
  const ids: string[] = [];
  for (const id of ["dolo-650", "pan-40", "telma-40", "dolo-650", "pan-40", "telma-40", "dolo-650"]) {
    const r = await t.call("/web/asks", { auth: me, body: { items: [{ productId: id, qty: 1 }], pin: JAIPUR_PIN, radiusKm: 2 } });
    assert.equal(r.status, 200, `search for ${id}: ${JSON.stringify(r.json)}`);
    ids.push(r.json.askId);
  }
  const statuses = ids.map((id) => t.app.mf.asks.get(id)!.status);
  assert.deepEqual(statuses.slice(0, -1).filter((s) => s !== "cancelled" && s !== "reserved"), [], "earlier searches were cancelled");
  assert.equal(statuses.at(-1), "open");
  t.close();
});

test("bug 1: demo mode is lenient for a classroom on one IP; real mode keeps the strict per-IP limit", async () => {
  const demo = await boot();
  for (let i = 0; i < 12; i++) {
    const me = await demo.session();
    assert.equal((await demo.call("/web/asks", { auth: me, body: { items: [{ productId: "dolo-650", qty: 1 }], pin: JAIPUR_PIN } })).status, 200, `visitor ${i}`);
  }
  demo.close();
  const real = await boot({ DEMO_MODE: "false" });
  const statuses: number[] = [];
  for (let i = 0; i < 8; i++) statuses.push((await real.call("/web/asks", { body: { items: [] } })).status);
  assert.ok(statuses.includes(429), "real mode rate-limits web asks per IP");
  real.close();
});

test("bug 2: a demo pharmacy whose person isn't at the desk is answered by the simulator", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = world();
  const sim = createSimulator(w.mf, { speed: 1, random: () => 0.5 });
  const ask = w.mf.asks.create(w.customer.id, { items: [{ productId: "dolo-650", qty: 1 }], ...w.VAISHALI, radiusKm: 5 });
  const studio = w.mf.asks.recipients(ask.id).find((r) => !w.mf.pharmacies.get(r.pharmacy_id)!.sim)!;
  assert.ok(studio, "the studio (human-driven) pharmacy received the request");
  let present = true;
  sim.onUnattended(studio.id, () => present);
  const advance = async (ms: number) => { for (let i = 0; i < ms / 500; i++) { t.mock.timers.tick(500); await flush(); } };
  await advance(FALLBACK_MS - 1000);
  assert.equal(w.mf.answers.get(studio.id)!.state, "pending", "a person at the desk gets the full window");
  await advance(6000);
  const r = w.mf.answers.get(studio.id)!;
  assert.equal(r.state, "answered", "no row stays on Checking… forever");
  assert.equal(r.channel, "simulated");
  present = false;
  sim.stop();
});

test("bug 3/4 + section 4: web console, simulated shops and Telegram all answer one request; the board shows each channel", async () => {
  const t = await boot();
  const customer = await t.session();
  const console1 = await t.session();
  const claim = await t.call("/web/pharmacy", { auth: console1, body: { pin: JAIPUR_PIN, name: "Asha Medicals" } });
  assert.equal(claim.status, 200, JSON.stringify(claim.json));
  assert.match(claim.json.pharmacy.name, /\(demo\)$/, "console pharmacies are labelled demo");
  // Claiming again moves the same pharmacy instead of creating another.
  assert.equal((await t.call("/web/pharmacy", { auth: console1, body: { pin: JAIPUR_PIN } })).json.pharmacy.id, claim.json.pharmacy.id);

  const a = await t.call("/web/asks", { auth: customer, body: { items: [{ productId: "dolo-650", qty: 1 }], pin: JAIPUR_PIN, radiusKm: 2 } });
  assert.equal(a.status, 200);
  await settle();
  const desk = await t.call("/desk", { auth: console1 });
  assert.equal(desk.status, 200);
  const mine = desk.json.open.find((o: any) => o.ask.id === a.json.askId);
  assert.ok(mine, "the request reached the web console");
  assert.equal((await t.call(`/desk/recipients/${mine.recipientId}/submit`, { auth: console1, body: { all: "have", price: 33 } })).status, 200);

  // A Telegram pharmacist (the Studio persona stands in for a real chat) answers the same request.
  const studioPharmacy = t.app.mf.pharmacies.byOwner(t.app.mf.users.byRef("studio:1002")!.id)!;
  const tgRow = t.app.mf.asks.recipients(a.json.askId).find((r) => r.pharmacy_id === studioPharmacy.id);
  if (tgRow) t.app.mf.answers.submit(tgRow.id, studioPharmacy.owner_id, { all: "tomorrow" });
  await settle();

  const b = (await t.call(`/asks/${a.json.askId}`, { auth: customer })).json;
  const channels = new Set(b.rows.filter((r: any) => r.answers).map((r: any) => r.channel));
  assert.ok(channels.has("web") && channels.has("simulated"), `channels: ${[...channels]}`);
  if (tgRow) assert.ok(channels.has("telegram"));
  assert.ok(b.rows.every((r: any) => !("owner_id" in r.pharmacy)), "no owner identities leak");

  // Reserve in place, then the console marks it Ready and Collected.
  const row = b.rows.find((r: any) => r.channel === "web");
  const res = await t.call(`/asks/${a.json.askId}/reserve`, { auth: customer, body: { recipientId: row.recipientId } });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const after = (await t.call(`/asks/${a.json.askId}`, { auth: customer })).json;
  assert.match(after.reservations[0].code, /^\d{4}$/);
  const holds = (await t.call("/desk", { auth: console1 })).json.holds;
  assert.equal(holds.length, 1);
  assert.equal((await t.call(`/desk/reservations/${holds[0].id}`, { auth: console1, body: { status: "ready" } })).status, 200);
  assert.equal((await t.call(`/desk/reservations/${holds[0].id}`, { auth: console1, body: { status: "collected" } })).status, 200);
  assert.equal(t.app.mf.reservations.get(holds[0].id)!.status, "collected");
  t.close();
});

test("the web console is demo-only and needs a browser session", async () => {
  const real = await boot({ DEMO_MODE: "false" });
  const me = await real.session();
  assert.equal((await real.call("/web/pharmacy", { auth: me, body: { pin: JAIPUR_PIN } })).status, 403);
  real.close();
  const t = await boot();
  assert.equal((await t.call("/web/pharmacy", { body: { pin: JAIPUR_PIN } })).status, 401);
  assert.equal((await t.call("/web/pharmacy", { auth: "studio customer", body: { pin: JAIPUR_PIN } })).status, 403);
  t.close();
});

test("an SSE desk connection that claims its pharmacy after connecting still receives requests", async () => {
  const t = await boot();
  const pharmacist = await t.session();
  const ctrl = new AbortController();
  const stream = await fetch(`${t.origin}/api/events?auth=${encodeURIComponent(pharmacist)}`, { signal: ctrl.signal });
  const reader = stream.body!.getReader();
  await t.call("/web/pharmacy", { auth: pharmacist, body: { pin: JAIPUR_PIN } });
  const customer = await t.session();
  await t.call("/web/asks", { auth: customer, body: { items: [{ productId: "pan-40", qty: 1 }], pin: JAIPUR_PIN } });
  let text = "";
  const deadline = Date.now() + 3000;
  while (!/event: ask/.test(text) && Date.now() < deadline) text += new TextDecoder().decode((await reader.read()).value);
  ctrl.abort();
  assert.match(text, /event: ask/);
  t.close();
});

test("section 5: the map shows simulated pharmacies with open-now status around any location", async () => {
  const t = await boot();
  const r = await t.call(`/pharmacies/near?lat=${BENGALURU.lat}&lng=${BENGALURU.lng}`);
  assert.equal(r.status, 200);
  assert.ok(r.json.pharmacies.length >= 3);
  assert.ok(r.json.pharmacies.every((p: any) => p.demo && /\(demo\)/.test(p.name) && typeof p.open === "boolean" && p.distanceM >= 0));
  assert.ok(t.app.mf.pharmacies.nearby(BENGALURU, 2).length >= 3, "at least 3 open within the default 2 km radius");
  assert.equal((await t.call("/pharmacies/near?pin=12")).status, 400);
  // A pincode written with a space works too.
  assert.equal((await t.call(`/pharmacies/near?pin=${encodeURIComponent("302 021")}`)).status, 200);
  assert.equal((await t.call(`/find?q=Dolo%20650&pin=${encodeURIComponent("302 021")}`)).json.stage, "results");
  t.close();
});

test("generated demo shops never exceed the cap", () => {
  const w = world();
  for (let i = 0; i < 90; i++) ensureDemoNear(w.mf, { lat: 10 + i * 0.2, lng: 76 + (i % 7) * 0.2 });
  const auto = w.mf.pharmacies.list().filter((p) => p.license.startsWith("DEMO-AUTO")).length;
  assert.equal(auto, AUTO_CAP);
});

test("section 5: pack illustrations are generated, labelled, and never brand art", async () => {
  const dolo = catalog.get("dolo-650")!;
  const front = packSvg(dolo, "front");
  assert.match(front, /Dolo 650/);
  assert.match(front, /650 mg/);
  assert.match(front, /Illustration, not the actual pack/);
  const back = packSvg(catalog.get("telma-40")!, "back", { genericName: "Telmisartan Tablets IP 40 mg", genericMrp: 22.5 });
  assert.match(back, /Prescription only/);
  assert.match(back, /Telmisartan Tablets IP 40 mg/);
  assert.doesNotMatch(front + back, /<image|href=/, "no embedded images or external references");

  const t = await boot();
  const svg = await t.call("/pack/telma-40/back.svg");
  assert.equal(svg.status, 200);
  assert.match(svg.type, /image\/svg\+xml/);
  assert.match(svg.text, /JAN AUSHADHI/);
  const png = await fetch(`${t.origin}/api/pack/dolo-650/front.png`);
  assert.ok(png.status === 200 || png.status === 503);
  if (png.status === 200) assert.deepEqual([...new Uint8Array(await png.arrayBuffer()).slice(1, 4)], [0x50, 0x4e, 0x47]);
  assert.equal((await t.call("/pack/no-such/front.svg")).status, 404);
  assert.equal((await t.call("/pack/..%2f..%2fpackage/front.svg")).status, 404);
  t.close();
});

test("section 7: demo controls move the clock to 2 AM, make shops busy, and reset", async () => {
  const t = await boot();
  const near = async () => (await t.call(`/pharmacies/near?pin=${JAIPUR_PIN}`)).json.pharmacies;
  const openBefore = (await near()).filter((p: any) => p.open).length;
  assert.equal((await t.call("/demo/clock", { body: { at: "02:00" } })).status, 200);
  const ist = new Date(t.app.mf.now() + 330 * 60_000);
  assert.equal(ist.getUTCHours(), 2, "the server clock now reads 2 AM IST");
  const at2 = await near();
  assert.ok(at2.filter((p: any) => p.open).length < openBefore, "fewer shops are open at 2 AM");
  assert.ok(at2.filter((p: any) => p.open).every((p: any) => p.allDay || p.hours == null || /-0\d:|24x7/.test(p.hours)));
  await t.call("/demo/clock", { body: { at: null } });
  assert.equal(t.app.clock.offset, 0);

  await t.call("/demo/busy", { body: { on: true } });
  const me = await t.session();
  const busy = await t.call("/web/asks", { auth: me, body: { items: [{ productId: "dolo-650", qty: 1 }], pin: JAIPUR_PIN, radiusKm: 1 } });
  assert.ok(busy.status === 400 || busy.status === 200);
  assert.ok((await t.call("/demo/state")).json.busy);
  await t.call("/demo/busy", { body: { on: false } });
  assert.equal((await t.call("/demo/speed", { body: { speed: 9 } })).status, 400);
  assert.equal((await t.call("/demo/speed", { body: { speed: 0.25 } })).json.speed, 0.25);
  assert.equal((await t.call("/demo/reset", { body: {} })).json.metrics.asks, 0);
  t.close();

  const locked = await boot({ STUDIO_PASSWORD: "x" });
  assert.equal((await locked.call("/demo/reset", { body: {} })).status, 401);
  locked.close();
  const real = await boot({ DEMO_MODE: "false" });
  assert.equal((await real.call("/demo/state")).status, 404);
  real.close();
});

test("every private /api route refuses anonymous callers", async () => {
  const t = await boot();
  const routes: [string, string][] = [
    ["GET", "/me"], ["GET", "/my"], ["GET", "/asks/abc"], ["POST", "/asks/abc/reserve"], ["POST", "/asks/abc/cancel"],
    ["POST", "/reservations/abc/cancel"], ["GET", "/desk"], ["POST", "/desk/recipients/1/mark"], ["POST", "/desk/recipients/1/submit"],
    ["POST", "/desk/recipients/1/edit"], ["POST", "/desk/recipients/1/price"], ["POST", "/desk/reservations/abc"], ["POST", "/desk/accepting"],
    ["GET", "/admin"], ["POST", "/admin/pharmacies/1"], ["POST", "/web/asks"], ["POST", "/web/pharmacy"], ["GET", "/events"],
  ];
  for (const [method, path] of routes) {
    const r = await t.call(path, { method, body: method === "POST" ? {} : undefined });
    assert.equal(r.status, 401, `${method} ${path} → ${r.status}`);
  }
  // A forged web token is just anonymous.
  assert.equal((await t.call("/me", { auth: `web ${"0".repeat(48)}` })).status, 401);
  // Another browser can't read or reserve someone else's request.
  const a = await t.session(), b = await t.session();
  const ask = (await t.call("/web/asks", { auth: a, body: { items: [{ productId: "dolo-650", qty: 1 }], pin: JAIPUR_PIN } })).json.askId;
  assert.equal((await t.call(`/asks/${ask}`, { auth: b })).status, 403);
  assert.equal((await t.call(`/asks/${ask}/cancel`, { auth: b, body: {} })).status, 403);
  t.close();
});

test("expired requests and holds read clearly on the web", async () => {
  let offset = 0;
  const t = await boot({}, { now: () => dayClock() + offset });
  const me = await t.session();
  const ask = (await t.call("/web/asks", { auth: me, body: { items: [{ productId: "dolo-650", qty: 1 }], pin: JAIPUR_PIN } })).json.askId;
  await settle();
  offset += 31 * 60_000;
  t.app.mf.tick();
  const b = (await t.call(`/asks/${ask}`, { auth: me })).json;
  assert.equal(b.ask.status, "expired");
  const r = b.rows.find((x: any) => x.answers);
  if (r) assert.match((await t.call(`/asks/${ask}/reserve`, { auth: me, body: { recipientId: r.recipientId } })).json.error.message, /expired/);
  t.close();
});

test("an old v4 database migrates in place and keeps its data", () => {
  const dir = mkdtempSync(join(tmpdir(), "mf-"));
  const file = join(dir, "old.db");
  const old = new DatabaseSync(file);
  for (const m of MIGRATIONS.slice(0, 4)) old.exec(m);
  old.exec("PRAGMA user_version = 4");
  old.exec("INSERT INTO users(ref, transport, chat_id, name, created_at) VALUES ('live:1', 'live', '1', 'Old user', 0)");
  old.close();
  const db = openDatabase(file);
  assert.equal((db.prepare("PRAGMA user_version").get() as any).user_version, MIGRATIONS.length);
  assert.equal((db.prepare("SELECT name FROM users WHERE ref = 'live:1'").get() as any).name, "Old user");
  assert.ok((db.prepare("PRAGMA table_info(recipients)").all() as any[]).some((c) => c.name === "channel"));
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the server starts with no .env at all (defaults: demo on, bot off)", async () => {
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) if (/^(TELEGRAM|DEMO|PUBLIC_URL|STUDIO|LLM|DATABASE)/.test(k)) delete process.env[k];
  const config = loadConfig({ DATABASE_PATH: ":memory:" });
  process.env = saved;
  assert.equal(config.demo.enabled, true);
  assert.equal(config.telegram.token, "");
  const app = createApp(config, { extract: async () => "" });
  assert.equal(app.live, null);
  app.stop();
});

test("a console that moves next to a customer after they asked joins that open request", async () => {
  const t = await boot();
  const customer = await t.session();
  const ask = (await t.call("/web/asks", { auth: customer, body: { items: [{ productId: "dolo-650", qty: 1 }], pin: JAIPUR_PIN, radiusKm: 2 } })).json.askId;
  const late = await t.session();
  const claim = await t.call("/web/pharmacy", { auth: late, body: { pin: JAIPUR_PIN } });
  assert.deepEqual(claim.json.joined, [ask]);
  const desk = (await t.call("/desk", { auth: late })).json;
  assert.ok(desk.open.some((o: any) => o.ask.id === ask));
  // Claiming again doesn't duplicate.
  assert.deepEqual((await t.call("/web/pharmacy", { auth: late, body: { pin: JAIPUR_PIN } })).json.joined, []);
  t.close();
});

test("bug 2b: presence is checked when the fallback fires, so a console that connects a moment late isn't answered for", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const w = world();
  const sim = createSimulator(w.mf, { speed: 1, random: () => 0.5 });
  const ask = w.mf.asks.create(w.customer.id, { items: [{ productId: "dolo-650", qty: 1 }], ...w.VAISHALI, radiusKm: 5 });
  const studio = w.mf.asks.recipients(ask.id).find((r) => !w.mf.pharmacies.get(r.pharmacy_id)!.sim)!;
  let present = false;
  sim.onUnattended(studio.id, () => present);
  present = true; // the console's live connection opens right after the request was created
  for (let i = 0; i < 20; i++) { t.mock.timers.tick(500); await flush(); }
  assert.equal(w.mf.answers.get(studio.id)!.state, "pending");
  sim.stop();
});
