// Price guide: what a medicine should cost, from official lists and real quotes only.
//
//   generic  → the Jan Aushadhi product with the same salts, strengths and form (official MRP)
//   ceiling  → the NPPA ceiling price per unit for that scheduled formulation (max legal price + GST)
//   quoted   → prices pharmacists typed into MediFast for this exact product (last 30 days)
//
// Matching is deliberately strict: every salt and every strength must match, and modified-release
// forms must agree. When unsure it returns nothing rather than a near-miss. Nothing is estimated.
import { existsSync, readFileSync } from "node:fs";
import type { DB } from "../db/db.ts";
import type { Product } from "../catalog/catalog.ts";
import { loadJanAushadhi, type JanData, type JanItem } from "../kb/kb.ts";

export type NppaRow = { id: string; so: string; medicine: string; dosage: string; unitText: string; unitKind: string; form: string; key: string; ceiling: number };
export type NppaData = { source: string; effectiveFrom: string; rows: NppaRow[] };

export type PriceGuide = {
  generic: { code: string; name: string; pack: string; packSize: number | null; mrp: number; perUnit: number | null; source: string } | null;
  ceiling: { perUnit: number; unitText: string; so: string; medicine: string; dosage: string; source: string; effectiveFrom: string } | null;
  quoted: { n: number; min: number; median: number; max: number; days: number } | null;
  /** Only when the generic's per-unit price and a per-unit reference (ceiling) both exist. */
  comparison: { genericPerUnit: number; ceilingPerUnit: number; savePct: number } | null;
};

export function loadNppa(path = new URL("../../data/nppa-ceiling.json", import.meta.url)): NppaData | null {
  if (!existsSync(path)) return null;
  const d = JSON.parse(readFileSync(path, "utf8")) as NppaData;
  return Array.isArray(d.rows) && d.rows.length ? d : null;
}

// Same molecule, different official names.
const SYNONYMS: Record<string, string[]> = {
  aspirin: ["acetylsalicylic acid", "aspirin"],
  paracetamol: ["paracetamol", "acetaminophen"],
  levothyroxine: ["levothyroxine", "thyroxine"],
  "vitamin d3": ["cholecalciferol", "vitamin d3"],
  cholecalciferol: ["cholecalciferol", "vitamin d3"],
  salbutamol: ["salbutamol", "albuterol"],
  "clavulanic acid": ["clavulanic acid", "clavulanate"],
  amoxicillin: ["amoxicillin", "amoxycillin"],
  furosemide: ["furosemide", "frusemide"],
  cephalexin: ["cephalexin", "cefalexin"],
  "ascorbic acid": ["ascorbic acid", "vitamin c"],
};
const names = (salt: string) => SYNONYMS[salt.toLowerCase()] ?? [salt.toLowerCase()];

/** "650 mg" → 650, "50 mcg" → 0.05, "1 g" → 1000; IU, %, per-ml strengths → null (not compared). */
export function toMg(strength: string | null): number | null {
  const m = /^\s*([\d.]+)\s*(mg|mcg|µg|g)\s*$/i.exec(strength ?? "");
  if (!m) return null;
  const v = Number(m[1]), u = m[2].toLowerCase();
  return +(u === "g" ? v * 1000 : u === "mg" ? v : v / 1000).toFixed(6);
}
const fmtMg = (n: number) => `${+n.toFixed(6)}mg`;
const MODIFIED = /\b(sr|er|xr|cr|mr|prolonged|sustained|extended|controlled|modified)\b/i;
const FORM_WORDS: Record<string, RegExp> = {
  tablet: /\btablets?\b/i, capsule: /\bcapsules?\b/i, syrup: /\b(syrup|oral (?:solution|suspension))\b/i,
  suspension: /\b(suspension|syrup)\b/i, cream: /\bcream\b/i, gel: /\bgel\b/i, ointment: /\bointment\b/i, drops: /\bdrops?\b/i,
};
const NPPA_FORM: Record<string, string[]> = { tablet: ["tab", "tab_mr"], capsule: ["cap", "cap_mr"] };

/** Pack size from "10's", "15's", "1 x 10", "Strip of 10"; null for bottles, tubes, vials. */
export function packSize(unit: string): number | null {
  const m = /^(\d+)\s*'?s\b/i.exec(unit.trim()) ?? /(?:\bx|\bof)\s*(\d+)\b/i.exec(unit);
  return m ? Number(m[1]) : null;
}

