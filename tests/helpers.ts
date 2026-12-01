import { openDatabase } from "../src/db/db.ts";
import { createCatalog } from "../src/catalog/catalog.ts";
import { createMediFast } from "../src/domain/medifast.ts";
import { seedDemo } from "../src/domain/seed.ts";

export const catalog = createCatalog();
/** Real-time clock anchored to 10:30 IST, so "open now" checks don't depend on when tests run. */
export const dayClock = (() => { const off = Date.UTC(2026, 10, 3, 5, 0, 0) - Date.now(); return () => Date.now() + off; })();
export function world() {
  let t = Date.UTC(2026, 10, 3, 10, 0, 0);
  const clock = { now: () => t, advance: (ms: number) => (t += ms) };
  const db = openDatabase(":memory:");
  const mf = createMediFast(db, catalog, { now: clock.now });
  const { customer, admin } = seedDemo(mf);
  const VAISHALI = { lat: 26.9116, lng: 75.7425, place: "Vaishali Nagar" };
  const ownerOf = (recipientId: number) => mf.pharmacies.get(mf.answers.get(recipientId)!.pharmacy_id)!.owner_id;
  return { mf, db, clock, customer, admin, VAISHALI, ownerOf };
}
export const flush = () => new Promise((r) => setImmediate(r));
