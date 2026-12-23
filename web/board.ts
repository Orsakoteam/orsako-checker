// "Put an asset on the board" under Public reasons: ask, pay in $ORS, and follow the request.
import { button, copyable, el, toast } from "./motion.ts";
import { transferData } from "./transfer.ts";
import { approve, openWallet, useOurChain, walletError } from "./wallet.ts";

type Stage = "waiting" | "paid" | "done" | "refund";
type Asked = { id: string; secret?: string; name: string; ticker: string | null; measure: string; stage: Stage; payTo?: string; token?: string; wei?: string; amount?: string; why?: string; pending?: boolean; newest?: { end: string; usd: number; proofUrl: string } };
type Kept = { id: string; secret: string; name: string; tx?: string };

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
class Refused extends Error {}
async function ask<T>(what: string, body?: object): Promise<T> {
  const res = await fetch(`/api/board${what && `/${what}`}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
  const reply = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 409) throw new Refused(reply.error ?? "That did not work.");
  if (!res.ok) throw new Error(reply.error ?? "The board cannot be reached right now. Try again in a minute.");
  return reply;
}
const big = (n: number) => `$${n.toLocaleString("en", { notation: "compact", maximumFractionDigits: 1 })}`;

export function setUpBoard() {
  const box = $("put"), form = $<HTMLFormElement>("put-form"), asset = $<HTMLInputElement>("put-asset"), note = $("put-note"), pay = $("put-pay"), mine = $("put-mine");
  const seen = new Map<string, Asked>();
  let timer = 0;

  const WORD: Record<Stage, string> = { waiting: "Waiting for your payment", paid: "Paid. It will be on the board in one or two days", done: "On the board", refund: "Your $ORS comes back to you" };
  const LIGHT: Record<Stage, string> = { waiting: "WEAKENED", paid: "WEAKENED", done: "ALIVE", refund: "DEAD" };

  function drawMine() {
    mine.replaceChildren(...kept().flatMap((k) => {
      const a = seen.get(k.id);
      // An unpaid request is shown below as the order itself.
      if (!a || (a.stage === "waiting" && !k.tx)) return [];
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
    if (kept().some((k) => k.tx && seen.get(k.id)?.stage === "waiting")) timer = window.setTimeout(() => void refresh(), 5000);
  }
  async function sent(a: Asked, tx: string) {
    // Kept first: a reload must never lose a payment.
    keep(kept().map((k) => (k.id === a.id ? { ...k, tx: tx.trim() } : k)));
    pay.hidden = true;
    form.hidden = false;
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
    const hash = el("input"), done = button("I have paid", "more", () => void (hash.value.trim() ? sent(a, hash.value) : hash.focus()));
    Object.assign(hash, { type: "text", placeholder: "0x…", autocomplete: "off", spellcheck: false, ariaLabel: "Transaction hash" });
    const source = el("a", { text: "Look at the source" });
    Object.assign(source, { href: a.newest!.proofUrl, target: "_blank", rel: "noopener noreferrer" });
    pay.replaceChildren(
      el("h3", { text: `${a.name}, ${a.measure}` }),
      el("p", {}, [document.createTextNode(`The newest number is ${big(a.newest!.usd)}, for the period ending ${a.newest!.end}. This is what the board will hold, and it is updated every day. `), source]),
      el("p", { className: "sum" }, [el("span", { text: "You pay" }), el("b", { text: `${Math.floor(Number(a.amount)).toLocaleString("en")} $ORS` })]),
      el("div", { className: "row" }, [go, button("Choose another asset", "more", () => {
        keep(kept().filter((k) => k.id !== a.id));
        pay.hidden = true;
        form.hidden = false;
        asset.focus();
      })]),
      el("details", {}, [el("summary", { text: "Pay from another wallet" }), el("p", { className: "fine", text: "Send exactly this amount of $ORS on Robinhood Chain. The last digits show us that it is yours." }), line("Amount", a.amount!), line("To", a.payTo!), line("$ORS", a.token!), el("div", { className: "row" }, [hash, done])]),
    );
    form.hidden = true;
    pay.hidden = false;
    pay.focus();
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const go = form.querySelector("button")!;
    go.disabled = true;
    note.textContent = "Looking for its numbers…";
    try {
      const a = await ask<Asked>("quote", { asset: asset.value });
      keep([{ id: a.id, secret: a.secret!, name: a.name }, ...kept()]);
      seen.set(a.id, a);
      note.textContent = "";
      drawPay(a);
    } catch (x) {
      note.textContent = (x as Error).message;
    }
    go.disabled = false;
  });

  void ask<{ open: boolean; price?: number }>("").then((o) => {
    box.hidden = !o.open;
    if (!o.open) return;
    $("put-price").textContent = `${o.price!.toLocaleString("en")} $ORS`;
    void refresh();
  }).catch(() => undefined);
}
