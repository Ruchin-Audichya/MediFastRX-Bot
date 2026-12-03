declare global {
  interface Window { Telegram?: { WebApp?: TelegramWebApp } }
}
export type TelegramWebApp = {
  initData: string;
  colorScheme: "light" | "dark";
  ready(): void;
  expand(): void;
  HapticFeedback?: { impactOccurred(s: string): void; notificationOccurred(s: string): void };
  BackButton?: { show(): void; hide(): void; onClick(f: () => void): void; offClick?(f: () => void): void };
  themeParams?: Record<string, string>;
  safeAreaInset?: { top: number; bottom: number; left: number; right: number };
  onEvent?(e: string, f: () => void): void;
};
/**
 * Who this browser tab is acting as. A customer and a pharmacist console can run side by side
 * in one browser (the split-screen demo), so each role keeps its own anonymous session.
 */
export type Role = "customer" | "pharmacy";

const PERSONA_KEY = "medifast.persona";
export function persona(): string | null {
  const q = new URLSearchParams(location.search).get("as");
  try {
    if (q) sessionStorage.setItem(PERSONA_KEY, q);
    return q ?? sessionStorage.getItem(PERSONA_KEY);
  } catch {
    return q;
  }
}
const KEY = "medifast.studioKey";
export function studioKey(): string {
  try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; }
}
export function setStudioKey(k: string) {
  try { localStorage.setItem(KEY, k); } catch {}
}
/** Query suffix for EventSource URLs, which can't send headers. */
export const keyQuery = (sep = "?") => (studioKey() ? `${sep}key=${encodeURIComponent(studioKey())}` : "");

export const tg = () => (window.Telegram?.WebApp?.initData ? window.Telegram.WebApp : null);

const WEB_KEY: Record<Role, string> = { customer: "medifast.webToken", pharmacy: "medifast.pharmacyToken" };
function webToken(role: Role = "customer"): string | null {
  try { return localStorage.getItem(WEB_KEY[role]); } catch { return null; }
}
/** Anonymous website session (no Telegram needed). The token never leaves this browser except to our API. */
const creating: Partial<Record<Role, Promise<void>>> = {};
export async function ensureWebSession(role: Role = "customer"): Promise<void> {
  if (role === "customer" && (tg() || persona())) return;
  if (webToken(role)) return;
  // One new session per role, even when several requests notice a missing token at once.
  creating[role] ??= api<{ token: string }>("/web/session", {})
    .then(({ token }) => { try { localStorage.setItem(WEB_KEY[role], token); } catch {} })
    .finally(() => { delete creating[role]; });
  return creating[role];
}

export function resetWebSession(role: Role = "customer") {
  try { localStorage.removeItem(WEB_KEY[role]); } catch {}
}

export function authHeader(role: Role = "customer"): string | null {
  if (role === "pharmacy") { const w = webToken("pharmacy"); return w ? `web ${w}` : null; }
  const app = tg();
  if (app) return `tma ${app.initData}`;
  const p = persona();
  if (p) return `studio ${p}`;
  const w = webToken();
  return w ? `web ${w}` : null;
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export type ApiInit = RequestInit & { as?: Role; retried?: boolean };
export async function api<T = any>(path: string, body?: unknown, { as: role, retried, ...init }: ApiInit = {}): Promise<T> {
  const auth = authHeader(role);
  const res = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    ...init,
    headers: { ...(body !== undefined && !(body instanceof Blob) ? { "content-type": "application/json" } : {}), ...(auth ? { authorization: auth } : {}), ...(studioKey() ? { "x-studio-key": studioKey() } : {}), ...(init.headers ?? {}) },
    body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401 && role && json?.error?.code === "auth") {
    // Stale browser token, e.g. the demo database was reset: start a new session and retry once.
    if (authHeader(role) === auth) resetWebSession(role);
    if (!retried && auth?.startsWith("web ")) {
      await ensureWebSession(role);
      return api<T>(path, body, { ...init, as: role, retried: true });
    }
  }
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? "error", json?.error?.message ?? `Request failed (${res.status})`);
  return json as T;
}

/** Loads the Telegram Mini App SDK only on Mini App routes. Resolves even outside Telegram. */
export function loadTelegramSdk(): Promise<void> {
  if (window.Telegram?.WebApp) return Promise.resolve();
  // Website visitors and Studio personas aren't inside Telegram: don't make them wait for its SDK.
  // Telegram always launches Mini Apps with tgWebApp… parameters in the URL hash.
  if (!location.hash.includes("tgWebApp") && (persona() || webToken())) return Promise.resolve();
  if (!location.hash.includes("tgWebApp") && !location.pathname.startsWith("/app")) return Promise.resolve();
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://telegram.org/js/telegram-web-app.js";
    s.onload = s.onerror = () => {
      const app = window.Telegram?.WebApp;
      if (app?.initData) { app.ready(); app.expand(); }
      resolve();
    };
    document.head.appendChild(s);
    setTimeout(resolve, 2500);
  });
}

export const haptic = (kind: "light" | "success" | "error" = "light") => {
  const h = window.Telegram?.WebApp?.HapticFeedback;
  if (!h) return;
  kind === "light" ? h.impactOccurred("light") : h.notificationOccurred(kind);
};
