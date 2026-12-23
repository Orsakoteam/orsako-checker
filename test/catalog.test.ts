import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { makeAgentHttp } from "../src/agent/remote.ts";
import { makeId, readId } from "../src/agent/ticket.ts";
import { makeCatalog } from "../src/catalog/catalog.ts";
import { CatalogError, politeGet, remember, type Get } from "../src/catalog/get.ts";
import { judge, usdText } from "../src/reasons/judge.ts";
import { loadCompany } from "../src/catalog/stocks.ts";
import { loadTaiwanMonths, readTaiwanMonth, type TaiwanMonth } from "../src/catalog/twse.ts";
import type { Evidence } from "../src/reasons/types.ts";

const today = "2026-12-20";
const quarter = (start: string, end: string, val: number, filed: string) => ({ start, end, val, filed, accn: "0000000001-26-000001", form: "10-Q" });
/** Five quarters, so the newest one has a year-earlier quarter to compare with. */
const series = (v: number[]) => ({ units: { USD: [
  quarter("2025-07-01", "2025-09-30", v[0]!, "2025-10-25"), quarter("2025-10-01", "2025-12-31", v[1]!, "2026-01-25"), quarter("2026-01-01", "2026-03-31", v[2]!, "2026-04-25"),
  quarter("2026-04-01", "2026-06-30", v[3]!, "2026-07-25"), quarter("2026-07-01", "2026-09-30", v[4]!, "2026-10-25"),
] } });
const facts = { facts: { "us-gaap": {
  Revenues: { units: { USD: [quarter("2019-01-01", "2019-03-31", 1, "2019-04-25")] } },
  RevenueFromContractWithCustomerExcludingAssessedTax: series([100e6, 110e6, 120e6, 130e6, 150e6]),
  NetIncomeLoss: series([-5e6, -4e6, -3e6, 2e6, -1e6]),
} } };
const dailyChart = () => {
  const out: [number, number][] = [];
  for (let t = Date.UTC(2026, 6, 1); t < Date.UTC(2026, 11, 20); t += 86_400_000) out.push([t / 1000, new Date(t).getUTCMonth() === 10 ? 2000 : 1000]);
  return out;
};
const sec: Get = async (url) => {
  if (url.includes("0000000009")) throw new Error("data.sec.gov returned 500");
  return facts;
};
const llama: Get = async (url) => {
  if (url.includes("/overview/")) return { protocols: [
    { name: "Swap V2", slug: "swap-v2", parentProtocol: "parent#swap", protocolType: "protocol", total30d: 10 }, { name: "Swap V3", slug: "swap-v3", parentProtocol: "parent#swap", protocolType: "protocol", total30d: 90 },
    { name: "Chainlike", slug: "chainlike", protocolType: "protocol", total30d: 50 }, { name: "Sol", slug: "sol", protocolType: "chain", total30d: 5 },
  ] };
  if (url.includes("protocols2")) return { protocols: [{ name: "Swap V2", symbol: "SWP", parentProtocol: "parent#swap" }, { name: "Chainlike", symbol: "ACME" }], parentProtocols: [{ id: "parent#swap", name: "Swap Pro" }] };
  if (url.endsWith("/chains")) return [{ name: "Sol", tokenSymbol: "SOL" }];
  return { totalDataChart: url.includes("HoldersRevenue") ? [] : dailyChart() };
};
const make = () => makeCatalog({ companies: [{ cik: 1, tickers: ["ACME", "ACMEB"], name: "Acme Corp" }, { cik: 9, tickers: ["DOWN"], name: "Down Inc" }, { cik: 3, tickers: ["BETA"], name: "Beta Acme Holdings" }], sec, llama, preferredTags: new Set() });

