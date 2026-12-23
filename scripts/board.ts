import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createWalletClient, encodeDeployData, encodeFunctionData, isAddress, formatEther, http, numberToHex, pad, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { boardAbi } from "../src/board/abi.ts";
import { bundle, planCalls, readBoard, type SourceData } from "../src/board/plan.ts";
import { makeClient, robinhoodChain } from "../src/chain.ts";
import { confirmPaid, confirmRefund, paidFor, SENT_BACK } from "../src/board/requests.ts";
import { openCatalog } from "../src/catalog/open.ts";
import { payTo, paymentsTo } from "../src/token/payment.ts";
import { readToken } from "../src/token/settings.ts";
import { fetchAllPeriods, fetchPeriods, sourceId } from "../src/reasons/fetch.ts";
import type { Reason } from "../src/reasons/types.ts";

// Nothing is sent without --send. Until then every command only reads and estimates.
const at = (path: string) => new URL(`../${path}`, import.meta.url);
const json = <T>(path: string) => JSON.parse(readFileSync(at(path), "utf8")) as T;
const send = process.argv.includes("--send");
const key = process.env["BOARD_KEY"] as Hex | undefined;
const account = key ? privateKeyToAccount(key) : undefined;
const from: Address = account?.address ?? "0x000000000000000000000000000000000000bEEF";
const client = makeClient();
const config = json<{ address: Address | null }>("board.config.json");
const artifact = () => json<{ bytecode: { object: Hex }; deployedBytecode: { object: Hex } }>("out/ReasonBoard.sol/ReasonBoard.json");

async function transact(tx: { to?: Address; data: Hex }) {
  if (!account) throw new Error("No wallet yet. Run npm run board:wallet first.");
  if ((await client.getChainId()) !== robinhoodChain.id) throw new Error("The RPC is not Robinhood Chain.");
  const wallet = createWalletClient({ account, chain: robinhoodChain, transport: http(process.env["RPC_URL"]) });
  const hash = await wallet.sendTransaction({ ...tx });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`Transaction ${hash} failed`);
  console.log(`Sent ${hash}, cost ${formatEther(receipt.gasUsed * receipt.effectiveGasPrice)} ETH`);
  return receipt;
}

const cost = async (gas: bigint) => `${gas} gas, about ${formatEther(gas * (await client.getGasPrice()))} ETH`;

/** Creates the wallet that pays for gas. The key goes straight into .env and is never printed. */
function wallet() {
  if (account) return console.log(`Wallet already exists: ${account.address}`);
  const fresh = generatePrivateKey();
  const start = existsSync(at(".env")) ? "\n" : "";
  appendFileSync(at(".env"), `${start}BOARD_KEY=${fresh}\n`, { mode: 0o600 });
  console.log(`Wallet created: ${privateKeyToAccount(fresh).address}\nIts key is in .env on this computer. Never share or upload that file.`);
}

/** Creates the second wallet, for the server. It may only publish numbers, so it never controls the contract. */
function serverWallet() {
  if (existsSync(at(".env.server"))) throw new Error(".env.server already exists. Not overwriting a key.");
  const fresh = generatePrivateKey();
  writeFileSync(at(".env.server"), `BOARD_KEY=${fresh}\n`, { mode: 0o600, flag: "wx" });
  console.log(`Server wallet created: ${privateKeyToAccount(fresh).address}\nIts key is in .env.server on this computer. Never share that file.`);
}

async function deploy() {
  if (config.address) throw new Error(`Already deployed at ${config.address}`);
  const data = encodeDeployData({ abi: boardAbi, bytecode: artifact().bytecode.object, args: [from, from] });
  console.log(`Deploy: ${await cost(await client.estimateGas({ account: from, data }))}`);
  if (!send) return console.log("Nothing was sent. Add -- --send to deploy.");
  const { contractAddress } = await transact({ data });
  if (!contractAddress) throw new Error("No contract address in the receipt");
  writeFileSync(at("board.config.json"), JSON.stringify({ address: contractAddress }, null, 2) + "\n");
  console.log(`Board: ${contractAddress}`);
}

/** Lets another wallet publish numbers. Only the owner can do this, and can undo it the same way. */
async function authorize() {
  const next = process.argv[3];
  if (!next || !isAddress(next)) throw new Error("Give the address: npm run board:authorize -- 0x...");
  if (!config.address) throw new Error("Deploy the board first.");
  const data = encodeFunctionData({ abi: boardAbi, functionName: "setPublisher", args: [next] });
  console.log(`New publisher ${next}: ${await cost(await client.estimateGas({ account: from, to: config.address, data }))}`);
  if (!send) return console.log("Nothing was sent. Add --send to authorize.");
  await transact({ to: config.address, data });
}

/** Which jobs this wallet has on the board. Before deployment it is assumed to have both. */
async function rolesOf(address: Address | null) {
  if (!address) return { owner: true, publisher: true };
  const read = (functionName: "owner" | "publisher") => client.readContract({ address, abi: boardAbi, functionName });
  const [owner, publisher] = await Promise.all([read("owner"), read("publisher")]);
  const roles = { owner: owner === from, publisher: publisher === from };
  if (!roles.owner && !roles.publisher) throw new Error(`${from} is neither the owner nor the publisher of the board.`);
  return roles;
}

