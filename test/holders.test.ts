import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyTypedData, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { typedData } from "../src/holders/attachment.ts";
import { openInterest } from "../src/holders/open-interest.ts";

const A: Address = "0x00000000000000000000000000000000000000aA";
const B: Address = "0x00000000000000000000000000000000000000bb";

test("a wallet counts once per stock, on its latest reason", () => {
  const r = openInterest([
    { wallet: A, reasonId: "old", stock: "NVDA", usd: 5000, signedAt: 1 },
    { wallet: A.toLowerCase() as Address, reasonId: "new", stock: "NVDA", usd: 5000, signedAt: 2 },
  ]);
  assert.deepEqual(r.map((x) => [x.reasonId, x.usd]), [["new", 5000]]);
  const cased = openInterest([
    { wallet: A, reasonId: "a", stock: B, usd: 5000, signedAt: 1 },
    { wallet: A, reasonId: "b", stock: B.toLowerCase(), usd: 5000, signedAt: 2 },
  ]);
  assert.deepEqual(cased.map((x) => [x.reasonId, x.usd]), [["b", 5000]]);
});

test("dust shows up in raw totals only", () => {
  const [t] = openInterest([
    { wallet: A, reasonId: "r", stock: "NVDA", usd: 2000, signedAt: 1 },
    { wallet: B, reasonId: "r", stock: "NVDA", usd: 0.5, signedAt: 1 },
  ]);
  assert.deepEqual(t, { reasonId: "r", usd: 2000, wallets: 1, rawUsd: 2000.5, rawWallets: 2 });
});

test("a signature is bound to its reason", async () => {
  // Throwaway key, created in memory for this test only.
  const account = privateKeyToAccount(generatePrivateKey());
  const a = { wallet: account.address, reasonId: "r1", stockToken: B, signedAt: 1 };
  const signature = await account.signTypedData(typedData(a));
  assert.equal(await verifyTypedData({ ...typedData(a), address: account.address, signature }), true);
  assert.equal(await verifyTypedData({ ...typedData({ ...a, reasonId: "r2" }), address: account.address, signature }), false);
});
