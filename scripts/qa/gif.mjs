// Records the split-screen demo as an animated GIF for the README (no ffmpeg needed).
// Usage: node scripts/qa/gif.mjs [baseUrl] [out.gif]
import { chromium } from "playwright";
import gifenc from "gifenc";
const { GIFEncoder, quantize, applyPalette } = gifenc;
import { PNG } from "pngjs";
import { writeFileSync } from "node:fs";

const base = process.argv[2] ?? "http://localhost:3000";
const out = process.argv[3] ?? "docs/screenshots/demo.gif";
const W = 1200, H = 675;
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: W, height: H } })).newPage();
const gif = GIFEncoder();
const frame = async (delay = 700) => {
  const png = PNG.sync.read(await page.screenshot());
  const palette = quantize(png.data, 256);
  gif.writeFrame(applyPalette(png.data, palette), png.width, png.height, { palette, delay });
};
const hold = async (ms, every = 700) => { for (let t = 0; t < ms; t += every) { await page.waitForTimeout(every); await frame(every); } };

await page.goto(`${base}/demo?q=Telma%2040&pin=302021`);
await hold(5600);                                      // request goes out, answers arrive live
const c = page.frameLocator('iframe[title="Customer"]');
const f = page.frameLocator('iframe[title="Pharmacist console"]');
await f.locator(".req-card.new .seg button", { hasText: "Have" }).first().click().catch(() => {});
await frame();
await f.locator(".req-card.new input").first().fill("118").catch(() => {});
await frame();
await f.locator(".req-card.new button", { hasText: /Send/ }).first().click().catch(() => {});
await hold(2100);
await c.locator(".answers li").filter({ hasText: /web console/ }).locator("button", { hasText: "Reserve" }).click().catch(() => {});
await hold(2100);
await f.locator("button", { hasText: "Mark ready" }).click().catch(() => {});
await hold(2100);
await f.locator(".hold button", { hasText: "Collected" }).click().catch(() => {});
await hold(2800);
gif.finish();
writeFileSync(out, gif.bytes());
await browser.close();
console.log(`wrote ${out}`);
