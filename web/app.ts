import { amountText, currencyOf, judge, nextOn, per } from "../src/reasons/judge.ts";
import { context } from "../src/reasons/context.ts";
import type { Answer, Check, Said } from "../src/chat/answer.ts";
import type { Unit } from "../src/chat/formula.ts";
import type { Evidence, Period, Reason, Status, Verdict } from "../src/reasons/types.ts";
import { button, calm, chips, copyable, el, flip, menu, moveMarker, once, play, toast, type Choice } from "./motion.ts";
import { makeRope } from "./rope.ts";
import { setUpHolder } from "./holder.ts";
import { setUpBoard } from "./board.ts";
import { setUpHoldings } from "./holdings.ts";
import { setUpRent } from "./rent.ts";
import { setUpReplay } from "./replay.ts";
import { setUpScan } from "./scan.ts";
import { setUpWallet } from "./wallet.ts";
import { assetById, assetByTicker, assetCount, hitParts, loadAssets, rank, type Asset } from "./find.ts";
import { arrive } from "./arrive.ts";
import { setUpNotify, type Wanted } from "./notify.ts";
import { changeText, periodText, setUpTable, type Row } from "./table.ts";
import { FIRST, firstRule, LABEL, MEASURES, RULES, RULES_MANY, about, catalogId, comparedWith, firstLimit, holds, kindOf, longDay, makePaint, makeReason, measured, readable, ropeView, ruleOf, says, show, sourceOf, spark, today, unitOf, type Data, type Rule, type Source } from "./view.ts";

/** The number on the day a reason was kept. Sources correct old numbers later, and then both are shown. */
type Snap = Period & { day: string; status: Status };
type Kept = { reason: Reason; sourceId: string; seen: Status; snap?: Snap };
/** What the sentence at the top says now. `amount` is in percent or in whole dollars. */
type Draft = { asset: Asset; sourceId: string | undefined; rule: Rule; amount: number; since: string };

