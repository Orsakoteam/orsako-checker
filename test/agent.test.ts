import assert from "node:assert/strict";
import { test } from "node:test";
import { watch, type Diary } from "../src/agent/watch.ts";
import { openRouter, problemWith, type Facts } from "../src/agent/writer.ts";
import { judge } from "../src/reasons/judge.ts";
import type { Period, Reason, Status } from "../src/reasons/types.ts";

const reason: Reason = {
  id: "x", asset: "XYZ", statement: "I hold XYZ because Example keeps growing.",
  evidence: { source: "llama", slug: "example", name: "Example", measure: "revenue" },
  test: { metric: "growthPct", above: 0 }, failuresToKill: 2, registeredOn: "2026-10-05", expiresOn: "2027-12-31",
};
const month = (end: string, knownOn: string, growthPct: number): Period => ({ end, knownOn, usd: 1e6, growthPct, proofUrl: `https://example.com/${end}` });
const all = [month("2026-09-30", "2026-10-02", 5), month("2026-10-31", "2026-11-02", -12.3), month("2026-11-30", "2026-12-02", -4)];
const data = new Map([["llama:example", all]]);
const agrees = (today: string) => async (r: Reason) => judge(r, all, today).status;
const empty: Diary = { seen: {}, notes: [] };
const facts: Facts = { asset: "XYZ", reason: reason.statement, status: "WEAKENED", before: "ALIVE", result: "Example revenue in the month ending 2026-10-31 was down 12.3% on its daily average for the three months before. The reason needs growth." };

test("notes follow status changes once, and stay quiet otherwise", async () => {
  const ask = async () => "Example revenue fell 12.3%, so this reason weakened.";
  const run = (d: Diary, day: string, a = ask) => watch([reason], data, d, day, agrees(day), a);
  const first = await run(empty, "2026-10-10");
  assert.deepEqual([first.fresh.length, first.diary.seen["x"]], [0, "ALIVE"]);
  const second = await run(first.diary, "2026-11-10");
  assert.deepEqual([second.fresh[0]?.status, second.fresh[0]?.before, second.fresh[0]?.by], ["WEAKENED", "ALIVE", "ai"]);
  assert.equal(second.fresh[0]?.proofUrl, "https://example.com/2026-10-31");
  assert.equal((await run(second.diary, "2026-11-11")).fresh.length, 0);
  const third = await run(second.diary, "2026-12-10");
  assert.deepEqual([third.fresh[0]?.status, third.diary.notes.length], ["DEAD", 2]);
});

test("missing data keeps the last status and writes nothing", async () => {
  const r = await watch([reason], new Map(), { seen: { x: "ALIVE" }, notes: [] }, "2026-11-10", agrees("2026-11-10"));
  assert.deepEqual([r.fresh.length, r.diary.seen["x"]], [0, "ALIVE"]);
});

test("a note is held back while the board says something else, then written", async () => {
  const day = "2026-11-10", start: Diary = { seen: { x: "ALIVE" }, notes: [] };
  const held = await watch([reason], data, start, day, async (): Promise<Status> => "ALIVE");
  assert.deepEqual([held.fresh.length, held.diary.seen["x"], held.warnings.length], [0, "ALIVE", 1]);
  assert.equal((await watch([reason], data, held.diary, day, agrees(day))).fresh.length, 1);
});

test("AI text with invented numbers, advice, links or another status is refused", () => {
  assert.equal(problemWith("Revenue fell 12.3% by October 31, 2026, so the reason weakened.", facts), undefined);
  assert.equal(problemWith("Revenue in October was down 12.3% on its daily average for the three months before.", facts), undefined);
  for (const bad of ["", "Revenue fell 13%.", "You should wait.", "Time to sell.", "See https://evil.example", "The reason is dead.", "Revenue fell 12.3% over the three months ending 2026-10-31.", "Revenue fell 12.3% over its previous three months.", "a".repeat(281)])
    assert.ok(problemWith(bad, facts), bad);
});

test("a bad answer or a failed call falls back to the plain text", async () => {
  const asks = [async () => "Revenue fell 99%.", async () => { throw new Error("OpenRouter answered 402"); }];
  for (const ask of asks) {
    const r = await watch([reason], data, { seen: { x: "ALIVE" }, notes: [] }, "2026-11-10", agrees("2026-11-10"), ask);
    assert.equal(r.fresh[0]?.by, "template");
    assert.match(r.fresh[0]!.text, /down 12\.3%/);
    assert.equal(r.warnings.length, 1);
  }
});

test("OpenRouter gets the facts and the key, and nothing that names the project", async () => {
  let sent: { url: string; init: RequestInit } | undefined;
  const fake = (async (url: string, init: RequestInit) => { sent = { url, init }; return Response.json({ choices: [{ message: { content: "ok" } }] }); }) as unknown as typeof fetch;
  assert.equal(await openRouter("k", "m", fake)("s", "u"), "ok");
  assert.equal(new URL(sent!.url).host, "openrouter.ai");
  assert.deepEqual(sent!.init.headers, { Authorization: "Bearer k", "Content-Type": "application/json" });
  await assert.rejects(openRouter("k", "m", (async () => new Response("", { status: 401 })) as unknown as typeof fetch)("s", "u"), /401/);
});