test("one token used by several crypto projects", async () => {
  const rows = [
    { name: "Perps", slug: "perps", protocolType: "protocol", total30d: 90 }, { name: "Perps L1", slug: "perps-l1", protocolType: "chain", total30d: 5 },
    { name: "Big Chain", slug: "big", protocolType: "chain", total30d: 80 }, { name: "Side App", slug: "side", protocolType: "protocol", total30d: 3 },
    { name: "New Name", slug: "new-name", protocolType: "protocol", total30d: 70 },
  ];
  const get: Get = async (url) =>
    url.includes("/overview/") ? { protocols: rows }
    : url.includes("protocols2") ? { protocols: [{ name: "Perps", symbol: "PRP" }, { name: "Side App", symbol: "BIG" }, { name: "New Name", symbol: "OLD" }], parentProtocols: [] }
    : [{ name: "Perps L1", tokenSymbol: "PRP" }, { name: "Big Chain", tokenSymbol: "BIG" }];
  const base = { companies: [{ cik: 5, tickers: ["OLD"], name: "Old Corp" }], sec, llama: get, preferredTags: new Set<string>() };
  const plain = makeCatalog(base);
  await assert.rejects(plain.resolve("PRP"), /Several assets.*crypto:perps .*crypto:perps-l1/);
  assert.equal((await plain.resolve("BIG")).id, "crypto:big");
  const ours = makeCatalog({ ...base, tracked: [{ ticker: "PRP", slug: "perps", name: "Perps" }, { ticker: "OLD", slug: "old-name", name: "Old Name" }] });
  assert.equal((await ours.resolve("PRP")).id, "crypto:perps");
  assert.equal((await ours.resolve("crypto:perps-l1")).id, "crypto:perps-l1");
  assert.equal((await ours.resolve("crypto:old-name")).name, "Old Name");
  // A stock and a token with one ticker are still never guessed, even when we track the token.
  await assert.rejects(ours.resolve("OLD"), /Several assets.*stock:5.*crypto:old-name/);
});

test("assets are found by ticker, name and id, and a shared ticker is never guessed", async () => {
  const c = make();
  assert.equal((await c.resolve("acmeb")).id, "stock:1");
  assert.equal((await c.resolve("$BETA")).id, "stock:3");
  assert.equal((await c.resolve("acme corp")).id, "stock:1");
  assert.deepEqual(await c.resolve("SWP"), { id: "crypto:swap-pro", kind: "crypto", ticker: "SWP", name: "Swap Pro" });
  assert.equal((await c.resolve("SOL")).id, "crypto:sol");
  await assert.rejects(c.resolve("ACME"), /Several assets.*stock:1.*crypto:chainlike/);
  await assert.rejects(c.resolve("nothing like it"), /No asset matches/);
  await assert.rejects(c.resolve("stock:777"), CatalogError);
  assert.deepEqual((await c.find("acme")).map((a) => a.id), ["stock:1", "crypto:chainlike", "stock:3"]);
  // Letters in the middle of a word are not a match: TSM must not suggest Portsmouth.
  assert.deepEqual(await c.find("cme"), []);
});

test("the tag with the newest quarter is used, and wrong measures are explained", async () => {
  const c = make(), acme = await c.resolve("stock:1");
  const { evidence, periods } = await c.numbers(acme, "revenue");
  assert.equal(evidence.source === "sec" && evidence.tag, "RevenueFromContractWithCustomerExcludingAssessedTax");
  assert.deepEqual([periods.at(-1)!.usd, periods.at(-1)!.growthPct], [150e6, 50]);
  await assert.rejects(c.numbers(acme, "grossProfit"), /has no gross profit we can read/);
  await assert.rejects(c.numbers(acme, "holdersRevenue"), /only for other assets/);
  await assert.rejects(c.numbers(await c.resolve("SWP"), "holdersRevenue"), /no complete month/);
  await assert.rejects(c.numbers(acme, "constructor"), CatalogError);
});

