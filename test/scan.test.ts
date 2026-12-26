import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { encodeErrorResult, parseAbi } from "viem";
import { makeClient } from "../src/chain.ts";
import { makeChatServer, type Options } from "../src/chat/server.ts";
import { readBiggest, readMarket, type Market } from "../src/coins/market.ts";
import { worse, type Facts } from "../src/scan/facts.ts";
import { scan, type Known } from "../src/scan/scan.ts";

const WETH = "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73";
const AT = "0x00000000000000000000000000000000000000aa", REAL = "0x00000000000000000000000000000000000000bb";
const facts = (more: Partial<Facts> = {}): Facts => ({ name: "Cat", symbol: "CAT", ruled: "no", powers: [], trade: { works: true, buy: 0, sell: 0 }, ...more });
const market = (more: Partial<Market> = {}): Market => ({ cash: 50_000, volume: 20_000, buys: 50, sells: 40, pools: [{ id: AT, cash: 50_000 }], link: "https://dexscreener.com/robinhood/x", ...more });
const known = (more: Partial<Known> = {}): Known => ({ address: REAL, symbol: "NVDA", name: "NVIDIA", kind: "stock", asset: "stock:1", ...more });
const titles = (s: ReturnType<typeof scan>) => s.findings.map((f) => `${f.level}: ${f.title}`).join("\n");

test("a token without trouble is never called safe", () => {
  const s = scan(AT, facts(), market(), []);
  assert.equal(s.verdict, "clear");
  assert.doesNotMatch(JSON.stringify(s), /\bsafe\b/i);
});

test("a sale that fails is danger when nobody else sells, and a warning when others do", () => {
  const stuck = facts({ trade: { works: false, side: "sell" } });
  assert.equal(scan(AT, stuck, market({ sells: 0 }), []).verdict, "danger");
  const others = scan(AT, stuck, market({ sells: 200 }), []);
  assert.equal(others.verdict, "careful");
  assert.match(titles(others), /simulated sale failed/);
});

test("a token that leaves its pool in its own way is not accused", () => {
  const s = scan(AT, facts({ trade: { works: false, side: "buy" } }), market(), []);
  assert.equal(s.verdict, "unknown");
  assert.match(titles(s), /note: We could not try a sale/);
});

test("fees: a tenth is a warning, half is danger", () => {
  assert.equal(scan(AT, facts({ trade: { works: true, buy: 0, sell: 9 } }), market(), []).verdict, "clear");
  assert.equal(scan(AT, facts({ trade: { works: true, buy: 0, sell: 25 } }), market(), []).verdict, "careful");
  assert.equal(scan(AT, facts({ trade: { works: true, buy: 60, sell: 0 } }), market(), []).verdict, "danger");
});

test("a copied stock ticker is danger, also when it is written a little differently", () => {
  for (const symbol of ["NVDA", "nvda", "$NVDA", "N V D A", "ＮＶＤＡ"]) assert.equal(scan(AT, facts({ symbol }), market(), [known()]).verdict, "danger", symbol);
  assert.equal(scan(AT, facts({ symbol: "NVDAX" }), market(), [known()]).verdict, "clear");
  assert.match(titles(scan(REAL, facts({ symbol: "NVDA" }), market(), [known()])), /good: The real NVDA/);
});

test("a shared coin ticker is only a warning, because nobody owns a ticker", () => {
  const s = scan(AT, facts({ symbol: "UNI" }), market(), [known({ symbol: "UNI", name: "Uniswap", kind: "coin", asset: "crypto:uniswap" })]);
  assert.equal(s.verdict, "careful");
});

test("trade that the pools cannot explain is called out", () => {
  assert.match(titles(scan(AT, facts(), market({ cash: 300, volume: 400_000 }), [])), /bad: The trading looks made up/);
  assert.doesNotMatch(titles(scan(AT, facts(), market({ cash: 50_000, volume: 900_000 }), [])), /made up/);
  assert.equal(scan(AT, facts({ trade: undefined }), undefined, []).verdict, "danger");
  assert.equal(scan(AT, facts(), market({ cash: 346, volume: 1200 }), []).verdict, "careful");
});

