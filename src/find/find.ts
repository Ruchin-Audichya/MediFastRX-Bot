// The core flow: medicine + pincode → where can I get it.
// Step 1 confirms the exact product (strength and form are never guessed).
// Step 2 resolves the pincode. Step 3 asks every provider in parallel.
import { label, type Catalog, type Product } from "../catalog/catalog.ts";
import type { Pincodes, PinPlace } from "../geo/pincode.ts";
import { runProviders, type FindContext, type ProviderOutcome } from "./providers.ts";
import type { PriceGuide } from "../generic/prices.ts";

type ProviderLike = { id: string; run: (c: FindContext) => Promise<ProviderOutcome<any>> };
export const productView = (p: Product) => ({ id: p.id, label: label(p), brand: p.brand, composition: p.composition, form: p.form, schedule: p.schedule, unit: p.unit, generic: p.generic });

export type FindResponse =
  | { stage: "need-medicine" }
  | { stage: "not-found"; query: string }
  | { stage: "choose"; query: string; reason: string; options: ReturnType<typeof productView>[] }
  | { stage: "need-location"; product: ReturnType<typeof productView>; prices: PriceGuide | null; error?: "invalid" | "not-found" | "unavailable" }
  | { stage: "results"; product: ReturnType<typeof productView>; prices: PriceGuide | null; place: PinPlace; providers: ProviderOutcome<any>[]; tookMs: number };

async function locateWith(pincodes: Pincodes, input: { pin?: string; lat?: number; lng?: number }) {
  if (input.lat != null && input.lng != null) {
    const p = pointPlace(Number(input.lat), Number(input.lng));
    return p ? { ok: true as const, place: p } : { ok: false as const, reason: "not-found" as const };
  }
  const pin = (input.pin ?? "").trim();
  return pin ? pincodes.lookup(pin) : null;
}

export function createFinder(catalog: Catalog, pincodes: Pincodes, providers: ProviderLike[], opts: { beforeSearch?: (p: { lat: number; lng: number }) => void; prices?: (p: Product) => PriceGuide } = {}) {
  return async function find(input: { q?: string; productId?: string; pin?: string; lat?: number; lng?: number }): Promise<FindResponse> {
    const t0 = Date.now();
    const locate = (i: typeof input) => locateWith(pincodes, i);
    let product: Product | undefined;
    if (input.productId) product = catalog.get(input.productId);
    if (!product) {
      const q = (input.q ?? "").trim().slice(0, 80);
      if (!q) return { stage: "need-medicine" };
      const r = catalog.resolve(q);
      if (r.kind === "none") return { stage: "not-found", query: q };
      if (r.kind === "choose") return { stage: "choose", query: q, reason: r.reason, options: r.options.map(productView) };
      product = r.product;
    }
    const loc = await locate(input);
    const prices = opts.prices?.(product) ?? null;
    if (!loc) return { stage: "need-location", product: productView(product), prices };
    if (!loc.ok) return { stage: "need-location", product: productView(product), prices, error: loc.reason };
    opts.beforeSearch?.(loc.place);
    const outcomes = await runProviders(providers, { product, point: loc.place, place: loc.place.place });
    return { stage: "results", product: productView(product), prices, place: loc.place, providers: outcomes, tookMs: Date.now() - t0 };
  };
}
export type Finder = ReturnType<typeof createFinder>;

/** "Use my location" (from the browser or Telegram) or a pincode. */
export function pointPlace(lat: number, lng: number): PinPlace | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 6 || lat > 37.5 || lng < 68 || lng > 97.5) return null; // India only
  return { pincode: "", place: "your location", district: null, state: null, lat: +lat.toFixed(5), lng: +lng.toFixed(5), source: "Your device location" };
}
