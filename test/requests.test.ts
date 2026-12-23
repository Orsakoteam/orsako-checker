import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmPaid, confirmRefund, makeRequests, paidFor, type OnBoard, type Request, type RequestOptions } from "../src/board/requests.ts";
import { boardId } from "../src/board/read.ts";
import type { Evidence, Period } from "../src/reasons/types.ts";
import type { Payment } from "../src/token/payment.ts";

const US = "0x04e2c7f699661fBD679A89E6442d286785a180Fe", TX = (n: number) => `0x${String(n).padStart(64, "0")}`;
const start = Date.parse("2026-12-20T12:00:00Z");
const months = (usd: number[], last = 11): Period[] => usd.map((x, i) => {
  const m = last - usd.length + 1 + i, end = new Date(Date.UTC(2026, m, 0)).toISOString().slice(0, 10), knownOn = new Date(Date.UTC(2026, m, 2)).toISOString().slice(0, 10);
  return { end, knownOn, usd: x, growthPct: 1, proofUrl: "https://defillama.com/protocol/x" };
});
const llama = (slug: string): Evidence => ({ source: "llama", slug, name: slug.toUpperCase(), measure: "revenue" });
const GOOD = months([10e6, 11e6, 12e6, 11e6, 13e6, 14e6, 15e6]);

function world(o: Partial<RequestOptions> = {}) {
  const w = { at: start, n: 0, file: [] as Request[], chain: new Map<string, Payment>(), keys: new Map<string, OnBoard | undefined>([["llama:onit", undefined]]) };
  const make = () => makeRequests({
    token: "0x379d675b159a1f31E4bc430B1c9243BF664d40F1", payTo: US, open: true, price: 250_000, now: () => w.at, random: (b) => String(++w.n).padStart(b * 2, "0"),
    payment: async (tx) => w.chain.get(tx), onBoard: async () => w.keys, load: () => structuredClone(w.file), save: (x) => (w.file = structuredClone(x)),
    numbers: async (asset) => ({
      key: `llama:${asset}`, ticker: asset.toUpperCase(), evidence: asset === "euro" ? { source: "sec", cik: 1, tag: "R", every: "year", currency: "EUR", name: "EURO", measure: "revenue" } : llama(asset),
      periods: asset === "young" ? GOOD.slice(-3) : asset === "old" ? months([1e6, 1e6, 1e6, 1e6, 1e6, 1e6, 1e6], 6) : asset === "jump" ? months([1e6, 1e6, 1e6, 1e6, 90e6, 1e6]) : GOOD,
    }), ...o,
  });
  const paid = (tx: string, value: string, more: Partial<Payment> = {}) => w.chain.set(tx, { to: US, from: "0xpayer", value: BigInt(value), ok: true, at: w.at, ...more });
  return { w, make, paid };
}

test("an asset goes from the question to the board", async () => {
  const { w, make, paid } = world(), desk = make(), q = await desk.quote("maple");
  assert.equal(q.stage, "waiting");
  assert.equal(q.newest.usd, 15e6);
  assert.equal(Number(q.amount!.split(".")[0]), 250_000);
  assert.ok((await desk.pay(q.id, q.secret, TX(1)) as { pending?: boolean }).pending, "not on the chain yet");
  paid(TX(1), q.wei!);
  assert.equal((await desk.pay(q.id, q.secret, TX(1))).stage, "paid");
  assert.deepEqual(paidFor(w.file).good.map((r) => [r.key, r.evidence]), [["llama:maple", llama("maple")]]);
  // A restart keeps it, and the board itself says when it is done.
  const again = make();
  assert.equal((await again.look(q.id, q.secret)).stage, "paid");
  assert.deepEqual((await desk.offer()).added, []);
  w.keys.set("llama:maple", { end: "2026-11-30", usd: 15e6, growthPct: 4.2 });
  assert.deepEqual(await desk.offer(), { open: true, price: 250_000, added: [{ name: "MAPLE", ticker: "MAPLE", measure: "revenue", against: "the three months before", end: "2026-11-30", usd: 15e6, growthPct: 4.2 }] });
  assert.equal((await again.look(q.id, q.secret)).stage, "done");
  assert.match(boardId("llama:maple"), /^0x[0-9a-f]{64}$/);
});

