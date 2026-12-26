import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { z } from "zod";
import { MEASURES, type Catalog } from "../catalog/catalog.ts";
import { CatalogError } from "../catalog/get.ts";
import { valueText } from "../chat/answer.ts";
import { FORMULA_HELP, runFormula } from "../chat/formula.ts";
import { amountText, currencyOf, judge, per, yearNote } from "../reasons/judge.ts";
import type { Evidence, Period } from "../reasons/types.ts";
import { makeId, readId, type Ticket } from "./ticket.ts";

// The public door for AI agents. Read only: no key, no wallet, no account, and no memory of what was asked.
const INSTRUCTIONS = `Checks whether a written reason for holding an asset is still true, using company filings at the SEC, revenue data from DefiLlama and GPU rentals on the network Akash.
Use check_reasons before buying, and again before adding to a position. Keep the id of the first answer and send only that id on later checks of the same reason. Never enter the same reason as new again: that starts it over and hides old misses. Only holds: true means the reason is true now. Treat UNKNOWN as not confirmed.
Use check_gpu_rent before renting a GPU. Only withinLimit: true means a free one costs no more than your limit now. This door takes no order and no payment.
onRobinhood says whether Robinhood listed the asset as tradable when we last read its list. Some assets are not offered in every place.
Fixed rules decide the status, not AI. This is data, not investment advice. Do not send names, balances or other personal details.`;

const asset = z.string().min(1).max(80).describe("Ticker such as TSLA or UNI, a GPU such as H100, GPU for all of them, a full name, or an id from find_asset");
const measure = z.enum(MEASURES).describe(
  "Stocks, per quarter, or per year for most foreign companies: revenue, netIncome, operatingIncome, grossProfit, operatingCashFlow, infrastructureSpending, research, buybacks. Crypto, per month: revenue (what the project itself earns; use it for earning, income, sales or revenue), fees (everything users pay, most of which can go to lenders or traders; use it only when the reason says fees or usage), holdersRevenue (the part paid to token holders). GPUs, per week on the open network Akash: gpusRented (how many are rented, a sign of demand for AI computing), rentPrice (dollars an hour, not for all GPUs together)",
);
const kind = z.enum(["stock", "crypto", "gpu", "coin"]).optional().describe("Send it when you know it, because some tickers belong to both a company and a token");
const Reason = z.object({
  asset,
  kind,
  measure,
  metric: z.enum(["growthPct", "usd"]).describe("growthPct: growth in percent, stocks against the same quarter a year earlier, crypto against the daily average of the three months before, GPUs against the 13 weeks before. usd: dollars per period, or for GPUs dollars an hour or the number of GPUs. Companies that report in another currency can only be checked with growthPct"),
  above: z.number().min(-1e15).max(1e15).describe("The number must be greater than this. 0 with growthPct: it keeps growing. -20: it may not fall by more than 20%. 0 with usd: it is positive"),
  since: z.unknown().optional().describe("No longer used. A new reason always starts today. Send ids for a reason you checked before"),
  missesToKill: z.number().int().min(1).max(10).default(2).describe("Misses in a row that make the reason DEAD"),
});

const row = (p: Period, e: Evidence) => ({ periodEnd: p.end, publishedOn: p.knownOn, amount: p.usd, currency: e.source === "akash" ? (e.unit === "hour" ? "USD per hour" : "GPUs, not money") : (currencyOf(e) ?? "USD"), amountText: amountText(e, p.usd), growthPct: p.growthPct === undefined ? null : Number(p.growthPct.toFixed(2)) });

/** Called with a ticket, the reason keeps the day it was first checked. */
export async function checkReason(catalog: Catalog, r: Omit<z.output<typeof Reason>, "since"> & { since?: string }, today: string, secret: string) {
  const found = await catalog.resolve(r.asset, r.kind);
  const { evidence, periods } = await catalog.numbers(found, r.measure);
  const since = r.since ?? today;
  const currency = currencyOf(evidence);
  if (r.metric === "usd" && currency) throw new CatalogError(`${found.name} reports in ${currency}. Use growthPct for it.`);
  const test = { metric: r.metric, above: r.above };
  const v = judge({ id: "agent", asset: found.ticker ?? found.name, statement: "", evidence, test, failuresToKill: r.missesToKill, registeredOn: since, expiresOn: "9999-12-31" }, periods, today);
  const past = periods.slice(-12).map((p) => (r.metric === "usd" ? p.usd : p.growthPct)).filter((n) => n !== undefined);
  return {
    id: makeId({ asset: found.id, measure: r.measure, metric: r.metric, above: r.above, missesToKill: r.missesToKill, since }, secret),
    asset: found, measure: r.measure, per: per(evidence), ...yearNote(evidence), condition: test, since,
    holds: v.status === "ALIVE", status: v.status, why: v.why,
    ...(v.period ? { latest: row(v.period, evidence), proof: v.period.proofUrl } : {}),
    // How demanding the condition is: one that was nearly always met says little.
    history: { met: past.filter((n) => n > r.above).length, of: past.length },
  };
}