test("foreign companies are read by year, in the currency they report in", async () => {
  const year = (y: number, val: number, form = "20-F") => ({ start: `${y}-01-01`, end: `${y}-12-31`, val, filed: `${y + 1}-03-01`, accn: "0000000002-26-000001", form });
  const body = { facts: {
    "us-gaap": {
      // A dollar copy of the newest year only, as Alibaba files it.
      Revenues: { units: { CNY: [year(2023, 700), year(2024, 800), year(2025, 1000)], USD: [year(2025, 140)] } },
      // A company in the US also states whole years. Those must not replace its quarters.
      GrossProfit: { units: { USD: [year(2024, 5, "10-K"), year(2025, 6, "10-K")] } },
    },
    "ifrs-full": { ProfitLoss: { units: { EUR: [year(2024, 10), year(2025, 8)], "EUR/shares": [year(2025, 1)] } } },
  } };
  const all = await loadCompany(async () => body, 2, new Set());
  assert.deepEqual([all.revenue!.currency, all.revenue!.every, all.revenue!.periods.at(-1)!.usd, all.revenue!.periods.at(-1)!.growthPct], ["CNY", "year", 1000, 25]);
  assert.deepEqual([all.netIncome!.tag, all.netIncome!.currency, Math.round(all.netIncome!.periods.at(-1)!.growthPct!)], ["ifrs-full/ProfitLoss", "EUR", -20]);
  assert.equal(all.grossProfit, undefined);

  const { periods, ...where } = all.revenue!;
  const evidence: Evidence = { source: "sec", cik: 2, name: "Foreign", measure: "revenue", ...where };
  const ask = (metric: "usd" | "growthPct", day: string) => judge({ id: "x", asset: "X", statement: "", evidence, test: { metric, above: 0 }, failuresToKill: 2, registeredOn: day, expiresOn: "9999-12-31" }, periods, day);
  assert.equal(ask("growthPct", today).status, "ALIVE");
  assert.match(ask("growthPct", today).why, /in the year ending 2025-12-31 was up 25\.0% on a year earlier/);
  assert.equal(ask("growthPct", "2027-06-01").status, "UNKNOWN");
  assert.match(ask("usd", today).why, /reports in CNY/);
});

test("Taiwan's monthly table is read, and a month nobody has reported yet is skipped", async () => {
  const html = "<tr align=right><td align=center>2330</td><td align=left>TSMC</td><td nowrap>561,906,541</td><td>586,890,319</td><td>343,613,802</td><td>-4.25</td></tr><tr><td>2303</td><td>UMC</td><td>n/a</td><td>1</td><td>1</td></tr>";
  assert.deepEqual(readTaiwanMonth(html), { 2330: { now: 561906541000, yearEarlier: 343613802000 } });
  const pages: string[] = [];
  const page = async (url: string): Promise<TaiwanMonth> => {
    pages.push(url);
    if (url.includes("_115_12_")) throw new CatalogError("none");
    return readTaiwanMonth(html);
  };
  const months = await loadTaiwanMonths(page, "2330", "2027-01-05");
  assert.ok(pages[0]!.endsWith("t21sc03_115_12_0.html") && pages[12]!.endsWith("t21sc03_114_12_0.html"));
  assert.deepEqual([months.length, months.at(-1)!.end, months.at(-1)!.knownOn, months.at(-1)!.growthPct!.toFixed(1)], [13, "2026-11-30", "2026-12-10", "63.5"]);
  await assert.rejects(loadTaiwanMonths(async () => { throw new Error("down"); }, "2330", today));
});