test("nobody can pay for something the board cannot hold", async () => {
  const { make, w, paid } = world(), desk = make();
  for (const [asset, why] of [["onit", /already/], ["euro", /quarterly numbers in dollars/], ["young", /too little history: 3 of the 6/], ["old", /too old/], ["jump", /jump so much/]] as const)
    await assert.rejects(desk.quote(asset), why, asset);
  assert.equal(w.file.length, 0);
  const q = await desk.quote("maple");
  paid(TX(1), q.wei!);
  await desk.pay(q.id, q.secret, TX(1));
  await assert.rejects(desk.quote("maple"), /Someone has paid/);
});

test("a payment counts once, exactly, and only when it reached us", async () => {
  const { w, make, paid } = world(), desk = make(), a = await desk.quote("a"), b = await desk.quote("b");
  assert.notEqual(a.wei, b.wei);
  // Rent orders end in six zeros, so the same payment can never pay for a machine too.
  assert.equal(BigInt(a.wei!) % 1_000_000n, 1n);
  await assert.rejects(desk.pay(a.id, a.secret, "0x12"), /not a transaction hash/);
  await assert.rejects(desk.pay(a.id, "wrong", TX(1)), /do not know/);
  await assert.rejects(desk.pay("nope", a.secret, TX(1)), /do not know/);
  paid(TX(1), b.wei!);
  await assert.rejects(desk.pay(a.id, a.secret, TX(1)), /another amount/);
  paid(TX(2), a.wei!, { to: null });
  await assert.rejects(desk.pay(a.id, a.secret, TX(2)), /did not reach/);
  paid(TX(3), a.wei!, { ok: false });
  await assert.rejects(desk.pay(a.id, a.secret, TX(3)), /failed on the chain/);
  paid(TX(4), a.wei!, { at: start - 600_000 });
  await assert.rejects(desk.pay(a.id, a.secret, TX(4)), /older/);
  assert.equal(paidFor(w.file).good.length, 0);
  paid(TX(5), a.wei!);
  await desk.pay(a.id, a.secret, TX(5).toUpperCase().replace("0X", "0x"));
  await assert.rejects(desk.pay(b.id, b.secret, TX(5)), /already used/);
});

test("two people pay for the same asset: the second gets their $ORS back", async () => {
  const { w, make, paid } = world(), desk = make(), a = await desk.quote("maple"), b = await desk.quote("maple");
  paid(TX(1), a.wei!);
  paid(TX(2), b.wei!, { from: "0xsecond" });
  const [one, two] = await Promise.all([desk.pay(a.id, a.secret, TX(1)), desk.pay(b.id, b.secret, TX(2))]);
  assert.deepEqual([one.stage, two.stage], ["paid", "refund"]);
  assert.match(two.why!, /back/);
  assert.equal(w.file.find((r) => r.stage === "refund")!.payer, "0xsecond");
  assert.equal(paidFor(w.file).good.length, 1);
});

test("old requests that nobody paid for are forgotten, paid ones never", async () => {
  const { w, make, paid } = world(), desk = make(), a = await desk.quote("a"), b = await desk.quote("b");
  paid(TX(1), a.wei!);
  await desk.pay(a.id, a.secret, TX(1));
  w.at += 8 * 86_400_000;
  await desk.quote("c");
  assert.deepEqual(w.file.map((r) => r.key), ["llama:a", "llama:c"]);
  await assert.rejects(desk.look(b.id, b.secret), /do not know/);
});

