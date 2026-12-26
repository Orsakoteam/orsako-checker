import { z } from "zod";
import { MEASURES, type Asset } from "../catalog/catalog.ts";
import { CatalogError } from "../catalog/get.ts";
import { amountText, currencyOf, judge, per, yearNote } from "../reasons/judge.ts";
import type { Evidence, Period, Reason } from "../reasons/types.ts";
import { FORMULA_HELP, runFormula, type Unit } from "./formula.ts";

/** `ticker` is the asset the numbers are about. */
export type Source = { id: string; ticker: string | null; evidence: Evidence; periods: Period[] };
export type Desk = { find: (query: string) => Promise<Asset[]>; numbers: (asset: string, measure: string, kind?: Asset["kind"]) => Promise<Source>; rent: (gpu: string, maxPerHour: number) => Promise<object> };
export type Said = { role: "user" | "assistant"; content: string };
/** The browser judges a rule check itself, with its own copy of the numbers. */
export type Check =
  | { kind: "rule"; sourceId: string; asset: string | null; test: Reason["test"] }
  | { kind: "formula"; sourceId: string; label: string; formula: string; unit: Unit; value: number };
/** `sources` holds the numbers behind the checks, because the page knows only its own short list. */
export type Answer = { text: string; checks: Check[]; notOurs: string[]; sources: Source[] };

const Message = z.looseObject({
  content: z.string().nullish(),
  tool_calls: z.array(z.looseObject({ id: z.string(), function: z.looseObject({ name: z.string(), arguments: z.string() }) })).nullish(),
});
export type Complete = (request: { messages: unknown[]; tools: unknown[]; tool_choice: "auto" | "none" }) => Promise<unknown>;

const about = { asset: z.string().min(1).max(80), kind: z.enum(["stock", "crypto", "gpu", "coin"]), measure: z.enum(MEASURES) };
const Rule = z.object({ ...about, held: z.string().nullish(), metric: z.enum(["growthPct", "usd"]), above: z.number().min(-1e15).max(1e15) });
const Formula = z.object({ ...about, label: z.string().min(1).max(80), formula: z.string(), unit: z.enum(["usd", "percent", "ratio", "yesno"]) });
const Find = z.object({ query: z.string().min(1).max(80) });
const Rent = z.object({ gpu: z.string().min(1).max(40), maxPerHour: z.number().positive().max(1000) });

const tool = (name: string, description: string, properties: object, required: string[]) =>
  ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
const what = {
  asset: { type: "string", description: "Whose numbers to use: a ticker such as TSLA or UNI, a GPU such as H100, GPU for all of them, or an id from find_asset" },
  kind: { type: "string", enum: ["stock", "crypto", "gpu", "coin"], description: "Some tickers belong to both a company and a token. A coin is one on Robinhood Chain without revenue, asked for by its 0x address, and its only measure is poolMoney" },
  measure: { type: "string", enum: MEASURES, description: "Stocks: revenue, netIncome, operatingIncome, grossProfit, operatingCashFlow, infrastructureSpending, research, buybacks. Crypto: revenue (what the project itself earns; use it for earning, income, sales or revenue), fees (everything users pay, most of which can go to lenders or traders; use it only when the reason says fees or usage), holdersRevenue (the part paid to token holders). GPUs, per week on the open network Akash: gpusRented (how many are rented, a sign of demand for AI computing), rentPrice (dollars an hour, not for all GPUs together)" },
};
const TOOLS = [
  tool("check_reason", "Our fixed rule. Says whether a reason holds now, and returns the recent numbers.", {
    ...what,
    held: { type: "string", description: "Ticker the person holds, if it is not the asset above" },
    metric: { type: "string", enum: ["growthPct", "usd"], description: "growthPct: growth in percent, stocks against a year earlier, crypto against the daily average of the three months before, GPUs against the 13 weeks before. usd: dollars per period, or for GPUs dollars an hour or the number of GPUs" },
    above: { type: "number", description: "The number must be greater than this. 0 with growthPct means it keeps growing; -20 means it may not fall by more than 20%. Write full dollars for usd" },
  }, ["asset", "kind", "measure", "metric", "above"]),
  tool("run_formula", `Your own formula, calculated exactly by code on our numbers. ${FORMULA_HELP}`, {
    ...what,
    label: { type: "string", description: "What it measures, in a few words, in the person's language" },
    formula: { type: "string" },
    unit: { type: "string", enum: ["usd", "percent", "ratio", "yesno"] },
  }, ["asset", "kind", "measure", "label", "formula", "unit"]),
  tool("find_asset", "Finds the id of a company or crypto project. Only needed when a ticker is unknown or shared.", { query: { type: "string" } }, ["query"]),
  tool("check_gpu_rent", "What it costs right now to rent a GPU on Akash, compared with a limit. Use it when the person asks about renting one. Orsako also rents out whole machines by the hour, in the app under Rent a GPU. This tool does not list those.", {
    gpu: { type: "string", description: "H100, H200, A100, B200, L40S, PRO6000, RTX4090 or RTX5090" },
    maxPerHour: { type: "number", description: "The most they would pay for one GPU for one hour, in dollars. Use 1000 when they gave none" },
  }, ["gpu", "maxPerHour"]),
];

