import type { makeCatalog } from "../src/catalog/catalog.ts";
import type { Evidence, Period } from "../src/reasons/types.ts";

/** Well-known companies people trade on Robinhood. The search covers the other thousands. */
const STOCKS = ["NVDA", "AAPL", "MSFT", "AMZN", "GOOGL", "META", "TSLA", "AVGO", "TSM", "AMD", "PLTR", "HOOD", "COIN", "MSTR", "NFLX", "ORCL", "INTC", "MU", "QCOM", "CRM", "ADBE", "SHOP", "UBER", "ABNB", "RBLX", "SOFI", "SNOW", "CRWD", "PYPL", "DIS", "NKE", "SBUX", "WMT", "COST", "KO", "PEP", "MCD", "PFE", "LLY", "XOM", "CVX", "BA", "F", "GM"];
const COINS = 45, PERIODS = 16;

type Row = { id: string; ticker: string; name: string; onRobinhood: boolean };
type Numbers = { id: string; evidence: Evidence; periods: Period[] };
export type Market = { rows: Row[]; sources: Numbers[] };

/**
 * The table on the first screen of the app: one number for each asset, the same one a check starts with.
 * An asset whose numbers do not load is left out, so one slow source cannot stop the whole site.
 */
export async function readMarket(catalog: Pick<ReturnType<typeof makeCatalog>, "all" | "numbers">, hidden: ReadonlySet<string>): Promise<Market> {
  const all = await catalog.all(), byTicker = new Map(all.filter((a) => a.kind === "stock").map((a) => [a.ticker, a]));
  // Projects come sorted by what they earned in the last 30 days. One token can stand for several of them.
  const seen = new Set<string>();
  const crypto = all.filter((a) => a.kind === "crypto");
  // Bitcoin only has fees, so a list sorted by revenue would miss it.
  const coins = [...crypto.filter((a) => a.ticker === "BTC"), ...crypto].filter((a) => a.ticker && !hidden.has(a.ticker) && !seen.has(a.ticker) && seen.add(a.ticker));
  const picked = [
    ...[...coins.filter((a) => a.onRobinhood), ...coins.filter((a) => !a.onRobinhood)].slice(0, COINS),
    ...STOCKS.map((t) => byTicker.get(t)).filter((a) => a !== undefined),
    ...all.filter((a) => a.kind === "gpu"),
  ];
  // Each kind has its own source, so the three can load side by side.
  const parts = await Promise.all((["crypto", "stock", "gpu"] as const).map(async (group) => {
    const part: Market = { rows: [], sources: [] };
    const measures = { crypto: ["revenue", "fees"], stock: ["revenue", "netIncome"], gpu: ["gpusRented"] }[group];
    const list = picked.filter((a) => a.kind === group);
    // The sources limit how fast we may ask, so a few at a time is enough.
    for (let i = 0; i < list.length; i += 4) {
      const found = await Promise.all(list.slice(i, i + 4).map(async (asset) => {
        for (const measure of measures) {
          const got = await catalog.numbers(asset, measure).catch(() => undefined);
          if (got?.periods.at(-1)?.growthPct !== undefined && got.periods.at(-1)!.usd !== 0) return { asset, source: { id: `${asset.id}|${measure}`, evidence: got.evidence, periods: got.periods.slice(-PERIODS) } };
        }
        return undefined;
      }));
      for (const f of found) {
        if (!f) continue;
        part.rows.push({ id: f.asset.id, ticker: f.asset.ticker ?? f.asset.name, name: f.asset.name, onRobinhood: f.asset.onRobinhood ?? false });
        part.sources.push(f.source);
      }
    }
    return part;
  }));
  return { rows: parts.flatMap((p) => p.rows), sources: parts.flatMap((p) => p.sources) };
}
