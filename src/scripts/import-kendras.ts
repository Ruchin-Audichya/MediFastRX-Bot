// npm run import:kendras -- --state Rajasthan        (every Kendra in a state)
// npm run import:kendras -- --pin 302021             (Kendras with that PIN code)
//
// Imports Jan Aushadhi Kendras from PMBJP's public website API into the database. The directory
// has addresses, not coordinates, so each Kendra is placed at its PIN code's centre (from the
// imported India Post directory, or OpenStreetMap Nominatim, 1 request/second, cached). Needs internet.
import { openDatabase } from "../db/db.ts";
import { createPincodes } from "../geo/pincode.ts";
import { createCache, createHttp } from "../net/http.ts";
import { createKendras } from "../generic/kendras.ts";
import { createPmbjp, toKendra } from "../generic/pmbjp.ts";

const args = process.argv.slice(2);
const opt = (k: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
const stateName = opt("state"), pin = opt("pin");
if (!stateName && !pin) { console.error("Usage: npm run import:kendras -- --state Rajasthan   or   --pin 302021"); process.exit(1); }

const db = openDatabase(process.env.DATABASE_PATH ?? "var/medifast.db");
const http = createHttp();
const pincodes = createPincodes(db, { http, cache: createCache(db), geocoder: true });
const api = createPmbjp();

let stateCode: number | undefined;
if (stateName) {
  const states = await api.states();
  const s = states.find((x) => x.name.toLowerCase() === stateName.toLowerCase()) ?? states.find((x) => x.name.toLowerCase().includes(stateName.toLowerCase()));
  if (!s) { console.error(`✖ No state called "${stateName}". Known: ${states.map((x) => x.name).join(", ")}`); process.exit(1); }
  stateCode = s.code;
  console.log(`State: ${s.name} (code ${s.code})`);
}
const raw = await api.kendras({ stateCode, pinCode: pin ? Number(pin) : undefined });
console.log(`Fetched ${raw.length} Kendras. Locating by PIN code…`);

const located = new Map<string, { lat: number; lng: number } | null>();
for (const p of new Set(raw.map((r) => String(r.pinCode ?? "")).filter(Boolean))) {
  const r = await pincodes.lookup(p);
  located.set(p, r.ok ? { lat: r.place.lat, lng: r.place.lng } : null);
}
const rows = raw.map((r) => toKendra(r, (p) => located.get(p) ?? null)).filter((k) => k !== null);
createKendras(db).importRows(rows);
console.log(`✔ Imported ${rows.length} Kendras${raw.length - rows.length ? ` (${raw.length - rows.length} skipped: unknown PIN code)` : ""}.`);
