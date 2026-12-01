// Pharmacist console (demo): play one fictional pharmacy in the browser. It is placed next to
// you (or next to the customer, in the split-screen demo), so it is always in range. Requests
// arrive live with a sound, vibration and a timer; mark each item, add a price, send; then mark
// the reservation Ready and Collected. Every action goes through the same domain rules as
// Telegram and the simulator (/api/desk/*).
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError, ensureWebSession } from "../api.ts";
import { clock, km, mmss, secs, useLive, useNow, useStored } from "../hooks.ts";
import { Icon } from "../components/Icon.tsx";
import { Badge, DemoBanner, Skeleton, StateBox, TopBar } from "../components/ui.tsx";
import { PLACE_KEY } from "./Home.tsx";

type Answer = "have" | "tomorrow" | "alt" | "no";
const OPTIONS: { a: Answer; label: string; icon: "check" | "clock" | "flip" | "x" }[] = [
  { a: "have", label: "Have", icon: "check" }, { a: "tomorrow", label: "Tomorrow", icon: "clock" },
  { a: "alt", label: "Other brand", icon: "flip" }, { a: "no", label: "No", icon: "x" },
];
type Desk = {
  pharmacy: { id: number; name: string; area: string; status: string; accepting: number; demo: number };
  stats: { responseRate: number | null; medianResponseMs: number | null; collected: number; received: number };
  now: number;
  open: { recipientId: number; state: string; distanceM: number; draft: (Answer | null)[]; answers: Answer[] | null; price: number | null; notifiedAt: number; ask: { id: string; place: string; items: { label: string; composition: string; qty: number; unit: string; schedule: string }[]; expiresAt: number } }[];
  holds: { id: string; code: string; status: string; holdUntil: number; createdAt: number; customer: string; items: { label: string; qty: number; when: string; schedule: string }[] }[];
  recent: { id: string; code: string; status: string; updatedAt: number }[];
};
type LastPlace = { pin?: string; lat?: number; lng?: number; label: string; at: number } | null;

/** A short two-tone chime (WebAudio, no file) and a vibration, when a new request arrives. */
function chime() {
  // Browsers allow sound and vibration only after the person has interacted with the page.
  if (!(navigator as any).userActivation?.hasBeenActive) return;
  try {
    const Ctx = window.AudioContext ?? (window as any).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f; o.type = "sine";
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.16);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.16 + 0.28);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.16); o.stop(ctx.currentTime + i * 0.16 + 0.3);
    });
    setTimeout(() => ctx.close(), 800);
  } catch { /* audio blocked until the first tap; the visual cue still shows */ }
  navigator.vibrate?.([120, 60, 120]);
}

