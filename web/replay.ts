// "Replay" in the app: what would have happened if a holder had sold when the reason died?
import { replay, type Exit, type Prices, type Replay } from "../src/reasons/replay.ts";
import type { Period } from "../src/reasons/types.ts";
import { el, OUT, play } from "./motion.ts";

type Coin = { slug: string; ticker: string; name: string; months: [string, string, number, number | null][]; prices: Prices };
type Run = { from: string; r: Replay };

const DAY = 86_400_000, PUT_IN = 1000;
/** A start this close to today has not had time to show anything. */
const LEAST_DAYS = 60;
const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const day = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const month = (d: string) => new Date(d).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const dollars = (n: number) => `$${Math.round(n).toLocaleString("en")}`;
const price = (n: number) => `$${n >= 1 ? n.toFixed(2) : n.toPrecision(3)}`;
const worth = (x: Exit) => PUT_IN * (1 + x.changePct / 100);

const periodsOf = (c: Coin): Period[] => c.months.map(([end, knownOn, usd, growth]) => ({ end, knownOn, usd, ...(growth === null ? {} : { growthPct: growth }), proofUrl: `https://defillama.com/protocol/${c.slug}` }));
const reasonOf = (c: Coin) => ({
  asset: c.ticker, statement: `${c.name} keeps earning more.`, evidence: { source: "llama" as const, slug: c.slug, name: c.name, measure: "revenue" },
  test: { metric: "growthPct" as const, above: 0 }, failuresToKill: 2,
});
/** Every day a month came out on which the reason was true, so that nobody can pick only the starts that look good. */
function starts(c: Coin, stop: number): Run[] {
  const periods = periodsOf(c), end = Date.parse(c.prices.first) + (c.prices.usd.length - 1) * DAY;
  return periods.filter((p) => p.knownOn >= c.prices.first && end - Date.parse(p.knownOn) >= LEAST_DAYS * DAY)
    .flatMap((p) => {
      const r = replay(reasonOf(c), periods, c.prices, p.knownOn, stop);
      return r ? [{ from: p.knownOn, r }] : [];
    });
}
/** How often selling on the dead reason ended with more than the other two ways. */
function tally(runs: Run[]) {
  const dead = runs.filter((x) => x.r.reason);
  return { all: runs.length, dead: dead.length, hold: dead.filter((x) => x.r.reason!.changePct > x.r.hold.changePct).length, stop: dead.filter((x) => x.r.reason!.changePct > (x.r.stop ?? x.r.hold).changePct).length };
}

