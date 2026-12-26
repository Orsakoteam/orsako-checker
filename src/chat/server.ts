import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { z } from "zod";
import { answer, type Complete, type Desk, type Source } from "./answer.ts";
import { RequestError, type Requests } from "../board/requests.ts";
import { CatalogError } from "../catalog/get.ts";
import type { State } from "../gpu/state.ts";
import { MOST_IDS, type Follow } from "../notify/follow.ts";
import { isPushAddress } from "../notify/push.ts";
import { HolderError, type Holders } from "../token/holder.ts";
import type { Scan } from "../scan/scan.ts";
import type { Holdings } from "../wallet/holdings.ts";
import { HOLDER_MODELS, MODELS, PRIVATE, type Model } from "./models.ts";

/** `held` is what the messages of $ORS holders cost. They have their own budget, so a busy day for everyone does not lock them out. */
export type Spend = { day: string; usd: number; held?: number };
export type Options = {
  desk: Desk;
  /** The newest numbers for a source id from an earlier answer. */
  source: (id: string) => Promise<Source>;
  /** Calls the AI and returns its message and what the call cost in dollars, if known. */
  call: (model: Model, request: object) => Promise<{ message: unknown; usd?: number }>;
  /** Today's GPU offers, the same for everyone. */
  rents: () => Promise<object[]>;
  /** Our own AI on a rented GPU, when the server has one. */
  own?: { look: () => Promise<State>; wake: () => Promise<State>; ask: (request: object) => Promise<unknown> };
  rental?: (what: string, body: object) => Promise<{ status: number; body: object }>;
  /** Messages about new numbers, when the server has a key for them. */
  follow?: Follow;
  /** Keeps an answer that someone reported, with its question. */
  report?: (said: { model: string; question: string; answer: string }) => void;
  /** Asking for an asset on the public board, when that is open. */
  board?: Requests;
  /** What a wallet holds. The address is used for this one answer and kept nowhere. */
  wallet?: (address: string) => Promise<Holdings>;
  /** Whether a token can be sold, and what speaks against it. Undefined when the address is not a token. */
  scan?: (address: string) => Promise<Scan | undefined>;
  /** What $ORS holders get, once the token exists. */
  holders?: { who: Holders; messages: number; dailyUsd: number };
  loadSpend: () => Spend | undefined;
  saveSpend: (s: Spend) => void;
  dailyUsd: number;
  perVisitor: number;
  today?: () => string;
};

export const MAX_TOKENS = 1500;
const Body = z.object({
  model: z.enum([PRIVATE.id, ...MODELS.map((m) => m.id), ...HOLDER_MODELS.map((m) => m.id)]),
  pass: z.string().max(200).optional(),
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(2000) })).min(1).max(12),
}).refine((b) => b.messages.at(-1)!.role === "user");

/** Only which numbers are needed. The page never sends the reason or its limit. */
const Id = z.string().regex(/^(stock|crypto|gpu|coin):[^|]{1,80}\|[A-Za-z]{1,40}$/);
const Reported = z.object({ model: z.string().max(100), question: z.string().max(2000), answer: z.string().min(1).max(8000) });
const Ids = z.object({ ids: z.array(Id).min(1).max(30) });
/** The address of a browser at its maker's message service, and the newest period it has seen of each number. */
const Address = z.string().refine(isPushAddress);
const Ends = z.object({ address: Address, ends: z.record(Id, z.iso.date()).refine((e) => Object.keys(e).length <= MOST_IDS) });

const Wallet = z.object({ address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) });
const AskedFor = z.object({ asset: z.string().trim().min(1).max(80) });
const Paid = z.object({ id: z.string().max(40), secret: z.string().max(80), tx: z.string().trim().max(80).optional() });
const Signed = z.object({ ...Wallet.shape, at: z.number().int().positive().max(8e15), signature: z.string().regex(/^0x([0-9a-fA-F]{2}){64,4000}$/) });

/** The AI company turned the call down before any work, so it costs nothing. After a timeout nobody knows, and the call counts in full. */
export class NotCharged extends Error {}
class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  let text = "";
  req.setEncoding("utf8");
  for await (const part of req) if ((text += part).length > 32_000) throw new Refusal(413, "That is too long. Start a new chat.");
  try {
    return JSON.parse(text);
  } catch {
    throw new Refusal(400, "The message did not arrive whole. Send it again.");
  }
}