export default function Pharmacy() {
  const [params] = useSearchParams();
  const embed = params.get("embed");
  const [ready, setReady] = useState(false);
  const [claimed, setClaimed] = useState<{ name: string; area: string } | null>(null);
  const [claimErr, setClaimErr] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [name, setName] = useStored<string>("medifast.consoleName", "");
  const [follow, setFollow] = useStored<boolean>("medifast.consoleFollow", true);
  const [lastPlace] = useStored<LastPlace>(PLACE_KEY, null);
  const [pin, setPin] = useState(lastPlace?.pin ?? "");
  const [sound, setSound] = useState(true);
  const [flash, setFlash] = useState(false);

  // Ask who we are first, so a brand-new console never hits /desk without a pharmacy (403).
  const [hasShop, setHasShop] = useState<boolean | null>(null);
  const whoAmI = () => api<{ pharmacy: unknown }>("/me", undefined, { as: "pharmacy" }).then((m) => setHasShop(!!m.pharmacy)).catch(() => setHasShop(false));
  useEffect(() => { document.title = "Pharmacist console · MediFast"; ensureWebSession("pharmacy").then(() => { setReady(true); return whoAmI(); }).catch((e) => setClaimErr(e.message)); }, []);
  const live = useLive<Desk>(ready && hasShop ? "/desk" : null, { as: "pharmacy" });
  const d = live.data;
  const notPharmacist = hasShop === false || live.error?.status === 403 || live.error?.status === 401;

  async function claim(where: { pin?: string; lat?: number; lng?: number }) {
    setClaiming(true); setClaimErr(null);
    try {
      await ensureWebSession("pharmacy");
      const r = await api<{ pharmacy: { name: string; area: string } }>("/web/pharmacy", { ...where, name: name || undefined }, { as: "pharmacy" });
      setClaimed(r.pharmacy); setHasShop(true); await live.reload();
    } catch (e: any) { setClaimErr(e instanceof ApiError && e.code === "demo-only" ? e.message : e.message); } finally { setClaiming(false); }
  }
  const nearMe = () => navigator.geolocation?.getCurrentPosition((p) => claim({ lat: +p.coords.latitude.toFixed(4), lng: +p.coords.longitude.toFixed(4) }), () => setClaimErr("Location wasn't shared. Use a pincode."), { timeout: 10_000 });
  const fromPlace = (p: NonNullable<LastPlace>) => (p.pin ? { pin: p.pin } : { lat: p.lat, lng: p.lng });

  // Split demo: follow the customer. Each new search moves this pharmacy next to them first.
  const followed = useRef<number>(0);
  useEffect(() => {
    if (!ready || !follow || !lastPlace || lastPlace.at === followed.current) return;
    if (!embed && !d) return; // standalone: follow only once you already run a pharmacy
    followed.current = lastPlace.at;
    claim(fromPlace(lastPlace));
  }, [ready, follow, lastPlace, embed, notPharmacist]); // eslint-disable-line react-hooks/exhaustive-deps
  // Embedded with no customer search yet: start next to the demo's default area.
  useEffect(() => { if (ready && embed && notPharmacist && !lastPlace) claim({ pin: "302021" }); }, [ready, embed, notPharmacist]); // eslint-disable-line react-hooks/exhaustive-deps

  // New request: sound, vibration, a flash and the tab title.
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    if (!d) return;
    const ids = new Set(d.open.filter((o) => o.state === "pending").map((o) => o.recipientId));
    if (seen.current && [...ids].some((id) => !seen.current!.has(id))) {
      if (sound) chime();
      setFlash(true); setTimeout(() => setFlash(false), 1600);
    }
    seen.current = ids;
    const waiting = ids.size;
    document.title = waiting ? `(${waiting}) New request · MediFast console` : "Pharmacist console · MediFast";
  }, [d, sound]);

  return (
    <div className={`app console${embed ? " embedded" : ""}${flash ? " flash" : ""}`}>
      <TopBar compact={!!embed} right={<span className="role-chip"><Icon name="store" size={16} />Pharmacist</span>} />
      <main className="wrap main narrow" id="main">
        {!embed && <DemoBanner />}
        {!ready || hasShop === null || (hasShop && !d && !live.error) ? <div className="card pad"><Skeleton lines={4} /></div>
          : notPharmacist || !d ? (
            <section className="card pad setup" aria-labelledby="setup-h">
              <h1 id="setup-h"><Icon name="store" />Be a pharmacy near me</h1>
              <p className="muted">This creates a fictional demo pharmacy, labelled “(demo)”, placed about 150 m from the location you choose, so customers searching nearby reach you. Real pharmacies join through /partner on Telegram.</p>
              <label className="lbl">Shop name <input value={name} onChange={(e) => setName(e.target.value.slice(0, 50))} placeholder="e.g. Asha Medicals" /></label>
              <div className="setup-acts">
                {lastPlace && <button className="btn btn-primary" disabled={claiming} onClick={() => claim(fromPlace(lastPlace))}><Icon name="pin" size={18} />Near the last search ({lastPlace.label})</button>}
                <button className="btn btn-ghost" disabled={claiming} onClick={nearMe}><Icon name="locate" size={18} />Near me</button>
                <form className="inline" onSubmit={(e) => { e.preventDefault(); claim({ pin }); }}>
                  <input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" placeholder="Pincode" aria-label="Pincode" />
                  <button className="btn btn-ghost" disabled={claiming || pin.length !== 6}>Place here</button>
                </form>
              </div>
              {claimErr && <StateBox icon="alert" title={claimErr} tone="danger" />}
            </section>
          ) : <Console d={d} reload={live.reload} connected={live.connected} follow={follow} setFollow={setFollow} sound={sound} setSound={setSound} claimed={claimed} claimErr={claimErr} />}
      </main>
    </div>
  );
}

