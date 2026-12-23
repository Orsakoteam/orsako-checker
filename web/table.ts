// The list of assets on the first screen of the app. Every row opens a check with the number it shows.
import { amountText, currencyOf, per } from "../src/reasons/judge.ts";
import type { Period } from "../src/reasons/types.ts";
import { button, chips, el } from "./motion.ts";
import { KIND_NAME, kindOf, LABEL, type Kind, type Source } from "./view.ts";
import type { Status } from "../src/reasons/types.ts";

export type Row = { id: string; ticker: string; name: string; onRobinhood: boolean };
type Line = Row & { source: Source; last: Period; change: number };
type Order = "" | "name" | "amount" | "change";
const FEW = 12;

const date = (d: string, o: Intl.DateTimeFormatOptions) => new Date(d).toLocaleDateString("en", { ...o, timeZone: "UTC" });
/** "in November" for a month, "quarter to 26 Sep" and "week to 20 Dec" for the others. */
export const periodText = (s: Source, p: Period) => (per(s.evidence) === "month" ? `in ${date(p.end, { month: "long" })}` : `${per(s.evidence)} to ${date(p.end, { day: "numeric", month: "short" })}`);
export const changeText = (n: number) => `${n > 0 ? "+" : ""}${Math.abs(n) >= 1000 ? Math.round(n).toLocaleString("en") : n.toFixed(1)}%`;

/** The amounts of the last periods as bars, the newest one in full colour. */
function bars(periods: Period[]): SVGElement {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), list = periods.slice(-12), high = Math.max(...list.map((p) => Math.abs(p.usd)), 1e-9);
  svg.setAttribute("viewBox", "0 0 108 32");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("bars");
  list.forEach((p, i) => {
    const bar = document.createElementNS(NS, "rect"), height = Math.max(2, (Math.abs(p.usd) / high) * 32);
    for (const [k, v] of Object.entries({ x: (12 - list.length + i) * 9 + 1, y: 32 - height, width: 7, height, rx: 1.5 })) bar.setAttribute(k, String(v));
    if (i === list.length - 1) bar.classList.add("now");
    svg.append(bar);
  });
  return svg;
}

/** Crypto first, then the others in turn, so that the first rows show what can be checked. */
function mixed(lines: Line[]): Line[] {
  const of = (k: Kind) => lines.filter((l) => kindOf(l.id) === k), coins = of("crypto"), stocks = of("stock"), gpus = of("gpu"), out: Line[] = [];
  while (coins.length || stocks.length || gpus.length) out.push(...coins.splice(0, 2), ...stocks.splice(0, 2), ...gpus.splice(0, out.length % 3 === 1 || !coins.length ? 1 : 0));
  return out;
}

