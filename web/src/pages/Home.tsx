// The web app's main page: search a medicine, see what it should cost and where to get it near
// you, on a map. Pharmacies open now answer live in a bottom sheet; reserve in place and get a
// pickup code. Works the same in a browser and inside Telegram.
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError, ensureWebSession, resetWebSession } from "../api.ts";
import { km, useLive, useNow, useOnline, useStored, clock, mmss } from "../hooks.ts";
import { Icon } from "../components/Icon.tsx";
import { Badge, DemoBanner, PackFlip, PriceCompare, ScheduleBadge, Sheet, Skeleton, StateBox, Tabs, TopBar, directions, type Prices } from "../components/ui.tsx";
import { popupHtml, type MapPin } from "../components/mapPopup.ts";
import { useT } from "../i18n.ts";
import { DemoControls, useDemoControls } from "../components/DemoControls.tsx";

const MapView = lazy(() => import("../components/MapView.tsx").then((m) => ({ default: m.MapView })));

type Product = { id: string; label: string; brand: string; composition: string; form: string; schedule: "otc" | "rx" | "restricted"; unit: string; generic: boolean };
type PinPlace = { pincode: string; place: string; district: string | null; state: string | null; lat: number; lng: number; source: string };
type Outcome = { id: string; verification: string } & ({ status: "ok"; data: any } | { status: "empty" | "unavailable" | "skipped"; message: string });
type Kendra = { code: string; name: string; address: string | null; pincode: string | null; phone: string | null; lat: number; lng: number; approx: boolean; demo: boolean; distanceM: number; source: string };
type Place = { name: string; lat: number; lng: number; distanceM: number; phone: string | null; hours: string | null; address: string | null };
type Link = { id: string; name: string; url: string; type: string; note: string; affiliate: boolean };
type Find =
  | { stage: "need-medicine" }
  | { stage: "not-found"; query: string }
  | { stage: "choose"; query: string; reason: string; options: Product[] }
  | { stage: "need-location"; product: Product; prices: Prices | null; error?: "invalid" | "not-found" | "unavailable" }
  | { stage: "results"; product: Product; prices: Prices | null; place: PinPlace; providers: Outcome[]; tookMs: number };
type NearShop = { id: number; name: string; area: string; lat: number; lng: number; distanceM: number; demo: boolean; hours: string | null; open: boolean; allDay: boolean; openLabel: string };
type Near = { place: PinPlace; radiusKm: number; demo: boolean; pharmacies: NearShop[] };
export type BoardRow = { recipientId: number; state: string; distanceM: number; answers: string[] | null; price: number | null; note: string | null; channel: "simulated" | "web" | "telegram" | null; responseMs: number | null; have: number; tomorrow: number; alt: number; complete: boolean; reservable: boolean; pharmacy: { id: number; name: string; area: string; address: string; lat: number; lng: number; phone: string; demo: boolean; hours: string | null; openLabel: string } };
export type BoardData = { ask: { id: string; status: string; items: { label: string; brand: string; schedule: string; qty: number }[]; expires_at: number; lat: number; lng: number; place: string; radius_km: number }; rows: BoardRow[]; counts: { asked: number; answered: number; waiting: number; complete: number }; reservations: { id: string; recipient_id: number; code: string; status: string; hold_until: number; items: { index: number; when: string }[] }[]; now: number };

const PIN_KEY = "medifast.pincode";
export const PLACE_KEY = "medifast.lastPlace"; // read by the pharmacist console in the split demo
const RECENT_KEY = "medifast.recent";
const savedPin = () => { try { return localStorage.getItem(PIN_KEY) ?? ""; } catch { return ""; } };
const EXAMPLES = ["Dolo 650", "Telma 40", "Pan 40", "Azithral 500", "Glycomet 500", "Thyronorm 50"];
const LOC_ERROR = {
  invalid: "That doesn't look like a pincode: 6 digits, not starting with 0.",
  "not-found": "We couldn't find that pincode. Try a neighbouring one, or use your location.",
  unavailable: "We couldn't look up that pincode right now. Try again, or use your location.",
};
const ANSWER: Record<string, { key: "available" | "byTomorrow" | "otherBrand" | "notAvailable"; state: string }> = {
  have: { key: "available", state: "have" }, tomorrow: { key: "byTomorrow", state: "tomorrow" }, alt: { key: "otherBrand", state: "alt" }, no: { key: "notAvailable", state: "no" },
};

