import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError, ensureWebSession, resetWebSession } from "../api.ts";
import { SiteNav } from "../components/SiteNav.tsx";
import { km, useLive } from "../hooks.ts";

const MapView = lazy(() => import("../components/MapView.tsx").then((m) => ({ default: m.MapView })));

type Product = { id: string; label: string; brand: string; composition: string; form: string; schedule: "otc" | "rx" | "restricted"; unit: string; generic: boolean };
type PinPlace = { pincode: string; place: string; district: string | null; state: string | null; lat: number; lng: number; source: string };
type Verification = "pharmacist-confirms" | "location-only" | "not-checked";
type Outcome<T> = { id: string; verification: Verification } & ({ status: "ok"; data: T } | { status: "empty" | "unavailable" | "skipped"; message: string });
type Network = { partners: number; nearestM: number | null; radiusKm: number; canAsk: boolean };
type Overview = { demo: boolean; bot: { username: string | null } };
type Place = { name: string; lat: number; lng: number; distanceM: number; phone: string | null; hours: string | null; address: string | null; osmUrl: string };
type Directory = { places: Place[]; radiusKm: number; source: string };
type Link = { id: string; name: string; url: string; type: "pharmacy" | "quick-commerce"; note: string; affiliate: boolean };
type FindResponse =
  | { stage: "need-medicine" }
  | { stage: "not-found"; query: string }
  | { stage: "choose"; query: string; reason: string; options: Product[] }
  | { stage: "need-location"; product: Product; error?: "invalid" | "not-found" | "unavailable" }
  | { stage: "results"; product: Product; place: PinPlace; providers: Outcome<any>[]; tookMs: number };

const PIN_KEY = "medifast.pincode";
const savedPin = () => { try { return localStorage.getItem(PIN_KEY) ?? ""; } catch { return ""; } };
const EXAMPLES = ["Dolo 650", "Thyronorm 50", "Pan 40", "Azithral 500", "Montair LC"];
const LOC_ERROR = {
  invalid: "That doesn’t look like a pincode. Indian pincodes have 6 digits and don’t start with 0.",
  "not-found": "We couldn’t find that pincode. Check it, or try a neighbouring one.",
  unavailable: "We couldn’t look up that pincode right now. Please try again in a minute.",
};
const REASON: Record<string, string> = {
  variants: "This medicine comes in more than one strength or form.",
  ingredient: "Several medicines contain this.",
  fuzzy: "We’re not sure which one you meant.",
  "no-such-variant": "We don’t know that exact strength. These are the ones we know.",
};
const BADGE: Record<Verification, { text: string; cls: string; title: string }> = {
  "pharmacist-confirms": { text: "Pharmacist confirms", cls: "s-have", title: "A pharmacist answers your specific request. Nothing is shown until they do." },
  "location-only": { text: "Stock unknown", cls: "s-tomorrow", title: "We know these shops exist here. We don’t know what they have." },
  "not-checked": { text: "Not checked by MediFast", cls: "s-pending", title: "We open the platform’s own search. Availability, price and delivery are shown by them." },
};

export const Rx = ({ schedule }: { schedule: string }) =>
  schedule === "rx" ? <span className="pill s-tomorrow" title="Prescription medicine">℞ Prescription</span> : schedule === "restricted" ? <span className="pill s-no">Habit-forming · ℞</span> : <span className="pill s-have">Over the counter</span>;

function Tier({ n, title, outcome, children }: { n: number; title: string; outcome?: Outcome<any>; children: React.ReactNode }) {
  const b = outcome && BADGE[outcome.verification];
  return (
    <section className="tier card" aria-labelledby={`tier-${n}`}>
      <header>
        <span className="tier-n">{n}</span>
        <h2 id={`tier-${n}`}>{title}</h2>
        {b && <span className={`pill ${b.cls}`} title={b.title}>{b.text}</span>}
      </header>
      {outcome && outcome.status !== "ok" ? <p className={`tier-msg ${outcome.status}`}>{outcome.message}</p> : children}
    </section>
  );
}

