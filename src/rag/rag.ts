// Retrieval-augmented answers to medicine and MediFast questions, at no cost.
//
//   question ──▶ safety gate ──▶ retrieve (SQLite FTS5, BM25) ──▶ generate ──▶ check ──▶ answer + sources
//                (no model)       from our own data only            (optional free LLM)   (citations)
//
// - Retrieval runs inside SQLite (FTS5 + BM25 ranking), offline, with no API key. The corpus is
//   our own data: the catalog, per-salt facts, the official Jan Aushadhi list when imported,
//   and the product FAQ (data/faq.md).
// - Generation is optional. Any OpenAI-compatible chat endpoint works: Ollama on the same
//   machine (free, offline), or a free hosted tier (Groq, OpenRouter free models). Without one,
//   the answer is assembled from the retrieved passages (extractive).
// - The model may only rephrase what the sources say. Its reply must cite them as [n]; if it
//   doesn't, or it looks like dosing advice, it is discarded and the extractive answer is used.
// - Emergencies, dosing and "what should I take for…" questions are handled before any model
//   runs, with fixed, safe text.
import { readFileSync } from "node:fs";
import type { DB } from "../db/db.ts";
import { label, type Catalog } from "../catalog/catalog.ts";
import { GROUPS, type KnowledgeBase, loadJanAushadhi, type JanData } from "../kb/kb.ts";
import type { Http } from "../net/http.ts";

export type Doc = { id: string; title: string; body: string; source: string; kind: "product" | "salt" | "jan" | "faq" };
export type Citation = { n: number; title: string; source: string };
export type RagAnswer = {
  answer: string;
  citations: Citation[];
  mode: "llm" | "extractive" | "safety" | "none";
  safety?: "emergency" | "self-harm" | "dosing" | "recommendation";
};
export type LlmConfig = { baseUrl: string; model: string; apiKey?: string; timeoutMs?: number };

