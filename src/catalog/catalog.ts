import { toDays, type CoinFile } from "../coins/kept.ts";
import { priceWeeks, rentedWeeks, type Kept } from "../gpu/akash.ts";
import { ALL, GPUS, gpuBy, JUDGED } from "../gpu/gpus.ts";
import { makeRentCheck, type Rents } from "../gpu/offers.ts";
import type { Evidence, Period } from "../reasons/types.ts";
import { CRYPTO_MEASURES, loadMonths, loadProjects, type CryptoMeasure, type Project } from "./crypto.ts";
import { CatalogError, remember, type Get } from "./get.ts";
import { loadCompany, STOCK_MEASURES, type StockMeasure } from "./stocks.ts";
import { loadTaiwanMonths, readTaiwanMonth, TAIWAN } from "./twse.ts";

export type Company = { cik: number; tickers: string[]; name: string };
/** A crypto source the website already judges. Agents must get the same numbers for that ticker. */
export type Tracked = { ticker: string; slug: string; name: string };
export type Asset = { id: string; kind: "stock" | "crypto" | "gpu" | "coin"; ticker: string | null; name: string; /** Missing when we cannot tell. */ onRobinhood?: boolean };
/** What can be traded on Robinhood: stock symbols with their type, and crypto codes with their name. */
export type Robinhood = { readOn: string; stocks: Record<string, string>; crypto: Record<string, string> };
export const GPU_MEASURES = { gpusRented: { name: "GPUs rented on Akash", unit: "gpus" }, rentPrice: { name: "rent on Akash", unit: "hour" } } as const;
/** For coins without revenue. */
export const COIN_MEASURES = { poolMoney: { name: "pool money" } } as const;
export const MEASURES = [...new Set([...Object.keys(STOCK_MEASURES), ...Object.keys(CRYPTO_MEASURES), ...Object.keys(GPU_MEASURES), ...Object.keys(COIN_MEASURES)])] as [string, ...string[]];

