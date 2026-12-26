// The normal pages. They introduce, the app does the work.
import { currencyOf, judge, usdText } from "../src/reasons/judge.ts";
import type { Reason, Status } from "../src/reasons/types.ts";
import { finder, type Asset } from "./find.ts";
import { fillRenting, loadRents, racks, rent, ties } from "./gpu.ts";
import { calm, chips, copyable, el, menu, once, play } from "./motion.ts";
import { makeRope } from "./rope.ts";
import { focusCode, forget, gate, hangIn, letters, lightUp, line, openUp, perform, redact, reels, rollUp, rows, stack, trail, unfold, year, type Hanging, type Order } from "./scenes.ts";
import { FIRST, LABEL, RULES, RULES_MANY, about, catalogId, cordOf, firstLimit, holds, kindOf, longDay, makePaint, makeReason, readable, ropeView, ruleOf, says, show, sourceOf, today, unitOf, type Data, type Rule, type Source } from "./view.ts";

const $ = <T extends Element = HTMLElement>(id: string) => document.getElementById(id) as unknown as T;
const scene = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-scene~="${name}"]`)];
const own = (data: Data, ticker: string) => data.watched.find((r) => r.asset === ticker && r.evidence.measure === "revenue");

function setUpBar() {
  const bar = $("bar"), nav = $("nav"), burger = $("burger"), uses = $("uses"), more = uses.querySelector("button")!;
  const setOpen = (open: boolean) => {
    bar.classList.toggle("open", open);
    burger.setAttribute("aria-expanded", String(open));
    document.documentElement.classList.toggle("locked", open);
    if (open) nav.querySelectorAll("a").forEach((a, i) => play(a, [{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: 40 + i * 30 }));
  };
  const setUses = (open: boolean) => {
    if (uses.classList.contains("open") === open) return;
    uses.classList.toggle("open", open);
    more.setAttribute("aria-expanded", String(open));
    if (open) uses.querySelectorAll("li").forEach((li, i) => play(li, [{ opacity: 0, transform: "translateY(-14px) rotate(-3deg)" }, { opacity: 1, transform: "none" }], { duration: 340, delay: i * 28 }));
  };
  burger.addEventListener("click", () => setOpen(!bar.classList.contains("open")));
  more.addEventListener("click", () => setUses(!uses.classList.contains("open")));
  document.addEventListener("pointerdown", (e) => !uses.contains(e.target as Node) && setUses(false));
  uses.addEventListener("focusout", (e) => e.relatedTarget && !uses.contains(e.relatedTarget as Node) && setUses(false));
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (uses.classList.contains("open")) {
      setUses(false);
      more.focus();
    } else if (bar.classList.contains("open")) {
      setOpen(false);
      burger.focus();
    }
  });
  // A page that comes back from the browser's memory must not come back with its menu open.
  addEventListener("pageshow", () => setOpen(false));
  let last = scrollY, waiting = false;
  const update = () => {
    waiting = false;
    const y = scrollY;
    // Scrolling down hides the bar, scrolling up brings it back.
    if (Math.abs(y - last) > 6) {
      bar.classList.toggle("away", y > last && y > 200 && !bar.contains(document.activeElement));
      if (y > last) setUses(false);
      last = y;
    }
    bar.classList.toggle("scrolled", y > 20);
  };
  addEventListener("scroll", () => {
    if (!waiting) requestAnimationFrame(update);
    waiting = true;
  }, { passive: true });
  update();
}

/** The first screen: search anything, or pick an example, and see what became of the reason. */
function setUpHero(stage: HTMLElement, data: Data) {
  const rope = makeRope(stage.querySelector(".rope")!), paint = makePaint(stage, stage.querySelector(".wash")!, rope.tagBox);
  const picks: { name: string; reason: Reason; source: Source }[] = [];
  const add = (reason: Reason | undefined, name: string) => {
    const source = reason && sourceOf(data, reason);
    if (reason && source) picks.push({ name, reason, source });
  };
  const aave = own(data, "AAVE"), weak = data.watched.find((r) => r.evidence.measure === "revenue" && judge(r, sourceOf(data, r)?.periods ?? [], today).status === "WEAKENED");
  add(aave, "AAVE today");
  if (weak) add(weak, `${weak.asset} today`);
  // Written some months back, so that two misses in a row have had time to happen.
  if (aave) add({ ...aave, registeredOn: "2026-07-05", expiresOn: "2099-01-01" }, "AAVE since July 2026");
  add(own(data, "NVDA"), "NVDA today");
  const word = stage.querySelector<HTMLElement>(".word")!, why = stage.querySelector<HTMLElement>(".why")!, open = stage.querySelector<HTMLAnchorElement>(".on a")!, box = stage.querySelector<HTMLElement>(".picks")!;
  const tell = (status: Status, title: string, text: string) => {
    paint(status);
    word.textContent = title;
    word.dataset["status"] = status;
    why.textContent = text;
    play(word, [{ opacity: 0, transform: "translateY(0.35em)" }, { opacity: 1, transform: "none" }], { duration: 420 });
  };
  // The sentence itself is the form: change the condition or the amount and the answer follows.
  const part = <T extends HTMLElement = HTMLElement>(name: string) => stage.querySelector<T>(`[data-part="${name}"]`)!, value = part<HTMLInputElement>("value");
  let now: { reason: Reason; source: Source; rule: Rule; amount: number; unit: number } | undefined;
  /** Draws the sentence for the reason that is shown. While someone types, their text stays as it is. */
  function write(typing = false) {
    if (!now) return;
    const { source: { evidence: e }, rule, amount, unit, reason } = now, usd = rule === "usd", gpus = e.source === "akash" ? e.unit : undefined;
    part("verb").textContent = gpus && reason.statement.startsWith("I count on") ? "I count on" : "I hold";
    part("asset").textContent = reason.asset;
    part("measure").textContent = about(e);
    part("rule").textContent = (says(e.measure, "one", "many").endsWith("many") ? RULES_MANY : RULES)[rule];
    part("dollar").hidden = !usd || gpus === "gpus";
    part("unit").textContent = !usd ? "%" : gpus === "hour" ? "an hour" : gpus ? "GPUs" : unit === 1e9 ? "billion" : "million";
    if (!typing) value.value = String(Number((amount / (usd ? unit : 1)).toPrecision(4)));
    part("mirror").textContent = value.value || "0";
  }
  function change(next: { rule?: Rule; amount?: number; unit?: number }, typing = false) {
    if (!now) return;
    const rule = next.rule ?? now.rule, amount = next.amount ?? now.amount;
    show(makeReason(now.reason.asset, now.source.evidence, rule, amount, today, now.reason.statement.startsWith("I count on") ? "I count on" : "I hold"), now.source, typing, next.unit);
    box.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", "false"));
  }
  const show = (r: Reason, s: Source, typing = false, unit?: number) => {
    const rule = ruleOf(r.test), amount = Math.abs(r.test.above);
    now = { reason: r, source: s, rule, amount, unit: unit ?? (typing && now ? now.unit : unitOf(rule, amount, s)) };
    write(typing);
    const v = judge(r, s.periods, today), id = catalogId(s.evidence)?.split("|")[0];
    rope.set(ropeView({ test: r.test, since: r.registeredOn, ticker: r.asset, valid: true }, s, v.status, today, innerWidth < 640 ? 7 : 12));
    // The app opens with the same condition.
    open.href = id ? `/app#asset=${id}&rule=${rule}&amount=${amount}` : "/app";
    tell(v.status, LABEL[v.status], v.status === "DEAD" ? `${v.why} It missed twice in a row since you wrote it, so it stays dead.` : v.why);
  };
  let turn = 0;
  chips(box, picks.map((p, i) => [String(i), p.name]), (i) => {
    turn++;
    stage.classList.remove("busy");
    show(picks[Number(i)]!.reason, picks[Number(i)]!.source);
  });

  /** Anything else that was searched. The server is asked only for the numbers of that asset. */
  async function look(a: Asset) {
    // The app explains what the pool money of a coin means.
    if (kindOf(a.id) === "coin") return location.assign(`/app#asset=${a.id}`);
    const mine = ++turn, kind = FIRST[kindOf(a.id)];
    box.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", "false"));
    const known = data.sources.find((s) => catalogId(s.evidence) === `${a.id}|revenue`);
    part("verb").textContent = holds(a.id);
    part("asset").textContent = a.ticker;
    part("measure").textContent = "its numbers";
    open.href = `/app#asset=${a.id}`;
    let s = known;
    try {
      if (!s) {
        stage.classList.add("busy");
        tell("UNKNOWN", "Checking", `Getting the numbers for ${a.name}. The first time can take a few seconds.`);
        const res = await fetch("/api/numbers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: kind.map((k) => `${a.id}|${k}`) }) });
        const body = (await res.json()) as { sources?: Source[]; error?: string };
        if (!res.ok) throw new Error(body.error);
        s = readable(body.sources ?? []);
      }
      if (mine !== turn) return;
      if (!s) return tell("UNKNOWN", "No numbers", `We have no readable revenue for ${a.name}. Funds and some tokens do not earn anything that can be checked.`);
      show({ id: "searched", asset: a.ticker, statement: `${holds(a.id)} ${a.ticker} because ${about(s.evidence).slice(0, -s.evidence.measure.length)}${says(s.evidence.measure, "keeps growing", "keep growing")}.`, evidence: s.evidence, test: { metric: "growthPct", above: 0 }, failuresToKill: 2, registeredOn: today, expiresOn: "2099-01-01" }, s);
    } catch (e) {
      if (mine === turn) tell("UNKNOWN", "No answer", (e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError) && e.message) || "The numbers did not load. Check your connection and try again.");
    } finally {
      if (mine === turn) stage.classList.remove("busy");
    }
  }
  const find = finder($("hero-find"), (a) => void look(a));

  menu(part("rule"), () => {
    const currency = now && currencyOf(now.source.evidence);
    return (Object.keys(RULES) as Rule[]).map((v) => ({ value: v, text: RULES[v], ...(v === "usd" && currency ? { off: `Reports in ${currency}, so only growth can be checked` } : {}) }));
  }, () => now?.rule ?? "grow", (v) => now && v !== now.rule && change({ rule: v as Rule, amount: firstLimit(now.source, v as Rule) }));
  menu(part("unit"), () => (now?.rule === "usd" && now.source.evidence.source !== "akash" ? [{ value: "1000000", text: "million" }, { value: "1000000000", text: "billion" }] : [{ value: "1", text: part("unit").textContent }]), () => String(now?.rule === "usd" ? now.unit : 1), (v) => {
    if (now?.rule === "usd" && Number(v) !== now.unit) change({ amount: (now.amount / now.unit) * Number(v), unit: Number(v) });
  });
  value.addEventListener("input", () => {
    const n = value.value.trim() === "" ? NaN : Number(value.value.replace(",", "."));
    part("mirror").textContent = value.value || "0";
    if (!now) return;
    if (n >= 0) change({ amount: n * (now.rule === "usd" ? now.unit : 1) }, true);
    else tell("UNKNOWN", LABEL.UNKNOWN, "Write an amount of zero or more.");
  });
  $("hero-say").addEventListener("submit", (e) => {
    e.preventDefault();
    value.blur();
  });

  // The examples play once by themselves. Any touch, click or key in this section ends that.
  if (calm.matches || picks.length < 2) return;
  const stop = stage.querySelector<HTMLButtonElement>(".stop")!, nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let on = true, seen = true;
  const end = () => {
    if (!on) return;
    on = false;
    stop.hidden = true;
    find.clear();
  };
  stop.hidden = false;
  for (const e of ["pointerdown", "focusin", "keydown"]) stage.addEventListener(e, end);
  new IntersectionObserver((e) => (seen = e.at(-1)!.isIntersecting), { threshold: 0.3 }).observe(stage);
  void (async () => {
    await nap(1600);
    for (const i of [...picks.keys()].slice(1).concat(0)) {
      while (on && (!seen || document.hidden)) await nap(300);
      if (!on) return;
      const p = picks[i]!;
      await find.act({ id: catalogId(p.source.evidence)?.split("|")[0] ?? "", ticker: p.reason.asset, name: p.source.evidence.name, onRobinhood: true }, () => on);
      if (!on) return;
      (box.children[i] as HTMLButtonElement).click();
      await nap(3600);
    }
    end();
  })();
}

