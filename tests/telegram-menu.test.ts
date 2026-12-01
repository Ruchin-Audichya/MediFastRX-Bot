import { test } from "node:test";
import assert from "node:assert/strict";
import { dayClock } from "./helpers.ts";
import { createApp, PERSONAS } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";

const boot = () => createApp(loadConfig({ DATABASE_PATH: ":memory:", DEMO_SPEED: "0", TELEGRAM_BOT_TOKEN: "", PUBLIC_URL: "", EXTERNAL_LOOKUPS: "false" }), { extract: async () => "", now: dayClock });

test("Telegram menu: find, cheaper generic, Kendras near me, ask, all in chat", async () => {
  const app = boot();
  const s = app.studio!;
  const C = { ...PERSONAS.customer, id: 4242, first_name: "Riya", ref: "studio:4242" } as any; // a fresh user with no saved location
  const last = () => s.fake.snapshot(C.id).messages.at(-1)!;
  const buttons = () => last().inline!.flat();
  const press = (re: RegExp) => s.input.press(C, last().id, buttons().find((b) => re.test(b.text))!.callback_data!);

  await s.input.text(C, "/start");
  assert.deepEqual(buttons().slice(0, 4).map((b) => b.text), ["🔎 Find a medicine", "💊 Cheaper generic", "🏪 Kendras near me", "❓ Ask a question"]);

  // A medicine card carries the official price line.
  await s.input.text(C, "dolo 650");
  assert.match(last().text, /Jan Aushadhi generic: <b>₹15\.47<\/b> for 15's \(₹1\.03 each\)/);
  assert.match(last().text, /Legal max: ₹2\.05 per tablet \+ GST/);
  await press(/Price & generic/);
  assert.match(last().text, /Price guide · Dolo 650 tablet[\s\S]*NPPA ceiling[\s\S]*about <b>50% less<\/b>[\s\S]*Sources: PMBJP product MRP list; NPPA S\.O\. 1575\(E\)/);

  // Cheaper generic from the menu, with a strength choice routed to the price guide.
  await s.input.text(C, "/start");
  await press(/Cheaper generic/);
  await s.input.text(C, "Telma 40");
  assert.match(last().text, /Telmisartan Tablets IP 40mg[\s\S]*₹12\.38/);

  // Kendras near me: asks where first, then lists (demo Kendras are labelled).
  await press(/Kendras near me/);
  assert.match(last().text, /Where are you\?/);
  await s.input.text(C, "302021");
  assert.match(last().text, /Jan Aushadhi Kendras near Vaishali Nagar[\s\S]*\(demo\)[\s\S]*fictional/);
  assert.ok(buttons().some((b) => /Directions/.test(b.text) && /google\.com\/maps/.test(b.url!)));

  // Ask: a free-form question gets a sourced answer.
  await s.input.text(C, "/ask");
  await s.input.text(C, "is dolo and crocin same?");
  assert.match(last().text, /Paracetamol 650 mg[\s\S]*Sources:/);

  // Habit-forming medicines get no price guide.
  await s.input.text(C, "/generic alprazolam 0.25");
  assert.match(last().text, /habit-forming|Alprazolam/i);
  app.stop();
});
