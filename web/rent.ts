// "Rent a GPU" in the app: choose a card and hours, pay in ETH or $ORS on Robinhood Chain, get a login.
import { weigh } from "../src/gpu/limit.ts";
import type { Rents } from "../src/gpu/offers.ts";
import { loadRents } from "./gpu.ts";
import { button, copyable, el, play, toast } from "./motion.ts";
import { transferData } from "./transfer.ts";
import { openWallet, useOurChain, walletError } from "./wallet.ts";

type Card = { slug: string; name: string; perHour: number; free: boolean };
type List = { open: boolean; least: number; most: number; gpus: Card[]; ors?: { off: number; mostUsd: number } };
type Order = {
  id: string; secret?: string; stage: "waiting" | "starting" | "ready" | "ended" | "refund"; gpu: string; hours: number; perHour: number; usd: number; pending?: boolean;
  coin: "ETH" | "$ORS"; token?: string; payTo?: string; wei?: string; amount?: string; payBefore?: number; since?: number; host?: string; port?: number; password?: string; until?: number; owed?: string; why?: string;
};
type Kept = { id: string; secret: string; tx?: string };

const STORE = "orsako.rent.v1";
const money = (n: number) => `$${n.toFixed(2)}`;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const kept = (): Kept[] => {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]") as Kept[];
  } catch {
    return [];
  }
};
const keep = (list: Kept[]) => {
  try {
    localStorage.setItem(STORE, JSON.stringify(list.slice(0, 10)));
  } catch {
    // Storage is full or blocked: the order still works while this page stays open.
  }
};

/** The rental service read the order and said no (409). Any other failure, such as too many requests, says nothing about the order. */
class Refused extends Error {}
const unknown = (e: unknown) => e instanceof Refused && /do not know/.test(e.message);