export function setUpTable(o: { rows: Row[]; sources: Source[]; check: (r: Row) => void; search: (text: string) => void; kept: (id: string) => Status | undefined }) {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const lines = mixed(o.rows.flatMap((r, i): Line[] => {
    const source = o.sources[i], last = source?.periods.at(-1);
    return source && last?.growthPct !== undefined ? [{ ...r, source, last, change: last.growthPct }] : [];
  }));
  $("market").hidden = lines.length === 0;
  if (!lines.length) return { update: () => {} };

  let kind = "all", way = "any", words = "", order: Order = "", down = true, whole = false;
  const nodes = new Map<string, HTMLTableRowElement>();
  function row(l: Line): HTMLTableRowElement {
    const status = o.kept(l.id), go = button("Check", "check-it", () => o.check(l));
    go.setAttribute("aria-label", `Check a reason for ${l.ticker}`);
    const name = el("td", { className: "who" }, [el("b", { text: l.ticker }), el("span", { text: l.name === l.ticker ? KIND_NAME[kindOf(l.id)] : l.name })]);
    if (status) {
      const mine = el("em", { text: `Kept: ${LABEL[status].toLowerCase()}` });
      mine.dataset["status"] = status;
      name.append(mine);
    }
    const change = el("td", { className: `number change ${l.change > 0 ? "up" : "down"}`, text: changeText(l.change) });
    const tr = el("tr", {}, [
      name,
      el("td", { className: "number" }, [el("b", { text: amountText(l.source.evidence, l.last.usd) }), el("span", { text: `${kindOf(l.id) === "gpu" ? "rented" : l.source.evidence.measure.replace(" paid by users", "")}, ${periodText(l.source, l.last)}` })]),
      change,
      el("td", { className: "history" }, [bars(l.source.periods)]),
      el("td", { className: "run" }, [go]),
    ]);
    // The whole row works for a pointer. The keyboard has the button.
    tr.addEventListener("click", (e) => !(e.target as Element).closest("button") && o.check(l));
    return tr;
  }

  /** Only amounts in dollars can be put in one order. The others come last. */
  const dollars = (l: Line) => l.source.evidence.source !== "akash" && !currencyOf(l.source.evidence);
  function sorted(list: Line[]): Line[] {
    const turn = down ? -1 : 1;
    if (order === "name") return list.toSorted((a, b) => -turn * a.ticker.localeCompare(b.ticker));
    if (order === "change") return list.toSorted((a, b) => turn * (a.change - b.change));
    if (order === "amount") return list.toSorted((a, b) => Number(dollars(b)) - Number(dollars(a)) || turn * (a.last.usd - b.last.usd));
    return list;
  }
  function draw() {
    const q = words.toLowerCase(), fits = sorted(lines.filter((l) => (kind === "all" || kindOf(l.id) === kind) && (way === "any" || (way === "up" ? l.change > 0 : l.change <= 0)) && (!q || l.ticker.toLowerCase().includes(q) || l.name.toLowerCase().includes(q))));
    $("market-rows").replaceChildren(...(whole ? fits : fits.slice(0, FEW)).map((l) => {
      if (!nodes.has(l.id)) nodes.set(l.id, row(l));
      return nodes.get(l.id)!;
    }));
    $("market-table").hidden = fits.length === 0;
    $("market-more").hidden = fits.length <= FEW;
    $("market-more").textContent = whole ? "Show fewer" : `Show all ${fits.length}`;
    $("market-none").hidden = fits.length > 0;
    if (!fits.length) $("market-none").replaceChildren(document.createTextNode(words ? `“${words}” is not in this short list. ` : "Nothing here fits both filters. "), button(words ? "Search every asset" : "Search for one", "quiet", () => o.search(words)));
    for (const th of $("market-table").querySelectorAll<HTMLElement>("th[data-by]")) {
      if (th.dataset["by"] === order) th.setAttribute("aria-sort", down !== (order === "name") ? "descending" : "ascending");
      else th.removeAttribute("aria-sort");
    }
  }

  const many = (k: Kind) => lines.filter((l) => kindOf(l.id) === k).length;
  chips($("market-kind"), [["all", `All ${lines.length}`], ["crypto", `Crypto ${many("crypto")}`], ["stock", `Stocks ${many("stock")}`], ["gpu", `GPUs ${many("gpu")}`]], (v) => {
    kind = v;
    draw();
  });
  chips($("market-way"), [["any", "Any change"], ["up", "Growing"], ["down", "Shrinking"]], (v) => {
    way = v;
    draw();
  });
  $("market-words").addEventListener("input", (e) => {
    words = (e.target as HTMLInputElement).value.trim();
    draw();
  });
  for (const th of $("market-table").querySelectorAll<HTMLElement>("th[data-by]")) th.querySelector("button")!.addEventListener("click", () => {
    const by = th.dataset["by"] as Order;
    // Down, up, and then back to our own order.
    if (order !== by) [order, down] = [by, true];
    else if (down) down = false;
    else order = "";
    draw();
  });
  $("market-more").addEventListener("click", () => {
    whole = !whole;
    draw();
    if (!whole) $("market").scrollIntoView({ block: "start", behavior: "instant" });
  });
  draw();
  return {
    update() {
      nodes.clear();
      draw();
    },
  };
}