const STORE = "orsako.reasons.v1";
const day = (d: Date) => d.toISOString().slice(0, 10);
const monthsAgo = (n: number) => {
  // Stay inside the target month: 31 August minus six months is the end of February, not 3 March.
  const d = new Date(), date = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  d.setUTCDate(Math.min(date, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return day(d);
};
const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;

/** Stored data can be damaged or come from an older version, so only complete entries are used. */
function isKept(x: unknown): x is Kept {
  const k = x as Partial<Kept> | null;
  const r = k?.reason;
  return typeof k?.sourceId === "string" && typeof k.seen === "string" && k.seen in LABEL &&
    typeof r?.statement === "string" && typeof r.registeredOn === "string" && typeof r.expiresOn === "string" &&
    typeof r.failuresToKill === "number" && typeof r.test?.above === "number" && typeof r.evidence?.name === "string";
}

function readKept(): Kept[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    return Array.isArray(list) ? list.filter(isKept) : [];
  } catch {
    return [];
  }
}

function link(href: string, text: string): HTMLElement {
  const a = el("a", { text });
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

const mark = (s: Status) => {
  const m = el("span", { text: LABEL[s], className: "mark" });
  m.dataset["status"] = s;
  return m;
};

function numbersTable(reason: Reason, periods: Period[]): HTMLElement {
  const rows = periods.slice(-8).reverse().map((p) => {
    const n = measured(reason, p);
    return el("tr", {}, [
      el("td", { text: p.end }),
      el("td", { text: show(reason, p), className: "number" }),
      el("td", { text: n === undefined ? "" : n > reason.test.above ? "met" : "missed" }),
      el("td", {}, [link(p.proofUrl, { sec: "SEC filing", llama: "DefiLlama", twse: "Taiwan exchange", akash: "Akash data", pool: "The pool" }[reason.evidence.source])]),
    ]);
  });
  const head = el("tr", {}, [el("th", { text: "Period ending" }), el("th", { text: "Number", className: "number" }), el("th", { text: "Condition" }), el("th", { text: "Proof" })]);
  return el("details", {}, [el("summary", { text: "See the numbers and their sources" }), el("div", { className: "scroll" }, [el("table", {}, [el("thead", {}, [head]), el("tbody", {}, rows)])])]);
}

const valueText = (v: number, unit: Unit, e: Evidence) =>
  unit === "usd" ? amountText(e, v) : unit === "percent" ? `${v.toFixed(1)}%` : unit === "yesno" ? (v ? "yes" : "no") : v.toFixed(2);

/** Opens the check for one asset. Until the numbers have loaded, the address does the same work. */
let openAsset = (id: string) => {
  history.replaceState(null, "", `#asset=${id}`);
  openView("check", false);
};
function start(data: Data) {
  const byId = new Map<string, Source>(), alias = new Map<string, string>();
  const add = (s: Source) => {
    byId.set(s.id, s);
    const id = catalogId(s.evidence);
    if (id && !alias.has(id)) alias.set(id, s.id);
  };
  data.sources.forEach(add);
  const findSource = (id: string) => byId.get(id) ?? byId.get(alias.get(id) ?? "");
  const assetOf = (ticker: string, e: Evidence): Asset => (e.source === "akash" ? assetByTicker(ticker) : undefined) ?? ({ id: e.source === "akash" ? "" : catalogId(e)?.split("|")[0] ?? "", ticker, name: e.name, onRobinhood: false });
  /** Our watched list ties NVDA to Microsoft's spending, so an asset's own id comes from a reason about itself. */
  const home = new Map<string, Asset>();
  for (const r of data.watched) if (r.evidence.measure === "revenue" && !home.has(r.asset)) home.set(r.asset, assetOf(r.asset, r.evidence));

  /** Returns the first of these numbers that can be judged. Our own list is answered without asking the server. */
  async function load(ids: string[]): Promise<Source | undefined> {
    const found = () => ids.map(findSource).filter((s) => s !== undefined), have = found();
    if (have.length === ids.length || have[0]?.periods.at(-1)?.growthPct !== undefined) return readable(have);
    await ask(ids);
    return readable(found());
  }
  async function ask(ids: string[]): Promise<void> {
    const res = await fetch("/api/numbers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
    const body = (await res.json()) as { sources?: Source[]; error?: string };
    if (!res.ok) throw new Error(body.error);
    body.sources!.forEach(add);
  }
  const trouble = (e: unknown) => (e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError) && e.message) || "The numbers did not load. Check your connection and try again.";

  // ---- The sentence and the rope ----
  const stage = $("check"), value = $<HTMLInputElement>("value"), tip = $("tip"), wash = $("wash");
  const first = data.watched.find((r) => r.asset === "AAVE") ?? data.watched[0]!;
  let draft: Draft = { asset: home.get(first.asset) ?? assetOf(first.asset, first.evidence), sourceId: byId.has(idOf(first)) ? idOf(first) : data.sources[0]!.id, rule: ruleOf(first.test), amount: Math.abs(first.test.above), since: today };
  const unitFor = (d: Pick<Draft, "rule" | "amount" | "sourceId">) => unitOf(d.rule, d.amount, byId.get(d.sourceId ?? ""));
  let unit = unitFor(draft);

  function idOf(r: Reason): string {
    return sourceOf(data, r)?.id ?? "";
  }

  const rope = makeRope($<SVGSVGElement>("rope"), {
    peg(p, x, y) {
      tip.hidden = !p;
      if (!p) return;
      tip.replaceChildren(el("b", { text: p.text }), el("span", { text: `${p.end}${p.met === undefined ? "" : p.met ? ", met" : ", missed"}${p.counted ? "" : ", before your reason"}` }));
      const most = tip.parentElement!.clientWidth - tip.offsetWidth - 4;
      tip.style.left = `${Math.max(4, Math.min(x - tip.offsetWidth / 2, most))}px`;
      tip.style.top = `${y - tip.offsetHeight - 16 < 0 ? y + 18 : y - tip.offsetHeight - 16}px`;
    },
    limit(v) {
      if (draft.rule === "usd") {
        const size = Math.max(v, 0), step = size ? 10 ** (Math.floor(Math.log10(size)) - 1) : 1;
        draft = { ...draft, amount: Math.round(size / step) * step };
        unit = unitFor(draft);
      } else {
        const n = Math.round(v);
        draft = { ...draft, rule: n < 0 ? "fall" : "grow", amount: Math.abs(n) };
      }
      render();
    },
  });

  const source = () => (draft.sourceId === undefined ? undefined : byId.get(draft.sourceId));
  const reason = (): Reason | undefined => {
    const s = source();
    return s && Number.isFinite(draft.amount) ? makeReason(draft.asset.ticker, s.evidence, draft.rule, draft.amount, draft.since, holds(draft.asset.id)) : undefined;
  };
  const isOwn = (s: Source) => (draft.asset.id !== "" && catalogId(s.evidence)?.startsWith(`${draft.asset.id}|`)) || s.id.startsWith(`${draft.asset.id}|`);
  const round = (n: number) => String(Number(n.toPrecision(4)));

  const paint = makePaint(stage, wash, rope.tagBox, (status) => (document.body.dataset["status"] = status));

  function say(v: Verdict, word = LABEL[v.status]) {
    const w = $("word"), why = v.status === "DEAD" ? `${v.why} It missed twice in a row, so it stays dead.` : v.why;
    if (w.textContent !== word) {
      w.textContent = word;
      w.dataset["status"] = v.status;
      play(w, [{ opacity: 0, transform: "translateY(0.35em)" }, { opacity: 1, transform: "none" }], { duration: 420 });
    }
    if ($("why").textContent !== why) $("why").textContent = why;
  }

  function render(typing = false) {
    const s = source(), r = reason(), usd = draft.rule === "usd";
    const gpus = s?.evidence.source === "akash" ? s.evidence.unit : undefined;
    $("verb").textContent = holds(draft.asset.id);
    $("asset").textContent = draft.asset.ticker;
    $("measure").textContent = !s ? "its numbers" : isOwn(s) && !gpus ? `its ${s.evidence.measure}` : about(s.evidence);
    $("rule").textContent = (s && says(s.evidence.measure, "one", "many").endsWith("many") ? RULES_MANY : RULES)[draft.rule];
    $("unit").textContent = usd ? (gpus === "hour" ? "an hour" : gpus ? "GPUs" : unit === 1e3 ? "thousand" : unit === 1e9 ? "billion" : "million") : "%";
    $("dollar").hidden = !usd || gpus === "gpus";
    if (!typing) value.value = Number.isFinite(draft.amount) ? round(draft.amount / (usd ? unit : 1)) : "";
    $("mirror").textContent = value.value || "0";
    $("since").textContent = draft.since === today ? "today" : longDay(draft.since);
    $("keep").toggleAttribute("disabled", !r);
    const open = $("numbers").querySelector("details")?.open ?? true;
    if (!s) return;

    const span = per(s.evidence), growth = comparedWith(s.evidence);
    $("basis").textContent = usd ? (gpus ? "The average over each week." : span === "day" ? "Read once a day." : `Counted per ${span}.`) : growth;
    const card = s.evidence.source === "akash" ? s.evidence.gpu : undefined;
    $("need-gpu").hidden = !card;
    $("to-rent").textContent = !card || card === "all" ? "Need a GPU? Compare rents and rent one" : `Need one? Compare rents for the ${draft.asset.ticker} and rent it`;
    $("to-rent").dataset["gpu"] = card ?? "";
    const v: Verdict = r ? judge(r, s.periods, today) : { status: "UNKNOWN", why: "Write an amount of zero or more." };
    say(v);
    $("hand-over").toggleAttribute("disabled", !r || v.status === "DEAD");
    for (const m of $("meanings").children) m.setAttribute("aria-current", String((m as HTMLElement).dataset["status"] === v.status));
    paint(v.status);

    rope.set(ropeView({ test: r?.test ?? { metric: usd ? "usd" : "growthPct", above: 0 }, since: draft.since, ticker: draft.asset.ticker, valid: r !== undefined }, s, v.status, today, innerWidth < 640 ? 7 : 12));
    $("rope-label").textContent = `${r?.statement ?? ""} Status: ${LABEL[v.status]}. The numbers are in the table below.`;
    showFacts(s, v);
    if (r) {
      const table = numbersTable(r, s.periods) as HTMLDetailsElement;
      table.open = open;
      $("numbers").replaceChildren(table);
    }
  }

  /** What someone wants to know next: how close it is, how many misses, and when to look again. */
  function showFacts(s: Source, v: Verdict) {
    const usd = draft.rule === "usd", limit = draft.rule === "fall" ? -draft.amount : draft.amount, last = s.periods.at(-1), next = nextOn(s.evidence, s.periods);
    const fact = (name: string, value: string, more: string) => el("div", {}, [el("dt", { text: name }), el("dd", {}, [el("b", { text: value }), el("span", { text: more })])]);
    const list: HTMLElement[] = [];
    if (last) list.push(fact("Newest number", amountText(s.evidence, last.usd), `${periodText(s, last)}${last.growthPct === undefined ? "" : `, ${changeText(last.growthPct)}`}`));
    // A dead reason stays dead, so its distance today would only confuse.
    if (v.measured !== undefined && v.status !== "DEAD" && v.status !== "EXPIRED") {
      const room = v.measured - limit;
      list.push(fact(room > 0 ? "Room above your limit" : "Short of your limit", usd ? amountText(s.evidence, Math.abs(room)) : `${Math.abs(room).toFixed(1)} points`, `Your limit is ${usd ? amountText(s.evidence, limit) : `${limit}%`}`));
    }
    const misses = { ALIVE: "0 of 2", WEAKENED: "1 of 2", DEAD: "2 of 2" }[v.status as string];
    if (misses) list.push(fact(draft.since === today ? "Misses, counted from today" : "Misses in a row", misses, v.status === "DEAD" ? "It stays dead" : "Two in a row make it dead"));
    if (next) list.push(fact("Next number", next <= today ? "Any day now" : `About ${new Date(next).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" })}`, "Our estimate from past dates"));
    $("facts").replaceChildren(...list);

    const id = draft.asset.id, box = $("others"), kind = kindOf(id);
    const all = id && id !== "gpu:all" ? Object.entries(MEASURES[kind]) : [];
    box.hidden = all.length < 2;
    box.lastElementChild!.replaceChildren(...all.map(([key, text]) => {
      const b = button(text[0]!.toUpperCase() + text.slice(1), "chip", () => void choose(draft.asset, [key]));
      b.setAttribute("aria-pressed", String(isOwn(s) && s.evidence.measure === text));
      return b;
    }));
  }

  const report = (message: string) => {
    $("problem").textContent = message;
    $("problem").hidden = message === "";
  };

  /** Starts with a limit that means something for this number: growth, or half of the newest amount. */
  function defaults(s: Source, rule: Rule): Pick<Draft, "rule" | "amount"> {
    if (rule === "grow" && s.evidence.source === "pool") {
      const start = firstRule(s);
      unit = unitOf(start.rule, start.amount, s);
      return start;
    }
    const amount = firstLimit(s, rule);
    if (rule === "usd") unit = unitOf(rule, amount, s);
    return { rule, amount };
  }

  async function choose(asset: Asset, keys?: string[]) {
    const before = draft;
    report("");
    const names = keys ?? FIRST[kindOf(asset.id)];
    const wait = setTimeout(() => {
      $("asset").textContent = asset.ticker;
      say({ status: "UNKNOWN", why: `Getting the numbers for ${asset.name}. The first time can take a few seconds.` }, "Checking");
      stage.classList.add("busy");
    }, 150);
    const turn = ++asking;
    try {
      const s = await load(names.map((k) => `${asset.id}|${k}`));
      if (turn !== asking) return;
      if (!s) {
        toast(keys ? `We have no readable ${(MEASURES[kindOf(asset.id)] as Record<string, string>)[keys[0]!]} for ${asset.name}${kindOf(asset.id) === "gpu" ? " yet" : ""}.` : `We have no readable numbers for ${asset.name}. Funds and some foreign companies do not publish them where we look.`);
        draft = before;
      } else {
        const rule = draft.rule === "usd" && currencyOf(s.evidence) || (kindOf(asset.id) === "coin") !== (kindOf(draft.asset.id) === "coin") ? "grow" : draft.rule;
        draft = { ...draft, asset, sourceId: s.id, since: today, ...defaults(s, rule) };
      }
    } catch (e) {
      if (turn !== asking) return;
      toast(trouble(e));
      draft = before;
    } finally {
      clearTimeout(wait);
      if (turn === asking) {
        stage.classList.remove("busy");
        render();
      }
    }
  }
  let asking = 0;

  /** Puts any reason on the rope, from our list, the chat or the kept ones. */
  function showOnRope(r: Reason, sourceId: string) {
    openView("check");
    asking++;
    stage.classList.remove("busy");
    draft = { asset: home.get(r.asset) ?? assetOf(r.asset, r.evidence), sourceId, rule: ruleOf(r.test), amount: Math.abs(r.test.above), since: r.registeredOn };
    unit = unitFor(draft);
    report("");
    render();
  }

  menu($("measure"), () => {
    const own: Choice[] = draft.asset.id ? Object.entries(MEASURES[kindOf(draft.asset.id)]).filter(([key]) => draft.asset.id !== "gpu:all" || key !== "rentPrice").map(([key, text]) => ({ value: `${draft.asset.id}|${key}`, text: text[0]!.toUpperCase() + text.slice(1), group: draft.asset.name })) : [];
    const others = data.sources.filter((s) => s.evidence.measure === "infrastructure spending" && !isOwn(s)).map((s) => ({ value: s.id, text: s.evidence.name, group: "Infrastructure spending of" }));
    const gpus = data.sources.filter((s) => s.evidence.source === "akash" && !isOwn(s)).map((s) => ({ value: s.id, text: s.evidence.name === "All" ? "All GPUs" : s.evidence.name, group: "GPUs rented on Akash" }));
    return [...own, ...gpus, ...others];
  }, () => {
    const s = source();
    return s ? (isOwn(s) ? (catalogId(s.evidence) ?? s.id) : s.id) : "";
  }, (id) => {
    const s = byId.get(id);
    if (!s) return void choose(draft.asset, [id.split("|")[1]!]);
    draft = { ...draft, sourceId: s.id, ...defaults(s, draft.rule) };
    render();
  });
  menu($("rule"), () => {
    const s = source(), currency = s && currencyOf(s.evidence);
    return (Object.keys(RULES) as Rule[]).map((value) => ({ value, text: RULES[value], ...(value === "usd" && currency ? { off: `Reports in ${currency}, so only growth can be checked` } : {}) }));
  }, () => draft.rule, (v) => {
    const s = source(), rule = v as Rule;
    if (!s || rule === draft.rule) return;
    draft = { ...draft, ...(rule !== "usd" && draft.rule !== "usd" ? { rule } : defaults(s, rule)) };
    render();
  });
  menu($("unit"), () => (draft.rule === "usd" && unit === 1 ? [{ value: "1", text: $("unit").textContent }] : draft.rule === "usd" ? [...(source()?.evidence.source === "pool" ? [{ value: "1000", text: "thousand" }] : []), { value: "1000000", text: "million" }, { value: "1000000000", text: "billion" }] : [{ value: "1", text: "%" }]), () => String(draft.rule === "usd" ? unit : 1), (v) => {
    if (draft.rule !== "usd") return;
    const shown = draft.amount / unit;
    unit = Number(v);
    draft = { ...draft, amount: shown * unit };
    render();
  });
  menu($("since"), () => {
    const start = source()?.periods[0]?.knownOn ?? today;
    const all = [{ value: today, text: "Today, as a new reason" }, ...([[6, "6 months ago"], [12, "1 year ago"], [24, "2 years ago"]] as const).map(([n, text]) => ({ value: monthsAgo(n), text: `As if written ${text}` })).filter((c) => c.value >= start)];
    return all.some((c) => c.value === draft.since) ? all : [...all, { value: draft.since, text: longDay(draft.since) }];
  }, () => draft.since, (since) => {
    draft = { ...draft, since };
    render();
  });
  value.addEventListener("input", () => {
    const n = value.value.trim() === "" ? NaN : Number(value.value.replace(",", "."));
    draft = { ...draft, amount: n >= 0 ? n * (draft.rule === "usd" ? unit : 1) : NaN };
    render(true);
  });
  value.addEventListener("keydown", (e) => {
    const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (!step || !Number.isFinite(draft.amount)) return;
    e.preventDefault();
    const from = source()?.evidence, one = draft.rule !== "usd" ? 1 : from?.source === "akash" && from.unit === "hour" ? 0.05 : unit;
    draft = { ...draft, amount: Math.max(0, draft.amount + step * one * (e.shiftKey ? 10 : 1)) };
    render();
  });

  // ---- Kept reasons ----
  let table: ReturnType<typeof setUpTable> | undefined;
  let kept = readKept(), loading = false, notify: ReturnType<typeof setUpNotify> | undefined, watching: ReturnType<typeof setUpHoldings> | undefined;
  /** Which kept reasons can still change, and under which id our server knows their numbers. */
  function toFollow(): Wanted {
    const list: Wanted["list"] = [], later: string[] = [];
    for (const k of kept) {
      const id = catalogId(k.reason.evidence) ?? (k.sourceId.includes("|") ? k.sourceId : undefined), s = byId.get(k.sourceId), end = s?.periods.at(-1)?.end;
      if (!id) continue;
      if (!s || !end) {
        later.push(id);
        continue;
      }
      const status = judge(k.reason, s.periods, today).status;
      if (status !== "DEAD" && status !== "EXPIRED") list.push({ id, reason: k.reason, status, end });
    }
    const watched = watching?.follow(kept.map((k) => catalogId(k.reason.evidence)?.split("|")[0]));
    return { list: [...list, ...(watched?.list ?? [])], later: [...later, ...(watched?.later ?? [])], all: kept.length + (watched ? watched.list.length + watched.later.length : 0) };
  }

  /** Returns false when the browser refuses to store anything, for example in some private windows. */
  function save(): boolean {
    notify?.update();
    try {
      localStorage.setItem(STORE, JSON.stringify(kept));
      return true;
    } catch {
      return false;
    }
  }

  const rows = new Map<Kept, HTMLElement>();
  function keptRow(k: Kept): HTMLElement {
    const s = byId.get(k.sourceId);
    const v: Verdict = s ? judge(k.reason, s.periods, today) : { status: "UNKNOWN", why: loading ? "Getting the numbers." : "The numbers for this reason did not load. Reload the page to try again." };
    const changed = s && v.status !== k.seen ? [el("p", { text: `This was ${LABEL[k.seen].toLowerCase()} on your last visit.`, className: "changed" })] : [];
    const snap = typeof k.snap?.end === "string" && typeof k.snap.usd === "number" ? k.snap : undefined, same = snap && s?.periods.find((p) => p.end === snap.end);
    const fact = (name: string, value: string, more: string) => el("div", {}, [el("dt", { text: name }), el("dd", {}, [el("b", { text: value }), el("span", { text: more })])]);
    const facts = el("dl", {}, [
      ...(snap ? [fact("When you kept it", show(k.reason, snap), `${LABEL[snap.status]}, ${longDay(snap.day)}`)] : []),
      ...(v.period ? [fact("Now", show(k.reason, v.period), `${LABEL[v.status]}, ${per(k.reason.evidence)} ending ${v.period.end}`)] : []),
    ]);
    if (snap && same && show(k.reason, same) !== show(k.reason, snap)) changed.push(el("p", { text: `The source has corrected its number for ${snap.end} since: ${show(k.reason, snap)} became ${show(k.reason, same)}.`, className: "changed" }));
    const tools = el("div", { className: "tools" }, [
      ...(s ? [button("Show on the rope", "quiet", () => showOnRope(k.reason, k.sourceId)), ...(v.status === "DEAD" || v.status === "EXPIRED" ? [] : [button("Let my agent check this", "quiet", () => handOver(k.reason))])] : []),
      button("Delete", "quiet", () => {
        const at = kept.indexOf(k);
        kept = kept.filter((x) => x !== k);
        save();
        showKept();
        toast("Reason deleted.", { text: "Undo", run: () => {
          kept = kept.toSpliced(at, 0, k);
          save();
          showKept();
        } });
      }),
    ]);
    const item = el("li", {}, [el("div", { className: "top" }, [mark(v.status), ...(s ? [spark(k.reason, s.periods)] : [])]), el("h3", { text: k.reason.statement }), ...changed, ...(v.period ? [facts] : [el("p", { text: v.why })]), tools]);
    item.dataset["status"] = v.status;
    return item;
  }
  function showKept(redraw = false) {
    if (redraw) rows.clear();
    for (const k of kept) if (!rows.has(k)) rows.set(k, keptRow(k));
    flip($("kept"), () => $("kept").replaceChildren(...kept.map((k) => rows.get(k)!)));
    $("empty").hidden = kept.length > 0;
    $("count").hidden = kept.length === 0;
    $("count").textContent = String(kept.length);
    tellFlow();
    showMine();
  }
  /** Your own reasons come first on the first screen, the ones that need a look at the front. */
  function showMine() {
    const order: Status[] = ["DEAD", "WEAKENED", "EXPIRED", "UNKNOWN", "ALIVE"], list = kept.map((k) => ({ k, status: (rows.get(k)?.dataset["status"] ?? "UNKNOWN") as Status })).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
    $("mine-now").hidden = kept.length === 0;
    $("quick").replaceChildren(...list.slice(0, 6).map(({ k, status }) => {
      const b = button("", "pick", () => (byId.has(k.sourceId) ? showOnRope(k.reason, k.sourceId) : openView("yours")));
      b.dataset["status"] = status;
      b.title = k.reason.statement;
      b.append(el("i"), el("b", { text: k.reason.asset }), el("span", { text: loading && !byId.has(k.sourceId) ? "Checking" : LABEL[status] }));
      return b;
    }), ...(kept.length > 6 ? [button(`See all ${kept.length}`, "quiet", () => openView("yours"))] : []));
    table?.update();
  }
  /** The first screen shows where you are: nothing kept yet, or ready for the next step. */
  function tellFlow() {
    const states = kept.map((k) => rows.get(k)?.dataset["status"]), broken = states.filter((x) => x === "WEAKENED" || x === "DEAD").length;
    const sum = !kept.length ? "" : broken ? `${kept.length} kept, ${broken} ${broken === 1 ? "needs" : "need"} a look` : `${kept.length} kept${states.every((x) => x === "ALIVE") ? ", all alive" : ""}`;
    $("kept-sum").hidden = !kept.length;
    $("kept-sum").textContent = sum ? `${sum}.` : "";
    $("flow-yours").textContent = sum || "Nothing kept yet";
    const steps = [...$("flow").children], at = kept.length ? 2 : 0;
    steps.forEach((li, i) => {
      li.classList.toggle("now", i === at);
      li.classList.toggle("past", i < at);
      li.querySelector(".here")?.remove();
      if (i === at) li.querySelector("a")!.append(el("b", { className: "here", text: at ? "Next step" : "Start here" }));
    });
  }

  /** Returns a message when the reason could not be kept, or an empty text. */
  function keep(r: Reason, sourceId: string): string {
    const s = byId.get(sourceId);
    if (!s) return "We no longer have data for this reason.";
    if (kept.some((k) => k.reason.statement === r.statement)) return "You already keep this reason.";
    const v = judge(r, s.periods, today);
    kept = [{ reason: r, sourceId, seen: v.status, ...(v.period ? { snap: { ...v.period, day: today, status: v.status } } : {}) }, ...kept];
    const saved = save();
    showKept();
    return saved ? "" : "This browser does not allow saving, so the reason disappears when you close the page.";
  }

  /** A copy of the tag flies to where the reason is kept. */
  function fly() {
    const from = rope.tagBox(), goal = $("count").getBoundingClientRect();
    if (!goal.width || !from.width || calm.matches) return;
    const ghost = el("div", { className: "ghost", text: draft.asset.ticker });
    ghost.style.left = `${from.left}px`;
    ghost.style.top = `${from.top}px`;
    document.body.append(ghost);
    const x = goal.left + goal.width / 2 - from.left - ghost.offsetWidth / 2, y = goal.top + goal.height / 2 - from.top - ghost.offsetHeight / 2;
    const a = play(ghost, [{ transform: "none" }, { transform: `translate(${x * 0.35}px, ${Math.min(y * 0.75, -60)}px) scale(0.8) rotate(-8deg)`, offset: 0.45 }, { transform: `translate(${x}px, ${y}px) scale(0.12)`, opacity: 0.6 }], { duration: 750, easing: "cubic-bezier(0.5, 0, 0.3, 1)" })!;
    a.onfinish = () => {
      ghost.remove();
      play($("count"), [{ transform: "scale(1.6)" }, { transform: "none" }], { duration: 400 });
    };
  }

  $("writer").addEventListener("submit", (event) => {
    event.preventDefault();
    const r = reason();
    if (!r || !draft.sourceId) return;
    const message = keep(r, draft.sourceId);
    if (message === "") {
      fly();
      toast("Kept, with the number of today.", { text: "See your reasons", run: () => openView("yours") });
    } else toast(message);
  });

  /** Reasons kept about assets outside our list. Only which numbers are needed is sent. */
  async function loadOthers() {
    const ids = [...new Set(kept.map((k) => k.sourceId))].filter((id) => !byId.has(id) && id.includes("|")).slice(0, 30);
    if (!ids.length) return;
    loading = true;
    showKept(true);
    try {
      const res = await fetch("/api/numbers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
      if (res.ok) for (const s of ((await res.json()) as { sources: Source[] }).sources) add(s);
    } catch {
      // The reason itself says that its numbers did not load.
    }
    loading = false;
    showKept(true);
  }

  // ---- Public reasons ----
  function setUpBoard() {
    const all = data.watched.flatMap((r) => {
      const s = byId.get(idOf(r));
      if (!s) return [];
      const v = judge(r, s.periods, today), more = context(r, s.periods, v.status, today);
      const open = el("button", { className: "card" }, [mark(v.status), spark(r, s.periods), el("strong", { text: r.statement }), el("span", { text: v.why })]);
      open.type = "button";
      open.addEventListener("click", () => showOnRope(r, s.id));
      const item = el("li", {}, [open]);
      if (more) item.append(el("p", { className: "note", text: more }));
      item.append(el("p", { className: "fine", text: `Counts from ${longDay(r.registeredOn)}, the day it was written.` }));
      return [{ item, status: v.status }];
    });
    const order: Status[] = ["DEAD", "WEAKENED", "UNKNOWN", "EXPIRED", "ALIVE"];
    all.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status));
    let wanted = "ALL", whole = false;
    const FEW = 6;
    const draw = (next = wanted) => {
      wanted = next;
      const fits = all.filter((x) => wanted === "ALL" || x.status === wanted);
      flip($("board"), () => $("board").replaceChildren(...(whole ? fits : fits.slice(0, FEW)).map((x) => x.item)));
      $("more").hidden = fits.length <= FEW;
      $("more").textContent = whole ? "Show fewer" : `Show all ${fits.length}`;
    };
    $("more").addEventListener("click", () => {
      whole = !whole;
      draw();
      if (!whole) scrollTo({ top: 0, behavior: "instant" });
    });
    const counts = order.toReversed().map((s) => [s, all.filter((x) => x.status === s).length] as const).filter(([, n]) => n);
    chips($("filter"), [["ALL", `All ${all.length}`], ...counts.map(([s, n]) => [s, `${LABEL[s]} ${n}`] as [string, string])], draw);
  }

  // ---- The first screen ----
  function setUpStart() {
    const all = data.watched.map((r) => judge(r, byId.get(idOf(r))?.periods ?? [], today).status), alive = all.filter((x) => x === "ALIVE").length;
    $("fresh").replaceChildren(document.createTextNode(`Read from the sources on ${longDay(data.builtOn)}. `), button(`${alive} of our ${all.length} public reasons are alive`, "quiet", () => openView("public")));
    $("flow-check").textContent = "Crypto, stocks and GPUs";
    $("tool-public").textContent = `${alive} of ${all.length} alive today`;
    $("tool-ask").textContent = `${data.models.length} AIs to choose from`;
  }

  // ---- Handing a reason to an agent ----
  function showAgent(r: Reason) {
    const s = sourceOf(data, r) ?? [...byId.values()].find((x) => x.evidence.source === r.evidence.source && x.evidence.name === r.evidence.name && x.evidence.measure === r.evidence.measure);
    if (!s) return;
    const v = judge(r, s.periods, today), condition = r.statement.slice(r.statement.indexOf(" because ") + 9, -1), box = $("agent-demo"), text = (name: string, t: string) => (box.querySelector(name)!.textContent = t), ok = v.status === "ALIVE";
    text(".you", r.evidence.source === "akash" ? `Rent a GPU for my job, but only if ${condition}.` : `Buy $50 of ${r.asset}, but only if ${condition}.`);
    text(".tool span", `${LABEL[v.status]}. ${v.why}`);
    box.querySelector<HTMLElement>(".tool")!.dataset["status"] = v.status;
    text(".ai", ok ? "The reason holds, so I can go on. Do you want me to place the order?" : "I did not place the order, because the reason does not hold now. Do you want to change it?");
    box.hidden = false;
  }
  function handOver(r: Reason) {
    $("try").textContent = `Before you buy anything, use Orsako to check this reason: ${r.statement}`;
    showAgent(r);
    openView("connect");
    toast("Your reason is in step 2, ready to copy.");
  }
  $("hand-over").addEventListener("click", () => {
    const r = reason();
    if (r) handOver(r);
  });

  // ---- Chat ----
  function checkNode(c: Check): HTMLElement | undefined {
    const s = byId.get(c.sourceId);
    if (!s) return undefined;
    if (c.kind === "formula")
      return el("div", { className: "check" }, [
        el("h4", { text: `AI's formula: ${c.label}, ${valueText(c.value, c.unit, s.evidence)}` }),
        el("p", { text: `${about(s.evidence)}, where usd is ${s.evidence.source === "akash" ? (s.evidence.unit === "hour" ? "dollars an hour" : "the number of GPUs") : currencyOf(s.evidence) ? `the amount in ${currencyOf(s.evidence)}` : "dollars"} and growth is percent per ${per(s.evidence)}: `, className: "fine" }, [el("code", { text: c.formula })]),
      ]);
    const ticker = c.asset ?? data.watched.find((r) => idOf(r) === s.id)?.asset ?? s.evidence.name;
    const r = makeReason(ticker, s.evidence, ruleOf(c.test), Math.abs(c.test.above)), v = judge(r, s.periods, today);
    const result = el("p", { className: "fine" });
    result.setAttribute("role", "status");
    return el("div", { className: "check" }, [
      mark(v.status), el("h4", { text: r.statement }), el("p", { text: v.why }), numbersTable(r, s.periods),
      el("div", { className: "tools" }, [
        button("Keep this reason", "quiet", () => (result.textContent = keep(r, s.id) || "Kept on this device.")),
        button("Show on the rope", "quiet", () => showOnRope(r, s.id)),
      ]), result,
    ]);
  }

  function setUpChat() {
    const say = $<HTMLTextAreaElement>("say"), send = $<HTMLButtonElement>("askButton");
    let said: Said[] = [], ai = data.models[0]!.id, own: { id: string; name: string; maker: string; state: string } | undefined;
    const name = () => data.models.find((m) => m.id === ai)!.name;
    const problem = (text: string) => {
      $("chat-problem").textContent = text;
      $("chat-problem").hidden = text === "";
    };
    const slide = $("ais").querySelector<HTMLElement>(".slide")!;
    const mark = () => {
      const row = $("ais").querySelector<HTMLElement>("label:has(:checked)")!;
      Object.assign(slide.style, { left: `${row.offsetLeft}px`, top: `${row.offsetTop}px`, width: `${row.offsetWidth}px`, height: `${row.offsetHeight}px` });
      send.textContent = `Ask ${name()}`;
    };
    const choice = (m: { id: string; name: string; maker: string }) => {
      const radio = el("input");
      radio.type = "radio";
      radio.name = "ai";
      radio.value = m.id;
      radio.checked = m.id === ai;
      radio.addEventListener("change", () => {
        ai = m.id;
        mark();
      });
      return el("label", {}, [radio, el("b", { text: m.name }), el("span", { text: m.maker })]);
    };
    $("ais").append(...data.models.map(choice));
    /** The stronger AIs are in the list only while a holder's pass is open. */
    setUpWallet(data.token?.address);
    const holder = data.token && setUpHolder($("holder"), data.token, (open) => {
      const more = data.token!.models, ids = new Set(more.map((m) => m.id));
      for (const row of $("ais").querySelectorAll<HTMLInputElement>("input")) if (ids.has(row.value)) row.closest("label")!.remove();
      data.models = data.models.filter((m) => !ids.has(m.id));
      if (open) {
        data.models.push(...more);
        $("ais").append(...more.map(choice));
      } else if (ids.has(ai)) {
        ai = data.models[0]!.id;
        $("ais").querySelector<HTMLInputElement>("input")!.checked = true;
      }
      mark();
    });
    // Our own AI is offered only while our server has a GPU to start.
    void fetch("/api/private").then(async (res) => {
      const got = (await res.json()) as NonNullable<typeof own>;
      if (!res.ok || !got.id) return;
      own = got;
      $("ais").append(choice({ ...own, maker: own.state === "spent" ? "Back at 00:00 UTC" : own.maker }));
      data.models.push({ id: own.id, name: own.name, maker: own.maker });
      $("own-note").hidden = false;
      $("tool-ask").textContent = `${data.models.length} AIs to choose from`;
    }).catch(() => {});
    /** Starts our GPU and waits. The question stays in the browser until the machine is ready. */
    async function wakeOwn(tell: (text: string, time: string) => void) {
      let now = await privateState(false);
      if (now.state !== "ready") now = await privateState(true);
      for (let tries = 0; now.state === "waking" && tries < 200; tries++) {
        const s = now.seconds ?? 0;
        tell("Starting our GPU. This usually takes three to four minutes, at times up to 12. Your question has not left your browser yet.", `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
        await new Promise((r) => setTimeout(r, 5000));
        now = await privateState(false).catch(() => now);
      }
      if (now.state === "spent") throw new Error("The private AI has used its GPU time for today. It is back at 00:00 UTC. The other AIs still work.");
      if (now.state !== "ready") throw new Error("No GPU is free for the private AI right now. Try again in a few minutes, or choose another AI.");
    }
    async function privateState(start: boolean) {
      const res = await fetch("/api/private", start ? { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" } : {});
      const body = (await res.json()) as { state: string; seconds?: number; error?: string };
      if (!res.ok) throw new Error(body.error);
      return body;
    }
    new ResizeObserver(mark).observe($("ais"));
    $("starters").append(...["I hold UNI because the fees are coming back", "I hold ETH because people keep paying to use it", "I hold NVDA while Microsoft keeps spending on data centers", "I hold RENDER because more GPUs are being rented"].map((t) => button(t, "chip", () => {
      say.value = t;
      say.focus();
    })));
    say.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      $<HTMLFormElement>("ask").requestSubmit();
    });
    $("ask").addEventListener("submit", async (event) => {
      event.preventDefault();
      const content = say.value.trim();
      if (!content || send.disabled) return;
      const who = name(), wait = el("p", { className: "thinking" }, [el("i"), el("span", { text: `${who} is checking the numbers.` })]);
      const entry = el("li", {}, [el("p", { text: content, className: "mine" }), wait]);
      $("talk").append(entry);
      play(entry, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 320 });
      $("starters").hidden = true;
      send.disabled = true;
      say.value = "";
      problem("");
      try {
        if (ai === own?.id) {
          const asked = ai, note = wait.querySelector("span")!;
          // The clock is hidden from screen readers, which would otherwise read it out every five seconds.
          const clock = el("b", { className: "clock" });
          clock.setAttribute("aria-hidden", "true");
          await wakeOwn((text, time) => {
            if (note.textContent !== text) note.textContent = text;
            clock.textContent = time;
            if (!clock.parentNode) wait.append(clock);
          });
          clock.remove();
          if (ai !== asked) throw new Error("You chose another AI while the GPU was starting. Press the button to ask that one.");
          note.textContent = `${who} is checking the numbers.`;
        }
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: ai, messages: [...said, { role: "user", content }].slice(-11), ...(holder?.pass() ? { pass: holder.pass() } : {}) }),
        });
        if (res.status === 401) holder?.end();
        const body = (await res.json()) as Answer & { error?: string };
        if (!res.ok) throw new Error(body.error);
        said = [...said, { role: "user", content }, { role: "assistant", content: body.text.slice(0, 2000) }];
        for (const s of body.sources ?? []) if (!byId.has(s.id)) add(s);
        wait.remove();
        const parts = [
          ...(body.checks ?? []).map(checkNode).filter((n) => n !== undefined),
          el("div", { className: "view" }, [
            el("h4", { text: `${who}'s view` }),
            el("p", { text: body.text, className: "said" }),
            ...(body.notOurs.length ? [el("p", { text: `Not from our data, so check it yourself: ${body.notOurs.join(", ")}.`, className: "changed" })] : []),
          ]),
        ];
        entry.append(...parts);
        parts.forEach((p, i) => play(p, [{ opacity: 0, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: i * 90 }));
      } catch (e) {
        entry.remove();
        say.value = content;
        $("starters").hidden = said.length > 0;
        const known = e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError) && e.message;
        problem(known || "The chat did not answer. Check your connection and try again. The rest of the page still works.");
      } finally {
        send.disabled = false;
      }
    });
  }

  // ---- Finding an asset ----
  function setUpPalette() {
    const box = $<HTMLDialogElement>("palette"), query = $<HTMLInputElement>("query"), list = $("results");
    let hits: Asset[] = [], on = 0, ready = false, entered = false;
    function search() {
      if (!ready) return;
      const q = query.value.trim();
      hits = q ? rank(q, 30) : [...home.values()].map((h) => assetById(h.id) ?? h);
      on = 0;
      list.replaceChildren(...hits.map((a, i) => {
        const item = el("li", {}, hitParts(a));
        item.id = `hit-${i}`;
        item.setAttribute("role", "option");
        item.addEventListener("click", () => pick(i));
        item.addEventListener("pointermove", () => on !== i && select(i, false));
        return item;
      }));
      list.scrollTop = 0;
      select(0);
      $("found").textContent = !assetCount() ? "The full list did not load. These are the assets we watch." : !q ? `${assetCount().toLocaleString("en")} crypto projects and stocks. The search runs in your browser.` : hits.length ? "" : "Nothing matches. Try the full name. Funds have no revenue to check, and some companies do not file with the SEC.";
    }
    function select(i: number, scroll = true) {
      on = i;
      [...list.children].forEach((c, n) => c.setAttribute("aria-selected", String(n === i)));
      const item = list.children[i];
      if (item && scroll) item.scrollIntoView({ block: "nearest" });
      if (item) query.setAttribute("aria-activedescendant", item.id);
      else query.removeAttribute("aria-activedescendant");
    }
    function pick(i: number) {
      const a = hits[i];
      if (!a) return;
      box.close();
      openView("check");
      void choose({ ...a, ticker: a.ticker || a.name });
    }
    async function open(text = "") {
      if (box.open) return;
      query.value = text;
      box.showModal();
      query.focus();
      entered = false;
      if (!ready) $("found").textContent = "Loading the list.";
      await loadAssets();
      ready = true;
      search();
      // Someone who types fast presses Enter before a slow connection has brought the list.
      if (entered && box.open && query.value.trim()) pick(0);
    }
    for (const id of ["find", "asset", "begin"]) $(id).addEventListener("click", () => void open());
    // Loaded a little early, so that the list is there when the window opens.
    for (const id of ["find", "asset", "begin"]) for (const e of ["pointerenter", "focus"]) $(id).addEventListener(e, () => void loadAssets(), { once: true });
    $("close").addEventListener("click", () => box.close());
    box.addEventListener("click", (e) => e.target === box && box.close());
    query.addEventListener("input", search);
    query.addEventListener("keydown", (e) => {
      const go = { ArrowDown: on + 1, ArrowUp: on - 1 }[e.key];
      if (e.key === "Enter") {
        if (ready) pick(on);
        else entered = true;
      }
      else if (go !== undefined && hits.length) select((go + hits.length) % hits.length);
      else return;
      e.preventDefault();
    });
    document.addEventListener("keydown", (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as Element).tagName);
      if ((e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        void open();
      }
    });
    return open;
  }

  setUpBoard();
  setUpStart();
  notify = setUpNotify(toFollow);
  showAgent(first);
  setUpChat();
  const search = setUpPalette();
  render();
  showKept();
  void fetch("/market.json").then(async (res) => {
    if (!res.ok) return;
    const market = (await res.json()) as { rows: Row[]; sources: Source[] };
    // The page is ready for use now, so the search list can come next.
    setTimeout(() => void loadAssets(), 1000);
    // A check from the table then opens at once, without asking the server.
    for (const s of market.sources) if (!byId.has(s.id)) add(s);
    table = setUpTable({
      ...market,
      check: (r) => {
        openView("check");
        draft = { ...draft, rule: "grow" };
        void choose(r);
      },
      search: (text) => void search(text),
      kept: (id) => {
        const k = kept.find((x) => (catalogId(x.reason.evidence) ?? x.sourceId).startsWith(`${id}|`));
        return k && (rows.get(k)?.dataset["status"] as Status | undefined);
      },
    });
  }).catch(() => {
    // Everything else on the first screen works without the list.
  });
  // The search on the normal pages leads here with an asset in the address: /app#asset=crypto:aave
  const wish = new URLSearchParams(location.hash.slice(1)), asked = wish.get("asset"), wishRule = wish.get("rule") ?? "", wishAmount = Number(wish.get("amount") ?? NaN);
  const wished = Object.hasOwn(RULES, wishRule) && wishAmount >= 0 ? { rule: wishRule as Rule, amount: wishAmount } : undefined;
  openAsset = (id) => {
    openView("check");
    void openFrom(id);
  };
  const checkToken = setUpScan({ follow: (asset) => openAsset(asset) });
  watching = setUpHoldings({
    scan: (address) => {
      openView("scan");
      void checkToken(address);
    },
    messages: { state: () => notify!.state(), turnOn: () => notify!.turnOn(), update: () => notify!.update() },
    find: findSource, ask, keep, kept: (asset) => kept.some((k) => (catalogId(k.reason.evidence) ?? k.sourceId).startsWith(`${asset}|`)), change: (asset) => openAsset(asset) });
  if (asked) {
    history.replaceState(null, "", "#check");
    void openFrom(asked, wished);
  }
  function openFrom(asked: string, wished?: { rule: Rule; amount: number }) {
    return loadAssets().then(() => {
      const a = assetById(asked), r = data.watched.find((w) => w.evidence.measure === "revenue" && catalogId(w.evidence)?.startsWith(`${asked}|`));
      // The same reason as on the page they came from: ours if we watch it, or else plain growth.
      if (a) {
        const same = wished ?? (r ? { rule: ruleOf(r.test), amount: Math.abs(r.test.above) } : { rule: "grow" as const, amount: 0 }), asset = { ...a, ticker: a.ticker || a.name };
        draft = { ...draft, rule: same.rule };
        return choose(asset).then(() => {
          if (draft.asset.id !== asset.id) return;
          // A coin has no growth in revenue to ask about, so it keeps the rule it starts with.
          if (wished || kindOf(asset.id) !== "coin") draft = { ...draft, ...same };
          unit = unitFor(draft);
          render();
        });
      }
      toast("We could not find that one. Search for it by name.");
    });
  }
  void loadOthers().then(() => {
    const moved = kept.flatMap((k) => {
      const s = byId.get(k.sourceId), now = s && judge(k.reason, s.periods, today).status;
      return now && now !== k.seen ? [`${k.reason.asset} went from ${LABEL[k.seen].toLowerCase()} to ${LABEL[now].toLowerCase()}`] : [];
    });
    if (moved.length) {
      $("news").replaceChildren(document.createTextNode(`Since your last visit, ${moved.slice(0, 3).join(", ")}${moved.length > 3 ? ` and ${moved.length - 3} more changed` : ""}. `), button("See your reasons", "quiet", () => openView("yours")));
      $("news").hidden = false;
    }
    // From here on, "last visit" means this one.
    for (const k of kept) {
      const s = byId.get(k.sourceId);
      if (s) k.seen = judge(k.reason, s.periods, today).status;
    }
    save();
    notify?.start();
  });
}