export default function Find() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [pin, setPin] = useState((params.get("pin") ?? (params.get("lat") ? "" : savedPin())).replace(/\D/g, "").slice(0, 6));
  const [res, setRes] = useState<FindResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bot, setBot] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [radius, setRadius] = useState(2);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askId, setAskId] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  const [locating, setLocating] = useState(false);

  const key = ["q", "id", "pin", "lat", "lng"].map((k) => params.get(k) ?? "").join("|");
  useEffect(() => { api<Overview>("/public/overview").then((o) => { setBot(o.bot?.username ?? null); setDemo(!!o.demo); }).catch(() => {}); }, []);
  useEffect(() => {
    const p = params;
    setAskId(null);
    setAsking(false);
    if (!p.get("q") && !p.get("id")) { setRes({ stage: "need-medicine" }); return; }
    setBusy(true);
    setError(null);
    const qs = new URLSearchParams();
    for (const k of ["q", "id", "pin", "lat", "lng"]) if (p.get(k)) qs.set(k, p.get(k)!);
    api<FindResponse>(`/find?${qs}`)
      .then((r) => {
        setRes(r);
        if (r.stage === "results") {
          if (r.place.pincode) try { localStorage.setItem(PIN_KEY, r.place.pincode); } catch {}
          const net = r.providers.find((x) => x.id === "network");
          setRadius(net?.status === "ok" ? net.data.radiusKm : 2);
        }
      })
      .catch((e) => setError(e instanceof ApiError && e.status === 429 ? "Too many searches from this connection. Please wait a minute." : "Search failed. Please try again."))
      .finally(() => setBusy(false));
  }, [key]);

  const product = res && "product" in res ? res.product : null;
  useEffect(() => { document.title = product ? `Where to get ${product.label} · MediFast` : "Find a medicine · MediFast"; }, [product]);

  const here = params.get("lat") && params.get("lng") ? { lat: params.get("lat")!, lng: params.get("lng")! } : null;
  const go = (next: { q?: string; id?: string; pin?: string; lat?: string; lng?: string }) => {
    const p = new URLSearchParams();
    if (next.id) p.set("id", next.id); else if (next.q) p.set("q", next.q);
    if (next.lat && next.lng) { p.set("lat", next.lat); p.set("lng", next.lng); } else if (next.pin) p.set("pin", next.pin);
    setParams(p);
  };
  const medicine = () => {
    const sameMedicine = product && (q.trim() === product.label || q.trim() === product.brand);
    return sameMedicine ? { id: product.id } : { q: q.trim() };
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    go({ ...medicine(), pin: pin.trim() });
  };
  const choose = (p: Product) => { setQ(p.label); go({ id: p.id, pin: pin.trim(), ...(here && !pin ? here : {}) }); };
  const useMyLocation = () => {
    if (!navigator.geolocation) return setError("Your browser can't share location. Type your pincode instead.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); setPin(""); go({ ...medicine(), lat: pos.coords.latitude.toFixed(4), lng: pos.coords.longitude.toFixed(4) }); },
      () => { setLocating(false); setError("Location wasn't shared. Type your pincode instead."); },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };

  // In the demo, the search starts by itself, so typing a medicine immediately "searches".
  useEffect(() => {
    if (!demo || askId || asking || res?.stage !== "results") return;
    if (res.providers.some((x) => x.id === "network" && x.status === "ok")) askNearby(res.product, res.place);
  }, [demo, res]);

  async function askNearby(p: Product, place: PinPlace) {
    setAsking(true);
    setAskError(null);
    const where = place.pincode ? { pin: place.pincode } : { lat: place.lat, lng: place.lng };
    const send = () => api<{ askId: string }>("/web/asks", { items: [{ productId: p.id, qty }], ...where, radiusKm: radius });
    try {
      await ensureWebSession();
      let r: { askId: string };
      try { r = await send(); } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        resetWebSession(); // stale token (e.g. the server's data was reset): start a fresh session once
        await ensureWebSession();
        r = await send();
      }
      setAskId(r.askId);
    } catch (e: any) {
      setAskError(e.message);
    } finally {
      setAsking(false);
    }
  }

  return (
    <>
      <SiteNav bot={bot} current="find" />
      <header className="kb-hero find-hero">
        <div className="wrap">
          <span className="eyebrow" style={{ color: "#3ee59a" }}>Late-night medicine finder</span>
          <h1>Need a medicine right now?</h1>
          <p className="lead">Type the medicine. We ask the pharmacies near you that are open now, and show who has it.</p>
          <form className="find-form" onSubmit={submit} role="search">
            <label><span>Medicine</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Brand and strength, e.g. Dolo 650" autoComplete="off" required />
            </label>
            <label className="pin"><span>Pincode</span>
              <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="302021" autoComplete="postal-code" />
            </label>
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Finding…" : "Find"}</button>
          </form>
          <button type="button" className="btn btn-light btn-sm locate" onClick={useMyLocation} disabled={locating}>{locating ? "Finding you…" : "📍 Use my location instead"}</button>
          <p className="sos">Emergency, such as chest pain, breathing trouble, an overdose or unconsciousness? Call <a href="tel:112">112</a> or <a href="tel:108">108</a> now. Don't wait for a medicine.</p>
        </div>
      </header>

      <main className="wrap find">
        {error && <div className="err" role="alert">{error}</div>}
        {busy && !res && <p className="hint">Looking…</p>}

        {res?.stage === "need-medicine" && (
          <div className="find-empty">
            <p>Type a medicine with its strength, and your pincode. You’ll see participating pharmacies that can confirm stock, mapped chemists around you, and online pharmacies. You choose where to buy.</p>
            <div className="kb-examples">{EXAMPLES.map((e) => <button key={e} className="chip" onClick={() => { setQ(e); go({ q: e, pin }); }}>{e}</button>)}</div>
          </div>
        )}

        {res?.stage === "not-found" && (
          <div className="find-empty">
            <h2>We don’t know “{res.query}” yet</h2>
            <p>Check the spelling, or search by the salt name in <a href={`/medicines?q=${encodeURIComponent(res.query)}`}>Medicines</a>. Our catalog is small and growing; we never guess a medicine we don’t know.</p>
          </div>
        )}

        {res?.stage === "choose" && (
          <div className="find-choose">
            <h2>Which one exactly?</h2>
            <p className="hint">{REASON[res.reason] ?? "Several products match."} Strength and form matter, so we never pick for you.</p>
            <div className="choose-list">
              {res.options.map((o) => (
                <button key={o.id} className="card choose" onClick={() => choose(o)}>
                  <b>{o.label}</b><span>{o.composition}</span><Rx schedule={o.schedule} />
                </button>
              ))}
            </div>
          </div>
        )}

        {res?.stage === "need-location" && (
          <div className="find-choose">
            <ProductHead p={res.product} />
            <p className={res.error ? "err" : "hint"} style={{ marginTop: 16 }}>{res.error ? LOC_ERROR[res.error] : "Add your 6-digit pincode above to see where you can get it."}</p>
          </div>
        )}

        {res?.stage === "results" && (
          <Results r={res} bot={bot} qty={qty} setQty={setQty} radius={radius} setRadius={setRadius} asking={asking} askError={askError} askId={askId} demo={demo} onAsk={() => askNearby(res.product, res.place)} />
        )}
      </main>

      <footer className="site"><div className="wrap">
        <span>MediFast doesn’t sell medicines, and never shows stock or prices we haven’t been told by a pharmacist or the platform itself.</span>
        <span>Map data © OpenStreetMap contributors</span>
      </div></footer>
    </>
  );
}