export function createPriceGuide(db: DB | null, opts: { jan?: JanData | null; nppa?: NppaData | null; now?: () => number } = {}) {
  const jan = opts.jan === undefined ? loadJanAushadhi() : opts.jan;
  const nppa = opts.nppa === undefined ? loadNppa() : opts.nppa;
  const now = opts.now ?? Date.now;
  const janLower = (jan?.items ?? []).filter((i) => i.mrp != null && i.mrp > 0).map((i) => ({ i, n: i.name.toLowerCase() }));
  const parts = (p: Product) => p.ingredients.map((g) => ({ salt: g.name, mg: toMg(g.strength) }));
  const comparable = (p: Product) => p.ingredients.length > 0 && parts(p).every((x) => x.mg != null);

  /** The Jan Aushadhi generic with exactly the same salts, strengths and form. */
  function genericFor(p: Product): JanItem | null {
    if (!comparable(p) || !FORM_WORDS[p.form]) return null;
    const want = parts(p).map((x) => x.mg!).sort((a, b) => a - b);
    const modified = !!p.release && MODIFIED.test(p.release);
    const hits = janLower.filter(({ n }) => {
      if (!FORM_WORDS[p.form].test(n) || /\binjection\b/.test(n)) return false;
      if (MODIFIED.test(n) !== modified) return false;
      if (!parts(p).every((x) => names(x.salt).some((s) => n.includes(s)))) return false;
      // Same number of ingredients (catches extras without a mg strength, e.g. "Lactic Acid Bacillus").
      if (n.split(/\s+and\s+|\s*\+\s*|,\s*(?=[a-z])/).length !== p.ingredients.length) return false;
      const got = [...n.matchAll(/([\d.]+)\s*(mg|mcg|µg|g)\b/gi)].map((m) => toMg(`${m[1]} ${m[2]}`)!).sort((a, b) => a - b);
      return got.length === want.length && got.every((v, i) => Math.abs(v - want[i]) < 1e-6);
    });
    // Prefer the simplest name (fewest extra words), which is the plain formulation.
    return hits.sort((a, b) => a.n.length - b.n.length)[0]?.i ?? null;
  }

  function ceilingFor(p: Product): NppaRow | null {
    if (!nppa || !comparable(p) || !NPPA_FORM[p.form]) return null;
    const want = new Set(parts(p).map((x) => `${x.salt.toLowerCase()} ${fmtMg(x.mg!)}`));
    const alts = parts(p).map((x) => names(x.salt).map((s) => `${s} ${fmtMg(x.mg!)}`));
    const modified = !!p.release && MODIFIED.test(p.release);
    return nppa.rows.find((r) => {
      if (!NPPA_FORM[p.form].includes(r.form) || r.unitKind !== "unit") return false;
      if (r.form.endsWith("_mr") !== modified) return false;
      const keys = r.key.split(/\s*\+\s*/).map((k) => k.trim().toLowerCase());
      return keys.length === want.size && alts.every((opts) => opts.some((o) => keys.includes(o)));
    }) ?? null;
  }

  /** Prices pharmacists quoted for a request containing only this product, per pack. */
  function quotedFor(p: Product, days = 30) {
    if (!db) return null;
    const since = now() - days * 86_400_000;
    const rows = db.prepare(`SELECT r.price AS price, a.items AS items FROM recipients r JOIN asks a ON a.id = r.ask_id
                             WHERE r.price IS NOT NULL AND r.answered_at >= ?`).all(since) as { price: number; items: string }[];
    const vals = rows.flatMap((r) => {
      const items = JSON.parse(r.items) as { productId: string; qty: number }[];
      return items.length === 1 && items[0].productId === p.id ? [r.price / Math.max(1, items[0].qty)] : [];
    }).sort((a, b) => a - b);
    if (!vals.length) return null;
    const mid = vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    return { n: vals.length, min: r2(vals[0]), median: r2(mid), max: r2(vals[vals.length - 1]), days };
  }

  function guide(p: Product): PriceGuide {
    if (p.schedule === "restricted") return { generic: null, ceiling: null, quoted: null, comparison: null };
    const g = genericFor(p), c = ceilingFor(p);
    const size = g ? packSize(g.unit) : null;
    const generic = g ? {
      code: g.code, name: g.name, pack: g.unit, packSize: size, mrp: g.mrp!, perUnit: size ? Math.round((g.mrp! / size) * 100) / 100 : null,
      source: `${jan!.source} (${jan!.asOf})`,
    } : null;
    const ceiling = c ? { perUnit: c.ceiling, unitText: c.unitText, so: c.so, medicine: c.medicine, dosage: c.dosage, source: nppa!.source, effectiveFrom: nppa!.effectiveFrom } : null;
    const comparison = generic?.perUnit != null && ceiling && ceiling.perUnit > generic.perUnit
      ? { genericPerUnit: generic.perUnit, ceilingPerUnit: ceiling.perUnit, savePct: Math.round((1 - generic.perUnit / ceiling.perUnit) * 100) }
      : null;
    return { generic, ceiling, quoted: quotedFor(p), comparison };
  }

  return { guide, genericFor, ceilingFor, hasJan: !!jan, hasNppa: !!nppa };
}
export type PriceGuides = ReturnType<typeof createPriceGuide>;
