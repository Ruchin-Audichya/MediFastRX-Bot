import { useCallback, useEffect, useRef, useState } from "react";
import { api, authHeader, keyQuery, type Role } from "./api.ts";

/**
 * Fetch + refetch on server-sent events. Events carry ids only; we always refetch.
 * One hook call = one EventSource, so a page should call it once per resource and pass the
 * data down (two components subscribing to the same ask would open two connections).
 */
export function useLive<T>(path: string | null, opts: { filter?: (type: string, data: any) => boolean; as?: Role; onEvent?: (type: string, data: any) => void } = {}) {
  const { filter, as: role, onEvent } = opts;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<{ message: string; status: number } | null>(null);
  const [connected, setConnected] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const load = useCallback(async () => {
    if (!path) return;
    try { setData(await api<T>(path, undefined, { as: role })); setError(null); }
    catch (e: any) { setError({ message: e.message, status: e.status ?? 0 }); }
  }, [path, role]);
  useEffect(() => { setData(null); setError(null); load(); }, [load]);
  // Keyed on the credential too: a console that gets a fresh session reconnects with it.
  const auth = authHeader(role);
  useEffect(() => {
    if (!path || !auth) return;
    const es = new EventSource(`/api/events?auth=${encodeURIComponent(auth)}${keyQuery("&")}`);
    const handler = (type: string) => (e: MessageEvent) => {
      const d = JSON.parse(e.data);
      if (filter && !filter(type, d)) return;
      onEventRef.current?.(type, d);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(load, 120);
    };
    es.addEventListener("ask", handler("ask"));
    es.addEventListener("reservation", handler("reservation"));
    es.onopen = () => { setConnected(true); load(); }; // re-sync after reconnects
    es.onerror = () => setConnected(false);
    return () => { es.close(); clearTimeout(timer.current); setConnected(false); };
  }, [path, load, filter, auth]);
  return { data, error, reload: load, connected };
}

export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** Online/offline, for the offline banner. */
export function useOnline() {
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    addEventListener("online", on); addEventListener("offline", off);
    return () => { removeEventListener("online", on); removeEventListener("offline", off); };
  }, []);
  return online;
}

/** A value from localStorage that other tabs and frames see change too. */
export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const read = () => { try { const v = localStorage.getItem(key); return v == null ? initial : (JSON.parse(v) as T); } catch { return initial; } };
  const [value, setValue] = useState<T>(read);
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === key) setValue(read()); };
    addEventListener("storage", on);
    return () => removeEventListener("storage", on);
  }, [key]);
  const set = useCallback((v: T) => { setValue(v); try { localStorage.setItem(key, JSON.stringify(v)); } catch {} }, [key]);
  return [value, set];
}

export const km = (m: number) => (m < 1000 ? `${Math.max(50, Math.round(m / 50) * 50)} m` : `${(m / 1000).toFixed(1)} km`);
export const secs = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s` : `${Math.round(ms / 60_000)} min`);
export const clock = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
export const mmss = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
