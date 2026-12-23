import assert from "node:assert/strict";
import { test } from "node:test";
import { context } from "../src/reasons/context.ts";
import type { Period, Reason } from "../src/reasons/types.ts";

const reason: Reason = { id: "a", asset: "X", statement: "", evidence: { source: "llama", slug: "x", name: "X", measure: "revenue" }, test: { metric: "usd", above: 5e6 }, failuresToKill: 2, registeredOn: "2026-01-01", expiresOn: "2027-01-01" };
const months = (...n: number[]): Period[] => n.map((usd, i) => ({ end: `2026-0${i + 1}-28`, knownOn: `2026-0${i + 1}-28`, usd: usd * 1e6, proofUrl: "" }));

test("context counts, compares and says what the next number decides", () => {
  assert.equal(context(reason, months(9, 8, 7, 6, 4), "WEAKENED", "2026-12-01"), "That is the lowest in 5 months. The condition held in 4 of the last 5 months. If the next month misses too, the reason is dead.");
  assert.equal(context(reason, months(6, 7, 8), "ALIVE", "2026-12-01"), "The month before was $7.00M. The condition held in all of the last 3 months.");
  assert.equal(context(reason, months(3, 4, 8), "ALIVE", "2026-12-01"), "The month before was $4.00M. The condition held in 1 of the last 3 months. The month before missed the condition.");
});

test("context stays silent without enough numbers, and ignores what was not public yet", () => {
  assert.equal(context(reason, months(6, 7), "ALIVE", "2026-12-01"), "");
  assert.equal(context(reason, months(6, 7, 8), "UNKNOWN", "2026-12-01"), "");
  assert.equal(context(reason, months(6, 7, 8), "ALIVE", "2026-02-28"), "");
});
