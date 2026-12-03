// Map helpers that don't pull in Leaflet (so pages can build pins before the map chunk loads).
/** state: have | tomorrow | alt | no | pending (answer states), open | closed (listed shops), kendra. */
export type MapPin = { id: string | number; lat: number; lng: number; state: string; title: string; label?: string; popup?: string; big?: boolean; pulse?: boolean };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Small HTML card for a pin's popup (escaped). */
export function popupHtml(o: { name: string; lines: string[]; demo?: boolean }) {
  return `<div class="pop"><b>${esc(o.name)}</b>${o.lines.filter(Boolean).map((l) => `<span>${esc(l)}</span>`).join("")}${o.demo ? '<span class="pop-demo">Demo · fictional</span>' : ""}</div>`;
}