/** What became of the reasons to hold a token that were true ten months ago, month by month. */
function setUpYear(box: HTMLElement, data: Data) {
  const coins = data.watched.flatMap((r) => {
    const s = sourceOf(data, r);
    return s && r.evidence.source === "llama" ? [{ r, s }] : [];
  });
  const ends = [...new Set(coins.flatMap((c) => c.s.periods.map((p) => p.end)))].sort().slice(-11);
  // A month counts from the day on which its number is known for all of them.
  const days = ends.map((end) => coins.flatMap((c) => c.s.periods.filter((p) => p.end === end).map((p) => p.knownOn)).sort().at(-1)!);
  const month = (d: string) => new Date(d).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });
  const list = coins.map(({ r, s }): Hanging => ({
    ticker: r.asset,
    steps: days.map((d) => {
      const known = s.periods.filter((p) => p.knownOn <= d), v = judge({ ...r, registeredOn: days[0]!, expiresOn: "2099-01-01" }, known, d);
      return { status: v.status, text: v.period ? show(r, v.period) : "" };
    }),
    need: r.test.metric === "usd" ? `needs ${usdText(r.test.above).replace(".00", "")}` : r.test.above < 0 ? `may fall ${-r.test.above}%` : "needs growth",
  })).filter((h) => h.steps[0]!.status === "ALIVE");
  if (list.length < 3) return void (box.hidden = true);
  box.querySelector("[data-first]")!.textContent = month(days[0]!);
  year(box, list, days.map(month));
}

