import { test } from "node:test";
import assert from "node:assert/strict";
import { dayClock } from "./helpers.ts";
import { createApp, PERSONAS } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { isQuestion, safetyGate } from "../src/rag/rag.ts";
import type { Fetcher } from "../src/net/http.ts";

// A fake OpenAI-compatible model server (what Ollama / Groq / OpenRouter speak).
function fakeLlm(reply: (prompt: string) => string | Error) {
  const prompts: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    if (!url.endsWith("/chat/completions")) return new Response("not found", { status: 404 });
    const body = JSON.parse(String(init?.body));
    const prompt = body.messages.at(-1).content as string;
    prompts.push(prompt);
    const r = reply(prompt);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: r } }] }), { status: 200 });
  };
  return { fetcher, prompts };
}
const boot = (llm?: ReturnType<typeof fakeLlm>) =>
  createApp(loadConfig({ DATABASE_PATH: ":memory:", DEMO_SPEED: "0", TELEGRAM_BOT_TOKEN: "", PUBLIC_URL: "", EXTERNAL_LOOKUPS: "false",
    ...(llm ? { LLM_BASE_URL: "http://localhost:11434/v1", LLM_MODEL: "qwen2.5:3b" } : {}) }), { extract: async () => "", fetcher: llm?.fetcher, now: dayClock });

test("retrieval finds the right facts in our own data, offline, with no model", async () => {
  const app = boot();
  const top = (q: string) => app.rag.retrieve(q, 3).map((d) => d.title);
  assert.ok(top("difference between pan 40 and pan d").includes("Pan-D capsule"));
  assert.ok(top("difference between pan 40 and pan d").includes("Pan 40 tablet"));
  assert.ok(top("is dolo same as crocin").some((t) => /Dolo 650|Crocin 650|Paracetamol/.test(t)), "brand names expand to their salt");
  assert.equal(top("how does reservation work")[0], "Reserving and picking up a medicine", "stemming: reservation ≈ reserving");
  const a = await app.rag.answer("is dolo and crocin same?");
  assert.equal(a.mode, "extractive");
  assert.match(a.answer, /Paracetamol 650 mg[\s\S]*\[1\]/);
  assert.ok(a.citations.length >= 1 && a.citations[0].source === "MediFast catalog");
  assert.equal((await app.rag.answer("what is xyzzy?")).mode, "none");
  app.stop();
});

test("safety comes before retrieval: emergencies, self-harm, doses and symptom advice get fixed answers", () => {
  assert.equal(safetyGate("chest pain ho raha hai")?.safety, "emergency");
  assert.match(safetyGate("he took an overdose")!.answer, /112/);
  assert.match(safetyGate("i want to kill myself")!.answer, /14416/);
  assert.equal(safetyGate("how much dolo 650 should I take?")?.safety, "dosing");
  assert.equal(safetyGate("can i take pan 40 with alcohol")?.safety, "dosing");
  assert.equal(safetyGate("which medicine for fever?")?.safety, "recommendation");
  assert.equal(safetyGate("bukhar ke liye konsi dawa lu")?.safety, "recommendation");
  assert.equal(safetyGate("what is pan d?"), null);
  assert.ok(isQuestion("what is pan d") && isQuestion("dolo vs crocin?") && !isQuestion("dolo 650, pan 40"));
});

test("a free model writes the answer only from cited sources; anything unsupported falls back", async () => {
  const good = fakeLlm(() => "Pan 40 has only pantoprazole, while Pan-D also has domperidone [1][2]. Both need a prescription [1].");
  let app = boot(good);
  let a = await app.rag.answer("difference between pan 40 and pan d?");
  assert.equal(a.mode, "llm");
  assert.match(good.prompts[0], /Sources:\n\[1\]/, "the model sees numbered sources");
  assert.deepEqual(a.citations.map((c) => c.n), [1, 2]);
  assert.equal((await app.rag.answer("how much pan 40 should I take?")).mode, "safety", "the model is never asked about doses");
  assert.equal(good.prompts.length, 1);
  app.stop();

  for (const [name, model] of [
    ["no citations", fakeLlm(() => "Pan-D is better for acidity.")],
    ["citation to a source that wasn't given", fakeLlm(() => "Yes [9].")],
    ["dosing slipped in", fakeLlm(() => "Take 1 tablet twice a day [1].")],
    ["model offline", fakeLlm(() => new Error("connect ECONNREFUSED"))],
  ] as const) {
    app = boot(model);
    a = await app.rag.answer("difference between pan 40 and pan d?");
    assert.equal(a.mode, "extractive", name);
    assert.match(a.answer, /Pantoprazole 40 mg/, name);
    app.stop();
  }
});

test("Telegram: questions get sourced answers, emergencies get 112/108, medicine names still work", async () => {
  const app = boot();
  const s = app.studio!;
  const C = PERSONAS.customer;
  const last = () => s.fake.snapshot(C.id).messages.at(-1)!;
  await s.input.text(C, "how does reservation work?");
  assert.match(last().text, /pickup code[\s\S]*Sources: \[1\] Reserving and picking up a medicine \(MediFast help\)/);
  await s.input.text(C, "is dolo and crocin same?");
  assert.match(last().text, /Paracetamol 650 mg[\s\S]*Sources:/);
  await s.input.text(C, "chest pain hai, kya karun");
  assert.match(last().text, /🚑[\s\S]*112 or 108/);
  await s.input.text(C, "how much dolo should I take?");
  assert.match(last().text, /can't advise on doses/);
  await s.input.text(C, "Dolo 650");
  assert.match(last().text, /Dolo 650/);
  assert.ok(last().inline!.flat().some((b) => /Add to list/.test(b.text)), "a plain medicine name still goes to the finder");
  app.stop();
});
