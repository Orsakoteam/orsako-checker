import assert from "node:assert/strict";
import { test } from "node:test";
import { boardName, planCalls, toChain } from "../src/board/plan.ts";
import { makeCatalog } from "../src/catalog/catalog.ts";
import { readKept, readPrice, rentedWeeks, type AkashPrices, type Kept } from "../src/gpu/akash.ts";
import { GPUS, gpuBy } from "../src/gpu/gpus.ts";
import { toWeeks } from "../src/gpu/weeks.ts";
import { checkReason } from "../src/agent/remote.ts";
import { judge } from "../src/reasons/judge.ts";
import type { Evidence, Reason } from "../src/reasons/types.ts";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const FIRST = Date.parse("2026-08-03"); // A Monday.
const days = (n: number, value: (week: number) => number) => Array.from({ length: n * 7 }, (_, i) => ({ day: iso(FIRST + i * DAY), value: value(Math.floor(i / 7)), proof: `https://example.com/${i}` }));

test("daily GPU readings become whole weeks compared with the 13 before", () => {
  const list = toWeeks(days(15, (w) => (w === 14 ? 110 : 100)), "2026-12-31");
  assert.deepEqual([list.length, list[0]!.end, list[0]!.knownOn], [15, "2026-08-09", "2026-08-10"]);
  assert.equal(list[7]!.growthPct, undefined, "seven earlier weeks are too few");
  assert.equal(list[8]!.growthPct, 0);
  assert.ok(Math.abs(list[14]!.growthPct! - 10) < 1e-9);
  // Sunday itself is not over yet, so its week waits until Monday.
  assert.equal(toWeeks(days(2, () => 1), "2026-08-16").length, 1);
  assert.equal(toWeeks(days(2, () => 1), "2026-08-17").length, 2);
  assert.equal(toWeeks(days(1, () => 1).slice(0, 3), "2026-12-31", 4).length, 0, "three days are not a week");
});

const row = (model: string, ram: string, total: number, available: number, weightedAverage: number | null) =>
  ({ vendor: "nvidia", model, ram, availability: { total, available }, price: weightedAverage === null ? null : { min: weightedAverage - 0.5, max: weightedAverage + 0.5, med: weightedAverage, avg: weightedAverage, weightedAverage } });
const market: AkashPrices = { models: [row("h100", "80Gi", 30, 4, 2.5), row("h100", "80Gi", 10, 0, 3.5), row("h100", "94Gi", 90, 90, 1), row("a100", "80Gi", 5, 5, null), row("rtx4090", "24Gi", 2, 0, 0.4)] };
const h100 = GPUS[0]!;

test("a GPU price counts every offer of the same card, and cards without a price are left out", () => {
  assert.deepEqual(readPrice(market, h100), { price: 2.75, from: 2, to: 4, free: 4, total: 40 });
  assert.deepEqual(readKept(market), { h100: 2.75, rtx4090: 0.4 });
});

test("a GPU is recognised however people write it", () => {
  for (const text of ["H100", "h100", "nvidia h100", "NVIDIA H100", "gpu:h100"]) assert.equal(gpuBy(text)?.slug, "h100", text);
  for (const text of ["RTX 4090", "4090", "rtx4090", "GeForce RTX 4090"]) assert.equal(gpuBy(text)?.slug, "rtx4090", text);
  for (const text of ["", "NVDA", "100", "nvidia"]) assert.equal(gpuBy(text), undefined, text);
});

const kept: Kept = Object.fromEntries(Array.from({ length: 20 }, (_, w) => [iso(FIRST + (w * 7 + 2) * DAY), { proof: `https://example.com/${w}`, prices: { h100: w === 19 ? 1.5 : 2 } }]));
const rows = days(20, (w) => (w === 19 ? 30 : 40)).map((d) => ({ date: `${d.day}T00:00:00.000Z`, leasedGpus: d.value, value: d.value * 5 }));
const akash = async (url: string) => (url.includes("gpu-prices") ? market : url.includes("activeGPU") ? { snapshots: rows } : rows);
const base = { companies: [{ cik: 1, tickers: ["ACME"], name: "Acme Corp" }], sec: async () => ({}), llama: async (url: string) => (url.includes("chains") ? [] : { protocols: [], parentProtocols: [] }), preferredTags: new Set<string>(), today: () => "2026-12-21" };
const catalog = makeCatalog({ ...base, akash, gpuPrices: () => kept });