test("assets on Robinhood are marked and come first, and a copied ticker is not marked", async () => {
  const robinhood = { readOn: today, stocks: { "ACME.B": "stock", BETA: "stock" }, crypto: { SWP: "Swap Pro Coin", ACME: "Something Else" } };
  const base = { sec, llama, preferredTags: new Set<string>(), companies: [{ cik: 1, tickers: ["ACMX"], name: "Acme Corp" }, { cik: 2, tickers: ["ACMZ", "ACME-B"], name: "Acme Two" }] };
  const c = makeCatalog({ ...base, robinhood: () => robinhood });
  assert.deepEqual((await c.find("acme")).map((a) => [a.id, a.onRobinhood]), [["crypto:chainlike", undefined], ["stock:2", true], ["stock:1", false]]);
  assert.equal((await c.resolve("SWP")).onRobinhood, true);
  assert.equal((await c.resolve("SOL")).onRobinhood, false);
  assert.ok(!("onRobinhood" in (await makeCatalog(base).resolve("SWP"))));
  // A coin we have no numbers for must not turn into a company or another project with the same ticker.
  const coins = makeCatalog({ ...base, robinhood: () => ({ ...robinhood, crypto: { ACMX: "Acmecoin", ACME: "Something Else" } }) });
  await assert.rejects(coins.resolve("ACMX"), /the token Acmecoin.*no revenue numbers.*stock:1/);
  await assert.rejects(coins.resolve("ACME"), /the token Something Else.*crypto:chainlike/);
  assert.equal((await coins.resolve("ACMX", "stock")).id, "stock:1");
  const shared = make();
  assert.deepEqual([(await shared.resolve("ACME", "stock")).id, (await shared.resolve("ACME", "crypto")).id], ["stock:1", "crypto:chainlike"]);
});

test("one company is downloaded once, and a failed download is tried again", async () => {
  let n = 0;
  const load = remember(2, 1000, async (k) => {
    if (++n === 1) throw new Error("down");
    return k;
  });
  await assert.rejects(load("a"));
  assert.deepEqual(await Promise.all([load("a"), load("a")]), ["a", "a"]);
  assert.equal(n, 2);
  await load("b");
  await load("c");
  await load("a");
  assert.equal(n, 5);
});

test("requests keep their gap and never run more than allowed at once", async () => {
  const real = globalThis.fetch, starts: number[] = [];
  let now = 0, most = 0;
  globalThis.fetch = (async () => {
    starts.push(performance.now());
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, 30));
    now--;
    return Response.json({});
  }) as typeof fetch;
  try {
    const get = politeGet(10, 2);
    await Promise.all(Array.from({ length: 8 }, () => get("https://example.com/")));
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(most, 2);
  // Timers may fire a little early, so a small margin is allowed.
  assert.ok(starts.slice(1).every((t, i) => t - starts[i]! >= 7), starts.join());
});

