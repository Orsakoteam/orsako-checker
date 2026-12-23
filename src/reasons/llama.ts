import type { Period } from "./types.ts";

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export async function fetchDailyRevenue(slug: string): Promise<[number, number][]> {
  const res = await fetch(`https://api.llama.fi/summary/fees/${slug}?dataType=dailyRevenue`, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`DefiLlama returned ${res.status} for ${slug}`);
  return ((await res.json()) as { totalDataChart?: [number, number][] }).totalDataChart ?? [];
}

/**
 * Turns daily revenue (unix seconds, USD) into complete calendar months. A month with a
 * missing day is left out, because its total would look like a fall in revenue.
 *
 * Unlike SEC filings, DefiLlama can revise past days. A verdict can change if it does.
 */
export function toMonths(points: [number, number][], slug: string): Period[] {
  const months = new Map<string, Map<string, number>>();
  for (const [seconds, usd] of points) {
    const day = iso(seconds * 1000);
    const month = day.slice(0, 7);
    months.set(month, (months.get(month) ?? new Map<string, number>()).set(day, usd));
  }

  const perDay = new Map<string, number>();
  const out: Period[] = [];
  for (const [month, days] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    const [y, m] = month.split("-").map(Number) as [number, number];
    const endMs = Date.UTC(y, m, 0);
    const length = new Date(endMs).getUTCDate();
    if (days.size < length) continue;
    const usd = [...days.values()].reduce((sum, x) => sum + x, 0);
    perDay.set(month, usd / length);
    const before = [1, 2, 3].map((back) => perDay.get(iso(Date.UTC(y, m - 1 - back, 1)).slice(0, 7)));
    const average = before.every((x) => x !== undefined) ? before.reduce((sum, x) => sum + x, 0) / 3 : 0;
    const growth = average > 0 ? { growthPct: (usd / length / average - 1) * 100 } : {};
    // The last day can still change until the next day is over.
    out.push({ end: iso(endMs), knownOn: iso(endMs + 2 * DAY), usd, ...growth, proofUrl: `https://defillama.com/protocol/${slug}` });
  }
  return out;
}
