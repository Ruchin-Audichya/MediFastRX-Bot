import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]!);

type MapConfig = { tileUrl: string; attribution: string };
let mapConfig: Promise<MapConfig> | null = null;
const DEFAULT_MAP: MapConfig = {
  tileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
};
/** Tile server is configurable on the server (MAP_TILE_URL); fetched once per page load. */
const loadMapConfig = () =>
  (mapConfig ??= fetch("/api/public/overview").then((r) => r.json()).then((o) => o.map ?? DEFAULT_MAP).catch(() => DEFAULT_MAP));

export type { MapPin } from "./mapPopup.ts";
import type { MapPin } from "./mapPopup.ts";

const GLYPH: Record<string, string> = {
  kendra: '<path d="M6 10h12L12 6zM7.5 10v5m3-5v5m3-5v5m3-5v5M6 16.5h12" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round"/>',
  have: '<path d="m8 12.5 2.6 2.6L16 9.5" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  no: '<path d="m9 9 6 6m0-6-6 6" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round"/>',
  default: '<path d="M12 8.5v7M8.5 12h7" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
};
const pinHtml = (p: MapPin) =>
  `<div class="mf-pin s-${p.state}${p.big ? " big" : ""}${p.pulse ? " pulse" : ""}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">${GLYPH[p.state] ?? GLYPH.default}</svg></div>`;

/**
 * Leaflet map. Pins are coloured by state with the same .s-* tokens as the rest of the product,
 * and each opens a small card on tap. Tiles are optional: when they can't load (no Wi-Fi on a
 * projector), a grid background and a "map offline" note keep the pins readable.
 */
export function MapView({ pins, you, radiusKm, className, fit = true, onPin, offlineNote = "Map tiles offline: pins still show positions" }: { pins: MapPin[]; you?: { lat: number; lng: number } | null; radiusKm?: number; className?: string; fit?: boolean; onPin?: (id: MapPin["id"]) => void; offlineNote?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const fitted = useRef("");
  /** Fitting needs a visible, sized map (a hidden map has size 0 and Leaflet throws), so it can wait. */
  const pendingFit = useRef<(() => void) | null>(null);
  const tryFit = () => {
    const m = map.current;
    if (!m || !pendingFit.current) return;
    const size = m.getSize();
    if (!size.x || !size.y) return;
    try { pendingFit.current(); } catch { /* bad bounds: keep the current view */ }
    pendingFit.current = null;
  };
  const [offline, setOffline] = useState(typeof navigator !== "undefined" && !navigator.onLine);

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: false, attributionControl: true, scrollWheelZoom: false }).setView([26.9, 75.78], 12);
    let errors = 0, loads = 0;
    loadMapConfig().then((c) => {
      if (map.current !== m) return;
      const tiles = L.tileLayer(c.tileUrl, { maxZoom: 19, subdomains: c.tileUrl.includes("{s}") ? "abc" : "", attribution: c.attribution });
      tiles.on("tileerror", () => { errors++; if (errors >= 3 && loads === 0) setOffline(true); });
      tiles.on("tileload", () => { loads++; setOffline(false); });
      tiles.addTo(m);
    });
    L.control.zoom({ position: "bottomright" }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    const ro = new ResizeObserver(() => { m.invalidateSize(); tryFit(); });
    ro.observe(el.current);
    const goOffline = () => setOffline(true), goOnline = () => setOffline(false);
    addEventListener("offline", goOffline); addEventListener("online", goOnline);
    return () => { ro.disconnect(); m.remove(); map.current = null; removeEventListener("offline", goOffline); removeEventListener("online", goOnline); };
  }, []);

  useEffect(() => {
    const m = map.current, g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    if (you) {
      if (radiusKm) L.circle([you.lat, you.lng], { radius: radiusKm * 1000, color: "#0f9d68", weight: 1.5, fillColor: "#0f9d68", fillOpacity: 0.05, dashArray: "4 6", interactive: false }).addTo(g);
      L.marker([you.lat, you.lng], { icon: L.divIcon({ className: "", html: '<div class="mf-you" title="You"></div>', iconSize: [18, 18] }), keyboard: false, interactive: false }).addTo(g);
    }
    for (const p of pins) {
      const mk = L.marker([p.lat, p.lng], { icon: L.divIcon({ className: "mf-pin-wrap", html: pinHtml(p), iconSize: [30, 30], iconAnchor: [15, 15] }), title: p.title, alt: p.label ?? p.title, riseOnHover: true, keyboard: true }).addTo(g);
      if (p.popup) mk.bindPopup(p.popup, { closeButton: true, autoPan: true, className: "mf-popup" });
      else mk.bindTooltip(esc(p.label ?? p.title), { direction: "top", offset: [0, -14] });
      if (onPin) mk.on("click", () => onPin(p.id));
    }
    const key = JSON.stringify([you?.lat, you?.lng, radiusKm, pins.length]);
    if (fit && key !== fitted.current) {
      fitted.current = key;
      if (you && radiusKm) pendingFit.current = () => m.fitBounds(L.latLng(you.lat, you.lng).toBounds(radiusKm * 2000 + 400), { padding: [16, 16] });
      else if (pins.length) pendingFit.current = () => m.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng] as [number, number])), { padding: [28, 28], maxZoom: 14 });
      else if (you) pendingFit.current = () => m.setView([you.lat, you.lng], 14);
      tryFit();
    }
  }, [pins, you, radiusKm, fit, onPin]);

  return (
    <div className={`map-wrap ${className ?? "map"}${offline ? " offline" : ""}`}>
      <div ref={el} className="map-canvas" role="region" aria-label="Map of pharmacies and Kendras near you" />
      {offline && <div className="map-offline" role="status">{offlineNote}</div>}
    </div>
  );
}

export { popupHtml } from "./mapPopup.ts";
