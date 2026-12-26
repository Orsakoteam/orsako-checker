import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { Asset } from "../src/catalog/catalog.ts";
import { openCatalog } from "../src/catalog/open.ts";
import type { Source } from "../src/chat/answer.ts";
import { sourceId } from "../src/reasons/fetch.ts";
import { makeChatServer, NotCharged, MAX_TOKENS, type Spend } from "../src/chat/server.ts";
import { makeFollow, type Followers } from "../src/notify/follow.ts";
import { makeSender } from "../src/notify/push.ts";
import { erc20Abi, getAddress, parseUnits } from "viem";
import { newestOf, readBoard } from "../src/board/plan.ts";
import { makeRequests, type OnBoard, type Request } from "../src/board/requests.ts";
import { makeClient } from "../src/chain.ts";
import { makeHolders } from "../src/token/holder.ts";
import { payTo, paymentsTo } from "../src/token/payment.ts";
import { readToken } from "../src/token/settings.ts";
import { politeGet, remember } from "../src/catalog/get.ts";
import { keptCoins } from "../src/coins/kept.ts";
import { readMarket } from "../src/coins/market.ts";
import { lastDrop } from "../src/reasons/judge.ts";
import { readFacts } from "../src/scan/facts.ts";
import { scan } from "../src/scan/scan.ts";
import { readChain, readHoldings, readPrices } from "../src/wallet/holdings.ts";
import { readTokens } from "../src/wallet/tokens.ts";

// The chat behind /api/chat. It needs OPENROUTER_API_KEY and the built dist/data.json.
const at = (path: string) => new URL(`../${path}`, import.meta.url);
const key = process.env["OPENROUTER_API_KEY"];
if (!key) throw new Error("OPENROUTER_API_KEY is not set");

type SiteData = { sources: Omit<Source, "ticker">[] };
let cached: { time: number; data: SiteData } | undefined;
function data(): SiteData {
  const time = statSync(at("dist/data.json")).mtimeMs;
  if (cached?.time !== time) cached = { time, data: JSON.parse(readFileSync(at("dist/data.json"), "utf8")) as SiteData };
  return cached.data;
}

const Reply = z.object({ choices: z.array(z.object({ message: z.unknown() })).min(1), usage: z.object({ cost: z.number().optional() }).optional() });
const file = at("chat-state/spend.json");
mkdirSync(at("chat-state"), { recursive: true });

const catalog = openCatalog();
/** When the website has the same numbers, its own id is used, so a kept reason never needs our server again. */
async function numbers(asset: string, measure: string, kind?: Asset["kind"]): Promise<Source> {
  const found = await catalog.resolve(asset, kind), { evidence, periods } = await catalog.numbers(found, measure);
  const own = (evidence.source === "sec" && !evidence.every && !evidence.currency) || (evidence.source === "llama" && measure === "revenue") || evidence.source === "akash";
  const site = own ? data().sources.find((s) => s.id === sourceId(evidence)) : undefined;
  return site ? { ...site, ticker: found.ticker } : { id: `${found.id}|${measure}`, ticker: found.ticker, evidence, periods };
}

/** A service next to this one starts the GPUs and holds the key for them. */
const ownUrl = process.env["PRIVATE_URL"];
async function own(path: string, body?: object): Promise<any> {
  const res = await fetch(`${ownUrl}/${path}`, { method: path === "state" ? "GET" : "POST", ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(body ? 85_000 : 5_000) });
  if (!res.ok) throw new Error(`our GPU answered ${res.status}`);
  return res.json();
}
/** Orders for whole GPU machines go to the same container. Its answers for the visitor come back as they are. */
async function rental(what: string, body: object): Promise<{ status: number; body: object }> {
  const res = await fetch(`${ownUrl}/rent/${what}`, { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(40_000) });
  if (!res.ok && res.status !== 409) throw new Error(`renting answered ${res.status}`);
  return { status: res.status, body: (await res.json()) as object };
}
const source = (id: string) => numbers(id.slice(0, id.lastIndexOf("|")), id.slice(id.lastIndexOf("|") + 1));

// Messages about new numbers. The file holds the address of each browser and which numbers it follows.
const notifyKey = process.env["NOTIFY_KEY"], followers = at("chat-state/notify.json"), draft = at("chat-state/notify.new.json");
const follow = notifyKey ? makeFollow({
  sender: makeSender(notifyKey, "https://orsako.com"),
  newest: async (id) => {
    const { periods } = await source(id), end = id.startsWith("coin:") ? lastDrop(periods) : periods.at(-1)?.end;
    if (!end) throw new Error("no numbers");
    return end;
  },
  load: () => {
    try {
      return JSON.parse(readFileSync(followers, "utf8")) as Followers;
    } catch (e) {
      // A damaged file must not be overwritten with an empty one.
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw e;
    }
  },
  save: (all) => {
    writeFileSync(draft, JSON.stringify(all), { mode: 0o600 });
    renameSync(draft, followers);
  },
}) : undefined;
const reports = at("chat-state/reports.jsonl");
if (follow) setInterval(() => void follow.tick().then((n) => {
  if (n.sent + n.gone + n.failed) console.log(`messages: ${n.sent} sent, ${n.gone} ended, ${n.failed} failed`);
}).catch((e: Error) => console.error("messages failed:", e.message.slice(0, 100))), 3_600_000);

