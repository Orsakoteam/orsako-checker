import assert from "node:assert/strict";
import { test } from "node:test";
import { makeCatalog } from "../src/catalog/catalog.ts";
import { addDay, toDays, type CoinFile } from "../src/coins/kept.ts";
import { news, type Followed } from "../src/notify/news.ts";
import { judge, lastDrop } from "../src/reasons/judge.ts";
import type { Reason } from "../src/reasons/types.ts";
import { changes, remember, type Seen } from "../src/wallet/watch.ts";

const AT = "0x00000000000000000000000000000000000000aa";
const day = (i: number) => new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10);
const fileOf = (cash: number[]): CoinFile => cash.reduce<CoinFile>((f, c, i) => addDay(f, day(i), [{ address: AT, coin: { symbol: "CAT", name: "Cat" }, cash: c, link: "https://dexscreener.com/robinhood/0xpool" }]), { coins: {}, links: {}, days: {} });
const evidence = { source: "pool", token: AT, name: "CAT", measure: "pool money" } as const;
const reason = (more: Partial<Reason> = {}): Reason => ({ id: "1", asset: "CAT", statement: "", evidence, test: { metric: "growthPct", above: -50 }, failuresToKill: 2, registeredOn: day(7), expiresOn: "2027-12-01", ...more });

test("the first reading of a day stays, and an empty day is not kept", () => {
  const f = fileOf([100]);
  assert.equal(addDay(f, day(0), [{ address: AT, coin: { symbol: "CAT", name: "Cat" }, cash: 1 }]), f);
  assert.equal(addDay(f, day(1), []), f);
});

test("a day is compared only once there is a week before it", () => {
  const days = toDays(fileOf([100, 100, 100, 100, 100, 100, 100, 50]), AT);
  assert.equal(days[6]!.growthPct, undefined);
  assert.equal(days[7]!.growthPct, -50);
  assert.deepEqual(toDays(fileOf([100]), "0xother"), []);
});

test("a pool that runs dry kills the reason on the second day, and it stays dead", () => {
  const usual = [100, 100, 100, 100, 100, 100, 100, 100], at = (cash: number[]) => judge(reason(), toDays(fileOf(cash), AT), day(cash.length - 1)).status;
  assert.equal(at(usual), "ALIVE");
  assert.equal(at([...usual, 5]), "WEAKENED");
  assert.equal(at([...usual, 5, 5]), "DEAD");
  assert.equal(at([...usual, 5, 5, 100]), "DEAD");
});

test("only a big drop is news for a coin", () => {
  const calm = toDays(fileOf([100, 98, 101, 90, 80]), AT);
  assert.equal(lastDrop(calm), day(0));
  assert.equal(lastDrop(toDays(fileOf([100, 98, 70, 71]), AT)), day(3));
  assert.equal(lastDrop([]), undefined);
});

test("a message about a coin comes with a drop or a new status, not every day", () => {
  const usual = Array.from({ length: 9 }, () => 100), followed: Followed = { id: `coin:${AT}|poolMoney`, reason: reason(), status: "ALIVE", end: day(8) };
  const say = (cash: number[]) => news([followed], [{ id: followed.id, evidence, periods: toDays(fileOf(cash), AT) }], day(cash.length - 1));
  assert.equal(say([...usual, 99]).title, undefined);
  assert.equal(say([...usual, 60]).title, "CAT: its pool money fell, your reason is still alive");
  assert.equal(say([...usual, 10]).title, "CAT: your reason was alive and is now weakened");
});

test("a coin is found by its address, never by its ticker", async () => {
  const catalog = makeCatalog({ companies: [], sec: async () => ({}), llama: async () => ({ protocols: [] }), preferredTags: new Set(), coins: () => fileOf([100]), today: () => day(0) });
  const coin = await catalog.resolve(AT.toUpperCase().replace("0X", "0x"));
  assert.equal(coin.id, `coin:${AT}`);
  assert.equal((await catalog.numbers(coin, "poolMoney")).periods[0]!.usd, 100);
  await assert.rejects(catalog.numbers(coin, "revenue"), /only for other assets/);
  await assert.rejects(catalog.resolve("CAT", "coin"), /by its address/);
  await assert.rejects(catalog.resolve("0x00000000000000000000000000000000000000cc"), /do not follow/);
});

test("a watched wallet: what changed, the bad news first", () => {
  const before: Seen = { a: { symbol: "AAA", status: "ALIVE" }, b: { symbol: "BBB", status: "ALIVE" }, c: { symbol: "CCC" } }, now: Seen = { a: { symbol: "AAA", status: "ALIVE" }, b: { symbol: "BBB", status: "DEAD" }, d: { symbol: "DDD", status: "ALIVE" } };
  assert.deepEqual(changes(before, now, true), [{ symbol: "BBB", what: "status", was: "ALIVE", is: "DEAD" }, { symbol: "DDD", what: "new", is: "ALIVE" }, { symbol: "CCC", what: "gone" }]);
  assert.deepEqual(changes(before, before, true), []);
});

test("a token that did not answer was not sold, and keeps its status", () => {
  const before: Seen = { a: { symbol: "AAA", status: "WEAKENED" }, b: { symbol: "BBB", status: "ALIVE" } }, now: Seen = { b: { symbol: "BBB" } };
  assert.deepEqual(changes(before, now, false), []);
  assert.deepEqual(remember(before, now, false), before);
  assert.deepEqual(remember(before, now, true), { b: { symbol: "BBB", status: "ALIVE" } });
});
