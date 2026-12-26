// "Check a token": can it be sold, is there money in it, and who has power over it.
import type { Finding, Scan, Verdict } from "../src/scan/scan.ts";
import { button, el, play } from "./motion.ts";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const SAYS: Record<Verdict, { word: string; text: string }> = {
  danger: { word: "Danger", text: "At least one check points to a trap or to nothing left to sell into." },
  careful: { word: "Careful", text: "It can be fine, but read these points before you buy." },
  clear: { word: "No trouble found", text: "Our checks found nothing wrong. That does not make it a safe buy, and the price can still fall." },
  unknown: { word: "Cannot tell", text: "An important check was not possible, so do not take this as a yes." },
};
const MARK: Record<Finding["level"], string> = { bad: "Bad", careful: "Careful", note: "Note", good: "Good" };

export function setUpScan(o: { follow: (asset: string) => void }) {
  const form = $<HTMLFormElement>("scan-form"), input = $<HTMLInputElement>("scan-address"), go = $<HTMLButtonElement>("scan-go"), note = $("scan-note"), out = $("scan-out");
  let turn = 0;
  const say = (text: string, bad = false) => {
    note.textContent = text;
    note.classList.toggle("bad", bad);
  };

  function draw(s: Scan) {
    const { word, text } = SAYS[s.verdict], tag = el("span", { className: "scan-tag", text: word });
    tag.dataset["verdict"] = s.verdict;
    const link = el("a", { className: "quiet", text: "See its market" });
    if (s.link) Object.assign(link, { href: s.link, target: "_blank", rel: "noopener" });
    const tools = [
      ...(s.asset ? [button(s.asset.startsWith("coin:") ? "Keep a reason on its pool money" : "Check its reason", "main", () => o.follow(s.asset!))] : []),
      ...(s.link ? [link] : []),
    ];
    out.replaceChildren(
      el("div", { className: "scan-head" }, [el("h2", { text: `${s.symbol}, ${s.name}`.slice(0, 80) }), tag, el("p", { text })]),
      el("ul", { className: "scan-list" }, s.findings.map((f) => {
        const li = el("li", {}, [el("i", { text: MARK[f.level] }), el("b", { text: f.title }), el("span", { text: f.text })]);
        li.dataset["level"] = f.level;
        return li;
      })),
      ...(tools.length ? [el("div", { className: "scan-tools" }, tools)] : []),
    );
    out.hidden = false;
    play(out, [{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 320 });
  }

  async function check(address: string) {
    const now = ++turn;
    input.value = address;
    out.hidden = true;
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      say(address ? "That is not a token address. It starts with 0x and has 42 characters." : "Paste the address of a token first.", true);
      input.focus();
      return;
    }
    go.disabled = true;
    form.setAttribute("aria-busy", "true");
    say("Trying a sale in a simulation and reading its pools.");
    try {
      const res = await fetch("/api/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ address }) });
      const body = (await res.json()) as Scan & { error?: string };
      if (!res.ok) throw new Error(body.error);
      if (now !== turn) return;
      say("");
      draw(body);
    } catch (e) {
      if (now === turn) say((e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError) && e.message) || "The token could not be checked. Check your connection and try again.", true);
    } finally {
      if (now === turn) {
        go.disabled = false;
        form.removeAttribute("aria-busy");
      }
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void check(input.value.trim());
  });
  go.disabled = false;
  return check;
}
