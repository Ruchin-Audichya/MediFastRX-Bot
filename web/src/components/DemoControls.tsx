// Demo controls: a drawer for the presenter (opened with ?demo=1 or Shift+D, demo mode only).
import { useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { Icon } from "./Icon.tsx";
import { clock } from "../hooks.ts";

type State = { now: number; offsetMs: number; speed: number; busy: boolean; pharmacies: number; metrics: { asks: number; reserved: number; answers: number } };
export const CITIES = [
  { name: "Jaipur", pin: "302021" }, { name: "Delhi", lat: 28.6315, lng: 77.2167 }, { name: "Mumbai", lat: 19.076, lng: 72.8777 },
  { name: "Bengaluru", lat: 12.9716, lng: 77.5946 }, { name: "Chennai", lat: 13.0827, lng: 80.2707 }, { name: "Kolkata", lat: 22.5726, lng: 88.3639 },
  { name: "Lucknow", lat: 26.8467, lng: 80.9462 }, { name: "Guwahati", lat: 26.1445, lng: 91.7362 },
] as const;

export function useDemoControls(demo: boolean) {
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).get("demo") === "1");
  useEffect(() => {
    if (!demo) return;
    const on = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement)?.tagName ?? "");
      if (e.shiftKey && (e.key === "D" || e.key === "d") && !typing) setOpen((o) => !o);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [demo]);
  return { open: demo && open, close: () => setOpen(false), toggle: () => setOpen((o) => !o) };
}

export function DemoControls({ onClose, onChanged, onCity }: { onClose: () => void; onChanged?: () => void; onCity?: (c: (typeof CITIES)[number]) => void }) {
  const [s, setS] = useState<State | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const load = () => api<State>("/demo/state").then(setS).catch((e) => setErr(e.message));
  useEffect(() => { load(); panel.current?.focus(); const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", esc); return () => removeEventListener("keydown", esc); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (k: string, path: string, body: unknown) => {
    setBusy(k); setErr(null);
    try { setS(await api<State>(path, body)); onChanged?.(); } catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };
  const city = (c: (typeof CITIES)[number]) => {
    if (onCity) return onCity(c);
    const p = new URLSearchParams(location.search);
    for (const k of ["pin", "lat", "lng"]) p.delete(k);
    if ("pin" in c) p.set("pin", c.pin); else { p.set("lat", String(c.lat)); p.set("lng", String(c.lng)); }
    if (!p.get("q") && !p.get("id")) p.set("q", "Dolo 650");
    location.search = p.toString();
  };
  const at2 = s && s.offsetMs !== 0;
  return (
    <div className="drawer" role="dialog" aria-modal="false" aria-labelledby="dc-h" ref={panel} tabIndex={-1}>
      <div className="drawer-head">
        <b id="dc-h"><Icon name="sliders" size={18} />Demo controls</b>
        <button className="icon-btn" onClick={onClose} aria-label="Close demo controls"><Icon name="x" /></button>
      </div>
      {err && <p className="err-text">{err}</p>}
      <p className="muted small">Server time {s ? clock(s.now) : "…"} IST · {s?.pharmacies ?? "…"} pharmacies · {s?.metrics.asks ?? 0} requests</p>
      <div className="drawer-grid">
        <button className="btn btn-ghost" disabled={!!busy} onClick={() => confirm("Erase every request, answer and reservation?") && run("reset", "/demo/reset", {})}><Icon name="refresh" size={18} />Reset demo</button>
        <button className="btn btn-ghost" aria-pressed={!!at2} disabled={!!busy} onClick={() => run("clock", "/demo/clock", { at: at2 ? null : "02:00" })}><Icon name="moon" size={18} />{at2 ? "Back to real time" : "Set time to 2 AM"}</button>
        <button className="btn btn-ghost" aria-pressed={!!s?.busy} disabled={!!busy} onClick={() => run("busy", "/demo/busy", { on: !s?.busy })}><Icon name="clock" size={18} />{s?.busy ? "Shops accept requests" : "All pharmacies busy"}</button>
        <button className="btn btn-ghost" aria-pressed={(s?.speed ?? 1) < 0.3} disabled={!!busy} onClick={() => run("speed", "/demo/speed", { speed: (s?.speed ?? 1) < 0.3 ? 0.5 : 0.15 })}><Icon name="bolt" size={18} />{(s?.speed ?? 1) < 0.3 ? "Normal replies" : "Speed up replies"}</button>
      </div>
      <p className="eyebrow">Jump to a city</p>
      <div className="chips">{CITIES.map((c) => <button key={c.name} className="chip" onClick={() => city(c)}>{c.name}</button>)}</div>
      <p className="muted small">Shift+D toggles this panel. Everything here is demo-only and locked by STUDIO_PASSWORD when set.</p>
    </div>
  );
}
