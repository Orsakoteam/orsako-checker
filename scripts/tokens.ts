import { readFileSync } from "node:fs";
import { erc20Abi, getAddress, pad, parseAbi, toEventSelector, toHex, zeroHash, type Address } from "viem";
import { politeGet } from "../src/catalog/get.ts";
import { loadProjects } from "../src/catalog/crypto.ts";
import type { Company } from "../src/catalog/catalog.ts";
import { makeClient } from "../src/chain.ts";
import { readToken } from "../src/token/settings.ts";
import type { Token, TokenFile } from "../src/wallet/tokens.ts";

// Ties tokens on Robinhood Chain to the companies and projects whose numbers we read. Prints JSON, so the caller decides where it is kept.
// Two tokens can share a ticker, so a coin is only tied to a project when both lists give the same CoinGecko id.
type Listed = { address: string; symbol: string; name: string; decimals: number };
type Coin = { id: string; platforms: Record<string, string | null> };
type Protocols = { protocols: { name: string; geckoId?: string | null; parentProtocol?: string | null }[]; parentProtocols: { id: string; gecko_id?: string | null }[] };

/**
 * Robinhood's registry says who may create units of its stock tokens. Anyone can copy the code and the name, so a token
 * counts as real only when it takes its code from that registry and someone with that right signed for new units of it.
 */
const REGISTRY = "0xe10b6f6B275de231345c20D14Ab812db62151b00", REAL_ONE = "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC";
/** Where such a token keeps the address that it takes its code from. */
const CODE_FROM = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const MINTER = "0x9f2df0fed2c77648de5860a4cc508cd0818c85b8b8a1ab4ceeef8d981c8956a6";
const registryAbi = parseAbi(["function hasRole(bytes32 role, address account) view returns (bool)"]);
const created = toEventSelector("Transfer(address,address,uint256)");
/** The chain gives at most this many blocks of history at a time. */
const BLOCKS = 9_999_999n;
const STOCK_NAME = " • Robinhood Token";
/** The list cuts names at 60 letters, so the ending can be there in part or not at all. */
const LONGEST = 60;
const saysStock = (name: string) => name.includes(" •") && STOCK_NAME.startsWith(name.slice(name.lastIndexOf(" •")));
const WRAPPED_ETH = "0x0bd7d308f8e1639fab988df18a8011f41eacad73";
const LEFT_OUT = new Set(["HYPE", "WHYPE"]);

const get = politeGet(500, 2), chain = makeClient();
const [list, coins, protocols, dollars, projects] = await Promise.all([
  get("https://tokens.coingecko.com/robinhood/all.json") as Promise<{ tokens: Listed[] }>,
  get("https://api.coingecko.com/api/v3/coins/list?include_platform=true") as Promise<Coin[]>,
  get("https://api.llama.fi/lite/protocols2?b=2") as Promise<Protocols>,
  get("https://stablecoins.llama.fi/stablecoins") as Promise<{ peggedAssets: { gecko_id: string | null }[] }>,
  loadProjects(get),
]);

