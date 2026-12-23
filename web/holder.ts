// "Hold $ORS, get more" in Ask AI. Off until the token exists. The pass stays in this browser.
import { button, el, toast } from "./motion.ts";
import { approve, openWallet, walletError } from "./wallet.ts";

export type TokenInfo = { address: string; least: number; messages: number; models: { id: string; name: string; maker: string }[] };
type Pass = { pass: string; until: number };
const STORE = "orsako.holder.v1";

export function setUpHolder(box: HTMLElement, token: TokenInfo, changed: (open: boolean) => void) {
  let now: Pass | undefined;
  try {
    now = (JSON.parse(localStorage.getItem(STORE) ?? "null") as Pass | null) ?? undefined;
  } catch {
    // Storage is blocked or broken: the visitor signs again.
  }
  const valid = () => (now && now.until > Date.now() ? now.pass : undefined);
  function set(next: Pass | undefined) {
    now = next;
    try {
      if (next) localStorage.setItem(STORE, JSON.stringify(next));
      else localStorage.removeItem(STORE);
    } catch {
      // The pass still works while this page stays open.
    }
    draw();
  }
  async function post<T>(path: string, body: object): Promise<T> {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), got = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(got.error ?? "Your wallet could not be checked right now. Try again in a minute.");
    return got;
  }
  async function show() {
    const { wallet, from } = await openWallet(), { text, at } = await post<{ text: string; at: number }>("/api/holder/text", { address: from });
    const hex = `0x${[...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    const signature = await approve(wallet, { method: "personal_sign", params: [hex, from] });
    const body = await post<Pass>("/api/holder", { address: from, at, signature });
    set({ pass: body.pass, until: body.until });
    toast("Your $ORS access is open for 24 hours.");
  }
  function draw() {
    const pass = valid(), names = token.models.map((m) => m.name), list = `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    if (pass) {
      const who = pass.split(".")[0]!;
      box.replaceChildren(
        el("h2", { text: "Your $ORS access is open" }),
        el("p", { text: `Wallet ${who.slice(0, 6)}…${who.slice(-4)}. You have ${token.messages} messages a day, and ${list} are in the list above.` }),
        button("Close my access", "text", () => set(undefined)),
      );
    } else {
      const go = button("Show that I hold $ORS", "quiet", async () => {
        go.disabled = true;
        try {
          await show();
        } catch (e) {
          toast(walletError(e));
        }
        go.disabled = false;
      });
      box.replaceChildren(
        el("h2", { text: "Hold $ORS, get more" }),
        el("p", { text: `A wallet with ${token.least.toLocaleString("en")} $ORS gets ${token.messages} messages a day, and three stronger AIs: ${list}.` }),
        el("p", { className: "fine", text: "You sign a text. It is free, moves no tokens and gives no permission to spend. We do not save your address." }),
        go,
      );
    }
    box.hidden = false;
    changed(pass !== undefined);
  }
  draw();
  return { pass: valid, end: () => set(undefined) };
}