/** One real year of one reason. Every step shows only what was public on that day. */
function setUpStory(box: HTMLElement, data: Data) {
  const { asset = "", since = "", from = "", to = "" } = box.dataset, r = own(data, asset), s = r && sourceOf(data, r), steps = [...box.querySelectorAll<HTMLElement>("[data-day]")];
  if (!r || !s) return void (box.hidden = true);
  const periods = s.periods.filter((p) => p.end >= from && p.knownOn <= to), year = { ...s, periods };
  const rope = makeRope(box.querySelector(".rope")!), paint = makePaint(box, box.querySelector(".wash")!, rope.tagBox);
  const word = box.querySelector<HTMLElement>(".word")!, test = r.test;
  // The text says the same numbers as the rope, also after the source has revised them.
  for (const x of steps) {
    const p = periods.filter((q) => q.knownOn <= x.dataset["day"]!).at(-1), n = x.querySelector("[data-now]");
    if (p && n) n.textContent = show(r, p);
  }
  let was: HTMLElement | undefined;
  const turnTo = (step: HTMLElement) => {
    if (step === was) return;
    was = step;
    const day = step.dataset["day"]!, known = periods.filter((p) => p.knownOn <= day), v = judge({ ...r, registeredOn: since, expiresOn: "2099-01-01" }, known, day);
    rope.set({ ...ropeView({ test, since, ticker: asset, valid: true }, year, v.status, day, 12), slots: periods.length });
    paint(v.status);
    steps.forEach((x) => x.classList.toggle("lit", x === step));
    if (word.textContent === LABEL[v.status]) return;
    word.textContent = LABEL[v.status];
    word.dataset["status"] = v.status;
    play(word, [{ opacity: 0, transform: "translateY(0.35em)" }, { opacity: 1, transform: "none" }], { duration: 420 });
  };
  turnTo(steps[0]!);
  const seen = new IntersectionObserver((entries) => entries.forEach((e) => e.isIntersecting && turnTo(e.target as HTMLElement)), { rootMargin: "-55% 0px -44% 0px" });
  steps.forEach((x) => seen.observe(x));
}