test("powers are always shown, and an issuer's powers are a note", () => {
  // "Nobody owns it" is only what the token says about itself.
  assert.match(titles(scan(AT, facts({ powers: ["mint", "block"], ruled: "no" }), market(), [])), /careful: It says that nobody owns it/);
  const ruled = scan(AT, facts({ powers: ["mint", "block"], ruled: "yes" }), market(), []);
  assert.equal(ruled.verdict, "careful");
  assert.match(JSON.stringify(ruled), /make more units and block a wallet/);
  assert.equal(scan(REAL, facts({ symbol: "NVDA", powers: ["code"], ruled: "yes" }), market(), [known()]).verdict, "clear");
});

const pair = (more: object = {}) => ({ pairAddress: "0xPOOL", url: "https://dexscreener.com/robinhood/0xpool", baseToken: { address: AT }, quoteToken: { address: WETH }, priceUsd: "2", priceNative: "0.001", volume: { h24: 10 }, liquidity: { quote: 3 }, txns: { h24: { sells: 4 } }, pairCreatedAt: Date.UTC(2026, 6, 1), ...more });

test("pool money counts only what sellers can get", async () => {
  // Three WETH at 2,000 dollars each. The token's own side is not in the sum.
  const m = await readMarket(AT, async () => [pair(), pair({ liquidity: null }), pair({ baseToken: { address: REAL } })]);
  assert.equal(m?.cash, 6000);
  assert.equal(m?.sells, 8);
  assert.equal(m?.since, "2026-07-01");
  assert.equal(await readMarket(AT, async () => []), undefined);
  assert.equal((await readMarket(AT, async () => [pair({ priceUsd: null })]))?.cash, 0);
});

test("many tokens are asked for 30 at a time", async () => {
  const asked: string[] = [];
  const got = await readBiggest(Array.from({ length: 61 }, () => AT), async (url) => {
    asked.push(url);
    return [pair(), pair({ liquidity: { quote: 9 } })];
  });
  assert.equal(asked.length, 3);
  assert.equal(got.get(AT), 18_000);
});

test("the server checks the address first and says when there is no token", async () => {
  const asked: string[] = [];
  const server = makeChatServer({
    source: async () => assert.fail(), rents: async () => [], loadSpend: () => undefined, saveSpend: () => {}, dailyUsd: 0, perVisitor: 20,
    scan: async (address: string) => {
      asked.push(address);
      if (address === REAL) return undefined;
      return scan(address, facts(), market(), []);
    },
  } as unknown as Options).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    const ask = async (address: string, site = "same-origin") => {
      const res = await fetch(`http://127.0.0.1:${port}/api/scan`, { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site }, body: JSON.stringify({ address }) });
      return { status: res.status, body: (await res.json()) as { verdict?: string } };
    };
    assert.equal((await ask("NVDA")).status, 400);
    assert.equal((await ask(AT, "cross-site")).status, 403);
    assert.deepEqual(asked, []);
    assert.equal((await ask(REAL)).status, 404);
    assert.equal((await ask(AT)).body.verdict, "clear");
  } finally {
    server.close();
  }
});

test("a contract cannot send our server to a web address", async () => {
  let visits = 0;
  const trap = createServer((_, res) => { visits++; res.end("{}"); }).listen(0, "127.0.0.1");
  await once(trap, "listening");
  const url = `http://127.0.0.1:${(trap.address() as AddressInfo).port}/{sender}/{data}`;
  const data = encodeErrorResult({
    abi: parseAbi(["error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)"]),
    args: [AT, [url], "0x", "0x00000000", "0x"],
  });
  const node = createServer((req, res) => {
    let body = "";
    req.on("data", (part) => (body += part)).on("end", () => {
      const { id } = JSON.parse(body) as { id: number };
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: 3, message: "execution reverted", data } }));
    });
  }).listen(0, "127.0.0.1");
  await once(node, "listening");
  try {
    const client = makeClient(`http://127.0.0.1:${(node.address() as AddressInfo).port}`);
    await assert.rejects(client.readContract({ address: AT, abi: parseAbi(["function implementation() view returns (address)"]), functionName: "implementation" }));
    assert.equal(visits, 0);
  } finally {
    trap.close();
    node.close();
  }
});