const SECRET = "a secret only for these tests, long";
async function withAgent(run: (call: (name: string, args: object) => Promise<any>, url: string, client: Client) => Promise<void>, perHour = 1000) {
  const http = makeAgentHttp(make(), { perHour, secret: SECRET, today: () => today });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`;
  const client = new Client({ name: "test", version: "1" });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url)) as Parameters<Client["connect"]>[0]);
    await run(async (name, args) => {
      const r = (await client.callTool({ name, arguments: args as Record<string, unknown> })) as any;
      return { ...JSON.parse(r.content[0].text), isError: r.isError };
    }, url, client);
  } finally {
    await client.close();
    http.close();
    http.closeAllConnections();
  }
}

test("an agent can check several reasons at once, and one failure does not hide the rest", () => withAgent(async (call, _url, client) => {
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name), ["find_asset", "check_reasons", "get_numbers", "run_formula", "check_gpu_rent"]);
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));
  const { results } = await call("check_reasons", { reasons: [
    { asset: "ACMEB", measure: "revenue", metric: "growthPct", above: 20 },
    { asset: "ACMEB", measure: "netIncome", metric: "usd", above: 0 },
    { asset: "ACMEB", measure: "netIncome", metric: "growthPct", above: 0 },
    { asset: "SWP", measure: "revenue", metric: "growthPct", above: 0 },
    { asset: "DOWN", measure: "revenue", metric: "usd", above: 0 },
    { asset: "ACME", measure: "revenue", metric: "usd", above: 0 },
    { asset: "ACMEB", measure: "revenue", metric: "usd", above: 0, since: "2026-01-01" },
  ], ids: [makeId({ asset: "ACMEB", measure: "netIncome", metric: "usd", above: 0, missesToKill: 2, since: "2026-01-30" }, SECRET)] });
  assert.deepEqual(results.map((r: any) => [r.status, r.holds]), [["ALIVE", true], ["WEAKENED", false], ["UNKNOWN", false], ["ALIVE", true], ["UNKNOWN", false], ["UNKNOWN", false], ["UNKNOWN", false], ["DEAD", false]]);
  assert.match(results[1].why, /-\$1\.00M/);
  assert.deepEqual(results[1].history, { met: 1, of: 5 });
  assert.match(results[0].proof, /^https:\/\/www\.sec\.gov\//);
  assert.match(results[4].why, /did not answer/);
  assert.match(results[5].why, /Several assets/);
  assert.match(results[6].why, /start date is no longer accepted/);
}));

test("a dead reason cannot be started over under its own id, and a changed id is refused", () => withAgent(async (call) => {
  const [first] = (await call("check_reasons", { reasons: [{ asset: "ACMEB", measure: "revenue", metric: "growthPct", above: 20 }] })).results;
  const [again] = (await call("check_reasons", { ids: [first.id] })).results;
  assert.deepEqual([again.id, again.since, again.status, again.condition], [first.id, first.since, first.status, first.condition]);
  const dead = makeId({ asset: "ACMEB", measure: "netIncome", metric: "usd", above: 0, missesToKill: 2, since: "2026-01-30" }, SECRET), [text, seal] = dead.split(".");
  const later = Buffer.from(Buffer.from(text!, "base64url").toString().replace("2026-01-30", today)).toString("base64url");
  const { results } = await call("check_reasons", { ids: [dead, `${later}.${seal}`, "nonsense", makeId({ asset: "ACMEB", measure: "revenue", metric: "usd", above: 0, missesToKill: 2, since: today }, "another secret")] });
  assert.deepEqual(results.map((r: any) => r.status), ["DEAD", "UNKNOWN", "UNKNOWN", "UNKNOWN"]);
  assert.ok(results.slice(1).every((r: any) => r.holds === false && /did not sign/.test(r.why)));
  assert.equal(readId("", SECRET), undefined);
  assert.equal((await call("check_reasons", {})).isError, true);
}));

test("an agent can read numbers and run its own formula", () => withAgent(async (call) => {
  const n = await call("get_numbers", { asset: "ACMEB", measure: "revenue", periods: 2 });
  assert.deepEqual(n.numbers.map((x: any) => [x.amount, x.currency]), [[130e6, "USD"], [150e6, "USD"]]);
  assert.equal((await call("run_formula", { asset: "ACMEB", measure: "revenue", formula: "(last(usd)/nth(usd,4)-1)*100", unit: "percent" })).text, "50.0%");
  const bad = await call("run_formula", { asset: "ACMEB", measure: "revenue", formula: "last(usd)-1", unit: "usd" });
  assert.deepEqual([bad.isError, /mixes dollars/.test(bad.error)], [true, true]);
}));

test("the agent server refuses wrong requests and too many of them", () => withAgent(async (_call, url) => {
  const post = (body: string) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body });
  assert.equal((await fetch(url)).status, 405);
  assert.equal((await fetch(`${url}x`)).status, 404);
  assert.equal((await fetch(`${url}/health`)).status, 200);
  assert.equal((await post("{")).status, 400);
  assert.equal((await post(`"${"x".repeat(70_000)}"`)).status, 400);
  const statuses = [];
  for (let i = 0; i < 12; i++) statuses.push((await post("{")).status);
  assert.ok(statuses.includes(429));
}, 12));

test("negative dollars are written the usual way", () => {
  assert.deepEqual([usdText(-5e6), usdText(-12), usdText(5e9)], ["-$5.00M", "-$12", "$5.00B"]);
});