/** Our real public reasons, used as pretend orders. One that fails comes after every two that hold. */
function ordersFrom(data: Data): Order[] {
  const all = data.watched.flatMap((r): Order[] => {
    const s = sourceOf(data, r);
    if (!s || r.evidence.measure !== "revenue") return [];
    const v = judge(r, s.periods, today);
    return [{ ticker: r.asset, text: "revenue", status: v.status, why: v.why }];
  });
  const good = all.filter((o) => o.status === "ALIVE"), bad = all.filter((o) => o.status !== "ALIVE"), mixed: Order[] = [];
  while (good.length || bad.length) mixed.push(...good.splice(0, good.length > bad.length ? 2 : 1), ...bad.splice(0, 1));
  return mixed;
}

function setUpDemo(box: HTMLElement, data: Data) {
  const r = own(data, box.dataset["asset"]!), s = r && sourceOf(data, r);
  if (!r || !s) return void (box.hidden = true);
  const v = judge(r, s.periods, today), tool = box.querySelector<HTMLElement>(".tool")!, holds = v.status === "ALIVE";
  tool.dataset["status"] = v.status;
  tool.querySelector("span")!.textContent = `${LABEL[v.status]}. ${v.why}`;
  const ai = box.querySelector<HTMLElement>(".ai:not([data-fixed])");
  if (ai) ai.textContent = holds ? `The reason holds. Here is the order: buy $50 of ${r.asset}. Shall I place it?` : "I did not place the order, because the reason does not hold right now.";
  perform(box);
}