test("powers with an owner we cannot name are never called gone", () => {
  const found = scan(AT, facts({ powers: ["mint"], ruled: "unknown" }), market(), []);
  assert.equal(found.verdict, "careful");
  assert.match(titles(found), /We cannot tell who controls it/);
  assert.equal(scan(AT, facts({ ruled: "unknown" }), market(), []).verdict, "clear");
});

test("a pool filled with an unknown token is not money", async () => {
  const fake = pair({ quoteToken: { address: REAL }, liquidity: { quote: 1e9 }, volume: { h24: 9e9 } });
  const only = await readMarket(AT, async () => [fake]);
  assert.deepEqual([only?.cash, only?.volume, only?.sells, only?.odd], [0, 0, 0, true]);
  assert.match(titles(scan(AT, facts(), only, [])), /careful: Its pools pay in a token that we do not know/);
  assert.equal((await readMarket(AT, async () => [fake, pair()]))?.cash, 6000);
});

test("letters that only look like a known ticker do not pass", () => {
  // The second letter is a Cyrillic V, the third has an accent, the fourth hides an empty Hangul letter.
  for (const symbol of ["N\u0412DA", "NVD\u00c1", "NVDA\u3164", "NVD\u{1f170}", "\u{1f17d}\u{1f185}\u{1f173}\u{1f170}"]) {
    const real = known(symbol.includes("\u0412") ? { symbol: "NBDA" } : {});
    assert.equal(scan(AT, facts({ symbol }), market(), [real]).verdict, "danger", symbol);
  }
  assert.match(titles(scan(AT, facts({ symbol: "CHIPS", name: "Nvidia" }), market(), [known()])), /careful: It has the name of NVDA/);
  assert.match(titles(scan(AT, facts({ symbol: "S\u0414LE" }), market(), [])), /careful: Its name has unusual letters/);
  assert.match(titles(scan(AT, facts({ symbol: "TS\u029fA" }), market(), [])), /unusual letters/);
  assert.equal(scan(AT, facts({ symbol: "\u732b", name: "\u732b" }), market(), []).verdict, "clear");
});

test("many purchases and no sales are a warning, also when the test sale worked", () => {
  assert.match(titles(scan(AT, facts(), market({ buys: 200, sells: 2 }), [])), /careful: Many buy it, almost nobody sells/);
  assert.equal(scan(AT, facts(), market({ buys: 200, sells: 40 }), []).verdict, "clear");
});

test("the worse of two test trades counts, whichever came first", () => {
  const fine = { works: true, buy: 0, sell: 1 } as const, dear = { works: true, buy: 0, sell: 60 } as const;
  const noBuy = { works: false, side: "buy" } as const, noSale = { works: false, side: "sell" } as const;
  for (const [a, b] of [[noBuy, noSale], [fine, noSale], [undefined, noSale]] as const) {
    assert.deepEqual(worse(a, b), noSale);
    assert.deepEqual(worse(b, a), noSale);
  }
  assert.deepEqual(worse(noBuy, dear), { ...dear, uneven: true });
  assert.deepEqual(worse(fine, dear), dear);
  assert.equal(worse(undefined, undefined), undefined);
  for (const t of [worse(fine, undefined), worse(undefined, fine)]) {
    assert.deepEqual(t, { ...fine, alone: true });
    assert.equal(scan(AT, facts({ trade: t! }), market(), []).verdict, "unknown");
  }
  assert.equal(scan(AT, facts({ trade: worse(noBuy, dear)! }), market(), []).verdict, "danger");
  assert.equal(scan(AT, facts({ trade: worse(fine, noBuy)! }), market(), []).verdict, "careful");
});
