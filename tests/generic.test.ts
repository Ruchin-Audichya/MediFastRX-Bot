import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { catalog, dayClock, world } from "./helpers.ts";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createServer } from "../src/http/server.ts";
import { createPriceGuide, packSize, toMg } from "../src/generic/prices.ts";
import { createPmbjp, toKendra } from "../src/generic/pmbjp.ts";
import type { Fetcher } from "../src/net/http.ts";

const get = (id: string) => catalog.get(id)!;

test("price guide uses only official lists, with exact salt + strength + form matches", () => {
  const pg = createPriceGuide(null);
  assert.ok(pg.hasJan && pg.hasNppa);
  const dolo = pg.guide(get("dolo-650"));
  assert.equal(dolo.generic?.name, "Paracetamol Tablets IP 650 mg");
  assert.deepEqual([dolo.generic?.pack, dolo.generic?.mrp, dolo.generic?.packSize, dolo.generic?.perUnit], ["15's", 15.47, 15, 1.03]);
  assert.match(dolo.generic!.source, /PMBJP/);
  assert.deepEqual([dolo.ceiling?.perUnit, dolo.ceiling?.so], [2.05, "S.O. 1575(E)"]);
  assert.equal(dolo.comparison?.savePct, 50);
  assert.equal(pg.guide(get("thyronorm-50")).generic?.perUnit, 0.56, "\"100's in Bottle\" is a pack of 100");
  assert.equal(pg.guide(get("pan-d")).generic, null, "a modified-release generic is not the same product: no near-miss matches");
  const alp = pg.guide(get("gen-alprazolam-025"));
  assert.ok(!alp.generic && !alp.ceiling, "habit-forming medicines get no price guide");
  assert.equal(toMg("50 mcg"), 0.05);
  assert.equal(toMg("1 g"), 1000);
  assert.equal(packSize("1 x 10"), 10);
  assert.equal(packSize("Vial & Wfi"), null);
});

test("pharmacist-quoted prices are summarised per pack, only for that exact product", () => {
  const w = world();
  const pg = createPriceGuide(w.db, { now: w.clock.now });
  assert.equal(pg.guide(get("pan-40")).quoted, null, "no quotes, no number");
  const ask = w.mf.asks.create(w.customer.id, { items: [{ productId: "pan-40", qty: 2 }], ...w.VAISHALI, radiusKm: 2 });
  const rows = w.mf.asks.board(ask.id).rows.slice(0, 3);
  [180, 200, 260].forEach((price, i) => w.mf.answers.submit(rows[i].recipientId, w.ownerOf(rows[i].recipientId), { all: "have", price }));
  const q = pg.guide(get("pan-40")).quoted!;
  assert.deepEqual([q.n, q.min, q.median, q.max], [3, 90, 100, 130], "₹ per strip = quote ÷ quantity");
});

test("Kendras: the PMBJP directory is imported by PIN code; demo Kendras are labelled", async () => {
  const calls: string[] = [];
  const fake: Fetcher = async (url, init) => {
    calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
    if (url.endsWith("/auth/generateGuestToken")) return new Response(JSON.stringify({ responseBody: "guest.token.x" }));
    if (url.endsWith("/getAllKendraByStateDistrict")) {
      const body = JSON.parse(String(init?.body));
      assert.equal((init?.headers as any).authorization, "Bearer guest.token.x");
      const list = body.pageIndex === 0 ? [
        { storeCode: "PMBJK00001", kendraAddress: "Shop 2, Main Road", districtName: "Jaipur", stateName: "Rajasthan", pinCode: 302021, contactNumber: "9999999999" },
        { storeCode: "PMBJK00002", kendraAddress: "Near bus stand", districtName: "Jaipur", stateName: "Rajasthan", pinCode: 999999 },
      ] : [];
      return new Response(JSON.stringify({ responseBody: { addKendraResponseList: list, totalElement: 2 } }));
    }
    return new Response("{}", { status: 404 });
  };
  const raw = await createPmbjp(fake, "https://pmbjp.test").kendras({ pinCode: 302021 });
  assert.equal(raw.length, 2);
  assert.deepEqual(calls, ["GET /auth/generateGuestToken", "POST /api/v1/website/getAllKendraByStateDistrict"]);
  const at = (pin: string) => (pin === "302021" ? { lat: 26.9116, lng: 75.7425 } : null);
  const k = raw.map((r) => toKendra(r, at)).filter(Boolean);
  assert.equal(k.length, 1, "unknown PIN code: skipped, never guessed");
  assert.ok(k[0]!.approx && /approximate, by PIN code/.test(k[0]!.source));

  const app = createApp(loadConfig({ DATABASE_PATH: ":memory:", DEMO_SPEED: "0", TELEGRAM_BOT_TOKEN: "", PUBLIC_URL: "", EXTERNAL_LOOKUPS: "false" }), { extract: async () => "", now: dayClock });
  app.kendras.importRows(k as any);
  const near = await app.kendras.nearby({ lat: 26.912, lng: 75.743 }, 10);
  assert.equal(near[0].code, "PMBJK00001");
  const server = createServer(app).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const far = await (await fetch(`${base}/kendras?lat=12.97&lng=77.59`)).json() as any;
  assert.ok(far.kendras.length >= 2 && far.kendras.every((x: any) => x.demo && /\(demo\)/.test(x.name)), "demo mode: labelled demo Kendras elsewhere");
  const med = await (await fetch(`${base}/medicine/telma-40`)).json() as any;
  assert.equal(med.prices.generic.name, "Telmisartan Tablets IP 40mg");
  assert.equal(med.prices.ceiling.perUnit, 6.92);
  const found = await app.finder({ productId: "dolo-650", pin: "302021" });
  assert.ok(found.stage === "results" && found.prices?.generic && found.providers.some((p) => p.id === "kendras" && p.status === "ok"));
  server.close();
  app.stop();
});