function setUpConnect() {
  // Agents have one address, on the main site.
  const address = `${location.hostname === "app.orsako.com" ? "https://orsako.com" : location.origin}/mcp`;
  $("mcp").textContent = address;
  document.querySelectorAll<HTMLElement>(".copy").forEach(copyable);

  const tabs = [...$("ways").querySelectorAll<HTMLElement>("[role=tab]")], marker = $("ways").querySelector<HTMLElement>(".marker")!;
  const open = (tab: HTMLElement, focus = false) => {
    for (const t of tabs) {
      const mine = t === tab, panel = $(t.getAttribute("aria-controls")!);
      t.setAttribute("aria-selected", String(mine));
      t.tabIndex = mine ? 0 : -1;
      if (mine && panel.hidden) play(panel, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 340 });
      panel.hidden = !mine;
    }
    moveMarker(marker, tab);
    if (focus) tab.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => open(t));
    t.addEventListener("keydown", (e) => {
      const go = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: -1 }[e.key];
      if (go === undefined) return;
      e.preventDefault();
      open(tabs.at(go % tabs.length)!, true);
    });
  });
  open(tabs[0]!);
  new ResizeObserver(() => moveMarker(marker, tabs.find((t) => t.getAttribute("aria-selected") === "true"))).observe($("ways"));

  const apps: Record<string, { name: string; path?: string[]; after?: string; run?: string }> = {
    grok: { name: "Grok", path: ["Start a chat", "+", "Add connector", "Custom"] },
    chatgpt: { name: "ChatGPT", path: ["Settings", "Security & login", "Developer Mode on", "Plugins", "+"], after: "Choose “No authentication”." },
    claude: { name: "Claude", path: ["Settings", "Connectors", "Add custom connector"] },
    code: { name: "Claude Code", run: `claude mcp add --transport http orsako ${address}` },
    codex: { name: "Codex CLI", run: `codex mcp add orsako --url ${address}` },
  };
  chips($("apps"), Object.entries(apps).map(([id, a]) => [id, a.name]), (id) => {
    const a = apps[id]!, box = $("app-steps");
    if (a.run) {
      const copy = el("div", { className: "copy" }, [el("code", { text: a.run })]);
      copyable(copy);
      box.replaceChildren(el("p", { text: "Run this once:" }), copy);
    } else box.replaceChildren(el("ol", { className: "path" }, a.path!.map((t) => el("li", { text: t }))), el("p", { text: `Paste the address there. ${a.after ?? "It needs no login."}` }), el("p", { text: "Apps rename their menus, and some plans do not allow custom servers.", className: "fine" }));
    play(box, [{ opacity: 0, transform: "translateX(10px)" }, { opacity: 1, transform: "none" }], { duration: 260 });
  });

  once($("ways"), () => {
    for (const pre of document.querySelectorAll<HTMLElement>("pre[data-file]")) {
      const file = pre.dataset["file"]!;
      fetch(file).then((res) => (res.ok ? res.text() : Promise.reject(new Error(`${file} answered ${res.status}`)))).then((t) => (pre.textContent = t.trim()), () => (pre.textContent = "This file did not load. Reload the page to try again."));
    }
  });
}

