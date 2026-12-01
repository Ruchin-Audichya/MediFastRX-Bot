import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import "./styles.css";
import { api, loadTelegramSdk } from "./api.ts";
import { applyTheme } from "./theme.ts";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { useNavigate, useLocation } from "react-router-dom";

const Studio = lazy(() => import("./pages/Studio.tsx"));
import Home from "./pages/Home.tsx";
const Board = lazy(() => import("./pages/Board.tsx"));
const Desk = lazy(() => import("./pages/Desk.tsx"));
const Me = lazy(() => import("./pages/Me.tsx"));
const Admin = lazy(() => import("./pages/Admin.tsx"));
const Pharmacy = lazy(() => import("./pages/Pharmacy.tsx"));
const Demo = lazy(() => import("./pages/Demo.tsx"));

try { applyTheme((localStorage.getItem("medifast.theme") as "light") || "auto"); } catch { applyTheme("auto"); }

/** Telegram's BackButton: shown on inner Mini App screens, goes back in history. */
function TelegramBack() {
  const nav = useNavigate();
  const loc = useLocation();
  useEffect(() => {
    const b = window.Telegram?.WebApp?.BackButton;
    if (!b || !window.Telegram?.WebApp?.initData) return;
    const inner = /\/app\/(ask|admin)/.test(loc.pathname) && window.history.length > 1;
    const back = () => nav(-1);
    if (inner) { b.show(); b.onClick(back); } else b.hide();
    return () => { b.offClick?.(back); };
  }, [loc.pathname, nav]);
  return null;
}

/** Mini App shell: waits for the Telegram SDK (no-op outside Telegram), then routes. */
function MiniApp() {
  const [ready, setReady] = useState(false);
  useEffect(() => { loadTelegramSdk().then(() => { applyTheme("auto"); setReady(true); }); }, []);
  if (!ready) return <div className="mini" />;
  return (
    <>
    <TelegramBack />
    <Routes>
      <Route path="ask/:id" element={<Board />} />
      <Route path="desk" element={<Desk />} />
      <Route path="me" element={<Me />} />
      <Route path="admin" element={<Admin />} />
      <Route path="*" element={<AppHome />} />
    </Routes>
    </>
  );
}

/** Old links (/find, /medicines) still work: same query, new home. */
function KeepQuery({ to }: { to: string }) {
  return <Navigate to={`${to}${location.search}`} replace />;
}

function AppHome() {
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => { api("/me").then((m) => setTo(m.pharmacy ? "/app/desk" : "/app/me")).catch(() => setTo("/")); }, []);
  return to ? <Navigate to={to} replace /> : <div className="mini" />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
    <BrowserRouter>
      <Suspense fallback={<div className="app" />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/studio" element={<Studio />} />
          <Route path="/pharmacy" element={<Pharmacy />} />
          <Route path="/demo" element={<Demo />} />
          <Route path="/find" element={<KeepQuery to="/" />} />
          <Route path="/medicines" element={<KeepQuery to="/" />} />
          <Route path="/app/*" element={<MiniApp />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
