// What the app and the normal pages both need to show a reason.
import type { TokenInfo } from "./holder.ts";
import { amountText, per, usdText } from "../src/reasons/judge.ts";
import type { Note } from "../src/agent/writer.ts";
import type { Evidence, Period, Reason, Status } from "../src/reasons/types.ts";
import { play } from "./motion.ts";
import type { Peg, View } from "./rope.ts";

export type Source = { id: string; evidence: Evidence; periods: Period[] };
export type Data = { builtOn: string; sources: Source[]; watched: Reason[]; notes: Note[]; models: { id: string; name: string; maker: string }[]; token?: TokenInfo };

export const LABEL: Record<Status, string> = { ALIVE: "Alive", WEAKENED: "Weakened", DEAD: "Dead", EXPIRED: "Expired", UNKNOWN: "Unknown" };
export const today = new Date().toISOString().slice(0, 10);
export const longDay = (d: string) => new Date(d).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const measured = (r: Pick<Reason, "test">, p: Period) => (r.test.metric === "usd" ? p.usd : p.growthPct);
const percent = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
export const show = (reason: Pick<Reason, "test"> & { evidence?: Evidence }, p: Period) =>
  reason.test.metric === "usd" ? (reason.evidence ? amountText(reason.evidence, p.usd) : usdText(p.usd)) : p.growthPct === undefined ? "no comparison" : percent(p.growthPct);

export const sourceOf = (data: Data, r: Reason) =>
  data.sources.find((s) => s.evidence.source === r.evidence.source && s.evidence.name === r.evidence.name && s.evidence.measure === r.evidence.measure);

export const MEASURES = {
  stock: { revenue: "revenue", netIncome: "net income", operatingIncome: "operating income", grossProfit: "gross profit", operatingCashFlow: "operating cash flow", infrastructureSpending: "infrastructure spending", research: "research spending", buybacks: "share buybacks" },
  crypto: { revenue: "revenue", fees: "fees paid by users", holdersRevenue: "revenue paid to token holders" },
  gpu: { gpusRented: "GPUs rented on Akash", rentPrice: "rent on Akash" },
  coin: { poolMoney: "pool money" },
} as const;

export type Kind = keyof typeof MEASURES;
export const kindOf = (id: string): Kind => (id.startsWith("crypto:") ? "crypto" : id.startsWith("gpu:") ? "gpu" : id.startsWith("coin:") ? "coin" : "stock");

/** The same id the server uses for these numbers, so the page can tell what it already has. */
export function catalogId(e: Evidence): string | undefined {
  const kind = e.source === "llama" ? "crypto" : e.source === "akash" ? "gpu" : e.source === "pool" ? "coin" : "stock", key = Object.entries(MEASURES[kind]).find(([, name]) => name === e.measure)?.[0];
  return key && e.source !== "twse" ? `${e.source === "llama" ? `crypto:${e.slug}` : e.source === "akash" ? `gpu:${e.gpu}` : e.source === "pool" ? `coin:${e.token}` : `stock:${e.cik}`}|${key}` : undefined;
}

/** The first of these that can be judged. Bitcoin has no revenue of its own, for example, but people pay fees to use it. */
export const readable = (list: Source[]) => list.find((s) => s.periods.at(-1)?.growthPct !== undefined) ?? list.find((s) => s.periods.length > 0);
/** "Uniswap revenue", "NVIDIA H100 rent on Akash", but just "GPUs rented on Akash" for all of them. */
export const about = (e: Evidence) => (e.source === "akash" && e.gpu === "all" ? e.measure : `${e.name} ${e.measure}`);
/** Nobody keeps a GPU in a portfolio, but people do depend on what it costs. */
export const holds = (assetId: string) => (kindOf(assetId) === "gpu" ? "I count on" : "I hold");
export const KIND_NAME: Record<Kind, string> = { stock: "Stock", crypto: "Crypto", gpu: "GPU", coin: "Coin" };
export const FIRST: Record<Kind, string[]> = { stock: ["revenue", "netIncome"], crypto: ["revenue", "fees"], gpu: ["gpusRented"], coin: ["poolMoney"] };
/** What a number is compared with, said below the rope. */
export const comparedWith = (e: Evidence) =>
  e.source === "akash" ? "Compared with the average of the 13 weeks before." : e.source === "pool" ? "Compared with the average of the 30 days before." : e.source === "twse" ? "Compared with the same month a year earlier." : e.source === "llama" ? "Compared with the average of the three months before." : `Compared with the ${per(e) === "year" ? "year before" : "same quarter a year earlier"}.`;