export function setUpReplay() {
  const view = $("replay"), coin = $<HTMLSelectElement>("replay-coin"), from = $<HTMLSelectElement>("replay-from"), stops = $("replay-stop");
  let coins: Coin[] | undefined, loading = false;
  const stop = () => Number(stops.querySelector<HTMLInputElement>(":checked")!.value);
  const chosen = () => coins!.find((c) => c.slug === coin.value)!;

  function draw() {
    const c = chosen(), run = starts(c, stop()).find((x) => x.from === from.value);
    if (!run) return;
    const { r } = run, best = Math.max(PUT_IN, ...[r.reason, r.stop, r.hold].map((x) => (x ? worth(x) : 0)));
    const row = (name: string, x: Exit | undefined, when: string, kind: string) => {
      const value = x ? worth(x) : worth(r.hold), bar = el("i");
      bar.style.width = `${(value / best) * 100}%`;
      const li = el("li", { className: kind }, [el("b", { text: name }), el("strong", { text: dollars(value) }), el("div", { className: "money" }, [bar]), el("span", { text: when })]);
      play(bar, [{ transform: "scaleX(0)" }, { transform: "none" }], { duration: 520, easing: OUT });
      return li;
    };
    $("replay-results").replaceChildren(
      row("Sell when the reason dies", r.reason, r.reason ? `Sold on ${day(r.reason.day)} at ${price(r.reason.price)}` : "The reason never died, so nothing was sold", "by-reason"),
      row(`Sell when the price is ${stop()}% lower`, r.stop, r.stop ? `Sold on ${day(r.stop.day)} at ${price(r.stop.price)}` : "The price never fell that far, so nothing was sold", "by-price"),
      row("Never sell", r.hold, `Worth this on ${day(r.hold.day)}, at ${price(r.hold.price)}`, "by-hold"),
    );
    // The months in between, so that anyone can see why the reason died.
    const periods = periodsOf(c), last = r.reason?.died ?? "9999", first = periods.findLastIndex((p) => p.knownOn <= r.start.day);
    let misses = 0;
    $("replay-months").replaceChildren(...periods.slice(first).filter((p) => p.knownOn <= last).map((p) => {
      misses = (p.growthPct ?? 0) > 0 ? 0 : misses + 1;
      const li = el("li", {}, [el("b", { text: month(p.end) }), el("span", { text: `${(p.growthPct ?? 0) > 0 ? "+" : ""}${Math.round(p.growthPct ?? 0)}%` })]);
      li.dataset["status"] = misses === 0 ? "ALIVE" : misses === 1 ? "WEAKENED" : "DEAD";
      li.append(el("span", { text: misses === 0 ? ", still true" : misses === 1 ? ", first miss" : ", second miss in a row: the reason is dead", className: "hidden" }));
      return li;
    }));
    $("replay-why").textContent = r.reason ? `${c.name} earned less than in the three months before, two months in a row. The second number came out on ${day(r.reason.died)}. The sale is one day later.` : `${c.name} has not missed two months in a row since then.`;
    $<HTMLAnchorElement>("replay-source").href = periods[0]!.proofUrl;
    chart(c, r);
    count(c);
  }

  function chart(c: Coin, r: Replay) {
    const W = 900, H = 260, PAD = 26, i0 = Math.round((Date.parse(r.start.day) - Date.parse(c.prices.first)) / DAY), part = c.prices.usd.slice(i0);
    const real = part.filter((x) => x !== null), low = Math.min(...real), high = Math.max(...real);
    const x = (d: string) => ((Date.parse(d) - Date.parse(r.start.day)) / DAY / (part.length - 1)) * W, y = (p: number) => PAD + (1 - (p - low) / (high - low || 1)) * (H - 2 * PAD);
    let path = "";
    part.forEach((p, i) => p && (path += `${path ? "L" : "M"}${((i / (part.length - 1)) * W).toFixed(1)} ${y(p).toFixed(1)}`));
    const svg = $<SVGSVGElement>("replay-chart"), make = (tag: string, set: Record<string, string | number>) => {
      const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [k, v] of Object.entries(set)) n.setAttribute(k, String(v));
      return n;
    };
    const line = make("path", { d: path, class: "line", pathLength: 1 });
    const dot = (e: { day: string; price: number }, kind: string) => [make("line", { x1: x(e.day), x2: x(e.day), y1: 0, y2: H, class: `at ${kind}` }), make("circle", { cx: x(e.day), cy: y(e.price), r: 9, class: `at ${kind}` })];
    svg.replaceChildren(line, ...dot(r.start, "start"), ...(r.stop ? dot(r.stop, "by-price") : []), ...(r.reason ? dot(r.reason, "by-reason") : []));
    svg.setAttribute("aria-label", `Price of ${c.ticker} from ${day(r.start.day)} to ${day(r.hold.day)}: from ${price(r.start.price)} to ${price(r.hold.price)}. Lowest ${price(low)}, highest ${price(high)}.`);
    play(line, [{ strokeDasharray: "1 1", strokeDashoffset: 1 }, { strokeDasharray: "1 1", strokeDashoffset: 0 }], { duration: 900 });
  }

  function count(c: Coin) {
    const mine = tally(starts(c, stop())), all = tally(coins!.flatMap((x) => starts(x, stop()))), times = (n: number, of: number) => `${n} of ${of}`;
    $("replay-count").textContent = `We ran every start for all ${coins!.length} coins: ${all.all} in total, and the reason died in ${all.dead}. In those, selling on the dead reason ended with more than never selling in ${times(all.hold, all.dead)}, and with more than the ${stop()}% price stop in ${times(all.stop, all.dead)}.`
      + (mine.dead ? ` For ${c.ticker} alone: ${times(mine.hold, mine.dead)} and ${times(mine.stop, mine.dead)}.` : "");
  }

  /** Keeps the chosen day when the new coin has it too. */
  function fillStarts() {
    const list = starts(chosen(), stop()), was = from.value;
    from.replaceChildren(...list.map((x) => new Option(day(x.from), x.from)));
    // The first view is the oldest start and not the one that looks best.
    from.value = list.some((x) => x.from === was) ? was : list[0]!.from;
    draw();
  }

  async function load() {
    if (coins || loading) return;
    loading = true;
    try {
      const res = await fetch("/replay.json");
      if (!res.ok) throw new Error(String(res.status));
      coins = ((await res.json()) as Coin[]).filter((c) => starts(c, 20).length);
      if (!coins.length) throw new Error("empty");
      coin.replaceChildren(...[...coins].sort((a, b) => a.ticker.localeCompare(b.ticker)).map((c) => new Option(`${c.ticker}, ${c.name}`, c.slug)));
      // They come in order of what they earn, so the first one is not our pick either.
      coin.value = coins[0]!.slug;
      $("replay-body").hidden = false;
      $("replay-note").textContent = "";
      fillStarts();
    } catch {
      coins = undefined;
      $("replay-note").textContent = "The past prices did not load. Reload the page to try again.";
    }
    loading = false;
  }
  coin.addEventListener("change", fillStarts);
  from.addEventListener("change", draw);
  stops.addEventListener("change", draw);
  // The data is only needed by people who open this view.
  new MutationObserver(() => !view.hidden && void load()).observe(view, { attributeFilter: ["hidden"] });
  if (!view.hidden) void load();
}