function Console({ d, reload, connected, follow, setFollow, sound, setSound, claimed, claimErr }: { d: Desk; reload: () => Promise<void>; connected: boolean; follow: boolean; setFollow: (v: boolean) => void; sound: boolean; setSound: (v: boolean) => void; claimed: { name: string; area: string } | null; claimErr: string | null }) {
  const now = useNow(1000);
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Optimistic marks: the button lights up at once; the server's state replaces it on refetch.
  const [optimistic, setOptimistic] = useState<Record<string, Answer>>({});
  const act = async (k: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(k); setMsg(null);
    try { await fn(); if (ok) setMsg({ text: ok, ok: true }); await reload(); } catch (e: any) { setMsg({ text: e.message, ok: false }); } finally { setBusy(null); setOptimistic({}); }
  };
  const ph = d.pharmacy;
  const waiting = d.open.filter((o) => o.state === "pending");
  return (
    <>
      <section className="card console-head">
        <div>
          <span className="eyebrow">Your pharmacy {ph.demo ? <Badge tone="demo">demo</Badge> : null}</span>
          <h1>{ph.name}</h1>
          <p className="muted"><Icon name="pin" size={14} />{claimed?.area ?? ph.area} · <span className={connected ? "ok" : "warn"}>{connected ? "live" : "reconnecting…"}</span></p>
        </div>
        <div className="console-toggles">
          <label className="switch"><input type="checkbox" checked={!!ph.accepting} onChange={(e) => act("acc", () => api("/desk/accepting", { on: e.target.checked }, { as: "pharmacy" }))} />{ph.accepting ? "Open" : "Closed"}</label>
          <label className="switch"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />Follow customer</label>
          <label className="switch"><input type="checkbox" checked={sound} onChange={(e) => { setSound(e.target.checked); if (e.target.checked) chime(); }} />Sound</label>
        </div>
        <div className="kpis">
          <div><b>{d.stats.received}</b><span>requests</span></div>
          <div><b>{d.stats.responseRate != null ? `${Math.round(d.stats.responseRate * 100)}%` : "–"}</b><span>answered</span></div>
          <div><b>{d.stats.medianResponseMs != null ? secs(d.stats.medianResponseMs) : "–"}</b><span>median reply</span></div>
          <div><b>{d.stats.collected}</b><span>picked up</span></div>
        </div>
      </section>
      {claimErr && <StateBox icon="alert" title={claimErr} tone="danger" />}
      {msg && <div className={`toast-inline ${msg.ok ? "ok" : "bad"}`} role="status">{msg.text}</div>}

      <section className="card pad" aria-labelledby="req-h">
        <h2 id="req-h" className="sec-h"><Icon name="bell" />Requests {waiting.length > 0 && <Badge tone="brand">{waiting.length} waiting</Badge>}</h2>
        {!d.open.length && <StateBox icon="radar" title="Waiting for requests">Search a medicine on the customer side near this pharmacy. Requests arrive here live, and in Telegram for real pharmacies.</StateBox>}
        {d.open.map((o) => {
          const editing = o.state === "pending";
          const marks = (editing ? o.draft : o.answers ?? []).map((m, i) => optimistic[`${o.recipientId}:${i}`] ?? m);
          const marked = marks.filter(Boolean).length;
          const left = o.ask.expiresAt - now;
          const total = o.ask.expiresAt - o.notifiedAt;
          return (
            <article key={o.recipientId} className={`req-card${editing ? " new" : ""}`}>
              <header>
                <b>{editing ? "New request" : "Answer sent"}</b>
                <span className="timer" aria-label={`${mmss(left)} left`}><Icon name="clock" size={14} />{mmss(left)}</span>
              </header>
              <div className="timer-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, (left / total) * 100))}%` }} /></div>
              <p className="muted small">{o.ask.place} · customer {km(o.distanceM)} away</p>
              {o.ask.items.map((it, i) => (
                <div key={i} className="req-item">
                  <div><b>{it.label} × {it.qty} {it.unit}{it.qty > 1 ? "s" : ""}</b>{it.schedule === "rx" && <Badge tone="warn" icon="rx">℞ check at counter</Badge>}<small className="muted">{it.composition}</small></div>
                  <div className="seg" role="group" aria-label={`Answer for ${it.label}`}>
                    {OPTIONS.map((opt) => (
                      <button key={opt.a} className={`s-${opt.a}`} aria-pressed={marks[i] === opt.a} disabled={!editing || !!busy}
                        onClick={() => { setOptimistic((x) => ({ ...x, [`${o.recipientId}:${i}`]: opt.a })); act(`m${o.recipientId}`, () => api(`/desk/recipients/${o.recipientId}/mark`, { index: i, answer: opt.a }, { as: "pharmacy" })); }}>
                        <Icon name={opt.icon} size={16} />{opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {editing ? (
                <div className="req-foot">
                  <label className="price-in"><span>Total ₹</span><input inputMode="decimal" placeholder="optional" aria-label="Total price in rupees (optional)" value={prices[o.recipientId] ?? (o.price ?? "")}
                    onChange={(e) => setPrices({ ...prices, [o.recipientId]: e.target.value.replace(/[^\d.]/g, "").slice(0, 8) })} /></label>
                  <button className="btn btn-primary" disabled={!!busy} onClick={() => act(`s${o.recipientId}`, () => api(`/desk/recipients/${o.recipientId}/submit`, { fill: "no", price: prices[o.recipientId] ? Number(prices[o.recipientId]) : undefined }, { as: "pharmacy" }), "Answer sent to the customer")}>
                    <Icon name="send" size={16} />{marked === o.ask.items.length ? "Send answer" : marked ? "Send (rest: No)" : "Send"}
                  </button>
                  {!marked && <button className="btn btn-ghost" disabled={!!busy} onClick={() => act(`a${o.recipientId}`, () => api(`/desk/recipients/${o.recipientId}/submit`, { all: "have", price: prices[o.recipientId] ? Number(prices[o.recipientId]) : undefined }, { as: "pharmacy" }), "Answer sent to the customer")}>Have everything</button>}
                </div>
              ) : (
                <div className="req-foot">
                  {o.price != null && <Badge>Quoted ₹{o.price}</Badge>}
                  <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => act(`e${o.recipientId}`, () => api(`/desk/recipients/${o.recipientId}/edit`, {}, { as: "pharmacy" }))}>Edit answer</button>
                </div>
              )}
            </article>
          );
        })}
      </section>

      <section className="card pad" aria-labelledby="pick-h">
        <h2 id="pick-h" className="sec-h"><Icon name="ticket" />Reservations</h2>
        {!d.holds.length && <StateBox icon="ticket" title="No active reservations">When a customer reserves with you, the pickup code appears here.</StateBox>}
        {d.holds.map((h) => (
          <article key={h.id} className={`hold ${h.status}`}>
            <div className="hold-top">
              <div><span className="eyebrow">Pickup code</span><b className="code">{h.code}</b></div>
              <div className="hold-meta"><Badge tone={h.status === "ready" ? "brand" : "info"}>{h.status === "ready" ? "Ready" : "Set aside"}</Badge><small className="muted">{h.customer} · until {clock(h.holdUntil)}</small></div>
            </div>
            <ul className="pickup-items">{h.items.map((it, i) => <li key={i}><Icon name={it.when === "now" ? "check" : "clock"} size={16} />{it.label} ×{it.qty}{it.when === "tomorrow" ? " · tomorrow" : ""}</li>)}</ul>
            {h.items.some((it) => it.schedule === "rx") && <p className="note"><Icon name="rx" size={16} />Check the prescription before handing over.</p>}
            <div className="req-foot">
              {h.status === "held" && <button className="btn btn-primary" disabled={!!busy} onClick={() => act(`r${h.id}`, () => api(`/desk/reservations/${h.id}`, { status: "ready" }, { as: "pharmacy" }), "Customer notified: ready for pickup")}><Icon name="bell" size={16} />Mark ready</button>}
              <button className={`btn ${h.status === "ready" ? "btn-primary" : "btn-ghost"}`} disabled={!!busy} onClick={() => act(`c${h.id}`, () => api(`/desk/reservations/${h.id}`, { status: "collected" }, { as: "pharmacy" }), "Marked collected")}><Icon name="check" size={16} />Collected</button>
              <button className="btn btn-ghost" disabled={!!busy} onClick={() => confirm("Tell the customer you can't fulfil this?") && act(`d${h.id}`, () => api(`/desk/reservations/${h.id}`, { status: "declined" }, { as: "pharmacy" }))}>Can't fulfil</button>
            </div>
          </article>
        ))}
        {d.recent.length > 0 && <ul className="recent">{d.recent.map((r) => <li key={r.id}><span>Code {r.code}</span><small className="muted">{r.status} · {clock(r.updatedAt)}</small></li>)}</ul>}
      </section>
    </>
  );
}
