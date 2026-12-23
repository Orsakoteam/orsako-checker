import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { amountsNotIn, answer, type Desk, type Source } from "../src/chat/answer.ts";
import { CatalogError } from "../src/catalog/get.ts";
import { runFormula, type Unit } from "../src/chat/formula.ts";
import { HolderError } from "../src/token/holder.ts";
import { makeChatServer, NotCharged, type Options } from "../src/chat/server.ts";
import type { Period } from "../src/reasons/types.ts";

const ends = ["2026-07-31", "2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30"];
const periods: Period[] = [10e6, 20e6, 30e6, 40e6, 50e6].map((usd, i) => ({ end: ends[i]!, knownOn: ends[i]!, usd, ...(i ? { growthPct: i * 10 } : {}), proofUrl: "https://example.com" }));
const xyz: Source = { id: "llama:x", ticker: "XYZ", evidence: { source: "llama", slug: "x", name: "Example", measure: "revenue" }, periods };
const foreign: Source = { id: "stock:7|revenue", ticker: "FOR", evidence: { source: "sec", cik: 7, tag: "ifrs-full/Revenue", every: "year", currency: "EUR", name: "Foreign", measure: "revenue" }, periods: [{ end: "2025-12-31", knownOn: "2026-03-01", usd: 5e12, growthPct: 12, proofUrl: "https://example.com" }] };
const desk: Desk = {
  rent: async (gpu, maxPerHour) => ({ gpu, withinLimit: maxPerHour >= 2.56, why: "NVIDIA H100 costs $2.56 an hour on Akash now." }),
  find: async () => [{ id: "crypto:x", kind: "crypto", ticker: "XYZ", name: "Example" }],
  numbers: async (asset) => {
    if (asset === "XYZ") return xyz;
    if (asset === "FOR") return foreign;
    if (asset === "DOWN") throw new Error("secret address returned 500");
    throw new CatalogError(`No asset matches "${asset}".`);
  },
};
const today = "2026-12-20";
const use = (name: string, args: object) => ({ content: null, tool_calls: [{ id: "1", function: { name, arguments: JSON.stringify(args) } }] });

test("formulas are calculated by our own small parser", () => {
  const cases: [string, number, Unit][] = [["last(usd)", 50e6, "usd"], ["(last(usd)/nth(usd,4)-1)*100", 400, "percent"], ["avg(usd,2)", 45e6, "usd"], ["min(growth,4)", 10, "percent"], ["max(usd,5)-sum(usd,2)", -40e6, "usd"], ["-2+3*4", 10, "ratio"], ["last(usd)>avg(usd,5)", 1, "yesno"], ["last(growth) < 3", 0, "yesno"], ["last(usd)>60000000", 0, "yesno"]];
  for (const [f, want, unit] of cases) assert.equal(runFormula(f, periods, unit), want, f);
  for (const f of ["", "process", "last(price)", "avg(usd)", "avg(usd,9)", "nth(usd,5)", "avg(usd,0)", "avg(growth,5)", "1/0", "1 2", "last(usd", "constructor(usd)", "1;1", "(".repeat(150), "1".repeat(201)])
    assert.throws(() => runFormula(f, periods, "ratio"), Error, f);
  // Dollars and plain numbers do not mix, and the result must be in the unit the AI named.
  const mixed: [string, Unit][] = [["(sum(usd,2)/sum(usd,4)-sum(usd,2)-1)*100", "percent"], ["last(usd)-1", "usd"], ["last(usd)", "percent"], ["last(usd)/nth(usd,1)", "usd"], ["last(usd)*last(usd)", "usd"], ["last(usd)>avg(usd,2)", "ratio"], ["last(growth)", "yesno"], ["last(usd)>last(growth)", "yesno"]];
  for (const [f, unit] of mixed) assert.throws(() => runFormula(f, periods, unit), Error, f);
});

test("amounts that are not ours are found, in English and Indonesian, with rounding allowed", () => {
  const known = 'down 41.0% and $639.45K, needs $1.00M, "usd":"$84.86M"';
  assert.deepEqual(amountsNotIn("It fell 41% to $639K, under $1M. Turun 41,0 persen ke $639,45 ribu dalam 3 bulan, 2026.", known), []);
  assert.deepEqual(amountsNotIn("It fell 42% to $2B and $84.9M, $85.2M.", known), ["42%", "$2B", "$85.2M"]);
  assert.deepEqual(amountsNotIn("It made $1,000.50, then $1.000,50, then $1,234,567.", "$1000.5 and $1234567"), []);
  assert.deepEqual(amountsNotIn("It made $1,000.70.", "$1000.5"), ["$1,000.70"]);
});

