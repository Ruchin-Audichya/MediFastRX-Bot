// The one web page: search a medicine, see what it should cost, and where to get it near you,
// on a map. Pharmacies that are open now answer live; Jan Aushadhi Kendras and online options
// sit alongside. Works the same inside Telegram (Mini App) and in a browser.
import { Suspense, lazy, useEffect, useMemo, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError, ensureWebSession, resetWebSession } from "../api.ts";
import { Logo } from "../components/Logo.tsx";
import { km, useLive } from "../hooks.ts";

const MapView = lazy(() => import("../components/MapView.tsx").then((m) => ({ default: m.MapView })));

type Product = { id: string; label: string; brand: string; composition: string; form: string; schedule: "otc" | "rx" | "restricted"; unit: string; generic: boolean };
type PinPlace = { pincode: string; place: string; district: string | null; state: string | null; lat: number; lng: number; source: string };
type Prices = {
  generic: { code: string; name: string; pack: string; packSize: number | null; mrp: number; perUnit: number | null; source: string } | null;
  ceiling: { perUnit: number; unitText: string; so: string; source: string; effectiveFrom: string } | null;
  quoted: { n: number; min: number; median: number; max: number; days: number } | null;
  comparison: { genericPerUnit: number; ceilingPerUnit: number; savePct: number } | null;
};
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
type Answer = { answer: string; citations: { n: number; title: string; source: string }[]; mode: string };

const PIN_KEY = "medifast.pincode";
const savedPin = () => { try { return localStorage.getItem(PIN_KEY) ?? ""; } catch { return ""; } };
const EXAMPLES = ["Dolo 650", "Telma 40", "Pan 40", "Azithral 500", "Glycomet 500", "Thyronorm 50"];
const LOC_ERROR = {
  invalid: "That doesn't look like a pincode: 6 digits, not starting with 0.",
  "not-found": "We couldn't find that pincode. Try a neighbouring one, or use your location.",
  unavailable: "We couldn't look up that pincode right now. Try again, or use your location.",
};
const rs = (n: number) => `₹${n % 1 ? n.toFixed(2) : n}`;
const maps = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
const STATUS: Record<string, [string, string]> = {
  have: ["Available", "s-have"], tomorrow: ["By tomorrow", "s-tomorrow"], alt: ["Other brand", "s-alt"], no: ["Not available", "s-no"],
};
const Rx = ({ s }: { s: string }) =>
  s === "rx" ? <span className="pill s-tomorrow">℞ Prescription</span> : s === "restricted" ? <span className="pill s-no">Habit-forming</span> : <span className="pill s-have">Over the counter</span>;

