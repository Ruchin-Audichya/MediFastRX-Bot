// Split-screen demo: the customer (web) on the left, the pharmacist console on the right, so one
// laptop shows both sides of the story without Telegram. On a phone, a switch flips between them.
// Each side is the real page in a frame, with its own anonymous session.
import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon.tsx";
import { Mark } from "../components/Logo.tsx";
import { DemoControls, CITIES } from "../components/DemoControls.tsx";
import { api } from "../api.ts";

export default function Demo() {
  const [side, setSide] = useState<"customer" | "pharmacy">("customer");
  const [controls, setControls] = useState(() => new URLSearchParams(location.search).get("demo") === "1");
  const [demo, setDemo] = useState<boolean | null>(null);
  const customer = useRef<HTMLIFrameElement>(null);
  const start = new URLSearchParams(location.search);
  const first = `/?embed=demo&${start.get("q") || start.get("id") ? "" : "q=Dolo%20650&"}${start.get("pin") || start.get("lat") ? "" : "pin=302021&"}${new URLSearchParams([...start].filter(([k]) => ["q", "id", "pin", "lat", "lng"].includes(k)))}`;

  useEffect(() => {
    document.title = "Live demo · MediFast";
    api("/public/overview").then((o) => setDemo(!!o.demo)).catch(() => setDemo(false));
    const on = (e: KeyboardEvent) => { if (e.shiftKey && (e.key === "D" || e.key === "d")) setControls((c) => !c); };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, []);

  const goCity = (c: (typeof CITIES)[number]) => {
    const f = customer.current;
    if (!f) return;
    const url = new URL(f.contentWindow?.location.href ?? first, location.origin);
    for (const k of ["pin", "lat", "lng"]) url.searchParams.delete(k);
    if ("pin" in c) url.searchParams.set("pin", c.pin); else { url.searchParams.set("lat", String(c.lat)); url.searchParams.set("lng", String(c.lng)); }
    if (!url.searchParams.get("q") && !url.searchParams.get("id")) url.searchParams.set("q", "Dolo 650");
    url.searchParams.set("embed", "demo");
    f.src = url.pathname + url.search;
    setSide("customer");
  };

  if (demo === false) return (
    <div className="app"><main className="wrap main narrow"><div className="state state-warn"><span className="state-ic"><Icon name="info" /></span><div><b>The split-screen demo runs only in demo mode.</b><div className="muted">Start with <code>npm run demo</code> (or DEMO_MODE=true).</div></div></div></main></div>
  );
  return (
    <div className="demo-page">
      <header className="demo-bar">
        <a className="brand" href="/"><Mark size={28} /><span>MediFast</span></a>
        <span className="demo-tag">Live demo · simulated pharmacies</span>
        <div className="demo-switch" role="tablist" aria-label="Side">
          <button role="tab" aria-selected={side === "customer"} onClick={() => setSide("customer")}><Icon name="user" size={16} />Customer</button>
          <button role="tab" aria-selected={side === "pharmacy"} onClick={() => setSide("pharmacy")}><Icon name="store" size={16} />Pharmacist</button>
        </div>
        <span className="spacer" />
        <a className="btn btn-dim btn-sm hide-xs" href="/studio"><Icon name="send" size={16} />Telegram Studio</a>
        <button className="btn btn-dim btn-sm" onClick={() => setControls(!controls)} aria-expanded={controls} aria-label="Demo controls"><Icon name="sliders" size={16} /><span className="hide-xs">Demo controls</span></button>
      </header>
      <div className={`demo-split show-${side}`}>
        <section className="demo-pane" aria-label="Customer side">
          <div className="pane-label"><Icon name="user" size={14} />Customer · web</div>
          <iframe ref={customer} title="Customer" src={first} />
        </section>
        <section className="demo-pane" aria-label="Pharmacist side">
          <div className="pane-label"><Icon name="store" size={14} />Pharmacist · web console</div>
          <iframe title="Pharmacist console" src="/pharmacy?embed=demo" />
        </section>
      </div>
      {controls && <DemoControls onClose={() => setControls(false)} onCity={goCity} onChanged={() => customer.current?.contentWindow?.location.reload()} />}
    </div>
  );
}
