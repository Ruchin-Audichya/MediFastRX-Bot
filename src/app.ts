import { randomBytes } from "node:crypto";
import type { Api } from "grammy";
import { openDatabase } from "./db/db.ts";
import { createCatalog } from "./catalog/catalog.ts";
import { createMediFast } from "./domain/medifast.ts";
import { AREAS, ensureDemoNear, seedDemo, STUDIO } from "./domain/seed.ts";
import type { Point } from "./domain/geo.ts";
import { createBot } from "./telegram/bot.ts";
import { createNotifier } from "./telegram/notifier.ts";
import type { Links } from "./telegram/views.ts";
import { createFakeTelegram, STUDIO_BOT } from "./studio/fakeTelegram.ts";
import { createSimulator } from "./studio/simulator.ts";
import { createExtractor, type Extractor } from "./extract/extract.ts";
import type { Config } from "./config.ts";
import { createCache, createHttp, type Fetcher } from "./net/http.ts";
import { createPincodes, DEMO_PINCODES } from "./geo/pincode.ts";
import { directoryProvider, kendraProvider, networkProvider, onlineProvider } from "./find/providers.ts";
import { createKendras } from "./generic/kendras.ts";
import { createPriceGuide } from "./generic/prices.ts";
import { createFinder } from "./find/find.ts";
import { createKnowledgeBase } from "./kb/kb.ts";
import { createRag } from "./rag/rag.ts";
import { packPhoto as teamPhoto, packPng, packSvg, readPhoto } from "./packs/pack.ts";
import { GROUPS } from "./kb/kb.ts";
import type { Product } from "./catalog/catalog.ts";

export const PERSONAS = {
  customer: { id: 1001, first_name: "Aarav", ref: STUDIO.customer },
  pharmacist: { id: 1002, first_name: "Ravi", ref: STUDIO.pharmacist },
  admin: { id: 1003, first_name: "Admin", ref: STUDIO.admin },
} as const;
export type PersonaKey = keyof typeof PERSONAS;