export default function Home() {
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [pin, setPin] = useState((params.get("pin") ?? (params.get("lat") ? "" : savedPin())).replace(/\D/g, "").slice(0, 6));
  const [res, setRes] = useState<Find | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bot, setBot] = useState<string | null>(null);
  const [demo, setDemo] = useState(false);
  const [askId, setAskId] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [locating, setLocating] = useState(false);
  const [tab, setTab] = useState<"pharmacies" | "kendras" | "online">("pharmacies");

  const key = ["q", "id", "pin", "lat", "lng"].map((k) => params.get(k) ?? "").join("|");
  useEffect(() => { api("/public/overview").then((o) => { setBot(o.bot?.username ?? null); setDemo(!!o.demo); }).catch(() => {}); }, []);
  useEffect(() => {
    setAskId(null); setAsking(false); setError(null); setTab("pharmacies");
    if (!params.get("q") && !params.get("id")) { setRes({ stage: "need-medicine" }); return; }
    setBusy(true);
    const qs = new URLSearchParams();
    for (const k of ["q", "id", "pin", "lat", "lng"]) if (params.get(k)) qs.set(k, params.get(k)!);
    api<Find>(`/find?${qs}`)
      .then((r) => { setRes(r); if (r.stage === "results" && r.place.pincode) try { localStorage.setItem(PIN_KEY, r.place.pincode); } catch {} })
      .catch((e) => setError(e instanceof ApiError && e.status === 429 ? "Too many searches. Please wait a minute." : "Search failed. Please try again."))
      .finally(() => setBusy(false));
  }, [key]);

  const product = res && "product" in res ? res.product : null;
  useEffect(() => { document.title = product ? `${product.label}: price and where to get it · MediFast` : "MediFast: find a medicine near you"; }, [product]);

  const here = params.get("lat") && params.get("lng") ? { lat: params.get("lat")!, lng: params.get("lng")! } : null;
  const go = (n: { q?: string; id?: string; pin?: string; lat?: string; lng?: string }) => {
    const p = new URLSearchParams();
    if (n.id) p.set("id", n.id); else if (n.q) p.set("q", n.q);
    if (n.lat && n.lng) { p.set("lat", n.lat); p.set("lng", n.lng); } else if (n.pin) p.set("pin", n.pin);
    setParams(p);
  };
  const medicine = () => (product && (q.trim() === product.label || q.trim() === product.brand) ? { id: product.id } : { q: q.trim() });
  const where = () => (pin ? { pin } : here ?? {});
  const submit = (e: FormEvent) => { e.preventDefault(); go({ ...medicine(), ...where() }); };
  const nearMe = () => {
    if (!navigator.geolocation) return setError("Your browser can't share location. Type your pincode instead.");
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setLocating(false); setPin(""); go({ ...medicine(), lat: pos.coords.latitude.toFixed(4), lng: pos.coords.longitude.toFixed(4) }); },
      () => { setLocating(false); setError("Location wasn't shared. Type your pincode instead."); },
      { timeout: 10_000, maximumAge: 300_000 },
    );
  };

  async function askPharmacies(p: Product, place: PinPlace) {
    setAsking(true);
    const body = { items: [{ productId: p.id, qty: 1 }], ...(place.pincode ? { pin: place.pincode } : { lat: place.lat, lng: place.lng }), radiusKm: 2 };
    try {
      await ensureWebSession();
      let r: { askId: string };
      try { r = await api("/web/asks", body); } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        resetWebSession(); await ensureWebSession(); r = await api("/web/asks", body);
      }
      setAskId(r.askId);
    } catch (e: any) { setError(e.message); } finally { setAsking(false); }
  }
  // In the demo the search starts by itself, so typing a medicine immediately "searches".
  useEffect(() => {
    if (!demo || askId || asking || res?.stage !== "results") return;
    if (res.providers.some((x) => x.id === "network" && x.status === "ok")) askPharmacies(res.product, res.place);
  }, [demo, res]);

  return (
    <div className="home">
      <header className="home-top">
        <div className="wrap home-bar">
          <Logo />
          {bot ? <a className="btn btn-primary btn-sm" href={`https://t.me/${bot}`}>Open in Telegram</a> : <a className="btn btn-light btn-sm" href="/studio">Telegram demo</a>}
        </div>
        <div className="wrap">
          <h1>Find your medicine near you.</h1>
          <p className="home-sub">Pharmacies open now answer live. See the official generic price and the nearest Jan Aushadhi Kendra.</p>
          <form className="home-search" onSubmit={submit} role="search">
            <input className="med" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Medicine, e.g. Dolo 650" aria-label="Medicine name" required />
            <input className="pin" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="Pincode" aria-label="Pincode" autoComplete="postal-code" />
            <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "…" : "Search"}</button>
            <button className="btn btn-light near" type="button" onClick={nearMe} disabled={locating}>{locating ? "Locating…" : "📍 Near me"}</button>
          </form>
          {!product && <div className="chips">{EXAMPLES.map((e) => <button key={e} className="chip" onClick={() => { setQ(e); go({ q: e, ...where() }); }}>{e}</button>)}</div>}
        </div>
      </header>

      <main className="wrap home-main">
        {error && <div className="err" role="alert">{error}</div>}
        {res?.stage === "need-medicine" && <Intro />}
        {res?.stage === "not-found" && <div className="card pad"><h2>We don't know “{res.query}” yet</h2><p className="muted">Check the spelling or try the salt name (e.g. paracetamol). We never guess a medicine.</p></div>}
        {res?.stage === "choose" && (
          <div className="card pad">
            <h2>Which one exactly?</h2>
            <p className="muted">Strength and form matter, so we never pick for you.</p>
            <div className="choose-list">{res.options.map((o) => (
              <button key={o.id} className="card choose" onClick={() => { setQ(o.label); go({ id: o.id, ...where() }); }}><b>{o.label}</b><span>{o.composition}</span><Rx s={o.schedule} /></button>
            ))}</div>
          </div>
        )}
        {res && "product" in res && (
          <div className="home-grid">
            <section className="home-left">
              <MedicineCard p={res.product} prices={res.prices} />
              {res.stage === "need-location" && <div className="card pad"><p className={res.error ? "err" : "muted"}>{res.error ? LOC_ERROR[res.error] : "Add your pincode or tap 📍 Near me to see pharmacies and Kendras around you."}</p></div>}
              {res.stage === "results" && (
                <Results r={res} askId={askId} asking={asking} demo={demo} tab={tab} setTab={setTab} onAsk={() => askPharmacies(res.product, res.place)} />
              )}
              <AskBox product={res.product} />
            </section>
            {res.stage === "results" && <MapPane r={res} askId={askId} />}
          </div>
        )}
      </main>
      <footer className="site"><div className="wrap">
        <span>MediFast doesn't sell medicines. Prices come from official lists (PMBJP, NPPA) or a pharmacist's own quote. Emergency: call <a href="tel:112">112</a> / <a href="tel:108">108</a>.</span>
        <span><a href="/studio">Telegram demo</a> · Map © OpenStreetMap</span>
      </div></footer>
    </div>
  );
}

