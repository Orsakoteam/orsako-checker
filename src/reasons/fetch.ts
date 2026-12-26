import { priceWeeks, rentedWeeks } from "../gpu/akash.ts";
import { politeGet } from "../catalog/get.ts";
import { keptPrices } from "../gpu/kept.ts";
import { fetchDailyRevenue, toMonths } from "./llama.ts";
import { fetchFacts, toPeriods, toQuarters } from "./sec.ts";
import type { Evidence, Period } from "./types.ts";

export const sourceId = (e: Evidence) => (e.source === "sec" ? `sec:${e.cik}:${e.tag}` : e.source === "llama" ? `llama:${e.slug}` : e.source === "akash" ? `akash:${e.gpu}:${e.unit}` : e.source === "pool" ? `pool:${e.token}` : `twse:${e.code}`);

const akash = politeGet(300, 2);
/** GPU weeks from Akash: prices as we kept them day by day, rentals from its own history. */
export const gpuWeeks = async (e: Evidence & { source: "akash" }, today: string): Promise<Period[]> =>
  e.unit === "hour" ? priceWeeks(keptPrices(), e.gpu, today) : rentedWeeks(akash, e.gpu, today);

/** For the website's own list: quarters from the SEC, months from DefiLlama and weeks from Akash. */
export async function fetchPeriods(e: Evidence): Promise<Period[]> {
  if (e.source === "llama") return toMonths(await fetchDailyRevenue(e.slug), e.slug);
  if (e.source === "akash") return gpuWeeks(e, new Date().toISOString().slice(0, 10));
  if (e.source === "sec" && !e.every && !e.currency) return toPeriods(toQuarters(await fetchFacts(e.cik, e.tag)), e.cik);
  throw new Error(`${sourceId(e)} cannot be on the website's own list`);
}

/** Each source is read once, one at a time, to stay well inside the public rate limits. */
export async function fetchAllPeriods(list: Evidence[]): Promise<Map<string, Period[]>> {
  const out = new Map<string, Period[]>();
  for (const e of list) if (!out.has(sourceId(e))) out.set(sourceId(e), await fetchPeriods(e));
  return out;
}