const system = (today: string) => `You help a person test why they hold a stock or a crypto token. Today is ${today}.
Work in this order:
1. Turn their reason into a condition and call check_reason. If they gave no threshold, use growth above 0. Pick whose numbers decide it: for "Nvidia grows because big tech keeps building data centers", that is the infrastructureSpending of MSFT, GOOGL, AMZN or META, with held NVDA. For demand for AI computing or for GPUs, as behind NVDA, CRWV, RENDER or AKT, gpusRented with asset GPU or H100 is a second, weekly sign.
2. When it adds something, design one or two formulas of your own with run_formula, such as a longer trend or how steady the numbers are.
3. Answer: first what our rule says, then what your formula shows, then your own view of how strong the reason is and what could break it.
Rules for the answer:
- Copy numbers from tool results exactly. If you use anything from memory, say it is from memory and may be old.
- Our data covers companies that file with the SEC, per quarter or per year, crypto projects on DefiLlama, per month, and GPUs on the network Akash, per week. Akash is small next to the big clouds, so say that when you use it. We have no asset prices, news or balance sheets. If the reason needs those, say so.
- Amounts are in the currency the tool names. If it is not dollars, check growth instead of an amount.
- If the numbers are missing or too old, say that the reason is not confirmed. Do not fill the gap from memory.
- Never tell anyone to buy, sell or hold, and never predict a price.
- Reply in the person's language, in plain text without markdown, in at most 130 words.
- Only discuss reasons for holding assets and the cost of renting GPUs. Politely decline anything else.`;

type Result = { check?: Check; source?: Source; result: object };
async function run(name: string, args: string, desk: Desk, today: string): Promise<Result> {
  const ask = <T>(work: Promise<T>) => work.catch((e: unknown): never => {
    if (e instanceof CatalogError) throw e;
    console.error("numbers failed:", (e as Error).message.slice(0, 100));
    throw new CatalogError("The data source did not answer, so this is not confirmed.");
  });
  try {
    const raw: unknown = JSON.parse(args);
    if (name === "find_asset") return { result: { matches: await ask(desk.find(Find.parse(raw).query)) } };
    if (name === "check_gpu_rent") {
      const a = Rent.parse(raw);
      return { result: await ask(desk.rent(a.gpu, a.maxPerHour)) };
    }
    if (name === "check_reason") {
      const a = Rule.parse(raw), source = await ask(desk.numbers(a.asset, a.measure, a.kind)), { evidence, periods } = source, currency = currencyOf(evidence);
      if (currency && a.metric === "usd") throw new CatalogError(`${evidence.name} reports in ${currency}. Use growthPct for it.`);
      const test = { metric: a.metric, above: a.above };
      const asset = a.held && /^[A-Z0-9.-]{1,10}$/.test(a.held) ? a.held : source.ticker;
      const v = judge({ id: "chat", asset: asset ?? "", statement: "", evidence, test, failuresToKill: 2, registeredOn: today, expiresOn: "9999-12-31" }, periods, today);
      const recent = periods.slice(-5).map((p) => ({ end: p.end, amount: amountText(evidence, p.usd), growthPct: p.growthPct === undefined ? null : Number(p.growthPct.toFixed(1)) }));
      return { source, check: { kind: "rule", sourceId: source.id, asset, test }, result: { status: v.status, why: v.why, per: per(evidence), ...yearNote(evidence), recent } };
    }
    if (name === "run_formula") {
      const a = Formula.parse(raw), source = await ask(desk.numbers(a.asset, a.measure, a.kind));
      const value = runFormula(a.formula, source.periods, a.unit);
      return { source, check: { kind: "formula", sourceId: source.id, label: a.label, formula: a.formula, unit: a.unit, value }, result: { result: valueText(value, a.unit, source.evidence), per: per(source.evidence), ...yearNote(source.evidence), latest: source.periods.at(-1)?.end } };
    }
    throw new Error(`No tool ${name}`);
  } catch (e) {
    return { result: { error: e instanceof z.ZodError ? "Wrong arguments" : (e as Error).message } };
  }
}