export default function Home() {
  const { t } = useT();
  const [params, setParams] = useSearchParams();
  const embed = params.get("embed");
  const online = useOnline();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [pin, setPin] = useState((params.get("pin") ?? (params.get("lat") ? "" : savedPin())).replace(/\D/g, "").slice(0, 6));
  const [res, setRes] = useState<Find | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; retry?: () => void } | null>(null);
  const [overview, setOverview] = useState<{ demo: boolean; bot: string | null } | null>(null);
  const [askId, setAskId] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [recent, setRecent] = useStored<{ id: string; label: string }[]>(RECENT_KEY, []);
  const [, setLastPlace] = useStored<{ pin?: string; lat?: number; lng?: number; label: string; at: number } | null>(PLACE_KEY, null);
  const controls = useDemoControls(!!overview?.demo);
  const demo = !!overview?.demo;

  const key = ["q", "id", "pin", "lat", "lng"].map((k) => params.get(k) ?? "").join("|");
  useEffect(() => { api("/public/overview").then((o) => setOverview({ demo: !!o.demo, bot: o.bot?.username ?? null })).catch(() => setOverview({ demo: false, bot: null })); }, []);

  const runFind = useCallback(() => {
    setAskId(null); setAskError(null); setAsking(false); setError(null);
    if (!params.get("q") && !params.get("id")) { setRes({ stage: "need-medicine" }); return; }
    setBusy(true);
    const qs = new URLSearchParams();
    for (const k of ["q", "id", "pin", "lat", "lng"]) if (params.get(k)) qs.set(k, params.get(k)!);
    // Tell the pharmacist console (split demo) where the customer is, before any request goes out.
    if (params.get("pin") || params.get("lat")) setLastPlace({ pin: params.get("pin") ?? undefined, lat: params.get("lat") ? Number(params.get("lat")) : undefined, lng: params.get("lng") ? Number(params.get("lng")) : undefined, label: params.get("pin") ?? "your location", at: Date.now() });
    api<Find>(`/find?${qs}`)
      .then((r) => {
        setRes(r);
        if ("product" in r) setRecent([{ id: r.product.id, label: r.product.label }, ...recent.filter((x) => x.id !== r.product.id)].slice(0, 6));
        if (r.stage === "results" && r.place.pincode) try { localStorage.setItem(PIN_KEY, r.place.pincode); } catch {}
      })
      .catch((e) => setError({ text: e instanceof ApiError && e.status === 429 ? t("rateLimited") : !navigator.onLine ? t("offline") : "Search failed.", retry: runFind }))
      .finally(() => setBusy(false));
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { runFind(); }, [runFind]);

  const product = res && "product" in res ? res.product : null;
  useEffect(() => { document.title = product ? `${product.label}: price and where to get it · MediFast` : "MediFast: find a medicine near you"; }, [product]);

  const here = params.get("lat") && params.get("lng") ? { lat: params.get("lat")!, lng: params.get("lng")! } : null;
  const go = (n: { q?: string; id?: string; pin?: string; lat?: string; lng?: string }) => {
    const p = new URLSearchParams();
    if (embed) p.set("embed", embed);
    if (params.get("demo")) p.set("demo", params.get("demo")!);
    if (n.id) p.set("id", n.id); else if (n.q) p.set("q", n.q);
    if (n.lat && n.lng) { p.set("lat", n.lat); p.set("lng", n.lng); } else if (n.pin) p.set("pin", n.pin);
    setParams(p);
  };
  const where = () => (pin.length === 6 ? { pin } : here ?? {});
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const m = product && (q.trim() === product.label || q.trim() === product.brand) ? { id: product.id } : { q: q.trim() };
    if (!m.id && !m.q) return;
    go({ ...m, ...where() });
  };
  const nearMe = () => {
    if (!navigator.geolocation) return setError({ text: "Your browser can't share location. Type your pincode instead." });
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); setPin(""); go({ ...(product ? { id: product.id } : q.trim() ? { q: q.trim() } : {}), lat: pos.coords.latitude.toFixed(4), lng: pos.coords.longitude.toFixed(4) }); },
      () => { setLocating(false); setError({ text: "Location wasn't shared. Type your pincode instead." }); },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };

  // Pharmacies around the location, before (and while) anyone asks.
  const locQuery = params.get("lat") && params.get("lng") ? `lat=${params.get("lat")}&lng=${params.get("lng")}` : (params.get("pin") ?? (!product ? pin : "")).length === 6 ? `pin=${params.get("pin") ?? pin}` : "";
  const [near, setNear] = useState<Near | null>(null);
  const [nearError, setNearError] = useState(false);
  useEffect(() => {
    if (!locQuery) { setNear(null); return; }
    let live = true;
    setNearError(false);
    api<Near>(`/pharmacies/near?${locQuery}`).then((n) => live && setNear(n)).catch(() => live && setNearError(true));
    return () => { live = false; };
  }, [locQuery, askId]);

  // One live subscription per request, shared by the sheet, the list and the map.
  const live = useLive<BoardData>(askId ? `/asks/${askId}` : null);
  const board = live.data;

  async function askPharmacies(p: Product, place: PinPlace, radiusKm: number) {
    setAsking(true); setAskError(null);
    const body = { items: [{ productId: p.id, qty: 1 }], ...(place.pincode ? { pin: place.pincode } : { lat: place.lat, lng: place.lng }), radiusKm };
    try {
      await ensureWebSession();
      let r: { askId: string };
      try { r = await api("/web/asks", body); } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        resetWebSession(); await ensureWebSession(); r = await api("/web/asks", body);
      }
      setAskId(r.askId);
    } catch (e: any) {
      setAskError(e instanceof ApiError && e.status === 429 ? t("rateLimited") : e.message);
    } finally { setAsking(false); }
  }
  const [radius, setRadius] = useState<1 | 2 | 5>(2);
  // In the demo the request starts by itself, so typing a medicine immediately "asks".
  const autoAsked = useRef<string>("");
  useEffect(() => {
    if (!demo || askId || asking || res?.stage !== "results") return;
    const net = res.providers.find((x) => x.id === "network");
    if (net?.status !== "ok" || autoAsked.current === key) return;
    autoAsked.current = key;
    // A beat later, so a pharmacist console in the split demo has moved next to the customer first.
    const timer = setTimeout(() => askPharmacies(res.product, res.place, Math.max(radius, net.data.radiusKm) as 2), embed ? 500 : 0);
    return () => clearTimeout(timer);
  }, [demo, res]); // eslint-disable-line react-hooks/exhaustive-deps

  // Laptop: the live panel is docked and open. Phone: it peeks, and opens by itself once a
  // pharmacy can supply (so the medicine and prices stay readable while shops check shelves).
  const wide = () => window.matchMedia?.("(min-width: 1021px)").matches ?? true;
  const [sheetOpen, setSheetOpen] = useState(true);
  const autoOpened = useRef<string | null>(null);
  useEffect(() => { if (askId) setSheetOpen(wide()); }, [askId]);
  useEffect(() => {
    if (!askId || !board || autoOpened.current === askId) return;
    if (board.rows.some((r) => r.reservable) || board.reservations.length || board.ask.status !== "open") { autoOpened.current = askId; setSheetOpen(true); }
  }, [askId, board]);

  return (
    <div className={`app${embed ? " embedded" : ""}`}>
      <TopBar compact={!!embed} right={!embed && (overview?.bot
        ? <a className="btn btn-primary btn-sm" href={`https://t.me/${overview.bot}`}><Icon name="send" size={16} />{t("openInTelegram")}</a>
        : demo ? <a className="btn btn-ghost btn-sm hide-xs" href="/demo"><Icon name="store" size={16} />{t("demo")}</a> : null)} />
      <section className={`hero${product ? " slim" : ""}`}>
        <div className="wrap">
          {!product && !embed && <><h1>{t("tagline")}</h1><p className="hero-sub">{t("sub")}</p></>}
          <SearchForm q={q} setQ={setQ} pin={pin} setPin={setPin} busy={busy} locating={locating} onSubmit={submit} onNearMe={nearMe}
            onPick={(o) => { setQ(o.label); go({ id: o.id, ...where() }); }} current={product?.id ?? null} />
          {!product && (
            <div className="chips" aria-label={recent.length ? t("recent") : t("tryThese")}>
              {recent.length > 0 && <span className="chips-label"><Icon name="history" size={16} />{t("recent")}</span>}
              {(recent.length ? recent.map((r) => ({ label: r.label, id: r.id })) : EXAMPLES.map((e) => ({ label: e, id: "" }))).map((c) => (
                <button key={c.label} type="button" className="chip" onClick={() => { setQ(c.label); go(c.id ? { id: c.id, ...where() } : { q: c.label, ...where() }); }}>{c.label}</button>
              ))}
            </div>
          )}
        </div>
      </section>

      <main className="wrap main" id="main">
        {demo && <DemoBanner />}
        {!online && <StateBox icon="wifiOff" title={t("offline")} tone="warn" />}
        {error && <StateBox icon="alert" title={error.text} tone="danger" action={error.retry && <button className="btn btn-ghost btn-sm" onClick={error.retry}><Icon name="refresh" size={16} />{t("retry")}</button>} />}
        {busy && !res && <div className="grid-2"><div className="card pad"><Skeleton lines={4} tall /></div><div className="card pad"><Skeleton lines={5} /></div></div>}

        {res?.stage === "need-medicine" && <Intro near={near} nearError={nearError} />}
        {res?.stage === "not-found" && <StateBox icon="search" title={`${t("notFound")}: “${res.query}”`}>{t("notFoundSub")}</StateBox>}
        {res?.stage === "choose" && (
          <section className="card pad" aria-labelledby="choose-h">
            <h2 id="choose-h">{t("whichOne")}</h2>
            <p className="muted">{t("whichOneSub")}</p>
            <div className="choose-list">{res.options.map((o) => (
              <button key={o.id} className="choose" onClick={() => { setQ(o.label); go({ id: o.id, ...where() }); }}>
                <b>{o.label}</b><span className="muted">{o.composition}</span><ScheduleBadge s={o.schedule} />
              </button>
            ))}</div>
          </section>
        )}
        {res && "product" in res && (
          <div className={`grid-2${busy ? " stale" : ""}`}>
            <MedicineSection p={res.product} prices={res.prices} />
            <div className="col-right">
            {askId && (
              <LiveSheet askId={askId} board={board} error={live.error?.message ?? null} open={sheetOpen} setOpen={setSheetOpen} demo={demo} reload={live.reload}
                onAgain={() => res?.stage === "results" && askPharmacies(res.product, res.place, radius)} />
            )}
            <section className="card where" aria-labelledby="where-h">
              <h2 id="where-h" className="sec-h"><Icon name="pin" />{t("whereToGet")}</h2>
              {res.stage === "need-location"
                ? <StateBox icon="pin" title={res.error ? LOC_ERROR[res.error] : t("addLocation")} tone={res.error ? "warn" : "neutral"} action={<button className="btn btn-primary btn-sm" onClick={nearMe}><Icon name="locate" size={16} />{t("nearMe")}</button>} />
                : <Where r={res} near={near} board={board} askId={askId} asking={asking} askError={askError} radius={radius} setRadius={setRadius}
                    onAsk={(rk) => askPharmacies(res.product, res.place, rk)} />}
            </section>
            </div>
          </div>
        )}
      </main>

      {controls.open && <DemoControls onClose={controls.close} onChanged={() => { runFind(); }} />}
      {!embed && (
        <footer className="site"><div className="wrap">
          <span>{t("notAdvice")} Emergency: <a href="tel:112">112</a> · <a href="tel:108">108</a></span>
          <span><a href="/pharmacy">{t("pharmacistConsole")}</a> · <a href="/demo">{t("demo")}</a> · <a href="/studio">Telegram demo</a> · Map © OpenStreetMap</span>
        </div></footer>
      )}
    </div>
  );
}

