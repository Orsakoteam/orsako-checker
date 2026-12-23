import assert from "node:assert/strict";
import { test } from "node:test";
import { readMarket } from "../scripts/market.ts";
import { nextOn } from "../src/reasons/judge.ts";
import type { Evidence, Period } from "../src/reasons/types.ts";
import { merged } from "../web/arrive.ts";

const p = (end: string, knownOn: string, usd = 5, growthPct: number | undefined = 1): Period => ({ end, knownOn, usd, ...(growthPct === undefined ? {} : { growthPct }), proofUrl: "" });
const llama: Evidence = { source: "llama", slug: "aave", name: "Aave", measure: "revenue" };

test("the next number comes one period later, with the usual delay", () => {
  assert.equal(nextOn(llama, [p("2026-10-31", "2026-11-01"), p("2026-11-30", "2026-12-01")]), "2026-12-31");
  assert.equal(nextOn(llama, [p("2026-11-30", "2026-12-01")]), undefined);
});

test("a quarter waits as long as the same quarter a year ago", () => {
  const sec: Evidence = { source: "sec", cik: 1, tag: "Revenues", name: "X", measure: "revenue" };
  // The year-end quarter took 60 days and the others 30.
  const periods = [p("2025-12-31", "2026-03-01"), p("2026-03-31", "2026-04-30"), p("2026-06-30", "2026-07-30"), p("2026-09-30", "2026-10-30")];
  assert.equal(nextOn(sec, periods), "2027-02-28");
});

test("what the old address kept is added once", () => {
  assert.deepEqual(merged([{ a: 1 }], [{ a: 1 }, { a: 2 }]), [{ a: 1 }, { a: 2 }]);
});

test("the table leaves out what cannot be read, and everything called HYPE", async () => {
  const asset = (id: string, ticker: string, kind: "crypto" | "stock") => ({ id, ticker, kind, name: ticker, onRobinhood: true });
  const market = await readMarket({
    all: async () => [asset("stock:1", "NVDA", "stock"), asset("crypto:hl", "HYPE", "crypto"), asset("crypto:a", "AAA", "crypto"), asset("crypto:b", "BBB", "crypto"), asset("crypto:btc", "BTC", "crypto")],
    numbers: async (a, measure) => {
      if (a.ticker === "AAA") throw new Error("down");
      if (a.ticker === "BTC" && measure === "revenue") return { evidence: llama, periods: [] };
      return { evidence: llama, periods: [p("2026-11-30", "2026-12-01")] };
    },
  }, new Set(["HYPE"]));
  assert.deepEqual(market.rows.map((r) => r.ticker), ["BTC", "BBB", "NVDA"]);
  assert.deepEqual(market.sources.map((s) => s.id), ["crypto:btc|fees", "crypto:b|revenue", "stock:1|revenue"]);
});
