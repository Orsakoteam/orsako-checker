import { readFileSync, statSync } from "node:fs";
import type { Reason } from "../reasons/types.ts";
import { keptCoins } from "../coins/kept.ts";
import { makeCatalog, type Company, type Robinhood } from "./catalog.ts";
import { keptPrices } from "../gpu/kept.ts";
import { politeGet } from "./get.ts";

const at = (path: string) => new URL(`../../${path}`, import.meta.url);
const json = <T>(path: string) => JSON.parse(readFileSync(at(path), "utf8")) as T;

/** The newest list from the server's weekly job, or the one that came with the code. Read again when the file changes. */
function robinhoodList(): () => Robinhood | undefined {
  let kept: { key: string; list: Robinhood } | undefined, looked = 0;
  return () => {
    if (Date.now() - looked < 60_000) return kept?.list;
    looked = Date.now();
    for (const path of ["state/robinhood.json", "data/robinhood.json"])
      try {
        const key = `${path} ${statSync(at(path)).mtimeMs}`;
        if (kept?.key !== key) kept = { key, list: json<Robinhood>(path) };
        break;
      } catch {
        // Missing or damaged: try the next one, and keep what we had.
      }
    return kept?.list;
  };
}

/** The catalog on real sources. The chat and the agent server each run one, beside the daily job. SEC allows 10 requests a second in total. */
export function openCatalog() {
  const reasons = json<Reason[]>("data/reasons.json");
  return makeCatalog({
    companies: json<Company[]>("data/companies.json"),
    sec: politeGet(300, 3, { "User-Agent": process.env["SEC_USER_AGENT"] ?? "orsako-app/0.1" }),
    llama: politeGet(150, 4),
    taiwan: politeGet(300, 3, {}, async (res) => new TextDecoder("big5").decode(await res.arrayBuffer())),
    robinhood: robinhoodList(),
    akash: politeGet(300, 2),
    gpuPrices: keptPrices,
    coins: keptCoins,
    preferredTags: new Set(reasons.flatMap((r) => (r.evidence.source === "sec" ? [r.evidence.tag] : []))),
    tracked: reasons.flatMap((r) => (r.evidence.source === "llama" ? [{ ticker: r.asset, slug: r.evidence.slug, name: r.evidence.name }] : [])),
  });
}
