// npm start: one command. Reads .env, starts the web server, connects your BotFather bot
// (long polling locally, webhook on an https deployment) and prints where everything is.
import { loadConfig } from "./config.ts";
import { createApp } from "./app.ts";
import { createServer } from "./http/server.ts";

process.removeAllListeners("warning"); // node:sqlite's experimental notice is expected

const config = loadConfig();
const app = createApp(config);
const line = (s = "") => console.log(s);

export const BOT_COMMANDS = [
  { command: "start", description: "Main menu" },
  { command: "find", description: "Find a medicine near me" },
  { command: "generic", description: "Cheaper generic (Jan Aushadhi)" },
  { command: "kendra", description: "Jan Aushadhi Kendras near me" },
  { command: "ask", description: "Ask about a medicine" },
  { command: "asks", description: "My requests" },
  { command: "desk", description: "Pharmacy desk (pharmacists)" },
  { command: "partner", description: "List your pharmacy" },
  { command: "help", description: "How it works" },
  { command: "privacy", description: "What we store" },
];
export const BOT_COMMANDS_HI = [
  { command: "start", description: "मुख्य मेनू" },
  { command: "find", description: "पास में दवा खोजें" },
  { command: "generic", description: "सस्ती जेनेरिक दवा (जन औषधि)" },
  { command: "kendra", description: "पास के जन औषधि केंद्र" },
  { command: "ask", description: "दवा के बारे में पूछें" },
  { command: "asks", description: "मेरे अनुरोध" },
  { command: "desk", description: "फ़ार्मेसी डेस्क" },
  { command: "partner", description: "अपनी फ़ार्मेसी जोड़ें" },
  { command: "help", description: "यह कैसे काम करता है" },
  { command: "privacy", description: "हम क्या रखते हैं" },
];

const server = createServer(app).listen(config.port, async () => {
  line();
  line("  💊 MediFast");
  line(`  Web     ${config.baseUrl}`);
  line(`  Data    ${app.catalog.products.length} medicines · ${app.rag.size} knowledge passages${config.llm ? ` · answers written by ${config.llm.model}` : ""}`);
  if (config.demo.enabled) line(`  Demo    on: fictional pharmacies, simulated replies${config.demo.studioPassword ? " · Studio is password-protected" : ""} (DEMO_MODE=false for real use)`);
  const bot = await startLiveBot().catch((e) => {
    line(`  Bot     ✖ Could not start: ${e?.description ?? e?.message ?? e}`);
    line("          Check TELEGRAM_BOT_TOKEN in .env (npm run bot:check tells you what's wrong).");
    return null;
  });
  if (bot) line(`  Bot     ✅ https://t.me/${bot} is live. Open it on your phone and send /start`);
  if (!config.telegram.token) {
    line("  Bot     off: no TELEGRAM_BOT_TOKEN in .env");
    line("          1. Telegram → @BotFather → /newbot → copy the token");
    line("          2. Put TELEGRAM_BOT_TOKEN=... in .env (never share it), then npm start again");
    if (config.demo.enabled) line(`          Meanwhile, the offline demo is at ${config.baseUrl}/studio`);
  }
  if (config.demo.enabled && config.publicUrl.startsWith("https://") && !config.demo.studioPassword)
    line("  ⚠ Public deployment without STUDIO_PASSWORD: anyone with the link can use and reset Demo Studio.");
  line();
});

/** Connects the BotFather bot: menu, description, then polling or webhook. Returns its username. */
async function startLiveBot(): Promise<string | null> {
  const bot = app.live;
  if (!bot) return null;
  // getMe: fails fast on a wrong token; a timeout means api.telegram.org isn't reachable from here.
  await Promise.race([
    bot.init(),
    new Promise((_, reject) => setTimeout(() => reject(new Error("couldn't reach api.telegram.org within 15 s (no internet, or Telegram is blocked on this network)")), 15_000).unref()),
  ]);
  await bot.api.setMyCommands(BOT_COMMANDS);
  await bot.api.setMyCommands(BOT_COMMANDS_HI, { language_code: "hi" }).catch(() => {});
  await bot.api.setMyShortDescription("Find a medicine near you, right now. Pharmacies that are open answer live. Cheaper generics too.").catch(() => {});
  await bot.api.setMyDescription(
    "MediFast finds which pharmacy near you has your medicine, even late at night.\n\n" +
    "• Type a medicine name: pharmacies that are open now answer within minutes\n" +
    "• See the cheaper Jan Aushadhi generic and the Kendras near you\n" +
    "• Ask questions about a medicine; answers come from official lists\n\n" +
    "In an emergency call 112 or 108.",
  ).catch(() => {});
  const https = config.publicUrl.startsWith("https://");
  if (https) await bot.api.setChatMenuButton({ menu_button: { type: "web_app", text: "Map", web_app: { url: `${config.publicUrl}/app` } } });
  const webhook = config.telegram.mode === "webhook" || (config.telegram.mode === "auto" && https && !!config.telegram.webhookSecret);
  if (webhook) {
    await bot.api.setWebhook(`${config.publicUrl}/telegram/webhook`, { secret_token: config.telegram.webhookSecret, allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
  } else {
    await bot.api.deleteWebhook();
    bot.start({ allowed_updates: ["message", "callback_query"] });
  }
  return bot.botInfo.username;
}

const shutdown = async () => {
  console.log("Shutting down…");
  server.close();
  await app.live?.stop().catch(() => {});
  app.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
