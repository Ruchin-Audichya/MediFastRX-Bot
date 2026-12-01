// Light / dark / auto. Inside Telegram the Mini App follows Telegram's own colour scheme and
// theme params (Telegram sets --tg-theme-* on <html>; we map them onto our tokens in CSS).
import { useEffect, useState } from "react";

export type ThemePref = "auto" | "light" | "dark";
const KEY = "medifast.theme";
const media = () => window.matchMedia?.("(prefers-color-scheme: dark)");

export function applyTheme(pref: ThemePref) {
  const tg = window.Telegram?.WebApp;
  const dark = tg?.initData ? tg.colorScheme === "dark" : pref === "dark" || (pref === "auto" && !!media()?.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  if (tg?.initData) document.documentElement.dataset.tg = "1";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b1220" : "#0b1a2b");
}

export function useTheme() {
  const [pref, setPref] = useState<ThemePref>(() => { try { return (localStorage.getItem(KEY) as ThemePref) || "auto"; } catch { return "auto"; } });
  useEffect(() => {
    applyTheme(pref);
    const m = media();
    const on = () => applyTheme(pref);
    m?.addEventListener?.("change", on);
    window.Telegram?.WebApp?.onEvent?.("themeChanged", on);
    return () => m?.removeEventListener?.("change", on);
  }, [pref]);
  const cycle = () => {
    const next: ThemePref = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, next); } catch {}
    setPref(next);
  };
  return { pref, cycle, dark: typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" };
}
