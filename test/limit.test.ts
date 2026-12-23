import assert from "node:assert/strict";
import { test } from "node:test";
import { weigh } from "../src/gpu/limit.ts";

const at = (where: string, perHour: number, available = true) => ({ where, perHour, available });

test("a cheaper place is named, with and without a limit", () => {
  const others = [at("Two", 0.9), at("One", 0.34)];
  assert.equal(weigh("RTX 4090", 1.07, others).text, "One costs less today: $0.34 an hour. Ours costs $1.07.");
  const v = weigh("RTX 4090", 1.07, others, 1.07);
  assert.deepEqual([v.status, v.within], ["WEAKENED", true]);
  assert.match(v.text, /not the lowest price\. One costs less/);
});

test("a price above the limit is refused, even when nobody is cheaper", () => {
  const other = weigh("RTX 4090", 1.07, [at("One", 0.34)], 0.5);
  assert.deepEqual([other.status, other.within], ["DEAD", false]);
  assert.match(other.text, /Do not rent it here.*One has one for \$0\.34/);
  assert.match(weigh("A40", 0.71, [at("One", 0.9)], 0.5).text, /costs \$0\.71 an hour, above your limit/);
  assert.match(weigh("A40", 0.71, [at("One", 0.6)], 0.5).text, /costs \$0\.60 an hour, above your limit/);
  assert.equal(weigh("A40", 0.71, undefined, 0.5).within, false);
});

test("we call our price the lowest only when others were read and are free", () => {
  assert.equal(weigh("A40", 0.71, [at("One", 0.71)], 1).status, "ALIVE");
  assert.equal(weigh("A40", 0.71, [at("One", 0.2, false)]).status, "UNKNOWN");
  assert.match(weigh("A40", 0.71, []).text, /^We have no price on Akash/);
  assert.match(weigh("A40", 0.71, [at("Akash", 0.2, false)]).text, /^Akash has no free A40/);
  assert.equal(weigh("A40", 0.71, undefined, 1).status, "UNKNOWN");
});
