import type { Holding, Holdings } from "../src/wallet/holdings.ts";
import type { Followed } from "../src/notify/news.ts";
import { amountText, beforeLastTwo, judge } from "../src/reasons/judge.ts";
import type { Period, Reason, Status, Verdict } from "../src/reasons/types.ts";
import { changes, remember, type Change, type Seen } from "../src/wallet/watch.ts";
import { button, el, play, toast } from "./motion.ts";
import { changeText, periodText } from "./table.ts";
import { FIRST, firstRule, LABEL, MEASURES, kindOf, longDay, makeReason, readable, spark, today, type Source } from "./view.ts";
import { openWallet, walletError } from "./wallet.ts";

type Row = { holding: Holding; asset: string; source: Source | undefined; reason?: Reason; verdict?: Verdict };
type Options = {
  /** A number we already have, by its catalog id. */
  find: (id: string) => Source | undefined;
  /** Gets numbers from the server. After it, `find` knows them. */
  ask: (ids: string[]) => Promise<void>;
  /** Keeps a reason and returns a message when that did not work. */
  keep: (reason: Reason, sourceId: string) => string;
  kept: (asset: string) => boolean;
  change: (asset: string) => void;
  /** Opens "Check a token" for a coin. */
  scan: (address: string) => void;
  messages: { state: () => "on" | "off" | "unable"; turnOn: () => Promise<void>; update: () => void };
};
/** A watched wallet, remembered in this browser only. `news` stays until something else changes. */
type Watched = { address: string; on: string; seen: Seen; news?: { since: string; list: Change[] }; follow: Followed[] };

/** Less than this is dust, often sent by strangers. */
const LEAST_USD = 1;
/** How many holdings are judged before the visitor asks for more. */
const STEP = 45;
/** The server takes 30 numbers at a time, and each holding asks for two. */
const AT_ONCE = 15;
const ORDER: Status[] = ["DEAD", "WEAKENED", "ALIVE", "UNKNOWN"];
const SAYS: Record<Exclude<Status, "EXPIRED">, string> = { DEAD: "missed twice in a row", WEAKENED: "missed once", ALIVE: "still holds", UNKNOWN: "no numbers yet" };

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const money = (n: number) => n.toLocaleString("en", { style: "currency", currency: "USD", maximumFractionDigits: n < 100 ? 2 : 0, minimumFractionDigits: n < 100 ? 2 : 0 });
const amount = (n: number) => n.toLocaleString("en", n < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: n < 1000 ? 2 : 0 });
const idsOf = (asset: string) => FIRST[kindOf(asset)].map((m) => `${asset}|${m}`);

const STORE = "orsako-wallet";
function readWatched(): Watched | undefined {
  try {
    const w = JSON.parse(localStorage.getItem(STORE) ?? "null") as Watched | null;
    return w && /^0x[0-9a-fA-F]{40}$/.test(w.address) ? w : undefined;
  } catch {
    return undefined;
  }
}
const changeSays = (c: Change) => (c.what === "status" ? `${c.symbol} was ${LABEL[c.was].toLowerCase()} and is now ${LABEL[c.is].toLowerCase()}` : c.what === "new" ? `${c.symbol} is new${c.is && c.is !== "UNKNOWN" ? `: ${LABEL[c.is].toLowerCase()}` : ""}` : `${c.symbol} is gone, or worth less than ${money(LEAST_USD)}`);

/** "Revenue down 35.0% on a year earlier, quarter to Sep 30". */
function saysNow(s: Source, last: Period): string {
  const { measure, source } = s.evidence, n = last.growthPct;
  if (n === undefined) return `Pool money ${amountText(s.evidence, last.usd)}, ${periodText(s, last)}`;
  return `${measure[0]!.toUpperCase()}${measure.slice(1)} ${n < 0 ? "down" : "up"} ${changeText(Math.abs(n)).replace("+", "")} on ${source === "pool" ? "the 30 days before" : source === "llama" ? "the three months before" : "a year earlier"}, ${periodText(s, last)}`;
}

/** Judges the first reason for an asset on the two newest numbers, as if the reason had been kept just before them. */
function judgeNow(ticker: string, s: Source): { reason: Reason; verdict: Verdict } {
  const { rule, amount } = firstRule(s), reason = makeReason(ticker, s.evidence, rule, amount);
  // In its first week a coin is held against an amount, and that needs no comparison.
  if (rule === "usd") {
    const from = s.periods.filter((p) => p.knownOn <= today).at(-2)?.knownOn ?? today;
    return { reason, verdict: judge({ ...reason, registeredOn: from }, s.periods, today) };
  }
  return { reason, verdict: judge({ ...reason, registeredOn: beforeLastTwo(s.periods, today) }, s.periods, today) };
}

