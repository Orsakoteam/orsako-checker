// Writes what our rule says about real numbers, so the test of the Android app can prove that its own copy says the same.
//   node scripts/android-golden.ts <folder of the app>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { judge, nextOn } from "../src/reasons/judge.ts";
import type { Reason } from "../src/reasons/types.ts";
import type { Rule, Source } from "../web/view.ts";

// The page's own code asks the browser about motion when it loads.
Object.assign(globalThis, { matchMedia: () => ({ matches: true, addEventListener() {} }) });
const { makeReason } = await import("../web/view.ts");

const root = new URL("../", import.meta.url), { sources, builtOn } = JSON.parse(readFileSync(new URL("dist/data.json", root), "utf8")) as { sources: Source[]; builtOn: string };
const cases: { source: string; reason: Reason; today: string; status: string; why: string; next?: string }[] = [];
for (const s of sources) {
  const last = s.periods.at(-1)?.usd ?? 1;
  const tries: [Rule, number][] = [["grow", 0], ["grow", 25], ["grow", 2.5], ["fall", 10], ["usd", last / 2], ["usd", last * 1.5]];
  for (const [rule, amount] of tries)
    for (const [since, today] of [[builtOn, builtOn], ["2026-03-15", builtOn], ["2025-10-01", "2027-06-30"]] as const) {
      const reason = { ...makeReason("X", s.evidence, rule, amount, since), id: "x", expiresOn: today > "2027" ? "2026-12-01" : "2027-12-23" };
      const v = judge(reason, s.periods, today), next = nextOn(s.evidence, s.periods);
      cases.push({ source: s.id, reason, today, status: v.status, why: v.why, ...(next ? { next } : {}) });
    }
}
writeFileSync(join(process.argv[2]!, "app/src/test/resources/judge.json"), JSON.stringify({ sources, cases }));
console.log(`${cases.length} cases for ${sources.length} sources`);
