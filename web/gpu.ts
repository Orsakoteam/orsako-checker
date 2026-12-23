// The GPU page: a room of lights, reasons tied to one number, and a price scale.
import { judge } from "../src/reasons/judge.ts";
import type { Rents } from "../src/gpu/offers.ts";
import type { Period, Status } from "../src/reasons/types.ts";
import { calm, chips, el, once, play } from "./motion.ts";
import { whileSeen } from "./scroll.ts";
import { LABEL, cordOf, makePaint, sourceOf, spark, today, type Data } from "./view.ts";

const day = (d: string) => new Date(d).toLocaleDateString("en", { day: "numeric", month: "long", timeZone: "UTC" });
const money = (n: number) => `$${n.toFixed(2)}`;

/** A cord that stretches to any height without getting thicker. */
const longCord = (status: Status) => {
  const svg = cordOf(status);
  svg.setAttribute("preserveAspectRatio", "none");
  return svg;
};

/** Lights that go on and off in the same scattered order every time. */
function scatter(n: number): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  let seed = 7;
  for (let i = n - 1; i > 0; i--) {
    seed = (seed * 16807) % 2147483647;
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/** Every light is one rented GPU. The weeks play once, and then the slider is yours. */
export function racks(stage: HTMLElement, data: Data) {
  const s = data.sources.find((x) => x.evidence.source === "akash" && x.evidence.gpu === "all");
  if (!s?.periods.length) return void stage.classList.add("no-data");
  const weeks = s.periods.slice(-16), most = Math.max(...weeks.map((w) => w.usd)), slots = Math.ceil((most * 1.06) / 30) * 30;
  const box = stage.querySelector<HTMLElement>(".lights")!, word = stage.querySelector<HTMLElement>(".word")!, what = stage.querySelector(".what")!, why = stage.querySelector(".why")!;
  const range = stage.querySelector<HTMLInputElement>("#week")!, replay = stage.querySelector<HTMLButtonElement>("#replay")!;
  const cells = Array.from({ length: slots }, () => el("i")), order = scatter(slots), paint = makePaint(stage, stage.querySelector(".wash")!, () => word.getBoundingClientRect());
  box.append(...cells);
  range.max = String(weeks.length - 1);

  let shown = 0, target = 0, now = -1;
  const light = (n: number) => {
    const to = Math.round(n);
    for (let i = Math.min(shown, to); i < Math.max(shown, to); i++) cells[order[i]!]!.classList.toggle("lit", to > shown);
    shown = to;
    word.textContent = String(to);
  };
  function turnTo(i: number) {
    if (i === now) return;
    now = i;
    const w: Period = weeks[i]!, up = w.growthPct ?? 0;
    target = w.usd;
    range.value = String(i);
    range.setAttribute("aria-valuetext", `Week ending ${day(w.end)}: ${Math.round(w.usd)} GPUs`);
    what.textContent = `GPUs rented on Akash in the week ending ${day(w.end)}`;
    why.textContent = w.growthPct === undefined ? "Nothing to compare it with yet." : `${up > 0 ? "Up" : "Down"} ${Math.abs(up).toFixed(1)}% on the average of the 13 weeks before.`;
    paint(up > 0 ? "ALIVE" : "WEAKENED");
    if (calm.matches) light(target);
  }
  let clock = 0, playing = !calm.matches;
  const last = weeks.length - 1;
  turnTo(playing ? 0 : last);
  light(target);
  let at = target;
  whileSeen(stage, (dt) => {
    at += (target - at) * Math.min(1, dt * 5);
    if (Math.round(at) !== shown) light(Math.abs(target - at) < 0.6 ? target : at);
    if (!playing) return;
    clock += dt;
    if (clock < 0.62) return;
    clock = 0;
    if (now < last) turnTo(now + 1);
    if (now === last) playing = false;
  });
  range.addEventListener("input", () => {
    playing = false;
    turnTo(Number(range.value));
  });
  replay.hidden = calm.matches;
  replay.addEventListener("click", () => {
    clock = 0;
    playing = true;
    turnTo(0);
  });
}

/** Our public reasons that hang from the GPU numbers. */
export function ties(box: HTMLElement, data: Data) {
  const ul = box.querySelector<HTMLElement>(".tied")!, beam = box.querySelector<HTMLElement>(".beam")!;
  const list = data.watched.filter((r) => r.evidence.source === "akash");
  if (!list.length) return void (box.hidden = true);
  ul.append(...list.map((r) => {
    const periods = sourceOf(data, r)?.periods ?? [], v = judge(r, periods, today);
    const tag = el("a", {}, [longCord(v.status), el("b", { text: r.asset }), spark(r, periods), el("strong", { text: LABEL[v.status] }), el("p", { text: r.statement }), el("p", { text: v.why, className: "fine" })]);
    tag.href = "/app#public";
    const li = el("li", {}, [tag]);
    li.dataset["status"] = v.status;
    return li;
  }));
  if (calm.matches) return;
  const tags = [...ul.children];
  ul.classList.add("wait");
  once(ul, () => {
    ul.classList.remove("wait");
    play(beam, [{ transform: "scaleX(0)" }, { transform: "none" }], { duration: 700, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    tags.forEach((li, i) => {
      const first = i % 2 ? 9 : -9;
      play(li.firstElementChild!, [
        { transform: `translateY(-220px) rotate(${first}deg)`, opacity: 0 }, { transform: `translateY(12px) rotate(${-first * 0.7}deg)`, opacity: 1, offset: 0.34 }, { transform: `rotate(${first * 0.45}deg)`, offset: 0.55 }, { transform: `rotate(${-first * 0.2}deg)`, offset: 0.76 }, { transform: "none" },
      ], { duration: 1900, delay: 260 + i * 170, easing: "ease-in-out" });
      const line = li.querySelector<SVGPathElement>(".cord:last-child, svg:nth-of-type(2) .cord"), length = line?.getTotalLength() ?? 0;
      if (line && length) play(line, [{ strokeDasharray: `${length}`, strokeDashoffset: `${length}` }, { strokeDasharray: `${length}`, strokeDashoffset: "0" }], { duration: 1300, delay: 900 + i * 170, easing: "ease-out" });
    });
  }, 0.15);
}

let asked: Promise<Rents[]> | undefined;
/** The same list for every visitor, so the server never learns which GPU or limit you look at. */
export const loadRents = () => (asked ??= fetch("/api/rents").then(async (res) => {
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as { gpus: Rents[] }).gpus.filter((g) => g.offers.length);
}).catch((e: unknown) => {
  asked = undefined; // A failed load is tried again next time.
  throw e;
}));

/** Prices hang from a scale. The limit slides, and what costs more falls outside. */
export function rent(box: HTMLElement, gpus: Rents[]) {
  const scale = box.querySelector<HTMLElement>(".scale")!, allowed = box.querySelector<HTMLElement>(".allowed")!, mark = box.querySelector<HTMLElement>(".cap")!, range = box.querySelector<HTMLInputElement>("#most")!;
  const answer = box.querySelector<HTMLElement>(".answer")!, list = box.querySelector<HTMLElement>(".offers")!;
  let gpu = gpus[0]!, hung: { tag: HTMLElement; perHour: number; ok: boolean | undefined }[] = [], touched = false;

  function compare() {
    const most = Number(range.value), top = Number(range.max), share = (most / top) * 100;
    allowed.style.width = mark.style.left = `${share}%`;
    mark.firstElementChild!.textContent = `Up to ${money(most)}`;
    mark.classList.toggle("late", share > 72);
    range.setAttribute("aria-valuetext", `${money(most)} an hour`);
    for (const h of hung) {
      const ok = h.perHour <= most;
      if (h.ok === ok) continue;
      h.tag.dataset["status"] = ok ? "ALIVE" : "DEAD";
      if (h.ok !== undefined) play(h.tag.firstElementChild!, [{ transform: "rotate(0)" }, { transform: `rotate(${ok ? -14 : 14}deg)` }, { transform: `rotate(${ok ? 8 : -8}deg)` }, { transform: "rotate(-3deg)" }, { transform: "none" }], { duration: 900, easing: "ease-in-out" });
      h.ok = ok;
    }
    const free = gpu.offers.filter((x) => x.available), fits = free.find((x) => x.perHour <= most), near = free[0];
    const text = fits ? `Yes. An ${gpu.name} costs ${money(fits.perHour)} an hour on ${fits.where} now.` : near ? `No. The cheapest free ${gpu.name} costs ${money(near.perHour)} an hour on ${near.where}.` : `No ${gpu.name} is free right now.`;
    if (answer.textContent === text) return;
    const turned = answer.dataset["yes"] !== String(!!fits);
    answer.textContent = text;
    answer.dataset["yes"] = String(!!fits);
    if (turned) play(answer, [{ opacity: 0, transform: "translateY(0.4em)" }, { opacity: 1, transform: "none" }], { duration: 360 });
  }
  function choose(slug: string) {
    gpu = gpus.find((g) => g.slug === slug)!;
    const high = Math.max(...gpu.offers.map((x) => x.perHour)), low = gpu.offers[0]!.perHour, step = high > 1 ? 0.05 : 0.01;
    range.max = String(Math.ceil((high * 1.35) / step) * step);
    range.step = String(step);
    range.value = String(Math.floor((low * 0.97) / step) * step);
    hung.forEach((h) => h.tag.remove());
    const top = Number(range.max);
    hung = gpu.offers.map((x, i) => {
      const inside = el("div", {}, [longCord("ALIVE"), el("b", { text: x.where }), el("span", { text: money(x.perHour) })]), tag = el("div", { className: "price-tag" }, [inside]), at = (x.perHour / top) * 100;
      tag.style.left = `${at}%`;
      const before = gpu.offers[i - 1];
      // Two prices close together would cover each other, so the second one hangs lower.
      if (before && ((x.perHour - before.perHour) / top) * scale.clientWidth < 128) tag.classList.add("low");
      scale.append(tag);
      play(inside, [{ transform: "translateY(-90px) rotate(-12deg)", opacity: 0 }, { transform: "rotate(9deg)", opacity: 1, offset: 0.4 }, { transform: "rotate(-4deg)", offset: 0.7 }, { transform: "none" }], { duration: 1000, delay: i * 110, easing: "ease-in-out" });
      return { tag, perHour: x.perHour, ok: undefined as boolean | undefined };
    });
    list.replaceChildren(...gpu.offers.map((x) => {
      const link = el("a", { text: "See the source" });
      link.href = x.link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      return el("li", {}, [el("b", { text: x.where }), el("span", { text: `${money(x.perHour)} an hour` }), el("span", { text: x.detail }), link]);
    }));
    compare();
  }
  chips(box.querySelector(".chips")!, gpus.map((g) => [g.slug, g.name.replace("NVIDIA ", "")]), (slug) => {
    touched = true;
    choose(slug);
  });
  touched = false;
  range.addEventListener("input", () => {
    touched = true;
    compare();
  });
  range.addEventListener("pointerdown", () => (touched = true));
  if (calm.matches) return;
  // Shows once what the slider does, and leaves it where the answer is yes.
  once(box, () => {
    const from = Number(range.value), to = gpu.offers[0]!.perHour * 1.08, began = performance.now() + 1100;
    const move = (now: number) => {
      if (touched) return;
      const t = Math.min(Math.max((now - began) / 1500, 0), 1);
      range.value = String(from + (to - from) * (1 - (1 - t) ** 3));
      compare();
      if (t < 1) requestAnimationFrame(move);
    };
    requestAnimationFrame(move);
  }, 0.3);
}

/** Fills the example conversation with today's price. Returns false when there is none. */
export function fillRenting(box: HTMLElement, gpus: Rents[]): boolean {
  const card = gpus.find((g) => g.slug === "rtx4090"), free = card?.offers.find((x) => x.available);
  if (!free) return false;
  const ok = free.perHour <= 1.5, tool = box.querySelector<HTMLElement>(".tool")!;
  tool.dataset["status"] = ok ? "ALIVE" : "DEAD";
  tool.querySelector("span")!.textContent = `${ok ? "Within the limit" : "Above the limit"}. The cheapest free RTX 4090 costs ${money(free.perHour)} an hour on ${free.where}.`;
  box.querySelector(".ai")!.textContent = ok ? `One is free for ${money(free.perHour)} an hour on ${free.where}, within your limit. Shall I rent it?` : `I rented nothing. The cheapest free one costs ${money(free.perHour)} an hour, and your limit is $1.50. Shall I try again tomorrow, or do you want to change the limit?`;
  return true;
}