// What $ORS holders get. Off until data/token.json has an address.
const token = readToken();
function holders() {
  if (!token.address || !token.holder.open) return {};
  // Made once and kept, so that passes still work after a restart.
  const keyFile = at("chat-state/holder.key"), address = token.address, chain = makeClient(), { least, messages } = token.holder;
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString("hex"), { mode: 0o600 });
  const who = makeHolders({
    least: parseUnits(String(least), 18), leastText: least.toLocaleString("en"), key: readFileSync(keyFile, "utf8"),
    // Also understands wallets that are contracts.
    verify: (from, message, signature) => chain.verifyMessage({ address: getAddress(from), message, signature: signature as `0x${string}` }),
    balance: (from) => chain.readContract({ address, abi: erc20Abi, functionName: "balanceOf", args: [getAddress(from)] }),
  });
  return { holders: { who, messages, dailyUsd: Number(process.env["CHAT_HOLDER_DAILY_USD"] ?? 1) } };
}

/** Asking for an asset on the public board. data/token.json opens and closes it. */
function board() {
  const config = JSON.parse(readFileSync(at("board.config.json"), "utf8")) as { address: `0x${string}` | null };
  if (!token.address || !config.address) return {};
  const chain = makeClient(), file = at("chat-state/board-requests.json"), draft = at("chat-state/board-requests.tmp"), address = config.address;
  let seen: { at: number; read: Promise<Map<string, OnBoard | undefined>> } | undefined;
  return { board: makeRequests({
    token: token.address, open: token.board.open, price: token.board.price, payTo: payTo(), payment: paymentsTo(chain, payTo()),
    numbers: async (asset) => {
      const found = await catalog.resolve(asset), { evidence, periods } = await catalog.numbers(found, "revenue");
      return { key: sourceId(evidence), ticker: found.ticker, evidence, periods };
    },
    // One reading serves everyone for five minutes. A failed one is not kept.
    onBoard: () => {
      if (!seen || Date.now() - seen.at > 300_000) {
        const read = readBoard(chain, address).then((all) => new Map(all.map((s) => [s.key, newestOf(s)])));
        read.catch(() => (seen = undefined));
        seen = { at: Date.now(), read };
      }
      return seen.read;
    },
    load: () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) as Request[] : []),
    save: (all) => {
      writeFileSync(draft, JSON.stringify(all), { mode: 0o600 });
      renameSync(draft, file);
    },
    random: (bytes) => randomBytes(bytes).toString("hex"),
  }) };
}

const client = makeClient(), tokens = readTokens().tokens;
const onChain = readChain(client, tokens), prices = readPrices(politeGet(50, 8));

/** One token at a time, because the public node refuses many questions at once. */
const scanClient = makeClient(undefined, true);
let scanning: Promise<unknown> = Promise.resolve();
const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
  const mine = scanning.then(run);
  scanning = mine.catch(() => undefined);
  return mine;
};
/** The same token is often asked for many times in a row. */
const scans = remember(300, 5 * 60_000, async (address) => {
  const at = address as `0x${string}`, market = await readMarket(at), facts = await inTurn(() => readFacts(at, market, scanClient));
  if (!facts) return undefined;
  const found = scan(at, facts, market, tokens);
  return !found.asset && keptCoins().coins[at] ? { ...found, asset: `coin:${at}` } : found;
});

catalog.size().catch(() => console.error("DefiLlama did not answer. Crypto will be tried again."));
makeChatServer({
  desk: { find: (q) => catalog.find(q), numbers, rent: catalog.rent },
  rents: catalog.rents,
  ...(ownUrl ? { own: { look: () => own("state"), wake: () => own("wake"), ask: async (request: object) => (await own("ask", request)).message as unknown } } : {}),
  ...(ownUrl ? { rental } : {}),
  ...holders(),
  ...board(),
  source,
  wallet: async (address) => {
    const found = await readHoldings(address, onChain, prices), { coins } = keptCoins();
    return { ...found, holdings: found.holdings.map((h) => (h.kind === "coin" && !h.asset && coins[h.address] ? { ...h, asset: `coin:${h.address}` } : h)) };
  },
  scan: (address) => scans(address.toLowerCase()),
  ...(follow ? { follow } : {}),
  report: (said) => {
    // Nobody may fill our disk with reports.
    if (existsSync(reports) && statSync(reports).size > 20_000_000) return console.error("The list of reported answers is full.");
    appendFileSync(reports, JSON.stringify({ on: new Date().toISOString().slice(0, 10), ...said }) + "\n");
    console.log("An answer was reported.");
  },
  call: async (model, request) => {
    const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      // Only providers that promise not to keep or train on the text.
      body: JSON.stringify({ ...request, model: model.id, max_tokens: MAX_TOKENS, reasoning: { effort: "low" }, usage: { include: true }, provider: { zdr: true, data_collection: "deny" } }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new NotCharged(`OpenRouter answered ${res.status} for ${model.id}`);
    const reply = Reply.parse(await res.json());
    return { message: reply.choices[0]!.message, ...(reply.usage?.cost === undefined ? {} : { usd: reply.usage.cost }) };
  },
  loadSpend: () => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as Spend;
    } catch {
      return undefined;
    }
  },
  saveSpend: (s) => writeFileSync(file, JSON.stringify(s)),
  dailyUsd: Number(process.env["CHAT_DAILY_USD"] ?? 0.5),
  perVisitor: Number(process.env["CHAT_PER_VISITOR"] ?? 20),
}).listen(Number(process.env["PORT"] ?? 8787), () => console.log("chat ready"));