test("the AI gets our rule and its own formula, and both reach the visitor", async () => {
  const sent: any[] = [];
  const replies = [use("check_reason", { asset: "XYZ", kind: "crypto", measure: "revenue", held: "ABC", metric: "growthPct", above: 0 }), use("run_formula", { asset: "XYZ", kind: "crypto", measure: "revenue", label: "Four month change", formula: "(last(usd)/nth(usd,4)-1)*100", unit: "percent" }), { content: "**Up 40.0%**, above 0%, and 400.0% over four months. From memory, $9B." }];
  const a = await answer([{ role: "user", content: "XYZ grows" }], desk, today, async (r) => (sent.push(structuredClone(r)), replies[sent.length - 1]));
  assert.deepEqual(a.checks.map((c) => c.kind), ["rule", "formula"]);
  assert.equal(a.checks[0]!.kind === "rule" && a.checks[0]!.asset, "ABC");
  assert.deepEqual(a.sources.map((s) => s.id), ["llama:x"]);
  assert.match(sent[1].messages.at(-1).content, /ALIVE/);
  assert.match(sent[2].messages.at(-1).content, /400\.0%/);
  assert.deepEqual(a.notOurs, ["$9B"]);
  assert.doesNotMatch(a.text, /\*/);
});

test("at most two formulas are shown", async () => {
  let n = 0;
  const a = await answer([{ role: "user", content: "hi" }], desk, today, async (r) =>
    r.tool_choice === "none" ? { content: "done" } : use("run_formula", { asset: "XYZ", kind: "crypto", measure: "revenue", label: "x", formula: `avg(usd,${++n})`, unit: "usd" }));
  assert.deepEqual([a.checks.length, n], [2, 4]);
});

test("wrong tool calls come back as errors, and the AI cannot loop forever", async () => {
  let n = 0;
  const a = await answer([{ role: "user", content: "hi" }], desk, today, async (r) => {
    n++;
    if (r.tool_choice === "none") return { content: "done" };
    return use(n === 1 ? "check_reason" : "nope", { asset: "MISSING", kind: "crypto", measure: "revenue", metric: "usd", above: 1 });
  });
  assert.deepEqual([a.checks.length, n], [0, 5]);
  await assert.rejects(answer([{ role: "user", content: "hi" }], desk, today, async () => ({ content: "" })));
});

test("foreign numbers keep their currency, and a failed source is admitted without details", async () => {
  const told: string[] = [];
  const calls = [
    use("check_reason", { asset: "FOR", kind: "crypto", measure: "revenue", metric: "usd", above: 1 }),
    use("check_reason", { asset: "FOR", kind: "crypto", measure: "revenue", metric: "growthPct", above: 0 }),
    use("check_reason", { asset: "DOWN", kind: "crypto", measure: "revenue", metric: "growthPct", above: 0 }),
    use("find_asset", { query: "xyz" }),
    { content: "It grew 12.0%." },
  ];
  let n = 0;
  const a = await answer([{ role: "user", content: "hi" }], desk, today, async (r) => {
    const last = r.messages.at(-1) as { role: string; content: string };
    if (last.role === "tool") told.push(last.content);
    return calls[n++];
  });
  assert.match(told[0]!, /reports in EUR/);
  assert.match(told[1]!, /"per":"year".*EUR 5\.00T/);
  assert.match(told[1]!, /whole year/);
  assert.match(told[2]!, /did not answer/);
  assert.doesNotMatch(told[2]!, /secret/);
  assert.match(told[3]!, /crypto:x/);
  assert.deepEqual([a.checks.length, a.notOurs], [1, []]);
});

async function withServer(o: Partial<Options>, run: (post: (body?: unknown, headers?: Record<string, string>) => Promise<Response>, base: string) => Promise<void>) {
  const server = makeChatServer({ desk, rents: async () => [{ slug: "h100", offers: [] }], source: async () => xyz, call: async () => ({ message: { content: "ok" }, usd: 0.001 }), loadSpend: () => undefined, saveSpend: () => {}, dailyUsd: 1, perVisitor: 100, today: () => today, ...o });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, url = `${base}/api/chat`;
  const good = { model: "anthropic/claude-haiku-5.5", messages: [{ role: "user", content: "hi" }] };
  try {
    await run((body = good, headers = {}) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers }, body: JSON.stringify(body) }), base);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

