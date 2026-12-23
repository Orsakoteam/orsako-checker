import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createTestClient, encodeDeployData, encodeFunctionData, http, parseAbi, publicActions, toFunctionSelector, walletActions, type Address, type Hex } from "viem";
import { boardAbi } from "../src/board/abi.ts";
import { bundle, planCalls, toChain, type SourceData } from "../src/board/plan.ts";
import { boardId, checkOnChain, listSources, toDay } from "../src/board/read.ts";
import { robinhoodChain } from "../src/chain.ts";
import { judge } from "../src/reasons/judge.ts";
import type { Period, Reason } from "../src/reasons/types.ts";

// Everything here runs on a private local chain. anvil's unlocked accounts stand in for wallets.
const PORT = 18_545 + (process.pid % 2_000);
const url = `http://127.0.0.1:${PORT}`;
const anvil = spawn("anvil", ["--port", String(PORT), "--chain-id", String(robinhoodChain.id), "--timestamp", String(Date.parse("2026-01-01") / 1000), "--silent"]);
const client = createTestClient({ mode: "anvil", chain: robinhoodChain, transport: http(url) }).extend(publicActions).extend(walletActions);
let owner: Address, publisher: Address, stranger: Address, board: Address;

const bytecode = (path: string) => (JSON.parse(readFileSync(new URL(`../out/${path}`, import.meta.url), "utf8")) as { bytecode: { object: Hex } }).bytecode.object;
const write = async (account: Address, data: Hex, to = board) =>
  client.waitForTransactionReceipt({ hash: await client.sendTransaction({ account, to, data, chain: robinhoodChain }) });
const call = (account: Address, data: Hex, to = board) => client.call({ account, to, data });
const add = (key: string, stale = 45) => encodeFunctionData({ abi: boardAbi, functionName: "addSource", args: [key, key, stale] });
const publishData = (key: string, periods: Period[]) =>
  encodeFunctionData({ abi: boardAbi, functionName: "publish", args: [boardId(key), periods.map((p) => toChain(p, { source: "llama", slug: "x", name: "x", measure: "x" })), periods.map((p) => p.proofUrl)] });
/** Compares the raw revert data: the node's message may print a selector as text. */
const revertsWith = (p: Promise<unknown>, error: string) => assert.rejects(p, (e: any) => {
  const data = e.walk((x: any) => typeof x?.data === "string")?.data;
  assert.equal(data?.slice(0, 10), toFunctionSelector(error), `expected ${error}, got ${data ?? e.message}`);
  return true;
});
const goTo = async (date: string) => {
  await client.setNextBlockTimestamp({ timestamp: BigInt(Date.parse(date) / 1000 + 3600) });
  await client.mine({ blocks: 1 });
};

const months = (usd: number[], growth: (number | undefined)[] = []): Period[] =>
  usd.map((n, i) => {
    const end = Date.UTC(2026, i + 1, 0);
    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    return { end: day(end), knownOn: day(end + 2 * 86_400_000), usd: n, ...(growth[i] === undefined ? {} : { growthPct: growth[i] }), proofUrl: `https://example.com/${i}` };
  });
const evidence = { source: "llama", name: "X", measure: "revenue", slug: "x" } as const;