async function publish() {
  const roles = await rolesOf(config.address);
  const reasons = json<Reason[]>("data/reasons.json"), ours = new Set(reasons.map((r) => sourceId(r.evidence)));
  const [periods, existing] = await Promise.all([fetchAllPeriods(reasons.map((r) => r.evidence)), readBoard(client, config.address)]);
  const wanted: SourceData[] = [...new Map(reasons.map((r) => [sourceId(r.evidence), r.evidence]))]
    .map(([k, evidence]) => ({ key: k, evidence, periods: periods.get(k) ?? [] }));
  // Assets that visitors paid for. One of them failing must not stop the others or our own list.
  const list = "chat-state/board-requests.json", usedList = "chat-state/board-used.json";
  const { good, bad, refunds } = paidFor(existsSync(at(list)) ? json<{ stage: string }[]>(list) : []);
  if (bad) console.log(`CHECK  ${bad} requests do not look like ours. They were left out, and no $ORS should go back for them`);
  // Which payment belongs to which asset, kept on this computer. A changed list can then not use one twice.
  const used = new Map(existsSync(at(usedList)) ? Object.entries(json<Record<string, string>>(usedList)) : []);
  const write = () => void (roles.owner && used.size && writeFileSync(at(usedList), JSON.stringify(Object.fromEntries(used))));
  const there = new Set(existing.map((s) => s.key)), token = readToken(), catalog = openCatalog();
  const numbers = async (asset: string) => {
    const found = await catalog.resolve(asset), { evidence, periods } = await catalog.numbers(found, "revenue");
    return { key: sourceId(evidence), ticker: found.ticker, evidence, periods };
  };
  // Money that goes back never counts again. Written even without --send, before anyone sends it back.
  if (roles.owner && token.address) for (const r of refunds) try {
    const first = !used.has(r.tx), { to, amount } = await confirmRefund(r, { token: token.address, payTo: payTo(), payment: paymentsTo(client, payTo()), used });
    used.set(r.tx, SENT_BACK);
    write();
    console.log(`${first ? "REFUND" : "REFUND, shown before: look in the wallet first, it may be sent already"}  ${amount} $ORS to ${to}, for ${r.tx}`);
  } catch (e) {
    console.log(`CHECK  do not send anything back for ${r.tx}: ${(e as Error).message.slice(0, 120)}`);
  }
  for (const r of good.filter((x) => !ours.has(x.key))) {
    const name = r.evidence.name;
    if (!there.has(r.key) && !roles.owner) console.log(`WAITS  ${name}: paid for. The owner adds it from their own computer`);
    else try {
      let evidence: SourceData["evidence"] = r.evidence;
      if (!there.has(r.key)) {
        if (!token.address) throw new Error("there is no token to pay with");
        evidence = await confirmPaid(r, { token: token.address, price: token.board.price, payTo: payTo(), payment: paymentsTo(client, payTo()), numbers, used });
        console.log(`PAID   ${evidence.name}, ${r.key}, with ${r.tx}`);
      }
      wanted.push({ key: r.key, evidence, periods: await fetchPeriods(evidence) });
      if (!used.has(r.tx)) used.set(r.tx, r.key);
    } catch (e) {
      console.log(`CHECK  ${name} was left out: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  // Written before anything is sent, so that a crash cannot lose it.
  if (send) write();
  const { calls, lines, warnings, held } = planCalls(wanted, existing, roles, process.argv.includes("--force"));
  for (const line of lines) console.log(line);
  for (const w of warnings) console.log(`CHECK  ${w}`);
  for (const h of held) console.log(`HELD   ${h}`);
  if (held.length) process.exitCode = 1;
  if (calls.length === 0) return console.log(held.length ? "Nothing else to publish." : "The board is up to date.");

  const data = bundle(calls);
  // Before deployment, estimate against a pretend copy of the contract with this wallet as owner and publisher.
  const pretend: Address = "0x00000000000000000000000000000000c0de0002";
  const me = pad(from, { size: 32 });
  const gas = config.address
    ? await client.estimateGas({ account: from, to: config.address, data })
    : await client.estimateGas({
        account: from, to: pretend, data,
        stateOverride: [{ address: pretend, code: artifact().deployedBytecode.object, stateDiff: [0, 2].map((slot) => ({ slot: numberToHex(slot, { size: 32 }), value: me })) }],
      });
  console.log(`Publish: ${await cost(gas)}`);
  if (!send) return console.log("Nothing was sent. Add -- --send to publish.");
  if (!config.address) throw new Error("Deploy the board first.");
  await transact({ to: config.address, data });
}

const commands: Record<string, () => void | Promise<void>> = { wallet, "server-wallet": serverWallet, deploy, authorize, publish };
const run = commands[process.argv[2] ?? ""];
if (!run) throw new Error(`Commands: ${Object.keys(commands).join(", ")}`);
try {
  await run();
} catch (e) {
  console.error((e as { shortMessage?: string }).shortMessage ?? (e as Error).message);
  process.exitCode = 1;
}