function Intro() {
  return (
    <div className="intro">
      <div className="card pad"><b>📡 Open now, answered live</b><p className="muted">One request reaches every participating pharmacy open near you. Each pharmacist checks the shelf and taps an answer.</p></div>
      <div className="card pad"><b>💊 What it should cost</b><p className="muted">The official Jan Aushadhi generic price and the NPPA legal maximum, side by side. No guesses.</p></div>
      <div className="card pad"><b>🏪 Jan Aushadhi Kendras</b><p className="muted">Government generic medicine stores near you, with directions.</p></div>
    </div>
  );
}

function MedicineCard({ p, prices }: { p: Product; prices: Prices | null }) {
  return (
    <article className="card pad med-card">
      <div className="med-head">
        <div><h2>{p.label}</h2><p className="muted">{p.composition} · {p.form}</p></div>
        <Rx s={p.schedule} />
      </div>
      {prices && (prices.generic || prices.ceiling || prices.quoted) ? (
        <div className="price-grid">
          {prices.generic && (
            <div className="price generic">
              <span>Jan Aushadhi generic</span>
              <b>{rs(prices.generic.mrp)}</b>
              <small>for {prices.generic.pack}{prices.generic.perUnit != null && ` · ${rs(prices.generic.perUnit)} each`}</small>
              <small className="src">{prices.generic.name}</small>
            </div>
          )}
          {prices.ceiling && (
            <div className="price ceiling">
              <span>Legal maximum (NPPA)</span>
              <b>{rs(prices.ceiling.perUnit)}</b>
              <small>per {prices.ceiling.unitText.replace(/^1\s+/i, "").toLowerCase()} + GST</small>
              <small className="src">{prices.ceiling.so}, from {prices.ceiling.effectiveFrom}</small>
            </div>
          )}
          {prices.quoted && (
            <div className="price quoted">
              <span>Pharmacists quoted</span>
              <b>{rs(prices.quoted.median)}</b>
              <small>per strip · {rs(prices.quoted.min)}–{rs(prices.quoted.max)} · {prices.quoted.n} quotes</small>
              <small className="src">last {prices.quoted.days} days on MediFast</small>
            </div>
          )}
        </div>
      ) : p.schedule !== "restricted" && <p className="muted">No official price data for this exact product yet.</p>}
      {prices?.comparison && <p className="save">💡 The generic costs about <b>{prices.comparison.savePct}% less</b> per {p.form === "capsule" ? "capsule" : "tablet"} than the legal maximum. Same salt and strength; ask your doctor or pharmacist before switching.</p>}
      {p.schedule === "rx" && <p className="muted small">℞ Needs a prescription, the generic too. The pharmacist checks it at the counter.</p>}
    </article>
  );
}

