import { createHash } from "node:crypto";
import type { Answer, MediFast } from "../domain/medifast.ts";

type Profile = { reply: number; delay: number; stock: number };
/** Used when the simulator stands in for a demo pharmacy that a person was meant to drive. */
const STAND_IN: Profile = { reply: 1, delay: 0, stock: 0.7 };
/** How long a human-driven demo pharmacy (Studio's Pinkcity, a web console) gets before the simulator answers for it. */
export const FALLBACK_MS = 20_000;

/** 0..1, stable for the same inputs, so a simulated shop's shelf is consistent all day. */
const unit = (...parts: (string | number)[]) => createHash("sha256").update(parts.join("|")).digest().readUInt32BE(0) / 2 ** 32;
/** The calendar day in India (IST), so a shop's shelf doesn't change at 5:30 am. */
const istDay = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);

/**
 * Plays the fictional demo pharmacies. Each has a reply rate, typical reply delay and
 * shelf depth. It answers through the same domain calls a human pharmacist uses, and it
 * never quotes prices: inventing those would be fabricated data.
 */
export function createSimulator(mf: MediFast, opts: { speed?: number; random?: () => number } = {}) {
  let speed = opts.speed ?? 1;
  const random = opts.random ?? Math.random;
  const timers = new Set<NodeJS.Timeout>();
  const later = (ms: number, fn: () => void, scaled = true) => {
    const t = setTimeout(() => { timers.delete(t); try { fn(); } catch { /* the ask may have closed meanwhile */ } }, Math.max(0, scaled ? ms * speed : ms));
    t.unref?.();
    timers.add(t);
  };
  const profileOf = (pharmacyId: number): Profile | null => {
    const p = mf.pharmacies.get(pharmacyId);
    return p?.sim ? JSON.parse(p.sim) : null;
  };

  function decide(pharmacyId: number, productId: string, profile: Profile): Answer {
    const day = istDay(mf.now());
    const u = unit(pharmacyId, productId, day);
    if (u < profile.stock) return "have";
    const v = unit("alt", pharmacyId, productId, day);
    return v < 0.45 ? "tomorrow" : v < 0.6 ? "alt" : "no";
  }

  /** Marks arrive a beat apart, like a person checking shelves, then the answer is sent. */
  function play(recipientId: number, profile: Profile, delayMs: number) {
    const r = mf.answers.get(recipientId);
    if (!r) return;
    const ph = mf.pharmacies.get(r.pharmacy_id)!;
    const ask = mf.asks.get(r.ask_id)!;
    ask.items.forEach((item, i) => later(delayMs * (0.4 + (0.4 * i) / ask.items.length), () => mf.answers.mark(recipientId, ph.owner_id, i, decide(ph.id, item.productId, profile))));
    later(delayMs, () => mf.answers.submit(recipientId, ph.owner_id, { fill: "no", channel: "simulated" }));
  }

  return {
    get speed() { return speed; },
    setSpeed(s: number) { speed = Math.max(0, Math.min(4, s)); },
    onRequest(recipientId: number) {
      const r = mf.answers.get(recipientId);
      if (!r) return;
      const profile = profileOf(r.pharmacy_id);
      if (!profile || random() > profile.reply) return; // some shops are busy and never answer
      play(recipientId, profile, profile.delay * 1000 * (0.6 + random() * 0.8));
    },
    /**
     * A demo pharmacy that a person drives (Studio's pharmacist, the web console). If nobody is
     * at that desk, or nobody answers within FALLBACK_MS, the simulator answers so no demo row
     * stays on "Checking…" forever. Real (non-demo) pharmacies are never answered for.
     */
    onUnattended(recipientId: number, present: () => boolean) {
      const r = mf.answers.get(recipientId);
      if (!r || !mf.pharmacies.get(r.pharmacy_id)?.demo) return;
      // Speed 0 (tests, instant sims) still gives a person the full window. Presence is checked
      // when the timer fires, not when the request is created: a console may connect a moment later.
      const scale = speed === 0 ? 1 : Math.min(1, speed);
      const answer = () => { if (mf.answers.get(recipientId)?.state === "pending") play(recipientId, STAND_IN, 1500); };
      later((FALLBACK_MS / 3) * scale, () => (present() ? later(((2 * FALLBACK_MS) / 3) * scale, answer, false) : answer()), false);
    },
    onReservation(reservationId: string, status: string) {
      if (status !== "held") return;
      const res = mf.reservations.get(reservationId)!;
      const owner = mf.pharmacies.get(res.pharmacy_id)!.owner_id;
      later(12_000 + random() * 10_000, () => mf.reservations.update(reservationId, owner, "ready"));
    },
    stop() { timers.forEach(clearTimeout); timers.clear(); },
  };
}
export type Simulator = ReturnType<typeof createSimulator>;
