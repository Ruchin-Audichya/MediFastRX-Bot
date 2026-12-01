// Shared building blocks: top bar, tabs, sheet, badges, states, price comparison, pack illustration.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon.tsx";
import { Mark } from "./Logo.tsx";
import { useT } from "../i18n.ts";
import { useTheme } from "../theme.ts";

export function TopBar({ right, compact }: { right?: ReactNode; compact?: boolean }) {
  const { t, toggle } = useT();
  const { dark, cycle } = useTheme();
  return (
    <header className={`topbar${compact ? " compact" : ""}`}>
      <a className="brand" href="/" aria-label="MediFast home"><Mark size={30} /><span>MediFast</span></a>
      <div className="topbar-actions">
        {right}
        <button type="button" className="icon-btn" onClick={toggle} aria-label="Switch language / भाषा बदलें" title="Language"><Icon name="translate" /><span className="hide-sm">{t("language")}</span></button>
        <button type="button" className="icon-btn" onClick={cycle} aria-label={dark ? "Use light theme" : "Use dark theme"} title={t("theme")}><Icon name={dark ? "sun" : "moon"} /></button>
      </div>
    </header>
  );
}

/** WAI-ARIA tabs: arrow keys move between tabs, Home/End jump. */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: ReactNode; icon?: IconName; count?: number }[]; value: T; onChange: (v: T) => void; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const key = (e: KeyboardEvent, i: number) => {
    const n = tabs.length;
    const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onChange(tabs[to].id);
    refs.current[to]?.focus();
  };
  return (
    <div className="seg-tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, i) => (
        <button key={tab.id} ref={(el) => { refs.current[i] = el; }} role="tab" id={`tab-${tab.id}`} aria-controls={`panel-${tab.id}`} aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1} onClick={() => onChange(tab.id)} onKeyDown={(e) => key(e, i)}>
          {tab.icon && <Icon name={tab.icon} size={18} />}<span>{tab.label}</span>{tab.count != null && <span className="count">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Badge({ tone = "neutral", icon, children }: { tone?: "neutral" | "brand" | "warn" | "danger" | "info" | "demo"; icon?: IconName; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{icon && <Icon name={icon} size={14} />}{children}</span>;
}

export function ScheduleBadge({ s }: { s: string }) {
  return s === "rx" ? <Badge tone="warn" icon="rx">Prescription</Badge> : s === "restricted" ? <Badge tone="danger" icon="shield">Habit-forming</Badge> : <Badge tone="brand" icon="check">Over the counter</Badge>;
}

export function Skeleton({ lines = 3, tall }: { lines?: number; tall?: boolean }) {
  return <div className="skeleton" aria-busy="true" aria-label="Loading">{tall && <i className="sk-block" />}{Array.from({ length: lines }, (_, i) => <i key={i} style={{ width: `${90 - i * 17}%` }} />)}</div>;
}

export function StateBox({ icon, title, children, action, tone = "neutral" }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode; tone?: "neutral" | "danger" | "warn" }) {
  return (
    <div className={`state state-${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <span className="state-ic"><Icon name={icon} size={22} /></span>
      <div><b>{title}</b>{children && <div className="muted">{children}</div>}{action && <div className="state-act">{action}</div>}</div>
    </div>
  );
}

/**
 * Bottom sheet. Peeks at the bottom with a summary; expands to show everything. It is a
 * non-modal region (the page stays usable), so it's labelled but doesn't trap focus.
 */
export function Sheet({ title, peek, children, open, onOpen, onClose, label }: { title: ReactNode; peek?: ReactNode; children: ReactNode; open: boolean; onOpen: () => void; onClose?: () => void; label: string }) {
  const id = useId();
  return (
    <section className={`sheet${open ? " open" : ""}`} role="region" aria-labelledby={`${id}-t`}>
      <button type="button" className="sheet-handle" aria-expanded={open} aria-controls={`${id}-b`} onClick={open ? onClose : onOpen} aria-label={open ? `Collapse ${label}` : `Expand ${label}`}>
        <i aria-hidden="true" />
      </button>
      <div className="sheet-head" id={`${id}-t`}>{title}</div>
      {!open && peek}
      <div className="sheet-body" id={`${id}-b`} hidden={!open}>{children}</div>
    </section>
  );
}

const rs = (n: number) => `₹${n % 1 ? n.toFixed(2) : n}`;
export type Prices = {
  generic: { code: string; name: string; pack: string; packSize: number | null; mrp: number; perUnit: number | null; source: string } | null;
  ceiling: { perUnit: number; unitText: string; so: string; source: string; effectiveFrom: string } | null;
  quoted: { n: number; min: number; median: number; max: number; days: number } | null;
  comparison: { genericPerUnit: number; ceilingPerUnit: number; savePct: number } | null;
};

/** Generic vs legal maximum vs pharmacist quotes, as bars on one per-unit scale where possible. */
export function PriceCompare({ prices, form }: { prices: Prices | null; form: string }) {
  const { t } = useT();
  if (!prices || (!prices.generic && !prices.ceiling && !prices.quoted)) return <p className="muted">{t("noPrice")}</p>;
  const unit = form === "capsule" ? "capsule" : form === "tablet" ? "tablet" : "unit";
  const bars: { key: string; label: string; value: number; tone: string; note: string; src: string }[] = [];
  if (prices.generic?.perUnit != null) bars.push({ key: "g", label: t("generic"), value: prices.generic.perUnit, tone: "brand", note: `${rs(prices.generic.mrp)} for ${prices.generic.pack}`, src: `PMBJP · ${prices.generic.name}` });
  if (prices.ceiling) bars.push({ key: "c", label: t("ceiling"), value: prices.ceiling.perUnit, tone: "warn", note: `+ GST, per ${prices.ceiling.unitText.replace(/^1\s+/i, "").toLowerCase()}`, src: `NPPA ${prices.ceiling.so}, from ${prices.ceiling.effectiveFrom}` });
  const max = Math.max(...bars.map((b) => b.value), 0.01);
  return (
    <div className="prices">
      {bars.length > 0 && (
        <div className="bars" role="list" aria-label={`Price per ${unit}`}>
          {bars.map((b) => (
            <div key={b.key} className={`bar bar-${b.tone}`} role="listitem">
              <div className="bar-top"><span>{b.label}</span><b>{rs(b.value)}<small> / {unit}</small></b></div>
              <div className="bar-track" aria-hidden="true"><i style={{ width: `${Math.max(4, (b.value / max) * 100)}%` }} /></div>
              <div className="bar-note">{b.note} · <span className="src">{b.src}</span></div>
            </div>
          ))}
        </div>
      )}
      {prices.generic && prices.generic.perUnit == null && (
        <div className="tile tile-brand"><span>{t("generic")}</span><b>{rs(prices.generic.mrp)}</b><small>for {prices.generic.pack} · PMBJP · {prices.generic.name}</small></div>
      )}
      {prices.quoted && (
        <div className="tile"><span>{t("quoted")}</span><b>{rs(prices.quoted.median)}</b><small>median per strip · {rs(prices.quoted.min)}–{rs(prices.quoted.max)} · {prices.quoted.n} quotes, last {prices.quoted.days} days on MediFast</small></div>
      )}
      {prices.comparison && (
        <p className="save"><Icon name="sparkle" size={18} /> <span>The generic costs about <b>{prices.comparison.savePct}% less</b> per {unit} than the legal maximum. Same salt and strength; ask your doctor or pharmacist before switching.</span></p>
      )}
    </div>
  );
}

/** Generated pack illustration (front/back), flipped with a button. Never a brand photo. */
export function PackFlip({ id, label }: { id: string; label: string }) {
  const { t } = useT();
  const [back, setBack] = useState(false);
  useEffect(() => setBack(false), [id]);
  return (
    <figure className={`pack${back ? " flipped" : ""}`}>
      <div className="pack-card">
        <img className="pack-face front" src={`/api/pack/${id}/front.svg`} alt={`${label}: pack illustration, front`} width={640} height={400} fetchPriority="high" />
        <img className="pack-face back" src={`/api/pack/${id}/back.svg`} alt={`${label}: pack illustration, back with composition`} width={640} height={400} loading="lazy" />
      </div>
      <figcaption>
        <span className="muted">{t("illustration")}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBack(!back)} aria-pressed={back}><Icon name="flip" size={16} />{back ? t("front") : t("back")}</button>
      </figcaption>
    </figure>
  );
}

export function DemoBanner() {
  const { t } = useT();
  return <div className="demo-banner" role="note"><Icon name="info" size={16} /><span>{t("demoBanner")}</span></div>;
}

export const rupees = rs;
export const directions = (lat: number, lng: number) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
