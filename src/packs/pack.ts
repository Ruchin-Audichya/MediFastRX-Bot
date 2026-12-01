// Pack illustrations, generated from catalog data. They are deliberately generic: no brand logos,
// no real pack photos, no trademarked trade dress. The front shows name, strength, form and ℞;
// the back shows the composition, schedule and Jan Aushadhi equivalent, and always says
// "Illustration, not the actual pack". Real photos the team took themselves can be dropped into
// data/packs/<productId>-front.jpg (or -back.jpg) and are served instead (see packPhoto).
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { label, type Product } from "../catalog/catalog.ts";

export type PackSide = "front" | "back";
export type PackExtras = { genericName?: string | null; genericMrp?: number | null; genericPack?: string | null; group?: string | null };

/** One hue per therapeutic category, so packs of the same kind look related. */
export const CATEGORY_HUE: Record<string, number> = {
  "pain-fever": 8, gastro: 32, antibiotic: 205, allergy: 280, respiratory: 190, diabetes: 150,
  "heart-bp": 350, thyroid: 255, vitamins: 45, neuro: 230, skin: 330, "eye-ear": 175, womens: 315,
};
const hueOf = (category: string) => CATEGORY_HUE[category] ?? 160;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Greedy word wrap by character budget (good enough for a fixed-size illustration). */
export function wrap(text: string, max: number, lines = 3): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    if (!w) continue;
    if ((cur + " " + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/.{0,2}$/, "…"); }
  return out;
}

const FONT = `font-family="Inter, 'Segoe UI', Roboto, Arial, sans-serif"`;
const W = 640, H = 400;

function shape(form: string, hue: number): string {
  const ink = `hsl(${hue} 45% 32%)`, soft = `hsl(${hue} 60% 94%)`, mid = `hsl(${hue} 50% 80%)`;
  switch (form) {
    case "tablet": case "capsule": {
      // Blister strip: foil, 2 rows of cavities.
      const cells: string[] = [];
      for (let r = 0; r < 2; r++) for (let c = 0; c < 5; c++) {
        const x = 372 + c * 46, y = 236 + r * 58;
        cells.push(form === "capsule"
          ? `<rect x="${x - 17}" y="${y - 10}" width="34" height="20" rx="10" fill="${soft}" stroke="${mid}" stroke-width="2"/><line x1="${x}" y1="${y - 10}" x2="${x}" y2="${y + 10}" stroke="${mid}" stroke-width="2"/>`
          : `<circle cx="${x}" cy="${y}" r="16" fill="${soft}" stroke="${mid}" stroke-width="2"/><line x1="${x - 9}" y1="${y}" x2="${x + 9}" y2="${y}" stroke="${mid}" stroke-width="1.5"/>`);
      }
      return `<rect x="344" y="206" width="252" height="148" rx="14" fill="url(#foil)" stroke="#c9ced6"/>${cells.join("")}`;
    }
    case "syrup": case "suspension": case "drops": case "spray":
      return `<rect x="440" y="150" width="56" height="34" rx="6" fill="${ink}"/><path d="M420 196 q0 -12 14 -12 h68 q14 0 14 12 v150 q0 16 -16 16 h-64 q-16 0 -16 -16z" fill="url(#glass)" stroke="${mid}" stroke-width="2"/><rect x="428" y="236" width="80" height="78" rx="6" fill="#fff" stroke="${mid}"/><rect x="438" y="252" width="60" height="8" rx="4" fill="${mid}"/><rect x="438" y="270" width="44" height="6" rx="3" fill="${soft}"/>`;
    case "cream": case "gel": case "ointment":
      return `<path d="M360 250 h190 l40 -14 v68 l-40 -14 h-190 q-14 0 -14 -14 v-12 q0 -14 14 -14z" fill="url(#glass)" stroke="${mid}" stroke-width="2"/><rect x="590" y="244" width="18" height="52" rx="4" fill="${ink}"/><rect x="380" y="262" width="120" height="8" rx="4" fill="${mid}"/>`;
    case "inhaler":
      return `<rect x="430" y="160" width="74" height="150" rx="22" fill="url(#glass)" stroke="${mid}" stroke-width="2"/><rect x="410" y="296" width="114" height="48" rx="14" fill="${ink}"/><rect x="446" y="140" width="42" height="30" rx="8" fill="${mid}"/>`;
    default:
      return `<path d="M380 200 l40 -26 h150 l-40 26z" fill="${mid}"/><rect x="380" y="200" width="150" height="150" fill="url(#glass)" stroke="${mid}" stroke-width="2"/><path d="M530 200 l40 -26 v150 l-40 26z" fill="${soft}" stroke="${mid}"/>`;
  }
}

const defs = (hue: number) => `<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 97%)"/><stop offset="1" stop-color="hsl(${hue} 45% 91%)"/></linearGradient>
  <linearGradient id="foil" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f6f8"/><stop offset="0.5" stop-color="#dfe3e8"/><stop offset="1" stop-color="#eef1f4"/></linearGradient>
  <linearGradient id="glass" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="hsl(${hue} 40% 99%)"/><stop offset="1" stop-color="hsl(${hue} 35% 92%)"/></linearGradient>
</defs>`;

const strengthOf = (p: Product) => p.ingredients.map((i) => i.strength).filter(Boolean).join(" + ");
const FORM_WORD: Record<string, string> = { tablet: "Tablets", capsule: "Capsules", syrup: "Syrup", suspension: "Oral suspension", drops: "Drops", spray: "Spray", cream: "Cream", gel: "Gel", ointment: "Ointment", inhaler: "Inhaler", sachet: "Sachet" };

