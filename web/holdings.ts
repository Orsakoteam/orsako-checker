import type { Holding, Holdings } from "../src/wallet/holdings.ts";
import { beforeLastTwo, judge } from "../src/reasons/judge.ts";
import type { Period, Reason, Status, Verdict } from "../src/reasons/types.ts";
import { button, el, play, toast } from "./motion.ts";
import { changeText, periodText } from "./table.ts";
import { FIRST, LABEL, kindOf, makeReason, readable, spark, today, type Source } from "./view.ts";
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
};

/** Less than this is dust, often sent by strangers. */
const LEAST_USD = 1;
/** How many holdings are judged before the visitor asks for more. */
const STEP = 45;
/** The server takes 30 numbers at a time, and each holding asks for two. */
const AT_ONCE = 15;
const ORDER: Status[] = ["DEAD", "WEAKENED", "ALIVE", "UNKNOWN"];
const SAYS: Record<Exclude<Status, "EXPIRED">, string> = { DEAD: "missed twice in a row", WEAKENED: "missed once", ALIVE: "still growing", UNKNOWN: "no numbers yet" };

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const money = (n: number) => n.toLocaleString("en", { style: "currency", currency: "USD", maximumFractionDigits: n < 100 ? 2 : 0, minimumFractionDigits: n < 100 ? 2 : 0 });
const amount = (n: number) => n.toLocaleString("en", n < 1 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: n < 1000 ? 2 : 0 });
const idsOf = (asset: string) => FIRST[kindOf(asset)].map((m) => `${asset}|${m}`);

/** "Revenue down 35.0% on a year earlier, quarter to Sep 30". */
function saysNow(s: Source, last: Period): string {
  const { measure, source } = s.evidence, n = last.growthPct!;
  return `${measure[0]!.toUpperCase()}${measure.slice(1)} ${n < 0 ? "down" : "up"} ${changeText(Math.abs(n)).replace("+", "")} on ${source === "llama" ? "the three months before" : "a year earlier"}, ${periodText(s, last)}`;
}

/** Judges "it keeps growing" on the two newest numbers, as if the reason had been kept just before them. */
function judgeNow(ticker: string, s: Source): { reason: Reason; verdict: Verdict } {
  const reason = makeReason(ticker, s.evidence, "grow", 0);
  return { reason, verdict: judge({ ...reason, registeredOn: beforeLastTwo(s.periods, today) }, s.periods, today) };
}

export function setUpHoldings(o: Options) {
  const form = $<HTMLFormElement>("hold-form"), input = $<HTMLInputElement>("hold-address"), go = $<HTMLButtonElement>("hold-go"), mine = $<HTMLButtonElement>("hold-mine"), note = $("hold-note"), out = $("hold-out");
  let turn = 0;

  const say = (text: string, bad = false) => {
    note.textContent = text;
    note.classList.toggle("bad", bad);
  };
  const busy = (on: boolean) => {
    form.setAttribute("aria-busy", String(on));
    go.disabled = mine.disabled = on;
  };

  async function check(address: string) {
    const now = ++turn;
    out.hidden = true;
    busy(true);
    say("Reading the wallet on Robinhood Chain.");
    try {
      const res = await fetch("/api/wallet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }) });
      const body = (await res.json()) as Holdings & { error?: string };
      if (!res.ok) throw new Error(body.error);
      if (now === turn) await show(body, now);
    } catch (e) {
      if (now === turn) say((e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError) && e.message) || "The wallet could not be read. Check your connection and try again.", true);
    } finally {
      if (now === turn) busy(false);
    }
  }

  async function show({ holdings, unread }: Holdings, now: number) {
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
      say(`${failed ? `The numbers of ${failed} ${failed === 1 ? "holding" : "holdings"} did not load. Check again in a minute.` : ""}${silent}`.trim(), failed > 0);
      draw();
    }

    function draw() {
      const seen = rows.slice(0, limit), statusOf = (r: Row): Status => r.verdict?.status ?? "UNKNOWN";
      const sorted = seen.toSorted((a, b) => ORDER.indexOf(statusOf(a)) - ORDER.indexOf(statusOf(b)) || (b.holding.usd ?? 0) - (a.holding.usd ?? 0));
      const worth = (list: Row[]) => list.reduce((sum, r) => sum + (r.holding.usd ?? 0), 0);
      const judged = seen.filter((r) => statusOf(r) !== "UNKNOWN"), all = worth(judged), good = judged.filter((r) => statusOf(r) === "ALIVE");
      const parts: HTMLElement[] = [];
      if (judged.length) {
        parts.push(el("h2", { className: "hold-sum", text: all > 0 ? `${money(worth(good))} of ${money(all)} still stands on growing numbers.` : `${good.length} of ${judged.length} still have growing numbers.` }));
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
      const free = judged.filter((r) => !o.kept(r.asset));
      if (sorted.length) parts.push(
        el("div", { className: "hold-head" }, [el("h2", { text: "Is each one still earning more?" }), ...(free.length > 1 ? [button(`Keep all ${free.length} reasons`, "quiet", () => keepAll(free))] : [])]),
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
      const said = s && last?.growthPct !== undefined ? saysNow(s, last) : s ? "Its newest number has nothing to be compared with yet." : "We have no numbers for this one yet.";
      const has = o.kept(r.asset), save = reason && s && status !== "UNKNOWN" ? [has ? el("span", { className: "hold-kept", text: "Reason kept" }) : button("Keep this reason", "quiet", () => keepAll([r]))] : [];
      const li = el("li", {}, [
        el("div", { className: "hold-who" }, [el("b", { text: h.symbol }), el("span", { text: h.name })]),
        el("div", { className: "hold-worth" }, [el("b", { text: h.usd === undefined ? "No price" : money(h.usd) }), el("span", { text: `${amount(h.amount)}${stock ? (h.amount === 1 ? " share" : " shares") : ""}` })]),
        el("div", { className: "hold-says" }, [tag, el("span", { text: said })]),
        ...(reason && s ? [spark(reason, s.periods)] : []),
        el("div", { className: "hold-tools" }, [...save, button("Change the reason", "quiet", () => o.change(r.asset))]),
      ]);
      li.dataset["status"] = status;
      return li;
    }

    function keepAll(list: Row[]) {
      const troubles = list.map((r) => o.keep(r.reason!, r.source!.id)).filter(Boolean);
      draw();
      toast(troubles[0] ?? (list.length === 1 ? "Reason kept. It counts from today." : `${list.length} reasons kept. They count from today.`));
    }

    /** What cannot be judged, with the reason for that. */
    function rest(): HTMLElement {
      const why = (h: Holding) => (h.kind === "dollar" ? "Made to stay at one dollar" : h.kind === "fund" ? "A fund has no revenue of its own" : h.kind === "stock" ? "Publishes no numbers that we can read" : `${h.name}, a coin with no revenue that we can read`);
      const items = others.map((h) => el("li", {}, [el("b", { text: h.symbol }), el("span", { text: h.usd === undefined ? "No price" : money(h.usd) }), el("small", { text: why(h) })]));
      return el("details", { className: "hold-rest" }, [el("summary", { text: `${others.length} we cannot judge` }), el("ul", {}, items)]);
    }

    if (rows.length) await numbers();
    else {
      say(`Nothing in this wallet has revenue that we can read.${silent}`);
      draw();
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
}