test("GPUs are assets with their own numbers", async () => {
  assert.deepEqual([(await catalog.resolve("H100")).id, (await catalog.resolve("gpu")).id, (await catalog.resolve("nvidia a100", "gpu")).id], ["gpu:h100", "gpu:all", "gpu:a100"]);
  assert.equal((await catalog.find("h100"))[0]!.id, "gpu:h100");
  await assert.rejects(catalog.resolve("gpu:h300"), /No history for the GPU/);
  await assert.rejects(catalog.numbers(await catalog.resolve("H100"), "revenue"), /only for other assets. GPUs have/);
  await assert.rejects(catalog.numbers(await catalog.resolve("GPU"), "rentPrice"), /One price for all GPUs/);
  await assert.rejects(catalog.numbers(await catalog.resolve("ACME"), "gpusRented"), /only for other assets. Stocks have/);
  await assert.rejects(makeCatalog(base).resolve("H100"), /No asset matches/, "without Akash there are no GPUs");

  const ask = (measure: string, metric: "usd" | "growthPct", above: number, since?: string) => checkReason(catalog, { asset: "H100", measure, metric, above, missesToKill: 2, ...(since ? { since } : {}) }, "2026-12-21", "secret");
  const rented = await ask("gpusRented", "growthPct", -20);
  assert.deepEqual([rented.status, rented.per, rented.latest?.currency, rented.latest?.amountText], ["WEAKENED", "week", "GPUs, not money", "30 GPUs"]);
  assert.match(rented.why, /^NVIDIA H100 GPUs rented on Akash in the week ending 2026-12-20 were down 25\.0% on the average of the 13 weeks before\. The reason needs a fall of less than 20%\.$/);
  const price = await ask("rentPrice", "usd", 1.25);
  assert.deepEqual([price.holds, price.latest?.currency, price.why], [true, "USD per hour", "NVIDIA H100 rent on Akash in the week ending 2026-12-20 was $1.50 an hour. The reason needs more than $1.25 an hour."]);
  assert.match((await ask("gpusRented", "usd", 50)).why, /were 30\. The reason needs more than 50\.$/);
});

test("the rent check answers yes only when a free GPU is within the limit", async () => {
  const yes = await catalog.rent("H100", 3), no = await catalog.rent("h100", 2.5), many = await catalog.rent("H100", 3, 5);
  assert.deepEqual([yes.withinLimit, yes.offers.map((o) => o.where), yes.usualOnAkash], [true, ["Akash"], 1.96]);
  assert.equal(no.withinLimit, false);
  assert.match(no.why, /costs \$2\.75 an hour on Akash\. That is above the limit of \$2\.50\./);
  assert.equal(many.withinLimit, false, "only four are free");
  assert.equal((await catalog.rent("4090", 5)).withinLimit, false, "listed, but none is free");
  await assert.rejects(catalog.rent("B200", 100), /We do not follow/, "Akash does not list it");
  await assert.rejects(catalog.rent("Voodoo 2", 1), /We do not follow/);

  const quiet = console.error;
  console.error = () => {};
  try {
    const half = makeCatalog({ ...base, akash: async () => Promise.reject(new Error("down")), gpuPrices: () => ({}) });
    await assert.rejects(half.rent("H100", 5), /no rent price/, "Akash is down");
  } finally {
    console.error = quiet;
  }
});

test("GPU numbers go on the board as whole numbers", async () => {
  const hour: Evidence = { source: "akash", gpu: "h100", unit: "hour", name: "NVIDIA H100", measure: "rent on Akash" }, count: Evidence = { ...hour, unit: "gpus", measure: "GPUs rented on Akash" };
  const p = { end: "2026-12-20", knownOn: "2026-12-21", usd: 2.564, growthPct: 1.5, proofUrl: "https://example.com" };
  assert.deepEqual([toChain(p, hour).usd, toChain({ ...p, usd: 49.4 }, count).usd], [2564n, 49n]);
  assert.deepEqual([boardName(hour), boardName(count)], ["NVIDIA H100 rent on Akash, dollars per 1,000 hours", "NVIDIA H100 GPUs rented on Akash, number of GPUs"]);

  const day = (d: string) => Date.parse(d) / DAY, on = (usd: bigint) => [{ key: "akash:h100:hour", retired: false, periods: [{ endDay: day(p.end), knownDay: day(p.knownOn), usd, growthPpm: 15000n }] }] as unknown as Parameters<typeof planCalls>[1];
  const next = { ...p, end: "2026-12-27", knownOn: "2026-12-28", usd: 2.6 };
  const good = planCalls([{ key: "akash:h100:hour", evidence: hour, periods: [p, next] }], on(2564n));
  assert.deepEqual([good.warnings, good.held, good.calls.length], [[], [], 1]);
  assert.equal(planCalls([{ key: "akash:h100:hour", evidence: hour, periods: [p, next] }], on(2000n)).warnings.length, 1);
  assert.equal(planCalls([{ key: "akash:h100:hour", evidence: hour, periods: [p, { ...next, usd: 260 }] }], on(2564n)).held.length, 1);
});

test("old GPU numbers are not judged", async () => {
  const evidence: Evidence = { source: "akash", gpu: "all", unit: "gpus", name: "All", measure: "GPUs rented on Akash" };
  const reason: Reason = { id: "x", asset: "RENDER", statement: "", evidence, test: { metric: "growthPct", above: 0 }, failuresToKill: 2, registeredOn: "2026-12-21", expiresOn: "2027-12-31" };
  const periods = await rentedWeeks(akash, "all", "2026-12-21");
  assert.equal(judge(reason, periods, "2026-12-22").status, "WEAKENED");
  assert.equal(judge(reason, periods, "2027-01-15").status, "UNKNOWN");
});
