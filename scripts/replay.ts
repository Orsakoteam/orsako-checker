import type { Get } from "../src/catalog/get.ts";
import { loadMonths } from "../src/catalog/crypto.ts";
import type { Prices } from "../src/reasons/replay.ts";

/** Months are [end, knownOn, revenue, growth in percent or null]. */
export type ReplayCoin = { slug: string; ticker: string; name: string; months: [string, string, number, number | null][]; prices: Prices };

const DAY = 86_400, SPAN = 499;
/** A coin that follows another price has no reason of its own. */
const PEGGED = /USD|EUR|^(DAI|GHO|FRAX|WETH|WBTC|CBBTC|STETH|PAXG|XAUT)$/;
const short = (n: number) => Number(n.toPrecision(5));

type Coins = { protocols: { name: string; symbol?: string; parentProtocol?: string; geckoId?: string | null }[]; parentProtocols: { name: string; gecko_id?: string | null }[] };
type Listed = { slug: string; name: string; symbol: string | null };

/** Past prices and revenue of the projects that earn the most and have a coin with enough history. */
export async function readReplay(get: Get, projects: Listed[], hidden: ReadonlySet<string>, most = 24): Promise<ReplayCoin[]> {
  const lite = (await get("https://api.llama.fi/lite/protocols2?b=2")) as Coins;
  const gecko = new Map([...lite.protocols.filter((p) => !p.parentProtocol).map((p) => [p.name, p.geckoId] as const), ...lite.parentProtocols.map((p) => [p.name, p.gecko_id] as const)]);
  const today = Math.floor(Date.now() / 1000 / DAY) * DAY, start = today - (SPAN - 1) * DAY, out: ReplayCoin[] = [];
  for (const p of projects) {
    if (out.length === most) break;
    const id = gecko.get(p.name);
    if (!id || !p.symbol || hidden.has(p.symbol) || PEGGED.test(p.symbol) || out.some((c) => c.ticker === p.symbol)) continue;
    try {
      const [months, chart] = [await loadMonths(get, p.slug, "revenue"), (await get(`https://coins.llama.fi/chart/coingecko:${encodeURIComponent(id)}?start=${start}&span=${SPAN}&period=1d`)) as { coins: Record<string, { prices: { timestamp: number; price: number }[] }> }];
      // Each price is read within minutes of midnight, sometimes a little before.
      const byDay = new Map((Object.values(chart.coins)[0]?.prices ?? []).map((x) => [Math.round((x.timestamp - start) / DAY), x.price]));
      if (byDay.size < 300 || months.length < 12) continue;
      const first = new Date(start * 1000).toISOString().slice(0, 10), needed = months.findIndex((m) => m.knownOn >= first);
      if (needed < 0) continue;
      out.push({
        slug: p.slug, ticker: p.symbol, name: p.name,
        months: months.slice(Math.max(0, needed - 1)).map((m) => [m.end, m.knownOn, Math.round(m.usd), m.growthPct === undefined ? null : Math.round(m.growthPct * 100) / 100]),
        prices: { first, usd: Array.from({ length: SPAN }, (_, i) => (byDay.get(i) ? short(byDay.get(i)!) : null)) },
      });
    } catch (e) {
      console.error(`replay: no history for ${p.name}: ${(e as Error).message.slice(0, 80)}`);
    }
  }
  return out;
}
