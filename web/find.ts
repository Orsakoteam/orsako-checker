// The search for a token or a stock. The app and the normal pages rank the same way.
import { button, el, play } from "./motion.ts";

export type Asset = { id: string; ticker: string; name: string; onRobinhood: boolean };

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
let all: (Asset & { search: string })[] = [], getting: Promise<void> | undefined;

/** Everyone gets the whole list, so the search itself stays in this browser. A failed load is tried again next time. */
export const loadAssets = () => (getting ??= fetch("/assets.json").then(async (res) => {
  if (!res.ok) throw new Error();
  all = ((await res.json()) as [string, string, string, number][]).map(([id, ticker, name, rh]) => ({ id, ticker, name, onRobinhood: rh === 1, search: plain(name) }));
}).catch(() => void (getting = undefined)));

export const assetCount = () => all.length;
/** The coin or stock that this ticker most likely means, once the list has loaded. */
export const assetByTicker = (ticker: string): Asset | undefined => rank(ticker, 1).find((a) => a.ticker.toUpperCase() === ticker.trim().replace(/^\$/, "").toUpperCase());
export const assetById = (id: string): Asset | undefined => all.find((a) => a.id === id);

/** Best matches first. With the same ticker the coin comes before a fund that only holds it: BTC means Bitcoin. */
export function rank(text: string, most: number): Asset[] {
  const q = plain(text), ticker = text.trim().replace(/^\$/, "").toUpperCase();
  if (!q) return [];
  const score = (a: (typeof all)[number]) => (a.ticker === ticker ? 0 : a.search === q ? 1 : a.search.startsWith(q) ? 2 : a.ticker.startsWith(ticker) ? 3 : q.length > 2 && a.search.includes(` ${q}`) ? 4 : 9);
  const coin = (a: Asset) => (a.id.startsWith("crypto:") ? 1 : a.id.startsWith("coin:") ? -1 : 0);
  return all.map((a) => ({ a, n: score(a) })).filter((x) => x.n < 9)
    .sort((x, y) => x.n - y.n || Number(y.a.onRobinhood) - Number(x.a.onRobinhood) || coin(y.a) - coin(x.a) || x.a.ticker.length - y.a.ticker.length)
    .slice(0, most).map((x) => x.a);
}

export const hitParts = (a: Asset) => [el("b", { text: a.ticker || "–" }), el("span", { text: a.name }), el("small", { text: `${a.id.startsWith("stock:") ? "Stock" : a.id.startsWith("gpu:") ? "GPU rent" : a.id.startsWith("coin:") ? "Coin on Robinhood Chain" : "Crypto"}${a.onRobinhood ? ", on Robinhood" : ""}` })];

let made = 0;
/** A search field that stands in the page. `act` types an example into it, which only the eye notices. */
export function finder(box: HTMLElement, pick: (a: Asset) => void) {
  const id = `find-${made++}`, idle = innerWidth < 640 ? "Token or stock" : "Search a token, a stock or a GPU";
  const input = el("input"), list = el("ul", { className: "hits" }), note = el("p", { className: "found" }), lens = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  lens.setAttribute("viewBox", "0 0 20 20");
  lens.setAttribute("aria-hidden", "true");
  for (const d of ["M14 8.5a5.5 5.5 0 1 1-11 0a5.5 5.5 0 0 1 11 0", "m13 13 5 5"]) {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    lens.append(p);
  }
  for (const [k, v] of Object.entries({ type: "text", role: "combobox", "aria-label": "Search a token, a stock or a GPU", "aria-expanded": "false", "aria-controls": id, "aria-autocomplete": "list", autocomplete: "off", autocapitalize: "off", spellcheck: "false", enterkeyhint: "go", placeholder: idle })) input.setAttribute(k, v);
  list.id = id;
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Matches");
  list.hidden = true;
  note.setAttribute("role", "status");
  const go = button("Check it", "main", () => (hits[on] ? choose(on) : input.focus()));
  const lead = el("span", { className: "lead", text: "I hold" });
  lead.setAttribute("aria-hidden", "true");
  box.replaceChildren(el("div", { className: "field" }, [lens, lead, input, go]), list, note);

  let hits: Asset[] = [], on = 0;
  const show = (open: boolean) => {
    if (open && list.hidden) play(list, [{ opacity: 0, transform: "translateY(-14px) scaleY(0.9)" }, { opacity: 1, transform: "none" }], { duration: 240 });
    list.hidden = !open;
    input.setAttribute("aria-expanded", String(open));
    if (!open) input.removeAttribute("aria-activedescendant");
  };
  function select(i: number) {
    on = i;
    [...list.children].forEach((c, n) => c.setAttribute("aria-selected", String(n === i)));
    list.children[i]?.scrollIntoView({ block: "nearest" });
    if (list.children[i]) input.setAttribute("aria-activedescendant", `${id}-${i}`);
  }
  function fill() {
    list.replaceChildren(...hits.map((a, i) => {
      const item = el("li", {}, hitParts(a));
      item.id = `${id}-${i}`;
      item.setAttribute("role", "option");
      // The field keeps the focus, so the list is still there when the click arrives.
      item.addEventListener("pointerdown", (e) => e.preventDefault());
      item.addEventListener("click", () => choose(i));
      return item;
    }));
  }
  function search() {
    hits = rank(input.value, 6);
    fill();
    show(hits.length > 0);
    if (hits.length) select(0);
    note.textContent = !input.value.trim() || hits.length ? "" : assetCount() ? "Nothing matches. Try the full name." : "The list did not load. Check your connection and try again.";
  }
  function choose(i: number) {
    const a = hits[i];
    if (!a) return;
    show(false);
    input.value = a.ticker || a.name;
    hits = [];
    pick({ ...a, ticker: a.ticker || a.name });
  }
  input.addEventListener("focus", () => {
    input.placeholder = idle;
    input.select();
    void loadAssets().then(() => input.value.trim() && document.activeElement === input && hits.length === 0 && list.hidden && search());
  });
  box.addEventListener("pointerenter", () => void loadAssets(), { once: true });
  input.addEventListener("input", () => void loadAssets().then(search));
  input.addEventListener("blur", () => show(false));
  input.addEventListener("keydown", (e) => {
    const next = { ArrowDown: on + 1, ArrowUp: on - 1 }[e.key];
    if (e.key === "Enter") {
      if (hits.length) choose(on);
    } else if (e.key === "Escape" && !list.hidden) show(false);
    else if (next !== undefined && hits.length) {
      show(true);
      select((next + hits.length) % hits.length);
    } else return;
    e.preventDefault();
  });

  const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
  return {
    clear() {
      box.classList.remove("acting");
      input.value = "";
      input.placeholder = idle;
    },
    /** Types a ticker and drops its row down. Stops halfway as soon as `going` says no. */
    async act(a: Asset, going: () => boolean) {
      input.value = "";
      box.classList.add("acting");
      for (let n = 1; n <= a.ticker.length && going(); n++) {
        input.placeholder = a.ticker.slice(0, n);
        await nap(130);
      }
      if (going()) {
        hits = [a];
        fill();
        list.setAttribute("aria-hidden", "true");
        list.firstElementChild!.setAttribute("aria-selected", "true");
        play(list, [{ opacity: 0, transform: "translateY(-14px) scaleY(0.9)" }, { opacity: 1, transform: "none" }], { duration: 240 });
        list.hidden = false;
        await nap(750);
        list.hidden = true;
        list.removeAttribute("aria-hidden");
        hits = [];
      }
      if (!going()) this.clear();
    },
  };
}