function ProductHead({ p }: { p: Product }) {
  return (
    <div className="find-product">
      <div>
        <h2>{p.label}</h2>
        <p>{p.composition} · {p.form}</p>
      </div>
      <div className="find-tags"><Rx schedule={p.schedule} /><a className="chip" href={`/medicines?q=${encodeURIComponent(p.brand)}`}>About this medicine</a></div>
    </div>
  );
}

function Results({ r, bot, qty, setQty, radius, setRadius, asking, askError, askId, demo, onAsk }: {
  r: Extract<FindResponse, { stage: "results" }>; bot: string | null; qty: number; setQty: (n: number) => void; radius: number; setRadius: (n: number) => void; asking: boolean; askError: string | null; askId: string | null; demo: boolean; onAsk: () => void;
}) {
  const by = Object.fromEntries(r.providers.map((p) => [p.id, p])) as Record<string, Outcome<any>>;
  const net = by.network as Outcome<Network> | undefined;
  const dir = by.directory as Outcome<Directory> | undefined;
  const online = by.online as Outcome<{ links: Link[] }> | undefined;
  const places = dir?.status === "ok" ? dir.data.places : [];
  const pins = useMemo(() => places.map((p, i) => ({ id: i, lat: p.lat, lng: p.lng, state: "pending", title: p.name, label: `${p.name} · ${km(p.distanceM)}` })), [places]);
  const where = [r.place.place, r.place.district, r.place.state].filter((x, i, a) => x && a.indexOf(x) === i).join(", ");
  const rx = r.product.schedule !== "otc";
  const affiliates = online?.status === "ok" && online.data.links.some((l) => l.affiliate);

  return (
    <>
      <ProductHead p={r.product} />
      <p className="find-where">📍 Around <b>{where}</b>{r.place.pincode && <> · {r.place.pincode}</>} <span title={r.place.source}>({r.place.pincode ? (/approximate|Demo/i.test(r.place.source) ? "approximate location" : "India Post") : "from your device"})</span></p>
      {rx && <p className="find-rx">℞ This is a prescription medicine. Every option below will ask for your prescription; the pharmacist decides at handover.</p>}

      <div className="tiers">
        <Tier n={1} title="Pharmacies open near you" outcome={net}>
          {net?.status === "ok" && askId && <LiveSearch askId={askId} demo={demo} />}
          {net?.status === "ok" && !askId && asking && <div className="live-search"><div className="scan"><i /><span>Sending your request to {net.data.partners} pharmacies open now…</span></div></div>}
          {net?.status === "ok" && !askId && !asking && (
            <>
              <p className="tier-lead"><b>{net.data.partners} participating {net.data.partners === 1 ? "pharmacy is" : "pharmacies are"} open now</b> within {net.data.radiusKm} km{net.data.nearestM != null && <>, nearest about {km(net.data.nearestM)}</>}. Send one request; each pharmacist checks the shelf and taps an answer. Usually within minutes.</p>
              <div className="ask-row">
                <label>Quantity <select value={qty} onChange={(e) => setQty(Number(e.target.value))}>{[1, 2, 3, 4, 5, 10].map((n) => <option key={n} value={n}>{n} × {r.product.unit}</option>)}</select></label>
                <label>Within <select value={radius} onChange={(e) => setRadius(Number(e.target.value))}>{[1, 2, 5].map((n) => <option key={n} value={n}>{n} km</option>)}</select></label>
                <button className="btn btn-primary" onClick={onAsk} disabled={asking}>{asking ? "Sending…" : "Ask them now"}</button>
              </div>
              {askError && <p className="err" role="alert">{askError}</p>}
              <p className="fine-print">No sign-up. Pharmacies see the medicine and your rough distance, not who you are. {bot && <>Prefer Telegram? <a href={`https://t.me/${bot}?start=add_${r.product.id}`}>Ask from the MediFast bot</a>.</>}</p>
            </>
          )}
        </Tier>

        <Tier n={2} title="Pharmacies on the map" outcome={dir}>
          {dir?.status === "ok" && (
            <>
              <p className="tier-lead">{places.length} {places.length === 1 ? "pharmacy is" : "pharmacies are"} mapped within {dir.data.radiusKm} km. We don’t know what they stock: call before you go.</p>
              <div className="dir">
                <Suspense fallback={<div className="dir-map" />}><MapView className="dir-map" pins={pins} you={r.place} /></Suspense>
                <ol className="dir-list">
                  {places.map((p) => (
                    <li key={p.osmUrl}>
                      <div><b>{p.name}</b><span>{km(p.distanceM)}{p.address && ` · ${p.address}`}</span>{p.hours && <span className="hours">🕘 {p.hours}</span>}</div>
                      <div className="dir-actions">
                        {p.phone && <a className="btn btn-ghost btn-sm" href={`tel:${p.phone.split(/[;,]/)[0].replace(/[^\d+]/g, "")}`}>Call</a>}
                        <a className="btn btn-ghost btn-sm" href={`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`} target="_blank" rel="noopener noreferrer">Directions</a>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
              <p className="fine-print">Listings from {dir.data.source}. Missing a shop? Anyone can add it on <a href="https://www.openstreetmap.org" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>.</p>
            </>
          )}
        </Tier>

        <Tier n={3} title="Buy online" outcome={online}>
          {online?.status === "ok" && (
            <>
              <p className="tier-lead">Opens each platform’s own search for <b>{r.product.brand.replace(/\s*\(generic\)/i, "")}</b>. Their page shows whether they deliver to {r.place.pincode || "your area"}, the price and the delivery time. We don’t check any of it.</p>
              <div className="online">
                {online.data.links.map((l) => (
                  <a key={l.id} className={`card online-card ${l.type}`} href={l.url} target="_blank" rel={`noopener noreferrer${l.affiliate ? " sponsored" : ""}`}>
                    <b>{l.name} ↗</b>
                    <span className="online-type">{l.type === "quick-commerce" ? "Quick commerce · fallback" : "Online pharmacy"}{l.affiliate && " · affiliate link"}</span>
                    <span>{l.note}</span>
                  </a>
                ))}
              </div>
              {affiliates && <p className="fine-print">Links marked “affiliate link” may earn MediFast a small commission at no cost to you. It never changes the order of this page.</p>}
            </>
          )}
        </Tier>
      </div>
      <p className="fine-print" style={{ marginTop: 18 }}>Answered in {(r.tookMs / 1000).toFixed(1)} s. Sources that fail are shown as unavailable; nothing is filled in.</p>
    </>
  );
}


const STATUS: Record<string, [string, string]> = {
  have: ["✅ Available", "s-have"], tomorrow: ["⏳ By tomorrow", "s-tomorrow"], alt: ["🔁 Other brand", "s-alt"], no: ["❌ Not available", "s-no"],
};

/** The request, answered live: pharmacies reply one by one, available ones float to the top. */
function LiveSearch({ askId, demo }: { askId: string; demo: boolean }) {
  const { data: b, error } = useLive<any>(`/asks/${askId}`);
  if (error) return <p className="err">{error}</p>;
  if (!b) return <div className="live-search"><div className="scan"><i /><span>Connecting…</span></div></div>;
  const rows = b.rows as any[];
  const waiting = b.counts.waiting > 0 && b.ask.status === "open";
  const available = rows.filter((x) => x.answers?.[0] === "have");
  return (
    <div className="live-search">
      <div className={`scan ${waiting ? "" : "done"}`}>
        <i />
        <span>{waiting
          ? <>Checking <b>{b.counts.asked}</b> pharmacies open now… {b.counts.answered} answered</>
          : available.length ? <><b>Available at {available.length} {available.length === 1 ? "pharmacy" : "pharmacies"}</b> near you</> : <>No pharmacy nearby has it right now. Try the map and online options below.</>}</span>
      </div>
      <ol className="live-rows">
        {rows.map((x) => {
          const st = x.answers ? STATUS[x.answers[0]] : null;
          return (
            <li key={x.recipientId} className={st ? "answered" : "pending"}>
              <div>
                <b>{x.pharmacy.name}</b>
                <span>{km(x.distanceM)}{x.pharmacy.openLabel && ` · ${x.pharmacy.openLabel}`}{x.responseMs != null && ` · replied in ${Math.max(1, Math.round(x.responseMs / 1000))}s`}</span>
              </div>
              {st ? <span className={`pill ${st[1]}`}>{st[0]}</span> : <span className="pill s-pending">Checking…</span>}
              {x.answers?.[0] === "have" && (
                <div className="dir-actions">
                  <a className="btn btn-ghost btn-sm" href={`tel:${x.pharmacy.phone}`}>Call</a>
                  <a className="btn btn-ghost btn-sm" href={`https://www.google.com/maps/dir/?api=1&destination=${x.pharmacy.lat},${x.pharmacy.lng}`} target="_blank" rel="noopener noreferrer">Directions</a>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="ask-row">
        {available.length > 0 && <a className="btn btn-primary" href={`/app/ask/${askId}`}>Reserve and get a pickup code</a>}
        <a className="btn btn-ghost" href={`/app/ask/${askId}`}>Open live map</a>
      </div>
      <p className="fine-print">Each answer comes from that pharmacist. {demo && "Demo: these pharmacies are fictional and their replies are simulated. "}Keep this page open; answers appear as they arrive.</p>
    </div>
  );
}
