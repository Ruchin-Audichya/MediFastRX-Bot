import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { MediFast } from "./medifast.ts";
import type { Point } from "./geo.ts";

export type DemoPharmacy = {
  key: string; name: string; area: string; address: string; lat: number; lng: number;
  studio?: boolean; sim?: { reply: number; delay: number; stock: number }; hours?: string;
};
export type Area = { id: string; name: string; lat: number; lng: number };

export const AREAS: Area[] = JSON.parse(readFileSync(new URL("../../data/areas.json", import.meta.url), "utf8"));
export const DEMO_PHARMACIES: DemoPharmacy[] = JSON.parse(readFileSync(new URL("../../data/demo-pharmacies.json", import.meta.url), "utf8"));

export const STUDIO = {
  customer: "studio:1001",
  pharmacist: "studio:1002",
  admin: "studio:1003",
} as const;

/**
 * Idempotently creates the fictional demo network: one studio customer, one studio
 * pharmacist (a human drives them in Demo Studio), simulated pharmacists for the rest,
 * and a studio admin. Every demo pharmacy is flagged `demo` and says "fictional".
 */
export function seedDemo(mf: MediFast) {
  const customer = mf.users.upsert({ ref: STUDIO.customer, transport: "studio", chatId: "1001", name: "Aarav (demo)" });
  const admin = mf.users.upsert({ ref: STUDIO.admin, transport: "studio", chatId: "1003", name: "Admin (demo)" });
  mf.users.setAdmin(admin.id, true);
  for (const [i, p] of DEMO_PHARMACIES.entries()) {
    const owner = p.studio
      ? mf.users.upsert({ ref: STUDIO.pharmacist, transport: "studio", chatId: "1002", name: "Ravi · Pinkcity (demo)" })
      : mf.users.upsert({ ref: `sim:${p.key}`, transport: "sim", chatId: `sim-${p.key}`, name: `${p.name} (simulated)` });
    if (mf.pharmacies.byOwner(owner.id)) continue;
    mf.pharmacies.register(
      owner.id,
      { name: p.name, area: p.area, address: p.address, lat: p.lat, lng: p.lng, phone: `+9100000000${String(i).padStart(2, "0")}`, license: `DEMO-RJ-${1000 + i}` },
      { demo: true, approved: true, sim: p.sim, hours: p.hours },
    );
  }
  return { customer, admin };
}

// ───────────── Demo pharmacies near any location ─────────────
// So a demo works wherever it is given (a classroom in another city, the examiner's pincode),
// demo mode creates a small fictional network around any searched location that has no
// fewer than 3 participating pharmacies open within 5 km. Every shop is flagged demo, named "(demo)", has a
// fictional phone number, and is answered by the simulator. Never used outside demo mode.
const DEMO_NAMES = [
  "Sanjeevani Medicos", "LifeLine 24x7 Pharmacy", "Shree Balaji Medical Store", "Apna Chemist", "Care & Cure Pharmacy",
  "Jan Seva Medicals", "Night Owl Pharmacy", "Arogya Chemists", "Shiv Shakti Medical Hall", "City Care Medicos",
];
const AUTO_CAP = 600; // upper bound on generated shops, so a public demo can't be used to fill the database
const unit = (...parts: (string | number)[]) => createHash("sha256").update(parts.join("|")).digest().readUInt32BE(0) / 2 ** 32;

export function ensureDemoNear(mf: MediFast, point: Point): number {
  if (mf.pharmacies.nearby(point, 5).length >= 3) return 0;
  // One network per ~3 km grid cell, so nearby searches reuse it.
  const cell = `${(Math.round(point.lat * 30) / 30).toFixed(3)},${(Math.round(point.lng * 30) / 30).toFixed(3)}`;
  if (mf.users.byRef(`sim:auto:${cell}:0`)) return 0;
  if (mf.pharmacies.list().filter((p) => p.demo).length >= AUTO_CAP) return 0;
  let made = 0;
  for (let i = 0; i < 8; i++) {
    const r = (0.25 + 2.6 * unit(cell, i, "r")) / 111; // 250 m to ~2.9 km, in degrees of latitude
    const a = 2 * Math.PI * unit(cell, i, "a");
    const lat = point.lat + r * Math.cos(a), lng = point.lng + (r * Math.sin(a)) / Math.cos((point.lat * Math.PI) / 180);
    const name = `${DEMO_NAMES[(i + Math.floor(unit(cell) * 10)) % DEMO_NAMES.length]} (demo)`;
    const owner = mf.users.upsert({ ref: `sim:auto:${cell}:${i}`, transport: "sim", chatId: `sim-auto-${cell}-${i}`, name: `${name} (simulated)` });
    if (mf.pharmacies.byOwner(owner.id)) continue;
    mf.pharmacies.register(
      owner.id,
      { name, area: "Near you", address: "Fictional demo address", lat, lng, phone: `+9100000${String(Math.floor(unit(cell, i, "p") * 99999)).padStart(5, "0")}`, license: `DEMO-AUTO-${i}` },
      { demo: true, approved: true, hours: i % 3 === 0 || /24x7|Night/.test(name) ? "24x7" : "9:00-23:00",
        sim: { reply: 0.8 + 0.2 * unit(cell, i, "reply"), delay: 6 + Math.round(20 * unit(cell, i, "d")), stock: 0.45 + 0.4 * unit(cell, i, "s") } },
    );
    made++;
  }
  return made;
}