/** "revenue keeps growing", but "fees paid by users keep growing". */
export const says = (measure: string, one: string, more: string) => `${measure} ${/^(fees|share buybacks|GPUs)/.test(measure) ? more : one}`;

export type Rule = "grow" | "fall" | "usd";
export const RULES: Record<Rule, string> = { grow: "grows by more than", fall: "does not fall by more than", usd: "stays above" };
export const RULES_MANY: Record<Rule, string> = { grow: "grow by more than", fall: "do not fall by more than", usd: "stay above" };
export const ruleOf = (t: Reason["test"]): Rule => (t.metric === "usd" ? "usd" : t.above < 0 ? "fall" : "grow");

/** Builds the sentence and the condition together, so they always say the same. */
export function makeReason(ticker: string, evidence: Evidence, how: Rule, n: number, since = today, verb = "I hold"): Reason {
  const [one, more] = how === "usd" ? ["stays above", "stay above"] : how === "grow" ? (n === 0 ? ["keeps growing", "keep growing"] : ["grows by more than", "grow by more than"]) : n === 0 ? ["does not fall", "do not fall"] : ["does not fall by more than", "do not fall by more than"];
  const condition = says(evidence.measure, one, more) + (how === "usd" ? ` ${amountText(evidence, n)}` : n === 0 ? "" : ` ${n}%`);
  return {
    id: crypto.randomUUID(),
    asset: ticker,
    statement: `${verb} ${ticker} because ${evidence.source === "akash" && evidence.gpu === "all" ? "" : `${evidence.name} `}${condition}.`,
    evidence,
    test: { metric: how === "usd" ? "usd" : "growthPct", above: how === "fall" ? -n || 0 : n },
    failuresToKill: 2,
    registeredOn: since,
    expiresOn: `${Number(today.slice(0, 4)) + 1}${today.slice(4) === "-02-29" ? "-02-28" : today.slice(4)}`,
  };
}

export const unitOf = (rule: Rule, amount: number, s: Source | undefined) => (rule !== "usd" || s?.evidence.source === "akash" ? 1 : s?.evidence.source === "pool" && amount < 1e6 ? 1e3 : amount >= 1e9 ? 1e9 : 1e6);

/** Starts with a limit that means something for this number: growth, or half of the newest amount. */
export function firstLimit(s: Source, rule: Rule): number {
  if (rule !== "usd") return rule === "fall" ? 10 : 0;
  const last = s.periods.at(-1)?.usd;
  if (s.evidence.source === "akash") return Number(((last ?? 2) * 0.75).toPrecision(2));
  return halfOf(last ?? 0);
}
function halfOf(n: number): number {
  const half = n / 2, step = half > 0 ? 10 ** Math.floor(Math.log10(half)) : 1e6;
  return half > 0 ? Math.max(Math.round(half / step) * step, 1) : 1e6;
}

/** Where a check starts: it keeps earning more. A coin earns nothing, so there the money in its pools has to stay. */
export function firstRule(s: Source): { rule: Rule; amount: number } {
  if (s.evidence.source !== "pool") return { rule: "grow", amount: 0 };
  // The first week has nothing to compare with, but an amount can be checked from the first day.
  return s.periods.at(-1)?.growthPct === undefined ? { rule: "usd", amount: halfOf(Math.max(...s.periods.map((p) => p.usd))) } : { rule: "fall", amount: 50 };
}

