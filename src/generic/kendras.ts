// Jan Aushadhi Kendras near a point.
// 1. The kendras table: imported from PMBJP's public store directory (npm run import:kendras),
//    placed by PIN code (approximate) because the directory has addresses, not coordinates.
// 2. OpenStreetMap: shops tagged with a Jan Aushadhi / PMBJK name (exact coordinates), cached.
// 3. Demo mode only: two fictional, labelled Kendras so an offline demo has something to show.
import type { DB } from "../db/db.ts";
import { distanceM, type Point } from "../domain/geo.ts";
import type { Cache, Http } from "../net/http.ts";

export type Kendra = {
  code: string; name: string; address: string | null; district: string | null; state: string | null; pincode: string | null;
  phone: string | null; lat: number; lng: number; approx: boolean; source: string; demo: boolean;
};
export type NearKendra = Kendra & { distanceM: number };

const NAME_RE = "Jan ?Aushadhi|Janaushadhi|Jan Aushdhi|PMBJ|Pradhan Mantri Bhartiya";

export function createKendras(db: DB, opts: { http?: Http | null; cache?: Cache | null; osm?: boolean; endpoint?: string } = {}) {
  const all = db.prepare("SELECT * FROM kendras");
  const upsert = db.prepare(`INSERT OR REPLACE INTO kendras(code, name, address, district, state, pincode, phone, lat, lng, approx, source, demo)
                             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const row = (r: any): Kendra => ({ ...r, approx: !!r.approx, demo: !!r.demo });

  function importRows(rows: Kendra[]) {
    db.exec("BEGIN");
    try {
      for (const k of rows) upsert.run(k.code, k.name, k.address, k.district, k.state, k.pincode, k.phone, k.lat, k.lng, k.approx ? 1 : 0, k.source, k.demo ? 1 : 0);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }

  async function fromOsm(p: Point, radiusKm: number): Promise<Kendra[]> {
    if (!opts.osm || !opts.http) return [];
    const key = `osm-kendra:${p.lat.toFixed(2)},${p.lng.toFixed(2)}:${radiusKm}`;
    const hit = opts.cache?.get<Kendra[]>(key);
    if (hit) return hit;
    try {
      const r = radiusKm * 1000;
      const q = `[out:json][timeout:10];(nwr["name"~"${NAME_RE}",i](around:${r},${p.lat},${p.lng});nwr["brand"~"${NAME_RE}",i](around:${r},${p.lat},${p.lng}););out center tags 40;`;
      type El = { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };
      const res = await opts.http.getJson<{ elements: El[] }>(opts.endpoint ?? "https://overpass-api.de/api/interpreter", {
        method: "POST", body: `data=${encodeURIComponent(q)}`, headers: { "content-type": "application/x-www-form-urlencoded" }, timeoutMs: 8000, minGapMs: 1000,
      });
      const out = (res.elements ?? []).flatMap((e): Kendra[] => {
        const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon, t = e.tags ?? {};
        if (lat == null || lng == null) return [];
        return [{
          code: `osm:${e.type}/${e.id}`, name: t.name ?? "Jan Aushadhi Kendra", lat, lng, approx: false, demo: false,
          address: [t["addr:housenumber"], t["addr:street"], t["addr:suburb"] ?? t["addr:city"]].filter(Boolean).join(", ") || null,
          district: t["addr:district"] ?? null, state: t["addr:state"] ?? null, pincode: t["addr:postcode"] ?? null,
          phone: t.phone ?? t["contact:phone"] ?? null, source: "© OpenStreetMap contributors",
        }];
      });
      opts.cache?.set(key, out, 24 * 3_600_000);
      return out;
    } catch {
      return [];
    }
  }

  /** Nearest Kendras: imported directory first, OpenStreetMap added; duplicates within 150 m dropped. */
  async function nearby(p: Point, radiusKm = 10, limit = 8): Promise<NearKendra[]> {
    const local = (all.all() as any[]).map(row);
    const osm = await fromOsm(p, Math.min(radiusKm, 10));
    const merged: Kendra[] = [...local];
    for (const k of osm) if (!merged.some((m) => distanceM(m, k) < 150)) merged.push(k);
    return merged
      .map((k) => ({ ...k, distanceM: distanceM(p, k) }))
      .filter((k) => k.distanceM <= radiusKm * 1000)
      .sort((a, b) => Number(a.demo) - Number(b.demo) || a.distanceM - b.distanceM)
      .slice(0, limit);
  }

  /** Demo only: two fictional Kendras near a point when none are known within 10 km. */
  function ensureDemo(p: Point) {
    const local = (all.all() as any[]).map(row);
    if (local.some((k) => distanceM(p, k) <= 10_000)) return 0;
    const cell = `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`;
    const spots = [[0.009, 0.006], [-0.014, -0.011]];
    importRows(spots.map(([dl, dg], i) => ({
      code: `demo:${cell}:${i}`, name: `Jan Aushadhi Kendra ${i + 1} (demo)`, address: "Fictional demo address", district: null, state: null, pincode: null,
      phone: null, lat: p.lat + dl, lng: p.lng + dg, approx: false, source: "Demo: fictional Kendra", demo: true,
    })));
    return spots.length;
  }

  const count = () => (db.prepare("SELECT COUNT(*) AS n FROM kendras WHERE demo = 0").get() as { n: number }).n;
  return { nearby, importRows, ensureDemo, count };
}
export type Kendras = ReturnType<typeof createKendras>;