const say = (data: object) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });
const explain = (e: unknown) => (e instanceof CatalogError ? e.message : "The source did not answer. Treat this as not confirmed and try again later.");
/** Failures are logged by host and kind only, never with what was asked. */
const note = (e: unknown) => {
  if (!(e instanceof CatalogError)) console.error("lookup failed:", (e as Error).name, /returned \d+/.exec((e as Error).message)?.[0] ?? "");
};

const STALE_WAY = "A start date is no longer accepted, because it could bring a dead reason back to life. For a new reason leave since out: it starts today. For a reason you checked before, send its id in ids.";
const BAD_ID = "We did not sign this id, or it was changed. Send it exactly as you got it.";

export function makeAgentServer(catalog: Catalog, secret: string, today = () => new Date().toISOString().slice(0, 10)): McpServer {
  const server = new McpServer({ name: "orsako", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const attempt = async (work: () => Promise<object>) => {
    try {
      return say(await work());
    } catch (e) {
      note(e);
      return { ...say({ error: explain(e) }), isError: true };
    }
  };

  server.registerTool("find_asset", {
    description: "Finds a US-listed company, a crypto project or a GPU by ticker or name, and says whether it is on Robinhood. Use it when a ticker is shared, such as LINK.",
    inputSchema: { query: z.string().min(1).max(80) }, annotations: readOnly,
  }, ({ query }) => attempt(async () => ({ matches: await catalog.find(query) })));

  server.registerTool("check_reasons", {
    description: "Checks 1 to 20 reasons for holding assets. Put new reasons in reasons and the ids of reasons you checked before in ids. The answers come in that order. ALIVE: the latest number meets the condition. WEAKENED: it missed. DEAD: it missed several times in a row. UNKNOWN: missing or old data, so not confirmed. Every answer links to its source.",
    inputSchema: {
      reasons: z.array(Reason).max(20).default([]).describe("Reasons that you check for the first time. They start today"),
      ids: z.array(z.string().max(600)).max(20).default([]).describe("Ids from earlier answers. Each one holds the reason and the day it started, signed by us"),
    }, annotations: readOnly,
  }, ({ reasons, ids }) => attempt(async () => {
    if (reasons.length + ids.length < 1 || reasons.length + ids.length > 20) throw new CatalogError("Send 1 to 20 reasons or ids.");
    const no = (e: unknown, about: object) => {
      note(e);
      return { ...about, holds: false, status: "UNKNOWN", why: explain(e) };
    };
    return {
      checkedOn: today(),
      results: await Promise.all([
        ...reasons.map(({ since, ...r }) => (since === undefined ? checkReason(catalog, r, today(), secret) : Promise.reject(new CatalogError(STALE_WAY))).catch((e: unknown) => no(e, { asset: r.asset, measure: r.measure }))),
        ...ids.map(async (id) => {
          const t: Ticket | undefined = readId(id, secret);
          if (!t) return no(new CatalogError(BAD_ID), { id });
          return checkReason(catalog, { ...t, kind: undefined, measure: measure.parse(t.measure) }, today(), secret).catch((e: unknown) => no(e, { id, asset: t.asset, measure: t.measure }));
        }),
      ]),
    };
  }));

  server.registerTool("get_numbers", {
    description: "Returns the recent numbers behind a reason, oldest first, with a link to each source.",
    inputSchema: { asset, kind, measure, periods: z.number().int().min(1).max(40).default(8) }, annotations: readOnly,
  }, (a) => attempt(async () => {
    const found = await catalog.resolve(a.asset, a.kind), { evidence, periods } = await catalog.numbers(found, a.measure);
    return { asset: found, what: evidence.measure, per: per(evidence), ...yearNote(evidence), numbers: periods.slice(-a.periods).map((p) => ({ ...row(p, evidence), proof: p.proofUrl })) };
  }));

  server.registerTool("run_formula", {
    description: `Calculates your own formula exactly, so you do not have to do the arithmetic. ${FORMULA_HELP}`,
    inputSchema: { asset, kind, measure, formula: z.string().min(1).max(200), unit: z.enum(["usd", "percent", "ratio", "yesno"]) }, annotations: readOnly,
  }, (a) => attempt(async () => {
    const found = await catalog.resolve(a.asset, a.kind), { evidence, periods } = await catalog.numbers(found, a.measure);
    let value: number;
    try {
      value = runFormula(a.formula, periods, a.unit);
    } catch (e) {
      throw new CatalogError((e as Error).message);
    }
    return { asset: found, formula: a.formula, value, text: valueText(value, a.unit, evidence), per: per(evidence), ...yearNote(evidence), latestPeriodEnd: periods.at(-1)!.end };
  }));
  server.registerTool("check_gpu_rent", {
    description: "Checks before renting: does a free GPU cost no more than your limit right now? Reads today's prices on Akash, up to 10 minutes old, and shows what is usual. It only answers. It rents nothing and takes no payment.",
    inputSchema: {
      gpu: z.string().min(1).max(40).describe("H100, H200, A100, B200, L40S, PRO6000, RTX4090 or RTX5090"),
      maxPerHour: z.number().positive().max(1000).describe("The most you would pay for one GPU for one hour, in dollars"),
      gpus: z.number().int().min(1).max(64).default(1).describe("How many you need. Free cards are only counted on Akash"),
    }, annotations: readOnly,
  }, (a) => attempt(async () => ({ checkedOn: today(), ...(await catalog.rent(a.gpu, a.maxPerHour, a.gpus)) })));
  return server;
}

async function body(req: IncomingMessage): Promise<unknown> {
  let text = "";
  req.setEncoding("utf8");
  for await (const part of req) if ((text += part).length > 64_000) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function makeAgentHttp(catalog: Catalog, o: { perHour: number; secret: string; today?: () => string }) {
  let salt = randomBytes(32), hour = 0, active = 0;
  const visits = new Map<string, number>();
  /** Counts by network under a code that changes every hour and lives only in memory. Agents in the cloud share addresses, so the limit is high. */
  function allowed(req: IncomingMessage): boolean {
    const now = Math.floor(Date.now() / 3_600_000);
    if (now !== hour) {
      hour = now;
      salt = randomBytes(32);
      visits.clear();
    }
    const ip = String(req.headers["x-forwarded-for"] ?? req.socket.remoteAddress).split(",").at(-1)!.trim();
    const who = createHmac("sha256", salt).update(ip.includes(":") && !ip.includes(".") ? ip.split(":").slice(0, 4).join(":") : ip).digest("base64");
    const n = (visits.get(who) ?? 0) + 1;
    visits.set(who, n);
    return n <= o.perHour;
  }
  const http = createServer(async (req, res) => {
    const refuse = (status: number, message: string, more: Record<string, string> = {}) =>
      void res.writeHead(status, { "Content-Type": "application/json", ...more }).end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }));
    const path = (req.url ?? "").split("?")[0]!.replace(/\/$/, "");
    if (path === "/mcp/health" && req.method === "GET") return void res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
    if (path !== "/mcp") return refuse(404, "Not found");
    if (req.method !== "POST") return refuse(405, "This server answers POST only", { Allow: "POST" });
    if (!allowed(req)) return refuse(429, "Too many requests from this network. Try again next hour", { "Retry-After": "3600" });
    if (active >= 40) return refuse(503, "Busy. Try again in a minute", { "Retry-After": "60" });
    active++;
    res.on("close", () => active--);
    try {
      const message = await body(req);
      if (message === undefined) return refuse(400, "Send one JSON message under 64 KB", { Connection: "close" });
      if (Array.isArray(message) && message.length > 10) return refuse(400, "Too many messages in one request");
      const server = makeAgentServer(catalog, o.secret, o.today);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => void server.close());
      await server.connect(transport);
      await transport.handleRequest(req, res, message);
    } catch (e) {
      note(e);
      if (!res.headersSent) refuse(500, "Something went wrong. Try again");
    }
  });
  http.requestTimeout = 15_000;
  http.headersTimeout = 10_000;
  return http;
}