export function setUpHoldings(o: Options) {
  const form = $<HTMLFormElement>("hold-form"), input = $<HTMLInputElement>("hold-address"), go = $<HTMLButtonElement>("hold-go"), mine = $<HTMLButtonElement>("hold-mine"), note = $("hold-note"), out = $("hold-out");
  let turn = 0, watched = readWatched(), judged = false;

  /** False when the browser refuses to store anything. */
  function saveWatched(): boolean {
    try {
      if (watched) localStorage.setItem(STORE, JSON.stringify(watched));
      else localStorage.removeItem(STORE);
      return true;
    } catch {
      return false;
    }
  }

  const say = (text: string, bad = false) => {
    note.textContent = text;
    note.classList.toggle("bad", bad);
  };
  const busy = (on: boolean) => {
    form.setAttribute("aria-busy", String(on));
    go.disabled = mine.disabled = on;
  };

  async function check(address: string, quiet = false) {
    const now = ++turn;
    out.hidden = true;
    busy(true);
    say("Reading the wallet on Robinhood Chain.");
    try {
      const res = await fetch("/api/wallet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }) });
      const body = (await res.json()) as Holdings & { error?: string };
      if (!res.ok) throw new Error(body.error);
      if (now === turn) await show(address, body, now, quiet);
    } catch (e) {
      if (now === turn) say((e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError) && e.message) || "The wallet could not be read. Check your connection and try again.", true);
    } finally {
      if (now === turn) busy(false);
    }
  }

  async function show(address: string, { holdings, unread }: Holdings, now: number, quiet: boolean) {
    const silent = unread ? ` ${unread} ${unread === 1 ? "token" : "tokens"} did not answer, so this list may not be complete.` : "";
    const real = holdings.filter((h) => h.usd === undefined || h.usd >= LEAST_USD), dust = holdings.length - real.length;
    if (!real.length) {
      say(`${dust ? "This wallet holds only tiny amounts" : "This wallet holds nothing that we know"} on Robinhood Chain. Shares in a normal Robinhood account are not on the chain, so we cannot see them here.${silent}`);
      return;
    }
    const checkable = real.filter((h) => h.asset !== null), others = real.filter((h) => h.asset === null);
    const rows: Row[] = checkable.map((holding) => ({ holding, asset: holding.asset!, source: undefined }));
    let limit = STEP;

    async function numbers() {
      const part = rows.slice(limit - STEP, limit), missing = part.filter((r) => !readable(idsOf(r.asset).map(o.find).filter((s) => s !== undefined)));
      let failed = 0;
      say(missing.length ? `Reading the newest numbers of ${missing.length} ${missing.length === 1 ? "holding" : "holdings"}. This can take half a minute.` : "");
      const groups: Row[][] = [];
      for (let i = 0; i < missing.length; i += AT_ONCE) groups.push(missing.slice(i, i + AT_ONCE));
      await Promise.all(groups.map((g) => o.ask(g.flatMap((r) => idsOf(r.asset))).catch(() => void (failed += g.length))));
      if (now !== turn) return;
      for (const r of part) {
        r.source = readable(idsOf(r.asset).map(o.find).filter((s) => s !== undefined));
        if (r.source) Object.assign(r, judgeNow(r.holding.symbol, r.source));
      }
      look();
      say(`${failed ? `The numbers of ${failed} ${failed === 1 ? "holding" : "holdings"} did not load. Check again in a minute.` : ""}${silent}`.trim(), failed > 0);
      paint();
    }

    const mineIs = () => watched?.address.toLowerCase() === address.toLowerCase();
    const seenNow = (): Seen => Object.fromEntries([...rows.map((r) => [r.holding.address, { symbol: r.holding.symbol, ...(r.verdict ? { status: r.verdict.status } : {}) }] as const), ...others.map((h) => [h.address, { symbol: h.symbol }] as const)]);
    /** What the messages follow: holdings that can still change, the most valuable first. */
    const toFollow = (): Followed[] => rows.flatMap((r) => (r.reason && r.verdict && r.source && r.verdict.status !== "DEAD" && r.verdict.status !== "EXPIRED"
      ? [{ id: `${r.asset}|${Object.entries(MEASURES[kindOf(r.asset)]).find(([, name]) => name === r.source!.evidence.measure)?.[0]}`, reason: r.reason, status: r.verdict.status, end: r.source.periods.at(-1)!.end, wallet: true as const }] : []));

    /** Compares a watched wallet with the last look, and remembers this one. */
    function look() {
      if (!watched || !mineIs()) return;
      const now = seenNow(), list = changes(watched.seen, now, unread === 0);
      watched = { ...watched, on: today, seen: remember(watched.seen, now, unread === 0), follow: toFollow(), ...(list.length ? { news: { since: watched.on, list } } : {}) };
      judged = true;
      saveWatched();
      o.messages.update();
      if (quiet && list.length) toast(list.length === 1 ? `In your wallet: ${changeSays(list[0]!)}.` : `${list.length} things changed in your wallet.`);
      quiet = false;
    }

    function watch() {
      watched = { address, on: today, seen: seenNow(), follow: toFollow() };
      judged = true;
      const kept = saveWatched();
      o.messages.update();
      paint();
      toast(kept ? "We look at this wallet again when you open Orsako." : "This browser does not allow saving, so we forget the wallet when you close the page.");
    }
    function unwatch() {
      watched = undefined;
      saveWatched();
      o.messages.update();
      paint();
      toast("This browser has forgotten the wallet.");
    }

    function watchBox(): HTMLElement {
      if (!watched || !mineIs()) return el("div", { className: "hold-watch" }, [
        el("div", {}, [el("h2", { text: "Hear when one of these changes" }), el("p", { text: "We look again when you open Orsako, and show what changed. Only this browser remembers the address." })]),
        button("Watch this wallet", "main", watch),
      ]);
      const { news } = watched, state = o.messages.state();
      return el("div", { className: "hold-watch" }, [
        el("div", {}, [
          el("h2", { text: news ? `Changed since ${longDay(news.since)}` : "You watch this wallet" }),
          news ? el("ul", {}, news.list.slice(0, 8).map((c) => el("li", { text: changeSays(c) }))) : el("p", { text: "Nothing has changed since you started." }),
          ...(news && news.list.length > 8 ? [el("p", { text: `And ${news.list.length - 8} more.` })] : []),
          ...(state === "on" ? [el("p", { className: "fine", text: "Messages are on. A token that you buy later is followed after you open Orsako once." })] : []),
        ]),
        el("div", { className: "hold-watch-tools" }, [
          ...(state === "off" ? [button("Send me messages", "main", () => void o.messages.turnOn().then(() => now === turn && paint()))] : []),
          button("Stop watching", "quiet", unwatch),
        ]),
      ]);
    }

    function paint() {
      const seen = rows.slice(0, limit), statusOf = (r: Row): Status => r.verdict?.status ?? "UNKNOWN";
      const sorted = seen.toSorted((a, b) => ORDER.indexOf(statusOf(a)) - ORDER.indexOf(statusOf(b)) || (b.holding.usd ?? 0) - (a.holding.usd ?? 0));
      const worth = (list: Row[]) => list.reduce((sum, r) => sum + (r.holding.usd ?? 0), 0);
      const judged = seen.filter((r) => statusOf(r) !== "UNKNOWN"), all = worth(judged), good = judged.filter((r) => statusOf(r) === "ALIVE");
      const parts: HTMLElement[] = [];
      if (judged.length) {
        parts.push(el("h2", { className: "hold-sum", text: all > 0 ? `${money(worth(good))} of ${money(all)} still has a reason that holds.` : `${good.length} of ${judged.length} still have a reason that holds.` }));
        const groups = ORDER.map((status) => ({ status, list: judged.filter((r) => statusOf(r) === status) })).filter((g) => g.list.length);
        if (all > 0) parts.push(el("div", { className: "hold-share" }, groups.map((g) => {
          const piece = el("i");
          piece.dataset["status"] = g.status;
          piece.style.flexGrow = String(worth(g.list) / all);
          return piece;
        })));
        parts.push(el("ul", { className: "hold-key" }, groups.map((g) => {
          const li = el("li", {}, [el("i"), el("b", { text: `${g.list.length} ${LABEL[g.status].toLowerCase()}` }), el("span", { text: SAYS[g.status as keyof typeof SAYS] })]);
          li.dataset["status"] = g.status;
          return li;
        })));
      }
      parts.push(watchBox());
      const free = judged.filter((r) => !o.kept(r.asset));
      if (sorted.length) parts.push(
        el("div", { className: "hold-head" }, [el("h2", { text: "Does each reason still hold?" }), ...(free.length > 1 ? [button(`Keep all ${free.length} reasons`, "quiet", () => keepAll(free))] : [])]),
        el("ol", { className: "hold-list" }, sorted.map(line)),
      );
      if (rows.length > limit) parts.push(button(`Check the next ${Math.min(STEP, rows.length - limit)}`, "quiet", () => {
        limit += STEP;
        busy(true);
        void numbers().finally(() => now === turn && busy(false));
      }));
      if (others.length) parts.push(rest());
      if (dust) parts.push(el("p", { className: "fine", text: `${dust} more ${dust === 1 ? "token is" : "tokens are"} worth less than ${money(LEAST_USD)} each and left out.` }));
      const first = out.hidden;
      out.replaceChildren(...parts);
      out.hidden = false;
      if (first) play(out, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 320 });
    }

    function line(r: Row): HTMLElement {
      const { holding: h, source: s, reason, verdict } = r, status = verdict?.status ?? "UNKNOWN", last = verdict?.period, stock = h.kind === "stock";
      const tag = el("span", { className: "mark", text: LABEL[status] });
      tag.dataset["status"] = status;
      const said = s && last && (last.growthPct !== undefined || s.evidence.source === "pool") ? saysNow(s, last) : s ? "Its newest number has nothing to be compared with yet." : "We have no numbers for this one yet.";
      const has = o.kept(r.asset), save = reason && s && status !== "UNKNOWN" ? [has ? el("span", { className: "hold-kept", text: "Reason kept" }) : button("Keep this reason", "quiet", () => keepAll([r]))] : [];
      const li = el("li", {}, [
        el("div", { className: "hold-who" }, [el("b", { text: h.symbol }), el("span", { text: h.name })]),
        el("div", { className: "hold-worth" }, [el("b", { text: h.usd === undefined ? "No price" : money(h.usd) }), el("span", { text: `${amount(h.amount)}${stock ? (h.amount === 1 ? " share" : " shares") : ""}` })]),
        el("div", { className: "hold-says" }, [tag, el("span", { text: said })]),
        ...(reason && s ? [spark(reason, s.periods)] : []),
        el("div", { className: "hold-tools" }, [...save, button("Change the reason", "quiet", () => o.change(r.asset)), ...(h.kind === "coin" && r.asset.startsWith("coin:") ? [button("Can I sell it?", "quiet", () => o.scan(h.address))] : [])]),
      ]);
      li.dataset["status"] = status;
      return li;
    }

    function keepAll(list: Row[]) {
      const troubles = list.map((r) => o.keep(r.reason!, r.source!.id)).filter(Boolean);
      paint();
      toast(troubles[0] ?? (list.length === 1 ? "Reason kept. It counts from today." : `${list.length} reasons kept. They count from today.`));
    }

    /** What cannot be judged, with the reason for that. */
    function rest(): HTMLElement {
      const why = (h: Holding) => (h.kind === "dollar" ? "Made to stay at one dollar" : h.kind === "fund" ? "A fund has no revenue of its own" : h.kind === "stock" ? "Publishes no numbers that we can read" : `${h.name}, no revenue and little money in its pools`);
      const items = others.map((h) => el("li", {}, [el("b", { text: h.symbol }), el("span", { text: h.usd === undefined ? "No price" : money(h.usd) }), el("small", {}, [document.createTextNode(why(h)), ...(h.kind === "coin" ? [button("Can I sell it?", "quiet", () => o.scan(h.address))] : [])])]));
      return el("details", { className: "hold-rest" }, [el("summary", { text: `${others.length} we cannot judge` }), el("ul", {}, items)]);
    }

    if (rows.length) await numbers();
    else {
      say(`Nothing in this wallet has numbers that we can read.${silent}`);
      look();
      paint();
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const address = input.value.trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      say(address ? "That is not a wallet address. It starts with 0x and has 42 characters." : "Paste a wallet address first.", true);
      input.focus();
      return;
    }
    void check(address);
  });
  mine.addEventListener("click", () => {
    openWallet().then(({ from }) => {
      input.value = from;
      return check(from);
    }, (e: unknown) => say(walletError(e), true));
  });
  go.disabled = mine.disabled = false;
  if (watched) {
    input.value = watched.address;
    // Once a day when the app opens, and otherwise when somebody comes to look.
    const again = () => turn === 0 && watched && void check(watched.address, true);
    if (watched.on !== today) again();
    else new IntersectionObserver((seen, eye) => {
      if (!seen.some((s) => s.isIntersecting)) return;
      eye.disconnect();
      again();
    }).observe(form);
  }

  return {
    /** For the messages. Holdings whose reason is already kept are left out, so nobody hears the same thing twice. */
    follow(kept: (string | undefined)[]): { list: Followed[]; later: string[] } {
      const all = (watched?.follow ?? []).filter((f) => !kept.includes(f.id.split("|")[0]));
      return judged ? { list: all, later: [] } : { list: [], later: all.map((f) => f.id) };
    },
  };
}
