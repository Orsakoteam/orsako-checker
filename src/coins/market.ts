import { z } from "zod";
import { readTokens } from "../wallet/tokens.ts";

const API = "https://api.dexscreener.com";
const Pair = z.object({
  pairAddress: z.string(),
  url: z.string().startsWith("https://dexscreener.com/"),
  baseToken: z.object({ address: z.string() }),
  quoteToken: z.object({ address: z.string() }),
  priceUsd: z.string().nullish(),
  priceNative: z.string(),
  volume: z.object({ h24: z.number().optional() }).nullish(),
  liquidity: z.object({ quote: z.number().optional() }).nullish(),
  txns: z.object({ h24: z.object({ buys: z.number().default(0), sells: z.number() }).optional() }).nullish(),
  pairCreatedAt: z.number().nullish(),
});
type PairData = z.infer<typeof Pair>;

/** `cash` is what the pools hold besides the token itself: the money that sellers can get. */
export type Pool = { id: string; cash: number };
export type Market = { cash: number; /** Some pools pay in a token that we do not vouch for. They count for nothing. */ odd?: true; volume: number; /** Purchases and sales in the last day. */ buys: number; sells: number; pools: Pool[]; since?: string; link: string };
export type Load = (url: string) => Promise<unknown>;

const load: Load = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`The market list answered ${res.status}`);
  return res.json();
};

/** Ether, and the two coins that many honest pools are paired with. */
const MONEY = ["0x0000000000000000000000000000000000000000", "0x0bd7d308f8e1639fab988df18a8011f41eacad73", "0xc6911796042b15d7fa4f6cde69e245ddcd3d9c31"];
let money: Set<string> | undefined;
/** Anybody can make a token, give it a price and fill a pool with it. Only what we know by its address is money. */
const isMoney = (p: PairData) => (money ??= new Set([...MONEY, ...readTokens().tokens.filter((t) => t.kind !== "coin").map((t) => t.address.toLowerCase())])).has(p.quoteToken.address.toLowerCase());

/** The token's own side of a pool is left out, because its price can be pushed up to make a pool look rich. */
function cashOf(p: PairData): number {
  if (!isMoney(p)) return 0;
  const price = Number(p.priceUsd) / Number(p.priceNative), cash = (p.liquidity?.quote ?? 0) * price;
  return Number.isFinite(cash) && cash > 0 ? cash : 0;
}

function toMarket(pairs: PairData[]): Market | undefined {
  const pools = pairs.map((p) => ({ id: p.pairAddress.toLowerCase(), cash: cashOf(p), url: p.url })).sort((a, b) => b.cash - a.cash);
  if (!pools.length) return undefined;
  // Trade in the other pools proves nothing either.
  const real = pairs.filter(isMoney), born = pairs.flatMap((p) => p.pairCreatedAt ?? []);
  return {
    cash: pools.reduce((sum, p) => sum + p.cash, 0),
    ...(real.length < pairs.length ? { odd: true as const } : {}),
    volume: real.reduce((sum, p) => sum + (p.volume?.h24 ?? 0), 0),
    buys: real.reduce((sum, p) => sum + (p.txns?.h24?.buys ?? 0), 0),
    sells: real.reduce((sum, p) => sum + (p.txns?.h24?.sells ?? 0), 0),
    pools: pools.map(({ id, cash }) => ({ id, cash })),
    ...(born.length ? { since: new Date(Math.min(...born)).toISOString().slice(0, 10) } : {}),
    link: pools[0]!.url,
  };
}

/** Every pool that sells this token, 30 at most. Undefined when there is none. */
export async function readMarket(token: string, get: Load = load): Promise<Market | undefined> {
  const pairs = z.array(Pair).parse(await get(`${API}/token-pairs/v1/robinhood/${token}`));
  return toMarket(pairs.filter((p) => p.baseToken.address.toLowerCase() === token.toLowerCase()));
}

/** The money in the biggest pool of many tokens at once. Good enough to choose which ones to follow. */
export async function readBiggest(tokens: string[], get: Load = load): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (let i = 0; i < tokens.length; i += 30) {
    const pairs = z.array(Pair).parse(await get(`${API}/tokens/v1/robinhood/${tokens.slice(i, i + 30).join(",")}`));
    for (const p of pairs) {
      const at = p.baseToken.address.toLowerCase();
      out.set(at, Math.max(out.get(at) ?? 0, cashOf(p)));
    }
  }
  return out;
}