/** Medicine input with suggestions as you type (/api/public/resolve), plus pincode and Near me. */
function SearchForm({ q, setQ, pin, setPin, busy, locating, onSubmit, onNearMe, onPick, current }: {
  q: string; setQ: (s: string) => void; pin: string; setPin: (s: string) => void; busy: boolean; locating: boolean;
  onSubmit: (e: FormEvent) => void; onNearMe: () => void; onPick: (o: { id: string; label: string }) => void; current: string | null;
}) {
  const { t } = useT();
  const [opts, setOpts] = useState<{ id: string; label: string; composition: string; schedule: string }[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useRef(false);
  useEffect(() => {
    const s = q.trim();
    if (!typed.current || s.length < 2) { setOpts([]); return; }
    const timer = setTimeout(() => {
      api(`/public/resolve?q=${encodeURIComponent(s)}`).then((r) => {
        const list = r.kind === "exact" ? [r.product] : r.kind === "choose" ? r.options : [];
        setOpts(list.slice(0, 8)); setActive(-1); setOpen(list.length > 0);
      }).catch(() => setOpts([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [q]);
  const pick = (o: { id: string; label: string }) => { typed.current = false; setOpen(false); setOpts([]); onPick(o); };
  const keys = (e: KeyboardEvent) => {
    if (!open || !opts.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % opts.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + opts.length) % opts.length); }
    else if (e.key === "Enter" && active >= 0) { e.preventDefault(); pick(opts[active]); }
    else if (e.key === "Escape") setOpen(false);
  };
  return (
    <form className="search" onSubmit={(e) => { setOpen(false); typed.current = false; onSubmit(e); }} role="search">
      <div className="field med">
        <Icon name="search" />
        <input value={q} onChange={(e) => { typed.current = true; setQ(e.target.value); }} onKeyDown={keys} onFocus={() => opts.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={t("medicinePh")} aria-label={t("medicine")} required autoComplete="off" role="combobox" aria-expanded={open} aria-controls="med-suggest" aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `opt-${opts[active]?.id}` : undefined} />
        {open && (
          <ul className="suggest" id="med-suggest" role="listbox" aria-label="Suggestions">
            {opts.map((o, i) => (
              <li key={o.id} id={`opt-${o.id}`} role="option" aria-selected={i === active} className={o.id === current ? "current" : ""} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>
                <Icon name="pill" size={18} /><span><b>{o.label}</b><small>{o.composition}</small></span>{o.schedule === "rx" && <Badge tone="warn">℞</Badge>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="field pin">
        <Icon name="pin" />
        <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder={t("pincode")} aria-label={t("pincode")} autoComplete="postal-code" />
      </div>
      <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>{busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="search" size={18} />}<span>{t("search")}</span></button>
      <button className="btn btn-ghost btn-lg near" type="button" onClick={onNearMe} disabled={locating}><Icon name="locate" size={18} /><span>{locating ? t("locating") : t("nearMe")}</span></button>
    </form>
  );
}

function Intro({ near, nearError }: { near: Near | null; nearError: boolean }) {
  const { t } = useT();
  const pins = useMemo<MapPin[]>(() => (near?.pharmacies ?? []).map(shopPin), [near]);
  return (
    <>
      {(near || nearError) && (
        <section className="card where" aria-labelledby="near-h">
          <h2 id="near-h" className="sec-h"><Icon name="store" />{t("pharmacies")} · {near?.place.place ?? ""}</h2>
          {nearError ? <StateBox icon="alert" title="Couldn't load pharmacies near you." tone="warn" /> : (
            <>
              <Suspense fallback={<div className="map-box skeleton-map" />}><MapView className="map-box short" pins={pins} you={near!.place} offlineNote={t("mapOffline")} /></Suspense>
              <p className="muted small">{near!.pharmacies.filter((p) => p.open).length} {t("openNow").toLowerCase()} · {near!.pharmacies.length} within {near!.radiusKm} km{near!.demo ? " · demo" : ""}</p>
            </>
          )}
        </section>
      )}
      <div className="features">
        <div className="feature"><span className="feature-ic"><Icon name="radar" size={22} /></span><b>Open now, answered live</b><p className="muted">One request reaches every participating pharmacy open near you. Each pharmacist checks the shelf and answers.</p></div>
        <div className="feature"><span className="feature-ic"><Icon name="tag" size={22} /></span><b>What it should cost</b><p className="muted">The official Jan Aushadhi generic price and the NPPA legal maximum, side by side, each with its source.</p></div>
        <div className="feature"><span className="feature-ic"><Icon name="gov" size={22} /></span><b>Jan Aushadhi Kendras</b><p className="muted">Government generic medicine stores near you, with directions.</p></div>
      </div>
    </>
  );
}

function MedicineSection({ p, prices }: { p: Product; prices: Prices | null }) {
  const { t } = useT();
  const [same, setSame] = useState<{ id: string; label: string }[] | null>(null);
  useEffect(() => { setSame(null); api(`/medicine/${p.id}`).then((m) => setSame(m.sameAs)).catch(() => setSame([])); }, [p.id]);
  return (
    <article className="card medicine" aria-labelledby="med-h">
      <div className="med-top">
        <PackFlip id={p.id} label={p.label} />
        <div className="med-id">
          <ScheduleBadge s={p.schedule} />
          <h2 id="med-h">{p.label}</h2>
          <p className="muted">{p.composition} · {p.form}</p>
          {p.schedule === "rx" && <p className="note"><Icon name="rx" size={16} />Needs a prescription, the generic too. The pharmacist checks it at the counter.</p>}
          {p.schedule === "restricted" && <p className="note danger"><Icon name="shield" size={16} />Habit-forming: MediFast never broadcasts or links it online. Ask a pharmacist with your prescription.</p>}
        </div>
      </div>
      <h3 className="sub-h"><Icon name="tag" size={18} />{t("price")}</h3>
      <PriceCompare prices={prices} form={p.form} />
      {same && same.length > 0 && (
        <>
          <h3 className="sub-h"><Icon name="pill" size={18} />{t("sameComposition")}</h3>
          <ul className="same">{same.slice(0, 8).map((s) => <li key={s.id}><a href={`/?id=${s.id}${location.search.match(/[?&](pin=\d{6})/)?.[1] ? `&${location.search.match(/[?&](pin=\d{6})/)![1]}` : ""}`}>{s.label}<Icon name="chevron" size={16} /></a></li>)}</ul>
          <p className="muted small">Same salt and strength. Brands can differ in fillers; ask your pharmacist before switching.</p>
        </>
      )}
      <AskBox product={p} />
    </article>
  );
}

const shopPin = (s: NearShop): MapPin => ({
  id: `s${s.id}`, lat: s.lat, lng: s.lng, title: s.name, state: s.open ? "open" : "closed",
  popup: popupHtml({ name: s.name, lines: [`${km(s.distanceM)} away`, s.openLabel || (s.open ? "Open now" : "Closed"), s.hours && s.hours !== "24x7" ? `Hours ${s.hours} IST` : ""], demo: s.demo }),
});

type Tab = "pharmacies" | "kendras" | "online";
function Where({ r, near, board, askId, asking, askError, radius, setRadius, onAsk }: {
  r: Extract<Find, { stage: "results" }>; near: Near | null; board: BoardData | null; askId: string | null; asking: boolean; askError: string | null;
  radius: 1 | 2 | 5; setRadius: (r: 1 | 2 | 5) => void; onAsk: (radiusKm: number) => void;
}) {
  const { t } = useT();
  const [tab, setTab] = useState<Tab>("pharmacies");
  const [openOnly, setOpenOnly] = useState(true);
  const [allDay, setAllDay] = useState(false);
  const [view, setView] = useState<"map" | "list">("list");
  const by = Object.fromEntries(r.providers.map((p) => [p.id, p])) as Record<string, Outcome>;
  const net = by.network, ken = by.kendras, onl = by.online, dir = by.directory;
  const kendras: Kendra[] = ken?.status === "ok" ? ken.data.kendras : [];
  const rows = new Map((board?.rows ?? []).map((x) => [x.pharmacy.id, x]));
  const shops = (near?.pharmacies ?? []).filter((s) => s.distanceM <= radius * 1000 && (!openOnly || s.open) && (!allDay || s.allDay));
  const openInRadius = (near?.pharmacies ?? []).filter((s) => s.open && s.distanceM <= radius * 1000).length;
  const place = [r.place.place, r.place.district].filter((x, i, a) => x && a.indexOf(x) === i).join(", ");

  const pins = useMemo<MapPin[]>(() => {
    if (tab === "kendras") return kendras.map((k) => ({ id: `k${k.code}`, lat: k.lat, lng: k.lng, title: k.name, state: "kendra", popup: popupHtml({ name: k.name, lines: [`${km(k.distanceM)} away${k.approx ? " (approx.)" : ""}`, k.address ?? "", "Jan Aushadhi Kendra"], demo: k.demo }) }));
    return shops.map((s) => {
      const row = rows.get(s.id);
      if (!row) return shopPin(s);
      const st = row.answers ? (ANSWER[row.answers[0]]?.state ?? "no") : "pending";
      return { ...shopPin(s), state: st, pulse: !row.answers && board?.ask.status === "open", big: row.state === "chosen" };
    });
  }, [tab, kendras, shops, board]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="where-body">
      <p className="where-place"><Icon name="pin" size={16} />Near <b>{place}</b>{r.place.pincode && ` · ${r.place.pincode}`}</p>
      <Tabs label={t("whereToGet")} value={tab} onChange={setTab} tabs={[
        { id: "pharmacies", label: t("pharmacies"), icon: "store", count: near ? near.pharmacies.filter((s) => s.open).length : undefined },
        { id: "kendras", label: <><span className="hide-sm">{t("kendras")}</span><span className="show-sm">{t("kendrasShort")}</span></>, icon: "gov", count: kendras.length || undefined },
        { id: "online", label: t("online"), icon: "globe" },
      ]} />

      {tab !== "online" && (
        <div className="map-toggle-row">
          {tab === "pharmacies" && (
            <div className="filters" role="group" aria-label="Filters">
              <button type="button" className="chip" aria-pressed={openOnly} onClick={() => setOpenOnly(!openOnly)}><Icon name="clock" size={14} />{t("openNow")}</button>
              <button type="button" className="chip" aria-pressed={allDay} onClick={() => setAllDay(!allDay)}>{t("allDay")}</button>
              {([1, 2, 5] as const).map((d) => <button key={d} type="button" className="chip" aria-pressed={radius === d} onClick={() => setRadius(d)}>{d} km</button>)}
            </div>
          )}
          <div className="view-toggle hide-lg" role="group" aria-label="View">
            <button type="button" className="icon-btn" aria-pressed={view === "list"} onClick={() => setView("list")} aria-label="List"><Icon name="list" size={18} /></button>
            <button type="button" className="icon-btn" aria-pressed={view === "map"} onClick={() => setView("map")} aria-label="Map"><Icon name="map" size={18} /></button>
          </div>
        </div>
      )}

      <div className={`where-split view-${view}`}>
        {tab !== "online" && (
          <div className="where-map">
            <Suspense fallback={<div className="map-box skeleton-map" />}><MapView className="map-box" pins={pins} you={r.place} radiusKm={tab === "pharmacies" ? radius : undefined} offlineNote={t("mapOffline")} /></Suspense>
            <div className="legend" aria-label="Legend">
              {tab === "pharmacies" ? <><span><i className="dot s-open" />{t("openNow")}</span><span><i className="dot s-closed" />Closed</span><span><i className="dot s-have" />{t("available")}</span><span><i className="dot s-pending" />{t("waiting")}</span><span><i className="dot s-no" />{t("notAvailable")}</span></>
                : <span><i className="dot s-kendra" />{t("kendras")}</span>}
            </div>
          </div>
        )}

        <div className="where-list" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === "pharmacies" && (
            <>
              {net?.status !== "ok" ? <StateBox icon="store" title={net && "message" in net ? net.message : t("noPharmacies")} /> : !askId && (
                <div className="ask-now">
                  <p><b>{openInRadius} {openInRadius === 1 ? "pharmacy is" : "pharmacies are"} open now</b> within {radius} km. Ask them all at once; each pharmacist checks the shelf.</p>
                  {askError && <StateBox icon="alert" title={askError} tone="warn" action={radius < 5 ? <button className="btn btn-ghost btn-sm" onClick={() => { setRadius(5); onAsk(5); }}>Try 5 km</button> : undefined} />}
                  <button className="btn btn-primary" onClick={() => onAsk(radius)} disabled={asking || openInRadius === 0}><Icon name="radar" size={18} />{asking ? t("asking") : t("askPharmacies")}</button>
                  {openInRadius === 0 && <p className="muted small">No participating pharmacy is open within {radius} km right now. {radius < 5 && "Try 5 km, or "}see the Kendras and Online tabs.</p>}
                </div>
              )}
              {!near ? <Skeleton lines={4} /> : shops.length === 0 ? <StateBox icon="clock" title={openOnly ? "Nothing open with these filters right now." : "No participating pharmacies here yet."}>{openOnly && <button className="link" onClick={() => setOpenOnly(false)}>Show closed ones too</button>}</StateBox> : (
                <ul className="list">{shops.map((s) => {
                  const row = rows.get(s.id);
                  const a = row?.answers ? ANSWER[row.answers[0]] : null;
                  return (
                    <li key={s.id} className={row && !row.answers ? "pending" : ""}>
                      <span className={`dot s-${a?.state ?? (row ? "pending" : s.open ? "open" : "closed")}`} aria-hidden="true" />
                      <div className="li-main"><b>{s.name}</b><span>{km(s.distanceM)} · {s.openLabel || (s.open ? "Open" : "Closed")}{row?.price != null && ` · quoted ₹${row.price}`}</span></div>
                      <div className="acts">
                        {row ? (a ? <span className={`pill s-${a.state}`}>{t(a.key)}</span> : <span className="pill s-pending">{t("waiting")}</span>) : !s.open && <span className="pill s-closed">Closed</span>}
                        <a className="icon-btn" href={directions(s.lat, s.lng)} target="_blank" rel="noopener noreferrer" aria-label={`${t("directions")} to ${s.name}`}><Icon name="directions" size={18} /></a>
                      </div>
                    </li>
                  );
                })}</ul>
              )}
              {dir?.status === "ok" && (
                <details className="more">
                  <summary>{t("stockUnknown")} ({dir.data.places.length}) · OpenStreetMap</summary>
                  <ul className="list">{(dir.data.places as Place[]).slice(0, 10).map((p) => (
                    <li key={`${p.lat},${p.lng}`}><span className="dot s-closed" aria-hidden="true" /><div className="li-main"><b>{p.name}</b><span>{km(p.distanceM)}{p.hours && ` · ${p.hours}`}</span></div>
                      <div className="acts">{p.phone && <a className="icon-btn" href={`tel:${p.phone}`} aria-label={`${t("call")} ${p.name}`}><Icon name="phone" size={18} /></a>}<a className="icon-btn" href={directions(p.lat, p.lng)} target="_blank" rel="noopener noreferrer" aria-label={`${t("directions")} to ${p.name}`}><Icon name="directions" size={18} /></a></div></li>
                  ))}</ul>
                </details>
              )}
            </>
          )}
          {tab === "kendras" && (
            <>
              {!kendras.length ? <StateBox icon="gov" title={ken && "message" in ken ? ken.message : "No Kendras known nearby."} /> : (
                <ul className="list">{kendras.map((k) => (
                  <li key={k.code}><span className="dot s-kendra" aria-hidden="true" /><div className="li-main"><b>{k.name}</b><span>{km(k.distanceM)}{k.approx && " (approx.)"}{k.address && ` · ${k.address}`}</span></div>
                    <div className="acts">{k.phone && <a className="icon-btn" href={`tel:${k.phone}`} aria-label={`${t("call")} ${k.name}`}><Icon name="phone" size={18} /></a>}<a className="icon-btn" href={directions(k.lat, k.lng)} target="_blank" rel="noopener noreferrer" aria-label={`${t("directions")} to ${k.name}`}><Icon name="directions" size={18} /></a></div></li>
                ))}</ul>
              )}
              <p className="muted small">Kendras sell Jan Aushadhi generics at the official MRP. {kendras.some((k) => k.demo) && "Kendras marked (demo) are fictional. "}Hours vary; call first at night.</p>
            </>
          )}
          {tab === "online" && (
            onl?.status !== "ok" ? <StateBox icon="shield" title={onl && "message" in onl ? onl.message : ""} /> : (
              <>
                <div className="online">{(onl.data.links as Link[]).map((l) => (
                  <a key={l.id} className="online-card" href={l.url} target="_blank" rel={`noopener noreferrer${l.affiliate ? " sponsored" : ""}`}><b>{l.name}<Icon name="chevron" size={16} /></b><span>{l.note}</span>{l.affiliate && <Badge>Affiliate link</Badge>}</a>
                ))}</div>
                <p className="muted small">Opens each platform's own search. Their page shows price, stock and delivery; MediFast doesn't check them.</p>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
}

const CHANNEL: Record<string, "simulated" | "web" | "telegram"> = { simulated: "simulated", web: "web", telegram: "telegram" };

/** The live request: progress, answers as they arrive, reserve in place, then the pickup card. */
function LiveSheet({ askId, board, error, open, setOpen, demo, reload, onAgain }: { askId: string; board: BoardData | null; error: string | null; open: boolean; setOpen: (o: boolean) => void; demo: boolean; reload: () => Promise<void>; onAgain: () => void }) {
  const { t } = useT();
  const now = useNow(1000);
  const [busy, setBusy] = useState<string | null>(null);
  const [actErr, setActErr] = useState<string | null>(null);
  const act = async (k: string, fn: () => Promise<unknown>) => {
    setBusy(k); setActErr(null);
    try { await fn(); await reload(); } catch (e: any) { setActErr(e.message); } finally { setBusy(null); }
  };
  if (!board) return (
    <Sheet label={t("liveTitle")} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} title={<span className="sheet-title"><span className="live-dot" />{t("liveTitle")}</span>}>
      {error ? <StateBox icon="alert" title={error} tone="danger" /> : <Skeleton lines={3} />}
    </Sheet>
  );
  const { ask, counts } = board;
  const isOpen = ask.status === "open";
  const res = board.reservations.find((r) => r.status !== "cancelled") ?? board.reservations[0];
  const answered = board.rows.filter((r) => r.answers);
  const available = answered.filter((r) => r.reservable);
  const progress = counts.asked ? counts.answered / counts.asked : 0;
  const status = res ? t("pickupCode") : isOpen
    ? `${t("checking")} ${counts.asked} · ${counts.answered} ${t("answered")}`
    : ask.status === "expired" ? t("expired") : ask.status === "cancelled" ? t("cancelled") : t("liveTitle");

  return (
    <Sheet label={t("liveTitle")} open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}
      title={<span className="sheet-title">{isOpen && <span className="live-dot" />}<span>{ask.items.map((i) => i.label).join(", ")}</span><small>{status}{isOpen && ` · ${mmss(ask.expires_at - now)}`}</small></span>}
      peek={<div className="meter" aria-hidden="true"><i style={{ width: `${progress * 100}%` }} /></div>}>
      {isOpen && <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={counts.asked} aria-valuenow={counts.answered} aria-label="Pharmacies answered"><i style={{ width: `${progress * 100}%` }} /></div>}
      {actErr && <StateBox icon="alert" title={actErr} tone="danger" />}
      {res ? <PickupCard res={res} board={board} busy={busy} act={act} /> : (
        <>
          {!isOpen && ask.status !== "reserved" && <StateBox icon="clock" title={ask.status === "expired" ? t("expired") : t("cancelled")} action={<button className="btn btn-primary btn-sm" onClick={onAgain}><Icon name="refresh" size={16} />{t("askPharmacies")}</button>} />}
          {isOpen && counts.waiting === 0 && !available.length && <StateBox icon="info" title={t("nobodyHas")} />}
          <ul className="answers" aria-live="polite">{board.rows.map((r) => {
            const a = r.answers ? ANSWER[r.answers[0]] : null;
            const ch = r.channel ? CHANNEL[r.channel] : null;
            return (
              <li key={r.recipientId} className={a ? "in" : "pending"}>
                <span className={`dot s-${a?.state ?? "pending"}`} aria-hidden="true" />
                <div className="li-main">
                  <b>{r.pharmacy.name}</b>
                  <span>{km(r.distanceM)}{r.pharmacy.openLabel && ` · ${r.pharmacy.openLabel}`}{r.price != null && ` · quoted ₹${r.price}`}{r.responseMs != null && ` · ${Math.max(1, Math.round(r.responseMs / 1000))}s`}</span>
                  {ch && <span className="via">{t("via")} {t(ch)}</span>}
                </div>
                <div className="acts">
                  {a ? <span className={`pill s-${a.state}`}>{t(a.key)}</span> : <span className="pill s-pending"><span className="spinner sm" aria-hidden="true" />{t("waiting")}</span>}
                  {isOpen && r.reservable && <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => act(`r${r.recipientId}`, () => api(`/asks/${ask.id}/reserve`, { recipientId: r.recipientId }))}>{busy === `r${r.recipientId}` ? t("reserving") : t("reserve")}</button>}
                </div>
              </li>
            );
          })}</ul>
          {isOpen && <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => act("cancel", () => api(`/asks/${ask.id}/cancel`, {}))}>{t("cancel")}</button>}
          <p className="muted small">{board.rows.some((r) => r.alt > 0) && "“Other brand” means a same-composition brand; nothing is swapped without you. "}{ask.items.some((i) => i.schedule === "rx") && "℞ The pharmacist checks your prescription. "}{demo && "Demo: these pharmacies are fictional and most replies are simulated."}</p>
        </>
      )}
    </Sheet>
  );
}

function PickupCard({ res, board, busy, act }: { res: BoardData["reservations"][number]; board: BoardData; busy: string | null; act: (k: string, fn: () => Promise<unknown>) => void }) {
  const { t } = useT();
  const row = board.rows.find((r) => r.recipientId === res.recipient_id);
  const steps = ["held", "ready", "collected"] as const;
  const at = steps.indexOf(res.status as "held");
  const active = res.status === "held" || res.status === "ready";
  const rx = board.ask.items.some((i) => i.schedule === "rx");
  return (
    <div className={`pickup${res.status === "ready" ? " ready" : ""}`}>
      <div className="pickup-head"><span className="eyebrow">{t("pickupCode")}</span><b className="code" aria-label={`Pickup code ${res.code.split("").join(" ")}`}>{res.code}</b></div>
      <ol className="steps-line" aria-label="Status">
        {at >= 0 ? steps.map((s, i) => <li key={s} className={i <= at ? "on" : ""} aria-current={i === at ? "step" : undefined}>{t(s === "held" ? "setAside" : s)}</li>) : <li className="on">{res.status}</li>}
      </ol>
      {row && (
        <div className="pickup-shop">
          <b>{row.pharmacy.name}</b>
          <span className="muted">{row.pharmacy.address}, {row.pharmacy.area} · {km(row.distanceM)}{row.pharmacy.demo ? " · fictional" : ""}</span>
        </div>
      )}
      <ul className="pickup-items">{res.items.map((it) => <li key={it.index}><Icon name={it.when === "now" ? "check" : "clock"} size={16} />{board.ask.items[it.index]?.label}: {it.when === "now" ? "now" : "tomorrow"}</li>)}</ul>
      {active && <p className="muted small">{t("heldUntil")} {clock(res.hold_until)}. {t("payAtCounter")} {rx && t("bringRx")}</p>}
      <div className="pickup-acts">
        {row && <a className="btn btn-primary" href={directions(row.pharmacy.lat, row.pharmacy.lng)} target="_blank" rel="noopener noreferrer"><Icon name="directions" size={18} />{t("directions")}</a>}
        {row && <a className="btn btn-ghost" href={`tel:${row.pharmacy.phone}`}><Icon name="phone" size={18} />{t("call")}</a>}
        {active && <button className="btn btn-ghost" disabled={!!busy} onClick={() => confirm(`${t("cancelReservation")}?`) && act(`c${res.id}`, () => api(`/reservations/${res.id}/cancel`, {}))}><Icon name="x" size={18} />{t("cancel")}</button>}
      </div>
    </div>
  );
}

function AskBox({ product }: { product: Product }) {
  const { t } = useT();
  const [q, setQ] = useState("");
  const [a, setA] = useState<{ answer: string; citations: { n: number; title: string; source: string }[]; mode: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ask = async (e: FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true); setErr(null);
    try { setA(await api(`/public/ask?q=${encodeURIComponent(q)}`)); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="askbox" aria-labelledby="ask-h">
      <h3 className="sub-h" id="ask-h"><Icon name="sparkle" size={18} />{t("askAbout")} {product.brand}</h3>
      <form onSubmit={ask}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`e.g. Is ${product.brand} the same as its generic?`} aria-label={`Question about ${product.brand}`} />
        <button className="btn btn-ghost" disabled={busy}>{busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="send" size={16} />}Ask</button>
      </form>
      {err && <p className="err-text">{err}</p>}
      {a && (
        <div className={`answer ${a.mode}`} aria-live="polite">
          <p>{a.answer}</p>
          {a.citations.length > 0 && <ol>{a.citations.map((c) => <li key={c.n} value={c.n}>{c.title} <span className="muted">· {c.source}</span></li>)}</ol>}
          <p className="muted small">Answers come only from our sources. Not medical advice.</p>
        </div>
      )}
    </section>
  );
}
