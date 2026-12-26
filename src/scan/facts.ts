import { randomBytes, randomInt } from "node:crypto";
import { concat, decodeFunctionResult, encodeFunctionData, erc20Abi, isAddressEqual, keccak256, pad, parseAbi, parseAbiItem, slice, toBytes, toFunctionSelector, toHex, zeroAddress, type Address, type Hex } from "viem";
import type { Client } from "../chain.ts";
import type { Market } from "../coins/market.ts";

/** Uniswap v4 keeps the tokens of all its pools in this one contract. */
const V4_POOLS: Address = "0x8366a39CC670B4001A1121B8F6A443A643e40951";
/** Apps sell through this contract, so the simulated sale does too. */
const PERMIT2: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const MULTICALL: Address = "0xcA11bde05977b3631167028862bE2a173976CA11";
const BURNED: Address[] = [zeroAddress, "0x000000000000000000000000000000000000dEaD"];
/** ERC-1967: the slot is the hash of its name, minus one. */
const slotOf = (name: string): Hex => toHex(BigInt(keccak256(toBytes(name))) - 1n, { size: 32 });
const IMPLEMENTATION = slotOf("eip1967.proxy.implementation"), BEACON = slotOf("eip1967.proxy.beacon");
/** The public node answers one log request over at most this many blocks, about two weeks. */
const LOG_BLOCKS = 9_900_000n;

const permit2 = parseAbi(["function approve(address token, address spender, uint160 amount, uint48 expiration)", "function transferFrom(address from, address to, uint160 amount, address token)"]);
const abi = parseAbi(["function owner() view returns (address)", "function implementation() view returns (address)"]);
const moved = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");

/** What the owner of a token could do to the people who hold it. */
export type Power = "code" | "mint" | "pause" | "block" | "fee";
const POWERS: Record<Exclude<Power, "code">, string[]> = {
  mint: ["mint(address,uint256)", "mint(uint256)", "issue(uint256)"],
  pause: ["pause()", "setPaused(bool)", "setTradingEnabled(bool)"],
  block: ["blacklist(address)", "blacklist(address,bool)", "addToBlacklist(address)", "addBlackList(address)", "setBlacklist(address,bool)", "setBlacklisted(address,bool)", "blacklistAddress(address,bool)", "freeze(address)", "addBots(address[])", "setBots(address[])", "setBots(address[],bool)"],
  fee: ["setFee(uint256)", "setFees(uint256,uint256)", "setTax(uint256)", "setTaxes(uint256,uint256)", "setBuyFee(uint256)", "setSellFee(uint256)", "setSellTax(uint256)", "updateFees(uint256,uint256)"],
};
const ROLES = "grantRole(bytes32,address)";

/** `buy` and `sell` are the percent that goes missing on the way. */
export type Trade = { works: true; buy: number; sell: number; /** One of the two ways to try it failed. */ uneven?: true; /** The other way gave no answer, so this one proves less. */ alone?: true } | { works: false; side: "buy" | "sell" };
export type Facts = {
  name: string;
  symbol: string;
  /** Whether somebody can still use the powers. "unknown" when the token does not say who its owner is. */
  ruled: "yes" | "no" | "unknown";
  powers: Power[];
  /** Missing when there is no pool to try it with, or when the node did not answer. */
  trade?: Trade;
  /** Percent of all units in the ten biggest wallets, pools left out. Only known for young tokens. */
  topTen?: number;
};

const has = (code: Hex, signature: string) => code.includes(`63${toFunctionSelector(signature).slice(2)}`);