before(async () => {
  await new Promise<void>((ok, no) => {
    anvil.once("error", no);
    const ready = () => client.getChainId().then(() => ok(), () => setTimeout(ready, 50));
    ready();
  });
  [owner, publisher, stranger] = (await client.getAddresses()) as [Address, Address, Address];
  const data = encodeDeployData({ abi: boardAbi, bytecode: bytecode("ReasonBoard.sol/ReasonBoard.json"), args: [owner, publisher] });
  const hash = await client.sendTransaction({ account: owner, data, chain: robinhoodChain });
  board = (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  await goTo("2026-12-20");
}, { timeout: 60_000 });
after(() => void anvil.kill());

test("only the owner adds or retires sources and only the publisher adds numbers", async () => {
  await revertsWith(call(publisher, add("a")), "NotOwner()");
  await write(owner, add("a"));
  await revertsWith(call(owner, add("a")), "SourceExists()");
  for (const who of [owner, stranger]) await revertsWith(call(who, publishData("a", months([1]))), "NotPublisher()");
  await revertsWith(call(stranger, encodeFunctionData({ abi: boardAbi, functionName: "multicall", args: [[add("b")]] })), "NotOwner()");
  await revertsWith(call(stranger, encodeFunctionData({ abi: boardAbi, functionName: "setPublisher", args: [stranger] })), "NotOwner()");
  await revertsWith(call(publisher, publishData("missing", months([1]))), "UnknownSource()");
});

test("published numbers cannot be rewritten, reordered or dated in the future", async () => {
  const p = months([1, 2, 3]);
  await write(owner, add("order"));
  await write(publisher, publishData("order", p.slice(0, 2)));
  await revertsWith(call(publisher, publishData("order", [p[1]!])), "BadPeriod(uint256)");
  await revertsWith(call(publisher, publishData("order", [p[0]!])), "BadPeriod(uint256)");
  await revertsWith(call(publisher, publishData("order", [{ ...p[2]!, knownOn: "2026-12-21" }])), "BadPeriod(uint256)");
  await revertsWith(call(publisher, publishData("order", [{ ...p[2]!, knownOn: "2026-03-30" }])), "BadPeriod(uint256)");
  await write(publisher, publishData("order", [p[2]!]));
});

test("a retired source answers unknown and takes no more numbers", async () => {
  const p = months(Array(11).fill(5));
  const ask = () => checkOnChain(client, board, "gone", { metric: "usd", above: 1, since: "2026-12-20", failuresToKill: 2 });
  await write(owner, add("gone"));
  assert.equal((await ask()).status, "UNKNOWN");
  await write(publisher, publishData("gone", p.slice(0, 10)));
  assert.equal((await ask()).status, "UNKNOWN", "October data is too old on 20 December");
  await write(publisher, publishData("gone", p.slice(10)));
  assert.equal((await ask()).status, "ALIVE");
  await write(owner, encodeFunctionData({ abi: boardAbi, functionName: "retireSource", args: [boardId("gone"), "wrong number"] }));
  assert.equal((await ask()).status, "UNKNOWN");
  await revertsWith(call(publisher, publishData("gone", p.slice(10))), "Retired()");
});

test("ownership moves only when the new owner accepts", async () => {
  await write(owner, encodeFunctionData({ abi: boardAbi, functionName: "transferOwnership", args: [stranger] }));
  const accept = encodeFunctionData({ abi: boardAbi, functionName: "acceptOwnership" });
  await revertsWith(call(publisher, accept), "NotOwner()");
  await write(stranger, accept);
  assert.equal(await client.readContract({ address: board, abi: boardAbi, functionName: "owner" }), stranger);
  await revertsWith(call(owner, add("z")), "NotOwner()");
  [owner, stranger] = [stranger, owner];
});

test("the contract and the web page reach the same verdict on 300 random reasons", async () => {
  // A fixed seed, so a failure can be repeated.
  let seed = 7;
  const random = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n;
  const seen: Record<string, number> = {};
  for (let s = 0; s < 15; s++) {
    const n = 1 + random(11);
    const periods = months(
      Array.from({ length: n }, () => random(100)),
      Array.from({ length: n }, () => (random(12) === 0 ? undefined : random(400) / 10 - 20)),
    );
    const key = `random-${s}`;
    await write(owner, add(key));
    await write(publisher, publishData(key, periods));
    await Promise.all(Array.from({ length: 20 }, async () => {
      const metric = random(2) ? "usd" : "growthPct";
      const above = metric === "usd" ? random(100) : random(400) / 10 - 20;
      const since = `2026-${String(1 + random(12)).padStart(2, "0")}-15`;
      const failuresToKill = 1 + random(3);
      const reason: Reason = { id: "r", asset: "X", statement: "", evidence, test: { metric, above }, failuresToKill, registeredOn: since, expiresOn: "2099-01-01" };
      const web = judge(reason, periods, "2026-12-20");
      const chain = await checkOnChain(client, board, key, { metric, above, since, failuresToKill });
      assert.equal(chain.status, web.status, JSON.stringify({ reason, periods }));
      seen[web.status] = (seen[web.status] ?? 0) + 1;
    }));
  }
  for (const status of ["ALIVE", "WEAKENED", "DEAD", "UNKNOWN"]) assert.ok((seen[status] ?? 0) > 0, `no ${status} case was tested`);
});

test("a guarded contract buys only while its reason is alive", async () => {
  const hash = await client.sendTransaction({
    account: owner, chain: robinhoodChain,
    data: encodeDeployData({ abi: parseAbi(["constructor(address)"]), bytecode: bytecode("GuardedBuyer.sol/GuardedBuyer.json"), args: [board] }),
  });
  const buyer = (await client.waitForTransactionReceipt({ hash })).contractAddress!;
  const buyerAbi = parseAbi([
    "struct Reason { bytes32 source; uint8 metric; int256 above; uint32 sinceDay; uint8 failuresToKill; }",
    "function buy(Reason r)", "function buys() view returns (uint256)", "error ReasonNotAlive(uint8 status)",
  ]);
  await write(owner, add("guard"));
  await write(publisher, publishData("guard", months(Array(11).fill(50))));
  const buy = (above: bigint) => encodeFunctionData({ abi: buyerAbi, functionName: "buy", args: [{ source: boardId("guard"), metric: 0, above, sinceDay: toDay("2026-12-20"), failuresToKill: 2 }] });
  assert.equal((await write(stranger, buy(40n), buyer)).status, "success");
  await revertsWith(call(stranger, buy(60n), buyer), "ReasonNotAlive(uint8)");
  assert.equal(await client.readContract({ address: buyer, abi: buyerAbi, functionName: "buys" }), 1n);
});

test("the example contract we hand out acts only for its owner, while its reason is alive and not expired", async () => {
  const abi = parseAbi(["constructor(address board, string key, bool growth, int256 above)", "function act()", "function actions() view returns (uint256)", "error NotOwner()", "error ReasonExpired()", "error ReasonNotAlive(uint8)"]);
  const deploy = (key: string, above: bigint) => encodeDeployData({ abi, bytecode: bytecode("GuardedAction.sol/GuardedAction.json"), args: [board, key, false, above] });
  const make = async (above: bigint) => (await client.waitForTransactionReceipt({ hash: await client.sendTransaction({ account: stranger, chain: robinhoodChain, data: deploy("guard", above) }) })).contractAddress!;
  const act = encodeFunctionData({ abi, functionName: "act" });
  const holds = await make(40n), fails = await make(60n);
  assert.equal((await write(stranger, act, holds)).status, "success");
  assert.equal(await client.readContract({ address: holds, abi, functionName: "actions" }), 1n);
  await revertsWith(call(owner, act, holds), "NotOwner()");
  await revertsWith(call(stranger, act, fails), "ReasonNotAlive(uint8)");
  await revertsWith(client.call({ account: stranger, data: deploy("no such key", 1n) }), "UnknownSource()");
  // Later on, the numbers are too old first, and after a year the reason itself ends.
  const id = await client.snapshot(), now = (await client.getBlock()).timestamp;
  const wait = async (days: number) => {
    await client.setNextBlockTimestamp({ timestamp: now + BigInt(days * 86_400) });
    await client.mine({ blocks: 1 });
  };
  await wait(90);
  await revertsWith(call(stranger, act, holds), "ReasonNotAlive(uint8)");
  await wait(400);
  await revertsWith(call(stranger, act, holds), "ReasonExpired()");
  await client.revert({ id });
});

test("the plan fills an empty board, then adds only what is new and reports changed history", async () => {
  const data = (usd: number[]): SourceData[] => [{ key: "llama:plan", evidence, periods: months(usd) }];
  await write(owner, encodeFunctionData({ abi: boardAbi, functionName: "setPublisher", args: [owner] }));
  const first = planCalls(data([1, 2, 3, 4, 5, 6]), []);
  assert.equal(first.calls.length, 2);
  await write(owner, bundle(first.calls));
  const now = (await listSources(client, board)).filter((s) => s.key === "llama:plan");
  assert.deepEqual(now[0]?.periods.map((p) => p.usd), [3n, 4n, 5n, 6n]);
  assert.deepEqual(planCalls(data([1, 2, 3, 4, 5, 6]), now).calls, []);
  const next = planCalls(data([1, 2, 3, 4, 9, 6, 7]), now);
  assert.equal(next.calls.length, 1);
  assert.match(next.warnings.join(), /2026-05-31.*differs/);

  const jump = planCalls(data([1, 2, 3, 4, 5, 6, 61, 62]), now);
  assert.deepEqual([jump.calls.length, jump.held.length], [0, 1]);
  assert.equal(planCalls(data([1, 2, 3, 4, 5, 6, 61, 62]), now, { owner: true, publisher: true }, true).calls.length, 1);
  assert.equal(planCalls(data([1, 2, 3, 4, 5, 6, 0]), now).held.length, 1);
});

test("with separate wallets, the owner adds a source and the publisher adds its numbers", async () => {
  const data: SourceData[] = [{ key: "llama:split", evidence, periods: months([1, 2, 3, 4, 5, 6]) }];
  const asOwner = { owner: true, publisher: false }, asPublisher = { owner: false, publisher: true };
  const read = async () => (await listSources(client, board)).filter((s) => s.key === "llama:split");
  await write(owner, encodeFunctionData({ abi: boardAbi, functionName: "setPublisher", args: [publisher] }));

  const early = planCalls(data, [], asPublisher);
  assert.deepEqual([early.calls.length, early.held.length], [0, 1]);
  await write(owner, bundle(planCalls(data, [], asOwner).calls));
  await write(publisher, bundle(planCalls(data, await read(), asPublisher).calls));
  assert.deepEqual((await read())[0]?.periods.map((p) => p.usd), [3n, 4n, 5n, 6n]);
});

test("an AI agent can list sources and check a reason over MCP", async () => {
  const agent = new Client({ name: "test", version: "0" });
  await agent.connect(new StdioClientTransport({
    command: process.execPath, args: ["src/agent/mcp.ts"], env: { ...(process.env as Record<string, string>), RPC_URL: url, BOARD_ADDRESS: board },
  }));
  const ask = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await agent.callTool({ name, arguments: args });
    return { failed: r.isError === true, text: (r.content as { text: string }[])[0]!.text };
  };
  try {
    assert.ok((JSON.parse((await ask("list_sources")).text) as { key: string }[]).some((s) => s.key === "guard"));
    const reason = { key: "guard", metric: "usd", above: 40, since: "2026-12-20" };
    assert.deepEqual(JSON.parse((await ask("check_reason", reason)).text), { status: "ALIVE", periodEnd: "2026-11-30", measured: 50 });
    assert.equal(JSON.parse((await ask("check_reason", { ...reason, above: 60 })).text).status, "WEAKENED");
    assert.equal((await ask("check_reason", { ...reason, key: "nope" })).failed, true);
    assert.equal((await ask("check_reason", { ...reason, since: "soon" })).failed, true);
  } finally {
    await agent.close();
  }
});
