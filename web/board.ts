// "Put an asset on the board" under Public reasons: ask, pay in $ORS, and follow the request.
import { button, copyable, el, toast } from "./motion.ts";
import { transferData } from "./transfer.ts";
import { approve, openWallet, useOurChain, walletError } from "./wallet.ts";

type Stage = "waiting" | "paid" | "done" | "refund";
type Asked = { id: string; secret?: string; name: string; ticker: string | null; measure: string; stage: Stage; payTo?: string; token?: string; wei?: string; amount?: string; why?: string; pending?: boolean; newest?: { end: string; usd: number; proofUrl: string } };
type Kept = { id: string; secret: string; name: string; tx?: string };
type Choice = { id: string; name: string; ticker: string | null; kind: string };
type Offer = { open: boolean; price?: number; added?: { name: string; ticker: string | null; measure: string; end: string; usd: number; growthPct?: number; against: string }[] };

const STORE = "orsako.board.v1", BOARD = "https://robinhoodchain.blockscout.com/address/0x216F31d45Aa575Be6ad4eD7B71a947A291Dad1c7";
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
    localStorage.setItem(STORE, JSON.stringify(list.slice(0, 20)));
  } catch {
    // Storage is full or blocked: the request still works while this page stays open.
  }
};
class Refused extends Error {
  choices: Choice[] = [];
}
async function ask<T>(what: string, body?: object): Promise<T> {
  const res = await fetch(`/api/board${what && `/${what}`}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const reply = (await res.json().catch(() => ({}))) as T & { error?: string; choices?: Choice[] };
  if (res.status === 409) throw Object.assign(new Refused(reply.error ?? "That did not work."), { choices: reply.choices ?? [] });
  if (!res.ok) throw new Error(reply.error ?? "The board cannot be reached right now. Try again in a minute.");
  return reply;
}
const big = (n: number) => `$${n.toLocaleString("en", { notation: "compact", maximumFractionDigits: 1 })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function setUpBoard() {
  const box = $("put"), form = $<HTMLFormElement>("put-form"), asset = $<HTMLInputElement>("put-asset"), note = $("put-note"), pay = $("put-pay"), mine = $("put-mine"), pick = $("put-pick");
  const seen = new Map<string, Asked>();
  /** `current` is the order that is open for payment right now. */
  let timer = 0, open = false, current: string | undefined;

  const WORD: Record<Stage, string> = { waiting: "Waiting for your payment", paid: "Paid. It will be on the board in one or two days", done: "On the board", refund: "Your $ORS comes back to you" };
  const LIGHT: Record<Stage, string> = { waiting: "WEAKENED", paid: "WEAKENED", done: "ALIVE", refund: "DEAD" };

  function drawMine() {
    mine.replaceChildren(...kept().flatMap((k) => {
      const a = seen.get(k.id);
      // The open order is shown on its own.
      if (!a || (k.id === current && !k.tx)) return [];
      if (a.stage === "waiting" && !k.tx) return [unpaid(a)];
      const li = el("li", {}, [el("b", { text: a.name }), el("span", { text: a.stage === "waiting" ? "Looking for your payment on the chain" : a.why ?? WORD[a.stage] })]);
      li.dataset["status"] = LIGHT[a.stage];
      if (a.stage === "done") {
        const link = el("a", { text: "See the board" });
        Object.assign(link, { href: BOARD, target: "_blank", rel: "noopener noreferrer" });
        li.append(link);
      }
      return [li];
    }));
  }
  /** After a reload someone who paid from another wallet can still say so. */
  function unpaid(a: Asked) {
    const { hash, done } = proof(a);
    const li = el("li", {}, [
      el("b", { text: a.name }), el("span", { text: open ? "Not paid yet" : "Not paid. Requests are closed, so please do not pay now" }),
      el("details", {}, [el("summary", { text: "I have paid already" }), el("div", { className: "row" }, [hash, done])]),
      button("Remove", "text", () => {
        keep(kept().filter((k) => k.id !== a.id));
        drawMine();
        show();
      }),
    ]);
    li.dataset["status"] = "UNKNOWN";
    return li;
  }
  /** Where a visitor pastes the hash of a payment. */
  function proof(a: Asked) {
    const hash = el("input"), done = button("I have paid", "more", () => void (hash.value.trim() ? sent(a, hash.value) : hash.focus()));
    Object.assign(hash, { type: "text", placeholder: "0x…", autocomplete: "off", spellcheck: false, ariaLabel: "Transaction hash" });
    return { hash, done };
  }
  /** Closed, the box is only for people who asked for something before. */
  function show() {
    box.hidden = !open && !mine.childElementCount;
    for (const id of ["put-about", "put-cost"]) $(id).hidden = !open;
    $("put-closed").hidden = open;
    form.hidden = !open || current !== undefined;
  }
  /** Asks again only while a payment is on its way. */
  async function refresh() {
    clearTimeout(timer);
    await Promise.all(kept().map(async (k) => {
      try {
        seen.set(k.id, await ask<Asked>(k.tx && (seen.get(k.id)?.stage ?? "waiting") === "waiting" ? "pay" : "look", { id: k.id, secret: k.secret, ...(k.tx ? { tx: k.tx } : {}) }));
      } catch (e) {
        if (!(e instanceof Refused)) return;
        if (/do not know/.test(e.message)) keep(kept().filter((x) => x.id !== k.id));
        else if (k.tx) {
          // Not our payment after all, so the visitor can give another one.
          toast(e.message);
          keep(kept().map((x) => (x.id === k.id ? { id: x.id, secret: x.secret, name: x.name } : x)));
        }
      }
    }));
    drawMine();
    show();
    if (kept().some((k) => k.tx && seen.get(k.id)?.stage === "waiting")) timer = window.setTimeout(() => void refresh(), 5000);
  }
  async function sent(a: Asked, tx: string) {
    // Kept first: a reload must never lose a payment.
    keep(kept().map((k) => (k.id === a.id ? { ...k, tx: tx.trim() } : k)));
    pay.hidden = true;
    current = undefined;
    asset.value = "";
    await refresh();
  }
  function drawPay(a: Asked) {
    const go = button("Pay with your wallet", "main", async () => {
      go.disabled = true;
      try {
        const { wallet, from } = await openWallet();
        await useOurChain(wallet);
        await sent(a, await approve(wallet, { method: "eth_sendTransaction", params: [{ from, to: a.token, value: "0x0", data: transferData(a.payTo!, a.wei!) }] }));
      } catch (e) {
        toast(walletError(e));
      }
      go.disabled = false;
    });
    const line = (label: string, value: string) => {
      const row = el("div", { className: "copy-line" }, [el("span", { text: label }), el("code", { text: value })]);
      copyable(row);
      return row;
    };
    const { hash, done } = proof(a);
    const source = el("a", { text: "Look at the source" });
    Object.assign(source, { href: a.newest!.proofUrl, target: "_blank", rel: "noopener noreferrer" });
    pay.replaceChildren(
      el("h3", { text: `${a.name}, ${a.measure}` }),
      el("p", {}, [document.createTextNode(`The newest number is ${big(a.newest!.usd)}, for the period ending ${a.newest!.end}. This is what the board will hold, and it is updated every day. `), source]),
      el("p", { className: "sum" }, [el("span", { text: "You pay" }), el("b", { text: `${Math.floor(Number(a.amount)).toLocaleString("en")} $ORS` })]),
      el("div", { className: "row" }, [go, button("Choose another asset", "more", () => {
        keep(kept().filter((k) => k.id !== a.id));
        pay.hidden = true;
        current = undefined;
        show();
        asset.focus();
      })]),
      el("details", {}, [el("summary", { text: "Pay from another wallet" }), el("p", { className: "fine", text: "Send exactly this amount of $ORS on Robinhood Chain. The last digits show us that it is yours." }), line("Amount", a.amount!), line("To", a.payTo!), line("$ORS", a.token!), el("div", { className: "row" }, [hash, done])]),
    );
    current = a.id;
    drawMine();
    show();
    pay.hidden = false;
    pay.focus();
  }

  /** `what` is what the visitor typed, or the exact id behind one of the buttons. */
  async function look(what: string) {
    const go = form.querySelector("button")!;
    go.disabled = true;
    pick.hidden = true;
    note.textContent = "Looking for its numbers…";
    try {
      const a = await ask<Asked>("quote", { asset: what });
      keep([{ id: a.id, secret: a.secret!, name: a.name }, ...kept()]);
      seen.set(a.id, a);
      note.textContent = "";
      drawPay(a);
    } catch (x) {
      // The board holds revenue, and graphics cards have none.
      const choices = x instanceof Refused ? x.choices.filter((c) => c.kind !== "gpu") : [];
      note.textContent = choices.length ? `Several assets are called ${what.trim()}. Which one do you mean?` : (x as Error).message;
      pick.replaceChildren(...choices.map((c) => button(`${c.name}, ${c.kind === "stock" ? "company" : "crypto"}`, "more", () => void look(c.id))));
      pick.hidden = !choices.length;
    }
    go.disabled = false;
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void look(asset.value);
  });

  function drawAdded(added: NonNullable<Offer["added"]>) {
    $("put-added").hidden = !added.length;
    $<HTMLAnchorElement>("put-added-link").href = BOARD;
    $("put-added-list").replaceChildren(...added.map((a) => {
      const g = a.growthPct, change = g === undefined ? "" : `, ${g < 0 ? "down" : "up"} ${Math.abs(g).toFixed(1)}% on ${a.against}`;
      return el("li", {}, [el("b", { text: a.ticker ? `${a.name} (${a.ticker})` : a.name }), el("strong", { text: big(a.usd) }), el("span", { text: `${a.measure[0]!.toUpperCase()}${a.measure.slice(1)} in the period ending ${day(a.end)}${change}` })]);
    }));
  }

  void ask<Offer>("").then((o) => {
    open = o.open;
    if (o.price) $("put-price").textContent = `${o.price.toLocaleString("en")} $ORS`;
    drawAdded(o.added ?? []);
    show();
    void refresh();
  }).catch(() => undefined);
}
