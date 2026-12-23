import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { makeChatServer, type Options } from "../src/chat/server.ts";
import { beforeLastTwo, judge } from "../src/reasons/judge.ts";
import type { Period, Reason } from "../src/reasons/types.ts";
import { readChain, readHoldings, readPrices, type Raw } from "../src/wallet/holdings.ts";
import { readTokens, type Token } from "../src/wallet/tokens.ts";

const WHO = "0x203bffa697bee74d39d255c1c028e3efa689b5f7", E18 = 10n ** 18n;
const token = (n: number, more: Partial<Token> = {}): Token => ({ address: `0x${String(n).padStart(40, "0")}`, kind: "coin", asset: null, symbol: `T${n}`, name: `Token ${n}`, decimals: 18, ...more });

test("every token in our list is complete, listed once, and none is HYPE", () => {
  const { tokens } = readTokens();
  assert.ok(tokens.length > 1000);
  assert.equal(new Set(tokens.map((t) => t.address)).size, tokens.length);
  assert.equal(tokens.filter((t) => /^w?hype$/i.test(t.symbol)).length, 0);
  assert.deepEqual(tokens.filter((t) => t.kind !== "stock" && t.asset?.startsWith("stock:")), []);
  assert.deepEqual(tokens.filter((t) => (t.kind === "dollar" || t.kind === "fund") && t.asset), []);
  assert.equal(tokens.find((t) => t.symbol === "NVDA" && t.kind === "stock")?.asset, "stock:1045810");
  // Its name is cut off in the source, and it was once taken for a coin.
  assert.equal(tokens.find((t) => t.symbol === "IBM")?.asset, "stock:51143");
});

test("a stock token counts as the shares it stands for, and its worth uses the tokens", async () => {
  const held: Raw[] = [{ token: token(1, { kind: "stock", asset: "stock:1", symbol: "SPLT" }), units: 2n * E18, perToken: 4n * E18 }, { token: token(2, { decimals: 6 }), units: 5_000_000n, perToken: E18 }, { token: token(3), units: E18, perToken: E18 }];
  const r = await readHoldings(WHO, async () => ({ held, unread: 1 }), async () => new Map([[held[0]!.token, 10], [held[1]!.token, 100]]));
  assert.deepEqual(r.holdings.map((h) => [h.symbol, h.amount, h.usd]), [["T2", 5, 500], ["SPLT", 8, 20], ["T3", 1, undefined]]);
  assert.equal(r.unread, 1);
});

test("without prices the list still comes, and an empty wallet asks for none", async () => {
  const held: Raw[] = [{ token: token(1), units: E18, perToken: E18 }];
  assert.equal((await readHoldings(WHO, async () => ({ held, unread: 0 }), async () => Promise.reject(new Error("down")))).holdings.length, 1);
  assert.deepEqual(await readHoldings(WHO, async () => ({ held: [], unread: 0 }), async () => assert.fail("asked for prices")), { holdings: [], unread: 0 });
});

test("a price nobody can trust is left out", async () => {
  const [a, b, c] = [token(1), token(2), token(3)];
  const found = await readPrices(async (url) => {
    assert.match(url, /robinhood:0x0+1,robinhood:0x0+2,robinhood:0x0+3$/);
    return { coins: { [`robinhood:${a.address}`]: { price: 2, confidence: 0.99 }, [`robinhood:${b.address}`]: { price: 9e9, confidence: 0.3 } } };
  })([a, b, c]);
  assert.deepEqual([...found], [[a, 2]]);
});

test("a few silent tokens are counted, but a chain that does not answer is an error", async () => {
  const tokens = Array.from({ length: 30 }, (_, i) => token(i + 1));
  const chain = (silent: number) => ({
    getBalance: async () => E18,
    multicall: async (o: { contracts: { functionName: string }[] }) => o.contracts.map((_, i) => (i < silent ? { status: "failure" } : { status: "success", result: i === 29 ? 7n : 0n })),
  }) as unknown as Parameters<typeof readChain>[0];
  const r = await readChain(chain(2), tokens)(WHO);
  assert.deepEqual([r.held.map((h) => h.token.symbol), r.unread], [["ETH", "T30"], 2]);
  await assert.rejects(readChain(chain(25), tokens)(WHO), /did not answer/);
});

test("a stock token that does not say how many shares it is worth is left out, and the rest still comes", async () => {
  const tokens = [token(1, { kind: "stock", asset: "stock:1" }), token(2, { kind: "stock", asset: "stock:2" })];
  const chain = {
    getBalance: async () => 0n,
    multicall: async (o: { contracts: { functionName: string }[] }) => o.contracts.map((c, i) => (c.functionName === "balanceOf" ? { status: "success", result: E18 } : i === 0 ? { status: "failure" } : { status: "success", result: 3n * E18 })),
  } as unknown as Parameters<typeof readChain>[0];
  const r = await readChain(chain, tokens)(WHO);
  assert.deepEqual([r.held.map((h) => [h.token.symbol, h.perToken]), r.unread], [[["T2", 3n * E18]], 1]);
});

test("the two newest numbers decide: one miss weakens, two in a row kill", () => {
  const of = (...growth: (number | undefined)[]) => growth.map((g, i): Period => ({ end: `2026-0${i + 1}-28`, knownOn: `2026-0${i + 2}-02`, usd: 1, ...(g === undefined ? {} : { growthPct: g }), proofUrl: "" }));
  const reason = { asset: "X", statement: "", evidence: { source: "llama", slug: "x", name: "X", measure: "revenue" }, test: { metric: "growthPct", above: 0 }, failuresToKill: 2, expiresOn: "2027-12-01" } as unknown as Reason;
  const status = (p: Period[]) => {
    const today = p.at(-1)?.knownOn ?? "2026-05-02";
    return judge({ ...reason, registeredOn: beforeLastTwo(p, today) }, p, today).status;
  };
  assert.deepEqual([of(-1, -1, 5, 5), of(5, -1, 5), of(-9, 5, -1), of(5, -1, -1), of(undefined, 5), of(undefined, -5), of()].map(status), ["ALIVE", "ALIVE", "WEAKENED", "DEAD", "ALIVE", "WEAKENED", "UNKNOWN"]);
});

test("the server answers for a real address only, on our own page only, and says so when the chain is down", async () => {
  const asked: string[] = [];
  const options = { rents: async () => [], source: async () => assert.fail(), loadSpend: () => undefined, saveSpend: () => {}, dailyUsd: 0, perVisitor: 1, wallet: async (a: string) => {
    asked.push(a);
    if (a.endsWith("0")) throw new Error("secret node address");
    return { holdings: [], unread: 0 };
  } } as unknown as Options;
  const server = makeChatServer(options).listen(0, "127.0.0.1");
  try {
    await new Promise((r) => server.once("listening", r));
    const post = (body: object, site = "same-origin") => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/wallet`, { method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site }, body: JSON.stringify(body) });
    assert.equal((await post({ address: "0x12" })).status, 400);
    assert.equal((await post({ address: WHO }, "cross-site")).status, 403);
    assert.deepEqual(asked, []);
    assert.deepEqual(await (await post({ address: WHO })).json(), { holdings: [], unread: 0 });
    const down = await post({ address: `${WHO.slice(0, -1)}0` });
    assert.equal(down.status, 502);
    assert.doesNotMatch(await down.text(), /secret/);
    let last = 200;
    for (let i = 0; i < 60; i++) last = (await post({ address: WHO })).status;
    assert.equal(last, 429);
  } finally {
    server.close();
  }
});
