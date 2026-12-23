import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData, parseEther, type Address } from "viem";
import type { Client } from "../src/chain.ts";
import { adapters } from "../src/pons/index.ts";
import { planProblems } from "../src/pons/shared.ts";
import type { LaunchPlan } from "../src/pons/types.ts";
import { v2Abi } from "../src/pons/v2.ts";
import { v3Abi } from "../src/pons/v3.ts";

const wallet: Address = "0x000000000000000000000000000000000000bEEF";
const FEE = parseEther("0.0005");
const TERMS = `0x${"ab".repeat(32)}` as const;
const answers: Record<string, unknown> = { previewLaunchEconomics: TERMS, launchFee: FEE, maxCreatorTaxBps: 1000n };
const client = {
  readContract: async ({ functionName }: { functionName: string }) => answers[functionName],
} as unknown as Client;

const plan: LaunchPlan = {
  name: "Orsako", symbol: "TEST", description: "d", logo: "",
  socials: { twitter: "", telegram: "", discord: "", website: "", farcaster: "" },
  creatorFeeRecipient: wallet, creatorTaxBps: 0, buybackEnabled: false, openingBuyWei: 0n, salt: `0x${"01".repeat(32)}`,
};
const withBuy = { ...plan, openingBuyWei: parseEther("0.01") };
type Params = { expectedEconomics: string; creatorFeeRecipient: string };

test("both versions pin the terms and send exactly the launch fee", async () => {
  for (const [a, abi] of [[adapters.v2, v2Abi], [adapters.v3, v3Abi]] as const) {
    const tx = await a.buildLaunch(client, plan, wallet);
    assert.equal(tx.to, a.factory);
    assert.equal(tx.value, FEE);
    const params = decodeFunctionData({ abi, data: tx.data }).args?.[0] as unknown as Params;
    assert.equal(params.expectedEconomics, TERMS);
    assert.equal(params.creatorFeeRecipient.toLowerCase(), wallet.toLowerCase());
  }
});

test("v2 opening buy uses the router and exempts nobody from the snipe tax", async () => {
  const tx = await adapters.v2.buildLaunch(client, withBuy, wallet);
  const { functionName, args } = decodeFunctionData({ abi: v2Abi, data: tx.data });
  assert.notEqual(tx.to, adapters.v2.factory);
  assert.equal(tx.value, FEE + withBuy.openingBuyWei);
  assert.equal(functionName, "launchAndBuy");
  assert.deepEqual(args?.[6], []);
});

test("v3 opening buy goes through the factory itself", async () => {
  const tx = await adapters.v3.buildLaunch(client, withBuy, wallet);
  const { functionName, args } = decodeFunctionData({ abi: v3Abi, data: tx.data });
  assert.equal(tx.to, adapters.v3.factory);
  assert.equal(tx.value, FEE + withBuy.openingBuyWei);
  assert.equal(functionName, "launchTokenInstant");
  assert.equal(args?.[3], withBuy.openingBuyWei);
});

test("an unfinished plan is refused before any transaction exists", async () => {
  const bad: LaunchPlan = {
    ...plan, symbol: "", creatorTaxBps: 1500, creatorFeeRecipient: "0x0000000000000000000000000000000000000000",
  };
  assert.equal(planProblems(bad).length, 3);
  await assert.rejects(adapters.v3.buildLaunch(client, bad, wallet), /not ready/);
  assert.deepEqual(planProblems({ ...plan, symbol: "é".repeat(9) }), ["symbol is longer than 16 bytes"]);
});
