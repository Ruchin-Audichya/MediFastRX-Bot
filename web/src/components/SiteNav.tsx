import { Logo } from "./Logo.tsx";

/** Top bar: the logo and one action, Telegram. Nothing else competes with the search. */
export function SiteNav({ bot }: { bot?: string | null; current?: string }) {
  const tg = bot ? `https://t.me/${bot}` : null;
  return (
    <nav className="nav">
      <div className="wrap">
        <Logo />
        <div className="nav-links">
          {tg ? <a className="btn btn-primary btn-sm" href={tg}>Open in Telegram</a> : <a className="btn btn-light btn-sm" href="/studio">Try the demo</a>}
        </div>
      </div>
    </nav>
  );
}