export const valueText = (v: number, unit: Unit, e: Evidence): string =>
  unit === "usd" ? amountText(e, v) : unit === "percent" ? `${v.toFixed(1)}%` : unit === "yesno" ? (v ? "yes" : "no") : v.toFixed(2);

const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, ribu: 1e3, m: 1e6, million: 1e6, juta: 1e6, b: 1e9, billion: 1e9, miliar: 1e9, t: 1e12, trillion: 1e12, triliun: 1e12 };
const AMOUNT = /(\$\s?)?(\d+(?:[.,]\d+)*)\s?(%|persen\b|percent\b|(?:thousand|ribu|million|juta|billion|miliar|trillion|triliun|[kmbt])\b)?/gi;

/** Dollar amounts and percentages, each with the rounding its digits allow. */
function amounts(text: string) {
  return [...text.matchAll(AMOUNT)].flatMap(([shown, dollar, digits, suffix = ""]) => {
    const percent = /%|persen|percent/i.test(suffix);
    if (!dollar && !percent) return [];
    // A last separator followed by one or two digits marks cents: 1,000.50 and 12,5 alike.
    const [, whole, cents = ""] = /^(.*)[.,](\d{1,2})$/.exec(digits!) ?? [, digits!];
    const decimals = cents.length;
    const n = Number(`${whole.replace(/[.,]/g, "")}.${cents || "0"}`);
    const scale = percent ? 1 : SCALE[suffix.toLowerCase()] ?? 1;
    return [{ shown: shown.trim(), percent, value: n * scale, slack: 0.51 * scale * 10 ** -decimals }];
  });
}

/** Amounts in the answer that are neither in our results nor in what the person wrote. */
export function amountsNotIn(text: string, known: string): string[] {
  const ours = amounts(known);
  return [...new Set(amounts(text).filter((a) => !ours.some((k) => k.percent === a.percent && Math.abs(k.value - a.value) <= a.slack)).map((a) => a.shown))];
}

const ROUNDS = 5;
export async function answer(said: Said[], desk: Desk, today: string, complete: Complete): Promise<Answer> {
  const messages: unknown[] = [{ role: "system", content: system(today) }, ...said];
  const checks: Check[] = [], sources = new Map<string, Source>();
  let known = said.filter((s) => s.role === "user").map((s) => s.content).join("\n");
  for (let round = 0; round < ROUNDS; round++) {
    const reply = Message.parse(await complete({ messages, tools: TOOLS, tool_choice: round < ROUNDS - 1 ? "auto" : "none" }));
    const calls = reply.tool_calls ?? [];
    if (calls.length === 0 || round === ROUNDS - 1) {
      const clean = (m: z.infer<typeof Message>) => (m.content ?? "").replaceAll("**", "").trim();
      // Some models now and then send nothing after their tool calls. They get one more chance.
      const text = clean(reply) || clean(Message.parse(await complete({ messages: [...messages, { role: "user", content: "Write your answer now, in the language of my question." }], tools: TOOLS, tool_choice: "none" })));
      if (!text) throw new Error("empty answer");
      return { text, checks, notOurs: amountsNotIn(text, known), sources: [...sources.values()] };
    }
    // Sent back unchanged: some models attach data here that they need on the next call.
    messages.push({ role: "assistant", ...reply });
    for (const [i, c] of calls.entries()) {
      const enough = c.function.name === "run_formula" && checks.filter((x) => x.kind === "formula").length >= 2;
      const { check, source, result }: Result = enough ? { result: { error: "Two formulas are enough. Answer now." } } : i < 5 ? await run(c.function.name, c.function.arguments, desk, today) : { result: { error: "Too many calls" } };
      if (check && !checks.some((x) => JSON.stringify(x) === JSON.stringify(check))) checks.push(check);
      // Two years of months, or six years of quarters, is all the page shows or judges.
      if (check && source) sources.set(source.id, { ...source, periods: source.periods.slice(-24) });
      if (check?.kind === "rule") known += `\n${check.test.metric === "usd" ? `$${check.test.above} ${check.test.above}` : `${Math.abs(check.test.above)}%`}`;
      const content = JSON.stringify(result);
      known += "\n" + content.replace(/"growthPct":(-?[\d.]+)/g, "$1%").replace(/"(?:perHour|maxPerHour|totalPerHour|usualOnAkash)":([\d.]+)/g, "$$$1");
      messages.push({ role: "tool", tool_call_id: c.id, content });
    }
  }
  throw new Error("no answer");
}
