// Opening hours in India Standard Time. Stored as "24x7" or "HH:MM-HH:MM" (closing may be 24:00
// or after midnight, e.g. "18:00-02:00"). Unknown hours count as open: the shop controls
// whether it accepts requests with Close/Open in the bot.
const IST_MIN = 330;
const toMin = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + (m || 0); };
const fmt = (min: number) => {
  const h = Math.floor((min % 1440) / 60), m = min % 60;
  const ampm = h === 0 ? "midnight" : null;
  if (ampm && m === 0) return "midnight";
  const h12 = h % 12 || 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
};

export type OpenState = { open: boolean; label: string; allDay: boolean };

export function openState(hours: string | null | undefined, now: number): OpenState {
  if (!hours) return { open: true, label: "", allDay: false };
  if (/^24x7$/i.test(hours)) return { open: true, label: "Open 24 hours", allDay: true };
  const m = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(hours);
  if (!m) return { open: true, label: "", allDay: false };
  const t = Math.floor((now / 60_000 + IST_MIN) % 1440);
  const from = toMin(m[1]), to = toMin(m[2]);
  const open = from <= to ? t >= from && t < to : t >= from || t < to;
  return { open, label: open ? `Open till ${fmt(to)}` : `Closed · opens ${fmt(from)}`, allDay: false };
}