const HOUR = 3_600_000;
/** SEC adds the state to some names, as in "COSTCO WHOLESALE CORP /NEW" or "MATTEL INC /DE/". */
const tidy = (name: string) => name.replace(/\s*\/\s*[A-Z]{0,3}\s*\/?\s*$/, "");
const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Finds any listed asset and its numbers. Nothing about who asked, or for what, is stored or logged. */
export function makeCatalog(o: { coins?: () => CoinFile; companies: Company[]; sec: Get; llama: Get; preferredTags: ReadonlySet<string>; tracked?: Tracked[]; taiwan?: Get; robinhood?: () => Robinhood | undefined; akash?: Get; gpuPrices?: () => Kept; today?: () => string }) {
  const stocks = o.companies.map((c): Asset & { search: string } => ({ id: `stock:${c.cik}`, kind: "stock", ticker: c.tickers[0]!, name: tidy(c.name), search: plain(c.name) }));
  const byTicker = new Map(o.companies.flatMap((c, i) => c.tickers.map((t) => [t, stocks[i]!] as const)));
  const byCik = new Map(stocks.map((s) => [s.id, s]));
  const tickers = new Map(o.companies.map((c) => [`stock:${c.cik}`, c.tickers]));
  const taiwanMonth = remember(40, 12 * HOUR, async (url) => readTaiwanMonth(String(await o.taiwan!(url))));
  const company = remember(400, 12 * HOUR, (cik) => loadCompany(o.sec, Number(cik), o.preferredTags));
  const months = remember(400, 6 * HOUR, (key) => loadMonths(o.llama, key.slice(key.indexOf("|") + 1), key.slice(0, key.indexOf("|")) as CryptoMeasure));
  const tracked = new Map((o.tracked ?? []).map((t) => [t.slug, t]));
  const fresh = remember(1, 24 * HOUR, async () => {
    const list = await loadProjects(o.llama), slugs = new Set(list.map((p) => p.slug));
    // DefiLlama renames projects but keeps the old address working, so a tracked one can be missing from its list.
    return [...list, ...[...tracked.values()].filter((t) => !slugs.has(t.slug)).map((t): Project => ({ slug: t.slug, name: t.name, symbol: t.ticker, usd30d: 0 }))];
  });
  let last: Project[] | undefined;
  // An old list is better than none when DefiLlama is down.
  const projects = async () => {
    try {
      return (last = await fresh("all"));
    } catch (e) {
      if (last) return last;
      throw e;
    }
  };
  /** One token can belong to several projects. Ours comes first, then the chain whose coin it is if it also earns the most, then the one named like the coin on Robinhood. */
  function choose(list: Project[], ticker: string): Project[] {
    const same = list.filter((p) => p.symbol === ticker), ours = same.filter((p) => tracked.get(p.slug)?.ticker === ticker);
    if (ours.length === 1 || same.length < 2) return ours.length === 1 ? ours : same;
    if (same[0]!.chain) return same.slice(0, 1);
    const named = same.filter((p) => isCoin(p.name, coinOf(ticker)));
    return named.length === 1 ? named : same;
  }
  /** The name of the token that Robinhood sells under this code. */
  function coinOf(ticker: string): string | undefined {
    const rh = o.robinhood?.();
    return rh && Object.hasOwn(rh.crypto, ticker) ? rh.crypto[ticker] : undefined;
  }
  function isCoin(project: string, coin: string | undefined): boolean {
    if (!coin) return false;
    const [short, long] = [plain(project), plain(coin)].sort((a, b) => a.length - b.length) as [string, string];
    return short === long || (short.length > 3 && long.startsWith(short));
  }
  /** Any project can copy a ticker, so a token counts only when its name or its chain fits too. */
  function listed(p: Project, list: Project[]): boolean | undefined {
    if (!o.robinhood?.()) return undefined;
    const coin = p.symbol ? coinOf(p.symbol) : undefined;
    if (!p.symbol || !coin) return false;
    const chosen = choose(list, p.symbol), fits = p.chain || tracked.get(p.slug)?.ticker === p.symbol || isCoin(p.name, coin);
    return chosen.length === 1 && chosen[0] === p && fits ? true : undefined;
  }
  const flag = (onRobinhood: boolean | undefined) => (onRobinhood === undefined ? {} : { onRobinhood });
  const asAsset = (p: Project, list: Project[]): Asset => ({ id: `crypto:${p.slug}`, kind: "crypto", ticker: p.symbol, name: p.name, ...flag(listed(p, list)) });
  const strip = ({ id, kind, ticker, name }: Asset): Asset => {
    const rh = o.robinhood?.();
    return { id, kind, ticker, name, ...flag(rh && tickers.get(id)!.some((t) => Object.hasOwn(rh.stocks, t.replaceAll("-", ".")))) };
  };
  const today = o.today ?? (() => new Date().toISOString().slice(0, 10));
  const gpus: Asset[] = o.akash ? [{ id: `gpu:${ALL}`, kind: "gpu", ticker: "GPU", name: "All GPUs on Akash" }, ...GPUS.filter((g) => JUDGED.includes(g.slug)).map((g): Asset => ({ id: `gpu:${g.slug}`, kind: "gpu", ticker: g.ticker, name: g.name }))] : [];
  const rented = remember(20, 6 * HOUR, (key) => rentedWeeks(o.akash!, key.slice(0, key.indexOf("|")), key.slice(key.indexOf("|") + 1)));
  const rentCheck = o.akash && makeRentCheck({ akash: o.akash, prices: o.gpuPrices ?? (() => ({})) });
  /** Compares today's rent for a GPU with a limit in dollars an hour. */
  async function rent(gpu: string, maxPerHour: number, count = 1) {
    if (!rentCheck) throw new CatalogError("Rent prices are not available here.");
    return rentCheck.check(gpu, maxPerHour, count, today());
  }
  async function rents(): Promise<Rents[]> {
    return rentCheck ? rentCheck.all() : [];
  }
  function gpuAsset(text: string): Asset | undefined {
    if (/^(gpu:all|all|gpus?|all gpus( on akash)?|akash gpus?)$/i.test(text.trim())) return gpus[0];
    const g = gpuBy(text);
    return g && gpus.find((a) => a.id === `gpu:${g.slug}`);
  }
  const coinAsset = (address: string): Asset | undefined => {
    const c = o.coins?.().coins[address];
    return c && { id: `coin:${address}`, kind: "coin", ticker: c.symbol, name: c.name };
  };
  const label = (a: Asset) => `${a.id} (${a.name}${a.onRobinhood ? ", on Robinhood" : ""})`;

  async function find(query: string, limit = 8): Promise<Asset[]> {
    const q = plain(query), ticker = query.trim().replace(/^\$/, "").toUpperCase();
    if (!q) return [];
    const crypto = await projects().catch(() => [] as Project[]);
    const score = (a: { ticker: string | null }, name: string) => (a.ticker === ticker ? 0 : name === q ? 1 : name.startsWith(`${q} `) ? 2 : name.startsWith(q) ? 3 : q.length > 2 && name.includes(` ${q}`) ? 4 : 9);
    const exact = byTicker.get(ticker);
    return [
      ...stocks.map((s) => ({ n: s === exact ? 0 : score(s, s.search), asset: () => strip(s) })),
      ...gpus.map((g) => ({ n: gpuAsset(query) === g ? 0 : score(g, plain(g.name)), asset: () => g })),
      ...crypto.map((p) => ({ n: score({ ticker: p.symbol }, plain(p.name)), asset: () => asAsset(p, crypto) })),
    ].filter((x) => x.n < 9).map((x) => ({ n: x.n, a: x.asset() }))
      // Between equal matches, what can be bought on Robinhood comes first.
      .sort((x, y) => x.n - y.n || Number(y.a.onRobinhood ?? false) - Number(x.a.onRobinhood ?? false)).slice(0, limit).map((x) => x.a);
  }

  /** Accepts an id, a ticker or a full name. Refuses to guess when several assets fit. */
  async function resolve(asset: string, kind?: Asset["kind"]): Promise<Asset> {
    const id = asset.trim();
    if (/^stock:\d+$/.test(id)) {
      const s = byCik.get(id);
      if (s) return strip(s);
      throw new CatalogError(`No company ${id}.`);
    }
    if (id.startsWith("crypto:")) {
      const list = await projects(), p = list.find((x) => `crypto:${x.slug}` === id);
      if (p) return asAsset(p, list);
      throw new CatalogError(`No crypto project ${id}.`);
    }
    // Anybody can copy the ticker of a coin, so only its address will do.
    const address = /^(?:coin:)?(0x[0-9a-f]{40})$/i.exec(id)?.[1]?.toLowerCase();
    if (address || kind === "coin") {
      const c = address && coinAsset(address);
      if (c) return c;
      throw new CatalogError(address ? `We do not follow the coin ${address}. We follow coins on Robinhood Chain with at least $5,000 in a pool.` : "Ask for a coin by its address on Robinhood Chain. Many coins share a ticker.");
    }
    const ticker = id.replace(/^\$/, "").toUpperCase(), name = plain(id), gpu = kind && kind !== "gpu" ? undefined : gpuAsset(id);
    if (gpu && (kind === "gpu" || id.startsWith("gpu:") || (gpu.id !== `gpu:${ALL}` && !byTicker.has(ticker)))) return gpu;
    if (kind === "gpu" || id.startsWith("gpu:")) throw new CatalogError(`No history for the GPU "${id.slice(0, 40)}". We have: ${gpus.map((g) => `${g.id} (${g.name})`).join(", ")}.`);
    const stock = kind === "crypto" ? undefined : byTicker.get(ticker);
    // Without the crypto list we cannot tell whether a ticker is shared, so that failure is not hidden.
    const list = await projects(), crypto = kind === "stock" ? [] : choose(list, ticker).map((p) => asAsset(p, list));
    const all = [...(stock ? [strip(stock)] : []), ...crypto, ...(gpu ? [gpu] : [])], coin = kind === "stock" ? undefined : coinOf(ticker);
    // Litecoin must not turn into the company LTC, and Dogwifhat must not turn into another project called WIF.
    if (coin && crypto.length < 2 && !crypto[0]?.onRobinhood)
      throw new CatalogError(`${ticker} on Robinhood is the token ${coin}, and we have no revenue numbers for it.${all.length ? ` If you mean another asset with this ticker, ask again with its id: ${all.map(label).join(", ")}.` : ""}`, all);
    const fits = all.length ? all : (await find(id, 50)).filter((a) => plain(a.name) === name && (!kind || a.kind === kind));
    if (fits.length === 1) return fits[0]!;
    if (fits.length > 1) throw new CatalogError(`Several assets match "${id}". Ask again with one id: ${fits.slice(0, 6).map(label).join(", ")}.`, fits.slice(0, 6));
    const near = (await find(id, 4)).map(label).join(", ");
    throw new CatalogError(`No asset matches "${id.slice(0, 40)}".${near ? ` Close: ${near}.` : " Funds and tokens without revenue have no such numbers, and some companies do not file with the SEC."}`);
  }

  async function numbers(asset: Asset, measure: string): Promise<{ evidence: Evidence; periods: Period[] }> {
    if (asset.kind === "gpu") {
      if (!Object.hasOwn(GPU_MEASURES, measure)) throw new CatalogError(`${measure} is only for other assets. GPUs have: ${Object.keys(GPU_MEASURES).join(", ")}.`);
      const { name, unit } = GPU_MEASURES[measure as keyof typeof GPU_MEASURES], gpu = asset.id.slice(4);
      if (gpu === ALL && unit === "hour") throw new CatalogError("One price for all GPUs would mean little. Ask for the rent of one GPU, such as gpu:h100.");
      const periods = unit === "hour" ? priceWeeks(o.gpuPrices?.() ?? {}, gpu, today()) : await rented(`${gpu}|${today()}`);
      if (!periods.length) throw new CatalogError(`We have no complete week for ${asset.name} yet.`);
      return { evidence: { source: "akash", gpu, unit, name: gpu === ALL ? "All" : asset.name, measure: name }, periods };
    }
    if (asset.kind === "coin") {
      if (!Object.hasOwn(COIN_MEASURES, measure)) throw new CatalogError(`${measure} is only for other assets. Coins have: ${Object.keys(COIN_MEASURES).join(", ")}.`);
      const token = asset.id.slice(5), periods = toDays(o.coins!(), token).filter((p) => p.end <= today());
      if (!periods.length) throw new CatalogError(`We have no reading of ${asset.name} yet.`);
      return { evidence: { source: "pool", token, name: asset.ticker!, measure: COIN_MEASURES.poolMoney.name }, periods };
    }
    if (asset.kind === "stock") {
      if (!Object.hasOwn(STOCK_MEASURES, measure)) throw new CatalogError(`${measure} is only for other assets. Stocks have: ${Object.keys(STOCK_MEASURES).join(", ")}.`);
      const code = o.taiwan && measure === "revenue" ? tickers.get(asset.id)?.map((t) => TAIWAN[t]).find(Boolean) : undefined;
      if (code) {
        const periods = await loadTaiwanMonths(taiwanMonth, code, new Date().toISOString().slice(0, 10));
        if (periods.length) return { evidence: { source: "twse", code, currency: "TWD", name: asset.name, measure: "revenue" }, periods };
      }
      const cik = Number(asset.id.slice(6)), all = await company(String(cik)), series = all[measure as StockMeasure];
      if (!series) throw new CatalogError(`${asset.name} has no ${STOCK_MEASURES[measure as StockMeasure].name} we can read at the SEC. It has: ${Object.keys(all).join(", ") || "nothing we can read"}.`);
      const { periods, ...where } = series;
      return { evidence: { source: "sec", cik, ...where, name: asset.name, measure: STOCK_MEASURES[measure as StockMeasure].name }, periods };
    }
    if (!Object.hasOwn(CRYPTO_MEASURES, measure)) throw new CatalogError(`${measure} is only for other assets. Crypto has: ${Object.keys(CRYPTO_MEASURES).join(", ")}.`);
    const slug = asset.id.slice(7), periods = await months(`${measure}|${slug}`);
    if (!periods.length) throw new CatalogError(`DefiLlama has no complete month of ${CRYPTO_MEASURES[measure as CryptoMeasure].name} for ${asset.name}.`);
    return { evidence: { source: "llama", slug, name: asset.name, measure: CRYPTO_MEASURES[measure as CryptoMeasure].name }, periods };
  }

  /** Every asset we may have numbers for, so that a page can search without asking us. */
  async function all(): Promise<Asset[]> {
    const list = await projects();
    return [...stocks.map(strip), ...list.map((p) => asAsset(p, list)), ...gpus, ...Object.keys(o.coins?.().coins ?? {}).map((a) => coinAsset(a)!)];
  }

  return { find, resolve, numbers, projects, all, rent, rents, size: async () => ({ stocks: stocks.length, crypto: (await projects()).length, gpus: gpus.length }) };
}
export type Catalog = ReturnType<typeof makeCatalog>;