export function packSvg(p: Product, side: PackSide, extra: PackExtras = {}): string {
  const hue = hueOf(p.category);
  const ink = `hsl(${hue} 55% 24%)`, band = `hsl(${hue} 55% 42%)`;
  const name = p.brand.replace(/\s*\(generic\)/i, "");
  const badge = p.schedule === "rx"
    ? `<g><rect x="${W - 112}" y="24" width="88" height="40" rx="20" fill="#fff" stroke="${band}" stroke-width="2"/><text x="${W - 68}" y="51" text-anchor="middle" font-size="20" font-weight="700" fill="${band}" ${FONT}>℞ Rx</text></g>`
    : p.schedule === "restricted"
      ? `<g><rect x="${W - 168}" y="24" width="144" height="40" rx="20" fill="#fff4f2" stroke="#b3261e" stroke-width="2"/><text x="${W - 96}" y="50" text-anchor="middle" font-size="16" font-weight="700" fill="#b3261e" ${FONT}>Habit-forming</text></g>`
      : `<g><rect x="${W - 104}" y="24" width="80" height="40" rx="20" fill="#fff" stroke="#c2c8d0"/><text x="${W - 64}" y="50" text-anchor="middle" font-size="16" font-weight="600" fill="#4a5361" ${FONT}>OTC</text></g>`;
  const frame = `<rect width="${W}" height="${H}" rx="28" fill="url(#bg)"/><rect x="0" y="${H - 36}" width="${W}" height="36" fill="${band}" opacity="0.1"/>`;
  const footer = `<text x="24" y="${H - 13}" font-size="13" fill="${ink}" opacity="0.75" ${FONT}>Illustration, not the actual pack · MediFast</text>`;

  if (side === "front") {
    const nameLines = wrap(name, 16, 2);
    const nameSvg = nameLines.map((l, i) => `<text x="32" y="${104 + i * 50}" font-size="${nameLines.length > 1 ? 40 : 48}" font-weight="800" fill="${ink}" ${FONT}>${esc(l)}</text>`).join("");
    const y0 = 104 + (nameLines.length - 1) * 50;
    const strength = strengthOf(p);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Illustration of ${esc(label(p))} pack, front">${defs(hue)}${frame}
<rect x="0" y="0" width="12" height="${H}" fill="${band}"/>
<text x="32" y="52" font-size="14" letter-spacing="2" font-weight="600" fill="${band}" ${FONT}>${esc((FORM_WORD[p.form] ?? p.form).toUpperCase())}</text>
${nameSvg}
${strength ? `<text x="32" y="${y0 + 48}" font-size="30" font-weight="600" fill="${band}" ${FONT}>${esc(strength)}</text>` : ""}
${wrap(p.composition, 30, 3).map((l, i) => `<text x="32" y="${y0 + 92 + i * 24}" font-size="17" fill="${ink}" opacity="0.8" ${FONT}>${esc(l)}</text>`).join("")}
${badge}${shape(p.form, hue)}${footer}</svg>`;
  }

  const rows: [string, string][] = [
    ["Composition", p.composition],
    ["Form", `${FORM_WORD[p.form] ?? p.form}${p.release ? ` (${p.release.toUpperCase()})` : ""}`],
    ["Schedule", p.schedule === "rx" ? "Prescription only (℞). The pharmacist checks it." : p.schedule === "restricted" ? "Habit-forming. Never broadcast or sold online by MediFast." : "Over the counter"],
    ["Group", extra.group ?? p.category],
    ["Jan Aushadhi", extra.genericName ? `${extra.genericName}${extra.genericMrp != null ? ` · MRP ₹${extra.genericMrp}${extra.genericPack ? ` for ${extra.genericPack}` : ""}` : ""}` : "No exact generic match in the PMBJP list"],
  ];
  let y = 66;
  const body = rows.map(([k, v]) => {
    const lines = wrap(v, 54, 2);
    const s = `<text x="32" y="${y}" font-size="12" letter-spacing="1.5" font-weight="700" fill="${band}" ${FONT}>${esc(k.toUpperCase())}</text>` +
      lines.map((l, i) => `<text x="32" y="${y + 21 + i * 20}" font-size="17" fill="${ink}" ${FONT}>${esc(l)}</text>`).join("");
    y += 27 + lines.length * 20 + 8;
    return s;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Illustration of ${esc(label(p))} pack, back">${defs(hue)}${frame}
<rect x="${W - 12}" y="0" width="12" height="${H}" fill="${band}"/>
<text x="32" y="38" font-size="15" font-weight="700" fill="${ink}" ${FONT}>${esc(label(p))}</text>
${body}${footer}</svg>`;
}

const PACK_DIR = fileURLToPath(new URL("../../data/packs/", import.meta.url));
/** A real photo the team took themselves, if one was dropped into data/packs/. */
export function packPhoto(productId: string, side: PackSide): { path: string; mime: string } | null {
  if (!/^[a-z0-9-]+$/.test(productId)) return null;
  for (const [ext, mime] of [["jpg", "image/jpeg"], ["png", "image/png"], ["webp", "image/webp"]] as const) {
    const path = `${PACK_DIR}${productId}-${side}.${ext}`;
    if (existsSync(path)) return { path, mime };
  }
  return null;
}

/** PNG for Telegram (which can't show SVG). resvg is optional: without it, callers skip the photo. */
let resvg: Promise<any> | null = null;
export async function packPng(svg: string, width = 960): Promise<Buffer | null> {
  resvg ??= import("@resvg/resvg-js").catch(() => null);
  const mod = await resvg;
  if (!mod) return null;
  try {
    const r = new mod.Resvg(svg, { fitTo: { mode: "width", value: width }, font: { loadSystemFonts: true, defaultFontFamily: "Arial" } });
    return Buffer.from(r.render().asPng());
  } catch {
    return null;
  }
}
export const readPhoto = (path: string) => readFileSync(path);
