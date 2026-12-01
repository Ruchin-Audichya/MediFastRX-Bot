// Client for the Jan Aushadhi (PMBJP) public website API, used only to import the Kendra
// directory. The endpoints and payloads follow the unofficial janaushadhi-cli
// (github.com/HarshalRathore/janaushadhi-cli, MIT): a guest token from /auth/generateGuestToken,
// then POST /api/v1/website/getAllKendraByStateDistrict with stateId / districtId / pinCode.
import type { Fetcher } from "../net/http.ts";
import type { Kendra } from "./kendras.ts";

export const PMBJP_BASE = "https://janaushadhi.gov.in:8443";
const UA = "MediFast/3.0 (+https://github.com/Ruchin-Audichya/MediFastRX-Bot)";

type Raw = Record<string, unknown>;
const unwrap = (v: any) => (v && typeof v === "object" && "responseBody" in v ? v.responseBody : v);
const str = (v: unknown) => (v == null || v === "" ? null : String(v).trim());

export function createPmbjp(fetcher: Fetcher = fetch, base = PMBJP_BASE) {
  let token: string | null = null;
  async function call(path: string, body?: unknown): Promise<any> {
    if (!token) {
      const t = await fetcher(`${base}/auth/generateGuestToken`, { headers: { accept: "application/json", "user-agent": UA }, signal: AbortSignal.timeout(15_000) });
      if (!t.ok) throw new Error(`PMBJP token: HTTP ${t.status}`);
      token = String(((await t.json()) as any).responseBody ?? "");
      if (!token) throw new Error("PMBJP token missing in the response");
    }
    const res = await fetcher(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: { accept: "application/json", "content-type": "application/json", authorization: `Bearer ${token}`, "user-agent": UA },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`PMBJP ${path}: HTTP ${res.status}`);
    return res.json();
  }

  /** The state master list; the Kendra API expects the stateCode. */
  async function states(): Promise<{ code: number; name: string }[]> {
    const v = await call("/api/kendra/getAllStateOfIndia");
    const list = (v.data ?? v.responseBody ?? []) as Raw[];
    return list.map((s) => ({ code: Number(s.stateCode), name: String(s.stateNameInEnglish ?? "") })).filter((s) => s.code && s.name);
  }

  /** Every Kendra matching the filter, page by page. */
  async function kendras(filter: { stateCode?: number; pinCode?: number }): Promise<Raw[]> {
    const out: Raw[] = [];
    for (let page = 0; page < 200; page++) {
      const body = unwrap(await call("/api/v1/website/getAllKendraByStateDistrict", {
        stateId: filter.stateCode ?? 0, districtId: 0, pinCode: filter.pinCode ?? 0, storeCode: "", pageIndex: page, pageSize: 500,
      }));
      const list = ((body?.addKendraResponseList ?? (Array.isArray(body) ? body : [])) as Raw[]);
      out.push(...list);
      const total = Number(body?.totalElement ?? 0);
      if (!list.length || (total && out.length >= total)) break;
    }
    return out;
  }
  return { states, kendras };
}

/**
 * One directory record → a Kendra. Coordinates come from the record when present, otherwise
 * from the PIN code (approximate); records with neither are skipped.
 */
export function toKendra(r: Raw, locate: (pin: string) => { lat: number; lng: number } | null): Kendra | null {
  const code = str(r.storeCode);
  if (!code) return null;
  const pin = str(r.pinCode);
  const lat = Number(r.latitude ?? r.lat), lng = Number(r.longitude ?? r.lng ?? r.long);
  const exact = Number.isFinite(lat) && Number.isFinite(lng) && lat > 6 && lat < 37.5 && lng > 68 && lng < 97.5;
  const at = exact ? { lat, lng } : pin ? locate(pin) : null;
  if (!at) return null;
  return {
    code, name: `Jan Aushadhi Kendra ${code}`, address: str(r.kendraAddress), district: str(r.districtName), state: str(r.stateName),
    pincode: pin, phone: str(r.contactNumber), lat: at.lat, lng: at.lng, approx: !exact,
    source: `PMBJP Kendra directory (janaushadhi.gov.in)${exact ? "" : "; location approximate, by PIN code"}`, demo: false,
  };
}
