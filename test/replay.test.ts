import assert from "node:assert/strict";
import { test } from "node:test";
import { replay, type Prices } from "../src/reasons/replay.ts";
import type { Period } from "../src/reasons/types.ts";

const period = (end: string, knownOn: string, growthPct: number): Period => ({ end, knownOn, usd: 1e6, growthPct, proofUrl: "" });
const periods = [period("2026-01-31", "2026-02-02", 20), period("2026-02-28", "2026-03-02", -5), period("2026-03-31", "2026-04-02", -10), period("2026-04-30", "2026-05-02", 50)];
const reason = { asset: "X", statement: "", evidence: { source: "llama" as const, slug: "x", name: "X", measure: "revenue" }, test: { metric: "growthPct" as const, above: 0 }, failuresToKill: 2 };
/** From 2026-02-01: 100 at first, then one dollar less each day. */
const falling: Prices = { first: "2026-02-01", usd: Array.from({ length: 100 }, (_, i) => 100 - i * 0.5) };

test("it sells a day after the number that killed the reason came out", () => {
  const r = replay(reason, periods, falling, "2026-02-02", 20)!;
  assert.equal(r.reason!.died, "2026-04-02");
  assert.equal(r.reason!.period, "2026-03-31");
  assert.equal(r.reason!.day, "2026-04-03");
  assert.equal(r.reason!.price, 100 - 61 * 0.5);
  assert.equal(r.hold.day, "2026-05-11");
});
test("the price stop sells on the first day at or under its price", () => {
  const r = replay(reason, periods, falling, "2026-02-02", 20)!;
  assert.ok(r.stop!.price <= r.start.price * 0.8 && r.stop!.price + 0.5 > r.start.price * 0.8);
  assert.equal(replay(reason, periods, falling, "2026-02-02", 90)!.stop, undefined);
});
test("later numbers cannot reach back: without them the answer up to that day is the same", () => {
  const cut = { ...falling, usd: falling.usd.slice(0, 50) };
  assert.equal(replay(reason, periods, cut, "2026-02-02", 20)!.reason, undefined);
  assert.deepEqual(replay(reason, periods, falling, "2026-02-02", 20)!.reason, replay(reason, periods.slice(0, 3), falling, "2026-02-02", 20)!.reason);
});
test("nothing to replay when the reason was not true on the first day, or there are no prices", () => {
  assert.equal(replay(reason, periods, falling, "2026-03-05", 20), undefined);
  assert.equal(replay(reason, periods, { first: "2026-02-01", usd: [null, null, null] }, "2026-02-02", 20), undefined);
});
test("days without a price are skipped", () => {
  const usd = [...falling.usd];
  usd[61] = null;
  usd[99] = null;
  const r = replay(reason, periods, { ...falling, usd }, "2026-02-02", 20)!;
  assert.equal(r.reason!.day, "2026-04-04");
  assert.equal(r.hold.day, "2026-05-10");
});
