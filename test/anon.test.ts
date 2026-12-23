import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Identity } from "@semaphore-protocol/identity";
import { pad, toHex, type Address } from "viem";
import { tierGroup, type SnapshotEntry } from "../src/anon/groups.ts";
import { isValidStatement, makeStatement, MIN_GROUP_SIZE, type Claim, type Statement } from "../src/anon/statement.ts";
import { MIN_HOLDERS_PER_REASON, tally } from "../src/anon/tally.ts";

// The proving library keeps worker threads open, which would stop the test process from ending.
after(async () => void (await (globalThis as { curve_bn128?: { terminate(): Promise<void> } }).curve_bn128?.terminate()));

const wallet = (n: number): Address => pad(toHex(n), { size: 20 });
const STOCK = wallet(0xabc);
const people = Array.from({ length: 25 }, (_, i) => new Identity(`test-only-${i}`));
const snapshot: SnapshotEntry[] = people.map((p, i) => ({
  wallet: wallet(i + 1), commitment: p.commitment, signedAt: i, usd: i < 22 ? 15_000 : 2_000,
}));
const claim: Claim = { stockToken: STOCK, tier: 10_000, reasonId: "nvda-revenue", epoch: 1 };

test("anyone rebuilds the same group from the same snapshot, in any order", () => {
  assert.equal(tierGroup(snapshot, 10_000).root, tierGroup([...snapshot].reverse(), 10_000).root);
  assert.equal(tierGroup(snapshot, 10_000).size, 22);
  assert.equal(tierGroup(snapshot, 1_000).size, 25);
});

test("a wallet gets one identity and an identity gets one wallet", () => {
  const [a, b] = [people[0]!.commitment, people[1]!.commitment];
  const twice = tierGroup([
    { wallet: wallet(1), commitment: a, signedAt: 1, usd: 5_000 },
    { wallet: wallet(1), commitment: b, signedAt: 2, usd: 5_000 },
  ], 1_000);
  assert.deepEqual(twice.members, [b]);
  const shared = tierGroup([
    { wallet: wallet(1), commitment: a, signedAt: 1, usd: 5_000 },
    { wallet: wallet(2), commitment: a, signedAt: 2, usd: 5_000 },
  ], 1_000);
  assert.equal(shared.size, 1);
  // A stranger who claims a known commitment with an empty wallet and an older date does not push its owner out.
  const taken = tierGroup([
    { wallet: wallet(1), commitment: a, signedAt: 5, usd: 5_000 },
    { wallet: wallet(2), commitment: a, signedAt: 0, usd: 0 },
  ], 1_000);
  assert.deepEqual(taken.members, [a]);
});

test("a real proof passes, and fails once any part of the claim is changed", async () => {
  const group = tierGroup(snapshot, 10_000);
  const s = await makeStatement(people[3]!, group, claim);
  assert.equal(await isValidStatement(s, group), true);
  for (const change of [{ reasonId: "other" }, { tier: 100_000 as const }, { epoch: 2 }, { stockToken: wallet(0xdef) }])
    assert.equal(await isValidStatement({ ...s, claim: { ...claim, ...change } }, group), false, JSON.stringify(change));
  assert.equal(await isValidStatement(s, tierGroup(snapshot, 1_000)), false, "wrong group");
  const forged: Statement = { ...s, proof: { ...s.proof, nullifier: String(BigInt(s.proof.nullifier) + 1n) } };
  assert.equal(await isValidStatement(forged, group), false, "forged nullifier");
  const sent = JSON.stringify(s);
  assert.ok(!sent.includes(String(people[3]!.commitment)) && !sent.includes(wallet(4).slice(2)), "statement names the holder");
});

test("the same holder has one nullifier across tiers and reasons, and a new one each epoch", async () => {
  const who = people[5]!;
  const a = await makeStatement(who, tierGroup(snapshot, 10_000), claim);
  const b = await makeStatement(who, tierGroup(snapshot, 1_000), { ...claim, tier: 1_000, reasonId: "other" });
  const c = await makeStatement(who, tierGroup(snapshot, 10_000), { ...claim, epoch: 2 });
  assert.equal(a.proof.nullifier, b.proof.nullifier);
  assert.notEqual(a.proof.nullifier, c.proof.nullifier);
});

test("a holder below the tier or in a small group gets no proof", async () => {
  await assert.rejects(makeStatement(people[24]!, tierGroup(snapshot, 10_000), claim));
  await assert.rejects(makeStatement(people[0]!, tierGroup(snapshot.slice(0, MIN_GROUP_SIZE - 1), 10_000), claim), /needs 20/);
});

test("the tally counts each holder once and withholds small reasons", () => {
  const say = (n: number, reasonId: string) => ({ claim: { ...claim, reasonId }, proof: { nullifier: String(n) } }) as Statement;
  const crowd = Array.from({ length: MIN_HOLDERS_PER_REASON }, (_, i) => say(i, "big"));
  const r = tally([say(0, "small"), ...crowd, say(99, "small")]);
  assert.deepEqual(r, { published: [{ reasonId: "big", holders: MIN_HOLDERS_PER_REASON, minUsd: 100_000 }], withheldReasons: 1 });
});