/** Keeps no chat text and logs none, except an answer that someone reports to us. Visitors are counted under a code that changes every day and lives only in memory. */
export function makeChatServer(o: Options) {
  const today = o.today ?? (() => new Date().toISOString().slice(0, 10));
  let spend: Spend = o.loadSpend() ?? { day: today(), usd: 0 };
  const reserved = { usd: 0, held: 0 };
  let active = 0, secret = randomBytes(32);
  let scans = new Map<string, number>();
  let visits = new Map<string, number>(), reads = new Map<string, number>(), wakes = new Map<string, number>(), quotes = new Map<string, number>(), asks = new Map<string, number>(), looks = new Map<string, number>(), signs = new Map<string, number>(), follows = new Map<string, number>(), reports = new Map<string, number>(), wallets = new Map<string, number>();

  function newDay() {
    if (spend.day === today()) return;
    spend = { day: today(), usd: 0 };
    visits = new Map();
    reads = new Map();
    wakes = new Map();
    quotes = new Map();
    asks = new Map();
    looks = new Map();
    follows = new Map();
    reports = new Map();
    wallets = new Map();
    scans = new Map();
    signs = new Map();
    secret = randomBytes(32);
  }
  function count(name: string, counts: Map<string, number>, most: number, message: string) {
    const who = createHmac("sha256", secret).update(name).digest("base64"), n = (counts.get(who) ?? 0) + 1;
    if (n > most) throw new Refusal(429, message);
    counts.set(who, n);
  }
  function countVisitor(req: IncomingMessage, counts: Map<string, number>, most: number, message: string) {
    // The proxy in front adds the last address itself, so a visitor cannot fake it.
    const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",").at(-1)!.trim();
    const network = ip.includes(":") && !ip.includes(".") ? ip.split(":").slice(0, 4).join(":") : ip;
    count(network, counts, most, message);
  }
  const paid = (model: Model, purse: "usd" | "held"): Complete => async (request) => {
    const budget = purse === "held" ? o.holders!.dailyUsd : o.dailyUsd;
    const most = (JSON.stringify(request).length / 3 * model.input + MAX_TOKENS * model.output) / 1e6;
    newDay();
    if ((spend[purse] ?? 0) + reserved[purse] + most > budget) throw new Refusal(503, "The chat has used its budget for today. It resets at 00:00 UTC. The rest of the page still works.");
    reserved[purse] += most;
    let usd = most;
    try {
      const r = await o.call(model, request);
      usd = r.usd ?? most;
      return r.message;
    } catch (e) {
      if (e instanceof NotCharged) usd = 0;
      throw e;
    } finally {
      reserved[purse] -= most;
      spend[purse] = (spend[purse] ?? 0) + usd;
      o.saveSpend(spend);
    }
  };

  const server = createServer(async (req, res) => {
    const send = (status: number, body: object) =>
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(status === 413 ? { Connection: "close" } : {}) }).end(JSON.stringify(body));
    let counted = false;
    try {
      if (req.url === "/api/health" && req.method === "GET") return void send(200, { ok: true });
      if (req.url === "/api/rents" && req.method === "GET") return void send(200, { readOn: today(), gpus: await o.rents() });
      if (req.url === "/api/private" && req.method === "GET") return void send(200, o.own ? { name: PRIVATE.name, maker: PRIVATE.maker, id: PRIVATE.id, ...(await o.own.look()) } : { state: "none" });
      if (req.url === "/api/rent/list" && req.method === "GET") return void send(200, o.rental ? (await o.rental("list", {})).body : { open: false, gpus: [] });
      if (req.url === "/api/notify" && req.method === "GET") {
        if (!o.follow) throw new Refusal(404, "Not found.");
        return void send(200, { key: o.follow.key });
      }
      if (req.url === "/api/board" && req.method === "GET") return void send(200, o.board ? await o.board.offer() : { open: false, added: [] });
      const board = /^\/api\/board\/(quote|pay|look)$/.exec(req.url ?? "")?.[1];
      const notify = req.url === "/api/notify" || req.url === "/api/notify/off";
      const order = /^\/api\/rent\/(quote|pay|look|stop)$/.exec(req.url ?? "")?.[1];
      const holder = (req.url === "/api/holder" || req.url === "/api/holder/text") && o.holders;
      if (!order && !(board && o.board) && !holder && !(notify && o.follow) && !(req.url === "/api/report" && o.report) && !(req.url === "/api/wallet" && o.wallet) && !(req.url === "/api/scan" && o.scan) && req.url !== "/api/chat" && req.url !== "/api/numbers" && req.url !== "/api/private") throw new Refusal(404, "Not found.");
      if (req.method !== "POST") throw new Refusal(405, "Not allowed.");
      // Stops other websites from spending our budget through their visitors.
      if (req.headers["sec-fetch-site"] !== "same-origin" || !req.headers["content-type"]?.startsWith("application/json")) throw new Refusal(403, "Use the chat on our page.");
      const raw = await readBody(req);
      if (order) {
        if (!o.rental) throw new Refusal(404, "Not found.");
        newDay();
        if (order === "quote") countVisitor(req, quotes, 30, "You have asked for enough prices today. It resets at 00:00 UTC.");
        else countVisitor(req, looks, 20_000, "Too many requests today. It resets at 00:00 UTC.");
        const r = await o.rental(order, raw as object);
        return void send(r.status, r.body);
      }
      if (board && o.board) {
        newDay();
        if (board === "quote") countVisitor(req, asks, 30, "You have asked for enough assets today. It resets at 00:00 UTC.");
        else countVisitor(req, looks, 20_000, "Too many requests today. It resets at 00:00 UTC.");
        const asset = AskedFor.safeParse(raw), known = Paid.safeParse(raw);
        if (board === "quote" ? !asset.success : !known.success) throw new Refusal(400, "That request cannot be read.");
        if (board === "quote") return void send(200, await o.board.quote(asset.data!.asset));
        const { id, secret, tx } = known.data!;
        return void send(200, await (board === "pay" ? o.board.pay(id, secret, tx ?? "") : o.board.look(id, secret)));
      }
      if (notify && o.follow) {
        newDay();
        if (req.url === "/api/notify/off") {
          const asked = z.object({ address: Address }).safeParse(raw);
          if (!asked.success) throw new Refusal(400, "That address cannot be read.");
          countVisitor(req, looks, 20_000, "Too many requests today. It resets at 00:00 UTC.");
          o.follow.stop(asked.data.address);
          return void send(200, {});
        }
        const asked = Ends.safeParse(raw);
        if (!asked.success) throw new Refusal(400, "Messages do not work with this browser yet.");
        countVisitor(req, follows, 60, "You have changed this often enough today. It resets at 00:00 UTC.");
        const done = await o.follow.follow(asked.data.address, asked.data.ends);
        if (done === "full") throw new Refusal(503, "Too many people use messages right now. Try again another day.");
        if (done === "refused") throw new Refusal(502, "Your browser's message service did not accept our message. Try again later.");
        if (done === "nothing") throw new Refusal(503, "The numbers did not load. Try again in a minute.");
        return void send(200, done);
      }
      if (req.url === "/api/report" && o.report) {
        const said = Reported.safeParse(raw);
        if (!said.success) throw new Refusal(400, "That answer cannot be read.");
        newDay();
        countVisitor(req, reports, 20, "You have reported enough answers today. It resets at 00:00 UTC.");
        o.report(said.data);
        return void send(200, {});
      }
      if (req.url === "/api/scan" && o.scan) {
        const asked = Wallet.safeParse(raw);
        if (!asked.success) throw new Refusal(400, "That is not a token address. It starts with 0x and has 42 characters.");
        newDay();
        countVisitor(req, scans, 60, "You have checked enough tokens today. It resets at 00:00 UTC.");
        const found = await o.scan(asked.data.address).catch(() => {
          throw new Refusal(502, "Robinhood Chain or the market list did not answer. Try again in a minute.");
        });
        if (!found) throw new Refusal(404, "There is no token at this address on Robinhood Chain.");
        return void send(200, found);
      }
      if (req.url === "/api/wallet" && o.wallet) {
        const asked = Wallet.safeParse(raw);
        if (!asked.success) throw new Refusal(400, "That is not a wallet address. It starts with 0x and has 42 characters.");
        newDay();
        countVisitor(req, wallets, 60, "You have checked enough wallets today. It resets at 00:00 UTC.");
        const found = await o.wallet(asked.data.address).catch(() => {
          throw new Refusal(502, "Robinhood Chain did not answer. Try again in a minute.");
        });
        return void send(200, found);
      }
      if (holder) {
        const wallet = Wallet.safeParse(raw), asked = Signed.safeParse(raw);
        newDay();
        if (req.url === "/api/holder/text" && wallet.success) return void send(200, holder.who.text(wallet.data.address));
        if (!asked.success) throw new Refusal(400, "That signature cannot be read.");
        countVisitor(req, signs, 30, "You have shown a wallet often enough today. It resets at 00:00 UTC.");
        return void send(200, await holder.who.enter(asked.data));
      }
      if (req.url === "/api/private") {
        if (!o.own) throw new Refusal(404, "Not found.");
        newDay();
        countVisitor(req, wakes, 10, "You have started the private AI often enough today. It resets at 00:00 UTC. The other AIs still work.");
        return void send(200, await o.own.wake());
      }
      if (req.url === "/api/numbers") {
        const asked = Ids.safeParse(raw);
        if (!asked.success) throw new Refusal(400, "That list cannot be read.");
        newDay();
        countVisitor(req, reads, o.perVisitor * 5, "Too many reloads today. It resets at 00:00 UTC.");
        const found = await Promise.allSettled([...new Set(asked.data.ids)].map(o.source));
        return void send(200, { sources: found.flatMap((f) => (f.status === "fulfilled" ? [{ ...f.value, periods: f.value.periods.slice(-24) }] : [])) });
      }
      const body = Body.safeParse(raw);
      if (!body.success) throw new Refusal(400, "That message cannot be sent. Keep it under 2,000 characters, or start a new chat.");
      newDay();
      const held = body.data.pass && o.holders ? await o.holders.who.check(body.data.pass) : undefined;
      if (!held && HOLDER_MODELS.some((m) => m.id === body.data.model)) throw new Refusal(403, "This AI is for $ORS holders. Choose another one, or show your wallet first.");
      const own = body.data.model === PRIVATE.id ? o.own : undefined;
      if (body.data.model === PRIVATE.id && (!own || (await own.look()).state !== "ready")) throw new Refusal(503, "The private AI is asleep. Ask again to start it.");
      if (active >= 8) throw new Refusal(503, "The chat is busy. Try again in a minute.");
      if (held) count(held, visits, o.holders!.messages, `This wallet has sent ${o.holders!.messages} messages today, which is the limit. It resets at 00:00 UTC.`);
      else countVisitor(req, visits, o.perVisitor, `You have sent ${o.perVisitor} messages today, which is the limit. It resets at 00:00 UTC. The rest of the page still works.`);
      active++;
      counted = true;
      send(200, await answer(body.data.messages, o.desk, today(), own ? own.ask : paid([...MODELS, ...HOLDER_MODELS].find((m) => m.id === body.data.model)!, held ? "held" : "usd")));
    } catch (e) {
      const answerable = e instanceof RequestError || (e instanceof CatalogError && req.url === "/api/board/quote");
      if (!(e instanceof Refusal || e instanceof HolderError || answerable)) console.error("chat failed:", e instanceof z.ZodError ? "unexpected reply shape" : (e as Error).message.slice(0, 100));
      if (e instanceof Refusal) send(e.status, { error: e.message });
      // 401 tells the page to forget its pass.
      else if (answerable) send(409, { error: e.message, ...(e instanceof CatalogError && e.choices.length ? { choices: e.choices.map(({ id, name, ticker, kind }) => ({ id, name, ticker, kind })) } : {}) });
      else if (e instanceof HolderError) send(401, { error: e.message });
      else send(502, { error: req.url?.startsWith("/api/board/") ? "The board cannot be reached right now. If you have paid, your request is safe. Try again in a minute." : req.url?.startsWith("/api/rent/") ? "Renting cannot be reached right now. If you have paid, your order is safe. Try again in a minute." : req.url === "/api/rents" ? "Today's prices did not load. Try again in a minute." : req.url === "/api/private" ? "The private AI cannot be reached right now. The other AIs still work." : "This AI did not answer. Try again or choose another AI." });
    } finally {
      if (counted) active--;
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return server;
}
