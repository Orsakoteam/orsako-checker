import { z } from "zod";

const HOUR = 3_600_000;
/** Only pools against ETH count. Anyone can open a pool against a worthless token and make its price look like anything. */
const ETH = ["0x0000000000000000000000000000000000000000", "0x0bd7d308f8e1639fab988df18a8011f41eacad73"];
const Pool = z.object({
  baseToken: z.object({ address: z.string() }), quoteToken: z.object({ address: z.string() }),
  priceUsd: z.coerce.number().positive(), liquidity: z.object({ usd: z.number() }),
  priceChange: z.object({ h1: z.number().optional() }).optional(), pairCreatedAt: z.number(),
});

/** The dollar price to sell at, or undefined while no pool is deep and old enough. Of now and an hour ago it takes the lower one, so a short push up gains nothing. */
export function safePrice(pools: unknown[], token: string, leastPoolUsd: number, now: number): number | undefined {
  const prices = pools.flatMap((raw) => {
    const p = Pool.safeParse(raw).data;
    if (!p || p.baseToken.address.toLowerCase() !== token.toLowerCase() || !ETH.includes(p.quoteToken.address.toLowerCase())) return [];
    if (p.liquidity.usd < leastPoolUsd || now - p.pairCreatedAt < 24 * HOUR) return [];
    const change = p.priceChange?.h1 ?? 0;
    return change <= -100 ? [] : [Math.min(p.priceUsd, p.priceUsd / (1 + change / 100))];
  });
  return prices.length ? Math.min(...prices) : undefined;
}

/** Reads the pools at most once a minute. No answer means no price, and then nobody can pay in the token. */
export function makePrice(token: string, leastPoolUsd: number, get: typeof fetch = fetch, now = Date.now) {
  let last: { at: number; usd: Promise<number | undefined> } | undefined;
  const load = async () => {
    const res = await get(`https://api.dexscreener.com/tokens/v1/robinhood/${token}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`the token price answered ${res.status}`);
    return safePrice(z.array(z.unknown()).parse(await res.json()), token, leastPoolUsd, now());
  };
  return () => {
    if (!last || now() - last.at > 60_000) last = { at: now(), usd: load().catch((e: Error) => void console.error("no $ORS price:", e.message.slice(0, 100))) };
    return last.usd;
  };
}