const coinAt = new Map(coins.flatMap((c) => (c.platforms["robinhood"] ? [[c.platforms["robinhood"].toLowerCase(), c.id] as const] : [])));
const slugs = new Set(projects.map((p) => p.slug)), pegged = new Set(dollars.peggedAssets.map((d) => d.gecko_id));
const parentOf = (id: string) => id.replace(/^parent#/, ""), slugOf = (name: string) => name.toLowerCase().replaceAll(" ", "-").replaceAll("'", "");
const projectOf = new Map<string, string>();
for (const p of protocols.protocols) if (p.geckoId) projectOf.set(p.geckoId, p.parentProtocol ? parentOf(p.parentProtocol) : slugOf(p.name));
for (const p of protocols.parentProtocols) if (p.gecko_id) projectOf.set(p.gecko_id, parentOf(p.id));

const companies = JSON.parse(readFileSync(new URL("../data/companies.json", import.meta.url), "utf8")) as Company[];
const cikOf = new Map(companies.flatMap((c) => c.tickers.map((t) => [t, c.cik] as const)));
const { stocks } = JSON.parse(readFileSync(new URL("../data/robinhood.json", import.meta.url), "utf8")) as { stocks: Record<string, string> };

const tokens: Token[] = [], leftOut: string[] = [], stockTokens = new Set<string>();
const wanted = list.tokens.filter((t) => !LEFT_OUT.has(t.symbol.toUpperCase()));
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
/** What the contract says about itself. The list has typing mistakes and contracts that are gone. */
const facts = new Map<string, { symbol: string; decimals: number }>();
for (let i = 0; i < wanted.length; i += 150) {
  const part = wanted.slice(i, i + 150);
  const said = await chain.multicall({ multicallAddress: MULTICALL, contracts: part.flatMap((t) => [{ address: getAddress(t.address), abi: erc20Abi, functionName: "symbol" as const }, { address: getAddress(t.address), abi: erc20Abi, functionName: "decimals" as const }]) });
  part.forEach((t, n) => {
    const symbol = said[n * 2]!.result, decimals = said[n * 2 + 1]!.result;
    if (typeof symbol === "string" && symbol && typeof decimals === "number") facts.set(t.address, { symbol, decimals });
  });
}
const named = wanted.filter((t) => saysStock(t.name) || t.name.length >= LONGEST);

/** The chain answers "too many requests" now and then. Waiting is enough. */
async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await ask();
    } catch (e) {
      if (attempt >= 6) throw e;
      await new Promise((r) => setTimeout(r, 1_000 * 2 ** attempt));
    }
  }
}
const rights = new Map<string, Promise<boolean>>();
function mayCreate(who: Address): Promise<boolean> {
  if (!rights.has(who)) rights.set(who, patient(() => chain.readContract({ address: REGISTRY, abi: registryAbi, functionName: "hasRole", args: [MINTER, who] })));
  return rights.get(who)!;
}
const newest = await chain.getBlockNumber(), realCode = await chain.getCode({ address: REAL_ONE });
if (!realCode) throw new Error("The stock token we compare with has no code");
async function isReal(address: Address): Promise<boolean> {
  const [code, from] = await Promise.all([patient(() => chain.getCode({ address })), patient(() => chain.getStorageAt({ address, slot: CODE_FROM }))]);
  if (code !== realCode || from?.toLowerCase() !== pad(REGISTRY).toLowerCase()) return false;
  for (let to = newest; to > 0n; to -= BLOCKS) {
    const start = to > BLOCKS ? to - BLOCKS + 1n : 0n;
    const logs = await patient(() => chain.request({ method: "eth_getLogs", params: [{ address, topics: [created, zeroHash], fromBlock: toHex(start), toBlock: toHex(to) }] }));
    // Only the signer counts. A contract in between could be made to call a copy, so those are passed over.
    for (const hash of [...new Set(logs.map((l) => l.transactionHash))].reverse().slice(0, 30))
      if (hash && (await mayCreate((await patient(() => chain.getTransaction({ hash }))).from))) return true;
  }
  return false;
}
const real = new Set<string>(), waiting = [...named];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let t = waiting.shift(); t; t = waiting.shift()) if (await isReal(getAddress(t.address))) real.add(t.address);
}));

// Two real tokens with one ticker would be a surprise, so a person has to look at them first.
const uses = new Map<string, number>();
for (const t of named) if (real.has(t.address)) uses.set(facts.get(t.address)?.symbol ?? "", (uses.get(facts.get(t.address)?.symbol ?? "") ?? 0) + 1);
for (const t of named) {
  const fact = facts.get(t.address);
  if (!fact || !real.has(t.address) || uses.get(fact.symbol) !== 1) {
    if (saysStock(t.name)) leftOut.push(t.symbol);
    continue;
  }
  const cik = cikOf.get(fact.symbol), fund = /^et/i.test(stocks[fact.symbol] ?? "");
  tokens.push({ address: t.address.toLowerCase(), kind: fund ? "fund" : "stock", asset: fund || cik === undefined ? null : `stock:${cik}`, ...fact, name: saysStock(t.name) ? t.name.slice(0, t.name.lastIndexOf(" •")) : t.name });
  stockTokens.add(t.address);
}
for (const t of wanted) {
  const fact = facts.get(t.address);
  if (stockTokens.has(t.address) || saysStock(t.name) || !fact || LEFT_OUT.has(fact.symbol.toUpperCase())) continue;
  const address = t.address.toLowerCase(), coin = coinAt.get(address), slug = coin && projectOf.get(coin);
  const asset = address === WRAPPED_ETH ? "crypto:ethereum" : slug && slugs.has(slug) ? `crypto:${slug}` : null;
  const dollar = coin !== undefined && pegged.has(coin);
  tokens.push({ address, kind: dollar ? "dollar" : "coin", asset: dollar ? null : asset, ...fact, name: t.name });
}
const ours = readToken().address?.toLowerCase();
if (ours && !tokens.some((t) => t.address === ours)) tokens.push({ address: ours, kind: "coin", asset: null, symbol: "ORS", name: "Orsako", decimals: 18 });

const tied = (kind: Token["kind"]) => tokens.filter((t) => t.kind === kind && t.asset).length;
// A short answer means something broke, so the old list must stay.
if (tied("stock") < 100 || tied("coin") < 50) throw new Error(`Only ${tied("stock")} stocks and ${tied("coin")} coins could be tied to numbers`);
console.error(`${tokens.length} tokens, ${tied("stock")} stocks and ${tied("coin")} coins with numbers, left out because the contract is not the real one or shares its ticker: ${leftOut.join(" ")}`);
const file: TokenFile = { readOn: new Date().toISOString().slice(0, 10), tokens: tokens.sort((a, b) => (a.address < b.address ? -1 : 1)) };
console.log(`{ "readOn": "${file.readOn}", "tokens": [\n${file.tokens.map((t) => JSON.stringify(t)).join(",\n")}\n] }`);