test("the server answers, and refuses other sites, unknown models and oversized input", () => withServer({}, async (post) => {
  const r = await post();
  assert.deepEqual([r.status, ((await r.json()) as any).text], [200, "ok"]);
  assert.equal((await post(undefined, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  const say = (content: string, role = "user") => ({ model: "anthropic/claude-haiku-5.5", messages: [{ role, content }] });
  for (const bad of [{ ...say("hi"), model: "openai/gpt-6.3-astra" }, say(""), say("x".repeat(2001)), say("hi", "system"), say("hi", "assistant"), { model: "x" }]) assert.equal((await post(bad)).status, 400);
  assert.equal((await post(say("x".repeat(40_000)))).status, 413);
}));

test("a page can read again the numbers it needs, and nothing else", async () => {
  const asked: string[] = [];
  await withServer({ perVisitor: 1, source: async (id) => {
    asked.push(id);
    if (id.startsWith("stock:9")) throw new Error("down");
    return { ...xyz, id };
  } }, async (_post, base) => {
    const read = (body: unknown, site = "same-origin") => fetch(`${base}/api/numbers`, { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site }, body: JSON.stringify(body) });
    const r = await read({ ids: ["crypto:x|fees", "stock:9|revenue", "crypto:x|fees"] });
    assert.deepEqual(((await r.json()) as any).sources.map((s: any) => s.id), ["crypto:x|fees"]);
    assert.deepEqual(asked, ["crypto:x|fees", "stock:9|revenue"]);
    assert.equal((await read({ ids: ["crypto:x|fees"] }, "cross-site")).status, 403);
    for (const ids of [[], ["x"], ["stock:1"], Array(31).fill("stock:1|revenue")]) assert.equal((await read({ ids })).status, 400);
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await read({ ids: ["crypto:x|fees"] })).status);
    assert.equal(statuses.at(-1), 429);
  });
});

test("each visitor has a daily limit that a forged address does not avoid, and it resets", async () => {
  let day = "2026-12-20";
  await withServer({ perVisitor: 2, today: () => day }, async (post) => {
    const from = (ip: string) => post(undefined, { "X-Forwarded-For": ip }).then((r) => r.status);
    assert.deepEqual([await from("1.1.1.1"), await from("9.9.9.9, 1.1.1.1"), await from("8.8.8.8, 1.1.1.1"), await from("2.2.2.2")], [200, 200, 429, 200]);
    day = "2026-12-21";
    assert.equal(await from("1.1.1.1"), 200);
  });
});

test("the daily budget holds across restarts and counts calls with unknown cost in full", async () => {
  let saved: any, calls = 0;
  const call = async () => (calls++, { message: { content: "ok" } });
  await withServer({ dailyUsd: 0.0025, call, saveSpend: (s) => (saved = { ...s }) }, async (post) => {
    let status = 200;
    for (let i = 0; i < 10 && status === 200; i++) status = (await post()).status;
    assert.equal(status, 503);
  });
  assert.ok(calls >= 1 && saved.usd <= 0.0025);
  const before = calls;
  await withServer({ dailyUsd: 0.0025, call, loadSpend: () => saved }, async (post) => assert.equal((await post()).status, 503));
  assert.equal(calls, before);
});

test("a call that the AI company turned down leaves the budget alone, and one that got lost does not", async () => {
  for (const [error, left] of [[new NotCharged("503"), 0], [new Error("timeout"), 1]] as const) {
    let saved: any;
    await withServer({ call: async () => { throw error; }, saveSpend: (s) => (saved = { ...s }) }, async (post) => assert.equal((await post()).status, 502));
    assert.equal(saved.usd > 0, left === 1, error.message);
  }
});

test("a failing AI gives a clear message without details", () => withServer({ call: async () => { throw new Error("secret detail"); } }, async (post) => {
  const r = await post();
  assert.equal(r.status, 502);
  assert.doesNotMatch(await r.text(), /secret/);
}));