/** Every public reason as a tag on the washing line. */
function setUpTags(ul: HTMLElement, data: Data) {
  const order: Status[] = ["ALIVE", "WEAKENED", "DEAD", "UNKNOWN", "EXPIRED"], count = new Map<Status, number>();
  ul.append(...data.watched.map((r) => {
    const v = judge(r, sourceOf(data, r)?.periods ?? [], today), a = el("a", {}, [cordOf(v.status), el("b", { text: r.asset }), el("span", { text: LABEL[v.status] })]);
    count.set(v.status, (count.get(v.status) ?? 0) + 1);
    a.href = "/app#public";
    a.title = r.statement;
    const li = el("li", {}, [a]);
    li.dataset["status"] = v.status;
    return li;
  }));
  $("tag-count").textContent = `Today: ${order.filter((s) => count.get(s)).map((s) => `${count.get(s)} ${LABEL[s].toLowerCase()}`).join(", ")}.`;
  if (calm.matches) return;
  const tags = [...ul.children];
  ul.classList.add("wait");
  once(ul, () => {
    ul.classList.remove("wait");
    tags.forEach((li, i) => play(li.firstElementChild!, [
      { transform: "translateY(-160px) rotate(0)", opacity: 0 }, { transform: "rotate(13deg)", opacity: 1, offset: 0.3 }, { transform: "rotate(-9deg)", offset: 0.52 }, { transform: "rotate(5deg)", offset: 0.72 }, { transform: "rotate(-2deg)", offset: 0.88 }, { transform: "none" },
    ], { duration: 1700, delay: i * 45, easing: "ease-in-out" }));
  }, 0.1);
}

