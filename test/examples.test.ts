import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { getAddress } from "viem";
import { makeAgentHttp } from "../src/agent/remote.ts";
import { makeCatalog } from "../src/catalog/catalog.ts";
import type { Get } from "../src/catalog/get.ts";

// Runs the code we hand to users as they would run it, against a local copy of the agent server.
const file = (name: string) => new URL(`../examples/${name}`, import.meta.url);
const llama: Get = async (url) => {
  if (url.includes("/overview/")) return { protocols: [{ name: "Example", slug: "example", protocolType: "protocol", total30d: 5 }] };
  if (url.includes("protocols2")) return { protocols: [{ name: "Example", symbol: "EXA" }], parentProtocols: [] };
  if (url.endsWith("/chains")) return [];
  const days: [number, number][] = [];
  for (let t = Date.UTC(2026, 6, 1); t < Date.UTC(2026, 11, 20); t += 86_400_000) days.push([t / 1000, 1000]);
  return { totalDataChart: days };
};
const catalog = makeCatalog({ companies: [], sec: async () => ({}), llama, preferredTags: new Set() });

const made: string[] = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

async function run(server: Server, reasons: unknown, again = "") {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  if (!again) made.push(mkdtempSync(join(tmpdir(), "orsako-")));
  const path = again || join(made.at(-1)!, "reasons.json");
  if (!again) writeFileSync(path, JSON.stringify(reasons));
  const env = { ...process.env, ORSAKO_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp` };
  try {
    return await new Promise<{ code: number; out: string; path: string }>((r) => {
      const child = execFile(process.execPath, [fileURLToPath(file("check.mjs")), path], { env }, (_e, out, err) => r({ code: child.exitCode!, out: out + err, path }));
    });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
const agent = () => makeAgentHttp(catalog, { perHour: 100, secret: "a secret only for these tests, long", today: () => "2026-12-20" });
const reason = (above: number, asset = "EXA") => ({ asset, kind: "crypto", measure: "revenue", metric: "usd", above });

test("the example script says yes only when every reason holds", async () => {
  const yes = await run(agent(), [reason(1000)]);
  assert.deepEqual([yes.code, /^HOLDS EXA ALIVE: .*\n\s+https:/.test(yes.out)], [0, true], yes.out);
  const no = await run(agent(), [reason(1000), reason(9e9), reason(1, "NOPE")]);
  assert.equal(no.code, 1);
  assert.deepEqual(no.out.match(/^(HOLDS|STOP )/gm), ["HOLDS", "STOP ", "STOP "]);
});

test("the example script keeps the id of the first answer and refuses a reason that was changed after it", async () => {
  const first = await run(agent(), [reason(1000), reason(9e9)]), saved = JSON.parse(readFileSync(first.path, "utf8")) as { id: string; above: number }[];
  assert.ok(saved.every((r) => /^[\w-]+\.[\w-]+$/.test(r.id)));
  const again = await run(agent(), undefined, first.path);
  assert.deepEqual([again.code, again.out], [1, first.out]);
  writeFileSync(first.path, JSON.stringify([{ ...saved[0], above: 5 }]));
  const changed = await run(agent(), undefined, first.path);
  assert.deepEqual([changed.code, /You changed EXA/.test(changed.out)], [2, true], changed.out);
});

test("the example script never takes a failed check for a yes", async () => {
  const wrong = await run(agent(), [{ asset: "EXA" }]);
  const down = await run(createServer((_q, r) => r.writeHead(503).end()), [reason(1)]);
  const odd = await run(createServer((_q, r) => r.writeHead(200, { "Content-Type": "application/json" }).end('{"result":{"content":[{"text":"{\\"results\\":[]}"}]}}')), [reason(1)]);
  for (const r of [wrong, down, odd]) {
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /do not buy/);
  }
});

test("the example reasons are ones the agent server accepts, and both scripts use the same address", async () => {
  const reasons = JSON.parse(readFileSync(file("reasons.json"), "utf8")) as { asset: string }[];
  const r = await run(agent(), reasons);
  // The local copy knows none of these assets, but it must understand every one of them.
  assert.deepEqual([r.code, r.out.match(/^STOP /gm)?.length], [1, reasons.length], r.out);
  // viem and Solidity both refuse an address with wrong capitals.
  const board = getAddress((JSON.parse(readFileSync(new URL("../board.config.json", import.meta.url), "utf8")) as { address: string }).address);
  for (const path of ["../web/pages/docs.html", "../contracts/examples/GuardedAction.sol"]) assert.ok(readFileSync(new URL(path, import.meta.url), "utf8").includes(board), path);
  const address = (name: string) => /https:\/\/[^"]+\/mcp/.exec(readFileSync(file(name), "utf8"))![0];
  assert.equal(address("check.mjs"), address("check.py"));
  assert.ok(readFileSync(new URL("../web/pages/docs.html", import.meta.url), "utf8").includes(address("check.mjs")));
});