async function ask<T>(what: string, body?: object): Promise<T> {
  const res = await fetch(`/api/rent/${what}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const reply = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 409) throw new Refused(reply.error ?? "That did not work.");
  if (!res.ok) throw new Error(reply.error ?? "Renting cannot be reached right now. Try again in a minute.");
  return reply;
}

/** Sends the exact amount from the visitor's own wallet. Returns the transaction hash. */
async function sendFromWallet(order: Order): Promise<string> {
  const { wallet, from } = await openWallet();
  await useOurChain(wallet);
  const sent = order.token ? { from, to: order.token, value: "0x0", data: transferData(order.payTo!, order.wei!) } : { from, to: order.payTo, value: `0x${BigInt(order.wei!).toString(16)}` };
  return (await wallet.request({ method: "eth_sendTransaction", params: [sent] })) as string;
}

const copyLine = (label: string, value: string) => {
  const box = el("div", { className: "copy-line" }, [el("span", { text: label }), el("code", { text: value })]);
  copyable(box);
  return box;
};
const span = (ms: number) => {
  const m = Math.max(0, Math.ceil(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
};

/** `check` opens the reason behind a GPU. Returns a function that opens the form with one card chosen. */
export function setUpRent(check: (assetId: string) => void) {
  const cards = $("rent-cards"), hours = $<HTMLInputElement>("rent-hours"), key = $<HTMLInputElement>("rent-key"), total = $("rent-total"), go = $<HTMLButtonElement>("rent-go"), note = $("rent-note"), box = $("rent-order"), form = $<HTMLFormElement>("rent-form");
  let list: List | undefined, chosen: Card | undefined, current: { kept: Kept; order: Order } | undefined, timer = 0, drawn = "";
  const most = $<HTMLInputElement>("rent-most"), prices = $("rent-prices"), verdict = $("rent-verdict"), demand = $<HTMLAnchorElement>("rent-demand");
  let market: Rents[] | undefined, asked = false, limit: number | undefined, wanted = "";
  const mine = $("rent-mine"), seen = new Map<string, Order>();
  const WORD: Record<Order["stage"], string> = { waiting: "waiting for payment", starting: "starting", ready: "ready", ended: "ended", refund: "refund owed" };
  const LIGHT: Record<Order["stage"], string> = { waiting: "WEAKENED", starting: "WEAKENED", ready: "ALIVE", ended: "EXPIRED", refund: "DEAD" };
  const short = (g: Card) => g.name.replace("NVIDIA ", "");

  /** Our price next to the one on Akash, cheapest first, and an honest answer about the limit. */
  function compare() {
    $("rent-check").hidden = !chosen || !asked;
    $("rent-most-out").textContent = limit === undefined ? "No limit set" : `Up to ${money(limit)}`;
    most.setAttribute("aria-valuetext", limit === undefined ? "No limit set" : `${money(limit)} an hour`);
    if (!chosen) return;
    const others = market && (market.find((g) => g.slug === chosen!.slug)?.offers ?? []), v = weigh(short(chosen), chosen.perHour, others, limit);
    if (verdict.textContent !== v.text) verdict.textContent = v.text;
    $("rent-check").dataset["status"] = v.status;
    go.disabled = !list?.open || !v.within;
    go.textContent = v.within ? "Continue to payment" : "Above your limit";
  }
  function pickCard(g: Card | undefined) {
    chosen = g;
    limit = undefined;
    if (!g) return void compare();
    const offers = market?.find((x) => x.slug === g.slug)?.offers ?? [], high = Math.max(g.perHour, ...offers.map((x) => x.perHour)), step = high > 1 ? 0.05 : 0.01;
    most.max = (Math.ceil((high * 1.35) / step) * step).toFixed(2);
    most.step = String(step);
    most.value = String(g.perHour);
    const judged = ["h100", "a100", "pro6000"].includes(g.slug);
    demand.textContent = judged ? `Is demand for the ${short(g)} growing? Check it` : "Is demand for GPUs growing? Check it";
    demand.href = `#asset=gpu:${judged ? g.slug : "all"}`;
    const rows = [{ where: "Orsako", perHour: g.perHour, detail: "pay in ETH, no account", link: "" }, ...offers].sort((a, b) => a.perHour - b.perHour);
    prices.replaceChildren(...rows.map((x) => {
      const link = el("a", { text: x.detail });
      link.href = x.link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      const li = el("li", {}, [el("b", { text: x.where }), el("span", { text: `${money(x.perHour)} an hour` }), x.link ? link : el("span", { text: x.detail })]);
      if (!x.link) li.className = "ours";
      return li;
    }));
    compare();
  }

  /** True while the visitor pays in $ORS. */
  const inOrs = () => list?.ors !== undefined && $("rent-coin").querySelector<HTMLInputElement>(":checked")?.value === "ORS";
  const priceNow = (g: Card) => (inOrs() ? Math.ceil(g.perHour * (1 - list!.ors!.off) * 100 - 1e-6) / 100 : g.perHour);
  function sum() {
    const h = Number(hours.value);
    $("rent-hours-out").textContent = h === 1 ? "1 hour" : `${h} hours`;
    hours.setAttribute("aria-valuetext", h === 1 ? "1 hour" : `${h} hours`);
    total.textContent = chosen ? money(Math.ceil(priceNow(chosen) * h * 100 - 1e-6) / 100) : "";
    $("bill-card").textContent = chosen ? short(chosen) : "None yet";
    $("bill-time").textContent = h === 1 ? "1 hour" : `${h} hours`;
    $("bill-price").textContent = chosen ? money(priceNow(chosen)) : "";
    if (chosen) compare();
    else go.disabled = true;
  }
  function drawCards() {
    cards.replaceChildren(...list!.gpus.map((g) => {
      const input = el("input");
      Object.assign(input, { type: "radio", name: "gpu", value: g.slug, disabled: !g.free, checked: g === chosen });
      input.addEventListener("change", () => ((wanted = ""), pickCard(g), sum()));
      const label = el("label", {}, [input, el("b", { text: g.name.replace("NVIDIA ", "") }), el("span", { text: g.free ? `${money(g.perHour)} an hour` : "none free" })]);
      return label;
    }));
  }

  async function load() {
    try {
      list = await ask<List>("list");
      hours.min = String(list.least ?? 1);
      hours.max = String(list.most ?? 24);
      const wish = wanted || chosen?.slug;
      pickCard(list.gpus.find((g) => g.free && g.slug === wish) ?? list.gpus.find((g) => g.free));
      drawCards();
      $("rent-coin").hidden = !list.ors;
      if (list.ors) $("rent-off").textContent = `${Math.round(list.ors.off * 100)}% less, up to $${list.ors.mostUsd} an order`;
      const free = list.gpus.filter((g) => g.free).map((g) => g.perHour);
      $("tool-gpu").textContent = !list.open ? "Closed right now" : free.length ? `From ${money(Math.min(...free))} an hour` : "None free right now";
      note.textContent = list.open ? "" : list.gpus.length ? "Renting opens soon. These are the prices you will see." : "Renting is closed right now.";
    } catch (e) {
      note.textContent = (e as Error).message;
    }
    sum();
  }

  function fail(e: unknown) {
    toast(walletError(e));
  }
  async function paid(tx: string) {
    const now = current!;
    // Kept first: a reload must never lose a payment.
    now.kept.tx = tx.trim();
    keep(kept().map((k) => (k.id === now.kept.id ? now.kept : k)));
    await refresh();
  }

  function waiting(o: Order, late: boolean): Node[] {
    // The page itself changes when the price runs out.
    if (!late) window.setTimeout(() => current?.kept.id === o.id && !current.kept.tx && draw(o), o.payBefore! - Date.now() + 500);
    const pay = button("Pay with your wallet", "main", async () => {
      pay.disabled = true;
      try {
        await paid(await sendFromWallet(o));
      } catch (e) {
        fail(e);
      }
      pay.disabled = false;
    });
    const hash = el("input");
    Object.assign(hash, { type: "text", placeholder: "0x…", autocomplete: "off", spellcheck: false });
    hash.setAttribute("aria-label", "Transaction hash");
    const other = el("details", {}, [
      el("summary", { text: "Pay from another wallet" }),
      copyLine(`Amount in ${o.coin}, exactly`, o.amount!), copyLine("Address on Robinhood Chain", o.payTo!), ...(o.token ? [copyLine("The $ORS token", o.token)] : []),
      el("p", { className: "fine", text: "Send exactly this amount in one payment. The last digits tell us which order it belongs to. Then paste the transaction hash." }),
      el("div", { className: "hash" }, [hash, button("I have paid", "more", () => void paid(hash.value).catch(fail))]),
    ]);
    if (late) return [el("h2", { text: "This price has expired" }), el("p", { text: "Start again to get today's price. If you have already paid, open the part below and paste the transaction hash." }), el("div", { className: "actions" }, [button("Start again", "main", forget)]), other];
    return [
      el("h2", { text: `Pay ${o.amount!} ${o.coin}` }),
      el("p", { text: `${money(o.usd)} for ${o.gpu}, ${o.hours === 1 ? "1 hour" : `${o.hours} hours`}. This price holds for 20 minutes. Your hours start when the machine is ready.` }),
      el("div", { className: "actions" }, [pay, button("Cancel", "text", forget)]), other,
    ];
  }
  function ready(o: Order): Node[] {
    const left = el("strong", { className: "left" });
    left.dataset["until"] = String(o.until);
    return [
      el("h2", { text: "Your machine is ready" }),
      el("p", {}, [document.createTextNode(`${o.gpu}. Time left: `), left]),
      copyLine("Type this in a terminal", `ssh root@${o.host} -p ${o.port}`), o.password ? copyLine("Password", o.password) : el("p", { text: "Log in with the SSH key you gave us." }),
      el("p", { className: "fine", text: "PyTorch is installed. Copy your files out before the time is over: everything on the machine is deleted then." }),
      el("div", { className: "actions" }, [button("End it now", "text", async () => {
        if (!confirm("End this machine now? Everything on it is deleted, and the rest of your time is not paid back.")) return;
        await ask("stop", { id: current!.kept.id, secret: current!.kept.secret }).then(refresh).catch(fail);
      })]),
    ];
  }
  /** Choose, pay, wait, log in. An order that is over has no current step. */
  function step(at: number) {
    [...$("rent-stages").children].forEach((li, i) => {
      li.toggleAttribute("data-done", at > i);
      if (i === at) li.setAttribute("aria-current", "step");
      else li.removeAttribute("aria-current");
    });
  }
  function draw(o: Order) {
    const tx = current?.kept.tx;
    const stage = o.stage === "waiting" ? (tx ? "paying" : Date.now() > o.payBefore! ? "late" : "waiting") : o.stage;
    box.dataset["status"] = stage === "ready" ? "ALIVE" : stage === "refund" ? "DEAD" : stage === "ended" ? "EXPIRED" : "WEAKENED";
    step(({ waiting: 1, late: 1, paying: 1, starting: 2, ready: 3, ended: 4 } as Record<string, number>)[stage] ?? -1);
    if (drawn !== o.id + stage) {
      drawn = o.id + stage;
      const again = () => el("div", { className: "actions" }, [button("Rent another one", "main", openForm), button("Remove from this list", "text", forget)]);
      box.replaceChildren(...(stage === "waiting" || stage === "late" ? waiting(o, stage === "late")
        : stage === "paying" ? [el("h2", { text: "Looking for your payment" }), el("p", { text: "This takes a few seconds after the chain has it. You can close this page and come back." }), copyLine("Transaction", tx!), el("div", { className: "actions" }, [button("Use another hash", "text", () => {
          delete current!.kept.tx;
          keep(kept().map((k) => (k.id === current!.kept.id ? current!.kept : k)));
          draw(o);
        })])]
        : stage === "starting" ? [el("h2", { text: "Paid. Your machine is starting" }), el("p", { text: "This takes one to ten minutes. Your hours have not started yet. If it is not ready in 20 minutes, we owe you the whole amount back." })]
        : stage === "ready" ? ready(o)
        : stage === "refund" ? [el("h2", { text: "We owe you money back" }), el("p", { text: `${o.why} We send ${o.owed} ${o.coin} to the wallet that paid. We do this by hand, so it can take a day. Your order number is ${o.id}.` }), again()]
        : [el("h2", { text: "This machine has ended" }), el("p", { text: o.why ?? "" }), again()]));
      play(box, [{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], { duration: 360 });
    }
    const left = box.querySelector<HTMLElement>(".left");
    if (left) left.textContent = span(Number(left.dataset["until"]) - Date.now());
    form.hidden = true;
    box.hidden = false;
  }
  /** Every order this browser holds, so a second machine never hides the first. */
  function listMine() {
    const all = kept(), another = button("Rent another", "chip", openForm);
    mine.hidden = !all.length;
    mine.replaceChildren(...all.map((k) => {
      const o = seen.get(k.id), b = button("", "chip", () => select(k));
      b.setAttribute("aria-pressed", String(current?.kept.id === k.id));
      if (o) b.dataset["status"] = LIGHT[o.stage];
      b.append(el("i"), document.createTextNode(o ? `${o.gpu.replace("NVIDIA ", "")}, ${WORD[o.stage]}` : "Loading an order"));
      return b;
    }), another);
    another.setAttribute("aria-pressed", String(!current));
  }
  function select(k: Kept) {
    clearTimeout(timer);
    const o = seen.get(k.id);
    current = { kept: k, order: o as Order };
    drawn = "";
    if (o) draw(o);
    listMine();
    void refresh();
  }
  /** The form for a new order. Orders already made stay in the list above it. */
  function openForm() {
    clearTimeout(timer);
    current = undefined;
    drawn = "";
    box.hidden = true;
    form.hidden = false;
    step(0);
    listMine();
    void load();
  }
  /** Takes the order shown out of this browser. */
  function forget() {
    const id = current?.kept.id;
    keep(kept().filter((k) => k.id !== id));
    if (id) seen.delete(id);
    openForm();
  }
  async function refresh() {
    clearTimeout(timer);
    const now = current;
    if (!now) return;
    const { id, secret, tx } = now.kept;
    try {
      let order = await ask<Order>("look", { id, secret });
      if (order.stage === "waiting" && tx) {
        try {
          order = await ask<Order>("pay", { id, secret, tx });
        } catch (e) {
          // Forget the hash only when our server rejected it; after a network failure it is tried again.
          if (e instanceof Refused) {
            delete now.kept.tx;
            keep(kept().map((k) => (k.id === id ? now.kept : k)));
          }
          fail(e);
        }
      }
      seen.set(order.id, order);
      if (current !== now) return listMine();
      now.order = order;
      draw(order);
      listMine();
    } catch (e) {
      if (current !== now) return;
      if (unknown(e)) return forget();
      if (!drawn) note.textContent = (e as Error).message;
    }
    if (current === now && !["ended", "refund"].includes(now.order?.stage) && (now.order?.stage !== "waiting" || now.kept.tx)) timer = window.setTimeout(refresh, now.order?.stage === "ready" ? 30_000 : 5000);
  }

  hours.addEventListener("input", sum);
  most.addEventListener("input", () => {
    limit = Number(most.value);
    compare();
  });
  demand.addEventListener("click", (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    check(new URLSearchParams(demand.hash.slice(1)).get("asset")!);
  });
  void loadRents().then((all) => (market = all), () => undefined).then(() => {
    asked = true;
    const set = limit;
    pickCard(chosen);
    // Prices that arrive late must not wipe out a limit that was set meanwhile.
    if (chosen && set !== undefined) {
      limit = set;
      most.value = String(set);
      compare();
    }
  });
  $("rent-coin").addEventListener("change", sum);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!chosen) return;
    go.disabled = true;
    try {
      const order = await ask<Order>("quote", { gpu: chosen.slug, hours: Number(hours.value), ...(inOrs() ? { coin: "ORS" } : {}), ...(key.value.trim() ? { key: key.value.trim() } : {}) });
      const k: Kept = { id: order.id, secret: order.secret! };
      keep([k, ...kept()]);
      seen.set(order.id, order);
      current = { kept: k, order };
      draw(order);
      listMine();
    } catch (err) {
      fail(err);
    }
    sum();
  });
  // Opens on the newest order and reads the others once, so the list can name them.
  const [last, ...older] = kept();
  if (last) select(last);
  for (const k of older) {
    void ask<Order>("look", { id: k.id, secret: k.secret }).then((o) => seen.set(o.id, o), (e: unknown) => {
      if (unknown(e)) keep(kept().filter((x) => x.id !== k.id));
    }).then(listMine);
  }
  void load();
  return (slug: string) => {
    wanted = slug;
    const g = list?.gpus.find((x) => x.slug === slug);
    if (!g) return;
    if (g.free) pickCard(g);
    else note.textContent = `No ${short(g)} is free right now. These are the cards you can rent.`;
    drawCards();
    sum();
  };
}