/** Turns the numbers known on a day into pegs, a limit and a tag. */
export function ropeView(o: { test: Reason["test"]; since: string; ticker: string; valid: boolean }, s: Source, status: Status, day: string, most: number): View {
  const usd = o.test.metric === "usd", span = per(s.evidence), text = (p: Period) => (usd ? amountText(s.evidence, p.usd) : show(o, p));
  const known = s.periods.filter((p) => p.knownOn <= day), from = Math.max(known.findLastIndex((p) => p.knownOn <= o.since), 0), shown = known.slice(-most);
  const pegs = shown.map((p, i): Peg => {
    const n = measured(o, p);
    return { value: n, text: text(p), end: `${span[0]!.toUpperCase()}${span.slice(1)} ending ${p.end}`, met: o.valid && n !== undefined ? n > o.test.above : undefined, counted: known.length - shown.length + i >= from };
  });
  return { pegs, limit: o.valid ? o.test.above : undefined, limitText: usd ? amountText(s.evidence, o.test.above) : `${o.test.above}%`, status, ticker: o.ticker, latest: known.length ? text(known.at(-1)!) : "" };
}

/** Gives a section the colour of a status. The new colour spreads out from the tag. */
export function makePaint(stage: HTMLElement, wash: HTMLElement, tagBox: () => DOMRect, after: (status: Status) => void = () => {}) {
  let painted = stage.dataset["status"], turn = 0;
  return (status: Status) => {
    // Compared with the last colour asked for, because the one before may still be spreading.
    if (painted === status) return;
    painted = status;
    const box = stage.getBoundingClientRect(), t = tagBox(), mine = ++turn;
    const x = (t.width ? t.left + t.width / 2 : box.width * 0.8 + box.left) - box.left, y = (t.width ? t.top + 30 : box.top + 300) - box.top;
    wash.dataset["status"] = status;
    const a = play(wash, [{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${Math.hypot(box.width, box.height)}px at ${x}px ${y}px)` }], { duration: 700, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "both" });
    const done = () => {
      if (mine !== turn) return;
      stage.dataset["status"] = status;
      after(status);
      a?.cancel();
    };
    if (a) a.onfinish = done;
    else done();
  };
}

const draw = (svg: SVGElement, name: string, d: string) => {
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d);
  p.setAttribute("class", name);
  svg.append(p);
};
function picture(box: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", box);
  svg.setAttribute("aria-hidden", "true");
  return svg;
}

/** The history of a reason as a small line. */
export function spark(r: Reason, periods: Period[]): SVGElement {
  const points = periods.slice(-10).map((p) => measured(r, p)).filter((n) => n !== undefined), limit = r.test.above;
  const low = Math.min(...points, limit), high = Math.max(...points, limit), y = (n: number) => 34 - ((n - low) / (high - low || 1)) * 28;
  const svg = picture("0 0 120 40");
  draw(svg, "limit", `M0 ${y(limit).toFixed(1)}H120`);
  draw(svg, "cord", points.map((n, i) => `${i ? "L" : "M"}${(4 + (i * 112) / Math.max(points.length - 1, 1)).toFixed(1)} ${y(n).toFixed(1)}`).join(""));
  return svg;
}

/** The cord that a tag hangs from: whole, frayed or snapped. */
export function cordOf(status: Status): SVGElement {
  const svg = picture("0 0 40 70");
  if (status === "WEAKENED") {
    draw(svg, "cord", "M20 0v22M20 44v26");
    draw(svg, "thread", "M19 20q-7 13 0 26M21 20l-5-3M21 46l6 4M18 21l-6 2");
  } else if (status === "DEAD") {
    draw(svg, "cord", "M20 0v22");
    draw(svg, "thread", "M20 21l-6 8M20 21l1 10M20 21l6 7");
  } else draw(svg, status === "ALIVE" ? "cord" : "cord dash", "M20 0v70");
  return svg;
}
