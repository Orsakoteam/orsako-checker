// Checks whether your reasons for holding something are still true.
// Needs Node 18 or newer and nothing else. Run: node check.mjs reasons.json
// The first run writes an id next to each reason. It holds the day the reason started, so leave it there.
// Ends with code 0 when every reason holds, 1 when one does not, 2 when the check itself failed.
import { readFile, writeFile } from "node:fs/promises";

const ORSAKO = process.env.ORSAKO_URL ?? "https://orsako.com/mcp";

async function checkReasons(all) {
  // New reasons go in full. The ones checked before go as the id they got then.
  const fresh = all.filter((r) => !r.id), known = all.filter((r) => r.id);
  const res = await fetch(ORSAKO, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_reasons", arguments: { reasons: fresh, ids: known.map((r) => r.id) } } }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Orsako answered ${res.status}`);
  const { result, error } = await res.json();
  if (error) throw new Error(error.message);
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  const { results } = JSON.parse(text);
  if (results.length !== all.length) throw new Error("Orsako did not answer every reason");
  const answers = all.map((r) => results[r.id ? fresh.length + known.indexOf(r) : fresh.indexOf(r)]);
  answers.forEach((a, i) => {
    const r = all[i], c = a.condition;
    if (r.id && c && (c.above !== r.above || c.metric !== r.metric || a.measure !== r.measure)) throw new Error(`You changed ${r.asset} after its first check. Remove its id to start it as a new reason`);
  });
  return answers;
}

try {
  const file = process.argv[2] ?? "reasons.json", reasons = JSON.parse(await readFile(file, "utf8"));
  const answers = await checkReasons(reasons);
  if (answers.some((a, i) => a.id && !reasons[i].id)) await writeFile(file, `${JSON.stringify(reasons.map((r, i) => (answers[i].id ? { ...r, id: answers[i].id } : r)), null, 2)}\n`);
  answers.forEach((a, i) => {
    console.log(`${a.holds ? "HOLDS" : "STOP "} ${reasons[i].asset} ${a.status}: ${a.why}${a.proof ? `\n      ${a.proof}` : ""}`);
    if (a.holds) {
      // Your own order goes here, with your own broker or wallet.
    }
  });
  process.exitCode = answers.every((a) => a.holds) ? 0 : 1;
} catch (e) {
  // No answer is never a yes.
  console.error(`Not checked, so do not buy: ${e.message}`);
  process.exitCode = 2;
}
