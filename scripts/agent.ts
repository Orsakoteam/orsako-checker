import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Address } from "viem";
import { watch, type Diary } from "../src/agent/watch.ts";
import { openRouter } from "../src/agent/writer.ts";
import { checkOnChain } from "../src/board/read.ts";
import { makeClient } from "../src/chain.ts";
import { fetchAllPeriods, sourceId } from "../src/reasons/fetch.ts";
import type { Reason } from "../src/reasons/types.ts";

// Writes to state/notes.json on this computer. It posts nothing anywhere.
const at = (path: string) => new URL(`../${path}`, import.meta.url);
const json = <T>(path: string) => JSON.parse(readFileSync(at(path), "utf8")) as T;
const { address } = json<{ address: Address | null }>("board.config.json");
if (!address) throw new Error("No board yet. Deploy it first.");

const key = process.env["OPENROUTER_API_KEY"];
const model = process.env["OPENROUTER_MODEL"] ?? "anthropic/claude-haiku-5.5";
console.log(key ? `Writing with ${model}` : "No OPENROUTER_API_KEY: showing the plain text version, nothing is saved.");

const reasons = json<Reason[]>("data/reasons.json");
const before: Diary = existsSync(at("state/notes.json")) ? json<Diary>("state/notes.json") : { seen: {}, notes: [] };
const client = makeClient();
const { diary, fresh, warnings } = await watch(
  reasons,
  await fetchAllPeriods(reasons.map((r) => r.evidence)),
  before,
  new Date().toISOString().slice(0, 10),
  async (r) => (await checkOnChain(client, address, sourceId(r.evidence), { ...r.test, since: r.registeredOn, failuresToKill: r.failuresToKill })).status,
  key ? openRouter(key, model) : undefined,
);
for (const n of fresh) console.log(`\n${n.asset} ${n.before ? `${n.before} to ` : ""}${n.status} (${n.by})\n${n.text}\n${n.proofUrl ?? ""}`);
for (const w of warnings) console.log(`CHECK  ${w}`);
if (!fresh.length) console.log("Nothing changed.");
if (key) {
  mkdirSync(at("state"), { recursive: true });
  writeFileSync(at("state/notes.json.tmp"), JSON.stringify(diary, null, 2) + "\n");
  renameSync(at("state/notes.json.tmp"), at("state/notes.json"));
}