/** Wires every layer together. The server and the tests both start here. */
export function createApp(config: Config, opts: { extract?: Extractor; fetcher?: Fetcher; now?: () => number } = {}) {
  const db = openDatabase(config.databasePath);
  const catalog = createCatalog();
  // Demo controls can move the clock (e.g. to 2 AM, to show the open-now filter). Real use: offset 0.
  const clock = { offset: 0 };
  const base = opts.now ?? Date.now;
  const now = () => base() + clock.offset;
  // A whole classroom shares one IP and one demo: be lenient there, strict in real use.
  const mf = createMediFast(db, catalog, { now, limits: config.demo.enabled ? { asksPerDay: 500 } : {} });
  const cache = createCache(db);
  const http = createHttp(opts.fetcher);
  const pincodes = createPincodes(db, { http, cache, geocoder: config.externalLookups });
  if (config.demo.enabled)
    pincodes.seed(DEMO_PINCODES.map(([pin, areaId]) => {
      const a = AREAS.find((x) => x.id === areaId)!;
      return { pincode: pin, place: a.name, district: "Jaipur", state: "Rajasthan", lat: a.lat, lng: a.lng, source: "Demo: approximate area centre" };
    }));
  // Demo mode: a fictional, labelled network appears around any searched location (see seed.ts).
  const kendras = createKendras(db, { http, cache, osm: config.externalLookups });
  const prices = createPriceGuide(db, { now });
  const demoNear = config.demo.enabled ? (p: Point) => { ensureDemoNear(mf, p); kendras.ensureDemo(p); } : undefined;
  const finder = createFinder(catalog, pincodes, [
    networkProvider(mf),
    directoryProvider(http, cache, { enabled: config.externalLookups }),
    kendraProvider(kendras),
    onlineProvider(config.affiliates),
  ], { beforeSearch: demoNear, prices: (p) => prices.guide(p) });
  const rag = createRag(db, catalog, createKnowledgeBase(catalog), { http, llm: config.llm });
  const extract = opts.extract ?? createExtractor({ anthropicKey: config.anthropicKey });
  const secret = config.sessionSecret || randomBytes(32).toString("hex");

  const https = config.publicUrl.startsWith("https://");
  const links: Record<"live" | "studio", Links> = {
    live: {
      board: (id) => (https ? { url: `${config.publicUrl}/app/ask/${id}`, webApp: true } : null),
      desk: () => (https ? { url: `${config.publicUrl}/app/desk`, webApp: true } : null),
      find: (q) => (https ? `${config.publicUrl}/?${new URLSearchParams(q as Record<string, string>)}` : null),
    },
    studio: {
      board: (id) => ({ url: `${config.baseUrl}/app/ask/${id}?as=customer`, webApp: false }),
      desk: () => ({ url: `${config.baseUrl}/app/desk?as=pharmacist`, webApp: false }),
      find: (q) => `${config.baseUrl}/?${new URLSearchParams(q as Record<string, string>)}`,
    },
  };

  // Telegram can't show SVG: the pack illustration is rendered to PNG (a team photo wins if present).
  const packPhoto = async (p: Product) => {
    const photo = teamPhoto(p.id, "front");
    if (photo) return readPhoto(photo.path);
    const g = prices.guide(p).generic;
    return packPng(packSvg(p, "front", { genericName: g?.name, genericMrp: g?.mrp, genericPack: g?.pack, group: GROUPS[p.category] ?? null }));
  };

  const apis: Partial<Record<"live" | "studio", Api>> = {};
  let studio: ReturnType<typeof makeStudio> | null = null;
  function makeStudio() {
    seedDemo(mf);
    const fake = createFakeTelegram();
    const bot = createBot({
      mf, transport: "studio", token: "studio", botInfo: STUDIO_BOT, areas: AREAS, links: links.studio,
      adminIds: new Set([String(PERSONAS.admin.id)]), extract,
      download: async (_api, fileId) => fake.file(fileId) ?? Promise.reject(new Error("file not found")),
      pincodes, demoNear, rag, prices, kendras, packPhoto,
    });
    fake.attach(bot.api);
    apis.studio = bot.api;
    return { fake, bot, input: fake.input(bot) };
  }
  if (config.demo.enabled) studio = makeStudio();

  let live: ReturnType<typeof createBot> | null = null;
  if (config.telegram.token && config.telegram.mode !== "off") {
    live = createBot({
      mf, transport: "live", token: config.telegram.token, areas: AREAS, links: links.live, adminIds: config.telegram.adminIds, extract, pincodes, demoNear, rag, prices, kendras, packPhoto,
      download: async (api, fileId) => {
        const file = await api.getFile(fileId);
        const res = await fetch(`https://api.telegram.org/file/bot${config.telegram.token}/${file.file_path}`);
        if (!res.ok) throw new Error(`download failed: ${res.status}`);
        const mime = /\.png$/i.test(file.file_path ?? "") ? "image/png" : "image/jpeg";
        return { data: Buffer.from(await res.arrayBuffer()), mime };
      },
    });
    apis.live = live.api;
  }

  const sim = config.demo.enabled ? createSimulator(mf, { speed: config.demo.speed }) : undefined;
  const notifier = createNotifier(mf, { apis, links, sim });

  // Who is at a desk right now (open live connections per user). A demo pharmacy whose person
  // isn't there is answered by the simulator, so every demo request visibly gets answers.
  const presence = new Map<number, number>();
  const present = {
    enter: (userId: number) => { presence.set(userId, (presence.get(userId) ?? 0) + 1); return () => { const n = (presence.get(userId) ?? 1) - 1; n > 0 ? presence.set(userId, n) : presence.delete(userId); }; },
    has: (userId: number) => (presence.get(userId) ?? 0) > 0,
  };
  if (sim)
    mf.on("ask.created", ({ askId }) => {
      for (const r of mf.asks.recipients(askId)) {
        const ph = mf.pharmacies.get(r.pharmacy_id);
        const owner = ph && mf.users.get(ph.owner_id);
        if (ph?.demo && owner && owner.transport !== "sim") sim.onUnattended(r.id, () => present.has(owner.id));
      }
    });
  const tick = setInterval(() => mf.tick(), 15_000);
  tick.unref();

  function resetStudio() {
    mf.resetStudioActivity();
    studio?.fake.reset();
  }

  return {
    config, db, mf, catalog, studio, live, links, secret, notifier, resetStudio, pincodes, finder, cache, demoNear, rag, kendras, prices, sim, clock, present,
    stop() { clearInterval(tick); sim?.stop(); db.close(); },
  };
}
export type App = ReturnType<typeof createApp>;
