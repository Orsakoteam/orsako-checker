import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, getAddress, parseEther, verifyMessage, type Log } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { HolderError, makeHolders } from "../src/token/holder.ts";
import { makePrice, safePrice } from "../src/token/price.ts";
import { readToken } from "../src/token/settings.ts";
import { received } from "../src/token/transfer.ts";
import { transferData } from "../web/transfer.ts";

const TOKEN = "0x00000000000000000000000000000000000000A1", OTHER = getAddress("0x00000000000000000000000000000000000000b2"), ME = getAddress("0x00000000000000000000000000000000000000c3"), US = getAddress("0x00000000000000000000000000000000000000d4");
const NOW = Date.parse("2027-01-10T00:00:00Z"), DAY = 86_400_000;
const pool = (more: object = {}) => ({ baseToken: { address: TOKEN }, quoteToken: { address: "0x0000000000000000000000000000000000000000" }, priceUsd: "0.002", liquidity: { usd: 50_000 }, priceChange: { h1: 0 }, pairCreatedAt: NOW - 3 * DAY, ...more });

test("the token file is valid, and a mistyped address stops everything", () => {
  readToken();
  const text = (address: string) => JSON.stringify({ ...readToken(), address });
  assert.equal(readToken(text("0x04e2c7f699661fBD679A89E6442d286785a180Fe")).address, "0x04e2c7f699661fBD679A89E6442d286785a180Fe");
  assert.throws(() => readToken(text("0x04e2c7f699661fBD679A89E6442d286785a180FE")));
});

test("the price comes only from deep, old pools against ETH, and a sudden rise does not count", () => {
  const price = (...pools: object[]) => safePrice(pools, TOKEN, 30_000, NOW);
  assert.equal(price(pool()), 0.002);
  assert.equal(price(pool({ priceChange: { h1: 100 } })), 0.001);
  assert.equal(price(pool({ priceChange: { h1: -50 } })), 0.002);
  assert.equal(price(pool({ priceChange: undefined })), 0.002);
  assert.equal(price(pool(), pool({ priceUsd: "0.0015" })), 0.0015);
  for (const bad of [{ liquidity: { usd: 29_999 } }, { pairCreatedAt: NOW - DAY / 2 }, { quoteToken: { address: OTHER } }, { baseToken: { address: OTHER } }, { priceUsd: "0" }, { priceUsd: "x" }]) assert.equal(price(pool(bad)), undefined, JSON.stringify(bad));
});

test("the price is read once a minute, and no answer means no price", async () => {
  let asked = 0, now = NOW, fail = false;
  const price = makePrice(TOKEN, 30_000, (async () => (asked++, fail ? new Response("", { status: 500 }) : Response.json([pool()]))) as typeof fetch, () => now);
  assert.deepEqual([await price(), await price(), asked], [0.002, 0.002, 1]);
  now += 61_000;
  fail = true;
  assert.deepEqual([await price(), asked], [undefined, 2]);
});

test("a token payment is read from its transfer, and copies of the token do not count", () => {
  const log = (address: string, to: string, value: bigint) => ({ address, topics: encodeEventTopics({ abi: erc20Abi, eventName: "Transfer", args: { from: ME, to: to as `0x${string}` } }), data: encodeAbiParameters([{ type: "uint256" }], [value]) }) as unknown as Log;
  assert.deepEqual(received([log(TOKEN, US, 1n), log(TOKEN, US, 7n)], TOKEN, US, 7n), { from: ME, value: 7n });
  assert.equal(received([log(TOKEN, US, 3n)], TOKEN, US, 7n)!.value, 3n);
  assert.equal(received([log(OTHER, US, 7n), log(TOKEN, ME, 7n)], TOKEN, US, 7n), undefined);
  assert.deepEqual(decodeFunctionData({ abi: erc20Abi, data: transferData(US, "7") as `0x${string}` }), { functionName: "transfer", args: [US, 7n] });
});

test("only the wallet's owner gets a pass, only with enough tokens, and only for a day", async () => {
  const account = privateKeyToAccount(generatePrivateKey());
  let now = NOW, has = parseEther("100");
  const h = makeHolders({
    least: parseEther("100"), leastText: "100", key: "k", now: () => now, balance: async () => has,
    verify: (address, message, signature) => verifyMessage({ address: address as `0x${string}`, message, signature: signature as `0x${string}` }),
  });
  const ask = async (address: string = account.address) => {
    const { text, at } = h.text(address);
    assert.ok(text.startsWith("app.orsako.com wants you to sign in with your Ethereum account:\n0x") && /\nNonce: [0-9a-f]{24}\n/.test(text));
    return { address, at, signature: await account.signMessage({ message: text }) };
  };
  const { pass } = await h.enter(await ask());
  assert.equal(await h.check(pass), account.address.toLowerCase());
  await assert.rejects(h.enter(await ask(ME)), /does not belong/);
  const old = await ask();
  now += 11 * 60_000;
  await assert.rejects(h.enter(old), /too old/);
  await assert.rejects(h.enter({ ...old, at: now }), /does not belong/);
  for (const bad of ["", "a.b.c", pass.slice(0, -1), pass.replace(/\.(\d+)\./, (_, t: string) => `.${Number(t) + DAY}.`), pass.replace(account.address.toLowerCase(), ME.toLowerCase())]) await assert.rejects(h.check(bad), HolderError, bad);
  // Tokens that have moved on to another wallet stop counting within ten minutes.
  has -= 1n;
  now += 11 * 60_000;
  await assert.rejects(h.check(pass), /less than 100/);
  await assert.rejects(h.enter(await ask()), /less than 100/);
  has += 1n;
  now += DAY;
  await assert.rejects(h.check(pass), /has ended/);
});
