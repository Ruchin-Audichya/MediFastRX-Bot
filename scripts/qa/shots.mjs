// Browser QA: drives the real app with Playwright and saves screenshots.
// Usage: node scripts/qa/shots.mjs [baseUrl] [outDir]
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
const base = process.argv[2] ?? "http://localhost:3000";
const out = process.argv[3] ?? "docs/screenshots";
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const errors = [];
const sizes = { phone: { width: 390, height: 844 }, laptop: { width: 1366, height: 768 } };
async function page(size, opts = {}) {
  const ctx = await browser.newContext({ viewport: sizes[size], deviceScaleFactor: size === "phone" ? 2 : 1, colorScheme: opts.dark ? "dark" : "light", ...(opts.ctx ?? {}) });
  const p = await ctx.newPage();
  p.on("console", (m) => m.type() === "error" && !/tile|cartocdn|ERR_|Failed to load resource|navigator.vibrate/.test(m.text()) && errors.push(`[${size}] ${m.text()}`));
  p.on("pageerror", (e) => errors.push(`[${size}] ${e.message}`));
  return p;
}
const shot = (p, name) => p.screenshot({ path: `${out}/${name}.png` });

for (const size of ["laptop", "phone"]) {
  const p = await page(size);
  await p.goto(`${base}/`); await p.waitForLoadState("networkidle"); await shot(p, `home-${size}`);
  // Suggestions while typing
  await p.fill('input[aria-label="Medicine"]', "telm"); await p.waitForSelector("#med-suggest li", { timeout: 4000 }).catch(() => errors.push(`[${size}] no suggestions`)); await shot(p, `suggest-${size}`);
  // Three searches in a row (bug 1), then a fourth
  for (const q of ["Dolo 650", "Pan 40", "Telma 40", "Azithral 500"]) {
    await p.goto(`${base}/?q=${encodeURIComponent(q)}&pin=302021`);
    await p.waitForSelector("#med-h", { timeout: 15000 }).catch(() => errors.push(`[${size}] ${q}: medicine card missing`));
    await p.waitForSelector(".sheet", { timeout: 8000 }).catch(() => errors.push(`[${size}] ${q}: no live sheet`));
  }
  // Bug 3: exactly one live (SSE) connection per request.
  let sse = 0; const count = (r) => { if (r.url().includes("/api/events")) sse++; };
  p.on("request", count);
  await p.goto(`${base}/?q=Pan%2040&pin=302021`); await p.waitForSelector(".sheet", { timeout: 10000 }); await p.waitForTimeout(1500);
  p.off("request", count);
  if (sse !== 1) errors.push(`[${size}] expected 1 SSE connection per request, saw ${sse}`);
  const err = await p.locator(".state-danger, .state-warn").allTextContents();
  if (err.length) errors.push(`[${size}] error states visible: ${err.join(" | ")}`);
  await p.waitForSelector(".sheet.open .pill.s-have, .sheet.open .pill.s-tomorrow", { timeout: 25000 }).catch(() => errors.push(`[${size}] no answers arrived`));
  await shot(p, `medicine-${size}`);
  // Reserve in place
  const reserve = p.locator(".sheet button", { hasText: "Reserve" }).first();
  if (await reserve.count()) { await reserve.click(); await p.waitForSelector(".pickup .code", { timeout: 8000 }).catch(() => errors.push(`[${size}] no pickup code`)); }
  else errors.push(`[${size}] nothing reservable`);
  if (!p.url().startsWith(`${base}/?`)) errors.push(`[${size}] reserve navigated away: ${p.url()}`);
  await shot(p, `pickup-${size}`);
  // Collapse the sheet, then the Kendras tab (and the map view on a phone)
  await p.locator(".sheet-handle").click();
  await p.locator('[role="tab"]', { hasText: /Kendras/ }).click(); await p.waitForTimeout(400); await shot(p, `kendras-${size}`);
  if (size === "phone") { await p.locator('[role="tab"]', { hasText: /Pharmacies/ }).click(); await p.locator('button[aria-label="Map"]').click(); await p.waitForTimeout(1200); await shot(p, `map-phone`); }
  await p.close();
}
// Dark mode + Hindi
{ const p = await page("phone", { dark: true }); await p.goto(`${base}/?q=Telma%2040&pin=302021`); await p.waitForSelector("#med-h"); await p.locator('button[title="Language"]').click(); await p.waitForTimeout(600); await shot(p, "medicine-phone-dark-hi"); await p.close(); }
// Pharmacist console + split demo
{ const p = await page("laptop"); await p.goto(`${base}/demo`); await p.waitForTimeout(9000); await shot(p, "demo-split-laptop");
  const f = p.frameLocator('iframe[title="Pharmacist console"]');
  const have = f.locator(".req-card.new .seg button", { hasText: "Have" }).first();
  if (await have.count()) { await have.click(); await f.locator(".req-card.new button", { hasText: /Send/ }).first().click(); } else errors.push("[demo] no request reached the console");
  await p.waitForTimeout(2500); await shot(p, "demo-split-answered-laptop");
  const c = p.frameLocator('iframe[title="Customer"]');
  const via = await c.locator(".via").allTextContents(); if (!via.some((v) => /web console/.test(v))) errors.push(`[demo] no web-console answer on the board: ${via}`);
  const r = c.locator(".answers li", { hasText: /\(demo\)/ }).filter({ hasText: /web console/ }).locator("button", { hasText: "Reserve" });
  if (await r.count()) { await r.click(); await p.waitForTimeout(1500);
    await f.locator("button", { hasText: "Mark ready" }).click().catch(() => errors.push("[demo] no Mark ready")); await p.waitForTimeout(1200);
    await shot(p, "demo-split-ready-laptop");
    await f.locator(".hold button", { hasText: "Collected" }).click().catch(() => errors.push("[demo] no Collected")); await p.waitForTimeout(1200);
    await shot(p, "demo-split-collected-laptop");
  } else errors.push("[demo] can't reserve at the console pharmacy");
  await p.close(); }