/** The app has nine views. The address says which one is open, so Back works and a view can be linked to. */
const tabs = [...$("tabs").querySelectorAll<HTMLAnchorElement>("a")], marker = $("tabs").querySelector<HTMLElement>(".marker")!;
function openView(name: string, remember = true) {
  // "/app#script" and "/app#contract" mean a way to connect.
  const way = document.getElementById(`t-${name}`), id = way ? "connect" : document.getElementById(name)?.hasAttribute("data-view") ? name : name.startsWith("asset=") ? "check" : "start", view = $(id);
  way?.click();
  if (remember && location.hash !== `#${name}`) history.pushState(null, "", `#${name}`);
  if (view.hidden) {
    for (const v of document.querySelectorAll<HTMLElement>("[data-view]")) v.hidden = v !== view;
    play(view, [{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }], { duration: 340 });
  }
  scrollTo({ top: 0, behavior: "instant" });
  for (const t of tabs) {
    if (t.hash === `#${id}`) t.setAttribute("aria-current", "page");
    else t.removeAttribute("aria-current");
  }
  document.title = `${view.querySelector("h1")!.textContent}, Orsako`;
  markTab();
}
/** On a phone the extra tools are behind one button, so that one is marked instead. */
const moreTools = $("more-tools"), moreBox = $<HTMLDialogElement>("tools-more");
function markTab() {
  const on = tabs.find((t) => t.hasAttribute("aria-current")), hidden = on !== undefined && !on.offsetWidth;
  moreTools.toggleAttribute("data-on", hidden);
  moveMarker(marker, hidden ? moreTools : on);
}
moreTools.addEventListener("click", () => moreBox.showModal());
$("more-close").addEventListener("click", () => moreBox.close());
moreBox.addEventListener("click", (e) => e.target === moreBox && moreBox.close());
const fromAddress = () => openView(location.hash.slice(1), false);
[...tabs, ...document.querySelectorAll<HTMLAnchorElement>("a[data-go]")].forEach((t) => t.addEventListener("click", (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  if (moreBox.open) moreBox.close();
  openView(t.hash.slice(1));
}));
addEventListener("popstate", () => {
  const id = /^#asset=([^&]+)/.exec(location.hash)?.[1];
  if (id) openAsset(decodeURIComponent(id));
  else fromAddress();
});
new ResizeObserver(markTab).observe($("tabs"));
$("first-check").addEventListener("click", () => openView("check"));
setUpConnect();
setUpReplay();
setUpBoard();
arrive((messages) => {
  // The page reads its storage once, so it starts again with what came over.
  sessionStorage.setItem("orsako.came", messages ? "messages" : "kept");
  location.reload();
});
const rentCard = setUpRent((id) => openAsset(id));
$("to-rent").addEventListener("click", (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  const card = $("to-rent").dataset["gpu"]!;
  if (card !== "all") rentCard(card);
  openView("rent-gpu");
});
fromAddress();
const came = sessionStorage.getItem("orsako.came");
if (came) {
  sessionStorage.removeItem("orsako.came");
  toast(came === "messages" ? "The app has a new address. Your reasons came along. Turn messages on again under Your reasons." : "The app has a new address. What you kept came along.");
}
try {
  const res = await fetch("/data.json");
  if (!res.ok) throw new Error(String(res.status));
  start((await res.json()) as Data);
} catch (e) {
  console.error(e);
  $("writer").hidden = true;
  $("ask").hidden = true;
  $("word").textContent = "No numbers";
  $("why").textContent = "The numbers did not load. Check your connection and reload the page.";
}
