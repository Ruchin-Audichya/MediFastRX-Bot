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
export const AUTO_CAP = 600; // upper bound on generated shops, so a public demo can't be used to fill the database
const PER_NETWORK = 8;
const unit = (...parts: (string | number)[]) => createHash("sha256").update(parts.join("|")).digest().readUInt32BE(0) / 2 ** 32;

/**
 * Demo mode only. Makes sure (1) at least 3 demo pharmacies are listed within 2 km of the point
 * (the default request radius), and (2) at least 3 are open by their hours within 5 km, adding a
 * few labelled 24x7 shops at night. Shops paused with "busy" still count as open by hours, so the
 * empty state stays reachable. Networks are keyed by a ~1 km grid cell, and the total never exceeds AUTO_CAP.
 */
export function ensureDemoNear(mf: MediFast, point: Point): number {
  const cell = `${(Math.round(point.lat * 100) / 100).toFixed(2)},${(Math.round(point.lng * 100) / 100).toFixed(2)}`;
  let made = 0;
  // Count every listed shop, open or closed: at 2 AM the network exists, it is just closed.
  if (mf.pharmacies.around(point, 2, 3).length < 3) made += network(mf, point, `${cell}`, PER_NETWORK, false);
  const openByHours = mf.pharmacies.around(point, 5, 60).filter((x) => x.open.open).length;
  if (openByHours < 3) made += network(mf, point, `${cell}:night`, 3, true);
  return made;
}

function network(mf: MediFast, point: Point, key: string, size: number, allNight: boolean): number {
  if (mf.users.byRef(`sim:auto:${key}:0`)) return 0;
  const auto = mf.pharmacies.list().filter((p) => p.demo && p.license.startsWith("DEMO-AUTO")).length;
  const room = Math.min(size, AUTO_CAP - auto);
  let made = 0;
  for (let i = 0; i < room; i++) {
    const r = (0.2 + 1.6 * unit(key, i, "r")) / 111; // 200 m to 1.8 km, in degrees of latitude
    const a = 2 * Math.PI * unit(key, i, "a");
    const lat = point.lat + r * Math.cos(a), lng = point.lng + (r * Math.sin(a)) / Math.cos((point.lat * Math.PI) / 180);
    const name = allNight ? `${["Night Owl Pharmacy", "LifeLine 24x7 Pharmacy", "City Care Medicos"][i % 3]} (demo)` : `${DEMO_NAMES[(i + Math.floor(unit(key) * 10)) % DEMO_NAMES.length]} (demo)`;
    const owner = mf.users.upsert({ ref: `sim:auto:${key}:${i}`, transport: "sim", chatId: `sim-auto-${key}-${i}`, name: `${name} (simulated)` });
    if (mf.pharmacies.byOwner(owner.id)) continue;
    mf.pharmacies.register(
      owner.id,
      { name, area: "Near you", address: "Fictional demo address", lat, lng, phone: `+9100000${String(Math.floor(unit(key, i, "p") * 99999)).padStart(5, "0")}`, license: `DEMO-AUTO-${i}` },
      { demo: true, approved: true, hours: allNight || i % 3 === 0 || /24x7|Night/.test(name) ? "24x7" : "9:00-23:00",
        sim: { reply: 0.85 + 0.15 * unit(key, i, "reply"), delay: 5 + Math.round(16 * unit(key, i, "d")), stock: 0.45 + 0.4 * unit(key, i, "s") } },
    );
    made++;
  }
  return made;
}