test("the private AI is offered only when there is one, and never touches the AI budget", async () => {
  const ask = { model: "orsako/private", messages: [{ role: "user", content: "hi" }] };
  await withServer({}, async (post, base) => {
    assert.deepEqual(await (await fetch(`${base}/api/private`)).json(), { state: "none" });
    assert.equal((await post(ask)).status, 503);
  });
  let state: "asleep" | "ready" = "asleep", woken = 0;
  const own = { look: async () => ({ state }), wake: async () => (woken++, (state = "ready"), { state }), ask: async () => ({ content: "from our GPU" }) };
  await withServer({ own, dailyUsd: 0, call: async () => { throw new Error("must not be called"); } }, async (post, base) => {
    assert.equal((await post(ask)).status, 503);
    const wake = (site: string) => fetch(`${base}/api/private`, { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site }, body: "{}" });
    assert.equal((await wake("cross-site")).status, 403);
    assert.equal(woken, 0);
    assert.deepEqual(await (await wake("same-origin")).json(), { state: "ready" });
    assert.equal(((await (await post(ask)).json()) as { text: string }).text, "from our GPU");
    for (let i = 0; i < 9; i++) await wake("same-origin");
    assert.equal((await wake("same-origin")).status, 429);
  });
});

test("an AI that sends nothing is asked once more", async () => {
  let n = 0;
  const a = await answer([{ role: "user", content: "hi" }], desk, today, async () => ({ content: n++ ? "Here it is." : "" }));
  assert.deepEqual([a.text, n], ["Here it is.", 2]);
  await assert.rejects(answer([{ role: "user", content: "hi" }], desk, today, async () => ({ content: "" })), /empty/);
});

test("a holder's pass opens the stronger AIs and its own budget, and a bad pass is refused", () => {
  const who = { text: () => ({ at: 1, text: "sign" }), enter: async () => ({ pass: "good", until: 1 }), check: async (p: string) => { if (p !== "good") throw new HolderError("ended"); return "0xabc"; } };
  const used: string[] = [];
  return withServer({ dailyUsd: 0.000001, holders: { who, messages: 2, dailyUsd: 1 }, call: async (m) => (used.push(m.id), { message: { content: "ok" }, usd: 0.001 }) }, async (post, base) => {
    const ask = (model: string, pass?: string) => post({ model, ...(pass ? { pass } : {}), messages: [{ role: "user", content: "hi" }] });
    const strong = "anthropic/claude-opus-5.5";
    assert.equal((await ask(strong)).status, 403);
    assert.equal((await ask(strong, "bad")).status, 401);
    // The budget for everyone is used up here, the one for holders is not.
    assert.equal((await ask("anthropic/claude-haiku-5.5")).status, 503);
    assert.deepEqual([(await ask(strong, "good")).status, (await ask("anthropic/claude-haiku-5.5", "good")).status, (await ask(strong, "good")).status], [200, 200, 429]);
    assert.deepEqual(used, [strong, "anthropic/claude-haiku-5.5"]);
    const sign = (body: object) => fetch(`${base}/api/holder`, { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" }, body: JSON.stringify(body) });
    assert.equal((await sign({ address: "0x1", at: 1, signature: "0x" })).status, 400);
    assert.equal((await sign({ address: `0x${"a".repeat(40)}` })).status, 400);
    assert.equal((await sign({ address: `0x${"a".repeat(40)}`, at: 1, signature: `0x${"a".repeat(131)}` })).status, 400, "half a byte");
    assert.equal((await sign({ address: `0x${"a".repeat(40)}`, at: 1, signature: `0x${"a".repeat(130)}` })).status, 200);
  });
});

test("keeps an answer only when someone reports it", async () => {
  const kept: object[] = [], said = { model: "m", question: "q", answer: "wrong" };
  const server = makeChatServer({ desk, rents: async () => [], source: async () => xyz, call: async () => ({ message: { content: "ok" }, usd: 0 }), loadSpend: () => undefined, saveSpend: () => {}, dailyUsd: 1, perVisitor: 5, report: (r) => kept.push(r) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const post = (body: object, site = "same-origin") => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/report`, { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site }, body: JSON.stringify(body) }).then((r) => r.status);
  try {
    assert.equal(await post(said, "cross-site"), 403);
    assert.equal(await post({ ...said, answer: "" }), 400);
    assert.deepEqual(kept, []);
    assert.equal(await post(said), 200);
    assert.deepEqual(kept, [said]);
    for (let i = 0; i < 18; i++) await post(said);
    assert.equal(await post(said), 200);
    assert.equal(await post(said), 429);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
