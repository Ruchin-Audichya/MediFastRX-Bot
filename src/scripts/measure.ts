// npm run measure: numbers for docs/RESULTS.md, measured on this machine.
// 1. Price-data coverage of the catalog (Jan Aushadhi generic match, NPPA ceiling).
// 2. Demo simulator: time to first answer and to all answers, over real requests in several cities.
//    The simulator's timers scale linearly with DEMO_SPEED, so we run fast and report at speed 1
//    (what `npm start` uses) and 0.5 (what `npm run demo` uses).
import { writeFileSync } from "node:fs";
import { loadConfig } from "../config.ts";
import { createApp } from "../app.ts";

process.removeAllListeners("warning");
const SPEED = 0.05;
const app = createApp(loadConfig({ DATABASE_PATH: ":memory:", DEMO_MODE: "true", DEMO_SPEED: String(SPEED), TELEGRAM_BOT_TOKEN: "", EXTERNAL_LOOKUPS: "false" }), { extract: async () => "" });
const { mf } = app;

const products = mf.catalog.products;
const guides = products.map((p) => app.prices.guide(p));
const coverage = {
  products: products.length,
  genericMatch: guides.filter((g) => g.generic).length,
  ceiling: guides.filter((g) => g.ceiling).length,
  both: guides.filter((g) => g.generic && g.ceiling).length,
  restricted: products.filter((p) => p.schedule === "restricted").length,
};

const CITIES = [
  { name: "Jaipur", lat: 26.9116, lng: 75.7425 }, { name: "Delhi", lat: 28.6315, lng: 77.2167 }, { name: "Mumbai", lat: 19.076, lng: 72.8777 },
  { name: "Bengaluru", lat: 12.9716, lng: 77.5946 }, { name: "Chennai", lat: 13.0827, lng: 80.2707 }, { name: "Kolkata", lat: 22.5726, lng: 88.3639 },
];
const MEDS = ["dolo-650", "pan-40", "telma-40", "azithral-500", "glycomet-500", "thyronorm-50"].filter((id) => mf.catalog.get(id));
const runs: { askId: string; created: number; recipients: number }[] = [];
let i = 0;
for (const city of CITIES) for (const med of MEDS) {
  app.demoNear?.(city);
  const customer = mf.users.upsert({ ref: `measure:${i}`, transport: "web", chatId: "", name: "Measure" }); // one browser per request
  const ask = mf.asks.create(customer.id, { items: [{ productId: med, qty: 1 }], lat: city.lat, lng: city.lng, place: city.name, radiusKm: 2 });
  runs.push({ askId: ask.id, created: ask.created_at, recipients: mf.asks.recipients(ask.id).length });
  i++;
}
// Wait for the simulator (busy shops never answer, so wait for the longest possible delay).
await new Promise((r) => setTimeout(r, 30_000 * SPEED * 1.6 + 2000));

const ms = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return { n: s.length, median: s[Math.floor(s.length / 2)] ?? null, p90: s[Math.floor(s.length * 0.9)] ?? null }; };
const first: number[] = [], all: number[] = [], rate: number[] = [], haveShare: number[] = [];
for (const r of runs) {
  const rows = mf.asks.recipients(r.askId).filter((x) => x.answered_at);
  if (rows.length) first.push(Math.min(...rows.map((x) => x.answered_at! - x.notified_at)) / SPEED);
  rows.forEach((x) => all.push((x.answered_at! - x.notified_at) / SPEED));
  rate.push(rows.length / Math.max(1, r.recipients));
  haveShare.push(rows.length ? rows.filter((x) => x.answers?.[0] === "have").length / rows.length : 0);
}
const round = (o: { n: number; median: number | null; p90: number | null }) => ({ n: o.n, medianS: o.median == null ? null : +(o.median / 1000).toFixed(1), p90S: o.p90 == null ? null : +(o.p90 / 1000).toFixed(1) });
const avg = (xs: number[]) => +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2);
const out = {
  measuredAt: new Date().toISOString(), node: process.version, platform: `${process.platform}-${process.arch}`,
  coverage,
  simulator: {
    note: "Fictional demo network; assumed reply/stock profiles. Shows the mechanism, not field performance.",
    requests: runs.length, cities: CITIES.length, recipientsPerRequest: ms(runs.map((r) => r.recipients)).median,
    firstAnswerAtSpeed1: round(ms(first)), everyAnswerAtSpeed1: round(ms(all)),
    firstAnswerAtDemoSpeed05: round(ms(first.map((x) => x / 2))),
    replyRate: avg(rate), shareSayingHave: avg(haveShare),
    requestsWithNoAnswer: runs.length - first.length,
  },
};
console.log(JSON.stringify(out, null, 2));
writeFileSync(new URL("../../docs/results.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
app.stop();
process.exit(0);