/** The code that really runs: many tokens only point to it. */
async function readCode(token: Address, code: Hex, client: Client): Promise<{ code: Hex; changeable: boolean }> {
  // A minimal copy (EIP-1167) has its target written in its own code, so that cannot change.
  const fixed = /^0x363d3d373d3d3d363d73([0-9a-f]{40})/.exec(code)?.[1];
  if (fixed) return { code: (await client.getCode({ address: `0x${fixed}` })) ?? "0x", changeable: false };
  const [direct, beacon] = await Promise.all([IMPLEMENTATION, BEACON].map(async (slot) => slice(pad((await client.getStorageAt({ address: token, slot })) ?? "0x", { size: 32 }), 12) as Address));
  const target = !isAddressEqual(direct!, zeroAddress) ? direct! : !isAddressEqual(beacon!, zeroAddress) ? await client.readContract({ address: beacon!, abi, functionName: "implementation" }) : undefined;
  return target ? { code: (await client.getCode({ address: target })) ?? "0x", changeable: true } : { code, changeable: false };
}

/** A token chooses its own name, so it gets no room for tricks: no hidden signs and no long texts. */
const clean = (text: string, most: number) => text.replace(/[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu, "").trim().slice(0, most) || "No name";

const lost = (sent: bigint, arrived: bigint) => Math.max(0, 100 - Number((arrived * 10_000n) / sent) / 100);

/** Stands in for the pool during the purchase: it passes every call on to the token, and reverts when the token does. */
const passOn = (token: Address): Hex => concat(["0x363d3d373d3d363d3d73", token, "0x5af1602757600080fd5b00"]);

/**
 * Moves a little out of the pool to a buyer, and a day later back in. That is what a purchase and a sale do to a token.
 * A trap must not notice that it is a test: the buyer, the amounts and the hour are new each time, and as in a real
 * trade a person starts every transaction while a contract calls the token.
 */
export async function tryTrade(token: Address, pool: Address, client: Client): Promise<Trade | undefined> {
  // Each way of trying has one detail that a trap could notice: replaced code at the pool, or a purchase started by the pool itself.
  // So both are tried, and the worse answer counts.
  const one = await tryOnce(token, pool, client, true).catch(() => undefined);
  return worse(one, await tryOnce(token, pool, client, false).catch(() => undefined));
}

/** A failed sale says the most, then what a trade costs, and a failed purchase the least. */
export function worse(one: Trade | undefined, two: Trade | undefined): Trade | undefined {
  const both = [one, two].filter((t) => t !== undefined), stuck = both.find((t) => !t.works && t.side === "sell");
  if (stuck) return stuck;
  const worked = both.filter((t) => t.works);
  if (!worked.length) return both[0];
  return { works: true, buy: Math.max(...worked.map((t) => t.buy)), sell: Math.max(...worked.map((t) => t.sell)), ...(worked.length < both.length ? { uneven: true as const } : both.length < 2 ? { alone: true as const } : {}) };
}

async function tryOnce(token: Address, pool: Address, client: Client, standIn: boolean): Promise<Trade | undefined> {
  const stock = await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [pool] });
  const bought = stock / BigInt(randomInt(8_000, 12_000)), sold = (bought * BigInt(randomInt(40, 60))) / 100n;
  if (sold === 0n) return undefined;
  const buyer = toHex(randomBytes(20)), code = await client.getCode({ address: pool });
  if (!code) return undefined;
  const balance = (who: Address) => ({ to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [who] }) });
  const later = (await client.getBlock()).timestamp + BigInt(randomInt(80_000, 100_000));
  const [first, second] = await client.simulateBlocks({
    blocks: [
      { ...(standIn ? { stateOverrides: [{ address: pool, code: passOn(token) }] } : {}), calls: [{ ...(standIn ? { account: buyer, to: pool } : { account: pool, to: token }), data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [buyer, bought] }) }, balance(buyer)] },
      { blockOverrides: { time: later }, stateOverrides: [{ address: pool, code }], calls: [
        balance(pool),
        { account: buyer, to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [PERMIT2, sold] }) },
        { account: buyer, to: PERMIT2, data: encodeFunctionData({ abi: permit2, functionName: "approve", args: [token, buyer, sold, Number(later) + 3600] }) },
        { account: buyer, to: PERMIT2, data: encodeFunctionData({ abi: permit2, functionName: "transferFrom", args: [buyer, pool, sold, token] }) },
        balance(pool),
      ] },
    ],
  });
  const read = (data: Hex) => decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data });
  const [buy, held] = first!.calls, [before, , , sale, after] = second!.calls;
  const got = buy!.status === "success" ? read(held!.data) : 0n;
  if (got === 0n) return { works: false, side: "buy" };
  const back = sale!.status === "success" ? read(after!.data) - read(before!.data) : 0n;
  return back > 0n ? { works: true, buy: lost(bought, got), sell: lost(sold, back) } : { works: false, side: "sell" };
}