// Stale browser tokens (the launcher resets the demo database each run): both panes must recover on their own.
{ const p = await page("laptop");
  await p.addInitScript(() => { if (!sessionStorage.getItem("qa.stale")) { sessionStorage.setItem("qa.stale", "1"); localStorage.setItem("medifast.webToken", "0".repeat(48)); localStorage.setItem("medifast.pharmacyToken", "1".repeat(48)); } });
  await p.goto(`${base}/demo`); await p.waitForTimeout(9000);
  const f = p.frameLocator('iframe[title="Pharmacist console"]');
  if (!(await f.locator("text=Your pharmacy").count())) errors.push("[stale tokens] the console didn't recover a session after a database reset");
  if (await f.locator("text=different session").count()) errors.push("[stale tokens] the console shows 'different session'");
  await p.close(); }
{ const p = await page("phone"); await p.goto(`${base}/demo`); await p.waitForTimeout(6000); await shot(p, "demo-split-phone"); await p.locator('[role="tab"]', { hasText: "Pharmacist" }).click(); await p.waitForTimeout(800); await shot(p, "console-phone"); await p.close(); }
// Offline map: block tiles
{ const p = await page("laptop"); await p.route(/cartocdn|tile\.openstreetmap/, (r) => r.abort()); await p.goto(`${base}/?q=Pan%2040&pin=302021`); await p.waitForTimeout(8000);
  if (!(await p.locator(".map-offline").count())) errors.push("[offline] no map-offline note"); await shot(p, "map-offline-laptop"); await p.close(); }
// Geolocation denied
{ const p = await page("phone"); await p.goto(`${base}/?q=Pan%2040`); await p.locator("button", { hasText: "Near me" }).first().click(); await p.waitForTimeout(1500);
  if (!(await p.locator("text=Location wasn't shared").count())) errors.push("[geo] no denied message"); await p.close(); }
// Demo controls
{ const p = await page("laptop"); await p.goto(`${base}/?q=Dolo%20650&pin=302021&demo=1`); await p.waitForSelector(".drawer"); await shot(p, "demo-controls-laptop"); await p.close(); }
// Studio still works
{ const p = await page("laptop"); await p.goto(`${base}/studio`); await p.waitForTimeout(2000); await shot(p, "studio-laptop"); await p.close(); }

await browser.close();
console.log(errors.length ? `PROBLEMS (${errors.length}):\n${errors.join("\n")}` : "QA OK");
