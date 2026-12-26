import { erc20Abi, formatUnits, getAddress, parseAbi } from "viem";
import { z } from "zod";
import type { Client } from "../chain.ts";
import type { Get } from "../catalog/get.ts";
import type { Token } from "./tokens.ts";

export type Holding = Pick<Token, "address" | "kind" | "asset" | "symbol" | "name"> & {
  /** For a stock token this is the number of shares it stands for. */
  amount: number;
  /** Missing when nobody publishes a price we can trust. */
  usd?: number;
};
/** `unread` counts tokens that did not answer, so the page never says "nothing here" when it does not know. */
export type Holdings = { holdings: Holding[]; unread: number };

const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const AT_ONCE = 400;
/** More silent tokens than this means the chain did not answer, not that a contract is broken. */
const MOST_UNREAD = 20;
const ONE = 10n ** 18n;
const stockAbi = parseAbi(["function uiMultiplier() view returns (uint256)"]);

const ETHER: Token = { address: "0x0000000000000000000000000000000000000000", kind: "coin", asset: "crypto:ethereum", symbol: "ETH", name: "Ethereum", decimals: 18 };

export type Raw = { token: Token; units: bigint; /** Shares per token, with 18 decimals. It changes when a company splits its stock. */ perToken: bigint };
export type ReadChain = (address: string) => Promise<{ held: Raw[]; unread: number }>;

export const readChain = (chain: Client, tokens: Token[]): ReadChain => async (address) => {
  const who = getAddress(address), parts: Token[][] = [];
  for (let i = 0; i < tokens.length; i += AT_ONCE) parts.push(tokens.slice(i, i + AT_ONCE));
  const [ether, ...answers] = await Promise.all([
    chain.getBalance({ address: who }),
    ...parts.map((part) => chain.multicall({ multicallAddress: MULTICALL, batchSize: 0, contracts: part.map((t) => ({ address: getAddress(t.address), abi: erc20Abi, functionName: "balanceOf" as const, args: [who] as const })) })),
  ]);
  const held: Raw[] = ether > 0n ? [{ token: ETHER, units: ether, perToken: ONE }] : [];
  let unread = 0;
  answers.flat().forEach((a, i) => {
    if (a.status !== "success") unread++;
    else if (a.result > 0n) held.push({ token: tokens[i]!, units: a.result, perToken: ONE });
  });
  if (unread > MOST_UNREAD) throw new Error(`${unread} tokens did not answer`);
  const stocks = held.filter((h) => h.token.kind === "stock" || h.token.kind === "fund");
  if (stocks.length) {
    const said = await chain.multicall({ multicallAddress: MULTICALL, batchSize: 0, contracts: stocks.map((h) => ({ address: getAddress(h.token.address), abi: stockAbi, functionName: "uiMultiplier" as const })) });
    stocks.forEach((h, i) => {
      const a = said[i]!;
      if (a.status === "success") h.perToken = a.result;
      else {
        // Without it we would show a wrong number of shares.
        unread++;
        held.splice(held.indexOf(h), 1);
      }
    });
  }
  return { held, unread };
};

const Prices = z.object({ coins: z.record(z.string(), z.object({ price: z.number().positive(), confidence: z.number().optional() })) });
const priceId = (t: Token) => (t === ETHER ? "coingecko:ethereum" : `robinhood:${t.address}`);

export type ReadPrices = (tokens: Token[]) => Promise<Map<Token, number>>;
export const readPrices = (get: Get): ReadPrices => async (tokens) => {
  const out = new Map<Token, number>();
  for (let i = 0; i < tokens.length; i += 80) {
    const part = tokens.slice(i, i + 80);
    const { coins } = Prices.parse(await get(`https://coins.llama.fi/prices/current/${part.map(priceId).join(",")}`));
    for (const t of part) {
      const found = coins[priceId(t)];
      // A token that hardly trades has a price that says nothing.
      if (found && (found.confidence ?? 1) >= 0.8) out.set(t, found.price);
    }
  }
  return out;
};

/** What a wallet on Robinhood Chain holds, the most valuable first. Nothing about the wallet is kept. */
export async function readHoldings(address: string, chain: ReadChain, prices: ReadPrices): Promise<Holdings> {
  const { held, unread } = await chain(address);
  // Without prices the list still helps.
  const price = held.length ? await prices(held.map((h) => h.token)).catch(() => new Map<Token, number>()) : new Map<Token, number>();
  const holdings = held.map(({ token, units, perToken }): Holding => {
    const own = Number(formatUnits(units, token.decimals)), each = price.get(token);
    return { address: token.address, kind: token.kind, asset: token.asset, symbol: token.symbol, name: token.name, amount: Number(formatUnits((units * perToken) / ONE, token.decimals)), ...(each === undefined ? {} : { usd: own * each }) };
  });
  return { holdings: holdings.sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1)), unread };
}