/** Adds up every transfer there ever was. Undefined when that is not possible, never a guess. */
async function readTopTen(token: Address, supply: bigint, pools: Address[], client: Client): Promise<number | undefined> {
  const head = await client.getBlockNumber(), logs = await client.getLogs({ address: token, event: moved, fromBlock: head > LOG_BLOCKS ? head - LOG_BLOCKS : 0n, toBlock: head, strict: true });
  const held = new Map<string, bigint>(), add = (who: string, n: bigint) => held.set(who.toLowerCase(), (held.get(who.toLowerCase()) ?? 0n) + n);
  for (const { args } of logs) {
    add(args.from, -args.value);
    add(args.to, args.value);
  }
  held.delete(zeroAddress);
  const all = [...held.values()];
  // Older transfers are missing when somebody holds less than nothing, or when it does not add up.
  if (supply === 0n || all.some((n) => n < 0n) || all.reduce((sum, n) => sum + n, 0n) !== supply) return undefined;
  for (const skip of [...pools, V4_POOLS, ...BURNED]) held.delete(skip.toLowerCase());
  const top = [...held.values()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)).slice(0, 10).reduce((sum, n) => sum + n, 0n);
  return Number((top * 10_000n) / supply) / 100;
}

/** What the chain says about a token. Undefined when the address is not a token. */
export async function readFacts(token: Address, market: Market | undefined, client: Client): Promise<Facts | undefined> {
  const code = await client.getCode({ address: token });
  if (!code) return undefined;
  const ask = { address: token, abi: [...erc20Abi, ...abi] } as const;
  const [name, symbol, supply, owner] = await client.multicall({ multicallAddress: MULTICALL, contracts: [{ ...ask, functionName: "name" }, { ...ask, functionName: "symbol" }, { ...ask, functionName: "totalSupply" }, { ...ask, functionName: "owner" }] });
  if (symbol.status !== "success" || supply.status !== "success") return undefined;
  const running = await readCode(token, code, client), roles = has(running.code, ROLES);
  const powers: Power[] = [...(running.changeable ? (["code"] as const) : []), ...(Object.keys(POWERS) as (keyof typeof POWERS)[]).filter((p) => POWERS[p].some((s) => has(running.code, s)))];
  const pools = (market?.pools ?? []).filter((p) => p.cash > 0), own = pools.map((p) => p.id).filter((id): id is Address => id.length === 42);
  // Without a pool that holds money, any other pool still shows whether the token can be sold.
  const best = pools[0] ?? market?.pools[0], pool = best && (best.id.length === 42 ? (best.id as Address) : V4_POOLS);
  // One after the other: the public node refuses many questions at once.
  const gone = owner.status === "success" && BURNED.some((b) => isAddressEqual(b, owner.result));
  const trade = pool && (await tryTrade(token, pool, client).catch(() => undefined));
  const topTen = await readTopTen(token, supply.result, own, client).catch(() => undefined);
  return {
    name: clean(name.status === "success" ? name.result : symbol.result, 60), symbol: clean(symbol.result, 24),
    ruled: running.changeable || roles || (owner.status === "success" && !gone) ? "yes" : gone ? "no" : "unknown",
    powers, ...(trade ? { trade } : {}), ...(topTen === undefined ? {} : { topTen }),
  };
}