test("the owner's computer does not trust the list from the server", async () => {
  const { w, make, paid } = world(), desk = make(), q = await desk.quote("maple");
  paid(TX(1), q.wei!);
  await desk.pay(q.id, q.secret, TX(1));
  const real = w.file[0]!;
  const changed = (over: object) => paidFor([{ ...real, ...over }]);
  assert.equal(changed({}).good.length, 1);
  assert.equal(changed({ key: "llama:aave" }).bad, 1);
  assert.equal(changed({ evidence: { ...real.evidence, slug: "../../x" } }).bad, 1);
  assert.equal(changed({ evidence: { ...real.evidence, extra: 1 } }).bad, 1);
  assert.equal(changed({ evidence: { ...real.evidence, name: "a\u001b[2Jb" } }).bad, 1);
  assert.equal(changed({ tx: undefined }).bad, 1);

  const checks = {
    token: "0x379d675b159a1f31E4bc430B1c9243BF664d40F1", payTo: US, price: 250_000, used: new Map<string, string>(), payment: async (tx: string) => w.chain.get(tx),
    numbers: async (asset: string) => ({ key: asset.replace("crypto:", "llama:"), ticker: null, evidence: llama(asset.slice(7)), periods: GOOD }),
  };
  const [good] = changed({}).good;
  assert.deepEqual(await confirmPaid(good!, checks), llama("maple"));
  await assert.rejects(confirmPaid({ ...good!, tx: TX(9) }, checks), /not on the chain/);
  await assert.rejects(confirmPaid({ ...good!, wei: "1000001" }, checks), /not one we ask for/);
  for (const other of ["llama:other", "sent back"]) await assert.rejects(confirmPaid(good!, { ...checks, used: new Map([[good!.tx, other]]) }), /sent back or belongs/);
  assert.ok(await confirmPaid(good!, { ...checks, used: new Map([[good!.tx, good!.key]]) }));
  const twice = paidFor([real, { ...real, tx: TX(2) }, { ...real, stage: "refund", tx: TX(3), wei: "7" }]);
  const messy = paidFor([{ ...real, stage: "refund", tx: ` ${TX(3).toUpperCase().replace("0X", "0x")} ` }, { ...real, stage: "refund", tx: "0x12" }]);
  assert.deepEqual([messy.refunds, messy.bad], [[{ tx: TX(3), wei: real.wei }], 1]);
  assert.deepEqual(await confirmRefund({ tx: good!.tx, wei: good!.wei }, checks), { to: w.chain.get(TX(1))!.from, amount: String(Number(BigInt(good!.wei) / 10n ** 18n)) + "." + good!.wei.slice(-18) });
  await assert.rejects(confirmRefund({ tx: TX(9), wei: good!.wei }, checks), /not on the chain/);
  const rent = String(300_000n * 10n ** 18n);
  paid(TX(5), rent);
  await assert.rejects(confirmRefund({ tx: TX(5), wei: rent }, checks), /not one we ask for/);
  await assert.rejects(confirmPaid({ ...good!, tx: TX(5), wei: rent }, checks), /not one we ask for/);
  await assert.rejects(confirmRefund({ tx: good!.tx, wei: good!.wei }, { ...checks, used: new Map([[good!.tx, good!.key]]) }), /already paid for/);
  assert.deepEqual([twice.good.length, twice.good[0]!.tx, twice.bad, twice.refunds], [1, TX(1), 1, [{ tx: TX(3), wei: "7" }]]);
  const lie = { ...good!, evidence: { ...good!.evidence, name: "Another name" } };
  assert.equal((await confirmPaid(lie, checks)).name, "MAPLE");
  await assert.rejects(confirmPaid(good!, { ...checks, numbers: async () => ({ key: "llama:other", ticker: null, evidence: llama("other"), periods: GOOD }) }), /our own catalog/);
  assert.equal(changed({ key: "llama:trade[xyz]", evidence: llama("trade[xyz]") }).good.length, 1);
});

test("closed, nobody can ask for something new, and earlier requests still count", async () => {
  const { w, make, paid } = world(), q = await make().quote("maple");
  paid(TX(1), q.wei!);
  const closed = makeRequests({ token: "0x379d675b159a1f31E4bc430B1c9243BF664d40F1", payTo: US, open: false, price: 250_000, now: () => w.at, random: () => "0", payment: async (tx) => w.chain.get(tx), onBoard: async () => Promise.reject(new Error("the chain is away")), load: () => structuredClone(w.file), save: () => undefined, numbers: async () => assert.fail("not asked") });
  await assert.rejects(closed.quote("maple"), /closed/);
  // The page still opens when the chain cannot be read.
  await closed.pay(q.id, q.secret, TX(1)).catch(() => undefined);
  assert.deepEqual(await closed.offer(), { open: false, price: 250_000, added: [] });
});
