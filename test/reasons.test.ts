import assert from "node:assert/strict";
import { test } from "node:test";
import { judge } from "../src/reasons/judge.ts";
import { toMonths } from "../src/reasons/llama.ts";
import { toPeriods, toQuarters } from "../src/reasons/sec.ts";
import type { Quarter, Reason } from "../src/reasons/types.ts";

const fact = (start: string, end: string, val: number, filed: string, form = "10-Q") => ({
  start, end, val, filed, form, accn: `acc-${filed}`,
});

test("derives quarters from year-to-date totals, including the unfiled fourth quarter", () => {
  const q = toQuarters([
    fact("2025-01-01", "2025-03-31", 10, "2025-04-30"),
    fact("2025-01-01", "2025-06-30", 25, "2025-07-30"),
    fact("2025-01-01", "2025-09-30", 45, "2025-10-30"),
    fact("2025-01-01", "2025-12-31", 70, "2026-02-01", "10-K"),
  ]);
  assert.deepEqual(q.map((x) => x.usd), [10, 15, 20, 25]);
});

test("does not derive a quarter across a missing filing", () => {
  const q = toQuarters([
    fact("2025-01-01", "2025-03-31", 10, "2025-04-30"),
    fact("2025-01-01", "2025-09-30", 45, "2025-10-30"),
  ]);
  assert.deepEqual(q.map((x) => x.end), ["2025-03-31"]);
});

test("a later restatement does not change the first filed value", () => {
  const q = toQuarters([
    fact("2025-01-01", "2025-03-31", 10, "2025-04-30"),
    fact("2025-01-01", "2025-03-31", 99, "2026-04-30"),
  ]);
  assert.equal(q[0]?.usd, 10);
});

const ENDS = ["2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30", "2026-12-31"];
const FILED = ["2025-04-30", "2025-07-30", "2025-10-30", "2026-01-30", "2026-04-30", "2026-07-30", "2026-10-30", "2027-01-30"];
const quarters = (values: number[]): Quarter[] =>
  values.map((usd, i) => ({ end: ENDS[i]!, filed: FILED[i]!, usd, accn: `0000000000-26-00000${i}`, form: "10-Q" }));

const reason: Reason = {
  id: "t", asset: "NVDA", statement: "", evidence: { source: "sec", name: "X", measure: "revenue", cik: 1, tag: "x" },
  test: { metric: "growthPct", above: 0 }, failuresToKill: 2, registeredOn: "2026-05-01", expiresOn: "2027-12-31",
};

const evaluate = (r: Reason, q: Quarter[], today: string) => judge(r, toPeriods(q, 1), today);

test("alive while the number grows", () => {
  assert.equal(evaluate(reason, quarters([10, 10, 10, 10, 12, 12, 12]), "2026-11-01").status, "ALIVE");
});

test("one bad quarter weakens, two in a row kill", () => {
  assert.equal(evaluate(reason, quarters([10, 10, 10, 10, 12, 9]), "2026-08-01").status, "WEAKENED");
  assert.equal(evaluate(reason, quarters([10, 10, 10, 10, 12, 9, 9]), "2026-11-01").status, "DEAD");
});

test("dead stays dead after a recovery", () => {
  const v = evaluate(reason, quarters([10, 10, 10, 10, 12, 9, 9, 50]), "2027-02-01");
  assert.equal(v.status, "DEAD");
  assert.equal(v.period?.end, "2026-09-30");
});

test("bad quarters before registration do not kill a reason", () => {
  const q = quarters([10, 10, 10, 10, 5, 5, 12]);
  assert.equal(evaluate({ ...reason, registeredOn: "2026-08-01" }, q, "2026-11-01").status, "ALIVE");
});

test("a filing from the future is ignored", () => {
  assert.equal(evaluate(reason, quarters([10, 10, 10, 10, 12, 9, 9]), "2026-08-01").status, "WEAKENED");
});

test("expired, stale and missing data never read as alive", () => {
  const grow = quarters([10, 10, 10, 10, 12, 12]);
  assert.equal(evaluate({ ...reason, expiresOn: "2026-08-15" }, grow, "2026-09-01").status, "EXPIRED");
  assert.equal(evaluate(reason, quarters([10, 10, 10, 10, 12]), "2026-12-01").status, "UNKNOWN");
  assert.equal(evaluate(reason, quarters([10]), "2025-05-01").status, "UNKNOWN");
  assert.equal(evaluate(reason, [], "2026-05-01").status, "UNKNOWN");
});

/** Daily points for whole months of 2026, one dollar amount per month. */
const daily = (perDay: number[]): [number, number][] =>
  perDay.flatMap((usd, m) =>
    Array.from({ length: new Date(Date.UTC(2026, m + 1, 0)).getUTCDate() }, (_, d): [number, number] => [Date.UTC(2026, m, d + 1) / 1000, usd]));

test("months are totals, compared with the daily average of the three months before", () => {
  const m = toMonths(daily([10, 10, 10, 15]), "x");
  assert.deepEqual(m.map((x) => x.end), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
  assert.equal(m[1]?.usd, 280);
  assert.equal(m[2]?.growthPct, undefined);
  assert.equal(Math.round(m[3]!.growthPct!), 50);
});

test("a month with missing days is left out and nothing is compared across the gap", () => {
  const points = daily([10, 10, 10, 10, 10]).filter((_, i) => i !== 40);
  const m = toMonths(points, "x");
  assert.deepEqual(m.map((x) => x.end), ["2026-01-31", "2026-03-31", "2026-04-30", "2026-05-31"]);
  assert.deepEqual(m.map((x) => x.growthPct), [undefined, undefined, undefined, undefined]);
});

test("a crypto reason weakens, dies, and goes unknown when data stops", () => {
  const crypto: Reason = {
    ...reason, evidence: { source: "llama", name: "X", measure: "revenue", slug: "x" }, test: { metric: "usd", above: 290 },
    registeredOn: "2026-02-05", expiresOn: "2027-12-31",
  };
  assert.equal(judge(crypto, toMonths(daily([10]), "x"), "2026-02-10").status, "ALIVE");
  assert.equal(judge(crypto, toMonths(daily([10, 5]), "x"), "2026-03-10").status, "WEAKENED");
  assert.equal(judge(crypto, toMonths(daily([10, 5, 5, 99]), "x"), "2026-05-10").status, "DEAD");
  assert.equal(judge(crypto, toMonths(daily([10]), "x"), "2026-04-01").status, "UNKNOWN");
});