function setUpNotes(ol: HTMLElement, data: Data) {
  ol.append(...data.notes.slice(0, 4).map((n) => {
    const proof = el("a", { text: n.proofUrl ? "See the source" : "" });
    if (n.proofUrl) proof.href = n.proofUrl;
    proof.target = "_blank";
    proof.rel = "noopener noreferrer";
    const sheet = el("li", {}, [el("div", {}, [el("h3", { text: n.asset }), el("p", { text: n.text }), el("p", { className: "by" }, [document.createTextNode(`${n.by === "ai" ? "Written by our AI agent" : "Written by fixed rules"} on ${longDay(n.day)}. `), proof])])]);
    sheet.dataset["status"] = n.status;
    return sheet;
  }));
  if (!data.notes.length) ol.closest("section")!.hidden = true;
  stack(ol);
}

setUpBar();
document.querySelectorAll<HTMLElement>("main h2:not(.docs h2, .faq h2)").forEach(hangIn);
document.querySelectorAll<HTMLElement>(".copy").forEach(copyable);
document.querySelectorAll<HTMLElement>("[data-roll]").forEach(rollUp);
for (const [name, set] of Object.entries({ forget, open: openUp, light: lightUp, line, rows, letters, trail, stack, unfold, redact, code: focusCode, perform, reels })) scene(name).forEach(set);

document.querySelectorAll<HTMLElement>("[data-find]").forEach((x) => finder(x, (a) => location.assign(`/app#asset=${a.id}`)));

const priced = ["rent", "renting"].flatMap(scene);
if (priced.length) {
  loadRents().then((gpus) => {
    if (!gpus.length) throw new Error("no prices");
    scene("rent").forEach((x) => rent(x, gpus));
    scene("renting").forEach((x) => (fillRenting(x, gpus) ? perform(x) : (x.hidden = true)));
  }).catch((e: unknown) => {
    console.error(e);
    scene("rent").forEach((x) => {
      x.classList.add("no-data");
      x.querySelector(".answer")!.textContent = "Today's prices did not load. Reload the page to try again.";
    });
    scene("renting").forEach((x) => (x.hidden = true));
  });
}

const needs = ["racks", "ties", "hero", "year", "story", "gate", "demo", "tags", "notes", "built"].flatMap(scene);
if (needs.length) {
  try {
    const res = await fetch("/data.json");
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()) as Data;
    scene("hero").forEach((x) => setUpHero(x, data));
    scene("year").forEach((x) => setUpYear(x, data));
    scene("story").forEach((x) => setUpStory(x, data));
    scene("racks").forEach((x) => racks(x, data));
    scene("ties").forEach((x) => ties(x, data));
    scene("gate").forEach((x) => gate(x, ordersFrom(data)));
    scene("demo").forEach((x) => setUpDemo(x, data));
    scene("tags").forEach((x) => setUpTags(x, data));
    scene("notes").forEach((x) => setUpNotes(x, data));
    scene("built").forEach((x) => (x.textContent = `Numbers last collected on ${longDay(data.builtOn)}.`));
  } catch (e) {
    console.error(e);
    // The text of the page still explains everything. Only the live examples are missing.
    needs.forEach((x) => x.classList.add("no-data"));
  }
}

// ---- Docs: marks the part that is on the screen, and closes the list on a phone ----
const toc = document.querySelector<HTMLElement>(".toc");
if (toc) {
  const links = [...toc.querySelectorAll<HTMLAnchorElement>("a")], parts = links.map((a) => document.getElementById(a.hash.slice(1))!), box = toc.querySelector("details")!;
  if (matchMedia("(max-width: 980px)").matches) box.open = false;
  const mark = () => {
    const at = Math.max(0, parts.findLastIndex((p) => p.getBoundingClientRect().top < 240)), last = scrollY + innerHeight > document.documentElement.scrollHeight - 4 ? parts.length - 1 : at;
    links.forEach((a, i) => (i === last ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
  };
  addEventListener("scroll", mark, { passive: true });
  mark();
  toc.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("a") && matchMedia("(max-width: 980px)").matches) box.open = false;
  });
}