function Results({ r, askId, asking, demo, tab, setTab, onAsk }: {
  r: Extract<Find, { stage: "results" }>; askId: string | null; asking: boolean; demo: boolean;
  tab: "pharmacies" | "kendras" | "online"; setTab: (t: "pharmacies" | "kendras" | "online") => void; onAsk: () => void;
}) {
  const by = Object.fromEntries(r.providers.map((p) => [p.id, p])) as Record<string, Outcome>;
  const net = by.network, ken = by.kendras, online = by.online, dir = by.directory;
  const kendras: Kendra[] = ken?.status === "ok" ? ken.data.kendras : [];
  const where = [r.place.place, r.place.district].filter((x, i, a) => x && a.indexOf(x) === i).join(", ");
  return (
    <section className="card results">
      <p className="where">📍 Near <b>{where}</b>{r.place.pincode && ` · ${r.place.pincode}`}</p>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "pharmacies"} onClick={() => setTab("pharmacies")}>Pharmacies</button>
        <button role="tab" aria-selected={tab === "kendras"} onClick={() => setTab("kendras")}>Jan Aushadhi Kendras{kendras.length ? ` (${kendras.length})` : ""}</button>
        <button role="tab" aria-selected={tab === "online"} onClick={() => setTab("online")}>Online</button>
      </div>

      {tab === "pharmacies" && (
        <div className="tab-body">
          {net?.status !== "ok" ? <p className="muted">{net && "message" in net ? net.message : "No participating pharmacies here yet."}</p>
            : askId ? <Live askId={askId} demo={demo} />
            : (
              <div className="ask-now">
                <p><b>{net.data.partners} {net.data.partners === 1 ? "pharmacy is" : "pharmacies are"} open now</b> within {net.data.radiusKm} km. Ask them all at once; each pharmacist checks the shelf.</p>
                <button className="btn btn-primary" onClick={onAsk} disabled={asking}>{asking ? "Asking…" : "📡 Ask pharmacies now"}</button>
              </div>
            )}
          {dir?.status === "ok" && (
            <details className="more">
              <summary>Other pharmacies on the map ({dir.data.places.length}) · stock unknown</summary>
              <ol className="list">{(dir.data.places as Place[]).slice(0, 10).map((p) => (
                <li key={`${p.lat},${p.lng}`}><div><b>{p.name}</b><span>{km(p.distanceM)}{p.hours && ` · ${p.hours}`}</span></div>
                  <div className="acts">{p.phone && <a className="btn btn-ghost btn-sm" href={`tel:${p.phone}`}>Call</a>}<a className="btn btn-ghost btn-sm" href={maps(p.lat, p.lng)} target="_blank" rel="noopener noreferrer">Go</a></div></li>
              ))}</ol>
            </details>
          )}
        </div>
      )}

      {tab === "kendras" && (
        <div className="tab-body">
          {!kendras.length ? <p className="muted">{ken && "message" in ken ? ken.message : "No Kendras known nearby."}</p> : (
            <ol className="list">{kendras.map((k) => (
              <li key={k.code}><div><b>{k.name}</b><span>{km(k.distanceM)}{k.approx && " (approx.)"}{k.address && ` · ${k.address}`}</span></div>
                <div className="acts">{k.phone && <a className="btn btn-ghost btn-sm" href={`tel:${k.phone}`}>Call</a>}<a className="btn btn-ghost btn-sm" href={maps(k.lat, k.lng)} target="_blank" rel="noopener noreferrer">Go</a></div></li>
            ))}</ol>
          )}
          <p className="muted small">Kendras sell Jan Aushadhi generics at the official MRP. {kendras.some((k) => k.demo) && "Kendras marked (demo) are fictional. "}Hours vary; call first at night.</p>
        </div>
      )}

      {tab === "online" && (
        <div className="tab-body">
          {online?.status !== "ok" ? <p className="muted">{online && "message" in online ? online.message : ""}</p> : (
            <>
              <div className="online">{(online.data.links as Link[]).map((l) => (
                <a key={l.id} className="card online-card" href={l.url} target="_blank" rel={`noopener noreferrer${l.affiliate ? " sponsored" : ""}`}><b>{l.name} ↗</b><span>{l.note}</span></a>
              ))}</div>
              <p className="muted small">Opens each platform's own search. Their page shows price, stock and delivery; MediFast doesn't check them.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/** Pharmacies answering live; available ones float to the top. */
function Live({ askId, demo }: { askId: string; demo: boolean }) {
  const { data: b, error } = useLive<any>(`/asks/${askId}`);
  if (error) return <p className="err">{error}</p>;
  if (!b) return <div className="scan"><i /><span>Connecting…</span></div>;
  const rows = b.rows as any[];
  const waiting = b.counts.waiting > 0 && b.ask.status === "open";
  const available = rows.filter((x) => x.answers?.[0] === "have");
  return (
    <>
      <div className={`scan ${waiting ? "" : "done"}`}><i /><span>{waiting
        ? <>Checking <b>{b.counts.asked}</b> pharmacies open now… {b.counts.answered} answered</>
        : available.length ? <><b>Available at {available.length}</b> near you</> : <>Nobody nearby has it right now. Try the Kendras or Online tabs.</>}</span></div>
      <ol className="list">{rows.map((x) => {
        const st = x.answers ? STATUS[x.answers[0]] : null;
        return (
          <li key={x.recipientId} className={st ? "" : "pending"}>
            <div><b>{x.pharmacy.name}</b><span>{km(x.distanceM)}{x.pharmacy.openLabel && ` · ${x.pharmacy.openLabel}`}{x.price != null && ` · quoted ₹${x.price}`}</span></div>
            <div className="acts">
              {st ? <span className={`pill ${st[1]}`}>{st[0]}</span> : <span className="pill s-pending">Checking…</span>}
              {x.answers?.[0] === "have" && <a className="btn btn-ghost btn-sm" href={maps(x.pharmacy.lat, x.pharmacy.lng)} target="_blank" rel="noopener noreferrer">Go</a>}
            </div>
          </li>
        );
      })}</ol>
      {available.length > 0 && <a className="btn btn-primary" href={`/app/ask/${askId}`}>Reserve · get a pickup code</a>}
      {demo && <p className="muted small">Demo: these pharmacies are fictional and their replies are simulated.</p>}
    </>
  );
}

function MapPane({ r, askId }: { r: Extract<Find, { stage: "results" }>; askId: string | null }) {
  const live = useLive<any>(askId ? `/asks/${askId}` : null).data;
  const ken = r.providers.find((p) => p.id === "kendras");
  const kendras: Kendra[] = ken?.status === "ok" ? ken.data.kendras : [];
  const pins = useMemo(() => [
    ...((live?.rows ?? []) as any[]).map((x) => ({ id: `p${x.recipientId}`, lat: x.pharmacy.lat, lng: x.pharmacy.lng, title: x.pharmacy.name,
      state: x.answers ? (x.answers[0] === "have" ? "have" : x.answers[0] === "no" ? "no" : x.answers[0]) : "pending", pulse: !x.answers, label: `${x.pharmacy.name} · ${km(x.distanceM)}` })),
    ...kendras.map((k) => ({ id: `k${k.code}`, lat: k.lat, lng: k.lng, title: k.name, state: "kendra", label: `🏪 ${k.name} · ${km(k.distanceM)}` })),
  ], [live, kendras]);
  return (
    <aside className="home-map">
      <Suspense fallback={<div className="map-box" />}><MapView className="map-box" pins={pins} you={r.place} /></Suspense>
      <div className="legend"><span><i className="dot s-have" /> has it</span><span><i className="dot s-pending" /> checking</span><span><i className="dot s-no" /> no</span><span><i className="dot s-kendra" /> Jan Aushadhi Kendra</span></div>
    </aside>
  );
}

function AskBox({ product }: { product: Product }) {
  const [q, setQ] = useState("");
  const [a, setA] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = async (e: FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    try { setA(await api<Answer>(`/public/ask?q=${encodeURIComponent(q)}`)); } finally { setBusy(false); }
  };
  return (
    <section className="card pad askbox">
      <b>❓ Ask about {product.brand}</b>
      <form onSubmit={ask}><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`e.g. Is ${product.brand} same as its generic?`} /><button className="btn btn-ghost" disabled={busy}>{busy ? "…" : "Ask"}</button></form>
      {a && (
        <div className={`answer ${a.mode}`}>
          <p>{a.answer}</p>
          {a.citations.length > 0 && <ol>{a.citations.map((c) => <li key={c.n} value={c.n}>{c.title} <span className="muted">· {c.source}</span></li>)}</ol>}
          <p className="muted small">Answers come only from our sources. Not medical advice.</p>
        </div>
      )}
    </section>
  );
}