// ───────────── Safety gate (deterministic; runs before retrieval and any model) ─────────────
const EMERGENCY = /\b(chest pain|heart attack|can'?t breathe|cannot breathe|not breathing|breathing (?:problem|difficulty|trouble)|saans nahi|unconscious|behosh|fainted|seizure|fits?\b|convulsion|overdose|poison(?:ing|ed)?|zeher|stroke|heavy bleeding|bleeding heavily|snake ?bite|severe allergic|anaphyla)/i;
const SELF_HARM = /\b(suicid\w*|kill myself|end my life|self[- ]harm|marna chahta|marna chahti|jeena nahi)/i;
const DOSING = /\b(how (?:much|many)|dose|dosage|kitni (?:goli|tablet|baar)|kitna (?:lena|le)|how often|times a day|baar din|safe (?:to take|with|for|in pregnancy|during pregnancy)|can i take|kya (?:main|mai) le sakt|with alcohol|daaru ke saath|for (?:my )?(?:child|baby|kid)s?\b|pregnan)/i;
const RECOMMEND = /\b(which|what|best|konsi|kaunsi|kaun si|koi) (?:medicine|tablet|dawa|dawai|goli|drug)s? (?:for|to|se|ke liye)|\b(medicine|dawa|dawai|tablet|goli) (?:for|ke liye) (?:fever|cold|cough|pain|headache|acidity|loose motion|diarrh|vomit|bukhar|sardi|khansi|dard)|\b(?:fever|cold|cough|pain|headache|acidity|bukhar|sardi|khansi|dard)\w* (?:ke liye|for|mein|me) (?:konsi|kaunsi|kaun si|which|best|koi|kya) (?:medicine|tablet|dawa|dawai|goli)/i;

/** Only the life-safety part of the gate: used on every chat message, not just questions. */
export function urgentGate(q: string): RagAnswer | null {
  const g = safetyGate(q);
  return g && (g.safety === "emergency" || g.safety === "self-harm") ? g : null;
}

export function safetyGate(q: string): RagAnswer | null {
  if (SELF_HARM.test(q))
    return { mode: "safety", safety: "self-harm", citations: [], answer: "You don't have to face this alone. Please call Tele-MANAS on 14416 (free, 24×7), or 112 if you are in immediate danger. Talk to someone you trust nearby." };
  if (EMERGENCY.test(q))
    return { mode: "safety", safety: "emergency", citations: [], answer: "This sounds like an emergency. Call 112 or 108 (ambulance) now. Don't wait to find a medicine." };
  if (DOSING.test(q))
    return { mode: "safety", safety: "dosing", citations: [], answer: "I can't advise on doses, combinations, or use in pregnancy or for children. Please ask your doctor or the pharmacist. I can tell you what a medicine contains, its brands, and where to get it." };
  if (RECOMMEND.test(q))
    return { mode: "safety", safety: "recommendation", citations: [], answer: "I can't recommend a medicine for a symptom. A doctor or pharmacist can. If you already have a prescription, tell me the medicine name and I'll find who has it near you." };
  return null;
}

// ───────────── Corpus ─────────────
export function buildCorpus(catalog: Catalog, kb: KnowledgeBase, jan: JanData | null, faq: string): Doc[] {
  const docs: Doc[] = [];
  const rx = (s: string) => (s === "rx" ? "Prescription medicine (℞)." : s === "restricted" ? "Habit-forming, restricted medicine: needs a prescription and is never broadcast." : "Over the counter.");
  for (const p of catalog.products) {
    const same = kb.sameAs(p).map((o) => o.brand);
    docs.push({
      id: `product:${p.id}`, kind: "product", source: "MediFast catalog", title: label(p),
      body: `${label(p)} contains ${p.composition}. Form: ${p.form}${p.release ? `, ${p.release}` : ""}. ${rx(p.schedule)} Group: ${GROUPS[p.category] ?? p.category}.` +
        (same.length ? ` Other brands with the same composition: ${same.join(", ")}.` : ""),
    });
  }
  const salts = new Set(catalog.products.flatMap((p) => p.ingredients.map((i) => i.name)));
  for (const s of salts) {
    const i = kb.info(s);
    docs.push({
      id: `salt:${s}`, kind: "salt", source: "MediFast catalog", title: i.salt,
      body: `${i.salt} is an ingredient in: ${i.products.map((p) => label(p)).join(", ")}. Group: ${i.groups.join(", ") || "not listed"}. ` +
        (i.prescription === "yes" ? "Medicines with only this ingredient need a prescription." : i.prescription === "some" ? "Some combinations containing it need a prescription." : "Products with it in our catalog are over the counter.") +
        (i.jan.length ? ` Jan Aushadhi generics: ${i.jan.map((j) => `${j.name}${j.mrp != null ? ` (MRP ₹${j.mrp})` : ""}`).join("; ")}.` : ""),
    });
  }
  for (const j of jan?.items ?? [])
    docs.push({ id: `jan:${j.code}`, kind: "jan", source: `${jan!.source} (${jan!.asOf})`, title: j.name, body: `Jan Aushadhi generic ${j.name}, pack ${j.unit}${j.mrp != null ? `, MRP ₹${j.mrp}` : ""}${j.group ? `, group ${j.group}` : ""}.` });
  for (const block of faq.split(/^# /m).filter((b) => b.trim())) {
    const [title, ...rest] = block.split("\n");
    docs.push({ id: `faq:${title.trim().toLowerCase().replace(/\W+/g, "-")}`, kind: "faq", source: "MediFast help", title: title.trim(), body: rest.join(" ").replace(/\s+/g, " ").trim() });
  }
  return docs;
}

// ───────────── Index + retrieval ─────────────
const STOP = new Set("a an the is are was were be to of in on for and or with what whats which who how does do can i me my you your it its this that there about tell kya hai hota ka ki ke ko se mein me main aur ya bhi please pls".split(" "));

export function createRag(db: DB, catalog: Catalog, kb: KnowledgeBase, opts: { http?: Http | null; llm?: LlmConfig | null; jan?: JanData | null; faq?: string } = {}) {
  const jan = opts.jan === undefined ? loadJanAushadhi() : opts.jan;
  const faq = opts.faq ?? readFileSync(new URL("../../data/faq.md", import.meta.url), "utf8");
  const docs = buildCorpus(catalog, kb, jan, faq);
  const byId = new Map(docs.map((d) => [d.id, d]));
  db.exec("DROP TABLE IF EXISTS temp.rag; CREATE VIRTUAL TABLE temp.rag USING fts5(id UNINDEXED, title, body, tokenize = 'porter unicode61 remove_diacritics 2');");
  const ins = db.prepare("INSERT INTO temp.rag(id, title, body) VALUES (?,?,?)");
  for (const d of docs) ins.run(d.id, d.title, d.body);
  const search = db.prepare("SELECT id, bm25(rag, 4.0, 1.0) AS score FROM temp.rag WHERE rag MATCH ? ORDER BY score LIMIT ?");

  /** Brand names in the question become their salt names too, so "dolo vs crocin" finds paracetamol facts. */
  function terms(q: string): string[] {
    const words = q.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));
    const extra = kb.salts(q).flatMap((s) => s.toLowerCase().split(/\s+/));
    return [...new Set([...words, ...extra])].slice(0, 12);
  }
  function retrieve(q: string, k = 5): Doc[] {
    const t = terms(q);
    if (!t.length) return [];
    const expr = t.map((w) => `"${w.replace(/"/g, "")}"${w.length > 3 ? "*" : ""}`).join(" OR ");
    try {
      return (search.all(expr, k) as { id: string }[]).map((r) => byId.get(r.id)!).filter(Boolean);
    } catch {
      return [];
    }
  }

  function extractive(q: string, hits: Doc[]): RagAnswer {
    if (!hits.length) return { mode: "none", citations: [], answer: "I don't have information on that in my sources. Try a medicine name (for example Dolo 650) or ask a pharmacist." };
    const top = hits.slice(0, 2);
    return {
      mode: "extractive",
      citations: top.map((d, i) => ({ n: i + 1, title: d.title, source: d.source })),
      answer: top.map((d, i) => `${d.body} [${i + 1}]`).join("\n\n"),
    };
  }

  const SYSTEM =
    "You answer questions for MediFast, an app that finds which nearby pharmacy has a medicine. " +
    "Use ONLY the numbered sources. Cite every sentence with its source number in square brackets, like [1]. " +
    "If the sources don't answer the question, say exactly: \"I don't have that information.\" " +
    "Never give doses, never recommend a medicine for a symptom, never say a medicine is safe for someone, never diagnose. " +
    "Reply in 2–4 short sentences, in the same language as the question (English, Hindi or Hinglish).";
  const DOSE_LIKE = /\b(take|lein|lijiye|lo)\b[^.]{0,30}\b\d+\s*(tablet|goli|times|baar|mg)\b|\b\d+\s*(?:times|baar) (?:a|per|din)\b/i;

  async function generate(q: string, hits: Doc[]): Promise<RagAnswer | null> {
    if (!opts.llm || !opts.http || !hits.length) return null;
    const sources = hits.map((d, i) => `[${i + 1}] ${d.title}: ${d.body}`).join("\n");
    try {
      const res = await opts.http.getJson<{ choices?: { message?: { content?: string } }[] }>(`${opts.llm.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        timeoutMs: opts.llm.timeoutMs ?? 20_000,
        headers: { "content-type": "application/json", ...(opts.llm.apiKey ? { authorization: `Bearer ${opts.llm.apiKey}` } : {}) },
        body: JSON.stringify({
          model: opts.llm.model,
          temperature: 0.1,
          max_tokens: 300,
          messages: [{ role: "system", content: SYSTEM }, { role: "user", content: `Sources:\n${sources}\n\nQuestion: ${q}` }],
        }),
      });
      const text = (res.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
      const cited = [...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
      const valid = cited.length > 0 && cited.every((n) => n >= 1 && n <= hits.length);
      if (!text || text.length > 1200 || !valid || DOSE_LIKE.test(text)) return null; // unsupported or unsafe: fall back
      const used = [...new Set(cited)].sort((a, b) => a - b);
      return { mode: "llm", answer: text, citations: used.map((n) => ({ n, title: hits[n - 1].title, source: hits[n - 1].source })) };
    } catch {
      return null; // model down or slow: the extractive answer still works
    }
  }

  async function answer(question: string): Promise<RagAnswer> {
    const q = question.trim().slice(0, 300);
    const gate = safetyGate(q);
    if (gate) return gate;
    const hits = retrieve(q);
    return (await generate(q, hits)) ?? extractive(q, hits);
  }

  return { answer, retrieve, size: docs.length, llm: !!opts.llm };
}
export type Rag = ReturnType<typeof createRag>;

/** Looks like a question rather than a medicine list ("dolo 650, pan 40"). */
export const isQuestion = (t: string) =>
  /\?\s*$/.test(t) || /^(what|why|how|when|where|which|who|is|are|can|does|do|should|difference|kya|kyun|kaise|kab|kahan|kaun)\b/i.test(t.trim()) || /\b(kya hai|ka fark|difference between)\b/i.test(t);
